use rustix::io::{Errno, fcntl_dupfd_cloexec};
use rustix::process::{
    Pid, Signal, WaitId, WaitIdOptions, kill_process_group, test_kill_process_group, waitid,
};
use std::io::{self, Read, Write};
use std::net::Shutdown;
use std::os::fd::OwnedFd;
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::UnixStream;
use std::os::unix::process::CommandExt;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

const WATCHDOG: &str = "--review-watchdog";
const RUNTIME: Duration = Duration::from_secs(90);
const GRACE: Duration = Duration::from_secs(2);
const PULSE: Duration = Duration::from_millis(200);
pub(super) const MAX_INPUT: usize = 1024 * 1024;
pub(super) const MAX_OUTPUT: usize = 256 * 1024;

type Outcome = Result<String, &'static str>;

// Only a verified adapter can supply a fixed command. Never read a provider from
// argv, the environment, a saved profile or the request.
fn provider() -> Option<Command> {
    None
}

pub(super) fn entry() -> bool {
    if !std::env::args_os().skip(1).eq([WATCHDOG]) {
        return false;
    }
    if let Some(command) = provider()
        && supervise(command, &std::env::temp_dir(), RUNTIME).is_err()
    {
        // The exit status reports a transport failure without exposing diagnostics.
        std::process::exit(1);
    }
    true
}

pub(super) fn run(input: &str, active: impl FnMut() -> bool) -> Outcome {
    provider().ok_or("unavailable")?;
    let mut guard = Command::new(std::env::current_exe().map_err(|_| "unavailable")?);
    guard.arg(WATCHDOG).current_dir("/");
    dispatch(guard, input, active)
}

fn dispatch(mut guard: Command, input: &str, mut active: impl FnMut() -> bool) -> Outcome {
    if input.is_empty() || input.len() > MAX_INPUT {
        return Err("unavailable");
    }
    if !active() {
        return Err("cancelled");
    }
    let (mut link, peer) = UnixStream::pair().map_err(|_| "unavailable")?;
    let mut child = guard
        .env_clear()
        .process_group(0)
        .stdin(OwnedFd::from(peer))
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "unavailable")?;
    drop(guard);
    let outcome = exchange(&mut link, input, &mut active).unwrap_or(Err("unknown"));
    // Closing this end is also how Stop and UI lease loss reach the watchdog.
    drop(link);
    let status = child.wait().map_err(|_| "unknown")?;
    if outcome.is_ok() && !status.success() {
        return Err("unknown");
    }
    outcome
}

fn exchange(
    link: &mut UnixStream,
    input: &str,
    mut active: impl FnMut() -> bool,
) -> io::Result<Outcome> {
    let started = Instant::now();
    link.set_read_timeout(Some(GRACE))?;
    link.set_write_timeout(Some(GRACE))?;
    link.write_all(&input.len().to_be_bytes())?;
    link.write_all(input.as_bytes())?;
    let mut tag = [0];
    link.read_exact(&mut tag)?;
    if tag != *b"?" {
        return Ok(Err("unavailable"));
    }
    link.set_read_timeout(Some(PULSE))?;
    loop {
        if !active() {
            return Ok(Err("cancelled"));
        }
        if started.elapsed() >= RUNTIME {
            return Ok(Err("timeout"));
        }
        link.write_all(b"+")?;
        match link.read_exact(&mut tag) {
            Err(e)
                if matches!(
                    e.kind(),
                    io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut
                ) =>
            {
                continue;
            }
            Err(e) => return Err(e),
            Ok(()) => break,
        }
    }
    match tag[0] {
        b'T' => Ok(Err("timeout")),
        b'!' => Ok(Err("unavailable")),
        b'=' => {
            link.set_read_timeout(Some(GRACE))?;
            let bytes = receive(link, MAX_OUTPUT)?;
            if !active() {
                return Ok(Err("cancelled"));
            }
            if started.elapsed() >= RUNTIME {
                return Ok(Err("timeout"));
            }
            Ok(String::from_utf8(bytes).map_err(|_| "unknown"))
        }
        _ => Ok(Err("unknown")),
    }
}

fn receive(link: &mut UnixStream, max: usize) -> io::Result<Vec<u8>> {
    let mut size = [0; size_of::<usize>()];
    link.read_exact(&mut size)?;
    let len = usize::from_be_bytes(size);
    if len > max {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut bytes = vec![0; len];
    link.read_exact(&mut bytes)?;
    Ok(bytes)
}

fn supervise(mut command: Command, root: &Path, runtime: Duration) -> io::Result<()> {
    // A dedicated duplex socket is the only connection to assess-run. Do not
    // let the provider inherit either end, even across exec.
    let mut link = UnixStream::from(fcntl_dupfd_cloexec(io::stdin(), 3)?);
    link.set_read_timeout(Some(GRACE))?;
    link.set_write_timeout(Some(GRACE))?;
    let input = receive(&mut link, MAX_INPUT)?;
    let work = tempfile::Builder::new()
        .permissions(std::fs::Permissions::from_mode(0o700))
        .tempdir_in(root)?;
    let (mut pipe, peer) = UnixStream::pair()?;
    pipe.set_nonblocking(true)?;
    command
        .env_clear()
        .current_dir(work.path())
        .process_group(0)
        .stdin(OwnedFd::from(peer.try_clone()?))
        .stdout(OwnedFd::from(peer))
        .stderr(Stdio::null());
    link.write_all(b"?")?;
    let mut go = [0];
    link.read_exact(&mut go)?;
    link.set_nonblocking(true)?;
    if go != *b"+" {
        return Ok(());
    }
    heartbeat(&mut link)?;
    let deadline = Instant::now() + runtime;
    let Ok(mut child) = command.spawn() else {
        return link.write_all(b"!");
    };
    drop(command);
    let result = monitor(&child, &mut link, &mut pipe, &input, deadline);
    let success = stop_group(&mut child)?;
    link.set_nonblocking(false)?;
    let Some(mut bytes) = result? else {
        return link.write_all(b"T");
    };
    if !success {
        return Ok(());
    }
    // The leader can exit with a final buffer still in the socket.
    if !drain(&mut pipe, &mut bytes)? {
        return Err(io::ErrorKind::UnexpectedEof.into());
    }
    link.write_all(b"=")?;
    link.write_all(&bytes.len().to_be_bytes())?;
    link.write_all(&bytes)
}

fn heartbeat(link: &mut UnixStream) -> io::Result<bool> {
    let mut pulse = [0; 32];
    let mut seen = false;
    // A closed socket may still contain a queued pulse. Check for EOF too.
    loop {
        match link.read(&mut pulse) {
            Ok(0) => return Err(io::ErrorKind::BrokenPipe.into()),
            Ok(n) if pulse[..n].iter().all(|&b| b == b'+') => seen = true,
            Ok(_) => return Err(io::ErrorKind::InvalidData.into()),
            Err(e) if e.kind() == io::ErrorKind::WouldBlock => return Ok(seen),
            Err(e) => return Err(e),
        }
    }
}

fn drain(pipe: &mut UnixStream, output: &mut Vec<u8>) -> io::Result<bool> {
    let remaining = MAX_OUTPUT + 1 - output.len();
    match pipe.take(remaining as u64).read_to_end(output) {
        Ok(_) if output.len() > MAX_OUTPUT => Err(io::ErrorKind::InvalidData.into()),
        Ok(_) => Ok(true),
        Err(e) if e.kind() == io::ErrorKind::WouldBlock => Ok(false),
        Err(e) => Err(e),
    }
}

fn monitor(
    child: &Child,
    link: &mut UnixStream,
    pipe: &mut UnixStream,
    mut input: &[u8],
    deadline: Instant,
) -> io::Result<Option<Vec<u8>>> {
    let mut pulse = Instant::now();
    let mut output = Vec::new();
    let flags = WaitIdOptions::EXITED | WaitIdOptions::NOHANG | WaitIdOptions::NOWAIT;
    loop {
        if heartbeat(link)? {
            pulse = Instant::now();
        }
        if pulse.elapsed() >= GRACE || Instant::now() >= deadline {
            return Ok(None);
        }
        if !input.is_empty() {
            match pipe.write(input) {
                Ok(n) => {
                    input = &input[n..];
                    if input.is_empty() {
                        pipe.shutdown(Shutdown::Write)?;
                    }
                }
                Err(e) if e.kind() == io::ErrorKind::WouldBlock => (),
                Err(e) => return Err(e),
            }
        }
        drain(pipe, &mut output)?;
        // Keep the leader waitable until killpg so its PID cannot be recycled.
        if waitid(WaitId::Pid(Pid::from_child(child)), flags)?.is_some() {
            if !input.is_empty() {
                return Err(io::ErrorKind::WriteZero.into());
            }
            return Ok(Some(output));
        }
        thread::sleep(Duration::from_millis(20));
    }
}

fn stop_group(child: &mut Child) -> io::Result<bool> {
    let pid = Pid::from_child(child);
    let killed = kill_process_group(pid, Signal::KILL);
    if killed.is_err() {
        let _ = child.kill();
    }
    let status = child.wait()?;
    let deadline = Instant::now() + GRACE;
    while test_kill_process_group(pid) != Err(Errno::SRCH) {
        if Instant::now() >= deadline {
            return Err(io::ErrorKind::TimedOut.into());
        }
        thread::sleep(Duration::from_millis(10));
    }
    Ok(status.success())
}

#[cfg(test)]
pub(super) mod tests;

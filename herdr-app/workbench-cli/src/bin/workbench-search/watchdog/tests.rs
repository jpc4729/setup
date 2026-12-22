use super::*;
use rustix::process::test_kill_process;
use std::fs;
use std::path::Path;
use tempfile::TempDir;

const PRIVATE: &str = "PRIVATE-π $(touch ../executed) \n \x1b[31m\x00";
const FAKE: &str = r#"
set -eu
/bin/sleep 60 &
echo "$PPID $$ $!" >> ../pids
read -r mode < ../mode
case "$mode" in
    block|timeout) wait ;;
    crash) echo 'private diagnostic' >&2; echo unsafe; exit 1 ;;
    invalid) printf '\377' ;;
    late) /bin/cat; : > ../done ;;
    flood) /usr/bin/yes ;;
    echo)
        /bin/ps -ww -p "$PPID" -p "$$" -o args= > ../args
        /usr/bin/env >> ../args
        /bin/sleep "$1"
        /bin/cat ;;
esac
"#;

fn fixture(mode: &str) -> TempDir {
    let dir = tempfile::tempdir().unwrap();
    fs::write(dir.path().join("mode"), format!("{mode}\n")).unwrap();
    dir
}

fn helper(dir: &Path, name: &str) -> Command {
    let mut command = Command::new(std::env::current_exe().unwrap());
    command
        .arg0("fake-assessment")
        .args(["--exact", name])
        .current_dir(dir);
    command
}

pub(crate) fn send(dir: &Path, input: &str, active: impl FnMut() -> bool) -> Outcome {
    dispatch(helper(dir, "watchdog::tests::supervisor"), input, active)
}

// Re-exec this test binary. The shipped helper has no fake adapter or test switches.
#[test]
fn supervisor() {
    if std::env::args().next().as_deref() != Some("fake-assessment") {
        assert_eq!(run(PRIVATE, || true), Err("unavailable"));
        return;
    }
    let mut provider = Command::new("/bin/sh");
    let delay = if cfg!(debug_assertions) { "0.3" } else { "31" };
    provider
        .args(["-c", FAKE, "fake", delay])
        .env("UNSAFE_OVERRIDE", "leak");
    let limit = if fs::read_to_string("mode").unwrap() == "timeout\n" {
        Duration::from_millis(400)
    } else {
        RUNTIME
    };
    if supervise(provider, Path::new("."), limit).is_err() {
        std::process::exit(1);
    }
}

fn wait_until(mut ready: impl FnMut() -> bool) {
    let start = Instant::now();
    while !ready() {
        assert!(start.elapsed() < Duration::from_secs(6));
        thread::sleep(Duration::from_millis(20));
    }
}

fn check_exit(dir: &Path) {
    let pids = fs::read_to_string(dir.join("pids")).unwrap();
    let pids: Vec<_> = pids
        .split_whitespace()
        .map(|s| Pid::from_raw(s.parse().unwrap()).unwrap())
        .collect();
    assert_eq!(pids.len(), 3, "expected exactly one provider tree");
    wait_until(|| {
        pids.iter()
            .all(|&pid| test_kill_process(pid) == Err(Errno::SRCH))
    });
    assert!(!dir.read_dir().unwrap().any(|p| p.unwrap().path().is_dir()));
    assert!(!dir.join("executed").exists());
}

#[test]
fn private_round_trip_at_output_limit() {
    let dir = fixture("echo");
    let input = format!("{PRIVATE}{}", "x".repeat(MAX_OUTPUT - PRIVATE.len()));
    let start = Instant::now();
    let output = send(dir.path(), &input, || true).unwrap();
    if !cfg!(debug_assertions) {
        assert!(start.elapsed() >= Duration::from_secs(31));
    }
    assert!(input == output);
    check_exit(dir.path());
    let args = fs::read_to_string(dir.path().join("args")).unwrap();
    assert!(args.contains("watchdog::tests::supervisor") && args.contains("/bin/sh"));
    assert!(!args.contains("PRIVATE") && !args.contains("UNSAFE_OVERRIDE"));
}

#[test]
fn rejects_overflow_timeout_crash_and_unreadable_output_without_resend() {
    for (mode, code) in [
        ("flood", "unknown"),
        ("timeout", "timeout"),
        ("crash", "unknown"),
        ("invalid", "unknown"),
    ] {
        let dir = fixture(mode);
        assert_eq!(send(dir.path(), PRIVATE, || true), Err(code), "{mode}");
        check_exit(dir.path());
    }
    assert_eq!(
        dispatch(Command::new("/usr/bin/false"), PRIVATE, || true),
        Err("unknown")
    );
    assert_eq!(
        dispatch(Command::new("/dev/null"), PRIVATE, || true),
        Err("unavailable")
    );
}

#[test]
fn cancel_before_and_after_launch() {
    let dir = fixture("block");
    let mut attempts = 0;
    assert_eq!(
        send(dir.path(), PRIVATE, || {
            attempts += 1;
            attempts == 1
        }),
        Err("cancelled")
    );
    assert!(!dir.path().join("pids").exists());
    assert_eq!(
        send(dir.path(), PRIVATE, || !dir.path().join("pids").exists()),
        Err("cancelled")
    );
    check_exit(dir.path());

    let dir = fixture("late");
    assert_eq!(
        send(dir.path(), PRIVATE, || !dir.path().join("done").exists()),
        Err("cancelled")
    );
    check_exit(dir.path());
}

#[test]
fn lost_heartbeat_stops_a_provider_that_never_reads_stdin() {
    let dir = fixture("block");
    let mut stalled = false;
    let outcome = send(dir.path(), &"x".repeat(MAX_INPUT), || {
        if stalled {
            return false;
        }
        if dir.path().join("pids").exists() {
            stalled = true;
            thread::sleep(GRACE + Duration::from_millis(400));
        }
        true
    });
    assert!(stalled && matches!(outcome, Err("timeout" | "unknown")));
    check_exit(dir.path());
}

pub(crate) fn kill_during_run(dir: &Path, test: &str) {
    let mut caller = helper(dir, test)
        .env("TEST_REVIEW_HOME", dir.parent().unwrap())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    wait_until(|| {
        fs::read_to_string(dir.join("pids")).is_ok_and(|s| s.split_whitespace().count() == 3)
    });
    caller.kill().unwrap();
    let out = caller.wait_with_output().unwrap();
    assert!(!out.status.success());
    assert!(out.stderr.is_empty());
    check_exit(dir);
}

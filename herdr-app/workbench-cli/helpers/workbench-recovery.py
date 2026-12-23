"""Save exact local Herdr sessions. Only a replacement root shell may resume one."""

import fcntl
import hashlib
import json
import os
import re
import runpy
import select
import shutil
import sqlite3
import stat
import subprocess as sp
import sys
import tempfile
import termios
import time
from contextlib import closing, contextmanager
from pathlib import Path
from uuid import uuid4

HOME = Path.home().resolve()
STATE = Path(os.environ.get("XDG_STATE_HOME") or HOME / ".local/state")
DIRECTORY = STATE / "workbench/recovery"
SESSION = os.environ.get("HC_SESSION") or "default"
SOCKET = Path(
    os.environ.get("HC_SOCKET") or STATE / "herdr-core" / SESSION / f"{SESSION}.sock"
).resolve()
UUID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
TERMINAL = re.compile(r"t[a-z0-9]+")
AGY = HOME / ".gemini/antigravity-cli"
ERRORS = (
    OSError,
    ValueError,
    TypeError,
    KeyError,
    OverflowError,
    RuntimeError,
    sp.SubprocessError,
    sqlite3.Error,
    termios.error,
)


def output(*args):
    return sp.check_output(
        args, stdin=sp.DEVNULL, stderr=sp.DEVNULL, text=True, timeout=2
    )


def read(path, limit=16_384):
    if not path.is_file() or path.is_symlink():
        raise ValueError
    with path.open("rb") as file:
        line = file.readline(limit + 1)
    if len(line) > limit:
        raise ValueError
    data = json.loads(line)
    if not isinstance(data, dict):
        raise TypeError
    return data


def terminal(address) -> "dict | None":
    result = sp.run(
        ["hc", "get", address, "--json"],
        stdin=sp.DEVNULL,
        capture_output=True,
        timeout=2,
        check=False,
    )
    if result.returncode:
        # A removed pane can no longer resume. Other failures need a retry.
        if (
            result.returncode == 3
            and json.loads(result.stderr)["error"]["kind"] == "not_found"
        ):
            return {"state": "removed"}
        result.check_returncode()
    info = json.loads(result.stdout)
    if (
        not isinstance(info, dict)
        or info.get("address") != address
        or info.get("machine")
        or info.get("parent") is not None
    ):
        return None
    labels = info.get("labels")
    if not isinstance(labels, dict) or not all(
        isinstance(labels.get(k), str) and labels[k]
        for k in ("herdr.space", "herdr.tab")
    ):
        return None
    if type(info.get("created_ms")) is not int or info["created_ms"] <= 0:
        return None
    if info.get("state") == "finished" and info.get("reason") in ("exited", "killed"):
        return info
    if (
        info.get("state") != "live"
        or info.get("keep") is not True
        or type(info.get("pid")) is not int
        or info["pid"] <= 0
    ):
        return None
    fg = info.setdefault("foreground", None)
    if fg is not None and (
        not isinstance(fg, dict) or type(fg.get("pid")) is not int or fg["pid"] <= 0
    ):
        return None
    return info


def root_shell(address, action):
    # hc can still show no process at startup or the last foreground
    # process just after exit. Never hold up other panes while it catches up.
    for delay in (0, 0.05, 0.1, 0.2, 0.4):
        if delay:
            time.sleep(delay)
        info = terminal(address)
        if not info or info["state"] != "live" or info["pid"] != os.getppid():
            return None
        fg = info["foreground"]
        if fg and fg["pid"] in (os.getpid(), os.getppid()):
            return info
        if fg and action in ("restore", "retry"):
            return None
    raise RuntimeError("Herdr could not identify the foreground process.")


def lsof(*args):
    return sp.run(
        ["lsof", "-nP", *args],
        stdin=sp.DEVNULL,
        capture_output=True,
        timeout=2,
        check=False,
    )


def no_lsof_match(result):
    # Status 1 can also mean an error or a partial result.
    return result.returncode == 1 and not result.stdout and not result.stderr


def open_files(pid):
    result = lsof("-a", "-p", str(pid), "-Fn")
    result.check_returncode()
    lines = result.stdout.decode().splitlines()
    return {Path(line[1:]) for line in lines if line.startswith(f"n{HOME}/")}


def codex_metadata(path):
    row = read(path, 256 * 1024)
    payload = row["payload"]
    if row["type"] != "session_meta" or not isinstance(payload, dict):
        raise ValueError
    if payload["source"] == "cli":
        return payload["id"], payload["cwd"]


def identify(tool, fg):
    pid = fg["pid"]
    if tool == "claude":
        (path,) = HOME.glob(f".claude*/sessions/{pid}.json")
        session = read(path)
        if (
            session.get("pid") != pid
            or session.get("kind", "interactive") != "interactive"
            or session.get("entrypoint", "cli") != "cli"
        ):
            raise ValueError
        key = session["sessionId"]
        if not UUID.fullmatch(key):
            raise ValueError
        (file,) = path.parent.parent.glob(f"projects/*/{key}.jsonl")
        return file, key, session["cwd"]
    files = open_files(pid)
    if tool == "codex":
        # One process writes the main rollout and its subagents' rollouts.
        ((file, (key, cwd)),) = (
            (file, meta)
            for file in files
            if file.match("*/sessions/*/*/*/rollout-*.jsonl")
            and (meta := codex_metadata(file))
        )
        return file, key, cwd
    # Idle agy can close its database but keeps the conversation's presence lock.
    (key,) = {
        file.stem
        for file in files
        if (file.parent, file.suffix)
        in ((AGY / "conversations", ".db"), (AGY / "presence", ".lock"))
    }
    return AGY / f"conversations/{key}.db", key, fg["cwd"]


def validate(tool, file, key, cwd):
    if (
        not UUID.fullmatch(key)
        or not isinstance(cwd, str)
        or not cwd.isprintable()
        or not Path(cwd).is_absolute()
    ):
        raise ValueError
    if not Path(cwd).is_dir() or Path(cwd).resolve() != Path(cwd):
        raise FileNotFoundError("folder")
    if not file.is_file() or file.resolve() != file:
        raise FileNotFoundError("session")
    owner, *parts = file.relative_to(HOME).parts
    if tool == "agy":
        if file != AGY / f"conversations/{key}.db":
            raise ValueError
        query = """SELECT workspace_uris FROM conversation_summaries
                   WHERE conversation_id = ? AND nesting_depth = 0 AND parent_conversation_id = ''"""
        index = AGY / "conversation_summaries.db"
        # When agy closes the write-ahead log, read-only SQLite can no
        # longer open a WAL database without creating its side files.
        wal = Path(f"{index}-wal")
        uri = index.as_uri() + ("?mode=ro" if wal.exists() else "?mode=ro&immutable=1")
        with closing(sqlite3.connect(uri, uri=True, timeout=0.1)) as db:
            ((uris,),) = db.execute(query, (key,))
        workspace = runpy.run_path(str(Path(__file__).with_name("workbench-agy.py")))[
            "workspace"
        ]
        if not workspace(uris, frozenset([Path(cwd)]), True):
            raise ValueError
    elif tool in ("claude", "codex") and re.fullmatch(
        rf"\.{tool}(-[A-Za-z0-9._-]+)?", owner
    ):
        if tool == "claude":
            if len(parts) != 3 or parts[0] != "projects" or file.name != f"{key}.jsonl":
                raise ValueError
        elif (
            len(parts) != 5
            or parts[0] != "sessions"
            or not file.match(f"rollout-*{key}*.jsonl")
            or codex_metadata(file) != (key, cwd)
        ):
            raise ValueError
    else:
        raise ValueError
    return HOME / owner


@contextmanager
def locked(path):
    # replace() changes the record's inode. Keep a stable lock for each
    # terminal or conversation. execve closes it before the agent starts.
    fd = os.open(
        path.with_suffix(".lock"),
        os.O_CREAT | os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK,
        0o600,
    )
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            raise ValueError
        fcntl.flock(fd, fcntl.LOCK_EX)
        yield
    finally:
        os.close(fd)


def save(path, data):
    with tempfile.NamedTemporaryFile(dir=DIRECTORY, delete=False) as tmp:
        tmp.write(json.dumps(data).encode())
    try:
        os.replace(tmp.name, path)
    finally:
        Path(tmp.name).unlink(missing_ok=True)


def claim_path(tool, home, key):
    identity = json.dumps([str(SOCKET), tool, str(home), key]).encode()
    return DIRECTORY / (".claim-" + hashlib.sha256(identity).hexdigest())


def claim_at(path):
    if not os.path.lexists(path):
        return {}
    claim = read(path)
    if (
        not UUID.fullmatch(claim["token"])
        or not TERMINAL.fullmatch(claim["terminal"])
        or type(claim["created_ms"]) is not int
        or claim["created_ms"] <= 0
    ):
        raise ValueError
    return claim


def profile(tool, home):
    # Use the same names as workbench --list sessions.
    if tool == "agy":
        return "agy"
    if tool == "codex":
        return home.name.removeprefix(".")
    if home.name == ".claude":
        return "default"
    return (
        str(home)
        if home.name == ".claude-default"
        else home.name.removeprefix(".claude-")
    )


def matches(record, info):
    return (
        record.get("terminal") == info["address"]
        and record.get("socket") == str(SOCKET)
        and record.get("created_ms") == info["created_ms"]
    )


def running(info):
    if info and info["state"] == "live" and info["foreground"]:
        fg = info["foreground"]
        return info["created_ms"], info["pid"], fg["pid"], fg["name"], fg["cwd"]


def foreground_gone(address, pid):
    current = terminal(address)
    if not current:
        return False
    if current["state"] != "live" or (
        current["foreground"] and current["foreground"]["pid"] != pid
    ):
        return True
    # Core can still report the previous foreground just after /exit.
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return True
    return False


def snapshot(address, tool, boot, report):
    path = DIRECTORY / f"{address}.json"
    with locked(path):
        info = terminal(address)
        if not info:
            return
        old = read(path) if os.path.lexists(path) else {}
        if old and old.get("socket") != str(SOCKET):
            return
        if info["state"] == "removed":
            if old.get("terminal") == address:
                path.unlink()
            return
        if info["state"] == "finished":
            if matches(old, info):
                path.unlink()
            return
        fg = info["foreground"]
        if not fg:
            return
        if tool == "none":
            if (
                matches(old, info)
                and (old["boot"], old["pid"]) == (boot, info["pid"])
                and not old.get("pending")
                and fg["pid"] == info["pid"]
                and fg["name"] == "zsh"
            ):
                path.unlink()
            return
        if fg["name"] != tool:
            return
        starting = (
            old.get("pending") == "started"
            and old["boot"] == boot
            and old["pid"] == info["pid"]
            and old["tool"] == tool
        )
        try:
            file, key, cwd = identify(tool, fg)
            if cwd != fg["cwd"]:
                raise ValueError
            home = validate(tool, file, key, cwd)
        except sp.CalledProcessError as error:
            # Leave cleanup to the shell or close event.
            if (
                error.cmd[0] == "lsof"
                and no_lsof_match(error)
                and foreground_gone(address, fg["pid"])
            ):
                return
            raise
        except (ValueError, KeyError, TypeError, FileNotFoundError):
            # A live process can switch chats without switching PID. An
            # ambiguous replacement must not revive the last known ID.
            if old and not starting and running(terminal(address)) == running(info):
                path.unlink()
            return
        data = {
            "terminal": address,
            "socket": str(SOCKET),
            "created_ms": info["created_ms"],
            "boot": boot,
            "pid": info["pid"],
            "tool": tool,
            "file": str(file),
            "id": key,
            "cwd": cwd,
        }
        claim = claim_at(claim_path(tool, home, key))
        if claim:
            data["claim"] = claim["token"]
        # Recheck only before publishing an identity or changing a record.
        if data == old and not report:
            return
        if running(terminal(address)) != running(info):
            return
        if data != old:
            save(path, data)
        if report:
            return {
                "tool": tool,
                "profile": profile(tool, home),
                "id": key,
                "created_ms": info["created_ms"],
                "pid": fg["pid"],
            }


def busy(tool, home, key, file):
    files = [file]
    if tool == "claude":
        for session in home.glob("sessions/*.json"):
            if not session.stem.isdecimal() or not 0 < int(session.stem) < 2**31:
                continue
            try:
                os.kill(int(session.stem), 0)
            except (ProcessLookupError, PermissionError):
                # A PID from the previous boot can now belong to another user.
                continue
            if read(session).get("sessionId") == key:
                return True
    else:
        lock = (
            home / "thread-writer-locks" / f"{key}.lock"
            if tool == "codex"
            else AGY / f"presence/{key}.lock"
        )
        if lock.exists():
            files.append(lock)
    return not no_lsof_match(lsof("-t", "--", *files))


def resume_command(record, home):
    tool, file, key, cwd = (
        record["tool"],
        Path(record["file"]),
        record["id"],
        record["cwd"],
    )
    if busy(tool, home, key, file):
        raise RuntimeError("The session may still be open. Check the other terminals.")
    env = os.environ.copy()
    for name in ("CLAUDE_CONFIG_DIR", "CLAUDE_CODE_PLUGIN_CACHE_DIR", "CODEX_HOME"):
        env.pop(name, None)
    if tool == "codex":
        if home.name == ".codex":
            for name in ("auth.json", "config.toml"):
                path = home / name
                if path.is_symlink() or (
                    path.exists() and (not path.is_file() or path.stat().st_nlink != 1)
                ):
                    raise RuntimeError(f"Check that {path} is a separate file.")
        else:
            helper = Path(__file__).with_name("workbench-accounts.zsh")
            output(
                "zsh",
                "-f",
                "-c",
                'source "$1" && _workbench_codex_home_ready "$2"',
                "recovery",
                helper,
                home.name.removeprefix(".codex-"),
            )
            env["CODEX_HOME"] = str(home)
        args = ["--no-daemon", "resume"]
    elif tool == "claude":
        if home.name != ".claude":
            env["CLAUDE_CONFIG_DIR"] = str(home)
        args = ["--resume"]
    else:
        args = ["--conversation"]
    exe = shutil.which(tool)
    if not exe or not os.path.isabs(exe):
        raise RuntimeError(f"Check that {tool} is installed.")
    env["PWD"] = cwd
    return exe, [tool, *args, key], env


def input_waiting():
    # Canonical mode hides a partial line from select. Check without reading
    # or flushing it, and leave the terminal as the shell configured it.
    if not os.isatty(0):
        return False
    original = termios.tcgetattr(0)
    probe = original.copy()
    probe[3] &= ~termios.ICANON
    try:
        termios.tcsetattr(0, termios.TCSANOW, probe)
        return bool(select.select([0], [], [], 0)[0])
    finally:
        termios.tcsetattr(0, termios.TCSANOW, original)


def resume(path, record):
    tool, key = record["tool"], record["id"]
    home = validate(tool, Path(record["file"]), key, record["cwd"])
    marker = claim_path(tool, home, key)
    with locked(marker):
        # A claim supersedes all earlier snapshots of this conversation,
        # including old records without a token. A new verified snapshot
        # observes the token. The owner can retry after an interrupted exec.
        prior = claim_at(marker)
        owner = {"terminal": record["terminal"], "created_ms": record["created_ms"]}
        if "claim" in record and (not prior or not UUID.fullmatch(record["claim"])):
            raise ValueError
        same_owner = (
            prior.get("terminal") == record["terminal"]
            and prior.get("created_ms") == record["created_ms"]
        )
        if not same_owner and prior.get("token") != record.get("claim"):
            path.unlink()
            return
        command = resume_command(record, home)
        os.chdir(record["cwd"])
        if input_waiting():
            path.unlink()
            return
        token = str(uuid4())
        save(marker, owner | {"token": token})
        record["claim"] = token
        save(path, record | {"pending": "started"})
        os.execve(*command)


def shell(action, address, boot):
    path = DIRECTORY / f"{address}.json"
    with locked(path):
        info = root_shell(address, action)
        if not info:
            return
        if not path.exists():
            if action == "retry":
                raise RuntimeError("No saved session for this terminal.")
            return
        record = read(path)
        if not matches(record, info):
            return
        if (
            not UUID.fullmatch(record["boot"])
            or type(record["pid"]) is not int
            or record["pid"] <= 0
            or record.get("pending") not in (None, "started", "retry")
        ):
            raise ValueError
        same = (record["boot"], record["pid"]) == (boot, info["pid"])
        pending = record.get("pending")
        if action in ("clear", "failed", "retire"):
            if same and action == "failed":
                save(path, record | {"pending": "retry"})
            elif (same or action == "retire") and pending != "retry":
                path.unlink()
            return
        if same and not (action == "retry" and pending == "retry"):
            return
        if action == "restore" and pending == "retry":
            return
        record.update(boot=boot, pid=info["pid"])
        try:
            resume(path, record)
        except ERRORS:
            save(path, record | {"pending": "retry"})
            raise


def main(action, *args):
    socket = os.environ.get("HC_TERMINAL_SOCKET")
    if socket and Path(socket).resolve() != SOCKET:
        return
    DIRECTORY.mkdir(mode=0o700, parents=True, exist_ok=True)
    if DIRECTORY.is_symlink():
        raise ValueError
    boot = output("sysctl", "-n", "kern.bootsessionuuid").strip().lower()
    if not UUID.fullmatch(boot):
        raise ValueError
    if action == "snapshot":
        report = args[:1] == ("--report",)
        failed = []
        verified = {}
        for arg in args:
            address, _, tool = arg.partition(":")
            if TERMINAL.fullmatch(address) and tool in (
                "claude",
                "codex",
                "agy",
                "none",
            ):
                try:
                    identity = snapshot(address, tool, boot, report)
                    if identity:
                        verified[address] = identity
                except ERRORS:
                    failed.append(address)
        if report:
            print(json.dumps({"failed": failed, "verified": verified}))
        if failed:
            print(
                "Could not update all recovery records. Check Herdr Core and the state folder.",
                file=sys.stderr,
            )
            sys.exit(1)
    elif not args and action in ("restore", "retry", "clear", "failed", "retire"):
        address = os.environ.get("HC_TERMINAL_ID", "")
        if TERMINAL.fullmatch(address):
            shell(action, address, boot)


if __name__ == "__main__":
    try:
        main(*sys.argv[1:])
    except ERRORS as error:
        if sys.argv[1:2] in (["restore"], ["retry"]):
            reason = (
                str(error)
                if isinstance(error, RuntimeError)
                else "Check Herdr, the account and the saved folder."
            )
            print(f"Workbench could not resume. {reason}", file=sys.stderr)
        sys.exit(1)

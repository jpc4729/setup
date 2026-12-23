"""Exercise Herdr recovery with isolated terminal, process and session data."""

import json
import os
import select
import sqlite3
import subprocess as sp
import sys
import tempfile
from contextlib import closing
from pathlib import Path
from uuid import UUID

SCRIPT = Path(__file__).resolve().parents[1] / "helpers/workbench-recovery.py"
BOOT, OTHER_BOOT, CLAUDE, CODEX, CHILD, AGY = (str(UUID(int=n)) for n in range(1, 7))


def put(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    return path


def main(home):
    folder = home / "repo $(touch oops)"
    folder.mkdir()
    state = home / "state"
    records = state / "workbench/recovery"
    env = {
        "HOME": str(home),
        "PATH": f"{home}:/bin:/usr/bin",
        "XDG_STATE_HOME": str(state),
        "HC_TERMINAL_ID": "t1",
        "BOOT": BOOT,
        "CODEX_HOME": "/wrong",
        "CLAUDE_CONFIG_DIR": "/wrong",
        "CLAUDE_CODE_PLUGIN_CACHE_DIR": "/wrong",
    }

    def fake(name, script):
        put(home / name, "#!/bin/sh\nset -eu\n" + script).chmod(0o700)

    fake("sysctl", 'test "$*" = "-n kern.bootsessionuuid"\necho "$BOOT"')
    fake(
        "hc",
        """
test "$1" = get && test "$3" = --json
if test -n "${COUNT-}"; then echo "$2" >> "$HOME/calls"; fi
if test "$2" = tgone; then echo '{"error":{"kind":"not_found"}}' >&2; exit 3; fi
cat "$HOME/$2"
if test -e "$HOME/next"; then mv "$HOME/next" "$HOME/$2"; fi
""",
    )
    fake(
        "lsof",
        """
if test -n "${PAUSE-}"; then
    echo ready > "$HOME/ready"
    read -r release < "$HOME/release"
fi
if test -n "${LSOF_STDERR-}"; then echo PRIVATE >&2; fi
if test -n "${LSOF_STDOUT-}"; then echo PRIVATE; fi
if test -n "${LSOF_EXIT-}"; then exit "$LSOF_EXIT"; fi
if test "$3" = -p; then cat "$HOME/files-$4"; exit; fi
if test -n "${BUSY-}"; then echo 42; exit; fi
exit 1
""",
    )
    for tool in ("claude", "codex", "agy"):
        fake(
            tool,
            """
test -z "${CLAUDE_CODE_PLUGIN_CACHE_DIR-}"
printf '%s\\n' "${0##*/}" "$PWD" "${CLAUDE_CONFIG_DIR-}" "${CODEX_HOME-}" "$@" >> "$HOME/log"
exit "${EXIT-0}"
""",
        )

    def terminal(address, name="zsh", pid=0, root=None, **fields):
        root = root or os.getpid()
        current = {
            "address": address,
            "state": "live",
            "keep": True,
            "pid": root,
            "created_ms": 123,
            "labels": {"herdr.space": "s1", "herdr.tab": "tab1"},
            "foreground": {
                "name": name,
                "pid": pid or root,
                "cwd": str(folder),
                "argv": [name, "PRIVATE"],
            },
        }
        put(home / address, json.dumps(current | fields))

    def run(*args, fail=False, stdin=sp.DEVNULL, guard=False, **settings):
        command = [sys.executable, "-I"]
        if guard:
            command.extend(
                [
                    "-c",
                    """
import os, runpy, sys
directory = os.path.join(os.environ["XDG_STATE_HOME"], "workbench/recovery")
def guard(event, args):
    if event == "os.scandir" and args[0] == directory:
        raise AssertionError("scanned all recovery records")
    if event == "open" and args[0] == directory + "/t5.json":
        raise AssertionError("read an unrelated recovery record")
sys.addaudithook(guard)
sys.argv.pop(0)
runpy.run_path(sys.argv[0], run_name="__main__")
""",
                ]
            )
        result = sp.run(
            [*command, SCRIPT, *args],
            env=env | settings,
            stdin=stdin,
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
        assert bool(result.returncode) == fail, (args, result)
        assert "Traceback" not in result.stderr and "PRIVATE" not in result.stderr
        if "--report" in args:
            return json.loads(result.stdout)
        assert not result.stdout
        return result.stderr

    def rollout(key, source="cli", owner=".codex-reserve"):
        start = {
            "type": "session_meta",
            "payload": {"id": key, "source": source, "cwd": str(folder)},
        }
        return put(
            home
            / owner
            / f"sessions/2026/01/02/rollout-2026-01-02T00-00-00-{key}.jsonl",
            json.dumps(start) + "\nPRIVATE\n",
        )

    profile = home / ".claude-work"
    session = put(
        profile / "sessions/111111.json",
        json.dumps(
            {
                "pid": 111111,
                "sessionId": CLAUDE,
                "cwd": str(folder),
                "kind": "interactive",
            }
        ),
    )
    transcript = put(profile / f"projects/repo/{CLAUDE}.jsonl", "PRIVATE\n")
    main_thread = rollout(CODEX)
    subagent = rollout(CHILD, {"subagent": {}})
    opened = put(
        home / "files-222222", f"n{subagent}\nn{main_thread}\nn{main_thread}\n"
    )
    agy = home / ".gemini/antigravity-cli"
    db = put(agy / f"conversations/{AGY}.db", "")
    presence = put(agy / f"presence/{AGY}.lock", "")
    put(home / "files-333333", f"n{presence}\n")
    with closing(sqlite3.connect(agy / "conversation_summaries.db")) as index:
        index.execute(
            "CREATE TABLE conversation_summaries "
            "(conversation_id, workspace_uris, nesting_depth, parent_conversation_id)"
        )
        index.execute(
            "INSERT INTO conversation_summaries VALUES (?, ?, 0, '')",
            (AGY, json.dumps([folder.as_uri()])),
        )
        index.commit()

    terminal("t1", "claude", 111111)
    terminal("t2", "codex", 222222, root=12345)
    terminal("t3", "agy", 333333, root=12345)
    run("snapshot", "t1:claude", "t2:codex", "t3:agy")
    one, two, three = (records / f"t{n}.json" for n in (1, 2, 3))
    for path, key in [(one, CLAUDE), (two, CODEX), (three, AGY)]:
        assert key in path.read_text() and "PRIVATE" not in path.read_text()
        assert path.stat().st_mode & 0o777 == 0o600
    assert records.stat().st_mode & 0o777 == 0o700
    assert CHILD not in two.read_text()
    log = home / "log"
    run("snapshot", "t2:codex", COUNT="1")
    assert (home / "calls").read_text().splitlines() == ["t2"]

    # Only the private report exposes verified identities, even in a batch
    # with an unavailable terminal. No command line or transcript is included.
    report = run(
        "snapshot",
        "--report",
        "t1:claude",
        "tmissing:none",
        "t2:codex",
        "t3:agy",
        fail=True,
    )
    assert report == {
        "failed": ["tmissing"],
        "verified": {
            "t1": {
                "tool": "claude",
                "profile": "work",
                "id": CLAUDE,
                "created_ms": 123,
                "pid": 111111,
            },
            "t2": {
                "tool": "codex",
                "profile": "codex-reserve",
                "id": CODEX,
                "created_ms": 123,
                "pid": 222222,
            },
            "t3": {
                "tool": "agy",
                "profile": "agy",
                "id": AGY,
                "created_ms": 123,
                "pid": 333333,
            },
        },
    }

    # Codex can exit between hc get and lsof. Core may still report the
    # old process, show the shell again, or have closed the terminal.
    saved = two.read_bytes()
    with sp.Popen(["true"]) as child:
        terminal("t2", "codex", child.pid)
    run("snapshot", "t2:codex", LSOF_EXIT="1")
    assert "recovery records" in run("snapshot", "t2:codex", LSOF_EXIT="2", fail=True)
    run("snapshot", "t2:codex", LSOF_EXIT="1", LSOF_STDERR="1", fail=True)
    run("snapshot", "t2:codex", LSOF_EXIT="1", LSOF_STDOUT="1", fail=True)

    # Use a live PID to check that only a confirmed change stops the warning.
    def recheck(warn, **change):
        terminal("t2", root=os.getppid(), **change)
        (home / "t2").rename(home / "next")
        terminal("t2", "codex", os.getpid(), root=os.getppid())
        run("snapshot", "t2:codex", LSOF_EXIT="1", fail=warn)
        assert two.read_bytes() == saved

    recheck(warn=False)  # back at the root shell
    recheck(warn=False, state="finished", reason="exited")
    recheck(warn=True, name="codex", pid=os.getpid())
    recheck(warn=True, foreground=None)
    recheck(warn=True, keep=False)

    # A disconnect, a delayed "gone" while an agent lives, and a new root
    # before its first prompt must all preserve the same record.
    terminal("t2", "codex", 222222, root=12345)
    gone = put(records / "tgone.json", two.read_text().replace('"t2"', '"tgone"'))
    run("snapshot", "tgone:none", "t2:none")
    assert not gone.exists()
    (home / "t2").unlink()
    assert "recovery records" in run("snapshot", "t2:none", fail=True)
    terminal("t2")
    run("snapshot", "t2:none")
    run("clear", HC_TERMINAL_ID="t2")
    assert two.read_bytes() == saved
    terminal("t1")
    run("restore")
    assert not log.exists()
    terminal("t1", root=54321)
    run("restore")
    assert not log.exists()

    # Native resume and queued shell input both supersede the prior boot.
    terminal("t1")
    original = one.read_bytes()
    run("retire", BOOT=OTHER_BOOT)
    assert not one.exists()
    one.write_bytes(original)
    master, slave = os.openpty()
    with (
        os.fdopen(slave, "r+b", buffering=0) as tty,
        os.fdopen(master, "r+b", buffering=0) as pane,
    ):
        pane.write(b"pending data")
        run("restore", BOOT=OTHER_BOOT, stdin=tty)
        assert not log.exists() and not one.exists()
        pane.write(b"\n")
        assert select.select([tty], [], [], 1)[0] and tty.read(64) == b"pending data\n"
    one.write_bytes(original)

    # Same PID on another boot, with a stale Claude process file.
    put(home / ".claude-other/sessions/2147483646.json", "{")
    put(home / ".claude-other/sessions/1.json", json.dumps({"sessionId": CHILD}))
    terminal("t1")
    (home / "t1").rename(home / "next")
    terminal("t1", foreground=None)
    startup = json.loads((home / "t1").read_text())
    del startup["foreground"]
    put(home / "t1", json.dumps(startup))
    env["BOOT"] = OTHER_BOOT
    run("restore")
    assert log.read_text().splitlines() == [
        "claude",
        str(folder),
        str(profile),
        "",
        "--resume",
        CLAUDE,
    ]
    run("restore")
    assert len(log.read_text().splitlines()) == 6
    (home / "t1").rename(home / "next")
    terminal("t1", "claude", 111111)
    run("clear")
    assert not one.exists()
    env["BOOT"] = BOOT
    env["HC_TERMINAL_ID"] = "t2"
    log.unlink()
    two.write_text(json.dumps(json.loads(saved) | {"boot": None, "pid": -1}))
    assert run("restore", fail=True)
    two.write_bytes(saved)
    # Only this terminal and generation may claim the session.
    for fields in [
        {"parent": "t3"},
        {"keep": False},
        {"machine": "other"},
        {"created_ms": 999},
        {"labels": {}},
        {"state": "finished"},
        {"name": "codex", "pid": 222222},
    ]:
        terminal("t2", **fields)
        run("restore")
    terminal("t2")
    run("restore", HC_TERMINAL_SOCKET="/other/socket")
    assert not log.exists() and two.read_bytes() == saved
    config = home / ".codex-reserve/config.toml"
    config.symlink_to(main_thread)
    assert run("restore", fail=True)
    config.unlink()
    assert run("retry", fail=True, BUSY="1")
    folder.rmdir()
    assert run("retry", fail=True)
    folder.mkdir()
    assert not log.exists()
    run("retry", fail=True, EXIT="3")
    (home / "t2").rename(home / "after")
    terminal("t2", "codex", 222222)
    opened.write_text("")
    run("snapshot", "t2:codex")
    assert two.exists()
    (home / "after").rename(home / "next")
    run("failed")
    run("clear")
    run("snapshot", "t2:none")
    run("restore")
    expected = [
        "codex",
        str(folder),
        "",
        str(home / ".codex-reserve"),
        "--no-daemon",
        "resume",
        CODEX,
    ]
    assert log.read_text().splitlines() == expected
    run("retry")
    assert log.read_text().splitlines() == expected * 2
    run("clear")
    assert not two.exists()

    # A primary session must not resume with another account's login or config.
    primary = rollout(CODEX, owner=".codex")
    opened.write_text(f"n{primary}\n")
    terminal("t2", "codex", 222222, root=12345)
    run("snapshot", "t2:codex")
    terminal("t2")
    log.unlink()
    shared = put(home / ".codex-reserve/auth.json", "{}")
    auth = home / ".codex/auth.json"
    auth.symlink_to(shared)
    run("restore", fail=True)
    auth.unlink()
    os.link(shared, home / ".codex/config.toml")
    run("retry", fail=True)
    assert not log.exists()
    (home / ".codex/config.toml").unlink()
    run("retry")
    assert log.read_text().splitlines() == [
        "codex",
        str(folder),
        "",
        "",
        "--no-daemon",
        "resume",
        CODEX,
    ]
    run("clear")

    # Same ID in two verified homes. Two shells also race for the reserve copy.
    for address, file in (("t2", primary), ("t6", main_thread), ("t7", main_thread)):
        terminal(address, "codex", 222222, root=12345)
        opened.write_text(f"n{file}\n")
        run("snapshot", f"{address}:codex")
        terminal(address)
    log.unlink()
    run("restore")
    run("clear")
    with sp.Popen(
        [sys.executable, "-I", SCRIPT, "restore"],
        stdin=sp.DEVNULL,
        env=env | {"HC_TERMINAL_ID": "t6"},
    ) as other:
        run("restore", HC_TERMINAL_ID="t7")
        assert other.wait(timeout=5) == 0
    assert (
        log.read_text().splitlines()
        == ["codex", str(folder), "", "", "--no-daemon", "resume", CODEX] + expected
    )
    for address in ("t6", "t7"):
        run("clear", HC_TERMINAL_ID=address)

    # Two records for one lost conversation must start just one process.
    terminal("t3")
    terminal("t4")
    broken = put(records / "t5.json", "{")
    put(records / "t4.json", three.read_text().replace('"t3"', '"t4"')).chmod(0o600)
    log.unlink()
    # An unrelated stalled snapshot cannot hold up a restore. A restore must
    # not even enumerate the other recovery records to suppress duplicates.
    terminal("t2", "codex", 222222)
    for fifo in ("ready", "release"):
        os.mkfifo(home / fifo)
    with (
        (home / "ready").open("r+b", buffering=0) as ready,
        (home / "release").open("r+b", buffering=0) as release,
        sp.Popen(
            [sys.executable, "-I", SCRIPT, "snapshot", "t2:codex"],
            stdin=sp.DEVNULL,
            env=env | {"PAUSE": "1"},
        ) as stalled,
    ):
        assert select.select([ready], [], [], 3)[0]
        try:
            run("restore", HC_TERMINAL_ID="t3", guard=True)
        finally:
            release.write(b"go\n")
        assert stalled.wait(timeout=5) == 0
    terminal("t2")
    run("clear")
    run("clear", HC_TERMINAL_ID="t3")
    run("restore", HC_TERMINAL_ID="t4")
    assert log.read_text().splitlines() == [
        "agy",
        str(folder),
        "",
        "",
        "--conversation",
        AGY,
    ]
    assert not three.exists()
    broken.unlink()

    # No guess for another profile, ambiguous main threads, foreign folders,
    # incomplete or oversized metadata, or a process gone during discovery.
    terminal("t1", "claude", 111111)
    duplicate = put(home / ".claude/sessions/111111.json", session.read_text())
    terminal("t2", "codex", 222222)
    opened.write_text(f"n{main_thread}\nn{primary}\n")
    assert run("snapshot", "--report", "t2:codex") == {"failed": [], "verified": {}}
    opened.write_text(f"n{main_thread}\nn{rollout(CHILD, owner='.codex')}\n")
    terminal("t3", "agy", 333333)
    put(home / "files-333333", f"n{db}\n")
    with closing(sqlite3.connect(agy / "conversation_summaries.db")) as index:
        index.execute("UPDATE conversation_summaries SET nesting_depth=1")
        index.commit()
    report = run(
        "snapshot", "--report", "t1:claude", "t2:codex", "t3:agy", "../t5:claude"
    )
    assert report == {"failed": [], "verified": {}}
    assert not list(records.glob("*.json"))
    duplicate.unlink()
    opened.write_text(f"n{main_thread}\n")
    row = main_thread.read_text()
    for invalid in ("{", " " * (2**20) + row, row.replace(str(folder), "/elsewhere")):
        main_thread.write_text(invalid)
        run("snapshot", "t2:codex")
        assert not two.exists()
    terminal("next")
    run("snapshot", "t1:claude")
    assert not one.exists()
    # A status change during capture leaves the identity valid. Starting a
    # session without a transcript must retire the prior ID, even on /clear.
    terminal("t1", "claude", 111111, status_ms=777)
    (home / "t1").rename(home / "next")
    terminal("t1", "claude", 111111, status_ms=111)
    run("snapshot", "t1:claude")
    assert one.exists()
    old = session.read_text()
    session.write_text(old.replace(CLAUDE, CHILD))
    run("snapshot", "t1:claude")
    assert not one.exists()
    session.write_text(old)
    for command in ("snapshot", "clear"):
        terminal("t1", "claude", 111111)
        run("snapshot", "t1:claude")
        assert one.exists()
        terminal("t1")
        if command == "clear":
            run("clear", HC_TERMINAL_ID="t1")
        else:
            run("snapshot", "t1:none")
        assert not one.exists()
    assert transcript.read_text() == "PRIVATE\n"


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        main(Path(tmp).resolve())

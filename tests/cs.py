"""Smoke-test the standalone cs command with real fzf and fake agents."""

import errno
import fcntl
import json
import os
import pty
import re
import select
import shutil
import signal
import struct
import subprocess
import sys
import termios
import time
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
THREAD = "01234567-89ab-7def-8123-456789abcdef"


def account(used, saved):
    """A logged-in .claude.json with limits at used percent, saved at the time saved."""
    resets = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() + 3600))
    window = {"utilization": used, "resets_at": resets}
    return {
        "oauthAccount": {"accountUuid": "account"},
        "cachedUsageUtilization": {
            "utilization": {"five_hour": window, "seven_day": window},
            "fetchedAtMs": int(saved * 1000),
        },
    }


def transcript(path, cwd, prompt):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(
            {"cwd": str(cwd), "lastPrompt": prompt},
            ensure_ascii=False,
            separators=(",", ":"),
        )
        + "\n",
        encoding="utf-8",
    )


def fake(tool, args):
    if tool == "claude" and args[:2] == ["-p", "/usage"]:
        # The limits refresh of cs: save new limits, as claude does.
        state = Path(os.environ["CLAUDE_CONFIG_DIR"]) / ".claude.json"
        state.write_text(
            json.dumps(account(int(os.environ["CS_TEST_USAGE"]), time.time()))
        )
        return
    if tool == "codex" and args == ["app-server"]:
        for line in sys.stdin:
            request = json.loads(line)
            if request["method"] == "initialize":
                result = {}
            elif request["method"] == "thread/list":
                result = {
                    "data": [
                        {
                            "id": THREAD,
                            "cwd": os.environ["CS_TEST_CWD"],
                            "updatedAt": int(time.time()),
                            "name": "Known Codex thread",
                        }
                    ]
                }
            else:
                assert request["method"] == "initialized", request
                continue
            print(json.dumps({"id": request["id"], "result": result}), flush=True)
        return
    if tool == "shell" and args:
        os.execvp("zsh", ["zsh", "-f", *args])
    assert tool in ("claude", "codex", "shell"), tool
    profile = os.environ.get("CLAUDE_CONFIG_DIR") if tool == "claude" else None
    with open(os.environ["CS_TEST_LOG"], "a", encoding="utf-8") as log:
        print(json.dumps([tool, os.getcwd(), profile, *args]), file=log)


def run_picker(command, env, args=(), key=b"", ready=lambda output: True):
    """Runs cs in a terminal and types key once fzf shows and ready(output) is true."""
    pid, tty = pty.fork()
    if not pid:
        fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 150, 0, 0))
        os.execve(command, ["cs", *args], env)

    output = b""
    deadline = time.monotonic() + 15
    try:
        while time.monotonic() < deadline:
            if key and "▌".encode() in output and ready(output):
                os.write(tty, key)
                key = b""
            if not select.select([tty], [], [], 0.05)[0]:
                continue
            try:
                data = os.read(tty, 65536)
            except OSError as error:
                if error.errno != errno.EIO:
                    raise
                break
            if not data:
                break
            output += data
        else:
            os.killpg(pid, signal.SIGKILL)
            raise AssertionError((args, output[-600:].decode(errors="replace")))
    finally:
        os.close(tty)
        _, status = os.waitpid(pid, 0)
    assert not key and status == 0, (
        args,
        status,
        output[-600:].decode(errors="replace"),
    )


def test(root):
    bin_dir = root / "scripts/bin"
    home = root / "downloads/home"
    checkout = home / ".local/src/acme/widgets/main"
    nested = checkout / "a folder"
    profile = home / ".claude-work"
    project = profile / "projects" / re.sub(r"[^a-zA-Z0-9]", "-", str(checkout))
    # A long path keeps the background profile refresh off in the fixture.
    tmp = root / "logs" / ("tmp-" + "x" * 60)
    for path in (bin_dir, nested, tmp, home / ".claude"):
        path.mkdir(parents=True, exist_ok=True)
    transcript(project / "claude-id.jsonl", checkout, "Known Claude transcript")
    for tool in (
        "awk",
        "chmod",
        "cp",
        "env",
        "fzf",
        "git",
        "jq",
        "mkdir",
        "mktemp",
        "mv",
        "rg",
        "rm",
        "touch",
        "zsh",
    ):
        command = shutil.which(tool)
        assert command, f"{tool} is needed for this test"
        (bin_dir / tool).symlink_to(command)
    (bin_dir / "python3").symlink_to(sys.executable)
    # Like the demo, cs may be symlinked without a second link for its helper.
    (bin_dir / "cs").symlink_to(REPO / "bin/cs")
    fake_tool = bin_dir / "claude"
    fake_tool.write_text(
        '#!/bin/sh\nexec "$CS_TEST_PYTHON" -I "$CS_TEST_SCRIPT" "${0##*/}" "$@"\n'
    )
    fake_tool.chmod(0o755)
    (bin_dir / "shell").symlink_to(fake_tool)
    log = root / "logs/dispatch"
    env = {
        "PATH": str(bin_dir),
        "HOME": str(home),
        "TMPDIR": str(tmp),
        "TERM": "xterm-256color",
        "SHELL": str(bin_dir / "shell"),
        "CS_LAYOUT": "flat",
        "FZF_DEFAULT_OPTS": "--expect=alt-enter",
        "CLAUDE_CONFIG_DIR": "inherited",
        "CS_TEST_CWD": str(nested),
        "CS_TEST_LOG": str(log),
        "CS_TEST_PYTHON": sys.executable,
        "CS_TEST_SCRIPT": str(Path(__file__).resolve()),
    }

    def case(
        want,
        args=(),
        key=b"",
        command=bin_dir / "cs",
        env=env,
        ready=lambda output: True,
    ):
        run_picker(command, env, args, key, ready)
        got = (
            [json.loads(line) for line in log.read_text().splitlines()]
            if log.exists()
            else []
        )
        assert got == [want], got
        log.unlink()

    def rows(env, prelude=""):
        """The fields of each row of _cs_rows for the checkouts in HOME."""
        run = subprocess.run(
            [
                "zsh",
                "-f",
                "-c",
                prelude + 'source "$1" --cs-key; src=$HOME/.local/src;'
                ' _cs_rows $src flat "" "" $src/*/*/*(N/)',
                "zsh",
                bin_dir / "cs",
            ],
            env=env,
            capture_output=True,
            text=True,
            check=True,
        )
        assert not run.stderr, run.stderr
        return [row.split("\t") for row in run.stdout.split("\0") if row]

    # A running session has no resume row, also beside a sessions file that does
    # not parse, and a pid that is not positive names no running session.
    sessions = home / ".claude/sessions"
    sessions.mkdir()
    (sessions / "0.json").write_text('{"pid": 1, "sessionId": "')
    resume = ["r", str(project / "claude-id.jsonl")]
    for pid, shown in ((os.getpid(), False), (0, True), (-1, True)):
        (sessions / "1.json").write_text(
            json.dumps({"pid": pid, "sessionId": "claude-id"})
        )
        found = resume in [row[:2] for row in rows(env)]
        assert found == shown, (pid, found)
        (sessions / "0.json").unlink(missing_ok=True)
    shutil.rmtree(sessions)

    # Claude Code names a project folder with - for each character outside a-z,
    # A-Z and 0-9, so the é of this HOME is one -.
    accented = root / "downloads/josé"
    place = accented / ".local/src/acme/widgets/main"
    place.mkdir(parents=True)
    saved = (
        accented
        / ".claude/projects"
        / re.sub(r"[^a-zA-Z0-9]", "-", str(place))
        / "accented.jsonl"
    )
    transcript(saved, place, "Accented home")
    found = rows({**env, "HOME": str(accented), "LANG": "en_US.UTF-8"})
    assert [row[1] for row in found if row[0] == "r"] == [str(saved)], found

    # The limits refresh moves the preselection only with the prompt that shows it.
    # a has old limits and b new ones, and the refresh finds a at 90%: with no curl
    # Enter starts a, which the prompt still shows, and with curl b.
    refreshed = root / "refresh"
    place = refreshed / ".local/src/acme/widgets/main"
    place.mkdir(parents=True)
    with_curl = root / "scripts/curl"
    with_curl.mkdir()
    (with_curl / "curl").symlink_to(shutil.which("curl"))
    # A short TMPDIR, as cs starts the refresh only when fzf's socket path fits.
    short = root / "t"
    short.mkdir()
    for path, name in ((bin_dir, "a"), (f"{with_curl}:{bin_dir}", "b")):
        for home_name, used, at in (
            ("a", 10, time.time() - 3600),
            ("b", 50, time.time()),
        ):
            state = refreshed / f".claude-{home_name}/.claude.json"
            state.parent.mkdir(exist_ok=True)
            state.write_text(json.dumps(account(used, at)))
        shutil.rmtree(refreshed / ".cache", ignore_errors=True)
        prompt = f"{name} {10 if name == 'a' else 50} ❯".encode()
        case(
            ["claude", str(place), str(refreshed / f".claude-{name}")],
            key=b"\r",
            env={
                **env,
                "PATH": str(path),
                "HOME": str(refreshed),
                "TMPDIR": str(short),
                "CS_TEST_USAGE": "90",
            },
            ready=lambda output, prompt=prompt: (
                any(short.glob("*/ended")) and prompt in output
            ),
        )

    case(
        ["claude", str(checkout), str(profile), "--verbose"],
        ("--work", "--verbose"),
        b"\r",
    )
    case(
        ["claude", str(checkout), None],
        ("--config", str(home / ".claude")),
        b"\r",
    )
    case(
        ["claude", str(checkout), str(profile), "--resume", "claude-id"],
        ("Known Claude transcript",),
    )
    case(["shell", str(checkout), None], key=b"\x14")

    (bin_dir / "codex").symlink_to(fake_tool)
    case(["codex", str(checkout), None], ("--work", "--verbose"), key=b"\x07")
    case(
        ["codex", str(nested), None, "resume", THREAD],
        ("Known Codex thread", "--work", "--verbose"),
    )
    # The codex row: --codex or tab selects it, and Enter starts Codex with none of
    # the claude args. A Claude resume keeps the profile that owns it, with no copy.
    case(["codex", str(checkout), None], ("--codex", "--verbose"), b"\r")
    case(["codex", str(checkout), None], ("--work", "--verbose"), b"\t\r")
    case(
        ["claude", str(checkout), str(profile), "--resume", "claude-id"],
        ("Known Claude transcript", "--codex"),
    )
    assert not (home / ".claude-codex").exists()
    # A shell function named python3, such as one from a .zshenv, does not run.
    found = rows(env, "python3() { print -u2 function ran; }; ")
    assert [row[1] for row in found if row[0] == "x"] == [THREAD], found

    # An update that replaces cs while it shows leaves the keys of that cs as they were.
    copy = root / "copy"
    copy.mkdir()
    for name in ("cs", "cs-codex.py"):
        shutil.copy(REPO / "bin" / name, copy / name)

    def update(output):
        (copy / "new").write_text("_cs_key() { print -r -- abort; }\n")
        (copy / "new").replace(copy / "cs")
        return True

    case(["codex", str(checkout), None], key=b"\x07", command=copy / "cs", ready=update)
    # The tree shows a separate repo row once it has two checkouts.
    (checkout.parent / "feature").mkdir()
    env["CS_LAYOUT"] = "tree"
    case(["codex", str(checkout.parent), None], key=b"\x07")

    (tmp / "open").touch()
    action = subprocess.check_output(
        [
            "zsh",
            "-f",
            "-c",
            'source "$1" --cs-key; _cs_key "$2" codex c',
            "zsh",
            bin_dir / "cs",
            tmp,
        ],
        env=env,
        text=True,
    )
    assert action == "print(ctrl-g)+accept\n", action
    assert not log.exists()


if __name__ == "__main__":
    if len(sys.argv) > 1:
        fake(sys.argv[1], sys.argv[2:])
    else:
        scratch = Path(
            subprocess.check_output(
                [REPO / "bin/scratch", "cs-test"], cwd=REPO, text=True
            ).strip()
        ).resolve()
        try:
            test(scratch)
        finally:
            shutil.rmtree(scratch)

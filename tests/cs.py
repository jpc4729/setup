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


def fake(tool, args):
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


def run_picker(bin_dir, env, args=(), key=b""):
    pid, tty = pty.fork()
    if not pid:
        fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 150, 0, 0))
        os.execve(bin_dir / "cs", ["cs", *args], env)

    output = b""
    deadline = time.monotonic() + 8
    try:
        while time.monotonic() < deadline:
            if key and "▌".encode() in output:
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
    transcript = profile / "projects" / re.sub(r"[^a-zA-Z0-9]", "-", str(checkout))
    # A long path keeps the background profile refresh off in the fixture.
    tmp = root / "logs" / ("tmp-" + "x" * 60)
    for path in (bin_dir, nested, transcript, tmp, home / ".claude"):
        path.mkdir(parents=True, exist_ok=True)
    (transcript / "claude-id.jsonl").write_text(
        json.dumps(
            {"cwd": str(checkout), "lastPrompt": "Known Claude transcript"},
            separators=(",", ":"),
        )
        + "\n"
    )
    for tool in (
        "awk",
        "chmod",
        "cp",
        "env",
        "fzf",
        "git",
        "jq",
        "mktemp",
        "mv",
        "rg",
        "rm",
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

    def case(want, args=(), key=b""):
        run_picker(bin_dir, env, args, key)
        got = (
            [json.loads(line) for line in log.read_text().splitlines()]
            if log.exists()
            else []
        )
        assert got == [want], got
        log.unlink()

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

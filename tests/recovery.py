"""Exercise login and the actual Zsh prompt hooks without launching Herdr or an agent."""

import os
import plistlib
import select
import shutil
import subprocess as sp
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SHELL = ROOT / "herdr-app/workbench-cli/helpers/workbench-shell.zsh"


def login():
    plist = ROOT / "herdr-app/workbench-cli/com.jpc4729.herdr-login.plist"
    job = plistlib.loads(plist.read_bytes())
    assert job["Label"] == plist.stem
    assert job["RunAtLoad"] is True and "KeepAlive" not in job
    assert job["LimitLoadToSessionType"] == "Aqua"
    shell, option, script = job["ProgramArguments"]
    assert [shell, option] == ["/bin/sh", "-c"]
    assert (
        script
        == "[ ! -x /Applications/Herdr.app/Contents/MacOS/Herdr ] || exec /usr/bin/open -g /Applications/Herdr.app"
    )


def prompts(home):
    helpers = home / ".local/bin"
    helpers.mkdir(parents=True)
    shutil.copyfile(SHELL, helpers / SHELL.name)
    (home / ".zshrc").write_text("""
unsetopt zle prompt_cr prompt_sp
export ROOT_SHELL=$$
export PATH="$HOME/.local/bin:$PATH"
herdr() { return 1 }
source "$HOME/.local/bin/workbench-shell.zsh"
source "$HOME/.local/bin/workbench-shell.zsh"
PS1='ready> '
""")
    python = helpers / "python3"
    python.write_text("""#!/bin/sh
set -eu
[ -t 0 ] && [ -t 1 ] && [ -t 2 ] && [ "$PPID" = "$ROOT_SHELL" ] || exit 1
[ "$#" -eq 3 ] && [ "$1" = -I ] && [ "$2" = "$HOME/.local/bin/workbench-recovery.py" ] || exit 1
echo "$3" >> "$HOME/calls"
if [ "$3" = restore ] && [ -n "${FAIL-}" ]; then
    echo "agent failed" >&2
    exit 42
fi
""")
    python.chmod(0o755)
    calls = home / "calls"

    def run(*commands, saved=True, native=False, queued=False, **env):
        calls.write_text("")
        record = (
            Path(env.get("XDG_STATE_HOME", home / ".local/state"))
            / "workbench/recovery/t1.json"
        )
        record.parent.mkdir(parents=True, exist_ok=True)
        record.unlink(missing_ok=True)
        if saved:
            record.touch()
        args = ["zsh", "-i"]
        if native:
            args += [
                "-lc",
                '__resume() { print native >> "$HOME/calls"; }; __resume; exec zsh -i',
            ]
        master, slave = os.openpty()
        # Close the master first. Otherwise macOS waits for unread terminal output.
        with (
            os.fdopen(slave, "r+b", buffering=0) as tty,
            os.fdopen(master, "r+b", buffering=0) as pane,
        ):
            if queued:
                pane.write(b'print queued >> "$HOME/calls"\n')
            settings = {
                "HOME": str(home),
                "PATH": os.environ["PATH"],
                "HC_SCOPE": "one",
                "HC_TERMINAL_ID": "t1",
                **env,
            }
            with sp.Popen(
                args,
                stdin=tty,
                stdout=tty,
                stderr=tty,
                env=settings,
                cwd=home,
                start_new_session=True,
            ) as shell:
                output = b""
                try:
                    for command in (*commands, "exit 0"):
                        chunk = b""
                        while b"ready> " not in chunk:
                            assert select.select([pane], [], [], 5)[0], (
                                args,
                                output,
                                chunk,
                            )
                            chunk += pane.read(4096)
                        output += chunk
                        pane.write(command.encode() + b"\n")
                    assert shell.wait(timeout=5) == 0
                finally:
                    if shell.poll() is None:
                        shell.kill()
        return calls.read_text().splitlines(), output

    attempts, output = run("true")
    assert attempts == ["restore", "clear", "clear"], (attempts, output)
    assert run(XDG_STATE_HOME=str(home / "custom state"))[0] == ["restore", "clear"]
    attempts, output = run("workbench-recover", FAIL="1")
    assert (
        attempts[0:3] == ["restore", "failed", "retry"] and "clear" in attempts[3:]
    ), attempts
    assert (
        b"agent failed" in output
        and b"workbench-recover" in output.split(b"ready> ")[0]
    ), output
    assert run(native=True)[0] == ["native", "retire"]
    calls_with_input, _ = run(queued=True)
    assert (
        calls_with_input[:2] == ["retire", "queued"]
        and "restore" not in calls_with_input
    )
    assert run(saved=False)[0] == []
    for name in (
        "SSH_TTY",
        "SSH_CONNECTION",
        "SSH_CLIENT",
        "TMUX",
        "HERDR_ENV",
        "HERDR_PANE_ID",
    ):
        assert not run(**{name: "other"})[0], name
    assert not run(HC_SCOPE="")[0]
    assert not run(HC_TERMINAL_ID="")[0]
    assert run("exec zsh -i")[0] == ["restore", "clear", "retire"]
    assert run("zsh -i", "exit")[0] == ["restore", "clear", "clear"]
    assert run("export HC_SCOPE=two; exec zsh -i")[0].count("restore") == 2


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder:
        prompts(Path(folder))
    login()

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
import sqlite3
import struct
import subprocess
import sys
import termios
import time
from contextlib import closing
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
HELPERS = REPO / "cs-view/helpers"
RENDERER = REPO / "cs-view/target/release/cs-view"
THREAD = "01234567-89ab-7def-8123-456789abcdef"
CONVERSATION = "12345678-89ab-4def-8123-456789abcdef"
CODEX_APPROVAL = "--ask-for-approval=on-request"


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
    if tool == "hc" and args == ["ls", "--json"]:
        print(os.environ["CS_TEST_TERMINALS"])
        return
    if tool == "herdr-app" and args == ["ls"]:
        print(os.environ["CS_TEST_WINDOW"])
        return
    if tool == "herdr":
        if args == ["agent", "list"]:
            print(os.environ["CS_TEST_AGENTS"])
            return
        if args[:2] == ["agent", "read"]:
            return
        assert args[:2] == ["agent", "focus"], args
    if tool == "claude" and args[:2] == ["-p", "/usage"]:
        # The limits refresh of cs: save new limits, as claude does.
        state = Path(os.environ["CLAUDE_CONFIG_DIR"]) / ".claude.json"
        state.write_text(
            json.dumps(account(int(os.environ["CS_TEST_USAGE"]), time.time()))
        )
        return
    if tool == "codex" and args == ["app-server"]:
        reserve = os.environ.get("CODEX_HOME") == str(Path.home() / ".codex-reserve")
        for line in sys.stdin:
            request = json.loads(line)
            if request["method"] == "initialize":
                result = {}
            elif request["method"] == "account/rateLimits/read":
                window = {"windowDurationMins": 300, "usedPercent": 81 if reserve else 42}
                result = {"rateLimits": {"primary": window}}
            elif request["method"] == "thread/list":
                result = {
                    "data": [
                        {
                            "id": THREAD,
                            "cwd": os.environ["CS_TEST_CWD"],
                            "updatedAt": int(time.time()),
                            "name": "Reserve thread" if reserve else "Known Codex thread",
                        }
                    ]
                }
            else:
                assert request["method"] == "initialized", request
                continue
            print(json.dumps({"id": request["id"], "result": result}), flush=True)
        return
    if tool == "agy" and args[:2] == ["conversations", "list"]:
        assert args[2:] == ["--limit", "0", "--sort", "age"]
        print("ID SIZE MODIFIED STATUS TITLE")
        print(CONVERSATION, "1.2 MB 2026-12-01 07:00 idle Known agy session")
        return
    if tool == "agy" and args == ["usage", "--json"]:
        bucket = {"id": "gemini-5h", "window": "5h", "remaining_fraction": 0.7}
        data = {"groups": [{"buckets": [bucket]}]}
        command = {"name": "usage", "data": data}
        print(json.dumps({"status": "SUCCESS", "command": command}))
        return
    if tool == "shell" and args:
        os.execvp("zsh", ["zsh", "-f", *args])
    assert tool in ("claude", "codex", "agy", "shell", "herdr", "herdr-app"), tool
    profile = os.environ.get("CLAUDE_CONFIG_DIR") if tool == "claude" else None
    if tool == "codex":
        profile = os.environ.get("CODEX_HOME")
    with open(os.environ["CS_TEST_LOG"], "a", encoding="utf-8") as log:
        print(json.dumps([tool, os.getcwd(), profile, *args]), file=log)


def run_picker(
    command,
    env,
    args=(),
    key=b"",
    ready=lambda output: True,
    expected_exit=0,
    cwd=None,
    pointer="▌",
    follow_up=(),
):
    """Send key when fzf is ready, then each follow-up key after its preview appears."""
    pid, tty = pty.fork()
    if not pid:
        fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 150, 0, 0))
        if cwd:
            os.chdir(cwd)
        os.execve(command, ["cs", *args], env)

    output = b""
    deadline = time.monotonic() + 15
    try:
        while time.monotonic() < deadline:
            if key and pointer.encode() in output and ready(output):
                os.write(tty, key)
                key = b""
            elif not key and follow_up and follow_up[0][0] in output:
                assert not Path(env["CS_TEST_LOG"]).exists(), "cs launched before Enter"
                os.write(tty, follow_up[0][1])
                follow_up = follow_up[1:]
                output = b""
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
    assert (
        not key and not follow_up and os.waitstatus_to_exitcode(status) == expected_exit
    ), (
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
        "bash",
        "cat",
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
        "stty",
        "tail",
        "touch",
        "zsh",
    ):
        command = shutil.which(tool)
        assert command, f"{tool} is needed for this test"
        (bin_dir / tool).symlink_to(command)
    (bin_dir / "python3").symlink_to(sys.executable)
    # A link to the checkout's cs needs no second link for each helper.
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
        cwd=None,
        pointer="▌",
        follow_up=(),
    ):
        def loaded(output):
            return not any(Path(env["TMPDIR"]).glob("*/loading")) and ready(output)

        run_picker(
            command,
            env,
            args,
            key,
            loaded,
            cwd=cwd,
            pointer=pointer,
            follow_up=follow_up,
        )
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
                prelude + 'CS_STANDALONE=1; source "$1"; src=$HOME/.local/src;'
                ' _cs_rows $src flat "" "" $src/*/*/*(N/)',
                "zsh",
                HELPERS / "cs-data.zsh",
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
        prompt = f"{name} {10 if name == 'a' else 50}% ❯".encode()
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

    # cs --here works in any folder: Enter starts the profile with the lowest use
    # there, with the claude args, and Enter on a saved session of the folder
    # resumes it with its owner. Esc starts nothing.
    here = root / "here"
    notes = here / "my notes"
    notes.mkdir(parents=True)
    for home_name, used in (("high", 60), ("low", 20)):
        state = here / f".claude-{home_name}/.claude.json"
        state.parent.mkdir()
        state.write_text(json.dumps(account(used, time.time())))
    saved = (
        here
        / ".claude-high/projects"
        / re.sub(r"[^a-zA-Z0-9]", "-", str(notes))
        / "here-id.jsonl"
    )
    transcript(saved, notes, "Tidy the notes")
    here_env = {**env, "HOME": str(here)}

    # The Herdr app reads these lists and starts a profile without a terminal.
    def direct(*args, env=here_env, cwd=notes, error=None, command=bin_dir / "cs"):
        run = subprocess.run(
            [command, *args],
            env=env,
            cwd=cwd,
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
        assert run.returncode == (1 if error else 0), run
        assert run.stderr == (f"cs: {error}\n" if error else ""), run
        return [row.split("\t") for row in run.stdout.splitlines()]

    # An installed copy needs its sibling renderer only for the two pickers.
    copy = root / "scripts/installed"
    copy.mkdir()
    for name in ("cs-data.zsh", "cs-discovery.zsh", "cs-codex.py", "cs-agy.py", "cs-limits.py"):
        shutil.copy(HELPERS / name, copy / name)
    installed = copy / "cs"
    shutil.copy(RENDERER.with_name("cs"), installed)
    renderer = copy / "cs-view"
    listed = direct("--list", "profiles", command=installed)
    assert [row[:5] + row[6:] for row in listed] == [
        ["high", "high", "claude", "60%", "60%", "0"],
        ["low", "low", "claude", "20%", "20%", "1"],
    ], listed
    assert direct("--list", "profiles", "--high")[0][6] == "1"
    assert direct("--list", "repos") == []

    def change(*args, **kwargs):
        return direct("-f", copy / "cs-data.zsh", *args, env=env, command="zsh", **kwargs)

    assert change("pin", "acme/widgets") == [["acme/widgets"]]
    for _ in range(2):
        assert change("pin", "other/repo") == [["acme/widgets"], ["other/repo"]]
    change("pin", "../widgets", error="expected owner/repo")
    assert direct("--list", "repos", env=env, command=installed) == [
        ["acme/widgets", "widgets", str(checkout), "1"]
    ]
    for _ in range(2):
        assert change("unpin", "other/repo") == [["acme/widgets"]]
    assert change("unpin", "acme/widgets") == []
    direct("--list", "other", error="--list takes profiles, repos or sessions")
    direct("--start", "low", error="--start needs --here")
    direct("--here", "--start", error="--start needs a profile")
    direct("--here", "--start", "missing", error="missing is not a profile of cs --here")
    assert not log.exists()
    direct("--here", "--start", "high", "--verbose", command=installed)
    assert json.loads(log.read_text()) == [
        "claude", str(notes), str(here / ".claude-high"), "--verbose"
    ]
    log.unlink()

    # A missing or failed renderer must not launch a partial selection.
    def blocked_picker(error):
        direct("partial", command=installed, env=env, error=error)
        direct("--here", command=installed, error=error)
        assert not log.exists()

    blocked_picker(f"cannot use {renderer}. Run ./install.sh in the setup repo.")
    renderer.write_text('#!/bin/sh\nprintf "c\\t.\\tpartial\\t.\\t\\0"\nexit 1\n')
    renderer.chmod(0o755)
    blocked_picker("cs-view failed to render the list")
    renderer.unlink()
    renderer.symlink_to(RENDERER)

    def on_low(output):
        """The session shows, and the pointer has moved from high to low."""
        selected = output.rsplit("▸".encode(), 1)[-1].split(b"\r", 1)[0]
        return b"Tidy the notes" in output and b"low" in selected

    case(
        ["claude", str(notes), str(here / ".claude-low"), "--verbose"],
        ("--here", "--verbose"),
        b"\r",
        env=here_env,
        cwd=notes,
        pointer="▸",
        ready=on_low,
    )
    # Down from low passes the Sessions title, which Enter skips, to the session.
    case(
        ["claude", str(notes), str(here / ".claude-high"), "--resume", "here-id"],
        ("--here",),
        b"\x1b[B\x1b[B\r",
        env=here_env,
        cwd=notes,
        pointer="▸",
        ready=on_low,
    )
    run_picker(
        bin_dir / "cs",
        here_env,
        ("--here",),
        key=b"\x1b",
        expected_exit=1,
        cwd=notes,
        pointer="▸",
    )
    assert not log.exists()
    # With no profile and no session there is nothing to ask.
    empty = root / "empty"
    empty.mkdir()
    nothing = subprocess.run(
        [bin_dir / "cs", "--here"],
        env={**env, "HOME": str(empty)},
        cwd=empty,
        capture_output=True,
        text=True,
        timeout=10,
        check=False,
    )
    assert nothing.returncode == 1, nothing
    assert nothing.stderr == "cs: no profile to start\n", nothing
    assert not log.exists()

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
    # A custom accept binding can end fzf while discovery is still running.
    slow = root / "scripts/slow"
    slow.mkdir()
    delayed = slow / "fzf"
    delayed.write_text(
        '#!/bin/sh\ncase " $* " in *" --layout=reverse "*) ;; *) exit 42 ;; esac\n'
        'export FZF_DEFAULT_COMMAND="$FZF_DEFAULT_COMMAND; exec /bin/sleep 3"\n'
        'exec "$CS_TEST_FZF" "$@"\n'
    )
    delayed.chmod(0o755)
    run_picker(
        bin_dir / "cs",
        {
            **env,
            "PATH": f"{slow}:{bin_dir}",
            "CS_TEST_FZF": str(bin_dir / "fzf"),
            "FZF_DEFAULT_OPTS": "--bind=alt-enter:accept",
        },
        ("--codex",),
        key=b"\x1b\r",
        ready=lambda output: b"Loading" in output,
        expected_exit=1,
    )
    assert not log.exists()

    for session, flags in (
        (env, [CODEX_APPROVAL]),
        ({**env, "HERDR_ENV": "1"}, ["--no-daemon", CODEX_APPROVAL]),
    ):
        case(
            ["codex", str(checkout), None, *flags],
            ("--work", "--verbose"),
            key=b"\x07",
            env=session,
        )
        case(
            ["codex", str(nested), None, *flags, "resume", THREAD],
            ("Known Codex thread", "--work", "--verbose"),
            env=session,
        )
    # The codex row: --codex or tab selects it, and Enter starts Codex with none of
    # the claude args. A Claude resume keeps the profile that owns it, with no copy.
    start_codex = ["codex", str(checkout), None, CODEX_APPROVAL]
    case(start_codex, ("--codex", "--verbose"), b"\r")
    case(start_codex, ("--work", "--verbose"), b"\t\r")
    case(
        ["claude", str(checkout), str(profile), "--resume", "claude-id"],
        ("Known Claude transcript", "--codex"),
    )
    assert not (home / ".claude-codex").exists()
    # A shell function named python3, such as one from a .zshenv, does not run.
    found = rows(env, "python3() { print -u2 function ran; }; ")
    assert [row[1] for row in found if row[0] == "x"] == [THREAD], found

    (bin_dir / "agy").symlink_to(fake_tool)
    case(
        ["agy", str(checkout), None],
        ("--agy", "--verbose"),
        b"\r",
        env={**env, "PATH": f"{with_curl}:{bin_dir}", "TMPDIR": str(short)},
        ready=lambda output: "agy 30% ❯".encode() in output,
    )
    case(["agy", str(checkout), None], ("--codex",), b"\t\r")
    case(
        ["claude", str(checkout), str(profile), "--resume", "claude-id"],
        ("Known Claude transcript", "--agy"),
    )
    # A saved agy conversation needs a checkout that Git still recognizes.
    (checkout / ".git").mkdir()
    git = bin_dir / "git"
    git.unlink()
    git.write_text("#!/bin/sh\nprintf '# branch.head main\\n'\n")
    git.chmod(0o755)
    state = home / ".gemini/antigravity-cli"
    (state / "conversations").mkdir(parents=True)
    (state / "conversations" / f"{CONVERSATION}.db").touch()
    with closing(sqlite3.connect(state / "conversation_summaries.db")) as db:
        db.execute("""CREATE TABLE conversation_summaries (
            conversation_id, title, preview, last_modified_time, workspace_uris,
            status, nesting_depth, parent_conversation_id, not_fully_idle, killed, step_count
        )""")
        db.execute(
            """INSERT INTO conversation_summaries VALUES
               (?, 'Known agy session', '', '2026-12-01T07:00:00Z', ?,
                'CASCADE_RUN_STATUS_IDLE', 0, '', 0, 0, 1)""",
            (CONVERSATION, json.dumps([nested.as_uri()])),
        )
        db.commit()
    case(
        ["agy", str(nested), None, "--conversation", CONVERSATION],
        ("Known agy session", "--codex"),
        env={**env, "HERDR_ENV": "1"},
    )

    primary, reserve = home / ".codex", home / ".codex-reserve"
    primary.mkdir()
    launcher = bin_dir / "codex-reserve"
    launcher.symlink_to(REPO / "bin/codex-reserve")
    inherited = {**env, "CODEX_HOME": str(reserve)}
    start_primary = ["codex", str(checkout), str(primary), CODEX_APPROVAL]

    def unavailable():
        blocked = subprocess.run(
            [bin_dir / "cs", "Known Claude transcript", "--codex", "--codex-reserve"],
            env=env,
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
        assert blocked.returncode == 1 and "codex-reserve" in blocked.stderr, blocked
        assert not log.exists()

    unavailable()
    case(start_primary, key=b"\x07", env=inherited)
    reserve.symlink_to(primary)
    unavailable()
    reserve.unlink()
    reserve.mkdir()
    auth, other = primary / "auth.json", reserve / "auth.json"
    auth.symlink_to(other)
    unavailable()
    auth.unlink()
    auth.touch()
    other.symlink_to(auth)
    unavailable()
    other.unlink()
    other.hardlink_to(auth)
    unavailable()
    assert [row[4] for row in rows(env) if row[0] == "x"] == ["codex"]
    other.unlink()
    other.touch()
    (primary / "config.toml").touch()
    (reserve / "config.toml").hardlink_to(primary / "config.toml")
    unavailable()
    (reserve / "config.toml").unlink()
    launcher.unlink()
    unavailable()
    launcher.symlink_to(REPO / "bin/codex-reserve")
    (bin_dir / "codex").unlink()
    unavailable()
    (bin_dir / "codex").symlink_to(fake_tool)

    # Both homes have the same thread ID in the same checkout. The title starts
    # with the Codex mark, and ACCT names only the reserve account.
    found = rows(env)
    assert sorted(
        (row[1], row[4], row[10], row[16]) for row in found if row[0] == "x"
    ) == [
        (THREAD, "codex", "⬡ Known Codex thread", ""),
        (THREAD, "codex-reserve", "⬡ Reserve thread", "reserve"),
    ], found
    case(
        ["codex", str(nested), str(primary), CODEX_APPROVAL, "resume", THREAD],
        ("Known Codex thread", "--codex-reserve"),
        env=inherited,
    )
    case(
        ["codex", str(nested), str(reserve), "--no-daemon", CODEX_APPROVAL, "resume", THREAD],
        ("Reserve thread", "--codex"),
        env={**env, "HERDR_ENV": "1"},
    )
    start_reserve = ["codex", str(checkout), str(reserve), CODEX_APPROVAL]
    assert [row[0] for row in direct("--list", "profiles", env=env)] == [
        "codex", "codex-reserve", "agy", ""
    ]
    desktop = {**env, "HC_TERMINAL_ID": "t1"}
    direct("--here", "--start", "codex-reserve", env=desktop, cwd=checkout)
    assert json.loads(log.read_text()) == [
        "codex", str(checkout), str(reserve), "--no-daemon", CODEX_APPROVAL
    ]
    log.unlink()
    case(
        start_reserve,
        ("--codex-reserve", "--verbose"),
        b"\r",
        env={**inherited, "PATH": f"{with_curl}:{bin_dir}", "TMPDIR": str(short)},
        ready=lambda output: "codex-reserve 81% ❯".encode() in output,
    )
    case(
        start_reserve,
        ("--codex",),
        b"\t\r",
        env=inherited,
        ready=lambda output: "codex 42% ❯".encode() in output,
    )
    case(start_primary, ("--codex-reserve",), b"\x07", env=inherited)
    case(["shell", str(checkout), None], ("--codex-reserve",), b"\x14")
    shadow = home / ".claude-codex-reserve"
    shadow.mkdir()
    case(["claude", str(checkout), str(shadow)], ("--codex-reserve",), b"\r")

    # An update leaves the open picker with its own keys and renderer.
    def update(output):
        (copy / "new").write_text("_cs_key() { print -r -- abort; }\n")
        (copy / "new").replace(copy / "cs-data.zsh")
        renderer.unlink()
        return True

    # The tree shows a separate repo row once it has two checkouts.
    (checkout.parent / "feature").mkdir()
    env["CS_LAYOUT"] = "tree"
    case(["codex", str(checkout.parent), None, CODEX_APPROVAL], key=b"\x07")

    # Ctrl-O reveals blocked panes before finished ones. Only Enter focuses.
    (bin_dir / "herdr").symlink_to(fake_tool)
    agents = [
        {
            "pane_id": "w1:p1",
            "cwd": str(checkout),
            "agent_status": "done",
            "terminal_title_stripped": "Finished work",
        },
        {
            "pane_id": "w2:p1",
            "cwd": str(nested),
            "agent_status": "blocked",
            "terminal_title_stripped": "Need approval",
        },
    ]
    live = {
        **env,
        "HERDR_ENV": "1",
        "CS_TEST_AGENTS": json.dumps({"result": {"agents": agents}}),
    }
    for layout in ("tree", "flat"):
        case(
            ["herdr", str(home), None, "agent", "focus", "w1:p1"],
            env={**live, "CS_LAYOUT": layout},
            cwd=home,
            key=b"\x0f",
            follow_up=((b"Focus w2:p1", b"\x0f"), (b"Focus w1:p1", b"\r")),
        )
    # Search still finds folded sessions after an update. Ctrl-O leaves the
    # query in place, and Ctrl-T opens a shell in the selected session's folder.
    case(
        ["shell", str(checkout), None],
        command=installed,
        env=live,
        ready=update,
        key=b"Finished",
        follow_up=((b"Focus w1:p1", b"\x0f\x14"),),
    )

    # A desktop search includes only other local agents in this window.
    for tool in ("hc", "herdr-app"):
        (bin_dir / tool).symlink_to(fake_tool)
    targets = ("t1", "t2", "tremote", "tother")
    terminals = [
        {"address": t, "cwd": str(nested), "state": "live", "status": "blocked"}
        for t in targets
    ]
    tabs = [
        {"name": f"Desktop {t}", "terminals": [{"terminal": t, "app": "codex"}]}
        for t in targets
    ]
    spaces = [{"tabs": tabs[:2]}, {"machine": "server", "tabs": [tabs[2]]}]
    case(
        ["herdr-app", str(home), None, "do", "pane.focus", "--terminal", "t2"],
        ("Desktop",),
        cwd=home,
        env={
            **desktop,
            "CS_TEST_TERMINALS": json.dumps({"terminals": terminals}),
            "CS_TEST_WINDOW": json.dumps({"spaces": spaces}),
        },
    )

    (tmp / "open").touch()
    action = subprocess.check_output(
        [
            "zsh",
            "-f",
            "-c",
            'CS_STANDALONE=1; source "$1"; _cs_key "$2" codex c',
            "zsh",
            HELPERS / "cs-data.zsh",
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

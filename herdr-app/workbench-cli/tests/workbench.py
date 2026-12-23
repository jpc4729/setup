"""Smoke-test the standalone workbench command with real fzf and fake agents."""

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
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
HELPERS = REPO / "herdr-app/workbench-cli/helpers"
RENDERER = REPO / "herdr-app/workbench-cli/target/release/workbench-render"
THREAD = "01234567-89ab-7def-8123-456789abcdef"
CONVERSATION = "12345678-89ab-4def-8123-456789abcdef"
CODEX_APPROVAL = "--yolo"
AGY_APPROVAL = "--dangerously-skip-permissions"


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


def transcript(path, cwd, prompt, *messages):
    path.parent.mkdir(parents=True, exist_ok=True)
    lines = [
        {"type": "user", "cwd": str(cwd), "message": {"role": "user", "content": text}}
        for text in messages
    ]
    lines.append({"cwd": str(cwd), "lastPrompt": prompt})
    path.write_text(
        "".join(
            json.dumps(line, ensure_ascii=False, separators=(",", ":")) + "\n"
            for line in lines
        ),
        encoding="utf-8",
    )


def fake(tool, args):
    if tool == "hc" and args == ["ls", "--json"]:
        print(os.environ["WORKBENCH_TEST_TERMINALS"])
        return
    if tool == "herdr-app" and args == ["ls"]:
        print(os.environ["WORKBENCH_TEST_WINDOW"])
        return
    if tool == "herdr":
        if args == ["agent", "list"]:
            print(os.environ["WORKBENCH_TEST_AGENTS"])
            return
        if args[:2] == ["agent", "read"]:
            return
        assert args[:2] == ["agent", "focus"], args
    if tool == "claude" and args[:2] == ["-p", "/usage"]:
        # The limits refresh of workbench: save new limits, as claude does.
        state = Path(os.environ.get("CLAUDE_CONFIG_DIR", Path.home())) / ".claude.json"
        if "WORKBENCH_TEST_PROBES" in os.environ:
            with open(os.environ["WORKBENCH_TEST_PROBES"], "a") as log:
                print(state.parent.name, file=log)
        state.write_text(
            json.dumps(account(int(os.environ["WORKBENCH_TEST_USAGE"]), time.time()))
        )
        return
    if tool == "codex" and args == ["app-server"]:
        name = Path(os.environ.get("CODEX_HOME", ".codex")).name.removeprefix(".codex-")
        if "WORKBENCH_TEST_SERVERS" in os.environ:
            with open(os.environ["WORKBENCH_TEST_SERVERS"], "a") as log:
                print(name, file=log)
        used, title = {
            ".codex": (42, "Known Codex thread"),
            "reserve": (81, "Reserve thread"),
            "team": (55, "Team thread"),
        }[name]
        for line in sys.stdin:
            request = json.loads(line)
            if request["method"] == "initialize":
                result = {}
            elif request["method"] == "account/rateLimits/read":
                window = {"windowDurationMins": 300, "usedPercent": used}
                result = {"rateLimits": {"primary": window}}
            elif request["method"] == "account/read":
                result = {"account": {"email": f"{name.lstrip('.')}@example.com", "planType": "pro"}}
            elif request["method"] == "thread/list":
                result = {
                    "data": [
                        {
                            "id": THREAD,
                            "cwd": os.environ["WORKBENCH_TEST_CWD"],
                            "updatedAt": int(time.time()),
                            "name": title,
                            "preview": os.environ.get("WORKBENCH_TEST_PREVIEW"),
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
    if tool == "agy" and args == ["login", "--status"]:
        print("Signed in as agy@example.com (Google OAuth).")
        return
    if tool == "grok" and args == ["whoami", "--format", "json"]:
        print(json.dumps({"isAuthenticated": True, "userInfo": {"email": "grok@example.com"}}))
        return
    if tool == "grok" and args == ["usage", "--json"]:
        print(json.dumps({"status": "ok", "plan": "Ultra", "period": "weekly", "usedPercent": 38}))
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
    with open(os.environ["WORKBENCH_TEST_LOG"], "a", encoding="utf-8") as log:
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
        os.execve(command, ["workbench", *args], env)

    output = b""
    deadline = time.monotonic() + 15
    try:
        while time.monotonic() < deadline:
            if key and pointer.encode() in output and ready(output):
                os.write(tty, key)
                key = b""
            elif not key and follow_up and follow_up[0][0] in output:
                assert not Path(env["WORKBENCH_TEST_LOG"]).exists(), (
                    "workbench launched before Enter"
                )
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


def test_codex_login(home):
    """The installed login helper also protects a direct login to the primary home."""
    primary, reserve, work = (home / name for name in (".codex", ".codex-reserve", ".codex-work"))
    for folder in (primary, reserve, work):
        folder.mkdir(parents=True)

    def check(folder, allowed):
        guard = "_codex_login_safe" if folder == primary else "_codex_reserve_safe"
        run = subprocess.run(
            ["/bin/bash", "-ec", 'source "$1"; "$2" "$3"', "bash", REPO / "bin/codex-reserve", guard, folder],
            env={"HOME": str(home), "PATH": "/bin:/usr/bin"},
            check=False,
            capture_output=True,
            text=True,
        )
        assert run.returncode == (0 if allowed else 1), run
        if not allowed:
            assert folder.name[1:] in run.stderr, run

    check(primary, True)
    for name in ("auth.json", "config.toml"):
        (reserve / name).touch()
        (work / name).hardlink_to(reserve / name)
        check(work, False)
        check(reserve, False)
        (work / name).unlink()
        check(work, True)
        (primary / name).hardlink_to(reserve / name)
        check(primary, False)
        (primary / name).unlink()
        (primary / name).symlink_to(reserve / name)
        check(primary, False)
        check(reserve, False)
        (primary / name).unlink()
    primary.rmdir()
    primary.symlink_to(work)
    check(primary, False)


def test_accounts(home, env, direct):
    """The Accounts dialog lists cached values, then refreshes only due accounts."""
    now = int(time.time())
    probes = home / "probes"
    env = {
        **env, "HOME": str(home), "CODEX_HOME": str(home / ".codex-team"),
        "WORKBENCH_TEST_USAGE": "90", "WORKBENCH_TEST_PROBES": str(probes),
    }
    home.mkdir()
    for suffix in ("", "-work", "-linked", "-broken", "-empty", "-tab\there", "-line\nbreak"):
        folder = home / f".claude{suffix}"
        folder.mkdir()
        if suffix in ("-linked", "-tab\there", "-line\nbreak"):
            (folder / "settings.json").symlink_to(home / ".claude/settings.json")
    default = account(12, now - 60)
    default["oauthAccount"].update(emailAddress="me@example.com", planDisplayName="Max")
    default["cachedUsageUtilization"]["utilization"]["five_hour"] = {
        "utilization": 12, "resets_at": "2020-01-01T00:00:00Z",
    }
    (home / ".claude.json").write_text(json.dumps(default))
    (home / ".claude-broken/.claude.json").write_text("{")
    work = home / ".claude-work/.claude.json"
    work.write_text(json.dumps(account(20, now - 2 * 86400)))
    for suffix in ("", "-reserve", "-team", "-new", "-linked", "-bare", "-shared", "-bad name"):
        (home / f".codex{suffix}").mkdir()
    for suffix in ("", "-reserve", "-team", "-bad name"):
        (home / f".codex{suffix}/auth.json").touch()
    (home / ".codex-alias").symlink_to(home / ".codex")
    (home / ".codex-new/config.toml").touch()
    (home / ".codex-linked/AGENTS.md").symlink_to(home / ".codex/AGENTS.md")
    (home / ".codex-shared/auth.json").hardlink_to(home / ".codex-reserve/auth.json")

    def rows(*args):
        result = direct("--list", "accounts", *args, env=env, cwd=home)
        assert all(len(row) == 14 for row in result), result
        return result

    before = rows()
    assert [row[1] for row in before] == [
        "default", "broken", "linked", "work", "codex", "codex-linked", "codex-new",
        "codex-team", "agy", "agy", "grok",
    ], before
    assert before[0][:9] == [
        "claude", "default", "", str(home / ".claude"), "ok", "me@example.com", "Max", "0", "1577836800",
    ]
    assert before[0][13] == "work" and before[3][11:] == [str(now - 2 * 86400), "", "default"]
    assert [row[4] for row in before[1:8]] == ["unreadable", "out", "ok", "", "out", "out", ""]
    assert not probes.exists() and not (home / ".cache").exists()
    (home / ".codex-shared/auth.json").unlink()
    after = rows("--refresh")
    assert after[3][7] == after[3][9] == "90" and probes.read_text().splitlines() == [".claude-work"]
    assert [row[:8] for row in after[4:9] if row[4] != "out"] == [
        ["codex", "codex", "", str(home / ".codex"), "ok", "codex@example.com", "pro", "42"],
        ["codex", "codex-reserve", "", str(home / ".codex-reserve"), "ok", "reserve@example.com", "pro", "81"],
        ["codex", "codex-team", "", str(home / ".codex-team"), "ok", "team@example.com", "pro", "55"],
    ], after
    assert [row[:6] for row in after[9:]] == [
        ["agy", "agy", "Gemini", "", "ok", "agy@example.com"],
        ["agy", "agy", "Claude/GPT", "", "ok", "agy@example.com"],
        ["grok", "grok", "", "", "ok", "grok@example.com"],
    ], after
    assert after[-1][6:10] == ["Ultra", "", "", "38"]
    probes.unlink()
    assert rows("--refresh") == after and not probes.exists()

    # A bad clock must not prevent future probes. Concurrent refreshes share a stamp.
    stale = account(50, now)
    stale["cachedUsageUtilization"]["fetchedAtMs"] = 1e300
    work.write_text(json.dumps(stale))
    os.utime(home / ".cache/workbench/work", (now + 3600, now + 3600))
    assert rows()[3][11:13] == ["", ""]
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(rows, ["--refresh"] * 4))
    assert probes.read_text().splitlines() == [".claude-work"]
    assert rows()[3][7] == "90"


def test_list_pins(home, env, direct, installed):
    """The Spaces sidebar reads existing pins without querying any sessions."""
    pins = home / "state/workbench/pins"
    src = home / ".local/src"
    main = src / "acme/api/main"
    (main / ".git").mkdir(parents=True)
    (main.parent / "feature").mkdir()
    other = src / "acme/other"
    for name in ("feat10", "feat2", "bad\tname"):
        (other / name).mkdir(parents=True)
    (src.parent / "outside/main").mkdir(parents=True)
    tools = home / "bin"
    tools.mkdir()
    for name in ("workbench-data.zsh", "workbench-discovery.zsh"):
        (tools / name).symlink_to(HELPERS / name)
    for tool in ("codex", "agy", "herdr"):
        stub = tools / tool
        stub.write_text('#!/bin/sh\necho "$0" >> "$WORKBENCH_TEST_LOG"\n')
        stub.chmod(0o755)
    env = {
        **env,
        "HOME": str(home),
        "XDG_STATE_HOME": str(home / "state"),
        "HERDR_ENV": "1",
        "PATH": f"{tools}:{env['PATH']}",
    }

    def data(*args, **kwargs):
        return direct("-f", tools / "workbench-data.zsh", *args, env=env, command="zsh", **kwargs)

    assert data("pins") == []
    assert data("pin", "acme/api") == [["acme/api"]]
    assert data("unpin", "acme/api") == []
    assert data("pins") == []
    pins.unlink()
    pins.symlink_to("missing")
    error = f"cannot read {pins}"
    assert data("pins", error=error) == []
    assert direct("--list", "repos", command=installed, env=env, error=error) == []
    pins.unlink()
    pins.write_text("acme/other\nacme/gone\n../outside\nacme/api\nacme/other\n")
    assert data("pins") == [
        ["acme/other", "other", str(other / "feat2"), "1"],
        ["acme/api", "api", str(main), "1"],
    ]

    # A dotfiles worktree still opens the primary clone outside ~/.local/src.
    dots = home / ".dotfiles"
    (dots / ".git").mkdir(parents=True)
    (src / "acme/dotfiles/feature").mkdir(parents=True)
    git = tools / "git"
    git.write_text("#!/bin/sh\necho git@github.com:acme/dotfiles.git\n")
    git.chmod(0o755)
    pins.write_text("acme/dotfiles\n")
    assert data("pins") == [["acme/dotfiles", "dotfiles", str(dots), "1"]]
    assert not Path(env["WORKBENCH_TEST_LOG"]).exists()


def test_list_repos(home, env, direct, installed, fake_tool):
    """List pins, waiting repos and recent repos in tree order, with one checkout each."""
    owner = home / ".local/src/acme"
    for name in (
        "api/main/.git", "api/feature", "web/main", "pinned/main", "zoo/main",
        "alpha/feat2", "alpha/feat10", "tools/a", "tools/z",
    ):
        (owner / name).mkdir(parents=True)
    pins = home / ".local/state/workbench/pins"
    pins.parent.mkdir(parents=True)
    pins.write_text("acme/pinned\n")
    feature = owner / "api/feature"
    project = home / ".claude/projects" / re.sub(r"[^a-zA-Z0-9]", "-", str(feature))
    saved = project / "feature.jsonl"
    transcript(saved, feature, "Newer than the primary clone")
    earlier = time.time() - 300
    os.utime(saved, (earlier, earlier))
    tools = home / "bin"
    tools.mkdir()
    for tool in ("codex", "herdr"):
        (tools / tool).symlink_to(fake_tool)
    agents = [
        {"cwd": str(owner / "zoo/main"), "agent_status": "blocked"},
        {"cwd": str(owner / "web"), "agent_status": "done"},
        {"cwd": str(owner / "alpha/feat10"), "agent_status": "working"},
        {"cwd": str(owner / "gone"), "agent_status": "blocked"},
    ]
    env = {
        **env,
        "HOME": str(home),
        "PATH": f"{tools}:{env['PATH']}",
        "WORKBENCH_TEST_CWD": str(owner / "tools/z"),
        "WORKBENCH_TEST_AGENTS": json.dumps({"result": {"agents": agents}}),
    }
    assert direct("--list", "repos", env=env, command=installed) == [
        ["acme/pinned", "pinned", str(owner / "pinned/main"), "1"],
        ["acme/web", "web", str(owner / "web/main"), "0"],
        ["acme/zoo", "zoo", str(owner / "zoo/main"), "0"],
        ["acme/tools", "tools", str(owner / "tools/z"), "0"],
        ["acme/api", "api", str(owner / "api/main"), "0"],
        ["acme/alpha", "alpha", str(owner / "alpha/feat2"), "0"],
    ]


def test_session_batch(home, env, direct):
    """Exact folders share a Codex server per available account and keep their own limits."""
    folders = [home / f"notes {n}" for n in range(9)] + [home / "notes-0"]
    folders[3] = home / "notes]3"
    for folder in folders:
        folder.mkdir(parents=True)
    primary, reserve = home / ".codex", home / ".codex-reserve"
    primary.mkdir()
    reserve.mkdir()
    probes = home / "servers"
    env = {
        **env,
        "HOME": str(home),
        "CODEX_HOME": str(reserve),
        "WORKBENCH_TEST_CWD": str(folders[3]),
        "WORKBENCH_TEST_SERVERS": str(probes),
    }

    def save(folder, account, session):
        slug = re.sub(r"[^a-zA-Z0-9]", "-", str(folder))
        path = home / account / "projects" / slug / f"{session}.jsonl"
        transcript(path, folder, f"Title {session}")
        return str(path)

    # Two folders have the same Claude slug. Two profiles have the same conversation ID.
    for n in range(32):
        save(folders[0], ".claude", f"recent-{n}")
    for folder in folders[1:]:
        save(folder, ".claude", folder.name)
    copy = save(folders[3], ".claude", "shared")
    save(folders[3], ".claude-work", "shared")
    sessions = home / ".claude-work/sessions"
    sessions.mkdir()
    (sessions / "active.json").write_text(json.dumps({"pid": os.getpid(), "sessionId": "shared"}))
    rows = direct(
        "-f", HELPERS / "workbench-data.zsh", "sessions-batch", *folders,
        cwd=home, env=env, command="/bin/zsh",
    )
    assert sorted(probes.read_text().splitlines()) == [".codex", "reserve"]
    for folder in folders:
        items = [row for row in rows if row[5] == str(folder) and row[0] == "r"]
        assert len(items) == (30 if folder == folders[0] else 2 if folder == folders[3] else 1), items
    assert [row[1] for row in rows if row[1].endswith("/shared.jsonl")] == [copy]
    assert sorted(row[3] for row in rows if row[0] == "x") == ["codex", "codex-reserve"]
    listed = direct("--list", "sessions", cwd=folders[3], env=env)
    assert [row[1] for row in listed if row[1].endswith("/shared.jsonl")] == [copy]


def test_worker_sessions(home, env, direct, case):
    """The list and picker mark only coordinator assignments in the first message."""
    folder = home / ".local/src/acme/api/main"
    folder.mkdir(parents=True)
    project = home / ".claude/projects" / re.sub(r"[^a-zA-Z0-9]", "-", str(folder))
    task = "Read the brief.\n\nBrief: /tmp/b.md. Report: /tmp/r.md. Coordinator: t7t. Mode: send. Workbench depth: 1."
    handoff = "Read the brief.\n\nBrief: /tmp/b.md. Workbench depth: 1. Model: default. Effort: default."
    transcript(project / "worker.jsonl", folder, "Build the parser", task, "Go on")
    transcript(project / "handoff.jsonl", folder, "Ship the parser", handoff)
    transcript(
        project / "quoted.jsonl", folder, "Plan the parser", "Split this work", task
    )
    transcript(project / "plain.jsonl", folder, "Fix the login")
    transcript(
        project / "asked.jsonl",
        folder,
        "Explain the row",
        "Why Coordinator: t5. Mode: quiet. here?",
    )
    env = {
        **env,
        "HOME": str(home),
        "WORKBENCH_TEST_CWD": str(folder),
        "WORKBENCH_TEST_PREVIEW": task,
    }
    rows = direct("--list", "sessions", cwd=folder, env=env)
    assert sorted((row[1], row[-1]) for row in rows) == sorted(
        [
            (str(project / "worker.jsonl"), "worker: Build the parser"),
            (str(project / "handoff.jsonl"), "Ship the parser"),
            (str(project / "quoted.jsonl"), "Plan the parser"),
            (str(project / "plain.jsonl"), "Fix the login"),
            (str(project / "asked.jsonl"), "Explain the row"),
            (THREAD, "worker: Known Codex thread"),
        ]
    ), rows
    case(
        ["claude", str(folder), None, "--resume", "worker"], ("worker: Build",), env=env
    )
    case(
        ["codex", str(folder), None, CODEX_APPROVAL, "resume", THREAD],
        ("worker: Known",),
        env=env,
    )


def test_startup(env):
    """Sourcing the optional startup hook twice should leave one hook and no wrappers."""
    script = """
        source "$1" || exit 1
        source "$1" || exit 1
        [[ $WORKBENCH_AUTO_PANE == p1 && $precmd_functions == _workbench_first_prompt ]] || exit 1
        (( ! ${+functions[workbench]} && ! ${+functions[codex-reserve]} )) || exit 1
        _workbench_first_prompt
        (( ! $#precmd_functions ))
    """
    subprocess.run(
        ["zsh", "-fc", script, "zsh", HELPERS / "workbench-shell.zsh"],
        env={**env, "HERDR_PANE_ID": "p1"}, input=b"restored command\n", check=True,
    )


def test(root):
    test_codex_login(root / "downloads/login")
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
    # A link to the checkout's workbench needs no second link for each helper.
    workbench = bin_dir / "workbench"
    workbench.symlink_to(REPO / "bin/workbench")
    fake_tool = bin_dir / "claude"
    fake_tool.write_text(
        '#!/bin/sh\nexec "$WORKBENCH_TEST_PYTHON" -I "$WORKBENCH_TEST_SCRIPT" "${0##*/}" "$@"\n'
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
        "WORKBENCH_LAYOUT": "flat",
        "FZF_DEFAULT_OPTS": "--expect=alt-enter",
        "CLAUDE_CONFIG_DIR": "inherited",
        "WORKBENCH_TEST_CWD": str(nested),
        "WORKBENCH_TEST_LOG": str(log),
        "WORKBENCH_TEST_PYTHON": sys.executable,
        "WORKBENCH_TEST_SCRIPT": str(Path(__file__).resolve()),
    }

    test_startup(env)

    def case(
        want,
        args=(),
        key=b"",
        command=workbench,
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
        """The fields of each row of _workbench_rows for the checkouts in HOME."""
        run = subprocess.run(
            [
                "zsh",
                "-f",
                "-c",
                prelude + 'WORKBENCH_STANDALONE=1; source "$1"; src=$HOME/.local/src;'
                ' _workbench_rows $src flat "" "" $src/*/*/*(N/)',
                "zsh",
                HELPERS / "workbench-data.zsh",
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
    sessions = profile / "sessions"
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
    # A short TMPDIR, as workbench starts the refresh only when fzf's socket path fits.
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
                "WORKBENCH_TEST_USAGE": "90",
            },
            ready=lambda output, prompt=prompt: (
                any(short.glob("*/ended")) and prompt in output
            ),
        )

    # workbench --here works in any folder: Enter starts the profile with the lowest use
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
    def direct(*args, env=here_env, cwd=notes, error=None, command=workbench):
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
        assert run.stderr == (f"workbench: {error}\n" if error else ""), run
        return [row.split("\t") for row in run.stdout.splitlines()]

    # An installed copy needs its sibling renderer only for the two pickers.
    copy = root / "scripts/installed"
    copy.mkdir()
    for helper in HELPERS.glob("workbench-*"):
        shutil.copy(helper, copy / helper.name)
    installed = copy / "workbench"
    shutil.copy(RENDERER.with_name("workbench"), installed)
    renderer = copy / "workbench-render"
    listed = direct("--list", "profiles", command=installed)
    assert [row[:5] + row[6:] for row in listed] == [
        ["high", "high", "claude", "60%", "60%", "0"],
        ["low", "low", "claude", "20%", "20%", "1"],
    ], listed
    assert direct("--list", "profiles", "--high")[0][6] == "1"
    assert direct("--list", "repos") == []
    test_list_repos(root / "downloads/repos", env, direct, installed, fake_tool)
    test_list_pins(root / "downloads/pins", env, direct, installed)

    def data(*args, **kwargs):
        return direct(
            "-f", copy / "workbench-data.zsh", *args, env=env, command="zsh", **kwargs
        )

    assert data("pin", "acme/widgets") == [["acme/widgets"]]
    for _ in range(2):
        assert data("pin", "other/repo") == [["acme/widgets"], ["other/repo"]]
    data("pin", "../widgets", error="expected owner/repo")
    expected = [["acme/widgets", "widgets", str(checkout), "1"]]
    assert direct("--list", "repos", env=env, command=installed) == expected
    assert data("pins") == expected
    for _ in range(2):
        assert data("unpin", "other/repo") == [["acme/widgets"]]
    assert data("unpin", "acme/widgets") == []
    assert data("pins") == []
    direct("--list", "other", error="--list takes profiles, accounts, repos or sessions")
    direct("--start", "low", error="--start needs --here")
    direct("--here", "--start", error="--start needs a profile")
    direct(
        "--here",
        "--start",
        "missing",
        error="missing is not a profile of workbench --here",
    )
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
    blocked_picker("workbench-render failed to render the list")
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
        workbench,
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
        [workbench, "--here"],
        env={**env, "HOME": str(empty)},
        cwd=empty,
        capture_output=True,
        text=True,
        timeout=10,
        check=False,
    )
    assert nothing.returncode == 1, nothing
    assert nothing.stderr == "workbench: no profile to start\n", nothing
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
    test_worker_sessions(root / "downloads/workers", env, direct, case)
    # A custom accept binding can end fzf while discovery is still running.
    slow = root / "scripts/slow"
    slow.mkdir()
    delayed = slow / "fzf"
    delayed.write_text(
        '#!/bin/sh\ncase " $* " in *" --layout=reverse "*) ;; *) exit 42 ;; esac\n'
        'export FZF_DEFAULT_COMMAND="$FZF_DEFAULT_COMMAND; exec /bin/sleep 3"\n'
        'exec "$WORKBENCH_TEST_FZF" "$@"\n'
    )
    delayed.chmod(0o755)
    run_picker(
        workbench,
        {
            **env,
            "PATH": f"{slow}:{bin_dir}",
            "WORKBENCH_TEST_FZF": str(bin_dir / "fzf"),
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
        ["agy", str(checkout), None, AGY_APPROVAL],
        ("--agy", "--verbose"),
        b"\r",
        env={**env, "PATH": f"{with_curl}:{bin_dir}", "TMPDIR": str(short)},
        ready=lambda output: "agy 30% ❯".encode() in output,
    )
    case(["agy", str(checkout), None, AGY_APPROVAL], ("--codex",), b"\t\r")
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
        ["agy", str(nested), None, AGY_APPROVAL, "--conversation", CONVERSATION],
        ("Known agy session", "--codex"),
        env={**env, "HERDR_ENV": "1"},
    )

    primary, reserve = home / ".codex", home / ".codex-reserve"
    primary.mkdir()
    launcher = bin_dir / "codex-reserve"
    launcher.symlink_to(REPO / "bin/codex-reserve")
    (bin_dir / "grok").symlink_to(fake_tool)
    test_accounts(root / "downloads/accounts", env, direct)
    (bin_dir / "grok").unlink()
    inherited = {**env, "CODEX_HOME": str(reserve)}
    start_primary = ["codex", str(checkout), str(primary), CODEX_APPROVAL]

    def unavailable():
        blocked = subprocess.run(
            [workbench, "Known Claude transcript", "--codex", "--codex-reserve"],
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

    test_session_batch(root / "downloads/batch", env, direct)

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
    # Every account has the same thread ID. Both direct and interactive resume
    # must preserve the owner even when CODEX_HOME names a different one.
    team = home / ".codex-team"
    team.mkdir()
    (team / "auth.json").hardlink_to(other)
    unavailable()
    assert [row[4] for row in rows(env) if row[0] == "x"] == ["codex"]
    (team / "auth.json").unlink()
    (team / "AGENTS.md").symlink_to(primary / "AGENTS.md")
    assert [row[0] for row in direct("--list", "profiles", env=env)] == [
        "codex", "codex-reserve", "codex-team", "agy", ""
    ]
    direct("--here", "--start", "codex-team", env=desktop, cwd=checkout, command=installed)
    assert json.loads(log.read_text()) == [
        "codex", str(checkout), str(team), "--no-daemon", CODEX_APPROVAL
    ]
    log.unlink()
    direct("--here", "--session", THREAD, "--codex-team", env=inherited, cwd=nested)
    resumed = ["codex", str(nested), str(team), CODEX_APPROVAL, "resume", THREAD]
    assert json.loads(log.read_text()) == resumed
    log.unlink()
    case(resumed, ("Team thread", "--codex"), env=inherited)
    case(start_primary, ("--codex-team",), b"\x07", env={**env, "CODEX_HOME": str(team)})
    shadow = home / ".claude-codex-reserve"
    shadow.mkdir()
    case(["claude", str(checkout), str(shadow)], ("--codex-reserve",), b"\r")

    # An update leaves the open picker with its own keys and renderer.
    def update(output):
        (copy / "new").write_text("_workbench_key() { print -r -- abort; }\n")
        (copy / "new").replace(copy / "workbench-data.zsh")
        renderer.unlink()
        return True

    # The tree shows a separate repo row once it has two checkouts.
    (checkout.parent / "feature").mkdir()
    env["WORKBENCH_LAYOUT"] = "tree"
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
        "WORKBENCH_TEST_AGENTS": json.dumps({"result": {"agents": agents}}),
    }
    for layout in ("tree", "flat"):
        case(
            ["herdr", str(home), None, "agent", "focus", "w1:p1"],
            env={**live, "WORKBENCH_LAYOUT": layout},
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
            "WORKBENCH_TEST_TERMINALS": json.dumps({"terminals": terminals}),
            "WORKBENCH_TEST_WINDOW": json.dumps({"spaces": spaces}),
        },
    )

    (tmp / "open").touch()
    action = subprocess.check_output(
        [
            "zsh",
            "-f",
            "-c",
            'WORKBENCH_STANDALONE=1; source "$1"; _workbench_key "$2" codex c',
            "zsh",
            HELPERS / "workbench-data.zsh",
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
                [REPO / "bin/scratch", "workbench-test"], cwd=REPO, text=True
            ).strip()
        ).resolve()
        try:
            test(scratch)
        finally:
            shutil.rmtree(scratch)

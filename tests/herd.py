"""Test the worker CLI of the workbench skill on a fake hc.

Uses the repo's template commands and a temp HOME. Starts no terminal.
"""

import base64
import importlib.util
import json
import os
import re
import runpy
import shlex
import shutil
import subprocess as sp
import sys
import tempfile
import time
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
SKILL = REPO / "skills/my-skills/workbench"
SCRIPT = SKILL / "scripts/herd.py"
COORDINATOR = "t1"
# Quotes and `$` in the body and in the run path must reach the agent unchanged.
BODY = 'Rules for "$HOME" workers: don\'t run `hc run`.\n\nThe task is at the end.'
# The rules that block direct hc launches in Claude Code and Grok.
# A wildcard rule catches a prefix such as `FOO=1`, `nohup` or a path to hc.
BASH_DENY = [
    "Bash(hc run:*)",
    "Bash(quiet hc run:*)",
    "Bash(* hc run*)",
    "Bash(*/hc run*)",
    "Bash(*(hc run*)",
    "Bash(*`hc run*)",
]
# The arguments that each template command gives its tool, then those for the
# model and effort. `{role}` is the template's role.
TOOL_ARGS = {
    "claude": (
        [
            "--disallowedTools",
            *BASH_DENY,
            "--agent",
            "{role}",
            "--settings",
            '{"env":{"HERD_WORKER":"1"}}',
        ],
        ["--model", "haiku", "--effort", "low"],
    ),
    "codex": (
        ["--no-daemon", "-a", "never", "-m", "gpt-6.3-astra"],
        ["-c", "model_reasoning_effort=low"],
    ),
    "grok": (
        ["--trust", *(arg for rule in BASH_DENY for arg in ("--deny", rule))],
        ["-m", "haiku", "--reasoning-effort", "low"],
    ),
}
TEMPLATES = [f"{tool}-{role}" for tool in TOOL_ARGS for role in ("worker", "reviewer")]


def template_text(name):
    return (REPO / "herdr-core/templates" / f"{name}.md").read_text(encoding="utf-8")


FAKE_HC = """#!{python} -I
import json, os, sys, time
from pathlib import Path

folder = Path(os.environ["FAKE_HC_DIR"])
args = sys.argv[1:]
with open(folder / "log", "a", encoding="utf-8") as log:
    log.write(json.dumps(args) + "\\n")
canned = folder / (args[0] + ".json")
if args[0] == "wait" and os.environ.get("FAIL_AFTER_WAIT"):
    (folder / "events.json").write_text("disconnected\\n")
if args[0] == "run" and (folder / "after-run.json").exists():
    time.sleep(0.3)  # Give a concurrent start time to see the same free slot.
    (folder / "events.json").write_text((folder / "after-run.json").read_text())
if canned.exists():
    sys.stdout.write(canned.read_text(encoding="utf-8"))
    sys.stdout.flush()
if args[0] == "events":
    time.sleep(20)  # The real one streams until it is stopped.
code = folder / (args[0] + ".rc")
status = int(code.read_text()) if code.exists() else 0
if status < 0:
    os.kill(os.getpid(), -status)
sys.exit(status)
"""
# What `hc exec --json -- printenv X` gives when the core's environment has no X.
UNSET = {"code": 1, "signal": None, "stdout": "", "stderr": "", "timed_out": False}
# The hc name of a worker is its task name and a hash of its run.
HC_NAME = r"[a-z0-9_-]+-[0-9a-f]{6}"
# Without tomllib, as in macOS's Python 3.9, herd.py reads only the Codex trust
# levels, so it cannot tell that a cut-short config.toml is not valid TOML.
HAS_TOMLLIB = importlib.util.find_spec("tomllib") is not None

failures = []


def check(name, passed, detail=""):
    if not passed:
        failures.append(f"{name}: {str(detail)[:400]}")


class Bench:
    """A temp HOME with templates, a fake hc and one run folder."""

    def __init__(self, root):
        self.root = root
        self.home = root / "home"
        self.bin = root / "bin"
        self.hc = root / "hc"
        self.run_folder = root / 'it\'s a $HOME "place"' / "herd-demo"
        self.logs = self.run_folder / "logs"
        self.events = [
            "events",
            "--json",
            "--label",
            f"herd={self.run_folder}",
            "--children-of",
            "t1",
        ]
        templates = self.home / ".config/herdr-core/templates"
        for folder in (templates, self.bin, self.hc, self.logs):
            folder.mkdir(parents=True)
        for name in TEMPLATES:
            header = template_text(name).split("\n---\n", 1)[0]
            (templates / f"{name}.md").write_text(
                f"{header}\n---\n{BODY}\n", encoding="utf-8"
            )
        # Existing templates outside Workbench must not be launched.
        for name, command in (("vim-worker", "vim"), ("claude-extra", "claude")):
            text = f"---\ndescription: A fake.\ncommand: {command}\n---\n{BODY}\n"
            (templates / f"{name}.md").write_text(text, encoding="utf-8")
        self.script("hc", FAKE_HC)
        self.can("exec", UNSET)
        self.can("events", {"terminals": []})
        self.trust_defaults()

    def trust(self, claude=(), codex=()):
        """Write the folders that Claude Code and Codex trust.

        A Codex folder is a path, or a (path, trust level) pair.
        """
        projects = {str(p): {"hasTrustDialogAccepted": True} for p in claude}
        levels = [p if isinstance(p, tuple) else (p, "trusted") for p in codex]
        # A JSON string is a TOML string.
        tables = [
            f'[projects.{json.dumps(str(p))}]\ntrust_level = "{level}"\n'
            for p, level in levels
        ]
        files = (
            (".claude.json", json.dumps({"projects": projects})),
            (".codex/config.toml", 'model = "gpt-6.3-astra"\n\n' + "\n".join(tables)),
        )
        for name, text in files:
            self.write_home(name, text)

    def write_home(self, name, text):
        path = self.home / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")

    def trust_defaults(self):
        """Trust the folders that the other tests start workers in."""
        folders = (self.root, os.getcwd())
        self.trust(claude=folders, codex=folders)

    def script(self, name, source):
        path = self.bin / name
        path.write_text(source.format(python=sys.executable), encoding="utf-8")
        path.chmod(0o755)

    def env(self, **changes):
        env = {
            k: v
            for k, v in os.environ.items()
            if k not in ("XDG_CONFIG_HOME", "HERD_WORKER") and not k.startswith("GIT_")
        }
        env.update(
            HOME=str(self.home),
            PATH=f"{self.bin}{os.pathsep}{env['PATH']}",
            HC_TERMINAL_ID=COORDINATOR,
            FAKE_HC_DIR=str(self.hc),
        )
        for key, value in changes.items():
            if value is None:
                env.pop(key, None)
            else:
                env[key] = value
        return env

    def can(self, command, reply=None, code=0):
        """Set what the fake hc prints and returns for one subcommand."""
        for suffix, text in ((".json", reply), (".rc", code or None)):
            path = self.hc / f"{command}{suffix}"
            path.unlink(missing_ok=True)
            if text is not None:
                text = text if isinstance(text, (str, int)) else json.dumps(text)
                path.write_text(f"{text}\n", encoding="utf-8")

    def herd(self, *args, **env):
        """Run herd.py. Return (exit code, stdout JSON, stderr JSON, hc calls)."""
        log = self.hc / "log"
        log.unlink(missing_ok=True)
        done = sp.run(
            [sys.executable, "-I", "-B", str(SCRIPT), *args],
            check=False,
            env=self.env(**env),
            capture_output=True,
            text=True,
            timeout=60,
        )
        calls = []
        if log.exists():
            calls = [json.loads(line) for line in log.read_text().splitlines()]
        return done.returncode, parse(done.stdout), parse(done.stderr), calls

    def start(self, name, template, *more, **env):
        (self.logs / f"{name}.brief.md").write_text("Do it.\n", encoding="utf-8")
        return self.herd(
            "start",
            "--run",
            str(self.run_folder),
            "--name",
            name,
            "--template",
            template,
            *more,
            **env,
        )

    def task(self, name, mode, depth=1):
        return (
            f"Brief: {self.logs}/{name}.brief.md. Report: {self.logs}/{name}.report.md."
            f" Coordinator: {COORDINATOR}. Mode: {mode}. Workbench depth: {depth}."
        )


def parse(text):
    try:
        return json.loads(text)
    except ValueError:
        return text


def coordinator(app, program=None):
    return {
        "address": COORDINATOR,
        "state": "live",
        "status": {"app": app, "state": "working"} if app else None,
        "foreground": {"argv": [program or "/bin/zsh"], "name": "x"},
    }


def launch(calls):
    """The one `hc run` call, as (options, labels, rest after the options)."""
    runs = [call for call in calls if call[0] == "run"]
    if len(runs) != 1:
        return [], [], []
    run = runs[0]
    labels = [run[i + 1] for i, arg in enumerate(run) if arg == "--label"]
    if "--" in run:
        return run[: run.index("--")], labels, run[run.index("--") :]
    return run, labels, []


def fixed_args(tool, role):
    """The arguments that the template command of a tool and role gives its tool."""
    return [arg.replace("{role}", role) for arg in TOOL_ARGS[tool][0]]


def test_start_modes(bench):
    bench.can("run", {"address": "t5"})
    cases = (
        ("codex", None, "send"),
        ("claude-code", None, "quiet"),
        ("grok", None, "quiet"),
        (None, "/opt/bin/claude", "quiet"),
    )
    for app, program, mode in cases:
        bench.can("get", coordinator(app, program))
        code, out, err, calls = bench.start(
            "build", "claude-worker", "--cwd", str(bench.root)
        )
        options, _, rest = launch(calls)
        who = f"coordinator {app or program}"
        check(f"{who} exits 0", code == 0, err)
        check(f"{who} gives mode {mode}", out["mode"] == mode, out)
        message = f"{BODY}\n\n{bench.task('build', mode)}"
        check(
            f"{who} gives the task with the mode to the worker",
            rest == ["--", "claude", *fixed_args("claude", "worker"), message],
            rest,
        )
        check(
            f"{who} notification mode",
            ("--no-notify" in options) == (mode == "quiet"),
            options,
        )
        check(
            "start gives the cwd", value(options, "--cwd") == str(bench.root), options
        )

    bench.can("run", {"address": "t6"})
    code, out, err, calls = bench.start("slow", "claude-worker")
    options, labels, _ = launch(calls)
    check("start exits 0", code == 0, err)
    check(
        "start identifies the worker",
        out["terminal"] == "t6" and out["name"] == "slow",
        out,
    )
    check("start is in the background", "--bg" in options, options)
    hc_name = value(options, "--name") or ""
    check(
        "start gives hc the task name and a run hash",
        re.fullmatch(HC_NAME, hc_name) and hc_name.startswith("slow-"),
        options,
    )
    check(
        "start labels the worker for this run",
        set(labels)
        == {
            f"herd={bench.run_folder}",
            "name=slow",
            "tool=claude",
            "role=worker",
            "depth=1",
        },
        labels,
    )
    check(
        "cwd defaults to the caller's",
        value(options, "--cwd") == os.getcwd(),
        calls,
    )


def test_hc_names(bench):
    """Two runs can each have a worker of the same task name."""
    bench.can("get", coordinator("claude-code"))
    bench.can("run", {"address": "t5"})
    other = bench.root / "second" / "herd-demo"
    (other / "logs").mkdir(parents=True)
    (other / "logs/build.brief.md").write_text("Do it.\n", encoding="utf-8")
    names = []
    for folder in (bench.run_folder, bench.run_folder, other):
        _, _, _, calls = bench.herd(
            "start",
            "--run",
            str(folder),
            "--name",
            "build",
            "--template",
            "grok-worker",
        )
        names.append(value(launch(calls)[0], "--name"))
    check("a run keeps its hc names", names[0] == names[1], names)
    check("another run gets another hc name", names[0] != names[2], names)

    longest = "a" * 25
    code, out, err, calls = bench.start(longest, "grok-worker")
    hc_name = value(launch(calls)[0], "--name") or ""
    check("a 25 character name starts", code == 0 and out["name"] == longest, err)
    check("the hc name fits hc's 32 characters", len(hc_name) <= 32, hc_name)
    refused("a 26 character name", bench.start("a" * 26, "grok-worker"), "25")


def core_sets(value):
    """What `hc exec --json -- printenv X` gives when the core sets X."""
    text = base64.b64encode(f"{value}\n".encode()).decode()
    return {**UNSET, "code": 0, "stdout": text}


def test_core_account(bench):
    """hc runs workers in its core's environment, which picks the account."""
    bench.can("get", coordinator("claude-code"))
    bench.can("run", {"address": "t5"})
    accounts = (("codex", "CODEX_HOME"), ("claude", "CLAUDE_CONFIG_DIR"))
    for tool, variable in accounts:
        bench.can("exec", core_sets(bench.home / ".other-account"))
        for template, more in (
            (f"{tool}-worker", ()),
            (f"{tool}-reviewer", ("--effort", "low")),
        ):
            result = bench.start("build", template, *more)
            refused(f"{template} with {variable} in the core", result, variable)
            check(
                f"{template} asks the core for {variable}",
                ["exec", "--json", "--", "printenv", variable] in result[3],
                result[3],
            )
        bench.can("exec", UNSET)
        code, _, err, _ = bench.start("build", f"{tool}-worker")
        check(f"{tool} without {variable} in the core starts", code == 0, err)
    bench.can("exec", core_sets("x"))
    code, _, err, calls = bench.start("build", "grok-worker")
    check("grok needs no account check", code == 0, err)
    check("grok runs no hc exec", all(c[0] != "exec" for c in calls), calls)
    bench.can("exec", "no core", code=1)
    refused("failed core check", bench.start("build", "codex-worker"), "no core")
    bench.can("exec", UNSET)


def git(*args):
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    env.update(GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1")
    for role in ("AUTHOR", "COMMITTER"):
        env.update(
            {f"GIT_{role}_NAME": "Test", f"GIT_{role}_EMAIL": "test@example.com"}
        )
    sp.run(["git", *args], check=True, capture_output=True, env=env)


def untrusted(name, result, folder, note="trust it"):
    """start names the folder to trust, and asks hc only about the caller."""
    code, out, err, calls = result
    check(f"{name} exits 1", code == 1, code)
    check(
        f"{name} names the folder to trust",
        isinstance(out, dict)
        and out.get("started") is False
        and out.get("trusted") is False
        and out.get("folder") == str(folder)
        and note in out.get("note", ""),
        out or err,
    )
    check(
        f"{name} asks hc only about the caller",
        all(c[0] == "get" for c in calls),
        calls,
    )


def test_trust(bench):
    """A trust screen would take the worker's first message."""
    bench.can("get", coordinator("claude-code"))
    bench.can("run", {"address": "t5"})
    repos = bench.root / "repos"
    main, tree, other = repos / "main", repos / "tree", repos / "other"
    for folder in (main / "sub", other):
        folder.mkdir(parents=True)
    git("-C", str(main), "init", "-q")
    git("-C", str(main), "commit", "-q", "--allow-empty", "-m", "x")
    git("-C", str(main), "worktree", "add", "-q", str(tree))
    # A path through a link, as /tmp is to /private/tmp on macOS.
    link = bench.root / "link"
    link.symlink_to(repos)
    bench.trust(claude=[link / "main"], codex=[link / "main"])
    for tool in ("claude", "codex"):
        for cwd in (main, main / "sub", tree):
            code, _, err, _ = bench.start("build", f"{tool}-worker", "--cwd", str(cwd))
            check(f"{tool} trusts {cwd.name} by its main checkout", code == 0, err)
        untrusted(
            f"{tool} in an untrusted folder",
            bench.start("build", f"{tool}-worker", "--cwd", str(other)),
            other,
        )
    # Codex takes the first of the cwd and its git roots that has a trust level.
    bench.trust(codex=[(main / "sub", "untrusted"), main])
    untrusted(
        "Codex in a folder set untrusted",
        bench.start("build", "codex-worker", "--cwd", str(main / "sub")),
        main / "sub",
    )
    bench.trust(codex=[(tree, "untrusted"), main])
    untrusted(
        "an untrusted worktree overrides its trusted main checkout",
        bench.start("build", "codex-worker", "--cwd", str(tree)),
        tree,
    )
    bench.trust(codex=[(main, "untrusted"), other])
    code, _, err, _ = bench.start("build", "codex-worker", "--cwd", str(other))
    check("Codex trusts a listed folder", code == 0, err)
    untrusted(
        "Codex in a repo set untrusted",
        bench.start("build", "codex-worker", "--cwd", str(tree)),
        main,
    )
    bench.trust(claude=[repos])
    code, _, err, _ = bench.start("build", "claude-worker", "--cwd", str(other))
    check("Claude trusts a folder below a trusted one", code == 0, err)

    bench.trust()
    untrusted(
        "Claude in an untrusted worktree",
        bench.start("build", "claude-worker", "--cwd", str(tree)),
        main,
    )
    trust_files = {
        "claude": ".claude.json",
        "codex": ".codex/config.toml",
    }
    for name in trust_files.values():
        (bench.home / name).unlink()
    for tool in trust_files:
        model = ("--model", "gpt-6.3-astra" if tool == "codex" else "haiku")
        untrusted(
            f"{tool}-reviewer with no trust file",
            bench.start("build", f"{tool}-reviewer", *model, "--cwd", str(other)),
            other,
        )
    # A trust file that another program is writing can be cut short.
    for tool, name in trust_files.items():
        if tool == "codex" and not HAS_TOMLLIB:
            continue
        bench.write_home(name, '{"projects": {"[')
        untrusted(
            f"{tool} with a trust file it cannot parse",
            bench.start("build", f"{tool}-worker", "--cwd", str(other)),
            other,
            "cannot be read",
        )
    # Grok trusts its folder by its --trust option.
    code, _, err, _ = bench.start("build", "grok-worker", "--cwd", str(other))
    check("grok needs no trust file", code == 0, err)
    quoted = bench.root / 'say "hi" \\ there'
    quoted.mkdir()
    bench.trust(codex=[quoted])
    code, _, err, _ = bench.start("build", "codex-worker", "--cwd", str(quoted))
    check("Codex starts in a trusted folder with quotes", code == 0, err)
    bench.trust_defaults()


def test_restart(bench):
    """A new start on the same brief must not show the old worker's report."""
    bench.can("get", coordinator("claude-code"))
    bench.can("run", {"address": "t5"})
    report = bench.logs / "again.report.md"
    first = bench.logs / "again.report.1.md"
    second = bench.logs / "again.report.2.md"
    first.write_text("Done: first.\n")
    report.write_text("Done: second.\n")
    code, out, err, _ = bench.start("again", "claude-worker")
    check("restart exits 0", code == 0, err)
    check("restart names the moved report", out["moved"] == str(second), out)
    check(
        "restart preserves both reports",
        not report.exists()
        and first.read_text() == "Done: first.\n"
        and second.read_text() == "Done: second.\n",
    )

    report.write_text("Done: third.\n")
    bench.can("run", {"error": "name taken"}, code=1)
    result = bench.start("again", "claude-worker")
    refused("failed restart", result, "name taken", ["run"])
    check("failed restart restores the report", report.read_text() == "Done: third.\n")

    bench.can("run", {})
    result = bench.start("again", "claude-worker", "--model", "haiku")
    refused("launch without a terminal", result, "address", ["run"])
    check("uncertain launch warns before retry", "before retrying" in str(result[2]))
    check(
        "uncertain launch keeps the previous report aside",
        not report.exists()
        and (bench.logs / "again.report.3.md").read_text() == "Done: third.\n",
    )


def test_send(bench):
    """A follow-up message must not leave the report of the turn before."""
    run = str(bench.run_folder)
    bench.can("events", snapshot(bench))
    bench.can("send", {"started": True, "turn": 2})
    report = bench.logs / "build.report.md"
    aside = bench.logs / "build.report.1.md"
    report.write_text("Done: built it.\n")
    text = 'Fix "it\'s" $HOME -- now'
    code, out, err, calls = bench.herd("send", "--run", run, "build", text)
    check("send exits 0", code == 0, err)
    check(
        "send reads the snapshot, then sends to the terminal",
        calls == [bench.events, ["send", "--json", "--", "t5", text]],
        calls,
    )
    check(
        "send identifies the worker and moved report",
        out["terminal"] == "t5" and out["moved"] == str(aside),
        out,
    )
    check(
        "send moves the report aside",
        not report.exists() and aside.read_text() == "Done: built it.\n",
    )

    for name in ("other", "twin", "old"):
        result = bench.herd("send", "--run", run, name, "Hi.")
        refused(f"send to ineligible worker {name}", result, name)

    report.write_text("Done: again.\n")
    bench.can("send", "blocked", code=1)
    result = bench.herd("send", "--run", run, "build", "Hi.")
    refused("failed send", result, "blocked", ["send"])
    check("failed send restores the report", report.read_text() == "Done: again.\n")
    check(
        "failed send reports the restored path",
        f"back at {report}" in result[2]["error"],
        result[2],
    )

    # A request can reach the worker even if hc cannot confirm the new turn.
    uncertain = (
        ("truncated reply", '{"started":', 0, "before retrying"),
        ("interrupted send", None, -15, "before retrying"),
        ("unconfirmed turn", {"started": False}, 0, "confirm"),
    )
    for number, (name, reply, code, error) in enumerate(uncertain, start=2):
        bench.can("send", reply, code)
        report.write_text("Done: old turn.\n")
        result = bench.herd("send", "--run", run, "build", "Hi.")
        refused(name, result, error, ["send"])
        moved = bench.logs / f"build.report.{number}.md"
        check(
            f"{name} preserves the old report separately",
            not report.exists() and moved.read_text() == "Done: old turn.\n",
        )

    _, out, _, _ = bench.herd("status", "--run", run)
    row = next(w for w in out["workers"] if w["name"] == "build")
    check(
        "no stale success after an unconfirmed send",
        row["needs_report"] and not row["report"],
        row,
    )


def value(options, flag):
    return options[options.index(flag) + 1] if flag in options else None


def test_start_argv(bench):
    """Each worker starts as its program, with its first message as an argument.

    hc names the program by the first word, and a shell would hide it.
    """
    bench.can("get", coordinator("claude-code"))
    bench.can("run", {"address": "t7"})
    message = f"{BODY}\n\n{bench.task('build', 'quiet')}"
    for template in TEMPLATES:
        tool, role = template.split("-")
        fixed = fixed_args(tool, role)
        code, out, err, calls = bench.start("build", template)
        _, _, rest = launch(calls)
        check(f"{template} starts", code == 0, err)
        check(f"{template} runs its program", rest[:2] == ["--", tool], rest)
        check(
            f"{template} gives its first message as an argument",
            rest == ["--", tool, *fixed, message],
            rest,
        )
        # Claude's --disallowedTools takes every word up to the next option.
        check(
            f"{template} puts no list option before the first message",
            "--disallowedTools" not in rest[-3:],
            rest,
        )

        chosen = TOOL_ARGS[tool][1]
        model = "gpt-6.3-astra" if tool == "codex" else "haiku"
        code, out, err, calls = bench.start(
            "build", template, "--model", model, "--effort", "low"
        )
        _, labels, rest = launch(calls)
        check(f"{template} start with a model and effort exits 0", code == 0, err)
        check(
            f"{template} labels the worker and model",
            set(labels)
            == {
                f"herd={bench.run_folder}",
                "name=build",
                f"tool={tool}",
                f"role={role}",
                "depth=1",
                f"model={model}",
            },
            labels,
        )
        check(
            f"{template} adds the model and effort to its program's arguments",
            rest == ["--", tool, *fixed, *chosen, message],
            rest,
        )

    code, out, err, calls = bench.start("build", "codex-worker", "--effort", "high")
    _, labels, rest = launch(calls)
    check(
        "effort alone adds only the effort",
        rest
        == [
            "--",
            "codex",
            *TOOL_ARGS["codex"][0],
            "-c",
            "model_reasoning_effort=high",
            message,
        ],
        rest,
    )
    check("effort alone gives no model label", len(labels) == 5, labels)

    # The Codex templates already pin the only permitted model.
    code, out, err, calls = bench.start(
        "build", "codex-worker", "--model", "gpt-6.3-astra"
    )
    _, labels, rest = launch(calls)
    check(
        "the Codex model alone adds no model option",
        code == 0 and rest == ["--", "codex", *fixed_args("codex", "worker"), message],
        out or err,
    )
    check("the Codex model is labelled", "model=gpt-6.3-astra" in labels, labels)


def test_worker_report(bench):
    """Only Done reports have a length limit."""
    hook = REPO / "claude/hooks/worker-report.sh"
    for prefix, length, expected in (
        ("Done", 1500, 0),
        ("Done", 1501, 2),
        ("## **Done**", 1501, 2),
        ("Partly done", 1501, 0),
        ("Blocked", 1501, 0),
        ("Answer:", 1501, 0),
    ):
        report = prefix + " " + "x" * (length - len(prefix) - 1)
        done = sp.run(
            [hook],
            env=bench.env(),
            input=json.dumps({"last_assistant_message": report}),
            capture_output=True,
            text=True,
            check=False,
        )
        check(
            f"{prefix} report at {length} characters",
            done.returncode == expected,
            done.stderr or done.returncode,
        )


def test_discovery(bench):
    """The main session can select Workbench without a slash command."""
    for tool, args in (
        (
            "Claude and Grok",
            [
                "--front-matter=extract",
                '.name == "workbench" and .disable-model-invocation != true',
                SKILL / "SKILL.md",
            ],
        ),
        (
            "Codex",
            [".policy.allow_implicit_invocation == true", SKILL / "agents/openai.yaml"],
        ),
    ):
        done = sp.run(["yq", "-e", *args], check=False, capture_output=True, text=True)
        check(f"{tool} can select Workbench", done.returncode == 0, done.stderr)
    for path in ("claude/CLAUDE.md", "codex/AGENTS.md", "grok/AGENTS.md"):
        rules = (REPO / path).read_text(encoding="utf-8")
        check(
            f"{path} recognizes the parallel request",
            "trigger parallel workbench subagents" in rules,
        )


def test_worker_start(bench):
    """Only an identified first-level worker or reviewer can start a child."""
    bench.can("run", {"address": "t5"})
    caller = terminal(COORDINATOR, "build", "/tmp/agents/run", parent="t0")
    labels = {**caller["labels"], "depth": "1"}
    for template in TEMPLATES:
        tool, role = template.split("-")
        parent = {**labels, "tool": tool, "role": role}
        bench.can("get", {**caller, "labels": parent})
        marker = "1" if tool == "claude" else None
        code, _, err, calls = bench.start("sub", "grok-worker", HERD_WORKER=marker)
        options, child_labels, rest = launch(calls)
        check(f"{template} starts a nested worker", code == 0, err)
        check(
            f"{template} starts a depth 2 child that ends with its parent",
            "depth=2" in child_labels
            and "--outlive-parent" not in options
            and rest[-1] == f"{BODY}\n\n{bench.task('sub', 'quiet', 2)}",
            calls,
        )
        bench.can("get", {**caller, "labels": {**parent, "depth": "2"}})
        refused(
            f"nested {template}",
            bench.start("sub", template, HERD_WORKER=marker),
            "cannot start workers",
        )

    for name, bad, marker in (
        ("a legacy worker", caller["labels"], None),
        ("a missing run", {"depth": "1"}, None),
        ("unknown depth", {**labels, "depth": "x"}, None),
        ("unknown role", {**labels, "role": "other"}, None),
        ("invalid labels", [], None),
        ("a marker without a worker", {}, "1"),
        ("an unknown marker", labels, "other"),
    ):
        bench.can("get", {**caller, "labels": bad})
        result = bench.start("sub", "grok-worker", HERD_WORKER=marker)
        refused(name, result, "cannot start workers")

    bench.can("get", {**caller, "labels": labels})
    bench.trust()
    untrusted(
        "a nested worker in an untrusted folder",
        bench.start("sub", "claude-worker", "--cwd", str(bench.root), HERD_WORKER="1"),
        bench.root,
    )
    bench.trust_defaults()

    bench.can("get", {**coordinator("claude-code"), "labels": {"where": "repo"}})
    code, _, err, _ = bench.start("sub", "grok-worker")
    check("a coordinator with other labels starts a worker", code == 0, err)


def test_start_limits(bench):
    """Count live direct Workbench terminals across runs, regardless of turn."""
    run = str(bench.run_folder)
    bench.can("get", coordinator("codex"))
    bench.can("run", {"address": "t8"})
    report = bench.logs / "next.report.md"
    report.write_text("Previous report.\n")
    idle = terminal("t2", "build", run, status="idle")
    legacy = terminal("t3", "next", run)
    legacy["name"] = legacy["labels"].pop("name")
    bench.can("events", {"terminals": [idle, legacy]})
    refused("legacy owner", bench.start("next", "grok-worker"), "already active")
    refused("current owner", bench.start("build", "grok-worker"), "already active")
    blocked = terminal("t3", "test", "/other", status="blocked")
    unknown = terminal("t4", "review", "/third", state="unknown", status=None)
    others = [
        terminal("t5", "nested", run, parent="t2"),
        terminal("t6", "foreign", run, parent="t99"),
        {"address": "t7", "parent": COORDINATOR, "state": "live", "labels": {}},
    ]
    bench.can("events", {"terminals": [idle, blocked, unknown, *others]})
    refused("fourth worker", bench.start("next", "grok-reviewer"), "limit of 3")
    bench.can("events", "disconnected")
    refused("missing snapshot", bench.start("next", "grok-worker"), "snapshot")
    bench.can("events", {"terminals": [blocked, *others]})
    parent = terminal(COORDINATOR, "lead", "/outer", parent="t0", labels={"depth": "1"})
    bench.can("get", parent)
    refused("second nested worker", bench.start("next", "grok-worker"), "limit of 1")
    check(
        "refused starts keep the report",
        report.is_file() and report.read_text() == "Previous report.\n",
    )
    blocked["state"] = "finished"
    bench.can("events", {"terminals": [blocked, *others]})
    code, _, err, _ = bench.start("child", "grok-worker")
    check("a finished child frees its parent's slot", code == 0, err)
    bench.can("get", coordinator("codex"))
    bench.can("events", {"terminals": [idle, blocked, unknown, *others]})
    code, _, err, calls = bench.start("next", "grok-reviewer")
    check("a finished terminal frees the main slot", code == 0, err)
    check(
        "start reads all children without consuming news",
        ["events", "--json", "--children-of", COORDINATOR] in calls,
        calls,
    )
    bench.can("events", {"terminals": []})


def test_simultaneous_starts(bench):
    """Two runs compete for the last free slot under one coordinator."""
    bench.can("get", coordinator("codex"))
    bench.can("run", {"address": "t4"})
    live = [terminal("t2", "one", "/a"), terminal("t3", "two", "/b")]
    bench.can("events", {"terminals": live})
    bench.can("after-run", {"terminals": [*live, terminal("t4", "three", "/c")]})
    starts = []
    for name in ("first", "second"):
        # An apply can replace the launcher while the first start holds the lock.
        script = shutil.copyfile(SCRIPT, bench.root / f"{name}.py")
        folder = bench.root / f"race-{name}"
        (folder / "logs").mkdir(parents=True)
        (folder / "logs" / f"{name}.brief.md").write_text("Do it.\n")
        command = [
            sys.executable,
            "-I",
            script,
            "start",
            "--run",
            folder,
            "--name",
            name,
            "--template",
            "grok-worker",
        ]
        starts.append(
            sp.Popen(
                command, env=bench.env(), stdout=sp.PIPE, stderr=sp.PIPE, text=True
            )
        )
    results = [start.communicate(timeout=60) for start in starts]
    check(
        "only one simultaneous start gets the last slot",
        sorted(start.returncode for start in starts) == [0, 1]
        and any("limit of 3" in err for _, err in results),
        results,
    )
    bench.can("after-run")
    bench.can("events", {"terminals": []})


# Only the Workbench launcher can run hc directly to start a worker.
DIRECT_STARTS = (
    "hc run --bg claude",
    "quiet hc run --bg -- grok hi",
    "cd /tmp && hc run --bg claude",
    "git status; quiet hc run --bg claude",
    "FOO=1 hc run --bg claude",
    "/opt/bin/hc run --bg claude",
    "command hc run --bg claude",
    "nohup hc run --bg claude",
    "quiet /opt/bin/hc run --bg claude",
    "git status\nhc run --bg claude",
    "git status\nFOO=1 nohup /x/hc run --bg claude",
    "echo `hc run --bg claude`",
    "echo $(hc run --bg claude)",
)
ALLOWED = (
    "python3 -I ~/.agents/skills/workbench/scripts/herd.py start --run r --name a --template grok-worker",
    "herd.py start --run r --name a --template grok-worker",
    "~/.agents/skills/workbench/scripts/herd.py start --run r --name a",
    "python3 /x/workbench/scripts/herd.py start --run r --name a",
    "quiet herd.py start --run r --name a",
    "echo $(date) | quiet /x/herd.py start --run r",
    "FOO=1 /x/herd.py start --run r",
    "hc wait t5",
    "hc send t1 Done",
    "quiet hc ls",
    "herd.py status --run r",
    "rg -n 'hc run' notes.md",
)


def bash_denies(rule, command):
    """Whether a Claude Code or Grok deny rule matches a command.

    Both check each part of a chain, and `*` matches any text. The trailing
    `:*` is Claude's ` *`, which also matches the bare command; Grok's plain
    prefix matches more.
    """
    body = re.fullmatch(r"Bash\((.*)\)", rule)[1]
    if body.endswith(":*"):
        body = body[:-2] + " *"
    pattern = "".join(".*" if c == "*" else re.escape(c) for c in body)
    if body.endswith(" *") and body.count("*") == 1:
        pattern = f"{pattern}|{re.escape(body[:-2])}"
    parts = re.split(r"&&|\|\||[;|\n]", command)
    return any(re.fullmatch(pattern, part.strip()) for part in parts)


def deny_rules(tool, argv):
    if tool == "claude":
        start = argv.index("--disallowedTools") + 1
        end = next(
            (i for i in range(start, len(argv)) if argv[i].startswith("--")), len(argv)
        )
        return argv[start:end]
    return [argv[i + 1] for i, arg in enumerate(argv) if arg == "--deny"]


def test_worker_delegation(bench):
    """All roles allow native help and managed starts. Codex has no deny option."""
    for template in TEMPLATES:
        text = template_text(template)
        for instruction in (
            "may use native subagents",
            "Only at `Workbench depth: 1`",
            "one Workbench child at a time",
            "`Workbench depth: 2`",
            "`herd.py start`",
            "Never use `hc run`",
            "Keep the child and its run open",
            "restart its background wait",
            "`herd.py stop`",
            "`herd.py clean`",
            "sender's address matches the coordinator",
        ):
            check(f"{template} includes {instruction}", instruction in text)
        tool = template.split("-")[0]
        if tool == "grok":
            check(
                f"{template} distinguishes the native role's tool list",
                "role file's frontmatter applies only to native agents" in text,
            )
        if tool == "codex":
            continue
        line = re.search(r"^command:[ \t]*(\S.*)$", text, re.MULTILINE)
        rules = deny_rules(tool, shlex.split(line[1]))
        if tool == "claude":
            check(f"{template} permits native subagents", "Agent" not in rules, rules)
            rules = [rule for rule in rules if rule != "Agent"]
        for command in DIRECT_STARTS + ALLOWED:
            denied = any(bash_denies(rule, command) for rule in rules)
            check(
                f"{template} {'denies' if command in DIRECT_STARTS else 'allows'} {command}",
                denied == (command in DIRECT_STARTS),
                rules,
            )


def refused(name, result, text, changes=()):
    """Check a JSON error, and that hc got none but the given changes."""
    code, out, err, calls = result
    check(f"{name} exits 1", code == 1, code)
    check(f"{name} prints no result", out == "", out)
    check(
        f"{name} gives a JSON error",
        isinstance(err, dict) and text in err.get("error", ""),
        err,
    )
    check(
        f"{name} changes no other terminal",
        [c[0] for c in calls if c[0] in ("run", "kill", "rm", "send", "wait")]
        == list(changes),
        calls,
    )


def test_refusals(bench):
    bench.can("get", coordinator("claude-code"))
    bench.can("run", {"address": "t5"})
    run = str(bench.run_folder)
    start = bench.start
    refused("bad name", start("Bad name", "claude-worker"), "name")
    refused("unknown tool", start("build", "vim-worker"), "template")
    refused("unknown role", start("build", "claude-extra"), "template")
    refused("template path", start("build", "../claude-worker"), "template")
    refused("bad model", start("build", "claude-worker", "--model", "a b"), "model")
    refused("bad effort", start("build", "claude-worker", "--effort", "$(x)"), "effort")
    for template in ("codex-worker", "codex-reviewer"):
        refused(
            "Codex model outside the account rules",
            start("build", template, "--model", "other"),
            "gpt-6.3-astra",
        )
    refused(
        "missing cwd",
        start("build", "claude-worker", "--cwd", str(bench.root / "none")),
        "cwd",
    )
    refused(
        "no coordinator",
        start("build", "claude-worker", HC_TERMINAL_ID=None),
        "HC_TERMINAL_ID",
    )
    refused(
        "templates of XDG_CONFIG_HOME",
        start("build", "claude-worker", XDG_CONFIG_HOME=str(bench.root)),
        "template",
    )
    refused(
        "missing brief",
        bench.herd(
            "start", "--run", run, "--name", "nobrief", "--template", "claude-worker"
        ),
        "brief",
    )
    refused("missing logs", bench.herd("status", "--run", str(bench.root)), "logs")

    bench.can("get", "no such terminal", code=1)
    refused(
        "failed coordinator lookup", start("build", "claude-worker"), "no such terminal"
    )
    bench.can("get", {**coordinator("codex"), "state": "finished"})
    refused("stale coordinator", start("build", "claude-worker"), "live")


def terminal(address, name, run, **more):
    labels = {"herd": run, "name": name, "tool": "claude", "role": "worker"}
    base = {
        "address": address,
        "name": f"{name}-0a1b2c",
        "parent": COORDINATOR,
        "labels": {**labels, **more.pop("labels", {})},
        "state": "live",
        "status": {"app": "claude-code", "state": "working"},
        "turn": 1,
        "exit_code": None,
    }
    return {**base, **more}


def snapshot(bench):
    run = str(bench.run_folder)
    done = {"app": "claude-code", "state": "done"}
    return {
        "terminals": [
            terminal("t5", "build", run, status=done, turn=2),
            terminal("t6", "docs", run, status=done, labels={"model": "haiku"}),
            terminal("t7", "tests", run),
            terminal("t8", "old", run, state="finished", status=None, exit_code=3),
            terminal("t9", "other", "herd-other", status=done),
            {"address": "t10", "name": "plain", "labels": {}, "state": "live"},
            # A run folder of the same name, under another coordinator.
            terminal("t12", "twin", run, status=done, parent="t99"),
        ],
    }


def test_status(bench):
    run = str(bench.run_folder)
    events = snapshot(bench)
    events["terminals"].append(
        terminal("t11", "fresh", run, status={"state": "idle"}, turn=0)
    )
    bench.can("events", events)
    (bench.logs / "build.report.md").write_text("Done: built it.\n\nMore.\n")
    began = time.monotonic()
    code, out, err, calls = bench.herd("status", "--run", run)
    check("status exits 0", code == 0, err)
    check("status stops the event stream", time.monotonic() - began < 10)
    check("status reads only the snapshot", calls == [bench.events], calls)
    rows = {row["name"]: row for row in out["workers"]}
    check(
        "status lists only this run",
        set(rows) == {"build", "docs", "tests", "old", "fresh"},
        rows,
    )
    build, docs, old = rows["build"], rows["docs"], rows["old"]
    check(
        "status shows the first report line",
        build["report"] == "Done: built it." and not build["needs_report"],
        build,
    )
    check("status gives the chosen model", docs["model"] == "haiku", docs)
    check(
        "done without a report needs a report",
        docs["needs_report"] and not docs["report"],
        docs,
    )
    check(
        "a working worker needs no report yet",
        not rows["tests"]["needs_report"],
        rows["tests"],
    )
    check(
        "an idle worker before its first turn needs no report",
        not rows["fresh"]["needs_report"],
        rows["fresh"],
    )
    check(
        "status shows the exit code",
        old["state"] == "finished" and old["exit_code"] == 3,
        old,
    )

    # A coordinator can apply the new script while an older worker is live.
    previous = terminal("t5", "build", run)
    previous["name"] = previous["labels"].pop("name")
    bench.can("events", {"terminals": [previous]})
    _, out, err, _ = bench.herd("status", "--run", run)
    row = out["workers"][0]
    check(
        "an existing worker keeps its report",
        row["name"] == "build" and row["report"] == "Done: built it.",
        row or err,
    )

    bench.can("events", "")
    refused("missing snapshot", bench.herd("status", "--run", run), "snapshot")
    bench.can("events", {"terminals": [terminal(None, "build", run)]})
    refused("missing worker address", bench.herd("stop", "--run", run), "snapshot")
    for bad in (None, "", "../other"):
        bench.can("events", {"terminals": [terminal("t5", bad, run)]})
        refused(f"invalid task {bad!r}", bench.herd("status", "--run", run), "snapshot")
    bench.can("events", {"terminals": [previous, terminal("t6", "build", run)]})
    refused(
        "send with two live workers for one task",
        bench.herd("send", "--run", run, "build", "fix"),
        "build",
    )


def test_waiting_parent(bench):
    """A depth 1 worker can end its turn to wait for its own child."""
    run = str(bench.run_folder)
    parent = terminal("t5", "parent", run, labels={"depth": "1"}, status="idle")
    child = terminal("t6", "child", "/another", parent="t5", status="blocked")
    others = [
        terminal("t7", "busy", run, labels={"depth": "1"}),
        terminal("t8", "leaf", run, labels={"depth": "2"}, status="done"),
        terminal("t9", "other", "/another", parent="t7"),
        {"address": "t10", "parent": "t5", "state": "live", "labels": {}},
    ]
    events = {"terminals": [parent, child, *others]}
    bench.can("events", events)
    code, out, err, calls = bench.herd("status", "--run", run)
    check(
        "status checks only the waiting parent",
        calls == [bench.events, ["events", "--json", "--children-of", "t5"]],
        calls,
    )
    rows = {row["name"]: row for row in out["workers"]}
    check(
        "an idle parent can wait without a report",
        code == 0
        and not rows["parent"]["needs_report"]
        and rows["leaf"]["needs_report"],
        out or err,
    )

    parent["status"] = "done"
    child["state"] = "unknown"
    bench.can("events", events)
    bench.can("wait", {"reason": "timeout", "children": []})
    code, out, err, _ = bench.herd("wait", "--run", run)
    check(
        "wait also defers a report when the child's state is unknown",
        code == 0 and not out["status"]["workers"][0]["needs_report"],
        out or err,
    )
    stop = ("stop", "--run", run, "parent")
    refused("stop while waiting", bench.herd(*stop), "live Workbench child")
    code, _, err, calls = bench.herd(*stop, "--force")
    check(
        "forced stop skips the child check",
        code == 0
        and calls == [bench.events, ["kill", "t5", "--json"], ["rm", "t5", "--json"]],
        err or calls,
    )

    child["state"] = "finished"
    bench.can("events", events)
    code, out, err, _ = bench.herd("status", "--run", run)
    check(
        "a finished child unblocks a report",
        code == 0 and out["workers"][0]["needs_report"],
        out or err,
    )
    code, _, err, _ = bench.herd(*stop)
    check("a finished child lets the parent stop", code == 0, err)


def running(address):
    """A live child as hc wait lists it after a timeout: not news."""
    return {"terminal": address, "reason": "running", "status": "working", "turn": 1}


def test_wait(bench):
    bench.can("events", snapshot(bench))
    run = str(bench.run_folder)
    timeout = {"reason": "timeout", "ended": False, "children": [], "terminal": "t1"}
    # hc lists every live child of the caller, of this run or not.
    live = [running(address) for address in ("t5", "t6", "t7", "t9", "t10")]
    bench.can("wait", {**timeout, "children": live})
    code, out, err, calls = bench.herd("wait", "--run", run)
    check("wait exits 0 after a timeout", code == 0, err)
    check(
        "a timeout gives running children as no news",
        out["wait"] == {**timeout, "other": []},
        out,
    )
    check(
        "wait includes the status",
        {row["name"] for row in out["status"]["workers"]}
        == {"build", "docs", "tests", "old"},
        out,
    )
    check(
        "wait asks once for any child",
        [c for c in calls if c[0] == "wait"]
        == [["wait", "--children", "any", "--json", "--timeout", "1800"]],
        calls,
    )

    child = {"terminal": "t5", "reason": "status", "status": "done", "turn": 1}
    news = {"reason": "children", "ended": True, "children": [child], "terminal": "t1"}
    foreign = {**child, "terminal": "t9"}
    plain = {"terminal": "t10", "reason": "exit", "exit_code": 0}
    # The exit code of hc wait carries no meaning: only its reason does.
    children = [foreign, running("t7"), child, plain]
    bench.can("wait", {**news, "children": children}, code=3)
    code, out, err, calls = bench.herd("wait", "--run", run, "--timeout", "5")
    check(
        "wait gives this run's news, and that of other children apart",
        code == 0 and out["wait"] == {**news, "other": [foreign, plain]},
        out,
    )
    check(
        "wait passes the timeout",
        any(c[0] == "wait" and value(c, "--timeout") == "5" for c in calls),
        calls,
    )
    # A direct launch has no launch task, so its idle prompt at startup ends hc
    # wait. hc returned at once, so the wait must not look like a timeout.
    starting = {"terminal": "t5", "reason": "status", "status": "idle", "turn": 0}
    bench.can("wait", {**news, "children": [starting, running("t7")]})
    code, out, err, calls = bench.herd("wait", "--run", run)
    check(
        "a worker idle at startup is no news",
        code == 0 and out["wait"] == {**news, "children": [], "other": []},
        out or err,
    )
    exited = {**starting, "reason": "exit", "exit_code": 1}
    bench.can("wait", {**news, "children": [exited]})
    code, out, err, _ = bench.herd("wait", "--run", run)
    check(
        "an exit before turn one is news",
        code == 0 and out["wait"]["children"] == [exited],
        out or err,
    )
    # A second wait cannot recover any of these events.
    bench.can("wait", {**news, "children": [exited, foreign]})
    code, out, err, _ = bench.herd("wait", "--run", run, FAIL_AFTER_WAIT="1")
    check(
        "a failed status read preserves the news that wait consumed",
        code == 1
        and isinstance(out, dict)
        and out["wait"] == {**news, "children": [exited], "other": [foreign]}
        and out.get("status") is None
        and "snapshot" in out["error"],
        out or err,
    )
    bench.can("events", snapshot(bench))
    bench.can("wait", {"error": "disconnected"}, code=1)
    refused("failed wait", bench.herd("wait", "--run", run), "disconnected", ["wait"])
    bench.can("wait", {**news, "children": [None]})
    refused("malformed wait", bench.herd("wait", "--run", run), "invalid", ["wait"])
    bench.can("wait", {**news, "children": [{**child, "terminal": ["t5"]}]})
    refused(
        "malformed child address", bench.herd("wait", "--run", run), "invalid", ["wait"]
    )

    # With no live worker, hc wait returns at once, so a coordinator would spin.
    old = terminal("t8", "old", run, state="finished", status=None)
    bench.can("events", {"terminals": [old]})
    bench.can("wait", timeout)
    code, out, err, calls = bench.herd("wait", "--run", run, "--timeout", "600")
    check("wait without a live worker exits 0", code == 0, err)
    check(
        "wait stops when no workers are live",
        out["wait"]["reason"] == "no_workers",
        out,
    )
    check(
        "wait limits the final check to one second",
        any(c[0] == "wait" and value(c, "--timeout") == "1" for c in calls),
        calls,
    )
    # The last worker's exit can still be news that the coordinator has not seen.
    gone = {"terminal": "t8", "reason": "exit", "exit_code": 3}
    last = {"reason": "children", "ended": True, "children": [gone], "terminal": "t1"}
    bench.can("wait", last)
    code, out, err, calls = bench.herd("wait", "--run", run)
    check(
        "wait still gives the final exit news",
        code == 0 and out["wait"] == {**last, "other": []},
        out or err,
    )
    bench.can("wait", {**last, "children": [foreign]})
    code, out, err, calls = bench.herd("wait", "--run", run)
    check(
        "the last wait still gives other children's news",
        code == 0
        and out["wait"]
        == {**last, "reason": "no_workers", "children": [], "other": [foreign]},
        out or err,
    )
    for sender in (None, "t9"):
        message = {**timeout, "reason": "message", "ended": True, "from": sender}
        bench.can("wait", message)
        code, out, err, _ = bench.herd("wait", "--run", run)
        check(
            "the last wait preserves the message sender",
            code == 0 and out["wait"] == {**message, "other": []},
            out,
        )


def test_stop(bench):
    run = str(bench.run_folder)
    events = snapshot(bench)
    bench.can("events", events)
    # A worker can write its report before its turn ends with its hc send.
    result = bench.herd("stop", "--run", run)
    refused("stop of a worker mid-turn", result, "--force")
    check(
        "stop names the worker mid-turn and its status",
        "tests (working)" in str(result[2]) and "build" not in str(result[2]),
        result[2],
    )
    blocked = terminal("t13", "asks", run, status={"state": "blocked"})
    starting = terminal("t14", "starting", run, status={"state": "idle"}, turn=0)
    bench.can("events", {"terminals": [starting]})
    refused("stop before the first turn", bench.herd("stop", "--run", run), "--force")
    bench.can("events", {"terminals": [*events["terminals"], blocked]})
    refused(
        "stop of a blocked worker", bench.herd("stop", "--run", run, "asks"), "asks"
    )
    bench.can("events", events)
    code, out, err, calls = bench.herd("stop", "--run", run, "--force")
    check("stop --force exits 0", code == 0, err)
    check(
        "stop ends only live workers",
        sorted(c[1] for c in calls if c[0] == "kill") == ["t5", "t6", "t7"],
        calls,
    )
    check(
        "stop removes only this run's workers",
        sorted(c[1] for c in calls if c[0] == "rm") == ["t5", "t6", "t7", "t8"],
        calls,
    )
    check(
        "stop reports each worker",
        {row["name"] for row in out["stopped"] if row["removed"]}
        == {"build", "docs", "tests", "old"},
        out,
    )

    code, out, err, calls = bench.herd("stop", "--run", run, "docs", "old")
    check(
        "stop with names touches only those",
        [(c[0], c[1]) for c in calls if c[0] in ("kill", "rm")]
        == [("kill", "t6"), ("rm", "t6"), ("rm", "t8")],
        calls,
    )

    refused(
        "no coordinator",
        bench.herd("stop", "--run", run, HC_TERMINAL_ID=None),
        "HC_TERMINAL_ID",
    )
    for name in ("other", "twin", "plain"):
        refused(
            f"stop with foreign worker {name}",
            bench.herd("stop", "--run", run, "docs", name),
            name,
        )
    other = bench.root / "other" / "herd-demo"
    (other / "logs").mkdir(parents=True)
    refused(
        "stop from a different folder with the same name",
        bench.herd("stop", "--run", str(other), "build"),
        "build",
    )

    bench.can("rm", "still live", code=1)
    code, out, err, calls = bench.herd("stop", "--run", run, "--force", "docs", "tests")
    check("failed rm exits 1", code == 1, code)
    check("stop continues after failed rm", ["rm", "t7", "--json"] in calls, calls)
    check(
        "failed rm is reported",
        isinstance(out, dict)
        and out["stopped"][0]["removed"] is False
        and "still live" in out["stopped"][0]["error"],
        out,
    )


def test_clean(bench):
    """clean deletes a finished run folder, as Codex runs no `rm` unasked."""
    agents = Path("/tmp/agents")
    agents.mkdir(exist_ok=True)
    scratch = Path(tempfile.mkdtemp(prefix="herd-test.", dir=agents))
    try:
        clean_cases(bench, scratch / "repo")
    finally:
        shutil.rmtree(scratch, ignore_errors=True)


def blockers(result):
    """The exit code, whether clean removed the folder, and what blocked it."""
    code, out, err, _ = result
    if not isinstance(out, dict):
        return code, None, err
    return code, out.get("removed"), " | ".join(out.get("blockers", []))


def clean_cases(bench, scratch):
    # The literal /tmp path, which is /private/tmp on macOS.
    folder = scratch / "herd-demo.A1b2c3"
    (folder / "logs").mkdir(parents=True)
    (folder / "logs/build.report.md").write_text("Done.\n", encoding="utf-8")
    (folder / "logs/run.md").write_text("Build\n", encoding="utf-8")
    real = folder.resolve()
    # hc ls gives no labels, so clean reads the labels of all terminals.
    bench.can("ls", {"terminals": []})
    live = [
        terminal("t5", "build", str(real), parent="t99"),
        terminal("t6", "build", str(bench.run_folder)),
    ]
    bench.can("events", {"terminals": live})
    result = bench.herd("clean", "--run", str(folder))
    code, removed, blocked = blockers(result)
    check("clean with a live worker exits 1", code == 1 and removed is False, result)
    check(
        "clean names only the live worker of the run",
        "t5" in blocked and "t6" not in blocked,
        blocked,
    )
    check(
        "clean asks hc for every terminal",
        ["events", "--json"] in result[3],
        result[3],
    )
    check("clean keeps a folder with a live worker", folder.is_dir())

    # A link to a run folder outside /tmp/agents, with a live worker.
    link = scratch / "herd-link"
    link.symlink_to(bench.run_folder)
    code, removed, blocked = blockers(bench.herd("clean", "--run", str(link)))
    check(
        "clean lists every blocker",
        code == 1
        and removed is False
        and all(text in blocked for text in ("symlink", "/tmp/agents", "t6")),
        blocked,
    )
    check("clean keeps the linked folder", bench.run_folder.is_dir())

    # The run folder of a live worker, by another name or inside the given one.
    outer = scratch / "outer"
    case = scratch / "herd-Case"
    for path in (outer / "inner", case):
        (path / "logs").mkdir(parents=True)
    (outer / "logs").mkdir()
    holders = [("a folder that holds a live run", outer, outer / "inner")]
    # APFS and HFS+ are case-insensitive by default.
    if (scratch / "HERD-case").exists():
        holders.append(
            ("a live run's folder in other case", scratch / "HERD-case", case)
        )
    for name, given, used in holders:
        bench.can("events", {"terminals": [terminal("t7", "x", str(used.resolve()))]})
        code, removed, blocked = blockers(bench.herd("clean", "--run", str(given)))
        check(
            f"clean refuses {name}",
            code == 1 and removed is False and "t7" in blocked,
            blocked,
        )
        check(f"clean keeps {name}", used.is_dir())

    bench.can("events", {"terminals": []})
    inner = scratch / "herd-inner"
    inner.symlink_to(folder)
    alias = scratch.parent / "alias"
    alias.symlink_to(scratch)
    unrelated = scratch / "other.A1b2c3"
    (unrelated / "logs").mkdir(parents=True)
    no_ledger = scratch / "herd-review.A1b2c3"
    (no_ledger / "logs").mkdir(parents=True)
    linked = scratch / "herd-linked.A1b2c3"
    linked.mkdir()
    (linked / "logs").symlink_to(folder / "logs")
    (scratch / "logs").mkdir()
    for name, path, text in (
        ("a link in /tmp/agents", inner, "symlink"),
        ("a folder outside /tmp/agents", bench.run_folder, "/tmp/agents"),
        ("an unrelated scratch folder", unrelated, "scratch herd-"),
        ("a matching name without a ledger", no_ledger, "logs/run.md"),
        ("a linked logs folder", linked, "logs/run.md"),
        ("a linked parent", alias / folder.name, "scratch herd-"),
        ("a traversal", scratch / ".." / "repo" / folder.name, "scratch herd-"),
        ("a repo with a logs folder", scratch, "scratch herd-"),
    ):
        code, removed, blocked = blockers(bench.herd("clean", "--run", str(path)))
        check(f"clean refuses {name}", code == 1 and text in blocked, blocked)
    check(
        "clean keeps the refused folders",
        folder.is_dir() and inner.is_symlink() and bench.run_folder.is_dir(),
    )

    bench.can("events", "hc is down", code=1)
    refused("clean without hc", bench.herd("clean", "--run", str(folder)), "down")
    check("clean keeps the folder when hc fails", folder.is_dir())

    unknown = terminal("t9", "maybe", str(real), state=None)
    bench.can("events", {"terminals": [unknown]})
    code, removed, blocked = blockers(bench.herd("clean", "--run", str(folder)))
    check(
        "clean keeps the run when its worker state is unknown",
        code == 1 and removed is False and "t9" in blocked and folder.is_dir(),
        blocked,
    )

    ended = terminal("t8", "old", str(real), state="finished", status=None)
    bench.can("events", {"terminals": [ended]})
    code, out, err, _ = bench.herd("clean", "--run", str(folder))
    check(
        "clean deletes an idle run folder",
        code == 0
        and isinstance(out, dict)
        and out.get("removed") is True
        and out.get("folder") == str(real)
        and not folder.exists(),
        out or err,
    )


# The tables and trust levels in the form that Codex writes, among other keys.
CODEX_TRUST_CONFIG = (
    'model = "gpt-6.3-astra"\n\n'
    '[projects."/repos/main"]\ntrust_level = "trusted"\n\n'
    '[projects."/repos/say \\"hi\\" \\\\ there"]\ntrust_level = "untrusted"\n\n'
    '[features]\ntrust_level = "trusted"\n'
)
CODEX_TRUST = {
    "projects": {
        "/repos/main": {"trust_level": "trusted"},
        '/repos/say "hi" \\ there': {"trust_level": "untrusted"},
    }
}


def test_old_python(bench):
    """A coordinator can run macOS's Python 3.9, which has no tomllib."""
    # The fallback parser itself, in this Python, whatever /usr/bin/python3 has.
    read_codex_trust = runpy.run_path(str(SCRIPT))["read_codex_trust"]
    check(
        "read_codex_trust gives the Codex trust levels",
        read_codex_trust(CODEX_TRUST_CONFIG) == CODEX_TRUST,
        read_codex_trust(CODEX_TRUST_CONFIG),
    )
    old = Path("/usr/bin/python3")
    if not old.is_file():
        return
    done = sp.run(
        [str(old), "-I", "-B", str(SCRIPT), "--help"],
        check=False,
        capture_output=True,
        text=True,
    )
    check("herd.py loads in /usr/bin/python3", done.returncode == 0, done.stderr)

    config, expected = CODEX_TRUST_CONFIG, CODEX_TRUST
    # Test the fallback even if the system Python already includes tomllib.
    program = (
        "import json, runpy, sys;"
        " sys.modules['tomllib'] = None;"
        " read_toml = runpy.run_path(sys.argv[1])['read_toml'];"
        " print(json.dumps(read_toml(sys.stdin.read())))"
    )
    done = sp.run(
        [str(old), "-I", "-B", "-c", program, str(SCRIPT)],
        input=config,
        check=False,
        capture_output=True,
        text=True,
    )
    found = parse(done.stdout)
    check(
        "read_toml in /usr/bin/python3 gives the Codex trust levels",
        found == expected,
        found or done.stderr,
    )
    if HAS_TOMLLIB:
        import tomllib

        full = tomllib.loads(config)
        check(
            "read_toml in /usr/bin/python3 matches tomllib",
            found == {"projects": full["projects"]},
            full,
        )


def main():
    with tempfile.TemporaryDirectory() as folder:
        bench = Bench(Path(folder).resolve())
        tests = (
            test_discovery,
            test_old_python,
            test_start_modes,
            test_hc_names,
            test_core_account,
            test_trust,
            test_restart,
            test_start_argv,
            test_worker_report,
            test_worker_start,
            test_start_limits,
            test_simultaneous_starts,
            test_worker_delegation,
            test_refusals,
            test_status,
            test_waiting_parent,
            test_wait,
            test_send,
            test_stop,
            test_clean,
        )
        for test in tests:
            try:
                test(bench)
            # A result of the wrong shape is a failure of that test only.
            except (LookupError, TypeError, AttributeError, OSError) as error:
                failures.append(f"{test.__name__} stopped: {error!r}")
    for failure in failures:
        print(f"FAIL {failure}")
    if failures:
        return 1
    print("workbench: all checks passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())

"""Test the worker CLI of the herd skill on a fake hc.

Uses the repo's template commands, fake tools and a temp HOME. Starts no terminal.
"""

import json
import os
import subprocess as sp
import sys
import tempfile
import time
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
SCRIPT = REPO / "skills/my-skills/herd/scripts/herd.py"
COORDINATOR = "t1"
# Quotes and `$` in the body and in the run path must reach the agent unchanged.
BODY = 'Rules for "$HOME" workers: don\'t run `hc run`.\n\nThe task is at the end.'
# The arguments that each template command gives its tool, then those for the
# model and the effort.
DIRECT_ARGS = {
    "claude": (
        ["--disallowedTools", "Bash(hc run:*)"],
        ["--model", "haiku", "--effort", "low"],
    ),
    "codex": (
        ["--no-daemon", "-a", "never", "-m", "gpt-6.3-astra"],
        ["-c", "model_reasoning_effort=low"],
    ),
    "grok": (
        ["--deny", "Bash(hc run:*)"],
        ["-m", "haiku", "--reasoning-effort", "low"],
    ),
}
TEMPLATES = [
    f"{tool}-{role}" for tool in DIRECT_ARGS for role in ("worker", "reviewer")
]
FAKE_HC = """#!{python} -I
import json, os, sys, time
from pathlib import Path

folder = Path(os.environ["FAKE_HC_DIR"])
args = sys.argv[1:]
with open(folder / "log", "a", encoding="utf-8") as log:
    log.write(json.dumps(args) + "\\n")
canned = folder / (args[0] + ".json")
if canned.exists():
    sys.stdout.write(canned.read_text(encoding="utf-8"))
    sys.stdout.flush()
if args[0] == os.environ.get("REMOVE_FAKE_HC_AFTER"):
    Path(sys.argv[0]).unlink()
if args[0] == "events":
    time.sleep(20)  # The real one streams until it is stopped.
code = folder / (args[0] + ".rc")
status = int(code.read_text()) if code.exists() else 0
if status < 0:
    os.kill(os.getpid(), -status)
sys.exit(status)
"""
FAKE_TOOL = """#!{python} -I
import json, os, sys

with open(os.environ["FAKE_TOOL_OUT"], "w", encoding="utf-8") as out:
    json.dump({{"argv": sys.argv, "worker": os.environ.get("HERD_WORKER"),
                "claude": os.environ.get("CLAUDE_CONFIG_DIR"),
                "codex": os.environ.get("CODEX_HOME")}}, out)
"""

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
        self.tool_out = root / "tool.json"
        templates = self.home / ".config/herdr-core/templates"
        for folder in (templates, self.bin, self.hc, self.logs):
            folder.mkdir(parents=True)
        self.commands = {}
        for name in TEMPLATES:
            source = REPO / "herdr-core/templates" / f"{name}.md"
            header = source.read_text(encoding="utf-8").split("\n---\n", 1)[0]
            self.commands[name] = header.split("\ncommand: ")[1]
            (templates / f"{name}.md").write_text(
                f"{header}\n---\n{BODY}\n", encoding="utf-8"
            )
        # Existing templates outside Herd must not be launched.
        for name, command in (("vim-worker", "vim"), ("claude-extra", "claude")):
            text = f"---\ndescription: A fake.\ncommand: {command}\n---\n{BODY}\n"
            (templates / f"{name}.md").write_text(text, encoding="utf-8")
        self.script("hc", FAKE_HC)
        (self.bin / "env").symlink_to("/usr/bin/env")
        for tool in DIRECT_ARGS:
            self.script(tool, FAKE_TOOL)

    def check_command(self, template, line, expected):
        """Run the shell command with only the fake tools and env on PATH."""
        self.tool_out.unlink(missing_ok=True)
        sp.run(
            ["/bin/sh", "-c", line],
            check=False,
            env=self.env(
                PATH=str(self.bin),
                CLAUDE_CONFIG_DIR=str(self.home / ".claude-work"),
                CODEX_HOME=str(self.home / ".codex-reserve"),
            ),
            timeout=30,
        )
        seen = parse(self.tool_out.read_text() if self.tool_out.exists() else "")
        tool = template.split("-")[0]
        check(
            f"{template} gets its flags and prompt",
            isinstance(seen, dict)
            and seen["argv"] == [str(self.bin / tool), *expected],
            seen,
        )
        check(
            f"{template} sets HERD_WORKER only for Claude",
            isinstance(seen, dict)
            and seen["worker"] == ("1" if tool == "claude" else None),
            seen,
        )
        if tool in ("claude", "codex"):
            check(
                f"{template} uses the default account",
                isinstance(seen, dict) and seen[tool] is None,
                seen,
            )

    def script(self, name, source):
        path = self.bin / name
        path.write_text(source.format(python=sys.executable), encoding="utf-8")
        path.chmod(0o755)

    def env(self, **changes):
        env = {
            k: v
            for k, v in os.environ.items()
            if k not in ("XDG_CONFIG_HOME", "HERD_WORKER")
        }
        env.update(
            HOME=str(self.home),
            PATH=f"{self.bin}{os.pathsep}{env['PATH']}",
            HC_TERMINAL_ID=COORDINATOR,
            FAKE_HC_DIR=str(self.hc),
            FAKE_TOOL_OUT=str(self.tool_out),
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

    def brief(self, name):
        (self.logs / f"{name}.brief.md").write_text("Do it.\n", encoding="utf-8")

    def start(self, name, template, *more, **env):
        self.brief(name)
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

    def task(self, name, mode):
        return (
            f"Brief: {self.logs}/{name}.brief.md. Report: {self.logs}/{name}.report.md."
            f" Coordinator: {COORDINATOR}. Mode: {mode}."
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
    for mark in ("--", *TEMPLATES):
        if mark in run:
            return run[: run.index(mark)], labels, run[run.index(mark) :]
    return run, labels, []


def test_start_template(bench):
    bench.can("get", coordinator("claude-code"))
    bench.can("run", {"address": "t5", "first_message": {"sent": True}})
    code, out, err, calls = bench.start(
        "build", "claude-worker", "--cwd", str(bench.root)
    )
    options, labels, rest = launch(calls)
    check("quiet start exits 0", code == 0, err)
    check("quiet start has --no-notify", "--no-notify" in options, options)
    check("start is in the background", options[:3] == ["run", "--bg", "--json"])
    check("start gives the name", "build" == value(options, "--name"), options)
    check("start gives the cwd", str(bench.root) == value(options, "--cwd"), options)
    check(
        "template start passes the template and the task",
        rest == ["claude-worker", bench.task("build", "quiet")],
        rest,
    )
    check(
        "labels without a model",
        labels == [f"herd={bench.run_folder}", "tool=claude", "role=worker"],
        labels,
    )
    check("coordinator is read once", calls[0] == ["get", COORDINATOR, "--json"])
    check("only get and run are called", [c[0] for c in calls] == ["get", "run"])
    wanted = {"name": "build", "terminal": "t5", "mode": "quiet", "sent": True}
    check("start result", isinstance(out, dict) and wanted.items() <= out.items(), out)
    check("start names the launch", out["launch"] == "template", out)
    check("start without an old report moves nothing", out["moved"] is None, out)
    check(
        "start names the report",
        out["report"] == f"{bench.logs}/build.report.md",
        out,
    )

    bench.can("run", {"address": "t6", "first_message": {"sent": False, "reason": "x"}})
    code, out, err, calls = bench.start("slow", "claude-worker")
    check("unsent first message exits 0", code == 0, err)
    check("unsent first message is reported", out["sent"] is False, out)
    check("unsent reason is reported", out["reason"] == "x", out)
    check(
        "cwd defaults to the caller's",
        value(launch(calls)[0], "--cwd") == os.getcwd(),
        calls,
    )


def test_restart(bench):
    """A new start on the same brief must not show the old worker's report."""
    bench.can("get", coordinator("claude-code"))
    bench.can("run", {"address": "t5", "first_message": {"sent": True}})
    report = bench.logs / "again.report.md"
    aside = [bench.logs / f"again.report.{k}.md" for k in (1, 2)]
    report.write_text("Done: first.\n")
    code, out, err, _ = bench.start("again", "claude-worker")
    check("restart exits 0", code == 0, err)
    check("restart names the moved report", out["moved"] == str(aside[0]), out)
    check(
        "restart moves the old report aside",
        not report.exists() and aside[0].read_text() == "Done: first.\n",
    )
    report.write_text("Done: second.\n")
    _, out, _, _ = bench.start("again", "claude-worker")
    check("second restart takes the next number", out["moved"] == str(aside[1]), out)
    check(
        "second restart keeps the first moved report",
        aside[0].read_text() == "Done: first.\n"
        and aside[1].read_text() == "Done: second.\n",
    )
    report.write_text("Done: third.\n")
    bench.can("run", {"error": "name taken"}, code=1)
    code, _, err, _ = bench.start("again", "claude-worker")
    check(
        "failed restart gives hc's error", code == 1 and "name taken" in str(err), err
    )
    # The name can be taken by a live worker, and that report is its own.
    check(
        "failed restart puts the report back",
        report.is_file()
        and report.read_text() == "Done: third.\n"
        and not (bench.logs / "again.report.3.md").exists(),
        sorted(path.name for path in bench.logs.glob("again.report*")),
    )
    check(
        "failed restart says that the report is back",
        f"back at {report}" in dict(err).get("error", ""),
        err,
    )
    try:
        result = bench.start(
            "again", "claude-worker", REMOVE_FAKE_HC_AFTER="get", PATH=str(bench.bin)
        )
        refused("hc disappeared before launch", result, "back at")
        check("missing hc restores the report", report.is_file())
    finally:
        bench.script("hc", FAKE_HC)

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
    aside = [bench.logs / f"build.report.{k}.md" for k in (1, 2)]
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
        "send result",
        out
        == {
            "name": "build",
            "terminal": "t5",
            "moved": str(aside[0]),
            "send": {"started": True, "turn": 2},
        },
        out,
    )
    check(
        "send moves the report aside",
        not report.exists() and aside[0].read_text() == "Done: built it.\n",
    )
    code, out, err, calls = bench.herd("status", "--run", run)
    rows = {row["name"]: row for row in out["workers"]}
    check(
        "a done worker needs a report again after a send",
        rows["build"]["report"] is None and rows["build"]["needs_report"] is True,
        rows["build"],
    )

    report.write_text("Done: fixed it.\n")
    code, out, err, calls = bench.herd("send", "--run", run, "build", "More.")
    check("second send takes the next number", out["moved"] == str(aside[1]), out)
    code, out, err, calls = bench.herd("send", "--run", run, "docs", "Go on.")
    check("send without a report moves nothing", out["moved"] is None, out)

    for name in ("other", "twin", "plain", "nobody"):
        result = bench.herd("send", "--run", run, name, "Hi.")
        refused(f"send to {name}, not a worker of this run", result, name)
    refused(
        "send to a finished worker",
        bench.herd("send", "--run", run, "old", "Hi."),
        "old",
    )
    refused(
        "send without a coordinator",
        bench.herd("send", "--run", run, "build", "Hi.", HC_TERMINAL_ID=None),
        "HC_TERMINAL_ID",
    )

    third = bench.logs / "build.report.3.md"
    report.write_text("Done: again.\n")
    bench.can("send", "blocked", code=1)
    result = bench.herd("send", "--run", run, "build", "Hi.")
    refused("failed send", result, "blocked", ["send"])
    check(
        "failed send puts the report back",
        report.is_file()
        and report.read_text() == "Done: again.\n"
        and not third.exists(),
    )
    check(
        "failed send says that the report is back",
        f"back at {report}" in dict(result[2]).get("error", ""),
    )

    bench.can("send", '{"started":')
    result = bench.herd("send", "--run", run, "build", "Hi.")
    refused("truncated send reply", result, "before retrying", ["send"])
    check(
        "truncated reply keeps the previous report aside",
        not report.exists() and third.read_text() == "Done: again.\n",
    )
    _, out, _, _ = bench.herd("status", "--run", run)
    row = next(w for w in out["workers"] if w["name"] == "build")
    check(
        "no stale success after a truncated reply",
        row["needs_report"] and not row["report"],
        row,
    )
    report.write_text("Done: old turn.\n")
    bench.can("send", code=-15)
    result = bench.herd("send", "--run", run, "build", "Hi.")
    refused("interrupted send", result, "before retrying", ["send"])
    check("interrupted send keeps the old report aside", not report.exists())
    # hc sent the text, but did not observe the worker start in time.
    for reply in ({"started": False}, {"started": None}, {"turn": 1}):
        report.write_text("Done: old turn.\n")
        bench.can("send", reply)
        result = bench.herd("send", "--run", run, "build", "Hi.")
        refused("unconfirmed turn", result, "confirm", ["send"])
        check("unconfirmed send keeps the old report aside", not report.exists())
    bench.can("send")
    for path in bench.logs.glob("build.report*.md"):
        path.unlink()


def value(options, flag):
    return options[options.index(flag) + 1] if flag in options else None


def test_modes(bench):
    bench.can("run", {"address": "t5", "first_message": {"sent": True}})
    cases = (
        ("codex", None, "send"),
        ("zsh", None, "send"),
        (None, "/bin/zsh", "send"),
        ("grok", None, "quiet"),
        (None, "/opt/bin/claude", "quiet"),
        (None, "/opt/bin/codex", "send"),
    )
    for app, program, mode in cases:
        bench.can("get", coordinator(app, program))
        code, out, err, calls = bench.start("build", "codex-worker")
        options, _, rest = launch(calls)
        who = f"coordinator {app or program}"
        check(f"{who} exits 0", code == 0, err)
        check(f"{who} gives mode {mode}", out["mode"] == mode, out)
        check(
            f"{who} task ends with the mode",
            rest[-1:] == [bench.task("build", mode)],
            rest,
        )
        check(
            f"{who} notes are {'off' if mode == 'quiet' else 'on'}",
            ("--no-notify" in options) == (mode == "quiet"),
            options,
        )


def test_start_direct(bench):
    bench.can("get", coordinator("claude-code"))
    bench.can("run", {"address": "t7"})
    message = f"{BODY}\n\n{bench.task('build', 'quiet')}"
    for template in TEMPLATES:
        tool, role = template.split("-")
        fixed, chosen = DIRECT_ARGS[tool]
        if tool == "claude":
            fixed = ["--agent", role, *fixed]
        bench.check_command(template, bench.commands[template], fixed)
        model = "gpt-6.3-astra" if tool == "codex" else "haiku"
        code, out, err, calls = bench.start(
            "build", template, "--model", model, "--effort", "low"
        )
        options, labels, rest = launch(calls)
        check(f"{template} direct start exits 0", code == 0, err)
        check(
            f"{template} labels with the model",
            labels
            == [
                f"herd={bench.run_folder}",
                f"tool={tool}",
                f"role={role}",
                f"model={model}",
            ],
            labels,
        )
        check(f"{template} direct start is quiet", "--no-notify" in options, options)
        check(f"{template} runs sh", rest[:3] == ["--", "sh", "-c"], rest[:3])
        check(f"{template} runs one shell line", len(rest) == 4, rest)
        check(f"{template} direct result", out["launch"] == "direct", out)
        check(f"{template} direct sent", out["sent"] is True and out["note"], out)
        if len(rest) != 4:
            continue
        bench.check_command(template, rest[3], [*fixed, *chosen, message])

    code, out, err, calls = bench.start("build", "codex-worker", "--effort", "high")
    _, labels, rest = launch(calls)
    check("effort alone starts direct", rest[:3] == ["--", "sh", "-c"], rest)
    bench.check_command(
        "codex-worker",
        rest[3],
        [*DIRECT_ARGS["codex"][0], "-c", "model_reasoning_effort=high", message],
    )
    check("effort alone gives no model label", len(labels) == 3, labels)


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
    bench.can("run", {"address": "t5", "first_message": {"sent": True}})
    run = str(bench.run_folder)
    start = bench.start
    refused("bad name", start("Bad name", "claude-worker"), "name")
    refused("long name", start("a" * 33, "claude-worker"), "name")
    refused("unknown template", start("build", "claude-nope"), "template")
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
    refused(
        "missing run folder",
        bench.herd("status", "--run", str(bench.root / "none")),
        "run folder",
    )
    refused(
        "run folder without logs",
        bench.herd("status", "--run", str(bench.root)),
        "logs",
    )
    refused("unknown command", bench.herd("dance", "--run", run), "dance")
    refused("bad timeout", bench.herd("wait", "--run", run, "--timeout", "x"), "x")

    bench.can("run", {"error": "name taken"}, code=1)
    refused("failed hc run", start("build", "claude-worker"), "name taken", ["run"])
    bench.can("run", "not json")
    refused("hc run without JSON", start("build", "claude-worker"), "not json", ["run"])
    bench.can("get", "no such terminal", code=1)
    code, _, err, calls = start("build", "claude-worker")
    check("failed hc get exits 1", code == 1 and "no such terminal" in str(err), err)
    check("failed hc get starts nothing", [c[0] for c in calls] == ["get"], calls)
    bench.can("get", {**coordinator("codex"), "state": "finished"})
    refused("stale coordinator", start("build", "claude-worker"), "live")


def terminal(address, name, run, **more):
    labels = {"herd": run, "tool": "claude", "role": "worker", "where": "x / 1"}
    base = {
        "address": address,
        "name": name,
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
        "channel": None,
        "seq": 7,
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
    bench.can("events", snapshot(bench))
    (bench.logs / "build.report.md").write_text("Done: built it.\n\nMore.\n")
    (bench.logs / "other.report.md").write_text("Done: not of this run.\n")
    began = time.monotonic()
    code, out, err, calls = bench.herd("status", "--run", f"{bench.run_folder}/")
    check("status exits 0", code == 0, err)
    check("status stops the event stream", time.monotonic() - began < 10)
    check(
        "status reads only the snapshot",
        calls == [bench.events],
        calls,
    )
    check("status names the run", out["run"] == "herd-demo", out)
    rows = {row["name"]: row for row in out["workers"]}
    check("status lists only this run", list(rows) == ["build", "docs", "tests", "old"])
    check(
        "status row of a reported worker",
        rows.get("build")
        == {
            "name": "build",
            "terminal": "t5",
            "tool": "claude",
            "role": "worker",
            "model": None,
            "state": "live",
            "status": "done",
            "turn": 2,
            "exit_code": None,
            "report": "Done: built it.",
            "report_exists": True,
            "needs_report": False,
        },
        rows.get("build"),
    )
    docs, tests, old = (rows.get(name, {}) for name in ("docs", "tests", "old"))
    check("status gives the model", docs.get("model") == "haiku", docs)
    check(
        "done without a report needs a report",
        docs.get("needs_report") is True
        and docs.get("report") is None
        and docs.get("report_exists") is False,
        docs,
    )
    check(
        "a working worker needs no report yet",
        tests.get("status") == "working" and tests.get("needs_report") is False,
        tests,
    )
    check(
        "status of a finished worker",
        (old.get("state"), old.get("status"), old.get("exit_code"))
        == ("finished", None, 3),
        old,
    )

    bench.can("events", "")
    code, out, err, calls = bench.herd("status", "--run", str(bench.run_folder))
    check("status without a snapshot fails", code == 1 and "error" in err, err)
    bench.can("events", {"terminals": [terminal(None, "build", str(bench.run_folder))]})
    refused(
        "missing worker address",
        bench.herd("stop", "--run", str(bench.run_folder)),
        "snapshot",
    )

    # A worker that starts with its task as an argument is idle before its first turn.
    idle = {"app": "claude-code", "state": "idle"}
    fresh = terminal("t11", "fresh", str(bench.run_folder), status=idle, turn=0)
    bench.can("events", {"channel": None, "seq": 8, "terminals": [fresh]})
    code, out, err, calls = bench.herd("status", "--run", str(bench.run_folder))
    row = out["workers"][0] if code == 0 else {}
    check(
        "an idle worker before its first turn needs no report",
        row.get("needs_report") is False,
        row,
    )


def test_wait(bench):
    bench.can("events", snapshot(bench))
    run = str(bench.run_folder)
    timeout = {"reason": "timeout", "ended": False, "children": [], "terminal": "t1"}
    bench.can("wait", timeout)
    code, out, err, calls = bench.herd("wait", "--run", run)
    check("wait exits 0 after a timeout", code == 0, err)
    check("wait gives hc's result", out["wait"] == timeout, out)
    check(
        "wait adds the status",
        [row["name"] for row in out["status"]["workers"]]
        == ["build", "docs", "tests", "old"],
        out,
    )
    check(
        "wait reads the snapshot, waits once for any child, then reads it again",
        calls
        == [
            bench.events,
            ["wait", "--children", "any", "--json", "--timeout", "1800"],
            bench.events,
        ],
        calls,
    )

    child = {"terminal": "t5", "reason": "status", "status": "done", "turn": 1}
    news = {"reason": "children", "ended": True, "children": [child], "terminal": "t1"}
    # The exit code of hc wait carries no meaning: only its reason does.
    bench.can("wait", news, code=3)
    code, out, err, calls = bench.herd("wait", "--run", run, "--timeout", "5")
    check("wait exits 0 on child news", code == 0, err)
    check("wait gives the child news", out["wait"] == news, out)
    check("wait passes the timeout", calls[1][-2:] == ["--timeout", "5"], calls)

    foreign = {**child, "terminal": "t9"}
    bench.can("wait", {**news, "children": [foreign, child]})
    code, out, err, _ = bench.herd("wait", "--run", run)
    check("wait reports only this run's news", code == 0 and out["wait"] == news, out)
    bench.can("wait", {"error": "disconnected"}, code=1)
    refused("failed wait", bench.herd("wait", "--run", run), "disconnected", ["wait"])
    bench.can("wait", {**news, "children": [None]})
    refused("malformed wait", bench.herd("wait", "--run", run), "invalid", ["wait"])

    bench.can("wait", "no children", code=1)
    code, out, err, calls = bench.herd("wait", "--run", run)
    check("wait without JSON fails", code == 1 and "no children" in str(err), err)
    for command in ("wait", "status", "stop"):
        refused(
            f"{command} without a coordinator",
            bench.herd(command, "--run", run, HC_TERMINAL_ID=None),
            "HC_TERMINAL_ID",
        )

    # With no live worker, hc wait returns at once, so a coordinator would spin.
    old = terminal("t8", "old", run, state="finished", status=None)
    bench.can("events", {"channel": None, "seq": 9, "terminals": [old]})
    bench.can("wait", timeout)
    code, out, err, calls = bench.herd("wait", "--run", run, "--timeout", "600")
    check("wait without a live worker exits 0", code == 0, err)
    check(
        "wait without a live worker says so, and keeps the rest of hc's result",
        isinstance(out, dict)
        and out["wait"] == {**timeout, "reason": "no_workers"}
        and [row["name"] for row in out["status"]["workers"]] == ["old"],
        out,
    )
    check(
        "wait without a live worker asks hc for 1 second only",
        calls
        == [
            bench.events,
            ["wait", "--children", "any", "--json", "--timeout", "1"],
            bench.events,
        ],
        calls,
    )
    # The last worker's exit can still be news that the coordinator has not seen.
    gone = {"terminal": "t8", "reason": "exit", "exit_code": 3}
    last = {"reason": "children", "ended": True, "children": [gone], "terminal": "t1"}
    bench.can("wait", last)
    code, out, err, calls = bench.herd("wait", "--run", run)
    check(
        "wait without a live worker still gives exit news",
        code == 0 and isinstance(out, dict) and out["wait"] == last,
        out or err,
    )
    for sender in (None, "t9"):
        message = {**timeout, "reason": "message", "ended": True, "from": sender}
        bench.can("wait", message)
        code, out, err, _ = bench.herd("wait", "--run", run)
        check(
            "the last wait preserves the message sender",
            code == 0 and out["wait"] == message,
            out,
        )


def test_stop(bench):
    run = str(bench.run_folder)
    bench.can("events", snapshot(bench))
    code, out, err, calls = bench.herd("stop", "--run", run)
    check("stop exits 0", code == 0, err)
    check(
        "stop ends the live workers of this run and removes them all",
        calls[1:]
        == [
            ["kill", "t5", "--json"],
            ["rm", "t5", "--json"],
            ["kill", "t6", "--json"],
            ["rm", "t6", "--json"],
            ["kill", "t7", "--json"],
            ["rm", "t7", "--json"],
            ["rm", "t8", "--json"],
        ],
        calls,
    )
    check(
        "stop reports each worker",
        out["stopped"][0] == {"name": "build", "terminal": "t5", "removed": True}
        and len(out["stopped"]) == 4,
        out,
    )

    code, out, err, calls = bench.herd("stop", "--run", run, "docs", "old")
    check(
        "stop with names touches only those",
        calls[1:]
        == [["kill", "t6", "--json"], ["rm", "t6", "--json"], ["rm", "t8", "--json"]],
        calls,
    )

    refused(
        "stop of another run's worker",
        bench.herd("stop", "--run", run, "docs", "other"),
        "other",
    )
    refused(
        "stop of another coordinator's worker",
        bench.herd("stop", "--run", run, "twin"),
        "twin",
    )
    other = bench.root / "other" / "herd-demo"
    (other / "logs").mkdir(parents=True)
    refused(
        "stop from a different folder with the same name",
        bench.herd("stop", "--run", str(other), "build"),
        "build",
    )
    refused(
        "stop of an unlabeled terminal",
        bench.herd("stop", "--run", run, "plain"),
        "plain",
    )

    bench.can("rm", "still live", code=1)
    code, out, err, calls = bench.herd("stop", "--run", run, "docs", "tests")
    check("failed rm exits 1", code == 1, code)
    check("failed rm does not stop the next worker's stop", len(calls) == 5, calls)
    check(
        "failed rm is reported",
        isinstance(out, dict)
        and out["stopped"][0]["removed"] is False
        and "still live" in out["stopped"][0]["error"],
        out,
    )
    bench.can("rm")


def main():
    with tempfile.TemporaryDirectory() as folder:
        bench = Bench(Path(folder).resolve())
        tests = (
            test_start_template,
            test_restart,
            test_modes,
            test_start_direct,
            test_refusals,
            test_status,
            test_wait,
            test_send,
            test_stop,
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
    print("herd: all checks passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())

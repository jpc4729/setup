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

print(json.dumps({{"argv": sys.argv, "worker": os.environ.get("HERD_WORKER"),
                  "claude": os.environ.get("CLAUDE_CONFIG_DIR"),
                  "codex": os.environ.get("CODEX_HOME")}}))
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
        templates = self.home / ".config/herdr-core/templates"
        for folder in (templates, self.bin, self.hc, self.logs):
            folder.mkdir(parents=True)
        for name in TEMPLATES:
            source = REPO / "herdr-core/templates" / f"{name}.md"
            header = source.read_text(encoding="utf-8").split("\n---\n", 1)[0]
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
        result = sp.run(
            ["/bin/sh", "-c", line],
            check=False,
            capture_output=True,
            text=True,
            env=self.env(
                PATH=str(self.bin),
                CLAUDE_CONFIG_DIR=str(self.home / ".claude-work"),
                CODEX_HOME=str(self.home / ".codex-reserve"),
            ),
            timeout=30,
        )
        check(f"{template} runs its tool", result.returncode == 0, result.stderr)
        seen = parse(result.stdout)
        tool = template.split("-")[0]
        check(
            f"{template} gets its flags and prompt",
            seen["argv"] == [str(self.bin / tool), *expected],
            seen,
        )
        check(
            f"{template} sets HERD_WORKER only for Claude",
            seen["worker"] == ("1" if tool == "claude" else None),
            seen,
        )
        if tool in ("claude", "codex"):
            check(f"{template} uses the default account", seen[tool] is None, seen)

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
    bench.can("run", {"address": "t5", "first_message": {"sent": True}})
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
        check(
            f"{who} gives mode {mode}", out["mode"] == mode and out["sent"] is True, out
        )
        check(
            f"{who} sends the task to the template",
            rest == ["claude-worker", bench.task("build", mode)],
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

    bench.can("run", {"address": "t6", "first_message": {"sent": False, "reason": "x"}})
    code, out, err, calls = bench.start("slow", "claude-worker")
    options, labels, _ = launch(calls)
    check("unsent first message exits 0", code == 0, err)
    check(
        "unsent message includes the reason",
        out["sent"] is False and out["reason"] == "x",
        out,
    )
    check(
        "start identifies the worker",
        out["terminal"] == "t6" and out["name"] == "slow",
        out,
    )
    check("start is in the background", "--bg" in options, options)
    check("start gives the name", value(options, "--name") == "slow", options)
    check(
        "start labels the worker for this run",
        set(labels) == {f"herd={bench.run_folder}", "tool=claude", "role=worker"},
        labels,
    )
    check(
        "cwd defaults to the caller's",
        value(options, "--cwd") == os.getcwd(),
        calls,
    )


def test_restart(bench):
    """A new start on the same brief must not show the old worker's report."""
    bench.can("get", coordinator("claude-code"))
    bench.can("run", {"address": "t5", "first_message": {"sent": True}})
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


def test_start_direct(bench):
    bench.can("get", coordinator("claude-code"))
    bench.can("run", {"address": "t7"})
    message = f"{BODY}\n\n{bench.task('build', 'quiet')}"
    for template in TEMPLATES:
        tool, role = template.split("-")
        fixed, chosen = DIRECT_ARGS[tool]
        if tool == "claude":
            fixed = ["--agent", role, *fixed]
        model = "gpt-6.3-astra" if tool == "codex" else "haiku"
        code, out, err, calls = bench.start(
            "build", template, "--model", model, "--effort", "low"
        )
        _, labels, rest = launch(calls)
        check(f"{template} direct start exits 0", code == 0, err)
        check(
            f"{template} labels the worker and model",
            set(labels)
            == {
                f"herd={bench.run_folder}",
                f"tool={tool}",
                f"role={role}",
                f"model={model}",
            },
            labels,
        )
        check(f"{template} passes the first message directly", out["sent"] is True, out)
        check(
            f"{template} runs a shell command",
            rest[:3] == ["--", "sh", "-c"] and len(rest) == 4,
            rest,
        )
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
    labels = {"herd": run, "tool": "claude", "role": "worker"}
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

    bench.can("events", "")
    refused("missing snapshot", bench.herd("status", "--run", run), "snapshot")
    bench.can("events", {"terminals": [terminal(None, "build", run)]})
    refused("missing worker address", bench.herd("stop", "--run", run), "snapshot")


def test_wait(bench):
    bench.can("events", snapshot(bench))
    run = str(bench.run_folder)
    timeout = {"reason": "timeout", "ended": False, "children": [], "terminal": "t1"}
    bench.can("wait", timeout)
    code, out, err, calls = bench.herd("wait", "--run", run)
    check("wait exits 0 after a timeout", code == 0, err)
    check("wait gives hc's result", out["wait"] == timeout, out)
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
    # The exit code of hc wait carries no meaning: only its reason does.
    bench.can("wait", {**news, "children": [foreign, child]}, code=3)
    code, out, err, calls = bench.herd("wait", "--run", run, "--timeout", "5")
    check("wait reports only this run's news", code == 0 and out["wait"] == news, out)
    check(
        "wait passes the timeout",
        any(c[0] == "wait" and value(c, "--timeout") == "5" for c in calls),
        calls,
    )
    bench.can("wait", {"error": "disconnected"}, code=1)
    refused("failed wait", bench.herd("wait", "--run", run), "disconnected", ["wait"])
    bench.can("wait", {**news, "children": [None]})
    refused("malformed wait", bench.herd("wait", "--run", run), "invalid", ["wait"])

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
        code == 0 and out["wait"] == last,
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
    code, out, err, calls = bench.herd("stop", "--run", run, "docs", "tests")
    check("failed rm exits 1", code == 1, code)
    check("stop continues after failed rm", ["rm", "t7", "--json"] in calls, calls)
    check(
        "failed rm is reported",
        isinstance(out, dict)
        and out["stopped"][0]["removed"] is False
        and "still live" in out["stopped"][0]["error"],
        out,
    )


def main():
    with tempfile.TemporaryDirectory() as folder:
        bench = Bench(Path(folder).resolve())
        tests = (
            test_start_template,
            test_restart,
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

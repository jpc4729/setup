#!/usr/bin/env -S python3 -I
"""Start, check, message, wait for and stop the hc workers of one herd run.

A run is a folder with a `logs/` folder. Its workers are the children of the
caller's hc terminal that have the label `herd=<resolved run folder>`: hc
keeps the labels, so this script keeps no file. Standard library only. Prints one JSON line, or
`{"error": ...}` on stderr with exit code 1.

Usage:
  herd.py start --run DIR --name NAME --template TOOL-ROLE
                [--model M] [--effort E] [--cwd DIR]
  herd.py status --run DIR                 the run's workers and their reports
  herd.py send --run DIR NAME TEXT         move the report aside, then message
  herd.py wait --run DIR [--timeout N]     the next news of a child, then status
  herd.py stop --run DIR [NAME ...]        end and remove the run's workers
"""

import argparse
import json
import os
import re
import shlex
import subprocess as sp
import sys
import threading
from pathlib import Path

TOOLS = ("claude", "codex", "grok")
NAME = re.compile(r"[a-z0-9_-]{1,32}")
RUN_ID = re.compile(r"[A-Za-z0-9._-]+")
# A model or an effort goes into a label and a shell line.
CHOICE = re.compile(r"[A-Za-z0-9._:/\[\]-]{1,64}")
MODEL_ARGS = {
    "claude": ("--model", "{}"),
    "grok": ("-m", "{}"),
}
EFFORT_ARGS = {
    "claude": ("--effort", "{}"),
    "codex": ("-c", "model_reasoning_effort={}"),
    "grok": ("--reasoning-effort", "{}"),
}
# hc types nothing into these coordinators: they wait with `herd.py wait`.
# Codex, or a tool that is not known, gets the notes of hc and the worker's send.
QUIET_APPS = {"claude-code", "claude", "grok"}
QUIET_PROGRAMS = {"claude", "grok"}
WAIT_SECONDS = 1800
SNAPSHOT_SECONDS = 15
REPORT_CLIP = 300
STOPPED = ("done", "idle")


def fail(message):
    print(json.dumps({"error": message}), file=sys.stderr)
    sys.exit(1)


class Parser(argparse.ArgumentParser):
    def error(self, message):
        fail(message)


def hc(*args):
    return sp.run(["hc", *args], check=False, capture_output=True, text=True)


def said(done):
    return (done.stderr.strip() or done.stdout.strip())[:1000]


class Refused(ValueError):
    """hc rejected the request before delivery."""


def hc_json(*args, check=True):
    done = hc(*args)
    if done.returncode < 0:
        raise ValueError(f"hc {args[0]} stopped by signal {-done.returncode}")
    if check and done.returncode != 0:
        raise Refused(f"hc {args[0]} failed: {said(done)}")
    try:
        result = json.loads(done.stdout)
    except ValueError:
        raise ValueError(f"hc {args[0]} gave no JSON: {said(done)}")
    if isinstance(result, dict):
        return result
    raise ValueError(f"hc {args[0]} gave no JSON object: {said(done)}")


def run_folder(text):
    folder = Path(text).resolve()
    if not RUN_ID.fullmatch(folder.name):
        fail(
            f"the run folder's name has a character outside A-Z a-z 0-9 . _ -: {folder}"
        )
    if not (folder / "logs").is_dir():
        fail(f"the run folder does not exist or has no logs folder: {folder}")
    return folder


def coordinator():
    address = os.environ.get("HC_TERMINAL_ID")
    if not address:
        fail("HC_TERMINAL_ID is not set: run this in an hc terminal")
    return address


def report_mode(address):
    """quiet or send, from the tool that runs in the coordinator's terminal."""
    info = hc_json("get", address, "--json")
    if info.get("state") != "live" or info.get("address") != address:
        fail(f"not a live coordinator: {address}")
    status = info.get("status")
    app = status.get("app") if isinstance(status, dict) else None
    argv = (info.get("foreground") or {}).get("argv") or [""]
    if app in QUIET_APPS or Path(argv[0]).name in QUIET_PROGRAMS:
        return "quiet"
    return "send"


def read_template(name):
    """A template as (tool, role, command, body)."""
    tool, _, role = name.partition("-")
    if tool not in TOOLS or role not in ("worker", "reviewer"):
        fail(f"expected a worker or reviewer template for {', '.join(TOOLS)}: {name}")
    config = os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config"
    path = Path(config) / "herdr-core/templates" / f"{name}.md"
    try:
        text = path.read_text(encoding="utf-8")
    except OSError:
        fail(f"the template does not exist: {path}")
    parts = re.fullmatch(r"---\n(.*?)\n---\n(.*)", text, re.DOTALL)
    command = parts and re.search(r"^command:[ \t]*(\S.*)$", parts[1], re.MULTILINE)
    if not command:
        fail(f"the template has no command line: {path}")
    return tool, role, command[1].strip(), parts[2].strip()


def choice(kind, value):
    if value is not None and not CHOICE.fullmatch(value):
        fail(f"the {kind} has a character outside A-Z a-z 0-9 . _ : / [ ] -: {value}")
    return value


def shell_args(pattern, value):
    return [shlex.quote(part.format(value)) for part in pattern]


def direct_line(tool, command, model, effort, message):
    """The template's command with a model, an effort and the first message.

    hc cannot change a template's command for one run, so the worker starts as
    a program, and hc pastes no template text.
    """
    words = [command]
    # The Codex templates already pin the only permitted model.
    if model and tool != "codex":
        words += shell_args(MODEL_ARGS[tool], model)
    if effort:
        words += shell_args(EFFORT_ARGS[tool], effort)
    words.append(shlex.quote(message))
    return " ".join(words)


def move_aside(report):
    """Move a report to the next free `<name>.report.<k>.md`, or return None.

    hc does not tell when a turn started, so a report that stays would look
    like the report of the worker's next turn.
    """
    if not report.is_file():
        return None
    number = 1
    while (aside := report.with_suffix(f".{number}.md")).exists():
        number += 1
    report.rename(aside)
    return aside


def move_back(aside, report):
    """Undo move_aside after hc refused the command. Return a note for the error.

    The report can be that of a worker that still runs, which will write it again.
    """
    if not aside:
        return ""
    if report.exists():
        return f" (the old report stays at {aside}, as {report} exists again)"
    aside.rename(report)
    return f" (the report is back at {report})"


def deliver(report, command, *args):
    """Restore the old report only when the request could not be delivered."""
    aside = move_aside(report)
    try:
        result = hc_json(command, *args)
        if command == "run" and not result.get("address"):
            raise ValueError(f"hc run gave no address: {result}")
    except (OSError, Refused) as error:
        fail(f"{error}{move_back(aside, report)}")
    except ValueError as error:
        note = f" The old report stays at {aside}." if aside else ""
        fail(f"{error}.{note} Read the terminal before retrying.")
    return result, str(aside) if aside else None


def start(args):
    folder = run_folder(args.run)
    logs = folder / "logs"
    if not NAME.fullmatch(args.name):
        fail(f"the name is not 1 to 32 of a-z 0-9 - _: {args.name}")
    tool, role, command, body = read_template(args.template)
    model, effort = choice("model", args.model), choice("effort", args.effort)
    if tool == "codex" and model and model != "gpt-6.3-astra":
        fail("Codex workers and reviewers require gpt-6.3-astra")
    cwd = Path(args.cwd).resolve()
    if not cwd.is_dir():
        fail(f"the cwd does not exist: {cwd}")
    brief, report = logs / f"{args.name}.brief.md", logs / f"{args.name}.report.md"
    if not brief.is_file():
        fail(f"write the brief first: {brief}")
    address = coordinator()
    mode = report_mode(address)

    task = f"Brief: {brief}. Report: {report}. Coordinator: {address}. Mode: {mode}."
    labels = [f"herd={folder}", f"tool={tool}", f"role={role}"]
    if model:
        labels.append(f"model={model}")
    options = ["--name", args.name, "--cwd", str(cwd)]
    if mode == "quiet":
        options.insert(0, "--no-notify")
    for label in labels:
        options += ["--label", label]
    direct = bool(model or effort)
    if direct:
        line = direct_line(tool, command, model, effort, f"{body}\n\n{task}")
        launch = ["--", "sh", "-c", line]
    else:
        launch = [args.template, task]
    started, moved = deliver(report, "run", "--bg", "--json", *options, *launch)

    result = {
        "name": args.name,
        "terminal": started["address"],
        "template": args.template,
        "model": model,
        "effort": effort,
        "mode": mode,
        "launch": "direct" if direct else "template",
        "brief": str(brief),
        "report": str(report),
        "moved": moved,
    }
    if direct:
        result["sent"] = True
        result["note"] = (
            "the first message is an argument of the program: hc sent nothing"
        )
    else:
        first = started.get("first_message") or {}
        result["sent"] = first.get("sent") is True
        result["reason"] = first.get("reason")
    return result, 0


def snapshot(folder):
    """The caller's children in this run, live and finished.

    `hc events` prints one line with all terminals and then never ends. It
    takes no news from the coordinator, which `hc get` and `hc read` do.
    Another coordinator can use the same folder, so also check the parent.
    """
    parent = coordinator()
    label = f"herd={folder}"
    command = ["hc", "events", "--json", "--label", label, "--children-of", parent]
    stream = sp.Popen(command, stdout=sp.PIPE, stderr=sp.PIPE, text=True)
    timer = threading.Timer(SNAPSHOT_SECONDS, stream.kill)
    timer.start()
    try:
        line = stream.stdout.readline()
    finally:
        timer.cancel()
        stream.kill()
        errors = stream.communicate()[1]
    try:
        terminals = json.loads(line)["terminals"]
    except (ValueError, KeyError, TypeError):
        fail(f"hc events gave no snapshot: {(errors.strip() or line.strip())[:1000]}")
    if not isinstance(terminals, list):
        fail("hc events snapshot has no terminal list")
    workers = []
    for t in terminals:
        if not isinstance(t, dict) or not isinstance(t.get("labels", {}), dict):
            fail("invalid terminal in hc events snapshot")
        if t.get("labels", {}).get("herd") != str(folder) or t.get("parent") != parent:
            continue
        if not isinstance(t.get("address"), str) or not t["address"]:
            fail("missing worker address in hc events snapshot")
        workers.append(t)
    return workers


def first_line(path):
    try:
        with open(path, encoding="utf-8", errors="replace") as file:
            return file.readline().strip()[:REPORT_CLIP]
    except OSError:
        return None


def worker(terminal, logs):
    labels = terminal["labels"]
    name = terminal.get("name")
    report = logs / f"{name}.report.md"
    exists = report.is_file()
    status = terminal.get("status")
    if isinstance(status, dict):
        status = status.get("state")
    return {
        "name": name,
        "terminal": terminal.get("address"),
        "tool": labels.get("tool"),
        "role": labels.get("role"),
        "model": labels.get("model"),
        "state": terminal.get("state"),
        "status": status,
        "turn": terminal.get("turn"),
        "exit_code": terminal.get("exit_code"),
        "report": first_line(report),
        "report_exists": exists,
        # Before its first turn a worker can be idle with no report yet.
        "needs_report": status in STOPPED and bool(terminal.get("turn")) and not exists,
    }


def run_status(folder):
    workers = [worker(t, folder / "logs") for t in snapshot(folder)]
    return {"run": folder.name, "workers": workers}


def status(args):
    return run_status(run_folder(args.run)), 0


def send(args):
    folder = run_folder(args.run)
    live = [
        t
        for t in snapshot(folder)
        if t.get("name") == args.name and t.get("state") == "live"
    ]
    if not live:
        fail(f"not a live worker of run {folder}: {args.name}")
    address = live[0]["address"]
    report = folder / "logs" / f"{args.name}.report.md"
    # `--` lets the text start with a dash.
    sent, moved = deliver(report, "send", "--json", "--", address, args.text)
    # hc can deliver the text before the worker reports that it started.
    if sent.get("started") is not True:
        fail(
            f"hc send did not confirm a new turn: {json.dumps(sent)}. Read {address} before retrying."
        )
    result = {
        "name": args.name,
        "terminal": address,
        "moved": moved,
        "send": sent,
    }
    return result, 0


def wait(args):
    """One `hc wait`, with no loop: the coordinator starts it again."""
    folder = run_folder(args.run)
    before = snapshot(folder)
    live = any(terminal.get("state") == "live" for terminal in before)
    # With no live worker only unseen news is left, such as the last exit, and
    # hc gives that at once.
    timeout = args.timeout if live else 1
    # A timeout and news both end hc wait. Only its `reason` tells them apart.
    news = hc_json(
        "wait", "--children", "any", "--json", "--timeout", str(timeout), check=False
    )
    if (
        news.get("reason") not in ("children", "message", "timeout")
        or not isinstance(news.get("children"), list)
        or any(
            not isinstance(c, dict) or not c.get("terminal") for c in news["children"]
        )
    ):
        fail(f"invalid hc wait result: {news}")
    current = run_status(folder)
    # hc waits on all children. A worker can start or exit during the wait.
    addresses = {t["address"] for t in before}
    addresses.update(w["terminal"] for w in current["workers"])
    news["children"] = [c for c in news["children"] if c.get("terminal") in addresses]
    if (
        news["reason"] in ("timeout", "children")
        and not news["children"]
        and not any(w["state"] == "live" for w in current["workers"])
    ):
        news["reason"] = "no_workers"
    return {"wait": news, "status": current}, 0


def stop_one(terminal):
    address = terminal["address"]
    result = {"name": terminal.get("name"), "terminal": address, "removed": True}
    # A failed kill shows in the rm, which removes only a finished terminal.
    if terminal.get("state") == "live":
        hc("kill", address, "--json")
    removed = hc("rm", address, "--json")
    if removed.returncode != 0:
        result.update(removed=False, error=said(removed))
    return result


def stop(args):
    folder = run_folder(args.run)
    terminals = snapshot(folder)
    if args.names:
        unknown = sorted(set(args.names) - {t.get("name") for t in terminals})
        if unknown:
            fail(f"not a worker of run {folder}: {', '.join(unknown)}")
        terminals = [t for t in terminals if t.get("name") in args.names]
    stopped = [stop_one(terminal) for terminal in terminals]
    failed = any(not row["removed"] for row in stopped)
    return {"run": folder.name, "stopped": stopped}, 1 if failed else 0


def main():
    usage = __doc__.split("Usage:\n")[1]
    parser = Parser(usage=usage.strip(), description=__doc__.splitlines()[0])
    commands = parser.add_subparsers(dest="command", required=True)
    start_cmd = commands.add_parser("start")
    start_cmd.add_argument("--name", required=True)
    start_cmd.add_argument("--template", required=True)
    start_cmd.add_argument("--model")
    start_cmd.add_argument("--effort")
    start_cmd.add_argument("--cwd", default=".")
    start_cmd.set_defaults(run_command=start)
    status_cmd = commands.add_parser("status")
    status_cmd.set_defaults(run_command=status)
    send_cmd = commands.add_parser("send")
    send_cmd.add_argument("name")
    send_cmd.add_argument("text")
    send_cmd.set_defaults(run_command=send)
    wait_cmd = commands.add_parser("wait")
    wait_cmd.add_argument("--timeout", type=int, default=WAIT_SECONDS, help="seconds")
    wait_cmd.set_defaults(run_command=wait)
    stop_cmd = commands.add_parser("stop")
    stop_cmd.add_argument("names", nargs="*", help="only these workers")
    stop_cmd.set_defaults(run_command=stop)
    for command in (start_cmd, status_cmd, send_cmd, wait_cmd, stop_cmd):
        command.add_argument("--run", required=True, help="the run folder")
    args = parser.parse_args()
    try:
        result, code = args.run_command(args)
    except (OSError, ValueError) as error:
        fail(str(error))
    print(json.dumps(result))
    return code


if __name__ == "__main__":
    sys.exit(main())

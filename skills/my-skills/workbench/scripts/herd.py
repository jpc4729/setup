#!/usr/bin/env -S python3 -I
"""Start, check, message, wait for and stop the hc workers of one Workbench run.

A run is a folder with a `logs/` folder. Its workers are the children of the
caller's hc terminal that have the label `herd=<resolved run folder>`, and
the label `name` is a worker's task name: hc keeps the labels, so this script
keeps no file. The hc name of a worker adds a hash of its run, as two runs can
each have a worker of the same task name. Standard library only. Prints one
JSON line, or `{"error": ...}` on stderr with exit code 1.

Usage:
  herd.py start --run DIR --name NAME --template TOOL-ROLE
                [--model M] [--effort E] [--cwd DIR]
  herd.py status --run DIR                 the run's workers and their reports
  herd.py send --run DIR NAME TEXT         move the report aside, then message
  herd.py wait --run DIR [--timeout N]     the next news of a child, then status
  herd.py stop --run DIR [--force] [NAME ...]
                                           end and remove the run's workers
  herd.py clean --run DIR                  delete a run folder with no live worker
"""

import argparse
import fcntl
import hashlib
import json
import os
import re
import shlex
import shutil
import subprocess as sp
import sys
import threading
from contextlib import contextmanager
from pathlib import Path

TOOLS = ("claude", "codex", "grok")
ROLES = ("worker", "reviewer")
# hc allows 32 characters in a name, and the hc name adds `-` and the run hash.
RUN_HASH_LENGTH = 6
NAME_LENGTH = 32 - 1 - RUN_HASH_LENGTH
# Workers started before the run hash was added can use all 32 characters.
NAME = re.compile(r"[a-z0-9_-]{1,32}")
RUN_ID = re.compile(r"[A-Za-z0-9._-]+")
# A model or an effort goes into a label.
CHOICE = re.compile(r"[A-Za-z0-9._:/\[\]-]{1,64}")
# hc runs a worker in its core's environment, where these pick another account
# than the default one that Workbench uses.
ACCOUNT_VARIABLES = {"claude": "CLAUDE_CONFIG_DIR", "codex": "CODEX_HOME"}
# The only model of Codex workers, which their templates pin.
CODEX_MODEL = "gpt-6.3-astra"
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
# The lines of the Codex trust levels, read without tomllib.
PROJECT_TABLE = re.compile(r'\[projects\.("(?:[^"\\]|\\.)*")\]')
TRUST_LEVEL = re.compile(r'trust_level\s*=\s*"([^"\\]*)"')
WAIT_SECONDS = 1800
SNAPSHOT_SECONDS = 15
REPORT_CLIP = 300
STOPPED = ("done", "idle")
# `scratch` makes run folders here. /tmp is /private/tmp on macOS.
RUN_ROOTS = (Path("/tmp/agents"), Path("/private/tmp/agents"))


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


class SnapshotError(ValueError):
    """hc events did not return a valid terminal snapshot."""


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


def coordinator_terminal(address):
    """The caller's live hc terminal."""
    info = hc_json("get", address, "--json")
    if info.get("state") != "live" or info.get("address") != address:
        fail(f"not a live coordinator: {address}")
    return info


def child_depth(info):
    """A main session starts depth 1. Only a known depth 1 worker can start depth 2."""
    labels = info.get("labels", {})
    marker = os.environ.get("HERD_WORKER")
    if not isinstance(labels, dict):
        fail("a terminal with invalid labels cannot start workers")
    if marker is None and "herd" not in labels and "depth" not in labels:
        return 1
    if labels.get("depth") == "2":
        fail("a Workbench worker at depth 2 cannot start workers")
    if (
        labels.get("depth") == "1"
        and isinstance(labels.get("herd"), str)
        and os.path.isabs(labels["herd"])
        and labels.get("role") in ROLES
        and labels.get("tool") in TOOLS
        and (marker is None or (marker == "1" and labels["tool"] == "claude"))
    ):
        return 2
    fail("a terminal with unknown Workbench labels or HERD_WORKER cannot start workers")


def live_children(address):
    """List direct children across runs. Only a finished terminal frees a slot."""
    return [
        child
        for child in events_snapshot("--children-of", address)
        if child.get("parent") == address
        and "herd" in child.get("labels", {})
        and child.get("state") != "finished"
    ]


def check_start(address, depth, folder, name):
    children = live_children(address)
    if any(
        t["labels"]["herd"] == str(folder) and task_name(t) == name for t in children
    ):
        fail(f"{name} is already active in this run")
    limit = 3 if depth == 1 else 1
    if len(children) >= limit:
        fail(
            f"{address} reached its Workbench limit of {limit} across all runs."
            " Wait for a terminal to finish or stop a completed worker before retrying."
        )


def report_mode(info):
    """quiet or send, from the tool that runs in the coordinator's terminal."""
    status = info.get("status")
    app = status.get("app") if isinstance(status, dict) else None
    argv = (info.get("foreground") or {}).get("argv") or [""]
    if app in QUIET_APPS or Path(argv[0]).name in QUIET_PROGRAMS:
        return "quiet"
    return "send"


def read_template(name):
    """A template as (tool, role, command, body)."""
    tool, _, role = name.partition("-")
    if tool not in TOOLS or role not in ROLES:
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


def fill(pattern, value):
    return [part.format(value) for part in pattern]


def worker_argv(tool, command, model, effort, message):
    """The template's command with a model, an effort and the first message.

    hc runs a template's command in `sh` and then names the program `sh`, and
    a trust screen or an announcement can take a first message that hc pastes.
    So the worker starts as a program with its first message as an argument,
    and the argv starts with the tool, which hc names the program by.
    """
    words = shlex.split(command)
    # The Codex template already pins its model.
    if model and tool != "codex":
        words += fill(MODEL_ARGS[tool], model)
    if effort:
        words += fill(EFFORT_ARGS[tool], effort)
    return [*words, message]


def check_core_account(tool):
    """Fail if hc's core environment would start the tool on another account.

    `hc run` takes no environment, and a template that changes it with `env`
    would give hc the program name `env`.
    """
    variable = ACCOUNT_VARIABLES.get(tool)
    if not variable:
        return
    found = hc_json("exec", "--json", "--", "printenv", variable)
    if found.get("code") == 0:
        fail(
            f"hc's core sets {variable}, so a {tool} worker would not use the"
            f" default account: start the hc core from a shell without {variable}"
        )
    if found.get("code") != 1:
        raise ValueError(f"hc exec printenv {variable} failed: {found}")


def git_roots(cwd):
    """The git root of the cwd and that of its main checkout, or () outside git.

    The main checkout of a worktree holds their common `.git` folder.
    """
    found = sp.run(
        ["git", "-C", str(cwd), "rev-parse", "--path-format=absolute"]
        + ["--git-common-dir", "--show-toplevel"],
        check=False,
        capture_output=True,
        text=True,
    )
    if found.returncode != 0:
        return ()
    common, top = (Path(line) for line in found.stdout.splitlines())
    return top, common.parent if common.name == ".git" else top


def projects_of(config):
    """The tool's settings by folder, with real paths, as /tmp is /private/tmp."""
    projects = config.get("projects")
    if not isinstance(projects, dict):
        return {}
    return {
        os.path.realpath(folder): project
        for folder, project in projects.items()
        if isinstance(project, dict)
    }


def claude_trust_gap(config, cwd, roots):
    """Claude Code keys a folder by its main checkout, and it does not ask in a
    folder below a trusted one."""
    projects = projects_of(config)
    if any(
        projects.get(os.path.realpath(path), {}).get("hasTrustDialogAccepted") is True
        for folder in (cwd, *roots)
        for path in (folder, *folder.parents)
    ):
        return None
    return roots[-1] if roots else cwd


def codex_trust_gap(config, cwd, roots):
    """Codex takes the trust level of the first of the cwd, its git root and
    its main checkout that has one."""
    projects = projects_of(config)
    for folder in (cwd, *roots):
        level = projects.get(os.path.realpath(folder), {}).get("trust_level")
        if level is not None:
            return None if level == "trusted" else folder
    return roots[-1] if roots else cwd


def read_toml(text):
    """Parse TOML. On macOS's Python 3.9 without tomllib, read only the trust
    levels that codex_trust_gap needs."""
    try:
        import tomllib
    except ImportError:
        return read_codex_trust(text)
    return tomllib.loads(text)


def read_codex_trust(text):
    """The `[projects."<path>"]` tables and their `trust_level` lines, in the
    form that Codex writes them, in the shape that tomllib gives."""
    projects, table = {}, None
    for line in text.splitlines():
        line = line.strip()
        if line.startswith("["):
            header = PROJECT_TABLE.fullmatch(line)
            # A TOML basic string escapes as a JSON string does.
            table = projects.setdefault(json.loads(header[1]), {}) if header else None
        elif table is not None and (level := TRUST_LEVEL.fullmatch(line)):
            table["trust_level"] = level[1]
    return {"projects": projects}


# Each tool's trust file, parser and lookup of the folder that needs trust.
# Grok trusts its folder by the `--trust` of its templates.
TRUST = {
    "claude": (".claude.json", json.loads, claude_trust_gap),
    "codex": (".codex/config.toml", read_toml, codex_trust_gap),
}


def untrusted(tool, cwd):
    """None if the tool trusts the cwd, else the folder to trust, its file and a note.

    A trust screen would take the first message, and only the user may answer it.
    """
    name, parse, trust_gap = TRUST[tool]
    path = Path.home() / name
    note = ""
    try:
        config = parse(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        config = {}
    except (OSError, ValueError) as error:
        # The tool can be writing the file.
        config = {}
        note = f"{path} cannot be read ({error}): retry, or "
    folder = trust_gap(config if isinstance(config, dict) else {}, cwd, git_roots(cwd))
    if folder is None:
        return None
    note += f"ask the user to start {tool} in {folder} once and trust it"
    return folder, path, note


def hc_name(folder, name):
    """The task name and a hash of the run, unique among the runs' workers."""
    run_hash = hashlib.sha256(str(folder).encode()).hexdigest()[:RUN_HASH_LENGTH]
    return f"{name}-{run_hash}"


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


@contextmanager
def terminal_lock():
    # An apply can replace the script while a start or stop holds the lock.
    lock = os.open(Path(__file__).parent, os.O_RDONLY)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield
    finally:
        os.close(lock)


@terminal_lock()
def start(args):
    folder = run_folder(args.run)
    logs = folder / "logs"
    if len(args.name) > NAME_LENGTH or not NAME.fullmatch(args.name):
        fail(f"the name is not 1 to {NAME_LENGTH} of a-z 0-9 - _: {args.name}")
    tool, role, command, body = read_template(args.template)
    model, effort = choice("model", args.model), choice("effort", args.effort)
    if tool == "codex" and model and model != CODEX_MODEL:
        fail(f"Codex workers and reviewers require {CODEX_MODEL}")
    cwd = Path(args.cwd).resolve()
    if not cwd.is_dir():
        fail(f"the cwd does not exist: {cwd}")
    brief, report = logs / f"{args.name}.brief.md", logs / f"{args.name}.report.md"
    if not brief.is_file():
        fail(f"write the brief first: {brief}")
    address = coordinator()
    info = coordinator_terminal(address)
    depth = child_depth(info)
    mode = report_mode(info)
    if tool in TRUST and (gap := untrusted(tool, cwd)):
        folder_to_trust, trust_file, note = gap
        return {
            "name": args.name,
            "template": args.template,
            "started": False,
            "trusted": False,
            "folder": str(folder_to_trust),
            "trust_file": str(trust_file),
            "note": note,
        }, 1
    check_core_account(tool)

    task = (
        f"Brief: {brief}. Report: {report}. Coordinator: {address}. Mode: {mode}."
        f" Workbench depth: {depth}."
    )
    labels = [
        f"herd={folder}",
        f"name={args.name}",
        f"tool={tool}",
        f"role={role}",
        f"depth={depth}",
    ]
    if model:
        labels.append(f"model={model}")
    options = ["--name", hc_name(folder, args.name), "--cwd", str(cwd)]
    if mode == "quiet":
        options.insert(0, "--no-notify")
    for label in labels:
        options += ["--label", label]
    message = f"{body}\n\n{task}"
    argv = worker_argv(tool, command, model, effort, message)
    check_start(address, depth, folder, args.name)
    started, moved = deliver(report, "run", "--bg", "--json", *options, "--", *argv)

    result = {
        "name": args.name,
        "terminal": started["address"],
        "template": args.template,
        "model": model,
        "effort": effort,
        "mode": mode,
        "brief": str(brief),
        "report": str(report),
        "moved": moved,
    }
    return result, 0


def events_snapshot(*filters):
    """The terminals, live and finished, that pass hc's filters, with their labels.

    `hc events` prints one line with all terminals and then never ends. It
    takes no news from the coordinator, which `hc get` and `hc read` do.
    """
    command = ["hc", "events", "--json", *filters]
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
        detail = (errors.strip() or line.strip())[:1000]
        raise SnapshotError(f"hc events gave no snapshot: {detail}")
    if not isinstance(terminals, list):
        raise SnapshotError("hc events snapshot has no terminal list")
    for t in terminals:
        if not isinstance(t, dict) or not isinstance(t.get("labels", {}), dict):
            raise SnapshotError("invalid terminal in hc events snapshot")
    return terminals


def snapshot(folder):
    """The caller's children in this run, live and finished.

    Another coordinator can use the same folder, so also check the parent.
    """
    parent = coordinator()
    label = f"herd={folder}"
    workers = []
    for t in events_snapshot("--label", label, "--children-of", parent):
        if t.get("labels", {}).get("herd") != str(folder) or t.get("parent") != parent:
            continue
        if not isinstance(t.get("address"), str) or not t["address"]:
            raise SnapshotError("missing worker address in hc events snapshot")
        name = task_name(t)
        if not isinstance(name, str) or not NAME.fullmatch(name):
            raise SnapshotError("invalid worker name in hc events snapshot")
        workers.append(t)
    return workers


def first_line(path):
    try:
        with open(path, encoding="utf-8", errors="replace") as file:
            return file.readline().strip()[:REPORT_CLIP]
    except OSError:
        return None


def task_name(terminal):
    # Before run hashes, hc's terminal name was the task name.
    return terminal["labels"].get("name", terminal.get("name"))


def turn_status(terminal):
    """The worker's status, such as working, blocked, done or idle."""
    status = terminal.get("status")
    return status.get("state") if isinstance(status, dict) else status


def turn_ended(terminal):
    # Direct launches can be idle before the first turn starts.
    return turn_status(terminal) in STOPPED and bool(terminal.get("turn"))


def has_live_child(terminal):
    return (
        terminal.get("state") == "live"
        and terminal["labels"].get("depth") == "1"
        and bool(live_children(terminal["address"]))
    )


def worker(terminal, logs):
    labels = terminal["labels"]
    name = task_name(terminal)
    report = logs / f"{name}.report.md"
    exists = report.is_file()
    status = turn_status(terminal)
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
        "needs_report": (
            turn_ended(terminal) and not exists and not has_live_child(terminal)
        ),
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
        if task_name(t) == args.name and t.get("state") == "live"
    ]
    if not live:
        fail(f"not a live worker of run {folder}: {args.name}")
    if len(live) > 1:
        fail(f"more than one live worker of run {folder}: {args.name}")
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


def no_news(child):
    """Whether a child in an hc wait result carries no news.

    After a timeout hc lists each live child as `running`. A direct launch has
    no launch task, so its idle prompt at startup also ends the wait.
    """
    if child.get("reason") == "running":
        return True
    return (
        child.get("reason") == "status"
        and child.get("status") == "idle"
        and child.get("turn") == 0
    )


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
            not isinstance(c, dict)
            or not isinstance(c.get("terminal"), str)
            or not c["terminal"]
            for c in news["children"]
        )
    ):
        fail(f"invalid hc wait result: {news}")
    # hc waits on all children. A worker can start or exit during the wait.
    addresses = {t["address"] for t in before}
    try:
        current = run_status(folder)
    except (OSError, ValueError) as error:
        # The wait already consumed the news. Return it even if status failed.
        current = None
        failure = str(error)
    else:
        addresses.update(w["terminal"] for w in current["workers"])
    children = [c for c in news["children"] if not no_news(c)]
    news["children"] = [c for c in children if c["terminal"] in addresses]
    # hc gives news once, so the news of the caller's other children goes back too.
    news["other"] = [c for c in children if c["terminal"] not in addresses]
    if current is None:
        return {"wait": news, "status": None, "error": failure}, 1
    if (
        news["reason"] in ("timeout", "children")
        and not news["children"]
        and not any(w["state"] == "live" for w in current["workers"])
    ):
        news["reason"] = "no_workers"
    return {"wait": news, "status": current}, 0


def stop_one(terminal):
    address = terminal["address"]
    result = {"name": task_name(terminal), "terminal": address, "removed": True}
    # A failed kill shows in the rm, which removes only a finished terminal.
    if terminal.get("state") == "live":
        hc("kill", address, "--json")
    removed = hc("rm", address, "--json")
    if removed.returncode != 0:
        result.update(removed=False, error=said(removed))
    return result


@terminal_lock()
def stop(args):
    folder = run_folder(args.run)
    terminals = snapshot(folder)
    if args.names:
        unknown = sorted(set(args.names) - {task_name(t) for t in terminals})
        if unknown:
            fail(f"not a worker of run {folder}: {', '.join(unknown)}")
        terminals = [t for t in terminals if task_name(t) in args.names]
    mid_turn = [
        f"{task_name(t)} ({turn_status(t) or 'no status'})"
        for t in terminals
        if t.get("state") == "live" and not turn_ended(t)
    ]
    if mid_turn and not args.force:
        fail(
            f"the turn of {', '.join(mid_turn)} has not ended, and a worker can"
            " write its report before its last message: wait for the turn to end,"
            " or pass --force to stop it anyway"
        )
    if not args.force:
        for terminal in terminals:
            if has_live_child(terminal):
                fail(
                    f"{task_name(terminal)} still has a live Workbench child."
                    " Wait for it to finish or use --force to stop both."
                )
    stopped = [stop_one(terminal) for terminal in terminals]
    failed = any(not row["removed"] for row in stopped)
    return {"run": folder.name, "stopped": stopped}, 1 if failed else 0


def holds(folder, run):
    """Whether the folder is the run folder or holds it, also when the path of
    either differs in case, on a disk that ignores it."""
    if not isinstance(run, str) or not os.path.isabs(run):
        return False
    path = Path(run)
    return any(
        place == folder or (place.exists() and os.path.samefile(place, folder))
        for place in (path, *path.parents)
    )


def clean(args):
    """Delete the run folder, as Codex runs `rm` only with the user's approval.

    Only a folder made by scratch herd-<slug> that no live worker uses.
    """
    given = Path(args.run)
    folder = run_folder(args.run)
    blocked = []
    if given.is_symlink():
        blocked.append(f"the run folder is a symlink: {given}")
    root = given.parent.parent.parent
    if (
        root not in RUN_ROOTS
        or folder != root.parent.resolve() / "agents" / given.relative_to(root)
        or not re.fullmatch(r"herd-[A-Za-z0-9._-]+\.[A-Za-z0-9]{6}", given.name)
    ):
        blocked.append(
            f"expected the original scratch herd-<slug> path under /tmp/agents: {given}"
        )
    ledger = folder / "logs/run.md"
    if not ledger.is_file() or ledger.is_symlink() or ledger.parent.is_symlink():
        blocked.append("the run must have its own logs/run.md ledger")
    # hc ls gives no labels, and its label filter matches only the exact path.
    blocked += [
        f"{t.get('address')} has not confirmed it finished the run"
        for t in events_snapshot()
        if t.get("state") != "finished"
        and holds(folder, t.get("labels", {}).get("herd"))
    ]
    result = {"run": folder.name, "folder": str(folder), "removed": not blocked}
    if blocked:
        return {**result, "blockers": blocked}, 1
    shutil.rmtree(folder)
    return result, 0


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
    stop_cmd.add_argument(
        "--force", action="store_true", help="also stop workers mid-turn"
    )
    stop_cmd.set_defaults(run_command=stop)
    clean_cmd = commands.add_parser("clean")
    clean_cmd.set_defaults(run_command=clean)
    for command in (start_cmd, status_cmd, send_cmd, wait_cmd, stop_cmd, clean_cmd):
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

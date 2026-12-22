#!/usr/bin/env -S python3 -I
"""Start, check, message, wait for and stop the hc workers of one Workbench run.

A run is a folder with a `logs/` folder. Its workers are the children of the
caller's hc terminal that have the label `herd=<resolved run folder>`, and
the label `name` is a worker's task name. The hc name of a worker adds a hash
of its run, as two runs can each have a worker of the same task name.

Each start of a task is a new attempt, and each message starts a new round of
that attempt. Each round has its own report file,
`logs/<name>.a<attempt>.r<round>.md`. The label `attempt` and the file
`logs/<name>.rounds.json` give a worker's current round. `logs/handled.json`
keeps the hash of each report that the coordinator handled, and
`logs/failed-starts.json` the failed starts of each task. A worker can write
a short note to `logs/<name>.progress.md`. `logs/<name>.turns.json` keeps the
turn that hc confirmed at a send, and `logs/<name>.a<attempt>.resume` the one
resume of an attempt. `logs/<name>.a<attempt>.r<round>.unconfirmed` names the
message of a send that hc did not confirm and the worker's turn before it.
`logs/<name>.a<attempt>.last-stall` names the stall that got its last notice, and
`logs/<name>.a<attempt>.silent-start` the terminal whose silent start did.
`logs/<name>.a<attempt>.owns.json` holds the paths that an attempt owns, and
`logs/acked-work.json` the state of those paths at the ack of each report.
`logs/<name>.a<attempt>.brief-told` holds the hash of the brief at the last
message to an attempt. A worker with the label `handoff` or `keep` belongs to
the user. The lock of `herd.py wait` is in `~/.local/state/herd/locks`. Each
command except a dry run also cleans the user's prompt history. Each
hc call has a time limit. Standard library only. Prints one JSON line, or
`{"error": ...}` on stderr with exit code 1. Each result and error gives
`next`, the next step, and `effects`: `none`, `unknown` or `applied`. A step
that waits names only the way of the caller's own tool and mode.

A row of `status` and `wait` is short: an absent flag is false, and an absent
value is empty or only in the full row of `status --full`.

Usage:
  herd.py start --run DIR --name NAME --template TOOL-ROLE
                [--model M] [--effort E] [--cwd DIR]
                [--context-file FILE] [--dry-run] [--handoff]
                [--owns PATH ...]          refuse paths that a live worker owns
  herd.py slots                            used and free slots across all runs
  herd.py runs                             the runs of this coordinator's workers,
                                           and the run folders with no live worker
  herd.py status --run DIR [--full]        the run's workers and their reports
  herd.py send --run DIR NAME (TEXT | --text-file FILE) [--interrupt]
                                           write a message file, then tell the worker
  herd.py ack --run DIR NAME               mark the current report as handled, for
                                           a checked worker that stays idle
  herd.py keep --run DIR NAME              give a live worker to the user
  herd.py resume --run DIR NAME (TEXT | --text-file FILE)
                                           open a finished worker's session again
  herd.py wait --run DIR [--timeout N]     the next news of a child, then status with
                                           the text of each unhandled report. Returns
                                           early for a worker that shows no status
                                           after its start
  herd.py stop --run DIR [--force] [NAME ...]
                                           end and remove the run's workers. Waits a
                                           few seconds for a turn that is about to end
  herd.py clean --run DIR                  delete a run folder with no live worker,
                                           and remove its finished terminals
"""

import argparse
import fcntl
import hashlib
import json
import os
import re
import shlex
import shutil
import stat
import subprocess as sp
import sys
import threading
import time
import uuid
from contextlib import contextmanager, suppress
from functools import partial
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
# Each tool takes the Workbench rules as instructions of the session, where a
# compaction keeps them. A resume passes the rules again: Claude then uses the
# new text, and Codex uses it after its next compaction.
SYSTEM_PROMPT_ARGS = {
    "claude": ("--append-system-prompt", "{}"),
    # This replaces the Git rule of config.toml, so the Codex templates include it.
    "codex": ("-c", "developer_instructions={}"),
    "grok": ("--rules", "{}"),
}
# These tools keep the rules of the start when a resume passes other rules.
KEEPS_START_RULES = ("codex", "grok")
# A native subagent of Claude does not get the user's CLAUDE.md, the output
# style or these tools, so a worker does not get them either. The path must be
# absolute. A pattern would also drop a CLAUDE.md of the project.
SUBAGENT_ARGS = {
    "claude": (
        "--settings",
        json.dumps(
            {
                "claudeMdExcludes": [str(Path.home() / ".claude/CLAUDE.md")],
                "outputStyle": "default",
                "permissions": {
                    "deny": [
                        "Workflow",
                        "ScheduleWakeup",
                        "ReportFindings",
                        "ListAgents",
                        "AskUserQuestion",
                        "EnterPlanMode",
                        "ExitPlanMode",
                    ]
                },
            }
        ),
    ),
}
# Claude and Grok take a session id at start. Codex chooses its own.
SESSION_START_ARGS = {"claude": ("--session-id", "{}"), "grok": ("--session-id", "{}")}
# Codex resumes with its `resume` subcommand and the id as an argument. Claude
# ignores new rules on a resume unless its recorded system prompt is off.
RESUME_ARGS = {
    "claude": ("--resume", "{}", "--system-prompt-snapshot", "off"),
    "codex": ("{}",),
    "grok": ("-r", "{}"),
}
# install_agent_homes in install.sh discovers named accounts through these links.
HISTORY_HOMES = {".claude": "settings.json", ".codex": "AGENTS.md"}
# A backup of a managed home can keep its links.
BACKUP_HOME = re.compile(r"[._-](?:bak|backup)(?:[._-]|$)", re.IGNORECASE)
# What Claude saves in place of a long or multi-line text that hc types.
PASTED = re.compile(r"\[Pasted text #(\d+)(?: \+\d+ lines)?\]")
HISTORY_LOCK_TRIES = 5
SESSION_ID = re.compile(r"[0-9A-Fa-f][0-9A-Fa-f-]{7,63}")
# A resumed worker keeps these labels of the old one.
RESUME_LABELS = (
    "herd",
    "name",
    "tool",
    "role",
    "attempt",
    "brief",
    "model",
    "effort",
    "cwd",
)
# hc types nothing into these coordinators: they wait with `herd.py wait`.
# Codex, or a tool that is not known, gets the notes of hc and the worker's send.
QUIET_APPS = {
    "claude-code": "claude",
    "claude": "claude",
    "grok": "grok",
}
QUIET_PROGRAMS = {"claude", "grok"}
# How each quiet coordinator runs a command in the background.
WAIT_TOOLS = {
    "claude": "Bash and `run_in_background: true`",
    "grok": "your shell tool, in the background, and `block_until_ms: 0`",
}
WAIT_SECONDS = 1800
# A worker without a status this long after its start can be at a startup
# screen. Tests set HERD_START_CHECK_SECONDS.
START_CHECK_SECONDS = 120
# A worker sends its report shortly before its turn ends, so a stop gives an
# open turn this long. Tests set HERD_TURN_END_SECONDS.
TURN_END_SECONDS = 10
TURN_END_POLL = 0.5
SNAPSHOT_SECONDS = 15
# The time that each hc call can take, beyond its own wait. Tests set HERD_HC_SECONDS.
HC_SECONDS = 30
# The version covered by the real hc check in tests/herd-hc.py.
HC_TESTED = "0.1.23"
# hc interrupt watches this long for an effect: its default.
INTERRUPT_SECONDS = 10
INTERRUPT_OUTCOMES = ("stopped", "exited", "still_working", "unknown")
# The labels of a worker that the coordinator gave to the user.
RELEASE_LABELS = ("handoff", "keep")
REPORT_CLIP = 300
REPORT_TEXT_CLIP = 10_000
STOPPED = ("done", "idle")
# The turn also ended here, for example after an API error or at a usage limit.
ERROR = "error"
# `scratch` makes run folders here. /tmp is /private/tmp on macOS.
RUN_ROOTS = (Path("/tmp/agents"), Path("/private/tmp/agents"))
# The name of a run folder that `scratch herd-<slug>` makes.
RUN_NAME = re.compile(r"herd-[A-Za-z0-9._-]+\.[A-Za-z0-9]{6}")
# The task line's model or effort when the start gives none.
DEFAULT_SETTING = "template default"
# A worker started before report rounds has no attempt label.
LEGACY_ATTEMPT = 0
# A line of a report starts with a head of the role's report format.
REPORT_HEADS = {
    "worker": re.compile(r"(Done|Partly done|Blocked)\b|(Answer|Waiting):"),
    "reviewer": re.compile(
        r"(P1|P2|SUSPECT|FLOW|FIXED|OPEN|Blocked)\b|(NONE|Waiting):|[^|]+:[0-9]+\s+\|"
    ),
}
# Markdown that can come before a head.
MARKUP = "#*_`>- "
# A Waiting report is not a result: work still runs.
WAITING = "Waiting:"
# A first turn that did not start in this time needs a look at the screen.
START_SECONDS = 600
# So does a working status that did not change in this time. Workers often work
# for more than 10 minutes without a change.
STALL_SECONDS = 1800
# At this age, a stall gets its last notice to the user. Silence is never a stop.
LAST_STALL_SECONDS = 7200
# A worker that waits is woken when its own background work ends. The default
# wait is as long, so a full wait passed without a change of its status. A
# shorter time would flag each ordinary build or subagent.
WAITING_IDLE_SECONDS = 1800
PROGRESS_CLIP = 500
BRIEF_HASH_LENGTH = 8
# The fields that each printed row has, and the values that it has when there
# are any. It also has each flag that is true.
ROW_FIELDS = (
    "name",
    "terminal",
    "tool",
    "role",
    "state",
    "status",
    "report",
    "report_path",
    "owes",
    "next",
)
ROW_VALUES = (
    "exit_code",
    "msg",
    "report_text",
    "progress",
    "progress_age_s",
    "owns",
    "unconfirmed_message",
)
SLOT_LIMITS = {1: 3, 2: 1}
FAILED_STARTS = "failed-starts.json"
FAILED_START_LIMIT = 2
ACKED_WORK = "acked-work.json"
# herd.py ends a worker only with hc kill.
OWN_STOP = "killed"
# hc or the host ended these terminals. The worker did not fail.
OUTSIDE_STOPS = ("server_stop", "stopped_by_restart", "host_shutdown")
# The terminals above a caller that the depth check reads, at most.
ANCESTOR_LIMIT = 8
# The fields of a terminal in `hc events` that herd.py reads, with their types.
# hc always gives them. A missing one must not read as no label, no turn or no
# age: that would pass the limit, let clean delete a live run or hide a stall.
NULL = type(None)
SNAPSHOT_FIELDS = {
    "address": str,
    "labels": dict,
    "state": str,
    "parent": (str, NULL),
    "turn": int,
    # `hc ls` gives the status as a string, and turn_status reads both forms.
    "status": (dict, str, NULL),
    "status_ms": (int, NULL),
    "created_ms": int,
    "exit_code": (int, NULL),
    "reason": (str, NULL),
}
# The fields of the caller in `hc get` that the depth and mode checks read.
# Without labels or a parent, a worker would read as a main session.
GET_FIELDS = ("address", "labels", "state", "parent", "status")
NO_SECRETS = "Do not copy keys, tokens, device codes or URLs with codes."
# references/depth-1.md holds the run, wait, relay and cleanup rules for a child.
CHILD_RULES = (
    "You may run one Workbench child at a time. Start it only with `herd.py start`"
    " through the `workbench` skill. Before you start it, read the skill's"
    " `references/depth-1.md`."
)
LEAF_RULE = "You cannot start Workbench children; finish here."
# A handoff worker gets the template body without its report steps, and this rule.
HANDOFF_RULE = (
    "The coordinator handed you off to the user. Write no report file and send"
    " nothing to the coordinator. It does not wait for you or send you messages."
    " Work with the user in this terminal. You cannot start Workbench children."
)
# The report steps of a template body lie between these lines.
REPORT_STEPS = re.compile(
    r"^<!-- report steps -->\n+(.*?)^<!-- end report steps -->\n*",
    re.DOTALL | re.MULTILINE,
)
# The report step of each mode. herd.py knows the mode at the start.
DELIVERY = {
    "quiet": (
        "Delivery in quiet mode: send nothing to the coordinator and do not use"
        " `hc send`: `hc` tells the coordinator that your turn ended, and it reads"
        " the report file."
    ),
    "send": (
        "Delivery in send mode: send one line with only the head word of your"
        " report and the report file, in single quotes: `hc send <coordinator>"
        " '<head>. Report: <report file>'`. The head word starts your report"
        " in the format of your role, such as `Blocked`. If the path has a single"
        " quote, write it as `'\\''`. Send no other text, and send nothing for a"
        " `Waiting:` report. Never use `--if` or `--force`. If"
        " delivery fails, show the error and tell the user in this terminal to"
        " type `check worker reports` in the coordinator's terminal."
    ),
}
# hc 0.1.23 terminals.rs and addr.rs. An arbitrary XML attribute is not a terminal.
HC_ID = r"t[1-9][0-9bcdfghjkmnpqrstvwxyz]*"
# A run may already be gone. Match the scratch path and the same task across files.
HISTORY_RUN = rf"(?:{'|'.join(map(str, RUN_ROOTS))})/(?:(?!\.\.?/){RUN_ID.pattern}/){{2}}{RUN_NAME.pattern}"
HISTORY_TASK = rf"[a-z0-9_-]{{1,{NAME_LENGTH}}}"
HISTORY_REPORT = r"\.a[1-9][0-9]*\.r[1-9][0-9]*\.md"
# In report_path, attempt zero uses .report.md for round one, then .a0.r2.md and up.
ROUND_REPORT = rf"(?:{HISTORY_REPORT}|\.a0\.r(?:[2-9]|[1-9][0-9]+)\.md)"
# A Codex reviewer can start a finding with a file and line instead of a severity.
REVIEW_PATH_PART = r"\.?[A-Za-z0-9_][A-Za-z0-9._-]*"
REVIEW_LOCATION = rf"{REVIEW_PATH_PART}(?:/{REVIEW_PATH_PART})*:[1-9][0-9]*"
MESSAGE_NOTICE = (
    rf"Message (?P<number>[1-9][0-9]*): (?P<base>{HISTORY_RUN}/logs/{HISTORY_TASK})\.msg\.(?P=number)\.md"
    rf"\. Report: (?P=base){ROUND_REPORT}\."
)
HC_NOTE = re.compile(
    rf"(?:<hc>(?P<ended>{HC_ID}) {HISTORY_TASK}-[0-9a-f]{{{RUN_HASH_LENGTH}}} "
    r"(?:(?:exited|is blocked) \([^()<>\n]+\)|hit an error(?:: [^<>\n]+)?)\. "
    r"(?:Last lines:\n(?:(?!</hc>).)*\n)?(?:See|Read): hc read (?P=ended)"
    rf'|<hc from="(?P<sender>{HC_ID})(?: (?P<terminal>[a-z0-9][a-z0-9._-]{{0,31}}))?"'
    rf'(?: reach="hc send (?P=sender) when done or stuck")?>(?:{MESSAGE_NOTICE}'
    rf"|(?:Done|Partly done|Blocked|Answer:?|P1|P2|SUSPECT|FLOW|FIXED|OPEN|NONE:?|{REVIEW_LOCATION})\. Report: "
    rf"(?P<run>{HISTORY_RUN})/logs/(?P<task>{HISTORY_TASK})(?:{ROUND_REPORT}|\.report\.md)))</hc>(?:\n|\Z)",
    re.DOTALL,
)
AGENT_PROMPT = re.compile(
    rf"Workbench (?:worker|reviewer) task: (?P<task>{HISTORY_TASK})\.\n\n"
    rf"Brief: (?P<brief>{HISTORY_RUN}/logs/(?P=task))\.brief\.md\. "
    rf"(?:Report: (?P=brief){HISTORY_REPORT}\. Coordinator: {HC_ID}\. Mode: (?:quiet|send)\. )?"
    rf"Workbench depth: [12]\. Model: (?:template default|{CHOICE.pattern})\. Effort: (?:template default|{CHOICE.pattern})\."
    r"(?: Owns: /\S*(?:, /\S*)*\.)?"
    rf"|(?:(?:{'|'.join(map(re.escape, DELIVERY.values()))})\n\n)?{MESSAGE_NOTICE}(?: Mode: (?:quiet|send)\.)?",
)
# A compaction replaces the first message, so the rules of a session end with the task line.
TASK_LINE_LEAD = "Your task line, also after a compaction:"
CLAUDE_AGENT_VIEW = (
    " Claude's agent view clears the status, and there the text starts a new session."
)
USAGE_LIMIT = "If it shows a usage limit, do not send: follow references/recovery.md."
FIX_AND_RETRY = "Correct the cause that the error gives, then run the command again."
TELL_BAD_RECORD = "Tell the user that hc gave an unexpected record, with this error."
BAD_RECORD = f"{TELL_BAD_RECORD} The command changed no worker or run. Run it again only when hc works again."
UNCERTAIN = (
    "Do not retry. Read the worker's screen with hc read and run herd.py status"
    " before a new request."
)
HOLDS = {
    "blocked": "Do not send. Read the screen with hc read {terminal}. Only the user can answer it.",
    "no_first_turn": "Do not send until the first turn starts.",
    "exited": "Do not send. Read its report with herd.py status. A new start is a new attempt.",
    "no_status": (
        "Do not send: hc would type the text into the screen that shows now. Read"
        " the screen with hc read {terminal}. Send when herd.py status shows a"
        " status again."
    ),
}


def fail(message, next_step=FIX_AND_RETRY, effects="none", **details):
    error = {"error": message, **details, "next": next_step, "effects": effects}
    print(json.dumps(error), file=sys.stderr)
    sys.exit(1)


def outcome(next_step, effects, **fields):
    """A result with the next step and what the command changed."""
    return {**fields, "next": next_step, "effects": effects}


class Parser(argparse.ArgumentParser):
    def error(self, message):
        fail(
            message,
            "Correct the arguments as the usage gives, then run the command again.",
        )


class HcTimeout(ValueError):
    """hc gave no answer in time. It can have done the request."""


def seconds(variable, default):
    """A time limit, which a test can set in the environment."""
    fixed = os.environ.get(variable)
    return int(fixed) if fixed else default


def hc(*args, extra_seconds=0):
    """Run hc with a time limit. A call that waits, such as hc wait, adds its wait."""
    limit = seconds("HERD_HC_SECONDS", HC_SECONDS) + extra_seconds
    try:
        return sp.run(
            ["hc", *args], check=False, capture_output=True, text=True, timeout=limit
        )
    except sp.TimeoutExpired:
        raise HcTimeout(f"hc {args[0]} gave no answer in {limit} s") from None


def said(done):
    return (done.stderr.strip() or done.stdout.strip())[:1000]


class Refused(ValueError):
    """hc rejected the request before delivery."""


class SnapshotError(ValueError):
    """hc events did not return a valid terminal snapshot."""


def hc_json(*args, check=True, extra_seconds=0):
    done = hc(*args, extra_seconds=extra_seconds)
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


def check_fields(terminal, fields, source):
    """Fail if hc gave a terminal without a field that herd.py reads."""
    for field in fields:
        value = terminal.get(field)
        # JSON booleans are not turns, times or exit codes, even though bool subclasses int.
        valid = (
            field in terminal
            and not isinstance(value, bool)
            and isinstance(value, SNAPSHOT_FIELDS[field])
        )
        # A label that is no string would hide a worker from each check of its run.
        if valid and field == "labels":
            valid = all(isinstance(label, str) for label in value.values())
        if field == "status" and isinstance(value, dict):
            valid = isinstance(value.get("state"), str) and isinstance(
                value.get("msg"), (str, NULL)
            )
        if not valid:
            raise SnapshotError(
                f"a terminal in {source} has no valid `{field}`:"
                f" {terminal.get('address')}. herd.py cannot use this hc."
            )


def coordinator_terminal(address):
    """The caller's live hc terminal."""
    info = hc_json("get", address, "--json")
    check_fields(info, GET_FIELDS, "the hc get result")
    if info.get("state") != "live" or info.get("address") != address:
        fail(f"not a live coordinator: {address}")
    return info


def terminal_info(address):
    """One terminal from hc events, which takes no news from the caller."""
    for terminal in events_snapshot("--terminal", address):
        if terminal.get("address") == address:
            return terminal
    raise SnapshotError(f"hc events has no terminal {address}")


def workbench_labels(labels):
    return "herd" in labels or "depth" in labels


def workbench_ancestor(info):
    """The nearest terminal above the caller with Workbench labels, or None.

    Fails closed when hc gives no snapshot or the chain is longer than
    ANCESTOR_LIMIT steps.
    """
    address = info.get("address")
    seen = {address}
    parent = info.get("parent")
    for _ in range(ANCESTOR_LIMIT):
        if not parent:
            return None
        if parent in seen:
            fail(f"the parent chain of {address} has a loop at {parent}")
        seen.add(parent)
        shown = [
            t
            for t in events_snapshot("--terminal", parent)
            if t.get("address") == parent
        ]
        # A removed terminal is finished, and its children ended with it unless
        # they started with --outlive-parent. The Workbench limits only work when agents cooperate.
        if not shown:
            return None
        ancestor = shown[0]
        if workbench_labels(ancestor["labels"]):
            return parent
        parent = ancestor.get("parent")
    if not parent:
        return None
    fail(
        f"the parent chain of {address} has more than {ANCESTOR_LIMIT} terminals",
        "Start workers only from a main session or a Workbench worker's own terminal.",
    )


def child_depth(info):
    """A main session starts depth 1. Only a known depth 1 worker can start depth 2.

    A terminal without labels below a Workbench worker, such as a shell that
    the worker started, is refused: it would bypass the worker's limit.
    """
    labels = info["labels"]
    marker = os.environ.get("HERD_WORKER")
    if "handoff" in labels:
        fail("a handoff worker cannot start workers", "Do the work in this terminal.")
    if marker is None and not workbench_labels(labels):
        ancestor = workbench_ancestor(info)
        if ancestor:
            fail(
                f"a terminal without Workbench labels below the Workbench worker"
                f" {ancestor} cannot start workers",
                "Start workers only from the worker's own terminal. Do not use hc run.",
            )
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


def workbench_children(address):
    """Direct Workbench children across runs, live and finished."""
    return [
        child
        for child in events_snapshot("--children-of", address)
        if child.get("parent") == address and "herd" in child.get("labels", {})
    ]


def released(terminal):
    """`handoff` or `keep` if the coordinator gave the worker to the user, else None.

    The user owns such a worker. It takes no slot, and status, wait, send, stop
    and resume skip it.
    """
    labels = terminal.get("labels", {})
    return next((label for label in RELEASE_LABELS if label in labels), None)


def holds_slot(child):
    """Only a finished terminal or a worker of the user frees a slot."""
    return child.get("state") != "finished" and not released(child)


def live_children(address):
    return [child for child in workbench_children(address) if holds_slot(child)]


def slot_holders(children):
    """Each slot holder in any run, the reclaimable ones first."""
    now = now_ms()
    holders = []
    for child in children:
        folder = Path(child["labels"]["herd"])
        try:
            # A slot needs only `reclaimable`, so no owned folder is read.
            row = worker(
                child,
                folder,
                read_json(folder / "logs/handled.json"),
                now,
                compare_work=False,
            )
            reclaimable = row["reclaimable"]
        except SnapshotError:
            # A bad hc record is an error of the command, not a busy worker.
            raise
        except (OSError, ValueError):
            reclaimable = False
        name = task_name(child)
        holder = {
            "name": name,
            "run": str(folder),
            "status": turn_status(child),
            "terminal": child.get("address"),
            "reclaimable": reclaimable,
        }
        if reclaimable:
            holder["next"] = f"herd.py stop --run {shlex.quote(str(folder))} {name}"
        holders.append(holder)
    return sorted(holders, key=lambda holder: not holder["reclaimable"])


def slots_next(free, holders, info):
    if free:
        return "Start a worker with herd.py start."
    reclaimable = [holder for holder in holders if holder["reclaimable"]]
    if reclaimable:
        return (
            f"Read the report of a reclaimable worker, then stop it with"
            f" {reclaimable[0]['next']}. Then start the next worker."
        )
    run = shlex.quote(holders[0]["run"])
    return (
        "Keep the task queued until a slot is free. Do not stop a worker that still"
        f" works. Do not use hc run. {wait_step(info, run)}"
    )


def check_start(info, depth, folder, name, record, limited):
    address = info["address"]
    children = workbench_children(address)
    own = [
        t
        for t in children
        if t["labels"]["herd"] == str(folder) and task_name(t) == name
    ]
    # hc names are unique among live terminals, also a worker of the user.
    if any(t.get("state") != "finished" for t in own):
        fail(f"{name} is already active in this run")
    check_failed_starts(folder / "logs", name, own, record)
    if limited:
        check_limit(info, depth, children)


def check_limit(info, depth, children):
    limit = SLOT_LIMITS[depth]
    live = [child for child in children if holds_slot(child)]
    if len(live) >= limit:
        holders = slot_holders(live)
        fail(
            f"{info['address']} reached its Workbench limit of {limit} across all runs."
            " This is not a failed start.",
            slots_next(0, holders, info),
            code="workbench_limit",
            holders=holders,
        )


def owns_file(logs, name, attempt):
    """Holds the paths that an attempt owns, from `start --owns`."""
    return logs / f"{name}.a{attempt}.owns.json"


def read_owns(logs, name, attempt):
    """The real paths that an attempt owns, or [] for a start without `--owns`."""
    path = owns_file(logs, name, attempt)
    paths = read_json(path).get("paths", [])
    if isinstance(paths, list) and all(
        isinstance(p, str) and os.path.isabs(p) for p in paths
    ):
        return paths
    raise ValueError(f"invalid owns file: {path}")


def owned_paths(given, cwd):
    """Each `--owns` path as a real absolute path. A relative path starts at
    the worker's cwd. A path can name a file that does not exist yet."""
    if not all(given):
        fail("an --owns path is empty")
    return sorted({os.path.realpath(cwd / path) for path in given})


def inside(path, folder):
    """Whether a real path is the folder or lies in it, also when the path of
    either differs in case, on a disk that ignores it. Only the text decides
    for a part of a path that does not exist yet."""
    path, folder = Path(path), Path(folder)
    if path == folder or folder in path.parents:
        return True
    # The same existing directory can have different spellings even when
    # the file below it has not been created yet.
    base = folder
    while not base.exists() and base.parent != base:
        base = base.parent
    suffix = folder.relative_to(base).parts
    return any(
        path.relative_to(place).parts[: len(suffix)] == suffix
        and place.exists()
        and os.path.samefile(place, base)
        for place in (path, *path.parents)
    )


def terminal_owns(terminal):
    """The paths that a worker's attempt owns, from its run folder."""
    run, name = terminal["labels"].get("herd"), task_name(terminal)
    if not isinstance(run, str) or not os.path.isabs(run):
        return []
    if not isinstance(name, str) or not NAME.fullmatch(name):
        return []
    return read_owns(Path(run) / "logs", name, attempt_of(terminal))


def check_owns(paths, caller, depth):
    """Refuse paths that another worker owns. Return the workers that own none.

    Two paths overlap when they are equal or one holds the other. The holders
    are the Workbench terminals of every coordinator that did not finish,
    also a worker of the user. The caller holds the lock of all starts, and a
    start writes its owns file before `hc run`. So no other start can take
    the paths between this check and the launch.
    """
    if depth == 2:
        # The caller is a depth 1 worker. Its child works on a part of its files.
        allowed = terminal_owns(caller)
        outside = [p for p in paths if not any(inside(p, own) for own in allowed)]
        if allowed and outside:
            fail(
                f"a child cannot own paths outside the paths of its parent: {', '.join(outside)}",
                "Give the child only paths inside your own paths. If the work needs"
                " other files, report that to your coordinator.",
                code="owns_outside_parent",
                paths=outside,
                parent_owns=allowed,
            )
    holders, unguarded = [], []
    for terminal in events_snapshot():
        if terminal["state"] == "finished" or "herd" not in terminal["labels"]:
            continue
        # A child's paths lie inside the paths of its parent, the caller.
        if terminal["address"] == caller["address"]:
            continue
        row = {
            "name": task_name(terminal),
            "run": terminal["labels"]["herd"],
            "terminal": terminal["address"],
            "released": released(terminal),
        }
        theirs = terminal_owns(terminal)
        shared = [
            p for p in theirs if any(inside(p, own) or inside(own, p) for own in paths)
        ]
        if not theirs:
            unguarded.append(row)
        elif shared:
            holders.append({**row, "paths": shared})
    if holders:
        names = ", ".join(
            f"{holder['name']} ({holder['terminal']})" for holder in holders
        )
        fail(
            f"a live worker already owns a path of this start: {names}."
            " This is not a failed start.",
            "Keep the task queued until each holder in `holders` finished. Or start"
            " it with paths that no holder owns. Stop only a worker that you started.",
            code="owns_overlap",
            holders=holders,
        )
    return unguarded


def guard_fields(owns, unguarded):
    """The owned paths in a result, only for a start with `--owns`."""
    return {"owns": owns, "unguarded": unguarded} if owns else {}


def unguarded_step(unguarded):
    if not unguarded:
        return ""
    return (
        " Each worker in `unguarded` started without --owns, so herd.py cannot"
        " check its files: keep its files out of this task."
    )


def work_hash(paths):
    """A hash of the state of the owned paths, cheap also for a folder.

    It reads no file content: for each file below a path it takes the name,
    the type, the size and the modification time. It follows no link and
    skips `.git` folders. So a file that was written again with the same
    content counts as a change.
    """
    state = hashlib.sha256()

    def add(path):
        try:
            info = os.lstat(path)
        except OSError:
            state.update(f"{path}\0missing\n".encode("utf-8", "surrogateescape"))
            return False
        if stat.S_ISDIR(info.st_mode):
            return True
        line = (
            f"{path}\0{stat.S_IFMT(info.st_mode)}\0{info.st_size}\0{info.st_mtime_ns}\n"
        )
        state.update(line.encode("utf-8", "surrogateescape"))
        return False

    for path in paths:
        if not add(path):
            continue
        for folder, folders, files in os.walk(path):
            # os.walk lists links to directories in folders but never visits them.
            folders[:] = sorted(
                name
                for name in folders
                if name != ".git" and add(os.path.join(folder, name))
            )
            for name in sorted(files):
                add(os.path.join(folder, name))
    return state.hexdigest()


def wrote_report(logs, terminal):
    """Whether the worker wrote a report in any round of its attempt."""
    name = task_name(terminal)
    attempt, current = current_round(logs, terminal)
    return any(
        report_path(logs, name, attempt, number).is_file()
        for number in range(1, current + 1)
    )


def replaced(terminal, logs, terminals):
    """hc may retain the finished terminal after a successful or uncertain resume."""
    if terminal.get("state") != "finished":
        return False
    claim = logs / f"{task_name(terminal)}.a{attempt_of(terminal)}.resume"
    state = first_line(claim)
    if state == f"resumed from {terminal['address']}":
        return True
    # A lost hc reply is not evidence of a replacement. The snapshot can confirm one.
    return state == f"claimed from {terminal['address']}" and any(
        other["address"] != terminal["address"]
        and task_name(other) == task_name(terminal)
        and attempt_of(other) == attempt_of(terminal)
        for other in terminals
    )


def start_failed(terminal, logs, terminals):
    """Whether a worker's attempt ended before it wrote any report.

    A report, also Blocked or Waiting, is a result that the worker gives
    itself. A stop by herd.py, hc or the host is not a failure of the worker.
    A handoff or kept worker belongs to the user, who can end it at any time.
    """
    return (
        terminal.get("state") == "finished"
        and terminal.get("reason") not in (OWN_STOP, *OUTSIDE_STOPS)
        and not released(terminal)
        and not replaced(terminal, logs, terminals)
        and not wrote_report(logs, terminal)
    )


def failed_starts(logs, name):
    """The failed starts of a task, as {key: kind}."""
    path = logs / FAILED_STARTS
    entry = read_json(path).get(name, {})
    if isinstance(entry, dict):
        return entry
    raise ValueError(f"invalid failed starts file: {path}")


def record_failed_start(logs, name, kind, key):
    """Record the failed start of an attempt once."""
    path = logs / FAILED_STARTS
    data = read_json(path)
    entry = failed_starts(logs, name)
    if key in entry:
        return
    data[name] = {**entry, key: kind}
    write_json(path, data)


def exit_failures(logs, terminals):
    """Yield the task, attempt key and failure for each failed start."""
    for terminal in terminals:
        if start_failed(terminal, logs, terminals):
            yield (
                task_name(terminal),
                f"a{attempt_of(terminal)}",
                "exited_without_report",
            )


def check_failed_starts(logs, name, terminals, record):
    """Refuse a task after two failed starts in this run, also after a restart."""
    found = {key: kind for _, key, kind in exit_failures(logs, terminals)}
    if record:
        for key, kind in found.items():
            record_failed_start(logs, name, kind, key)
    failures = {**failed_starts(logs, name), **found}
    if len(failures) < FAILED_START_LIMIT:
        return
    kinds = ", ".join(sorted(set(failures.values())))
    fail(
        f"{name} failed to start {len(failures)} times in this run: {kinds}",
        f"Tell the user the reason. Do not start {name} again.",
        code="failed_starts",
        failed_starts=failures,
    )


def quiet_tool(info):
    """The tool in the coordinator's terminal if hc types nothing into it, else None."""
    status = info.get("status")
    app = status.get("app") if isinstance(status, dict) else None
    argv = (info.get("foreground") or {}).get("argv") or [""]
    program = Path(argv[0]).name
    return QUIET_APPS.get(app) or (program if program in QUIET_PROGRAMS else None)


def report_mode(info):
    """quiet or send, from the tool that runs in the coordinator's terminal."""
    return "quiet" if quiet_tool(info) else "send"


def wait_step(info, run):
    """How this coordinator waits for the news of a run: only in its own mode
    and with its own tool. A depth 1 worker ends its turn with a Waiting report."""
    end = "end the turn"
    if info["labels"].get("depth") == "1":
        end += " with a `Waiting:` report"
    tool = quiet_tool(info)
    if not tool:
        return f"Start no wait. Go on or {end}: the worker's line arrives by itself."
    how = WAIT_TOOLS.get(tool, "your tool for background commands")
    return (
        f"If no wait runs, start herd.py wait --run {run} with {how}. Then go on or"
        f" {end}: the end of the wait wakes you."
    )


def caller_wait_step(folder):
    return wait_step(terminal_info(coordinator()), shlex.quote(str(folder)))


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


def system_prompt_args(tool, rules):
    """The flag that gives a tool its rules. Codex reads the value as TOML,
    where a JSON string is also a string."""
    value = json.dumps(rules, ensure_ascii=False) if tool == "codex" else rules
    return fill(SYSTEM_PROMPT_ARGS[tool], value)


def worker_argv(tool, command, model, effort, rules, message, session=()):
    """The template's command with a model, an effort, the session arguments,
    the rules and the first message.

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
    return [*words, *session, *system_prompt_args(tool, rules), message]


def resume_command(tool, command):
    """The template's command for a resume. Codex resumes with a subcommand."""
    if tool != "codex":
        return command
    words = shlex.split(command)
    return shlex.join([words[0], "resume", *words[1:]])


def hc_untested():
    """The version of this hc when the contract check did not run on it, else None."""
    version = hc("--version").stdout.strip().removeprefix("hc").strip()
    return None if version == HC_TESTED else version or "unknown"


def untested_step(version):
    if not version:
        return ""
    return (
        f" Workbench was tested with hc {HC_TESTED}, and this is hc {version}. If a"
        " herd.py result does not agree with `hc ls --all`, stop and tell the user."
    )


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


def context_text(path):
    """The text of a context file, or None without one. Refuse a blank file."""
    if path is None:
        return None
    try:
        text = Path(path).read_text(encoding="utf-8")
    except OSError as error:
        fail(f"cannot read the context file: {error}")
    if not text.strip():
        fail(
            f"the context file is empty: {path}", "Write the context, then start again."
        )
    return text.strip()


def known_model(tool, model):
    """The model of a worker, or None for an unknown template default. The Codex
    template pins its model."""
    return model or (CODEX_MODEL if tool == "codex" else None)


def task_head(brief, report):
    """The start of a worker's task line. Only the first message of that
    worker's session starts the session with it, which a resume looks for."""
    return f"Brief: {brief}. Report: {report}."


def settings_part(depth, model, effort, owns):
    """The end of a task line, from the labels and the owned paths of a worker."""
    part = f"Workbench depth: {depth}. Model: {model}. Effort: {effort}."
    return f"{part} Owns: {', '.join(owns)}." if owns else part


def task_line(brief, report, address, mode, settings):
    return (
        f"{task_head(brief, report)} Coordinator: {address}. Mode: {mode}. {settings}"
    )


def handoff_task_line(brief, settings):
    """A handoff worker owes no report and sends nothing, so its task line has
    no report file, coordinator or mode."""
    return f"Brief: {brief}. {settings}"


def depth_rules(depth):
    """Only a depth 1 worker can start a child, so only it gets the child rules."""
    return CHILD_RULES if depth == 1 else LEAF_RULE


def worker_rules(body, depth, mode, task, handoff=False):
    """The rules of a worker: the template body, then what only herd.py knows.
    No report step marker stays in them.

    A template from before the markers still gives a worker all its rules. It
    cannot give a handoff, whose worker would then follow the report steps.
    """
    if handoff:
        kept, sections = REPORT_STEPS.subn("", body)
        if not sections:
            fail(
                "the template does not mark its report steps, so a handoff worker would"
                " follow them: the template is older than herd.py",
                "Tell the user to run ./install.sh in the setup checkout. Then run the"
                " command again.",
            )
        parts = [kept.strip(), HANDOFF_RULE]
    else:
        parts = [
            REPORT_STEPS.sub(r"\1", body).strip(),
            depth_rules(depth),
            DELIVERY[mode],
        ]
    return "\n\n".join([*parts, TASK_LINE_LEAD, task])


def kickoff_message(role, name, context, task):
    """The first message, which ends with the task line on its own line."""
    parts = (f"Workbench {role} task: {name}.", context, task)
    return "\n\n".join(part for part in parts if part)


def hc_name(folder, name):
    """The task name and a hash of the run, unique among the runs' workers."""
    run_hash = hashlib.sha256(str(folder).encode()).hexdigest()[:RUN_HASH_LENGTH]
    return f"{name}-{run_hash}"


def read_json(path):
    """A JSON object from a file that herd.py writes, or {} if there is no file."""
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}
    except ValueError:
        raise ValueError(f"not valid JSON: {path}")
    if isinstance(data, dict):
        return data
    raise ValueError(f"not a JSON object: {path}")


def write_json(path, data):
    """Replace the file in one step, so that a reader never sees half of it."""
    temporary = path.with_name(f"{path.name}.tmp")
    temporary.write_text(json.dumps(data), encoding="utf-8")
    temporary.replace(path)


def rounds_file(logs, name):
    return logs / f"{name}.rounds.json"


def rounds(logs, name):
    """The current round of each attempt of a task, as {attempt: round}."""
    path = rounds_file(logs, name)
    try:
        return {
            int(attempt): int(number) for attempt, number in read_json(path).items()
        }
    except (TypeError, ValueError):
        raise ValueError(f"invalid rounds file: {path}")


def record_round(logs, name, attempt, round_number):
    current = rounds(logs, name)
    current[attempt] = round_number
    write_json(rounds_file(logs, name), {str(a): r for a, r in sorted(current.items())})


def turns_file(logs, name):
    return logs / f"{name}.turns.json"


def record_turn(logs, name, attempt, round_number, turn):
    """Record the turn that hc gave when it confirmed the start of a round."""
    path = turns_file(logs, name)
    data = read_json(path)
    data[str(attempt)] = {"round": round_number, "turn": turn}
    write_json(path, data)


def expected_turn(logs, name, attempt, round_number):
    """The turn that hc shows when the current round ends, if only herd.py gave turns.

    hc's turn goes up each time the status leaves `working`. A start, a resume
    or a send begins one turn, so each round adds one turn. A confirmed send
    records hc's turn at delivery: that round ends one turn higher, and each
    later round adds one more. Without a record, a new terminal is at turn 0
    in round 1. An interrupt only ends the current turn early: it adds no turn.
    """
    path = turns_file(logs, name)
    entry = read_json(path).get(str(attempt), {"round": 1, "turn": 0})
    if (
        isinstance(entry, dict)
        and isinstance(entry.get("round"), int)
        and isinstance(entry.get("turn"), int)
    ):
        return entry["turn"] + round_number - entry["round"] + 1
    raise ValueError(f"invalid turns file: {path}")


def user_turns(logs, terminal):
    """Whether a live worker has more turns than herd.py gave it: a hint only.

    A person who types in its terminal adds turns. So do turns that the agent
    starts itself, such as after a background wait ends, a dialog answered
    mid-turn and a queued send that ends two rounds in one turn. Thus the hint
    changes no next step, slot or stop. A worker from before rounds has no
    record of its turns.
    """
    turn = terminal.get("turn")
    if (
        terminal.get("state") != "live"
        or not isinstance(turn, int)
        or "attempt" not in terminal["labels"]
    ):
        return False
    attempt, round_number = current_round(logs, terminal)
    return turn > expected_turn(logs, task_name(terminal), attempt, round_number)


def told_brief_file(logs, name, attempt):
    """Holds the hash of the brief at the last message to an attempt."""
    return logs / f"{name}.a{attempt}.brief-told"


def record_message(logs, name, attempt, round_number):
    """Record the round that a message starts, and the brief that it follows."""
    record_round(logs, name, attempt, round_number)
    told_brief_file(logs, name, attempt).write_text(
        brief_hash(logs, name), encoding="utf-8"
    )


def report_path(logs, name, attempt, round_number):
    """The report file of one round. hc does not tell when a turn started, so
    each round has its own file, and an old report never looks like a new one."""
    if attempt == LEGACY_ATTEMPT and round_number == 1:
        return logs / f"{name}.report.md"
    return logs / f"{name}.a{attempt}.r{round_number}.md"


def attempt_of(terminal):
    label = terminal["labels"].get("attempt")
    if label is None:
        return LEGACY_ATTEMPT
    if not isinstance(label, str) or not re.fullmatch(r"[0-9]+", label):
        raise SnapshotError("invalid attempt label in hc events snapshot")
    return int(label)


def current_round(logs, terminal):
    """A worker's (attempt, round)."""
    attempt = attempt_of(terminal)
    return attempt, rounds(logs, task_name(terminal)).get(attempt, 1)


def unconfirmed_file(logs, name, attempt, round_number):
    """Holds the message file of a round whose send hc did not confirm, and
    in the next line the worker's turn before that send."""
    return logs / f"{name}.a{attempt}.r{round_number}.unconfirmed"


def unconfirmed_message(logs, terminal):
    """The message file of a send that hc did not confirm, while the screen
    can still show whether the worker got it, else None.

    After a new turn the line can have left the screen, and the worker took
    some message. Then a second send could give it the same work twice.
    """
    name = task_name(terminal)
    try:
        lines = (
            unconfirmed_file(logs, name, *current_round(logs, terminal))
            .read_text(encoding="utf-8")
            .splitlines()
        )
    except OSError:
        return None
    if not lines or lines[1:] not in ([], [str(terminal["turn"])]):
        return None
    return lines[0]


def write_message(logs, name, text):
    """Write the text to the next free `<name>.msg.<n>.md`. Return (n, path)."""
    pattern = re.compile(rf"{re.escape(name)}\.msg\.([0-9]+)\.md")
    used = [
        int(found[1])
        for path in logs.glob(f"{name}.msg.*.md")
        if (found := pattern.fullmatch(path.name))
    ]
    number = max(used, default=0) + 1
    path = logs / f"{name}.msg.{number}.md"
    with open(path, "x", encoding="utf-8") as file:
        file.write(text)
    return number, path


def message_notice(number, path, report):
    """The line that send and resume type. It must match the worker text."""
    return f"Message {number}: {path}. Report: {report}."


def resume_message(tool, notice, mode):
    """The first message of a resumed worker. The coordinator's terminal can run
    another tool now, and so have another mode than the rules that the session keeps."""
    line = f"{notice} Mode: {mode}."
    return f"{DELIVERY[mode]}\n\n{line}" if tool in KEEPS_START_RULES else line


def prompt_text(entry, folder):
    """The full text of one entry of a prompt history in an account's folder."""
    if "text" in entry and "display" in entry:
        return ""
    if folder.name.partition("-")[0] == ".codex":
        return entry["text"].strip()
    text = entry["display"].strip()
    pasted = PASTED.fullmatch(text)
    if not pasted:
        return text
    paste = entry["pastedContents"][pasted[1]]
    if "content" in paste:
        return paste["content"].strip()
    key = paste["contentHash"]
    if not re.fullmatch(r"[0-9a-f]{16}", key):
        return ""
    file = folder / "paste-cache" / f"{key}.txt"
    # Opening a pipe would wait for its writer.
    if file.parent.is_symlink() or file.is_symlink() or not file.is_file():
        return ""
    data = file.read_bytes()
    if hashlib.sha256(data).hexdigest()[:16] != key:
        return ""
    return data.decode("utf-8").strip()


def workbench_prompt(text):
    """Keep a whole group of hc notes if any part might be a user message."""
    if not text.startswith("<hc"):
        return bool(AGENT_PROMPT.fullmatch(text))
    start = 0
    while start < len(text):
        note = HC_NOTE.match(text, start)
        if not note:
            return False
        if note["run"] and note["terminal"] != hc_name(note["run"], note["task"]):
            return False
        start = note.end()
    return True


def agent_prompt(line, folder):
    """True if a line of a prompt history holds a prompt that an agent wrote."""
    # Most lines are the user's. Do not parse them.
    if not any(
        part in line for part in (b"</hc>", b"Brief: ", b"Report: ", b'"[Pasted text #')
    ):
        return False
    try:
        return workbench_prompt(prompt_text(json.loads(line), folder))
    # Claude deletes old pastes. Keep each line that herd.py cannot read.
    except (OSError, ValueError, KeyError, TypeError, AttributeError, RecursionError):
        return False


def history_locked(file, tries):
    """Take the lock that Codex takes before it writes or trims its history."""
    for _ in range(tries):
        try:
            fcntl.flock(file, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return True
        except BlockingIOError:
            time.sleep(0.02)
    return False


def erase_agent_rows(file, folder, tries, *, join_rows):
    """Overwrite the prompts of agents in one prompt history with spaces.

    No other byte moves and the file keeps its length, so an append at the same
    time, a failed write or a stop cannot change a prompt of the user. Claude
    accepts spaces around a row. Codex can trim whole lines on a later append,
    so joining a blank line to a user prompt can make that prompt expire sooner."""
    fd = file.fileno()
    rows, start, join_previous = [], 0, False
    for line in file:
        # A last line without its end can be an append that still runs.
        if line.endswith(b"\n") and agent_prompt(line, folder):
            rows.append((start - 1, b"\n" + line) if join_previous else (start, line))
        else:
            join_previous = join_rows
        start += len(line)
    if not rows or not history_locked(file, tries) or os.fstat(fd).st_nlink != 1:
        return
    for start, row in rows:
        if os.pread(fd, len(row), start) != row:
            continue
        text = row.strip()
        blank = os.pwrite(fd, b" " * len(text), start + row.index(text))
        # Join the rows last: the row of the user must not get half an agent row.
        if join_rows and blank == len(text):
            os.pwrite(
                fd, b" ", start if row.startswith(b"\n") else start + len(row) - 1
            )


def managed_history_home(folder, directory, primary):
    """Match the same settings or instructions link as install_agent_homes."""
    marker = HISTORY_HOMES[primary]
    link = os.readlink(marker, dir_fd=directory)
    # Path would discard a trailing slash or /. and accept a broken link.
    return os.path.basename(link) == marker and (folder / link).parent.samefile(
        folder.parent / primary
    )


def clean_history(path, tries):
    """Open a real account folder and its history without following either link."""
    folder = path.parent
    primary, separator, profile = folder.name.partition("-")
    if path.name != "history.jsonl" or primary not in HISTORY_HOMES:
        return
    if separator and (not profile or BACKUP_HOME.search(folder.name)):
        return
    # A missing file or a failed cleanup must not stop a command. The next one retries.
    with suppress(OSError):
        directory = os.open(folder, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            if profile and not managed_history_home(folder, directory, primary):
                return

            flags = os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK
            with os.fdopen(os.open(path.name, flags, dir_fd=directory), "r+b") as file:
                info = os.fstat(file.fileno())
                if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
                    return
                erase_agent_rows(file, folder, tries, join_rows=primary == ".claude")
        finally:
            os.close(directory)


def clean_histories(tries):
    """Keep the prompts of agents out of the user's Up arrow and Ctrl+R."""
    home = Path.home()
    for primary in HISTORY_HOMES:
        for folder in (home / primary, *home.glob(f"{primary}-?*")):
            clean_history(folder / "history.jsonl", tries)


def record_after_hc(record):
    """Run a record step after hc can have changed a terminal."""
    try:
        record()
    except (OSError, ValueError) as error:
        fail(
            f"herd.py did not record the change after the hc request: {error}",
            UNCERTAIN,
            "unknown",
        )


def deliver(command, args, record, on_refused=None, on_uncertain=None):
    """Send hc a request that changes a terminal.

    hc can deliver a request and then fail to reply, so `record` runs unless
    hc refused the request. Only a refused request runs `on_refused`. After a
    reply that confirms nothing, `on_uncertain` runs in place of `record`.
    """
    try:
        result = hc_json(command, *args)
        if command == "run" and not result.get("address"):
            raise ValueError(f"hc run gave no address: {result}")
    except (OSError, Refused) as error:
        if on_refused:
            on_refused(error)
        fail(str(error))
    except ValueError as error:
        record_after_hc(on_uncertain or record)
        fail(f"{error}. Read the terminal before retrying.", UNCERTAIN, "unknown")
    record_after_hc(record)
    return result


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
    model = known_model(tool, model)
    cwd = Path(args.cwd).resolve()
    if not cwd.is_dir():
        fail(f"the cwd does not exist: {cwd}")
    brief = logs / f"{args.name}.brief.md"
    if not brief.is_file():
        fail(f"write the brief first: {brief}")
    context = context_text(args.context_file)
    owns = owned_paths(args.owns, cwd) if args.owns else []
    address = coordinator()
    info = coordinator_terminal(address)
    depth = child_depth(info)
    if args.handoff and depth != 1:
        fail(
            "only the main session can hand off a worker to the user",
            "Start the worker without --handoff.",
        )
    # A handoff worker sends nothing, as the coordinator does not wait for it.
    mode = "quiet" if args.handoff else report_mode(info)
    check_core_account(tool)
    untested = hc_untested()

    attempt = max(rounds(logs, args.name), default=LEGACY_ATTEMPT) + 1
    report = report_path(logs, args.name, attempt, 1)
    settings = settings_part(
        depth, model or DEFAULT_SETTING, effort or DEFAULT_SETTING, owns
    )
    if args.handoff:
        task = handoff_task_line(brief, settings)
    else:
        task = task_line(brief, report, address, mode, settings)
    labels = [
        f"herd={folder}",
        f"name={args.name}",
        f"tool={tool}",
        f"role={role}",
        f"depth={depth}",
        f"attempt={attempt}",
        f"brief={brief_hash(logs, args.name)}",
        # A resume starts in the same folder, where Claude finds its session.
        f"cwd={cwd}",
    ]
    if model:
        labels.append(f"model={model}")
    if effort:
        labels.append(f"effort={effort}")
    session = str(uuid.uuid4()) if tool in SESSION_START_ARGS else None
    if session:
        labels.append(f"session={session}")
    if args.handoff:
        labels.append("handoff=1")
    options = ["--name", hc_name(folder, args.name), "--cwd", str(cwd)]
    if mode == "quiet":
        options.insert(0, "--no-notify")
    if args.handoff:
        options.append("--outlive-parent")
    for label in labels:
        options += ["--label", label]
    rules = worker_rules(body, depth, mode, task, args.handoff)
    message = kickoff_message(role, args.name, context, task)
    shown_report = None if args.handoff else str(report)
    session_args = fill(SESSION_START_ARGS[tool], session) if session else []
    # A handoff worker is the user's own session, with the user's own settings.
    if not args.handoff:
        session_args += SUBAGENT_ARGS.get(tool, ())
    argv = worker_argv(tool, command, model, effort, rules, message, session_args)
    run_args = ["--bg", "--json", *options, "--", *argv]
    # A handoff takes no slot, so the limit does not apply.
    check_start(
        info,
        depth,
        folder,
        args.name,
        record=not args.dry_run,
        limited=not args.handoff,
    )
    unguarded = check_owns(owns, info, depth) if owns else []
    guard = guard_fields(owns, unguarded)
    if args.dry_run:
        next_step = "Nothing started. To start the worker, run the same command without --dry-run."
        result = outcome(
            next_step,
            "none",
            name=args.name,
            argv=["hc", "run", *run_args],
            system_prompt=rules,
            message=message,
            attempt=attempt,
            report=shown_report,
            **guard,
        )
        return result, 0
    # The paths are on disk before the launch, so the next start finds them
    # with the new terminal. A refused start took no attempt and owns nothing.
    guard_file = owns_file(logs, args.name, attempt)
    guard_file.unlink(missing_ok=True)
    if owns:
        write_json(guard_file, {"paths": owns})
    # A launch that hc refused reached no terminal, so it is not a failed start.
    record = partial(record_round, logs, args.name, attempt, 1)
    started = deliver(
        "run", run_args, record, lambda _: guard_file.unlink(missing_ok=True)
    )

    next_step = (
        "Do not send: the first turn has not started yet."
        f" {wait_step(info, shlex.quote(str(folder)))}"
    )
    if args.handoff:
        next_step = (
            f"Tell the user the terminal address {started['address']}. The worker"
            " belongs to the user: herd.py does not count, wait for, send to or end it."
        )
    result = outcome(
        next_step + unguarded_step(unguarded) + untested_step(untested),
        "applied",
        name=args.name,
        terminal=started["address"],
        template=args.template,
        model=model,
        effort=effort,
        mode=mode,
        brief=str(brief),
        attempt=attempt,
        report=shown_report,
        handoff=args.handoff,
        **guard,
    )
    if untested:
        result["hc_untested"] = untested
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
        if not isinstance(t, dict):
            raise SnapshotError("invalid terminal in hc events snapshot")
        check_fields(t, SNAPSHOT_FIELDS, "the hc events snapshot")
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
            return file.readline().strip()
    except OSError:
        return None


def task_name(terminal):
    # Before run hashes, hc's terminal name was the task name.
    return terminal["labels"].get("name", terminal.get("name"))


def turn_status(terminal):
    """The worker's status, such as working, blocked, done or idle."""
    status = terminal.get("status")
    return status.get("state") if isinstance(status, dict) else status


def status_message(terminal):
    """What the program says about its status, such as the error, if it does."""
    status = terminal.get("status")
    message = status.get("msg") if isinstance(status, dict) else None
    return message[:REPORT_CLIP] if message else None


def turn_ended(terminal):
    """Whether the turn of a terminal, or of its row, ended."""
    status = turn_status(terminal)
    # Direct launches can be idle before the first turn starts.
    return status == ERROR or (status in STOPPED and bool(terminal.get("turn")))


def silent_start(terminal, now):
    """Whether a live worker still shows no status and no first turn when each
    worker should."""
    age = age_s(terminal["created_ms"], now)
    return (
        terminal["state"] == "live"
        and not terminal["turn"]
        and turn_status(terminal) is None
        and age is not None
        and age >= seconds("HERD_START_CHECK_SECONDS", START_CHECK_SECONDS)
    )


def has_live_child(terminal):
    return (
        terminal.get("state") == "live"
        and terminal["labels"].get("depth") == "1"
        and bool(live_children(terminal["address"]))
    )


def text_lines(path):
    try:
        text = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return []
    return [line.strip() for line in text.splitlines() if line.strip()]


def reviewer_head(path, clean_end):
    """(the line to show, its head or None) of a reviewer's report.

    A reviewer often starts with a sentence or marks up its lines, so the first
    line with a head decides. After a clean end, any other text is a report too.
    """
    lines = text_lines(path)
    for line in lines:
        found = REPORT_HEADS["reviewer"].match(line.lstrip(MARKUP))
        if found:
            return line, found[0]
    if not lines:
        return None, None
    return lines[0], lines[0] if clean_end else None


def report_head(path, role, clean_end):
    """(the line to show, its head or None). A worker's head starts the first line."""
    if role == "reviewer":
        return reviewer_head(path, clean_end)
    line = first_line(path)
    found = REPORT_HEADS["worker"].match(line or "")
    return line, found[0] if found else None


def digest(path):
    try:
        return hashlib.sha256(path.read_bytes()).hexdigest()
    except OSError:
        return None


def report_text(path):
    """The text of a report for a row, and whether it is cut."""
    try:
        with open(path, encoding="utf-8", errors="replace") as file:
            text = file.read(REPORT_TEXT_CLIP + 1)
    except OSError:
        return {}
    clipped = len(text) > REPORT_TEXT_CLIP
    return {"report_text": text[:REPORT_TEXT_CLIP], "report_clipped": clipped}


def report_state(path, role, handled, clean_end):
    """What a report says, and what the coordinator owes for it. `clean_end`
    tells whether the worker's turn or terminal ended without an error."""
    line, head = report_head(path, role, clean_end)
    waiting = head == WAITING
    unhandled = (
        head is not None and not waiting and handled.get(path.name) != digest(path)
    )
    owes = None
    if unhandled:
        owes = "answer" if head == "Blocked" else "verify"
    return {
        "report": line[:REPORT_CLIP] if line else line,
        "report_path": str(path),
        "report_exists": path.is_file(),
        "report_ok": head is not None,
        "waiting": waiting,
        "unhandled": unhandled,
        "owes": owes,
    }


def now_ms():
    """The time in ms since the epoch. Tests set HERD_NOW_MS to fix the clock."""
    fixed = os.environ.get("HERD_NOW_MS")
    return int(fixed) if fixed else int(time.time() * 1000)


def age_s(since_ms, now):
    """Seconds from a time in ms since the epoch, or None without a time."""
    if not isinstance(since_ms, int):
        return None
    return max(0, (now - since_ms) // 1000)


def progress_note(logs, name, now):
    """The first characters of a worker's progress note and its age in seconds."""
    path = logs / f"{name}.progress.md"
    try:
        with open(path, encoding="utf-8", errors="replace") as file:
            text = file.read(PROGRESS_CLIP)
        modified = path.stat().st_mtime
    except OSError:
        return None, None
    return text.strip(), age_s(int(modified * 1000), now)


def brief_hash(logs, name):
    return (digest(logs / f"{name}.brief.md") or "missing")[:BRIEF_HASH_LENGTH]


def brief_changed(logs, terminal):
    """Whether the brief file changed after the start and the last message."""
    label = terminal["labels"].get("brief")
    if label is None:
        return False
    name = task_name(terminal)
    told = first_line(told_brief_file(logs, name, attempt_of(terminal)))
    return brief_hash(logs, name) != (told or label)


def exit_step(row, run, stop_step):
    code = row["exit_code"]
    exit_text = f"with code {code}" if code is not None else "without an exit code"
    if row["waiting"]:
        return (
            f"The worker exited {exit_text} after a Waiting report, so its work did"
            f" not finish. Read the screen with hc read {row['terminal']} and check"
            f" its owned files. Then resume it once with herd.py resume --run {run}"
            f" {row['name']} 'Continue your work.', or run {stop_step} and restart the task, as"
            " references/recovery.md says."
        )
    return (
        f"The worker exited {exit_text} and gave no complete report. Read the screen with"
        f" hc read {row['terminal']}. Check its owned files, then run {stop_step}."
    )


def hold_step(kind, address, tool):
    """The step for a worker that cannot take a message, for its own tool only."""
    step = HOLDS[kind].format(terminal=address)
    if kind == "no_status" and tool == "claude":
        step += CLAUDE_AGENT_VIEW
    return step


def start_step(row):
    """The step for a worker that can be at a startup screen."""
    lead = "The worker shows no status since its start."
    if row["start_unconfirmed"]:
        lead = "The first turn did not start in 10 minutes."
    return (
        f"{lead} Read the screen with hc read {row['terminal']} and tell the user"
        f" what it shows. Only the user can answer it. {NO_SECRETS}"
    )


def stall_step(row):
    terminal = row["terminal"]
    if row["last_stall_notice"]:
        return (
            "The working status did not change in 2 hours. This is the last stall"
            f" notice. Read the screen with hc read {terminal} and tell the user"
            " once more that the worker worked 2 hours without a change. Do not"
            " stop the worker only because it is silent."
        )
    if row["status_age_s"] >= LAST_STALL_SECONDS:
        return (
            "The working status did not change in 2 hours, and herd.py gave the"
            " last stall notice for it. Do not stop the worker only because it is"
            " silent."
        )
    return (
        "The working status did not change in 30 minutes. Read the screen with"
        f" hc read {terminal}. Do not stop the worker only because it is silent."
    )


def missing_report_step(row, send_step, nudge):
    step = f"Read the screen with hc read {row['terminal']}. {USAGE_LIMIT}"
    if row["status"] == ERROR:
        step = f"The turn ended with an error. {step}"
    message = row["unconfirmed_message"]
    if message:
        step += (
            f" hc did not confirm the send of {message}. If the screen does"
            " not show the line that names this file, the worker did not get"
            f" the message: send it again with {send_step} --text-file"
            f" {shlex.quote(message)}. Else, if"
        )
    else:
        step += " If"
    return f"{step} the report is still missing, run {nudge}"


def read_step(row):
    """Read a report in the row, and its file only for what the row does not have."""
    if "report_text" not in row:
        return "Read the file at `report_path`"
    if row["report_clipped"]:
        return "Read `report_text`, which is cut, and the rest in the file at `report_path`"
    return "Read `report_text`"


def worker_next(row, run):
    """The coordinator's next step for one worker."""
    name, terminal = row["name"], row["terminal"]
    ack_step = f"herd.py ack --run {run} {name}"
    stop_step = f"herd.py stop --run {run} {name}"
    send_step = f"herd.py send --run {run} {name}"
    nudge = f"{send_step} 'Write your report file and report.'"
    if row["state"] == "finished":
        if row["unhandled"]:
            return f"{read_step(row)} and check the work. Then run {stop_step}."
        if row["waiting"] or not row["report_ok"]:
            return exit_step(row, run, stop_step)
        return f"Remove the worker with {stop_step}."
    if row["status"] == "blocked":
        return hold_step("blocked", terminal, row["tool"])
    if row["start_unconfirmed"] or row["silent_start"]:
        return start_step(row)
    if row["owes"] == "answer":
        return (
            f"{read_step(row)}. Ask the user if needed. Then answer with {send_step}."
        )
    if row["owes"] == "verify":
        return (
            f"{read_step(row)} and check the work. Then send more work with"
            f" {send_step}, or run herd.py stop with the same --run and name. Only if"
            " the worker stays idle, run herd.py ack with them."
        )
    if row["stalled"]:
        return stall_step(row)
    # Nothing goes on after an error, also when a Waiting report says so.
    failed = row["status"] == ERROR and (row["waiting"] or not row["report_ok"])
    if row["needs_report"] or failed:
        return missing_report_step(row, send_step, nudge)
    if row["waiting_idle"]:
        return (
            "The turn ended with a Waiting report, and the status did not change"
            f" in 30 minutes. Read the screen with hc read {terminal}. {USAGE_LIMIT}"
            " If a subagent or a background command of the worker still runs, keep"
            f" waiting. If none runs, run {nudge}"
        )
    if row.get("work_changed"):
        paths = ", ".join(row["owns"])
        return (
            f"A file that {name} owns changed after you acknowledged"
            f" {row['report_path']}. Read the diff of the owned paths ({paths}) and"
            f" check the work again. Then run {ack_step}."
        )
    if row["brief_changed"] and not send_hold(row):
        return f"The brief changed, and the worker can miss it: send the change with {send_step}."
    if row["waiting"] or not turn_ended(row):
        return "Wait for its report. Do not send to the worker."
    return f"Send more work with {send_step}, or run {stop_step}."


def worker(terminal, folder, handled, now, compare_work=True):
    """The full row of a worker, without its next step."""
    labels = terminal["labels"]
    name = task_name(terminal)
    logs = folder / "logs"
    attempt, round_number = current_round(logs, terminal)
    report = report_path(logs, name, attempt, round_number)
    live = terminal.get("state") == "live"
    status_age = age_s(terminal.get("status_ms"), now)
    start_age = age_s(terminal.get("created_ms"), now)
    progress, progress_age = progress_note(logs, name, now)
    ended = turn_ended(terminal)
    clean_end = (
        (ended and turn_status(terminal) != ERROR)
        if live
        else terminal["exit_code"] == 0
    )
    row = {
        "name": name,
        "terminal": terminal.get("address"),
        "tool": labels.get("tool"),
        "role": labels.get("role"),
        "model": labels.get("model"),
        "effort": labels.get("effort"),
        "state": terminal.get("state"),
        "status": turn_status(terminal),
        "msg": status_message(terminal),
        "turn": terminal.get("turn"),
        "exit_code": terminal.get("exit_code"),
        "attempt": attempt,
        "round": round_number,
        **report_state(report, labels.get("role"), handled, clean_end),
        "status_ms": terminal.get("status_ms"),
        "status_age_s": status_age,
        "progress": progress,
        "progress_age_s": progress_age,
        "brief_changed": brief_changed(logs, terminal),
        "user_turns": user_turns(logs, terminal),
        "unconfirmed_message": unconfirmed_message(logs, terminal),
    }
    owns = read_owns(logs, name, attempt)
    if owns:
        row["owns"] = owns
    child = ended and has_live_child(terminal)
    row["needs_report"] = ended and not row["report_ok"] and not child
    row["reclaimable"] = (
        live and ended and row["report_ok"] and not row["waiting"] and not child
    )
    if owns:
        # The hash reads the data of each file below the paths. So only a
        # worker that the coordinator could stop now gets one, and only after
        # an ack of its report, which gives the state to compare with.
        acked = read_json(logs / ACKED_WORK).get(report.name) if compare_work else None
        row["work_changed"] = (
            row["reclaimable"] and acked is not None and acked != work_hash(owns)
        )
    # hc counts a turn only when the status leaves `working`, so a long first
    # turn shows turn 0.
    row["start_unconfirmed"] = (
        live
        and not ended
        and row["status"] != "working"
        and not terminal.get("turn")
        and start_age is not None
        and start_age >= START_SECONDS
    )
    row["silent_start"] = silent_start(terminal, now)
    row["stalled"] = (
        live
        and row["status"] == "working"
        and status_age is not None
        and status_age > STALL_SECONDS
    )
    # The step for a ready report hides the notice, which then stays due.
    row["last_stall_notice"] = (
        row["stalled"]
        and not row["owes"]
        and status_age >= LAST_STALL_SECONDS
        and first_line(last_stall_file(logs, name, attempt))
        != str(terminal["status_ms"])
    )
    # Nothing else flags a worker that waits for work that ended or never ran.
    row["waiting_idle"] = (
        live
        and ended
        and row["waiting"]
        and not child
        and status_age is not None
        and status_age > WAITING_IDLE_SECONDS
    )
    # A Waiting report says that work still ran, so the work did not finish.
    row["exited_without_report"] = terminal.get("state") == "finished" and (
        not row["report_exists"] or row["waiting"]
    )
    return row


def last_stall_file(logs, name, attempt):
    """Holds the `status_ms` of the stall that got the last stall notice."""
    return logs / f"{name}.a{attempt}.last-stall"


def silent_start_file(logs, name, attempt):
    """Holds the address of the terminal whose silent start got its notice."""
    return logs / f"{name}.a{attempt}.silent-start"


def record_notices(folder, current):
    """Record each notice of a result that is due only once. Call this only when
    the whole result is built: an error after it would lose the notice."""
    logs = folder / "logs"
    for row in current["workers"]:
        name, attempt = row["name"], row["attempt"]
        notices = (
            (
                "last_stall_notice",
                last_stall_file(logs, name, attempt),
                row["status_ms"],
            ),
            ("silent_start", silent_start_file(logs, name, attempt), row["terminal"]),
        )
        for flag, marker, value in notices:
            if not row[flag]:
                continue
            try:
                marker.write_text(str(value), encoding="utf-8")
            except OSError:
                # The result still gives its notices. Without the marker, the
                # next result only gives this one again.
                pass


def run_status(folder, with_reports=False):
    """The full rows of the run's workers with their next steps, and with the
    text of each unhandled report if the caller wants it."""
    logs = folder / "logs"
    handled = read_json(logs / "handled.json")
    now = now_ms()
    terminals = snapshot(folder)
    workers = []
    for t in terminals:
        if released(t) or replaced(t, logs, terminals):
            continue
        row = worker(t, folder, handled, now)
        if with_reports and row["unhandled"]:
            row.update(report_text(row["report_path"]))
        row["next"] = worker_next(row, shlex.quote(str(folder)))
        workers.append(row)
    users = [
        {
            "name": task_name(t),
            "terminal": t.get("address"),
            "state": t.get("state"),
            "reason": released(t),
        }
        for t in terminals
        if released(t)
    ]
    return {"run": folder.name, "workers": workers, "released": users}


def short_row(row):
    return {
        key: value
        for key, value in row.items()
        if key in ROW_FIELDS
        or value is True
        or (key in ROW_VALUES and value is not None)
    }


def printed(current):
    """A run's status with short rows. The steps and notices need the full ones."""
    return {**current, "workers": [short_row(row) for row in current["workers"]]}


def run_step(rows, keep_waiting):
    """The next step for a run. It gives the way to wait if a worker can still give news."""
    step = "Do the next step of each worker."
    if any(row["state"] == "live" and not row["reclaimable"] for row in rows):
        step += f" {keep_waiting}"
    return step


def slots(args):
    """Used and free slots of the caller across all runs. Takes no lock."""
    address = coordinator()
    caller = terminal_info(address)
    if caller.get("state") != "live":
        fail(f"not a live coordinator: {address}")
    limit = SLOT_LIMITS[child_depth(caller)]
    live = live_children(address)
    holders = slot_holders(live)
    free = max(0, limit - len(live))
    result = outcome(
        slots_next(free, holders, caller),
        "none",
        limit=limit,
        used=len(live),
        free=free,
        holders=holders,
    )
    return result, 0


def status(args):
    folder = run_folder(args.run)
    current = run_status(folder)
    next_step = run_step(current["workers"], caller_wait_step(folder))
    if not current["workers"]:
        next_step = "No worker is in this run. Start one, or clean the run."
    result = outcome(next_step, "none", **(current if args.full else printed(current)))
    record_notices(folder, current)
    return result, 0


def message_text(args):
    """The text of a message. Refuse empty text before any other step."""
    if (args.text is None) == (args.text_file is None):
        fail("give either the message text or --text-file")
    text = args.text
    if args.text_file is not None:
        try:
            text = Path(args.text_file).read_text(encoding="utf-8")
        except OSError as error:
            fail(f"cannot read the text file: {error}")
    if not text.strip():
        fail("the message text is empty", "Write the message, then send it again.")
    return text


def send_hold(terminal):
    """Why a live worker, given by its terminal or row, cannot take a message now, or None."""
    status = turn_status(terminal)
    if status == "blocked":
        return "blocked"
    # A first turn that still works shows turn 0, and so can one that failed.
    if not terminal.get("turn") and status not in ("working", ERROR):
        return "no_first_turn"
    if status is None:
        return "no_status"
    return None


def refuse_hold(folder, name, kind, terminal):
    step = hold_step(kind, terminal["address"], terminal["labels"].get("tool"))
    if kind == "no_first_turn":
        step += f" {caller_wait_step(folder)}"
    fail(
        f"{name} cannot take a message now: {kind}",
        step,
        hold=kind,
        sent=False,
    )


def message_target(folder, name):
    """The one live worker of the task that can take a message."""
    terminals = [t for t in snapshot(folder) if task_name(t) == name]
    live = [t for t in terminals if t.get("state") == "live"]
    if len(live) > 1:
        fail(f"more than one live worker of run {folder}: {name}")
    if not live:
        finished = [t for t in terminals if t.get("state") == "finished"]
        if finished:
            refuse_hold(folder, name, "exited", finished[-1])
        fail(f"not a live worker of run {folder}: {name}")
    owner = released(live[0])
    if owner:
        fail(
            f"{name} belongs to the user ({owner}): herd.py does not send to it",
            "Do not send. Only the user works with it now.",
        )
    kind = send_hold(live[0])
    if kind:
        refuse_hold(folder, name, kind, live[0])
    return live[0]


def press_stop(logs, name, attempt, target):
    """Press the stop key once for send --interrupt, and say what happened.

    hc says `stopped` also for an idle agent, so only a working turn gets the
    key. hc never presses twice, and herd.py neither: after a press that the
    worker ignored, each later send of the attempt is an ordinary message.
    """
    ignored = logs / f"{name}.a{attempt}.interrupt-ignored"
    if turn_status(target) != "working":
        return {"pressed": False, "interrupted": False, "reason": "not_working"}
    if ignored.exists():
        return {"pressed": False, "interrupted": False, "reason": "ignored_before"}
    try:
        pressed = hc_json(
            "interrupt",
            "--json",
            target["address"],
            check=False,
            extra_seconds=INTERRUPT_SECONDS,
        )
        found = pressed.get("outcome")
        if found not in INTERRUPT_OUTCOMES:
            raise ValueError(f"hc interrupt gave no outcome: {pressed}")
    except ValueError as error:
        fail(f"{error}. The stop key can have been pressed.", UNCERTAIN, "unknown")
    if found == "exited":
        run = shlex.quote(str(logs.parent))
        fail(
            f"{name} exited after the stop key, so herd.py did not send the message",
            f"Read the screen with hc read {target['address']}. Then run herd.py"
            f" status --run {run}, and resume or restart the task as"
            " references/recovery.md says.",
            "applied",
            interrupt={"pressed": True, "interrupted": False, "outcome": found},
            sent=False,
        )
    if found != "stopped":
        record_after_hc(ignored.touch)
    return {"pressed": True, "interrupted": found == "stopped", "outcome": found}


@terminal_lock()
def send(args):
    text = message_text(args)
    folder = run_folder(args.run)
    target = message_target(folder, args.name)
    keep_waiting = caller_wait_step(folder)
    address = target["address"]
    logs = folder / "logs"
    attempt, round_number = current_round(logs, target)
    report = report_path(logs, args.name, attempt, round_number + 1)
    number, message = write_message(logs, args.name, text)
    try:
        interrupt = (
            press_stop(logs, args.name, attempt, target) if args.interrupt else None
        )
    except (OSError, ValueError, SystemExit):
        message.unlink(missing_ok=True)
        raise
    notice = message_notice(number, message, report)
    record = partial(record_message, logs, args.name, attempt, round_number + 1)

    def refused(error):
        message.unlink(missing_ok=True)
        if interrupt and interrupt["pressed"]:
            fail(
                str(error),
                f"Read the screen with hc read {address} before sending without --interrupt.",
                "applied",
                sent=False,
                interrupt=interrupt,
            )

    def uncertain():
        # The round advances, as the worker can have the message. Status must
        # not ask for a report of a message that the worker never got.
        record()
        # hc counts the interrupted turn when it leaves working, before the send.
        turn = target["turn"]
        if interrupt and interrupt["interrupted"]:
            turn += 1
        unconfirmed_file(logs, args.name, attempt, round_number + 1).write_text(
            f"{message}\n{turn}\n", encoding="utf-8"
        )

    sent = deliver(
        "send", ["--json", "--", address, notice], record, refused, uncertain
    )
    if sent.get("started") is True and isinstance(sent.get("turn"), int):
        record_after_hc(
            partial(
                record_turn, logs, args.name, attempt, round_number + 1, sent["turn"]
            )
        )
    result = {
        "name": args.name,
        "terminal": address,
        "sent": True,
        "message": str(message),
        "report": str(report),
        "send": sent,
    }
    if interrupt is not None:
        result["interrupt"] = interrupt
    # hc can deliver the text before the worker reports that it started.
    if sent.get("started") is not True:
        next_step = (
            f"Do not resend. Run herd.py status --run {shlex.quote(str(folder))}."
        )
        return outcome(
            next_step, "applied", **result, warning="turn_start_unobserved"
        ), 0
    return outcome(
        f"Do not resend. The report comes in {report}. {keep_waiting}",
        "applied",
        **result,
    ), 0


@terminal_lock()
def ack(args):
    """Store the hash of the worker's current report as handled."""
    folder = run_folder(args.run)
    rows = [row for row in run_status(folder)["workers"] if row["name"] == args.name]
    if not rows:
        fail(f"not a worker of run {folder}: {args.name}")
    row = max(rows, key=lambda r: r["attempt"])
    report = Path(row["report_path"])
    if row["waiting"]:
        fail(f"a Waiting report is not a result: {report}", caller_wait_step(folder))
    if not row["report_ok"]:
        fail(f"{args.name} has no report in its role's format: {report}")
    handled_file = folder / "logs/handled.json"
    handled = read_json(handled_file)
    checksum = digest(report)
    owns = read_owns(folder / "logs", args.name, row["attempt"])
    if owns:
        work_file = folder / "logs" / ACKED_WORK
        work = read_json(work_file)
        work[report.name] = work_hash(owns)
        write_json(work_file, work)
    # Publish the acknowledgment only once its comparison state is on disk.
    if handled.get(report.name) != checksum:
        handled[report.name] = checksum
        write_json(handled_file, handled)
    run = shlex.quote(str(folder))
    next_step = (
        f"Send more work with herd.py send --run {run} {args.name}, or stop the"
        f" worker with herd.py stop --run {run} {args.name}."
    )
    return outcome(next_step, "applied", name=args.name, report=str(report)), 0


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


def lock_folder():
    """This user's folder of herd.py locks. Each shell of the user finds the
    same folder, as it does not depend on TMPDIR."""
    folder = Path.home() / ".local/state/herd/locks"
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    return folder


@contextmanager
def wait_lock(address):
    """Let one herd.py wait of a coordinator run at a time.

    hc wait takes the news of all the coordinator's children, so a second wait
    would take news that the first one must give.
    """
    safe = re.sub(r"[^A-Za-z0-9_-]", "_", address)
    path = lock_folder() / f"wait-{safe}.lock"
    lock = os.open(path, os.O_RDWR | os.O_CREAT, 0o600)
    try:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            fail(
                f"another herd.py wait of {address} runs",
                "Do not start a second wait. Use the result of the wait that runs.",
                code="wait_running",
            )
        yield
    finally:
        os.close(lock)


def wait(args):
    """The next news of the caller's children, once: the coordinator starts it again."""
    folder = run_folder(args.run)
    with wait_lock(coordinator()):
        return wait_once(folder, args.timeout)


def hc_wait(folder, timeout):
    """The result of one `hc wait` for any child, which takes the news it gives."""
    consumed = (
        "Do not start a new wait yet: hc can have taken news. Run herd.py"
        f" status --run {shlex.quote(str(folder))} first. Do not assume that"
        " there was no news."
    )
    # A timeout and news both end hc wait. Only its `reason` tells them apart.
    try:
        news = hc_json(
            "wait",
            "--children",
            "any",
            "--json",
            "--timeout",
            str(timeout),
            check=False,
            extra_seconds=timeout,
        )
    except ValueError as error:
        # A timeout, a signal or a cut reply: hc wait started and can have taken news.
        fail(str(error), consumed, "unknown")
    if "error" in news:
        # hc refused the wait, so it took no news.
        fail(f"hc wait failed: {news['error']}")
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
        fail(f"invalid hc wait result: {news}", consumed, "unknown")
    return news


def new_silent_start(folder):
    """Whether a worker of the run has a silent start without a notice yet."""
    logs, now = folder / "logs", now_ms()
    return any(
        silent_start(t, now)
        and not released(t)
        and first_line(silent_start_file(logs, task_name(t), attempt_of(t)))
        != t["address"]
        for t in snapshot(folder)
    )


def next_news(folder, timeout):
    """Wait for news in parts, as hc gives no news of a worker that stays silent
    after its start. Only a timeout, which holds no news, leads to the next part."""
    part = seconds("HERD_START_CHECK_SECONDS", START_CHECK_SECONDS)
    while True:
        news = hc_wait(folder, min(part, timeout))
        timeout -= part
        if news["reason"] != "timeout" or timeout <= 0 or new_silent_start(folder):
            return news


def wait_once(folder, wait_seconds):
    keep_waiting = caller_wait_step(folder)
    before = [t for t in snapshot(folder) if not released(t)]
    live = any(terminal.get("state") == "live" for terminal in before)
    # With no live worker only unseen news is left, such as the last exit, and
    # hc gives that at once.
    news = next_news(folder, wait_seconds if live else 1)
    # hc waits on all children. A worker can start or exit during the wait.
    addresses = {t["address"] for t in before}
    try:
        current = run_status(folder, with_reports=True)
    except (OSError, ValueError) as error:
        # The wait already consumed the news. Return it even if status failed.
        current = None
        failure = str(error)
        bad_record = isinstance(error, SnapshotError)
    else:
        addresses.update(w["terminal"] for w in current["workers"])
    children = [c for c in news["children"] if not no_news(c)]
    news["children"] = [c for c in children if c["terminal"] in addresses]
    # hc gives news once, so the news of the caller's other children goes back too.
    news["other"] = [c for c in children if c["terminal"] not in addresses]
    if current is None:
        next_step = (
            "Do not wait again for this news: it is in `wait`. Run herd.py status"
            " when hc works again."
        )
        if bad_record:
            next_step = f"{TELL_BAD_RECORD} {next_step}"
        return outcome(next_step, "none", wait=news, status=None, error=failure), 1
    next_step = run_step(current["workers"], keep_waiting)
    if (
        news["reason"] in ("timeout", "children")
        and not news["children"]
        and not any(w["state"] == "live" for w in current["workers"])
    ):
        news["reason"] = "no_workers"
        next_step = "Do not start another wait: no worker is live and no news is left."
    if news["other"]:
        next_step += (
            " Handle also the news in `wait.other`, which no later wait gives again."
            " If it is from another run, find that run with herd.py runs."
        )
    result = outcome(next_step, "none", wait=news, status=printed(current))
    record_notices(folder, current)
    return result, 0


def stop_one(terminal):
    address = terminal["address"]
    result = {"name": task_name(terminal), "terminal": address, "removed": True}
    # A failed kill shows in the rm, which removes only a finished terminal.
    try:
        if terminal.get("state") == "live":
            hc("kill", address, "--json")
        removed = hc("rm", address, "--json")
    except HcTimeout as error:
        return {**result, "removed": False, "error": str(error)}
    if removed.returncode != 0:
        result.update(removed=False, error=said(removed))
    return result


def skip_reason(terminal):
    """Why a stop leaves a worker: the user owns it, or None.

    A finished handoff or kept terminal has nothing left for the user, so a
    stop removes it.
    """
    if terminal.get("state") == "finished":
        return None
    return released(terminal)


def child_row(parent, child):
    """A live child of a worker that a stop ends, and the step to clean its run."""
    run = child["labels"]["herd"]
    return {
        "name": task_name(child),
        "terminal": child.get("address"),
        "parent": parent,
        "state": child.get("state"),
        "status": turn_status(child),
        "run": run,
        "next": f"herd.py clean --run {shlex.quote(run)}",
    }


def open_turns(terminals):
    return [t for t in terminals if t["state"] == "live" and not turn_ended(t)]


def after_open_turns(folder, terminals):
    """The terminals again when each open turn ended, or as they are at the time
    limit. A turn that waits for a person or has not started is no open turn
    that is about to end, and a live child stops the stop anyway."""
    if any(has_live_child(terminal) for terminal in terminals):
        return terminals
    addresses = {terminal["address"] for terminal in terminals}
    deadline = time.monotonic() + seconds("HERD_TURN_END_SECONDS", TURN_END_SECONDS)
    while (
        (still_open := open_turns(terminals))
        and all(turn_status(terminal) == "working" for terminal in still_open)
        and time.monotonic() < deadline
    ):
        time.sleep(TURN_END_POLL)
        terminals = [t for t in snapshot(folder) if t["address"] in addresses]
    return terminals


@terminal_lock()
def stop(args):
    folder = run_folder(args.run)
    logs = folder / "logs"
    terminals = snapshot(folder)
    skipped = []
    if args.names:
        unknown = sorted(set(args.names) - {task_name(t) for t in terminals})
        if unknown:
            fail(f"not a worker of run {folder}: {', '.join(unknown)}")
        terminals = [t for t in terminals if task_name(t) in args.names]
        owned = [
            f"{task_name(t)} ({skip_reason(t)})" for t in terminals if skip_reason(t)
        ]
        if owned:
            fail(
                f"the user owns {', '.join(owned)}: herd.py does not stop it",
                "Do not stop it. Only the user ends it.",
            )
    else:
        reasons = [(t, skip_reason(t)) for t in terminals]
        skipped = [
            {"name": task_name(t), "terminal": t.get("address"), "reason": reason}
            for t, reason in reasons
            if reason
        ]
        terminals = [t for t, reason in reasons if not reason]
    if not args.force:
        terminals = after_open_turns(folder, terminals)
    mid_turn = [
        f"{task_name(t)} ({turn_status(t) or 'no status'})"
        for t in open_turns(terminals)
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
    # A child ends with its parent, which leaves the child's run folder.
    children = [
        child_row(terminal["address"], child)
        for terminal in terminals
        if terminal.get("state") == "live" and terminal["labels"].get("depth") == "1"
        for child in live_children(terminal["address"])
    ]
    # The count of failed starts must stay after the terminal is removed.
    for name, key, kind in exit_failures(logs, terminals):
        record_failed_start(logs, name, kind, key)
    stopped = [stop_one(terminal) for terminal in terminals]
    result = {
        "run": folder.name,
        "stopped": stopped,
        "skipped": skipped,
        "children": children,
    }
    if any(not row["removed"] for row in stopped):
        next_step = (
            "Read the error of each worker that was not removed, and run"
            " herd.py status before a retry."
        )
        return outcome(next_step, "unknown", **result), 1
    next_step = (
        "Keep the briefs and reports. Run herd.py clean when no worker of the run"
        " is left."
    )
    if not stopped:
        next_step = "herd.py stopped and removed no worker."
    if children:
        next_step += (
            " Each child in `children` ends with its parent. When hc shows it"
            " finished, clean its run with its next step."
        )
    if skipped:
        next_step += (
            " The user owns each worker in `skipped`. Do not stop it. Only the"
            " user ends it."
        )
    return outcome(next_step, "applied" if stopped else "none", **result), 0


def run_row(run, children):
    logs = Path(run) / "logs"
    workers = [
        {
            "name": task_name(child),
            "terminal": child.get("address"),
            "state": child.get("state"),
            "status": turn_status(child),
            "released": released(child),
        }
        for child in children
    ]
    return {
        "run": run,
        "folder_exists": logs.is_dir(),
        "ledger": has_ledger(Path(run)),
        "live": sum(holds_slot(child) for child in children),
        "workers": workers,
    }


def has_ledger(folder):
    ledger = folder / "logs/run.md"
    return (
        ledger.is_file() and not ledger.is_symlink() and not ledger.parent.is_symlink()
    )


def idle_folders(terminals, now):
    """The scratch run folders that no live worker of any coordinator uses.

    A stop removes its workers from hc, and a session can end before its
    cleanup. Then only the folder shows that a run was not cleaned.
    """
    used = [
        t["labels"]["herd"]
        for t in terminals
        if t["state"] != "finished" and "herd" in t["labels"]
    ]
    rows = []
    for given in sorted(RUN_ROOTS[0].glob("*/*/herd-*")):
        logs = given / "logs"
        if (
            given.is_symlink()
            or not RUN_NAME.fullmatch(given.name)
            or not logs.is_dir()
        ):
            continue
        folder = given.resolve()
        if any(holds(folder, run) for run in used):
            continue
        ledger = has_ledger(folder)
        next_step = "herd.py clean requires the run's own logs/run.md. Tell the user the folder."
        if ledger:
            next_step = f"herd.py clean --run {shlex.quote(str(given))}"
        try:
            age = age_s(int(logs.stat().st_mtime * 1000), now)
        except OSError:
            age = None
        rows.append(
            {"run": str(given), "ledger": ledger, "age_s": age, "next": next_step}
        )
    return rows


def runs(args):
    """The runs of the caller's Workbench children that hc still shows, live
    and finished, and the run folders that no live worker uses. Changes no
    worker or run."""
    address = coordinator()
    terminals = events_snapshot()
    found = {}
    for child in terminals:
        run = child["labels"].get("herd")
        if child["parent"] == address and isinstance(run, str):
            found.setdefault(run, []).append(child)
    rows = [run_row(run, children) for run, children in sorted(found.items())]
    next_step = (
        "Run herd.py status --run <run> for each run with a live worker. Before"
        " you restart the task of a finished worker, read the git diff of its"
        " owned files. Clean a run without a live worker with herd.py clean."
        " Each folder in `idle_folders` has no live worker of any coordinator,"
        " but another session can still read its reports. Run its `next` step"
        " only for a run of this session, or when the user tells you to."
    )
    return outcome(
        next_step, "none", runs=rows, idle_folders=idle_folders(terminals, now_ms())
    ), 0


@terminal_lock()
def keep_worker(args):
    """Give a live worker to the user: stop refuses it, and it frees its slot."""
    folder = run_folder(args.run)
    live = [
        t
        for t in snapshot(folder)
        if task_name(t) == args.name and t.get("state") == "live"
    ]
    if not live:
        fail(f"not a live worker of run {folder}: {args.name}")
    address = live[0]["address"]
    next_step = (
        f"Tell the user that {args.name} in terminal {address} is theirs. Do not"
        " send to it or stop it. It takes no slot now."
    )
    effects = "none"
    if not released(live[0]):
        deliver("label", ["--json", address, "keep=1"], lambda: None)
        effects = "applied"
    return outcome(next_step, effects, name=args.name, terminal=address), 0


def new_attempt_step():
    return (
        "Fill the Earlier attempt section of the brief, then start a new attempt"
        " with herd.py start."
    )


def resume_target(folder, name):
    """The finished terminal of a task that a resume can open again."""
    terminals = [t for t in snapshot(folder) if task_name(t) == name]
    if not terminals:
        fail(
            f"{name} has no terminal in hc for run {folder}. herd.py stop removes"
            " the workers that it stops, and a stopped worker is never resumed.",
            new_attempt_step(),
        )
    if any(t.get("state") != "finished" for t in terminals):
        fail(
            f"{name} is live or its state is unknown: resume only a finished worker",
            f"Do not resume it. Send it a message with herd.py send --run"
            f" {shlex.quote(str(folder))} {name}.",
        )
    old = max(terminals, key=attempt_of)
    owner = released(old)
    if owner:
        fail(
            f"the user owns {name} ({owner}): herd.py does not resume it",
            "Do not resume it.",
        )
    if old.get("reason") == OWN_STOP:
        fail(
            f"{name} was stopped with hc kill: a stopped worker is never resumed",
            new_attempt_step(),
        )
    return old


def claim_resume(logs, name, attempt, old_address):
    """Claim the one resume of an attempt before hc starts anything."""
    claim = logs / f"{name}.a{attempt}.resume"
    try:
        with open(claim, "x", encoding="utf-8") as file:
            file.write(f"claimed from {old_address}")
    except FileExistsError:
        state = claim.read_text(encoding="utf-8").strip()
        fail(
            f"{name} attempt {attempt} was already resumed once ({state})",
            "Do not resume it again. Tell the user, or start a new attempt with herd.py start.",
            code="resumed",
        )
    return claim


def user_text(event):
    """The text of a user message in a Codex rollout line, or None.

    Codex 0.179 writes a user message as an `item_completed` event with a
    `UserMessage` item, and older versions as a `user_message` event. Codex
    gives its own instructions as response items, not as such events.
    """
    if not isinstance(event, dict) or event.get("type") != "event_msg":
        return None
    payload = event.get("payload")
    if not isinstance(payload, dict):
        return None
    if payload.get("type") == "user_message":
        text = payload.get("message")
        return text if isinstance(text, str) else ""
    item = payload.get("item")
    if payload.get("type") != "item_completed" or not isinstance(item, dict):
        return None
    if item.get("type") != "UserMessage" or not isinstance(item.get("content"), list):
        return None
    return "".join(
        part["text"]
        for part in item["content"]
        if isinstance(part, dict) and isinstance(part.get("text"), str)
    )


def codex_first_message(path):
    """(session id, first user message) of a worker's Codex rollout, or None.

    The first line gives the session. A subagent's file is not the worker's.
    """
    with open(path, encoding="utf-8", errors="replace") as file:
        try:
            meta = json.loads(file.readline())["payload"]
        except (ValueError, KeyError, TypeError):
            return None
        if not isinstance(meta, dict) or meta.get("source") != "cli":
            return None
        for line in file:
            try:
                text = user_text(json.loads(line))
            except ValueError:
                continue
            if text is not None:
                return meta.get("id"), text
    return None


def find_sessions(tool, terminal, head):
    """The session ids that a resume of a finished worker can open.

    Claude and Grok started with the id in the `session` label. Codex
    chose its own id, and the old process is gone. So herd.py looks for each
    session file whose first user message holds the attempt's task line head:
    only that worker's first message has it. Another session, such as the
    coordinator's, can mention the paths, but not in its first user message.
    """
    if tool in SESSION_START_ARGS:
        found = terminal["labels"].get("session")
        return [found] if isinstance(found, str) and SESSION_ID.fullmatch(found) else []
    created = terminal.get("created_ms")
    since = created / 1000 if isinstance(created, int) else 0
    found = set()
    for path in (Path.home() / ".codex/sessions").glob("**/rollout-*.jsonl"):
        try:
            first = codex_first_message(path) if path.stat().st_mtime >= since else None
        except OSError:
            continue
        if first and head in first[1]:
            session = first[0]
            if isinstance(session, str) and SESSION_ID.fullmatch(session):
                found.add(session)
    return sorted(found)


def resume_session(tool, terminal, head, claim):
    """The one session of the attempt. Without exactly one, the resume is lost."""
    sessions = find_sessions(tool, terminal, head)
    if len(sessions) == 1:
        return sessions[0]
    claim.write_text("lost", encoding="utf-8")
    found = f"{len(sessions)} sessions" if sessions else "no session id"
    fail(
        f"the session of {task_name(terminal)} attempt {attempt_of(terminal)} is"
        f" lost: herd.py found {found}",
        f"Tell the user that the session is lost. {new_attempt_step()}",
        code="lost",
        sessions=sessions,
    )


def record_resume(logs, name, attempt, round_number):
    record_message(logs, name, attempt, round_number)
    # The new terminal starts at turn 0 in this round.
    record_turn(logs, name, attempt, round_number, 0)


def remove_replaced(terminal):
    """Remove the finished terminal that a resume replaced, so that a stop by
    name cannot reach both. Return whether it is gone.

    It is not a failed start: the attempt goes on in the new terminal.
    """
    try:
        return hc("rm", terminal["address"], "--json").returncode == 0
    except (OSError, ValueError):
        return False


@terminal_lock()
def resume(args):
    """Open the session of a finished worker again in a new terminal and round.

    Each attempt has one resume, which a file claims before hc starts anything.
    """
    text = message_text(args)
    folder = run_folder(args.run)
    logs = folder / "logs"
    old = resume_target(folder, args.name)
    labels = old["labels"]
    tool, role = labels.get("tool"), labels.get("role")
    _, _, command, body = read_template(f"{tool}-{role}")
    cwd = labels.get("cwd") or old.get("cwd")
    if not isinstance(cwd, str) or not Path(cwd).is_dir():
        fail(f"the folder of {args.name} is unknown or gone: {cwd}", new_attempt_step())
    address = coordinator()
    info = coordinator_terminal(address)
    depth = child_depth(info)
    mode = report_mode(info)
    check_limit(info, depth, workbench_children(address))
    attempt, round_number = current_round(logs, old)
    # The new terminal keeps the attempt, and so the attempt's owned paths.
    owns = read_owns(logs, args.name, attempt)
    unguarded = check_owns(owns, info, depth) if owns else []
    check_core_account(tool)

    brief = logs / f"{args.name}.brief.md"
    head = task_head(brief, report_path(logs, args.name, attempt, 1))
    new_round = round_number + 1
    report = report_path(logs, args.name, attempt, new_round)
    model, effort = known_model(tool, labels.get("model")), labels.get("effort")
    settings = settings_part(
        depth, model or DEFAULT_SETTING, effort or DEFAULT_SETTING, owns
    )
    task = task_line(brief, report, address, mode, settings)
    claim = claim_resume(logs, args.name, attempt, old["address"])
    message = None

    def release():
        """Free the resume, as no terminal started."""
        if message:
            message.unlink(missing_ok=True)
        claim.unlink(missing_ok=True)

    try:
        session = resume_session(tool, old, head, claim)
        number, message = write_message(logs, args.name, text)
        notice = message_notice(number, message, report)
        carried = [f"{key}={labels[key]}" for key in RESUME_LABELS if key in labels]
        options = ["--name", hc_name(folder, args.name), "--cwd", cwd]
        if mode == "quiet":
            options.insert(0, "--no-notify")
        for label in [*carried, f"depth={depth}", f"session={session}"]:
            options += ["--label", label]
        argv = worker_argv(
            tool,
            resume_command(tool, command),
            model,
            effort,
            worker_rules(body, depth, mode, task),
            resume_message(tool, notice, mode),
            [*fill(RESUME_ARGS[tool], session), *SUBAGENT_ARGS.get(tool, ())],
        )
    except (OSError, ValueError):
        release()
        raise

    record = partial(record_resume, logs, args.name, attempt, new_round)
    started = deliver(
        "run", ["--bg", "--json", *options, "--", *argv], record, lambda _: release()
    )
    record_after_hc(
        partial(claim.write_text, f"resumed from {old['address']}", encoding="utf-8")
    )
    result = outcome(
        f"{wait_step(info, shlex.quote(str(folder)))} Report: {report}.{unguarded_step(unguarded)}",
        "applied",
        name=args.name,
        terminal=started["address"],
        tool=tool,
        session=session,
        attempt=attempt,
        round=new_round,
        message=str(message),
        report=str(report),
        old_terminal_removed=remove_replaced(old),
        **guard_fields(owns, unguarded),
    )
    return result, 0


def holds(folder, run):
    """Whether the folder is the run folder or holds it."""
    return isinstance(run, str) and os.path.isabs(run) and inside(run, folder)


@terminal_lock()
def clean(args):
    """Delete a scratch run folder only when no live worker uses it, and
    remove the finished terminals of its runs from hc.

    The snapshot under the lock decides: a terminal that is not finished
    blocks the cleanup, and then nothing is removed. A finished terminal that
    hc does not remove cannot make the run live, so the folder is still
    deleted, and the result gives each terminal with `removed` and the error.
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
        or not RUN_NAME.fullmatch(given.name)
    ):
        blocked.append(
            f"expected the original scratch herd-<slug> path under /tmp/agents: {given}"
        )
    if not has_ledger(folder):
        blocked.append("the run must have its own logs/run.md ledger")
    # hc ls gives no labels, and its label filter matches only the exact path.
    of_run = [t for t in events_snapshot() if holds(folder, t["labels"].get("herd"))]
    blocked += [
        f"{t['address']} has not confirmed it finished the run"
        for t in of_run
        if t["state"] != "finished"
    ]
    result = {"run": folder.name, "folder": str(folder), "removed": not blocked}
    if blocked:
        next_step = (
            "Do not delete the folder by hand. Clear each blocker, then run"
            " herd.py clean again."
        )
        return outcome(next_step, "none", **result, terminals=[], blockers=blocked), 1
    # Each one is finished, of any coordinator: its briefs and reports go with the folder.
    terminals = [stop_one(t) for t in of_run]
    shutil.rmtree(folder)
    next_step = "Report the result of each worker."
    if any(not row["removed"] for row in terminals):
        next_step += (
            " hc did not remove each terminal with `removed: false`. It is"
            " finished, and hc removes it itself in 24 hours: do not run clean again."
        )
    return outcome(next_step, "applied", **result, terminals=terminals), 0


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
    start_cmd.add_argument(
        "--context-file", help="add this text between the role text and the task"
    )
    start_cmd.add_argument(
        "--dry-run", action="store_true", help="print the launch, start nothing"
    )
    start_cmd.add_argument(
        "--handoff",
        action="store_true",
        help="give the worker to the user; only when the user asks",
    )
    start_cmd.add_argument(
        "--owns",
        action="append",
        metavar="PATH",
        help="a file or folder that the worker owns; refuse a path that a live worker owns",
    )
    start_cmd.set_defaults(run_command=start)
    slots_cmd = commands.add_parser("slots")
    slots_cmd.set_defaults(run_command=slots)
    runs_cmd = commands.add_parser("runs")
    runs_cmd.set_defaults(run_command=runs)
    status_cmd = commands.add_parser("status")
    status_cmd.add_argument(
        "--full", action="store_true", help="print every field of a row"
    )
    status_cmd.set_defaults(run_command=status)
    send_cmd = commands.add_parser("send")
    send_cmd.add_argument("name")
    send_cmd.add_argument("text", nargs="?")
    send_cmd.add_argument("--text-file", help="read the message from this file")
    send_cmd.add_argument(
        "--interrupt", action="store_true", help="first stop a working turn, once"
    )
    send_cmd.set_defaults(run_command=send)
    ack_cmd = commands.add_parser("ack")
    ack_cmd.add_argument("name")
    ack_cmd.set_defaults(run_command=ack)
    keep_cmd = commands.add_parser("keep")
    keep_cmd.add_argument("name")
    keep_cmd.set_defaults(run_command=keep_worker)
    resume_cmd = commands.add_parser("resume")
    resume_cmd.add_argument("name")
    resume_cmd.add_argument("text", nargs="?")
    resume_cmd.add_argument("--text-file", help="read the message from this file")
    resume_cmd.set_defaults(run_command=resume)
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
    for command in (
        start_cmd,
        status_cmd,
        send_cmd,
        ack_cmd,
        keep_cmd,
        resume_cmd,
        wait_cmd,
        stop_cmd,
        clean_cmd,
    ):
        command.add_argument("--run", required=True, help="the run folder")
    # Only these can fail after they changed a part of the run.
    for command in (stop_cmd, clean_cmd):
        command.set_defaults(error_effects="unknown")
    args = parser.parse_args()
    # A wait can take long, so do not leave the lines there until its end.
    clean_prompts = not getattr(args, "dry_run", False)
    if clean_prompts:
        clean_histories(1)
    try:
        result, code = args.run_command(args)
    except SnapshotError as error:
        # Also stop and clean read each snapshot before they change anything.
        fail(str(error), BAD_RECORD, "none")
    except (OSError, ValueError) as error:
        effects = getattr(args, "error_effects", "none")
        uncertain = effects == "unknown" or isinstance(error, HcTimeout)
        fail(str(error), UNCERTAIN if uncertain else FIX_AND_RETRY, effects)
    finally:
        if clean_prompts:
            clean_histories(HISTORY_LOCK_TRIES)
    print(json.dumps(result))
    return code


if __name__ == "__main__":
    sys.exit(main())

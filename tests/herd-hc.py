"""Check on the real hc that it gives the JSON that herd.py reads, also after a restart.

Runs only in a scratch hc core: its own HC_SESSION and XDG folders below a
`scratch hc-contract` folder. The check starts that core, proves that it is
not the user's core before it starts a terminal, restarts it, stops it and
deletes the folder, also after a failure. It never sends the user's core a
request. Without the proof, it stops with `Blocked`, and it stops the scratch
core with a signal, not with an hc request.

`--self-test` checks the stop itself with a fake `ps`, `lsof`, `hc` and
`os.kill`: it starts no core, reads no process and sends no signal.
"""

import base64
import importlib.util
import json
import os
import shutil
import signal
import stat
import subprocess as sp
import sys
import tempfile
import threading
import time
from contextlib import ExitStack, redirect_stderr, redirect_stdout
from io import StringIO
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

REPO = Path(__file__).resolve().parent.parent
SCRIPT = REPO / "skills/my-skills/workbench/scripts/herd.py"
# install.sh copies the whole skill folder, so an import must leave no bytecode in it.
sys.dont_write_bytecode = True
HC_SECONDS = 30
# The exit code and error kind of a call that the core's restart cut.
CUT_CODE = 5
CUT_KIND = "unavailable"
# How `ps` shows a core process of hc 0.1.23.
CORE_PROGRAMS = ("hc", "herdr-core")
CORE_FLAG = "--hc-launchd"
NULL = type(None)
# The full record of a terminal, in `hc get`, `hc label`, `hc kill` and the
# snapshot of `hc events`. hc 0.1.23 always gives these fields.
RECORD_FIELDS = {
    "address": str,
    "labels": dict,
    "argv": list,
    "cwd": str,
    "state": str,
    "created_ms": int,
    "screen": str,
    "cols": int,
    "rows": int,
    "turn": int,
    "die_with_parent": bool,
    "name": (str, NULL),
    "parent": (str, NULL),
    "exit_code": (int, NULL),
    "signal": (int, NULL),
    "reason": (str, NULL),
    "finished_ms": (int, NULL),
    "status_ms": (int, NULL),
    "pid": (int, NULL),
    "status": (dict, NULL),
}
# What a restart must keep of a live terminal.
KEPT_FIELDS = (
    "address",
    "name",
    "labels",
    "parent",
    "turn",
    "state",
    "die_with_parent",
    "created_ms",
    "pid",
)
# A program reports its status with this OSC sequence, in which `msg` is Base64.
STATUS_REPORT = "\033]7501;{}\007"
WAIT_FIELDS = (
    "terminal",
    "ended",
    "reason",
    "status",
    "turn",
    "exit_code",
    "signal",
    "children",
)


class Blocked(Exception):
    """The scratch core is not proven separate from the user's core."""


def check(name, passed, detail=""):
    if not passed:
        raise AssertionError(f"{name}: {str(detail)[:600]}")


def load_herd():
    spec = importlib.util.spec_from_file_location("herd", SCRIPT)
    herd = importlib.util.module_from_spec(spec)
    sys.dont_write_bytecode = True
    spec.loader.exec_module(herd)
    return herd


def user_cores():
    """The core ids and sockets below the user's state folder, read from files only."""
    state = Path(os.environ.get("XDG_STATE_HOME") or Path.home() / ".local/state")
    ids, sockets = set(), set()
    for session in (state / "herdr-core").glob("*"):
        try:
            ids.add(
                json.loads((session / "core.json").read_text(encoding="utf-8"))["id"]
            )
        except (OSError, ValueError, KeyError):
            pass
        try:
            sockets.add((session / "core.lock").read_text(encoding="utf-8").strip())
        except OSError:
            pass
    for variable in ("HC_TERMINAL_SOCKET", "HC_SOCKET"):
        if os.environ.get(variable):
            sockets.add(os.environ[variable])
    return ids, sockets


class Core:
    """A scratch hc core. Each hc call gets only its session and folders."""

    def __init__(self, root):
        self.root = root
        self.session = f"wbhc-{os.getpid()}"
        # hc reads no HC_ variable of the caller: its socket, scope and terminal
        # belong to the user's core.
        self.env = {k: v for k, v in os.environ.items() if not k.startswith("HC_")}
        self.env["HC_SESSION"] = self.session
        for variable, name in (
            ("XDG_STATE_HOME", "state"),
            ("XDG_RUNTIME_DIR", "run"),
            ("XDG_CONFIG_HOME", "config"),
            ("XDG_DATA_HOME", "data"),
            ("XDG_CACHE_HOME", "cache"),
        ):
            folder = root / name
            folder.mkdir(mode=0o700)
            self.env[variable] = str(folder)
        self.files = root / "state/herdr-core" / self.session
        self.proven = False
        # A scratch core can be left only when a stop could not end or rule out one.
        self.left = False

    def popen(self, *args):
        return sp.Popen(
            ["hc", *args],
            env=self.env,
            cwd=self.root,
            stdout=sp.PIPE,
            stderr=sp.PIPE,
            text=True,
        )

    def run(self, *args):
        return sp.run(
            ["hc", *args],
            env=self.env,
            cwd=self.root,
            check=False,
            capture_output=True,
            text=True,
            timeout=HC_SECONDS,
        )

    def json(self, *args):
        done = self.run(*args)
        check(f"hc {' '.join(args)}", done.returncode == 0, done.stderr or done.stdout)
        return json.loads(done.stdout)

    def refused(self, *args):
        """The exit code and the error of a call that hc must refuse."""
        done = self.run(*args)
        check(f"hc {' '.join(args)} is refused", done.returncode != 0, done.stdout)
        return done.returncode, json.loads(done.stderr)["error"]

    def prove_separate(self):
        """Start the scratch core and prove that hc talks to it, not to the user's core.

        `hc server status` starts the core of its session. The answer must
        carry the id that the new core wrote into the scratch folder, on a
        socket in that folder, and neither can belong to a core of the user.
        """
        user_ids, user_sockets = user_cores()
        before = sorted(str(path) for path in self.root.rglob("*") if not path.is_dir())
        if before:
            raise Blocked(f"the scratch folder is not empty: {before}")
        done = self.run("server", "status", "--json")
        try:
            status = json.loads(done.stdout)
            core_id = status["core"]["id"]
            written = json.loads(
                (self.files / "core.json").read_text(encoding="utf-8")
            )["id"]
            socket = Path(
                (self.files / "core.lock").read_text(encoding="utf-8").strip()
            )
            is_socket = stat.S_ISSOCK(socket.stat().st_mode)
        except (OSError, ValueError, KeyError, TypeError) as error:
            raise Blocked(
                f"no scratch core to read: {error!r}: {done.stderr or done.stdout[:600]}"
            ) from None
        proofs = {
            "hc answers with the id that the scratch core wrote": core_id == written,
            "the id is not a user core's": core_id not in user_ids,
            "the socket is in the scratch folder": self.root in socket.resolve().parents
            and is_socket,
            "the socket is not a user core's": str(socket) not in user_sockets,
            "the core has no terminals": (status.get("live"), status.get("finished"))
            == (0, 0),
        }
        failed = [name for name, passed in proofs.items() if not passed]
        if failed:
            raise Blocked(f"{failed}: status {status}, socket {socket}")
        self.proven = True
        return status

    def lock_holders(self):
        """The processes that hold open a core lock that was written in the scratch folder."""
        locks = [
            str(lock) for lock in (self.root / "state/herdr-core").glob("*/core.lock")
        ]
        if not locks:
            return []
        # lsof exits with 1 when no process holds a file.
        found = sp.run(
            ["lsof", "-t", "--", *locks],
            capture_output=True,
            text=True,
            check=False,
            timeout=HC_SECONDS,
        )
        if found.returncode not in (0, 1) or found.stderr:
            raise OSError(
                f"lsof could not check scratch core locks (exit {found.returncode}): {found.stderr.strip()}"
            )
        return sorted({int(pid) for pid in found.stdout.split()})

    def is_scratch_core(self, pid):
        """Whether the process is an hc core that runs in the scratch folder."""
        asked = {"capture_output": True, "text": True, "timeout": HC_SECONDS}
        argv = sp.run(
            ["ps", "-o", "command=", "-p", str(pid)], check=False, **asked
        ).stdout.split()
        opened = sp.run(
            ["lsof", "-a", "-p", str(pid), "-d", "cwd", "-Fn"], check=False, **asked
        ).stdout.splitlines()
        folders = [Path(line[1:]).resolve() for line in opened if line.startswith("n")]
        is_core = (
            bool(argv) and Path(argv[0]).name in CORE_PROGRAMS and CORE_FLAG in argv
        )
        return (
            is_core
            and len(folders) == 1
            and (folders[0] == self.root or self.root in folders[0].parents)
        )

    def signal_stop(self):
        """Stop each core that runs in the scratch folder with a signal, with no hc request.

        Only a process that holds a lock of the scratch folder, is an hc core
        and runs in the scratch folder gets the signal.
        """
        failures = []
        for pid in self.lock_holders():
            if not self.is_scratch_core(pid):
                # A core that ended since the list is no failure.
                if pid in self.lock_holders():
                    failures.append(
                        f"process {pid} holds a scratch core lock but is not proven to be the scratch core: not signalled"
                    )
                continue
            try:
                os.kill(pid, signal.SIGTERM)
            except ProcessLookupError:
                continue
            if not ended(pid):
                failures.append(f"scratch core process {pid} still runs after SIGTERM")
        return failures

    def stop(self):
        """Stop the scratch core and return what failed.

        Without the proof, an hc request could reach the user's core, so only
        a signal stops the core. A signal also follows a failed `hc server stop`.
        """
        failures = []
        try:
            if self.proven:
                done = self.run("server", "stop", "--json")
                if done.returncode != 0:
                    failures.append(
                        f"hc server stop failed with exit {done.returncode}: {(done.stderr or done.stdout).strip()}"
                    )
            failures += self.signal_stop()
            self.left = bool(self.lock_holders())
        except (OSError, sp.SubprocessError) as error:
            failures.append(f"the stop failed: {error!r}")
            self.left = True
        return "; ".join(failures)


def ended(pid):
    """Whether the process ends within the time limit."""
    deadline = time.monotonic() + HC_SECONDS
    while time.monotonic() < deadline:
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            return True
        time.sleep(0.1)
    return False


def check_record(herd, terminal, source):
    for field, kinds in RECORD_FIELDS.items():
        check(
            f"{source} gives `{field}`",
            isinstance(terminal.get(field, ...), kinds),
            terminal,
        )
    status, labels = terminal["status"], terminal["labels"]
    check(
        f"{source} gives a status with a state",
        status is None or isinstance(status.get("state"), str),
        status,
    )
    check(
        f"{source} gives labels as strings",
        all(isinstance(v, str) for v in labels.values()),
        labels,
    )
    # The same check that herd.py runs before it uses a terminal.
    herd.check_fields(terminal, herd.SNAPSHOT_FIELDS, source)
    herd.check_fields(terminal, herd.GET_FIELDS, source)


def first_line(stream):
    """The first line of an `hc events` stream, with a time limit."""
    lines = []
    reader = threading.Thread(
        target=lambda: lines.append(stream.stdout.readline()), daemon=True
    )
    reader.start()
    reader.join(HC_SECONDS)
    check(
        f"hc events gives its first line within {HC_SECONDS} seconds",
        lines and lines[0],
        lines,
    )
    return lines[0]


def end(*processes):
    for process in processes:
        process.kill()
        process.communicate()


def snapshot(core, *filters):
    """The first line of `hc events`, as herd.py reads it."""
    stream = core.popen("events", "--json", *filters)
    try:
        return json.loads(first_line(stream))
    finally:
        end(stream)


def kept(record):
    return {field: record[field] for field in KEPT_FIELDS}


def test_records(core, herd, label):
    """run, get, events, label, ls, wait, send and exec give what herd.py reads."""
    options = ("--bg", "--json", "--label", label)
    live = core.json(
        "run",
        *options,
        "--no-parent",
        "--name",
        "live",
        "--label",
        "k=v",
        "--",
        "sleep",
        "600",
    )
    check(
        "hc run gives the address and the state",
        isinstance(live.get("address"), str) and live.get("state") == "live",
        live,
    )
    kid = core.json(
        "run",
        *options,
        "--parent",
        live["address"],
        "--name",
        "kid",
        "--",
        "sleep",
        "600",
    )
    check("hc run gives the parent", kid.get("parent") == live["address"], kid)
    done = core.json("run", *options, "--no-parent", "--name", "done", "--", "true")

    ended = core.json("wait", done["address"], "--json", "--timeout", "20")
    check(
        "hc wait gives its fields", all(field in ended for field in WAIT_FIELDS), ended
    )
    check(
        "hc wait gives the exit",
        (ended["terminal"], ended["ended"], ended["reason"], ended["exit_code"])
        == (done["address"], True, "exit", 0)
        and isinstance(ended["turn"], int)
        and isinstance(ended["children"], list),
        ended,
    )
    waited = core.json(
        "wait", live["address"], "--children", "any", "--json", "--timeout", "1"
    )
    check(
        "hc wait gives a timeout",
        (waited.get("ended"), waited.get("reason")) == (False, "timeout"),
        waited,
    )

    got = core.json("get", live["address"], "--json")
    check_record(herd, got, "hc get")
    check(
        "hc get gives the labels and no parent",
        got["labels"] == {"k": "v", **dict([label.split("=")])}
        and got["parent"] is None
        and not got["die_with_parent"],
        got,
    )
    child = core.json("get", kid["address"], "--json")
    check(
        "a child ends with its parent",
        child["parent"] == live["address"] and child["die_with_parent"],
        child,
    )

    labelled = core.json("label", live["address"], "extra=1", "--json")
    check_record(herd, labelled, "hc label")
    check(
        "hc label adds the label",
        labelled["labels"].get("extra") == "1" and labelled["labels"].get("k") == "v",
        labelled,
    )

    events = snapshot(core, "--label", label)
    check(
        "hc events starts with a snapshot",
        isinstance(events.get("terminals"), list)
        and isinstance(events.get("seq"), int),
        events,
    )
    for terminal in events["terminals"]:
        check_record(herd, terminal, "the hc events snapshot")
    states = {
        t["address"]: (t["state"], t["exit_code"], t["reason"])
        for t in events["terminals"]
    }
    expected = {
        live["address"]: ("live", None, None),
        kid["address"]: ("live", None, None),
        done["address"]: ("finished", 0, "exited"),
    }
    check(
        "the snapshot has the live and the finished terminals",
        states == expected,
        states,
    )

    listed = core.json("ls", "--all", "--json")["terminals"]
    check(
        "hc ls --all gives short rows",
        {t["address"]: t["state"] for t in listed}
        == {a: s[0] for a, s in expected.items()},
        listed,
    )

    sent = core.json("send", "--json", "--", live["address"], "hello")
    check(
        "hc send gives its fields",
        all(field in sent for field in ("status", "turn", "started")),
        sent,
    )
    found = core.json("exec", "--json", "--", "printenv", "WORKBENCH_HC_CONTRACT_UNSET")
    check("hc exec gives the exit code", found.get("code") == 1, found)
    return live["address"], kid["address"], done["address"]


def reporter(core, label, *reports):
    """The record of a live program that sent these status reports, when it shows the last one."""
    text = "".join(STATUS_REPORT.format(report) for report in reports)
    options = ("--bg", "--json", "--no-parent", "--label", label)
    address = core.json(
        "run", *options, "--", "sh", "-c", 'printf %s "$1"; exec sleep 600', "sh", text
    )["address"]
    last = reports[-1].partition(":")[0].removeprefix("state=")
    deadline = time.monotonic() + HC_SECONDS
    while time.monotonic() < deadline:
        (record,) = snapshot(core, "--terminal", address)["terminals"]
        if (record["status"] or {}).get("state") == last:
            return record
        time.sleep(0.1)
    raise AssertionError(f"hc shows no status {last}: {record}")


def test_status_message(core, herd, label):
    """The snapshot gives a status with and without the message of the program, as herd.py reads it."""
    message = "API error: overloaded"
    encoded = base64.b64encode(message.encode()).decode()
    failed = reporter(
        core, label, "state=working:app=probe", f"state=error:app=probe:msg={encoded}"
    )
    silent = reporter(core, label, "state=working:app=probe")
    for record in (failed, silent):
        check_record(herd, record, "the hc events snapshot")
    check(
        "a status gives the message of the program",
        failed["status"].get("msg") == message,
        failed,
    )
    check("herd.py reads that message", herd.status_message(failed) == message, failed)
    check(
        "an error after work ends a turn",
        failed["turn"] == 1 and herd.turn_ended(failed),
        failed,
    )
    check(
        "a status without a message is valid",
        herd.status_message(silent) is None and not herd.turn_ended(silent),
        silent,
    )
    for record in (failed, silent):
        core.json("kill", record["address"], "--json")
        core.json("rm", record["address"], "--json")


def test_restart(core, live, kid, done):
    """A restart keeps live terminals and finished ones, and cuts the calls in flight."""
    before = {
        address: kept(core.json("get", address, "--json")) for address in (live, kid)
    }
    old = core.json("server", "status", "--json")
    waiting = core.popen("wait", live, "--json", "--timeout", "120")
    stream = core.popen("events", "--json")
    try:
        first_line(stream)
        core.json("server", "restart", "--json")
        new = core.json("server", "status", "--json")
        check(
            "the restart gave a new core process with the same id",
            new["pid"] != old["pid"] and new["core"]["id"] == old["core"]["id"],
            (old, new),
        )
        _, cut = waiting.communicate(timeout=HC_SECONDS)
        kind = json.loads(cut)["error"]["kind"]
        check(
            "the restart cuts a running hc wait",
            (waiting.returncode, kind) == (CUT_CODE, CUT_KIND),
            cut,
        )
        stream.communicate(timeout=HC_SECONDS)
        check(
            "the restart closes an hc events stream",
            stream.returncode == 0,
            stream.returncode,
        )
    finally:
        end(waiting, stream)

    after = {
        address: kept(core.json("get", address, "--json")) for address in (live, kid)
    }
    check(
        "live terminals keep address, name, labels, parent, turn and program",
        after == before,
        (before, after),
    )
    for address in (live, kid):
        pid = before[address]["pid"]
        os.kill(pid, 0)  # Fails when the program did not survive.
    rows = {t["address"]: t for t in core.json("ls", "--all", "--json")["terminals"]}
    row = rows.get(done, {})
    check(
        "the finished terminal is still listed",
        (row.get("state"), row.get("exit_code"), row.get("reason"))
        == ("finished", 0, "exited"),
        rows,
    )
    return f"hc wait cut with exit {waiting.returncode} {kind}, events stream closed with exit 0"


def test_end(core, herd, live, kid, done):
    """kill and rm give what herd.py stop and clean read."""
    code, error = core.refused("rm", live, "--json")
    check(
        "hc rm refuses a live terminal",
        error.get("kind") == "live" and "message" in error,
        (code, error),
    )
    killed = core.json("kill", kid, "--json")
    check_record(herd, killed, "hc kill")
    check(
        "hc kill finishes the terminal",
        (killed["state"], killed["reason"]) == ("finished", herd.OWN_STOP),
        killed,
    )
    for address in (kid, done):
        removed = core.json("rm", address, "--json")
        check("hc rm gives the address", removed == {"removed": address}, removed)
    left = [t["address"] for t in core.json("ls", "--all", "--json")["terminals"]]
    check("only the live terminal is left", left == [live], left)


def main():
    herd = load_herd()
    made = sp.run(
        ["scratch", "hc-contract"],
        capture_output=True,
        text=True,
        check=True,
        timeout=HC_SECONDS,
    )
    root = Path(made.stdout.strip()).resolve()
    # A stop of this check must still stop the core and delete the folder.
    for number in (signal.SIGTERM, signal.SIGHUP):
        signal.signal(number, lambda number, _: sys.exit(f"stopped by signal {number}"))
    core = Core(root)
    blocked = None
    try:
        status = core.prove_separate()
        version = status["version"]
        addresses = test_records(core, herd, f"wbhc={core.session}")
        test_status_message(core, herd, f"wbhc-status={core.session}")
        restart = test_restart(core, *addresses)
        test_end(core, herd, *addresses)
        check(
            f"herd.py names the hc that this check passed on: set HC_TESTED to {version!r} in {SCRIPT}",
            herd.HC_TESTED == version,
            herd.HC_TESTED,
        )
    except Blocked as error:
        blocked = (
            "Blocked: the scratch hc core is not proven separate, so no terminal started"
            f" and no hc request went to stop the core that answered: {error}"
        )
    finally:
        failure = core.stop()
        if failure:
            print(f"herd-hc: scratch core {core.session}: {failure}", file=sys.stderr)
        if core.left:
            print(
                f"herd-hc: a process may still hold {root}: folder kept",
                file=sys.stderr,
            )
        else:
            shutil.rmtree(root, ignore_errors=True)
    if blocked or failure:
        sys.exit(
            blocked
            or f"herd-hc: failed: the scratch core {core.session} did not stop cleanly"
        )
    print(
        f"herd-hc: all checks passed on hc {version} in the scratch core {core.session}"
        f" ({status['core']['id'][:8]}): fields and restart ({restart})"
    )


class Fakes:
    """Stand-ins for `scratch`, `ps`, `lsof`, `hc` and `os.kill`, so that a self-test reaches no real process."""

    def __init__(self, root, holders=None, stop_code=0):
        self.root = root
        # Each process that holds the scratch core lock: its `ps` command and its folder.
        self.holders = dict(holders or {})
        self.stop_code = stop_code
        self.signals = []
        self.hc_calls = []

    def run(self, argv, **_):
        program, *args = argv
        if program == "hc":
            self.hc_calls.append(args)
            return sp.CompletedProcess(
                argv,
                self.stop_code,
                "",
                "the fake hc refused" if self.stop_code else "",
            )
        if program == "scratch":
            out = f"{self.root}\n"
        elif program == "lsof" and args[0] == "-t":
            out = "".join(f"{pid}\n" for pid in self.holders)
        elif program == "lsof":
            pid = int(args[args.index("-p") + 1])
            out = (
                f"p{pid}\nfcwd\nn{self.holders[pid][1]}\n"
                if pid in self.holders
                else ""
            )
        elif program == "ps":
            out = self.holders.get(int(args[-1]), ("",))[0]
        else:
            raise AssertionError(f"the self-test ran an unexpected command: {argv}")
        return sp.CompletedProcess(argv, 0, out, "")

    def kill(self, pid, number):
        if pid not in self.holders:
            raise ProcessLookupError(pid)
        if number:
            self.signals.append((pid, number))
            del self.holders[pid]

    def patched(self):
        stack = ExitStack()
        stack.enter_context(mock.patch.object(sp, "run", self.run))
        stack.enter_context(mock.patch.object(os, "kill", self.kill))
        return stack


def unproven_stop(folder, holders):
    """Stop a core that never got its proof, as after a Blocked exit, with these lock holders."""
    root = folder / "scratch"
    root.mkdir(parents=True)
    core = Core(root)
    core.files.mkdir(parents=True)
    (core.files / "core.lock").touch()
    fakes = Fakes(
        root, {pid: (command, where(root)) for pid, (command, where) in holders.items()}
    )
    with fakes.patched():
        failure = core.stop()
    check(
        "a stop without the proof sends no hc request",
        fakes.hc_calls == [],
        fakes.hc_calls,
    )
    return core, fakes, failure


def self_test_unproven_holder(folder):
    """A lock holder that is not proven to be the scratch core gets no signal and is reported by its pid."""
    core_command = f"/opt/homebrew/bin/hc {CORE_FLAG}"
    holders = {
        # A core that runs outside the scratch folder, as the user's core does.
        4000001: (core_command, lambda root: root.parent / "elsewhere"),
        # A process in the scratch folder that is no hc core.
        4000002: ("sleep 600", lambda root: root),
        # A program with the name of a core, without the flag of a core.
        4000003: ("hc events --json", lambda root: root),
    }
    core, fakes, failure = unproven_stop(folder, holders)
    check("an unproven lock holder gets no signal", fakes.signals == [], fakes.signals)
    for pid in holders:
        check(
            f"the unproven lock holder {pid} is reported",
            f"process {pid} holds a scratch core lock" in failure,
            failure,
        )
    check(
        "the report says that no signal went",
        failure.count("not signalled") == len(holders),
        failure,
    )
    check("the scratch folder is kept for its lock holders", core.left, failure)


def self_test_scratch_core_signalled(folder):
    """An hc core that runs in the scratch folder gets SIGTERM, and only that."""
    holders = {
        4000004: (f"/opt/homebrew/bin/hc {CORE_FLAG}", lambda root: root),
        4000005: (f"herdr-core {CORE_FLAG} --foreground", lambda root: root / "state"),
    }
    core, fakes, failure = unproven_stop(folder, holders)
    check(
        "each proven scratch core gets SIGTERM",
        fakes.signals == [(pid, signal.SIGTERM) for pid in holders],
        fakes.signals,
    )
    check(
        "a stopped scratch core is no failure",
        (failure, core.left) == ("", False),
        (failure, core.left),
    )


def main_exit(folder, stop_code):
    """The exit status and the output of main() on a proven scratch core whose `hc server stop` exits with the code."""
    root = folder / "scratch"
    root.mkdir(parents=True)
    fakes = Fakes(root, stop_code=stop_code)
    status = {"version": "0.0.0", "core": {"id": "self-test"}}

    def proven(core):
        core.proven = True
        return status

    this = sys.modules[__name__]
    out, err = StringIO(), StringIO()
    code = 0
    with fakes.patched(), ExitStack() as stack:
        for target, name, fake in (
            (this, "load_herd", lambda: SimpleNamespace(HC_TESTED=status["version"])),
            (Core, "prove_separate", proven),
            (this, "test_records", lambda *_: ("live", "kid", "done")),
            (this, "test_status_message", lambda *_: None),
            (this, "test_restart", lambda *_: "no restart"),
            (this, "test_end", lambda *_: None),
            (signal, "signal", lambda *_: None),
        ):
            stack.enter_context(mock.patch.object(target, name, fake))
        stack.enter_context(redirect_stdout(out))
        stack.enter_context(redirect_stderr(err))
        try:
            main()
        except SystemExit as error:
            # Python exits with 1 on a message, and prints it to stderr.
            code = error.code if isinstance(error.code, (int, NULL)) else 1
            err.write(str(error.code))
    check(
        "main stops a proven core with one hc request",
        fakes.hc_calls == [["server", "stop", "--json"]],
        fakes.hc_calls,
    )
    return code or 0, out.getvalue(), err.getvalue()


def self_test_failed_stop(folder):
    """A failed `hc server stop` makes the run exit with 1 and print no pass line."""
    code, out, err = main_exit(folder / "stopped", 0)
    check(
        "a clean stop passes",
        code == 0 and "all checks passed" in out and not err,
        (code, out, err),
    )
    code, out, err = main_exit(folder / "refused", 3)
    check("a failed hc server stop exits with 1", code == 1, (code, out, err))
    check("a failed hc server stop prints no pass line", out == "", out)
    check(
        "a failed hc server stop is reported",
        "hc server stop failed with exit 3" in err and "did not stop cleanly" in err,
        err,
    )


def self_test_lock_failure(folder):
    folder.mkdir()
    core = Core(folder)
    core.files.mkdir(parents=True)
    (core.files / "core.lock").touch()
    with mock.patch.object(
        sp,
        "run",
        return_value=sp.CompletedProcess(["lsof"], 2, "", "inspection failed"),
    ):
        failure = core.stop()
    check(
        "a failed lock check keeps the scratch folder",
        core.left and "lsof" in failure,
        failure,
    )


def self_test():
    tests = (
        self_test_unproven_holder,
        self_test_scratch_core_signalled,
        self_test_failed_stop,
        self_test_lock_failure,
    )
    with tempfile.TemporaryDirectory(prefix="herd-hc-self-test-") as made:
        for test in tests:
            test(Path(made).resolve() / test.__name__)
    print("herd-hc: all self-tests passed: no hc core started and no signal sent")


if __name__ == "__main__":
    if sys.argv[1:] == ["--self-test"]:
        self_test()
    elif sys.argv[1:]:
        sys.exit(f"usage: {Path(__file__).name} [--self-test]")
    else:
        main()

"""Read cached usage for workbench and Herdr, or refresh one provider without a model turn."""

import fcntl
import hashlib
import json
import os
import re
import signal
import stat
import subprocess as sp
import sys
import tempfile
import time
from contextlib import ExitStack, contextmanager
from datetime import datetime
from pathlib import Path

POOLS = {"codex": ("codex",), "agy": ("agy", "agy-3p"), "grok": ("grok",)}
# The labels of the two agy pools in workbench --list accounts.
POOL_LABELS = {"agy": "Gemini", "agy-3p": "Claude/GPT"}
# The picker and the Herdr status show only the tools that workbench starts.
PICKER = ("codex", "agy")
TIMEOUT = {"codex": 5, "agy": 15, "grok": 15}
# The account of agy and Grok comes from a second command, which never
# prints a credential.
LOGIN = {"agy": ["agy", "login", "--status"], "grok": ["grok", "whoami", "--format", "json"]}
USAGE = {"agy": ["agy", "usage", "--json"], "grok": ["grok", "usage", "--json"]}
MAX_EPOCH = 253402300799  # Last second of year 9999.
UNKNOWN = (None, None)
SIGNED_IN = re.compile(r"Signed in as (\S+)")


def window(used, reset):
    if type(used) not in (int, float) or not 0 <= used <= 100:
        return UNKNOWN
    if type(reset) is not int or not 0 < reset <= MAX_EPOCH:
        reset = None
    return round(used), reset


def request(server, number, method, params):
    message = {"method": method, "params": params}
    if number:
        message["id"] = number
    server.stdin.write(json.dumps(message).encode() + b"\n")
    server.stdin.flush()
    if not number:
        return
    for line in server.stdout:
        reply = json.loads(line)
        if isinstance(reply, dict) and reply.get("id") == number and "method" not in reply:
            result = reply.get("result")
            if isinstance(result, dict):
                return result
            break
    raise ValueError("missing response")


def text(value):
    """A printable string with a value, else None."""
    if not isinstance(value, str):
        return None
    return "".join(c if c.isprintable() else " " for c in value).strip() or None


def last_read(read):
    # The account is read last, so that a slow or broken reply keeps the usage.
    try:
        return read()
    except (OSError, ValueError, RecursionError):
        return None


def codex_usage(server):
    client = {"name": "workbench", "title": "workbench picker", "version": "0.1.0"}
    request(server, 1, "initialize", {"clientInfo": client})
    request(server, None, "initialized", {})
    data = request(server, 2, "account/rateLimits/read", {"excludeResetCreditDetails": True})
    rows = codex_limits(data)
    return rows, last_read(lambda: codex_account(request(server, 3, "account/read", {"refreshToken": False})))


def codex_account(data):
    if "account" not in data:
        return None
    account = data["account"]
    if account is None:
        return {"state": "out"}
    if not isinstance(account, dict):
        return None
    return {"state": "ok", "account": text(account.get("email")), "plan": text(account.get("planType"))}


def codex_limits(data):
    by_id = data.get("rateLimitsByLimitId")
    limits = by_id.get("codex") if isinstance(by_id, dict) else None
    if not isinstance(limits, dict):
        limits = data.get("rateLimits")
    if not isinstance(limits, dict) or limits.get("limitId") not in ("codex", None):
        return []
    # A weekly-only account can return the week in primary.
    windows = {}
    for entry in (limits.get("primary"), limits.get("secondary")):
        if isinstance(entry, dict) and entry.get("windowDurationMins") in (300, 10080):
            windows[entry["windowDurationMins"]] = window(
                entry.get("usedPercent"), entry.get("resetsAt")
            )
    return [windows.get(300, UNKNOWN) + windows.get(10080, UNKNOWN)]


def epoch(value):
    if isinstance(value, str):
        try:
            date = datetime.fromisoformat(value.replace("Z", "+00:00"))
            if date.tzinfo:
                return int(date.timestamp())
        except (ValueError, OverflowError, OSError):
            pass
    return None


def objects(items):
    if isinstance(items, list):
        for item in items:
            if isinstance(item, dict):
                yield item


def agy_usage(process):
    reply = json.load(process.stdout)
    if process.wait() or not isinstance(reply, dict) or reply.get("status") != "SUCCESS":
        return []
    command = reply.get("command")
    if not isinstance(command, dict) or command.get("name") != "usage":
        return []
    data = command.get("data")
    if not isinstance(data, dict):
        return []
    windows = {}
    for group in objects(data.get("groups")):
        for bucket in objects(group.get("buckets")):
            name, period = bucket.get("id"), bucket.get("window")
            remaining = bucket.get("remaining_fraction")
            if (
                period in ("5h", "weekly")
                and name in (f"gemini-{period}", f"3p-{period}")
                and type(remaining) in (int, float) and 0 <= remaining <= 1
            ):
                windows[name] = window((1 - remaining) * 100, epoch(bucket.get("reset_time")))
    return [
        windows.get(f"{pool}-5h", UNKNOWN) + windows.get(f"{pool}-weekly", UNKNOWN)
        for pool in ("gemini", "3p")
    ]


# Exit 0 prints "Signed in as <email> (<method>).", and exit 1 means signed out.
def agy_login(process):
    output = process.stdout.read().decode(errors="replace")
    code = process.wait()
    if code == 1:
        return {"state": "out"}
    if code:
        return None
    match = SIGNED_IN.search(output)
    return {"state": "ok", "account": text(match[1]) if match else None}


# Grok reports one limit with its period, which is weekly for a plan, and no 5-hour window.
def grok_usage(process):
    reply = json.load(process.stdout)
    if process.wait() or not isinstance(reply, dict) or reply.get("status") != "ok":
        return [], {}
    week = UNKNOWN
    if reply.get("period") == "weekly":
        week = window(reply.get("usedPercent"), epoch(reply.get("resetsAt")))
    return [UNKNOWN + week], {"plan": text(reply.get("plan"))}


def grok_login(process):
    reply = json.load(process.stdout)
    process.wait()
    if not isinstance(reply, dict) or type(reply.get("isAuthenticated")) is not bool:
        return None
    if not reply["isAuthenticated"]:
        return {"state": "out"}
    info = reply.get("userInfo")
    return {"state": "ok", "account": text(info.get("email")) if isinstance(info, dict) else None}


# The usage reader gives the rows and any account fields that the usage holds.
READERS = {"agy": (lambda process: (agy_usage(process), {}), agy_login), "grok": (grok_usage, grok_login)}


def timed_out(_signum, _frame):
    raise TimeoutError


@contextmanager
def spawned(command, folder, stdin=sp.DEVNULL):
    with sp.Popen(
        command, cwd=folder, stdin=stdin, stdout=sp.PIPE, stderr=sp.DEVNULL, start_new_session=True,
    ) as process:
        try:
            yield process
        finally:
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            except PermissionError:
                # On macOS the group can disappear just before the child
                # finishes exiting. Let Popen handle the child directly.
                process.kill()
            # A request to a child that already exited stays in the buffer.
            # Close it here, so that Popen keeps the result.
            if process.stdin:
                try:
                    process.stdin.close()
                except BrokenPipeError:
                    pass


# The usage rows of the provider and its account: a dict with its state, ok or
# out, and the account and plan when known, else None.
def fetch(provider, folder):
    # Defer cancellation during spawn until the child belongs to the cleanup block.
    running = cancelled = False

    def interrupt(_signum, _frame):
        nonlocal cancelled
        cancelled = True
        if running:
            raise KeyboardInterrupt

    for sig in (signal.SIGINT, signal.SIGHUP, signal.SIGTERM):
        signal.signal(sig, interrupt)
    codex = provider == "codex"
    with ExitStack() as stack:
        if codex:
            usage = stack.enter_context(spawned(["codex", "app-server"], folder, sp.PIPE))
        else:
            # Both commands run at once, within the time limit of the provider.
            usage = stack.enter_context(spawned(USAGE[provider], folder))
            login = stack.enter_context(spawned(LOGIN[provider], folder))
        try:
            running = True
            if cancelled:
                raise KeyboardInterrupt
            signal.alarm(TIMEOUT[provider])
            if codex:
                return codex_usage(usage)
            read_usage, read_login = READERS[provider]
            try:
                rows, extra = read_usage(usage)
            except ValueError:
                # A signed-out CLI can print an error in place of the usage.
                rows, extra = [], {}
            account = last_read(lambda: read_login(login))
            return rows, account and {**extra, **account}
        finally:
            running = False
            signal.alarm(0)


def cache_path(provider, codex_home=None):
    home = Path.home()
    cache = Path(os.environ.get("XDG_CACHE_HOME") or home / ".cache")
    if provider == "codex":
        home = Path(codex_home or os.environ.get("CODEX_HOME") or home / ".codex")
    key = hashlib.sha256(os.fsencode(home.absolute())).hexdigest()[:16]
    # The sibling workbench directory holds a stamp for every Claude profile name.
    return cache / "workbench-limits" / f"{provider}-{key}.json"


def open_cache(path, flags):
    # A stray link or pipe must not redirect a stamp write or stall the picker.
    fd = os.open(path, flags | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
    info = os.fstat(fd)
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
        os.close(fd)
        raise OSError("not a regular cache file")
    return fd


def save(path, rows):
    out = tempfile.NamedTemporaryFile("w", dir=path.parent, delete=False)
    try:
        with out:
            json.dump(rows, out)
        os.replace(out.name, path)
    finally:
        Path(out.name).unlink(missing_ok=True)


def clear(provider):
    path = cache_path(provider)
    previous = path.parent.with_name("cs-limits")
    migration = previous / ".workbench-limits"
    migrating = (
        not previous.is_symlink() and previous.is_dir()
        and not migration.is_symlink() and not os.path.lexists(migration / "complete")
    )
    clear_usage(path, previous if migrating else None)


def clear_usage(path, previous=None):
    if path.parent.is_symlink():
        raise OSError("refusing to clear a linked usage cache")
    if previous is not None:
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    if not path.parent.exists():
        return
    stamp = path.with_suffix(".attempt")
    # Wait for any probe of the old login to finish publishing both files.
    with open(stamp, "ab", opener=open_cache) as attempt:
        fcntl.flock(attempt, fcntl.LOCK_EX)
        path.unlink(missing_ok=True)
        path.with_suffix(".account").unlink(missing_ok=True)
        # An installer may still hold a different, staged attempt file.
        # Record the clear before releasing this name for publication.
        if previous is not None:
            directory = os.open(previous, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
            try:
                os.mkdir(path.with_suffix(".cleared").name, 0o700, dir_fd=directory)
            except FileExistsError:
                pass
            finally:
                os.close(directory)
        stamp.unlink(missing_ok=True)


def refresh(provider):
    os.umask(0o077)
    signal.signal(signal.SIGALRM, timed_out)
    path = cache_path(provider)
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path.with_suffix(".attempt"), "ab", opener=open_cache) as attempt:
        try:
            fcntl.flock(attempt, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            # This picker's redraw waits for the writer to publish or cancel.
            signal.alarm(TIMEOUT[provider] + 1)
            try:
                fcntl.flock(attempt, fcntl.LOCK_SH)
            finally:
                signal.alarm(0)
            return
        info = os.fstat(attempt.fileno())
        if info.st_size and 0 <= time.time() - info.st_mtime < 300:
            return
        try:
            rows, account = fetch(provider, path.parent)
        except (OSError, ValueError, RecursionError):
            rows, account = [], None
        # Throttle failed probes too, but let the next picker retry a cancelled one.
        attempt.truncate(0)
        attempt.write(b"1")
        if any(row[0] is not None or row[2] is not None for row in rows):
            save(path, rows)
        if account:
            save(path.with_suffix(".account"), account)


def read(provider, pools, codex_home=None, max_age=86400):
    with open(cache_path(provider, codex_home), "rb", opener=open_cache) as source:
        fetched = os.fstat(source.fileno()).st_mtime
        if not 0 <= time.time() - fetched < max_age:
            return
        rows = json.load(source)
    if not isinstance(rows, list) or len(rows) != len(pools):
        return
    for name, row in zip(pools, rows):
        if not isinstance(row, list) or len(row) != 4:
            continue
        if not all(value is None or type(value) is int for value in row):
            continue
        values = window(*row[:2]) + window(*row[2:])
        if values != tuple(row) or values == UNKNOWN + UNKNOWN:
            continue
        yield name, values, int(fetched)


def readings(named=()):
    targets = [(provider, POOLS[provider], None) for provider in PICKER]
    targets.extend(("codex", (name,), Path.home() / f".{name}") for name in named)
    for provider, pools, home in targets:
        try:
            yield from read(provider, pools, home)
        except (OSError, ValueError, RecursionError):
            continue


def saved_account(path):
    try:
        with open(path, "rb", opener=open_cache) as source:
            data = json.load(source)
    except (OSError, ValueError, RecursionError):
        return {}
    if not isinstance(data, dict) or data.get("state") not in ("ok", "out"):
        return {}
    return {"state": data["state"], "account": text(data.get("account")), "plan": text(data.get("plan"))}


# The time of the last finished probe: refresh writes the marker only then.
def tried(path):
    try:
        info = path.lstat()
    except OSError:
        return None
    return int(info.st_mtime) if stat.S_ISREG(info.st_mode) and info.st_size and info.st_mtime <= time.time() else None


# For workbench --list accounts, each pool of each target, agy, grok or the home of a
# Codex account: the target, the pool label, the state, account and plan of the
# last probe, the percent and reset of the session and of the week, the time
# they were saved, of any age, and the time of the last probe. None is empty.
def accounts(targets):
    for target in targets:
        provider = "codex" if target.startswith("/") else target
        home = target if provider == "codex" else None
        path = cache_path(provider, home)
        try:
            rows = list(read(provider, POOLS[provider], home, float("inf")))
        except (OSError, ValueError, RecursionError):
            rows = []
        found = {name: values for name, values, _ in rows}
        # The pools of a provider share one file and its time.
        saved = rows[0][2] if rows else None
        info = saved_account(path.with_suffix(".account"))
        last = tried(path.with_suffix(".attempt"))
        for name in POOLS[provider]:
            values = found.get(name, UNKNOWN + UNKNOWN)
            fields = (target, POOL_LABELS.get(name), info.get("state"), info.get("account"),
                      info.get("plan"), *values, saved, last)
            print(*("" if v is None else v for v in fields), sep="\t")


def status():
    now = int(time.time())
    usage = {}
    labels = {"codex": ("Codex", ""), "agy": ("agy", "Gemini "), "agy-3p": ("agy", "Claude/GPT ")}
    for name, (short, reset, week, end), fetched in readings():
        if reset is not None and reset <= now:
            short = None
        if end is not None and end <= now:
            week = None
        if week is not None and (short is None or week >= short):
            value = f"{week}% wk"
        elif short is not None:
            value = f"{short}% 5h"
        else:
            continue
        # Both agy pools share a cache timestamp. Show their age once to
        # fit Herdr's 80-character limit even with three stale 100% values.
        provider, pool = labels[name]
        age = now - fetched
        if age > 900:
            span = f"{age // 60}m" if age < 3600 else f"{age // 3600}h"
            provider += f" ({span} old)"
        usage.setdefault(provider, []).append(pool + value)
    if usage:
        print("used " + " · ".join(f"{name} {', '.join(values)}" for name, values in usage.items()))


# Whether agy or Grok is logged in, decided as `accounts` decides its state, for
# the Accounts dialog of the Herdr app: prints the account and exits 0, exits 1
# when signed out and 2 when the answer is unclear.
def login(provider):
    try:
        with spawned(LOGIN[provider], None) as process:
            reply = READERS[provider][1](process)
    except (OSError, ValueError):
        reply = None
    if reply is None:
        sys.exit(2)
    if reply["state"] == "out":
        sys.exit(1)
    print(reply.get("account") or "")


if __name__ == "__main__":
    if sys.argv[1:2] == ["read"] and all(re.fullmatch(r"codex-[a-zA-Z0-9._-]+", name) for name in sys.argv[2:]):
        for name, values, fetched in readings(sys.argv[2:]):
            print(name, *("-" if v is None else v for v in values), fetched, sep="\t")
    elif sys.argv[1:] == ["status"]:
        status()
    elif sys.argv[1:2] == ["accounts"] and all(t in ("agy", "grok") or t.startswith("/") for t in sys.argv[2:]):
        accounts(sys.argv[2:])
    elif len(sys.argv) == 3 and sys.argv[1] == "login" and sys.argv[2] in LOGIN:
        login(sys.argv[2])
    elif len(sys.argv) == 3 and sys.argv[1] == "clear" and sys.argv[2] in POOLS:
        clear(sys.argv[2])
    elif len(sys.argv) == 3 and sys.argv[1] == "refresh" and sys.argv[2] in POOLS:
        try:
            refresh(sys.argv[2])
        except (KeyboardInterrupt, OSError):
            pass

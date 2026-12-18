"""Read cached usage for cs and Herdr, or refresh one provider without a model turn."""

import fcntl
import hashlib
import json
import os
import signal
import stat
import subprocess as sp
import sys
import tempfile
import time
from datetime import datetime
from pathlib import Path

POOLS = {"codex": ("codex",), "agy": ("agy", "agy-3p")}
TIMEOUT = {"codex": 5, "agy": 15}
MAX_EPOCH = 253402300799  # Last second of year 9999.
UNKNOWN = (None, None)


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


def codex_usage(server):
    client = {"name": "cs", "title": "cs picker", "version": "0.1.0"}
    request(server, 1, "initialize", {"clientInfo": client})
    request(server, None, "initialized", {})
    data = request(server, 2, "account/rateLimits/read", {"excludeResetCreditDetails": True})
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


def timed_out(_signum, _frame):
    raise TimeoutError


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
    with sp.Popen(
        ["codex", "app-server"] if codex else ["agy", "usage", "--json"],
        cwd=folder, stdin=sp.PIPE if codex else sp.DEVNULL, stdout=sp.PIPE,
        stderr=sp.DEVNULL, start_new_session=True,
    ) as process:
        try:
            running = True
            if cancelled:
                raise KeyboardInterrupt
            signal.alarm(TIMEOUT[provider])
            return codex_usage(process) if codex else agy_usage(process)
        finally:
            running = False
            signal.alarm(0)
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            except PermissionError:
                # On macOS the group can disappear just before the child
                # finishes exiting. Let Popen handle the child directly.
                process.kill()


def cache_path(provider):
    home = Path.home()
    cache = Path(os.environ.get("XDG_CACHE_HOME") or home / ".cache")
    if provider == "codex":
        home = Path(os.environ.get("CODEX_HOME") or home / ".codex")
    key = hashlib.sha256(os.fsencode(home.absolute())).hexdigest()[:16]
    # The sibling cs directory holds a stamp for every Claude profile name.
    return cache / "cs-limits" / f"{provider}-{key}.json"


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
            rows = fetch(provider, path.parent)
        except (OSError, ValueError, RecursionError):
            rows = []
        # Throttle failed probes too, but let the next picker retry a cancelled one.
        attempt.truncate(0)
        attempt.write(b"1")
        if any(row[0] is not None or row[2] is not None for row in rows):
            save(path, rows)


def read(provider, pools):
    with open(cache_path(provider), "rb", opener=open_cache) as source:
        fetched = os.fstat(source.fileno()).st_mtime
        if not 0 <= time.time() - fetched < 86400:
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


def readings():
    for provider, pools in POOLS.items():
        try:
            yield from read(provider, pools)
        except (OSError, ValueError, RecursionError):
            continue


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


if __name__ == "__main__":
    if sys.argv[1:] == ["read"]:
        for name, values, fetched in readings():
            print(name, *("-" if v is None else v for v in values), fetched, sep="\t")
    elif sys.argv[1:] == ["status"]:
        status()
    elif len(sys.argv) == 3 and sys.argv[1] == "refresh" and sys.argv[2] in POOLS:
        try:
            refresh(sys.argv[2])
        except (KeyboardInterrupt, OSError):
            pass

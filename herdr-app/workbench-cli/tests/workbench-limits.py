"""Exercise the workbench usage cache with local Codex, agy and Grok commands."""

import json
import os
import re
import shutil
import signal
import subprocess as sp
import sys
import tempfile
import time
import tomllib
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
SCRIPT = REPO / "herdr-app/workbench-cli/helpers/workbench-limits.py"
STATUS = REPO / "herdr/status.sh"
COMMAND = [sys.executable, "-I", str(SCRIPT)]


def login(provider):
    signed_in = os.environ.get("LOGIN") != "out"
    if provider == "agy":
        assert sys.argv[2:] == ["login", "--status"]
        print("Signed in as agy@example.com (Google OAuth)." if signed_in else "Not signed in.")
        sys.exit(0 if signed_in else 1)
    assert sys.argv[2:] == ["whoami", "--format", "json"]
    print(json.dumps({
        "status": "authenticated" if signed_in else "unauthenticated",
        "isAuthenticated": signed_in,
        "hasAccessToken": signed_in,
        "userInfo": {"email": "grok@example.com", "userId": 1} if signed_in else None,
    }))


def fake(provider):
    mode = os.environ["MODE"]
    if provider == "agy" and sys.argv[2:] == ["login"]:
        return
    print("private diagnostic", file=sys.stderr)
    if sys.argv[2] in ("login", "whoami"):
        login(provider)
        return
    with (Path.home() / "calls").open("a") as log:
        print(provider, os.getpid(), file=log)
    if mode == "gate":
        while not (Path.home() / "release").exists():
            time.sleep(0.01)
    if mode == "hang":
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        print("{", end="", flush=True)
        time.sleep(30)
        return
    if mode == "broken":
        print("private error")
        return
    data = json.loads(os.environ["DATA"])
    if provider == "codex":
        assert sys.argv[2:] == ["app-server"]
        init = json.loads(input())
        assert init["id"] == 1 and init["method"] == "initialize"
        assert init["params"]["clientInfo"]["name"] == "workbench"
        assert init["params"]["clientInfo"]["title"] == "workbench picker"
        print('{"id":1,"result":{}}', flush=True)
        assert json.loads(input()) == {"method": "initialized", "params": {}}
        assert json.loads(input()) == {
            "id": 2,
            "method": "account/rateLimits/read",
            "params": {"excludeResetCreditDetails": True},
        }
        print('{"method":"notification"}')
        print('{"id":2,"method":"unrelated"}')
        if mode == "exit-after-reply":
            # No newline, so the reader sees the reply only at EOF.
            sys.stdout.write(json.dumps({"id": 2, "result": data}))
            return
        print(json.dumps({"id": 2, "result": data}), flush=True)
        assert json.loads(input()) == {"id": 3, "method": "account/read", "params": {"refreshToken": False}}
        account = {"type": "chatgpt", "email": "codex@example.com", "planType": "pro"}
        if os.environ.get("LOGIN") == "out":
            account = None
        print(json.dumps({"id": 3, "result": {"account": account, "requiresOpenaiAuth": True}}), flush=True)
        time.sleep(30)
    else:
        assert sys.argv[2:] == ["usage", "--json"]
        print(json.dumps(data))
        if mode == "failed":
            sys.exit(1)


def agy_usage(*buckets):
    groups = [{"buckets": list(group)} for group in buckets]
    return {
        "status": "SUCCESS",
        "num_turns": 0,
        "command": {"name": "usage", "data": {"groups": groups}},
    }


def bucket(name, window, fraction, reset=None):
    return {
        "id": f"{name}-{window}", "window": window,
        "remaining_fraction": fraction, "reset_time": reset,
    }


def stopped(pid):
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return
    raise AssertionError(f"provider {pid} still runs")


def check_status(home, env):
    config = REPO / "herdr/config.toml"
    entries = tomllib.loads(config.read_text())["ui"]["tab_bar_right"]
    vitals, usage = [entry["command"] for entry in entries if entry["type"] == "command"]
    host = home / ".config/herdr/status.sh"
    host.parent.mkdir(parents=True)
    shutil.copyfile(STATUS, host)
    host.chmod(0o755)
    reader = home / ".local/bin/workbench-limits.py"
    reader.parent.mkdir(parents=True)
    reader.symlink_to(SCRIPT)
    for name in ("awk", "df", "cut", "nproc", "free", "sysctl", "vm_stat"):
        command = shutil.which(name)
        if command:
            (home / name).symlink_to(command)
    python = home / "python3"
    python.symlink_to(sys.executable)
    cache = Path(env["XDG_CACHE_HOME"]) / "workbench-limits"
    calls = (home / "calls").read_text()

    def snapshot():
        return {p: (p.stat().st_mtime_ns, p.read_bytes()) for p in cache.iterdir()}

    def segment(command):
        result = sp.run(
            ["/bin/sh", "-c", command], env={**env, "MODE": "broken"},
            check=True, capture_output=True, text=True, timeout=2,
        )
        assert not result.stderr, result
        line = result.stdout.rstrip("\n")
        assert len(line) <= 80 and "\n" not in line, line
        return line

    def status(expected=""):
        before = snapshot()
        assert re.fullmatch(r"load \d+% · ram \S+ · disk \S+", segment(vitals))
        assert segment(usage) == expected
        assert (home / "calls").read_text() == calls and snapshot() == before

    codex = next(cache.glob("codex-*.json"))
    agy = next(cache.glob("agy-*.json"))
    now = int(time.time())
    codex.write_text(json.dumps([[82, now + 60, 12, None]]))
    agy.write_text(json.dumps([[33, None, 33, None], [91, None, 8, None]]))
    status("used Codex 82% 5h · agy Gemini 33% wk, Claude/GPT 91% 5h")
    python.unlink()
    status()
    python.symlink_to(sys.executable)
    codex.write_text(json.dumps([[97, now, 0, None]]))
    agy.write_text(json.dumps([[100, now, None, None], [None, None, 28, None]]))
    os.utime(codex, (now - 960, now - 960))
    os.utime(agy, (now - 7200, now - 7200))
    status("used Codex (16m old) 0% wk · agy (2h old) Claude/GPT 28% wk")
    os.utime(codex, (now - 86400, now - 86400))
    os.utime(agy, (now + 60, now + 60))
    status()
    codex.write_text("{")
    agy.write_text(json.dumps([[0, None, 99, now], [101, None, None, None]]))
    status("used agy Gemini 0% 5h")


def main(home):
    for name in ("codex", "agy", "grok"):
        command = home / name
        command.write_text(f'#!/bin/sh\nexec "$PYTHON" -I "$TEST" {name} "$@"\n')
        command.chmod(0o755)
    cache = home / "cache"
    calls = home / "calls"
    env = {
        "PATH": str(home), "HOME": str(home), "XDG_CACHE_HOME": str(cache),
        "PYTHON": sys.executable, "TEST": str(Path(__file__).resolve()),
    }

    def run(*args, **options):
        result = sp.run(
            [*COMMAND, *args], env={**env, **options},
            check=True, capture_output=True, text=True, timeout=10,
        )
        assert not result.stderr, result
        return result.stdout

    def refresh(provider, data=None, mode="ok", **options):
        assert run("refresh", provider, DATA=json.dumps(data), MODE=mode, **options) == ""
        if calls.exists():
            stopped(int(calls.read_text().split()[-1]))

    def accounts(*targets, **options):
        return [row.split("\t") for row in run("accounts", *targets, **options).splitlines()]

    def recent(*times):
        assert all(0 <= time.time() - int(t) < 30 for t in times), times

    def check(*expected):
        rows = run("read").splitlines()
        assert len(rows) == len(expected), rows
        for row, values in zip(rows, expected):
            name, short, reset, week, end, fetched = row.split("\t")
            assert (name, short, reset, week, end) == values, row
            assert 0 <= time.time() - int(fetched) < 30, row

    # `login` answers the Accounts dialog's login.sh as `accounts` decides the state.
    def login_of(provider, **options):
        result = sp.run(
            [*COMMAND, "login", provider], env={**env, "MODE": "ok", **options},
            check=False, capture_output=True, text=True, timeout=10,
        )
        return result.returncode, result.stdout.strip()

    assert login_of("agy") == (0, "agy@example.com")
    assert login_of("agy", LOGIN="out") == (1, "")
    assert login_of("grok") == (0, "grok@example.com")
    assert login_of("grok", LOGIN="out") == (1, "")

    check()
    assert not calls.exists() and not cache.exists()
    # Claude uses the profile name as its refresh marker, including "limits".
    (cache / "workbench").mkdir(parents=True)
    (cache / "workbench/limits").touch()
    week = {"usedPercent": 76, "windowDurationMins": 10080, "resetsAt": 1797655035}
    short = {"usedPercent": 0, "windowDurationMins": 300}
    limits = {"limitId": "codex", "primary": week, "secondary": short}
    refresh("codex", {
        "rateLimitsByLimitId": {"codex": limits},
        "rateLimits": {"primary": {**week, "usedPercent": 99}},
        "private": "never store this",
    })
    codex = ("codex", "0", "-", "76", "1797655035")
    check(codex)
    assert run("read", CODEX_HOME=str(home / "other")) == ""
    # Each Codex home has its own account, read in the same app-server session.
    primary, other = str(home / ".codex"), str(home / "other")
    rows = accounts(primary, other)
    assert [row[:9] for row in rows] == [
        [primary, "", "ok", "codex@example.com", "pro", "0", "", "76", "1797655035"],
        [other, *[""] * 8],
    ], rows
    recent(*rows[0][9:])
    assert rows[1][9:] == ["", ""], rows
    refresh("codex", mode="broken")
    assert len(calls.read_text().splitlines()) == 1
    stale = time.time() - 310
    for path in (cache / "workbench-limits").iterdir():
        if path.is_file():
            assert not (path.stat().st_mode & 0o077)
            assert "never store this" not in path.read_text()
            os.utime(path, (stale, stale))
    before = run("read")
    assert before.startswith("codex\t0\t-\t76\t1797655035\t")
    refresh("codex", mode="broken")
    refresh("codex", {"rateLimits": limits})
    assert len(calls.read_text().splitlines()) == 2
    assert run("read") == before
    old = time.time() - 86401
    for path in (cache / "workbench-limits").iterdir():
        if path.is_file():
            os.utime(path, (old, old))
    check()
    # The accounts keep a reading of any age, with the time it was saved.
    [row] = accounts(primary)
    assert row[2:9] == ["ok", "codex@example.com", "pro", "0", "", "76", "1797655035"], row
    assert row[9] == row[10] == str(int(old)), row

    # The dialog must be able to retry when the local clock moves back.
    future = time.time() + 3600
    os.utime(next((cache / "workbench-limits").glob("codex-*.attempt")), (future, future))
    assert accounts(primary)[0][10] == ""

    refresh("codex", {"rateLimits": {**limits, "secondary": None}}, mode="exit-after-reply")
    weekly = ("codex", "-", "-", "76", "1797655035")
    check(weekly)
    agy = agy_usage(
        [bucket("3p", "5h", 1), bucket("3p", "weekly", 0.98164791)],
        [bucket("gemini", "weekly", 0.45822772, "2030-01-01T00:00:00Z"),
         bucket("gemini", "5h", 0, "2029-12-31T21:00:00-03:00")],
    )

    def start_agy(mode="ok"):
        return sp.Popen([*COMMAND, "refresh", "agy"], env={
            **env, "MODE": mode, "DATA": json.dumps(agy),
        })

    def wait_for_provider():
        for _ in range(200):
            if calls.exists() and calls.read_text():
                return int(calls.read_text().split()[-1])
            time.sleep(0.01)
        raise AssertionError("provider did not start")

    # Each picker reads the cache when its own helper exits.
    calls.unlink()
    with start_agy("gate") as job:
        pid = wait_for_provider()
        with start_agy() as follower:
            time.sleep(0.3)
            pending = follower.poll() is None
            (home / "release").touch()
            assert pending, "second picker finished before the result was available"
            assert follower.wait(timeout=2) == 0
            check(weekly, ("agy", "100", "1893456000", "54", "1893456000"),
                  ("agy-3p", "0", "-", "2", "-"))
        assert job.wait(timeout=2) == 0
        stopped(pid)
    assert len(calls.read_text().splitlines()) == 1
    assert run("read", CODEX_HOME=str(home / "other")).startswith("agy\t100\t")
    rows = accounts("agy")
    assert [row[:9] for row in rows] == [
        ["agy", "Gemini", "ok", "agy@example.com", "", "100", "1893456000", "54", "1893456000"],
        ["agy", "Claude/GPT", "ok", "agy@example.com", "", "0", "", "2", ""],
    ], rows
    recent(*rows[0][9:], *rows[1][9:])
    # Grok has a weekly limit and no 5-hour window, and never shows in the picker.
    calls.unlink()
    refresh("grok", {
        "status": "ok", "plan": "Ultra", "period": "weekly", "usedPercent": 2.1048831121942415,
        "resetsAt": "2030-01-01T00:00:00Z", "payAsYouGo": {"mode": "unlimited", "usedCents": 0},
    })
    assert calls.read_text().split()[0] == "grok"
    [row] = accounts("grok")
    assert row[:9] == ["grok", "", "ok", "grok@example.com", "Ultra", "", "", "2", "1893456000"], row
    assert "grok" not in run("read")
    # A signed-out account is out, even with no usage to save.
    out = {"XDG_CACHE_HOME": str(home / "out"), "LOGIN": "out"}
    refresh("codex", {"rateLimits": limits}, **out)
    refresh("agy", agy, **out)
    refresh("grok", {"status": "error"}, **out)
    rows = accounts(primary, "agy", "grok", **out)
    assert [row[2:5] for row in rows] == [["out", "", ""]] * 4, rows
    check_status(home, env)

    env["XDG_CACHE_HOME"] = str(home / "bad")
    refresh("codex", {"rateLimits": {"primary": {**short, "usedPercent": 101}}})
    refresh("agy", agy_usage([bucket("gemini", "weekly", "12")]))
    check()
    env["XDG_CACHE_HOME"] = ""
    refresh("codex", {"rateLimits": {**limits, "limitId": "other"}})
    refresh("agy", {**agy, "status": "ERROR"})
    check()
    assert (home / ".cache" / "workbench-limits").exists()
    env["XDG_CACHE_HOME"] = str(home / "partial")
    refresh("codex", {"rateLimits": {
        "primary": {**short, "usedPercent": 100, "resetsAt": "not a date"},
    }})
    refresh("agy", agy_usage([bucket("gemini", "5h", 0.5, "invalid")]))
    check(("codex", "100", "-", "-", "-"), ("agy", "50", "-", "-", "-"))
    for path in (home / "partial").rglob("*"):
        if path.is_file():
            path.write_text('[[99, 1, "bad\\tfield", 0]]')
    check()

    target = home / "unrelated"
    target.write_text("untouched")
    os.utime(target, (old, old))
    marker = next((home / "partial").rglob("agy-*.attempt"))
    marker.unlink()
    marker.symlink_to(target)
    refresh("agy", agy)
    assert target.read_text() == "untouched"
    env["XDG_CACHE_HOME"] = str(home / "cancel")
    refresh("agy", agy, mode="failed")
    check()
    # A probe started before login must not publish the old account after it.
    env["XDG_CACHE_HOME"] = str(home / "relogin")
    wrapper = REPO / "herdr-app/mods/accounts/login.sh"
    (home / "release").unlink()
    calls.unlink()
    with start_agy("gate") as job:
        wait_for_provider()
        with sp.Popen(["/bin/bash", wrapper, "agy", "agy", ""], env={**env, "MODE": "ok", "PATH": f"{home}:/bin:/usr/bin"},
                      stdin=sp.DEVNULL, stdout=sp.PIPE) as login_job:
            time.sleep(0.3)
            (home / "release").touch()
            assert login_job.wait(timeout=3) == job.wait(timeout=3) == 0
    assert all(row[2:] == [""] * 9 for row in accounts("agy"))
    env["XDG_CACHE_HOME"] = str(home / "hang")
    calls.unlink()
    with start_agy("hang") as job:
        pid = wait_for_provider()
        with start_agy() as follower:
            time.sleep(0.3)
            assert follower.poll() is None
            job.terminate()
            job.wait(timeout=2)
            assert follower.wait(timeout=2) == 0
        stopped(pid)
    assert len(calls.read_text().splitlines()) == 1
    refresh("agy", agy)
    assert run("read").startswith("agy\t100\t")
    refresh("codex", mode="hang")
    refresh("codex", {"rateLimits": limits})
    assert len(calls.read_text().splitlines()) == 3
    assert "codex" not in run("read")
    # A single picker read includes each named Codex home and agy only once.
    refresh("codex", {"rateLimits": limits}, CODEX_HOME=str(home / ".codex-team"))
    batch = run("read", "codex-empty", "codex-team").splitlines()
    assert batch[:-1] == run("read").splitlines()
    assert batch[-1].split("\t")[:-1] == ["codex-team", *codex[1:]], batch
    print("workbench usage cache: all checks passed")


if __name__ == "__main__":
    if sys.argv[1:]:
        fake(sys.argv[1])
    else:
        with tempfile.TemporaryDirectory() as folder:
            main(Path(folder))

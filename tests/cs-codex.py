"""Run the cs Codex thread reader against a fake local app-server."""

import fcntl
import json
import os
import runpy
import subprocess as sp
import sys
import tempfile
import time
from pathlib import Path
from uuid import UUID

SCRIPT = Path(__file__).resolve().parent.parent / "bin/cs-codex.py"
FIRST = 50
WRITER = 53
UNTITLED = 39


def thread_id(number):
    return str(UUID(int=number, version=4))


def fake_server():
    assert sys.argv[2:] == ["app-server"]
    pid_file = Path(os.environ["CS_TEST_PID"])
    pid_file.write_text(str(os.getpid()))
    mode = os.environ["CS_TEST_MODE"]
    if mode == "closed":
        return
    repo = Path.home() / "repo"
    checkout = repo / "a b"

    def read():
        return json.loads(sys.stdin.readline())

    def write(value):
        print(json.dumps(value), flush=True)

    def thread(number, **fields):
        row = {"id": thread_id(number), "cwd": checkout, "updatedAt": number, **fields}
        row["cwd"] = str(row["cwd"])
        return row

    def page(request, data, cursor=None):
        write({"id": request["id"], "result": {"data": data, "nextCursor": cursor}})

    init = read()
    assert init["method"] == "initialize"
    assert init["params"]["clientInfo"]["name"] == "cs"
    if mode in ("slow-page", "slow-repair"):
        time.sleep(1.2)
    write({"id": init["id"], "result": {}})
    ready = read()
    assert ready["method"] == "initialized" and "id" not in ready

    params = {
        "sourceKinds": [],
        "archived": False,
        "currentAccountOnly": True,
        "modelProviders": [],
        "sortKey": "updated_at",
        "sortDirection": "desc",
        "limit": 30,
    }

    def listing_request(**options):
        message = read()
        assert message["method"] == "thread/list"
        if mode == "busy" and message["params"] == params:
            # The normal scan cannot finish before the picker deadline.
            time.sleep(3)
        assert message["params"] == {**params, **options}
        return message

    listing = listing_request(useStateDbOnly=True)
    if mode == "busy":
        page(listing, [thread(i) for i in range(30, 0, -1)])
        # Asking for the slow scan despite a full page would change the results.
        page(read(), [thread(100)])
        return
    if mode in ("error", "legacy"):
        write(
            {"id": listing["id"], "error": {"code": -32602, "message": "not available"}}
        )
        if mode == "legacy":
            page(listing_request(), [thread(UNTITLED, path=None)])
        return
    if mode == "empty":
        page(listing, [])
        page(listing_request(), [])
        return
    if mode in ("repair", "slow-repair"):
        rollout = Path.home() / "rollout.jsonl"
        rollout.touch()
        page(listing, [thread(UNTITLED, path=str(rollout))], "last")
        page(
            listing_request(useStateDbOnly=True, cursor="last"),
            [
                thread(90, path=str(rollout.with_name("missing.jsonl"))),
                thread(89, path=str(checkout)),
                thread(88, path=123),
            ],
        )
        listing = listing_request()
        if mode == "slow-repair":
            time.sleep(1.2)
        page(
            listing,
            [thread(UNTITLED, name="Duplicate"), thread(51, cwd=repo, name="Repo root")],
        )
        return

    write({"method": "thread/status/changed", "params": {}})
    if mode == "gone-page":
        # Ends before it reads the next request, so the client's write of it fails.
        os.close(sys.stdin.fileno())
    page(
        listing,
        [
            thread(900, cwd=repo / "a b-prefix", name="Other checkout"),
            thread(905, cwd=checkout / "missing", name="Missing"),
            thread(906, cwd=checkout / "redirect", name="Redirected to a sibling checkout"),
            thread(907, cwd=repo / "linked", name="Replaced checkout"),
            thread(908, cwd=checkout / ("a" * 4096), name="Invalid path"),
            thread(901, cwd=checkout / "../a b-prefix", name="Outside"),
            thread(899, cwd=checkout / "not-a-directory", name="File"),
            thread(902, cwd=checkout / "bad\tpath", name="Unsafe path"),
            thread(898, id="--bad-id", name="Looks like a command option"),
            thread(897, id="latest-session", name="Looks like a session name"),
            thread(896, id=thread_id(171).upper(), name="Uppercase UUID"),
            thread(895, id=thread_id(172).replace("-", ""), name="Unhyphenated UUID"),
            thread(903, updatedAt="1 + 1", name="Unsafe timestamp"),
            thread(WRITER, name="Build\twith\nCodex\x1b[0m"),
            thread(52, cwd=checkout / "pkg/mod", name="Nested"),
            thread(51, cwd=repo, name="Repo root"),
            thread(40, cwd=repo / "other", name="   ", preview="Fallback"),
            thread(FIRST, name="Build\twith\nCodex\x1b[0m", preview="Old title"),
        ],
        "page-2",
    )
    if mode == "gone-page":
        return
    listing = listing_request(useStateDbOnly=True, cursor="page-2")
    if mode == "closed-page":
        return
    if mode == "invalid-page":
        page(listing, None)
        return
    if mode == "slow-page":
        time.sleep(1.2)
        page(listing, [thread(UNTITLED, name="Late")])
        return
    older = [thread(stamp, name="Older") for stamp in range(38, 10, -1)]
    page(
        listing,
        [thread(40, name="Duplicate"), thread(UNTITLED), *older],
        "not-needed",
    )


def main():
    with tempfile.TemporaryDirectory() as folder:
        home = Path(folder)
        repo = home / "repo"
        checkout, other = repo / "a b", repo / "other"
        for path in (
            checkout / "pkg/mod",
            checkout / "bad\tpath",
            repo / "a b-prefix",
            other,
        ):
            path.mkdir(parents=True)
        (checkout / "not-a-directory").touch()
        (checkout / "redirect").symlink_to(other)
        (repo / "linked").symlink_to(other)
        folders = [str(checkout), str(other), str(repo / "linked")]
        codex = home / "codex"
        pid_file = home / "pid"
        codex.write_text(
            '#!/bin/sh\nexec "$CS_TEST_PYTHON" -I "$CS_TEST_SCRIPT" --fake-codex "$@"\n'
        )
        codex.chmod(0o755)

        def run(mode, dirs=folders, codex_home=home / "custom codex home"):
            pid_file.unlink(missing_ok=True)
            env = {
                **os.environ,
                "PATH": "" if mode == "missing" else folder,
                "HOME": folder,
                "CODEX_HOME": str(codex_home),
                "CS_TEST_PID": str(pid_file),
                "CS_TEST_MODE": mode,
                "CS_TEST_PYTHON": sys.executable,
                "CS_TEST_SCRIPT": str(Path(__file__).resolve()),
            }
            result = sp.run(
                [sys.executable, "-I", __file__, "--list", *dirs],
                check=False,
                capture_output=True,
                text=True,
                env=env,
                timeout=5,
            )
            assert result.returncode == 0 and not result.stderr, (mode, result)
            if not dirs or mode == "missing":
                assert not pid_file.exists(), mode
            else:
                pid = int(pid_file.read_text())
                try:
                    os.kill(pid, 0)
                except ProcessLookupError:
                    pass
                else:
                    raise AssertionError(f"{mode}: app-server {pid} still runs")
            return result.stdout

        older = "".join(
            f"{thread_id(stamp)}\t{checkout}\t{stamp}\tOlder\n"
            for stamp in range(38, 13, -1)
        )
        first_page = (
            f"{thread_id(52)}\t{checkout}/pkg/mod\t52\tNested\n"
            f"{thread_id(51)}\t{repo}\t51\tRepo root\n"
            f"{thread_id(FIRST)}\t{checkout}\t50\tBuild with Codex [0m\n"
            f"{thread_id(40)}\t{other}\t40\tFallback\n"
        )
        untitled = f"{thread_id(UNTITLED)}\t{checkout}\t39\tCodex session\n"
        expected = first_page + untitled + older

        assert run("busy") == "".join(
            f"{thread_id(i)}\t{checkout}\t{i}\tCodex session\n" for i in range(30, 0, -1)
        )
        assert run("legacy") == untitled
        assert run("repair") == f"{thread_id(51)}\t{repo}\t51\tRepo root\n" + untitled
        # Exact keeps the threads of the folder itself, not of its parent or subfolders.
        assert run("repair", dirs=["--exact", str(checkout)]) == untitled
        assert run("repair", dirs=["--exact", str(repo)]) == f"{thread_id(51)}\t{repo}\t51\tRepo root\n"
        assert run("slow-repair") == untitled

        for codex_home in (home / "custom codex home", home / ".codex"):
            locks = codex_home / "thread-writer-locks"
            locks.mkdir(parents=True)
            stale = locks / f"{thread_id(FIRST)}.lock"
            stale.write_text("untouched")
            (locks / f"{thread_id(UNTITLED)}.lock").mkdir()
            with (locks / f"{thread_id(WRITER)}.lock").open("wb") as writer:
                fcntl.flock(writer.fileno(), fcntl.LOCK_EX)
                value = "" if codex_home.name == ".codex" else codex_home
                found = run("pages", codex_home=value)
                assert found == expected, (found, expected)
                if value:
                    for mode in ("closed-page", "gone-page", "invalid-page", "slow-page"):
                        assert run(mode, codex_home=value) == first_page, mode
            assert stale.read_text() == "untouched"
            assert {path.name for path in locks.iterdir()} == {
                f"{thread_id(number)}.lock" for number in (FIRST, UNTITLED, WRITER)
            }

        missing_locks = home / "no lock directory"
        missing_locks.mkdir()
        writer = f"{thread_id(WRITER)}\t{checkout}\t53\tBuild with Codex [0m\n"
        assert run("pages", codex_home=missing_locks) == writer + expected.removesuffix(
            f"{thread_id(14)}\t{checkout}\t14\tOlder\n"
        )
        assert not (missing_locks / "thread-writer-locks").exists()
        assert run("pages", dirs=[]) == ""
        for mode in ("missing", "closed", "error", "empty"):
            assert run(mode) == "", mode
    print("cs Codex thread reader: all checks passed")


if __name__ == "__main__":
    if sys.argv[1:] and sys.argv[1] == "--fake-codex":
        fake_server()
    elif sys.argv[1:2] == ["--list"]:
        # A native resume must be free to acquire the writer lock throughout discovery.
        def read_only(event, args):
            if event == "fcntl.flock" or (
                event == "fcntl.fcntl" and args[1] in (fcntl.F_SETLK, fcntl.F_SETLKW)
            ):
                raise AssertionError("listing threads attempted to take a file lock")

        sys.addaudithook(read_only)
        sys.argv = [str(SCRIPT), *sys.argv[2:]]
        runpy.run_path(str(SCRIPT), run_name="__main__")
    else:
        main()

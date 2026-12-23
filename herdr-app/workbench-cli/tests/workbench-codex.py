"""Run the workbench Codex thread reader against a fake local app-server."""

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

SCRIPT = Path(__file__).resolve().parent.parent / "helpers/workbench-codex.py"
FIRST = 50
WRITER = 53
UNTITLED = 39
# The ends of the first message that herd.py gives a worker and a handoff worker.
WORKER_TASK = "Brief: /tmp/b.md. Report: /tmp/r.md. Coordinator: t7t. Mode: quiet. Workbench depth: 1."
# A user's own first message can quote a part of a worker's task line.
QUOTED_PART = "Why does the row show Coordinator: t5. Mode: quiet. here?"
HANDOFF_TASK = "Brief: /tmp/b.md. Workbench depth: 1. Model: default. Effort: default."


def thread_id(number):
    return str(UUID(int=number, version=4))


def fake_server():
    assert sys.argv[2:] == ["app-server"]
    pid_file = Path(os.environ["WORKBENCH_TEST_PID"])
    pid_file.write_text(str(os.getpid()))
    mode = os.environ["WORKBENCH_TEST_MODE"]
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
    assert init["params"]["clientInfo"]["name"] == "workbench"
    assert init["params"]["clientInfo"]["title"] == "workbench picker"
    if mode == "slow-page":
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
    if mode == "batch":
        page(
            listing,
            [thread(WRITER, updatedAt=101), *[thread(n) for n in range(100, 70, -1)]],
            "older",
        )
        page(
            listing_request(useStateDbOnly=True, cursor="older"),
            [
                thread(70),
                thread(69, cwd=checkout / "pkg/mod"),
                thread(68, cwd=repo / "other"),
            ],
        )
        return
    if mode == "repair":
        rollout = Path.home() / "rollout.jsonl"
        rollout.touch()
        page(listing, [thread(UNTITLED, path=str(rollout))], "last")
        page(
            listing_request(useStateDbOnly=True, cursor="last"),
            [
                thread(90, path=str(rollout.with_name("missing.jsonl"))),
            ],
        )
        listing = listing_request()
        page(
            listing,
            [
                thread(UNTITLED, name="Duplicate"),
                thread(51, cwd=repo, name="Repo root"),
            ],
        )
        return

    if mode == "workers":
        rollouts = {
            name: str(Path.home() / f"{name}.jsonl")
            for name in ("worker", "old", "handoff", "quoted", "asked")
        }
        page(
            listing,
            [
                thread(
                    60,
                    name="In the preview",
                    preview=f"Read the brief.\n\n{WORKER_TASK}",
                ),
                thread(
                    59,
                    name="In the rollout",
                    preview="Read the brief.",
                    path=rollouts["worker"],
                ),
                thread(
                    58, name="x" * 100, preview="Read the brief.", path=rollouts["old"]
                ),
                thread(
                    57, name="Handoff", preview=HANDOFF_TASK, path=rollouts["handoff"]
                ),
                thread(
                    56,
                    name="Coordinator",
                    preview="Split this work",
                    path=rollouts["quoted"],
                ),
                thread(
                    55, name="No rollout", preview="Coordinator: nobody. Mode: none"
                ),
                thread(
                    54, name="Quoted part", preview="Explain", path=rollouts["asked"]
                ),
                thread(53, name="Quoted part in the preview", preview=QUOTED_PART),
                thread(52, name="Oversized", path=str(Path.home() / "oversized.jsonl")),
            ],
        )
        return

    write({"method": "thread/status/changed", "params": {}})
    page(
        listing,
        [
            thread(900, cwd=repo / "a b-prefix", name="Other checkout"),
            thread(905, cwd=checkout / "missing", name="Missing"),
            thread(
                906, cwd=checkout / "redirect", name="Redirected to a sibling checkout"
            ),
            thread(907, cwd=repo / "linked", name="Replaced checkout"),
            thread(901, cwd=checkout / "../a b-prefix", name="Outside"),
            thread(899, cwd=checkout / "not-a-directory", name="File"),
            thread(902, cwd=checkout / "bad\tpath", name="Unsafe path"),
            thread(898, id="--bad-id", name="Looks like a command option"),
            thread(903, updatedAt="1 + 1", name="Unsafe timestamp"),
            thread(WRITER, name="Build\twith\nCodex\x1b[0m"),
            thread(52, cwd=checkout / "pkg/mod", name="Nested"),
            thread(51, cwd=repo, name="Repo root"),
            thread(40, cwd=repo / "other", name="   ", preview="Fallback"),
            thread(FIRST, name="Build\twith\nCodex\x1b[0m", preview="Old title"),
        ],
        "page-2",
    )
    listing = listing_request(useStateDbOnly=True, cursor="page-2")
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
            '#!/bin/sh\nexec "$WORKBENCH_TEST_PYTHON" -I "$WORKBENCH_TEST_SCRIPT" --fake-codex "$@"\n'
        )
        codex.chmod(0o755)

        def run(mode, dirs=folders, codex_home=home / "custom codex home"):
            pid_file.unlink(missing_ok=True)
            env = {
                **os.environ,
                "PATH": "" if mode == "missing" else folder,
                "HOME": folder,
                "CODEX_HOME": str(codex_home),
                "WORKBENCH_TEST_PID": str(pid_file),
                "WORKBENCH_TEST_MODE": mode,
                "WORKBENCH_TEST_PYTHON": sys.executable,
                "WORKBENCH_TEST_SCRIPT": str(Path(__file__).resolve()),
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
            f"{thread_id(i)}\t{checkout}\t{i}\tCodex session\n"
            for i in range(30, 0, -1)
        )
        assert run("legacy") == untitled
        assert run("repair") == f"{thread_id(51)}\t{repo}\t51\tRepo root\n" + untitled
        # Exact keeps the threads of the folder itself, not of its parent or subfolders.
        assert run("repair", dirs=["--exact", str(checkout)]) == untitled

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
                batch = run(
                    "batch", dirs=["--exact", checkout, other], codex_home=value
                )
                assert (
                    batch
                    == "".join(
                        f"{thread_id(n)}\t{checkout}\t{n}\tCodex session\n"
                        for n in range(100, 70, -1)
                    )
                    + f"{thread_id(68)}\t{other}\t68\tCodex session\n"
                ), batch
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
        for mode in ("missing", "error"):
            assert run(mode) == "", mode

        def rollout(name, *events):
            lines = [
                {
                    "type": "session_meta",
                    "payload": {"source": "cli", "note": WORKER_TASK},
                },
                *events,
            ]
            (home / f"{name}.jsonl").write_text(
                "".join(json.dumps(line) + "\n" for line in lines)
            )

        def message(text):
            item = {
                "type": "UserMessage",
                "content": [{"type": "input_text", "text": text}],
            }
            return {
                "type": "event_msg",
                "payload": {"type": "item_completed", "item": item},
            }

        def old_message(text):
            return {
                "type": "event_msg",
                "payload": {"type": "user_message", "message": text},
            }

        rollout(
            "worker", message(f"Read the brief.\n\n{WORKER_TASK}"), message("Go on")
        )
        rollout("old", old_message(WORKER_TASK))
        rollout("handoff", message(HANDOFF_TASK))
        # A coordinator can quote a task line after its first message.
        rollout("quoted", message("Split this work"), message(WORKER_TASK))
        rollout("asked", message(QUOTED_PART))
        # A single large event must not extend the rollout scan past its first MiB.
        rollout("oversized", message("a" * (1 << 20) + WORKER_TASK))
        found = run("workers", dirs=["--exact", str(checkout)])
        titles = [
            "worker: In the preview",
            "worker: In the rollout",
            "worker: " + "x" * 100,
            "Handoff",
            "Coordinator",
            "No rollout",
            "Quoted part",
            "Quoted part in the preview",
            "Oversized",
        ]
        expected = "".join(
            f"{thread_id(60 - n)}\t{checkout}\t{60 - n}\t{title}\n"
            for n, title in enumerate(titles)
        )
        assert found == expected, (found, expected)
    print("workbench Codex thread reader: all checks passed")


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

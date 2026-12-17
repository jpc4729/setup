"""Run the cs agy reader against a fake CLI and a local summaries database."""

import json
import os
import sqlite3
import subprocess as sp
import sys
import tempfile
from contextlib import closing
from pathlib import Path
from uuid import UUID

SCRIPT = Path(__file__).resolve().parent.parent / "bin/cs-agy.py"


def session_id(number):
    return str(UUID(int=number, version=4))


def main():
    with tempfile.TemporaryDirectory() as folder:
        home = Path(folder) / "home #1"
        state = home / ".gemini/antigravity-cli"
        sessions = state / "conversations"
        sessions.mkdir(parents=True)
        summaries = state / "conversation_summaries.db"
        repo = home / "repo"
        checkout, worktree, other = repo / "máin", repo / "a b", repo / "main-old"
        for path in (checkout / ".git", checkout / "pkg", checkout / "bad\tpath", worktree, other):
            path.mkdir(parents=True)
        (worktree / ".git").write_text("gitdir: ../máin/.git/worktrees/a-b\n")
        (checkout / "link").symlink_to(worktree)
        (checkout / "file").touch()
        roots = [checkout, worktree, other]
        listing = ["Saved conversations: 344 (total 1.47 GB)", "",
                   "ID                                    SIZE      MODIFIED          STATUS  TITLE"]
        agy = home / "agy"
        agy.write_text("""#!/bin/sh
[ "$*" = "conversations list --limit 0 --sort age" ] || exit 1
/bin/cat "$HOME/list"
case $MODE in
  error) echo failed >&2; exit 1 ;;
  history) exec /bin/sleep 1 ;;
  slow) echo $$ > "$HOME/slow.pid"; exec /bin/sleep 10 ;;
esac
""")
        agy.chmod(0o755)

        def run(mode="", dirs=roots):
            (home / "list").write_text("\n".join(listing) + "\n")
            result = sp.run(
                [sys.executable, "-I", SCRIPT, *dirs],
                env={**os.environ, "HOME": str(home), "PATH": str(home), "MODE": mode},
                capture_output=True, text=True, timeout=3,
            )
            assert result.returncode == 0 and not result.stderr, result
            return result.stdout

        assert run() == "" and not summaries.exists()
        with closing(sqlite3.connect(summaries)) as db:
            db.execute("""CREATE TABLE conversation_summaries (
                conversation_id, title, preview, last_modified_time, workspace_uris,
                status, nesting_depth, parent_conversation_id, not_fully_idle, killed, step_count
            )""")

            def add(number, path=checkout, listed="idle", **fields):
                row = dict(
                    conversation_id=session_id(number), title="Title", preview="",
                    last_modified_time="1970-01-01 00:05:00.000000+00:00",
                    workspace_uris=json.dumps([path.as_uri()]),
                    status="CASCADE_RUN_STATUS_IDLE", nesting_depth=0,
                    parent_conversation_id="", not_fully_idle=0, killed=0, step_count=1,
                )
                row.update(fields)
                db.execute("INSERT INTO conversation_summaries VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                           tuple(row.values()))
                key = row["conversation_id"]
                (sessions / f"{key}.db").touch()
                if listed:
                    listing.append(f"{key}  2.1 MB  2026-12-10 00:39  {listed}  (untitled)")

            add(1, title="\t", preview="Next\tstep", last_modified_time="1970-01-01T00:01:00Z")
            add(2, worktree, title="", last_modified_time="1970-01-01 01:02:00.100001+01:00")
            add(3, checkout / "pkg", title="Build\nnow\x1b[0m" + "!" * 100)
            add(4, listed="active")
            add(5, listed=None)
            add(6, status="CASCADE_RUN_STATUS_RUNNING")
            add(7, nesting_depth=1)
            add(8, parent_conversation_id=session_id(1))
            add(9, not_fully_idle=1)
            add(10, killed=1)
            add(11, step_count=0)
            add(12, conversation_id="partial")
            add(13, last_modified_time="yesterday")
            add(14, last_modified_time="2026-12-12 12:12:12")
            add(15)
            (sessions / f"{session_id(15)}.db").unlink()
            add(16, listed="active")
            listing.append(listing[-1].replace("active", "idle"))
            add(17)
            add(17, worktree, listed=None)
            add(18)
            linked = sessions / f"{session_id(18)}.db"
            linked.unlink()
            linked.symlink_to(sessions / f"{session_id(1)}.db")
            for number, path in enumerate((
                repo, other, home, checkout / "missing", checkout / "bad\tpath",
                checkout / "link", checkout / "file", checkout / ".." / "a b",
            ), 20):
                add(number, path)
            uri = checkout.as_uri()
            for number, uris in enumerate((
                "invalid", None, json.dumps(uri), "[]", "[null]",
                json.dumps([uri, worktree.as_uri()]), json.dumps([uri.replace("file:", "ssh:")]),
                json.dumps([uri.replace("file://", "file://other")]), json.dumps([uri + "?x"]),
            ), 30):
                add(number, workspace_uris=uris)
            db.commit()
            expected = (
                f"{session_id(3)}\t{checkout}/pkg\t300\tBuild now [0m{'!' * 87}\n"
                f"{session_id(2)}\t{worktree}\t120\tAgy session\n"
                f"{session_id(1)}\t{checkout}\t60\tNext step\n"
            )
            assert (found := run()) == expected, (found, expected)
            del listing[:2]
            assert run() == expected
            for number in range(40, 71):
                add(number, last_modified_time=f"1970-01-01 00:00:{number - 40:02}+00:00")
            # A long history in one nested folder must leave time to find an
            # even older session in another checkout.
            for number in range(100, 100 + 4096):
                add(number, checkout / "pkg", last_modified_time="1970-01-01T00:00:01Z")
            add(5000, worktree, last_modified_time="1970-01-01T00:00:00Z")
            db.commit()
            # Keep 30 candidates per checkout until the Git scan rejects stale ones.
            expected += "".join(
                f"{session_id(n)}\t{checkout}\t{n - 40}\tTitle\n" for n in range(70, 42, -1)
            )
            expected += f"{session_id(5000)}\t{worktree}\t0\tTitle\n"
            before = summaries.read_bytes()
            assert (found := run("history")) == expected, (found, expected)
            assert summaries.read_bytes() == before
            # Exact takes the sessions of the folder itself, which needs no Git
            # checkout, and not those of its subfolders.
            notes = home / "notes"
            (notes / "sub").mkdir(parents=True)
            add(6000, notes, last_modified_time="1970-01-01T00:00:02Z")
            add(6001, notes / "sub")
            db.commit()
            assert (found := run(dirs=["--exact", notes])) == f"{session_id(6000)}\t{notes}\t2\tTitle\n", found
            db.execute("BEGIN EXCLUSIVE")
            assert run() == ""
        assert run(dirs=[]) == ""
        for mode in ("error", "slow"):
            assert run(mode) == "", mode
        pid = int((home / "slow.pid").read_text())
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            pass
        else:
            raise AssertionError(f"timed-out agy process {pid} still runs")
        listing[0] = "unrecognized header"
        assert run() == ""
        listing[0] = "ID SIZE MODIFIED STATUS TITLE"
        agy.rename(home / "missing")
        assert run() == ""
        (home / "missing").rename(agy)
        summaries.write_text("broken")
        assert run() == ""
    print("cs agy session reader: all checks passed")


if __name__ == "__main__":
    main()

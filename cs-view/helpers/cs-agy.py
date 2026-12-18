"""Print recent agy sessions as id, cwd, update time and title in tab-separated rows."""

import json
import re
import signal
import sqlite3
import subprocess as sp
import sys
from collections import Counter
from contextlib import closing
from datetime import datetime
from functools import cache
from pathlib import Path
from urllib.parse import unquote

PER_CHECKOUT = 30
TIMEOUT = 2
LIST_ROW = re.compile(
    r"([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\s+"
    r"\d+(?:\.\d+)?\s+[kKMGT]?B\s+\d{4}-\d\d-\d\d\s+\d\d:\d\d\s+(\w+)(?:\s|$)"
)


class DeadlineReached(Exception):
    pass


def timed_out(_signum, _frame):
    raise DeadlineReached


def idle_sessions():
    result = sp.run(
        ["agy", "conversations", "list", "--limit", "0", "--sort", "age"],
        stdin=sp.DEVNULL, stdout=sp.PIPE, stderr=sp.DEVNULL,
        check=True, encoding="utf-8",
    )
    lines = iter(result.stdout.splitlines())
    header = ["ID", "SIZE", "MODIFIED", "STATUS", "TITLE"]
    if not any(line.split() == header for line in lines):
        return set()
    idle = {}
    for line in lines:
        match = LIST_ROW.match(line)
        if match:
            key, status = match.groups()
            idle[key] = status == "idle" and key not in idle
    return {key for key in idle if idle[key]}


# Exact takes only a session of a folder itself, which need not be a Git
# checkout, so that those of its subfolders do not count toward the limit.
@cache
def workspace(raw, checkouts, exact):
    uris = json.loads(raw)
    if not isinstance(uris, list) or len(uris) != 1 or not isinstance(uris[0], str):
        return None
    uri = uris[0]
    if not uri.startswith("file:///") or re.search(r"[?#]|%(?![0-9A-Fa-f]{2})", uri):
        return None
    cwd = unquote(uri.removeprefix("file://"), errors="strict")
    path = Path(cwd)
    if not cwd.isprintable() or ".." in path.parts:
        return None
    roots = checkouts.intersection((path,) if exact else (path, *path.parents))
    if len(roots) != 1:
        return None
    (root,) = roots
    git = root / ".git"
    if root.is_symlink() or not (exact or git.is_dir() or git.is_file()):
        return None
    if path.is_dir() and path.resolve(strict=True).is_relative_to(root.resolve(strict=True)):
        return root, path


def session_title(title, preview):
    for value in (title, preview):
        if isinstance(value, str):
            label = "".join(c if c.isprintable() else " " for c in value).strip()
            if label:
                return label[:100]
    return "Agy session"


def recent_sessions(checkouts, exact):
    state = Path.home() / ".gemini/antigravity-cli"
    summaries = state / "conversation_summaries.db"
    if not summaries.is_file() or summaries.is_symlink():
        return
    idle = idle_sessions()
    if not idle:
        return
    # The CLI supplies the resume IDs but omits the workspace. Require exactly
    # one idle top-level summary for each ID, even if the local schema changes.
    query = """
        SELECT conversation_id, workspace_uris, last_modified_time, title, preview
        FROM conversation_summaries GROUP BY conversation_id
        HAVING count(*) = 1 AND status = 'CASCADE_RUN_STATUS_IDLE'
           AND nesting_depth = 0 AND parent_conversation_id = ''
           AND not_fully_idle = 0 AND killed = 0
           AND typeof(step_count) = 'integer' AND step_count > 0
    """
    rows = []
    with closing(sqlite3.connect(summaries.as_uri() + "?mode=ro", uri=True, timeout=0.1)) as db:
        # Return to Python during long scans so the deadline signal can interrupt SQLite.
        db.set_progress_handler(lambda: 0, 1000)
        for key, raw, modified, title, preview in db.execute(query):
            if key not in idle or not isinstance(modified, str):
                continue
            try:
                updated = datetime.fromisoformat(modified.replace("Z", "+00:00"))
                if updated.tzinfo is None or updated.timestamp() < 0:
                    continue
                rows.append((updated, key, raw, title, preview))
            except (OSError, ValueError, OverflowError):
                continue
    # Only the parallel Git scan knows which checkouts still work. Keep enough
    # candidates from each one for the picker to fill its limit after that scan.
    counts = Counter()
    for updated, key, raw, title, preview in sorted(rows, reverse=True):
        try:
            target = workspace(raw, checkouts, exact)
            if not target:
                continue
            root, cwd = target
            if counts[root] >= PER_CHECKOUT:
                continue
            session = state / "conversations" / f"{key}.db"
            if not session.is_file() or session.is_symlink():
                continue
        except (OSError, TypeError, ValueError, RecursionError):
            continue
        counts[root] += 1
        yield updated, key, cwd, session_title(title, preview)


def main(args):
    exact = args[:1] == ["--exact"]
    folders = args[1:] if exact else args
    # One alarm covers the CLI, the index and the filesystem checks.
    signal.signal(signal.SIGALRM, timed_out)
    try:
        signal.alarm(TIMEOUT)
        for updated, key, cwd, title in recent_sessions(frozenset(map(Path, folders)), exact):
            row = f"{key}\t{cwd}\t{int(updated.timestamp())}\t{title}\n"
            sys.stdout.buffer.write(row.encode())
    finally:
        signal.alarm(0)


if __name__ == "__main__" and sys.argv[1:]:
    try:
        main(sys.argv[1:])
    except (DeadlineReached, KeyboardInterrupt, OSError, ValueError, sp.SubprocessError, sqlite3.Error):
        pass

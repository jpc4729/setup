"""Exercise the Claude Code report on synthetic transcripts and isolated homes."""

import json
import os
import runpy
import subprocess
import sys
import tempfile
import time
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "bin/agent-stats"
START = "2026-11-01T00:05:00.000Z"
BRIEF = "Workbench worker task: fix.\n\nBrief: /r/b.md. Report: /r/fix.a1.r1.md. Coordinator: t1. Mode: send."
TAGGED = f'<hc from="t1">Your task.\n{BRIEF}</hc>'
HANDOFF = "Workbench reviewer task: check.\n\nContext.\n\nBrief: /r/b.md. Workbench depth: 1. Model: default. Effort: high."
OWNED = BRIEF + " Workbench depth: 2. Model: template default. Effort: template default. Owns: /r/a b.md, /r/src."


def record(kind, ts, **extra):
    return json.dumps({"type": kind, "timestamp": f"2026-11-01T00:{ts}.000Z", **extra})


def user(ts, content, **extra):
    return record("user", ts, message={"content": content}, **extra)


def queued(ts, uid, text, origin="human"):
    attachment = {"type": "queued_command", "origin": {"kind": origin}, "prompt": text}
    return record("attachment", ts, uuid=uid, attachment=attachment)


def reply(ts, rid, text="ok", out=0, stop="end_turn"):
    message = {
        "content": [{"type": "text", "text": text}],
        "model": "claude-opus-5-5",
        "usage": {"output_tokens": out},
        "stop_reason": stop,
    }
    return record("assistant", ts, requestId=rid, message=message)


def check_queue_copies(scan, folder):
    # One profile holds the queue and its delivery. The other has only the delivery.
    full, part = folder / "full.jsonl", folder / "delivery.jsonl"
    text = "That is wrong."
    for uid in ("u", "q"):
        delivery = user("07:01", text, uuid=uid)
        repeat = user("07:02", text, uuid="repeat")
        full.write_text("\n".join([queued("07:00", "q", text), delivery, repeat]) + "\n")
        part.write_text(delivery + "\n")
        for first, other in ((full, part), (part, full)):
            prompts = scan(first, True, START, [other])["prompts"]
            assert prompts == {"q": True, "repeat": True}, (uid, first, prompts)


def check_prompts(scan, folder):
    path = folder / "prompts.jsonl"
    pasted = '<pasted_content id="1234">' + "wrong\n" * 200 + '</pasted_content id="1234">'
    tagged = "<pasted_content-42>wrong</pasted_content-42>"
    image = {"type": "image", "source": {}}
    lines = [
        user("06:00", pasted + "\nUndo that.", uuid="tail"),
        user("06:01", tagged + "\nExplain.", uuid="plain"),
        user("06:02", pasted + tagged, uuid="only"),
        user("06:03", "wrong " * 120, uuid="long"),
        user("06:04", [{"type": "text", "text": "Revert."}, image], uuid="pic"),
        user("06:05", [image]),
        user("06:06", [{"type": "tool_result", "content": "ok"}]),
        user("06:07", "Summary.", isCompactSummary=True),
        queued("06:08", "auto", "Agent t1 finished.", origin="task-notification"),
        queued("07:00", "one", "Continue."),
        queued("07:01", "two", "Stop."),
        user("07:02", "Continue.", uuid="first-delivery"),
        user("07:03", "Stop.", uuid="second-delivery"),
        user("07:04", "Continue.", uuid="repeat"),
        queued("08:00", "alone", "Continue."),
        reply("09:00", "a"),
        user("10:00", "Continue.", uuid="later"),
    ]
    path.write_text("\n".join(lines) + "\n")
    prompts = scan(path, True, START)["prompts"]
    assert prompts == {
        "tail": True, "plain": False, "long": False, "pic": True,
        "one": False, "two": False, "repeat": False, "alone": False, "later": False,
    }, prompts

    extra = folder / "other.jsonl"
    extra.write_text("null\n" + user("11:00", "Go.", uuid="extra") + "\n{")
    result = scan(path, True, START, [extra, folder / "gone.jsonl"])
    assert result["unread"] == 1 and set(result["prompts"]) == {*prompts, "extra"}, result


def check_workbench(scan, folder):
    path = folder / "worker.jsonl"
    launches = (
        BRIEF, HANDOFF, TAGGED, OWNED,
        OWNED.replace("a b.md, /r/src", "2. Project overview"),
        OWNED.replace("a b.md, /r/src", "Dr. Smith.md"),
    )
    for launch in launches:
        for suffix in ("", " Why did this fail?", " Fix README.md.", " Check /r/src.", " Owns: this, please.", f"\n\nCompare.\n\n{BRIEF}"):
            path.write_text(user("06:00", launch + suffix) + "\n")
            result = scan(path, True, START)
            assert result["workbench"] == (not suffix), (launch, suffix, result)
            assert len(result["prompts"]) == int(bool(suffix)), (launch, suffix, result)
    path.write_text(user("00:00", TAGGED) + "\n" + reply("10:00", "w") + "\n")
    result = scan(path, True, START)
    assert result["workbench"] and result["active"] == 300, result
    path.write_text(user("06:00", "Look.") + "\n" + user("07:00", BRIEF) + "\n")
    result = scan(path, True, START)
    assert not result["workbench"] and len(result["prompts"]) == 2, result


def check_interruption(scan, folder):
    path = folder / "interrupted.jsonl"
    lines = [
        user("00:00", "Fix it."),
        user("01:00", [{"type": "text", "text": "[Request interrupted by user]"}]),
        user("50:00", "Continue."),
        reply("51:00", "a"),
    ]
    path.write_text("\n".join(lines) + "\n")
    for main in (False, True):
        active = [scan(path, main, start)["active"] for start in ("2026-11-01T00:00:00.000Z", START)]
        assert active == [120, 60], (main, active)


def check_report(home):
    # Use a complete hour in the one-day window regardless of the local time zone.
    today = time.strftime("%Y-%m-%dT%H", time.gmtime(time.time() - 2 * 3600))

    def write(path, lines):
        path = home / path
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("\n".join(lines).replace("2026-11-01T00", today) + "\n")

    # Two profiles share a prefix and then continue independently. The larger
    # copy has the later verdict. The same request has multiple usage updates.
    shared = user("00:00", "Start.", uuid="shared", sessionId="s")
    spawn = {"type": "tool_use", "name": "Agent", "input": {"subagent_type": "verifier"}}
    for profile, start, end, verdict in (
        (".claude", "10:00", "13:00", "not ready"),
        (".claude-b", "40:00", "44:00", "ready | checked all claims"),
    ):
        project = f"{profile}/projects/p"
        write(f"{project}/s.jsonl", [
            shared,
            record("assistant", "01:00", message={"content": [spawn], "stop_reason": "tool_use"}),
            reply("02:00", "r1"),
            user(start, "Continue.", uuid=profile),
            reply(end, profile, out=10, stop=None),
            reply(end, profile, out=1_000_000, stop=None),
            reply(end, profile, out=50),
        ])
        write(f"{project}/s/subagents/agent-v.jsonl", [
            shared, reply("02:00", "v1"),
            user(start, "Verify."),
            reply(end, f"v-{profile}", f"VERDICT: {verdict}"),
        ])
        write(f"{project}/s/subagents/agent-v.meta.json", ['{"agentType":"verifier"}'])
        write(f"{project}/worker.jsonl", [user("00:00", BRIEF), reply("03:00", "w")])

    # A fork continues the original scout. Only its first copy has valid metadata.
    original = [shared, reply("03:00", "a1")]
    write(".claude/projects/p/s/subagents/agent-a.jsonl", original)
    write(".claude/projects/p/s/subagents/agent-a.meta.json", ['{"agentType":"scout"}'])
    write("custom/projects/p/fork/subagents/agent-a.jsonl", [
        *original,
        user("10:00", "Continue.", sessionId="fork"),
        reply("12:00", "a2"),
    ])
    write("custom/projects/p/fork/subagents/agent-a.meta.json", ["null"])
    env = {"HOME": str(home), "CLAUDE_CONFIG_DIR": str(home / "custom"), "PATH": os.environ["PATH"]}
    report = subprocess.run(
        [sys.executable, "-I", str(SCRIPT), "1"], env=env, capture_output=True, text=True, check=True,
    ).stdout
    assert "Codex" not in report, report
    for part in (
        "1. Sessions 1, human prompts 3 (3.0 per session), $40 at API list price",
        "   workbench                1    3.0",
        "   verifier                 1    9.0",
        "   scout                    1    5.0",
        "3. Main session requests 3, output 2.0M tokens, $40 at list price",
        "sessions that started a verifier 1/1 (100%)",
        "subagent runs median 2, p90 2 in 1 sessions",
        "5a. Verifier first verdict of 1: not ready 100% (1), ready 0% (0), none 0; last verdict not ready 0% (0)",
    ):
        assert part in report, (part, report)


if __name__ == "__main__":
    scan = runpy.run_path(str(SCRIPT))["scan"]
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        check_queue_copies(scan, folder)
        check_prompts(scan, folder)
        check_workbench(scan, folder)
        check_interruption(scan, folder)
        check_report(folder / "home")
    print("agent-stats: Claude Code checks passed")

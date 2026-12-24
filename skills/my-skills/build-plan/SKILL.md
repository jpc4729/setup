---
name: build-plan
description: "Plan and build complex work whose parts must each pass before the next, or resume a plan. Main session only."
argument-hint: "[request or plan path]"
---

# Build a plan

Keep planner and worker briefs short. Cite files as `path:line` without copying their contents.

1. If the user gives a plan, go to step 2. Else give a fresh `planner` the user's exact request, the facts you found and the decisions. In Claude Code, never override its model or effort. If it returns `NO PLAN:`, do the single ticket yourself, or for `plan only`, show it and stop.
2. Show the user the plan path and each ticket as `T2 <what it achieves> (after T1)`. Stop here for `plan only`. Else go on without waiting.
3. If the work will get a `verifier` and the plan has no claims, add them under `## Claims`, as `C1 (T2): <claim>`. A read or a run must be able to prove each one false.
4. A ticket is ready when it has `Status: open` and each ticket in its `After:` is done. With no `After:` line, wait for all earlier tickets. For each ready ticket, give one fresh `worker` the plan path, ticket number, files and claims. Start independent tickets together.
5. Read each report and run the ticket's check yourself. After two or more tickets, also run the type check or build over all their files. Send a failure to the worker that caused it, or for a conflict to the worker of the later ticket, with the command and only the lines that show the failure.
6. When these checks pass, set `Status: done` and add a `Result:` line with what changed and the files.
7. If the approach must change, give a fresh `planner` the plan path, the failing tickets and the check output. Change only open tickets.

After a compaction, read the plan and the changed files again. Delete a plan only when the user asks.

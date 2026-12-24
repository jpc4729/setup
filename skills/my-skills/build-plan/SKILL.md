---
name: build-plan
description: "Plan and build complex work whose parts must each pass before the next, or resume a plan. Main session only."
argument-hint: "[request or plan path]"
---

# Plan

If the user gives a plan, go to Build.
Give a fresh `planner` the user's exact request, the facts as `path:line` and the decisions. If it returns `NO PLAN:`, do that ticket yourself, or for `plan only`, show it and stop.
Show the plan path and each ticket with what it waits for. Stop here for `plan only`.

# Build

If a `verifier` will check the work and the plan has no `## Claims`, add them, one line each as `C1 (T2): <claim>`. A read or a run must be able to prove each one false.
A ticket is ready when it is open and each ticket in its `After:` is done. With no `After:`, it waits for all earlier tickets.
Give each ready ticket to one fresh `worker` with the plan path, its files and its claims. Start independent tickets together.
Run each ticket's check yourself, then build or type check all finished tickets together. Send a failure to the worker that caused it, with the command and only the lines that show it.
When the checks pass, set `Status: done` and add a `Result:` line with what changed and the files.
If the approach must change, give a fresh `planner` the plan path and the failing output. Change only open tickets.
After a compaction, read the plan and the changed files again. Delete a plan only when the user asks.

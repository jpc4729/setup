# Build a plan

Step 3 of `CLAUDE.md` points here when the `planner` wrote a plan.

- Give each ticket to a new `worker` when the tickets in its `After:` line are done (with no `After:` line, each ticket before it). Start the workers of all ready tickets in one message.
- When they all return, run the check of each ticket yourself, and when two or more ran, also the repo's type check or build over all their files. Read the worker's report, not its diff.
- When a worker returns for a decision, answer it in the same worker with SendMessage. When a check fails, send its output once the same way to the worker whose change caused it, or, when two changes conflict, to the worker of the later ticket.
- When all checks of the batch pass, set each ticket's `Status:` to `done` and add a `Result:` line under it: what changed and the changed files.
- When tickets still fail after that, set each other ticket of the batch whose check passes to `done` with its `Result:` line, then start one new `planner` to change the failing tickets. If one fails again, stop and report.
- Name a ticket by its number and its words.
- After a compaction, read the plan file and the changed files again before you go on.

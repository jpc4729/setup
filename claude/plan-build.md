# Build a plan

- Start only tickets with `Status: open` and no worker already on them. Use each ticket's number and heading. A ticket is ready when all tickets in `After:` are done. `After: none` means no dependencies. If the line is missing, wait for all earlier tickets.
- Give each ready ticket to one fresh `worker`, native or via the `workbench` skill. Choose by task size as your main rules say. Start independent tickets together within the limits. Queue excess Workbench tickets for the next free slots. Wait when files overlap.
- Give each worker the plan path, ticket number and files it owns. Resolve questions from the request, repo and prior decisions. Reply to the same worker with your native tool or `herd.py send` for a Workbench worker.
- Read each report and run the ticket's check yourself. Save the full diff for step 5. For two or more tickets, also run the repo's type check or build across all their files.
- Send a failed check's command and the lines that show the failure, not its whole output, to the same worker that caused it. For a conflict, use the worker for the later ticket. Investigate the cause and rerun affected checks after fixes.
- Mark each ticket that passes its own and relevant shared checks `Status: done`. Add a `Result:` line below it with what changed and the files. Stop completed Workbench workers as needed to start queued tickets. Keep failing tickets open.
- If the approach must change, give a fresh `planner` the plan path, failing tickets and check output. Revise only open tickets. Continue while evidence supports a safe next step. Otherwise report the blocker and what you tried.
- After compaction, reread the plan and changed files before continuing.

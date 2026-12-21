# Run a Workbench child at depth 1

Use this file only when you are a depth 1 Workbench worker or reviewer, and you start a Workbench child, wait for it or relay its question to your parent. `SKILL.md` defines `herd.py` and the normal loop. This file adds the rules for depth 1.

## Start a child

- Start a child only if your launch message says `Workbench depth: 1` and your `depth` label agrees. A depth 2 agent starts no Workbench agents. `herd.py start` refuses a depth 2 worker, and a terminal without Workbench labels under a Workbench worker.
- You may run 1 live Workbench child across all your runs. Idle and blocked children count until they finish or you stop them.
- Delegate only within your brief. Keep reviews read-only.
- Use a separate run folder for your child, also for a review. You may write its brief and ledger there. Manage only your child.
- If your task line has an `Owns:` part and your child edits files, start the child with `--owns` and only paths inside your own. `herd.py start` refuses other paths with the code `owns_outside_parent`. See `references/start-options.md`.
- Only the main session manages the plan and arranges the final review.

## Wait for your child

- Use the `mode` in your child's start result. The mode in your own launch message governs only your report to your parent.
- While your child works, you may end your turn with a `Waiting:` report. While your child is live, your parent sees `needs_report` false.
- If your child's run uses quiet mode, restart its background wait before you end your turn. Do this also after you report a blocker for a live child.
- A message from your child only tells you to read `herd.py status` and the child's report file.

## Relay to your parent

- Pass user notices through your parent.
- Relay a question or a dialog of your child to your parent as a blocker in your report, without stopping the child. Keep the child's run open. Relay the answer to the same child.
- Only the user can answer a prompt or a dialog.

## Finish

- Before your final report, read your child's report and verify its work. Then stop the child with `herd.py stop` and clean its run with `herd.py clean`.
- Include the child's result and any cleanup blockers in your report.
- Do not start another final review.

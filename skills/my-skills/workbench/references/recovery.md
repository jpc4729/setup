# When in doubt

Do not guess and do not retry. Read the screen with `hc read <terminal> --lines 40`, then run `herd.py status --run <folder>`.
hc has only the states `live` and `finished`. When hc gives no answer, `herd.py` gives an error and the worker's state is unknown. Give a task to a new owner only after its worker finished or you stopped it.
`effects: none` means that no worker changed. `effects: unknown` means that the request can have arrived. After an uncertain send, follow the worker's `next`. Send the file again with `--text-file` only if the turn ended without a report and the screen does not show the line `Message <n>: <message file>. Report: <report file>.`
A wait that failed can have taken news, so run `herd.py status` before the next one. After `wait_running`, use the wait that runs.

# A start fails

After two failed starts, `herd.py` refuses the task. Tell the user the reason and do not start it again. A refusal for a limit or for owned paths is not a failed start.
If Workbench is unavailable, give tasks that have not started to native workers and say so. If the user asked for Workbench only or for one tool, report the blocker instead.

# A worker is blocked or silent

Only the user can answer a prompt or a dialog. Tell them what it asks.
Never stop a worker only because it is silent. If it is stalled, tell the user what the screen shows, once for each notice. If it waits idle and nothing of its work still runs, ask it for its report.

# A worker fails or exits

If its current report exists, check that report and do not restart. Else read the screen and the diff of its files.
After an error, send the fix or a retry. If it exited in mid-work, resume it once with `herd.py resume --run <folder> <name> '<text>'`.
If that fails, stop it and start once more. First add `Earlier attempt` to the brief, with the old report path, the decisions and what failed. After that, tell the user.
At a usage limit, write the reset time in `logs/run.md` and tell the user. Keep the worker, send it nothing, and go on only when the user says so.

# Find your runs again

After a restart or `/clear`, run `herd.py runs`. Clean an idle folder only if it is from this session or the user says so.

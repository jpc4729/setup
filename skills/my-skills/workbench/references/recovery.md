# Recover from failures

`SKILL.md` defines `herd.py` and the normal loop.

## Know the state of a worker

- A worker is live, finished or unknown. It is live while its terminal runs, also when it is idle or blocked. It is finished when its terminal exited or you stopped it. Its state is unknown when a start, send, status read or stop did not confirm a result.
- Restart a task or give it to a new owner only after its worker is finished or you stopped it yourself. Never reassign a task while its worker may still be active.
- If the state is unknown, read the worker's screen with `hc read <terminal> --lines 40` and run `herd.py status --run <run folder>` again. Do not guess the state.
- An unknown worker state blocks `herd.py clean`. Keep the run folder and report its `blockers`.
- hc has only the states `live` and `finished`. `unknown` is the word of `herd.py` and this guide for a worker when hc gives no answer: an hc error, no terminal snapshot, a timeout, or `not_found` for a worker that you did not remove. A snapshot in which a terminal lacks a field that `herd.py` reads is also no answer: the error names the field, and each command stops before it changes a terminal. Tell the user. `references/limits.md` lists the fields.
- When hc gives no answer, `herd.py` gives no worker row. It gives an error with `next` and `effects`. With `effects: unknown`, the request can have reached the worker.
- `effects` describes the requested operation. Even with `effects: none` or a failed command, `herd.py` can write to Claude Code and Codex [prompt history](limits.md#prompt-history) before and after the operation. A locked or unreadable history can wait until the next command. Only `start --dry-run` skips both cleanups.

## An hc call times out

- `herd.py` gives each hc call 30 seconds and each `hc events` snapshot 15 seconds. `hc wait` gets its own timeout plus 30 seconds, and `hc interrupt` its 10 second watch plus 30 seconds.
- After a timeout, do not retry. Read the worker's screen with `hc read <terminal> --lines 40` and run `herd.py status --run <run folder>`.
- A timeout of `hc get`, `hc exec` or `hc events` before the launch gives `effects: none`. An `hc events` snapshot that is missing or has an invalid terminal record gives `effects: none` in each command, also in `stop` and `clean`: tell the user that hc gave an unexpected record, and give the error. `slots` does the same for a bad record of a holder. A wait that already took news gives that news in `wait` with the error: tell the user, and do not wait again for that news. Only a timeout after hc can have changed a terminal gives `effects: unknown`. Then a start, send or resume keeps its attempt or round, so a later status reads the correct report file.
- After a send with `effects: unknown`, status gives the message file as `unconfirmed_message` until the next send or the worker's next turn. After a new turn, the line can have left the screen, so `next` asks only for the report. If the worker's turn ended without a report, its `next` tells you to read the screen. If the screen does not show the line `Message <n>: <message file>. Report: <report file>.`, the worker did not get the message: send it again with `herd.py send --run <run folder> <name> --text-file <message file>`. Do not ask for a report of a message that the worker did not get.
- A wait that timed out, or that failed in another way after hc started it, can have taken news. It gives `effects: unknown`. Run `herd.py status` before the next wait. Do not assume that there was no news.
- A stop continues after a timeout of one worker. That worker shows `removed: false`. Read its screen, then stop it again.
- The lock of `herd.py` ends with its process, also after a timeout.

## A second wait is refused

- `herd.py wait` refuses a second wait of the same coordinator with the code `wait_running`. Do not start another wait. Use the result of the wait that runs.
- The lock ends when the first wait ends. No old lock stays.
- The lock is a file in `~/.local/state/herd/locks`. Each shell of the user finds the same lock, also with another `TMPDIR`.

## A start fails or is uncertain

- If a launch is uncertain, check `herd.py status --run <run folder>` and the terminal before any retry or reassignment.
- A worker without a status 2 minutes after its start shows `silent_start: true`, and `herd.py wait` then ends early. It can be at a startup screen: do its `next` step.
- If status shows `start_unconfirmed: true`, the worker's first turn did not start in 10 minutes. hc counts a turn only when the status leaves `working`, so a worker with the status `working` is never unconfirmed. Read its screen with `hc read <terminal> --lines 40` and tell the user what it shows.
- A Workbench limit refusal, with the code `workbench_limit`, is not a failed start. `references/limits.md` gives the steps.
- `herd.py` counts the failed starts of each task in `logs/failed-starts.json`, so the count stays after a restart. A failed start is an attempt whose terminal finished before the worker wrote any report in that attempt.
- These are not failed starts: a report in any round of the attempt, also a `Blocked` or `Waiting:` report, a stop by `herd.py`, a terminal that hc ended with the reason `server_stop` or `stopped_by_restart` or that ended with `host_shutdown`, a handoff or kept worker, and a terminal that a resume replaced. A launch that hc refused, or an hc call that failed before a terminal started, reached no terminal and is not a failed start either. A dry run records nothing.
- After two failed starts of a task in a run, `herd.py start` refuses the task with the code `failed_starts`. The error gives each failure and its kind, `exited_without_report`. Tell the user the reason. Do not start the task again.

## A send is held

- `herd.py send` refuses a worker that cannot take a message now. The error gives `sent: false` and the `hold`. It wrote no message file and typed nothing.
- `blocked`: the worker shows a prompt or a dialog. Read the screen and tell the user what it asks. Only the user can answer a prompt or a dialog.
- `no_first_turn`: the worker's first turn has not started, and its status is not `working` or `error`. The `next` step gives the way to wait until it starts.
- `no_status`: the worker's status is empty after its first turn. Claude's agent view does this, and hc would type the text into that view, where it starts a new session. Read the screen. Send when `herd.py status` shows a status again.
- `exited`: the worker's terminal finished. Read its report with `herd.py status`. A new start is a new attempt.
- `send` also refuses a worker that belongs to the user. Do not send to it.

## Workbench is unavailable

- Use a native worker for each affected task that has not started. Skip setup if no task will use Workbench.
- When the user requested Workbench, report the reason and the fallback.
- If the user requires a specific tool or Workbench only, report the blocker instead of substituting another tool.

## A worker has an error or exits

- If the current report file exists and the worker then exited or had an error, verify that report. Do not restart the worker.
- A finished worker without its current report file shows `exited_without_report: true` and its `exit_code`. Read its screen and check its owned files, then stop it with `herd.py stop --run <run folder> <name>`.
- A finished worker with only a `Waiting:` report also shows `exited_without_report: true`: its work did not finish. Read its screen and check its owned files. Then resume it once, or stop it and restart the task.
- The status `error` ends a turn, for example after an API error or at a usage limit. `msg` gives what the program says about it.
- After an error or an exit, read the screen. After an error, you can send the worker the fix or a retry with `herd.py send`.
- If the worker exited mid-work and you did not stop it, you can resume it once. See the resume section below.
- To start a new worker on the same brief, which you do once at most, first stop the old one with `herd.py stop --run <run folder> <name>`. Add `--force` if its turn has not ended. Before the start, add the `Earlier attempt` section to the brief: the old report path, the decisions made and what failed. The new start is a new attempt with its own report files.
- If you cannot restart the task, tell the user.

## Resume a worker that exited

- Use `herd.py resume --run <run folder> <name> '<text>'` when a worker exited mid-work without its report, and you did not stop it. Give the text that tells it to continue, once. For a long text, give `--text-file <file>` in place of the text.
- The resume opens the same session in a new terminal with the same name and a new round of the same attempt. The text goes in a message file, as for a send. If the old terminal remains, status shows only its replacement once `hc` confirms the launch or lists the replacement. Until then, the old terminal stays visible. Stop still removes both terminals.
- A resume passes the current rules again. Claude uses them at once, and Codex after its next compaction. Grok keeps the rules of the start. Thus the message of a resume names the current mode, and for Codex and Grok it also gives the delivery step.
- A resume takes a slot. It is refused at the Workbench limit with the code `workbench_limit`.
- Each attempt has one resume. A file in the run claims it before the start. A second resume is refused with the code `resumed`. Do not resume again. A resume that fails before its terminal starts frees the claim, so you can correct the cause and run it again. A resume with the code `lost` keeps the claim, so a second resume gets the code `resumed`.
- `herd.py resume` refuses a live worker, a worker that belongs to the user and a worker that you stopped. `herd.py stop` removes the workers that it stops, so a stopped worker cannot be resumed. It also refuses a worker whose folder is gone.
- If the result has the code `lost`, `herd.py` found no session id or more than one session, in `sessions`. It never guesses. Tell the user. Then add the `Earlier attempt` section to the brief and start a new attempt.
- The result gives the new `terminal`, the `session`, the `round`, the `report` file and `old_terminal_removed`. `herd.py` removes the old finished terminal, so a stop by name reaches only the new one. The old terminal is not a failed start.
- Claude and Grok get a session id at start. `herd.py` finds a Codex session from the session file whose first user message holds the attempt's task line, with its brief and first report file. A session that only mentions the report file, such as your own session, does not match.

## Stop a depth 1 worker with its child

- Without `--force`, `herd.py stop` refuses a worker that has a live Workbench child.
- `herd.py stop --force` also ends the live Workbench children of a depth 1 worker. The result lists each child in `children` with its name, terminal, parent, state, status and run folder.
- When hc shows a child finished, clean its run with the child's `next` step: `herd.py clean --run <child run>`. The cleanup also removes the finished child from hc.

## Find your runs again

- After a restart or `/clear`, run `herd.py runs`. It lists the runs of your Workbench children that hc still shows, live and finished. It changes no worker or run.
- For each run, the result gives the run folder, `folder_exists`, `ledger`, `live` and its `workers` with their state, status and `released`. The `live` count includes workers that hold a slot. The `ledger` field is true only if the folder has its own `logs/run.md`. Neither `logs` nor `run.md` can be a link.
- A stop removes its workers from hc, so `runs` does not show a run whose workers you stopped. For such a run, read `idle_folders`: each run folder under `/tmp/agents` that no live worker of any coordinator uses, with `ledger`, `age_s`, the seconds since its `logs` folder last changed, and a `next` step that cleans it.
- An idle folder can belong to another session that still reads its reports. Clean it only when it is a run of this session, which your `logs/run.md` shows, or when the user tells you to. `herd.py clean` refuses a folder without `logs/run.md`: tell the user that folder.
- Before you restart the task of a finished worker, read the `git diff` of its owned files. It can have changed files before it exited.

## A worker stalls

- `herd.py status --full` gives `status_age_s`, the seconds since the worker's status last changed. Status shows `stalled: true` when the status stayed `working` for more than 30 minutes.
- A ready report comes before a stall: its `next` step tells you to handle the report. Else read the screen with `hc read <terminal> --lines 40`. Name what it shows: a background job, a model stall or a wait for a person. Tell the user once for each stall.
- When `status_age_s` reaches 7200, 2 hours, the worker's `next` gives the last stall notice, and status shows `last_stall_notice: true`. Tell the user once more that the worker worked 2 hours without a change.
- `herd.py status` and `herd.py wait` give the last stall notice once for each stall. They record it in `logs/<name>.a<attempt>.last-stall`. After that, `last_stall_notice` is false and the worker's `next` only tells you not to stop it.
- Never stop a worker only because it is silent.

## A worker waits idle

- Status shows `waiting_idle: true` for a live worker whose turn ended with a `Waiting:` report, that has no live Workbench child, and whose status did not change for more than 30 minutes. 30 minutes is the default wait: a full wait passed with no news from the worker.
- Read its screen with `hc read <terminal> --lines 40`. If a native subagent or a background command of the worker still runs, keep waiting. If the screen shows a usage limit, follow the section below.
- If nothing runs, send `Write your report file and report.` with `herd.py send`.
- Status shows `waiting_idle` at each read while the status does not change. Read the screen once for each wait that ends. Never stop a worker only because it waits.

## A worker hits a usage limit

- Record the reset time in `logs/run.md` and tell the user.
- Keep the worker and its slot. Send it no nudges, also when its `next` step names a send: `herd.py` does not read screens, so each such step tells you to read the screen first and not to send at a usage limit.
- Continue the work only when the user tells you to.

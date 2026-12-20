# Hand off, take over or interrupt a worker

Use this file only when the user asks you to hand off a worker, the user types in a worker's terminal or `herd.py status` shows `user_turns: true`, or you must stop a worker's turn to change its task. `SKILL.md` defines `herd.py` and the normal loop.

## Hand off a worker

- Use `herd.py start --handoff` only when the user asks for a worker that the user drives. Never choose a handoff yourself. Write its brief first, as for each start.
- Only the main session can hand off a worker. A handoff worker cannot start Workbench children.
- A handoff worker outlives your session. It owes you no report and sends you nothing.
- Its task line has no report file, coordinator or mode. The handoff rule comes last in its first message and replaces the report steps.
- It takes no slot. `herd.py status` lists it in `released`, not in `workers`. `herd.py wait` does not wait for it. `herd.py stop` skips a live handoff worker, and a stop by name refuses it. After its terminal finished, a stop with or without its name removes the terminal.
- A handoff worker is never a failed start.
- The start result gives `handoff: true` and the `terminal`. Give the user that terminal address. Only the user ends the worker.
- A live handoff worker blocks `herd.py clean` of its run. Keep the run folder until the user ends the worker.

## The user takes over a worker

- `herd.py status` shows `user_turns: true` when hc shows more turns than `herd.py` gave the worker. It is only a hint with false positives. A person who types adds turns. So do a turn that the agent starts itself, such as after its background wait ends, a dialog that the user answers mid-turn, and a queued send that ends two rounds in one turn.
- `user_turns` changes no `next` step, `owes`, `reclaimable` value, slot or stop. A worker from before report rounds always shows `user_turns: false`.
- If you think that the user works in the worker, read its screen. Ask the user before you send to the worker or stop it.
- If the user keeps the worker, run `herd.py keep --run <run folder> <name>`. Only `keep` protects the worker: then it takes no slot, status lists it in `released`, and stop skips or refuses it while it is live. Only the user ends it. After its terminal finished, a stop with or without its name removes the terminal. A kept worker is never a failed start.
- `keep` does not change the life of the terminal. `hc probe` shows `die_with_parent: true`, so a kept worker still ends when your session ends. Only `herd.py start --handoff` gives a worker that outlives your session.
- A live kept or handoff worker blocks `herd.py clean` of its run. Keep the run folder until the user ends the worker.

## Interrupt a worker's turn

- Use `herd.py send --run <run folder> <name> --interrupt '<text>'` only to stop a working turn that does the wrong work.
- `herd.py` presses the stop key only when the status is `working`. On another status it sends the text as an ordinary message. A blocked worker gets no key and no message.
- The result gives `interrupt`. `pressed` tells if `herd.py` pressed the key, and `interrupted: true` means that the turn stopped. If delivery succeeds, the text starts the next turn. Without a press, `reason` is `not_working` or `ignored_before`.
- If the stop key was pressed but the message was refused, the error gives `effects: applied`, `sent: false` and the interrupt outcome. Read the screen before sending the message without `--interrupt`.
- If the worker ignored the key, `herd.py` sends the text as an ordinary message. It never presses the key again for this attempt.
- If the worker exits at the stop key, `herd.py` sends nothing. The error gives `effects: applied`, `sent: false` and the `interrupt` outcome `exited`. Read the screen and run `herd.py status`. Then resume or restart the task as `references/recovery.md` says.
- If the result gives `effects: unknown`, the key can have been pressed. Do not retry. Read the screen and run `herd.py status`.

# Hand off a worker

Use `herd.py start --handoff` only when the user asks for a worker that they drive. Write its brief first. Only the main session can do this.
The worker uses the user's own settings, takes no slot, owes no report and outlives this session. Give the user its `terminal` address. Only the user ends it.

# The user takes over

`user_turns: true` is only a hint that the user typed in a worker, because background waits and dialogs also add turns. Read its screen, and ask the user before you send to it or stop it.
If the user keeps it, run `herd.py keep --run <folder> <name>`. It then takes no slot, but it still ends with this session.
A live handoff or kept worker blocks `herd.py clean`. Keep the run folder until the user ends the worker.

# Interrupt a turn

Use `herd.py send --run <folder> <name> --interrupt '<text>'` only to stop a turn that does the wrong work. It presses the stop key once, and only while the status is `working`.
After `effects: unknown` or `effects: applied` with `sent: false`, read the screen before you send again.

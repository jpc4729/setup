# Wait in send mode

Use this file only when the start result of your worker gives the mode `send`, as for a Codex coordinator. `SKILL.md` defines `herd.py` and the normal loop. In send mode, these rules replace the quiet mode rules of its Wait section. Its rules for messages, one wait per coordinator and `herd.py status` stay.

- Do not start a background wait. Codex does not wake when a background job ends.
- Before you end your turn, check `herd.py status --run <run folder>` and handle any reports already available.
- Each worker sends one line with only the head word of its report and the report file, in single quotes: `hc send <coordinator> '<head>. Report: <report file>'`. It sends nothing for a `Waiting:` report. By default hc tags the line with `<hc from="t7 name">...</hc>` and sends a note when a worker is blocked, has an error or exits.
- If delivery fails, the user can type `check worker reports` to wake you.
- On each wake, run `herd.py status --run <run folder>` and handle each worker that has news.
- A report can arrive before the turn ends. If the reporting worker is still working when you need to stop it or reply, run `hc wait <terminal> --timeout 5 --json` once in a tool call. Then recheck status and handle any new messages.
- If the turn is still active, check its screen and wait again in a separate call as needed. A normal turn end sends no further notice.

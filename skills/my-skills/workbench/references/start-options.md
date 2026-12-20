# See a launch first or add context at start

Use this file only when you want to see a launch before you start it, or you give a worker extra text from a file. `SKILL.md` defines `herd.py` and the normal loop.

## See a launch first

- Add `--dry-run` to a `herd.py start` command. It starts nothing, takes no slot and records nothing in the run.
- The result gives `argv`, the exact `hc run` command, and `message`, the worker's first message. It also gives the `attempt` and the `report` file that the start would use, with `effects: none`.
- A dry run checks what a start checks. It refuses a task that is already active, a start over the Workbench limit and a task with two failed starts.
- To start the worker, run the same command without `--dry-run`.

## Add context from a file

- Add `--context-file <file>` to a `herd.py start` command. The text of the file goes into the first message, between the rules for the worker's depth and the task line. All four tools take it.
- Put the task itself in the brief. Use a context file only for extra text, such as text that several workers share.
- `herd.py start` refuses a context file that it cannot read or that has only white space.

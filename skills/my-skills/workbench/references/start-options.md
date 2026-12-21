# See a launch first, add context or guard files at start

Use this file only when you want to see a launch before you start it, you give a worker extra text from a file, or a start or a resume gives the code `owns_overlap` or `owns_outside_parent`. `SKILL.md` defines `herd.py` and the normal loop.

## See a launch first

- Add `--dry-run` to a `herd.py start` command. It starts nothing, takes no slot and records nothing in the run.
- The result gives `argv`, the exact `hc run` command, and `message`, the worker's first message. It also gives the `attempt` and the `report` file that the start would use, with `effects: none`.
- A dry run checks what a start checks. It refuses a task that is already active, a start over the Workbench limit, a task with two failed starts and a path that a live worker owns.
- To start the worker, run the same command without `--dry-run`.

## Add context from a file

- Add `--context-file <file>` to a `herd.py start` command. The text of the file goes into the first message, between the rules for the worker's depth and the task line. All three tools take it.
- Put the task itself in the brief. Use a context file only for extra text, such as text that several workers share.
- `herd.py start` refuses a context file that it cannot read or that has only white space.

## Guard the files of a worker

- Add `--owns <path>` to a `herd.py start` command, once for each file or folder that the worker owns. A relative path starts at the worker's `--cwd`. A path can name a file that does not exist yet. `herd.py` resolves each link in the path and stores the paths in `logs/<name>.a<attempt>.owns.json` before it starts the worker.
- Two paths overlap when they are equal or one holds the other. The start compares your paths with the paths of each Workbench worker that is not finished: the workers of every coordinator, also a handoff or kept worker.
- The start refuses an overlap with the code `owns_overlap` and `effects: none`. This is not a failed start. The error lists `holders`: each worker with its `name`, `run`, `terminal`, `released` and the `paths` that overlap. Keep the task queued until each holder finished, or start it with paths that no holder owns. Stop only a worker that you started.
- The check runs under the lock of all starts, so two coordinators cannot get the same path at the same time.
- A depth 1 worker that has owned paths can give its child only paths inside them. The start refuses other paths with the code `owns_outside_parent` and `effects: none`. The error lists them in `paths` and gives the paths of the depth 1 worker in `parent_owns`.
- The result gives `owns`, the stored paths, and `unguarded`: each other live worker that started without `--owns`. `herd.py` cannot check the files of those workers. Keep their files out of the task.
- The first message of the worker gives the paths in the task line: `Owns: <path>, <path>.`
- `herd.py resume` checks the paths of its attempt again and refuses an overlap in the same way. A refused resume does not use up the resume.
- A start without `--owns` is not checked and owns nothing.
- `herd.py ack` stores the state of the owned paths, and status then shows `work_changed`. `references/limits.md` gives what this state is.

# See a launch first

Add `--dry-run` to `herd.py start` to see the command, the rules and the first message. It runs the same checks, starts nothing and takes no slot.

# Add shared context

Add `--context-file <file>` for text that several workers share. The task itself goes in the brief.

# Guard the files of a worker

Give `--owns <path>` once for each file or folder. The path can be new, and a relative one starts at `--cwd`.
The code `owns_overlap` means that a live worker of any coordinator owns a path. Keep the task queued until each worker in `holders` finished, or use other paths.
The code `owns_outside_parent` means that a child asked for a path outside its parent's paths.
`unguarded` lists live workers that started without `--owns`. Nothing checks their files, so keep those files out of the task.

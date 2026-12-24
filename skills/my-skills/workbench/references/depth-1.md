# Run a child at depth 1

Start one child only if your task line says `Workbench depth: 1`. Delegate only within your brief, and keep a review read-only.
Give the child its own run folder. If your task line has an `Owns:` part, start the child with `--owns` and only paths inside yours.
Use the mode in the child's start result to wait for it. The mode in your own task line is only for your report.
While the child works, you can end your turn with a `Waiting:` report. In quiet mode, first start the background wait again.
Only the user can answer a prompt or a dialog. Put the child's question in your report as a blocker, keep the child open, and pass the answer back to it.
Before your final report, check the child's work, stop it and clean its run. Include its result and any cleanup blocker. Start no final review: the main session does that.

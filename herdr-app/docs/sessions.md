# Sessions

Spaces groups paths under `~/.local/src/<owner>/<repo>/<folder>` by repository and checkout. Other local sessions appear under their folder and branch. Remote spaces stay separate. In Agents, sort by priority or choose “Grouped by checkout”.

## Start or resume

Click `+` beside Spaces to find a repository or enter a folder path. Press `Ctrl-S` to pin a repository. The popup and the [terminal picker](../workbench-cli/README.md) share the same pin order. Pinned repositories stay in Spaces when their last session closes. Drag rows to set a separate order in the sidebar.

For a checkout or folder already in Spaces, open “…” or right-click the row.

- Choose “New session…” to select a profile or “Terminal here” for a shell.
- “Saved sessions” lists the ten newest sessions. “Recently closed” lists up to five from the last seven days. Click a session to resume it. Saved Claude Code and Codex worker titles begin with `worker:`. Handoff sessions keep their titles. If its folder was removed, the menu disables the entry and shows “folder removed”.
- For a remote folder, choose “New or saved session…” to run `workbench --here` on that machine. It needs `workbench` on its `PATH`. Local sessions use `~/.local/bin/workbench`.

Spaces uses live terminal details to identify a resumed conversation. It asks Core for missing details and checks Claude Code session data again after `/clear`. Once the local layout is ready, Spaces drops cached lists for folders that have closed. The saved conversations stay on disk.

## Recover after a restart

To enable automatic recovery, add `source ~/.local/bin/workbench-shell.zsh` to `~/.zshrc` after adding `~/.local/bin` to `PATH`. Open a new shell to load it. This also enables the [Herdr TUI startup hook](../workbench-cli/README.md#herdr-startup).

If Herdr Core is still running, reopening the app reconnects you to your live terminals. After a restart of Core or macOS, Herdr can restore a terminal with a fresh shell. Herdr’s own resume command takes priority. Otherwise, at the first idle Zsh prompt, Workbench tries once to resume the saved Claude Code, Codex or Antigravity CLI conversation in its original folder and account. It sends no prompt and repeats no command. Check the last turn before you continue.

Spaces saves a private record for each local terminal that Herdr keeps and whose top-level conversation it can identify. The records are in `~/.local/state/workbench/recovery/` or `$XDG_STATE_HOME/workbench/recovery/` if set. Exiting the agent normally or closing the terminal retires its record. Closing the app alone does not. Workbench skips remote sessions, child agents and shells with input waiting.

If a resume fails, fix the problem shown in that terminal and run `workbench-recover` there. If the terminal or its record is gone, use “Saved sessions” in the folder menu.

## Read the sidebar

![The example web repository contains both a blocked login fix and a completed test. The Agents list puts the blocked session first.](../../docs/images/workbench.png)

Press Tab to reach each row. Press Enter to select it or Shift-F10 to open its menu.

The logo identifies the tool. The icon and right-hand indicator show the session state, in priority order.

1. Needs you shows a red exclamation mark.
2. Done shows green checks until you view the result on any client.
3. Working shows a pulse and a purple dot.
4. Idle shows a moon and a gray ring.
5. Unreported shows a small gray dot. Herdr has no status from the tool.

A folded row counts live top-level sessions but shows the highest priority state across all sessions and their children. Click the count to see who is waiting. “Agents: Go to next waiting” searches all groups for blocked agents first, then unread results.

# Sessions

Spaces groups paths under `~/.local/src/<owner>/<repo>/<folder>` by repository and checkout. Other local sessions appear under their folder and branch. Remote spaces stay separate. In Agents, sort by priority or choose “Grouped by checkout”.

## Start or resume

Click `+` in the sidebar header to find a repository or enter a folder path. Press `Ctrl-S` to pin a repository. The popup and the [terminal picker](../workbench-cli/README.md) share the same pin order. Pinned repositories stay in Spaces when their last session closes. Drag rows to set a separate order in the sidebar.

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

The sidebar opens in Spaces. Press Tab to reach each row. Press Enter to select it or Shift-F10 to open its menu.

The logo identifies the tool. The icon and right-hand indicator show the session state, in priority order.

1. Needs you shows a red exclamation mark.
2. Done shows green checks until you view the result on any client.
3. Working shows a pulse and a purple dot.
4. Idle shows a moon and a gray ring.
5. Unreported shows a small gray dot. Herdr has no status from the tool.

A folded row counts live top-level sessions but shows the highest priority state across all sessions and their children. Click the count to see who is waiting.

## Find a live session

Choose Sessions beside Spaces for one flat list across projects, in Spaces order. Switching views keeps your active pane and folds. Each view keeps its own scroll position and keyboard focus. Herdr remembers the filter when you switch back, but saves neither the view nor the filter on exit.

Sessions counts each matching agent and sub-agent once, even inside folded groups. It includes connected remote sessions and excludes shells, saved or closed sessions and agents on unavailable machines.

If two owners have repositories with the same name, the checkout includes the owner. A sub-agent on a different machine with no reported folder shows the machine name or “Local”.

- All combines Blocked, Running and Completed.
- Blocked shows agents that need you.
- Running shows agents that Spaces marks as Working.
- Completed shows open agents whose latest terminal report is `done`. Reading the result on any client changes Unread to Read here and Done to Idle in Spaces. An `idle` report alone never counts as Completed, even if Spaces shows an unread result.

The state icon comes first, followed by the tool logo when available, the session title and the age if known. The second line shows the checkout and state. From 200 to 319 px, Herdr replaces the state name with a reason, Read or Unread when available. A bent arrow marks a sub-agent. Click a row or press Enter to go to its pane. A sub-agent without a pane opens in a preview.

Press Tab to reach the view switch or filters. Use Left and Right to change tabs. At 320 px or wider, each filter tab shows its count. From 200 to 319 px, press Enter to open the filter menu, Up or Down to move, Enter to choose or Escape to cancel. Below 200 px, the sidebar shows numbered spaces. Widen it to return to your view.

If a filter has no matches, choose “Show all sessions”. If the row with keyboard focus leaves the list, focus returns to the filter. If the agent resumed work, choose “Show running sessions” to find it.

“Agents: Go to next waiting” searches all groups for blocked agents first, then unread results. In Sessions, it switches to All if the filter hides the target. It can still open an unread result outside the list.

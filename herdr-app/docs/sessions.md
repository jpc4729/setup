# Sessions

Spaces groups paths under `~/.local/src/<owner>/<repo>/<folder>` by repository and checkout. Other local sessions appear under their folder and branch. Remote spaces stay separate. In Agents, sort by priority or choose “Grouped by checkout”.

## Start or resume

Click `+` beside Spaces to find a repository or enter a folder path. Press `Ctrl-S` to pin a repository. The popup and the [terminal picker](../../README.md#workbench) share the same pin order. Pinned repositories stay in Spaces when their last session closes. Drag rows to set a separate order in the sidebar.

For a checkout or folder already in Spaces, open “…” or right-click the row.

- Choose “New session…” to select a profile or “Terminal here” for a shell.
- “Saved sessions” lists the ten newest sessions. “Recently closed” lists up to five from the last seven days. Click a session to resume it. If its folder was removed, the menu disables the entry and shows “folder removed”.
- For a remote folder, choose “New or saved session…” to run `workbench --here` on that machine. It needs `workbench` on its `PATH`. Local sessions use `~/.local/bin/workbench`.

## Read the sidebar

Press Tab to reach each row. Press Enter to select it or Shift-F10 to open its menu.

The logo identifies the tool. The icon and right-hand indicator show the session state, in priority order.

1. Needs you shows a red exclamation mark.
2. Done shows green checks until you view the result on any client.
3. Working shows a pulse and a purple dot.
4. Idle shows a moon and a gray ring.
5. Unreported shows a small gray dot. Herdr has no status from the tool.

A folded row counts live top-level sessions but shows the highest priority state across all sessions and their children. Click the count to see who is waiting. “Agents: Go to next waiting” searches all groups for blocked agents first, then unread results.

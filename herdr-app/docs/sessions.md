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

The child row of a Workbench worker shows its task name. Its tooltip also gives the role, tool, model, effort, depth and attempt. A setting that Workbench did not record is left out.

## Search conversations

Click “Search or run” in the Workbench sidebar to see commands and recent sessions. The same search opens in a regular window and in full screen. Type a session name or words from a message. Choose “Prompts” to search only your messages. Press `Cmd Shift P` for Herdr’s full command palette.

To filter the sidebar in place, choose Sessions and type in “Search sessions” below the status controls. All includes saved sessions during a search. Blocked, Running and Completed show matching live sessions. Clear the field or press Escape to restore the previous live list, filter and scroll position. The window and the sidebar keep separate searches.

- Try `you: bold` to find your prompts about bold text. An unquoted word matches the start of a word. Use `"bold fonts"` for adjacent whole words or `ai: "bold fonts"` for replies only.
- Combine filters with words, as in `tool:codex repo:atlas after:7d bold`. The tools are `claude`, `codex`, `agy` and `grok`. The repository filter matches part of the folder path. The time filter uses the last seven days in this example. Use `is:running` for working agents or `is:saved` for history without a matched live terminal.
- Best match puts names first, then your messages, then replies. Newer sessions come first within each group. If both a name and a message match, the session keeps its name ranking and opens at the message. Click the sort control to cycle through Most recent, Oldest, Name and Best match. A session appears once per machine and profile, with a count and an excerpt for message matches.
- Click a result or use Up, Down and Enter to read it. Choose You for prompts or Full for the conversation. Scroll or use Up and Down within a page. Use Earlier and Later or Left and Right to change pages. Escape returns to the list. Only Focus or Resume (`Cmd Enter`) switches to a live terminal or starts the saved session in its original folder and account. Resume passes `--yolo` to Codex and `--dangerously-skip-permissions` to agy, as `workbench` does. If the session changed, search again.

In the search window, `Ctrl P` switches between prompts and full history, `Ctrl S` changes the sort order and `Ctrl R` retries a failed request. Commands remain available while history loads.

### History and privacy

Each ready machine needs the Workbench install from `./install.sh`. Search sends the query to those machines. Each machine keeps its own SQLite index in `${XDG_CACHE_HOME:-$HOME/.cache}/workbench-search/index.sqlite3`. The index includes message text in plain text. The folder and database allow access only to their owner. To rebuild the index, close search, wait for updates to finish and move the `workbench-search` cache folder aside. Opening search rebuilds it from the original files. When you delete a conversation, the next search also erases its text from the index. If a folder cannot be read, search shows a warning and keeps the sessions it already indexed. Search skips a tool home that is a link, such as `~/.claude-work`, and shows a warning.

The first search can take time to index a large history. Later searches show cached results while changes load. No search service runs in the background between searches. You can browse results while another machine connects. If a page fails to load, Retry requests the same page.

Search reads Claude Code profiles, Codex sessions and archived rollouts, Antigravity CLI summaries and transcript logs, and Grok session exports and prompt history. It groups split Codex files by session and profile. It excludes known worker conversations, injected instructions and tool output from saved history. A session without a readable transcript can have only a name or saved prompts. A live session without a verified link to its saved history can appear separately. If two terminals show the same session, each has its own row and a text match appears on one of them. Archived sessions can be read even when the tool cannot resume them.

## Find a live session

Choose Sessions beside Spaces for one flat list across projects, in Spaces order. Switching views keeps your active pane and folds. Each view keeps its own scroll position and keyboard focus. Herdr remembers the filter when you switch back, but saves neither the view nor the filter on exit.

With the search field empty, Sessions counts each matching agent and sub-agent once, even inside folded groups. It includes connected remote sessions and excludes shells, saved or closed sessions and agents on unavailable machines.

If two owners have repositories with the same name, the checkout includes the owner. A sub-agent on a different machine with no reported folder shows the machine name or “Local”.

- All combines Blocked, Running and Completed.
- Blocked shows agents that need you.
- Running shows agents that Spaces marks as Working.
- Completed shows open agents whose latest terminal report is `done`. Reading the result on any client changes Unread to Read here and Done to Idle in Spaces. An `idle` report alone never counts as Completed, even if Spaces shows an unread result.

The state icon comes first, followed by the tool logo when available, the session title and the age if known. The second line shows the checkout and state. From 200 to 319 px, Herdr replaces the state name with a reason, Read or Unread when available. A bent arrow marks a sub-agent. Click a row or press Enter to go to its pane. A sub-agent without a pane opens in a preview.

Press Tab to reach the view switch or filters. Use Left and Right to change tabs. At 320 px or wider, each filter tab shows its count. From 200 to 319 px, press Enter to open the filter menu, Up or Down to move, Enter to choose or Escape to cancel. Below 200 px, the sidebar shows numbered spaces. Widen it to return to your view.

If a filter has no matches, choose “Show all sessions”. If the row with keyboard focus leaves the list, focus returns to the filter. If the agent resumed work, choose “Show running sessions” to find it.

“Agents: Go to next waiting” searches all groups for blocked agents first, then unread results. In Sessions, it switches to All if the filter hides the target. It can still open an unread result outside the list.

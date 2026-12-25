# Sessions

Spaces groups paths under `~/.local/src/<owner>/<repo>/<folder>` by repository and checkout. Other local sessions appear under their folder and branch. Remote spaces stay separate. In Agents, sort by priority or choose “Grouped by checkout”.

## Start or resume

Click `+` in the sidebar header to find a repository or enter a folder path. Press `Ctrl-S` to pin a repository. The popup and the [terminal picker](../workbench-cli/README.md) share the same pin order. Pinned repositories stay in Spaces when their last session closes. Drag rows to set a separate order in the sidebar.

For a checkout or folder already in Spaces, open “…” or right-click the row.

- Choose “New session…” to select a profile or “Terminal here” for a shell.
- “Saved sessions” lists the ten newest sessions. “Recently closed” lists up to five from the last seven days. Click a session to resume it. Saved Claude Code and Codex worker titles begin with `worker:`. Handoff sessions keep their titles. If its folder was removed, the menu disables the entry and shows “folder removed”.
- For a remote folder, choose “New or saved session…” to run `workbench --here` on that machine. It needs `workbench` on its `PATH`. Local sessions use `~/.local/bin/workbench`.

Spaces checks folders together and keeps each folder’s results separate. It uses live terminal details to identify a resumed conversation. A running Claude Code session hides the saved copy in that profile only. Recently closed distinguishes the same conversation ID in different accounts. If a live Codex session has no verified account, Spaces temporarily hides matching entries without deleting them. If Spaces cannot tell which account owns a conversation, it leaves it out of Recently closed. It asks Core for missing details and checks Claude Code session data again after `/clear`. Once the local layout is ready, Spaces drops cached lists for folders that have closed. The saved conversations stay on disk.

## Recover after a restart

To enable automatic recovery, add `source ~/.local/bin/workbench-shell.zsh` to `~/.zshrc` after adding `~/.local/bin` to `PATH`. Open a new shell to load it. This also enables the [Herdr TUI startup hook](../workbench-cli/README.md#herdr-startup).

If Herdr Core is still running, reopening the app reconnects you to your live terminals. After a restart of Core or macOS, Herdr can restore a terminal with a fresh shell. Herdr’s own resume command takes priority. Otherwise, at the first idle Zsh prompt, Workbench tries once to resume the saved Claude Code, Codex or Antigravity CLI conversation in its original folder and account. It sends no prompt and repeats no command. Check the last turn before you continue.

Spaces saves a private record for each local terminal that Herdr keeps and whose top-level conversation it can identify. The records are in `~/.local/state/workbench/recovery/` or `$XDG_STATE_HOME/workbench/recovery/` if set. Exiting the agent normally or closing the terminal retires its record. Closing the app alone does not. Workbench skips remote sessions, child agents and shells with input waiting.

Recovery checks each terminal separately. Only one terminal can restore a given conversation in the same account. Private lock files and claim markers can remain in the recovery folder after a record is gone. The markers prevent an older record from starting the same conversation again.

If you see “Couldn't save sessions for recovery”, Workbench automatically retries the terminals that failed. If it cannot identify them, it retries the batch. If the warning persists, check that Herdr Core is running and that you can write to the recovery folder.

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

Open a saved result from either search. Choose “Insights” or press `Ctrl Shift I` to inspect the matching prompt or the session around a reply or title. The action requires a verified saved result. A live pane alone is insufficient. Back returns to that search and restores the selected row. If the source changed, search again.

### History and privacy

Each ready machine needs the Workbench install from `./install.sh`. Search sends the query to those machines. Each machine keeps its own SQLite index in `${XDG_CACHE_HOME:-$HOME/.cache}/workbench-search/index.sqlite3`. The index stores message text and local feedback in plain text. Only its owner can access the folder and databases. A review preview uses `reviews.sqlite3` in the same folder for short-lived reservation details. It stores no message bodies there.

The next refresh that confirms a deletion removes the deleted history and its dependent feedback from the index. If a folder cannot be read, search warns you and keeps its saved results. If Grok cannot export a session or returns an unknown format, search keeps cached replies and includes new prompts from the project log. Repeated failures leave unchanged results open. It marks this history as stale. Stale history cannot support a recommendation or a review. Search skips linked tool homes such as `~/.claude-work` and shows a warning.

To rebuild the index, close search and Prompt Insights, wait for updates to finish and move the `workbench-search` cache folder aside. Opening search rebuilds history from the original files. Feedback stays in the old folder. Rebuilding can recover indentation missing from older Grok or Antigravity imports if the original text is still available.

The first refresh after an update can take time to index titles and prompt patterns for a large history. Later searches show cached results while changes load. Search waits for a 120 ms pause in typing before it sends a new query. Changing the status or sort order takes effect immediately. No search service runs in the background between searches. You can browse results while another machine connects. If a page fails to load, Retry requests the same page.

Search reads Claude Code profiles, Codex sessions and archived rollouts, Antigravity CLI summaries and transcript logs, and Grok session exports and prompt history. It groups split Codex files by session and profile. If the files disagree on the order or text of a shared message, the reader shows “Order unknown”. You can still search the messages. They cannot support a recommendation. It excludes known worker conversations, injected instructions and tool output from saved history. A session without a readable transcript can have only a name or saved prompts. A live session without a verified link to its saved history can appear separately. If two terminals show the same session, each has its own row and a text match appears on one of them. Archived sessions can be read even when the tool cannot resume them.

## Prompt Insights

Choose the chart after Stickies or press `Cmd Shift P` and choose “Prompt Insights”. The window opens on Overview. Select Prompts, Sessions, Patterns or Recommendations. In narrow windows use the view menu. Use Tab to move between controls, arrow keys to move in a list and Enter to open a row. Escape closes a menu or preview, goes back or closes the window. Browsing never starts or resumes a terminal.

To find guidance about bold fonts, open Prompts, choose “All dates” and search for `"bold fonts"`. Try `bold` for a wider search. The filter matches your messages. Use “Search or run” to include replies and session names. Select a machine, tool or project to narrow the results. Only selected ready machines receive the prompt filter. An offline machine drops out of the totals until it reconnects.

“Sessions updated” defaults to the last 30 days. It includes the start of the range and excludes its end. The time belongs to the session. A prompt can be older. “All dates” includes undated sessions. Opening an older search result leaves your filters in place. Use “Refresh saved history” to move the date range to the current time and check for new sessions on all selected machines.

Overview counts saved user messages once per session after merging split logs. A fork counts as a separate session. Live panes add nothing. A title alone counts as one session and zero prompts. Projects are distinct paths on each machine. With a text filter the counts cover matching prompts and the sessions that contain them. The reader marks inherited prompts and prompts of unknown origin. Missing replies, incomplete history and uncertain message order limit what you can conclude. A gray line counts these sessions, and Details explains each limit. They need no action. Red text means a problem, such as an offline machine or stale history.

Choose “View session” for context. Use Previous, Next or a message number to move between saved messages. Earlier and Later show other byte ranges of a long message. “Copy prompt” copies one complete user message up to 8 MiB, including indentation. Workbench reads up to 1 MiB per copy request and checks the saved version again before it writes to the clipboard. A failed or cancelled copy leaves the clipboard unchanged. You can still read larger messages in parts. If session details are too large for a results page, the list stops at the last readable row and shows a warning. Retry requests the page again. Refresh checks for changes to the original history.

### Patterns and recommendations

Press Enter or choose Search to update a pattern filter. Patterns show exact repeats and short English instructions found in at least three sessions on one machine. A phrase counts once per prompt. Open an example to check the original text. A recommendation needs at least three independent sources. Inherited copies add no independent support. Unknown origins, conflicts or withdrawals can prevent a suggestion even when the text filter hides the conflicting message. Compound requests such as “Use bold and italics” can appear as examples. They do not qualify as a single rule.

“Copy rule” writes only to your clipboard. Useful, Dismiss and Restore apply to that version of the suggestion on its source machine. A temporary read failure hides the suggestion until the source is available again. Adding a different session to the same Grok project log keeps your feedback. These actions leave the original history and project rules unchanged.

### Review a local prompt or session

Sending is disabled. Workbench has no verified provider with a fixed account, billing route and isolated environment. “Review prompt…” and “Review session…” let you inspect the proposed request for local history. Nothing goes to a model. Remote history cannot be reviewed. A session with only assistant replies stays readable. Review requires at least one indexed user prompt.

The preview shows whole messages, instructions, omissions and an expiry. The prompt budget is 32 KiB of message text with up to two messages on each side. A session can use 64 KiB. A target that cannot fit, a missing prerequisite or an unverified source blocks sending. Use “Open omission” to inspect a saved message left out of the preview.

If sending becomes available, check Destination and the exact request first. Send would share that request with the named external provider. It can contain secrets and use your quota. Cancel discards a preview. Stop cannot guarantee that a request already sent was free. A retry requires a new preview and consent.

Prompt ratings are model estimates. An overall rating requires verified quotes, a reply, reliable order and at least four supported criteria including clarity and context. Overview shows a median only for rated local prompts, with separate counts for each model and rubric. Session feedback links observations to messages and has no overall score.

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

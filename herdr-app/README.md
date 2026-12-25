# Herdr Workbench

I use the desktop layout to keep a terminal, its Git checkout, and its notes together. A repository can have several checkouts. A checkout can have several terminals. I can leave a test running in one and open a second terminal in the same folder, all from the sidebar.

[Enable the layout](#enable-the-layout) · [Use the sidebar](#find-the-right-terminal) · [All sixteen mods](#what-each-mod-does) · [Accounts](#accounts) · [Development](#change-workbench)

## Enable the layout

Open Herdr to create its `main` layout. Keep a desktop window open for the switch. Read the [installer and permission guide](../docs/install.md) and preview with `./install.sh -n`. When ready, run these commands in the setup checkout.

```sh
./install.sh
herdr-app do layout.switch '{"name":"workbench"}'
```

If the installer could not find `main.json`, open Herdr and rerun both commands. If the switch could not find a Herdr window, open one and retry only the second command.

Press `Cmd Shift P` to open the command palette. To restore the panel buttons, choose “Workbench: Show Files and Changes buttons”.

At the next macOS login, [the login agent](workbench-cli/com.jpc4729.herdr-login.plist) opens `/Applications/Herdr.app` in the background if it is installed. You can quit Herdr and leave it closed until you open it or log in again.

## Find the right terminal

![An open Codex session shows a sample rate limit plan. Spaces groups the terminals by repository and checkout. Agents puts the blocked login fix above the completed tests and the running database task.](../docs/images/workbench.png)

- If I know the project, I use Spaces. The upper list groups repositories, checkouts, and live terminals. A folded row keeps the most urgent status from its children. I can pin a repo with `Ctrl-S` in the Start popup to keep it visible after the last terminal closes.
- If I know the status, I choose [Sessions beside Spaces](docs/sessions.md#find-a-live-session). I can filter live agents and sub-agents across projects by Blocked, Running or Completed. Completed keeps results I have read while the agent stays open and its latest report is `done`.
- If I only know someone needs me, I use Agents. I can sort by priority or choose “Grouped by checkout”. “Agents: Go to next waiting” visits requests for input first, then unread results.
- If I need a shell next to a running test, I right-click its checkout and choose “Terminal here”. If I need a different branch, I open the repository menu and choose “New session in a checkout…”.
- If I closed a session, I look under “Recently closed” or use “Agents: Reopen last closed session”. For older conversations I open “Saved sessions” or run `workbench --here` in the folder.

See the [status symbols and keyboard controls](docs/sessions.md#read-the-sidebar) and [how to recover after a restart](docs/sessions.md#recover-after-a-restart).

## What each mod does

The desktop layout uses sixteen mods from this repo. The links below open their source folders.

### Start and follow work

- [Spaces](mods/repo-spaces/) puts each terminal under its repository and checkout. I can see tracked changes, outgoing commits, and incoming commits before I open a tab.
- [Agents](mods/repo-agents/) collects work across checkouts. A blocked question stays visible while I read another terminal.
- [Start](mods/repo-start/) lets me find a repository, pick an existing branch, create a worktree, and select a tool or profile. I can also enter a folder outside the usual checkout tree.
- [Accounts](mods/accounts/) shows login state, usage, and reset times. I check it before assigning a long task or changing profiles.

### Keep context nearby

- [Notes and Stickies](mods/repo-notes/) give me a shared repository note, separate worktree notes, and reminders over the terminal. I use the [scope menu](docs/notes.md) to keep a feature checklist out of other checkouts.
- [Prompt Insights](mods/prompt-insights/) opens from the chart beside Stickies or a verified search result. I can [browse prompts and check repeated instructions](docs/sessions.md#prompt-insights) across machines. Each machine updates its own pages. The local index keeps title matches and prompt patterns by session revision. The review preview shows the proposed request. Sending is disabled.
- [Vitals](mods/vitals/) puts CPU use, memory use, and free disk space in the sidebar. When several builds slow down, I can check the Mac before restarting a job.

### Read and edit files

- [Files](mods/repo-files/) shows the folder of the focused terminal like VS Code’s explorer, with its Git colors and file icons. I click a file to [open it in a tab](docs/files.md), where its code has VS Code’s colors.
- [Editor](mods/repo-editor/) keeps one file per tab. Unsaved edits return when I open the file again, also after a restart.
- [Tab bar](mods/repo-tabs/) shows files and terminals together, with a dot for unsaved edits. Its [+ menu](mods/repo-menu/) can open any other file on this Mac.
- [Pane header](mods/repo-pane/) names the file and its folder above the text.

### Check and finish Git work

- [Changes](mods/repo-changes/) lists changed files with the letters that Files uses. It stays on the last terminal’s repository while I read a file tab.
- [Git](mods/repo-git/) shows command output and settings. I check whether a pull preference or auto-fetch change applies to one repository or all of them before changing it.
- [Confirm](mods/repo-confirm/) shows the proposed action and its context when a Git operation needs confirmation. I can check the target and any warning about active work before proceeding.
- [Finish](mods/repo-finish/) shows the branch, files, and staging state in one dialog. I can commit staged files, commit everything and push, or move changes to a new worktree for a pull request. [Check what each choice includes](docs/git.md#commit-changes).

The mods handle navigation and Git actions. The [terminal picker](workbench-cli/README.md) also works outside Herdr. The [Workbench skill](../docs/agents.md#running-workbench) uses Herdr Core to coordinate workers. The [TUI plugin](../docs/install.md#herdr-in-the-terminal) is separate.

## Accounts

Click the people button in the sidebar header to see usage and reset times. In a narrow dialog, usage appears below each account or pool. To reconnect an account, choose “Log in” or “Log in again”.

To add a Claude Code or Codex account, select the connect row under the tool. Start the name with a lowercase letter or digit. Use up to 32 lowercase letters, digits, hyphens or underscores. Complete login. For a new Codex account, run `./install.sh` in the setup checkout to merge settings into that account’s `config.toml`.

## Change Workbench

- The [installer](../install.sh) rebuilds Workbench from Herdr’s `main` layout. Save a copy of any local edits to `workbench.json` first. A successful rebuild can replace them without a backup. It needs Spaces, Agents, the sidebar footer, the tab bar, the active terminal with its pane header and the Files and Changes panel. If rendering fails, the last good layout stays in place.
- Herdr Core (`hc`) runs terminals and agents. This repo supplies [worker templates](../herdr-core/templates/). The [Workbench CLI](workbench-cli/README.md) discovers and launches sessions. The [search helper](workbench-cli/src/bin/workbench-search/) builds a private index on each machine. The [sidebar and popup](mods/repo-spaces/search.js) share the search code and keep separate queries.
- The desktop [mods](mods/) provide the interface. [Spaces](mods/repo-spaces/) owns Git operations. Mods share code through source links to the mod that owns it, and the installer puts a regular file in each mod that uses one.
- [Files](mods/repo-files/), [Changes](mods/repo-changes/), the [tab bar](mods/repo-tabs/), the [pane header](mods/repo-pane/) and the [+ menu](mods/repo-menu/) are clones of the `files`, `changes`, `sheet-tabs`, `sheet-pane` and `new-menu` mods of Herdr 0.1.21. After a Herdr update, compare each with the new version, for example with `diff -r ~/.config/herdr-app/mods/changes herdr-app/mods/repo-changes`. Files and Changes draw only the rows on screen, because Herdr stops a mod that draws thousands. They share [one module](mods/repo-files/refresh.js) for the Git scan, the folder watch and the time of each refresh.
- The [editor](mods/repo-editor/) shows one file per tab. [Its opener](mods/repo-editor/open.js) names each pane after the file: its name, its machine if remote, and its real path. The mods find open files by that name. A file tab has no folder, so [one shared module](mods/repo-files/last-terminal.js) picks the terminal that Files, Changes, Notes, Stickies and the branch button use.
- The [Git scheduler](mods/repo-spaces/git-reads.js) limits background scans. [One module](mods/repo-spaces/start-data.js) loads the pinned repos and the profiles. The [Start loader](mods/repo-start/loading.js) shares display hints between popups. Spaces checks current state before a Git operation.
- [Layout helpers](mods/repo-spaces/layout.js) define the 200 px rail threshold and the row heights for Spaces (26 px), live sessions (48 px) and search results (64 px). The [sidebar](mods/repo-spaces/outline.js) orders all rows before it draws the [visible range](mods/repo-spaces/viewport.js). Keep a keyboard target for each selectable row, including rows outside that range.
- Herdr rewrites `AGENTS.md` on launch. [AGENTS.local.md](AGENTS.local.md) directs agents to this source.

Check the [test requirements](../docs/install.md#requirements), including Node.js with `registerHooks`. From the setup checkout, run these checks for the mods, session search, session recovery, TUI plugin and installer. See [the picker tests](workbench-cli/README.md#test-and-record-the-picker) for the CLI. Run `herdr-app check` on a copy of a mod because it writes type files.

```sh
bash -ec 'for test in tests/herdr-app-*.mjs; do node "$test"; done'
python3 -I tests/recovery.py
bash tests/herdr-sessions.sh
bash tests/install-settings.sh
```

To measure the sidebar with synthetic data, run `node tests/herdr-app-repo-spaces.mjs --benchmark`. After the tests, it measures 100 renders each at 17, 50 and 200 spaces. It counts moves, history listings for ten closes and queries for 20 edits. CPU time covers a simulated minute of idle timer callbacks. Peak memory covers the Node test process. The host uses simulated I/O, so these times exclude native drawing, disk and network delays.

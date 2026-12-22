# Workbench terminal picker

Use `workbench` to search [the checkout tree](../../docs/local-src.md) under `~/.local/src/<owner>/<repo>/<checkout>` and its sessions. Use `workbench --here` to find a conversation or start a tool in any current folder, including one outside that tree. The [Workbench skill](../../docs/agents.md#running-workbench) coordinates workers separately.

```sh
workbench
workbench --here
workbench --codex
workbench --list sessions
```

Run `workbench` from any folder to search by repo, branch, tool or title. `workbench` compiles its key handlers once while it reads cached usage. You can type, change profiles, resize or press Esc while the list loads. Enter, Ctrl-G and Ctrl-T work once the list is ready. A single match for `workbench <query>` opens directly.

## Navigate the tree

The Spaces tree groups sessions by repo and checkout. A closed folder shows how many agents are blocked (`×`), done (`✓`), working (`◐`) or idle (`○`). In a narrow window it shows the most urgent state. The `↺` symbol marks a saved session. Repos with the same name include the owner.

- Enter starts the selected tool in a repo or checkout, resumes a saved session in its folder or focuses a live pane inside Herdr. If you press Enter while opening or closing a row, `workbench` waits for the new selection. Ctrl-G starts primary Codex in a folder. Ctrl-T opens a shell there. Run `exit` to return to your original shell.
- Clear the search and press Ctrl-O to select the next waiting session. This opens its parent rows and visits blocked agents first, then finished agents. Press Enter to focus the selected pane. The Herdr desktop app lists local agent terminals in the current window using their current folders from `hc`. The TUI uses `herdr agent list`.
- With the search clear, Right expands a repo or checkout and Left folds it. With text in the search box, these keys move the cursor. Ctrl-S pins or unpins a repo. Repos in `${XDG_STATE_HOME:-$HOME/.local/state}/workbench/pins` come first, then repos with blocked or completed sessions, then the most recently used repos. Each picker keeps its pin order while you open and close rows.
- Ctrl-/ toggles the preview. It shows usage and the selected repo's worktrees, checkout changes and commits, or session details. It sits beside the list at 150 columns, underneath in narrower windows and hides below 18 lines.

## Choose an account

Spaces uses `workbench` to launch local profiles. Review the [launch options](src/bin/workbench/launch.rs) when you customize permissions. In the Herdr TUI and desktop app, `workbench` passes `--no-daemon` so each local Codex session keeps its own terminal identity. Focusing a live pane keeps its current settings.

- On a repo or checkout, Tab and Shift-Tab cycle through Claude profiles, Codex accounts and agy when there are at least two choices. Choose directly with `workbench --work` for `~/.claude-work`, `workbench --config <existing folder>`, `workbench --codex`, `workbench --codex-<name>` or `workbench --agy`. A Claude profile with the same name takes precedence, but `here`, `config`, `list`, `session` and `start` are reserved. Use `workbench --config <path>` for a profile with one of those names. An unavailable `--codex-<name>` stops the picker. Other arguments go to Claude.
- For a new session, `workbench` suggests the Claude profile with the lowest peak usage across the five-hour and weekly windows. `default` means `~/.claude`. Tab or a flag fixes the choice.
- On a saved Claude session, the prompt shows the original profile unless you choose another Claude profile with a flag, Tab or Shift-Tab. Starting from the profile shown, these keys cycle through Claude profiles only. They update the prompt and keep the session and search text in place. If you choose a different home, `workbench` copies the transcript, subagents and tool results there. The original stays. A newer copy stays in place and a conflicting copy stops the resume.
- Search by tool or account name, such as `codex-reserve`, to find its sessions. The `Acct` column shows the name of each extra Codex account, such as `reserve`. Saved Claude Code and Codex worker sessions have titles that start with `worker:`. Handoff sessions keep their titles.
- `workbench --here` works in any folder. It lists the profiles and tools with their usage, with the cursor on the profile that `workbench` would preselect or that a flag selects. The Sessions section lists saved sessions in that folder, newest first, up to 30 each for Claude, each Codex home and agy. Usage refreshes while it is open, and the cursor follows the new preselection until you move it. On a profile row, Tab and Shift-Tab move the cursor to the next or previous matching profile. Enter starts that profile here, even if you press it right after Tab. Only Claude gets extra arguments. Saved sessions use the same controls as in `workbench`. Esc, or nothing to pick, starts nothing. Use `workbench --here --start <id>` to launch a listed profile directly. An unknown ID starts nothing.

## List and resume from scripts

- `workbench --list sessions` prints the saved sessions in this folder, newest first. The tab-separated fields are kind, target, tool, owner, age, folder, and title. `workbench --here --session <target>` resumes a listed session. Use only one of `--list`, `--start` and `--session` per command. Use `--config <home>` to continue a Claude session under another profile, or `--codex` or `--codex-<name>` to select the owner of a shared Codex thread. For a Claude home outside `~/.claude` and `~/.claude-*`, pass the same `--config <home>` to the list and resume commands so both check that home for saved and running sessions.
- `workbench --list accounts` prints each account with its login state, cached usage and last refresh times. Add `--refresh` after `accounts` to check accounts due for an update. `workbench --list profiles` prints tab-separated profile IDs, labels, tools, cached usage, reset times and the preselection flag. `workbench --list repos` prints the owner and repository, name, checkout path and pin flag. It includes `~/.dotfiles` when it has an origin.

## Session discovery and usage

`workbench` checks Git and session history in parallel. It lists up to 30 recent sessions each for Claude, each Codex home and agy. For Claude, `workbench --here` and `workbench --list sessions` stop reading batches of transcript headers once they find 60 eligible sessions in the current folder. The main picker also reads older headers to sort checkouts. Each Codex account has its own thread index and usage row. For agy, the picker checks idle IDs from `agy conversations list` against one local checkout in the read-only summaries database. Each Codex and agy reader has a two-second budget, so results can be partial.

The usage rows show percent used. A dash means unavailable. The preview leaves one blank line between profiles when at least four lines remain for details. The two agy rows for Gemini and Claude/GPT stay together and share one selection. The picker refreshes in the background at most once every five minutes per home using Claude's undocumented `/usage`, Codex's `account/rateLimits/read` and [agy usage](https://antigravity.google/docs/cli/commands/usage/) on agy 1.5.22 or later.

The Herdr TUI runs `~/.local/bin/workbench-limits.py` every 30 seconds to read `${XDG_CACHE_HOME:-$HOME/.cache}/workbench-limits`. The tab bar shows the higher usage for each provider or pool and the age of readings older than 15 minutes. Expired windows and readings at least 24 hours old disappear.

## Layout and logos

Two settings control the layout and Git details. Export them in `~/.zshrc` or set them for one run with `WORKBENCH_LAYOUT=flat workbench`.

- `WORKBENCH_LAYOUT=tree` is the default. Typing searches all rows by exact text. `WORKBENCH_LAYOUT=flat` shows the checkouts, then the sessions open in herdr, then the recent ones, in place of the tree.
- `WORKBENCH_BRANCH_INFO` adds Git details. Use `base` to show commits ahead of and behind `origin/HEAD`, `merged` to flag a merged branch or a missing upstream, and `pr` to show the pull request in the preview using [gh](https://cli.github.com). You can combine them with `export WORKBENCH_BRANCH_INFO='base merged'`. All are off by default.

In the Herdr desktop app on macOS, `workbench` uses Kitty graphics to show the same Claude, Codex and Antigravity logos as the sidebar. It sends the three embedded PNGs only to an interactive local terminal with `HC_TERMINAL_ID`, outside SSH, tmux and the Herdr TUI (`HERDR_ENV`).

Other local Mac terminals use the Herdr Tools font. Ghostty maps U+FC001 through U+FC003 to Herdr Tools. Restart the terminal after the first install if you see empty boxes. SSH sessions and machines without the font use `✻`, `⬡` and `✦`. Set `WORKBENCH_LOGOS=text` to force the symbols or `WORKBENCH_LOGOS=font` to force the font.

## Herdr startup

At the next macOS login, the login item opens `/Applications/Herdr.app` in the background if it is installed. You can quit the app and leave it closed.

To recover local desktop sessions and open `workbench` in new, focused Herdr TUI panes, add this optional line to `~/.zshrc` after you put `~/.local/bin` on your PATH. Open a new shell to load it.

```zsh
source ~/.local/bin/workbench-shell.zsh
```

After a restart, Herdr’s own resume command takes priority. Otherwise, the hook tries once at the first idle prompt to [resume the saved session](../docs/sessions.md#recover-after-a-restart) in its original folder and account. It sends no prompt. If the resume fails, correct the error and run `workbench-recover` in that terminal.

In the TUI picker, Esc returns to the prompt. The hook skips panes with a queued restore command and panes opened with `--no-focus`. It sets `WORKBENCH_AUTO_PANE` so a later shell in the same pane, including one opened with Ctrl-T, skips the picker.

## Test and record the picker

To test the checkout, run these commands from the repo root. The checkout wrapper `bin/workbench` and the demo both run the Rust release build.

```sh
(cd herdr-app/workbench-cli && env -u CARGO_BUILD_TARGET cargo build --locked --release --target-dir target)
python3 -I herdr-app/workbench-cli/tests/workbench.py
python3 -I herdr-app/workbench-cli/tests/workbench-codex.py
python3 -I herdr-app/workbench-cli/tests/workbench-recovery.py
python3 -I herdr-app/workbench-cli/tests/workbench-agy.py
python3 -I herdr-app/workbench-cli/tests/workbench-limits.py
(cd herdr-app/workbench-cli && cargo test --locked)
```

The Cargo tests cover the Rust binaries, including `workbench-search`, the helper that the desktop app uses to [search conversations](../docs/sessions.md#search-conversations).

To record the demo after the build, run `vhs herdr-app/workbench-cli/demo.tape` from the repo root on macOS. It needs [VHS](https://github.com/charmbracelet/vhs). The [demo script](demo.sh) builds example repos, sessions and profiles in a temporary folder.

[Watch the earlier picker recording](demo.gif). The recording uses the former command name `cs`. The [current screenshots](../../README.md#workbench) use `workbench`.

# setup

My agent setup, Claude Code first. I build and tune it in Claude Code. Codex and Grok follow its rules, subagents and skills, each in its own syntax and on its analogous models. Grok is the unified Grok Build CLI 2.x. This setup does not configure the Grok Build desktop app, formerly Cursor.

```text
        CLAUDE CODE SUBAGENTS · FABLE 5.2 + OPUS 5.5 + SONNET 5.5 + HAIKU 5.5

                        Opus 5.5 · high · main session
                                      |
      understand, plan dependent steps, build, check, review by risk and size,
                    report. A small task skips the plan.
                                      |
          +-------------------+-------+-----------+-------------------+
          |                   |                   |                   |
        scout              planner              worker             verifier
          |                   |                   |                   |
   Opus 5.5 · medium  Fable 5.2 · high    Opus 5.5 · high     Opus 5.5 · xhigh
          |                   |                   |                   |
   facts before a       1-5 tickets for     builds a ticket   checks claims on
  question to you      dependent steps      or a task       a plan or a costly
     read-only                                                 diff, read-only
          |                   |                   |                   |
          +-------------------+-------+-----------+-------------------+
                                      |
             main session checks the diff and tests code changes,
     independent review for normal changes, deep review for plans or risk,
                    one fix round and a short report

    Opus 5.5 · high     researcher for the web, designer for UX and UI,
                        reviewer for correctness and code design
    Sonnet 5.5 · high   browser for checks in a real browser

  scout, planner and reviewer can start a Haiku 5.5 clerk, and worker and verifier
          a clerk or a browser. No subagent can start any other agent.
  Plan with Fable. Map, write and judge with Opus. Read with Haiku. Browse with Sonnet.
```

## Claude Code first

- `claude/` is the reference. All three tools share [the plan guide](claude/plan-build.md) and [the review guide](claude/review.md). The last section of the review guide applies only to Claude Code.
- All three tools can run local commands without asking. See [Safety](#safety) before you install.
- All three tools have `scout`, `worker`, `verifier`, `planner`, `researcher`, `designer`, `reviewer` and `browser`. Only Claude Code has `clerk`.
- Each tool gives each role its analogous model:

```text
role        Claude Code          Codex                   Grok
main        Opus 5.5 · high       GPT-6.3 Astra · xhigh   grok-4.7 · xhigh
scout       Opus 5.5 · medium     GPT-6.3 Astra · high    grok-4.7 · high
worker      Opus 5.5 · high       GPT-6.3 Astra · xhigh   grok-4.7 · xhigh
verifier    Opus 5.5 · xhigh      GPT-6.3 Astra · xhigh   grok-4.7 · xhigh
planner     Fable 5.2 · high      GPT-6.3 Astra · xhigh   grok-4.7 · xhigh
clerk       Haiku 5.5 · high      none                    none
researcher  Opus 5.5 · high       GPT-6.3 Astra · high    grok-4.7 · high
designer    Opus 5.5 · high       GPT-6.3 Astra · high    grok-4.7 · high
reviewer    Opus 5.5 · high       GPT-6.3 Astra · xhigh   grok-4.7 · xhigh
browser     Sonnet 5.5 · high     GPT-6.3 Astra · high    grok-4.7 · high
```

- Grok's subagents use its default model and set only the effort. A second verifier in a two-model check runs on `grok-4.6`.
- Codex uses `gpt-6.3-astra` for all sessions, `/review` and subagents. Each new subagent gets a brief and starts at `high` by default. The main agent selects `xhigh` for planning, implementation, review, verification and other work that needs extra reasoning. The desktop app opens `/review` in a separate chat. Codex replies at low verbosity, has memories and analytics off, and its status line shows the folder, branch, model, effort, context left and usage limits.

## Install

You need bash, rsync, [jq](https://jqlang.org), [yq](https://github.com/mikefarah/yq), Rust 1.88 or later and Cargo. The worktree layout also needs [Worktrunk](https://worktrunk.dev). The herdr config also needs [herdr](https://herdr.dev). `workbench` needs zsh, git, [fzf 0.71 or later](https://github.com/junegunn/fzf/releases/tag/v0.71.0) and [ripgrep](https://github.com/BurntSushi/ripgrep). Codex and agy history and usage need Python 3.9 or later and the corresponding CLI. The tests need Python 3.11 or later.

```sh
git clone https://github.com/jpc4729/setup.git
cd setup
./install.sh -n        # list what would change
./install.sh
./install.sh --guard   # optional: Git approval prompts and tool blocks
```

- First, edit the models, login and themes in `claude/settings.json`, `codex/config.toml` and `grok/config.toml`. They are mine. If you change the Codex model or effort, update `codex/AGENTS.md` and `tests/install-settings.sh` to match.
- Put `~/.local/bin` on your PATH, before the folder of the real `agent-browser`. Every tool runs its checks through `quiet`, and `agent-browser` runs through the wrapper that keeps its browsers from stalling the Mac.
- If your `~/.zshrc` aliases `rm`, `cp` or `mv` to `-i`, set those aliases only in a terminal, such as inside `if [[ -t 0 && -z ${CLAUDECODE-}${AI_AGENT-} ]]; then ... fi`. Agents load your aliases, and an agent's `rm <file>` then waits at `remove <file>?` until it times out.
- Export `CONTEXT7_API_KEY`. All managed Codex accounts read it from the environment. A nonblank value takes precedence over an existing local header.
- Install the Codex CLI with `brew install --cask codex` and sign in with `codex login`. For desktop, install [ChatGPT for macOS](https://chatgpt.com/download/) and select Codex.
- For a second CLI account, run `codex-reserve login` once after installation. Use `codex-reserve` to set `CODEX_HOME` to `~/.codex-reserve` for one command. Each account keeps its own login, sessions, plugin data, hook approvals and private settings. Set project trust and tool access in the primary account. Run `./install.sh` after changes, then open a new [reserve session](#codex-reserve). Local `codex-reserve resume` and `codex-reserve fork` use `--yolo` unless you choose a profile or set permissions.
- Sign in with `codex mcp login sentry` and `codex mcp login tradingview`. With direct macOS Keychain storage, all homes share these [MCP sign-ins](https://github.com/openai/codex/blob/rust-v0.177.4/codex-rs/rmcp-client/src/oauth.rs#L1160-L1187) and coordinate token refreshes. Signing out of a shared server affects all homes. [File storage](https://github.com/openai/codex/blob/rust-v0.177.4/codex-rs/config/src/types.rs#L153-L170) needs a separate sign-in per home. Compare `codex mcp list` and `codex-reserve mcp list`.
- For Paper Desktop, run `codex plugin marketplace add paper-design/agent-plugins`, then `codex plugin add paper-desktop@paper`. Run `./install.sh` to update reserve. The Codex settings preapprove all tools in this plugin, including deletion. Open a file in Paper Desktop and start a new Codex session. [Paper plugin marketplace](https://github.com/paper-design/agent-plugins/blob/main/.agents/plugins/marketplace.json)
- For [Herdr session restore](https://herdr.dev/tui/docs/integrations/), run `herdr integration install antigravity-cli` for agy and `herdr integration install codex` for Codex. Check `herdr integration status`.
- In each Codex account, review the Herdr `SessionStart` hook with `/hooks` after installation or an update. Trust it only if you recognize it. A policy that permits only managed hooks blocks this user hook even after you trust it.
- Run `./install.sh` again after you pull.

## What install.sh does

- Copies each tool folder into its home. A replaced file stays beside it as `<name>.bak`. Links between homes stay outside the repo.
- Follows the `settings.json` link to identify named Claude homes that share the primary settings. It restores their links to `CLAUDE.md`, `skills` and `agents`. It skips linked home directories and homes with private settings.
- Merges `codex/config.toml` separately into `~/.codex`, `~/.codex-reserve` and each `~/.codex-<name>` whose `AGENTS.md` links to the primary file. The installer backs up conflicting paths as `<name>.bak-<UTC time>` before linking `AGENTS.md`, `agents`, `rules`, `requirements.toml`, `hooks.json` and `mcp-oauth-locks` to their counterparts in `~/.codex`. Herdr can install the primary hook file later.
- Requires a separate directory for each named Codex account. Each `auth.json` and `config.toml` must be a regular file with no other links. If a link prevents installation, inspect it before moving it to a backup. Keep the original shared files in `~/.codex`. Do not copy `auth.json` between accounts.
- Merges settings for Claude Code, Codex and Grok. Repo values win for managed keys. Claude Code retains local permission hooks. The installer adds its [unattended removal check](claude/README.md#settings) only when the optional guard is off. Codex retains personal skill rules in order and puts managed rules last. Only [reserve](#codex-reserve) also gets settings from the primary Codex account. The installer removes retired keys such as `personality` and the name-keyed `apps.figma` and `apps.google_drive` in Codex. It clears permission lists in Claude and Grok, and prints a notice when the merge drops Claude rules. It does not count guard rules while the guard is on or being removed. With the [optional guard](#safety) on, it then adds the guard lists to the Claude settings. It removes the old Claude command and review hooks from settings. It keeps unrelated hook commands.
- Keeps Codex's context small: the bundled system skills are off, and each ChatGPT app connector is off except GitHub, Search Service, Hotline and the desktop app's Automations.
- Copies the skills into `~/.agents/skills`, and links them into `~/.claude/skills`.
- Updates an unchanged Workbench skill from a known release. It preserves local edits, extra files and custom links. After installing Workbench or finding a matching copy and link, the installer moves the unchanged `herd` skill to `~/.agents/herd.bak` and removes its Claude link only when both match this setup and the backup path is free. It leaves custom Herd copies and links in place.
- Builds [`workbench`](herdr-app/workbench-cli/src/bin/workbench/) and [`workbench-render`](herdr-app/workbench-cli/src/bin/workbench-render/) with Cargo and the locked dependencies before replacing any installed file. Copies both binaries, the [Zsh and Python helpers](herdr-app/workbench-cli/helpers/), `bin/quiet`, `bin/scratch`, `bin/agent-stats`, `bin/codex-reserve` and `bin/agent-browser` into `~/.local/bin`. The CLI source stays out of `~/.config/herdr-app`. On macOS it installs `herdr-app/workbench-cli/assets/HerdrTools.ttf` in `~/Library/Fonts` and adds the three logo characters from [ghostty/config](ghostty/config) to the macOS Ghostty settings.
- On upgrade, copies pins, refresh times and cached account data once. It keeps the originals, skips existing data and leaves cleared data alone on later installs. If an install reports an interrupted migration, check the originals in the folder it names before restoring missing files. The installer removes only unchanged copies of the previous `cs-*` helpers. Update picker settings in `~/.zshrc` to use the `WORKBENCH_` prefix and replace any old [Herdr startup hook](#herdr-startup).
- Copies `src/AGENTS.md` into `~/.local/src`, and merges `worktrunk/config.toml` into `~/.config/worktrunk/config.toml`.
- Merges `herdr/config.toml` into `~/.config/herdr/config.toml`, and copies `herdr/status.sh` beside it. Run `herdr server reload-config` to load it in a running herdr. Copies the `repo-label` plugin into `~/.config/herdr/plugins` and links it: each workspace in `~/.local/src/<owner>/<repo>/<folder>` gets the label `<repo>`, not herdr's `main` or branch folder. When the workspace leaves `~/.local/src`, it gets herdr's label for its folder again. A name you give a workspace stays. The plugin also lists the agent sessions of each workspace under its branch in the spaces list, one row each with its state symbol and the title that the agent sets, such as the Claude Code session title, and up to 4 rows, the last `+N more`. It puts each title in the top border of its pane, and the config frames a lone pane too so that it has one; a name you give a pane with `herdr pane rename` stays. It keeps the workspaces of one repo together in the list, and one you drag out of its block goes back. A title changes when its session changes state, such as at the end of a turn, because herdr runs no plugin hook when only a title changes. herdr groups only the workspaces that `herdr worktree` opens, so the plugin does this in place of collapsible groups. `herdr plugin disable local.repo-label` turns it off.
- Installs [agy detection rules](herdr/agent-detection/agy.toml) for compact approval prompts. The local manifest replaces the upstream one. After an update, run `herdr server reload-agent-manifests`. See [Herdr issue 6141](https://github.com/herdrdev/herdr/issues/6141).
- Copies the [Herdr desktop mods](herdr-app/mods/) and `AGENTS.local.md`. Each mod gets local copies of its shared modules. The installer builds the [`workbench` layout](#herdr-desktop-app) from Herdr’s `main` layout. The guides stay in the setup checkout.
- On macOS, installs [the Herdr login item](herdr-app/workbench-cli/com.jpc4729.herdr-login.plist) in `~/Library/LaunchAgents`. The installer leaves an existing file or link in place.
- Copies [Workbench templates](herdr-core/templates/) into `~/.config/herdr-core/templates` or the corresponding folder under `XDG_CONFIG_HOME`.
- On macOS, writes the managed-hooks-only policy from `codex/requirements.toml` as an ordinary preference. [Codex requires a forced preference](https://github.com/openai/codex/blob/rust-v0.177.4/codex-rs/config/src/loader/macos.rs#L161-L187) to enforce it.
- Fetches Emil Kowalski's skills into `~/.local/share/emil-kowalski-ui-skills` and the UI UX Pro Max skill into `~/.local/share/ui-ux-pro-max`, each pinned to one commit: the copies that the `ui-refs` skill reads. It fetches a copy again only when its pin in `install.sh` changes.

For merged settings, a changed file gets a private `.bak` containing its previous contents. A repeat install with the same settings leaves both files in place. On macOS, the installer refuses a replacement that would discard an access-control list or change the live file's owner or group. If an app changes the settings during the merge, close the app and rerun `./install.sh`. If an interruption or a backup conflict prevents restoration, the previous backup remains in `.setup-settings.*/previous/` beside the settings file. Run `bash tests/install-settings.sh` to check the installer in a temporary home.

### Codex reserve

`./install.sh` copies project trust, plugin and app access, marketplaces and tool approvals from the updated primary settings to `~/.codex-reserve/config.toml`. It removes revoked approvals and disables plugins removed from the primary settings. An explicit plugin disable in reserve stays until primary enables that plugin. Running `codex-reserve` alone leaves these settings unchanged.

For MCP servers in both accounts, the installer compares the URL, command, arguments and working directory. If they differ, it disables the reserve entry and keeps its connection settings. Other servers stay with their account. For the desktop tools, the installer also copies the browser settings and Computer Use notifications. The Node server uses the reserve home and browser cache. Computer Use runs from the primary home. If a desktop command changes or disappears, the installer keeps an entry with private settings disabled and removes its approvals.

The installer copies missing plugin versions before it publishes the settings. It saves conflicting versions under `~/.codex-reserve/plugins/cache.bak/<market>/<plugin>`. If the same version has different MCP servers or commands in the two accounts, the installer stops before it changes the reserve settings. Check both packages before you retry. Local headers and credentials stay with their account. Reserve reads Git marketplaces from the primary checkout. It uses its own bundled catalog if present and otherwise links to the primary catalog.

Remote plugins can differ by account. Compare the enabled versions after a change. Replace `openai-curated-remote` with `openai-bundled` or `paper` to check those marketplaces.

```sh
for account in codex codex-reserve; do
  echo "$account"
  "$account" --no-daemon plugin list --marketplace openai-curated-remote --json |
    jq -r '.installed | sort_by(.pluginId)[] | select(.enabled) | [.pluginId, .version] | @tsv'
done
```

## Layout

```text
claude/            → ~/.claude             the reference: rules, settings, nine agents, status line
codex/             → ~/.codex              rules, config, eight agents, policy
                   → ~/.codex-<name>       shared instructions, separate Codex login and config
grok/              → ~/.grok               rules, config, eight agents
guard/             → ~/.claude, ~/.codex   optional, only with --guard: Git approval prompts and tool blocks
skills/my-skills/  → ~/.agents/skills      skills I wrote or adapted
skills/vendored/   → ~/.agents/skills      vendored skills, pinned in skills-lock.json
bin/quiet          → ~/.local/bin/quiet    one line on a pass, full output on a failure
bin/scratch        → ~/.local/bin/         a new task folder in /tmp/agents/<owner>/<repo>/ for an agent's temp files
bin/agent-stats    → ~/.local/bin/         Claude Code agent runs, minutes, efforts, list-price costs and quality guards
bin/codex-reserve  → ~/.local/bin/         run Codex with the second account
herdr-app/workbench-cli/
                   → ~/.local/bin/         workbench, workbench-render and their Zsh and Python helpers
bin/agent-browser  → ~/.local/bin/         runs the real agent-browser: at most 3 sessions, none when memory is low, nice 10, 10-minute idle stop
src/AGENTS.md      → ~/.local/src/         rules for agents: layout, branch names and worktrees
worktrunk/         → ~/.config/worktrunk   the worktree path for that layout, merged
herdr/             → ~/.config/herdr       theme, tab bar, host vitals, repo labels and session titles for herdr, config merged
herdr-app/         → ~/.config/herdr-app   desktop mods, local instructions and generated layout
herdr-core/        → ~/.config/herdr-core  worker and reviewer templates for Workbench
docs/local-src.md                          the ~/.local/src notes for people
AGENTS.md                                  rules for an agent that edits this repo
.githooks/commit-msg                       Conventional Commits subject, 72 characters at most
```

To turn on the commit hook in a clone, run `git config core.hooksPath .githooks`.

## Rules

Every tool gets the same short core:

- Do exactly what you ask, at the quality a strict senior reviewer would approve.
- Favor clear code. Share logic that must stay in sync. Check callers, configuration and public contracts before removing obsolete code or dependencies.
- Check answers, analysis and reviews against their sources without editing. For code changes, run the full CI test suite. Limit lint, format and type checks to the affected files.
- Follow the repo's test rule. When it has none, add a test for each bug fix and each new branch of logic, where the repo keeps tests of that kind, through the public interface.
- Make routine, reversible choices and leave unrelated bugs alone. Ask only for a required approval, a step only you can take or an important decision without a safe default.
- Reply in ASD-STE100 Simplified Technical English, with evidence and no bold.
- Build simple changes directly. For complex work, start workers on open tickets once their dependencies pass. Resume with the remaining tickets. Check the whole diff before any requested commit. Report any remaining defect first.
- Start a workflow, loop or cloud task only when you ask, with 3 retry rounds at most.

Git:

- Reads are free. Git writes and pull requests need your request. One request to commit or push covers a run of work. A request to merge a branch also lets Codex fetch that branch without forcing updates or pruning refs. Other writes need their own request.
- Agents stay in the starting checkout and on its branch unless you specify another checkout. They never switch a checkout to another branch. Your Git target takes priority over the repo's workflow. “Commit all and push” sends all changes to the same branch on the remote, including `main`. If the push fails, agents report the error.
- Agents create a branch, worktree or pull request only when you ask. After a merge, explicitly request a pull in the primary clone, worktree removal or both. Removing a worktree keeps the branch unless you also request its deletion.
- Codex sets `GIT_EDITOR`, `GIT_SEQUENCE_EDITOR` and `GIT_MERGE_AUTOEDIT` for its shell, so an agent's git command never waits in an editor. The Codex desktop app writes Conventional Commit messages and pull request text with no generated-by or co-author line. These settings control only the text that the model writes: the app can still add its own `Co-authored-by` trailer.

## Worktrees

- Keep checkouts in `~/.local/src/<owner>/<repo>/<folder>`. Keep the primary clone on the default branch, such as `main`.
- Worktrunk makes each worktree there: `wt switch -c feat/oauth-refresh` makes `feat-oauth-refresh/`.
- Branch names are `<type>/<slug>`: a Conventional Commits type, then 2 to 5 lowercase words in kebab-case.
- Agents keep related work in this checkout on one branch for one pull request. They skip offers to split it.
- When you ask for a worktree, an agent uses `wt switch` and adds `-c` only for a new branch. Unless you ask it to continue there, it gives you a command to start a new session with the same account and a kickoff prompt. It writes a handoff when the new session needs context from the conversation.
- See [docs/local-src.md](docs/local-src.md) for commands and cleanup. Claude Code reads `~/.local/src/AGENTS.md` in each session under `~/.local/src` because `claude/settings.json` loads `AGENTS.md` together with `CLAUDE.md`.

### Workbench

Run `workbench` from any folder to search by repo, branch, tool or title. `workbench` compiles its key handlers once while it reads cached usage. You can type, change profiles, resize or press Esc while the list loads. Enter, Ctrl-G and Ctrl-T work once the list is ready. A single match for `workbench <query>` opens directly.

In the Herdr desktop app on macOS, `workbench` uses Kitty graphics to show the same Claude, Codex and Antigravity logos as the sidebar. It sends the three embedded PNGs only to an interactive local terminal with `HC_TERMINAL_ID`, outside SSH, tmux and the Herdr TUI (`HERDR_ENV`).

Other local Mac terminals use the Herdr Tools font. Ghostty maps U+FC001 through U+FC003 to Herdr Tools. Restart the terminal after the first install if you see empty boxes. SSH sessions and machines without the font use `✻`, `⬡` and `✦`. Set `WORKBENCH_LOGOS=text` to force the symbols or `WORKBENCH_LOGOS=font` to force the font.

The Spaces tree groups sessions by repo and checkout. A closed folder shows how many agents are blocked (`×`), done (`✓`), working (`◐`) or idle (`○`). In a narrow window it shows the most urgent state. The `↺` symbol marks a saved session. Repos with the same name include the owner.

- Enter starts the selected tool in a repo or checkout, resumes a saved session in its folder or focuses a live pane inside Herdr. If you press Enter while opening or closing a row, `workbench` waits for the new selection. Ctrl-G starts primary Codex in a folder. Ctrl-T opens a shell there. Run `exit` to return to your original shell.
- Clear the search and press Ctrl-O to select the next waiting session. This opens its parent rows and visits blocked agents first, then finished agents. Press Enter to focus the selected pane. The Herdr desktop app lists local agent terminals in the current window using their current folders from `hc`. The TUI uses `herdr agent list`.
- `workbench` passes `--yolo` to every Codex account and `--dangerously-skip-permissions` to agy on start and resume. In the Herdr TUI and desktop app, `workbench` also passes `--no-daemon` so each local Codex session keeps its own terminal identity. Focusing a live pane keeps its current settings.
- Right expands a repo or checkout. Left closes it. Ctrl-S pins or unpins a repo. Repos in `${XDG_STATE_HOME:-$HOME/.local/state}/workbench/pins` come first, then repos with blocked or completed sessions, then the most recently used repos. Each picker keeps its pin order while you open and close rows.
- Ctrl-/ toggles the preview. It shows usage and the selected repo's worktrees, checkout changes and commits, or session details. It sits beside the list at 150 columns, underneath in narrower windows and hides below 18 lines.
- On a repo or checkout, Tab and Shift-Tab cycle through Claude profiles, Codex accounts and agy when there are at least two choices. Choose directly with `workbench --work` for `~/.claude-work`, `workbench --config <existing folder>`, `workbench --codex`, `workbench --codex-<name>` or `workbench --agy`. A Claude profile with the same name takes precedence, but `here`, `config`, `list`, `session` and `start` are reserved. Use `workbench --config <path>` for a profile with one of those names. An unavailable `--codex-<name>` stops the picker. Other arguments go to Claude.
- For a new session, `workbench` suggests the Claude profile with the lowest peak usage across the five-hour and weekly windows. `default` means `~/.claude`. Tab or a flag fixes the choice.
- On a saved Claude session, the prompt shows the original profile unless you choose another Claude profile with a flag, Tab or Shift-Tab. Starting from the profile shown, these keys cycle through Claude profiles only. They update the prompt and keep the session and search text in place. If you choose a different home, `workbench` copies the transcript, subagents and tool results there. The original stays. A newer copy stays in place and a conflicting copy stops the resume.
- Search by tool or account name, such as `codex-reserve`, to find its sessions. The `Acct` column shows the name of each extra Codex account, such as `reserve`. Saved Claude Code and Codex worker sessions have titles that start with `worker:`. Handoff sessions keep their titles.
- `workbench --here` works in any folder. It lists the profiles and tools with their usage, with the cursor on the profile that `workbench` would preselect or that a flag selects. The Sessions section lists saved sessions in that folder, newest first, up to 30 each for Claude, each Codex home and agy. Usage refreshes while it is open, and the cursor follows the new preselection until you move it. On a profile row, Tab and Shift-Tab move the cursor to the next or previous matching profile. Enter starts that profile here, even if you press it right after Tab. Only Claude gets extra arguments. Saved sessions use the same controls as in `workbench`. Esc, or nothing to pick, starts nothing. Use `workbench --here --start <id>` to launch a listed profile directly. An unknown ID starts nothing.
- `workbench --list sessions` prints the saved sessions in this folder, newest first. The tab-separated fields are kind, target, tool, owner, age, folder and title. `workbench --here --session <target>` resumes a listed session. Use only one of `--list`, `--start` and `--session` per command. Use `--config <home>` to continue a Claude session under another profile, or `--codex` or `--codex-<name>` to select the owner of a shared Codex thread. For a Claude home outside `~/.claude` and `~/.claude-*`, pass the same `--config <home>` to the list and resume commands so both check that home for saved and running sessions.
- `workbench --list accounts` prints each account with its login state, cached usage and last refresh times. Add `--refresh` after `accounts` to check accounts due for an update. `workbench --list profiles` prints tab-separated profile IDs, labels, tools, cached usage, reset times and the preselection flag. `workbench --list repos` prints the owner and repository, name, checkout path and pin flag. It includes `~/.dotfiles` when it has an origin.

![The picker shows example usage, expands a repo and checkout, finds a login session and opens its folder in a shell.](herdr-app/workbench-cli/demo.gif)

The recording shows the former command name, `cs`. Run `workbench` to open the picker.

`workbench` checks Git and session history in parallel. It lists up to 30 recent sessions each for Claude, each Codex home and agy. For Claude, `workbench --here` and `workbench --list sessions` stop reading batches of transcript headers once they find 60 eligible sessions in the current folder. The main picker also reads older headers to sort checkouts. Each Codex account has its own thread index and usage row. For agy, the picker checks idle IDs from `agy conversations list` against one local checkout in the read-only summaries database. Each Codex and agy reader has a two-second budget, so results can be partial.

The usage rows show percent used. A dash means unavailable. The preview leaves one blank line between profiles when at least four lines remain for details. The two agy rows for Gemini and Claude/GPT stay together and share one selection. The picker refreshes in the background at most once every five minutes per home using Claude's undocumented `/usage`, Codex's `account/rateLimits/read` and [agy usage](https://antigravity.google/docs/cli/commands/usage/) on agy 1.5.22 or later.

The Herdr TUI runs `~/.local/bin/workbench-limits.py` every 30 seconds to read `${XDG_CACHE_HOME:-$HOME/.cache}/workbench-limits`. The tab bar shows the higher usage for each provider or pool and the age of readings older than 15 minutes. Expired windows and readings at least 24 hours old disappear.

Two settings control the layout and Git details. Export them in `~/.zshrc` or set them for one run with `WORKBENCH_LAYOUT=flat workbench`.

- `WORKBENCH_LAYOUT=tree` is the default. Typing searches all rows by exact text. `WORKBENCH_LAYOUT=flat` shows the checkouts, then the sessions open in herdr, then the recent ones, in place of the tree.
- `WORKBENCH_BRANCH_INFO` adds Git details. Use `base` to show commits ahead of and behind `origin/HEAD`, `merged` to flag a merged branch or a missing upstream, and `pr` to show the pull request in the preview using [gh](https://cli.github.com). You can combine them with `export WORKBENCH_BRANCH_INFO='base merged'`. All are off by default.

To test the checkout, run these commands from the repo root. The checkout wrapper `bin/workbench` and the demo both run the Rust release build.

```sh
(cd herdr-app/workbench-cli && env -u CARGO_BUILD_TARGET cargo build --locked --release --target-dir target)
python3 -I herdr-app/workbench-cli/tests/workbench.py
python3 -I herdr-app/workbench-cli/tests/workbench-codex.py
python3 -I herdr-app/workbench-cli/tests/workbench-recovery.py
python3 -I herdr-app/workbench-cli/tests/workbench-agy.py
python3 -I herdr-app/workbench-cli/tests/workbench-limits.py
```

To record the demo after the build, run `vhs herdr-app/workbench-cli/demo.tape` from the repo root on macOS. It needs [VHS](https://github.com/charmbracelet/vhs). The [demo script](herdr-app/workbench-cli/demo.sh) builds example repos, sessions and profiles in a temporary folder.

### Herdr startup

At the next macOS login, the login item opens `/Applications/Herdr.app` in the background if it is installed. You can quit the app and leave it closed.

To recover local desktop sessions and open `workbench` in new, focused Herdr TUI panes, add this optional line to `~/.zshrc` after you put `~/.local/bin` on your PATH. Open a new shell to load it.

```zsh
source ~/.local/bin/workbench-shell.zsh
```

After a restart, Herdr’s own resume command takes priority. Otherwise, the hook tries once at the first idle prompt to [resume the saved session](herdr-app/docs/sessions.md#recover-after-a-restart) in its original folder and account. It sends no prompt. If the resume fails, correct the error and run `workbench-recover` in that terminal.

Esc returns to the prompt. The hook skips panes with a queued restore command and panes opened with `--no-focus`. It sets `WORKBENCH_AUTO_PANE` so a later shell in the same pane, including one opened with Ctrl-T, skips the picker.

### Herdr desktop app

See [Herdr Workbench](herdr-app/README.md) to enable the layout, manage sessions and accounts, use Notes and Stickies, or work with Git. The desktop app and the Herdr TUI have separate sessions.

## Subagents

- `scout`: finds the facts before a question to you. Read-only.
- A `worker` does research, searches and code changes. A `Done` report has a limit of 1500 characters.
- `verifier`: checks finished work claim by claim, with no bias to find problems. One line per claim, then a verdict. One `verifier` checks the whole diff of a plan. Without a plan, one starts only when a mistake is costly: a schema or stored data, money, login or permissions, concurrency, or an API that others use.
- `planner`: writes 1 to 5 tickets for complex work with dependent steps, and a fresh `worker` builds each one. Independent tickets run together as slots open. In each tool the planner writes its plan file in `~/.local/state/plans` itself, and the main session shows you the plan path and its tickets.
- `clerk`: Claude only. One narrow task on Haiku 5.5, such as a summary, a list or a count.
- `researcher`: answers one question from the web and current docs, and gives each fact with its URL and the date of the source. Read-only.
- [`designer`](claude/WORKFLOWS.md#prompts-to-copy) compares UX or UI options and recommends a flow and checks. Give it the task, constraints, evidence and any visual direction from the user or product. The main session includes the chosen flow and checks in the plan or implementation brief.
- The `reviewer` checks the specified revision, patch or working tree. Plans and high-risk changes get a deep review and a `verifier` at any size. Otherwise, a typo or comment fix, or a change of at most two files and 30 lines total, needs only the main agent's review. Other changes get one `reviewer`. Each agent that reported a problem checks its fixes once.
- `browser`: checks a web page or app in a real browser with the `agent-browser` CLI, and gives PASS or FAIL for each expected result. It changes no code.
- The parent gives subagents wide reads, big split changes and reviews, and checks each diff they return. The final review reads the diffs of plan tickets.
- Details for Claude are in [claude/README.md](claude/README.md).

## Safety

- Claude Code uses `bypassPermissions`, Codex uses `never` with `danger-full-access` and Grok uses `always-approve` with `yolo`.
- These defaults let agents run commands with your account’s access outside the checkout. Use trusted projects. The instructions give agents standing permission for local scripts and isolated headless browser tests, screenshots and traces. They exclude personal browser profiles. Git writes and sensitive actions still need your authorization. Tool, project and operating system policies can still apply.
- The installer moves unchanged copies of `allow.rules`, `filesystem.rules`, `git.rules`, `package-managers.rules` and `secrets.rules` to `*.rules.retired`. It preserves custom rules, links and existing backups.
- For approval prompts on destructive Git, GitHub CLI and Worktrunk commands, run `./install.sh --guard`. It adds the [guard](guard/) `ask` list and its `deny` list, which blocks plan mode, worktree and remote agents, and the scheduling and notification tools, to `~/.claude/settings.json`. Grok also reads these rules. It installs `~/.codex/rules/guard.rules`, keeps a replaced copy as `guard.rules.bak`, and skips a linked `~/.codex` or rules folder. Later plain runs keep the guard. `./install.sh --no-guard` removes it. Run `bash tests/guard-codex-rules.sh` to check the Codex rules. Ask rules prompt even in `bypassPermissions` mode, so a Workbench worker waits in its pane until you answer. What Codex does with a prompt rule under `never` is not tested.

## Why

Git and branches:

- One folder has one branch, one index and one set of files. A branch change by one agent changes the files under every other agent there.
- A worktree has its own index, so its commits and its pull request hold only its own changes.
- Agents work in your folder and branch, so you see each change where you work. A task that needs another branch uses a separate worktree.
- Git writes and pull requests wait for your ask, so you decide what changes your work and what leaves your machine.

Short text:

- Less text means better adherence, and each rule line costs context in every request.
- STE and no bold: one meaning per word, and easy to scan.
- `quiet` keeps a long passing log out of the context.
- The default is one review and one fix round. Ask explicitly for a score or an additional review.

Subagents:

- A subagent keeps the main context small: it does the wide read or the long run, and only its result comes back.
- Role prompts tell the scout, verifier, reviewer, researcher, designer and browser to leave files unchanged.
- `verifier` starts with a fresh context and has no quota of problems, because invented findings cost extra rounds.
- Subagents do not follow the main session's rules, because "ask me" or "run the checks" would fight their jobs.
- `clerk` costs at least 20 times less than Opus 5.5 for a prompt up to 100K tokens. It is weaker at judgment, so the parent checks each result.
- The parent reviews each diff a subagent returns, because a report is a claim, not proof.

## Skills

The 25 skills are in [skills/](skills/README.md), one copy for every tool.

- `skills/my-skills/`: 17 skills that I wrote, or adapted from other skills, such as `wayfinder` and `handoff` from Matt Pocock's skills.
- `skills/vendored/`: 8 skills from upstream, each with its upstream `LICENSE`.

The main session favors native subagents for short tasks and specialists, and the [Workbench skill](skills/my-skills/workbench/SKILL.md) for large independent tasks in separate Herdr terminals. To request it directly, use `/workbench <task>` in Claude Code or Grok, or `$workbench <task>` in Codex. Say `trigger parallel workbench subagents` to start ready, independent tasks together and queue the rest until slots open. Each task has one owner. Workers share the checkout and edit the same files only in sequence. If Workbench is unavailable, the main session uses native workers for unstarted tasks unless you require Workbench.

The main session can run up to 3 live Workbench workers or reviewers directly across all runs. Each can run 1 live Workbench child. The child cannot start another Workbench agent. Idle and blocked terminals count until they finish, the coordinator stops them or you take ownership. These limits depend on cooperation. Agents must start each Workbench worker or reviewer with `herd.py start`. A direct `hc run` can bypass the limits. The main session and both Workbench levels can use native subagents as their tools allow. Native subagents cannot use the skill and do not count toward these limits.

The skill needs Python 3, a live Herdr desktop terminal, `hc` and the [worker and reviewer templates](herdr-core/templates/). Name a tool for each task or use the coordinator's tool. Claude Code and Codex workers use the default accounts even if the coordinator uses another profile. Start the Herdr core without `CLAUDE_CONFIG_DIR` or `CODEX_HOME`. Each variable blocks workers for its tool. Grok starts with `--trust`. Codex workers use `gpt-6.3-astra`, `--no-daemon` and `--yolo`.

For each file or folder a worker will edit, the coordinator adds `--owns <path>` to `herd.py start`. The command rejects overlaps with paths that other live workers registered. Workers without `--owns` have no such check. After the coordinator acknowledges a report, `herd.py status` can show `work_changed: true` for a worker ready to stop. This check uses file metadata. Review the diff and check the work again before you acknowledge it again.

Each worker writes a report. Claude Code and Grok coordinators wait in the background. A Codex coordinator receives the first word of the report and its path. If delivery fails, type `check worker reports` in the coordinator. After an interrupted send, check `herd.py status` for `unconfirmed_message`. Check the worker’s screen before you [resend a missing message](skills/my-skills/workbench/references/recovery.md).

The main session reviews the whole change. Cleanup requires the original `scratch herd-<slug>` folder, its `logs/run.md` ledger and a confirmed finish for all its workers. `herd.py runs` lists folders that no live worker uses under `idle_folders`. Check each entry’s `next` step before cleanup.

To test the skill and its cleanup checks without starting Herdr Core, run these commands.

```sh
python3 -I tests/herd.py
python3 -I tests/herd-hc.py --self-test
```

Use [Context Doctor](skills/my-skills/context-doctor/SKILL.md) to review project `AGENTS.md` files. Its default `checkup` is read-only. Use `treat` to trim existing instructions or `scaffold` to add missing guidance. Run `bash tests/context-doctor.sh` to test the skill.

Select [paper-use](skills/my-skills/paper-use/SKILL.md) in Codex and name the scope of the change. Try “Change the title on this instance only” or “Show me every use of this component before changing its default.” The [worked example](skills/my-skills/paper-use/references/component-example.md) shows both scopes.

## License

[MIT](LICENSE), except the vendored skills, which keep their own licenses. [skills/README.md](skills/README.md) names the source of each adapted skill.

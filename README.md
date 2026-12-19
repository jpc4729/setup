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
- For a second CLI account, run `codex-reserve login` once after installation. Use `codex-reserve` to set `CODEX_HOME` to `~/.codex-reserve` for one command. Each account keeps its own login, sessions, plugins, hook approvals and local settings. Local `codex-reserve resume` and `codex-reserve fork` use `--yolo` unless you choose a profile or set permissions.
- Sign in with `codex mcp login sentry` and `codex mcp login tradingview`. With direct macOS Keychain storage, all homes share these [MCP sign-ins](https://github.com/openai/codex/blob/rust-v0.177.4/codex-rs/rmcp-client/src/oauth.rs#L1160-L1187) and coordinate token refreshes. Signing out of a shared server affects all homes. [File storage](https://github.com/openai/codex/blob/rust-v0.177.4/codex-rs/config/src/types.rs#L153-L170) needs a separate sign-in per home. Compare `codex mcp list` and `codex-reserve mcp list`.
- For Paper Desktop, run `codex plugin marketplace add paper-design/agent-plugins`, then `codex plugin add paper-desktop@paper`. Repeat with `codex-reserve` if you use Paper there. The Codex settings preapprove all tools in this plugin, including deletion. Open a file in Paper Desktop and start a new Codex session. [Paper plugin marketplace](https://github.com/paper-design/agent-plugins/blob/main/.agents/plugins/marketplace.json)
- For [Herdr session restore](https://herdr.dev/tui/docs/integrations/), run `herdr integration install antigravity-cli` for agy and `herdr integration install codex` for Codex. Check `herdr integration status`.
- In each Codex account, review the Herdr `SessionStart` hook with `/hooks` after installation or an update. Trust it only if you recognize it. A policy that permits only managed hooks blocks this user hook even after you trust it.
- Run `./install.sh` again after you pull.

## What install.sh does

- Copies each tool folder into its home. A replaced file stays beside it as `<name>.bak`. Links between homes stay outside the repo.
- Follows the `settings.json` link to identify named Claude homes that share the primary settings. It restores their links to `CLAUDE.md`, `skills` and `agents`. It skips linked home directories and homes with private settings.
- Merges `codex/config.toml` separately into `~/.codex`, `~/.codex-reserve` and each `~/.codex-<name>` whose `AGENTS.md` links to the primary file. The installer backs up conflicting paths as `<name>.bak-<UTC time>` before linking `AGENTS.md`, `agents`, `rules`, `requirements.toml`, `hooks.json` and `mcp-oauth-locks` to their counterparts in `~/.codex`. Herdr can install the primary hook file later.
- Requires a separate directory for each named Codex account. Each `auth.json` and `config.toml` must be a regular file with no other links. If a link prevents installation, inspect it before moving it to a backup. Keep the original shared files in `~/.codex`. Do not copy `auth.json` between accounts.
- Merges settings for Claude Code, Codex and Grok. Repo values win for managed keys. Codex retains personal skill rules in order and puts managed rules last. Machine-specific values such as Codex's `notify` command stay in the live file. The installer removes retired keys such as `personality` and the name-keyed `apps.figma` and `apps.google_drive` in Codex. It clears permission lists in Claude and Grok, and prints a notice when the merge drops Claude rules. It does not count guard rules while the guard is on or being removed. With the [optional guard](#safety) on, it then adds the guard lists to the Claude settings. It removes the old Claude command and review hooks from settings. It keeps unrelated hook commands.
- Keeps Codex's context small: the bundled system skills are off, and each ChatGPT app connector is off except GitHub, Search Service, Hotline and the desktop app's Automations.
- Copies the skills into `~/.agents/skills`, and links them into `~/.claude/skills`.
- Updates an unchanged Workbench skill from a known release. It preserves local edits, extra files and custom links. After installing Workbench or finding a matching copy and link, the installer moves the unchanged `herd` skill to `~/.agents/herd.bak` and removes its Claude link only when both match this setup and the backup path is free. It leaves custom Herd copies and links in place.
- Builds the [`workbench` command](cs-view/src/bin/cs/) and [`cs-view` renderer](cs-view/src/bin/cs-view/) with Cargo and the locked dependencies before replacing any installed file. Copies both binaries, the [Zsh and Python helpers](cs-view/helpers/), `bin/quiet`, `bin/scratch`, `bin/agent-stats`, `bin/codex-reserve` and `bin/agent-browser` into `~/.local/bin`. On macOS it installs `cs-view/assets/HerdrTools.ttf` in `~/Library/Fonts` and adds the three logo characters from [ghostty/config](ghostty/config) to the macOS Ghostty settings.
- Leaves any existing `~/.local/bin/cs` in place. Use `workbench` in your shell and [Herdr startup hook](#herdr-startup). The picker keeps your existing pins and cached usage.
- Copies `src/AGENTS.md` into `~/.local/src`, and merges `worktrunk/config.toml` into `~/.config/worktrunk/config.toml`.
- Merges `herdr/config.toml` into `~/.config/herdr/config.toml`, and copies `herdr/status.sh` beside it. Run `herdr server reload-config` to load it in a running herdr. Copies the `repo-label` plugin into `~/.config/herdr/plugins` and links it: each workspace in `~/.local/src/<owner>/<repo>/<folder>` gets the label `<repo>`, not herdr's `main` or branch folder. When the workspace leaves `~/.local/src`, it gets herdr's label for its folder again. A name you give a workspace stays. The plugin also lists the agent sessions of each workspace under its branch in the spaces list, one row each with its state symbol and the title that the agent sets, such as the Claude Code session title, and up to 4 rows, the last `+N more`. It puts each title in the top border of its pane, and the config frames a lone pane too so that it has one; a name you give a pane with `herdr pane rename` stays. It keeps the workspaces of one repo together in the list, and one you drag out of its block goes back. A title changes when its session changes state, such as at the end of a turn, because herdr runs no plugin hook when only a title changes. herdr groups only the workspaces that `herdr worktree` opens, so the plugin does this in place of collapsible groups. `herdr plugin disable local.repo-label` turns it off.
- Installs [agy detection rules](herdr/agent-detection/agy.toml) for compact approval prompts. The local manifest replaces the upstream one. After an update, run `herdr server reload-agent-manifests`. See [Herdr issue 6141](https://github.com/herdrdev/herdr/issues/6141).
- Copies the [Herdr desktop mods](herdr-app/mods/) and builds the [`workbench` layout](#herdr-desktop-app) from the app's own `main` layout.
- Copies [Workbench templates](herdr-core/templates/) into `~/.config/herdr-core/templates` or the corresponding folder under `XDG_CONFIG_HOME`.
- On macOS, writes the managed-hooks-only policy from `codex/requirements.toml` as an ordinary preference. [Codex requires a forced preference](https://github.com/openai/codex/blob/rust-v0.177.4/codex-rs/config/src/loader/macos.rs#L161-L187) to enforce it.
- Fetches Emil Kowalski's skills into `~/.local/share/emil-kowalski-ui-skills` and the UI UX Pro Max skill into `~/.local/share/ui-ux-pro-max`, each pinned to one commit: the copies that the `ui-refs` skill reads. It fetches a copy again only when its pin in `install.sh` changes.

For merged settings, a changed file gets a private `.bak` containing its previous contents. A repeat install with the same settings leaves both files in place. On macOS, the installer refuses a replacement that would discard an access-control list or change the live file's owner or group. If an app changes the settings during the merge, close the app and rerun `./install.sh`. If an interruption or a backup conflict prevents restoration, the previous backup remains in `.setup-settings.*/previous/` beside the settings file. Run `bash tests/install-settings.sh` to check the installer in a temporary home.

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
cs-view/           → ~/.local/bin/workbench  choose a checkout or a Claude Code, Codex or agy session
cs-view/           → ~/.local/bin/cs-view    render the rows for workbench and workbench --here
cs-view/helpers/   → ~/.local/bin/           supply picker data, handle fzf callbacks and cache usage for workbench and Herdr
bin/agent-browser  → ~/.local/bin/         runs the real agent-browser: at most 3 sessions, none when memory is low, nice 10, 10-minute idle stop
src/AGENTS.md      → ~/.local/src/         rules for agents: layout, branch names and worktrees
worktrunk/         → ~/.config/worktrunk   the worktree path for that layout, merged
herdr/             → ~/.config/herdr       theme, tab bar, host vitals, repo labels and session titles for herdr, config merged
herdr-app/         → ~/.config/herdr-app   desktop session tree, launcher and system usage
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
- Agents never change the branch of a checkout. Unless you specify where to work, they decide from the size of the task whether to create a worktree.
- Agents and subagents stay in the current checkout. After a merge, explicitly request a pull in the primary clone, worktree removal or both. Removing a worktree keeps the branch unless you also request its deletion.
- Codex sets `GIT_EDITOR`, `GIT_SEQUENCE_EDITOR` and `GIT_MERGE_AUTOEDIT` for its shell, so an agent's git command never waits in an editor. The Codex desktop app writes Conventional Commit messages and pull request text with no generated-by or co-author line. These settings control only the text that the model writes: the app can still add its own `Co-authored-by` trailer.

## Worktrees

- Keep checkouts in `~/.local/src/<owner>/<repo>/<folder>`. Keep the primary clone on the default branch, such as `main`.
- Worktrunk makes each worktree there: `wt switch -c feat/oauth-refresh` makes `feat-oauth-refresh/`.
- Branch names are `<type>/<slug>`: a Conventional Commits type, then 2 to 5 lowercase words in kebab-case.
- Agents keep related work in this checkout on one branch for one pull request. They skip offers to split it.
- An agent uses `wt switch` to create a worktree and adds `-c` only for a new branch. It leaves the work to a new session. It gives you one command that starts a session there with the same Claude Code account, then a kickoff prompt, with a handoff document when the conversation has context that the new session needs.

### Workbench

Run `workbench` from any folder to search by repo, branch, tool or title. `workbench` compiles its key handlers once while it reads cached usage. You can type, change profiles, resize or press Esc while the list loads. Enter, Ctrl-G and Ctrl-T work once the list is ready. A single match for `workbench <query>` opens directly.

In the Herdr desktop app on macOS, `workbench` uses Kitty graphics to show the same Claude, Codex and Antigravity logos as the sidebar. It sends the three embedded PNGs only to an interactive local terminal with `HC_TERMINAL_ID`, outside SSH, tmux and the Herdr TUI (`HERDR_ENV`).

Other local Mac terminals use the Herdr Tools font. Ghostty maps U+FC001 through U+FC003 to Herdr Tools. Restart the terminal after the first install if you see empty boxes. SSH sessions and machines without the font use `✻`, `⬡` and `✦`. Set `CS_LOGOS=text` to force the symbols or `CS_LOGOS=font` to force the font.

The Spaces tree groups sessions by repo and checkout. A closed folder shows how many agents are blocked (`×`), done (`✓`), working (`◐`) or idle (`○`). In a narrow window it shows the most urgent state. The `↺` symbol marks a saved session. Repos with the same name include the owner.

- Enter starts the selected tool in a repo or checkout, resumes a saved session in its folder or focuses a live pane inside Herdr. If you press Enter while opening or closing a row, `workbench` waits for the new selection. Ctrl-G starts primary Codex in a folder. Ctrl-T opens a shell there. Run `exit` to return to your original shell.
- Clear the search and press Ctrl-O to select the next waiting session. This opens its parent rows and visits blocked agents first, then finished agents. Press Enter to focus the selected pane. The Herdr desktop app lists local agent terminals in the current window using their current folders from `hc`. The TUI uses `herdr agent list`.
- `workbench` passes `--yolo` to every Codex account and `--dangerously-skip-permissions` to agy on start and resume. In the Herdr TUI and desktop app, `workbench` also passes `--no-daemon` so each local Codex session keeps its own terminal identity. Focusing a live pane keeps its current settings.
- Right expands a repo or checkout. Left closes it. Ctrl-S pins or unpins a repo. Repos in `${XDG_STATE_HOME:-$HOME/.local/state}/cs/pins` come first, then repos with blocked or completed sessions, then the most recently used repos. Each picker keeps its pin order while you open and close rows.
- Ctrl-/ toggles the preview. It shows usage and the selected repo's worktrees, checkout changes and commits, or session details. It sits beside the list at 150 columns, underneath in narrower windows and hides below 18 lines.
- On a repo or checkout, Tab and Shift-Tab cycle through Claude profiles, Codex accounts and agy when there are at least two choices. Choose directly with `workbench --work` for `~/.claude-work`, `workbench --config <existing folder>`, `workbench --codex`, `workbench --codex-<name>` or `workbench --agy`. A Claude profile with the same name takes precedence, but `here`, `config`, `list`, `session` and `start` are reserved. Use `workbench --config <path>` for a profile with one of those names. An unavailable `--codex-<name>` stops the picker. Other arguments go to Claude.
- For a new session, `workbench` suggests the Claude profile with the lowest peak usage across the five-hour and weekly windows. `default` means `~/.claude`. Tab or a flag fixes the choice.
- On a saved Claude session, the prompt shows the original profile unless you choose another Claude profile with a flag, Tab or Shift-Tab. Starting from the profile shown, these keys cycle through Claude profiles only. They update the prompt and keep the session and search text in place. If you choose a different home, `workbench` copies the transcript, subagents and tool results there. The original stays. A newer copy stays in place and a conflicting copy stops the resume.
- Search by tool or account name, such as `codex-reserve`, to find its sessions. The `Acct` column shows the name of each extra Codex account, such as `reserve`.
- `workbench --here` works in any folder. It lists the profiles and tools with their usage, with the cursor on the profile that `workbench` would preselect or that a flag selects. The Sessions section lists saved sessions in that folder, newest first, up to 30 each for Claude, each Codex home and agy. Usage refreshes while it is open, and the cursor follows the new preselection until you move it. On a profile row, Tab and Shift-Tab move the cursor to the next or previous matching profile. Enter starts that profile here, even if you press it right after Tab. Only Claude gets extra arguments. Saved sessions use the same controls as in `workbench`. Esc, or nothing to pick, starts nothing. Use `workbench --here --start <id>` to launch a listed profile directly. An unknown ID starts nothing.
- `workbench --list sessions` prints the saved sessions in this folder, newest first. The tab-separated fields are kind, target, tool, owner, age, folder and title. `workbench --here --session <target>` resumes a listed session. Use only one of `--list`, `--start` and `--session` per command. Use `--config <home>` to continue a Claude session under another profile, or `--codex` or `--codex-<name>` to select the owner of a shared Codex thread. For a Claude home outside `~/.claude` and `~/.claude-*`, pass the same `--config <home>` to the list and resume commands so both check that home for saved and running sessions.
- `workbench --list accounts` prints each account with its login state, cached usage and last refresh times. `workbench --list profiles` prints tab-separated profile IDs, labels, tools, cached usage, reset times and the preselection flag. `workbench --list repos` prints the owner and repository, name, checkout path and pin flag. It includes `~/.dotfiles` when it has an origin.

![The picker shows example usage, expands a repo and checkout, finds a login session and opens its folder in a shell.](cs-view/demo.gif)

The recording shows the former command name, `cs`. Run `workbench` to open the picker.

`workbench` checks Git and session history in parallel. It lists up to 30 recent sessions each for Claude, each Codex home and agy. For Claude, `workbench --here` and `workbench --list sessions` stop reading batches of transcript headers once they find 60 eligible sessions in the current folder. The main picker also reads older headers to sort checkouts. Each Codex account has its own thread index and usage row. For agy, the picker checks idle IDs from `agy conversations list` against one local checkout in the read-only summaries database. Each Codex and agy reader has a two-second budget, so results can be partial.

The usage rows show percent used. A dash means unavailable. The preview leaves one blank line between profiles when at least four lines remain for details. The two agy rows for Gemini and Claude/GPT stay together and share one selection. The picker refreshes in the background at most once every five minutes per home using Claude's undocumented `/usage`, Codex's `account/rateLimits/read` and [agy usage](https://antigravity.google/docs/cli/commands/usage/) on agy 1.5.22 or later.

The Herdr tab bar reads the numeric cache in `${XDG_CACHE_HOME:-$HOME/.cache}/cs-limits` every 30 seconds. It shows the higher usage for each provider or pool and the age of readings older than 15 minutes. Expired windows and readings at least 24 hours old disappear. After switching accounts, old values can remain until the next successful refresh.

Two settings control the layout and Git details. Export them in `~/.zshrc` or set them for one run with `CS_LAYOUT=flat workbench`.

- `CS_LAYOUT=tree` is the default. Typing searches all rows by exact text. `CS_LAYOUT=flat` shows the checkouts, then the sessions open in herdr, then the recent ones, in place of the tree.
- `CS_BRANCH_INFO` adds branch data, none by default: `base` for the commits ahead and behind the default branch `origin/HEAD`, such as `main +4 -1`, `merged` for a pushed branch with no commit that the default branch lacks, or `gone` when its upstream is gone, and `pr` for its pull request in the preview under the profiles, from [gh](https://cli.github.com). For example, `export CS_BRANCH_INFO='base merged'`.

To test the checkout, run these commands from the repo root. The checkout wrapper `bin/workbench` and the demo both run the Rust release build.

```sh
(cd cs-view && env -u CARGO_BUILD_TARGET cargo build --locked --release --target-dir target)
python3 -I cs-view/tests/cs.py
```

To make the demo again after the build, run `vhs cs-view/demo.tape` from the repo root. It needs [VHS](https://github.com/charmbracelet/vhs), and `cs-view/demo.sh` builds the example repos, sessions and profiles in a disposable scratch directory.

### Herdr startup

- To open `workbench` in each new herdr pane, tab or workspace that has the focus, add these lines to `~/.zshrc`. Esc returns to the prompt. A queued restore command skips the picker. A pane opened with `--no-focus`, as scripts and agents do before `herdr pane run` or `herdr agent start`, gets a plain prompt. `WORKBENCH_AUTO_PANE` holds the pane ID, so a later shell in the pane, such as the one ctrl-t opens, does not open `workbench` again.

  ```zsh
  if [[ -n ${HERDR_PANE_ID-} && ${WORKBENCH_AUTO_PANE-} != "$HERDR_PANE_ID" ]] && (( $+commands[workbench] )); then
    export WORKBENCH_AUTO_PANE=$HERDR_PANE_ID
    autoload -Uz add-zsh-hook
    _workbench_first_prompt() {
      add-zsh-hook -d precmd _workbench_first_prompt
      local -a reply
      zmodload zsh/zselect && zselect -t 0 -r 0 && return 0
      herdr pane get "$HERDR_PANE_ID" 2> /dev/null | jq -e .result.pane.focused > /dev/null && workbench
    }
    precmd_functions=(_workbench_first_prompt $precmd_functions)
  fi
  ```

- `~/.local/src/AGENTS.md` has the rules for agents, and [docs/local-src.md](docs/local-src.md) the notes for people, with the `wt` commands and cleanup. Claude Code reads it in each session under `~/.local/src`, because `claude/settings.json` loads `AGENTS.md` together with `CLAUDE.md`.

### Herdr desktop app

Start the app once, then run `./install.sh` and select the layout with `herdr-app do layout.switch '{"name":"workbench"}'`. Each install rebuilds the layout from `main`. It needs one `sheet-side` spaces block, one `sheet-side` agents block and one `sidebar-footer` in a children array. If rendering fails, the previous layout stays in place. The desktop app and the Herdr TUI have separate sessions.

The `workbench` sidebar groups sessions by the repository and checkout of each session's current folder. Other local sessions appear under their folder and branch. Remote spaces stay separate. Each session shows its tool, title, state and the child terminals it started through `hc`. Claude Code's internal subagents do not use terminals.

- Click “Search or run” or press `Cmd Shift P` to open the command palette. On macOS, the button sits above Spaces in a window and beside the sidebar toggle in full screen.
- Open Accounts with the people button beside Spaces or “Accounts: Show usage…” in the palette. It shows login state, usage and reset times. Ctrl-R refreshes accounts due for a check. Use Connect to add a Claude Code or Codex account. Choose a name of up to 32 lowercase letters, digits, hyphens or underscores. Start with a letter or digit. A new space links the home to the primary instructions and runs the login. It leaves conflicting files in place. Use Log in for an existing account. If login fails, press Enter in that space to retry.
- Spaces shows a matching branch and folder only once. For example, the folder `feat-fix-login` appears as `feat/fix-login`. Hover over the checkout for its full path. Live and saved session labels omit a matching branch or folder suffix, so `Fix login | main` appears as `Fix login` under `main`. Hover over the session to see its full title.
- A local Git checkout shows its outgoing and incoming commits, such as `↑1 ↓3`, from local refs, and a dot when its tracked files have uncommitted changes. Right-click the row or click “…” to fetch all remotes, pull, push, sync, stash changes, pop the stash, abort a stopped merge or rebase, copy the path or name, or open Git output or settings. An item that is off shows why at its right. The `Git: …` palette commands use the same words, such as “Git: Pop stash”, and the selected session or worker's local checkout. Pull, Sync, Stash and Pop ask first if agents are working or blocked there, and Abort always asks. The question names its action, such as “Pull anyway”. Push targets only the tracked branch. Auto-fetch starts off.
- In the menu of a local checkout, “Copy path” copies the absolute path to the checkout root, even from a subfolder, and “Copy name” copies the root folder name. A folder outside Git copies its own path and name. A toast confirms each copy. Right-click a live session or click its “…” to show it, rename or close its space, or hide or show its child terminals.
- Choose “Workbench: Show Files and Changes buttons” in the palette to restore both tab bar buttons. Herdr saves the panel choice. You can also run `herdr-app do repo-spaces.show-panels`.
- Click a repository or remote row, or the chevron of any row, to fold its rows. On a focused row, ← folds and → unfolds them. Click a checkout or folder row, or press Enter on it, to fold or unfold it. Press and hold the row for half a second without moving to copy its absolute path, as “Copy path” does. Its tooltip says so. Click the counts beside a session to show or hide its child terminals. Click the waiting count or choose “Agents: Go to next waiting” (`repo-spaces.next-waiting`) to select the next blocked agent. It selects a finished agent only when no other blocked agent is available.
- Drag repositories and top-level folders on the same machine, checkouts within a repository, or live sessions within a checkout or folder. The line shows where the row and its children will go. The sidebar keeps the order when a machine disconnects. Saved sessions and child terminals stay with their parent and cannot move separately.
- Use `+` beside Spaces to filter repositories or open an empty space. Click the pin or press Ctrl-S to pin or unpin the selected repository. The popup and `workbench` share the same pins and show them first in pin order.
- A pinned repository keeps its place in Spaces after its last session closes. Click the idle row to choose a checkout. Spaces keeps its own drag order and refreshes pins after a popup change. To pick up changes from the shell, move the pointer into the expanded sidebar when the list is at least 30 seconds old. If the first read fails, Spaces retries once after two seconds.
- To open a folder, enter `~`, `~/.`, a path such as `~/.dotfiles`, or an absolute path in the same filter. Press Enter to check the folder and see the profiles. You can do this while the repository list loads.
- Use `+` on a repository to search checkouts and remote branches by name. A dot marks an open checkout. The popup reads local remote-tracking references such as `origin/feat/search` without fetching. Choose a remote branch, then a profile. Worktrunk creates the worktree from that branch or uses the local branch that already tracks it. The popup skips branches already checked out and branches that conflict with a local branch or checkout path.
- For an existing folder or checkout, choose a profile to start it in a new space, “Terminal” to open a shell, or “Saved sessions” to open `workbench --here`. Profiles show cached five-hour and weekly usage and reset times. The `+` on a remote folder opens `workbench --here` on that machine.
- Hover over a row at widths of 300 px or more to see up to two buttons in place of its counts, such as the terminal and `+` on a local checkout or folder. Their tooltips use the menu’s words, such as “Terminal here” and “New session…”. Below 200 px the sidebar is a rail of numbered spaces. The local `+` opens profiles immediately when the sidebar has a list less than 30 seconds old. Otherwise the popup loads the list from `workbench`.
- Press Tab, or move into the sidebar with pane navigation, to reach each Spaces row in order. Pane navigation lands on the shown session's row. The accent ring shows after Tab or an arrow key, not after a click. A click leaves the keyboard in the terminal, or on the session it shows. Enter does what a click does, and the context-menu key or Shift-F10 opens the row's menu.
- Choose “Saved sessions” in the menu of a local checkout or folder to show or hide its ten newest saved sessions under its live sessions. A ✓ marks it as on. Click a session to resume it. Right-click a saved session or click its “…” to resume it or copy its ID. For a Claude session, “Continue in another profile…” chooses a different profile. If a launch fails, turn Saved sessions off and on to retry.
- Right-click a local checkout, folder or repository row, or click its “…”, for its Recently closed group: up to 5 Claude, Codex and agy sessions you closed there in the last 7 days, with their age, and on a repository the checkout of each. Pick one to resume it in a new space. “Agents: Reopen last closed session” in the palette resumes the newest. A Claude session appears under the session ID read after its last change of state, so a `/clear` just before you close it does not offer the old one. A new Codex or agy session appears only if `workbench` lists it as active when the sidebar last saw it change state, less than an hour ago, and no other terminal of that tool, a sub-agent's too, still runs in that folder, so it does not offer a guess.
- Use the branch button or “New worktree” to enter a `<type>/<slug>` branch name. Select a profile to create the worktree with Worktrunk and start the session there. The terminal can ask for approval to run repository hooks. Esc returns to the row you selected.
- The branch list of `+` on a repository has Worktrees, Local branches and Remote branches sections. Each row shows its sessions and one state, such as `merged`, `folder gone`, `upstream gone`, `changes`, `↑2 unpushed`, `local only` or `PR #131`, from Worktrunk and `gh`, which the popup reads after the list shows. Without a working `gh` or Worktrunk the hints stay empty. Type a name that no branch has to get `Create worktree “<name>”…` below the list. The footer names the keys of each step.
- In that list, click “…” on a worktree or local branch, right-click it or press ⌘K to see its state and actions, as Remove worktree… in a linked worktree's menu and “Worktree: Remove worktree…” in the palette do. Go to its session, open or create its PR, remove the worktree and keep or delete its branch, or delete its remote branch. The cursor starts on the safest choice. A removal that would discard changes or delete unmerged commits first asks in a second step that names the loss, such as “Discard 3 changed files?”, and starts on “Back, keep everything”. Worktrunk saves discarded changes to `refs/wt-backup/<branch>`. The sidebar refuses the primary checkout, the default branch, a detached HEAD, a locked worktree and a worktree where an agent works or waits. If a project hook needs approval, it closes nothing and its toast opens the approval in a terminal. It closes the idle sessions there and checks the worktree again before it runs, and keeps one whose submodules hold commits on no remote unless the request names that loss. It deletes a remote branch only when it is merged or a merged or closed PR ended at its commit, never while a PR is open, and never while `gh` is missing or signed out. If `wt` still asks for a hook's approval, the toast opens the removal in a terminal, or the actions again for a removal that discards something.
- “Clean up N merged…” below the branch list, “Clean up merged…” in a repository's menu or “Worktree: Clean up merged…” in the palette lists, checked, the merged worktrees and branches that Worktrunk would prune, and in a Skipped section the others with why they stay, such as `agent working`, `session open` or `changes`. Branches merged less than a day ago wait. Space unchecks a row, and ⌘↵ removes the checked ones. Each goes through the checks of Remove worktree and never discards changes or unmerged commits. One toast says what was removed and what was kept, and why.
- In Agents, the sort button's “Grouped by checkout” groups sessions by their current folder, as Spaces does, so spaces that share a name such as `main` share one header and a checkout in `~/.local/src` reads as `<repo> › <branch>`. Child terminals stay under their session. “Priority” and the Pinned group work as in Herdr. The [`repo-agents` mod](herdr-app/mods/repo-agents/) is a fork of Herdr's Agents section, under Herdr's Apache 2.0 licence.
- The line above the footer shows CPU use, RAM use and free disk space. It refreshes every five seconds while the window is visible. A narrow sidebar uses shorter labels, and the rail below 200 px shows three bars.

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

The main session can run up to 3 live Workbench workers or reviewers directly across all runs. Each can run 1 live Workbench child. The child cannot start another Workbench agent. Idle and blocked terminals count until they finish or the coordinator stops them. The main session and both Workbench levels can use native subagents as their tools allow. Native subagents cannot use the skill and do not count toward these limits.

Workbench needs Python 3, `hc` and the [worker and reviewer templates](herdr-core/templates/). Each coordinator checks its workers' reports and follows up. The main session reviews the whole change. Claude Code and Codex workers use the default accounts even if the coordinator uses another profile. Each needs a Herdr core without a profile override for that tool. Grok starts with `--trust`. Codex workers use `gpt-6.3-astra`, `--no-daemon` and `--yolo`. Cleanup requires the original `scratch herd-<slug>` folder, its `logs/run.md` ledger and a confirmed finish for all its workers.

Use [Context Doctor](skills/my-skills/context-doctor/SKILL.md) to review project `AGENTS.md` files. Its default `checkup` is read-only. Use `treat` to trim existing instructions or `scaffold` to add missing guidance. Run `bash tests/context-doctor.sh` to test the skill.

Select [paper-use](skills/my-skills/paper-use/SKILL.md) in Codex and name the scope of the change. Try “Change the title on this instance only” or “Show me every use of this component before changing its default.” The [worked example](skills/my-skills/paper-use/references/component-example.md) shows both scopes.

## License

[MIT](LICENSE), except the vendored skills, which keep their own licenses. [skills/README.md](skills/README.md) names the source of each adapted skill.

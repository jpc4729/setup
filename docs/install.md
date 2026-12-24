# Install my setup on macOS

This is the configuration I use on my own machine. The [installer](../install.sh) updates several tools together. Run the commands here from the root of the setup checkout.

## Safety

If you want stricter guards, [customize the rules](../guard/README.md) before installation. Review the launch options for the [session picker](../herdr-app/workbench-cli/README.md#choose-an-account) and [Workbench templates](../herdr-core/templates/) as well as your account settings.

The installer moves unchanged copies of `allow.rules`, `filesystem.rules`, `git.rules`, `package-managers.rules` and `secrets.rules` to `*.rules.retired`. It preserves custom rules, links and existing backups.

Make an independent backup of local settings and skills before installation. The installer can overwrite managed files, replace the previous backup, and remove extra files inside a skill it updates. It also clears Claude and Grok permission lists. Review [Codex reserve](#codex-reserve) before using two accounts.

### Optional guard

Use `./install.sh --guard` to add approval prompts for selected destructive Git, GitHub CLI, and Worktrunk commands. A later plain install keeps that choice. `./install.sh --no-guard` removes it.

- [The guard](../guard/) adds ask and deny lists to `~/.claude/settings.json`. Grok also reads these rules. They block plan mode, worktree and remote agents, and scheduling and notification tools.
- Codex gets `~/.codex/rules/guard.rules`. A replaced copy becomes `guard.rules.bak`. A symlink at `~/.codex` stops installation. If only `~/.codex/rules` is a symlink, the installer skips installation or removal of the Codex guard rule.
- A Claude Code worker can pause in its pane for your answer. Test your Codex rules with the permission settings you plan to use.

## Requirements

- The installer uses Bash, rsync, [jq](https://jqlang.org), [yq](https://github.com/mikefarah/yq), Rust 1.88 or later, and Cargo. It uses Python 3 to migrate the usage cache. The [Workbench agent launcher](agents.md#running-workbench) needs Python 3.9 or later.
- The picker uses Zsh, Git, [fzf 0.71 or later](https://github.com/junegunn/fzf/releases/tag/v0.71.0), and [ripgrep](https://github.com/BurntSushi/ripgrep). Codex and Antigravity (`agy`) history and usage need Python 3.9 or later and the corresponding CLI.
- Tests need Python 3.11 or later. The [desktop mod tests](../herdr-app/README.md#change-workbench) also need Node.js with `registerHooks` in `node:module`.
- I use [Worktrunk](https://worktrunk.dev) for the checkout layout and [Herdr](https://herdr.dev) for the desktop app, the terminal interface, and Core (`hc`). Install and sign in to the agent CLIs you want to run.

Install the [GitHub CLI](https://cli.github.com/) and sign in for GitHub pull request actions. For the desktop layout, open Herdr before installation and keep a window open for the layout switch. Check that `herdr-app` and `hc` are on your `PATH`.

## Preview and install

```sh
git clone https://github.com/jpc4729/setup.git ~/.local/src/jpc4729/setup/main
cd ~/.local/src/jpc4729/setup/main
./install.sh -n
```

The preview lists operations. Review the files themselves before proceeding.

- First, edit the models, login and themes in `claude/settings.json`, `codex/config.toml` and `grok/config.toml`. They are mine. If you change the Codex model or effort, update `codex/AGENTS.md` and `tests/install-settings.sh` to match. [Workbench’s Codex workers and reviewers](agents.md#accounts-and-permissions) still require `gpt-6.3-astra`.
- Put `~/.local/bin` on your PATH, before the folder of the real `agent-browser`. Every tool runs its checks through `quiet`, and `agent-browser` runs through the wrapper that keeps its browsers from stalling the Mac.
- If your `~/.zshrc` aliases `rm`, `cp` or `mv` to `-i`, set those aliases only in a terminal, such as inside `if [[ -t 0 && -z ${CLAUDECODE-}${AI_AGENT-} ]]; then ... fi`. Agents load your aliases, and an agent's `rm <file>` then waits at `remove <file>?` until it times out.

Run `./install.sh` to install, or `./install.sh --guard` to enable the [optional guard](#optional-guard). Repeat the install after pulling updates. For the desktop app, [switch to the Workbench layout](../herdr-app/README.md#enable-the-layout). For recovery, [enable the shell hook](../herdr-app/workbench-cli/README.md#herdr-startup).

## Connect the tools you use

- Export `CONTEXT7_API_KEY`. All managed Codex accounts read it from the environment. A nonblank value takes precedence over an existing local header.
- Install the Codex CLI with `brew install --cask codex` and sign in with `codex login`. For desktop, install [ChatGPT for macOS](https://chatgpt.com/download/) and select Codex.
- For a second CLI account, run `codex-reserve login` once after installation. Use `codex-reserve` to set `CODEX_HOME` to `~/.codex-reserve` for one command. Each account keeps its own login, sessions, plugin data, hook approvals and private settings. Set project trust and tool access in the primary account. Run `./install.sh` after changes, then open a new [reserve session](#codex-reserve). Choose a profile or set permissions when you resume or fork a session.
- Sign in with `codex mcp login sentry` and `codex mcp login tradingview`. With direct macOS Keychain storage, all homes share these [MCP sign-ins](https://github.com/openai/codex/blob/rust-v0.177.4/codex-rs/rmcp-client/src/oauth.rs#L1160-L1187) and coordinate token refreshes. Signing out of a shared server affects all homes. [File storage](https://github.com/openai/codex/blob/rust-v0.177.4/codex-rs/config/src/types.rs#L153-L170) needs a separate sign-in per home. Compare `codex mcp list` and `codex-reserve mcp list`.
- For Paper Desktop, run `codex plugin marketplace add paper-design/agent-plugins`, then `codex plugin add paper-desktop@paper`. Run `./install.sh` to update reserve. Review the plugin permissions, especially for deletion. Open a file in Paper Desktop and start a new Codex session. [Paper plugin marketplace](https://github.com/paper-design/agent-plugins/blob/main/.agents/plugins/marketplace.json)
- For [Herdr session restore](https://herdr.dev/tui/docs/integrations/), run `herdr integration install antigravity-cli` for agy and `herdr integration install codex` for Codex. Check `herdr integration status`.
- In each Codex account, review the Herdr `SessionStart` hook with `/hooks` after installation or an update. Trust it only if you recognize it. A policy that permits only managed hooks blocks this user hook even after you trust it.

## What install.sh does

### Settings and backups

- Copies each tool folder into its home with `rsync`. When `rsync` replaces a file, it keeps the previous copy as `<name>.bak`. The [generated desktop layout](#worktrees-and-herdr-desktop) has no backup. Links between homes stay outside the repo.
- Follows the `settings.json` link to identify named Claude homes that share the primary settings. It restores their links to `CLAUDE.md`, `skills` and `agents`. It skips linked home directories and homes with private settings.
- Merges `codex/config.toml` separately into `~/.codex`, `~/.codex-reserve` and each `~/.codex-<name>` whose `AGENTS.md` links to the primary file. The installer backs up conflicting paths as `<name>.bak-<UTC time>` before linking `AGENTS.md`, `agents`, `rules`, `requirements.toml`, `hooks.json` and `mcp-oauth-locks` to their counterparts in `~/.codex`. Herdr can install the primary hook file later.
- Requires a separate directory for each named Codex account. Each `auth.json` and `config.toml` must be a regular file with no other links. If a link prevents installation, inspect it before moving it to a backup. Keep the original shared files in `~/.codex`. Do not copy `auth.json` between accounts.
- Merges settings for Claude Code, Codex and Grok. Repo values win for managed keys. Claude Code retains local hooks. Codex retains personal skill rules in order and puts managed rules last. Only [reserve](#codex-reserve) also gets settings from the primary Codex account. The installer removes retired keys such as `personality` and the name-keyed `apps.figma` and `apps.google_drive` in Codex. It clears permission lists in Claude and Grok, except the shipped rule that stops Claude agents with worktree isolation, and prints a notice when the merge drops Claude rules. It does not count guard rules while the guard is on or being removed. With the [optional guard](#optional-guard) on, it then adds the guard lists to the Claude settings. It removes the old Claude command and review hooks and the old hook that refused `rm` prompts from settings. It keeps unrelated hook commands.
- Turns off telemetry, crash reports and feedback in Claude Code, Codex and Grok. In Claude Code this also stops [features that need feature flags](../claude/README.md#settings), such as `/ship`. `grok/requirements.toml` keeps Grok session history on your machine and replaces your own `~/.grok/requirements.toml`, with a `.bak`.
- Disables bundled Codex system skills. Explicit connector approvals can survive the merge and pass from the primary account to [reserve](#codex-reserve). Check the `apps` entries in both configurations.
- On macOS, writes the managed-hooks-only policy from `codex/requirements.toml` as an ordinary preference. [Codex requires a forced preference](https://github.com/openai/codex/blob/rust-v0.177.4/codex-rs/config/src/loader/macos.rs#L161-L187) to enforce it.

For merged settings, a changed file gets a private `.bak` containing its previous contents. A repeat install with the same settings leaves both files in place. On macOS, the installer refuses a replacement that would discard an access-control list or change the live file's owner or group. If an app changes the settings during the merge, close the app and rerun `./install.sh`. If an interruption or a backup conflict prevents restoration, the previous backup remains in `.setup-settings.*/previous/` beside the settings file. Run `bash tests/install-settings.sh` to check the installer in a temporary home.

### Skills and helpers

- Copies the skills into `~/.agents/skills`, and links them into `~/.claude/skills`.
- Installs `build-plan`, `finish`, `review-work` and `worktree` for Claude Code, Codex and Grok. Updates each of them that is unchanged since a known release. If you edited a skill or its Claude link differs, the installer warns and keeps your copy. Compare it with [the shared skills](../skills/my-skills/) before you replace it. The agents no longer use the old `~/.claude/plan-build.md` and `~/.claude/review.md` guides. The installer leaves existing copies in place.
- Updates an unchanged Workbench skill from a known release. It preserves local edits, extra files and custom links. After installing Workbench or finding a matching copy and link, the installer moves the unchanged `herd` skill to `~/.agents/herd.bak` and removes its Claude link only when both match this setup and the backup path is free. It leaves custom Herd copies and links in place. In the same way, it moves an unchanged `skills-claude`, which `write-skill` replaces, to `~/.agents/skills-claude.bak`. If you already have your own `write-skill`, the installer warns and leaves both skills in place.
- Builds [`workbench`](../herdr-app/workbench-cli/src/bin/workbench/), [`workbench-render`](../herdr-app/workbench-cli/src/bin/workbench-render/) and [`workbench-search`](../herdr-app/workbench-cli/src/bin/workbench-search/) with Cargo and the locked dependencies before replacing any installed file. Copies the three binaries, the [Zsh and Python helpers](../herdr-app/workbench-cli/helpers/), `bin/quiet`, `bin/scratch`, `bin/agent-stats`, `bin/codex-reserve` and `bin/agent-browser` into `~/.local/bin`. The CLI source stays out of `~/.config/herdr-app`. On macOS it installs `herdr-app/workbench-cli/assets/HerdrTools.ttf` in `~/Library/Fonts` and adds the three logo characters from [ghostty/config](../ghostty/config) to the macOS Ghostty settings.
- On upgrade, copies pins, refresh times and cached account data once. It keeps the originals, skips existing data and leaves cleared data alone on later installs. If an install reports an interrupted migration, check the originals in the folder it names before restoring missing files. The installer removes only unchanged copies of the previous `cs-*` helpers. Update picker settings in `~/.zshrc` to use the `WORKBENCH_` prefix and replace any old [Herdr startup hook](../herdr-app/workbench-cli/README.md#herdr-startup).
- Fetches Emil Kowalski's skills into `~/.local/share/emil-kowalski-ui-skills` and the UI UX Pro Max skill into `~/.local/share/ui-ux-pro-max`, each pinned to one commit for the `ui-refs` skill. It fetches a copy again only when its pin in `install.sh` changes.

### Worktrees and Herdr desktop

- Copies `src/AGENTS.md` into `~/.local/src`, and merges `worktrunk/config.toml` into `~/.config/worktrunk/config.toml`.
- Copies the [Herdr desktop mods](../herdr-app/mods/) and `AGENTS.local.md`. Each mod gets local copies of its shared modules. The guides stay in the setup checkout.
- [Search and Prompt Insights](../herdr-app/docs/sessions.md#history-and-privacy) share an owner-only, plain-text index on each machine. It stores saved conversation text and local feedback. The first refresh builds the index or upgrades an existing one. External reviews are disabled.
- Builds the [`workbench` layout](../herdr-app/README.md#enable-the-layout) from Herdr’s `main` layout. Save any edits to `~/.config/herdr-app/layouts/workbench.json` elsewhere before you rerun the installer. It replaces a changed layout without making a `.bak` file.
- On macOS, installs [the Herdr login item](../herdr-app/workbench-cli/com.jpc4729.herdr-login.plist) in `~/Library/LaunchAgents`. The installer leaves an existing file or link in place.
- Copies [Workbench templates](../herdr-core/templates/) into `~/.config/herdr-core/templates` or the corresponding folder under `XDG_CONFIG_HOME`.

## Herdr in the terminal

The installer merges [the TUI settings](../herdr/config.toml) into `~/.config/herdr/config.toml`, copies `herdr/status.sh` beside it, and installs and links [repo-label](../herdr/plugins/repo-label/). Run `herdr server reload-config` in a running TUI to load the settings. The TUI and desktop app have separate live sessions.

- Under `~/.local/src/<owner>/<repo>/<folder>`, repo-label names workspaces after the repository and keeps them together. A workspace outside that tree uses its folder name. A name you set takes priority.
- Each branch shows up to four rows of agents with state symbols and titles. The last row shows `+N more` on overflow. Titles also appear in the pane border. Herdr refreshes them on state changes. A title set with `herdr pane rename` stays in place.
- Use `herdr plugin disable local.repo-label` to turn off the plugin.
- The local [agy detection rules](../herdr/agent-detection/agy.toml) replace the upstream manifest to detect compact approval prompts. After an update, run `herdr server reload-agent-manifests`. See [Herdr issue 6141](https://github.com/herdrdev/herdr/issues/6141).

## Codex reserve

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
grok/              → ~/.grok               rules, config, eight agents, requirements
guard/             → ~/.claude, ~/.codex   optional, only with --guard: Git approval prompts and tool blocks
skills/my-skills/  → ~/.agents/skills      skills I wrote or adapted
skills/vendored/   → ~/.agents/skills      vendored skills, pinned in skills-lock.json
bin/quiet          → ~/.local/bin/quiet    one line on a pass, full output on a failure
bin/scratch        → ~/.local/bin/         a new task folder in /tmp/agents/<owner>/<repo>/ for an agent's temp files
bin/agent-stats    → ~/.local/bin/         Claude Code agent runs, minutes, efforts, list-price costs and quality guards
bin/codex-reserve  → ~/.local/bin/         run Codex with the second account
herdr-app/workbench-cli/
                   → ~/.local/bin/         workbench, workbench-render, workbench-search and their Zsh and Python helpers
bin/agent-browser  → ~/.local/bin/         limits agent-browser to at most 3 sessions, none when memory is low, nice 10, 10-minute idle stop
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

## Check the installer

These checks exercise installation in temporary homes, the optional Codex rules, the workflow skills, Workbench and the Claude Code report.

```sh
bash tests/install-settings.sh
bash tests/guard-codex-rules.sh
python3 -I tests/workflow.py
python3 -I tests/herd.py
python3 -I tests/agent-stats.py
```

After installation, run `python3 -I tests/workflow.py --accounts` to check for settings that block skills in managed Claude Code and Codex accounts. The check reads local settings without printing their contents.

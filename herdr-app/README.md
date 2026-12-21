# Herdr Workbench

Workbench is a desktop layout for Herdr. It groups sessions by checkout and adds account usage, notes and Git actions.

- [Start or resume a session and read its status](docs/sessions.md)
- [Choose where to keep notes and stickies](docs/notes.md)
- [Commit changes, open a PR or remove a worktree](docs/git.md)

## Enable the layout

Open Herdr once to create its `main` layout. Then run these commands in the setup checkout.

```sh
./install.sh
herdr-app do layout.switch '{"name":"workbench"}'
```

Press `Cmd Shift P` to open the command palette. To restore the panel buttons, choose “Workbench: Show Files and Changes buttons”.

## Accounts

Click the people button beside Spaces to see usage and reset times. In a narrow dialog, usage appears below each account or pool. To reconnect an account, choose “Log in” or “Log in again”.

To add a Claude Code or Codex account, select the connect row under the tool. Start the name with a lowercase letter or digit. Use up to 32 lowercase letters, digits, hyphens or underscores. Complete login. For a new Codex account, run `./install.sh` in the setup checkout to merge settings into that account’s `config.toml`.

## Change Workbench

- The [installer](../install.sh) rebuilds Workbench from Herdr’s `main` layout. It needs Spaces, Agents, the sidebar footer, the tab bar, the active terminal and the Files and Changes panel. If rendering fails, the last good layout stays in place.
- Herdr Core (`hc`) runs terminals and agents. This repo supplies [worker templates](../herdr-core/templates/). The [Workbench CLI](workbench-cli/) discovers and launches sessions. The [terminal plugin](../herdr/plugins/repo-label/) belongs to the separate Herdr TUI.
- The desktop [mods](mods/) provide the interface. [Spaces](mods/repo-spaces/) owns Git operations and shares sidebar and Git helpers through source links. The installer puts a regular file in each mod that uses one.
- Herdr rewrites `AGENTS.md` on launch. [AGENTS.local.md](AGENTS.local.md) directs agents to this source.

From the setup checkout, run these checks for the mods, TUI plugin and installer. See [Workbench](../README.md#workbench) for the CLI tests. Run `herdr-app check` on a copy of a mod because it writes type files.

```sh
bash -ec 'for test in tests/herdr-app-*.mjs; do node "$test"; done'
bash tests/herdr-sessions.sh
bash tests/install-settings.sh
```

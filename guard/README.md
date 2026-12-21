# Optional guard

This folder exists only in this setup repo. Never port it to `~/.dotfiles`, which stays unattended.

`./install.sh --guard` turns the guard on, and `./install.sh --no-guard` turns it off. The installer then keeps your choice on each run.

- `claude.json`: the `deny` and `ask` lists that go into `permissions` in `~/.claude/settings.json`. Its installed copy, `~/.claude/guard.json`, records that the guard is on. Grok also reads these Claude rules.
- `codex/guard.rules`: the Git and Worktrunk prompt rules, installed as `~/.codex/rules/guard.rules`. The installer skips a linked `~/.codex` or rules folder, so it never writes through a link.

Ask rules prompt even in `bypassPermissions` mode, so a Workbench worker waits in its pane until you answer. While the guard is on, the installer removes its own `PermissionRequest` hook so commands such as `git rm` can prompt. Local hooks stay in place.

# Optional guard

Edit the rule files in this checkout to suit your workflow. Before installing, [review the launch options and back up your settings](../docs/install.md#safety).

Run `./install.sh --guard` from the repository root to install the guard. Use `./install.sh --no-guard` to turn it off. The installer keeps your choice on later runs.

- [`claude.json`](claude.json) contains the `deny` and `ask` lists that go into `permissions` in `~/.claude/settings.json`. Its installed copy, `~/.claude/guard.json`, records that the guard is on. Grok also reads these Claude rules.
- [`codex/guard.rules`](codex/guard.rules) contains the Git and Worktrunk prompt rules, installed as `~/.codex/rules/guard.rules`. A symlink at `~/.codex` stops installation. If only `~/.codex/rules` is a symlink, the installer skips installation or removal of `guard.rules`. Check the installer output before relying on the Codex rules.

A Claude Code worker can pause in its Workbench pane for your answer. While the guard is on, the installer removes its own `PermissionRequest` hook so commands such as `git rm` can prompt. Local hooks stay in place.

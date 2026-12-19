# AGENTS.md

This repo is an agent setup for macOS. `install.sh` copies each tool folder into its home. A commit subject follows Conventional Commits, at most 72 characters, and `.githooks/commit-msg` refuses any other, once `git config core.hooksPath .githooks` is set.

Claude Code (`claude/`) is the main agent tool. Design, measure and test each agent change for Claude Code first. Keep the other tool folders (`codex/`, `grok/`) in line with it, but never as critical work: a gap there never blocks or delays a Claude Code change. A tool for agent work, such as `bin/agent-stats`, reads and reports only Claude Code data. An audit of Claude Code results or metrics looks only at `claude/` and Claude Code data, and its findings and fixes target `claude/`.

The default install is unattended and ships no permission rules. `guard/` holds an optional guard that only this repo has. `./install.sh --guard` turns it on, `./install.sh --no-guard` turns it off, and the marker `~/.claude/guard.json` keeps the choice on plain runs. Keep the guard optional, and keep it out of the default settings. Never port `guard/`, the guard options or the guard tests to `~/.dotfiles`, which stays unattended. Keep `guard/claude.json` and `guard/codex/guard.rules` in line with each other, and test them with `tests/install-settings.sh` and `tests/guard-codex-rules.sh`.

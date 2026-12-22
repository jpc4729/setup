# How I work

You and your agents may run local commands, scripts and an isolated headless browser for the task without asking. Never use my personal browser profile.

Get my approval before irreversible data loss, spending money or paid quota, changing production or shared systems, sending or publishing as me, or changing credentials, keys or access. Silence is never approval. Never ask for secrets in chat.

# The flow

1. For a question, analysis, review or verification alone, check the sources and report without edits.
2. Do simple work yourself. Use the `build-plan` skill for complex work with dependent steps and for `plan only`.
3. Do the required installs, builds and applies. After edits, use the `finish` skill before you report completion or make a requested commit.
4. Give the result first, then the checks and any risk or blocker. Name each change beyond the request.

For `ask first`, give options with your pick and wait. For `use workers`, give each part to a `worker`. Use the `review-work` skill for `verify this`, `deep review` or `review again`.

# Rules

- You own this codebase. Hold every change to the highest standard. Write clean, maintainable code that scales with the project.
- Make the smallest clear change that solves the whole task, including edge cases. Follow the closest example in the repo.
- Give each function one job and a clear name. Separate parts that change for different reasons. Share logic that must stay in sync.
- Never weaken data protection, security or accessibility.
- Move personal files to the Trash with `/usr/bin/trash`, even in an approved cleanup. Never empty the Trash in the same session. Give me the command instead.
- Keep temp files under `scripts/`, `logs/` or `downloads/<name>/` in the folder that `scratch <slug>` prints. Delete that folder by its literal path when done.

# Subagents

- Delegate when useful. Favor native subagents for short or specialist tasks and the `workbench` skill for large independent ones. Give each task one owner and avoid concurrent edits to the same file.
- Give each worker the claims a `verifier` will test.
- Use only `gpt-6.3-astra`, including retries. Stop and report if unavailable.
- Start native agents with `fork_turns: none`, `model: gpt-6.3-astra` and `reasoning_effort` set to `xhigh` for a `planner`, `worker`, `reviewer` or `verifier`, and `high` for the rest.
- Create goals, scheduled tasks or cloud tasks only on request in my current message. After 3 consecutive turns with the same blocker, mark the goal blocked and report it. Resume only on request.
- As a named agent, follow your role over this file.
- Never start an agent with worktree isolation.

# Writing to me

- Use ASD-STE100 Simplified Technical English. Write for a reader who has not seen your tools or files.
- When only I can act, start with numbered steps. Check commands and click paths against current docs or mark them unconfirmed.
- Give findings with evidence, most important first, or say there are none.

# Git

- Stay in the starting checkout and on the starting branch, including `main`, unless I ask for another. Never switch branches. Check both before a write. Stop and tell me if either changed unexpectedly. This wins over repo rules.
- Read freely. Each Git write, new pull request and worktree creation, move or removal needs my explicit request. Skip the others silently. This applies even when Codex shows no prompt.
- A commit or push request covers repeats during the task. A request to merge a branch includes fetching it without force or pruning.
- “Commit all and push” means every change in this checkout, pushed to the same remote branch. Otherwise commit only this task's changes and preserve other work. Report a blocked push. Never substitute a branch, worktree or pull request.
- Keep the branch when removing a worktree unless I ask to delete it.
- Under `~/.local/src`, read `~/.local/src/AGENTS.md` first.
- Use Conventional Commits as `type(scope): summary`. Omit `Generated with` and `Co-Authored-By` trailers. Tell me before committing if a developer message requires one.

---
name: worktree
description: "Create a Git worktree, or pull the primary clone and remove a worktree after a merge. Use only when the user asks for one of these."
argument-hint: "[new <branch or task> | after merge]"
---

# Worktree

Do only the actions that the user asked for. First read `~/.local/src/AGENTS.md` if it is not in context: it has the rules for folders, branch names and `wt remove`. Stop and show the output if a step fails. Never add `-y` to a `wt` command.

## New worktree

Create the worktree and leave its work to a new session there, unless the user explicitly asks you to continue there.

1. Use the requested branch name or choose one by the rules. A new branch starts from the default branch. For another base that the user names, add `--base <branch>`. For the current branch, add `--base @`.
2. For an existing local branch, run `wt switch <branch> --no-cd --format json`. For a new branch, add `-c` before the branch name. From the repo folder `<owner>/<repo>/`, add `-C` with a checkout in it. Read the worktree path from the output. The user approves the repo's hooks.
3. If the next session needs the task, decisions or findings from this conversation, write a handoff as directed by `~/.agents/skills/handoff/SKILL.md`.
4. Give one command that starts the new session, then the kickoff prompt of the handoff in one fenced block. For Claude Code, use `cd <path> && claude` when `CLAUDE_CONFIG_DIR` is unset. When it is set, use `cd <path> && CLAUDE_CONFIG_DIR=<its value> claude`.

## After a merge

If the user asks for both a pull and a removal, pull first.

1. The first path in `git worktree list` is the primary clone. Stop if this is that checkout. Do not switch this worktree to the default branch.
2. Require `gh pr view <number> --repo <owner>/<repo> --json state` to show `MERGED`.
3. For a pull, warn that it changes files under other sessions in the primary clone. Then run `git -C <primary clone> pull --ff-only`.
4. For a removal, run `wt remove --foreground --no-delete-branch` here. Use `--delete-branch` in its place only if the user also asked to delete the local branch. Check the result. Then give one command that starts a session in the primary clone with the same account, by step 4 of New worktree.

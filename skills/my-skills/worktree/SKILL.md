---
name: worktree
description: "Create a Git worktree, or pull the primary clone and remove a worktree after a merge. Use only when the user asks for one of these."
argument-hint: "[new <branch or task> | after merge]"
---

Do only what the user asked. Read `~/.local/src/AGENTS.md` first for the folder and branch rules. If a step fails, stop and show the output. Never add `-y` to a `wt` command.

# New worktree

Run `wt switch -c <branch> --no-cd --format json`, without `-c` for a branch that exists. A new branch starts from the default branch. For another base, add `--base <branch>`, or `--base @` for the current one. From the repo folder, add `-C <checkout>`. The user approves the repo's hooks.
If the next session needs this conversation, write a handoff by `~/.agents/skills/handoff/SKILL.md`.
Give one command that opens the new path with the same tool and account, then the kickoff prompt in a code block. For Claude Code with `CLAUDE_CONFIG_DIR` set, that is `cd <path> && CLAUDE_CONFIG_DIR=<its value> claude`. Leave the work to that session unless the user asks you to go on there.

# After a merge

The primary clone is the first path in `git worktree list`. Stop if you are in it. Never switch this worktree to another branch.
Go on only if `gh pr view <number> --repo <owner>/<repo> --json state` shows `MERGED`. Pull before you remove.
To pull, warn that it changes files under other sessions there, then run `git -C <primary clone> pull --ff-only`.
To remove, run `wt remove --foreground --no-delete-branch` here and check the result. Use `--delete-branch` instead only if the user asked to delete the local branch. Then give the command that opens the primary clone.

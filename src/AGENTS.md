# ~/.local/src

This folder holds each git checkout on this Mac, and this file has the rules for agents. `install.sh` of the setup repo copies it from `src/AGENTS.md`; edit it there. Notes for people, which agents do not need, are in `docs/local-src.md` of the setup repo.

## Layout

- Each checkout is at `~/.local/src/<owner>/<repo>/<folder>`. The folder is the branch name with each `/` changed to `-`. The primary clone has the name of the default branch, usually `main`, and stays on that branch.
- Clone a new repo to `~/.local/src/<owner>/<repo>/<default branch>`, and put nothing else at these three levels. Each repo needs an `origin` remote before its first worktree: Worktrunk takes `<owner>` and `<repo>` from it. When you add or remove a repo and `~/.local/src/local-src.code-workspace` exists, add or remove its folder `<owner>/<repo>`, named `<repo>`, there.
- Temp files go in the folder that `scratch <slug>` prints, `/tmp/agents/<owner>/<repo>/<slug>.XXXXXX`, with the same `<owner>/<repo>` as here.
- Untracked files, such as `.env` and `node_modules`, are separate in each worktree. Give each dev server its own port, because worktrees of one repo run at the same time.

## Branch names

- Use `<type>/<slug>`, with one `/` only. `<type>` is `feat`, `fix`, `refactor`, `perf`, `docs`, `test`, `build`, `ci` or `chore`, or `exp` for work that you will not merge. `<slug>` is lowercase kebab-case, 2 to 5 words, at most 40 characters, with the ticket key first when there is one: `fix/eng-142-token-refresh`.
- Keep the branch name of a pull request from another person. Do not use a branch name again after its merge.

## Rules

- You work in one checkout. Stay in it. A sibling folder is another branch of the same repo, and another agent can use it.
- Make, move or remove a worktree, or switch the branch, only when the user asks. A switch makes the folder name wrong, so say so in your reply. Never delete or move a worktree folder by hand: use `wt remove`.
- To merge a pull request from a checkout, add `--repo <owner>/<repo>` to `gh pr merge`. Without it, `--delete-branch` switches the checkout to the default branch and deletes the local branch. With it, gh deletes only the remote branch.
- After you merge the pull request of this worktree's branch, in a worktree that is not the primary clone, and `gh pr view <number> --repo <owner>/<repo> --json state` shows `MERGED`, ask the user in one question whether to run `git pull --ff-only` in the primary clone and `wt remove` here. Say that the pull changes files under any other session in the primary clone. Do not switch this checkout to the default branch: the primary clone already has it. On yes, do these steps, and when a step fails, stop and show its output:
  1. Run `git -C <primary clone> pull --ff-only`. The primary clone is the first path in `git worktree list`.
  2. Run `wt remove --foreground` in this worktree, so that you see whether it deleted the branch. Never add `-y`.
  3. Give the user one command that continues in the primary clone, with the account of this session as in the steps for a new worktree below: `cd <primary clone> && claude` when `CLAUDE_CONFIG_DIR` is not set, and `cd <primary clone> && CLAUDE_CONFIG_DIR=<its value> claude` when it is set. This session cannot move there, and its folder is gone.
- When the user asks for a new worktree, make it and give its work to a new session there. Do these steps, and do no work in the new worktree yourself:
  1. Use the branch name that the user gives, or make one by the rules above. Start from the default branch, unless the user names a base: add `--base <branch>`, or `--base @` for the branch of this checkout.
  2. Run `wt switch -c <branch> --no-cd --format json`, and take the path of the worktree from its output. In a repo folder `<owner>/<repo>/`, which is not a checkout, add `-C` with a checkout in it. Never add `-y`: the user approves the hooks of a repo.
  3. When this conversation has facts that the new session needs, such as the task, decisions or findings, write a handoff document as `~/.agents/skills/handoff/SKILL.md` tells.
  4. Give the user one command that starts a session in the new worktree, then the kickoff prompt from that skill in one fenced block. For Claude Code, keep the account of this session: `cd <path> && claude` when `CLAUDE_CONFIG_DIR` is not set, and `cd <path> && CLAUDE_CONFIG_DIR=<its value> claude` when it is set.
- Open as few pull requests as possible. Put all the work that the user gives you in this checkout on its branch, for one pull request, whatever its items, types, areas or size, and do not suggest a split. A branch can hold commits of different types; its name takes the type of the main change.
- In the primary clone, give the user one branch name for all the work. Suggest a second branch or pull request only when the user asks for it, or when the work is in another repo.
- For the code of a repo, its own `AGENTS.md` or `CLAUDE.md` comes before this file.

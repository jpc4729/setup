# ~/.local/src

The setup repo's `install.sh` copies this file from `src/AGENTS.md`. Edit it there. For code, the repo's `AGENTS.md` or `CLAUDE.md` takes priority.

## Layout

- Use `~/.local/src/<owner>/<repo>/<folder>` for checkouts. Put nothing else at these three levels. Replace each `/` in the branch name with `-` for the folder name.
- Clone to `~/.local/src/<owner>/<repo>/<default branch>`. Worktrunk needs `origin` before the first worktree to get `<owner>` and `<repo>`.
- If `~/.local/src/local-src.code-workspace` exists, add or remove the folder `<owner>/<repo>`, named `<repo>`, there when you add or remove a repo.
- Put temporary files in the folder that `scratch <slug>` prints, `/tmp/agents/<owner>/<repo>/<slug>.XXXXXX`, with the same `<owner>/<repo>` as here.
- Each worktree has its own untracked files, such as `.env` and `node_modules`. Give each dev server its own port so worktrees can run together.

## Branches and pull requests

- Never change the branch of a checkout, even on request. The primary clone always stays on the default branch, usually `main`. Each worktree always stays on the branch that its folder names. For example, the `feat-branch-a` folder must never check out `main` or any other branch. Never run `git switch`, `git checkout <branch>`, `git checkout -b`, `gh pr checkout` or any other command that leaves the checkout on another branch or a detached `HEAD`. To work on another branch, use its worktree or make a new one by the steps under New worktree. If a checkout is not on the branch its folder names, report it and change nothing.
- A new worktree is not required for each task. Unless the user says where to work, decide from the size of the task whether it needs one. Do a small task in this checkout on its current branch. Make a new worktree by the steps under New worktree for a larger task that does not belong to this checkout's branch, or for a task that needs a pull request while this checkout is on the default branch.
- Stay in this checkout. Other agents can use sibling worktrees. Move or remove a worktree only on explicit request. Never move or delete a worktree folder by hand. Use `wt remove --no-delete-branch` unless the user also requests deletion of the local branch. Only then use `wt remove --delete-branch`. Never force deletion.
- Keep all work that you do in this checkout on its branch for one pull request, even across commit types. Do not offer a split of that work. When asked for a branch name in the primary clone, give one for all the work in this repo.
- Use `<type>/<slug>` with one `/`, as in `fix/eng-142-token-refresh`. Use the main change's type from `feat`, `fix`, `refactor`, `perf`, `docs`, `test`, `build`, `ci` or `chore`. Use `exp` for work you will never merge. Use 2 to 5 words in lowercase kebab-case for the slug, at most 40 characters. Put the ticket key first if there is one.
- Keep the branch name of another person's pull request. Never reuse a merged branch name.
- When asked to merge a pull request, use `gh pr merge` with `--repo <owner>/<repo>`. Only add `--delete-branch` on explicit request. With `--repo`, it deletes only the remote branch. Without `--repo`, it also switches the checkout to the default branch and deletes the local branch.

## After a merge

Do not offer cleanup. Skip these steps unless the user explicitly requests a pull in the primary clone or removal of this worktree after you merge its pull request. Run only the requested actions. If asked for both, pull first. Stop and show the output if any step fails.

1. The first path in `git worktree list` is the primary clone. Stop if this is that checkout. Do not switch this worktree to the default branch.
2. Require `gh pr view <number> --repo <owner>/<repo> --json state` to show `MERGED`.
3. For a requested pull, warn that it changes files under other sessions in the primary clone. Run `git -C <primary clone> pull --ff-only`.
4. For a requested removal, use the branch rule above. Run `wt remove` here with `--foreground` and the chosen branch flag. Check the result. Never add `-y`. After removal, give one command to start in the primary clone with the same account as below.

## New worktree

When asked for a new worktree, or when you decide that a task needs one, create it and leave its work to a new session there.

1. Use the requested branch name or choose one by the rules above. For a new branch, start from the default branch unless the user specifies a base. For a named base, add `--base <branch>`. For the current branch, add `--base @`.
2. For an existing local branch, run `wt switch <branch> --no-cd --format json`. For a new branch, add `-c` before the branch name. Read the worktree path from the output. From the repo folder `<owner>/<repo>/`, add `-C` with a checkout in it. Never add `-y`. The user approves the repo's hooks.
3. If the next session needs the task, decisions or findings from this conversation, write a handoff as directed by `~/.agents/skills/handoff/SKILL.md`.
4. Give one command to start the new session, then the skill's kickoff prompt in one fenced block. For Claude Code, use `cd <path> && claude` when `CLAUDE_CONFIG_DIR` is unset. When it is set, use `cd <path> && CLAUDE_CONFIG_DIR=<its value> claude`.

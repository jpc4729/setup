# ~/.local/src

The setup repo's `install.sh` copies this file from `src/AGENTS.md`. Edit it there. For code, the repo's `AGENTS.md` or `CLAUDE.md` takes priority.

## Layout

- Use `~/.local/src/<owner>/<repo>/<folder>` for checkouts. Put nothing else at these three levels. Replace each `/` in the branch name with `-` for the folder name.
- Clone to `~/.local/src/<owner>/<repo>/<default branch>`. Worktrunk needs `origin` before the first worktree to get `<owner>` and `<repo>`.
- If `~/.local/src/local-src.code-workspace` exists, add or remove the folder `<owner>/<repo>`, named `<repo>`, there when you add or remove a repo.
- Put temporary files in the folder that `scratch <slug>` prints, `/tmp/agents/<owner>/<repo>/<slug>.XXXXXX`, with the same `<owner>/<repo>` as here.
- Each worktree has its own untracked files, such as `.env` and `node_modules`. Give each dev server its own port so worktrees can run together.

## Branches and pull requests

- Never change the branch of a checkout, even on request. The primary clone always stays on the default branch, usually `main`. Each worktree always stays on the branch that its folder names. For example, the `feat-branch-a` folder must never check out `main` or any other branch. Never run `git switch`, `git checkout <branch>`, `git checkout -b`, `gh pr checkout` or any other command that leaves the checkout on another branch or a detached `HEAD`. To work on another branch, use its worktree or, on request, make a new one with the `worktree` skill. If a checkout is not on the branch its folder names, report it and change nothing.
- Stay in the checkout and on the branch where the session started unless the user explicitly asks to work elsewhere. This rule takes priority over repository workflow defaults. A request to commit and push on `main` means push directly to `main`. Create a branch, worktree or pull request only on explicit request.
- Other agents can use sibling worktrees. Move or remove a worktree only on explicit request. Never move or delete a worktree folder by hand. Use `wt remove --no-delete-branch` unless the user also requests deletion of the local branch. Only then use `wt remove --delete-branch`. Never force deletion.
- When the user requests a pull request, keep all work on its branch together, even across commit types. Do not offer a split of that work. When asked for a branch name in the primary clone, give one for all the work in this repo.
- Use `<type>/<slug>` with one `/`, as in `fix/eng-142-token-refresh`. Use the main change's type from `feat`, `fix`, `refactor`, `perf`, `docs`, `test`, `build`, `ci` or `chore`. Use `exp` for work you will never merge. Use 2 to 5 words in lowercase kebab-case for the slug, at most 40 characters. Put the ticket key first if there is one.
- Keep the branch name of another person's pull request. Never reuse a merged branch name.
- When asked to merge a pull request, use `gh pr merge` with `--repo <owner>/<repo>`. Only add `--delete-branch` on explicit request. With `--repo`, it deletes only the remote branch. Without `--repo`, it also switches the checkout to the default branch and deletes the local branch.

## New worktree or cleanup

Use the `worktree` skill when the user asks for a new worktree or, after a merge, for a pull in the primary clone or removal of the worktree. Do not offer cleanup.

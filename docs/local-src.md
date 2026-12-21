# One checkout per branch

I keep my clones and worktrees under `~/.local/src`. If the API tests are running in `api/main`, I can review another branch in `api/feat-rate-limit` without replacing the files those tests are reading. The [Herdr sidebar](../herdr-app/README.md#find-the-right-terminal) groups both folders under `api`. Each checkout has its own index. All terminals in that checkout share its files and staged changes.

`install.sh` copies [the agent rules](../src/AGENTS.md) to `~/.local/src/AGENTS.md` and merges [the Worktrunk settings](../worktrunk/config.toml). Keep each checkout on the branch its folder names. Use Worktrunk to remove a worktree. Never move or delete its folder by hand.

## Layout

```text
~/.local/src/
  AGENTS.md                  rules for agents
  local-src.code-workspace   optional VS Code workspace, one folder per repo
  <owner>/                   GitHub user or org, as in the remote URL
    <repo>/                  repo name, as in the remote URL
      main/                  primary clone, always on the default branch
      feat-rate-limit/       worktree of the branch feat/rate-limit
```

- Clone into `~/.local/src/<owner>/<repo>/<default branch>`. Worktrunk (`wt`) uses `origin` to find the owner and repo. Put temporary files in the folder that `scratch <slug>` prints.
- Worktrunk uses `worktree-path` in `~/.config/worktrunk/config.toml`. It replaces each `/` in the branch name with `-`. Use one slash in a new branch name, as in `feat/oauth-refresh`. Use 2 to 5 lowercase words for the slug, separated by hyphens, with at most 40 characters. Put the ticket key first if there is one. Keep the branch name of another person's pull request.

## Agents and Git

Agents stay in the starting checkout and on its branch unless you specify another checkout. Your choice takes priority over the repo's workflow. “Commit all and push” includes all changes in that checkout and pushes to the same branch on the remote, even on `main`. If a push fails, the agent reports the error. A new branch, worktree or pull request needs an explicit request.

When you ask for a new worktree, the agent creates it from the default branch unless you specify a base. It gives you a command to start a session there with the same account unless you ask it to continue there. For a pull request, it keeps the work on that branch together.

## Commands

Here is the terminal equivalent of “New worktree…” in Spaces. Substitute a repository you can access for the example `acme/api`. For an existing primary clone, start at the `cd` command.

```sh
git clone https://github.com/acme/api.git ~/.local/src/acme/api/main
cd ~/.local/src/acme/api/main
wt list
wt switch -c feat/rate-limit
```

With Worktrunk shell integration, `wt switch` also changes the shell’s folder. Otherwise open the new checkout from Spaces or run `cd ~/.local/src/acme/api/feat-rate-limit`. Run `workbench --here` there to start a new session.

- For an existing branch, omit `-c`. For a GitHub review, `wt switch pr:123` opens the branch of pull request 123.
- Use `wt switch ^` to return to the primary checkout. Use `wt list` to see worktrees for this repository or `ls -d ~/.local/src/*/*/*/` to see every checkout in this layout.
- In the [picker](../herdr-app/workbench-cli/README.md), select a checkout to preview changes and recent commits. `Ctrl-T` opens a shell in that folder. Run `exit` to return to the original shell.

## After a merge

Check `wt list` and any open sessions first. Save any ignored files you need and changes inside submodules separately. Worktrunk’s removal backup excludes both.

- In the terminal, run `wt remove --no-delete-branch` from the worktree to keep its branch. Use `wt remove --delete-branch` only if you also want to delete the merged branch.
- In Herdr desktop, [“Clean up merged…”](../herdr-app/docs/git.md#manage-worktrees) can select a worktree created last week even if its branch merged today. It can also select merged local branches without worktrees. Uncheck any branch you want to keep.

Agents skip cleanup unless you ask. After a merge, you can request a pull in the primary clone, removal of the worktree or both. Removal keeps the local branch unless you also ask to delete it. One request can cover all three actions.

## Upkeep

- Worktrunk copies ignored files, such as `.env` and `node_modules`, from the primary clone when it makes a worktree. Give each dev server its own port, for example with `{{ branch | hash_port }}` in the hooks of the repo's `.config/wt.toml`.
- When you use `local-src.code-workspace`, give it one folder per repo, `<owner>/<repo>`, named `<repo>`. VS Code shows each worktree in it and finds each checkout one level down as a Source Control repository.
- Before retiring a clone, use `wt list` to find all its worktrees. Check each for open sessions, local changes and files you still need. In the primary clone, `git log --branches --not --remotes` lists commits that local branches have and remote tracking branches lack.

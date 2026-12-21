# ~/.local/src

This folder holds each primary clone and worktree on this Mac. `install.sh` copies [the agent rules](../src/AGENTS.md) to `~/.local/src/AGENTS.md`. Keep each checkout on the branch its folder names. To work on another branch, use its worktree or create one. Use Worktrunk to remove a worktree. Never move or delete its folder by hand.

## Layout

```text
~/.local/src/
  AGENTS.md                  rules for agents
  local-src.code-workspace   optional VS Code workspace, one folder per repo
  <owner>/                   GitHub user or org, as in the remote URL
    <repo>/                  repo name, as in the remote URL
      main/                  primary clone, always on the default branch
      feat-oauth-refresh/    worktree of the branch feat/oauth-refresh
```

- Clone into `~/.local/src/<owner>/<repo>/<default branch>`. Worktrunk (`wt`) uses `origin` to find the owner and repo. Put temporary files in the folder that `scratch <slug>` prints.
- Worktrunk uses `worktree-path` in `~/.config/worktrunk/config.toml`. It replaces each `/` in the branch name with `-`. Use one slash in a new branch name, as in `feat/oauth-refresh`. Use 2 to 5 lowercase words for the slug, separated by hyphens, with at most 40 characters. Put the ticket key first if there is one. Keep the branch name of another person's pull request.

## Agents and Git

Agents stay in the starting checkout and on its branch unless you specify another checkout. Your choice takes priority over the repo's workflow. “Commit all and push” includes all changes in that checkout and pushes to the same branch on the remote, even on `main`. If a push fails, the agent reports the error. A new branch, worktree or pull request needs an explicit request.

When you ask for a new worktree, the agent creates it from the default branch unless you specify a base. It gives you a command to start a session there with the same account unless you ask it to continue there. For a pull request, it keeps the work on that branch together.

## Commands

```sh
git clone https://github.com/<owner>/<repo>.git ~/.local/src/<owner>/<repo>/main   # if main is the default
wt switch -c feat/oauth-refresh   # new branch and worktree, from the default branch
wt switch pr:123                  # worktree of the branch of pull request 123
wt switch ^                       # go to the primary clone
workbench                         # choose a checkout or resume a session
wt list                           # each worktree of this repo and its state
wt remove --no-delete-branch      # remove this worktree and keep the branch
wt remove --delete-branch         # also delete the branch if merged
ls -d ~/.local/src/*/*/*/         # each checkout on this Mac
```

In [`workbench`](../README.md#workbench), select a repo to see its checkouts or a checkout to see its changes and recent commits. Clear the search and press Ctrl-O to select the next waiting session. In Herdr, press Enter to focus its pane. Ctrl-T opens a shell in the selected folder. Run `exit` to return to the shell that started `workbench`.

Agents skip cleanup unless you ask. After a merge, you can request a pull in the primary clone, removal of the worktree or both. Removal keeps the local branch unless you also ask to delete it. One request can cover all three actions.

## Upkeep

- Worktrunk copies ignored files, such as `.env` and `node_modules`, from the primary clone when it makes a worktree. Give each dev server its own port, for example with `{{ branch | hash_port }}` in the hooks of the repo's `.config/wt.toml`.
- Use `wt list` to check for work in other sessions before you remove a worktree. In the [Herdr desktop app](../herdr-app/docs/git.md#manage-worktrees), “Clean up merged…” lists the worktrees and branches it can remove and explains which ones it keeps.
- When you use `local-src.code-workspace`, give it one folder per repo, `<owner>/<repo>`, named `<repo>`. VS Code shows each worktree in it and finds each checkout one level down as a Source Control repository.
- Remove a repo folder only when `wt list` shows no open work and `git log --branches --not --remotes` in the primary clone shows no commits.

# ~/.local/src

This folder holds each primary clone and worktree on this Mac. `install.sh` copies [the agent rules](../src/AGENTS.md) to `~/.local/src/AGENTS.md`. Stay on the branch for each checkout. Use Worktrunk to remove a worktree. Never move or delete its folder by hand.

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

- Put nothing else at these three levels.
- Worktrunk (`wt`) makes the worktree paths from `worktree-path` in `~/.config/worktrunk/config.toml`. It changes `/` in a branch name to `-`, so a branch name has one `/` only: `feat/a-b` and `feat-a/b` would get the same folder.

## Commands

```sh
git clone https://github.com/<owner>/<repo>.git ~/.local/src/<owner>/<repo>/main   # add a repo
wt switch -c feat/oauth-refresh   # new branch and worktree, from the default branch
wt switch pr:123                  # worktree of the branch of pull request 123
wt switch ^                       # go to the primary clone
workbench                         # choose a checkout or resume a session
wt list                           # each worktree of this repo and its state
wt remove --no-delete-branch      # remove this worktree and keep the branch
wt remove --delete-branch         # also delete the branch if merged
wt merge                          # squash into the local default branch, then remove the worktree
ls -d ~/.local/src/*/*/*/         # each checkout on this Mac
```

In [`workbench`](../README.md#workbench), select a repo to see its checkouts or a checkout to see its changes and recent commits. Clear the search and press Ctrl-O to select the next waiting session. In Herdr, press Enter to focus its pane. Ctrl-T opens a shell in the selected folder. Run `exit` to return to the shell that started `workbench`.

Agents skip cleanup unless you ask. After a merge, you can request a pull in the primary clone, removal of the worktree or both. Removal keeps the local branch unless you also ask to delete it. One request can cover all three actions.

## Upkeep

- Worktrunk copies untracked files, such as `.env` and `node_modules`, from the primary clone when it makes a worktree. Give each dev server its own port, as the agent rules say, for example with `{{ branch | hash_port }}` in the hooks of the repo's `.config/wt.toml`.
- When a worktree folder is already gone, run `git worktree prune` in the primary clone.
- Each week, run `wt list` in each repo you used and remove each merged worktree.
- When you use `local-src.code-workspace`, give it one folder per repo, `<owner>/<repo>`, named `<repo>`. VS Code shows each worktree in it and finds each checkout one level down as a Source Control repository.
- Remove a repo folder only when `wt list` shows no open work and `git log --branches --not --remotes` in the primary clone shows no commits.

# ~/.local/src

This folder holds each git checkout on this Mac: each primary clone and each worktree. The rules for agents are in [src/AGENTS.md](../src/AGENTS.md), which `install.sh` copies to `~/.local/src/AGENTS.md`. Agents do not read this file. The rules in that file hold for people too, such as: never switch the branch in a checkout, and never delete or move a worktree folder by hand.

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
cs                                # choose a checkout or resume a session
wt list                           # each worktree of this repo and its state
wt remove                         # remove this worktree, and its branch when merged
wt merge                          # squash into the local default branch, then remove the worktree
ls -d ~/.local/src/*/*/*/         # each checkout on this Mac
```

In [cs](../README.md#cs), select a repo to see its checkouts or a checkout to see its changes and recent commits. Ctrl-T opens a shell in the selected folder. Run `exit` to return to the shell that started `cs`.

## Upkeep

- Worktrunk copies untracked files, such as `.env` and `node_modules`, from the primary clone when it makes a worktree. Give each dev server its own port, as the agent rules say, for example with `{{ branch | hash_port }}` in the hooks of the repo's `.config/wt.toml`.
- When a worktree folder is already gone, run `git worktree prune` in the primary clone.
- Each week, run `wt list` in each repo you used and remove each merged worktree.
- When you use `local-src.code-workspace`, give it one folder per repo, `<owner>/<repo>`, named `<repo>`. VS Code shows each worktree in it and finds each checkout one level down as a Source Control repository.
- Remove a repo folder only when `wt list` shows no open work and `git log --branches --not --remotes` in the primary clone shows no commits.

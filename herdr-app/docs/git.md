# Git and worktrees

In Spaces, `↑1 ↓3` means one commit to push and three to pull, based on local refs. A pencil means tracked files have changed. Open the checkout menu to fetch, pull, push, sync or stash. Sync pulls first and checks the upstream again before pushing.

Spaces checks up to six checkouts at a time. It combines changes that arrive together and resumes automatic scans when the window becomes visible. If a scan of tracked files takes at least one second, Spaces pauses automatic checks of the pencil indicator for two minutes. Branch counts continue to update. Git actions check the checkout again.

## Commit changes

Click the branch beside Notes. Review the files and target, choose an action and enter a message. A working or blocked agent in that checkout stops the commit. Herdr checks the branch, commit and staged files again after checking the agents.

- “Commit staged” saves only staged changes locally.
- “Commit all and push” includes new files Git does not ignore and pushes earlier outgoing commits too. On `main` it pushes directly to `main`. If the push fails, the commit stays local.
- “Move to a new worktree and open a PR” backs up changes in a stash and moves them to a new branch. The original branch must be on GitHub. It becomes the PR base. The current checkout stays on its branch.

In a small window, scroll the file list and the form separately. The buttons stay below the form. A commit review expires after ten minutes. You can use a Finish or worktree notification action once within one minute. Choose “Git: Show git output” in the command palette for errors and recovery steps.

## Manage worktrees

Open “…” on a repository in Spaces.

- Choose “New session in a checkout…” to search local and remote branches. Fetch first to refresh the list. In a short window, scroll to the end of the list for the worktree actions. From the first row, press Up to reach the last action.
- Choose “New worktree…”, enter a `<type>/<slug>` branch name and select a profile to create a worktree.
- “Clean up merged…” skips worktrees with changes or open sessions and branches merged less than a day ago. Press Space to uncheck a row and `Cmd Enter` to remove the checked items.

Branch hints can be up to five seconds old for Worktrunk and one minute old for GitHub. Cleanup shows candidates after it checks them. Skipped worktrees can appear later. They stay unchecked.

To remove a linked worktree, open “…” on its checkout row and choose “Remove worktree…”. Removal closes idle sessions. Review any warning about discarded files or unmerged commits. Worktrunk backs up discarded changes under `refs/wt-backup/<branch>`.

Removal stops if Herdr cannot check the submodules or finds unpublished submodule commits you did not approve for removal. Remote deletion requires matching GitHub fetch and push repositories, the reviewed commit and no open PR.

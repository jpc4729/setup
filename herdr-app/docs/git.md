# Git and worktrees

In Spaces, `↑1 ↓3` means one commit to push and three to pull, based on local refs. A pencil means tracked files have changed. Open the checkout menu to fetch, pull, push, sync or stash. Sync pulls first and checks the upstream again before pushing.

Spaces checks Git and pull requests outside the sidebar redraw. It scans up to two checkouts at a time in the background and gives Git actions priority. Unchanged results do not cause a redraw. It combines changes that arrive together and resumes automatic scans when the window becomes visible. If a scan of tracked files takes at least one second, Spaces pauses automatic checks of the pencil indicator for two minutes. Branch counts continue to update. Up to three automatic fetches can run at once. The local scans after each fetch use the same two-checkout limit and delay. Up to three pull request checks can run at once, including checks for repositories you just hid.

Spaces checks the checkout again before a Git action. If the push target or the newest stash changed after the menu appeared, Spaces cancels Push or Pop. Open the menu again to review the new target.

## Commit changes

![Example commit review with three staged files and three choices for where to save the work.](../../docs/images/commit.png)

Click the branch beside Notes. Review the files and target, choose an action and enter a message. Herdr desktop stops the commit if it detects a working or blocked agent in that checkout. Check the separate Herdr TUI and other terminals yourself. Herdr checks the branch, commit and staged files again after checking the agents.

- “Commit staged” saves only staged changes locally.
- “Commit all and push” includes new files Git does not ignore and pushes earlier outgoing commits too. On `main` it pushes directly to `main`. If the push fails, the commit stays local.
- “Move to a new worktree and open a PR” starts a new branch at the current local commit. It keeps a stash backup, moves the changes, commits them, and pushes the new branch. This includes untracked files Git does not ignore and earlier unpushed commits. The original branch must be on GitHub. It becomes the PR base. The current checkout stays on its branch.

In a small window, scroll the file list and the form separately. The buttons stay below the form. A commit review expires after ten minutes. You can use a Finish or worktree notification action once within one minute. Choose “Git: Show git output” in the command palette for errors and recovery steps.

## Manage worktrees

Each worktree has its own files and staging area. A second terminal in the same checkout shares both. Use a [separate worktree](../../docs/local-src.md#commands) when a review or urgent fix needs another branch while the current task keeps running.

Before you remove a worktree or clean up merged branches, save any ignored files you need, such as a local `.env`, and any changes inside submodules. Worktrunk’s backup excludes both. A clean status can still hide ignored files.

Open “…” on a repository in Spaces.

- Choose “New session in a checkout…” to search local and remote branches. Fetch first to refresh the list. In a short window, scroll to the end of the list for the worktree actions. From the first row, press Up to reach the last action.
- Choose “New worktree…”, enter a `<type>/<slug>` branch name and select a profile to create a worktree.
- “Clean up merged…” deletes the selected local branches and removes their worktrees, if any. The list can include a merged branch even if you previously kept it when removing its worktree. Herdr skips worktrees with visible changes or open sessions. Review every checked row. Press Space to uncheck a row and `Cmd Enter` to remove the checked items.

Worktrunk’s default one-day minimum age starts when you create the worktree. For a branch without a worktree, Worktrunk uses its reflog. A week-old worktree can appear in cleanup as soon as its branch merges.

Branch hints can be up to five seconds old for Worktrunk and one minute old for GitHub. Cleanup shows candidates after it checks them. Skipped worktrees can appear later. They stay unchecked.

To remove a linked worktree, open “…” on its checkout row and choose “Remove worktree…”. Removal closes idle sessions. Review any warning about discarded files or unmerged commits. When forced removal discards uncommitted changes, Worktrunk saves tracked changes and untracked files that Git does not ignore under `refs/wt-backup/<branch>`.

Removal stops if Herdr cannot check the submodules or finds unpublished submodule commits you did not approve for removal. Remote deletion requires matching GitHub fetch and push repositories, the reviewed commit and no open PR.

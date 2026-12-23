# Notes and Stickies

Open Notes or Stickies and use its header menu to choose where to save text. The two choices are independent. Both tools save plain text locally outside Git and stay hidden in remote spaces.

- Choose “General” to share one note or stack across all local repositories, even with no active pane.
- Outside Git, choose the folder name to save text for that folder.

## Notes

![The API repository note holds the test port. The current worktree note holds the next rate limit test.](../../docs/images/notes.png)

I put information that applies to every branch in the repository note. The question I want to answer when I resume a particular feature goes in its worktree note. If a teammate needs the answer, I put it in the project documentation or the pull request.

Choose the repository name in Notes. The shared “Repository note” sits above the worktree notes. The current worktree starts open. Click any worktree name to edit or fold its note without switching checkouts. Select the repository again to refresh the list after adding or removing a worktree.

## Stickies

The stack scrolls over the top right of the terminal. By default, each worktree has its own stack. Choose the repository name to share a stack across its worktrees.

Click `+`, type a title and press Enter to write the body. Use the chevron to fold a sticky or “…” to delete it.

## Saving

Notes and Stickies show your edits immediately. Each panel waits for one save to finish before it saves the latest pending edits. Stickies keeps the order of existing cards and saves new text separately for each card. Adding or deleting a card updates the list for that stack.

## Recover edits

If two windows save conflicting edits, Notes keeps a numbered draft and Stickies creates a separate “Copy”. If you see “Not saved”, click Retry before you quit.

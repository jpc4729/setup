# Files

Choose Files at the right of the tab bar. The panel shows the folder of the focused terminal.

A file tab has no folder of its own. While you are in one, Files, Changes, the branch button, Notes and Stickies stay with the last terminal you used in that space. After a restart, they use the terminal whose folder is nearest to the file, until you focus a terminal.

## Open a file

Click a file in the panel. For any other file on this Mac, choose “Open file…” in the `+` menu of the tab bar or in the command palette (`Cmd Shift P`).

The file opens in its own tab beside your terminals. If it is already open, Herdr shows its tab, also when that tab is in another space. Tabs of files with the same name also show the folder.

## Edit and save

Press `Cmd S` or choose Save. A dot on the tab marks unsaved edits.

- Unsaved edits stay when you close the tab or quit Herdr, and return when you open the file again. Choose Revert to discard them. Herdr keeps them as plain text in `~/.config/herdr-app/data/repo-editor/` until you save or discard them.
- If another program changes the file, a tab without edits loads the new text. A tab with edits offers Reload, which discards your edits, and Overwrite, which replaces the text on disk. `Cmd Z` brings back what Reload or Revert discarded.
- If another program deletes the file, its text stays in the tab. Save creates the file again.
- A save also replaces a file that is marked read-only. Herdr warns you when you start to edit one.

### Limits

- Herdr opens and saves UTF-8 text up to 1 MiB.
- Files on another machine are read-only.
- A text over 20,000 characters has no syntax colors, because coloring a long text makes typing slow.

## Colors

The colors and icons are the defaults of VS Code.

| Letter | State                                                 |
| ------ | ----------------------------------------------------- |
| M      | Modified                                              |
| A      | Added                                                 |
| U      | Untracked, in the same green as Added                 |
| D      | Deleted. The name is struck through and does not open |
| !      | Conflicted, in the same red as Deleted                |

Changes uses the same letters. In Files, names that Git ignores are gray.

A folder shows a dot in the color of its most important change: conflicted, then modified, then added or untracked. As in VS Code, a deleted file does not color its folder.

A folder shows up to 500 entries, and the panel up to 5,000. A folder with more than 500 does not show its deleted files.

## Use the keyboard

Press `Cmd Option →` in the pane beside the panel to go to the list, and `Cmd Option ←` to go back. In the list, use these keys.

| Key                                       | Action                                                   |
| ----------------------------------------- | -------------------------------------------------------- |
| `↑`, `↓`, Page Up, Page Down, Home or End | Move in the list                                         |
| `→`                                       | Open the folder, then go to its first row                |
| `←`                                       | Close the folder, or go to the folder that holds the row |
| Enter                                     | Open the file, or open or close the folder               |

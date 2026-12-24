# Choose the place

Use a prototype page for a change that spans boards, lasts past one session or goes to review.
Use the explorations page for a quick try on one screen, and a redesign clone to change the token set itself.

# Open

Post the plan and wait for a yes before you create the page (L10).
Copy each source board with `duplicate_nodes` to the prototype page, and record it in the manifest under `Prototype forks` with its source commit.
Copied instances share the production definitions. Change only their props and slots.
If a change needs another definition, make a separate one for the initiative and swap only the copies. Keep the production definition and its link.
Add prototype tokens by `naming.md`, with the initiative in the description. Alias an existing token with `var()` when only the role is new.
Lay the work out as in `review.md`.

# Close

A prototype closes when the code ships and a requested re-mirror checks it.
Promote a board only if it matches the product and can use the shipped tokens and definitions with no lost overrides. Otherwise build a new one from the code (`mirroring.md`).
Move approved boards with `move_nodes`: the match to the code-owned page, the rest to the archive, dated.
Never move a prototype board to a code-owned page before the code ships.
Delete a prototype token only after a yes that names it, once no board, alias, prop or definition uses it, conditional code and archived boards included.
Tell the user when the page is empty, so they can delete it.

# Token redesign clone

Ask for a yes that names the new file and its folder. No tool deletes a file.
Call `create_file({ name, cloneFileId, parentId })` with the main file's `parentId`. If it has none or is a `draft`, omit it, and the clone goes to the active team's top folder.
A main file that `list_resources` shows without timestamps is in another team, and its clone goes to the active team. Say so when you ask.
Say that `open_file` moves the user's view, then open it.
Edit tokens in the clone freely. L2, L6 and the yes for each token in L10 do not apply there.
List the clone on the main file's Index while it lives.
Never merge it back by hand. Ship the redesign in code, re-mirror the main file, then archive the clone after a yes that names it.

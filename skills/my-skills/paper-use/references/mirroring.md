# Rule

The code leads. Only a requested mirror or re-mirror writes code-owned pages and their definitions, from the running release.
Keep design-only work, and report conflicts before you write.

# Manifest

Keep `design/paper-manifest.md` in the repo, or where the project keeps design docs, and link it from the Index.
Head it with the Paper file URL and `Release shown: <tag or commit>`.
Under `Mirrored nodes`, use the columns Source, State, Platform, Page, Node name, Node id, Canonical and Commit. Source lists every file that shapes the board. Canonical lists the component ids, and the source cells of plain copies.
Under `Prototype forks`, use the columns Initiative, Slug, Page, Source board, Copy node and Source commit.
Change it with the code or board it tracks. A row with no node id is work not done yet.

# Sync a linked component

Sync only on request and in the direction asked.
Verify the link, export and usage in the checkout. Skip and report an uncertain match.
If the linked `commit` is a hexadecimal id in this repo and `filePath` a real path in it, run `git diff "$commit" -- ":(top,literal)$filePath"`. Without one, compare both sides directly.
Combine independent edits. If they conflict, show both values and ask before you overwrite either.
Into Paper, check every use (`components.md`), then update the definition in place.
Into code, edit only that implementation, and ask before you change shared code. Never edit an installed package.
Refresh the link only when both sides agree.

# Drift check

Check once per release, unless the team asks for more. Report only.
Diff each row's Source since its Commit, the theme against `get_tokens`, and linked components.
Data, flags, strings and global CSS change screens without a source edit, so compare routes with boards too: `compare -metric AE -fuzz 5% board.png route.png diff.png`. Start at a differing fraction of 0.005 and record the project's own threshold in the manifest.
List the prototypes that share changed sources, tokens or definitions, and the pages you skipped. The designer decides whether to fork again.

# Re-mirror

Post the plan (L10) and settle conflicts first.
Update changed tokens with `set_tokens`, then definitions, then screens. Check affected instances and prototypes after each.
Plain copies do not follow their source, so check each one.
For what still differs, build a dated candidate on the explorations page. Never write over the original.
When the candidate passes, move it to the code-owned page and the original to the archive, as approved. Record the new id.
If the original still matches, only update its commit, and remove the candidate if this session made all of it.
Update only verified rows, then copy `Release shown` to the Index.

# Converge

Take one accepted finding at a time. Change the code, run its checks, re-mirror the board on request, verify both, then update the manifest.
Resolve a thread only when its feedback is fully addressed.
A fix in the design alone is not done.

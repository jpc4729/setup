# Walk

Change nothing and do not move the user's view. First tell the user the rough number of tool calls. Above 100, ask which plan they have, because Free allows 100 a week.
Read `get_basic_info` for the file, then with each `pageId`. Read the agent instructions, and the Index owners and the manifest in a mirrored file.
Run `list_resources` for a second project file. Raise `limit` until `truncated` is gone, and report it if 200 is not enough.
Run `get_tree_summary` from each `rootNodeId` and follow every branch it collapses.
Run `find_nodes` for styles `margin*`, then `display` as `grid`, `inline-flex` and `inline`.
Then, as far as the calls allow, search each literal value and token name, check every use of each component (`components.md`), and list the open comment threads.
Take at most one screenshot per page.
Report everything you skipped or could not finish in the header. Mark usage unknown if a possible use is unchecked.

# Checks

A blocker breaks handoff, a defect costs a reader time, and a note is advisory or needs a person.
A file convention can replace a naming template below, but run all twelve checks.
C1. Blocker. One file per project. Skip archived files. A redesign clone on the Index is a note.
C2. Defect. The file name is the project name only.
C3. Defect. Page names, prefixes, order, dividers and icons follow `naming.md`. A file with no dividers or icons passes.
C4. Defect. Each board fits its page's one purpose. In a mirrored file, a code-owned page holds no board without a manifest row and no prototype.
C5. Blocker. Board names and ordinals follow `naming.md`, or the review names in `review.md`.
C6. Defect. No margin, grid, inline layout, tables or chains of single-child wrappers. Repeated rows use fixed-width cells. Text nodes with `inline-block` pass.
C7. Defect. Canvas order matches the ordinals, boards are 80px apart and nothing is loose on the page. Review pages go by band, row and column. A null size is a note.
C8. Defect. No generic, style or number names on layers. Give the count per page and the ten worst, with the right names.
C9. Blocker. No literal where a token matches its type, role and source. The status bar keeps `system-ui`.
C10. Defect. No duplicate token names or roles, unavailable fonts, unused tokens, wrong namespaces, missing `code:` descriptions in a mirror, or leftovers of closed prototypes. Follow aliases, props and conditional code before you call a token unused. Annotation tokens stay. A font that only falls back on this machine is a note.
C11. Blocker. No hand-made copy of a component the file has, unless it was detached on purpose. No duplicate board names. Repeats in a file without components are a note.
C12. Note. Missing or wrong agent instructions, unfinished work, open threads, overrides that mask a change, and source links that fail in the checkout. Leave threads open.

# Report

Give the counts of pages, boards, nodes, tokens and open comments, then what you skipped.
List each page with its board count and its failed checks, or `clean`.
Number each defect with its check, rating, page, layer name, and the call that fixes it. For rendered layers, name the prop or definition. Send fixes on code-owned pages to the re-mirror.
End with one verdict: `handoff-ready`, `handoff-ready after the listed blockers` or `not navigable — restructure first`. Add the number of blockers and an estimate in minutes.

# Restructure

Do this only when asked, after an audit. Leave code-owned content and its definitions to the re-mirror.
Post the target pages, their order, the renames and where each board goes. Wait for a yes.
Create the pages, then move one page's boards at a time with `move_nodes` and restore its grid. Then fix names, dividers and icons, then tokens.
Move what a person made, never delete it. Archive a board that fits no flow, with the date.
In a mirrored file, update the manifest's Page and Node name columns in the same change.
Update the Index, run the audit again and name the emptied pages for the user to delete.
To close a fork, merge it by hand, then archive the file after a yes that names it.

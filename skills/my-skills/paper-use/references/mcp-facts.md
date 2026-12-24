# Source

Checked on 2026-12-18 against all 49 Paper Desktop tool schemas and the `get_guide` topics. If a tool result contradicts this file, follow the result and report it.

# Quota

Paper allows 100 MCP calls a week on Free and 1M on Pro. Remote calls count too. Before a large remote run, check `https://paper.design/docs/mcp` for remote pricing.
No tool reads the plan, the calls left or the image usage left.
If Paper declines a call for a limit, report it and do not retry. A recent upgrade to Pro may not have reset the limit: suggest updating Paper Desktop (`About > Check for updates`) and restarting it.
A call that authors more than 10 images is declined as a whole.
The `openai-gpt-image-2-6-gif` model costs four usage units per image. Check `image-generation` for current models and cost.
Rewriting a `paper-gen://` URL spends usage again. Poll `get_node_info` until `imageGeneration.status` is `ready` or `error` before a screenshot or export.

# What no tool does

No tool deletes a page, file, folder or component definition. The user deletes pages in the app.
No tool changes the page the user views. `open_file` on a file that is not open moves the user's view to it, so say so first. It ignores `pageId` if the file is already open.
No tool writes a comment or a reply.
No tool shares tokens between files. The tokens of a clone stop tracking the original.
No tool detaches an instance or resets a slot. The user can do both in the app.

# Connection and files

`Open a Paper file to use this tool` means the user must open a file in Paper Desktop. Remote MCP works with Desktop closed.
Check the file id in each result header. If `contentHash.tokens` changed, read `get_tokens` again.
Run `list_resources` to find an existing project file before you create one.
`list_resources` shows an archived file that is open in a tab, marked `archived: true`. Ask before you write to it.
`archive_resources` archives whole files, and a folder with everything in it. `unarchive_resources` restores them. This is not the `90 · Archive` page, which holds boards.
`create_file` does not open the new file.

# Pages and boards

`create_page` adds a page after the one the user views. Move it with `arrange_pages`.
`arrange_pages` needs every page and divider id exactly once in `order`, so read `get_basic_info` right before. Add `{ "type": "divider" }` for a new divider, and put a removed one only in `removeDividerIds`. A wrong id rejects the whole call.
A divider id is not a `pageId`.
On a page the user is not viewing, sizes and positions that layout decides read as null, or `?` in a tree. Place boards before you set `height: "fit-content"`, or ask the user to open the page. Screenshots still work there.
To restore the grid, use an x pitch of board width + 80 and start each row 80 below the tallest board above.
`move_nodes` with `parentId` set to the other page's `rootNodeId` keeps ids and world position, so restore the grid after. `parentId: "root"` is the root of the current page.
A new parent can change a node's sizing. Read it with `get_computed_styles` before the move and restore it after.
`duplicate_nodes` can target another page the same way. Find the copies in `descendantIdMap`. Copied instances still follow the shared definition.

# Writing

Use `write_jsx`, not the deprecated `write_html`. It accepts only inline styles, even though reads offer Tailwind.
Read `ignoredStyles` after each `update_styles`: those styles did not apply. Report `removedStyles` on nodes you did not make.
`update_styles` on a text node restyles all its spans. To change one run, read `get_jsx`, then send the full inner HTML to `set_text_content`.
`create_tokens` accepts a name that exists and makes a duplicate. Read `get_tokens` first and change an existing token with `set_tokens`.
New text defaults to Inter, so set the family. After the first text write, check in `get_computed_styles` that the family leads the stack. If only `system-ui, sans-serif` is stored, stop and report it. A fallback on this machine alone is only a note.
A mobile board is 390×844 by default. Keep the `mobile-status-bar` markup and its `system-ui`, but bind its text `color` and SVG `fill` to a color token.
The `figma-import` rule to resolve every `var()` is for Figma's variables. Bind the result to the file's tokens after the import. A paste from Figma detaches components and variables.
Embed a local image in a design with `<img src="paper-asset:///absolute/path.png" />`. Component code, props and slots need `https:` or `data:` URLs.

# Reading and search

`get_jsx` shows overrides only as comments, and writing it back loses them. With `expandInstances: true`, writing it back flattens the instances.
`get_tree_summary` takes 20 roots and 1,000 nodes and cuts text at 60 characters. `get_children` takes 50 parents and 500 children. `get_node_info` takes 100 nodes and 500 child ids. Check `notFound`.
`get_computed_styles` takes 100 nodes and returns `null` for a missing one.
`find_nodes` for a literal color also returns nodes bound to a token of that color. Check `matched`. For sizes, count only literal hits.
`find_nodes` with `styleValue: "*-proto-<slug>-*"` finds all uses of a token family.
A capped search returns a true `total`. Narrow it by page or node.
`get_fill_image` returns a JPEG preview that may be resized. Its metadata holds the URL of the original. For an SVG it returns only a message, so use `get_jsx`.

# Export

`export` writes a 2x PNG to `~/Downloads` and returns its `filePath`. On the remote server it returns a link that lasts 24 hours.
PDF export needs Desktop. `export_combined_pdf` orders pages by canvas position, not by name.
For video, mp4 is opaque and webm is transparent.

# What the Paper MCP can and cannot do

Checked against all 49 Paper Desktop tool schemas and all nine top-level `get_guide` topics, the five component guides included, on 2026-12-18. Use the connected server's descriptions for parameters, defaults and formats. _Exercised_ marks earlier observations from 2026-09-24 or the date shown. Those checks did not exercise the JSX writer. The owner and prototype rules are skill policy. When a result contradicts this file, follow the result and report the difference. When the MCP changes, check every reference and the instructions board template.

On 2026-12-18 the server listed 49 tools: `archive_resources`, `arrange_pages`, `create_artboard`, `create_file`, `create_folder`, `create_page`, `create_tokens`, `delete_nodes`, `duplicate_nodes`, `export`, `export_combined_pdf`, `export_jsx`, `export_jsx_component`, `find_nodes`, `finish_working_on_nodes`, `get_basic_info`, `get_children`, `get_comment_thread`, `get_computed_styles`, `get_fill_image`, `get_font_family_info`, `get_guide`, `get_jsx`, `get_jsx_component`, `get_node_info`, `get_screenshot`, `get_selection`, `get_tokens`, `get_tree_summary`, `list_comment_thread_authors`, `list_comment_threads`, `list_resources`, `move_nodes`, `move_resources`, `open_file`, `rename_nodes`, `rename_resource`, `reset_overrides`, `set_comment_thread_status`, `set_component_link`, `set_text_content`, `set_tokens`, `unarchive_resources`, `update_pages`, `update_props`, `update_styles`, `write_html`, `write_jsx`, `write_jsx_component`. If the set differs, check the connected tools before relying on a workflow.

- Take `fileId` from the first `get_basic_info`. The file browser tools (`list_resources`, `create_file`, `create_folder`, `rename_resource`, `move_resources`, `archive_resources`, `unarchive_resources`) take resource ids instead, also from `list_resources`; a file id there is the same `fileId`.
- Every file-scoped result starts with a header, `{ file: { id, name }, contentHash: { tokens } }`. The token hash is the one that the guide tells you to compare. _Exercised_ on 2026-10-22.
- `get_basic_info` without an open Desktop file returned `Open a Paper file to use this tool.` _Exercised_ on 2026-12-06. The local CLI lists tools even with Desktop closed. Local design work needs Desktop, while [remote MCP](https://paper.design/docs/mcp) can work with it closed.
- [Paper plans](https://paper.design/pricing) include 100 MCP calls per week on Free and 1M on Pro. [Remote calls](https://paper.design/docs/mcp) count the same during early access. Neither page specifies which calls count or the error at the limit. The MCP docs say that Paper will announce long-term pricing for remote calls, so check them before you plan a large remote run. Their troubleshooting says that some versions did not reset the MCP limit after an upgrade to Pro. No tool reads the user's plan, so when Paper declines a call for a limit, say that a recent upgrade to Pro may not have reset it, and suggest that the user update Paper Desktop (`About > Check for updates`) and restart it.

## What no tool does

- Delete a page. `arrange_pages` reorders the page list and adds or removes dividers, but it never deletes a page.
- Change the page the user is viewing. `open_file` applies its `pageId` only when the file was not open yet.
- `open_file` on a file that is not open yet opens it and makes it the active file: the user's view moves there. _Exercised._
- Delete a file or a folder. `archive_resources` is the reversible step: the item leaves `list_resources` until `includeArchived`, unless it is open in a tab (below), and `unarchive_resources` restores it.
- Remove a component definition. It stays in the file after its last instance goes. A source link records an export. It does not sync the two versions.
- Write a comment thread or a reply. An agent reads threads and resolves or reopens them.
- Share tokens between files. Tokens are file-level, and a cloned file's tokens stop tracking the original.
- Read the tool calls or the image generation usage the user has left. An image call that needs more, or that authors more than 10 images, is declined as a whole (`image-generation` guide).

## Files and folders

- The file browser has its own Archive. `archive_resources` archives whole files and folders, a folder with everything in it. The `90 · Archive` page of a file holds boards, moved there with `move_nodes`. Never mix the two up in a plan or a ledger.
- `create_file` does not open the new file. `open_file` does, and it moves the user's view there (below).
- `list_resources` lists a file open in a tab even when it is archived, marked `archived: true`, without `includeArchived`, although the `archive_resources` description says otherwise. _Exercised_ on 2026-10-31. An item marked `archived` is not live.
- No other file browser tool was exercised; the other lines here come from the tool descriptions and the guide.

## Pages and measurement

- A page the user is not viewing is not measured: a size or position that layout decides reads as null in `get_basic_info`, `get_children` and `get_node_info`, and as `?` in `get_tree_summary`.
- `get_screenshot` renders on a page the user is not viewing, a `fit-content` board included. _Exercised._

## Across pages

- `move_nodes` with `parentId` set to another page's `rootNodeId` moves the node there, IDs kept. It keeps the world position too, so re-grid on the new page (L8). _Exercised._ `parentId: "root"` is the root of the page the node is on now, never another page.
- A move to a new parent can change the node's width and height intent, so that it does not collapse there. Read its sizing with `get_computed_styles` before a reparent, and restore it after.
- `duplicate_nodes` with that `parentId` puts the copy on the other page, in an empty spot beside its boards, and returns `descendantIdMap`. _Exercised._
- A copied plain layer is independent. Instances still use file-wide definitions. Keep a prototype change local even after duplicating a board (`prototypes.md`).
- A comment thread is pinned to a node, and `move_nodes` keeps node ids, so a thread should follow its node. Not exercised.

## Writing

- Use `write_jsx` for design layers. `write_html` is deprecated. Supply `fileId`, `targetNodeId`, `mode: "insert-children"` and `jsx`. End with JSX, use a fragment for several roots and inline style objects for CSS. File tokens work as `var(--token)`. See `css-to-paper.md` for translations.
- `write_jsx` in `replace` mode removes the target or, with `slot`, all layers in that slot. Apply L9 to the layers being removed. Check the new parent and placement after a replacement.
- For changes to existing text, read the styled content with `get_jsx` first. `set_text_content` still takes inner HTML. Use `update_props` for a prop that controls text. Editing the rendered layer directly creates an override.
- The guide says to consider a page for each distinct body of work, and that an agent may organize the pages it creates. On structure this skill is stricter: a new page waits for a yes (L10), because no tool deletes one.
- Default mobile size is 390×844 per `create_artboard`. Start with the `mobile-status-bar` guide's JSX unless the experience intentionally hides OS chrome.
- The `mobile-status-bar` guide gives fixed markup with a literal `white` and `font-family: system-ui`, and allows a change to the colour only, `black` on a light background. Keep the markup as it is, and bind the text `color` and the SVG `fill` to a colour token of the file, such as `var(--color-on-surface)`: the guide says SVG `fill` takes a token. Its `system-ui` is the guide's choice and needs no `--font-*` token.
- `create_tokens` accepts a name that already exists and makes a second token with it. Read `get_tokens({ fileId, namePattern })` before you create one; to change an existing token, use `set_tokens`.
- The `figma-import` guide says to resolve every `var(--…)` to a literal. That rule is for the Figma MCP's variables, which the Paper file does not have. The file's own tokens work as `var()`. After an import, bind the literals to the file's tokens (`iterate.md`, Consolidate, step 3).
- A [paste from Figma](https://paper.design/docs/paste/figma) detaches components and variables. Check the resulting layers before reusing them. Verify any mapping to a Paper definition, token or code export separately.

## Components

- [Paper components](https://paper.design/docs/components) are in public beta. Paper [announced them](https://paper.design/blog/components) on 2026-12-15. A person can already turn a frame into a component on the canvas, but the docs say that tools to edit a definition there are coming soon, so an agent changes definitions. Read [Components and instances](components.md) for the guides and the scope of each write. Use `componentId` for definitions and `nodeId` or `nodeIds` for canvas layers. A `codeComponent` node previews the definition. An `instanceOf` node uses it. A match with `renderedBy` comes from a parent component's code.
- For a built-in shader, load `components/shaders` and `components/shaders/<Name>` for its props. Import it by name, e.g. `import MeshGradient from 'paper:shaders/MeshGradient'`. Give it dimensions. Put any overlaid content in a sibling. Edit props with `update_props`.

## Export and images

- `export` with default settings writes a PNG at 2x to `~/Downloads`, named `<layer name>@2x.png`, and returns its `filePath`. _Exercised._ On Paper's remote MCP server it returns a download link that works for 24 hours instead, and a PDF export needs Paper Desktop. The embed below needs a local `filePath`, so it works only with Paper Desktop. Not exercised.
- Use `<img src="paper-asset:///absolute/path.png" />` in a design. An embedded PNG survived removal of its local file. _Exercised_ with the earlier HTML writer.
- Use HTTPS or data URLs for images in component code, props and slots. The JSX writer and image guide warn that local and generated URLs render as missing there, even though `update_props` mentions generation. Generate only on request, in a design.
- For a requested short looping GIF, check `image-generation` for the current model, aspect ratios and cost before planning (L10). The guide lists `openai-gpt-image-2-6-gif` at four usage units per image.
- For generated images, poll `get_node_info({ fileId, nodeIds })` until `imageGeneration.status` is `ready` or `error` before judging screenshots or exports. Read raster output with `get_fill_image` and SVG with `get_jsx`. Rewriting the URL spends usage again.

## Reading

- Inspect a node with `get_jsx` and a definition with `get_jsx_component`. A node's JSX includes ids, imports and props. Read names from `get_tree_summary` and coordinates from `get_node_info`. Overrides in JSX comments do not survive a rewrite. With `expandInstances: true` the rendered layers are visible, but writing them back flattens the instances.
- For a codebase use `export_jsx` or `export_jsx_component` (`design-to-code.md`). The node reader and exporter use `styles: "inline" | "tailwind"`. Only inline styles work in `write_jsx`.
- Pass `nodeIds` to `get_tree_summary` (20 roots, 1000 nodes), `get_children` (50 parents, 500 children), and `get_node_info` (100 nodes, 500 child ids). Check `notFound` and split large reads. `get_computed_styles` takes 100 nodes and returns `null` for a node that is missing, with no `notFound`. _Exercised_ on 2026-12-18. A tree summary cuts text at 60 characters. Read full plain text with `get_node_info`.
- [New text defaults to Inter](https://paper.design/build-log). Set the intended family explicitly. `fontFamilies` lists families in use. A family already in the file may render locally in a fallback font. Check `get_font_family_info` and the stored stack with `get_computed_styles`. Earlier writes sometimes stored only `system-ui, sans-serif` despite a requested family. _Exercised_ with the earlier HTML writer and `update_styles`.

## Search

- A literal colour query also returns the nodes bound to a token of that colour, reported as `var(--token)`. _Exercised_ on 2026-10-22. The tool promises this only for colours; for a size, count only the literal hits. In a gradient or a border, `styleValue` is the matched fragment, not the whole value.
- A wildcard token query finds every node bound to a token family: `styleValue: "*-proto-<slug>-*"` returns only the nodes using that prototype's tokens, and `get_tokens({ fileId, namePattern: "*-proto-<slug>-*" })` lists the tokens. _Exercised._

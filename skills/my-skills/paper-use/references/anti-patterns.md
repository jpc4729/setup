# The chaos catalogue

Each entry gives the symptom, cause, detection and fix. During an audit, only report findings. For repairs, follow L2, L9 and L10. Route code-owned content and changes that affect it through a re-mirror.

## File level

The fork. `Project v2`, `Project — handoff`, `Project copy`. Cause: someone needed a safe place to try something. Detection: `list_resources`, two names sharing a stem, skipping an item marked `archived` (`mcp-facts.md`). Fix: none that is cheap — Paper tokens are file-level and a copy stops tracking the original, so the two files diverge from the moment they exist. Paper-specific severity: a permanent split, not a recoverable one. After a hand merge, `archive_resources` takes the fork out of the file browser, after a yes that names it. Prevent it with L1. The one sanctioned copy is a token redesign file: declared in the Index, disposable, never merged by hand (`prototypes.md`).

The name that carries state. `App-layout-v1-final-final`. Cause: file names used as version control. Detection: any version, date, or `final` in the file name. Fix: `rename_resource` after a yes (L10), and put the state where it can change — on the artboard.

The god file. One file for every project a team owns. Cause: nobody decided what a file is. Detection: page names that name unrelated products. Fix: one file per project; that is the split L1 does allow.

## Page level

The status page. `Ready for dev`, `In progress`. Cause: a convention carried over from another tool without checking. Detection: a page name that is a status. Paper-specific: `move_nodes` can carry a board to another page, but every status change then costs a move plus a re-grid on the new page, where a status in the artboard name costs one rename. The page fills faster than anyone drains it, and one surface's states end up split across pages. Fix: purpose pages, status in the artboard name.

The open-page dump. New work lands wherever the user happened to be looking. Cause: writing before reading. Detection: C4 — an artboard whose surface has nothing to do with its page. Paper-specific: repairable, not free. Once the user agrees, `move_nodes` to the right page's `rootNodeId`, IDs preserved; the world position is kept too, so re-grid on the new page. The move is a repair, not a workflow; L3 exists to prevent it.

The unpinned write. A page-scoped call made with no `pageId`, so the work lands on whatever page the user switched to between calls. Cause: treating the viewed page as the agent's; the user controls it, and it can change mid-session. Detection: C4, or a board missing from `get_basic_info({ fileId, pageId })` on the page you meant. Paper-specific: the agent cannot switch the user's page, and a call without `pageId` follows it. Fix: resolve the `pageId` with `get_basic_info` and pass it to every page-scoped call (L3); `move_nodes` repairs what already landed on the wrong page.

The trash-can page. `Archive` that is really `everything I did not want to think about`. Cause: archive with no dating and no rule. Detection: an archive page larger than the surface it archives. Fix: date every archived board; archive only what was superseded, and delete nothing a human made (L9).

Page-per-variant. A page for each state or screen of one flow, or for each width of one responsive layout. Cause: pages used where artboards belong. Detection: page names differing by one word. Paper-specific: no tool deletes or merges a page, so each one stays until a human removes it. Fix: one page for the flow, ordinal bands for states and widths; a page per platform only when the layouts differ (`page-taxonomy.md`).

The one-page file. Every flow, audit and proposal shares a canvas because nobody split the file as it grew. Look for several flows or about forty artboards on one page. With approval, use `move_nodes` to group boards by flow and restore each grid. Then `pageId` can scope searches, comments and exports to a flow.

The shuffled page list. `Page 1`, `80 · Explorations`, `11 · Home`, `10 · Article`, `02 · Components`, `00 · Index`. Cause: `create_page` puts each new page after the page in view, and nobody moved it. Detection: C3, prefixes out of order in `get_basic_info.pages[]`. Fix: after a yes (L10), one `arrange_pages` call with the whole list in prefix order and a divider at each band boundary (`page-taxonomy.md`).

No index. The reader's first move is to click every page. Cause: the file grew. Detection: two or more pages and no index page. Fix: `00 · Index`, one artboard, page map plus links out.

## Canvas level

Sprawl. Artboards wherever the tool dropped them. Cause: `create_artboard` places the board itself and nobody corrected it. Detection: C7 — ordinals disagree with `worldY`/`worldX` order. Fix: re-grid per L8 with `update_styles({ fileId, updates: [{ nodeIds, styles: { top, left } }] })`.

Loose nodes at the page root. A card floats outside every artboard because `write_jsx` targeted `rootNodeId` (C7). Once the user agrees, use `move_nodes` to put it in its artboard.

The orphan. An artboard nothing references, from a flow that changed. Cause: explorations left in the production page. Detection: a board whose ordinal has no neighbours and whose state appears nowhere in the flow. Fix: report it; with an explicit ask, `move_nodes` to the archive page, dated (L9).

Overlap. Two boards touching, so a screenshot catches both. Cause: manual placement with no gutter. Detection: compare `worldX + width` against the next board's `worldX`. Fix: 80px minimum, everywhere.

## Node level

`Frame 4823`. The reason a developer has to guess which board is the checkout button. Cause: naming deferred to "later". Detection: C8. Fix: `layer-name` at write time (L4); `rename_nodes` only to repair.

Wrapper chains. `get_tree_summary` shows four nested frames holding one text node. For plain layers, use `move_nodes` to lift out the content and give the remaining frame flex, padding and gap. Delete empty frames only when this session made them. Report the rest (L9).

Duplicate-and-tweak. A row built by hand misses an update to the file's row component. Compare `find_nodes({ fileId, componentId })` with the rows in `get_tree_summary` (C11). Use instances on sheets and screens (`components.md`). In a file without components, offer to convert plain repeats and wait for a request. Never replace work from before this session (L9).

The 72-board button. Each size, variant and state gets its own artboard. Group examples on one sheet. For native components, use one definition with props and show representative instances (`components.md`).

The masked prop. A label stays the same after `update_props` because a direct text edit overrides the prop. Check `overriddenLayerIds`, the override comments in `get_jsx` and `[override]` in `get_tree_summary`. Before `reset_overrides`, check the layer and its descendants. If a label also has an unrelated colour override, leave both in place and report the blocked text reset (`components.md`).

The flattened instance. Writing back `get_jsx` with `expandInstances: true` replaces components with plain layers. Even the default JSX omits overrides from what it recreates. Check the instance tags in `get_tree_summary`. Keep the instance and use `update_props` for a prop or `write_jsx` with `slot` for slot content. Write one visual group at a time.

The silent margin. Production CSS brought `margin` or `display: grid` into a design. Use C6's `find_nodes` searches and translate the layout before writing JSX (`css-to-paper.md`).

Names that describe style. `Blue box`, `16px text`. Cause: naming from the property panel. Detection: C8. Fix: name the role; the style is the token's job.

Names that copy their own text. `"Add photo"` as the layer name of the button labelled Add photo. Cause: it felt free. Detection: layer name equals its text content. Fix: name the role — copy changes, roles do not.

## Token level

The raw literal. A primary button uses `#B83700` where `--color-primary` applies. A colour search in `find_nodes` returns literals and `var()` bindings together. Check `matched`, then verify the token's type, name, purpose and source (C9). For plain layers use `update_styles`. For a rendered layer, trace `renderedBy` to the prop or definition before making an override.

The second accent. Two tokens serve one purpose because a design ignored the existing set. Equal values alone do not establish a duplicate. Compare sources and follow aliases, including references in component definitions (C10). Confirm the affected names with the user before merging or aliasing them.

The unavailable font. A brief named a family that Paper cannot find. Check `get_font_family_info({ fileId, familyNames })` before reporting C10. A family the file already uses can display in a local fallback. Keep the family and note the preview limitation.

Palette-only tokens. `--color-red-600` used directly in designs, with no semantic layer. Cause: tokens generated from a palette. Detection: designs referencing value-named tokens. Fix: add semantic tokens aliasing the palette, and migrate usages to them.

The prototype token edit. Changing a shared token for a prototype restyles code-owned pages. Compare the token to the code's theme (`code-to-design.md`, Verifying fidelity). Restore its value through the re-mirror and add a token named for the initiative (L6).

The lost font. `get_computed_styles` shows only `system-ui, sans-serif` after a specific family was set. Check `get_font_family_info` for a local fallback first. If the intended family was dropped, stop authoring and report the problem before the next text write.

The stale token read. A token changed outside the session. Compare `contentHash.tokens` in each result header with the last token read. If it changes, re-read `get_tokens` and check affected styles, props and definitions before any repair.

## Process level

Retro-hygiene. "I will name and align it at the end." Every rule here is cheap at write time and expensive after, and the end is when handoff starts. Fix: L4, L8 and L10 are all the same rule in three places.

The silent partial audit. A report that covered eight pages of eleven and says nothing about it. Fix: name what was skipped and why, in the report header, always.

The hand-merged prototype. A prototype board moved onto a code-owned page, or a code-owned board edited to match a proposal, before the code ships. Cause: wanting the file to look current. Detection: C4 — a code-owned board with no manifest row, or one that differs from the running UI. Fix: a moved prototype board goes back to its prototype page; a code-owned board edited in place is re-authored from the code, after forking the edit into a `Proto` page if it is worth keeping. A code-owned page changes only through a re-mirror (`prototypes.md`).

Cleaning by deleting. `delete_nodes` deletes descendants too. On a layer a component renders, it hides that layer on the instance as an override. `write_jsx` in `replace` mode removes its target or the contents of the named slot. Only delete or replace nodes this session made, including all affected children. If the parent looks wrong, check `get_node_info({ fileId, nodeIds })` first. Report human work and move it to the archive with `move_nodes` only when asked (L9).

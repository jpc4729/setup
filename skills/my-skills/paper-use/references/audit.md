# The audit

Read-only. It produces the table of contents the file should have had, and a numbered defect list where every entry names a check, a location and the exact call that fixes it. What cannot be decided from a tool result is a note, not a defect.

Twelve checks. The concern in each is tool-independent; only the detection and the fix below it are Paper's.

The audit never moves the user's view: every page-scoped read passes `pageId`, so the page they are looking at stays theirs. Tell the user one thing before starting: the rough number of tool calls the audit will make, because Paper meters tool calls per week by plan (L10). The audit generates no image.

## The walk

Pass `fileId` on every call that takes it. Reuse the session's opening reads.

1. `get_basic_info({ fileId })` gives the file name, `pages[]` with each entry's `type` and `icon`, `fontFamilies`, `tokens.items` and `components`. Record `contentHash.tokens` from the result header. Read the guides it lists, including `components/using` for a file with components.
2. `list_resources` checks for a second file for the same project (C1). Exclude the Index's live token redesign file and items marked `archived`, even when open in a tab (`mcp-facts.md`). Raise `limit` until `truncated` is absent. If the list still truncates at 200, say so in the report header.
3. Read the agent instructions board, if present, with `get_jsx` (`agent-instructions.md`). Use `expandInstances: true` for full rendered text inside instances. Writing that output back would turn instances into plain layers. Report any file convention that replaces a check's template, such as a naming pattern. Keep all twelve checks.
4. Mirrored file — the Index declares owners, or the repo holds a manifest: read the Index's owner list and the manifest. No manifest at hand → the manifest clause of C4 is skipped, and the report header says so.
5. For each entry of `pages[]` with `type: "page"`: `get_basic_info({ fileId, pageId })` for that page's `artboards[]` and `rootNodeId`. Skip a `divider` entry: it has no canvas, and its id is not a `pageId`. On a page the user is not viewing, a position or size that depends on layout comes back null; record it as a note, not a C7 defect.
6. Run `get_tree_summary({ fileId, nodeIds: [rootNodeId], depth: 3 })` per page. When a node shows a child count instead of its children, use its id as a root in the next call. Continue until all branches are covered. Count each node once. Look for loose nodes, wrapper chains, generic names (C8), duplicate names, instance tags (C11) and `[override]` markers (C12). A `?` means unmeasured. For a large page, split by artboard or subtree (20 roots and 1,000 nodes per call) and check loose nodes with `get_children({ fileId, nodeIds: [rootNodeId] })` (50 parents and 500 children per call). Report `notFound` and any unvisited branches, including where the call budget ran out.
7. Check layout (C6) with four file-wide `find_nodes` searches. Pass `filters` with one matcher per call. Use `{ styleName: "margin*" }`, then `{ styleName: "display", styleValue: "grid" }`, then `display` with `inline-flex` and `inline` as exact values.
8. For each distinct colour, spacing, radius or type value (C9), run `find_nodes({ fileId, filters: [{ styleValue: "<value>" }] })`. Read `matched` to distinguish literals from token references. For capped searches, `total` counts all hits. Narrow by `nodeId` for each board in `byArtboard` or by subtree with `get_children`. Trace `renderedBy` hits to their component before proposing a fix.
9. Search each token name with `find_nodes({ fileId, filters: [{ styleValue: "--token" }] })` (C10). Check aliases and step 10 before calling a token unused. Use `get_tokens({ fileId, types })` for details and `get_font_family_info({ fileId, familyNames })` to check missing or fallback families.
10. For each component in scope, follow [Check every use](components.md#check-every-use) in read-only mode. Inspect definitions for stale source links, token references, conditional uses and nested components (C9–C12). Inspect placements with `get_jsx` for props, supplied slots and override comments. Report counts for definition previews and instances separately. Mark coverage incomplete if capped results or uninspected parents leave a gap.
11. `list_comment_threads({ fileId, status: "open", sortField: "page", limit: 200 })` — open feedback, grouped by page. The list is whole only when fewer than `limit` threads come back; until then, call again with `offset` raised by `limit`. Add `list_comment_thread_authors({ fileId })` when the report needs to say who wrote what.
12. `get_screenshot` on one artboard per page, at most.
13. Write the report.

## Budget

Steps 1–7 are mandatory. Scope steps 8–10 to the call budget (L10). Count token searches, component reads and instance checks. List omissions in the report header. If any potential use remains unchecked, mark usage unknown.

## The checks

A blocker breaks handoff, a defect costs a reader time and a note is advisory or needs a human decision. Describe the fix in the report. For any later repair, respect L2, L9 and L10. Route code-owned content and shared changes that reach it to the re-mirror. Keep existing instance overrides unless the user asks to change them.

- C1 · file boundary — blocker. One file per project. Tokens are file-level and a copy stops tracking the original, so a second file is a permanent fork with no library that could heal it. Fix: none that is cheap — `rename_resource` after a yes that names the file (L10), and merge the fork by hand. Once it is merged, `archive_resources` on the fork after a yes that names it; no tool deletes a file. A token redesign file declared in the Index is a note, not a blocker (L1).
- C2 · file identity — defect. The file name is the project name, with no version, date, state or owner. Fix: `rename_resource` after a yes that names the file (L10), and put the state where it can change — on the artboard.
- C3 · page names and convention — defect. Every page name is a purpose noun phrase, one prefix convention runs across every page, and the page list runs in prefix order. `Page N`, `Untitled`, a status, a person or a bare date fails; mixed conventions fail; a page out of prefix order fails. With five pages or fewer, plain purpose names are fully compliant. Dividers and icons follow `page-taxonomy.md`: a divider at the top or bottom of the list, next to another, or inside a band fails, and so does an icon map that a kind of page follows on some pages and not on others. A file with no dividers or icons passes. Fix: `update_pages` for the names and icons and `arrange_pages` for the order and dividers, each in one batch, after a yes that names the pages (L10). In a mirrored file, update the manifest's Page column in the same change.
- C4 · one purpose and one owner per page — defect. Every artboard on a page belongs to that page's flow or purpose, and a page holding several flows or about forty artboards is due a split (`page-taxonomy.md`). In a mirrored file, a board on a code-owned page with no manifest row, or a prototype board on one, fails too. An outlier is reported by name. Fix, once the user agrees: `move_nodes` to the right page's `rootNodeId` from `get_basic_info({ fileId, pageId })`; IDs are preserved (L3), and the world position too, so re-grid after (C7).
- C5 · artboard names — blocker. Every artboard matches `NN · <Surface> — <state>`, ordinals unique, gapless within their band (`naming.md`), and under 50 characters. On a page that holds a flow review, the band ordinals and redesign codes of `naming.md` pass. On the archive and explorations pages, the state ends with a date (`naming.md`). Fix: `rename_nodes`.
- C6 · layout — defect. Use flex, padding and gap for flow. Flag `margin`, grid, inline, inline-flex and tables. Reserve `display: block` for simple elements. Search exact display values to exclude `inline-block` on text. Flag single-child wrapper chains. Repeated rows need fixed-width slots (`width` plus `flexShrink: 0`). For plain layers, propose `update_styles` per `css-to-paper.md` or `move_nodes` to lift content out of a wrapper, restoring sizing (`mcp-facts.md`, Across pages). For rendered layers, trace the prop or definition (`components.md`). Delete or replace only layers made by the fixing session, including descendants and slot content (L9).
- C7 · canvas placement — defect. Sort `artboards[]` by `worldY` then `worldX` and compare with the ordinals; `export_combined_pdf` pages in world-position order, so a mismatch reaches handoff as a shuffled PDF. Flag any pair closer than 80px, and any child of `rootNodeId` that is not an artboard. A null position or size on a page the user is not viewing means the page was not measured; that is a note, not a defect. On a page that holds a flow review, order is by band, then row, then column (`review.md`), not by ordinal. Fix: re-grid per L8 with `update_styles({ fileId, updates: [{ nodeIds, styles: { top, left } }] })`; `move_nodes` for a loose node.
- C8 · layer names — defect. No `Frame …`, `Group …`, `Rectangle …`, bare `Vector`, digits-only, or style-description names. Report a count per page plus the ten worst, with the role each should carry. Propose `rename_nodes` in one batch for plain layers. Trace a repeated name inside instances to its definition before proposing a shared fix.
- C9 · hardcoded values — blocker. Flag a literal fill, stroke, spacing, radius or type value when a token matches its type, name, purpose and source, where available. Equal values alone prove nothing. A literal colour search also returns `var()` bindings. For sizes, rely only on literal hits. Annotation colours use `--color-annotation-*` (`naming.md`). Keep the guide's `system-ui` on the status bar and flag literal colours there (`mcp-facts.md`). Propose `update_styles` for plain layers, `update_props` for an exposed prop or a definition change for shared styles (`components.md`). A direct style edit on a rendered layer creates a local override.
- C10 · token hygiene — defect. Flag duplicate names, confirmed duplicate roles, unavailable font families, verified unused tokens and names outside the type's namespace. Font size uses `--text-*` and opacity uses `--opacity-*`. Distinct purposes or sources can share a value. A family already in the file that falls back locally is a note. Follow aliases and inspect props and all definitions, including unrendered branches, before concluding a token has no uses. Keep `--color-annotation-*` for future reviews and note tokens reserved for planned work. In a mirrored file, require `code: <path>#<name>` at the start of the description except for annotation and prototype tokens (`css-to-paper.md`). Check `get_tokens({ fileId, namePattern: "*-proto-*" })` for leftovers from closed prototypes. Re-read `get_tokens` if `contentHash.tokens` changes. Use `set_tokens` for renames, aliases or irreversible deletion only after a yes naming the tokens. In mirrored files, only prototype leftovers can be fixed outside the re-mirror (L6).
- C11 · reuse — blocker. A sheet cell or screen that recreates a matching file component by hand fails L5. Check identity by component ID (`components.md`). Exclude deliberately detached frames and preserved source examples. If intent is unclear, report a note before proposing conversion. Duplicate artboard names on a page fail. Duplicate sibling names fail unless the siblings are instances sharing a component label by design. Propose `rename_nodes` for collisions. In files without components, plain repeats are a note. Offer conversion and wait for a request. Only replace nodes made by the fixing session (L9).
- C12 · leftovers and readiness — note. Report missing agent instructions when there is an Index, facts the file contradicts (`agent-instructions.md`), unfinished work and open threads with page, node name and first line. Leave threads open during an audit. Revise or Converge can resolve assigned feedback once fully addressed (`iterate.md`, `mirroring.md`). Note an override when it masks an intended change. Report broken source links only with evidence from the target checkout. Mark unchecked links as unverified. Different props, slot content or overrides can be deliberate. Never infer a defect from a visual difference alone.

Report by name, never by node id — an id means nothing to the reader (`SKILL.md`, Targeting).

## Report

```text
# <File name> — file audit

Pages: 7 · Artboards: 34 · Nodes: 2,913 · Tokens: 68 · Open comments: 3
Skipped: C9 on spacing tokens (48 lookups) — say so or do not claim coverage

## Contents

00 · Index                   1 artboard    clean
00 · Agent instructions      1 artboard    C12
01 · Foundations             4 artboards   C10 ×2
10 · Checkout               28 artboards   C5 ×2, C7, C8 ×14
90 · Archive                 1 artboard    C3

## Defects

1. C5 blocker · 10 · Checkout · "08 · Payment — declined" and "08 · Address"
   Duplicate ordinal 08. Fix: rename_nodes, renumbering from 08 so the sequence stays gapless.
2. C8 defect · 10 · Checkout · 14 layers named "Frame …"
   Fix: rename_nodes, one batch, roles listed below.
3. C7 defect · 10 · Checkout · board 07 sits right of 08
   Combined-PDF pages would come out in that order. Fix: update_styles top/left on both.

## Verdict

Handoff-ready after one blocker, about 10 minutes.
A text override masks the new Checkout row label. Confirm whether the label should follow the prop.
```

Verdict is one of: handoff-ready; handoff-ready after the listed blockers; not navigable — restructure first. Name the number of blockers and an estimate in minutes, then the closing line, and nothing else.

## Restructure — after a failed audit

For a verdict of "not navigable — restructure first", or "restructure this file". Run the read-only audit first. Use its contents table as the starting map. Keep changes to code-owned content and shared definitions that affect it in the re-mirror.

1. Plan and ask. Post the target page map (`page-taxonomy.md`): each new page, each renamed page, the page order with any dividers, and which boards go to each page. Wait for a yes; no tool deletes a page.
2. Pages. `create_page` with its name and icon per new page, and keep each `pageId`.
3. Move, one page at a time. `move_nodes` each board to its page's `rootNodeId`; IDs are kept, so comments and the manifest still point at them. A move keeps the world position, so re-grid that page before the next (L8).
4. Names. Batch page names and icons with `update_pages`, then apply the approved order and dividers with `arrange_pages`. Use `rename_nodes` per design-owned page for artboard ordinals (C5) and plain layer roles (C8). Report names inside components for a separate definition fix. Send C5 and C8 on code-owned pages to the re-mirror.
5. Tokens. In a design-led file with no tokens, inventory the values and their purposes (`iterate.md`, Consolidate steps 1–3). Bind matching literals per C9. In mirrored files, tokens come from code and C9 on code-owned pages goes to the re-mirror (`code-to-design.md`).
6. Close. Update the Index, verify changed boards, call `finish_working_on_nodes` for them and re-run the read-only audit. Name any emptied page in the ledger. The user deletes it in the app.

Everything a human made is moved, never deleted (L9). A board that fits no flow goes to the archive, dated. In a mirrored file, moves and renames keep node ids but change the manifest's Page and Node name columns: update the manifest in the same change, and leave board content to the re-mirror.

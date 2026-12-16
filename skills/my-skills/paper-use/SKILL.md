---
name: paper-use
description: "Build, mirror and audit Paper design files. Create JSX components from frames or code, edit props and slots, preserve overrides and sync verified exports."
argument-hint: "[component, selection, page, flow or request]"
metadata:
  short-description: "Build, sync and audit Paper components and screens"
---

# Paper Use

Use the Paper MCP for design files, reusable JSX components and handoff to code. Keep file structure, naming, tokens and component ownership clear. The design guide sets visual direction. Finish with the L11 ledger or the requested read-only report.

## Scope, and what overrules this

- Visual direction, palette, mood, type scale, review checkpoints → the Paper MCP guide, `get_guide({ topic: "paper-mcp-instructions" })`. It wins on taste.
- For code, take exact values from `export_jsx` for a node or `export_jsx_component` for a definition, plus `get_computed_styles` and `get_fill_image`. Use screenshots only to verify the result. Check linked exports against the target codebase (`references/design-to-code.md`).
- An established convention in the file overrules the templates here, and you keep it rather than restyle the file. The agent instructions page writes the file's conventions down (`references/agent-instructions.md`).

## The core, whatever the project

Projects differ: one flow or fifty, one platform or three, a product that ships or none yet. Scale the file to the project (`references/page-taxonomy.md`), and keep these five everywhere.

1. One file per project, one purpose and one owner per page (L1, L2). A page per flow, not per screen and not one for everything.
2. What ships and what is proposed never share a page. Code-owned pages change only through a re-mirror from the code. A change is designed on a prototype page and reaches the code-owned page by shipping (`references/prototypes.md`).
3. Tokens and component definitions are shared across pages (L5, L6). A prototype keeps changes local to its own instances or adds its own definitions and tokens.
4. Name, place and reuse at write time (L4, L5, L8). Nothing gets tidied later.
5. Verify every board by screenshot, against the running product when it mirrors one, and end clean (L11).

Read the opening notes in `references/mcp-facts.md` before the first Paper call. Consult the relevant sections as needed. For component work, begin with [Choose the target](references/components.md#choose-the-target).

## Using the Paper MCP

Use the `paper` MCP server for all Paper reads and writes. Check the target before each change. The user cannot undo a destructive write.

The guide owns the design brief, JSX rules, review checkpoints, typography units and image generation. Use the connected server's tool descriptions for parameters and limits.

### Session start: every session, in this order

For a new design, send the brief in chat before any tool calls unless the user supplied a detailed design system. Give 3–5 mood candidates unless the brand direction is set, the chosen mood and why it goes beyond the first idea, 5–6 hex colours with roles, the type family, weights and size scale, and one sentence on direction. For several directions, give one brief per direction.

1. Before any other Paper call, load `get_guide({ topic: "paper-mcp-instructions" })`. Load it again if a long thread may have dropped it. Read `mobile-status-bar` and `image-generation` on demand. For a Figma import with Figma MCP connected, read `figma-import`.
2. Start the target file with `get_basic_info`. Check pages, artboards, fonts, tokens, `components` and `guides`. Follow the listed guides. Load `components/using` before editing a file with components or placing instances. See `references/components.md` for the creation, extraction and migration guides. For shaders, load `components/shaders` and the chosen shader's topic.
3. If a page holds agent instructions, read its board in full with `get_jsx` before any write. Use `expandInstances: true` for rendered text. Follow its conventions within the laws below (`references/agent-instructions.md`).
4. Check `get_selection({ fileId })` for the user's focus. With no argument or a vague request, work on the selection. If there is none, ask what to work on.
5. Call `get_font_family_info` before any family not already in `fontFamilies`, as well as before the first typographic style.

### On top of the guide

- After the opening reads, reconcile the brief with the guide and the file. Post the L10 structural plan before writing, even when no brief was needed.
- Capture the board or group by `nodeId` with `get_screenshot`. For details on a large board, capture a child or use `region` in 1x pixels from the top left.
- Read `ignoredStyles` after every `update_styles` call: a style listed there did not apply. Name each style in `removedStyles` in the ledger when the node is not this session's.

### Targeting

- Take ids from tool results or the user's Paper link with its file and page. A final segment starting with `c-` is a `commentThreadId` for `get_comment_thread`. Take a `componentId` from the file's components, never from a layer name.
- Once you know `fileId`, pass it wherever accepted. Verify the file id on every result header. If `contentHash.tokens` changes, refresh `get_tokens` before relying on token names or values.
- Pass `pageId` explicitly to every page-scoped tool (L3).
- `open_file` on a file that is not open moves the user's view to it. Say so before calling it.
- Never put a node id in user-facing text or in a report; name the layer instead.

## The Laws

Eleven laws. The concern in each is tool-independent; only the mechanism below it is Paper's.

L1: File boundary. One project, one file, named for the project. Paper tokens are file-level and never sync between files, so a second file forks the design system permanently: there is no library and no publishing that could heal it. Never `create_file` for a project that already has one. Split only when a separate product ships. One exception: a redesign of the token set itself gets a disposable clone, named for the project and the initiative (`references/naming.md`, File), created only after a yes, declared in the main file's Index, and archived with `archive_resources` once the redesign ships, after a yes that names it: no tool deletes a file (`references/prototypes.md`).

L2: A page is one purpose and one owner. Paper gives one level of container above the artboard, so the page carries every separation the project needs. New content goes on the page whose purpose covers it, or on a new page created for a new purpose, never on whatever page happens to be open. Once a product is mirrored, each page is code-owned or design-owned, the Index says which, and an agent never hand-edits a code-owned page. Taxonomy: `references/page-taxonomy.md`.

L3: Choose the target page with `get_basic_info` before a canvas write. Pass its `pageId` to `create_artboard` and every other page-scoped call. Omitting it can send work to the page the user happens to be viewing. For file-wide definition and link edits, verify `fileId`, the component and its affected pages. There is no need to create a page to store a definition.

L4: Nothing is nameless at write time. Pass `name` to `create_artboard` and put `layer-name` on each meaningful JSX element. Use `rename_nodes` for repairs. It truncates at 50 characters, so use short labels.

L5: Reuse matching components. For one instance, trace the selected layer to the prop or supplied slot that owns it. Keep deliberate overrides. For a shared change, [check every use](references/components.md#check-every-use), including nested and conditional uses. Only a re-mirror may change a definition used by code-owned pages. In a file without components, use plain layers and `duplicate_nodes`. Offer to convert repeated blocks and introduce components only on request.

L6: Reuse tokens by purpose. Match type, name and source before value. Two 8px values may be a gap and a radius. Bind literals to the token for that role and create a token for a repeated role in a design-led file. Mirror the code's tokens in a mirrored file. Use Paper's eleven namespaces, semantic before palette. A prototype never edits an existing token. New ones carry `proto-` and the initiative's slug (`--color-proto-checkout-accent`). Only annotation uses `--color-annotation-*` without a slug (`references/naming.md`).

L7: Layout carries the intent. Translate production CSS to inline JSX styles with flex, padding and gap (`references/css-to-paper.md`). Set each container to fill, hug or use a fixed size. Align repeated rows by fixed-width cells. For clipped artboards set `height: "fit-content"` with `update_styles`.

L8: Canvas placement carries meaning, so check it. `create_artboard` and `duplicate_nodes` place a board in the best empty spot they find, not where you choose. `export_combined_pdf` orders its pages by world position, top to bottom then left to right, so canvas position is part of the deliverable. When the order breaks, restore the grid with `update_styles({ fileId, updates: [{ nodeIds, styles: { top, left } }] })`: x pitch = artboard width + 80, next row = tallest board of the previous row + 80. Never leave two boards closer than 80px. A re-grid needs measured sizes, and a `fit-content` board's height reads null on a page the user is not viewing: grid before boards switch to `fit-content`, or ask the user to open the page. On a page that holds a flow review, the band geometry of `references/review.md` replaces this grid.

L9: Delete only what you made. Use `delete_nodes` or `write_jsx` in `replace` mode only when this session made every layer removed, including descendants or the contents of a slot. Report the rest. On explicit request, move work to the archive page with `move_nodes`. Check a suspected wrong parent with `get_node_info` first. Fix mistakes in place. Deleting a layer rendered by a component hides it on that instance. Preserve overrides unless the request concerns them (`references/components.md`).

L10: Confirm the structure and the budget, then build. Before writing, name the file, affected pages and boards, new tokens, shared components and estimated cost. For a definition alone, name the component and affected uses. Skip board planning when no canvas work is needed. Paper meters MCP tool calls per week by plan, 100 on Free and 1M on Pro (`references/mcp-facts.md`), so the budget gives the rough number of tool calls, and says so when a run needs more than 100. Image generation is metered on its own and runs only when the user asks for it. Then the budget names the model and the total usage, from the `image-generation` guide. Paper declines as a whole a call that authors more than 10 images, so plan at most 10 per call. No tool reads the calls or the usage left, so report a call that Paper declines for a limit, and do not retry it. Beyond that, work one page at a time and name what you did not reach. Six lines at most. Wait for a yes when a file or page will be created or when an existing name, or the place or icon of an existing page, will change.

L11: End clean. Check for generic names, duplicate ordinals and literals with a matching token role. After edits call `finish_working_on_nodes` with `fileId` and the touched artboards' `nodeIds`. Give one ledger line per affected page or file-wide definition. Name what changed, the check you ran and any missing coverage. Distinguish local overrides, shared changes, retired definitions and differences from linked code.

## Route the work

- For a component request, start with the selection or named definition. Work only at the requested level. Follow [Components and instances](references/components.md) for local edits, resets, pushing overrides to the main component, extracting frames, combining variants or migrating props.
- Importing components from code → [Import components](references/code-to-design.md#import-components). Sending a Paper component to code → [Design to code](references/design-to-code.md#the-call-order). For an existing link, [check both versions](references/mirroring.md#sync-a-linked-component) first.
- Building screens or continuing a flow → Build, below.
- "Review / audit this flow or screen", "what is wrong with this screen", or a redesign pass over screens that exist → Review, `references/review.md`. Evidence first, numbered issues, notes, and each redesign under the screen it replaces.
- "Organize / clean / inventory / audit this file", or assessing the structure of an unfamiliar file → Audit, `references/audit.md`. A verdict of "not navigable", or "restructure this file" → Restructure, same file, after a yes.
- Mirroring a codebase or bringing screens into Paper → `references/code-to-design.md`, Kickoff. Reading a rendered screen and translating its CSS → `references/css-to-paper.md`.
- Setting up a project file, or writing or fixing its rules for agents → `references/agent-instructions.md`, with the page set of `references/page-taxonomy.md`.
- Placing a shader or editing its props → `references/mcp-facts.md`, Components.
- A change on top of a product Paper already mirrors (a new feature, a redesign, an initiative) → `references/prototypes.md`. Its design work follows Review when there are screens to judge, Explore when there are none.
- Implementing a Paper screen → `references/design-to-code.md`.
- Several directions, or "explore", for something with no screens to judge yet → Explore, `references/iterate.md`.
- "Address the comments", or feedback left on a page → Revise, `references/iterate.md`.
- Tweaking the selection or exploring variations without changing a component definition → Tweak, `references/iterate.md`.
- "Export", "share", a deck, a PNG → Present, `references/iterate.md`.
- Keeping the two identical over time (what changed since the last release, a re-mirror, drift, the sync ritual, the review loop) → `references/mirroring.md`.
- Files and folders in the file browser (rename, move into a folder, archive a fork once it is merged) → `list_resources` first, then `rename_resource`, `create_folder`, `move_resources` or `archive_resources`, each after a yes that names the items (L1, L10). Never archive a file the user did not name.
- A single rename, one artboard, one token → do it, then run the checks its level could break: C3 for a page, C5 for an artboard, C8 and C11 for a layer, C10 for a token. In a mirrored file, only on a design-owned page, and never by editing an existing token.

## Build

Nine steps.

1. Preflight. Run Session start. On the local server, a failed connection or `Open a Paper file to use this tool` means asking the user to open a file in Paper Desktop. Remote MCP works with Desktop closed (`references/mcp-facts.md`).
2. Orient. Use `list_resources` to check for an existing project file (L1). Ask before writing into an item marked `archived`. If you change target files, repeat the file reads from Session start.
3. Place the work. Pick the page by purpose and owner. A code-owned page is never the target of a design change: that work goes to a prototype page. An existing page → keep its `pageId`, and confirm with `get_basic_info({ fileId, pageId })` that its name is the one you chose (L3). A new page goes into the plan of step 4 and is created only after the yes.
4. Post the structural plan before the first mutation. Get the approvals in L10. If adding a page, use `create_page({ fileId, name, icon })` with its icon where applicable. Keep the returned `pageId`. Place the page with `arrange_pages` and add a divider if it opens a band (`references/page-taxonomy.md`).
5. Foundations before pixels.
   - Read `get_tokens` before creating tokens. Reuse by role (L6) and check names because `create_tokens` accepts duplicates.
   - In a mirrored file, take product tokens from the source. Keep hardcoded product values literal and flag them for the code owner. Use the separate naming rules for prototype and annotation tokens in `references/naming.md`.
   - In a design-led file, use `create_tokens` for each repeated role in the order in `references/naming.md`. Describe unclear roles. For a tint, use `color-mix(var(--color-primary) 40%, transparent)`. If the same opacity role recurs, replace `40%` with a token such as `var(--opacity-muted)`.
   - Check the first text with `get_computed_styles`. Confirm the intended family leads the stack and report any local fallback from `get_font_family_info`.
6. Resolve reuse before screens (L5). Read unfamiliar definitions with `get_jsx_component`. Build dependencies first. Use the components page for example sheets and keep prototype changes on their own page.
7. Use `create_artboard` with the final name, `fileId`, `pageId` and whole-pixel `styles.width` and `styles.height`. Follow the mobile status bar rules in `references/mcp-facts.md`. Add one visual group per `write_jsx` call. Check placement and restore the grid if needed (L8).
8. After every few changes and at each section end, use `get_screenshot` and check the guide's six checkpoints. Inspect structure with `get_tree_summary`. Give a one-line verdict and fix issues before moving on.
9. Finish and report per L11.

## Audit

- Read-only; ends with a table of contents plus a numbered defect list.
- It never moves the user's view. Walk each page with `get_basic_info({ fileId, pageId })`.
- Full procedure, the twelve checks and the report template: `references/audit.md`.

## Naming, in one screen

Read `references/naming.md` before you name a file, a page or an artboard: it holds the grammar, the separators, the ordinals and worked examples.

- File: `<Project>`. Nothing else.
- Page: an optional ordinal, an optional qualifier, then the purpose, with the separators of `references/naming.md`. The purpose is a noun phrase for a purpose or a flow. Not a status, not a person, not a date. A platform word is the qualifier only when platforms diverge, and `Proto` is the qualifier of a prototype, with the initiative as its purpose. The icon of a page that is not a flow, and the dividers between bands: `references/page-taxonomy.md`.
- Artboard: a zero-padded ordinal, the surface and its state. The ordinal is unique within the page, and the name is under 50 characters.
- Layer: the role in domain words, such as `Header`, `Total row`, `Empty state`. Never `Frame 12`, never the style (`Blue box`), never a copy of its own text.
- Token: the Tailwind v4 namespace for its Paper type, semantic before palette, such as `--color-surface`, `--color-on-surface`, `--text-title-md`, `--spacing-lg`. A `fontSize` token is `--text-*`, never `--font-size-*`. A prototype's token carries `proto-` and its initiative's slug after the namespace: `--color-proto-checkout-accent`. A second theme's token carries the theme: `--color-dark-surface`.

## Files

- `references/mcp-facts.md`: the tool list, and what the tool descriptions leave out (what no tool does, files and folders, live-tested behaviour, guide-versus-tool conflicts). Read first.
- `references/page-taxonomy.md`: the page set scaled to the project, one page per flow, owners, platforms, when a page is justified, and the page list's prefixes, order, dividers and icons.
- `references/agent-instructions.md`: the page every agent reads first, with the project facts, the file's rules and the board template.
- `references/naming.md`: the naming grammar at every level, with examples.
- `references/audit.md`: the twelve checks, their calls, the report template, and the restructure that follows a failed audit.
- `references/anti-patterns.md`: the chaos catalogue (symptom, cause, detection, fix).
- `references/code-to-design.md`: the export direction, how a design is produced from the code.
- `references/css-to-paper.md`: reading a rendered UI (web snippet, native inspectors), translating CSS to what Paper accepts, fill/hug/fixed, the token map.
- `references/components.md` covers definitions, instances, overrides, sheets and safe migrations. [Delivery notice](references/component-example.md) shows a definition, two placements and checks after edits.
- `references/design-to-code.md`: the implement direction, reading a design back into a codebase.
- `references/mirroring.md`: the mirror invariant, the manifest, drift detection, and the three-phase loop.
- `references/review.md`: the flow review (audit board with screenshots and numbered issues, notes, redesigns stacked under each screen, the decisions board, rounds).
- `references/iterate.md`: the designer's loops (explore and consolidate, revise from comments, tweak the selection, present).
- `references/prototypes.md`: code-owned and design-owned pages, the prototype lifecycle, the token trap, the redesign file.

## User request

$ARGUMENTS

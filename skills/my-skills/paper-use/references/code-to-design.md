# Code to design

The Paper MCP has no browser capture tool. [Paper Snapshot](https://paper.design/snapshot-extension) can paste a web element into Paper as editable layers. Check the pasted layers for actual token bindings and component instances. Build the mirror from the code's tokens, components and rendered states. Verify every artboard against the running product. Estimate the calls for each wave in the structural plan (L10).

## Order decides fidelity

1. Read the project's stylesheets, token files and theme modules. Match existing tokens by purpose, type, name and source, even when several have the same value. Use `create_tokens` for missing ones in the order in `naming.md`. Start each mirrored token's `description` with `code: <path>#<name>` (`css-to-paper.md`).
2. Check `get_basic_info.fontFamilies` and call `get_font_family_info` before styling text. A listed family can be missing on this machine. After the first text write, check `get_computed_styles` for the intended family first (`"Geist", system-ui, sans-serif`) and verify the render. Report a fallback and pause the affected batch.
3. For a full mirror, build the component sheets, then the screens from the rendered UI (`css-to-paper.md`). Name each layer at write time, check the grid and verify each section by screenshot.

## Choosing the source of truth for each node

- Native apps → the theme code for values and the platform inspector for frames (`css-to-paper.md`, Native).
- Components → the export and a call site or example for the API, rendered stories for the geometry and states. Prefer deterministic stories with no auth or network. If none exist, use a dev route that renders the component alone or the screen that shows it. Record the source in the manifest.
- Screens → the running app on real or seeded data. Cover reachable states such as loading, empty, error, populated and offline. Never use lorem or a name from another product.
- Never author a state you cannot reach twice. A state you cannot reproduce cannot be re-authored when the code changes, and at that moment the mirror is permanently broken for that node.

## What authoring must add

- For a full mirror, keep one sheet per component. For a component import alone, use the requested examples (`components.md`). Check `get_basic_info.components` first (L5).
- If the file has components or the user asks for them, reuse matching definitions. Add missing components in scope with `write_jsx_component`, one definition per call. For an authorized extension, edit the result of `get_jsx_component` in place, keeping the `componentId`, each element's `$id`, list keys and existing defaults. Test the imported patterns as in `components.md`. Place instances on the requested sheets or screens with `write_jsx`. A definition alone adds nothing to the canvas.
- Use `set_component_link` only for a verified compatible export and usage. Leave visual references unlinked and report their sources. A link does not sync code and design.
- Keep plain files as plain layers unless the user requests components. Use `duplicate_nodes` for copies and record their source cells. Offer conversion for parts repeated across screens.
- Use the repo's images in design layers with absolute paths such as `<img src="paper-asset:///absolute/path.png" />`. Local and generated images render as missing in components, including instance props and slots. Keep those assets outside the instance or use a supported source. Write code samples with `<pre>` and explicit `<br />` breaks.
- Give each screen state its own named artboard (L4). Keep the index, page order and grid current.
- Themes. Mirror the default theme first. A second theme gets its own semantic tokens and its own ordinal band on the flow's page (`naming.md`), and only for the boards where it changes something.

## Kickoff

Use the manifest (`mirroring.md`) to track progress across sessions.

1. Inventory the code before any Paper call. List components from exports or stories and screens from the router or navigation config. Reuse or start one manifest row for each sheet and each reachable screen state per platform. Leave the node id empty until the board exists.
2. Derive the pages from the inventory (`page-taxonomy.md`). Include only the project-wide pages the file needs and one page per flow. Split by platform only where layouts differ. Post the page list with the structural plan (L10) and get approval for new pages. Fill the agent instructions page's facts from the repo before wave 2 (`agent-instructions.md`).
3. Wave 1 runs alone. One agent builds the foundations and component sheets in the order above.
4. Wave 2 runs one agent per flow page, in parallel where the harness permits. Each agent reads the file's instructions, owns one `pageId` and its manifest rows, and verifies its boards. Use existing tokens and definitions or sheet examples. Report missing ones to wave 1.
5. Close each batch when every row has a node id, a record of its dependencies and a screenshot check. Once the release is verified, record it in the manifest's `Release shown` and copy it to the Index.

## Building a page

- Before each batch, match the plan to `get_basic_info`'s `pages[]`. Use `create_page` only for an approved missing page. Keep the returned `pageId`. Set the order and band dividers with `arrange_pages` (`page-taxonomy.md`).
- Check the manifest against `get_basic_info({ fileId, pageId })` and its `artboards[]`. Verify existing ids. After an interrupted write, match the board by page, name, state and platform and record its id. If a match is ambiguous or conflicts with the manifest, stop and report it. Resume in place. Use `create_artboard` with the verified `pageId` only for missing boards (L3).
- Write one visual group per `write_jsx` call, even on inactive pages. For a list, add the container first, then one row at a time or duplicate the first row.
- Build the richest state once. Derive other states with `duplicate_nodes` and target the copies through `descendantIdMap`. Use `update_props` or fill slots for instances. On plain layers, read `get_jsx` before `set_text_content` and use `update_styles` for style changes. Preserve overrides and replace only layers made this session, including slot contents (L9).

Foundations, component sheets and mirrored flows are code-owned from here on. A proposed change goes on a prototype page (`prototypes.md`).

## Verifying fidelity

- Compare `get_screenshot` on the artboard with the same story or route at the same viewport in a browser or simulator. For an image diff, `export` the board with its `pageId`, capture the route at the same scale and run `compare -metric AE board.png route.png diff.png` (ImageMagick).
- Diff `get_tokens({ fileId, format: "css" | "tailwind" })` against the project's theme. A token that differs is drift in one of them.
- Check breakpoints, fonts, reproducible states and row alignment by fixed slots. Record differences for review before deciding whether the design or code needs a fix.

# Design to code

Use the export as a reference. Adapt it to the project's framework, styling system, component library and conventions.

## The call order

For a definition, take its id from `get_basic_info.components` and call `export_jsx_component({ fileId, componentId })`. Check the API and source link against the repo. Use the node steps below only for a placed example. If none exists, report that visual comparison is pending.

For a screen or instance, use its node id.

1. Read open feedback with `list_comment_threads({ fileId, nodeId })` and relevant replies with `get_comment_thread`.
2. Inspect the artboard with `get_tree_summary({ fileId, nodeIds })`. It shows names, ids, instances and layers with overrides.
3. Use `export_jsx({ fileId, nodeId, styles: "inline" })`. Use `styles: "tailwind"` for Tailwind. Code components and their overrides still use inline styles. Read the block beside the code before reusing anything.
4. For design details, `get_jsx` shows ids, imports, props and slots. Overrides appear in comments and are lost if written back. Use `expandInstances: true` to inspect rendered layers and their ids only. Writing expanded JSX back turns instances into plain layers.
5. Read exact values with `get_computed_styles` on the relevant ids and images with `get_fill_image`. Never measure a screenshot.
6. Compare `get_screenshot` with the implementation at the same viewport. For a review, put both side by side with numbered differences on the initiative's prototype page or the existing explorations page (`review.md`, Checking an implementation). Never create a page for one check.

## Reusing project code

- Read the source links beside the export. `export_jsx` prints instances with nested overrides as their rendered layers. The accompanying block identifies each such instance and its overrides in code order. Preserve those differences even if the linked component looks close.
- Check the actual repo or package export, a call site or example, and the Paper definition and full link from `get_jsx_component`. Verify that the API supports the content, props, slots, styles, states and overrides the design needs. Reuse the export when it fits. Otherwise adapt the implementation locally and explain the mismatch. Ask before changing shared code.
- Without a verified link, check the manifest, layer names and sheet examples (`components.md`). For example, `Button · primary · lg` suggests a variant and size to check in the project. Look for an existing layout primitive or component before adding one. Implement repeated patterns once.
- Read token descriptions with `get_tokens({ fileId, format: "json" })`. In a mirror, `code: <path>#<name>` identifies the project token. Check purpose, type, name and source before mapping a value. A spacing and a radius can both be 8px. A literal that should use a token is a C9 finding. Record it for the re-mirror on code-owned pages.

## Sizing intent

The board says whether each container fills, hugs or is fixed (`css-to-paper.md`). Map fill to the project's stretch or flex-grow primitive, hug to its default sizing, and a fixed px only where the board fixed it. Carry `min-width` and `max-width` over as they are. Report an all-fixed layout if sizing intent is unclear.

## Assets

- `get_fill_image` returns a JPEG preview that may be resized. Use the original from the URL in its metadata.
- Use the project's icons or the exported SVG. Inspect SVGs with `get_jsx`. `get_fill_image` returns only a message for an SVG.
- For a generated image, poll `get_node_info` while `imageGeneration.status` is `processing`. Read the result when `ready` and report an `error`.
- Anything generated with `paper-gen://` is a placeholder by definition. It never ships to a codebase.
- Set both dimensions on the container and fill it with the image.

## The link back

When asked to push a linked component to code, update only verified project source. If the link is stale, report it and skip the change. For a package export, leave the installed package untouched and ask how to apply the change in the project through props, a theme or a wrapper.

For a component created in Paper, check for an existing implementation first. If none fits, implement it once. On import back into Paper, reuse the definition and link it to the verified export.

When linking is in scope, use `set_component_link` only after verifying the export and its usage. Leave visual references unlinked and report their sources. A link does not sync either side. Sync only on request and merge changes from both sides if both changed (`components.md`). Keep the manifest for mirrored boards and plain copies (`mirroring.md`).

## When this direction is allowed to lead

In a mirrored file, implement proposals from a `Proto` page. Differences on code-owned pages are drift to investigate. The change closes when the re-mirror verifies the shipped UI (`prototypes.md`, Close).

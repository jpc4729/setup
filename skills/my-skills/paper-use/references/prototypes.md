# Prototypes for a mirrored product

A mirrored file shows what ships. A prototype shows what is proposed. Both live in one file, and they never mix, because every page has exactly one owner (L2).

## The model

- Code-owned pages show the product as of one release. Only a re-mirror from the running product writes them (`mirroring.md`, `code-to-design.md`).
- Design-owned pages hold proposals. Keep changes on the prototype's own layers and instances. Definitions and tokens are shared across pages. Never edit a shared definition or an existing token for a prototype.
- A proposal reaches a code-owned page by shipping in the code and coming back through a requested re-mirror.

The Index names each page's owner and the release the code-owned pages show. In a file with no shipped product, explore and consolidate in place (`iterate.md`).

## When a prototype page is worth it

- A change that spans several boards or flows, lives for more than one session, or goes to review → one page for the initiative, `NN · Proto — <Initiative>` (`naming.md`).
- A quick try at a few directions for one screen → the explorations page (`iterate.md`, Explore).
- A redesign of the token set itself — a new palette, a new type scale → a second file (L1, below).

No tool deletes a page, so create a prototype page only after a yes (L10).

## Lifecycle

1. Open. Follow Session start for any new-design brief. Post the structural plan with the source boards, new tokens or definitions and target page. Wait for approval (L10). For a new page, use `create_page({ fileId, name, icon: "blueprint" })`, place it with `arrange_pages` and add a divider for the first `Proto` page (`page-taxonomy.md`). Confirm the target with `get_basic_info({ fileId, pageId })`.
2. Fork. Use `duplicate_nodes` for each source board with `parentId` set to the prototype page's `rootNodeId`. Target the copies through `descendantIdMap`. Record the initiative, slug, page, source board, copy and source commit in the manifest.
3. Check reuse. Duplicating a board or sheet keeps its instances tied to their definitions. Read `get_jsx` for passed props, slots and override comments. Use `update_props` or fill slots with `write_jsx` on the copied instances (`components.md`). Keep overrides unless asked to change them. Replace slot contents only if this session created every layer removed (L9).
4. If a repeated change needs a different definition, check for an existing initiative version before creating one. Keep the production definition and source link intact. Follow [Extract or migrate](components.md#extract-or-migrate) on the copies only. Preserve props, supplied slots and overrides, verify the result, and update tracked ids. If L9 blocks a swap, keep the copy and show the alternative separately. In a file without components, use plain layers and `duplicate_nodes`. Record the source cells and offer conversion only for repeated blocks.
5. Design. Lay out evidence, numbered issues and notes with each redesign under the screen it changes (`review.md`). Explore, Tweak and Revise apply (`iterate.md`), as do names, grid and review checkpoints.
6. Hand off the prototype page (`design-to-code.md`). The ledger lists each board and the code it should become.

## Close

After the code ships, check each prototype board during the requested re-mirror.

1. Compare with the running UI (`review.md`). Inspect definitions, props, slots, overrides and any plain copies. Use `find_nodes({ fileId, nodeId, filters: [{ styleValue: "*-proto-<slug>-*" }] })` for prototype tokens on the board. Check the definitions for conditional uses too.
2. Promote only a match that can use the shipped definitions and tokens without losing overrides or replacing existing work. Map tokens by role, type and source. Use `update_props` on instances or `update_styles` on plain layers, then verify the result again. If the board differs, depends on an initiative-only definition or would require destructive replacement, build a fresh board from shipped code (`mirroring.md`).
3. Use `move_nodes` for approved moves onto the code-owned page and into the dated archive (L9). Recheck the grid (L8). Record each move in the ledger and the promoted board's id, dependencies and shipping commit in the manifest.
4. Retire. Get approval naming the remaining boards before moving them to the archive. Once the page is empty, tell the user it can be deleted in the app. If it was the last `Proto` page, remove its divider with `arrange_pages` after the page is gone.

## Prototype tokens

Tokens are file-wide and live. A prototype that edits `--color-primary` restyles every code-owned page at once, and the file then shows a product that does not exist.

- Add tokens for new roles. Only `--color-annotation-*`, for markers, captions and notes, goes without `proto-` (`naming.md`).
- Put `proto-` and the initiative's slug after the namespace, as in `--color-proto-checkout-accent` or `--spacing-proto-checkout-gutter`. Name the initiative in the `description`. Use `get_tokens({ fileId, namePattern: "*-proto-checkout-*" })` to list them.
- For a renamed role, alias the existing token with `var(--color-primary)` or the appropriate reference.
- At close, check file-wide with `find_nodes` and inspect archived boards, token aliases, instance props and component definitions, including conditional branches. Keep and report uncertain cases. Delete only verified unused initiative tokens with `set_tokens({ fileId, tokens: [{ name, delete: true }] })` after explicit approval naming the tokens (L10, C10).

## The token redesign file

When the initiative changes the token set itself, prototype tokens would double every token in the file. That is the one case for a second file (L1).

- Only after a yes that names the folder: no tool deletes a file. Then `create_file({ name: "<Project> — <Initiative>", cloneFileId, parentId })` with the main file's `parentId` from `list_resources`, so the clone sits in the same folder. When the main file has no `parentId` or is a `draft`, omit `parentId`: the clone then goes to the active team's top-level folder. A main file that `list_resources` gives without timestamps is not in the active team, and `create_file` puts its clone in the user's active team, not in the main file's team: say so in the ask. Then `open_file`, which moves the user's view to the new file; say so first. The clone starts identical, and there `set_tokens` edits freely.
- It is disposable. It is never merged back by hand: the redesign ships in the code, the main file is re-mirrored, tokens first, and the redesign file is archived with `archive_resources` after a yes that names it. No tool deletes a file, and `unarchive_resources` brings it back.
- Declare it in the main file's Index while it lives. Anything else with the project's name is still a fork (C1).

## Stale prototypes

On each re-mirror, compare changed sources with recorded forks. Plain copies can fall behind. Shared definitions and tokens can change a prototype immediately, and overrides can mask those changes. Recheck affected boards, report differences in the ledger and let the designer decide whether to fork again or accept the drift until handoff.

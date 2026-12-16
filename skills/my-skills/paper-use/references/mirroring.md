# Keeping the design and the codebase in sync

The mirror records one sheet per exported component and one board per reachable screen state and platform. In files with components, the sheets show instances of the definitions. Elsewhere they show plain layers. Record both kinds in the manifest.

## One rule above the rest

Only a requested mirror or re-mirror writes code-owned pages and the definitions they use. Base them on the running release. Keep proposals on a prototype page until they ship (`prototypes.md`). During review, record findings in the ledger or on design-owned pages. Preserve design-only work and flag conflicts before writing.

## Sync a linked component

Sync only on request, in the requested direction. A link records a source. It cannot establish that both sides still match. A component alone needs no board manifest.

1. Read the definition and full link with `get_jsx_component`. Verify the repo or installed package, implementation, export and usage in the target checkout (`design-to-code.md`). A moved file or changed version can still be the same component. Skip and report uncertain matches.
2. If the linked `commit` is a hexadecimal id for an available commit and `filePath` is a verified repo path, run `git diff "$commit" -- ":(top,literal)$filePath"` to include local edits. For packages, check the linked and installed versions. Compare the old implementation with both current versions, including defaults, states and styles. Without a baseline, compare code with Paper directly and flag differences of unknown origin.
3. Merge independent edits in the requested target. If changes conflict or the intended result is unclear, show the differing values and ask before overwriting either. Leave code that uses the component unchanged unless requested.
4. Into Paper, follow `components.md`, Check every use, then update the definition in place (L5, L9, L10). Into code, edit only the verified implementation and ask before changing shared code. Never edit an installed package. Ask how to use props, a theme or a wrapper instead.
5. Run the project's checks for code changes. Verify usage and affected instances against the running result. Only once both sides agree, refresh the complete link (`design-to-code.md`, The link back). Report merged changes, unresolved differences and any links left out of date.

## The manifest

Keep `design/paper-manifest.md` next to the code unless the project keeps design docs elsewhere. Link it from the Index. Give each mirrored board and each prototype fork a row.

```markdown
# Paper manifest — <Project>

File: <Paper file URL> · Release shown: <tag or commit>

## Mirrored nodes

| Source                   | State | Platform | Page                | Node name             | Node id | Canonical        | Commit |
| ------------------------ | ----- | -------- | ------------------- | --------------------- | ------- | ---------------- | ------ |
| src/screens/Checkout.tsx | empty | web      | 10 · Web — Checkout | 03 · Checkout — empty |         | Button · primary |        |

## Prototype forks

| Initiative | Slug | Page | Source board | Copy node | Source commit |
| ---------- | ---- | ---- | ------------ | --------- | ------------- |
```

`Source` lists the files that shape the board, including layout and strings. A component's row points at its sheet. In `Canonical`, record the definitions the board uses by component id and the source sheet cells of any plain copies. Separate entries with commas. Keep ids in the manifest and use names in the ledger and reports.

- A source change since the row's commit makes that row a candidate for review. A changed definition, token or runtime state can affect other rows too.
- A row with no node id is unmirrored work.
- Report a board on a code-owned page that has no row.
- Version and review the manifest in the same change as the code it tracks.

## Drift detection

Check once per release by default, or per merged change if the team requests it and the call budget permits (L10). A drift check alone ends with findings.

1. Compare sources per row with `git diff --name-only <row Commit>..HEAD -- <row Source>`. Include shared sources since the oldest mirrored commit.
2. For changed theme files, use token descriptions to map `code: <path>#<name>` and compare `get_tokens({ fileId, format: "css" })` with the theme. List affected boards, including prototypes.
3. For a changed component, compare the export, usage and Paper definition as above. Follow `components.md`, Check every use, including parents and overrides. For plain copies, use the manifest's source cells.
4. Check affected screens and sheets. Data, flags, strings and global CSS can change a screen without a source edit. Use `find_nodes({ fileId, textValue: "<old copy>" })` for stale text. Compare each route with its board at the same viewport and scale, side by side (`review.md`) or with `export` on the board's page and `compare -metric AE -fuzz 5% board.png route.png diff.png` (ImageMagick). Start with a differing pixel fraction above 0.005 as a candidate. Tune the tolerance and threshold per project in the manifest header.
5. List prototype forks affected since their source commit, including those that share tokens or definitions (`prototypes.md`). Report skipped pages.

## Re-mirror on request

1. Confirm the structural plan, including shared changes, moves and any new pages (L10). Resolve conflicts before writing.
2. Update changed tokens with `set_tokens` and create missing tokens with their `code:` descriptions. Check each result. Follow Sync a linked component above for linked changes and `components.md`, Check every use, for all definition edits. Preserve element `$id` values, list keys and overrides. Recheck affected instances and prototypes. Plain copies do not follow their source. Check each one and fix only code-owned copies in scope.
3. For remaining differences, build a dated candidate on the explorations page from the running UI. Compare screenshots and inspect structure, props, slots and overrides. Never regenerate over existing work or replace layers or slot contents from another session (L9).
4. If the original still matches, advance its commit and remove the temporary board only if this session made all its layers. Record unintended differences as findings. For an intended change, use `move_nodes` for approved moves to the code-owned page and the dated archive. Keep the original until the candidate passes. Moves keep ids, so use the promoted board's id and check its placement (L8).
5. Update only verified manifest rows, including dependencies and commits. Copy `Release shown` to the Index when the release is verified. List outstanding differences, affected prototypes and skipped pages.

## The three phases

### 1 · Mirror

Follow `code-to-design.md` from tokens and fonts through sheets and screens. Finish when the manifest is complete and every row has passed a screenshot check.

### 2 · Review

This is the payoff, and it is the part that cannot be done in an editor. The deliverable is a review band per flow on a prototype page: the production boards exported as evidence, numbered issues, notes, and redesigns under each screen (`review.md`). Look for what only shows up in aggregate:

- The same concept rendered four ways — four empty states, six button heights, three date formats.
- Spacing that is consistent inside a screen and inconsistent across the flow.
- A step whose purpose disappears once you see the step before it.
- States that exist in the code and are unreachable in the product, and states the product needs that the code has no node for.
- Contrast, tap-target size and focus visibility, judged against the real palette rather than a swatch.
- Copy read as a sequence rather than as a string table.

No tool creates a comment thread or posts a reply. Nothing in this phase edits a mirrored node, and nothing in this phase touches the code.

### 3 · Converge

Every accepted finding lands in both sides, in this order, one finding at a time:

1. Decide whether the fix belongs in a token, a shared component or one screen. Ask before changing shared implementations.
2. Change the code. Run the project's own checks on the files you changed.
3. On the requested re-mirror, update the affected boards or promote a matching prototype (`prototypes.md`, Close). Verify instances and check plain copies separately.
4. Verify the new node against the proposal, and against the running UI.
5. Update the manifest and retire the proposal. Resolve an assigned thread with `set_comment_thread_status` only once its feedback is fully addressed.

A fix that lands in the design alone has not been made. A fix that lands in code alone has broken the mirror until step 3.

## What breaks a mirror, in order of how often

- A hand edit to a mirrored node, made in good faith, five minutes before a review.
- Authoring before the tokens exist, so every value is a literal and no token change ever reaches it.
- A state produced from data nobody can reproduce, so it can never be re-authored.
- An instance flattened into plain layers, or a plain copy whose source was never recorded.
- A manifest that stopped being updated, after which every question about drift becomes an opinion.
- Authoring from the source file instead of the rendered UI, which produces a design of what someone meant to ship.

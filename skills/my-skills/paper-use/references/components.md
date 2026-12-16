# Components and instances

Read the relevant topics with `get_guide` before each kind of work. Paper lists definitions in the [Components tab](https://paper.design/docs/components). Click or drag one to place an instance. The `02 · Components` page holds examples. Editing an example changes only that instance.

## Use an instance

Load `components/using` before editing a design that has components or placing, changing or removing instances. In a file with none, build plain layers, use `duplicate_nodes` for copies and offer to convert repeated blocks. Only introduce components there on request (L5).

1. Find the definition in `get_basic_info.components`. Read its code and props with `get_jsx_component({ fileId, componentId })`. On a placed instance, `get_node_info` lists declared props and `get_jsx` shows what it passes.
2. Place an instance with `write_jsx`. Import by the returned id and pass the declared props and slots. Here is the `jsx` for a component with a size prop and a children slot.

   ```tsx
   import Button from "paper:components/<componentId>";

   <Button size="sm">
     <span layer-name="Button label">Download</span>
   </Button>;
   ```

3. For one instance, use `update_props` with its node id in `updates[].nodeIds`. Set values in `props` or restore defaults by name in `resetProps`. Check each result. An invalid prop skips that node's update.
4. Put content in a slot with `write_jsx`, targeting the instance with `targetNodeId` and the declared `slot` name. Use `insert-children` to append. A slot replacement keeps the instance but removes the old slot content (L9). Edit supplied text in place with `set_text_content`.

In Paper, edit values in the Props panel. Slots stay in layout order and appear undimmed in the layer tree. To clear supplied content and restore the placeholder, right-click the slot container and choose `Reset slots`. This removes content (L9). The MCP has no dedicated slot reset. `resetProps` restores prop defaults and `Reset instance` clears overrides.

## Preserve overrides

- A direct style or text edit on a layer the component renders overrides the definition and props on that instance. `delete_nodes` hides such a layer and lists it in `hiddenNodeIds`. Use overrides only for deliberate one-offs. Check `[override]` in `get_tree_summary` and `overriddenLayerIds` after `update_props`. Report a blocking override and keep it unless the user asks to change it.
- To clear one style, restore the value the component renders. `reset_overrides({ fileId, nodeIds })` clears all overrides on each target and its subtree, including sizes and nested prop overrides. Check every affected override first. If a reset would also clear unrelated work, leave it in place and report the conflict. A placed instance keeps its own props and supplied slot content.
- Keep the instance in place. Replacing it loses its id and overrides. Neither override comments from `get_jsx` nor expanded layers restore them.
- For an independent frame, right-click the instance in Paper and choose `Detach instance`. It keeps its layers and styles and stops receiving updates. The MCP has no detach tool. Never simulate detaching by writing expanded JSX back.

## Push overrides to the main component

Only on request, compare the instance's `get_jsx` override comments and rendered values with `get_jsx_component`. Separate the requested changes from props, slot content and unrelated edits. Follow the shared definition checks below and L5. Edit only the corresponding elements in the definition. Keep local overrides and leave linked code alone.

Check an instance without that override to see the new default. If needed, use a temporary instance with the same props and slots, then remove it (L9). Check that instances with their own value still show it. The source instance alone can hide a failed change.

## Write or change a definition

Load `components/creating` before writing or syncing a definition. In a file using components, reuse and extend what exists, and make new repeated parts and imported code components into definitions. A prototype must isolate any change to a shared definition (`prototypes.md`).

1. Check uses before editing. Search file-wide with `find_nodes({ fileId, componentId })`. `instanceCount` includes nested instances. `total` also counts definition nodes. If results are capped, narrow by `pageId` or `nodeId` using `byArtboard` and the page trees. Reconcile distinct matches with `total`. If coverage is incomplete, report the gap and leave the definition unchanged. Inspect parent code for `renderedBy` matches and for a component that returns the searched component as its root. Check imports and conditional branches that may have no visible match.
2. Write dependencies first. Pass one module exporting one pure function component to `write_jsx_component`. Return one root, use inline styles, and import only Paper components or shaders. Destructure optional props with inline types. Give new settings defaults that preserve existing instances. Use enums or booleans for variants and JSX slots with editable defaults for main content. Model state with props. Hooks and event handlers do not run.
3. For a new definition, omit `componentId` and place instances with `createdComponents[0].id`. The write adds nothing to the canvas. For an update, edit the code from `get_jsx_component` with the same `componentId`. Keep each element's `$id` and stable list keys so overrides stay attached. Let Paper assign new ids. If a write drops an override unexpectedly, restore the original element and its `$id`.
4. Review the affected uses the write reports and screenshot affected boards. For each imported pattern, place a temporary instance without props, check its defaults against the running product, then test a resize or prop edit. Compare default and supplied slot content, including inherited text and icon colours. Remove the temporary instance you made (L9).

## Extract or migrate

- Load `components/extracting` before converting hand-built layers. Read the selected frames with `get_jsx`. For [several states of the same control](https://paper.design/blog/components), combine them into one definition. Expose values such as label and variant as props and arbitrary content such as a leading icon as a slot. Keep the original appearance as the default.
- Search across pages for copies by text or style and compare them before writing. Reuse a matching definition. Replace one eligible copy, compare screenshots, then convert the rest in scope and repeat the search. Leave earlier work in place (L9) and report it. If no copy is eligible, verify against a temporary instance and remove it (L9). For in-place conversion in Paper, right-click the frame and choose `Create component` (`⌥⌘K`).
- Load `components/breaking-changes` before renaming, removing or retyping props, or replacing, merging or splitting components. Check every use as above. Add the new API alongside the old with compatible defaults. Migrate prop values on placed instances with `update_props` and nested uses in their parent definitions. Check rendering at each stage.
- To switch a placed instance to another definition, `write_jsx` in `replace` mode creates a new id and loses all overrides. Read props, slots and overrides with `get_jsx` first. Swap only when L9 allows it and you can preserve every intended customization. Restore them, verify the board and update tracked ids. Report any uses left behind. Retire the old API only once nothing uses it, including conditional code. Report unused definitions left in the file.

## Link to code

For a request to import just the components, use the project's tokens, exports and rendered examples (`code-to-design.md`). Follow the definition steps above, even for the first requested component in a plain file. Place only the requested examples after verification. Skip a full mirror and its page setup.

Verify the export and a call site or story against the design, including states, styles and context. Check parent and child separately. Use `set_component_link` only for a compatible reusable export. Leave visual references unlinked and report their sources. Read the full link with `get_jsx_component` before updating it. Each write replaces the whole link. Keep applicable fields and use `null` only to unlink. Record the real `exportName` at the import path, even though Paper uses default imports for both named and default exports.

A design request changes Paper alone. Report linked definitions that diverge. Sync only on request. Recheck the link in the target checkout, skipping matches you cannot verify. Merge changes from both sides. Ask before modifying shared code. Leave installed packages untouched. Verify usage before refreshing the whole link. Omit `commit` for uncommitted changes. See `mirroring.md` and `design-to-code.md`.

## One sheet per component

- The components page holds one artboard per component, `NN · <Component> — sheet`. Show the default and representative instances that cover distinct states, layout changes and edge cases. Set variants and states through props or slots. A definition can support combinations the sheet omits.
- For plain layers, or when the project or request calls for full coverage, show each supported combination in a matrix with one row per variant and size and one column per state. Plain copies do not follow later edits.
- Row and column labels and the spec strip are annotation, in `--color-annotation-*` (`naming.md`), not product.

## Cell names carry the code identity

- `<Component> · <value> · <value> · <state>`: the component's name exactly as the code writes it, then its prop values in the order its type or prop definition lists them — alphabetical when that order is unclear — then the state. Defaults are left out, `default` included. The state word always comes last and comes from the state columns below; a prop value never uses a state word. A boolean prop appears by its name. `Button · primary`, `Button · primary · lg · hover`, `IconButton · ghost · pressed`, `TextField · error`. Under 50 characters (L4).
- Read cell names from `get_tree_summary`. Confirm identity and props from the instance before using them in code (`design-to-code.md`).

## Interaction states and specs

- Order the supported states shown on the sheet as `default`, `hover`, `pressed`, `focus-visible`, `disabled`, `loading` and `error`. Draw the focus ring with `outline` and `outlineOffset`.
- A spec strip under the examples, in annotation text, read from the code:
  - Motion — property, duration and easing, from the code's transitions or motion tokens: for example `background-color · 150ms · ease-out · motion.fast`, where the last part is the code's own token name. Paper has no duration token type, so the code's token name goes in the text.
  - Accessibility — role, where the accessible name comes from, keyboard behaviour, minimum target size: `button · label text · Enter and Space · 44×44`.
- A screen's own behaviour — focus order, a transition between two states — goes on a spec board in the review pattern (`review.md`): the board exported as a frozen image, numbered markers for the focus order, one line per marker.

# Components and instances

Use the [Paper Components tab](https://paper.design/docs/components) to browse definitions. A sheet shows examples. Placing an instance, editing its definition and updating linked code are three separate operations. Follow the request through the relevant sections below. For a complete example with two instances, see [Delivery notice](component-example.md).

## Choose the target

Load `components/using` with `get_guide` before editing a file with components or placing an instance. Start with the smallest scope that satisfies the request. “Change this card” affects the selected card. “Change the Card default” affects its definition. If the intended scope is unclear and other screens would change, ask before a shared edit.

1. Look up the definition in `get_basic_info.components`, including definitions with no placements. Match the source link, purpose and props. If two names match, inspect both before choosing.
2. Follow the selection or comment pin with `get_node_info({ fileId, nodeIds })`. Walk `parentId` to the enclosing instance when the selection is an inner layer. A `codeComponent` node previews a definition. An `instanceOf` node uses one. Both show the declared props. Never use a preview as the destination for a screen's content.
3. Read the instance with `get_jsx({ fileId, nodeId })` to see the passed props, supplied slots and override comments. Read the definition with `get_jsx_component({ fileId, componentId })` for defaults and code. Compare with `expandInstances: true` on the node to locate the rendered layer. Use expanded JSX for inspection only. Writing either form back loses overrides.
4. Identify who supplies the value. For example, a button label can be a text prop, a layer in a supplied slot or text drawn by a parent. Check the actual JSX before changing it. A `renderedBy` match points to the parent rendering that use. Follow the parent's inputs first.

If the connected server lacks a required component tool, report the missing operation and preserve the instances. Do not substitute a flattened copy.

## Place or change one instance

- Place with `write_jsx` in `insert-children` mode on the intended container. Use a single default import per component from `paper:components/<componentId>`. Omit values that should track the default. Reuse an existing placement when resuming interrupted work.
- Set a value with `update_props({ fileId, updates: [{ nodeIds: [instanceId], props: { size: "sm" } }] })`. Use the actual type and current enum options. To inherit again, use `resetProps: ["size"]` in that update instead of sending the current default or `null`. For a component-valued prop, use an imported identifier in JSX or `{ "$component": "<componentId>" }` as the value in `update_props`.
- Edit text supplied in a slot in place with `set_text_content` after reading its inline formatting. For new slot content, call `write_jsx` with the instance as `targetNodeId` and the declared name as `slot`. Wrap text in an element. Children go between the tags and named slots take JSX props. `insert-children` appends. Check what is already there first. `replace` keeps the instance but removes the slot's contents, subject to L9.
- For a nested child produced by code, change the exposed parent setting. When a reusable setting is missing, propose a compatible prop or slot on the parent. Only change the shared definition within scope. Use a direct override for an intentional one-off.
- For a batch, group only instances with compatible props. Each update applies its sets and resets together per node. An invalid value skips that node and later updates run in order. Check each result, reread failures and retry only missing changes.

## Preserve overrides

Direct edits to rendered styles, text or size can mask prop and definition changes. `delete_nodes` on a rendered layer hides it on that instance and returns `hiddenNodeIds`. Check `[override]` in the tree, the JSX comments and `overriddenLayerIds` after a prop change. Compare the requested field with the rendered result. If an existing override blocks it, report which one and preserve it unless the request covers it.

- To clear one style, restore the value the component renders for those props. Verify the tool marked it cleared.
- For an authorized reset, choose the smallest layer whose entire subtree may be reset. `reset_overrides({ fileId, nodeIds })` restores text, styles, sizes, names of inner layers, visibility and nested prop overrides. A placed instance keeps its own props, slot content, position and name. If a text reset would also undo an unrelated style, leave both and report the conflict.
- In Paper, edit values in Props. Supplied slots appear undimmed in the layer tree. `Reset instance` clears overrides. `Reset slots` clears supplied content and restores the placeholder. Check L9 first. `Detach instance` makes an independent frame that keeps today's layers and styles. The MCP has no dedicated detach or slot-reset tool.

## Check every use

Before a shared edit, load `components/creating`. For an audit, perform only these reads.

1. Run `find_nodes({ fileId, componentId })` without a page or other filters. Separate previews from placements in `matched`. `instanceCount` includes nested instances. `total` also counts definition nodes. For capped results use `byArtboard`, then search each page or subtree with `pageId` or `nodeId`. Reconcile distinct node ids with `total`, including matches outside boards.
2. Trace parents. If PrimaryButton returns Button as its root, the Button search can match the PrimaryButton node even without `renderedBy`. Read PrimaryButton's code to see what it passes. Check other definitions for imports, component props and conditional branches that currently render nothing. Follow parents to the affected boards, visiting each definition once.
3. Record the pages, owners, passed values, supplied slots and overrides at risk. Capture affected boards before the change. If coverage is incomplete, report what remains unknown and defer the shared write. Only a requested re-mirror may change a definition used on code-owned pages. See [prototypes](prototypes.md) for isolated changes.

## Write or change a definition

Load `components/creating`. In a file with components, reuse matching definitions, extend them compatibly and create definitions for new repeated pieces. In a plain file, keep building with layers until the user requests components.

1. Write dependencies first. Supply `write_jsx_component` one JSX module exporting one pure function component. Return one direct root element on every path. Use inline styles and only default imports from Paper components or shaders. Local helpers render inline. Use an imported definition when a child must stay an instance. Model state with props. Hooks, events, browser APIs, external packages and stylesheets cannot drive the preview.
2. Destructure optional props in the first parameter with inline types, in the order designers should see controls. Give value and component props defaults, except `style`. New defaults must preserve existing instances. Make the no-prop preview recognizable with realistic main content. Preserve intentional empty states and leave optional extras empty.
3. For a new definition omit `componentId`. Save `createdComponents[0].id` and use it to place instances separately. If the result is uncertain, refresh the file's definitions and compare code before retrying. A definition stays in the file even after its last use disappears.
4. For an update, [check every use](#check-every-use). Edit fresh `get_jsx_component` source with the same `componentId`. Keep each existing element's `$id` and stable list keys. Paper assigns new ids. Never invent or copy them onto new elements. Keep shared elements across variants and change their styles or layout. Reordering bare text within a parent can move text overrides.
5. Read the write result. If an override lost its `$id`, restore the original element with that id and recheck before proceeding. The write counts direct placements, so its count can differ from the rendered search. Recheck changed and unchanged variants, overrides and affected boards. For imports, test a fresh instance and one edit or resize per pattern. Compare default and supplied content, including font and SVG colour inheritance. Remove only temporary instances you made.

### Choose controls

- Use strings for text, booleans for switches and literal unions for finite options. Keep variants with shared anatomy in one definition. Split distinct purposes. Put JSDoc directly above the typed prop, one tag per line. Use `@control color` for colour strings or colour lists and `@control image` for image URLs. Pass token colours through unchanged. Component colour props reject `currentColor` and `inherit`. Use HTTPS or data URLs for images in components, props and slots.
- Use `@label`, `@option` or `@placeholder` when a control needs explanation. Numeric `@min`, `@max`, `@step` and `@unit` guide the panel. Enforce required bounds in the component. Other JSON data can lack a panel control.
- Use `JSX.Element` for a slot, `JSX.Element[]` for items designers should edit or reorder independently and `Paper.Component` for a replaceable component type with an imported default. Supply item instances when placing the group so each has its own Props controls. Pass selection explicitly to supplied items. For a list rendered by the parent, derive selection and keys from stable item values.

## Push overrides to the main component

On request, isolate the requested differences from slot content, prop values and unrelated overrides. [Check every use](#check-every-use). Edit only the corresponding elements in the definition. Preserve local overrides and existing variants. A user asking for one example's padding everywhere has not asked to copy its label, width or colour too.

Verify an instance without that override and one with its own value. The original can look right even if the change failed. If needed, use a temporary instance with matching props and slots. Report what now applies across pages and what remains local. A design edit leaves linked code unchanged.

## Extract or migrate

- Load `components/extracting` before converting hand-built layers. Search across pages by common text and style, then compare several copies using `get_jsx` and screenshots. Separate constants from variable content, layout and states. Reuse an existing definition or combine [related states](https://paper.design/blog/components) into one with props and slots.
- Convert one eligible copy, compare it in context and then migrate the rest in scope. Repeat the original search and check instance ancestry. L9 protects earlier layers. When none can be replaced, test a temporary placement, keep the originals and report the remaining copies. For in-place conversion in Paper, select the frame and use `Create component` (`⌥⌘K`).
- Load `components/breaking-changes` before a rename, removal, type change, split, merge or swap. Check every use. Add the new API alongside the old. For example, default `appearance` to `kind`. Move explicit values to `appearance` and reset `kind` in the same update. Migrate nested calls in parent code. Verify after each step. Remove the old API only after checking imports, hidden branches and remaining uses, keeping the original fallback for omitted values.
- Swapping a placed instance with `write_jsx` in `replace` mode gives it a new id and loses overrides. Proceed only when L9 permits it and all customizations can be preserved. Capture props, slots, overrides and position first. Restore them, compare the result and update tracked ids. Report skipped uses and retired definitions.

## Link to code

For code imports, follow [Import components](code-to-design.md#import-components). For a verified export use [The link back](design-to-code.md#the-link-back). A source link records identity. Only a requested [sync](mirroring.md#sync-a-linked-component) transfers changes. Report divergence after a design edit.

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

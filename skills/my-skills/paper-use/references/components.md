# Guides

Load the topic first: `components/using` to place or edit instances, `components/creating` to write or import a definition, `components/extracting` to convert layers, `components/breaking-changes` to rename, remove, swap or merge, and `components/shaders` for shaders.
The rules below add to those guides.

# Choose the target

"Change this card" means the selected instance. "Change the Card default" means the definition.
From an inner layer, walk `parentId` up to the instance. `instanceOf` marks a placement and `codeComponent` a preview of the definition. Never put screen content in a preview.
Trace what supplies the value: a prop, a supplied slot or a parent (`renderedBy`). Edit there. A direct edit of a rendered layer becomes an override.
If a component tool is missing, report it. Never substitute a flattened copy.

# Change one instance

To follow the default again, use `resetProps`, not the default value or `null`.
In `update_props`, pass a component as `{ "$component": "<componentId>" }`.
`insert-children` appends to a slot and `replace` clears it, so read the slot first. L9 applies.
`update_props` skips a node with an invalid value. Read each result and retry only the failures.
If an override masks the change (`overriddenLayerIds`, `[override]`), report it and keep it, unless the request covers it.
`reset_overrides` restores text, styles, sizes, names, visibility and nested props of the whole subtree. Pick the smallest layer. If it would undo something unrelated, leave it and report.

# Check every use

Run `find_nodes` with only `fileId` and `componentId`. `total` also counts previews. If capped, repeat by page or board.
Read the definitions that import it, including conditional branches that render nothing now, and follow them to the boards.
Note the pages, owners, slots and overrides at risk, and take screenshots before the change.
If coverage is incomplete, report it and do not make the shared write.
Only a requested re-mirror changes a definition that code-owned pages use.

# Change a definition

Edit fresh source from `get_jsx_component` with the same `componentId`. Keep each `$id` and list key. Never write a new `$id`, but give each new list item a stable `key`.
New defaults must leave existing instances unchanged. Reordering bare text moves text overrides.
If the result lists a dropped `$id`, restore that element before you go on.
After an uncertain result, read the definitions before you retry, so you make no duplicate.
Check a changed instance, an unchanged one and one with overrides.
To push an override to the definition, move only the requested difference. Leave the label, width and other local edits.

# Convert or swap

Convert one copy, compare it, then do the rest in scope. If L9 protects a copy, keep it and report it. The user can convert a frame in the app with `Create component` (`⌥⌘K`).
A swap with `replace` gives a new id and loses overrides. Do it only if L9 allows it and you can restore the props, slots, overrides and position. Update the ids in the manifest.

# Sheets

Show the default and the instances that cover distinct states and edge cases. For plain layers, show the full matrix, one row per variant and size and one column per state.
Order the states `default`, `hover`, `pressed`, `focus-visible`, `disabled`, `loading`, `error`.
Under the examples, note motion (property, duration, easing and code token) and accessibility (role, name source, keys and target size) as annotation.

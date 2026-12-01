# Design system

How to build components, variables, styles and libraries the way Figma and mature design system teams do. `figma-generate-library` owns the mechanics of each write; this file owns the decisions. A file's own conventions overrule it, as Scope in the skill says.

## Where the system lives

- A new product starts with local variables and a `Local components` page in the product file.
- Move the system to a library file, `<Product> - Design system`, when a second product needs it or the user asks. Figma advises its own team for a shared design system.
- Add to a library only what exists, or will exist, in code, so that Figma and code stay in step.

## Components

1. Make a component early, even in a wireframe, for each element that repeats. Build small parts first, and nest them.
2. Put the shared structure in a base component whose name starts with `_`, so that it does not publish, and build the public variants from it.
3. Pick the property type by what changes:
   - Variant: a state, a size or a type (`state=hover`, `size=small`).
   - Boolean: a layer that shows or hides, such as an icon. Use one in place of a hidden layer in some variants.
   - Instance swap, with preferred instances: an icon or a nested part. Never one variant per icon.
   - Text: a label or a value.
   - Slot: free content in a shell, such as a modal, card or tab panel. Slots are new: check with a read that `use_figma` made the slot, and fall back to instance swap when it did not.
4. Never use variants for colour, theme or brand: that is a variable mode, because variants for it multiply.
5. Name properties and values as the code does, in `prop=value` form, with names agreed with engineering. Give text layers the same name across related components, so that overrides survive a swap.
6. Write a description on the component set and on each variant: what it is for, when not to use it, its status (`draft`, `ready`, `deprecated`), and a link to its code or docs.

## Variables

1. Primitive collection: the raw scales (colour ramps, spacing, radii, sizes). Hide it from publishing, and give it an empty scope, so that designers do not pick a raw value.
2. Semantic collection: aliases of the primitives by role (`color/surface`, `color/text/primary`, `space/md`, `radius/control`). Scope each one to where it applies: a colour to fill, stroke or text; a number to gap, radius or width.
3. Modes on the semantic collection: Light and Dark when both are in scope, and density or brand only when the product needs them, within the plan's mode limit (`references/mcp-facts.md`, Plan gates). Several brands use extended collections where the plan has them.
4. Code syntax on each semantic variable, for each platform in scope (web, iOS, Android), with the names from the codebase or agreed with engineering.
5. Group names with `/`. A semantic variable aliases a primitive. A component variable, when the system has that tier, aliases a semantic one.

## Styles

- Use a style for a composite value: a text style (family, size, weight, line height, no colour), an effect style or a layout grid.
- Use a variable for a single value. Bind the parts of a text style to variables where the file has them.
- One level of `/` in a style name, such as `Body/Medium`, with names agreed with engineering, because Dev Mode shows them.

## Libraries

- A library publishes only from its main file, by a person. After a change, ask the user to publish with a description of what changed and why.
- A change to a library goes where R8 says.
- Library analytics, where the plan has them (Plan gates), show which components are used and detached. Read them with the user before you change or remove a component.

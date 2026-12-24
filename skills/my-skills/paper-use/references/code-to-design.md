# Import components

For components alone, make no manifest, sheet or screen unless asked.
Load `components/creating`. Match existing definitions by source and API, and reuse them. Skip and report an unclear match.
For a linked definition that differs, follow `mirroring.md`.
Write tokens first, then dependencies, then parents. Check each pattern on a temporary instance and remove only that.
Link each verified export as in `design-to-code.md`.

# Mirror a product

List components from exports or stories, and screens from the router, before any Paper call.
Start the manifest (`mirroring.md`) with one row per component sheet and per reachable screen state and platform.
Plan pages by `naming.md` and post the calls per batch (L10).
Let one agent build tokens, foundations and sheets first. Then run one agent per flow page. Each owns one `pageId` and its rows, and reports missing tokens or components to the first instead of adding them.
Read `artboards[]` before you create one. After an interrupted write, match the board by page, name, state and platform and record its id. Stop if the match is unclear.
Build the richest state first and derive the others with `duplicate_nodes`.
Mirror only states you can reproduce, with real or seeded data.
Mirror the default theme first, and a second theme only for boards it changes.
A row is done with a node id, its dependencies and a screenshot check. When all are done, write `Release shown` in the manifest and copy it to the Index.

# Read the source

Take web values from the rendered page at the board's viewport with computed styles, per section, including `::before`, `::after`, inline SVG and CSS variables. Never take them from a screenshot.
For native apps, take values from the theme code and frames from `adb shell uiautomator dump` (pixels, so divide by the density) or the Xcode view debugger.
Computed sizes hide intent. Read fill, hug, fixed, `min-width` and `max-width` from the code's CSS.
Match a computed value to its CSS variable, then to the token whose description names it. A value the code hardcodes stays literal and is a finding for the code.

# Translate

Turn `margin` into the parent's `gap` or padding, and `grid` or `table` into flex rows with fixed-width cells or `flex: 1`.
Turn inline containers into flex. Keep mixed text styles in one text node with spans.
Turn pseudo-elements into real layers, and inline the paths of an SVG sprite.
Put `fixed` or `sticky` parts last in a flex column, after a content area with `flex: 1`. Cut a scroll area with `overflow: clip` and show the scrolled state on another board.
Turn a `normal` or unitless `line-height` into px.
Check SVG `currentColor`, above all in slots, and set `fill` or `stroke` to a token if it fails.

# Verify

Compare each board with its route at the same viewport and scale, and `get_tokens` with the theme. Report differences before you decide which side is wrong.
For an image diff, use `export` with the `pageId` and `compare -metric AE board.png route.png diff.png`.

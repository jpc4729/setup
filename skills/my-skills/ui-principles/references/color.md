# Color

Law 11 owns where color comes from and Law 9 what earns it. This sheet carries the values: category hues, status, chips, the neutral ramp, contrast, links, chart series and dark surfaces. Color is a data channel with a capacity.

## Category hues

Use a consistent hue when people follow a category across views. Stop adding colors when categories become hard to distinguish. Keep a label or another visible cue. Try this six-color example on white and measure it against the actual plot or surface.

- Blue — `oklch(0.546 0.245 263)` — `#2563eb`
- Purple — `oklch(0.541 0.281 293)` — `#7c3aed`
- Green — `oklch(0.627 0.194 149)` — `#16a34a`
- Red — `oklch(0.577 0.245 27)` — `#dc2626`
- Amber — `oklch(0.666 0.179 58)` — `#d97706`
- Pink — `oklch(0.592 0.249 1)` — `#db2777`

Reuse the same mapping in the sidebar, filters and chart. Keep semantic status colors distinct from decoration. Compare the smallest marks at their rendered size. Check that each series can be identified in grayscale and without hovering.

## Status

Start with the product's status vocabulary. A common mapping follows.

- Success, closed, healthy — green `#16a34a`
- Error, failed, overdue — red `#dc2626`
- Warning, stale, at threshold — amber `#d97706`
- Information, in progress, new — blue `#2563eb`
- Neutral, draft, idle — the ramp, no hue
- Emphasis, beta, special — purple `#7c3aed`

Neutral is a status. Draft, idle and unchanged sit on the ramp with no accent at all, which is Law 9's silent default arriving as color. A status hue on a routine state burns the one signal that says something changed.

Green and red carry a direction, so a metric that falls where falling is good takes the meaning and not the arithmetic: cost down is green. The direction is cultural too. Chinese markets, among others, read a gain in red, so gain and loss are locale tokens, never fixed hues.

A status hue means one thing everywhere. The danger hue on an action that destroys nothing spends the warning a real destructive action needs.

## Chips

A chip is three parts in one hue plus a fourth decision. Tint background, saturated text, an icon matching the text, and a border only where the chip sits on a tinted surface that swallows its own tint.

- Background — the hue near L `0.94`, chroma `0.03` to `0.06`: `#dbeafe` blue, `#dcfce7` green, `#fee2e2` red, `#ede9fe` purple, `#fce7f3` pink, `#fef3c7` amber.
- Text and icon — the same hue near L `0.52`: `#1d4ed8`, `#15803d`, `#b91c1c`, `#6d28d9`, `#be185d`, `#b45309`.
- Measure each text and tint pair after applying the theme, including opacity and selected or hovered fills. An OKLCH lightness gap does not establish a contrast ratio.
- Border — none on a white or ramp-0 surface, where the tint is the whole boundary. On a tinted or photographic surface, the text color at 15% alpha, drawn with `material.md`'s hairline recipe.

The icon takes the chip's text color, since Law 14 gives peers in one context one color logic. A chip with a gray glyph and colored text reads as two decisions.

Chip height sits at 20px to 24px with 6px to 8px of inline padding, and the label runs one step below body size at a raised weight. On a chip, uppercase suits a short tag of four characters or fewer, and a word stays sentence case. Section labels follow `typography.md`.

When the boundary helps but hue adds little, try a neutral chip with ramp-2 background and ramp-9 text. For repeated values in a labelled column, compare plain text first.

## Neutrals

A neutral ramp can share a slight tint with the accent at chroma `0.004` to `0.010` or stay gray at `0`. This example uses eleven steps.

`0.99` `0.97` `0.94` `0.90` `0.83` `0.71` `0.58` `0.47` `0.37` `0.27` `0.18`

Jobs, from step 0: page, sunken panel, hover fill, hairline and disabled fill, border, disabled text and decorative glyph, icon and control boundary, secondary text and placeholder, strong secondary, body text, heading.

Contrast against the page: body at step 9 holds about 14:1 and secondary at step 7 about 6.6:1. Step 6 holds about 4.2:1, which clears the 3:1 floor for an icon, large text at 18.66px bold or 24px regular, and a boundary a control depends on, but not 4.5:1 for a word. Step 5 falls to 2.5:1 and is decoration or disabled.

What stays on the ramp: every unchanged default, every unchecked box, every table rule, every secondary label, every disabled control, every decorative glyph and every icon that sits beside a label rather than carrying a status. A settings panel runs on the ramp, and the one blue toggle is the one setting that is on.

## Contrast

Measure the actual foreground against the background under it, including transparency, states and the least legible part of a gradient or photograph. Use the rendered colors before text antialiasing. Retest in each supported theme.

- [WCAG 2.2 AA text contrast](https://www.w3.org/TR/WCAG22/#contrast-minimum) requires 4.5:1 for normal text and 3:1 for large text, at least 18 pt regular or 14 pt bold. Check the exceptions for incidental content, inactive controls and logotypes.
- [Non-text contrast](https://www.w3.org/TR/WCAG22/#non-text-contrast) requires 3:1 against adjacent colors for visual information needed to identify controls, their states and meaningful graphics. Check exceptions for inactive controls, unmodified user-agent controls and essential presentations.
- If the project uses APCA, report it separately. It cannot establish WCAG 2.2 conformance.

## Links

An inline link is the accent hue at L `0.49` — `#1d4ed8` — and underlined. Underline offset `0.15em`, thickness `1px` at body size, `skip-ink: auto`.

Keep inline links underlined, with a visible keyboard focus indicator. A navigation group may already make links clear through its structure. Check the result without color. Consider visited styles where people need to retrace what they read.

## Chart series

For two periods, try a solid current line and a dashed comparison, with direct date labels. For paired bars, use consistent placement and label the values. Keep a table or equivalent available for exact values and nonvisual access.

Check every series needed to read the chart against adjacent colors. A comparison line has no exemption just because it represents an earlier period. If highlighting one series dims the rest, preserve enough contrast for the comparison and make the same data available by keyboard and touch.

## Dark surfaces

Hue inverts differently from surface. Lightness rises and chroma falls, because a saturated accent on a dark ground vibrates and a washed one disappears.

- Accent — L `0.55` becomes L `0.72`, chroma drops by about a third: `#2563eb` becomes `oklch(0.72 0.16 263)`.
- For a chip, try a tint near L `0.28` and text near L `0.82`. Measure the pair.
- For a link, try L `0.75` with the underline unchanged. Check normal and visited colors.
- For a chart, recheck the weakest comparison against the dark plot.
- Status — the same six meanings at the same six hue angles. Only lightness and chroma move.

The ramp flips its lightness order and keeps its tint, so the palette Law 11 sets holds in both themes. Surface lightness per elevation level sits in `material.md`, where one token resolves to two values and no component branches on theme.

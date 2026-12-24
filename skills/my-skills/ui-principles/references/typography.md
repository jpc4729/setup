# Scale

Use the product's scale first. A value that differs from this file is not a finding by itself.
Fallback as size, line height, weight: display `2.25rem` `1.1` `600`, title `1.5rem` `1.2` `600`, heading `1.125rem` `1.3` `600`, body `1rem` `1.5` `400`, caption `0.8125rem` `1.4` `400`.
One ratio rarely covers both ends. Try 1.125 for UI sizes and 1.333 to 1.5 above them, rounded to `0.0625rem`.
Set a heading apart from body by weight. Tell heading levels apart by size or space.
Fluid size is `clamp(min, intercept + slope * 1vw, max)`, with a `rem` intercept. From `1.5rem` at 320px to `2.25rem` at 960px it is `clamp(1.5rem, 1.125rem + 1.875vw, 2.25rem)`. Check it at 200% zoom, because a fluid rule can counteract zoom.
Use unitless line heights. Leave more space above a heading than below it, such as `1.5em` and `0.75em`.

# Measure

Start long prose near `65ch` and count rendered lines. Above 80 characters, narrow the text but leave tables, code and logs wide. Report a line under 80 only for a visible reading problem. Under 45 is normal on a phone.

# Floors

Start long-form body at 16px and interface text near 14px. Use 12 and 13px for short labels only. Never set an error, price or instruction the task depends on smaller than the interface text around it.
Start mobile text entry near `1rem`, and never scale the control down to fit.
SC 1.4.12, AA: lose no content at line height 1.5, paragraph spacing of 2 times the font size, `letter-spacing: 0.12em` and `word-spacing: 0.16em`. Fixed-height rows fail first.
Size in `rem`, and never set `html { font-size: 16px }`, which overrides the reader's setting.
Prefer real text to images of text, except for essential presentations such as logotypes. Use `user-select: none` only on drag or gesture surfaces.

# Details

Tighten tracking only if the font does not do it at large sizes: `-0.03em` to `-0.02em` from `3rem`, `-0.02em` to `-0.01em` from `1.5rem`. Keep body at `0`.
Keep uppercase to short labels, with `0.04em` to `0.08em` of tracking, through `text-transform` so the stored text keeps its case.
Keep weights 100 to 300 for display sizes.
Set `font-weight`, `font-stretch` and `font-optical-sizing`, not `font-variation-settings`, which does nothing in a fallback font. Keep it for axes with no property of their own, such as `FILL` and `GRAD`.
Use `font-variant-numeric`, never `font-feature-settings`, which resets every feature it does not repeat.
Use `tabular-nums` for values that change or are compared, and align them and their header to the end. Keep proportional figures in prose, phone numbers and IDs. Use `slashed-zero` in codes.
If precision varies, align the decimal separators and keep the significant digits.
Prefer `font-synthesis-weight` and `font-synthesis-style` to `font-synthesis: none`, which also removes small caps, superscript and subscript.
`text-box`, `text-wrap: balance`, `text-wrap: pretty` and `text-align: <string>` have uneven support, so the layout must work without them.
`hyphens: auto` needs a correct `lang`. `orphans` and `widows` do nothing in continuous flow.
Join a number to its unit with U+00A0, and use U+2212 for a negative number.
Set `lang`, set `dir` where direction changes, and isolate mixed-direction values with `<bdi>`.

# Icons beside text

Size an icon at `1em` to `1.25em` of its text, on the family's native 16, 20 or 24 grid.
In a 24-unit box, try stroke `1.5` beside weight 400, `2` beside 500 to 600 and `2.5` beside 700.

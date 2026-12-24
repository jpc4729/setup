# Contrast

Measure the rendered foreground on the background under it, in each theme and state, with transparency, at the least legible part of a gradient or photo, before text antialiasing.
WCAG 2.2 SC 1.4.3, AA: 4.5:1 for normal text and 3:1 for large text, at least 18pt (24px) regular or 14pt (18.66px) bold. Exceptions: incidental text, inactive controls and logotypes.
SC 1.4.6, AAA: 7:1 for normal text and 4.5:1 for large text.
SC 1.4.11, AA: 3:1 against adjacent colors for what identifies a control, its state or a meaningful graphic. Exceptions: inactive controls, unmodified browser controls and essential presentations.
Use WCAG 2.2 ratios for conformance. WCAG 3 is a draft with no chosen method, so report APCA separately. An OKLCH lightness gap proves no ratio.

# Hues

Use the product palette first, as semantic tokens. Give a status hue one meaning everywhere, and leave draft, idle and unchanged states neutral.
Never carry meaning by color alone. Test every category pair in a color blindness simulation and in grayscale. Where two merge, add a direct label, shape or pattern.
On white, blue `#2563eb` and purple `#7c3aed` merge in simulated red-green color blindness, and green `#16a34a` and red `#dc2626` nearly do. In grayscale, green and amber `#d97706` merge, and so do blue, red and pink `#db2777`. Blue, amber and pink stay further apart in the simulation but still need labels.
Before you add a sixth category, group the small ones or split the chart.
A fallback status map: green success, red error, amber warning, blue information, purple emphasis. On white, that green and amber are too light for normal text.
Color a metric by its meaning, so falling cost is green. Gain and loss are locale tokens, because Chinese markets, among others, read a gain in red.

# Chips and neutrals

For a chip, try a tint near OKLCH L `0.94`, chroma `0.03` to `0.06`, with text and icon of the same hue near L `0.52`. Add a border only on a tinted or photographic surface, in the text color at 15% alpha.
Tint and text pairs: blue `#dbeafe` `#1d4ed8`, green `#dcfce7` `#15803d`, red `#fee2e2` `#b91c1c`, purple `#ede9fe` `#6d28d9`, pink `#fce7f3` `#be185d`, amber `#fef3c7` `#b45309`. Green measures 4.6:1 and amber 4.5:1, so a darker hover tint can fail.
A fallback neutral ramp in OKLCH L, steps 0 to 10, at chroma 0 to `0.010`: `0.99` `0.97` `0.94` `0.90` `0.83` `0.71` `0.58` `0.47` `0.37` `0.27` `0.18`.
On step 0, body text at step 9 holds about 14:1 and secondary at step 7 about 6.6:1. Step 6 holds 4.2:1, for icons, large text and control boundaries only. Step 5 holds 2.5:1, for decoration and disabled only.

# Links and charts

Keep inline links underlined with a visible focus indicator: accent near L `0.49`, offset `0.15em`, thickness `1px`.
Check each series, earlier periods included, at 3:1 against the plot, unless its label and value are printed as readable text. Touching areas need a visible boundary or a direct label.
If a highlight dims the other series, keep them readable and give the same data by keyboard and touch.

# Dark

Support both themes where the product can and follow the system setting. Dark text on light read better for younger and older adults, so do not choose dark for ease of reading.
Keep each hue and its meaning, raise lightness, cut chroma by about a third and measure again: accent L `0.55` becomes `0.72`, chip tint `0.28` with text `0.82`, link `0.75` and still underlined.

# Geometry

Test grouping before alignment. Compare the gap inside each group with the gap around it, after wrapping and with an error showing. An error must not push a label closer to the field above.
Alignment alone did not speed up search on web pages, so rate a small offset Minor unless it breaks a comparison or ties a value to the wrong label.
Peers within 1 CSS px are aligned. Investigate 2 CSS px or more. Between them, check rounding at another scale. Exclude deliberate optical offsets. On native, use the platform's units.
Measure the visible ink, not the box, and also inside the fill of selected, hovered and focused rows. Fix a shared inset at the container.
Use `Range.getClientRects()` for text. Map an SVG's `getBBox()` through `getScreenCTM()` and add the stroke. With rotation or skew, that only estimates.
Compare the same landmarks before and after fonts, images, loading, selection and validation. An action must not move out from under a pointer or finger.

# Tables

Keep headers visible while rows scroll. Frozen headers and smaller cell padding sped up tasks on phones. Striping and row borders did not, though people preferred them.
If a two-axis comparison scrolls inside its region, make it scroll by keyboard, show that more lies beyond the edge and keep the headers.
For a row read across several columns, compare plain with single-row striping on the real data. To find the largest value, try a cell bar beside the figure.

# Panes

Use three panes only when people move between records, work on one and look up facts about it: a labelled `nav`, one `main` that is the widest, and a labelled `aside`. Separate them with one hairline.
In a sidebar, keep two edges, one for icon centers and one for labels. Start the current row's fill before the icon column, so its glyph and label stay in line with the other rows.
Indent a nested row by one column, so its glyph starts where its parent's label starts. A child with no glyph starts its label there too.
End counts, add buttons and shortcut hints on one edge.
In key-value rows, hold one start edge for all values and mute the labels. Try no divider first.
In settings rows, put the name at the start and the current value at the end, with a chevron only if the row opens a choice.

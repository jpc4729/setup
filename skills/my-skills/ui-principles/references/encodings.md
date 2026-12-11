# Encodings

The catalogue the gate and Laws 6, 10 and 17 assume: one kind of fact per section, the form it takes, the anatomy of that form, an observed example, and the condition that breaks it. The examples come from the skeletons in `references/composition.md`: the CRM is its three-pane surface, the user card its profile header, the checklist its grouped checklist, the settings panel its settings row, and the Expense report its comparison chart. Color values live in `references/color.md`.

## Person

Lead with the name or identifier people know. Add an avatar when it helps them recognize a person. In a compact assignment list with two people called Alex Chen, keep the distinguishing team or account visible. A photo may be missing and initials can collide.

## Category or tag

Use a chip when a short category must stand out inside mixed text or a removable filter needs a boundary. In a column already labelled Category, aligned words may scan faster. Reserve a remove affordance for an actual control and name the value it removes.

## Status

Spell out the state. Emphasize the exceptions people need to find, such as “Overdue” among paid invoices. A chip with a status tint is one option. Keep the distinction without color and avoid making a static status look editable.

## State transition

A transition is a feed row: a state glyph on the start edge, a verb phrase naming the change, a time on the end edge. The glyphs stack into a rail, and the glyph itself carries the outcome in its hue, one ring construction throughout. The CRM activity reads a green ring for "Marked OpenAI deal as Closed won", a blue ring for "Sent message to Taylor Halliday", a gray ring for "Opened OpenAI opportunity". The form fails when there is no prior state to leave: an event with nothing before it is a log line, not a transition.

## Due date and relative time

A near deadline reads relative, a far one reads absolute, both behind a clock glyph. The CRM groups tasks under "Tomorrow" and "Next week", then prints "9:30am" and "1pm" inside the first group and "in 5 days", "in 6 days", "in 7 days" inside the second; the checklist promotes "in 1 day" and "in 2 days" into a filled chip while the rows with no deadline keep a bare clock outline. The absolute date stays reachable under the relative one. Relative time fails past the reader's mental calendar, where "in 94 days" is arithmetic and a date is not, and it fails on a surface left open, where the text ages while the page does not.

## Magnitude

Use bar length to compare magnitudes from a shared zero baseline. In the Expense report, give Software, AI Credits and Servers each a row with paired bars for the current and previous periods. Label both periods and keep their order stable. Check that both values remain readable when the current value is larger, smaller, equal or zero. For one amount with no comparison, print the number and unit.

## Trend over time

A trend is a line on a time axis, the series that matters drawn dark and its comparison drawn pale. Total sales runs one saturated line over one washed line across Sep 2, Oct 8, Nov 16 and Today, and the direction registers before a single value is read. The line fails when the points are few or unordered: three readings are three numbers, and a line drawn through them invents the path between.

## Link

A link is the target's own name, in the accent, underlined, inside the sentence that needs it. The checklist underlines "Q2 invoice folder" mid-row and the CRM task list underlines "tax filings", while the profile prints "joy.studio" beside a chain glyph. The CRM message body prints "Taylor" in the accent with no underline, which is this rule's failure and not its example. The underline is the signal the color is not allowed to carry alone, per Law 10. The link fails when the label is not the target: a bare URL, or a word that names the act of clicking rather than what arrives.

## File and folder

A file is a glyph stating its kind, the name in the file's own casing, and the extension kept. The checklist footer names "JBW_Invoices_Q2" beside its progress, and the VC chip states folder with a folder glyph rather than with the word. The form fails when one glyph serves every kind: an identical mark on a spreadsheet, a deck and a folder returns the reader to the filename.

## Boolean

Use a switch for an immediate, reversible setting such as “Keep human edits”. Use a checkbox for each independent checklist item. A mixed group checkbox means some items are selected. For an action that requires confirmation, use a button that names the action and follow Law 13.

## Enum

Show the current value in the row. If editable, expose the choice with a labelled control. A short set can stay visible. A long set may need search. When several choices can apply, show the selection count or the selected values and allow people to inspect them together.

## Tier or level

A tier is an ordered set: a segmented control where the tier is chosen, a code and its name where the tier is read. The settings panel lays Custom, Safe, Standard and Full across one track with Safe held, and the Level row prints "IC3 — Senior" so the code and its meaning arrive together. The form fails when the reader does not hold the ladder: a code alone ranks nothing, and a rank with no visible neighbors is a label.

## Count and quantity

A count is the number set large with its noun small above it, in figures that line up by place value and with thousands grouped. The user card runs Followers 31,261, Following 3,841, Posts 119 and Stars 41 across one row, and the CRM panel repeats the pattern with Clients 119. `font-variant-numeric: tabular-nums` holds the columns. The count fails when the reader came for its direction rather than its size, which the trend form carries instead.

## Owner or assignee

An owner is a face and a name on the row that owns the fact, and the empty case is a named slot rather than a blank. The CRM prints Manager "Lisa Nakamura" and Director "Tom Martinez" behind a person glyph, and the sidebar gives "Unassigned" a saved view of its own. The form fails when one row carries many owners: past a few faces the stack becomes a count with a face on it.

## Progress

Progress is a ring where the space is one row tall and a bar where the region is wide, with the percentage printed beside it. The checklist footer draws a quarter-turned ring next to "JBW_Invoices_Q2: 25%", so the share and the figure land together in the height of the bar. The form fails when the total is unknown: a determinate arc over an unknown denominator states a fact the system does not have.

## Location

A location is a pin and a place name at the granularity the reader acts on, or a region code where the place is an operating area. The user card and the CRM panel both read "New York City, NY" behind a pin, and the Region row reads "West — NA" behind a globe. The form fails when the reader needs a position relative to something else, which a name cannot give and a map can.

## Currency

Currency is the symbol, the figure, and a magnitude suffix once the digits outrun the column, hung on the end edge in figures that line up by place value. The CRM panel sets Revenue $782k beside Pipeline $29.3k, and the chart tooltip stacks "$6,214 this week" over "$5,706 average" so the two amounts compare digit against digit. The form fails when the rounding swallows the difference the reader came for, and when two currencies share one column with no code to separate them.

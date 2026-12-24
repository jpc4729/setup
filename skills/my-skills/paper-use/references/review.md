# Place

Review on the initiative's prototype page, or on the explorations page until the user approves one.
Never overwrite. Each round adds boards below the last.

# Layout

Give each flow one band and each screen one column. Put the audit board first, then the notes board, then each redesign under the screen it replaces.
Use a column pitch of screen width + 80, a board padding of 64 and 80 between rows. A redesign in column i, from 0, sits at board x + 64 + i × pitch.
Stack a second state under the first. Put a new version's notes and redesigns below the band.
Export one band at a time to keep the PDF in order.

# Names

`00 · Principles and decisions`, beside the first band.
`11 · Audit — Checkout`, `12 · Notes — Checkout`, `13 · Notes — Checkout v2`. The next flow takes the next ten.
`C1 · Cart — redesign`: the flow's letter, unique on the page, and the screen's number. A second state is `C3b` and a new version `C1 v2 · Cart — redesign`.

# Boards

Evidence is a frozen image, not a copy, because shared tokens and components change copies. Use `export` on the production board, or a capture of the running product, and embed it (`mcp-facts.md`).
Head the audit board with source, viewport, theme, release and date, then the verdict as the title, then the pattern behind the issues.
Label each column with the route and state. Put numbered markers on the shot and one issue per marker below, at most six per screen.
State in each issue a fact you can observe and its cost to the user. Put no fix there.
In the notes, write one line per decision under the redesign's code. A later version says only what changed.
Copy redesigns from the production boards, at the same viewport and with the same tokens.
On the principles board, list the rules, the decisions by round, the letter of each flow and what is open. Mark a decision `settled`, `recommended` or `to settle`, with the spec or code line it changes. Only the user settles one.
Use `--color-annotation-*` for all markers and notes.
Move superseded versions to the archive only when asked.

# Check an implementation

Add a band with the redesign, a dated screenshot of the product at the same viewport, and numbered differences.
No differences means the prototype can close (`prototypes.md`).

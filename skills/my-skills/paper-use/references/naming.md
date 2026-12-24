# File

Use the project's name alone: no version, date, state, owner or platform.
Name a token redesign clone `<Project> — <Initiative>`.

# Pages

Name a page `[NN · ][<Qualifier> — ]<Purpose>`, with a noun phrase for the purpose. Never use a status, person, date, version or activity.
The qualifier is `Proto`, or a platform when layouts differ by platform, such as `10 · Web — Checkout`.
Scale the set to the project: one flow needs one page, and up to five purposes need plain names.
Prefix every page when the file has more than five pages or already uses prefixes. Leave gaps between bands.
Make one page per flow, not per screen, state, breakpoint or status. Split by sub-flow at about forty boards.
Add a page only for a new flow, file-wide content, a missing archive or explorations page, or a live initiative.
Add the Index and the agent instructions page together, once a second page exists.

# The full set

`00 · Index`, icon `info`: one board with the purpose of the file, each page and its owner, the release shown, live prototype slugs, any token redesign file, the status words and links to the repo, tracker and product.
`00 · Agent instructions`, icon `padlock`: see `agent-instructions.md`.
`01 · Foundations`, icon `swatches`: token specimens, one page for all platforms.
`02 · Components`, icon `design`: one sheet per component, from the moment a second flow reuses one.
`10 · <Flow>` onward, no icon: the screens and states of one flow.
`50 · Proto — <Initiative>`, icon `blueprint`: one live initiative.
`80 · Explorations`, no icon: dated trials that nothing references.
`90 · Archive`, icon `paper`: superseded boards, dated.
List pages in prefix order. In a prefixed file, put one divider after the file-wide pages, after the flows and after the prototypes, never at an end or around an empty band.
Set the icon in `create_page`. A file with its own icon map keeps it.

# Owners

In a mirrored file, Foundations, Components and mirrored flows are code-owned.
Prototypes, Explorations, the Index and the agent instructions are design-owned. A re-mirror writes only the release line of the Index.
Nobody edits the Archive. The Index says who owns each page.
In a file with no shipped product, every page is design-led.

# Boards

Name a board `NN · <Surface> — <state>`, such as `02 · Checkout — payment failed`. Keep both separators.
Make ordinals two digits, unique on the page, without gaps and in reading order.
Start each breakpoint or theme band at the next multiple of ten plus one: `01` to `07`, then `11`.
End the state with the arrival date on the archive and explorations pages: `07 · Checkout — empty, 2026-09-24`.
Put status in the board name, never in a page.
Name a component sheet `NN · <Component> — sheet`. `review.md` has the names of review boards.
Put every layer inside a board, never loose on the page.

# Layers

Name the role in the product's words, such as `Total row`. Never use `Frame 12`, a style or the layer's own text.
Name a sheet cell by its code identity: component, prop values in the order of the prop definition, then the state, such as `Button · primary · lg · hover`. Leave out defaults.

# Tokens

Use Paper's eleven namespaces, whatever the code uses: `--color-*`, `--font-*`, `--text-*` for size, `--font-weight-*`, `--leading-*`, `--tracking-*`, `--spacing-*`, `--radius-*`, `--container-*`, `--breakpoint-*` and `--opacity-*`.
Designs use semantic names such as `--color-on-surface`, which alias palette tokens. Give each role one name.
Create semantic colors first (neutral, primary, secondary, accent), then each other type from the smallest value.
In a mirrored file, start each product token's description with `code: <path>#<name>`.
A prototype token is `--<namespace>-proto-<slug>-<role>`, such as `--color-proto-checkout-accent`. The slug is one lowercase word, unique among past and live initiatives and listed on the Index.
Annotation, meaning everything on the canvas that is not product, uses only `--color-annotation-marker`, `-ink`, `-muted` and `-rule`. Keep them.
Paper has no modes. A second theme is a second semantic set, such as `--color-dark-surface`, with its own band of boards.

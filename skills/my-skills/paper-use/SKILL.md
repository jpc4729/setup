---
name: paper-use
description: "Build, mirror and audit Paper design files. Create JSX components from frames or code, edit props and slots, preserve overrides and sync verified exports."
argument-hint: "[component, selection, page, flow or request]"
metadata:
  short-description: "Build, sync and audit Paper components and screens"
---

# Start

Load `get_guide` with topic `paper-mcp-instructions` before any other Paper call, and later the topic for the task. It leads on taste, this skill on structure.
Read `references/mcp-facts.md` before any Paper call except `get_guide`.
Call `get_basic_info`. If a page holds agent instructions, usually `00 · Agent instructions`, read `references/agent-instructions.md` and that page before any write.
A convention already in the file overrules the templates here, never a law that protects work or needs a yes.
With no clear target, work on `get_selection`. If nothing is selected, ask.

# Laws

L1. Keep one file per project, named for the project. Never create a second one, except a token redesign clone (`references/prototypes.md`) or a separate product that ships.
L2. Give each page one purpose and one owner. A file is mirrored if the repo holds its manifest or its Index lists owners. Check the owner on the Index before you edit a page. In a mirrored file, only a requested re-mirror writes code-owned pages and the definitions and tokens they use. Put proposals on a prototype page.
L3. Pass `fileId`, and `pageId` to every page-scoped call. Without it, the call follows the page the user views.
L4. Name each board and meaningful layer as you write it, under 50 characters.
L5. Build with the file's components. In a file without any, use plain layers, offer to convert repeats and add components only on request. Change one instance through its prop or slot. Check every use before a shared change, and ask if the scope is unclear.
L6. Match tokens by type, role and source, never by value alone. Bind a literal to the token for its role. A prototype never edits an existing token.
L7. Lay out with flex, padding and gap. Make each container fill, hug or fixed on purpose.
L8. Keep boards in reading order, left to right, then down, at least 80px apart. Paper picks the spot of a new board, so fix `top` and `left` with `update_styles`.
L9. Delete or replace only layers this session made, including all descendants and slot contents. Report the rest, or move it to the archive page on request. Keep overrides unless the request is about them.
L10. Before writing, post at most six lines: file, pages, boards, new tokens, shared components and rough number of tool calls. Say so above 100 calls.
Wait for a yes that names the items before you create a file or page, change an existing name or the place or icon of a page, change or delete a shared token, move boards you did not make, or rename, move or archive files and folders.
For one rename, board or token that the user named, the request is the yes.
Generate images only when asked, with the model and usage in the plan.
L11. Check each changed board by screenshot, against the running product if it mirrors one. Call `finish_working_on_nodes`. Report one line per page or definition: the change, local or shared, the check and what is not covered. Name layers, never node ids.

# References

Read only what the task needs.
`references/naming.md`: before you name or add a page, board, layer or token.
`references/components.md`: any work on components, instances or overrides. `references/component-example.md` is a worked example.
`references/code-to-design.md`: bring components or screens from code into Paper.
`references/design-to-code.md`: implement a Paper design, or link a component to code.
`references/mirroring.md`: sync, drift, the manifest or a re-mirror.
`references/prototypes.md`: a change to a product that Paper mirrors, or a token redesign.
`references/review.md`: judge or redesign an existing flow or screen.
`references/iterate.md`: explore directions, address comments, tweak the selection or export.
`references/audit.md`: audit, clean or restructure a file. An audit is read-only.
`references/agent-instructions.md`: set up a file or its rules for agents.

# User request

$ARGUMENTS

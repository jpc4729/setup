# Figma MCP facts

Checked on 2026-12-01 against developers.figma.com/docs/figma-mcp-server, help.figma.com and github.com/figma/mcp-server-guide. Figma changes the tool list often: when a tool named here is missing from the tool list, or a call fails on a parameter, trust the tool list and the tool's own description, and say so in the report. A fact marked unconfirmed has no official source: check it before you depend on it.

## Two servers

- Remote, `https://mcp.figma.com/mcp`. Figma's recommended server. Sign-in in the browser. Takes a link to a file, frame or layer. It has every tool, and it is the only server that writes to the canvas.
- Desktop, `http://127.0.0.1:3845/mcp`. Served by the Figma desktop app while a Design file is open and the server is on in Dev Mode. Needs a Dev or Full seat on a paid plan. Takes a link or the selection in the app. Read tools and Code Connect only. The only server for Figma for Government.

## Setup in Claude Code

- Remote with the official skills: `claude plugin install figma@claude-plugins-official`, restart, then sign in from `/plugin`, Installed, `figma`.
- Remote with no skills: `claude mcp add --transport http figma https://mcp.figma.com/mcp`, then Authenticate in `/mcp`. Add `--scope user` for every project.
- Desktop: in the app, open a Design file, press Shift+D with nothing selected, click "Enable desktop MCP server", then `claude mcp add --transport http figma-desktop http://127.0.0.1:3845/mcp`.
- With both, give them different names. When `use_figma` or `generate_figma_design` is missing, the session is using the desktop server only. Removing the `figma-desktop` entry and restarting is a likely fix (unconfirmed).

## Tools on both servers

- `get_metadata`: an XML outline of a node, with ids, names, types, positions and sizes. With no node, the pages. The cheapest read: use it to find the nodes for the other calls. It fails on FigJam files: use `get_figjam` there.
- `get_design_context`: design context and code for a node, React and Tailwind by default. Large nodes fail in Claude Code past 25,000 tokens: read a smaller node, or start Claude Code with `MAX_MCP_OUTPUT_TOKENS=50000`.
- `get_screenshot`: a PNG of one node per call. The evidence for every review and every write.
- `get_variable_defs`: the variables and styles that a node uses.
- `get_code_connect_map`, `get_code_connect_suggestions`, `add_code_connect_map`, `send_code_connect_mappings`: Code Connect.
- `get_figjam`: a FigJam board as an outline with screenshots. That it works on the desktop server is unconfirmed.
- `get_motion_context`: keyframes of an animation, with CSS or Motion code.
- `get_shader`, `list_shaders`: shader effects and fills.
- The `create_design_system_rules` prompt: drafts a rules file of the design system for a codebase.

## Tools on the remote server only

- Read: `whoami` (plan and seat), `get_comments` (read only), `search_design_system` (components, variables and styles in the connected libraries), `get_libraries`, `get_context_for_code_connect`, `download_assets` (up to 20 nodes per call), `export_video` (MP4 of an animated frame), `list_file_shaders`, `list_generative_plugins`, `get_generative_plugin`.
- Write: `use_figma` (Plugin API code in Design, FigJam, Slides and Spec files), `create_new_file` (a blank Design, FigJam or Slides file; it takes the `planKey` from `whoami`), `generate_diagram` (a FigJam flowchart, sequence, state, gantt or ER diagram from a description or Mermaid; journey maps, mind maps and timelines are not supported), `generate_figma_design` (captures a running web page into Figma), `html_to_figma` (up to 20 elements and 50 MB of HTML per call), `send_code_to_figma`, `upload_assets` (up to 60 PNG, JPG, GIF, WebP or SVG files of 10 MB each), shader and generative plugin tools.
- Cost AI credits: `generate_image`, `generate_vector_illustration` (16 to 2048 px). The `weave_*` tools need a paid Weave account and cost Weave credits.

## What no tool does

- Write a comment, save a version, make or merge a branch, publish a library, set Dev Mode status, set the Dev Mode unit scale, or protect a prototype with a password. Ask the user to do these in the app.
- Annotations, dev resources and slots: the Plugin API may set them through `use_figma` (unconfirmed; Figma says MCP support for slots is coming). Read each one back, and fall back as `references/handoff.md` and `references/system.md` say.
- Prototype links: the Plugin API has `setReactionsAsync`, so `use_figma` may set them (unconfirmed). Check each link by reading it back, and list the ones that fail for the user.

## Limits

- Read calls per seat: View or Collab, 20 a month on any plan. Full or Dev: Professional and Education 200 a day and 10 a minute, Organization 200 a day and 15 a minute, Enterprise 600 a day and 20 a minute. Figma exempts `add_code_connect_map`, `create_new_file`, `generate_figma_design`, `whoami` and AI-credit tools. Count every other call, `use_figma` included, as a read.
- A Dev seat writes only in drafts and reads the other files. A write outside drafts needs a Full seat and edit access to the file.
- Write to the canvas is a beta, free now, and Figma says it will become usage-based.
- Each call returns at most 48,000 bytes. `use_figma` does not add new images (use `upload_assets` or `generate_image`), and uses only fonts that the account has.
- `generate_figma_design` makes flat layers with no link to your libraries, and binds a variable only when the target file has a library that holds it. It captures only a page in which its capture script runs, added by the app's code or by a browser tool such as Playwright. When the script cannot run in the page, use screenshots (`references/research.md`).

## Plan gates

Read the plan from `whoami`. Branching and the "Completed" Dev Mode status: Organization and Enterprise. Library analytics: Organization, Enterprise, Education and Government. Extended collections: Enterprise, Education and Government. Code Connect: a Dev or Full seat on Professional or higher, and Professional allows one library and one framework. Variable modes: 10 on Professional, 20 on Organization; the Enterprise limit is unconfirmed. Dev Mode annotations: a Full seat with edit access. Grid flow in auto layout: all plans.

## Links and node ids

- A Design link is `https://www.figma.com/design/<fileKey>/<name>?node-id=<a>-<b>`, or the older `/file/` form. The tools take the node id as `<a>:<b>`.
- A FigJam link uses `/board/`. A branch link is `/design/<fileKey>/branch/<branchKey>/`, and the tools take `<branchKey>` as the file key.

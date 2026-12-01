# Build

Both paths below follow the rules of the skill, and need the remote server. Each write loads the skills that Scope names, and each section passes R10 before the next.

## New project

1. Brief (R1). The problem, the users, the core tasks in priority order, the success measure, the platforms and breakpoints, the constraints, and the brand inputs. Post it, with the plan of steps 2 to 11, and wait for a yes.
2. File. With a yes, `create_new_file`. Read where it landed, and when it is not in the team project, tell the user to move it there.
   - Name: one that makes sense with no folder path, with the ticket ID while work is in progress (`PAY-142 - Checkout redesign`). Never a version or "final" in a name: milestones are named versions, which the user saves.
   - Pages, unless the user has a scheme: `Cover`, `Flows`, `Explorations`, `Wireframes`, one page per main flow or area, `Prototype`, `Local components`, `Ready for development`, `Archive`. Make a page only when work goes on it. Image-heavy research goes in its own file, `<Product> - Research`.
   - Cover: the file name, a one-line description, the status (`In progress`, `In review`, `Ready for development`) and the owner.
3. Flows. One user flow per core task, from `references/research.md`. Agree the flows before any screen.
4. Explore (R2). 2 to 3 different options for the flow with the most open questions, at low fidelity, side by side on `Explorations`, each with its trade-off in one line. The user picks or combines them. The options not chosen move to `Archive`.
5. Wireframes. Grayscale, real content (R7), the real layout grid, auto layout (R4), one section per flow, frames in task order. Make a local component for each element that repeats, even now (`references/system.md`). Show the states of R5 as frames. Ask for a yes on structure and content, not on look.
6. Foundations. With a design system in a library: use it, and skip to step 8. With none: local variables and styles by `references/system.md`. Check each text and background pair against R6 before it is used.
7. Components. The set the screens need, no more, by `references/system.md`, on `Local components`.
8. High fidelity. Build each screen from instances and variables on its flow page. When the user approves a screen, move its wireframe to `Archive`, so that the file stays small (R4).
9. Prototype on the `Prototype` page, from copies of the approved screens.
   - One flow per core task, with a named starting point, and the error and back paths.
   - Interactions: trigger, action, transition, duration and easing. Use smart animate between variants of one component, and variables with conditions only where a state depends on input, such as form validation.
   - Setting links with `use_figma` is unconfirmed (`references/mcp-facts.md`, What no tool does): read each link back, and list each one that did not set for the user to add.
   - Share the link to each flow's starting point. A password on the prototype is set by the user in the app.
10. Test. When the user wants evidence before handoff, plan a usability test by `references/research.md`, Usability testing.
11. Handoff, when asked: `references/handoff.md`.

## Existing project

1. Discover. Session start step 4 of the skill, then: the pages and flows that the request touches, the components and variables those frames use (`get_variable_defs`, `search_design_system`), and the shipped product, when there is one, captured as `references/research.md`, Capture, says, or read from the code. Name any gap between the file and the product.
2. Brief. The change, why, the screens and flows it touches, and what must not change. Post it with the plan, and wait for a yes.
3. Place the work (R8): a branch, or a new page `Proposal / <change>` or a section beside the original. On a page, copy each frame to change; the original stays as it is.
4. Explore (R2) for a redesign, or when the change has more than one fair answer: 2 to 3 options in the branch or on the proposal page.
5. Design the change with the file's own components, variables, names and grid (R3, R4). A pattern that the system lacks is a proposal for the system: build it in the branch or on the proposal page, by `references/system.md`, and do not edit the library.
6. Before and after. Put each changed frame beside its original, with a note per change that says what and why.
7. Ripple. List each other flow, frame and component that the change affects, and each state of R5 it adds or changes.
8. Report, and wait for the user to accept before the proposal replaces anything.
   - A branch: the user, or another editor, reviews and merges it. Merging archives the branch.
   - A proposal page: the user, or you after a yes that names the frames, moves the proposal into place and the old frames to `Archive`.

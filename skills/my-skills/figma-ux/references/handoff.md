# Handoff

Handoff makes a design that an engineer can build without a meeting. It is done when each item below is in the file, or is listed in the report as open or as a step for the user.

## Checklist

1. Agree first. Ask the user what the engineers want called out, and the names both sides use for each component and pattern ("toggle" or "switch"). Skip what variables and components already say.
2. Scope. Move each ready flow to the `Ready for development` page (R8 for frames a person made), one section per flow, named for the flow. Frames that are not ready stay on other pages. No tool sets Dev Mode status, so list the ready sections for the user to mark "Ready for dev". After a later edit, Figma shows those sections as "Changed": tell the user to update the status with a note. "Completed" depends on the plan (`references/mcp-facts.md`, Plan gates).
3. States. Each state of R5 is a frame or a variant, for each breakpoint in scope.
4. Annotations. Dev Mode annotations on the layer they describe, in Figma's categories: Development (validation rules, data, edge cases), Interaction (loading, timeout, gestures), Accessibility (item 10) and Content (copy rules). Prefer an annotation that shows a property, because it stays current when the design changes, and add measurements where spacing is not obvious from auto layout. Writing annotations with `use_figma` is unconfirmed: read them back, and when they did not set, put the same text in a note beside the frame and tell the user. Annotations depend on the seat (Plan gates).
5. Motion. Each animation with its trigger, duration and easing. `get_motion_context` reads the keyframes back; `figma-implement-motion` implements them.
6. Values. Every value is bound to a variable or style, so that Dev Mode shows its name, not a raw number. Each variable has code syntax for each platform in scope (`references/system.md`). For the web, ask the user to set the unit scale to rem in Dev Mode.
7. Components. Each component on the screens maps to a code component through Code Connect (`figma-code-connect`, or `get_code_connect_suggestions` and `send_code_connect_mappings`). Code Connect depends on the plan and seat (Plan gates); prefer the CLI with template files. List each component with no code match as new work for engineering. When the plan has no Code Connect, list the mapping as not available, not as engineering work.
8. Dev resources. A link from each component and section to its code, story or ticket (GitHub, Storybook, Jira), from the user. Add them, or list them for the user to add.
9. Assets. Icons and images exported with `download_assets`, or marked for export in the file.
10. Accessibility. In Accessibility annotations: the heading levels, the landmarks, the label of each icon-only control, the tab order numbered from 1 and the arrow-key order lettered from A where it differs from the visual order, and each WCAG 2.2 item of R6 that the screen involves.
11. Spec. Acceptance criteria per flow, in a Figma spec when the team uses them (`figma-spec`), or in the report.
12. Check. A `get_screenshot` of each ready section, read against items 3 to 10. Ask the user to review the changes since the last handoff with Compare changes, and each ready design in Focus view, in Dev Mode.

## Into code

When the user asks to implement the design in this session, `figma-design-to-code` takes over, with the conventions of the target codebase. The handoff checklist is its input. This is the only step that calls `get_design_context`.

# Choose and adapt UI components

Start with the behavior the user needs. A library name or a screenshot of a control does not tell you how it behaves.

## Choose by intent

- Go somewhere with a link on the web or the platform's navigation control. Perform an action with a button. Keep a row link and a separate menu button as sibling targets.
- Use tabs to switch related panels in place. Use navigation for independent destinations and a segmented control or radio group for one setting. Check what the current selection actually changes.
- Show a short set of exclusive choices together when people need to compare them. Use a picker or select for a compact choice. Use a combobox when typing helps find a known item. Distinguish selecting an existing value from creating a new one.
- Use checkboxes for independent selections in a form and a switch for an immediately applied, reversible setting. Show a mixed state when a group is only partly selected. Keep the label stable as the state changes.
- A menu groups commands. A picker sets a value. A tooltip adds optional context. Interactive help needs a disclosure or popover that can receive focus.
- Use a table for reading and comparing rows. Adopt an interactive grid only when the task needs cell navigation or editing and the component supports the required keyboard model.

## Find the right place to change

1. Inspect the closest working example. Follow its import through local wrappers to the installed component. Check the package version, theme, variants, stories and tests. Verify unfamiliar APIs against the matching documentation.
2. Prefer the project's established accessible control or a native element. For complex behavior, reuse a maintained primitive already in the stack. If the stack lacks one, try a simpler native interaction before proposing a dependency.
3. Set a one-off layout at the call site. Put a recurring meaning in an existing variant or semantic token. Change a shared default only when the same fix belongs everywhere it is used. Check an existing consumer in each affected theme.
4. Give each value, selection and open state one owner. Preserve the component's names, event handlers, focus references and input semantics through custom triggers and slots. Inspect the rendered result for duplicate controls and missing labels.

For a new project where library choice is in scope, compare the hardest required interaction in the candidate systems. A date range picker might need typed dates, locale rules, keyboard navigation and a compact layout. Check those capabilities, supported platforms, theming and maintenance before choosing. Avoid introducing a second library to change appearance.

## Follow the installed system

Use only the relevant example. The local version and wrapper define the available API.

- [shadcn/ui](https://github.com/shadcn-ui/ui/blob/main/skills/shadcn/rules/base-vs-radix.md) copies source into the project. Inspect the trigger implementation. Where supported, Radix uses `asChild` and Base UI uses `render` to compose a single button. Verify that the custom button forwards the required props and ref. See `shadcn-tailwind.md` for layout examples.
- [Material UI](https://mui.com/material-ui/customization/how-to-customize/) supports local styling through `sx` and shared overrides through the theme. Target documented slots or stable classes. Generated class hashes can change.
- [React Aria Components](https://react-aria.adobe.com/styling) exposes interaction states such as `[data-pressed]`, `[data-hovered]` and `[data-focus-visible]`. Style these states so feedback follows the library's input handling.
- [SwiftUI](https://developer.apple.com/documentation/SwiftUI/ButtonStyle) keeps the system interaction when a `ButtonStyle` changes a button's appearance. Check the pressed state, Dynamic Type and the VoiceOver name after styling.
- [Jetpack Compose](https://developer.android.com/develop/ui/compose/modifiers) applies modifiers in order. On a custom clickable row, put `clickable` before `padding` if that padding belongs inside the hit area. Test the edge of the row and any independent trailing control.

## Test the composition

Exercise the component in its screen. A passing isolated example can still fail inside a scrolling pane, form or overlay.

- Inspect the effective role, name, state, value and bounds. Tab or navigate by assistive technology to the control. Activate it once and check for one result. Test the label and the edge of the touch target.
- Open an overlay near a viewport edge and inside a scroller. Check clipping, theme, stacking, initial focus, dismissal and return. A [modal dialog](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) makes the surrounding page inert. A nonmodal panel must leave a way to interact with the page.
- For a picker in a dialog, open both by keyboard. The first Escape should dismiss the open picker without losing the draft. Close the dialog and check where focus returns. Repeat with touch and the software keyboard. A menu that looks correct but cannot receive focus may be mounted outside the dialog's active subtree.
- For a shared change, compare the original and new uses in the relevant states from `states.md`. Include long content, disabled or pending behavior where supported, visible focus and the compact layout.

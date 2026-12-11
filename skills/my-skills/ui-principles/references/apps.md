# Mobile and web app flows

Use the sections that match the task. For each step, identify what people need to see, what they can do, what changes and how they get back. A path ends when the person can verify the result and continue working.

## Choose the view

- Keep the current object in view for a quick, reversible edit. Use a persistent detail pane when people repeatedly compare one record with the next.
- Give a destination its own screen when it needs a link, substantial input, several steps or an independent history. Keep the current location and object visible. Reuse the app's navigation labels and order.
- Use a popover for a short anchored choice. Use a sheet for a bounded task such as applying filters on a compact screen. Make cancellation and completion explicit when edits are staged.
- Use a modal when work behind it must pause. If someone needs values from the underlying page, show those values in the decision or let the two views coexist. A stack of dialogs often means the task needs a screen.

## Adapt the work to the space

- Sketch the smallest useful view using real labels, the deciding fact and the next action. Add a pane only when it removes repeated trips or enables comparison. Give extra width to working content before stretching controls.
- On a compact screen, keep frequent destinations in the platform's familiar navigation. Keep one-off commands near the object they affect. Allow for a hand covering the control, system gesture areas and the keyboard. Test the last input, its error and the next action together with the keyboard open.
- On a large screen, keep the active destination and selection visible. Give repeated work a keyboard path. Hover previews and shortcuts can speed up a visible path. A wide window can still have touch input.
- For a [list and detail view](https://developer.android.com/develop/ui/views/layout/canonical-layouts), preserve the selected record when two panes become one. If the user was editing, keep the same draft open. On return, restore the list position and selection. Check rotation, window resizing or split view while the task is in progress.

## Navigation and return

- On the web, use links for destinations so open in new tab, copy link and reload work. Restore the visited state with [Back and Forward](https://developer.mozilla.org/en-US/docs/Web/API/History_API/Working_with_the_History_API). Keep shareable, non-sensitive view state in the URL when the product supports it. Avoid a history entry per keystroke.
- A direct link may have no prior list. Offer a named route to the collection and respect browser history. Check both entry paths.
- In a native app, follow the platform's navigation stack and dismissal gestures. Test system Back where supported, the visible back control and a cancelled gesture. Returning from a detail opened from a list should restore that list. Dismissing a picker must leave the underlying edit intact.
- Distinguish Back, Cancel and Save. Say when changes apply immediately. Protect unsaved work when leaving could discard it. After an interruption, restore only state the app may safely retain.

## Find, compare and act

- Put the search scope and active filters where people can check them. Keep the query editable as results load. A late response for an earlier query must not replace newer results.
- Separate a first visit with no data, zero matches, lack of access and a failed load. Offer the action that can help in that state, such as creating an item, clearing a filter or retrying.
- For comparison, align the quantities, units and sort indicators with their columns. For a list read one item at a time, put the identity, deciding value and status on the first lines. Keep the row's destination separate from its action menu.
- For bulk actions, show how many items are affected and whether selection covers this page or all matches. Reconcile selection after a filter change. On partial failure, show what succeeded and let people retry only the remaining items when safe.

## Enter, submit and recover

- Ask for the minimum information needed at this step. Group related fields in the order people know the answers. Show format or unit constraints before entry. Support paste, autofill and an appropriate keyboard. Preserve leading zeros in identifiers.
- Validate when the person can act on the result. Avoid errors while a valid value is still being typed. After submit, retain valid input, name the problem by the field and take the user to a useful correction point. On a long form, link a summary to the errors.
- While a write is pending, keep its label and context visible and prevent duplicate submission by every path. If the UI updates early, show pending state and reconcile any rejection. Say “Saved” only after confirmation.
- A timeout may leave the outcome unknown. Check the saved state before offering to repeat a write that could duplicate work. Distinguish a locally queued edit from a completed one. Only offer retry, undo or offline changes the product can honor.
- For irreversible loss, name the affected items and consequence before the final action. Use a specific verb and a safe exit. For a reversible action, make recovery reachable after temporary feedback disappears. See [Apple's alert guidance](https://developer.apple.com/design/human-interface-guidelines/alerts).

## Worked example

A dispatcher must assign an overdue order to a driver and continue with the next order. The deciding facts are the order number, promised time and current driver.

1. On a wide screen, align the promised times in the filtered list and show the selected order beside it. On a compact screen, put the number and time first, the driver on the next line and the assignment action in the detail view. Keep “Overdue” visible when filters collapse.
2. Use a searchable picker if the dispatcher knows the driver's name but the list is long. Distinguish people with the same name by a familiar identifier. Keep the original driver until the change is applied.
3. In test data, reject the first save. Keep the proposed driver, state that the assignment failed and allow correction. After a successful save, verify the driver in the detail and the row. If a filter removes the row, explain why and move focus to a logical neighbor.
4. Return to the same filter, sort order and place in the list. Repeat by keyboard and touch where supported. Open a direct link separately and verify that the route to Orders still works.

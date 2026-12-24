# Views and controls

Give a destination its own screen when it needs a link, substantial input, several steps or its own history. Use a modal only when work behind it must pause. A stack of dialogs often means the task needs a screen.
When two panes become one, keep the selected record and any open draft. On return, restore the list position and selection. Check rotation, resizing and split view mid-task.
Keep a row link and its menu button as siblings, not nested.
A switch applies at once and is reversible. A checkbox selects independent items, with a mixed state for a partly selected group. Keep the label stable as the state changes.
A tooltip only adds optional context. Interactive help needs a disclosure or popover that takes focus.
Use an interactive grid only when the task needs cell navigation or editing and the component supports the full keyboard model.

# Navigation

On a compact screen, show the most used destinations and put the rest behind a labelled menu. Prefer a broad first level with distinct labels to extra levels. No item count is right for every menu.
Keep menu order fixed instead of reordering it by use. Show each shortcut beside its command, but do not rely on it, because most experienced users rarely use them.
Back reverses whatever looks like a new view, such as an overlay, filter screen or form step, with entered data intact.
On the web, open in new tab, copy link, reload, Back and Forward must work. Keep shareable, non-sensitive view state in the URL, with no history entry per keystroke.
A direct link has no prior list, so offer a named route to the collection.
Say when changes apply at once. If leaving could discard work, keep a draft, and ask only if the product cannot.
After an interruption, mark the last completed item and name the next. A restored cursor alone may go unnoticed. Restore only state the app may safely keep.

# Lists

Show the search scope and each active filter by name, with a way to remove it. A late response must not replace newer results.
Tell no data yet, zero matches, no access and a failed load apart, each with its own next action.
For results people compare or return to, use pages or a Load more button and restore the position. Keep endless loading for browsing without a target.
For bulk actions, show the count and whether it covers this page or all matches. Reconcile selection after a filter change. On partial failure, retry only the remaining items when safe.

# Forms

For an occasional or high-stakes form, start with one decision per page unless the questions are few and independent, and end with a review of the answers. For repeated expert work, keep related fields together. Use one column unless several inputs form one value.
Follow the product's convention for required and optional marks. Without one, mark both when a form mixes them.
Preselect only a value that is cheap to notice and fix. Leave consent, paid extras and irreversible choices unselected.
Show format and unit limits before entry. Preserve leading zeros in identifiers.
Validate on submit by default. Check on leaving a field only when the rule is hard to meet, such as a unique username. Never flag an untouched or half-typed value. Clear an error as soon as the value is valid.
After submit, keep valid input and move focus to the first error or a linked summary. Say which rule failed and how to fix it. An inline message must not be the only signal.

# Writes

While a write is pending, prevent duplicates by every path, Enter included. Say “Saved” only after confirmation, and reconcile a rejected early update.
A timeout leaves the outcome unknown. Check the saved state before you offer a retry that could duplicate work.
Keep undo reachable after its message disappears, such as in Trash.
Confirm only what cannot be taken back, such as permanent deletion, a payment or exposing private data. Name the items, count and consequence, use a specific verb and give a safe exit. A final button such as “Pay $240” beside its details already confirms it.
For rare, large-scale loss, make the person act on the deciding fact, such as typing the workspace name.
If a change removes a row from the filtered list, say why and move focus to a logical neighbor.

# States

Check the states the task and data can produce: hover, focus, pressed, selected, disabled, read-only, loading, empty, partial, error, success, offline, stale and first run. Check combinations too, such as a selected row with focus when a refresh fails.
Wrap optional hover effects in `@media (hover: hover)`, because a tap can latch `:hover`.
`:focus-visible` can also follow a pointer click. Keep the native indicator or an immediate visible replacement.
A selected default still needs a visible cue. Match ARIA to the control: `aria-selected` for a tab, `aria-checked` for a custom checkbox, `aria-pressed` for a toggle button, `aria-current="page"` for the current link, `aria-expanded` on a disclosure trigger.
Native `disabled` removes a control from tab order and submission. `aria-disabled="true"` changes no behavior, so guard pointer, keyboard and form submission. Keep the reason visible without hover. Use `readonly` for text people may copy and submit.
Acknowledge input at once and keep the action's name while loading. After about 1 second, say what is running. After about 10 seconds, show measured progress if known and a way to leave or cancel. Clear `aria-busy` on failure too.
A skeleton holds space and does not prove speed.
Tell first use from no matches, and unsaved from queued from synced. Mark stale data with its last refresh time. Say which part of a partial result failed.
Show first-run guidance at the feature, for one action, never blocking the task. Fix unclear labels before you add a tour.
Try zero, one, two and ten times the realistic count, null and negative values, a 60-character unbroken string, emoji, diacritics and tall scripts, a missing image and mixed-direction text.
Hold each image's box with `width` and `height` or `aspect-ratio`. Its alt text is its meaning, or empty when decorative.
Truncated text must be readable in full by keyboard and touch. Wrap text needed to tell choices apart.

# Size and zoom

SC 1.4.10, AA: reflow at 320 CSS px wide, or 256 CSS px high for horizontal scrolling, with no two-way scrolling except where use or meaning needs it, such as a map or comparison grid. A 1280px viewport at 400% zoom is equivalent.
SC 1.4.4, AA: text grows to 200% with no loss of content or function, except captions and images of text. Test real browser zoom, and system text size apart. A narrow viewport or a 32px root font proves neither.
Never block zoom. Let controls grow with `min-height`.
`100vw` can overflow beside a scrollbar. On mobile, check browser bars, `dvh` against `svh`, safe areas and the open keyboard.
Test each region at its narrowest, on both sides of its breakpoint and at its widest.

# Targets

Measure the hit area, padding included.
SC 2.5.8, AA: 24 by 24 CSS px. Exceptions: spacing, an equivalent control on the page, inline text, unmodified browser sizing, and essential or legally required presentations.
For the spacing exception, a 24px circle centered on each undersized target must overlap no other target or such circle. A row of 20px squares needs a 4px gap.
SC 2.5.5, AAA: 44 by 44 CSS px with its own exceptions. Spacing alone cannot qualify.
Apple: default 44 by 44pt and minimum 28 by 28pt on iOS and iPadOS, default 28 by 28pt and minimum 20 by 20pt on macOS. Pad about 12pt around controls with a visible edge and 24pt around those without.
Android: at least 48 by 48dp.
These are floors. For older adults, people with motor impairments, and frequent or risky actions, enlarge the target before you widen the gap.
SC 2.5.2, A: act on release, and let people slide off to cancel or undo afterward. An effect that release reverses also passes. Essential press actions, such as a piano key, are exempt.
SC 2.5.7, AA: give a custom drag a simple tap alternative unless the drag is essential. Do the same for swipe and multi-finger gestures (SC 2.5.1, A). Preserve scrolling and pinch zoom.
Keep every action reachable without hover. Test the main path with one hand, left and then right.
Decorative overlays must not intercept taps. If a pseudo-element expands the hit area, check for overlaps and dead zones.
In Jetpack Compose, put `clickable` before `padding` so that the padding is inside the hit area.

# Keyboard and screen readers

SC 2.1.1, A: complete the whole task by keyboard alone, forward and back with Tab and Shift+Tab. A tap alternative to a drag does not prove this.
SC 1.4.13, AA: content shown on hover or focus can be dismissed without moving the pointer or focus, and stays while the pointer is on it and until it is dismissed, loses hover and focus, or is no longer valid. An input error, or content that covers nothing, needs no way to dismiss it. Unmodified browser tooltips are exempt.
Keep reading and focus order logical at every width. Use DOM order, not a positive `tabindex`.
Use native buttons, links with `href` and inputs. A custom button needs a name, role, tab stop, Enter and Space. Composite widgets need their own keys, such as arrows in a tab list.
The whole focus indicator must contrast with each color it crosses. Clipping, sticky bars and the keyboard must not hide the focused control. If a native input sits behind a custom surface, show focus on that surface.
Name each dialog and give it a reachable close control. A modal keeps focus inside and makes the background inert. Focus the first useful field, the heading of long content, or a safe choice before an irreversible action.
Escape closes only the top layer: a picker in a dialog closes first and keeps the draft. On close, return focus to the trigger or the next logical step. A nonmodal dialog needs a keyboard route back to it.
Name every control at every width. The name must contain the visible label (SC 2.5.3, A), preferably at the start. Hide decorative icons and give meaningful ones a text equivalent.
Use headings, landmarks, lists, table headers and field groups, and distinguish repeated `nav` regions. After client-side navigation, update the title and orient the user in the new view. Keep focus stable for inline updates.
Announce status changes without moving focus (SC 4.1.3, AA), with `role="status"`. Keep `role="alert"` for urgent interruptions. Check for missing and duplicate announcements.
In forms, keep visible labels, expose required and optional status, allow paste, and set `autocomplete` and `inputmode`. Associate each error and hint with its input through `aria-invalid="true"` and `aria-describedby`.

# Media, memory and time

SC 1.2.2, A: caption speech, speakers and meaningful sounds. A video clearly labelled as an alternative to text on the page is exempt. Describe important visuals that the audio does not explain.
Avoid autoplay with sound, and show a poster. Pair every sound alert with a visible one.
SC 3.3.7, A: fill in or offer what the person already entered in the same process, except for security, expired data and essential re-entry.
SC 3.3.8, AA: let people sign in without memorizing, transcribing or solving a puzzle. Support paste, password managers or another method. Recognizing objects or the person's own content is allowed at AA.
SC 2.2.1, A: avoid time limits. Else let people turn it off first, or set it first to at least ten times the default, or warn them and give at least 20 seconds to extend it with a simple action, at least ten times. Real-time events, essential limits and limits over 20 hours are exempt. Keep the draft.
SC 3.2.6, A: keep repeated help in the same relative order on every page, unless the user changes the view.
Guidance, not WCAG: use common words, explain a necessary term beside it and say what a number means. Do not ask people to calculate or remember a value from an earlier step. Do not move a control or list item unless the person caused it: hold a live list and offer the update.

# Environment

In forced colors, check focus, boundaries and selection, because shadows disappear.
Under `prefers-contrast: more`, measure again. Under `prefers-reduced-transparency`, opaque surfaces must still separate. Under `prefers-reduced-motion`, feedback must survive.
Test real or pseudo translations, `Intl` formats and right-to-left layout with logical properties. Mirror direction icons such as Back, but not brand marks or playback controls.

# Evidence

Match evidence to the claim, and record the platform, input, starting state, action and result. Label simulated failures and emulated settings.
The accessibility tree proves names, roles and states, not tab order or spoken output. A mobile browser profile does not prove device behavior.
Source hits are leads. Confirm them in the render or call them predictions: `outline: none`, an icon button without a name, a positive `tabindex`, `user-scalable=no` or `maximum-scale`, a placeholder as the label, a click handler on a `div`, a blocked paste, submit disabled until valid, `transition: all`, `100vw` or `100vh`, and physical left and right.

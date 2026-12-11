# States

Use Law 12 to find states, Law 13 to check how people reach them and Law 21 to test layout and targets. Choose rows the task, data and platform can produce. Check transitions too. A selected row can also have focus when a refresh fails. Use the platform equivalents of the web examples below.

## States

- Rest gives the baseline for comparison.
- Hover adds feedback where the pointer supports it. Use `@media (hover: hover)` for optional effects. A tap can leave `:hover` latched.
- Focus identifies the current control. A wrapper can use `:focus-within` to show focus inside it.
- Focus-visible (`:focus-visible`) follows the browser's judgment, including some pointer clicks. Keep the native indicator or provide an immediate visible replacement. Test keyboard focus separately from selection.
- Active (pressed) gives feedback during activation, before any wait for a response.
- Selected defaults still need a cue. Use native state where available. Match ARIA to the control, such as `aria-selected` for a tab, `aria-checked` for a custom checkbox, `aria-pressed` for a toggle button and `aria-current="page"` for the current link.
- Disabled controls need a visible reason when the cause is unclear. Native `disabled` removes supported form controls from tab order and form submission. [`aria-disabled="true"`](https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Reference/Attributes/aria-disabled) alone leaves behavior and focusability unchanged. Guard activation by pointer, keyboard and any form submission path. Keep the reason accessible without hovering.
- Read-only text fields use `readonly` to allow focus, selection, copy and submission while preventing edits.
- Loading keeps the action's name. Put progress beside the label or reserve the region's space with a skeleton. If you set `aria-busy`, clear it when the update ends, including on failure.
- Empty distinguishes first use from no matches. Offer a relevant next step, such as clearing filters.
- Partial results stay usable. Identify which part failed.
- Error identifies what failed, how to recover and which input survived. Keep valid entries.
- Success shows the result. Keep the only way to undo available beyond a timed confirmation.
- Offline distinguishes unsaved, queued and synced changes. Offer retry when safe.
- Stale data stays marked with the last successful refresh time.
- First-run guidance points to one action at a time.
- Announcements such as tips and banners can be dismissed when safe.

| Region                        | Transitions to consider                                                  |
| ----------------------------- | ------------------------------------------------------------------------ |
| Collection                    | Empty, one, many, loading, partial, stale, retry                         |
| Form field                    | Edit, invalid, correct, read-only, disabled                              |
| Async action                  | Pressed, pending, repeat attempt, failure, success                       |
| Menu, popover, dialog, drawer | Open, interact, cancel or commit, exit, resume                           |
| Disclosure                    | Open and closed, exposed natively or with `aria-expanded` on the trigger |
| Chart or map                  | Empty, loading, partial, stale, equivalent nonvisual access              |

## Data edges

- Zero items, and the empty state that has to exist for them.
- One item, against a grid or a layout composed around plural content.
- Two items, where a layout that works at one and at many still splits badly.
- Ten times the realistic count, for missing pagination, an unsticking sticky header and a collapse in render time.
- When text is truncated, keep rows aligned and let people read the full value by keyboard and touch. Wrap text needed to tell choices apart.
- One unbroken string, such as a 60-character ID or `Donaudampfschiffahrtsgesellschaft`.
- A very large number, a negative one, a zero and a null, each distinct on screen. Columns that align use `font-variant-numeric: tabular-nums`.
- A missing image, where a broken `src` leaves alt text sitting in a box sized for a picture. Every image declares its `width` and `height` or an `aspect-ratio`, so its box is held before it loads, and its alt text is its meaning or empty when it is decoration.
- Mixed-direction text: an LTR product name inside an RTL sentence, and an RTL name inside an LTR one.
- Emoji alone and mixed into a line, for the line-height jump and the truncation that splits a character.
- Diacritics and tall scripts, where a tight line-height or an `overflow: hidden` row clips the ascenders.

## Widths

[WCAG 2.2 SC 1.4.10](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html) checks reflow at 320 CSS px wide for vertically scrolling content or 256 CSS px high for horizontally scrolling content. Keep information and actions usable without scrolling both ways. Confine two-axis scrolling to parts whose use or meaning requires it, such as a map or a comparison grid. Reflow row-by-row reading where possible.

Exercise each region at its narrowest supported width, squeezed by a flex or grid sibling, on both sides of its breakpoint and at its widest. Try fixed containers side by side. Check for overflow, stretched controls and unbounded lines.

[SC 1.4.4](https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html) checks that text can grow to 200% without losing content or functionality. Captions and images of text are exceptions. Preserve zoom. Let controls grow with text, using `min-height` where needed.

Test full-width blocks with a scrollbar. `100vw` can overflow where `100%` fits. On mobile, check expanding browser bars, safe areas and the on-screen keyboard. Compare `dvh` for changing viewport height with `svh` for the smaller height. Cue more content with a visible scroll affordance or a glimpse of the next item.

## Inputs

Keep keyboard, pointer and touch available together where supported. Switch inputs midway through a task. Avoid inferring input from window width.

Keep reading order and [keyboard focus movement](https://www.w3.org/WAI/ARIA/apg/practices/keyboard-interface/) logical at every width. Prefer DOM order over positive `tabindex`. Use native buttons, links with `href` and inputs. A custom button needs a name, role, tab stop, Enter and Space. Use established primitives for composite widgets and test their own keys, such as arrows within a tab list.

Give dialogs a name and a reachable close control. A [modal dialog](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) keeps focus inside and makes the background inert. Focus the first useful field, the heading for long content or a safe choice before an irreversible action. Test Escape on the top layer. On close, return focus to the trigger or the next logical step. A nonmodal dialog leaves the page interactive and needs a keyboard route back to it.

With a pointer, check the entire visible target and its label. Keep decorative overlays from intercepting clicks. If a native input sits behind a custom surface, show focus on that surface.

On touch, keep actions discoverable without hover. For a custom [drag](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html), swipe or multi-finger gesture, provide a simple tap alternative unless the gesture is essential. For example, offer Move up and Move down to reorder. Check keyboard access separately. Preserve scrolling and pinch zoom outside any area that needs custom gesture handling.

For screen readers, name each control. Hide decorative icons and expose meaningful icons once. Reflect structure with headings, landmarks, lists, table headers and field groups. Distinguish navigation regions with different purposes. On a new client-side page, update the title and orient the user in the new view. Keep focus stable for inline updates.

Use `aria-describedby` for related help. Announce [status changes](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html) without moving focus, for example with `role="status"`. Reserve `role="alert"` for urgent interruptions. Check for missing or duplicate announcements.

In forms, keep visible labels, mark required fields visually and programmatically, allow paste and use relevant `autocomplete` and `inputmode` values. Let people submit to discover errors. Show the correction by each field and associate it with the input, for example with `aria-invalid="true"` and `aria-describedby`. If submission fails validation, focus the first invalid input or a summary with links to the fields. Clear resolved errors. Prevent duplicate writes while pending.

For video, caption speech, avoid autoplay with sound and show a poster before playback.

For voice control, ensure the [accessible name contains the visible label](https://www.w3.org/WAI/WCAG22/Understanding/label-in-name.html), preferably at the start. Try speaking it.

## Environment

- Check light and dark themes on the actual surfaces.
- In [forced colors](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/forced-colors), check focus, boundaries and selection when system colors replace authored colors and shadows disappear.
- Under `prefers-contrast: more`, measure contrast again and check subtle cues.
- Under `prefers-reduced-motion`, confirm that feedback survives the change in motion. See `motion.md`.
- Under `prefers-reduced-transparency`, check that opaque surfaces still separate.
- Try real translations or pseudo-localization. Short labels can double or shrink. Format numbers and dates for the locale with `Intl` or the platform equivalent.
- Test right-to-left layout, including mixed text. Use logical properties and check direction-sensitive icons such as Back. Preserve brand marks and the meaning of playback controls.

## Floors

Measure the hit area, including padding. Apply each standard in its own units.

- [WCAG 2.2 SC 2.5.8, AA](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) calls for 24 by 24 CSS px for pointer targets. Check exceptions for spacing, a compliant equivalent control on the same page, inline text, unmodified browser sizing and presentations that are essential or legally required.
- For the spacing exception, center a circle 24 CSS px in diameter on each undersized target's bounding box. It must overlap neither another target nor another such circle. In a row of 20px square targets, a 4px gap works.
- [SC 2.5.5, AAA](https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced.html) calls for 44 by 44 CSS px with its own exceptions. Spacing alone cannot qualify.
- [Apple](https://developer.apple.com/design/human-interface-guidelines/accessibility) lists a 44 by 44 pt default and 28 by 28 pt minimum on iOS and iPadOS. The macOS default is 28 by 28 pt.
- [Android](https://developer.android.com/guide/topics/ui/accessibility/apps) recommends at least 48 by 48 dp for touch.

Give frequent and risky actions extra room. Keep a small glyph centered inside a larger button or label with real minimum dimensions. If a pseudo-element expands the hit area, use the wrapper and test for overlaps and dead zones at the edges.

Check the whole focus indicator against each color it crosses, including gradients, images and hovered or selected fills. Verify that clipping, sticky bars and the keyboard leave the focused control visible and reachable.

## Evidence

Match evidence to the claim. Record the platform, input, starting state, action and observed result. Label simulations and state what remains unverified. A still can show an appearance. Behavior requires interaction. Judge visual direction against the brief and report it as an observation.

### Rendered

- Capture rest and hover on the same target. Try reaching and dismissing revealed content with both pointer and keyboard.
- Press Tab and Shift+Tab. Track actual focus and its visible indicator at each stop. Test widget keys, activation, dismissal and return focus.
- Inspect the accessibility tree for computed names, roles, states and descriptions. It cannot establish tab order or spoken output. To report announcements, run the flow with the named screen reader and platform.
- Exercise the relevant environment settings. Distinguish an OS preference from browser emulation and a manually forced style.
- Render the container widths and the reflow viewport above. A 1280 CSS px viewport at 400% browser zoom gives the 320 CSS px width equivalent.
- Test actual browser zoom through 200% and verify text growth and usability. Try large system text separately, including Dynamic Type or Android font scaling as applicable. Narrowing the viewport or forcing a 32px root font can expose layout problems. Neither proves zoom or system scaling.
- Tap targets and their edges, scroll and use gesture alternatives. A mobile browser profile tests emulation. Verify device-specific behavior such as keyboard insets, safe areas and touch conflicts on the target device.
- Use test data or intercepted responses for empty, one, many, slow, failed and offline states. Exercise retry and check what persists. Label simulated failures.
- Record motion or capture a timed sequence through interruption and completion.
- Measure geometry in the render. For an SVG with translation and axis-aligned scaling, map the artwork's `getBBox()` through `getScreenCTM()` and account for stroke. With rotation or skew, measure the transformed artwork itself. Transforming the corners of its original box gives only an estimate and cannot prove a miss. Check clipping and the visible ink. Use `Range.getClientRects()` for text layout boxes and the visible control's box for a filled or bordered control.
- For peers meant to align on the web, within 1 CSS px counts as aligned. Flag a difference of 2 CSS px or more as a `Near-miss` to investigate. For fractional gaps between the two, inspect rounding at another scale. Exclude deliberate optical offsets. On native surfaces use the platform's layout units and compare against local peers.
- For each region, list the edges most peers share, including start, icon center, label start, boxed control start, end and end-column center. Report each row that misses and its offset. Measure the glyph and label inside the fill of selected, hovered and focused rows too.
- For a repair, repeat the same steps and compare before and after captures, including accessibility snapshots when semantics changed.

### Source

Search hits are leads. Trace the active component, its defaults, overrides and handlers. Report only what the source establishes. Confirm effects in the render or flag them as predictions.

| Pattern                                   | What to verify                                               |
| ----------------------------------------- | ------------------------------------------------------------ |
| `outline: none` or `outline-none`         | Visible replacement during keyboard use and in forced colors |
| Icon-only button without `aria-label`     | Computed name, including `aria-labelledby` and hidden text   |
| Positive `tabindex`                       | Actual forward and reverse focus order                       |
| `user-scalable=no` or `maximum-scale`     | Effective zoom limits on the target browser and device       |
| `placeholder` without a nearby label      | Persistent visible label and accessible name                 |
| Click handler on `div` or `span`          | Actual control, role, name, tab stop and keyboard activation |
| Paste handler with `preventDefault`       | Whether a valid paste still inserts the expected value       |
| `disabled` until a form is valid          | How users discover errors and recover                        |
| `p-[13px]` or a raw value                 | Token and scale in context (`Off-scale`)                     |
| `space-x-*`, `space-y-*` or child margins | Gaps after wrapping or hiding an item (`Orphan inset`)       |
| Fixed breakpoint such as 768px            | Where this content breaks (`Device breakpoint`)              |
| Unusual `z-index` or many shadows         | Stacking and elevation in `material.md`                      |
| More than two font families               | Loaded fonts, fallbacks and intended roles (`Second family`) |
| Hardcoded SVG `fill` or `stroke`          | Theme and icon family consistency                            |
| Centered comparison text                  | Whether readers can scan comparable values                   |
| Physical `margin-left`, `left` or `pl-*`  | Reading direction and intended physical placement            |
| `100vw`, `100vh` or `h-screen`            | Overflow and browser bars                                    |
| `transition: all` or `transition-all`     | Properties that actually animate, per `motion.md`            |

Use counts to choose what to inspect. Six cards can suggest `Box in a box`, five pills in one region `Confetti`, one spacing value across two thirds of gaps `Monotone gap`, and a type scale with less than a twofold range `Flat field`. Each needs a demonstrated effect.

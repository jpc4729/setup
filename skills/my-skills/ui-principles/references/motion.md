# Values

Use the system's curves and durations first. These are starting values.
Enter with `cubic-bezier(0.23, 1, 0.32, 1)`, exit with `cubic-bezier(0.32, 0, 0.67, 0)`, move in view with `cubic-bezier(0.77, 0, 0.175, 1)` and open sheets with `cubic-bezier(0.32, 0.72, 0, 1)`. Use `ease` for color and `linear` for progress and spinners.
Hover, color or list row: 100 to 150ms. Press at `scale(0.96)`: 100 to 160ms. Tooltip or small popover: 125 to 200ms. Menu, select or icon swap: 150 to 250ms. Modal and backdrop: 200 to 250ms. Drawer, sheet or full-screen layer: 300 to 500ms. Marketing reveal: 400 to 800ms.
For a chart that changes layout, sort or scale, try about 1s in one or two simple steps, and keep the before and after values available without it. Change it at once when people re-sort often.

# Traps

Never use `transition: all`. A focus ring appears at once, with no fade.
Do not animate frequent actions, keyboard navigation, text or data being read (except the chart change above), or load decoration on a surface opened daily.
Wrap hover motion in `@media (hover: hover) and (pointer: fine)`, because a tap fires a false hover.
Add `will-change` only when a trace shows a gain, and remove it after.
Set the transform origin of a popover to its trigger, and check it again when the overlay flips.
Reverse on a second trigger instead of queueing. Cancel old callbacks, so an earlier exit cannot hide a reopened view.
In a drag, capture the pointer once it starts, ignore new touch points and damp past a boundary. A cancelled swipe keeps the draft. Always offer a visible alternative.
Never let an invisible element receive input or completion depend only on an animation event.

# Accessibility

SC 2.2.2, A: let people pause, stop or hide movement that starts by itself, lasts over five seconds and sits beside other content. Automatic updates beside other content need a way to pause, stop, hide or slow them, with no five-second allowance. Check the essential exceptions.
SC 2.3.1, A: never flash more than three times in a second.
Under `prefers-reduced-motion: reduce`, remove delays, parallax, autoplay and decorative loops, and replace slides, zooms and bounces with a fade or an instant change. Keep transforms that position content. Feedback, focus and the final state must survive.
Never communicate a change by motion alone. Add a persistent label, state or symbol that also works without color.

# Check

Interrupt, reverse and repeat each transition, in normal and reduced motion. State, focus and input must match the last request.
Read long frames in a performance profile. The frame budget is 16.7ms at 60Hz and 8.3ms at 120Hz.
Replay at 2x to 5x duration to find a bad curve, origin or crossfade. A still cannot show timing.

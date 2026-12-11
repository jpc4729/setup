# Motion

Law 19 rules motion. This sheet carries its numbers — curves, bands, properties, offsets and reduced motion — as starting bands for a product register. The Law decides whether the motion exists at all.

## Easing

Use the system's curves first. If it has none, try these examples and tune by watching the interaction.

```css
:root {
  --ease-decelerate: cubic-bezier(0.23, 1, 0.32, 1); /* enter */
  --ease-accelerate: cubic-bezier(0.32, 0, 0.67, 0); /* exit */
  --ease-both: cubic-bezier(0.77, 0, 0.175, 1); /* move in view */
  --ease-sheet: cubic-bezier(0.32, 0.72, 0, 1); /* drawers and sheets */
}
```

An accelerating curve starts slow, so it belongs only on motion the user has already stopped watching, and only inside the exit band below. A hover tint or a color change takes plain `ease`. Constant motion — a progress fill, a marquee, a spinner — takes `linear`, because progress that eases misreports itself.

Consider a spring for a gesture that can reverse mid-flight. Start with the platform or library's own settings. Verify that the moving object follows the hand, settles predictably and stays inside its intended bounds.

## Duration

Duration follows travel distance and element size. A short hop sits at the bottom of its band, a full-height slide at the top.

- Hover tint, background or color change, list row: 100–150ms.
- Press feedback, `scale(0.96)` on `:active`: 100–160ms.
- Tooltip and small popover: 125–200ms.
- Dropdown, select, menu, icon swap: 150–250ms.
- Modal and its backdrop: 200–250ms.
- Drawer, sheet, full-screen layer: 300–500ms on `--ease-sheet`.
- Marketing reveal and explanation: 400–800ms.

Treat durations as starting points. Check the first response to input, time until the next action is available and the total wait across repeated uses. Shorten or remove movement that delays work.

## Properties

Prefer `transform` and `opacity` for simple movement and fades. The engine, content and device determine the actual cost. [Profile the interaction](https://web.dev/articles/animations-guide) under representative load and inspect layout, paint and dropped frames.

- Name each transitioned property. Avoid `transition: all` pulling focus indicators or newly added properties into a transition.
- For an expanding region that moves its neighbors, compare a direct layout change with a short transition. Watch the reading position and check whether a target moves during input.
- Measure large blurs, shadows and clipping effects on the target device. Use `will-change` only when a trace shows an improvement and remove the hint when no longer needed.

## Enter and exit

Let the direction explain where a panel came from and how to return. Try a shorter exit when the next step is waiting. A direct state change can be the clearest choice.

- For an anchored popover, start near its final size and use the trigger as the transform origin. Check the origin again if the overlay flips sides. For a sheet, follow the edge it enters from.
- If staggering a reveal helps explain sequence, check the total time to the last item. Never delay a frequent action or let an invisible element receive input.
- An entering view needs a usable final state even if the animation is skipped.

## Interruption

Open and close a menu before its entrance completes. Reverse a toggle halfway through the transition. The visual state, focus and input behavior should all match the final request. Cancel obsolete callbacks so an earlier exit cannot hide a reopened view.

For swipe dismissal, use the platform's gesture behavior where possible. Test a slow drag, a short flick, reversing direction and scrolling inside the panel. A cancelled swipe must leave the draft intact. Offer a visible alternative.

- Take pointer capture once the drag starts, so the gesture survives the pointer leaving the element.
- Ignore new touch points while a drag is running, or switching fingers makes the element jump.
- Damp past a boundary with rising resistance rather than a wall.
- Reverse on a second trigger rather than queueing; a queued animation is the lock Law 19 names.
- With the Web Animations API, keep the animation handle so the interaction can cancel or reverse it.

## What not to animate

- Delays on frequent actions or keyboard navigation. Keep the result of every keystroke clear.
- Text the reader is reading, and data being read or compared in a work tool.
- Decoration on load, on a surface the user opens daily, which is Law 19's movement pointing at nothing.
- A scroll reveal on functional UI, which carries a brand register onto a product surface.
- Hover motion left ungated, since a tap fires a false hover. Wrap it in `@media (hover: hover) and (pointer: fine)`.
- A theme swap that transitions every surface at once. Scope any transition to the changed element and check contrast throughout.
- A focus ring, which appears on the frame focus lands. A ring that fades in lags every Tab press.
- A change communicated by motion alone. Add a persistent label, state or recognizable symbol that also works without color.
- An animation whose only purpose is to look alive.

## Reduced motion

Under [reduced motion](https://www.w3.org/WAI/WCAG22/Techniques/css/C39), remove nonessential motion. The example resets the offset and scale for a reveal. Keep structural transforms that position content.

```css
:root {
  --motion-offset: 8px;
  --motion-scale: 0.95;
}
@media (prefers-reduced-motion: reduce) {
  :root {
    --motion-offset: 0px;
    --motion-scale: 1;
  }
}
```

Remove delays, parallax, autoplay and decorative loops. A change can be instant. Check that feedback, focus and the final state survive with animation disabled. Completion must not depend solely on an animation event that may never fire.

## Evidence

The frame budget is 16.7ms at 60Hz and 8.3ms at 120Hz. A dropped frame is one missed deadline, and jank is a run of them.

- Record the interaction in the browser's performance profiler and read the long frames, rather than predicting from the property list.
- Step the animation frame by frame in the DevTools animations panel to catch timing drift between coordinated properties.
- Replay at 2× to 5× duration to see whether a curve stops abruptly, a `transform-origin` is wrong, or a crossfade shows two objects instead of one.
- Check touch-driven gestures on a target device. Label any emulated input or reduced-motion setting.
- Compare normal and reduced motion from the same starting state. Repeat with an interruption during the transition. A still cannot show timing or prove responsiveness.

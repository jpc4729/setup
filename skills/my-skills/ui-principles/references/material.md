# Depth

Use the product's elevation scale. The fallback levels are page, resting object, sticky or floating bar, popover and blocking dialog.
Raise blur, offset and alpha with the level, with one light direction. On a larger surface at the same level, raise the blur, not the alpha.
A larger `z-index` cannot escape an ancestor's stacking context. Check clipping, contexts and the portal destination first.
A background menu must not cover a dialog. The dialog's own picker must stay above it and receive input.
A border added on hover, selection or error must not move content.

# Lines

Declare hairlines in `px`, never `rem`. Keep 1px and lower the alpha, because `0.5px` vanishes in some engines. At `devicePixelRatio` 1.5, equal 1px lines can render at two weights.
A boundary that identifies a control or its state needs the contrast in `references/color.md`.
A decorative outline or shadow never replaces the focus indicator. Test it without shadows and in forced colors.
Alpha rings compound when nested. Drop the inner ones and separate by tone.

# Glass

Use glass only where content scrolls behind it, and never stack one light translucent surface on another.
Start with `blur(20px) saturate(180%)` over `oklch(1 0 0 / 0.6)`, or `oklch(0.2 0 0 / 0.6)` in dark. Keep the blur at or under 20px, because its cost grows with radius and area.
Measure contrast at the worst region. If it fails, raise the alpha toward `0.85` or put a scrim behind the text.
Under `prefers-reduced-transparency: reduce`, set an opaque background and `backdrop-filter: none`. In forced colors, remove the blur if needed and test a `Canvas` background with a system color border.
Start a modal scrim at `oklch(0 0 0 / 0.4)`, and keep a visible close or cancel action.

# Radius

Outer radius equals inner radius plus inset. When the inset is large, choose each on its own.
Fallback scale: badge 4px or a pill, control 6 to 8px, card 10 to 12px, panel or sheet 16 to 20px, full-bleed modal 24px or more.

# Dark

Show height by lightness, not shadow. Start near OKLCH L `0.18` and add `0.02` to `0.03` per level.
Add a ring of `0 0 0 1px oklch(1 0 0 / 0.08)`, or `0.13` on hover. Keep one soft shadow, under a dialog only.
Give each elevation token a light and a dark value, so no component branches on theme.

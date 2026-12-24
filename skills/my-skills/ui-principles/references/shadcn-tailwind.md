# Before you edit

The installed version decides. Read `components.json`, the local component, its base primitive and the theme before you use any prop, state selector or utility. These notes come from the September 2026 `base-nova` registry, Tailwind CSS 4.3.3 and lucide-react 1.31. In a v3 project, follow its existing config.
Preview registry changes. Never overwrite components, switch bases or migrate styles as part of a visual fix without the user's approval.
Change a shared component only when the fix belongs everywhere it is used, and check a second use.
Radix composes with `asChild` and Base UI with `render`. The custom element must forward props and ref.
A state selector for another base may never match, so inspect the rendered attributes.

# Components

Item is for display rows and Field for controls. `variant="outline"` on every Item boxes each row.
Set `data-invalid` on the Field and `aria-invalid` on the control. `orientation="responsive"` follows the `FieldGroup` container width. Keep the `Field` gap smaller than the `FieldGroup` gap.
Card already has a ring and no shadow. Avoid a Card in a Card, or inside `SidebarInset` with `variant="inset"`.
Dialog, Sheet and Drawer each need a Title, with `className="sr-only"` where it is not shown.
Alert Dialog is for irreversible actions. Name the verb and object, such as “Delete 3 invoices”. `size="sm"` centers its header at every width and `default` below `sm`, so left-align a consequence people must read.
The Base UI build ships its own Toast. Radix and React Aria builds use Sonner. A toast that holds the only undo must not expire on a timer. Never put a fact needed later only in a toast.
Tooltip has no delay by default, so add a short one. It never replaces the accessible name of an icon button.
Toggle Group needs `spacing={0}` to join its items.
Accordion opens one section at a time by default on Base UI and with `type="single"` on Radix. Use one Collapsible per section where people compare.
Hover Card and Context Menu do not work on touch, so repeat their content or actions elsewhere. Navigation Menu panels must also work on tap.
A menu trigger with only an `Ellipsis` needs a name such as “More actions for invoice 42”. Separate destructive items and use `variant="destructive"`.
A pending Button keeps its label and uses `aria-disabled` if focus must stay. The handler must block repeats and restore on failure.
A carousel that moves by itself needs a visible pause control, and a Drawer needs a visible alternative to the swipe.
A collapsed Sidebar must keep each destination's name, and row actions must work without hover.
A Chart needs direct labels or a key, and an accessible table or summary besides its tooltip.

# Theme

Tailwind v4 is configured in CSS. Put tokens in the file that `info --json` names as `tailwindCssFile`, never in a second stylesheet.
Give each status token a light and a dark value, so no call site carries `dark:`:

```css
:root {
  --success-tint: oklch(96.2% 0.044 156.743);
  --success-ink: oklch(52.7% 0.154 150.069);
}
.dark {
  --success-tint: oklch(26.6% 0.065 152.934);
  --success-ink: oklch(87.1% 0.15 154.449);
}
@theme inline {
  --color-success-tint: var(--success-tint);
  --color-success-ink: var(--success-ink);
}
```

The `neutral` base has chroma 0. For a tint, use `zinc` or `mist` beside blue, `mauve` beside violet or pink, `olive` beside green, `stone` or `taupe` beside a warm accent. `--surface` stays at chroma 0, so retint it too.
There is no link token, and `--primary` is near-black. Add `--link` and use `text-link underline decoration-1 underline-offset-[0.15em] hover:decoration-2`.
Every radius derives from `--radius`, `0.625rem`, from `sm` at 0.6 times to `4xl` at 2.6 times. Inside `rounded-xl p-2`, use `rounded-[calc(var(--radius-xl)-0.5rem)]`.
Use one icon family, set as `iconLibrary` in `components.json`.
`data-icon="inline-start"` or `"inline-end"` on a glyph in a Button, Badge or Toggle trims the padding on that side.

# Utilities

The stock focus ring is a box-shadow with `outline-none`, so it vanishes in forced colors. Replace that `outline-none` with `focus-visible:outline-hidden`, which paints a 2px outline there.
`motion-reduce:` changes only the utility it prefixes.
Use `@container` and `@md:` for a region, and `md:` only for the page frame. Name nested containers, such as `@container/rail` with `@sm/rail:grid-cols-4`. Sizes run from `@3xs` at 16rem to `@7xl` at 80rem.
Use parent `gap-*`, not `space-*` or child margins, which break after wrapping.
Add `min-w-0` to a flex child that must shrink and `shrink-0` to its icon. Make a `truncate` value readable by keyboard and touch.
Use logical utilities such as `ps-*`, `me-*` and `border-s`.
Keep `text-xs` as the smallest text, and put `text-right tabular-nums` on compared cells and `text-right` on their header.

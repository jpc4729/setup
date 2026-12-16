# Translate a rendered UI into Paper

Read the rendered UI, translate its CSS to inline JSX styles and bind values to the file's tokens. The browser snippet was tested on 2026-09-24. Verify each section after writing it to Paper.

## 1 · Read the rendered UI, never the source

Web. Open the route at the board's viewport in a headless browser, and evaluate the snippet below with the screen's root selector. It returns the page's CSS variables and, for every visible element: its box relative to the root, its non-default layout and paint styles, its text with its text style, its `::before` and `::after` content, and inline SVG. Computed values arrive resolved: `rem`, `em`, `calc()` and `var()` come back as px and colours, grid tracks as px. _Tested._

```js
(() => {
  const root = document.querySelector("#app"); // the screen's root selector
  const origin = root.getBoundingClientRect();
  const DEFAULTS = {
    display: "",
    flexDirection: "row",
    flexWrap: "nowrap",
    rowGap: "normal",
    columnGap: "normal",
    alignItems: "normal",
    justifyContent: "normal",
    alignSelf: "auto",
    flexGrow: "0",
    flexShrink: "1",
    flexBasis: "auto",
    gridTemplateColumns: "none",
    position: "static",
    top: "auto",
    left: "auto",
    minWidth: "auto",
    maxWidth: "none",
    paddingTop: "0px",
    paddingRight: "0px",
    paddingBottom: "0px",
    paddingLeft: "0px",
    marginTop: "0px",
    marginRight: "0px",
    marginBottom: "0px",
    marginLeft: "0px",
    backgroundColor: "rgba(0, 0, 0, 0)",
    backgroundImage: "none",
    borderTopWidth: "0px",
    borderRadius: "0px",
    boxShadow: "none",
    opacity: "1",
    overflow: "visible",
  };
  const TEXT = [
    "color",
    "fontFamily",
    "fontSize",
    "fontWeight",
    "lineHeight",
    "letterSpacing",
    "textTransform",
    "textAlign",
  ];
  const pick = (cs, keys, all) =>
    Object.fromEntries(
      keys.map((k) => [k, cs[k]]).filter(([k, v]) => all || (v !== DEFAULTS[k] && !(k === "minWidth" && v === "0px"))),
    );
  const walk = (el) => {
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") return null;
    const r = el.getBoundingClientRect();
    const node = {
      tag: el.localName,
      box: [r.x - origin.x, r.y - origin.y, r.width, r.height].map(Math.round),
      style: pick(cs, Object.keys(DEFAULTS)),
    };
    const label =
      el.getAttribute("aria-label") ||
      el.dataset.testid ||
      (typeof el.className === "string" && el.className.split(" ")[0]);
    if (label) node.name = label;
    const text = [...el.childNodes]
      .filter((n) => n.nodeType === 3)
      .map((n) => n.textContent.trim())
      .filter(Boolean)
      .join(" ");
    if (text) Object.assign(node, { text, textStyle: pick(cs, TEXT, true) });
    const pseudo = ["::before", "::after"]
      .map((at) => [at, getComputedStyle(el, at)])
      .filter(([, p]) => !["none", "normal"].includes(p.content))
      .map(([at, p]) => ({ at, content: p.content, color: p.color, marginRight: p.marginRight }));
    if (pseudo.length) node.pseudo = pseudo;
    if (el.localName === "svg") return Object.assign(node, { svg: el.outerHTML });
    const children = [...el.children].map(walk).filter(Boolean);
    if (children.length) node.children = children;
    return node;
  };
  const rootStyle = getComputedStyle(document.documentElement);
  const vars = Object.fromEntries(
    [...rootStyle].filter((k) => k.startsWith("--")).map((k) => [k, rootStyle.getPropertyValue(k).trim()]),
  );
  return JSON.stringify({ viewport: [innerWidth, innerHeight], vars, tree: walk(root) });
})();
```

- Values come from the output, never from a screenshot. The box gives the geometry; the style gives the values.
- A real screen returns a lot. Run it per section — header, list, dock — and author that section.

Native. There is no DOM, so the two halves come from two places.

- Styles and spacing come from the theme and the view code: asset catalogs and `Color`/`Font` extensions in Swift, `MaterialTheme` and modifiers in Compose, `StyleSheet` and theme objects in React Native.
- Frames come from the platform's inspector: `adb shell uiautomator dump` lists every Android view's bounds in pixels (divide by the density for dp); on iOS, the Xcode view debugger or an XCUITest element's `frame`.
- A React Native app that also builds for the web takes the web path.
- Verify with a simulator screenshot at the board's viewport, side by side (`review.md`, Checking an implementation). A screenshot verifies; it never measures.

## 2 · Translate to what Paper accepts

`write_jsx` takes inline style objects with camelCase keys, e.g. `<div layer-name="Actions" style={{ display: "flex", gap: "var(--spacing-sm)" }} />`. Translate source CSS before writing. Avoid `margin`, `display: grid`, `display: inline` and tables. Use `display: block` only for simple elements. Check the result with audit C6.

- `margin` → the parent's `gap` between siblings, or the parent's padding at its edges. `margin: 0 auto` → the parent's `justify-content: center`, or `align-self: center`. A negative margin → `position: absolute` for decoration, or a restructure.
- `display: grid` → flex. The rows become a column of flex rows. Equal tracks (`1fr 1fr`) → children with `flex: 1`. Fixed tracks → `width` plus `flex-shrink: 0`. A wrapping card grid → `flex-wrap: wrap` with the resolved track width on each child. A spanning cell → a nested group.
- `display: inline`, `inline-block` or `inline-flex` on a container → `display: flex` in a row with `align-items: center`. Paper gives text nodes `inline-block` on its own; that is not a defect.
- Mixed-style runs belong in one text node, e.g. `Pay <span style={{ fontWeight: 700 }}>now</span>`. Use only the guide's inline text styles. For an existing Text node, inspect `get_jsx` first. `update_styles` restyles all spans. To change one run, send the complete inner HTML to `set_text_content`, e.g. `Pay <span style="font-weight: 700">now</span>`. For text controlled by a prop, use `update_props`.
- `<table>` → a column of flex rows. Every cell is a fixed-width slot (`width` plus `flex-shrink: 0`), the last one `flex: 1` (L7).
- For controls such as buttons, set the border, background, padding and text explicitly. Check the placeholder and its opacity against the product.
- `::before` and `::after` → a real element in that position: a bullet, an icon, a divider.
- Verify SVG `currentColor`, especially in supplied slots. If inheritance fails, set `fill` or `stroke` explicitly with the appropriate `var(--token)`.
- An SVG sprite (`<use href="#id">`) → inline the symbol's paths.
- `position: fixed` or `sticky` → the last child of a flex-column artboard, with the scrolling area before it at `flex: 1`; or `position: absolute` at the edge.
- A scroll area → `overflow: clip` at the fold. The scrolled state is another board.
- Convert `line-height: normal` to the measured height of one line in px. For a unitless source value, calculate the line height and use an explicit px string.
- Check `textOverflow: "ellipsis"`, `rotate`, `aspectRatio`, `outline` with `outlineOffset`, `flexWrap`, `minWidth`, `maxWidth` and percentage widths against the product.

## 3 · Sizing intent: fill, hug or fixed

Express the layout intent in JSX. Convert CSS names such as `flex-shrink` to `flexShrink` in each `style` object.

- Fill — `flex: 1` along the parent's axis, `align-self: stretch` across it, or `width: 100%`. A page's content column, a list row, a field.
- Hug — no width; the content sizes it. A button, a chip, a label.
- Fixed — `width` and `height` in px with `flex-shrink: 0`. Only where the product is fixed: an icon, an avatar, a control with a set size, the artboard itself.
- Limits — `min-width` and `max-width` wherever the code has them. A page column capped at 1200px carries `max-width: 1200px`.
- Read the intent from the snippet's `flexGrow`, `alignSelf` and `maxWidth`, or from the code's CSS. Never from the box: it reports every size as resolved pixels.

## 4 · Values to tokens

- Match type, name, role and source before binding `var(--token)`. Equal measurements can have different purposes.
- In a mirrored file, the token descriptions are the map between the two naming schemes. Each starts with `code: <path>#<name>`: `code: src/styles/theme.css#--brand-500`, `code: tailwind.config.ts#colors.primary.DEFAULT`. Match a computed value to the snippet's `vars`, then the variable to the token whose description names it.
- A value with no token: in a mirrored file, Paper's tokens mirror the code's, so a value the code hardcodes stays a literal and is a finding for the code, and a wave 2 agent reports a missing token to wave 1 instead of creating it (`code-to-design.md`). In a design-led file, a value repeated for the same purpose becomes a token (L6).

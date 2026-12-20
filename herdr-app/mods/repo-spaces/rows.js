// Stateless controls for the full sidebar and compact rail.
import { div, svg, image } from "gpui-kit";
import { h_flex, Button } from "gpui-base";
import { run } from "herdr";
import { counts } from "./model.js";
import { icon, tone, countTip } from "./menus.js";

/** @import { Context } from "gpui-kit" */
/** @import { Program, SpaceInfo } from "herdr" */
/** @import { Container, Kid } from "./model.js" */
/** @import { Palette } from "./menus.js" */
/** @import { Git } from "./git-state.js" */
/** @typedef {(cx: Context) => void} RowAction */
/** @typedef {{icon: string, tip: string, start: RowAction, on?: boolean, spin?: boolean, size?: number}} RowButton */

/** @param {Palette} t @param {string} hint */
export function search(t, hint) {
  return h_flex().flex_none().px(8).child(h_flex().id("repo-search").h(28).flex_1().min_w(0).items_center().px(9).gap(8).rounded(7)
    .role("button").accessibility_label("Search or run").cursor_pointer()
    .bg(t.hover).text_color(t.dim).hover((s) => s.bg(t.selected).text_color(t.foreground))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => run("app.palette"))
    .child(image("frame/welcome/herdr.png").size(16).rounded(4).flex_none())
    .child(div().flex_1().min_w(0).truncate().text_size(12.5).child("Search or run"))
    .when(Boolean(hint), (el) => el.child(div().flex_none().text_size(11).child(hint))));
}

// A level's indent is a chevron and its gap, so a row's label starts under its parent's.
// Every row of the list has one height.
export const ROW_HEIGHT = 26;
/** @param {number} depth */
export const pad = (depth) => 8 + 18 * depth;

// The tool's logo from the app's program table, as in the shipped agents mod: a
// one-color glyph or a picture. With none, a blank of its width keeps titles in line.
/** @param {Program} program @param {Palette} t */
export function logo(program, t) {
  if (!program?.icon) return div().w(13).flex_none();
  return program.tint ? svg(program.icon).size(13).flex_none().text_color(t.muted) : image(program.icon).w(13).h(13).flex_none();
}

/** @param {string} name */
export const chromeIcon = (name) => `mods/workspace-chrome/${name}.svg`;

// A button at the right of a row, with the svg `icon` at `size` px, that runs
// `start(cx)` on a click and leaves the row folded or not. `on` marks it
// while what it opens is open. `tip` is both its tooltip and what a screen
// reader announces. A `spin` one spins in place of its icon and still works.
/** @param {string} id @param {RowButton} button @param {Palette} t */
export function rowButton(id, { icon, tip, start, on = false, spin = false, size = 12 }, t) {
  return Button.new(id).size(20).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer()
    .text_color(on ? t.foreground : spin ? t.muted : t.dim)
    .hover((st) => st.bg(t.hover).text_color(t.foreground))
    .focus((st) => st.bg(t.hover).text_color(t.foreground))
    .when(on, (el) => el.bg(t.hover))
    .tooltip(tip).accessibility_label(tip)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => { cx.stop_propagation(); start(cx); })
    .child(spin ? svg(chromeIcon("spinner")).size(12).spin(900) : svg(icon).size(size));
}

// A row's chevron, a button that folds or unfolds it with `fold(cx)`. Its
// 19 px target takes 4 px of the row's padding and gap on each side of the
// 11 px icon, so the label stays where it was.
/** @param {string} id @param {boolean} folded @param {RowAction} fold @param {Palette} t */
export const foldButton = (id, folded, fold, t) => {
  const tip = folded ? "Unfold" : "Fold";
  return div().id(`fold-${id}`).w(19).h(20).mx(-4).flex_none().flex().items_center().justify_center().rounded(4).cursor_pointer()
    .text_color(t.dim).hover((st) => st.text_color(t.foreground))
    .role("button").tooltip(tip).accessibility_label(tip)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => { cx.stop_propagation(); fold(cx); })
    .child(svg(chromeIcon(`chevron-${folded ? "right" : "down"}`)).size(11));
};

// A checkout row's changes dot, muted like its count chip, while its tracked files have changes.
/** @param {string} id @param {Palette} t */
export const changesDot = (id, t) =>
  div().id(`changes-${id}`).flex_none().px(2).text_size(10).text_color(t.muted)
    .tooltip("Uncommitted changes to tracked files").child("●");

// A checkout row's count chip, muted like the other row chips. Not clickable.
/** @param {string} id @param {Git} git @param {string[]} parts @param {Palette} t */
export const countChip = (id, git, parts, t) =>
  h_flex().id(`git-${id}`).h(20).flex_none().px(4).gap(4).items_center().rounded(6).text_size(11)
    .tooltip(countTip(git))
    .text_color(t.muted).children(parts.map((part) => div().child(part)));

// In place of the chip, a failure or a pull that stopped: `tip` says which,
// and a click opens the git output.
/** @param {string} id @param {string} tip @param {() => void} open @param {Palette} t */
export const alertButton = (id, tip, open, t) =>
  Button.new(id).size(20).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer()
    .text_color(t.blocked).hover((st) => st.bg(t.hover)).focus((st) => st.bg(t.hover))
    .tooltip(tip).accessibility_label(tip)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => { cx.stop_propagation(); open(); })
    .child(svg("mods/repo-spaces/triangle-alert.svg").size(12));

// A separator line between a menu's groups.
/** @param {Palette} t */
export const menuLine = (t) => div().mx(7).my(4).h(1).flex_none().bg(t.border);

// A dim one-line row under a place's live sessions, about its saved sessions.
/** @param {string} id @param {string} text @param {number} depth @param {Palette} t */
export const savedNote = (id, text, depth, t) =>
  div().id(id).h(ROW_HEIGHT).flex_none().pl(pad(depth)).pr(8).flex().items_center().text_size(12).text_color(t.dim)
    .child(div().flex_1().min_w(0).truncate().child(text));

// What a folded row shows of its sessions: the most urgent state, sub-agents
// included, and the count.
/** @param {Container} row @param {Palette} t */
export function summary({ status, count }, t) {
  return [
    div().flex_none().text_color(tone(t, status)).child(icon(status)),
    div().flex_none().text_size(11.5).text_color(t.dim).child(String(count)),
  ];
}

// A session's herd: how many of its sub-agents, at all depths, are in each
// state, most urgent first.
/** @param {Kid[]} kids @param {Palette} t */
export const herd = (kids, t) => counts(kids)
  .map(([s, n]) => div().flex_none().text_size(11).text_color(tone(t, s)).child(`${icon(s)}${n}`));

// What a screen reader announces for a herd's chip, such as
// "Hide 3 sub-agents: 1 blocked, 2 working".
/** @param {Kid[]} kids @param {boolean} open */
export function herdLabel(kids, open) {
  const states = counts(kids).map(([s, n]) => `${n} ${s}`).join(", ");
  const noun = kids.length === 1 ? "sub-agent" : "sub-agents";
  return `${open ? "Hide" : "Show"} ${kids.length} ${noun}${states ? `: ${states}` : ""}`;
}

// A sub-agent's tree lines, as the shipped agents mod draws them: one cell per
// level, a "│" as a left border, and a "├" or "└" as a left and bottom border with
// a round corner. A cell starts 4 px above its row and ends at the row's middle.
// With the row's 6 px gap, each level is 18 px wide, the same as a level's indent.
/** @param {string[]} lines @param {Palette} t */
export const treeLines = (lines, t) => lines.map((l, i) =>
  div().self_start().mt(-4).w(9).h(4 + ROW_HEIGHT / 2).flex_none()
    .when(i < lines.length - 1, (el) => el.mr(3))
    .when(Boolean(l), (el) => el.border_l(1.5).border_color(t.input))
    .when(l === "└" || l === "├", (el) => el.border_b(1.5).rounded_bl(6)));

// The waiting line: how many sessions and sub-agents are blocked or done, by
// state; a click shows the next one. The rail shows the most urgent state and
// the total. None while nothing waits.
/** @param {[string, number][]} n @param {boolean} collapsed @param {Palette} t @param {() => void} next */
export function waitingLine(n, collapsed, t, next) {
  if (n.length === 0) return [];
  const tip = `Go to next waiting (${n.map(([s, c]) => `${c} ${s}`).join(", ")})`;
  const line = h_flex().id("waiting").h(24).flex_none().items_center().rounded(6).cursor_pointer().text_size(12)
    .tooltip(tip)
    .hover((st) => st.bg(t.hover))
    .on_click(next);
  if (collapsed) {
    const total = n.reduce((sum, [, c]) => sum + c, 0);
    return [h_flex().flex_none().justify_center().child(line.w(32).justify_center().text_color(tone(t, n[0][0])).child(`${icon(n[0][0])}${total}`))];
  }
  return [line.mx(8).px(8).gap(6)
    .children(n.map(([s, c]) => div().flex_none().text_color(tone(t, s)).child(`${icon(s)} ${c}`)))
    .child(div().text_color(t.dim).child("waiting"))];
}

// The rail: one number per space in list order, with its state.
/** @param {string[]} order @param {Map<string,SpaceInfo>} byId @param {Palette} t */
export function compact(order, byId, t) {
  return order.map((id, n) => {
    const s = byId.get(id);
    return h_flex().flex_none().justify_center().child(h_flex()
      .id(`space-${s.id}`).relative().w(32).h(26).rounded(6).justify_center().items_center()
      .tooltip(s.name)
      .when(s.active, (el) => el.bg(t.selected))
      .when(!s.active, (el) => el.hover((st) => st.bg(t.hover)))
      .on_click(() => run("space.select", { id: s.id }))
      .child(div().text_color(s.active ? t.foreground : t.muted).child(String(n + 1)))
      .child(div().absolute().right(5).text_color(tone(t, s.status)).child(s.status === "blocked" || s.status === "done" ? "●" : "·")));
  });
}

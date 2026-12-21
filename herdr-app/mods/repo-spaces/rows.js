// Stateless controls for the full sidebar and compact rail.
import { div, svg, image } from "gpui-kit";
import { h_flex, v_flex, Button, Scrollbar } from "gpui-base";
import { run, settings } from "herdr";
import { counts, placeName } from "./model.js";
import { chromeIcon, countTip, spacesIcon } from "./menus.js";
import { stateDetail, statusOrder, urgency } from "./live.js";
import { dot, logo, number, stateIcon, symbol, total } from "./status.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { SpaceInfo } from "herdr" */
/** @import { Group, Kid, Place, Row, WaitingItem } from "./model.js" */
/** @import { RowFocus } from "./focus.js" */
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
export const pad = (depth) => 6 + 17 * depth;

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

// The edits pencil distinguishes tracked changes from session status.
/** @param {string} id @param {Palette} t */
export const pencil = (id, t) =>
  div().id(`changes-${id}`).flex_none().text_color(t.muted)
    .tooltip("Uncommitted changes to tracked files").child(symbol("square-pen", 12));

// A checkout row's count chip, muted like the other row chips. Not clickable.
/** @param {string} id @param {Git} git @param {string[]} parts @param {Palette} t */
export const countChip = (id, git, parts, t) =>
  h_flex().id(`git-${id}`).h(20).flex_initial().min_w(0).overflow_hidden().gap(3).items_center().text_size(11)
    .tooltip(countTip(git))
    .text_color(t.muted).children(parts.map((part) => div().child(part)));

// A failure or stopped pull opens the Git output.
/** @param {string} id @param {string} tip @param {() => void} open @param {Palette} t */
export const alertButton = (id, tip, open, t) =>
  Button.new(id).size(20).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer()
    .text_color("#F0BB66").hover((st) => st.bg(t.hover)).focus((st) => st.bg(t.hover))
    .tooltip(tip).accessibility_label(tip)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => { cx.stop_propagation(); open(); })
    .child(svg(spacesIcon("triangle-alert")).size(12));

// Leave 8 px at each window edge, in the same logical units as the popup.
/** @param {number} preferredWidth */
export function popupSize(preferredWidth) {
  const { width, height } = window.viewport_size(), zoom = Number(settings().zoom) || 1;
  return { width: Math.min(preferredWidth, Math.max(0, width / zoom - 16)), height: Math.max(0, height / zoom - 16) };
}

// In a height-limited popup the built-in scrollbar can report the viewport
// as the full content height. A separate bar tracks the actual rows.
/** @param {string} id @param {number} height @param {import("gpui-base").ScrollHandle} scroll @param {Element[]} body */
export function menuList(id, height, scroll, body) {
  return div().relative().min_h(0)
    .child(v_flex().id(id).max_h(Math.max(0, height)).min_h(0).overflow_y_scroll().track_scroll(scroll).children(body))
    .child(Scrollbar.vertical(id).absolute().inset_0().mode("always"));
}

// A separator line between a menu's groups.
/** @param {Palette} t */
export const menuLine = (t) => div().mx(7).my(4).h(1).flex_none().bg(t.border);

// A dim one-line row under a place's live sessions, about its saved sessions.
/** @param {string} id @param {string} text @param {number} depth @param {Palette} t */
export const savedNote = (id, text, depth, t) =>
  div().id(id).h(ROW_HEIGHT).flex_none().pl(pad(depth)).pr(8).flex().items_center().text_size(12).text_color(t.dim)
    .child(div().flex_1().min_w(0).truncate().child(text));

/** @param {Row} row */
export function unreported(row) {
  if (!row.kids || row.program?.agent) return "circle-help";
  return row.terminal ? "square-terminal" : "panels-top-left";
}

// A shell with children has a mixed summary but keeps its own terminal icon.
/** @param {Row[]} rows */
function unreportedGroup(rows) {
  const kinds = new Set(rows.map((x) => x.kids?.length ? "circle-help" : unreported(x)));
  return kinds.size === 1 ? kinds.values().next().value : "circle-help";
}

/** @param {Group | Place} row */
function summaryTitle(row) {
  const parts = ["places" in row && total(row.places.length, "worktree"), total(row.count, "session"), total(row.subagents, "sub-agent")];
  return parts.filter(Boolean).join(" · ");
}

/** @param {Group | Place} row */
export function summaryDetail(row) {
  const states = statusOrder.filter((key) => row.totals[key ?? "unreported"])
    .map((key) => `${stateDetail(key)} ${row.totals[key ?? "unreported"]}`);
  return [summaryTitle(row), states.join(" · ")].join("\n");
}

/** @param {Group | Place} row @param {string} tip @param {RowAction} activate @param {RowFocus} focus @param {Palette} t */
export function summary(row, tip, activate, focus, t) {
  const entries = "places" in row ? row.places.flatMap((x) => x.entries) : row.entries;
  const id = `summary-${row.id}`;
  // Stop the press inside the key target so releasing focus cannot cancel the click.
  const button = h_flex().id(id).flex_none().h(20).items_center().rounded(4).cursor_pointer()
    .hover((s) => s.bg(t.selected)).role("button").tooltip(tip).accessibility_label(`Show waiting in ${row.label}\n${tip}`)
    .child(h_flex().id(`click-${id}`).h_full().gap(4).items_center()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); activate(cx); })
      .child(stateIcon(row.status, row.status ? undefined : unreportedGroup(entries))).child(number(row.count)).child(dot(row.status)));
  return focus.focusable(button, id, { activate }, t, tip);
}

const WAITING_ROW_HEIGHT = 60;

/** @param {WaitingItem} item @param {boolean} active @param {RowAction} pick */
function waitingRow({ key, row, path }, active, pick) {
  const detail = `${row.detail}\n${path}`;
  return v_flex().id(`waiting-${key}`).h(WAITING_ROW_HEIGHT).flex_none().px(12).py(10).gap(4).cursor_pointer()
    .role("menu_item").tooltip(detail).accessibility_label(detail)
    .when(active, (el) => el.bg("#303135").aria_active_descendant())
    .hover((s) => s.bg("#38393D"))
    .on_click((_e, cx) => { cx.stop_propagation(); pick(cx); })
    .child(h_flex().items_center().gap(8)
      .child(stateIcon(row.status))
      .child(logo(row.program, "#DADBDF"))
      .child(div().flex_1().min_w(0).truncate().text_size(13).font_medium().text_color("#F3F3F4").child(row.title))
      .child(dot(row.status))
      .child(div().flex_none().text_size(11).font_medium().text_color("#DADBDF").child(row.status === "blocked" ? "Needs you" : "Unread")))
    .child(h_flex().items_center().gap(5).pl(41)
      .child(symbol("git-branch", 12).text_color("#A5A7AA"))
      .child(div().flex_1().min_w(0).truncate().text_color("#BFC0C6").child(path))
      .child(svg(chromeIcon("chevron-right")).size(12).flex_none().text_color("#CED0D4")));
}

/** @param {Group | Place} row @param {WaitingItem[]} items @param {string} selected @param {import("gpui-base").ScrollHandle} scroll
 * @param {(key: string, cx: Context) => void} pick @param {RowAction} close */
export function waitingList(row, items, selected, scroll, pick, close) {
  const { width, height } = popupSize(312);
  // Reserve a full row before adding the title, then the totals and footer.
  const spare = height - 2 - WAITING_ROW_HEIGHT;
  const fullHeader = 60, shortHeader = 34, footer = 37;
  const showTotals = spare >= fullHeader + footer;
  const header = showTotals ? fullHeader : spare >= shortHeader ? shortHeader : 0;
  const listHeight = Math.min(5 * WAITING_ROW_HEIGHT, height - 2 - header - (showTotals ? footer : 0));
  const group = "places" in row;
  const name = group ? row.label : placeName(row);
  const { working, idle } = row.totals;
  const body = items.map((item) => waitingRow(item, item.key === selected, (cx) => pick(item.key, cx)));
  if (!body.length) body.push(h_flex().h(WAITING_ROW_HEIGHT).px(12).items_center().child("Nothing waiting"));
  return v_flex().id("waiting-menu").w(width).rounded(10).overflow_hidden().shadow_lg()
    .bg("#242527").border_1().border_color("#494B4F").text_color("#CCCCCC").text_size(12).line_height("18px")
    .role("menu").accessibility_label(`Waiting in ${name}\n${summaryDetail(row)}`)
    .when(header > 0, (frame) => frame.child(v_flex().id("waiting-header").h(header).flex_none().px(12).pt(showTotals ? 11 : 7).gap(2).border_b(1).border_color("#444649")
      .child(h_flex().h(18).items_center().gap(7)
        .child(symbol(group || !row.branch ? "folder" : "git-branch"))
        .child(div().flex_1().min_w(0).truncate().font_semibold().text_size(14).text_color("#F3F3F4").child(name))
        .child(div().id("close-waiting").size(20).mr(-3).flex_none().flex().items_center().justify_center()
          .role("button").accessibility_label("Close").cursor_pointer().text_color("#B9BBBE").hover((s) => s.text_color("#FFFFFF"))
          .on_click((_e, cx) => { cx.stop_propagation(); close(cx); }).child(svg(chromeIcon("x")).size(14))))
      .when(showTotals, (el) => el.child(div().truncate().text_color("#B7B8BC").child(summaryTitle(row))))))
    .child(menuList("waiting-list", listHeight, scroll, body))
    .when(showTotals, (frame) => frame.child(h_flex().id("waiting-footer").h(footer).flex_none().px(12).gap(7).items_center().border_t(1).border_color("#444649")
      .when(working > 0, (el) => el.child(stateIcon("working")).child(`${working} working`))
      .when(idle > 0, (el) => el.child(stateIcon("idle")).child(`${idle} idle`))
      .child(div().flex_1()).child(div().flex_none().text_size(11).text_color("#ACADB0").child("Esc to close"))));
}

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
// Cap indentation at three lines so the title and controls fit in narrow rows.
/** @param {string[]} lines @param {Palette} t */
export const treeLines = (lines, t) => lines.slice(-3).map((l, i, visible) =>
  div().self_start().mt(-4).w(9).h(4 + ROW_HEIGHT / 2).flex_none()
    .when(i < visible.length - 1, (el) => el.mr(3))
    .when(Boolean(l), (el) => el.border_l(1.5).border_color(t.input))
    .when(l === "└" || l === "├", (el) => el.border_b(1.5).rounded_bl(6)));

// The waiting line: how many sessions and sub-agents are blocked or done, by
// state; a click shows the next one. The rail shows the most urgent state and
// the total. None while nothing waits.
/** @param {[string, number][]} n @param {boolean} collapsed @param {Palette} t @param {() => void} next */
export function waitingLine(n, collapsed, t, next) {
  if (n.length === 0) return [];
  const tip = `Go to next waiting (${n.map(([s, c]) => `${c} ${s === "done" ? "unread" : s}`).join(", ")})`;
  const line = h_flex().id("waiting").h(26).flex_none().items_center().rounded(6).cursor_pointer().text_size(12)
    .tooltip(tip).role("button").accessibility_label(tip)
    .hover((st) => st.bg(t.hover))
    .on_click(next);
  if (collapsed) {
    const total = n.reduce((sum, [, c]) => sum + c, 0);
    return [h_flex().flex_none().justify_center().child(line.gap(3).justify_center().child(stateIcon(n[0][0] === "blocked" ? "blocked" : "done")).child(number(total)))];
  }
  return [line.mx(8).px(5).gap(5).text_color("#E5E5E5")
    .children(n.map(([s, c]) => h_flex().gap(5).items_center().child(dot(s === "done" ? "done" : "blocked")).child(`${c > 99 ? "99+" : c} ${s === "done" ? "unread" : s}`)))
    .child(div().flex_1().min_w(0)).child(symbol("arrow-right").text_color(t.muted))];
}

// A kept child also contributes to the space with its own pane. It never
// contributes twice to the folded session total.
/** @param {string[]} order @param {Map<string,SpaceInfo>} byId @param {Row[]} rows @param {RowFocus} focus @param {Palette} t */
export function compact(order, byId, rows, focus, t) {
  /** @type {Map<string, Row[]>} */
  const members = new Map();
  for (const id of order) members.set(id, []);
  /** @type {string[]} */
  const path = [];
  for (const row of rows) {
    path.length = "depth" in row ? row.depth + 1 : 0;
    path.push(row.space);
    for (const id of new Set(path)) if (id) members.get(id)?.push(row);
  }
  return order.flatMap((id, n) => {
    const s = byId.get(id);
    if (!s) return [];
    const entries = members.get(id);
    const top = entries.reduce((a, b) => !a || urgency(b.status) > urgency(a.status) ? b : a, null);
    const tip = `${n + 1}. ${s.name}\n${top?.detail ?? "Unreported"}`;
    const activate = () => run("space.select", { id: s.id });
    const key = `space-${s.id}`;
    const row = h_flex().id(key).h(26).gap(2).rounded(6).justify_center().items_center()
      .tooltip(tip).role("button").accessibility_label(tip)
      .when(s.active, (el) => el.bg(t.selected))
      .when(!s.active, (el) => el.hover((st) => st.bg(t.hover)))
      .on_click(activate)
      .child(stateIcon(top?.status, entries.length ? unreportedGroup(entries) : "panels-top-left"))
      .child(div().min_w(12).text_center().text_size(12).text_color(s.active ? t.foreground : t.muted).child(String(n + 1)))
      .child(dot(top?.status));
    return [h_flex().flex_none().justify_center().child(focus.focusable(row, key, { activate }, t, tip))];
  });
}

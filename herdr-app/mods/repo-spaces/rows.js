// Stateless controls for the full sidebar and compact rail.
import { div, svg, image } from "gpui-kit";
import { h_flex, v_flex, Button, Input, Popup, Scrollbar, Tabs, Tab } from "gpui-base";
import { layout, run } from "herdr";
import { popupSize } from "./popup.js";
import { ROW_HEIGHT, SESSION_HEIGHT, HIT_HEIGHT, findNode } from "./layout.js";
import { SIDEBAR, DEFAULT_SIDEBAR_WIDTH, expanded, rememberWidth, sidebarMode, toggleSidebar } from "./sidebar.js";
import { SORTS, nextSort, searchCheckout } from "./search.js";
import { counts, placeName } from "./model.js";
import { capital, chromeIcon, countTip, spacesIcon } from "./menus.js";
import { RING } from "./focus.js";
import { stateDetail, statusOrder } from "./live.js";
import { dot, logo, number, stateIcon, symbol, total } from "./status.js";

/** @import { Context, Element, FocusHandle, KeyEvent } from "gpui-kit" */
/** @import { InputState } from "gpui-base" */
/** @import { LiveResult } from "./outline.js" */
/** @import { Hit, SessionSearch } from "./search.js" */
/** @import { Group, Kid, Place, Row, WaitingItem, SessionItem, sessionCounts } from "./model.js" */
/** @import { RowFocus, RowKeys } from "./focus.js" */
/** @import { Palette } from "./menus.js" */
/** @import { Git } from "./git-state.js" */
/** @typedef {(cx: Context) => void} RowAction */
/** @typedef {{icon: string, tip: string, start: RowAction, on?: boolean, spin?: boolean, size?: number}} RowButton */

// The sheet fits search before the Workbench lists leave the numbered rail.
export const SEARCH_WIDTH = 160;

/** @param {Palette} t @param {() => void} open */
export function search(t, open) {
  return Button.new("repo-search").flex().h(28).flex_1().min_w(0).items_center().px(9).gap(8).rounded(7)
    .accessibility_label("Search or run").cursor_pointer().border_1().border_color("#00000000").focus((s) => s.border_color(t.accent))
    .bg(t.hover).text_color(t.dim).hover((s) => s.bg(t.selected).text_color(t.foreground))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(open)
    .child(image("frame/welcome/herdr.png").size(16).rounded(4).flex_none())
    .child(div().flex_1().min_w(0).truncate().text_size(12.5).child("Search or run"));
}

/** @param {Palette} t @param {boolean} hasLights @param {boolean} noTitlebar @param {() => void} open */
export function sidebarTop(t, hasLights, noTitlebar, open) {
  const root = layout(), node = findNode(root, SIDEBAR.id);
  rememberWidth(root, node);
  const width = node?.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
  const row = h_flex().size_full();
  // The Agents section also has an expand button, clear of the window controls.
  if (width < SEARCH_WIDTH && hasLights && noTitlebar) return row;
  const tip = !expanded(width) ? "Expand sidebar" : sidebarMode() === "hide" ? "Hide sidebar" : "Fold sidebar";
  const toggle = rowButton("sheet-sidebar-toggle", {
    icon: chromeIcon("sidebar"), size: 15, tip, start: () => toggleSidebar(),
  }, t).size(26).rounded(7);
  row.pt(11).items_center();
  if (width < SEARCH_WIDTH) return row.justify_center().child(toggle);
  if (hasLights) return row.pr(8).justify_end().child(toggle);
  return row.pl(10).pr(8).gap(3).child(search(t, open)).child(toggle);
}

// Native lazy lists forbid handlers. Leave one cheap keyboard target per
// offscreen row so native Tab order and scroll_to_item indices never change.
/** @param {RowFocus} focus @param {string} id @param {string} label @param {RowKeys} keys */
export function offscreen(focus, id, label, keys, height = ROW_HEIGHT) {
  const row = div().id(id).h(height).flex_none().role("button").accessibility_label(label);
  return focus.tabStop(row, focus.handle(id), keys);
}

// A native Tab handles clicks. The surrounding list holds the keyboard for arrows.
/** @param {() => boolean} inSessions @param {boolean} icons @param {FocusHandle} handle @param {Palette} t
 * @param {(sessions: boolean, cx: Context) => void} choose */
export function viewSwitch(inSessions, icons, handle, t, choose) {
  const tabs = Tabs.new("sidebar-views").accessibility_label("Sidebar view").flex().flex_row().gap(2)
    .children(["Spaces", "Sessions"].map((name, i) => {
      const active = inSessions() === (i === 1);
      return Tab.new(`view-${name.toLowerCase()}`).selected(active).set_position(i + 1, 2)
        .h(26).px(icons ? 8 : 5).flex().items_center().gap(5).rounded(6).text_size(12).cursor_pointer()
        .text_color(active ? t.foreground : t.muted)
        .when(active, (el) => el.bg(t.selected).font_medium())
        .when(!active, (el) => el.hover((s) => s.bg(t.hover).text_color(t.foreground)))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => choose(i === 1, cx))
        .when(icons, (el) => el.child(i ? symbol("list", 14) : svg(chromeIcon("layers")).size(14)))
        .child(name);
    }));
  return h_flex().id("view-switch").track_focus(handle).tab_index(0).flex_none().rounded(7)
    .border_1().border_color("#00000000").focus((s) => s.border_color(t.accent))
    .on_key_down((e, cx) => {
      if (e.keystroke !== "left" && e.keystroke !== "right") return;
      choose(!inSessions(), cx);
      cx.stop_propagation();
    }).child(tabs);
}

/** @typedef {ReturnType<typeof sessionCounts>} SessionCounts */
/** @typedef {keyof SessionCounts} SessionFilter */
/** @typedef {(key: SessionFilter, cx: Context) => void} ChooseFilter */
/** @type {SessionFilter[]} */
const FILTERS = ["all", "blocked", "running", "completed"];

/** @param {SessionFilter} key @param {SessionCounts} counts */
const filterLabel = (key, counts) => `${capital(key)} · ${total(counts[key], "session")}`;

/** @param {() => SessionFilter} current @param {SessionCounts} counts @param {FocusHandle} handle @param {Palette} t @param {ChooseFilter} choose */
export function filterTabs(current, counts, handle, t, choose) {
  const tabs = Tabs.new("session-tabs").accessibility_label("Session status").flex().flex_row().flex_1().justify_between()
    .children(FILTERS.map((key, i) => {
      const active = key === current();
      const label = filterLabel(key, counts);
      return Tab.new(`filter-${key}`).selected(active).set_position(i + 1, FILTERS.length).accessibility_label(label)
        .h(31).px(3).flex().items_center().gap(5).text_size(12).cursor_pointer()
        .border_b(2).border_color(active ? t.accent : "#00000000").text_color(active ? t.foreground : t.muted)
        .when(active, (el) => el.font_medium())
        .when(!active, (el) => el.hover((s) => s.bg(t.hover).text_color(t.foreground)))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => choose(key, cx))
        .child(capital(key)).child(number(counts[key]).id(`filter-count-${key}`).tooltip(label).text_color(active ? t.accent : t.muted));
    }));
  return h_flex().id("session-filters").track_focus(handle).tab_index(0).flex_none().mx(8).mb(6)
    .border_1().border_color("#00000000").focus((s) => s.border_color(t.accent))
    .on_key_down((e, cx) => {
      if (e.keystroke !== "left" && e.keystroke !== "right") return;
      const at = FILTERS.indexOf(current()) + (e.keystroke === "right" ? 1 : -1);
      choose(FILTERS[(at + FILTERS.length) % FILTERS.length], cx);
      cx.stop_propagation();
    }).child(tabs);
}

// Popup content is outside the sidebar's focus tree. Keep the keys on the trigger.
/** @param {SessionFilter} current @param {SessionCounts} counts @param {FocusHandle} handle @param {Palette} t
 * @param {{at: number} | null} picker @param {(next: {at: number} | null, cx: Context, selected?: SessionFilter) => void} update */
export function filterPicker(current, counts, handle, t, picker, update) {
  const label = `Filter sessions: ${filterLabel(current, counts)}`;
  /** @param {Context} cx */
  const toggle = (cx) => {
    handle.focus();
    update(picker ? null : { at: FILTERS.indexOf(current) }, cx);
  };
  const button = h_flex().id("session-picker").track_focus(handle).tab_index(0).role("button").accessibility_label(label).tooltip(label)
    .h(26).px(7).gap(6).items_center().rounded(6).text_size(12).font_medium().text_color(t.foreground).cursor_pointer()
    .bg(t.selected).border_1().border_color(picker ? t.accent : "#00000000").focus((s) => s.border_color(t.accent)).hover((s) => s.bg(t.hover))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => toggle(cx))
    .on_key_down((e, cx) => {
      const key = e.keystroke;
      if ((key === "enter" || key === "space") && !e.is_held) {
        if (picker) update(null, cx, FILTERS[picker.at]);
        else toggle(cx);
      } else if (key === "down" || key === "up") {
        if (!picker) toggle(cx);
        else update({ at: (picker.at + FILTERS.length + (key === "down" ? 1 : -1)) % FILTERS.length }, cx);
      } else if (picker && (key === "escape" || key === "tab" || key === "shift-tab")) update(null, cx);
      else return;
      if (key !== "tab" && key !== "shift-tab") cx.stop_propagation();
    })
    .child(capital(current)).child(number(counts[current]).text_color(t.accent))
    .child(svg(chromeIcon("chevron-down")).size(12).text_color(t.muted));
  const popup = Popup.new("filter-popup", button).anchor("top_left");
  if (!picker) return popup;
  const icons = { all: "list", blocked: "message-square-warning", running: "activity", completed: "circle-check" };
  return popup.content(v_flex().id("filter-options").role("list_box").accessibility_label("Session status")
    .w(213).p(5).rounded(9).bg(t.popover).border_1().border_color(t.border).text_size(12.8).text_color(t.foreground)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_mouse_down_out((_e, cx) => update(null, cx))
    .children(FILTERS.map((key, i) => h_flex().id(`filter-${key}`).h(32).px(8).gap(8).rounded(5).items_center().cursor_pointer()
      .role("list_box_option").aria_selected(current === key).accessibility_label(filterLabel(key, counts))
      .when(i === picker.at, (el) => el.bg(t.selected).aria_active_descendant()).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { cx.stop_propagation(); update(null, cx, key); })
      .child(symbol(icons[key], 14)).child(div().flex_1().child(capital(key))).child(number(counts[key]))
      .child(div().w(15).when(current === key, (el) => el.child(svg(chromeIcon("check")).size(15).text_color(t.accent)))))));
}

/** @param {string} id @param {string} label @param {Palette} t @param {RowAction} click */
function searchButton(id, label, t, click) {
  return Button.new(id).accessibility_label(label).tooltip(label).flex().flex_none().h(26).px(5).gap(4).items_center().rounded(6)
    .text_size(12).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
    .border_1().border_color("#00000000").focus((s) => s.border_color(t.accent)).on_click((_e, cx) => click(cx));
}

/** @param {SessionSearch} results @param {InputState} input @param {boolean} focused @param {boolean} compact @param {Palette} t
 * @param {(e: KeyEvent, cx: Context) => void} key @param {RowAction} clear */
export function searchField(results, input, focused, compact, t, key, clear) {
  const next = nextSort(results.sort);
  const label = `Sort by ${SORTS.get(results.sort)}. Change to ${SORTS.get(next)}`;
  return h_flex().id("session-search").flex_none().mx(8).mb(6).gap(4).items_center().on_key_down(key)
    .child(h_flex().flex_1().min_w(0).h(30).px(6).gap(5).items_center().rounded(7).bg(t.background)
      .border_1().border_color(focused ? t.accent : t.input)
      .child(svg(chromeIcon("search")).size(14).flex_none().text_color(t.muted))
      .child(Input.new(input).id("session-query").accessibility_label("Search sessions").flex_1().min_w(0).h_full().text_size(12.5).text_color(t.foreground))
      .when(results.active, (el) => el.child(searchButton("clear-search", "Clear search", t, clear).child(svg(chromeIcon("x")).size(13)))))
    .when(results.active, (el) => el.child(searchButton("search-sort", label, t, (cx) => {
      if (!results.active) return;
      results.update(cx, results.query, results.status, next);
      cx.notify();
    }).child(symbol("arrow-down-up", 13)).when(!compact, (el) => el.child(SORTS.get(results.sort)))));
}

/** @param {SessionSearch} results @param {Palette} t */
export function searchStatus(results, t) {
  const warnings = results.warnings.join("\n");
  const message = warnings || (results.loading ? "Searching…" : results.refreshing ? "Updating history…" : "");
  return h_flex().id("search-status").flex_none().mx(8).px(5).h(28).items_center().text_size(12).text_color(t.muted)
    .child(div().flex_1().min_w(0).truncate().tooltip(message).accessibility_label(message).child(message.split("\n")[0]))
    .when(Boolean(warnings), (el) => el.child(searchButton("search-retry", "Retry", t, (cx) => {
      results.retry(cx);
      cx.notify();
    }).child("Retry")));
}

/** @param {Palette} t @param {RowAction} more */
export const moreResults = (t, more) => searchButton("search-more", "More results", t, more)
  .mx(8).mb(6).justify_center().text_color(t.accent).child("More results");

/** @param {string} id @param {Hit} hit @param {boolean} selected @param {boolean} visible @param {Palette} t @param {RowAction} open */
export function searchResult(id, hit, selected, visible, t, open) {
  const row = v_flex().id(id).h(HIT_HEIGHT).flex_none().role("list_box_option").aria_selected(selected)
    .when(selected, (el) => el.aria_active_descendant().bg(t.selected)).on_click((_e, cx) => open(cx));
  if (!visible) return row;
  const title = hit.name || hit.id;
  const state = hit.terminal ? capital(hit.state || "live") : "Saved";
  const account = hit.profile || hit.tool;
  const checkout = searchCheckout(hit);
  const excerpt = hit.role === "name" ? "" : `${hit.role === "user" ? "You" : "Assistant"} · ${hit.excerpt}`;
  const meta = [account, hit.machine, excerpt && checkout].filter(Boolean).join(" · ");
  const matches = hit.count === 1 ? "1 match" : `${hit.count} matches`;
  const tip = [title, [account, state, hit.machine].filter(Boolean).join(" · "), hit.cwd, hit.count && matches, excerpt].filter(Boolean).join("\n");
  return row.px(8).justify_center().rounded(7).cursor_pointer().tooltip(tip).accessibility_label(tip)
    .when(!selected, (el) => el.hover((s) => s.bg(t.hover))).text_color(t.muted).text_size(11.5).line_height("17px")
    .child(h_flex().items_center().gap(5)
      .child(div().flex_1().min_w(0).truncate().font_medium().text_size(12.8).text_color(t.foreground).child(title))
      .child(div().flex_none().child(state)))
    .child(h_flex().items_center().gap(5)
      .child(div().flex_1().min_w(0).truncate().child(meta))
      .when(hit.count > 0, (el) => el.child(div().flex_none().child(matches))))
    .child(div().truncate().text_color(t.foreground).child(excerpt || checkout || hit.cwd));
}

/** @param {SessionFilter} current @param {SessionCounts} counts @param {Palette} t @param {ChooseFilter} choose */
export function emptySessions(current, counts, t, choose) {
  const summary = FILTERS.filter((key) => key !== "all" && counts[key]).map((key) => `${counts[key]} ${key}`).join(" · ");
  return v_flex().id("sessions-empty").flex_none().py(30).px(8).gap(6).text_color(t.foreground)
    .child(div().text_size(14).font_medium().child(current === "all" ? "No sessions" : `No ${current} sessions`))
    .when(Boolean(summary), (el) => el.child(div().text_size(12).text_color(t.muted).child(summary)))
    .when(current !== "all", (el) => el.child(Button.new("show-all").self_start().h(28).px(9).mt(5).gap(6).flex().items_center()
      .rounded(6).bg(t.selected).border_1().border_color("#00000000").focus((s) => s.border_color(t.accent))
      .text_size(12).font_medium().cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => choose("all", cx)).child("Show all sessions").child(symbol("arrow-right", 13))));
}

/** @param {SessionItem} item @param {Palette} t @param {ChooseFilter} choose */
export function resumedSession(item, t, choose) {
  const text = `${item.row.title} resumed.`;
  return v_flex().id("session-resumed").mx(8).flex_none().border_t(1).border_color(t.border).py(13).px(8).gap(5)
    .tooltip(`${text}\n${item.checkout}`).text_color(t.foreground)
    .child(h_flex().items_center().gap(8).child(symbol("activity", 15).text_color(t.accent))
      .child(div().flex_1().min_w(0).truncate().text_size(12.8).font_medium().child(text)))
    .child(div().pl(23).truncate().text_size(11.5).text_color(t.muted).child(item.checkout))
    .child(Button.new("show-running").self_start().h(26).ml(23).gap(5).flex().items_center().rounded(6)
      .text_color(t.accent).text_size(12).font_medium().cursor_pointer().hover((s) => s.bg(t.hover))
      .border_1().border_color("#00000000").focus((s) => s.border_color(t.accent))
      .on_click((_e, cx) => choose("running", cx)).child("Show running sessions").child(symbol("arrow-right", 13)));
}

/** @param {LiveResult} result @param {RowFocus} focus @param {Palette} t @param {boolean} visible
 * @param {boolean} narrow @param {boolean} peeked @param {RowAction} activate */
export function sessionResult({ id, item }, focus, t, visible, narrow, peeked, activate) {
  const { row, state, checkout, tool, ageText, reason, path, place } = item;
  const child = !row.kids, done = state === "completed", unread = done && row.status === "done";
  const extra = done ? unread ? "Unread" : "Read" : reason;
  const status = [capital(state), extra].filter(Boolean).join(" · ");
  const tip = [
    row.title, [tool, status, ageText].filter(Boolean).join(" · "), checkout,
    row.cwd || (row.place ?? place).path, child && `Sub-agent · ${path}`,
  ].filter(Boolean).join("\n");
  /** @param {unknown} _e @param {Context} cx */
  const click = (_e, cx) => activate(cx);
  if (!visible) return offscreen(focus, id, tip, { activate }, SESSION_HEIGHT).on_click(click);
  const color = state === "blocked" ? "#FF8988" : unread ? "#23D18B" : t.muted;
  const result = h_flex().id(id).h(SESSION_HEIGHT).flex_none().px(8 - RING).gap(8).items_center().rounded(7)
    .role("button").tooltip(tip).accessibility_label(tip).cursor_pointer().on_click(click)
    .when(row.selected, (el) => el.bg(t.selected))
    .when(!row.selected, (el) => el.hover((s) => s.bg(t.hover)))
    .when(peeked && !row.selected, (el) => el.bg(t.hover))
    .child(v_flex().w(16).h(34).pt(1).flex_none().gap(3).items_center()
      .child(stateIcon(done ? "done" : row.status).size(15).when(done && !unread, (el) => el.text_color(t.muted)))
      .when(child, (el) => el.child(symbol("corner-down-right", 13).text_color(t.muted))))
    .child(v_flex().flex_1().min_w(0).gap(1).text_color(t.muted)
      .child(h_flex().items_center().gap(4).line_height("18px")
        .child(logo(row.program, t.muted))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).text_size(12.8).font_medium().child(row.title))
        .when(Boolean(ageText), (el) => el.child(div().flex_none().text_size(11).child(ageText))))
      .child(h_flex().items_center().gap(4).text_size(11.5).line_height("16px")
        .child(div().flex_1().min_w(0).truncate().child(checkout))
        .child(h_flex().flex_none().items_center().text_color(color)
          .when(unread, (el) => el.child(dot("done")))
          .child(narrow && extra ? extra : status))));
  return focus.focusable(result, id, { activate }, t, tip);
}

// A level's indent is a chevron and its gap, so a row's label starts under its parent's.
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

/** @param {Group | Place} row @param {string} tip @param {RowAction} activate @param {RowFocus} focus @param {Palette} t @param {boolean} visible */
export function summary(row, tip, activate, focus, t, visible) {
  const id = `summary-${row.id}`;
  const label = `Show waiting in ${row.label}\n${tip}`;
  if (!visible) return offscreen(focus, id, label, { activate });
  const entries = "places" in row ? row.places.flatMap((x) => x.entries) : row.entries;
  // Stop the press inside the key target so releasing focus cannot cancel the click.
  const button = h_flex().id(id).flex_none().h(20).items_center().rounded(4).cursor_pointer()
    .hover((s) => s.bg(t.selected)).role("button").tooltip(tip).accessibility_label(label)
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
/** @param {[string, number][]} n @param {boolean} collapsed @param {Palette} t @param {RowAction} next @param {"icon" | "label" | null} sessions */
export function waitingLine(n, collapsed, t, next, sessions) {
  if (n.length === 0) return [];
  const tip = `Go to next waiting (${n.map(([s, c]) => `${c} ${s === "done" ? "unread" : s}`).join(", ")})`;
  const line = h_flex().id("waiting").h(26).flex_none().items_center().rounded(6).cursor_pointer().text_size(12)
    .tooltip(tip).role("button").accessibility_label(tip)
    .hover((st) => st.bg(t.hover))
    .on_click((_e, cx) => next(cx));
  if (sessions) return [line.justify_center().text_color(t.muted)
    .when(sessions === "icon", (el) => el.w(26))
    .when(sessions === "label", (el) => el.px(5).gap(5).text_size(11.5).child("Next waiting"))
    .child(symbol("arrow-right", 14))];
  if (collapsed) {
    const total = n.reduce((sum, [, c]) => sum + c, 0);
    return [h_flex().flex_none().justify_center().child(line.gap(3).justify_center().child(stateIcon(n[0][0] === "blocked" ? "blocked" : "done")).child(number(total)))];
  }
  return [line.mx(8).px(5).gap(5).text_color("#E5E5E5")
    .children(n.map(([s, c]) => h_flex().gap(5).items_center().child(dot(s === "done" ? "done" : "blocked")).child(`${c > 99 ? "99+" : c} ${s === "done" ? "unread" : s}`)))
    .child(div().flex_1().min_w(0)).child(symbol("arrow-right").text_color(t.muted))];
}

/** @param {import("./outline.js").Rail} item @param {RowFocus} focus @param {Palette} t @param {boolean} visible */
export function compact({ id, space, number, top, entries }, focus, t, visible) {
  const tip = `${number}. ${space.name}\n${top?.detail ?? "Unreported"}`;
  const activate = () => run("space.select", { id: space.id });
  if (!visible) return offscreen(focus, id, tip, { activate });
  const row = h_flex().id(id).h(ROW_HEIGHT).gap(2).rounded(6).justify_center().items_center()
    .tooltip(tip).role("button").accessibility_label(tip)
    .when(space.active, (el) => el.bg(t.selected))
    .when(!space.active, (el) => el.hover((st) => st.bg(t.hover)))
    .on_click(activate)
    .child(stateIcon(top?.status, entries.length ? unreportedGroup(entries) : "panels-top-left"))
    .child(div().min_w(12).text_center().text_size(12).text_color(space.active ? t.foreground : t.muted).child(String(number)))
    .child(dot(top?.status));
  return h_flex().flex_none().justify_center().child(focus.focusable(row, id, { activate }, t, tip));
}

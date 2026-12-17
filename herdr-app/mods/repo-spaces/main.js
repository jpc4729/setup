// Spaces by repo, for checkouts in ~/.local/src/<owner>/<repo>/<folder>: each
// repo is one row that folds, its spaces are under it by folder name and branch,
// and the agents of each space are under the space, one row each with its state
// and its session title (the terminal title the agent sets, such as the Claude
// Code session title). Other spaces stay top-level rows. Unnamed local spaces
// that each have a session share one row when they would read the same. The
// app's own space order follows this list, so space.next and space.prev go the
// same way. Click a repo, or the arrow of a top-level space with sessions, to
// fold it; click a space or a session to show it; right-click a space for its
// menu (on a shared row, the active or first space). A folded row shows its
// most urgent state and its session count. The "+" of a repo row or top-level
// row opens `cs --here` there, to start a tool or resume a saved session.
// Based on the shipped `spaces` mod; this one has no machine headers, drag or git
// ahead/behind. The data is in model.js.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { spaces, panes, run, openOverlay, theme, layout, home, checking } from "herdr";
import { build, listOrder, moves, urgent } from "./model.js";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, as in the shipped mods.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// The same symbols as the herdr TUI: they differ by shape, not only by color.
const ICON = { blocked: "×", working: "◐", done: "✓", idle: "○" };
const icon = (s) => ICON[s] ?? "·";
// The states that need you: only these get a space's "●" marker.
const loud = (s) => s === "blocked" || s === "done";
const tone = (t, s) => t[s] ?? t.unknown;
const chevron = (folded, t) => svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none().text_color(t.dim);
// The fold arrow of a top-level row, whose click must not also show the space. Its click area is
// 22 by 26 px; its negative margins keep the label where an 11 px glyph puts it.
const foldArrow = (id, folded, onFold, t) => h_flex().id(id).flex_none().w(22).h(26).ml(-6).mr(-5)
  .items_center().justify_center().cursor_pointer()
  .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
  .on_click((_e, cx) => { cx.stop_propagation(); onFold(cx); })
  .child(chevron(folded, t));
// A first-level row's "+": `cs --here` in `path`, which asks for the profile or tool to start there,
// or a saved session of that folder to resume.
// It opens in a new tab of the row's space, so the session it starts shows under that row;
// a new space would show as a second row until an agent starts in it, and stay one after Esc.
function pickerButton(id, path, spaceId, t) {
  const start = () => run("tab.new", { space: spaceId, folder: path, argv: ["cs", "--here"] });
  return div().id(id).size(20).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer()
    .text_color(t.dim).hover((st) => st.bg(t.hover).text_color(t.foreground))
    .tooltip(`New or saved session in ${path}`)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => { cx.stop_propagation(); start(); })
    .child(svg("mods/workspace-chrome/plus.svg").size(12));
}

// What a folded row shows of its sessions: the most urgent state and the count.
function summary(sessions, t) {
  if (sessions.length === 0) return [];
  const state = urgent(sessions.map((x) => x.status));
  return [
    div().flex_none().text_color(tone(t, state)).child(icon(state)),
    div().flex_none().text_size(11.5).text_color(t.dim).child(String(sessions.length)),
  ];
}

// After a batch of moves, the next one waits this long for the app to settle.
const SETTLE = 1000;
const TRIES = 3;

export default class RepoSpaces extends View {
  init(_props, cx) {
    try { this.folded = new Set(JSON.parse(localStorage.getItem("repos.folded") ?? "[]")); } catch { this.folded = new Set(); }
    this.scroll = ScrollHandle.new();
    this.asked = null; // the last batch of moves: { key, at, tries }
    if (checking()) return;
    // A batch that lost a sync race is tried again once the app settles.
    cx.timer.every(SETTLE, (cx) => { if (this.asked && this.asked.tries < TRIES && Date.now() - this.asked.at >= SETTLE) cx.notify(); });
  }

  // Top-level items in order (see build in model.js), with the app's order made to follow them.
  model() {
    const sp = spaces();
    const items = build(sp, panes(), home());
    this.follow(sp.map((s) => s.id), listOrder(items));
    return items;
  }

  // Moves the spaces of each repo next to each other in the app's order. The list
  // already shows them that way; this makes space.next and space.prev agree.
  // Groups are local only and remote spaces keep their place, so each move stays
  // inside its machine's block. A move can lose a sync race: the timer in init
  // tries again after SETTLE, at most TRIES times for the same order.
  follow(order, target) {
    if (order.every((id, i) => id === target[i])) { this.asked = null; return; }
    const key = JSON.stringify([order, target]);
    const last = this.asked;
    if (last && (Date.now() - last.at < SETTLE || (last.key === key && last.tries >= TRIES))) return;
    this.asked = { key, at: Date.now(), tries: last?.key === key ? last.tries + 1 : 1 };
    for (const move of moves(order, target)) run("space.move", move);
  }

  fold(key, cx) {
    this.folded.has(key) ? this.folded.delete(key) : this.folded.add(key);
    localStorage.setItem("repos.folded", JSON.stringify([...this.folded]));
    cx.notify();
  }

  repoRow(g, t) {
    const folded = this.folded.has(g.key);
    const active = g.spaces.some((x) => x.s.active);
    const sessions = g.spaces.flatMap((x) => x.sessions);
    return h_flex().id(`repo-${g.key}`).h(28).flex_none().px(8).gap(7).items_center().rounded(8).cursor_pointer()
      .tooltip(g.key)
      .when(folded && active, (el) => el.bg(t.selected))
      .when(!(folded && active), (el) => el.hover((s) => s.bg(t.hover)))
      .on_click((_e, cx) => this.fold(g.key, cx))
      .child(chevron(folded, t))
      .child(div().flex_1().min_w(0).truncate().font_semibold().text_color(t.foreground).child(g.label))
      .when(folded, (el) => el.children(summary(sessions, t)))
      .child(pickerButton(`new-${g.key}`, g.path, g.home.s.id, t));
  }

  // A top-level row with sessions has a fold arrow; one with none keeps its place, so labels line up.
  // The row folds by its key, so its fold stays when another of its spaces becomes active.
  spaceRow(x, inGroup, folded, t) {
    const { s } = x;
    const label = inGroup && !s.named ? x.folder : s.name;
    const branch = x.branch && x.branch !== label ? x.branch : "";
    return h_flex().id(`space-${s.id}`).h(26).flex_none().px(8).gap(7).items_center().rounded(8)
      .when(inGroup, (el) => el.pl(26))
      .when(s.active, (el) => el.bg(t.selected))
      .when(!s.active, (el) => el.hover((st) => st.bg(t.hover)))
      .on_click(() => run("space.select", { id: s.id }))
      .on_mouse_down("right", () => openOverlay({ mod: "menu", kind: "popup", width: 200, height: 260, props: { tab: "space", target: { id: s.id } } }))
      .when(!inGroup && x.sessions.length > 0, (el) => el.child(foldArrow(`fold-${s.id}`, folded, (cx) => this.fold(x.key, cx), t)))
      .when(!inGroup && x.sessions.length === 0, (el) => el.child(div().w(11).flex_none()))
      .child(div().flex_initial().min_w(0).truncate().text_color(s.active ? t.foreground : t.muted).child(label))
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(branch))
      .when(folded, (el) => el.children(summary(x.sessions, t)))
      // A space speaks up only when something in it needs you, as in the shipped mod.
      .when(!folded && loud(x.status), (el) => el.child(div().flex_none().text_color(tone(t, x.status)).child("●")))
      .when(!inGroup && x.path, (el) => el.child(pickerButton(`new-${s.id}`, x.path, s.id, t)));
  }

  sessionRow(x, t) {
    return h_flex().id(`session-${x.pane}`).h(22).flex_none().px(8).gap(6).items_center().rounded(6)
      .pl(40)
      .text_size(12)
      .tooltip(x.title)
      .hover((st) => st.bg(t.hover))
      // pane.focus also shows the pane's space and tab.
      .on_click(() => run("pane.focus", { pane: x.pane }))
      .child(div().flex_none().w(12).text_color(tone(t, x.status)).child(icon(x.status)))
      .child(div().flex_1().min_w(0).truncate().text_color(x.focused && x.active ? t.foreground : t.muted).child(x.title));
  }

  // The rows, and where the active space's row is among them (the list scrolls by its children).
  rows(items, t) {
    const out = [];
    let activeAt = -1;
    const addSpace = (x, inGroup) => {
      // Only a top-level row folds: a repo row folds the rows under it.
      const folded = !inGroup && this.folded.has(x.key);
      if (x.s.active) activeAt = out.length;
      out.push(this.spaceRow(x, inGroup, folded, t));
      if (folded) return;
      for (const session of x.sessions) out.push(this.sessionRow(session, t));
    };
    for (const item of items) {
      if (!item.group) { addSpace(item.space, false); continue; }
      const g = item.group;
      if (g.spaces.some((x) => x.s.active)) activeAt = out.length;
      out.push(this.repoRow(g, t));
      if (!this.folded.has(g.key)) for (const x of g.spaces) addSpace(x, true);
    }
    return { out, activeAt };
  }

  // The rail: one number per space in list order, with its state.
  compact(items, t) {
    const all = items.flatMap((i) => (i.group ? i.group.spaces : [i.space])).flatMap((x) => x.members);
    return all.map((s, n) => h_flex().flex_none().justify_center().child(h_flex()
      .id(`space-${s.id}`).relative().w(32).h(26).rounded(6).justify_center().items_center()
      .tooltip(s.name)
      .when(s.active, (el) => el.bg(t.selected))
      .when(!s.active, (el) => el.hover((st) => st.bg(t.hover)))
      .on_click(() => run("space.select", { id: s.id }))
      .child(div().text_color(s.active ? t.foreground : t.muted).child(String(n + 1)))
      .child(div().absolute().right(5).text_color(tone(t, s.status)).child(loud(s.status) ? "●" : "·"))));
  }

  render() {
    const t = theme();
    const collapsed = narrow();
    const items = this.model();
    const { out, activeAt } = collapsed ? { out: this.compact(items, t), activeAt: -1 } : this.rows(items, t);
    // Bring the active space into view when it, or its place in the list, changes.
    const active = spaces().find((s) => s.active)?.id;
    if (active !== this.revealed || activeAt !== this.revealedAt) {
      this.revealed = active;
      this.revealedAt = activeAt;
      if (activeAt >= 0) this.scroll.scroll_to_item(activeAt);
    }
    return v_flex().size_full().min_h(0).bg(t.chrome).text_size(13)
      .child(h_flex().h(31).pl(16).pr(10).items_center().justify_between().text_size(11.5).text_color(t.dim)
        .when(collapsed, (el) => el.pl(0).pr(0).justify_center())
        .when(!collapsed, (el) => el.child("Spaces"))
        .child(div().id("space-new").size(26).flex_none().flex().items_center().justify_center().rounded(6).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => run("space.new")).child(svg("mods/workspace-chrome/plus.svg").size(14))))
      .child(v_flex().flex_1().min_h(0).px(collapsed ? 0 : 8).pb(14).overflow_y_scrollbar().mode("always").track_scroll(this.scroll)
        .children(out));
  }
}

// Agent sessions by repo and checkout, for checkouts in
// ~/.local/src/<owner>/<repo>/<folder>: each repo is a row, each checkout a row
// under it with its branch, each agent session a row under its checkout with its
// state, its tool's logo and its session title (the terminal title the agent
// sets), and each sub-agent that the session started in hc, such as a herd
// worker, a row under the session with its state and logo; a session with
// sub-agents shows at its right how many of them, at all depths, are in each
// state, such as `✓1 ◐2`. A line under the header counts the blocked and done
// sessions and sub-agents, such as `× 1 ✓ 3 waiting`; a click on it, or the mod
// command `repo-spaces.next-waiting` (bind it in keys.json), shows the next
// blocked one after the shown one, else the next done one. A session goes by its
// own live folder, not by its space. Sessions elsewhere go under a top-level row
// for their root folder and branch; a remote space keeps a row of its own. A space
// with no agent shows its first terminal, so a click still reaches it. Click a
// repo, checkout or folder row to fold it: folded, it shows its most urgent state
// and its session count. Click a session or sub-agent to show it; right-click a
// session for its space's menu. The "+" of a checkout or folder row opens
// `cs --here` there, to start a tool or resume a saved session, in a new space
// of its own: the tab bar then shows only that session. A repo row's "+" opens
// the repo-start popup at the repo's checkouts, its branch button at a new
// worktree's branch name, and the header's "+" at the repos, with a row for an
// empty space. The app's own space
// order follows this list, so space.next and space.prev go the same way. Based
// on the shipped `spaces` and `agents` mods; the data is in model.js.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { spaces, panes, terminals, run, openOverlay, theme, layout, home, checking, nextCommand, keys, window, shared, setShared } from "herdr";
import { build, moves, counts, nextWaiting, paletteHint } from "./model.js";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, as in the shipped mods.
const sidebarWidth = () => find(layout(), "sidebar")?.size?.px ?? Infinity;

function search(t, hint) {
  return h_flex().flex_none().px(8).child(h_flex().id("repo-search").h(28).flex_1().min_w(0).items_center().px(9).gap(8).rounded(7)
    .role("button").accessibility_label("Search or run").cursor_pointer()
    .bg(t.hover).text_color(t.dim).hover((s) => s.bg(t.selected).text_color(t.foreground))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => run("app.palette"))
    .child(image("frame/welcome/herdr.png").size(16).rounded(4).flex_none())
    .child(div().flex_1().min_w(0).truncate().text_size(12.5).child("Search or run"))
    .when(Boolean(hint), (el) => el.child(div().flex_none().text_size(11).child(hint))));
}

// The same symbols as the herdr TUI: they differ by shape, not only by color.
const ICON = { blocked: "×", working: "◐", done: "✓", idle: "○" };
const icon = (s) => ICON[s] ?? "·";
const tone = (t, s) => t[s] ?? t.unknown;
const chevron = (folded, t) => svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none().text_color(t.dim);
// A level's indent is a chevron and its gap, so a row's label starts under its parent's.
const pad = (depth) => 8 + 18 * depth;

// The tool's logo from the app's program table, as in the shipped agents mod: a
// one-color glyph or a picture. With none, a blank of its width keeps titles in line.
function logo(program, t) {
  if (!program?.icon) return div().w(13).flex_none();
  return program.tint ? svg(program.icon).size(13).flex_none().text_color(t.muted) : image(program.icon).w(13).h(13).flex_none();
}

// A checkout or folder row's "+": `cs --here` in `path`, which asks for the
// profile or tool to start there, or a saved session of that folder to resume.
// It opens in a new space, so the tab bar shows only the new session; the
// session shows under the row that its folder gives, whatever its space.
const startHere = (path, machine) => run("space.new", { folder: path, machine, argv: [machine ? "cs" : `${home()}/.local/bin/cs`, "--here"] });

// The repo-start popup: at the repos with no `repo`, else at the checkouts of
// `repo` (owner/repo), which git lists from `path`, any checkout of it, or at a
// new worktree's branch name with `step` "branch". `open` is the folders with
// sessions, which it marks.
const openStart = ({ open, repo, path, step }) =>
  openOverlay({ mod: "repo-start", kind: "popup", width: 420, height: 440, props: { open, ...(repo ? { repo, path } : {}), ...(step ? { step } : {}) } });

// A button at the right of a row, with the workspace-chrome `icon`, that runs
// `start` on a click and leaves the row folded or not.
function rowButton(id, { icon, tip, start }, t) {
  return div().id(id).size(20).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer()
    .text_color(t.dim).hover((st) => st.bg(t.hover).text_color(t.foreground))
    .tooltip(tip)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => { cx.stop_propagation(); start(); })
    .child(svg(`mods/workspace-chrome/${icon}.svg`).size(12));
}

// What a folded row shows of its sessions: the most urgent state, sub-agents
// included, and the count.
function summary({ status, count }, t) {
  return [
    div().flex_none().text_color(tone(t, status)).child(icon(status)),
    div().flex_none().text_size(11.5).text_color(t.dim).child(String(count)),
  ];
}

// A session's herd: how many of its sub-agents, at all depths, are in each
// state, most urgent first.
const herd = (kids, t) => counts(kids)
  .map(([s, n]) => div().flex_none().text_size(11).text_color(tone(t, s)).child(`${icon(s)}${n}`));

// Shows a session or sub-agent row (a session row has `kids`). pane.focus also
// shows the pane's space and tab; a session with no pane shows its space, and a
// sub-agent with none shows over the tab, as in the shipped agents mod.
function show(x) {
  if (x.pane) return run("pane.focus", { pane: x.pane });
  return x.kids ? run("space.select", { id: x.space }) : run("terminal.peek", { terminal: x.terminal });
}

// After a batch of moves, the next one waits this long for the app to settle.
const SETTLE = 1000;
const TRIES = 3;

export default class RepoSpaces extends View {
  init(_props, cx) {
    try { this.folded = new Set(JSON.parse(localStorage.getItem("repos.folded") ?? "[]")); } catch { this.folded = new Set(); }
    this.scroll = ScrollHandle.new();
    this.asked = null; // the last batch of moves: { key, at, tries }
    this.jump = null; // the last jump to a waiting row, as nextWaiting gives it
    if (checking()) return;
    // A batch that lost a sync race is tried again once the app settles.
    cx.timer.every(SETTLE, (cx) => { if (this.asked && this.asked.tries < TRIES && Date.now() - this.asked.at >= SETTLE) cx.notify(); });
    // The mod's commands, such as a key bound to repo-spaces.next-waiting.
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "next-waiting") this.showNextWaiting();
        if (command === "show-panels") {
          const enabled = shared("workspace.panels") ?? [];
          setShared("workspace.panels", [...new Set([...enabled, "files", "changes"])]);
        }
        cx.notify();
      }
    });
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

  // Shows the next waiting session or sub-agent, from the app's state now.
  showNextWaiting() {
    const next = nextWaiting(build(spaces(), panes(), terminals(), home()), this.jump);
    this.jump = next.jump;
    if (next.row) show(next.row);
  }

  fold(key, cx) {
    this.folded.has(key) ? this.folded.delete(key) : this.folded.add(key);
    localStorage.setItem("repos.folded", JSON.stringify([...this.folded]));
    cx.notify();
  }

  // A repo, checkout or folder row: a click folds it. Folded, it is marked when
  // the shown session is in it.
  foldRow(id, row, tip, buttons, depth, t) {
    const folded = this.folded.has(row.key);
    const selected = row.selected;
    return h_flex().id(id).h(depth === 0 ? 28 : 26).flex_none().pl(pad(depth)).pr(8).gap(7).items_center().rounded(8).cursor_pointer()
      .tooltip(tip)
      .when(folded && selected, (el) => el.bg(t.selected))
      .when(!(folded && selected), (el) => el.hover((s) => s.bg(t.hover)))
      .on_click((_e, cx) => this.fold(row.key, cx))
      .child(chevron(folded, t))
      .child(div().flex_initial().min_w(0).truncate()
        .when(depth === 0, (el) => el.font_semibold())
        .text_color(depth === 0 || selected ? t.foreground : t.muted).child(row.label))
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(row.branch && row.branch !== row.label ? row.branch : ""))
      .when(folded, (el) => el.children(summary(row, t)))
      .children(buttons.map((b) => rowButton(`${b.name}-${id}`, b, t)));
  }

  // A session or sub-agent row: its state, its tool's logo and its title. `x`
  // has `status`, `program`, `title` and `selected`; `small` is a sub-agent's size.
  leafRow(id, x, depth, small, onClick, t) {
    return h_flex().id(id).h(small ? 22 : 24).flex_none().pl(pad(depth)).pr(8).gap(6).items_center().rounded(6)
      .text_size(small ? 11.5 : 12)
      .tooltip(x.title)
      .when(x.selected, (el) => el.bg(t.selected))
      .when(!x.selected, (el) => el.hover((st) => st.bg(t.hover)))
      .on_click(onClick)
      .child(div().flex_none().w(12).text_color(tone(t, x.status)).child(icon(x.status)))
      .child(logo(x.program, t))
      .child(div().flex_1().min_w(0).truncate().text_color(x.selected ? t.foreground : t.muted).child(x.title));
  }

  sessionRow(e, depth, t) {
    return this.leafRow(`session-${e.key}`, e, depth, false, () => show(e), t)
      .on_mouse_down("right", () => openOverlay({ mod: "menu", kind: "popup", width: 200, height: 260, props: { tab: "space", target: { id: e.space } } }))
      .children(herd(e.kids, t));
  }

  kidRow(k, depth, t) {
    return this.leafRow(`sub-${k.terminal}`, k, depth + k.depth, true, () => show(k), t);
  }

  // The waiting line: how many sessions and sub-agents are blocked or done, by
  // state; a click shows the next one. The rail shows the most urgent state and
  // the total. None while nothing waits.
  waitingLine(n, collapsed, t) {
    if (n.length === 0) return [];
    const tip = `${n.map(([s, c]) => `${c} ${s}`).join(", ")} waiting: show the next one`;
    const line = h_flex().id("waiting").h(24).flex_none().items_center().rounded(6).cursor_pointer().text_size(12)
      .tooltip(tip)
      .hover((st) => st.bg(t.hover))
      .on_click(() => this.showNextWaiting());
    if (collapsed) {
      const total = n.reduce((sum, [, c]) => sum + c, 0);
      return [h_flex().flex_none().justify_center().child(line.w(32).justify_center().text_color(tone(t, n[0][0])).child(`${icon(n[0][0])}${total}`))];
    }
    return [line.mx(8).px(8).gap(6)
      .children(n.map(([s, c]) => div().flex_none().text_color(tone(t, s)).child(`${icon(s)} ${c}`)))
      .child(div().text_color(t.dim).child("waiting"))];
  }

  // The rows, and where the shown session's row, or the folded row over it, is
  // among them (the list scrolls by its children).
  rows(items, open, t) {
    const out = [];
    let activeAt = -1;
    const addPlace = (x, depth) => {
      if (x.selected) activeAt = out.length;
      const buttons = x.path ? [{ name: "new", icon: "plus", tip: `New or saved session in ${x.path}`, start: () => startHere(x.path, x.machine) }] : [];
      out.push(this.foldRow(`place-${x.key}`, x, x.path ?? x.label, buttons, depth, t));
      if (this.folded.has(x.key)) return;
      for (const e of x.entries) {
        if (e.selected) activeAt = out.length;
        out.push(this.sessionRow(e, depth + 1, t));
        for (const k of e.kids) {
          if (k.selected) activeAt = out.length;
          out.push(this.kidRow(k, depth + 2, t));
        }
      }
    };
    for (const item of items) {
      if (!item.group) { addPlace(item.place, 0); continue; }
      const g = item.group;
      if (g.selected) activeAt = out.length;
      // Repo groups are local only, so a remote row never gets these.
      const buttons = [
        { name: "worktree", icon: "branch", tip: `New worktree in ${g.key}`, start: () => openStart({ open, repo: g.key, path: g.path, step: "branch" }) },
        { name: "new", icon: "plus", tip: "Start a session in a checkout of this repo", start: () => openStart({ open, repo: g.key, path: g.path }) },
      ];
      out.push(this.foldRow(`repo-${g.key}`, g, g.key, buttons, 0, t));
      if (!this.folded.has(g.key)) for (const x of g.places) addPlace(x, 1);
    }
    return { out, activeAt };
  }

  // The rail: one number per space in list order, with its state.
  compact(order, byId, t) {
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

  render() {
    const t = theme();
    const width = sidebarWidth();
    const collapsed = width < 160;
    const key = checking() ? null : keys().find((k) => k.section === "global" && k.action === "app.palette");
    const hint = paletteHint(window(), width, key?.keys);
    const sp = spaces();
    const { items, order, open, active, waiting, byId } = build(sp, panes(), terminals(), home());
    this.follow(sp.map((s) => s.id), order);
    const { out, activeAt } = collapsed ? { out: this.compact(order, byId, t), activeAt: -1 } : this.rows(items, open, t);
    // Bring the shown session into view when it, or its place in the list, changes.
    if (active !== this.revealed || activeAt !== this.revealedAt) {
      this.revealed = active;
      this.revealedAt = activeAt;
      if (activeAt >= 0) this.scroll.scroll_to_item(activeAt);
    }
    return v_flex().size_full().min_h(0).bg(t.chrome).text_size(13)
      .when(hint !== null, (el) => el.child(search(t, hint)))
      .child(h_flex().h(31).pl(16).pr(10).items_center().justify_between().text_size(11.5).text_color(t.dim)
        .when(collapsed, (el) => el.pl(0).pr(0).justify_center())
        .when(!collapsed, (el) => el.child("Spaces"))
        .child(div().id("space-new").size(26).flex_none().flex().items_center().justify_center().rounded(6).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip("Start a session in a repo, or an empty space")
          .on_click(() => openStart({ open })).child(svg("mods/workspace-chrome/plus.svg").size(14))))
      .children(this.waitingLine(waiting, collapsed, t))
      .child(v_flex().flex_1().min_h(0).px(collapsed ? 0 : 8).pb(14).overflow_y_scrollbar().mode("always").track_scroll(this.scroll)
        .children(out));
  }
}

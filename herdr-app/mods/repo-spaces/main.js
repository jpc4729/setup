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
// session for its space's menu. A local checkout or folder row has three
// buttons: its "+" opens the repo-start popup at that folder's profiles, its
// terminal button a shell there, and its eye shows or hides that folder's saved
// sessions from `cs --list sessions`, the 10 newest, under its live sessions
// at their level, with their logo, title and age. A click on a saved session
// resumes it with `cs --here --session`, and a right-click on a Claude one opens
// the popup to continue it in another Claude profile. Each of these opens in a
// new space of its own: the tab bar then shows only that session. A remote
// row's "+" opens `cs --here` on its machine. A repo row's "+" opens the popup
// at the repo's checkouts, its branch button at a new worktree's branch name,
// and the header's "+" at the repos, with a row for an empty space. The app's
// own space order follows this list, so space.next and space.prev go the same
// way. Based on the shipped `spaces` and `agents` mods; the data is in model.js.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { spaces, machines, panes, terminals, run, exec, openOverlay, theme, layout, home, checking, nextCommand, keys, window, shared, setShared, knownAgents } from "herdr";
import { build, reorder, moves, counts, nextWaiting, paletteHint, freshProfiles, savedSessions, liveSessionKey, savedDue, savedDeadline, resumeArgs, ownerHint } from "./model.js";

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

// The saved sessions of `path`, from cs --list sessions. cd keeps the logical path in $PWD, which cs matches the
// sessions against: exec's cwd would give the physical one.
async function savedOf(path) {
  const r = await exec("zsh", ["-c", 'cd -- "$1" && "$HOME/.local/bin/cs" --list sessions', "zsh", path]);
  if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || `cs exited with ${r.code}`);
  return savedSessions(r.stdout);
}

// Each of these opens in a new space, so the tab bar shows only the new
// session; the session shows under the row that its folder gives, whatever its
// space. A remote row's "+": `cs --here` in `path` on `machine`, which asks for
// the profile or tool to start there, or a saved session of that folder to resume.
const startHere = (path, machine) => run("space.new", { folder: path, machine, argv: ["cs", "--here"] });
// A local row's terminal button: a shell in `path`.
const terminalIn = (path) => run("space.new", { folder: path, machine: "" });

// The repo-start popup, with `props` as its header comment gives them: { open }
// at the repos; { open, repo, path, step? } at the checkouts of `repo`
// (owner/repo), which git lists from `path`, any checkout of it, or at a new
// worktree's branch name with `step` "branch"; { repo?, folder, label, profileTsv, agents }
// at the profiles of `folder`; and { step: "continue", folder, session } at the
// Claude profiles to continue a saved session in. `open` is the folders with
// sessions, which it marks.
const openStart = (props) => openOverlay({ mod: "repo-start", kind: "popup", width: 420, height: 440, props });

const chromeIcon = (name) => `mods/workspace-chrome/${name}.svg`;

// A button at the right of a row, with the svg `icon`, that runs `start(cx)` on
// a click and leaves the row folded or not. `on` marks a toggle that is on.
function rowButton(id, { icon, tip, start, on = false }, t) {
  return div().id(id).size(20).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer()
    .text_color(on ? t.foreground : t.dim).hover((st) => st.bg(t.hover).text_color(t.foreground))
    .when(on, (el) => el.bg(t.hover))
    .tooltip(tip)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => { cx.stop_propagation(); start(cx); })
    .child(svg(icon).size(12));
}

// A dim one-line row under a place's live sessions, about its saved sessions.
const savedNote = (id, text, depth, t) =>
  div().id(id).h(24).flex_none().pl(pad(depth)).pr(8).flex().items_center().text_size(12).text_color(t.dim)
    .child(div().flex_1().min_w(0).truncate().child(text));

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

// A set of keys that localStorage keeps as a JSON array under `name`.
function stored(name) {
  try { return new Set(JSON.parse(localStorage.getItem(name) ?? "[]")); } catch { return new Set(); }
}

// Other windows share storage. Change only the key the user clicked.
function toggleStored(name, key, wasSet) {
  const current = stored(name);
  if (wasSet) current.delete(key);
  else current.add(key);
  localStorage.setItem(name, JSON.stringify([...current]));
  return current;
}

const sidebar = (sp) => build(sp, panes(), terminals(), home(), stored("repos.order"));

export default class RepoSpaces extends View {
  init(_props, cx) {
    this.folded = stored("repos.folded");
    this.eyes = stored("repos.saved"); // the keys of the places that show their saved sessions
    this.saved = new Map(); // each eye's place key to its last load: savedDue's state, with `list` and `error`
    this.staleAt = Infinity; // when a shown list of saved sessions is due again
    this.agents = [];
    this.scroll = ScrollHandle.new();
    this.asked = null; // the last batch of moves: { key, at, tries }
    this.jump = null; // the last jump to a waiting row, as nextWaiting gives it
    if (checking()) return;
    this.preloadProfiles(cx);
    // A batch that lost a sync race is tried again once the app settles.
    cx.timer.every(SETTLE, (cx) => { if (this.asked && this.asked.tries < TRIES && Date.now() - this.asked.at >= SETTLE) cx.notify(); });
    // A render loads the shown lists of saved sessions that are due.
    cx.timer.every(SETTLE, (cx) => { if (Date.now() >= this.staleAt) cx.notify(); });
    cx.spawn(async (cx) => {
      try { this.agents = await knownAgents(); } catch { this.agents = []; }
      cx.notify();
    });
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

  // Profiles are the same in every local folder. Only the popup parses them.
  // On a failed preload the popup retries and shows any error there.
  preloadProfiles(cx) {
    if (this.loadingProfiles || freshProfiles(this.profileCache, Date.now())) return;
    this.loadingProfiles = true;
    cx.spawn(async () => {
      try {
        const r = await exec(`${home()}/.local/bin/cs`, ["--list", "profiles"]);
        if (r.code === 0 && r.stdout.trim()) this.profileCache = { tsv: r.stdout, at: Date.now() };
      } catch {
        this.profileCache = null;
      } finally {
        this.loadingProfiles = false;
      }
    });
  }

  // Moves the spaces of each repo next to each other in the app's order. The list
  // already shows them that way; this makes space.next and space.prev agree.
  // Each move stays inside its machine's block. A move can lose a sync race:
  // the timer in init tries again after SETTLE, at most TRIES times for the same order.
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
    const next = nextWaiting(sidebar(spaces()), this.jump);
    this.jump = next.jump;
    if (next.row) show(next.row);
  }

  fold(key, cx) {
    this.folded = toggleStored("repos.folded", key, this.folded.has(key));
    cx.notify();
  }

  // The eye of the place `key`: turned on, its list loads anew.
  toggleSaved(key, cx) {
    this.eyes = toggleStored("repos.saved", key, this.eyes.has(key));
    this.saved.delete(key);
    cx.notify();
  }

  // The tool's entry among the agents the app knows, as in repo-start: claude
  // and codex by key, agy by the command that starts it.
  agent(tool) {
    return this.agents.find((a) => a.key === tool || a.run?.[0] === tool);
  }

  // Starts a load of the saved sessions of the place `x` when savedDue says so,
  // never in `herdr-app check`; a later load of the place wins over this one.
  loadSaved(x, cx) {
    const live = liveSessionKey(x.entries);
    const last = this.saved.get(x.key) ?? null;
    if (!checking() && savedDue(last, live, Date.now())) {
      const state = { list: last?.list ?? null, error: last?.error ?? null, at: last?.at ?? 0, live, loading: true };
      this.saved.set(x.key, state);
      cx.spawn(async (cx) => {
        let list = null, error = null;
        try { list = await savedOf(x.path); } catch (e) { error = String(e?.message ?? e); }
        if (this.saved.get(x.key) !== state) return;
        Object.assign(state, { list, error, loading: false, at: Date.now() });
        cx.notify();
      });
    }
    const state = this.saved.get(x.key);
    if (state) this.staleAt = Math.min(this.staleAt, savedDeadline(state));
    return state;
  }

  // The saved sessions of the place `x` with its eye on, after its live ones at
  // their `depth`, else a line that says they load, failed or are none.
  savedRows(x, depth, cx, t) {
    const state = this.loadSaved(x, cx);
    const id = `saved-${x.key}`;
    if (state?.error) return [savedNote(id, state.error, depth, t)];
    if (!state?.list) return [savedNote(id, "Loading saved sessions…", depth, t)];
    if (!state.list.length) return [savedNote(id, "No saved sessions", depth, t)];
    return state.list.map((s) => this.savedRow(`${id}-${s.profile}-${s.target}`, s, x.path, depth, t, state));
  }

  // A saved session: an empty state cell, its tool's logo, its title and its
  // age, all dim. A click resumes it, and a right-click on a Claude one opens
  // the popup to continue it in another Claude profile.
  savedRow(id, s, path, depth, t, state) {
    const claude = s.tool === "claude";
    const owner = ownerHint(s.profile, s.tool);
    const tip = `Resume “${s.title}”${owner ? ` in ${owner}` : ""}${claude ? "\nRight-click to continue with another profile" : ""}`;
    return h_flex().id(id).h(24).flex_none().pl(pad(depth)).pr(8).gap(6).items_center().rounded(6).text_size(12)
      .tooltip(tip)
      .hover((st) => st.bg(t.hover))
      .on_click((_e, cx) => {
        run("space.new", { folder: path, machine: "", argv: resumeArgs(s, `${home()}/.local/bin/cs`) });
        // Hide only this result. A refresh or reopening the eye allows a retry.
        if (state.list) state.list = state.list.filter((row) => row !== s);
        cx.notify();
      })
      .when(claude, (el) => el.on_mouse_down("right", () =>
        openStart({ step: "continue", folder: path, session: { target: s.target, title: s.title, profile: s.profile } })))
      .child(div().flex_none().w(12))
      .child(logo(this.agent(s.tool), t))
      .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(s.title))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(owner ? `${owner} · ${s.age}` : s.age));
  }

  // A repo, checkout or folder row: a click folds it. Folded, it is marked when
  // the shown session is in it.
  foldRow(row, tip, buttons, depth, t) {
    const id = row.id;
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
    return this.leafRow(e.id, e, depth, false, () => show(e), t)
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

  // A checkout or folder row's buttons, left to right. The popup and the saved
  // sessions come from this computer, so a remote row keeps only its "+";
  // `repo` is the key of the place's repo group, if any.
  placeButtons(x, repo) {
    if (!x.path) return [];
    const label = x.branch || x.label;
    if (x.machine) return [{ name: "new", icon: chromeIcon("plus"), tip: `New or saved session in ${label}`, start: () => startHere(x.path, x.machine) }];
    const on = this.eyes.has(x.key);
    return [
      { name: "saved", icon: "mods/repo-spaces/eye.svg", on, tip: on ? "Hide saved sessions" : "Show saved sessions", start: (cx) => this.toggleSaved(x.key, cx) },
      { name: "terminal", icon: chromeIcon("terminal"), tip: `Terminal in ${label}`, start: () => terminalIn(x.path) },
      { name: "new", icon: chromeIcon("plus"), tip: `Start a session in ${label}`, start: () => openStart({
        repo, folder: x.path, label, agents: this.agents, profileTsv: freshProfiles(this.profileCache, Date.now()),
      }) },
    ];
  }

  cancelDrag(cx) {
    if (!this.pressed) return;
    this.pressed = this.over = null;
    cx.notify();
  }

  draggable(row, id, peers) {
    return row
      .when(this.pressed === id && !!this.over, (el) => el.opacity(0.5))
      .on_mouse_down("left", () => { this.pressed = id; })
      .on_mouse_move((e, cx) => {
        if (!this.pressed || e.pressed_button !== "left") return;
        const over = this.pressed !== id && peers.includes(this.pressed) ? id : null;
        if (this.over !== over) { this.over = over; cx.notify(); }
      })
      .on_hover((hovered, cx) => {
        if (!hovered && this.over === id) { this.over = null; cx.notify(); }
      })
      .on_mouse_up("left", (_e, cx) => {
        if (this.over !== id) return;
        // Another window can reorder or close a row during the drag.
        // Missing rows can belong to a machine whose layout is offline.
        const keep = machines().some((m) => m.layout !== "ready") ? stored("repos.order") : [];
        const order = reorder(sidebar(spaces()).siblings, this.pressed, id, keep);
        if (order) {
          localStorage.setItem("repos.order", JSON.stringify(order));
          this.asked = null;
        }
        this.cancelDrag(cx);
      });
  }

  // The rows, and where the shown session's row, or the folded row over it, is
  // among them (the list scrolls by its children).
  rows(items, siblings, open, cx, t) {
    const out = [];
    let activeAt = -1;
    const add = ({ id, selected }, row, children) => {
      const start = out.length;
      if (selected) activeAt = start;
      const peers = siblings.get(id);
      out.push(this.draggable(row, id, peers));
      children();
      // A downward drop lands below the whole subtree, even when expanded.
      if (this.over !== id || !peers.includes(this.pressed)) return;
      const after = peers.indexOf(this.pressed) < peers.indexOf(id);
      const at = after ? out.length - 1 : start;
      const line = div().absolute().left(0).right(0).h(2).bg(t.accent);
      out[at] = out[at].relative().child(after ? line.bottom(0) : line.top(0));
    };
    const addPlace = (x, depth, repo = null) => {
      add(x, this.foldRow(x, x.path ?? x.label, this.placeButtons(x, repo), depth, t), () => {
        if (this.folded.has(x.key)) return;
        for (const e of x.entries) {
          add(e, this.sessionRow(e, depth + 1, t), () => {
            for (const k of e.kids) {
              if (k.selected) activeAt = out.length;
              out.push(this.kidRow(k, depth + 2, t));
            }
          });
        }
        if (x.path && !x.machine && this.eyes.has(x.key)) out.push(...this.savedRows(x, depth + 1, cx, t));
      });
    };
    for (const item of items) {
      if (!item.group) { addPlace(item.place, 0); continue; }
      const g = item.group;
      // Repo groups are local only, so a remote row never gets these.
      const buttons = [
        { name: "worktree", icon: chromeIcon("branch"), tip: `New worktree in ${g.key}`, start: () => openStart({ open, repo: g.key, path: g.path, step: "branch" }) },
        { name: "new", icon: chromeIcon("plus"), tip: "Start a session in a checkout of this repo", start: () => openStart({ open, repo: g.key, path: g.path }) },
      ];
      add(g, this.foldRow(g, g.key, buttons, 0, t), () => {
        if (!this.folded.has(g.key)) for (const x of g.places) addPlace(x, 1, g.key);
      });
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

  render(cx) {
    const t = theme();
    const width = sidebarWidth();
    // The checkout label shares its row with three fixed-width buttons.
    const collapsed = width < 210;
    const key = checking() ? null : keys().find((k) => k.section === "global" && k.action === "app.palette");
    const hint = paletteHint(window(), width, key?.keys);
    const sp = spaces();
    const { items, siblings, order, open, active, shown, waiting, byId } = sidebar(sp);
    this.follow(sp.map((s) => s.id), order);
    this.staleAt = Infinity;
    const { out, activeAt } = collapsed ? { out: this.compact(order, byId, t), activeAt: -1 } : this.rows(items, siblings, open, cx, t);
    // Loading saved rows above the active pane must not steal the user's scroll.
    const selected = activeAt < 0 ? null : shown?.terminal ?? active;
    if (selected != null && selected !== this.revealed) this.scroll.scroll_to_item(activeAt);
    this.revealed = selected;
    return v_flex().id("repo-spaces").size_full().min_h(0).bg(t.chrome).text_size(13)
      .on_hover((over, cx) => { if (over && !collapsed) this.preloadProfiles(cx); })
      .on_window_mouse_move((e, cx) => { if (e.pressed_button !== "left") this.cancelDrag(cx); })
      .on_window_mouse_up("left", ({ local_position: p, bounds: b }, cx) => {
        if (!p || !b || p.x < 0 || p.y < 0 || p.x >= b.width || p.y >= b.height) this.cancelDrag(cx);
      })
      .on_mouse_up("left", (_e, cx) => this.cancelDrag(cx))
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

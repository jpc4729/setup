#!/usr/bin/env node
import assert from "node:assert/strict";
import { readlinkSync } from "node:fs";
import { registerHooks } from "node:module";
import { agentTree, checkoutGroups, checkoutsOf, withoutPlace, rowText, railed, HEADER_RIGHT } from "../herdr-app/mods/repo-agents/model.js";
// Herdr isolates mods. The tests can import them together to compare sidebar behavior.
import * as spaces from "../herdr-app/mods/repo-spaces/model.js";
import * as menus from "../herdr-app/mods/repo-spaces/menus.js";
import * as vitals from "../herdr-app/mods/vitals/model.js";

const home = "/Users/me";
const src = `${home}/.local/src`;

let cases = 0;
function test(name, fn) {
  fn();
  cases++;
  if (process.env.VERBOSE) console.log(`ok ${name}`);
}

// Herdr reports an agent's space, its pane's live folder and branch, and the space
// apart. `id` names the space and its one agent; a space is unnamed unless `named`.
function session(id, name, cwd, { branch = "main", named = false, machine = null, folder = cwd } = {}) {
  const space = { id, name, named, machine, folder, branch, tabs: [{ id: `${id}-tab`, name, named: false }] };
  return agentIn({ space }, id, cwd, branch);
}

// A further agent `id` in the space of session `s`, after its others.
function agentIn({ space }, id, cwd, branch = "main") {
  const tab = space.tabs[0].id;
  return {
    space,
    pane: { pane: `${id}-p`, tab, terminal: `${id}-t`, cwd, branch, status: "idle", program: { key: "claude", agent: true } },
    agent: { address: `${id}-t`, pane: `${id}-p`, space: space.id, space_name: space.name, tab, status: "idle", seq: 0, pinned: false, program: { key: "claude" } },
  };
}

const spacesOf = (sessions) => [...new Map(sessions.map(({ space }) => [space.id, space])).values()];
const checkouts = (sessions) => checkoutsOf(sessions.map(({ agent }) => agent), spacesOf(sessions), sessions.map(({ pane }) => pane), home);
const groupsOf = (sessions) => checkoutGroups(sessions.map(({ agent }) => ({ agent, state: "idle" })), checkouts(sessions));

// The groups' labels and their sessions, as the Agents section heads them.
const grouped = (sessions) => groupsOf(sessions).map((g) => [g.label, g.members.map(({ agent }) => agent.space)]);

test("three spaces named .dotfiles head one group, and two main spaces of different repos head two", () => {
  assert.deepEqual(grouped([
    session("s1", ".dotfiles", `${home}/.dotfiles`),
    session("s2", "main", `${src}/demo/atlas/main`),
    session("s3", ".dotfiles", `${home}/.dotfiles`),
    session("s4", "main", `${src}/demo/setup/main`),
    session("s5", ".dotfiles", `${home}/.dotfiles`),
  ]), [
    [".dotfiles main", ["s1", "s3", "s5"]],
    ["atlas › main", ["s2"]],
    ["setup › main", ["s4"]],
  ]);
});

test("a checkout in ~/.local/src heads as its repo and branch, or its folder when detached", () => {
  assert.deepEqual(grouped([
    session("s1", "feat-x", `${src}/demo/atlas/feat-x/web`, { branch: "feat/x" }),
    session("s2", "feat-x", `${src}/demo/atlas/feat-x`, { branch: null }),
  ]), [["atlas › feat/x", ["s1", "s2"]]]);
});

test("a session goes by its own live folder, not by its space's", () => {
  const atlas = session("s1", "atlas", `${src}/demo/atlas/main`);
  const moved = agentIn(atlas, "s1b", `${src}/demo/atlas/review`, "review");
  assert.deepEqual(grouped([atlas, moved]), [["atlas › main", ["s1"]], ["atlas › review", ["s1"]]]);
});

// Space "web" names its first terminal's folder; its second agent works in atlas,
// which space "atlas" already roots, and space "atlas" has a second agent outside it.
const spread = () => {
  const atlas = session("s1", "atlas", `${home}/code/atlas`);
  const web = session("s2", "web", `${home}/code/web`);
  return [atlas, web, agentIn(web, "s2b", `${home}/code/atlas/api`), agentIn(atlas, "s1b", `${home}/code/forks/atlas/docs`)];
};

test("a later agent in a space goes under a root that a space already has, else its own folder, as in repo-spaces", () => {
  assert.deepEqual(groupsOf(spread()).map((g) => [g.label, g.members.map(({ agent }) => agent.address)]), [
    ["atlas main", ["s1-t", "s2b-t"]],
    ["web main", ["s2-t"]],
    ["docs main", ["s1b-t"]],
  ]);
});

test("each agent goes under the checkout key where repo-spaces places its session", () => {
  for (const sessions of [spread(), [session("s1", "main", `${src}/demo/atlas/main`), session("s2", "notes", `${home}/work/notes/drafts`, { named: true }), session("s3", "box", `${src}/demo/atlas/main`, { machine: "box" })]]) {
    const places = {};
    for (const x of spaces.build(spacesOf(sessions), sessions.map(({ pane }) => pane), [], home).items)
      for (const place of x.group?.places ?? [x.place]) for (const e of place.entries) places[e.terminal] = place.key;
    const checkouts = {};
    for (const g of groupsOf(sessions)) for (const { agent } of g.members) checkouts[agent.address] = g.id.replace(/^checkout-/, "");
    assert.deepEqual(checkouts, places);
  }
});

test("checkout groups distinguish detached worktrees and branch folders from plain folders", () => {
  const groups = groupsOf([
    session("worktree", "main", `${src}/demo/atlas/main`, { branch: null }),
    session("repo", "repo", `${home}/repo`),
    session("folder", "notes", `${home}/notes`, { branch: null }),
  ]);
  assert.deepEqual(groups.map((g) => g.isCheckout), [true, true, false]);
});

test("other folders head as their root folder and branch, as in repo-spaces", () => {
  assert.deepEqual(grouped([
    session("s1", ".dotfiles", `${home}/.dotfiles/dot_config`),
    session("s2", ".dotfiles", `${home}/.dotfiles`),
    session("s3", ".dotfiles", `${home}/.dotfiles`, { branch: "wip" }),
    session("s4", "notes", `${home}/work/notes/drafts`, { named: true, branch: null }),
    session("s5", "~", home, { branch: null }),
  ]), [
    [".dotfiles main", ["s1", "s2"]],
    [".dotfiles wip", ["s3"]],
    ["drafts", ["s4"]],
    ["~", ["s5"]],
  ]);
});

test("a remote space, or one with no live folder, keeps a group of its own", () => {
  assert.deepEqual(grouped([
    session("s1", "main", `${src}/demo/atlas/main`, { machine: "box" }),
    session("s2", "main", `${src}/demo/atlas/main`, { machine: "box" }),
    session("s3", "scratch", null, { folder: "" }),
  ]), [["main", ["s1"]], ["main", ["s2"]], ["scratch", ["s3"]]]);
});

test("an agent whose space or pane the app no longer lists keeps its space name", () => {
  const items = [{ agent: { address: "t1", pane: "gone", space: "gone", space_name: "old" }, state: "idle" }];
  assert.deepEqual(checkoutGroups(items, checkoutsOf(items.map(({ agent }) => agent), [], [], home)).map((g) => [g.id, g.label, g.state]), [["checkout-id:gone", "old", null]]);
});

// The place (checkoutsOf) of the one agent of `s`.
const placeOf = (s) => checkouts([s]).get(s.agent.address);
const dotfiles = () => session("d1", ".dotfiles", `${home}/.dotfiles`);
const paper = () => session("p1", "feat-paper-designs-match", `${src}/demo/atlas/feat-paper-designs-match`, { branch: "feat/paper-designs-match" });

test("a title drops a final | and the branch or folder of its checkout, as in repo-spaces", () => {
  assert.equal(withoutPlace("Fix login | .dotfiles", placeOf(dotfiles()).names), "Fix login");
  assert.equal(withoutPlace("Fix login | main", placeOf(dotfiles()).names), "Fix login");
  assert.equal(withoutPlace("Analyze paper design | feat-paper-designs-match", placeOf(paper()).names), "Analyze paper design");
  assert.equal(withoutPlace("Analyze paper design | feat/paper-designs-match", placeOf(paper()).names), "Analyze paper design");
  assert.equal(withoutPlace("x | other", placeOf(paper()).names), "x | other");
  assert.equal(withoutPlace(" | main", placeOf(dotfiles()).names), " | main");
});

test("withoutPlace and repo-spaces' sessionLabel shorten the same titles", () => {
  const sessions = [
    dotfiles(), paper(),
    session("r1", "box", `${src}/demo/atlas/main`, { machine: "box", branch: "dev" }),
    session("n1", "scratch", null, { folder: "", branch: null }),
    session("h1", "~", home, { branch: null }),
    session("w1", "notes", `${home}/work/notes/drafts`, { named: true, branch: "wip" }),
  ];
  const at = checkouts(sessions);
  for (const x of spaces.build(spacesOf(sessions), sessions.map(({ pane }) => pane), [], home).items)
    for (const place of x.group?.places ?? [x.place])
      for (const e of place.entries)
        for (const title of [`T | ${place.branch}`, `T | ${place.label}`, "x | other", ` | ${place.label}`, "T"])
          assert.equal(withoutPlace(title, at.get(e.terminal).names), spaces.sessionLabel(title, place), `${place.key}: ${title}`);
});

test("three spaces named main in three repos give three checkout labels", () => {
  const sessions = ["atlas", "setup", "web"].map((repo, i) => session(`m${i}`, "main", `${src}/jpc/${repo}/main`));
  assert.deepEqual([...checkouts(sessions).values()].map((p) => p.label), ["atlas › main", "setup › main", "web › main"]);
});

const text = (over = {}) => rowText({ label: "Analyze paper design | feat-paper-designs-match", programName: "Claude Code", status: "blocked", ageText: "36m", place: placeOf(paper()), grouped: false, ...over });

test("a row names its agent first, with its checkout after it in Priority and Pinned only", () => {
  assert.deepEqual([text().title, text().secondary], ["Analyze paper design", "atlas › feat/paper-designs-match"]);
  assert.deepEqual([text({ grouped: true }).title, text({ grouped: true }).secondary], ["Analyze paper design", null]);
  assert.equal(text({ status: "working", ageText: "22m" }).tip, "Analyze paper design | feat-paper-designs-match · Claude Code · atlas › feat/paper-designs-match · Working for 22m");
});

test("a title that is only a number shows the program's name", () => {
  assert.equal(text({ label: "1" }).title, "Claude Code");
  assert.equal(text({ label: "1", programName: undefined }).title, "1");
});

test("unknown ages are omitted and Done is unread", () => {
  assert.ok(text({ ageText: null, status: "done" }).tip.endsWith("Done, unread"));
});

test("the header button matches repo-spaces'", () => {
  assert.equal(HEADER_RIGHT, menus.HEADER_RIGHT);
});

test("the section turns into the rail below the width of Spaces' and Vitals' rail", () => {
  for (const width of [159, 160, 199, 200, 268]) {
    assert.equal(railed(width), menus.sidebarLayout(width).rail, `${width}`);
    assert.equal(railed(width), vitals.form(width) === "bars", `${width}`);
  }
});

// The Agents list as the app draws it, with stand-ins for the app's modules: the
// sessions in `app.sessions`, the sort in `app.sort`, the last agent order in `app.order`.
// `app.focused` is the app's focused pane and `app.runs` the commands the list ran.
const app = { sessions: [], sort: "grouped", order: null, focused: null, runs: [] };
globalThis.repoAgentsApp = app;
globalThis.window = { viewport_size: () => ({ width: 600, height: 300 }) };
const host = `
  const app = globalThis.repoAgentsApp;
  export const agents = () => app.sessions.map((s) => s.agent).filter(Boolean);
  export const machines = () => app.machines ?? [];
  export const panes = () => app.sessions.map((s) => s.pane);
  export const spaces = () => [...new Map(app.sessions.map((s) => [s.space.id, s.space])).values()];
  export const terminals = () => app.terminals ?? [], focused = () => app.focused, home = () => ${JSON.stringify(home)}, checking = () => app.checking ?? true;
  export const shared = (key) => (key === "agents.sort" ? app.sort : app.shared?.get(key)), layoutOptions = () => app.layoutOptions?.() ?? {};
  export const setShared = (key, value) => app.shared.set(key, value);
  export const layout = () => { app.reads++; return { children: [{ id: "sidebar", size: { px: app.width } }] }; };
  export const settings = () => ({ zoom: app.zoom ?? 3 }), openOverlay = (spec) => { app.overlay = spec; };
  export const props = () => ({}), theme = () => ({}), closeOverlay = () => {}, nextCommand = () => app.nextCommand();
  export const setAgentOrder = (addresses) => { app.order = addresses; return null; };
  export const hc = async () => ({ code: 0 }), window = () => null;
  export const run = (...command) => { app.runs.push(command); return null; };
  export class View {}
  export const div = () => new Proxy({ parts: [] }, { get: (row, key, self) => key in row ? row[key] : (arg, fn) => {
    if (key === "id") row.id = arg;
    if (key === "child") row.parts.push(arg);
    if (key === "children") row.parts.push(...arg);
    if (key === "tooltip") row.tip = arg;
    if (key === "content") row.popup = arg;
    if (key === "on_click") row.click = arg;
    if (key === "on_hover") row.hovered = arg;
    if (key === "on_size_change") row.resize = arg;
    if (key === "accessibility_label") row.said = arg;
    if (key === "when" && arg) fn(self);
    if (key === "on_click" && row.id === "sheet-agents-expand") app.expand = arg;
    if (key === "on_click" && row.id === "sheet-agent-sort") app.openSort = arg;
    if (key === "overflow_y_scrollbar") row.scrolls = true;
    return self;
  } });
  export const image = (file) => Object.assign(div(), { file }), svg = image, h_flex = div, v_flex = div;
  export const Popup = { new: (id, trigger) => div().id(id).child(trigger) };
`;
const storage = new Map();
globalThis.localStorage = {
  get length() { return storage.size; },
  key: (i) => [...storage.keys()][i] ?? null,
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
};
registerHooks({
  resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name)
    ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx),
});
const { AgentList } = await import("../herdr-app/mods/repo-agents/agents.js");
const { RowFocus } = await import("../herdr-app/mods/repo-agents/focus.js");
const { default: RepoAgents } = await import("../herdr-app/mods/repo-agents/main.js");

test("Agents uses the layout on first paint and after zoom, then the measured sidebar width", () => {
  const view = new RepoAgents();
  view.init({}, {});
  app.width = 199;
  app.reads = 0;
  const draw = () => { app.expand = null; return view.render({}); };
  const first = draw();
  assert.ok(app.expand);
  let changes = 0;
  const cx = { notify() { changes++; } };
  first.resize({ width: 600 }, cx);
  const wide = draw();
  assert.equal(app.expand, null);
  wide.resize({ width: 600 }, cx);
  assert.equal(changes, 1);
  assert.equal(app.reads, 1);
  app.zoom = 2;
  draw();
  assert.ok(app.expand);
  assert.equal(app.reads, 2);
  delete app.zoom;
  draw();
  assert.ok(app.expand, "changing zoom back does not revive a stale width");
});

test("Expand opens every narrow rail even when the remembered width is also narrow", () => {
  for (const [width, remembered, expected] of [[160, 199, 268], [180, 320, 320], [199, 160, 268]]) {
    app.runs = [];
    app.width = width;
    app.shared = new Map([["layout", "workbench"], ['["sidebar.width","workbench"]', remembered]]);
    app.expand = null;
    const view = new RepoAgents();
    view.init({}, {});
    view.render({});
    app.expand();
    assert.deepEqual(app.runs, [["layout.resize", { id: "sidebar", px: expected }]], String(width));
  }
});

test("Expand always opens a measured rail even when the layout still reports a wide sidebar", () => {
  app.width = 268;
  app.zoom = 1;
  app.shared = new Map([["layout", "workbench"]]);
  app.expand = null;
  const view = new RepoAgents();
  view.init({}, {});
  view.render({}).resize({ width: 199 }, { notify() {} });
  view.render({});
  for (const sidebar_button of ["rail", "hide"]) {
    app.layoutOptions = () => ({ sidebar_button });
    app.runs = [];
    app.expand();
    assert.deepEqual(app.runs, [["layout.resize", { id: "sidebar", px: 268 }]]);
  }
  delete app.layoutOptions;
  delete app.zoom;
});

test("the agent sort menu fits a short zoomed window and both choices can scroll", () => {
  const view = new RepoAgents();
  view.init({}, {});
  view.agentList({}, false);
  app.openSort();
  assert.deepEqual([app.overlay.width, app.overlay.height], [184, 84]);
  assert.equal(view.sortMenu({}).scrolls, true);
});

test("Agents links to the Spaces modules for layout, row focus, live status and grouping", () => {
  for (const file of ["layout.js", "focus.js", "live.js", "place.js", "popup.js", "status.js"]) {
    const link = new URL(`../herdr-app/mods/repo-agents/${file}`, import.meta.url);
    assert.equal(readlinkSync(link), `../repo-spaces/${file}`);
  }
  for (const mod of ["repo-notes", "vitals"]) {
    const link = new URL(`../herdr-app/mods/${mod}/layout.js`, import.meta.url);
    assert.equal(readlinkSync(link), "../repo-spaces/layout.js");
  }
});

test("both lists count the same raw reports and kept descendants, including on the rail", () => {
  const path = `${src}/demo/atlas/main`;
  const kept = session("kept", "main", path);
  kept.agent.pinned = true;
  kept.agent.status = kept.pane.status = "done";
  const sessions = [kept, session("lead", "main", path), session("other", "main", path)];
  const panes = sessions.map((s) => s.pane);
  const agents = sessions.map((s) => s.agent);
  const terminals = [
    { address: "kept-t", parent: "one", state: "live", status: "working" },
    { address: "two", parent: "kept-t", state: "live", status: "error" },
    { address: "one", parent: "lead-t", state: "live", status: "done" },
    { address: "unknown", parent: "lead-t", state: "live", status: "unknown" },
    { address: "old", parent: "lead-t", state: "exited", status: "error" },
  ];
  const { items, rows } = spaces.build(spacesOf(sessions), panes, terminals, home);
  const { count, subagents, status, totals } = items[0].group;
  assert.deepEqual(totals, { blocked: 1, done: 1, working: 0, idle: 3, unreported: 1 });
  for (const rail of [false, true]) {
    const tree = agentTree(agents, panes, terminals, rail);
    assert.deepEqual(tree.summary, { count, subagents, status, totals });
    const root = tree.items.find((e) => e.agent.address === "lead-t");
    assert.deepEqual([root.agent.status, root.state], ["idle", "blocked"]);
    assert.deepEqual(root.kids.map((k) => [k.terminal.address, k.status, k.lines]),
      rows[0].kids.map((k) => [k.terminal, k.status, k.lines]));
  }
});

// A row that keeps its mouse-down and key handlers, a focus handle, and a cx whose timers run at once.
function rowStandIn() {
  const handlers = {};
  const row = new Proxy({}, {
    get: (_row, key) => (...args) => {
      if (key === "on_mouse_down") handlers[`mouse_down:${args[0]}`] = args[1];
      if (key === "on_key_down") handlers.key_down = args[0];
      return row;
    },
  });
  return { row, handlers };
}
const handleStandIn = (focused) => ({ focused, moved: 0, is_focused() { return this.focused; }, focus() { this.moved++; } });
const cx = { notify() {}, stop_propagation() {}, timer: { after: (_ms, fn) => fn(cx) } };

test("a left or right press on a row leaves the keyboard on the pane it was on, not on the row", () => {
  const focus = new RowFocus();
  const handle = handleStandIn(true);
  focus.handles.set("agent-a1-t", handle);
  const { row, handlers } = rowStandIn();
  focus.focusable(row, "agent-a1-t", { activate() {} }, {});
  for (const [shown, command] of [[{ pane: "p9", terminal: "t9" }, { pane: "p9" }], [{ pane: null, terminal: "t8" }, { terminal: "t8" }]]) {
    for (const button of ["left", "right"]) {
      app.focused = shown;
      app.runs = [];
      focus.keyboard = true;
      handlers[`mouse_down:${button}`]?.({}, cx);
      assert.deepEqual(app.runs, [["pane.focus", command]], button);
      assert.equal(focus.keyboard, false, button);
    }
  }
  // The click's own pane.focus already moved the keyboard to a pane.
  handle.focused = false;
  app.runs = [];
  handlers["mouse_down:left"]({}, cx);
  assert.deepEqual(app.runs, []);
});

test("only Tab or an arrow shows the ring, and pane.go gives the keyboard to the shown agent's row, else the first", () => {
  const focus = new RowFocus();
  focus.keyMoved({ keystroke: "a" }, cx);
  assert.equal(focus.keyboard, false);
  focus.keyMoved({ keystroke: "tab" }, cx);
  assert.equal(focus.keyboard, true);
  focus.keyboard = false;
  for (const id of ["agent-a", "agent-b"]) { focus.handle(id); focus.handles.set(id, handleStandIn(false)); }
  focus.sync(cx);
  focus.enter("agent-b");
  assert.deepEqual([focus.handles.get("agent-a").moved, focus.handles.get("agent-b").moved, focus.keyboard], [0, 1, true]);
  focus.enter(null);
  assert.equal(focus.handles.get("agent-a").moved, 1);
});

test("a delayed focus update keeps every handle when the list returns to the same rows", () => {
  app.checking = false;
  try {
    for (const size of [1, 200]) {
      const focus = new RowFocus();
      const tasks = [];
      let made = 0, released = 0, redraws = 0;
      const ui = {
        timer: { after: (_ms, fn) => tasks.push(fn) },
        focus_handle() { made++; return { ...handleStandIn(false), release() { released++; } }; },
        notify() { redraws++; },
      };
      const render = (prefix) => {
        for (let i = 0; i < size; i++) focus.handle(prefix + i);
        focus.sync(ui);
      };
      render("a");
      tasks.shift()(ui);
      const first = focus.handles.get("a0");
      first.focused = true;
      render("b");
      render("a");
      assert.equal(tasks.length, 1);
      tasks.shift()(ui);
      assert.deepEqual([made, released, redraws], [size, 0, 1]);
      assert.equal(focus.handles.get("a0"), first);
      assert.ok(focus.hasKeyboard());

      render("b");
      render("c");
      tasks.shift()(ui);
      assert.deepEqual([made, released, redraws], [2 * size, size, 2]);
      assert.deepEqual([...focus.handles.keys()], Array.from({ length: size }, (_, i) => "c" + i));
    }
  } finally { app.checking = true; }
});

test("moving between sidebars or back to a terminal removes stale details without a live data change", () => {
  const path = `${src}/demo/atlas/main`;
  app.sessions = [session("a", "main", path), session("b", "main", path)];
  const list = new AgentList(null, false);
  list.focus.keyboard = true;
  const first = handleStandIn(true), second = handleStandIn(false);
  const tasks = [];
  let redraws = 0;
  const ui = { notify() { redraws++; }, timer: { after(ms, fn) { tasks.push(fn); } } };
  const render = () => {
    const rows = list.rows({}, false);
    list.focus.sync(ui);
    return rows.filter((x) => x.parts.some((part) => part.parts?.some((p) => Object.hasOwn(p, "popup")))).map((x) => x.id);
  };
  for (const row of list.rows({}, false)) list.focus.handles.set(row.id, handleStandIn(false));
  list.focus.handles.set("agent-a-t", first);
  list.focus.handles.set("agent-b-t", second);
  app.checking = false;
  assert.deepEqual(render(), ["agent-a-t"]);
  assert.equal(tasks.length, 1);
  tasks.shift()(ui);
  assert.equal(redraws, 0, "no redraw with unchanged focus");
  list.focus.keyMoved({ keystroke: "tab" }, ui);
  first.focused = false;
  second.focused = true;
  tasks.shift()(ui);
  assert.ok(redraws);
  assert.deepEqual(render(), ["agent-b-t"]);
  redraws = 0;
  second.focused = false;
  tasks.shift()(ui);
  assert.equal(redraws, 1);
  assert.deepEqual(render(), []);
  assert.equal(tasks.length, 0);
  app.checking = true;
});

test("after its popup closes, the list takes the keyboard back only if a row had it when it opened", () => {
  const focus = new RowFocus();
  const row = handleStandIn(false);
  focus.handle("agent-a");
  focus.handles.set("agent-a", row);
  focus.sync(cx);
  focus.overlayOpening();
  focus.focusCommand("agent-a");
  assert.equal(row.moved, 0, "the keyboard was in a terminal");
  focus.focusCommand("agent-a");
  assert.equal(row.moved, 1, "a later pane.go");
  row.focused = true;
  focus.overlayOpening();
  focus.focusCommand("agent-a");
  assert.equal(row.moved, 2, "a row had the keyboard");
});

test("a key or a row press that the list sees after its popup opened ends what it saved, so a pane.go after a popup that sent no focus still moves", () => {
  const focus = new RowFocus();
  const row = handleStandIn(false);
  focus.handles.set("agent-a", row);
  const { row: element, handlers } = rowStandIn();
  focus.focusable(element, "agent-a", { activate() {} }, {});
  for (const [seen, name] of [[() => focus.keyMoved({ keystroke: "a" }, cx), "a key"], [() => handlers["mouse_down:left"]({}, cx), "a press"]]) {
    const before = row.moved;
    focus.overlayOpening();
    seen();
    focus.focusCommand("agent-a");
    assert.equal(row.moved - before, 1, name);
  }
});

test("agent.next and agent.prev follow the rows as grouped by checkout", () => {
  app.sessions = [
    session("a1", ".dotfiles", `${home}/.dotfiles`),
    session("a2", "atlas", `${src}/demo/atlas/main`),
    session("a3", ".dotfiles", `${home}/.dotfiles`),
  ];
  for (const [sort, order] of [["grouped", ["a1-t", "a3-t", "a2-t"]], ["priority", ["a3-t", "a2-t", "a1-t"]]]) {
    app.sort = sort;
    app.sessions.forEach(({ agent }, i) => { agent.seq = i; });
    new AgentList(null, false).rows({}, false);
    assert.deepEqual(app.order, order, sort);
  }
});

const content = (row) => typeof row === "string" ? [row] : typeof row.file === "string" ? [row.file.split("/").at(-1).slice(0, -4)] : row.parts.flatMap(content);

test("a row's screen reader label says its name, checkout, state and time in it", () => {
  const s = paper();
  s.pane.title = "Analyze paper design | feat-paper-designs-match";
  s.agent.program.name = "Claude Code";
  app.sessions = [s];
  for (const [status, minutes, pinned, detail] of [["blocked", 36, false, "Needs you for 36m"], ["working", 22, true, "Working for 22m · pinned"]]) {
    Object.assign(s.agent, { status, since: Date.now() - minutes * 60000, pinned });
    const row = new AgentList(null, false).rows({}, false).find((r) => r.id === "agent-p1-t");
    assert.equal(row.said.split("\n")[0], `Analyze paper design | feat-paper-designs-match · Claude Code · atlas › feat/paper-designs-match · ${detail}`);
    assert.equal(row.said, row.tip);
  }
});

function keptWorker() {
  const path = `${src}/demo/atlas/main`;
  const lead = session("lead", "main", path);
  const worker = agentIn(lead, "worker", path);
  lead.pane.title = lead.agent.title = "Lead";
  worker.pane.title = worker.agent.title = "Worker";
  worker.agent.pinned = true;
  worker.agent.focused = true;
  app.focused = { agent: "worker-t" };
  app.sessions = [worker, lead, session("other", "main", path)];
  app.terminals = [{ address: "worker-t", name: "Worker", parent: "lead-t", state: "live" }];
  app.sort = "grouped";
}

const persistentList = () => new AgentList({ timer: { every() {} } }, true);

test("an older working report cannot replace a later done report that kept the idle priority", () => {
  storage.clear();
  const active = persistentList(), stale = persistentList(), { agent } = dotfiles();
  try {
    active.track([{ ...agent, status: "idle", since: 100 }], 100);
    active.track([{ ...agent, status: "done", since: 300 }], 300);
    stale.track([{ ...agent, status: "working", since: 200 }], 400);
    assert.deepEqual(stale.changed.get(agent.address), { s: "idle", since: 300, at: 100 });
  } finally { storage.clear(); }
});

test("a returning agent with the same state uses the change time seen by the active window", () => {
  const stale = persistentList(), active = persistentList();
  const a = dotfiles(), b = paper();
  const now = Date.now();
  app.sort = "priority";
  app.sessions = [a, b];
  a.agent.status = b.agent.status = "working";
  a.agent.since = now - 400;
  b.agent.since = now - 300;
  try {
    stale.track([a.agent], now - 400);
    stale.track([a.agent, b.agent], now - 300);
    active.track([{ ...a.agent, status: "idle", since: now - 150 }, b.agent], now - 150);
    a.agent.since = now - 100;
    active.track([a.agent, b.agent], now - 100);
    for (const view of [active, stale]) {
      view.rows({}, false);
      assert.deepEqual(app.order, ["d1-t", "p1-t"]);
    }
  } finally { storage.clear(); }
});

test("a stale window preserves another window's new agent, its first change time and its fold", () => {
  const first = persistentList(), stale = persistentList();
  const a = dotfiles(), b = paper();
  a.agent.status = b.agent.status = "working";
  a.agent.seq = 1;
  const now = Date.now();
  a.agent.since = now - 400;
  app.sort = "priority";
  app.sessions = [a];
  app.terminals = [{ address: "one", parent: "d1-t", state: "live", status: "working" }];
  try {
    first.track([a.agent], now - 300);
    const row = first.rows({}, false).find((r) => r.id === "agent-d1-t");
    row.parts.find((part) => part.id === "helper-fold-d1-t").click(null, cx);
    stale.track([b.agent], now - 200);
    stale.track([{ ...a.agent, status: "idle", since: now - 500 }], now - 100);
    app.sessions = [a, b];
    for (const view of [stale, persistentList()]) {
      const rows = view.rows({}, false);
      assert.deepEqual(app.order, ["p1-t", "d1-t"]);
      assert.ok(!rows.some((r) => r.id.startsWith("helper-")));
    }
  } finally {
    app.terminals = [];
    storage.clear();
  }
});

test("a transition writes only the changed age and keeps legacy priority, folds and the 30-day boundary", () => {
  const now = Date.now(), cutoff = now - 30 * 86400000;
  const history = Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`past-${i}`, { s: "idle", at: now - i }]));
  storage.set("agents.changed", JSON.stringify({ ...history, expired: { s: "working", at: cutoff - 1 },
    boundary: { s: "idle", at: cutoff }, "d1-t": { status: "idle", at: cutoff - 2 }, "p1-t": { s: "idle", at: now - 1 } }));
  storage.set("helpers.folded", JSON.stringify({ expired: true, boundary: false, "d1-t": true }));
  const { setItem } = localStorage;
  try {
    const view = persistentList();
    const a = dotfiles(), b = paper();
    app.sort = "priority";
    app.sessions = [a, b];
    a.agent.seq = 1;
    view.track([a.agent, b.agent, { address: "other", status: "working" }], now);
    assert.deepEqual(JSON.parse(storage.get("helpers.folded")), { boundary: false, "d1-t": true });
    view.rows({}, false);
    assert.deepEqual(app.order, ["p1-t", "d1-t"]);
    const writes = [];
    localStorage.setItem = (key, value) => { writes.push(value.length); setItem(key, value); };
    a.agent.status = "done";
    view.track([a.agent, b.agent], now + 1);
    assert.deepEqual(writes, [], "reading an unread completion does not reset its age");
    a.agent.status = "working";
    view.track([a.agent, b.agent], now + 2);
    const bytes = writes.reduce((sum, size) => sum + size, 0);
    assert.ok(bytes > 0 && bytes < 200, `write sizes: ${writes}`);
    assert.deepEqual(JSON.parse(storage.get("helpers.folded")), { "d1-t": true });
  } finally {
    localStorage.setItem = setItem;
    storage.clear();
  }
});

test("helper folds read the choices and layout once per list and keep another window's click", () => {
  app.sort = "grouped";
  app.sessions = [dotfiles(), paper()];
  app.terminals = [
    { address: "one", parent: "d1-t", state: "live", status: "working" },
    { address: "two", parent: "p1-t", state: "live", status: "working" },
  ];
  const list = persistentList();
  const { getItem } = localStorage;
  let choices = 0, layouts = 0, helpers = "folded";
  localStorage.getItem = (key) => { if (key === "helpers.folded") choices++; return getItem(key); };
  app.layoutOptions = () => { layouts++; return { helpers }; };
  storage.set("helpers.folded", JSON.stringify({ expired: true }));
  try {
    const rows = list.rows({}, false);
    assert.deepEqual([choices, layouts, storage.get("helpers.folded")], [1, 1, "{}"], "tracking prunes expired choices");
    assert.ok(!rows.some((row) => row.id.startsWith("helper-")));
    storage.set("helpers.folded", JSON.stringify({ "p1-t": true }));
    const lead = rows.find((row) => row.id === "agent-d1-t");
    lead.parts.find((part) => part.id === "helper-fold-d1-t").click(null, cx);
    assert.deepEqual(JSON.parse(storage.get("helpers.folded")), { "p1-t": true, "d1-t": false });
    choices = layouts = 0;
    const shown = () => list.rows({}, false).map((row) => row.id).filter((id) => id.startsWith("helper-"));
    assert.deepEqual(shown(), ["helper-d1-t-one"]);
    assert.deepEqual([choices, layouts], [1, 0], "both agents have an explicit choice");
    storage.delete("helpers.folded");
    helpers = "open";
    assert.deepEqual(shown(), ["helper-d1-t-one", "helper-p1-t-two"]);
    assert.deepEqual([choices, layouts], [2, 1]);
    list.rows({}, true);
    app.terminals = [];
    assert.deepEqual(shown(), []);
    assert.deepEqual([choices, layouts], [2, 1], "the rail and agents without helpers need no fold settings");
  } finally {
    localStorage.getItem = getItem;
    delete app.layoutOptions;
    storage.clear();
  }
});

test("a kept worker before its parent in an unnamed tab does not supply the parent's title", () => {
  keptWorker();
  const parent = new AgentList(null, false).rows({}, false).find((row) => row.id === "agent-lead-t");
  assert.deepEqual([content(parent)[1], parent.tip.split(" · ")[0], parent.said.split(" · ")[0]], ["Lead", "Lead", "Lead"]);
});

test("an unavailable worker in the same tab cannot supply the local agent's title", () => {
  keptWorker();
  app.machines = [{ name: "dev", layout: "unavailable" }];
  app.sessions[0].pane.terminal = app.sessions[0].agent.address = "dev/worker-t";
  const row = new AgentList(null, false).rows({}, false).find((r) => r.id === "agent-lead-t");
  assert.equal(content(row)[1], "Lead");
  app.machines = [];
});

// Run the real command loop for one pane.go into a list with live handles.
async function focusFromPane(width) {
  keptWorker();
  const view = new RepoAgents();
  let loop;
  const ui = { notify() {}, spawn(fn) { loop = fn; }, timer: { every() {}, after(_ms, fn) { fn(ui); } }, focus_handle: () => handleStandIn(false) };
  app.width = width;
  app.checking = false;
  const stop = new Error("end of command stream");
  app.nextCommand = () => { app.nextCommand = () => { throw stop; }; return "focus"; };
  try {
    view.init({}, ui);
    view.render(ui);
    await assert.rejects(loop(ui), (error) => error === stop);
    return [...view.agents.focus.handles].filter(([, handle]) => handle.moved).map(([id]) => id);
  } finally {
    app.checking = true;
    app.nextCommand = null;
  }
}

const focusedRows = [await focusFromPane(268), await focusFromPane(44)];
test("pane.go focuses the kept worker's subrow in the list and its own row on the rail", () => {
  assert.deepEqual(focusedRows, [["helper-lead-t-worker-t"], ["agent-worker-t"]]);
});

test("Agents counts a pinned grandchild once and keeps the parent in the child's priority group until it is read", () => {
  const path = `${src}/demo/atlas/main`;
  const lead = session("lead", "main", path);
  const worker = session("worker", "main", path);
  const other = session("other", "main", path);
  worker.agent.pinned = true;
  other.agent.status = other.pane.status = "working";
  app.sessions = [worker, lead, other];
  app.terminals = [
    { address: "worker-t", parent: "middle", state: "live", status: "error" },
    { address: "middle", parent: "lead-t", state: "live", status: "done" },
    { address: "old", parent: "lead-t", state: "finished", status: "error" },
  ];
  app.runs = [];
  const view = new AgentList(null, false);
  const key = `checkout-${checkouts(app.sessions).get("lead-t").key}`;
  for (const [status, priority, glyph, dot] of [["blocked", "blocked", "message-square-warning", "blocked"], ["done", "done", "circle-check", "done"], ["idle", "idle", "activity", "working"]]) {
    worker.agent.status = worker.pane.status = status;
    const original = structuredClone([app.sessions, app.terminals]);
    app.sort = "priority";
    const rows = view.rows({}, false);
    const section = rows.findIndex((row) => row.id === `agent-section-status-${priority}`);
    assert.ok(section >= 0, priority);
    if (status !== "idle") assert.equal(rows[section + 1].id, "agent-lead-t");
    assert.deepEqual(app.order, status === "idle" ? ["other-t", "lead-t", "worker-t"] : ["lead-t", "worker-t", "other-t"]);
    app.sort = "grouped";
    view.folded.add(key);
    const [header] = view.rows({}, false);
    assert.deepEqual(content(header), ["chevron-right", "git-branch", "atlas › main", glyph, "2", `dot-${dot}`]);
    view.folded.delete(key);
    const expanded = view.rows({}, false);
    assert.deepEqual(app.order, ["lead-t", "worker-t", "other-t"]);
    assert.deepEqual(expanded.map((r) => r.id), [
      `agent-section-${key}`, "agent-lead-t", "helper-lead-t-middle", "helper-lead-t-worker-t", "agent-other-t",
    ]);
    expanded[3].hovered(true, { notify() {} });
    assert.ok(view.rows({}, false)[3].parts.some((part) => part.id === "pin-worker-t"), "the nested row keeps Unpin");
    view.rows({}, true);
    assert.deepEqual(app.order, ["worker-t", "lead-t", "other-t"], "the rail has one row per agent pane");
    assert.deepEqual([app.sessions, app.terminals], original);
    assert.deepEqual(app.runs, []);
  }
});

test("an unreported pane overrides a raw error and still focuses its pane", () => {
  const kept = session("kept", "main", `${src}/demo/atlas/main`);
  kept.agent = null;
  kept.pane.status = null;
  kept.pane.program = { key: "antigravity", name: "Antigravity", icon: "icons/antigravity.svg", agent: true };
  app.sessions = [kept, session("lead", "main", `${src}/demo/atlas/main`)];
  app.terminals = [{ address: "kept-t", parent: "lead-t", state: "live", status: "error" }];
  app.sort = "grouped";
  app.runs = [];
  const row = new AgentList(null, false).rows({}, false).find((r) => r.id === "helper-lead-t-kept-t");
  assert.deepEqual(content(row), ["circle-help", "antigravity", "kept-t", "dot-unreported"]);
  assert.match(row.said, /Unreported/);
  assert.doesNotMatch(row.said, /Error/);
  kept.pane.title = "Review changes";
  const titled = new AgentList(null, false).rows({}, false).find((r) => r.id === "helper-lead-t-kept-t");
  assert.ok(content(titled).includes("Review changes"));
  row.click();
  assert.deepEqual(app.runs, [["pane.focus", { terminal: "kept-t" }]]);
});

test("a Workbench child shows its task name and puts its settings in the tooltip; other children keep their names", () => {
  app.sessions = [session("lead", "main", `${src}/demo/atlas/main`)];
  app.terminals = [
    { address: "wb-1a2b", name: "w-1a2b", parent: "lead-t", state: "live", status: "working", labels: {
      herd: "/tmp/run", name: "fix-login", role: "reviewer", tool: "claude", model: "opus", effort: "high", depth: "2", attempt: "3",
    } },
    { address: "wb-short", parent: "lead-t", state: "live", status: "working", labels: { herd: "/tmp/run", name: "docs", tool: "codex" } },
    { address: "plain", name: "plain-name", parent: "lead-t", state: "live", status: "working", labels: { name: "not-workbench", role: "worker" } },
  ];
  app.sort = "grouped";
  const rows = new AgentList(null, false).rows({}, false);
  const [full, short, plain] = ["wb-1a2b", "wb-short", "plain"].map((child) => rows.find((r) => r.id === `helper-lead-t-${child}`));
  assert.ok(content(full).includes("fix-login"));
  assert.match(full.tip, /^fix-login · reviewer · claude · opus · high · depth 2 · attempt 3 · /);
  assert.equal(full.said, full.tip);
  assert.match(short.tip, /^docs · codex · /);
  assert.ok(content(plain).includes("plain-name"));
  assert.doesNotMatch(plain.tip, /not-workbench|worker/);
});

test("a parent keeps its own dot beside its child chip, even when pinned or focused", () => {
  const lead = session("lead", "atlas", `${src}/demo/atlas/main`);
  lead.agent.since = null;
  lead.agent.program.name = "Claude Code";
  lead.agent.program.icon = "icons/claude.svg";
  lead.pane.title = "Investigate settings | main";
  app.sessions = [lead, session("dev/a", "deploy", "/remote", { machine: "dev" })];
  app.machines = [{ name: "dev", layout: "unavailable" }];
  app.terminals = [{ address: "worker", state: "live", parent: "lead-t", status: "blocked", program: { name: "Codex", icon: "icons/codex.svg" }, report: { state: "blocked", kind: "permission", app: "Codex" } }];
  const view = new AgentList(null, false);
  view.focus.keyboard = true;
  view.focus.handles.set("agent-lead-t", handleStandIn(true));
  for (const pinned of [false, true]) {
    lead.agent.pinned = pinned;
    const rows = view.rows({}, false);
    const agent = rows.find((row) => row.id === "agent-lead-t");
    const child = rows.find((row) => row.id === "helper-lead-t-worker");
    assert.ok(agent.tip.includes("Investigate settings | main") && agent.said.includes("Claude Code") && agent.tip.includes("Idle"));
    assert.doesNotMatch(agent.tip, /<1m| for \d/);
    assert.match(child.said, /Codex.*Permission needed/);
    assert.deepEqual(content(child), ["message-square-warning", "codex", "Codex", "dot-blocked"]);
    assert.equal(view.summary.count, 1);
    assert.match(rows.find((row) => row.id === "machine-dev").said, /dev.*Unavailable/);
    for (const hover of [false, true]) {
      agent.hovered(hover, cx);
      const parts = content(view.rows({}, false).find((r) => r.id === agent.id));
      assert.deepEqual(parts.slice(0, 3), ["moon", "claude", "Investigate settings"]);
      for (const name of ["message-square-warning", "1", "dot-idle"]) assert.ok(parts.includes(name), name);
    }
  }
  const [rail] = view.rows({}, true);
  assert.deepEqual(content(rail), ["message-square-warning", "claude", "dot-blocked"]);
  app.machines[0].layout = "ready";
  view.rows({}, false);
  assert.equal(view.summary.count, 2);
});

console.log(`herdr-app repo-agents: ${cases} cases passed`);

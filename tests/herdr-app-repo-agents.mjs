#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { checkoutGroups, checkoutsOf, withoutPlace, rowText, enteredAt, icon, tone, railed, HEADER_RIGHT } from "../herdr-app/mods/repo-agents/model.js";
// Mods cannot import each other, but this test may: repo-agents copies repo-spaces' place,
// title and state glyph rules, and takes the rail width of repo-spaces and vitals.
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
    session("s2", "main", `${src}/jpc/atlas/main`),
    session("s3", ".dotfiles", `${home}/.dotfiles`),
    session("s4", "main", `${src}/jpc/setup/main`),
    session("s5", ".dotfiles", `${home}/.dotfiles`),
  ]), [
    [".dotfiles main", ["s1", "s3", "s5"]],
    ["atlas › main", ["s2"]],
    ["setup › main", ["s4"]],
  ]);
});

test("a checkout in ~/.local/src heads as its repo and branch, or its folder when detached", () => {
  assert.deepEqual(grouped([
    session("s1", "feat-x", `${src}/jpc/atlas/feat-x/web`, { branch: "feat/x" }),
    session("s2", "feat-x", `${src}/jpc/atlas/feat-x`, { branch: null }),
  ]), [["atlas › feat/x", ["s1", "s2"]]]);
});

test("a session goes by its own live folder, not by its space's", () => {
  const atlas = session("s1", "atlas", `${src}/jpc/atlas/main`);
  const moved = agentIn(atlas, "s1b", `${src}/jpc/atlas/review`, "review");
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
  for (const sessions of [spread(), [session("s1", "main", `${src}/jpc/atlas/main`), session("s2", "notes", `${home}/work/notes/drafts`, { named: true }), session("s3", "box", `${src}/jpc/atlas/main`, { machine: "box" })]]) {
    const places = {};
    for (const x of spaces.build(spacesOf(sessions), sessions.map(({ pane }) => pane), [], home).items)
      for (const place of x.group?.places ?? [x.place]) for (const e of place.entries) places[e.terminal] = place.key;
    const checkouts = {};
    for (const g of groupsOf(sessions)) for (const { agent } of g.members) checkouts[agent.address] = g.id.replace(/^checkout-/, "");
    assert.deepEqual(checkouts, places);
  }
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
    session("s1", "main", `${src}/jpc/atlas/main`, { machine: "box" }),
    session("s2", "main", `${src}/jpc/atlas/main`, { machine: "box" }),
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
const paper = () => session("p1", "feat-paper-designs-match", `${src}/jpc/atlas/feat-paper-designs-match`, { branch: "feat/paper-designs-match" });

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
    session("r1", "box", `${src}/jpc/atlas/main`, { machine: "box", branch: "dev" }),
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
  assert.equal(text({ status: "working", ageText: "22m" }).tip, "Analyze paper design | feat-paper-designs-match · atlas › feat/paper-designs-match · Working for 22m");
});

test("a title that is only a number shows the program's name", () => {
  assert.equal(text({ label: "1" }).title, "Claude Code");
  assert.equal(text({ label: "1", programName: undefined }).title, "1");
});

test("a row's screen reader label says its name, checkout, state and time in it", () => {
  assert.equal(text().said, "Analyze paper design, atlas › feat/paper-designs-match, needs you for 36m");
  assert.equal(text({ status: "working", ageText: "22m", pinned: true }).said, "Analyze paper design, atlas › feat/paper-designs-match, working for 22m, pinned");
});

test("the age counts from the app's state change, else from when the list saw it", () => {
  assert.equal(enteredAt(1000, 500), 1000);
  assert.equal(enteredAt(null, 500), 500);
});

test("the state glyphs, colors and header button match repo-spaces'", () => {
  const t = { blocked: "#b", done: "#d", working: "#w", idle: "#i", unknown: "#u" };
  for (const s of ["blocked", "done", "working", "idle", null, "other"]) {
    assert.equal(icon(s), menus.icon(s), s);
    assert.equal(tone(t, s), menus.tone(t, s), s);
  }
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
const host = `
  const app = globalThis.repoAgentsApp;
  export const agents = () => app.sessions.map((s) => s.agent);
  export const panes = () => app.sessions.map((s) => s.pane);
  export const spaces = () => [...new Map(app.sessions.map((s) => [s.space.id, s.space])).values()];
  export const terminals = () => [], focused = () => app.focused, home = () => ${JSON.stringify(home)}, checking = () => true;
  export const shared = (key) => (key === "agents.sort" ? app.sort : app.shared?.get(key)), layoutOptions = () => ({});
  export const setShared = (key, value) => app.shared.set(key, value);
  export const layout = () => ({ children: [{ id: "sidebar", size: { px: app.width } }] });
  export const props = () => ({}), theme = () => ({}), closeOverlay = () => {}, openOverlay = () => {}, nextCommand = () => {};
  export const setAgentOrder = (addresses) => { app.order = addresses; return null; };
  export const hc = async () => ({ code: 0 }), window = () => null;
  export const run = (...command) => { app.runs.push(command); return null; };
  export class View {}
  export const div = () => new Proxy({}, { get: (row, key, self) => (arg, fn) => {
    if (key === "id") row.id = arg;
    if (key === "when" && arg) fn(self);
    if (key === "on_click" && row.id === "sheet-agents-expand") app.expand = arg;
    return self;
  } });
  export const image = div, svg = div, h_flex = div, v_flex = div;
`;
const storage = new Map();
globalThis.localStorage = { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)) };
registerHooks({
  resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name)
    ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx),
});
const { AgentList } = await import("../herdr-app/mods/repo-agents/agents.js");
const { RowFocus } = await import("../herdr-app/mods/repo-agents/focus.js");
const { default: RepoAgents } = await import("../herdr-app/mods/repo-agents/main.js");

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

test("the Agents and Spaces rows share one focus.js, byte for byte", () => {
  const [agentsFocus, spacesFocus] = ["repo-agents", "repo-spaces"].map((mod) => readFileSync(new URL(`../herdr-app/mods/${mod}/focus.js`, import.meta.url)));
  assert.ok(agentsFocus.equals(spacesFocus));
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
    session("a2", "atlas", `${src}/jpc/atlas/main`),
    session("a3", ".dotfiles", `${home}/.dotfiles`),
  ];
  for (const [sort, order] of [["grouped", ["a1-t", "a3-t", "a2-t"]], ["priority", ["a3-t", "a2-t", "a1-t"]]]) {
    app.sort = sort;
    app.sessions.forEach(({ agent }, i) => { agent.seq = i; });
    new AgentList(null, false).rows({}, false);
    assert.deepEqual(app.order, order, sort);
  }
});

console.log(`herdr-app repo-agents: ${cases} cases passed`);

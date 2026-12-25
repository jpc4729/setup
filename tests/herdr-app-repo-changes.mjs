#!/usr/bin/env node
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// The panel is Herdr's own, so test only what the clone changes: its folder,
// its letters, when it refreshes and redraws, and its list of files.
const app = globalThis.changesApp = {};
const host = `
  const app = globalThis.changesApp;
  export class View {}
  const element = () => {
    const node = { kids: [] };
    const self = new Proxy(node, {
      get: (_, key) => key in node || /^\\$|^then$/.test(String(key)) ? node[key] : (arg, fn) => {
        if (key === "child") node.kids.push(arg);
        else if (key === "children") node.kids.push(...arg);
        else if (key === "when") { if (arg) fn(self); }
        else if (key !== "hover") node["$" + key] = arg ?? true;
        return self;
      },
    });
    return self;
  };
  export const div = () => element(), h_flex = div, v_flex = div, Input = { new: div }, Scrollbar = { vertical: (id) => div().bar(id) };
  // As in Herdr, a row of a virtual list cannot have a handler.
  export const v_virtual_list = (id, count, height, key, render) => {
    const { start, end } = { start: 0, end: count, ...(id === "changes-files" && app.screen) }, rows = render({ start, end }), keys = Array.from({ length: count }, (_, i) => key(i));
    const all = (node) => [node, ...(node.kids ?? []).filter((kid) => kid?.kids).flatMap(all)];
    if (new Set(keys).size !== count || rows.length !== end - start || rows.flatMap(all).some((el) => Object.keys(el).some((name) => name.startsWith("$on_")))) throw Error("bad list");
    return div().id(id).height(height).keys(keys).children(rows);
  };
  export const InputState = { new: () => {
    let value = "";
    return { on(event, fn) { this[event] = fn; }, value: () => value, set_value(text) { value = text; } };
  } };
  export const theme = () => ({}), props = () => ({ bare: true }), settings = () => ({}), window = () => ({ active: app.active });
  export const layout = () => { app.reads++; return app.layout; };
  export const spaces = () => app.spaces, panes = () => app.panes, focused = () => app.focused;
  export const exec = (...args) => app.exec(...args), readTextFile = async () => app.read?.() ?? "";
  export const watchFolder = () => Object.assign(new Promise((resolve) => { app.change = resolve; }), { cancel() {} });
`;
registerHooks({
  resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name)
    ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx),
});
const { default: Changes } = await import("../herdr-app/mods/repo-changes/main.js");

const cx = {
  notify() { app.redraws++; }, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 5))), timer: { every() {} }, focus_handle: () => ({}),
  spawn(fn) {
    let done = false;
    Promise.resolve(fn(cx)).finally(() => { done = true; });
    return { is_done: () => done };
  },
};
Object.assign(app, {
  commands: [], active: true, layout: null, reads: 0, redraws: 0,
  exec: async (command, args, { cwd }) => {
    app.commands.push([cwd, ...args]);
    return { code: 0, stdout: args.includes("--show-toplevel") ? `${cwd}\n` : args.includes("status") ? " M a\0" : "", stderr: "" };
  },
  spaces: [{ id: "s1", active: true, machine: null, folder: "/main", tabs: [{ id: "t1", active: true }, { id: "t2" }] }],
  panes: [{ pane: "p1", terminal: "a1", tab: "t1", cwd: "/worktree", focused: true }, { pane: "e1", mod: "repo-editor", tab: "t2", cwd: null }],
});
const focus = (pane) => { app.focused = { space: "s1", tab: pane.tab, pane: pane.pane, terminal: pane.terminal ?? null, cwd: pane.cwd }; };
const view = new Changes();
async function refresh() {
  view.refresh(cx);
  for (let i = 0; i < 400 && view.loading; i++) await cx.sleep(5);
  assert.equal(view.loading, false);
}

focus(app.panes[0]);
view.init({}, cx);
await refresh();
assert.equal(view.root, "/worktree");
view.message = "fix: my commit";
focus(app.panes[1]);
await refresh();
assert.deepEqual([view.root, view.message], ["/worktree", "fix: my commit"], "a file's tab keeps the repository and the message");
view.commit(cx);
for (let i = 0; i < 400 && view.busy; i++) await cx.sleep(5);
const commits = app.commands.filter(([, ...args]) => args.includes("commit"));
assert.deepEqual(commits.map(([cwd]) => cwd), ["/worktree"], "the commit goes where the panel says");

// The letters are those of Files.
const { exec } = app;
app.exec = async (command, args, options) => args.includes("status")
  ? { code: 0, stdout: "UU both\0?? new\0A  added\0AM staged\0 D gone\0 M edited\0", stderr: "" } : exec(command, args, options);
globalThis[Symbol.for("herdr.repoStatus.v2")].clear();
view.context.dirtyAt = Date.now() + 1;
await refresh();
assert.deepEqual(Object.fromEntries(view.files.map((f) => [f.path, f.status])), { both: "!", new: "U", added: "A", staged: "M", gone: "D", edited: "M" });
// Before the first commit, a file that was edited after `git add` shows its whole text.
view.hasHead = false;
view.open = "staged";
app.commands = [];
await view.load("staged", view.context);
assert.deepEqual([app.commands, view.rows.length > 0], [[], true]);
/** Runs `fn` on a clock that only `pass` moves, with the sleeps, the timers and `app.wait`. Use one for each panel, else the older one runs too. */
async function onClock(fn) {
  const { now } = Date, { sleep, timer } = cx, ticks = [];
  let at = now(), waits = [];
  Date.now = () => at;
  cx.sleep = app.wait = (ms) => new Promise((resolve) => waits.push({ at: at + ms, resolve }));
  cx.timer = { ...timer, every: (ms, fn) => ticks.push({ ms, next: at + ms, fn }) };
  const pass = async (ms) => {
    await new Promise(setImmediate);
    for (const end = at + ms; at < end;) {
      at += 25;
      for (const wait of waits) if (wait.at <= at) wait.resolve();
      waits = waits.filter((wait) => wait.at > at);
      for (const tick of ticks) if (tick.next <= at) { tick.next += tick.ms; tick.fn(cx); }
      await new Promise(setImmediate); // the promises that are ready
    }
  };
  try { await fn(pass); } finally { Date.now = now; Object.assign(cx, { sleep, timer }); }
}
/** The start and the end of each refresh from now on. */
function refreshes(view) {
  const runs = [];
  let { loading } = view;
  Object.defineProperty(view, "loading", { get: () => loading, set(value) {
    if (value && !loading) runs.push({ start: Date.now() });
    else if (!value && loading && runs.length) runs.at(-1).end = Date.now();
    loading = value;
  } });
  return runs;
}
/** The pauses between the refreshes, from an end to the next start. */
const pauses = (runs) => runs.slice(1).map((run, i) => run.start - runs[i].end);
/** A change in the folder every 100 ms. */
async function keepChanging(path, ms, pass) {
  for (let i = 0; i < ms / 100; i++) { app.change([path]); await pass(100); }
}
const panel = (hidden, active) => ({ children: [{ id: "sidebar" }, { id: "panel", hidden, children: [{ id: "panel-body", active, children: [] }] }] });
/** A panel on /w, whose scan and diff take the ms in `app.took`. `app.git` has what Git prints. */
async function startOnClock(pass) {
  globalThis[Symbol.for("herdr.repoStatus.v2")].clear();
  app.panes[0].cwd = "/w";
  focus(app.panes[0]);
  const git = { status: " M a\0", "--numstat": "1\t1\ta\0", "--no-ext-diff": "@@ -1 +1 @@\n-old\n+new\n" };
  Object.assign(app, { active: true, layout: null, screen: null, read: null, git, took: { status: 100, diff: 100 }, exec: async (command, args, options) => {
    const time = app.took[args.find((arg) => arg in app.took)];
    if (time) await app.wait(time);
    const printed = app.git[args.find((arg) => arg in app.git)];
    return printed === undefined ? exec(command, args, options) : { code: 0, stdout: printed, stderr: "" };
  } });
  const view = new Changes();
  view.init({}, cx);
  await pass(5000);
  assert.deepEqual([view.loading, view.error], [false, null]);
  return { view, runs: refreshes(view) };
}

// A repository that always changes refreshes 2 s after the last refresh ended.
await onClock(async (pass) => {
  const { runs } = await startOnClock(pass);
  app.reads = 0;
  const from = Date.now();
  await keepChanging("/w/a", 20000, pass);
  assert.equal(runs[0].start, from, "a lone edit does not wait");
  assert.ok(runs.length > 7);
  assert.ok(pauses(runs).every((ms) => ms >= 2000 && ms <= 2100), String(pauses(runs)));
  assert.equal(app.reads, runs.length, "one look at the layout for each refresh");
});
// The poll is due before a long refresh ends.
await onClock(async (pass) => {
  const { runs } = await startOnClock(pass);
  app.took.diff = 12000;
  await pass(90000);
  assert.ok(runs.length > 2);
  assert.ok(pauses(runs).every((ms) => ms >= 2000 && ms <= 2500), String(pauses(runs)));
});
// A commit, a return to the window and a visit do not wait.
await onClock(async (pass) => {
  const { view, runs } = await startOnClock(pass);
  const justRefreshed = async () => {
    await pass(5000);
    app.change(["/w/a"]);
    await pass(500);
    assert.ok(Date.now() - runs.at(-1).end < 500);
    return runs.length;
  };
  let before = await justRefreshed();
  view.message = "fix: now";
  view.commit(cx);
  await pass(25);
  assert.equal(runs.length, before + 1, "the commit");
  before = await justRefreshed();
  app.active = false;
  await pass(500);
  app.change(["/w/a"]);
  await pass(500);
  assert.equal(runs.length, before);
  app.active = true;
  await pass(500);
  assert.equal(runs.length, before + 1, "the return");
  before = await justRefreshed();
  app.panes[0].cwd = app.focused.cwd = "/other";
  view.render(cx);
  assert.equal(runs.at(-1).start, Date.now(), "the visit");
  assert.equal(runs.length, before + 1);
});
// A hidden panel waits, and the timer refreshes it when it shows.
for (const hidden of [panel(true, "changes"), panel(false, "files")]) await onClock(async (pass) => {
  const { runs } = await startOnClock(pass);
  app.reads = 0;
  app.layout = hidden;
  await keepChanging("/w/a", 30000, pass);
  app.active = false;
  await pass(500);
  app.active = true;
  await pass(1500);
  assert.equal(runs.length, 0);
  assert.ok(app.reads > 10 && app.reads <= 17, `${app.reads} looks in 32 s`);
  app.layout = panel(false, "changes");
  await pass(2500);
  assert.equal(runs.length, 1, "without a render or a change");
});
await onClock(async (pass) => {
  const { runs } = await startOnClock(pass);
  app.layout = { children: [] };
  app.change(["/w/a"]);
  await pass(500);
  assert.equal(runs.length, 1, "a layout without the nodes shows the panel");
});

const find = (node, id) => node.$id === id ? node : (node.kids ?? []).map((kid) => find(kid, id)).find(Boolean);
/** Every text in an element. */
const texts = (node) => (node.kids ?? []).flatMap((kid) => typeof kid === "string" ? [kid] : texts(kid));
/** Draws the panel, then runs `fn`: the redraws it asks for. */
async function redraws(view, fn) {
  view.render(cx);
  app.redraws = 0;
  await fn();
  return app.redraws;
}
// A refresh redraws only for what it changes in the panel.
await onClock(async (pass) => {
  const { view, runs } = await startOnClock(pass);
  assert.equal(await redraws(view, () => pass(60000)), 0, "idle polls");
  assert.ok(runs.length > 3);
  const names = Array.from({ length: 1000 }, (_, i) => `?? f${i}\0`).join("");
  const steps = [
    ["a count", { "--numstat": "2\t1\ta\0" }, "+2"],
    ["a diff line", { "--no-ext-diff": "@@ -1 +1 @@\n-old\n+newer\n" }, "newer"],
    ["a letter", { status: "A  a\0" }, "A"],
    ["a file", { status: "A  a\0?? b\0" }, "b"],
    ["no file", { status: "" }, "No uncommitted changes"],
    ["1,000 files", { status: names }, "f999"],
    ["one more", { status: `${names}?? g\0` }, "Showing the first 1,000 changed files"],
  ];
  for (const [name, git, text] of steps) {
    assert.ok(!texts(view.render(cx)).includes(text), name);
    assert.equal(await redraws(view, async () => {
      Object.assign(app.git, git);
      app.change(["/w/a"]);
      await pass(5000);
    }), 1, name);
    assert.ok(texts(view.render(cx)).includes(text), name);
    assert.equal(await redraws(view, () => pass(20000)), 0, `idle after ${name}`);
  }
  // Without files, the panel shows why.
  app.git.status = "";
  await pass(15000);
  const { exec } = app;
  app.exec = async (...args) => args[1].includes("--show-toplevel") ? { code: 128, stdout: "", stderr: "" } : exec(...args);
  assert.equal(await redraws(view, () => pass(11000)), 1, "an error");
  assert.ok(texts(view.render(cx)).includes("Not a git repository"));
  assert.equal(await redraws(view, () => pass(20000)), 0, "the same error");
});
// The end of a load that was drawn midway redraws, also when it finds nothing new.
await onClock(async (pass) => {
  const { view, runs } = await startOnClock(pass);
  const enabled = () => Boolean(find(view.render(cx), "commit").$cursor_pointer);
  view.input.set_value("fix: a");
  view.input.change(null, cx);
  assert.equal(enabled(), true);
  const before = runs.length;
  assert.equal(await redraws(view, async () => {
    app.change(["/w/a"]);
    await pass(50);
    assert.equal(enabled(), false, "gray during the load");
    assert.equal(app.redraws, 0);
    await pass(1000);
  }), 1);
  assert.deepEqual([runs.length, enabled()], [before + 1, true]);
  // The lines of a new file are counted after its row can be drawn.
  view.input.set_value("");
  view.input.change(null, cx);
  app.git.status = "?? a\0";
  app.read = () => app.wait(500).then(() => "one\ntwo\n");
  await pass(15000);
  assert.ok(texts(view.render(cx)).includes("+2"));
  assert.equal(await redraws(view, async () => {
    app.change(["/w/a"]);
    await pass(400);
    assert.ok(!texts(view.render(cx)).includes("+2"));
    await pass(1000);
  }), 1);
  assert.ok(texts(view.render(cx)).includes("+2"));
});
// The list builds the rows on screen. A path that Git lists twice has two rows.
await onClock(async (pass) => {
  const { view } = await startOnClock(pass);
  const list = () => find(view.render(cx), "changes-files");
  const show = async (status) => { app.git.status = status; app.change(["/w/a"]); await pass(5000); };
  await show("D  d/a\0 M z\0?? d/a\0");
  assert.deepEqual([list().$p, list().$height, list().kids.map((row) => row.$h)], [6, 28, [28, 28, 28]]);
  const selected = () => list().kids.map((row) => Boolean(row.$bg));
  assert.deepEqual([view.open, selected()], ["d/a", [true, false, true]]);
  const [deleted, other, untracked] = list().$keys;
  for (const [key, path] of [[other, "z"], [untracked, "d/a"], [other, "z"], [deleted, "d/a"]]) {
    app.commands = [];
    list().$on_item_click(key, cx);
    await pass(500);
    assert.deepEqual([view.open, view.note, view.rows.length], [path, null, 3]);
  }
  list().$on_item_click(deleted, cx);
  assert.deepEqual([view.open, selected()], [null, [false, false, false]], "a second click closes it");
  await show(Array.from({ length: 1000 }, (_, i) => ` M f${i}\0`).join(""));
  app.screen = { start: 990, end: 1000 };
  assert.deepEqual([list().kids.length, list().kids[0].$id, list().$keys.length], [10, "change-Mf990", 1000]);
  app.screen = null;
  await show("");
  assert.equal(list(), undefined);
});
console.log("herdr-app repo-changes: passed");

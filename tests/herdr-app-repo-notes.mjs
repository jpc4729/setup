#!/usr/bin/env node
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// Drive the Workbench blocks through their buttons and native editors.
const app = globalThis.notesApp = {};
globalThis.window = { viewport_size: () => ({ width: app.width, height: app.height }) };
const storage = new Map();
globalThis.localStorage = {
  getItem(key) {
    if (app.readError) throw Error("Cannot read notes");
    if (key.startsWith("stickies:")) app.stackReads++;
    return storage.get(key) ?? app.missing;
  },
  setItem(key, value) {
    if (app.writeError === true || app.writeError === key) throw Error("Disk full");
    app.writes.push({ key, bytes: Buffer.byteLength(value) });
    storage.set(key, value);
  },
  removeItem(key) { storage.delete(key); },
  flush: () => app.flush?.(),
};
const host = `
  const app = globalThis.notesApp;
  export class View {}
  export const div = () => new Proxy([], {
    get: (row, key, self) => key in row || key === "then" ? row[key] : (arg, fn) => {
      if (key === "child" || key === "content") row.push(arg);
      if (key === "children") row.push(...arg);
      if (key === "id") row.name = arg;
      if (key === "tooltip") row.tip = arg;
      if (key === "on_click") row.click = arg;
      if (key === "on_key_down") row.keyDown = arg;
      if (key === "on_mouse_down_out") row.outside = arg;
      if (key === "track_focus") row.handle = arg;
      if (key === "aria_selected") row.selected = arg;
      if (key === "w") row.width = arg;
      if (key === "line_height") row[0].lineHeight = arg;
      if (key === "max_h") row.bound = arg;
      if (key === "max_w") row.most = arg;
      if (key === "overflow_y_scroll" || key === "overflow_y_scrollbar") row.scrollMode = key;
      if (key === "on_size_change") row.resize = arg;
      if (key === "when" && arg) fn(self);
      return self;
    },
  });
  export const h_flex = div, v_flex = div, svg = (path) => div().id(path), Button = { new: (id) => div().id(id) };
  export const Popup = { new: (id, trigger) => div().id(id).child(trigger) };
  function state(value) {
    if (app.rendering) throw Error("Cannot create native state during render");
    return value;
  }
  export const ScrollHandle = { new: () => state({
    scroll_to_item: (index) => { app.revealed = index; },
    release() { this.released = true; },
  }) };
  export const EditorState = { new: ({ value }) => state({
    value: () => value,
    set_value(text) { value = text; },
    on(event, fn) { this[event] = fn; },
    edit(text, cx) { value = text; this.change({}, cx); },
    focus() { app.focus = this; },
    blur() { if (app.focus === this) app.focus = null; },
    set_auto_grow() {},
    release() { this.released = true; },
  }) };
  export const Editor = { new: (state) => div().child(state) };
  export const Input = Editor, InputState = EditorState, Textarea = Editor, TextareaState = EditorState;
  export const theme = () => ({}), props = () => app.props, checking = () => app.checking;
  export const home = () => "/home/user";
  export const layout = () => ({ children: [app.sidebar, app.panel, app.tools] });
  export const settings = () => ({ zoom: app.zoom });
  export const shared = (key) => app.shared[key], setShared = (key, value) => { app.shared[key] = value; };
  export const notify = (note) => app.notices.push(note);
  export const run = (...args) => app.commands.push(args);
  export const openOverlay = (spec) => { app.overlay = spec; };
  export const nextCommand = () => new Promise(resolve => { app.send = resolve; });
  export const spaces = () => [{ id: "s1", active: true, machine: app.machine, tabs: [{id:"a", active:true}] }];
  export const panes = () => [app.pane, ...app.others], focused = () => app.pane;
  export const exec = (...args) => app.exec(...args);
`;
registerHooks({
  resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name)
    ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx),
});
const { default: Notes } = await import("../herdr-app/mods/repo-notes/main.js");
const { repository } = await import("../herdr-app/mods/repo-notes/discovery.js");

const tasks = [];
const cx = {
  notify() { app.redraws++; }, stop_propagation() {}, spawn(fn) { tasks.push(fn(cx)); },
  async sleep() {},
  focus_handle: () => ({ focus() { app.focus = this; } }),
};
async function settle() {
  while (tasks.length) await Promise.all(tasks.splice(0));
}
function delayFirstFlush() {
  const gate = Promise.withResolvers();
  const stats = { calls: 0, active: 0, peak: 0, finish: gate.resolve };
  app.flush = async () => {
    stats.peak = Math.max(stats.peak, ++stats.active);
    if (++stats.calls === 1) await gate.promise;
    stats.active--;
  };
  return stats;
}
function block(part) {
  app.props = { part };
  const view = new Notes();
  // The toolbar listens for commands for its lifetime. Don't wait for it to close.
  view.init(app.props, part === "tools" ? { ...cx, spawn(fn) { fn(cx); } } : cx);
  const draw = view.render.bind(view);
  view.render = (cx) => {
    app.rendering = true;
    try { return draw(cx); } finally { app.rendering = false; }
  };
  return view;
}
const element = (row, id) => row.name === id ? row : row.filter(Array.isArray).map((child) => element(child, id)).find(Boolean);
const fields = (row) => row.flat(Infinity).filter((v) => v?.edit);
const values = (row) => fields(row).map((input) => input.value());
// The current checkout is the only worktree expanded by default.
const editor = (row) => fields(element(row, "worktrees") ?? row)[0];
const label = (row) => row.flat(Infinity).filter((v) => typeof v === "string").join(" ");
async function render(view) {
  view.render(cx);
  await settle();
  return view.render(cx);
}
const singleTree = (path) => ({ code: 0, stdout: `worktree ${path}\0HEAD abc\0branch refs/heads/main\0\0` });
let cases = 0;
async function test(name, fn) {
  storage.clear();
  Object.assign(app, {
    pane: { pane: "p", terminal: "t", tab: "a", focused: true, cwd: "/repo/main/src", branch: "main" }, others: [],
    width: 1720, height: 690, zoom: 1, focus: null, revealed: null, tools: { id: "repo-tools", size: { px: 208 } },
    sidebar: { id: "sidebar", size: { px: 363 } }, panel: { id: "panel", hidden: true, children: [{ id: "panel-body", active: "files" }] },
    commands: [], notices: [], shared: {}, machine: null, checking: false, readError: false, writeError: false, flush: null,
    worktrees: singleTree, missing: null, writes: [], redraws: 0, stackReads: 0,
    exec: async (cmd, args, { cwd }) => {
      if (args[2] === "worktree") {
        assert.deepEqual([cmd, args], ["env", ["LC_ALL=C", "git", "worktree", "list", "--porcelain", "-z"]]);
        return app.worktrees(cwd);
      }
      assert.deepEqual([cmd, args], ["env", ["LC_ALL=C", "git", "rev-parse", "--show-toplevel"]]);
      return { code: 0, stdout: cwd.replace(/\/src$/, "") + "\n" };
    },
  });
  await fn();
  await settle();
  cases++;
  if (process.env.VERBOSE) console.log(`ok ${name}`);
}

await test("Notes shares the native panel and keeps the available panels for per-space restore", async () => {
  const tools = block("tools");
  assert.deepEqual(app.shared["workspace.panels"], ["files", "changes", "notes"]);
  element(tools.render(cx), "panel-notes").click({}, cx);
  assert.deepEqual(app.commands, [["layout.select", { stack: "panel-body", child: "notes" }], ["layout.show", { id: "panel" }]]);
  app.panel.hidden = false;
  app.panel.children[0].active = "notes";
  element(tools.render(cx), "panel-notes").click({}, cx);
  assert.deepEqual(app.commands.at(-1), ["layout.hide", { id: "panel" }]);
  app.shared["workspace.panels"] = ["files"];
  block("tools");
  block("tools");
  assert.deepEqual(app.shared["workspace.panels"], ["files", "notes"]);
});

await test("only the measured toolbar width is reserved, even after a branch or zoom change", async () => {
  const tools = block("tools");
  const measure = (width) => element(tools.render(cx), "toolbar-buttons").resize({ width }, cx);
  measure(162.5);
  assert.deepEqual(app.commands, [["layout.resize", { id: "repo-tools", px: 163 }]]);
  app.tools.size.px = 163;
  app.zoom = 1.25;
  measure(203.125);
  assert.equal(app.commands.length, 1, "an unchanged width does not cause a resize loop");
  app.pane.branch = "feat/long-branch-name";
  measure(260);
  assert.deepEqual(app.commands.at(-1), ["layout.resize", { id: "repo-tools", px: 208 }]);
  app.pane.branch = null;
  measure(105);
  assert.deepEqual(app.commands.at(-1), ["layout.resize", { id: "repo-tools", px: 84 }]);
});

await test("the chart and keyboard open one content-sized window that can shrink during zoom", async () => {
  app.pane.branch = "feature/".repeat(80);
  const tools = block("tools");
  const bar = element(tools.render(cx), "toolbar-buttons");
  assert.deepEqual(bar.slice(-2).map(el => el.name), ["toggle-stickies", "prompt-insights"]);
  const icon = element(bar, "prompt-insights");
  assert.equal(icon.tip, "Prompt Insights");
  icon.click({}, cx);
  assert.deepEqual(app.overlay, {
    mod: "prompt-insights", key: "prompt-insights", kind: "window", props: {},
  });
  app.width = 872;
  app.height = 1312;
  app.zoom = 2;
  app.send("insights");
  await Promise.resolve();
  assert.deepEqual([app.overlay.key, app.overlay.width, app.overlay.height], ["prompt-insights", undefined, undefined]);
  assert.equal(app.overlay.keep, undefined);
});

await test("the branch action carries the selected checkout and all buttons still work at rail width", async () => {
  app.worktrees = () => assert.fail("The branch action needs only the root");
  app.sidebar.hidden = true;
  const tools = block("tools");
  const bar = tools.render(cx);
  assert.match(label(bar), /main.*Notes.*Stickies/);
  assert.ok(element(element(bar, "panel-notes"), "mods/workspace-chrome/file-text.svg"));
  assert.ok(element(element(bar, "toggle-stickies"), "mods/repo-notes/sticky-note.svg"));
  app.width = 816;
  assert.equal(label(tools.render(cx)), "main");
  app.width = 304;
  const narrow = tools.render(cx);
  assert.equal(label(narrow), "");
  assert.match(element(narrow, "panel-notes").tip, /Notes/);
  assert.match(element(narrow, "toggle-stickies").tip, /Stickies/);
  const button = element(narrow, "repo-finish");
  assert.match(button.tip, /main/);
  button.click({}, cx);
  await settle();
  assert.deepEqual(app.commands, [["layout.show", { id: "sidebar" }], ["repo-spaces.finish"]]);
  const request = app.shared["repo-notes.finish"];
  assert.deepEqual([request.path, request.branch], ["/repo/main", "main"]);
  assert.ok(Math.abs(Date.now() - request.at) < 5000);
});

await test("a wide window gives a long branch name more room, up to a limit", () => {
  const tools = block("tools"), limit = () => element(tools.render(cx), "toolbar-buttons").most;
  app.sidebar.size.px = 268;
  app.width = 1504;
  assert.equal(limit(), 412);
  app.width = 3000;
  assert.equal(limit(), 440);
  app.width = 268 + 1118;
  assert.equal(label(tools.render(cx)), "main", "the branch name comes before the other labels");
  app.width = 268 + 1119;
  assert.match(label(tools.render(cx)), /main.*Notes.*Stickies/);
});

await test("a switch during Git discovery cancels the click and remote or detached panes have no branch action", async () => {
  const tools = block("tools");
  element(tools.render(cx), "repo-finish").click({}, cx);
  app.pane.cwd = "/other/main";
  await settle();
  assert.deepEqual(app.commands, []);
  assert.equal(app.notices.length, 1);
  app.machine = "remote";
  assert.equal(element(tools.render(cx), "repo-finish"), undefined);
  app.machine = null;
  app.pane.branch = null;
  assert.equal(element(tools.render(cx), "repo-finish"), undefined);
});

await test("a file's tab keeps the branch button of the last terminal", async () => {
  const tools = block("tools"), terminal = app.pane;
  tools.render(cx);
  app.others = [{ pane: "first", terminal: "t0", tab: "a", cwd: "/repo/other", branch: "other" }, { ...terminal, focused: false }];
  app.pane = { pane: "e", terminal: null, mod: "repo-editor", tab: "a", focused: true, cwd: null };
  element(tools.render(cx), "repo-finish").click({}, cx);
  await settle();
  assert.equal(app.shared["repo-notes.finish"].branch, "main");
  const { location } = await import("../herdr-app/mods/repo-files/last-terminal.js");
  app.machine = "remote";
  app.pane = { ...terminal, pane: "far", cwd: "/repo/far" };
  tools.render(cx);
  app.others[1] = { ...app.pane, focused: false };
  app.pane = { pane: "e", terminal: null, mod: "repo-editor", tab: "a", focused: true, cwd: null };
  assert.equal(location().cwd, "/repo/far", "a remote space remembers its terminal too");
  app.machine = null;
  app.pane = { ...app.pane, mod: "prompt-insights" };
  assert.equal(element(tools.render(cx), "repo-finish"), undefined);
});

await test("worktrees share the primary key and keep branch labels, detached folders and exact paths", async () => {
  const primary = "/home/user/.local/src/acme/widget/main";
  const linked = "/tmp/space and\nline";
  app.worktrees = () => ({ code: 0, stdout: [
    `worktree ${primary}`, "HEAD aaa", "branch refs/heads/main", "",
    `worktree ${linked}`, "HEAD bbb", "branch refs/heads/feat/x", "locked in use", "",
    "worktree /review", "HEAD ccc", "detached", "",
    "worktree /gone", "HEAD ddd", "branch refs/heads/gone", "prunable missing folder", "", "",
  ].join("\0") });
  assert.deepEqual(await repository(linked), {
    primary, key: "repo:/home/user/.local/src/acme/widget/main", name: "widget",
    trees: [
      { path: primary, label: "main", current: false },
      { path: linked, label: "feat/x", current: true },
      { path: "/review", label: "review", current: false },
    ],
  });
  assert.equal((await repository(primary)).key, "repo:/home/user/.local/src/acme/widget/main");
  assert.equal((await repository("/review")).trees[2].current, true);
  await assert.rejects(repository("/gone"), /current checkout/);
});

await test("a bare primary identifies the repo without becoming a note and a broken list fails closed", async () => {
  app.worktrees = () => ({ code: 0, stdout: "worktree /repos/widget.git\0bare\0\0worktree /main\0HEAD aaa\0branch refs/heads/main\0\0" });
  assert.deepEqual(await repository("/main"), {
    primary: "/repos/widget.git", key: "repo:/repos/widget.git", name: "widget",
    trees: [{ path: "/main", label: "main", current: true }],
  });
  for (const stdout of ["", "worktree relative\0HEAD aaa\0detached\0\0", "worktree /main\0HEAD aaa"]) {
    app.worktrees = () => ({ code: 0, stdout });
    await assert.rejects(repository("/main"), /worktree list/);
  }
});

await test("Herdr returns undefined for missing drafts and the first free conflict key", async () => {
  app.missing = undefined;
  const first = block(), stale = block();
  const row = await render(first);
  assert.doesNotMatch(label(row), /View draft/);
  const other = editor(await render(stale));
  editor(row).edit("Original", cx);
  other.edit("Conflict", cx);
  await settle();
  assert.equal(storage.get("draft:1:/repo/main"), "Conflict");
  assert.match(label(first.render(cx)), /View draft 1/);
});

await test("a checkout shares plain text across chats, subfolders and restarts, isolated from other checkouts", async () => {
  const notes = block();
  const first = editor(await render(notes));
  const text = "  Plan\n\n* paste $HOME ✓\n";
  first.edit(text, cx);
  await settle();
  assert.match(label(notes.render(cx)), /Saved/);
  assert.equal(editor(notes.render(cx)), first);
  app.pane = { ...app.pane, terminal: "other", cwd: "/repo/main" };
  assert.equal(editor(await render(notes)), first);
  app.pane.cwd = "/other/main";
  const next = editor(await render(notes));
  assert.equal(next.value(), "");
  next.edit("Another note", cx);
  await settle();
  app.pane.cwd = "/repo/main";
  assert.equal(editor(await render(block())).value(), text);
  editor(await render(notes)).edit("", cx);
  await settle();
  assert.equal(editor(await render(block())).value(), "");
});

await test("a failed save keeps the draft through checkout changes and offers a retry", async () => {
  const notes = block();
  const first = editor(await render(notes));
  app.writeError = true;
  first.edit("Remove", cx);
  app.redraws = 0;
  first.edit("", cx);
  assert.equal(app.redraws, 1, "the empty note hint must return even when saving fails");
  first.edit("Keep this", cx);
  await settle();
  app.pane.cwd = "/elsewhere";
  assert.equal(editor(await render(notes)).value(), "");
  app.pane.cwd = "/repo/main";
  const again = await render(notes);
  assert.equal(editor(again).value(), "Keep this");
  assert.match(label(again), /Not saved/);
  app.redraws = 0;
  editor(again).edit("Keep this too", cx);
  assert.equal(app.redraws, 0);
  app.writeError = false;
  element(again, "retry-save").click({}, cx);
  await settle();
  assert.match(label(notes.render(cx)), /Saved/);
  assert.equal(editor(await render(block())).value(), "Keep this too");
});

async function expectVersions(saved, ...copies) {
  const notes = block();
  let row = await render(notes);
  assert.equal(editor(row).value(), saved);
  for (const [index, text] of copies.entries()) {
    element(row, "switch-note").click({}, cx);
    row = await render(notes);
    assert.ok(label(row).includes(`Draft ${index + 1}`));
    assert.equal(editor(row).value(), text);
  }
  if (!copies.length) return assert.equal(element(row, "switch-note"), undefined);
  element(row, "switch-note").click({}, cx);
  assert.equal(editor(await render(notes)).value(), saved, "can return to the current note");
}

await test("two stale windows keep separate, editable drafts across restarts", async () => {
  const current = block(), second = block(), third = block();
  const input = editor(await render(current));
  const a = editor(await render(second)), b = editor(await render(third));
  input.edit("Shared note", cx);
  a.edit("A", cx);
  b.edit("B", cx);
  a.edit("A again", cx);
  await settle();
  assert.equal(editor(await render(block())).value(), "Shared note");
  assert.match(label(second.render(cx)), /Draft/);
  await second.close();
  await third.close();
  await expectVersions("Shared note", "A again", "B");
  app.pane.cwd = "/other/main";
  await expectVersions("");
});

await test("an open note finds a draft left by another window without resetting the editor", async () => {
  const a = block(), b = block();
  const original = editor(await render(a)), stale = editor(await render(b));
  original.edit("Saved", cx);
  await settle();
  assert.equal(element(a.render(cx), "switch-note"), undefined);
  stale.edit("Other window", cx);
  await b.close();
  const row = a.render(cx);
  assert.equal(editor(row), original);
  assert.equal(original.value(), "Saved");
  assert.match(label(row), /View draft 1/);
  element(row, "switch-note").click({}, cx);
  assert.equal(editor(a.render(cx)).value(), "Other window");
  element(a.render(cx), "switch-note").click({}, cx);
  assert.equal(editor(a.render(cx)).value(), "Saved");
});

await test("a draft lookup failure leaves the editor available for another try", async () => {
  const notes = block();
  const original = editor(await render(notes));
  app.readError = true;
  const row = notes.render(cx);
  assert.equal(editor(row), original);
  assert.match(label(row), /Retry drafts/);
  app.readError = false;
  element(row, "retry-drafts").click({}, cx);
  assert.equal(editor(notes.render(cx)), original);
  assert.equal(element(notes.render(cx), "retry-drafts"), undefined);
});

await test("opening drafts keeps the current editor on read errors and protects edits to the same draft", async () => {
  const a = block(), b = block();
  const original = editor(await render(a)), stale = editor(await render(b));
  original.edit("Original", cx);
  stale.edit("Draft", cx);
  await settle();
  const fresh = block(), row = await render(fresh);
  const switcher = element(row, "switch-note");
  assert.match(switcher.tip, /View draft 1/);
  app.readError = true;
  switcher.click({}, cx);
  assert.equal(editor(fresh.render(cx)), editor(row));
  assert.match(app.notices[0].body, /Cannot read/);
  app.readError = false;
  switcher.click({}, cx);
  const copy = editor(await render(fresh));
  assert.equal(copy.value(), "Draft");
  stale.edit("Newer draft", cx);
  copy.edit("", cx);
  await settle();
  await expectVersions("Original", "Newer draft", "");
});

await test("Retry after a failed write protects another editor's newer note", async () => {
  const a = block(), b = block();
  const input = editor(await render(a)), other = editor(await render(b));
  app.writeError = true;
  input.edit("Local", cx);
  app.writeError = false;
  other.edit("Newer", cx);
  app.pane.cwd = "/other/main";
  await render(a);
  app.pane.cwd = "/repo/main";
  element(await render(a), "retry-save").click({}, cx);
  await settle();
  await expectVersions("Newer", "Local");
});

await test("rapid edits save the latest note and sticky without a flush or redraw per keystroke", async () => {
  const notes = block();
  const note = editor(await render(notes));
  async function type(input, name, redraws) {
    app.writes = [];
    app.stackReads = 0;
    app.redraws = 0;
    const flush = delayFirstFlush();
    for (let i = 1; i <= 100; i++) input.edit(`Revision ${i}`, cx);
    flush.finish();
    await settle();
    const bytes = app.writes.reduce((total, write) => total + write.bytes, 0);
    if (process.env.VERBOSE) console.log(name, { flushes: flush.calls, peak: flush.peak, redraws: app.redraws, bytes, stackReads: app.stackReads });
    assert.equal(app.stackReads, 0, "typing should not read the full stack");
    assert.equal(flush.calls, 2);
    assert.equal(flush.peak, 1);
    assert.equal(app.redraws, redraws);
    assert.equal(new Set(app.writes.map((write) => write.key)).size, 1);
    return bytes;
  }
  await type(note, "note", 2);
  assert.equal(storage.get("/repo/main"), "Revision 100");
  const sizes = [];
  for (const count of [1, 100]) {
    const key = "stickies:/repo/main";
    const legacy = Array.from({ length: count }, (_, i) => ({
      id: "card" + i, title: "Title", body: "x".repeat(512), folded: false, color: 0,
    }));
    storage.clear();
    storage.set(key, JSON.stringify(legacy));
    const view = stickies();
    const body = fields(await render(view))[1];
    sizes.push(await type(body, `${count} stickies`, 0));
    assert.equal(storage.get(key), JSON.stringify(legacy));
    assert.equal(fields(view.render(cx))[1], body);
    const restored = values(await render(stickies()));
    assert.deepEqual(restored, legacy.flatMap((item, i) => [item.title, i ? item.body : "Revision 100"]));
  }
  assert.equal(sizes[1], sizes[0], "writing one card must not write other cards");
});

await test("closing during a pending flush never writes a stale edit over another window", async () => {
  const notes = block();
  const input = editor(await render(notes));
  let finish;
  app.flush = () => new Promise((resolve) => { finish = resolve; });
  input.edit("Earlier", cx);
  input.edit("Pending", cx);
  const pending = tasks.shift();
  app.flush = null;
  const other = block();
  editor(await render(other)).edit("Newer", cx);
  let flushes = 0;
  app.flush = () => { flushes++; };
  const closing = notes.close();
  assert.equal(flushes, 0);
  finish();
  await Promise.all([pending, closing]);
  assert.equal(flushes, 1);
  await expectVersions("Newer", "Pending");
});

await test("closing flushes other checkouts' drafts even if the first write still fails", async () => {
  const notes = block();
  app.writeError = true;
  editor(await render(notes)).edit("Still blocked", cx);
  app.pane.cwd = "/other/main";
  editor(await render(notes)).edit("Keep this", cx);
  app.writeError = "/repo/main";
  editor(await render(block())).edit("Newer", cx);
  await settle();
  let flushes = 0;
  app.flush = () => { flushes++; };
  await assert.rejects(notes.close(), /Disk full/);
  assert.equal(flushes, 1);
  await expectVersions("Newer", "Keep this");
  assert.match(app.notices[0].body, /\/repo\/main.*Disk full/);
});

await test("closing reports a failed final flush", async () => {
  const notes = block();
  app.writeError = true;
  editor(await render(notes)).edit("Pending", cx);
  app.writeError = false;
  app.flush = async () => { throw Error("Flush failed"); };
  await assert.rejects(notes.close(), /Flush failed/);
  assert.match(app.notices[0].body, /Flush failed/);
});

await test("a failed read at save time leaves the saved text intact and the edit available on close", async () => {
  const notes = block(), other = block();
  const input = editor(await render(notes));
  editor(await render(other)).edit("Shared note", cx);
  app.readError = true;
  input.edit("Mine", cx);
  await settle();
  assert.match(label(notes.render(cx)), /Not saved/);
  app.readError = false;
  await notes.close();
  await expectVersions("Shared note", "Mine");
});

await test("a late flush cannot clear a newer error, and read failures cannot overwrite a saved note", async () => {
  const notes = block();
  const input = editor(await render(notes));
  let finish;
  app.flush = () => new Promise((resolve) => { finish = resolve; });
  input.edit("First", cx);
  await Promise.resolve();
  app.flush = async () => { throw Error("Write failed"); };
  input.edit("Second", cx);
  await Promise.resolve();
  finish();
  await settle();
  assert.match(label(notes.render(cx)), /Not saved/);
  app.flush = null;
  input.edit("Last", cx);
  await settle();
  app.readError = true;
  const restored = block();
  const failed = await render(restored);
  assert.equal(editor(failed), undefined);
  app.readError = false;
  element(failed, "retry-load").click({}, cx);
  assert.equal(editor(await render(restored)).value(), "Last");
});

await test("a late root lookup never replaces the new pane's editor", async () => {
  const notes = block();
  let finish;
  const normal = app.exec;
  app.exec = () => new Promise((resolve) => { finish = resolve; });
  notes.render(cx);
  app.exec = normal;
  app.pane.cwd = "/other";
  notes.render(cx);
  await Promise.resolve();
  finish({ code: 0, stdout: "/repo/main\n" });
  const row = await render(notes);
  assert.match(label(row), /other/);
  editor(row).edit("Right note", cx);
  await settle();
  assert.equal(editor(await render(block())).value(), "Right note");
});

await test("plain local folders get separate notes only on a clear no-repository result", async () => {
  const notes = block();
  app.pane.branch = null;
  app.pane.cwd = "/folder";
  const outside = async () => ({ code: 128, stdout: "", stderr: "fatal: not a git repository (or any of the parent directories): .git\n" });
  app.exec = outside;
  editor(await render(notes)).edit("First folder", cx);
  app.pane.cwd = "/folder/other";
  assert.equal(editor(await render(notes)).value(), "");
  app.exec = async () => ({ code: 128, stdout: "", stderr: "fatal: cannot read .git" });
  app.pane.cwd = "/folder";
  const failed = await render(notes);
  assert.equal(editor(failed), undefined);
  assert.match(label(failed), /cannot read/);
  app.exec = outside;
  element(failed, "retry-load").click({}, cx);
  assert.equal(editor(await render(notes)).value(), "First folder");
  app.pane.branch = "stale";
  element(block("tools").render(cx), "repo-finish").click({}, cx);
  await settle();
  assert.deepEqual(app.commands, []);
});

function stickies() {
  app.shared["repo-notes.stickies"] = true;
  return block("stickies");
}
const cards = (row) => element(row, "sticky-list") ?? [];
function click(row, id) {
  const button = element(row, id);
  assert.ok(button, `Missing ${id}`);
  button.click({}, cx);
}
function choose(view, kind) {
  click(view.render(cx), "scope");
  click(view.render(cx), "scope-" + kind);
  return view.render(cx);
}
function action(card, name) {
  click(card, name + "-" + card.name.slice("sticky-".length));
}
async function add(view, title, body) {
  click(await render(view), "add-sticky");
  const [heading, text] = fields(cards(view.render(cx))[0]);
  assert.equal(app.focus, heading);
  assert.equal(app.revealed, 0);
  heading.edit(title, cx);
  text.edit(body, cx);
  await settle();
  return text;
}

const linkedTrees = () => ({
  code: 0, stdout: singleTree("/repo/main").stdout +
    "worktree /repo/wt\0HEAD def\0branch refs/heads/feat/x\0\0worktree /tmp/review\0HEAD abc\0detached\0\0",
});
const mainNote = (row) => element(row, "note-/repo/main");
const linkedNote = (row) => element(row, "note-/repo/wt");

await test("Notes edits the repo and several worktrees inline, with previews, individual folds and fold all", async () => {
  app.worktrees = linkedTrees;
  storage.set("/repo/main", "Existing main");
  storage.set("/repo/wt", "  \n  First line  \r\nSecond line");
  const notes = block();
  const row = await render(notes);
  assert.match(label(row), /Notes main Saved Repository note All worktrees Write a note… Worktrees 3 Collapse all/);
  assert.equal(element(row, "notes-list").scrollMode, "overflow_y_scrollbar");
  assert.match(label(mainNote(row)), /main Current/);
  assert.equal(label(linkedNote(row)), "feat/x First line");
  assert.match(label(row), /review No note yet/);
  assert.deepEqual(values(row), ["", "Existing main"]);
  const [repo, main] = fields(row);
  repo.edit("Shared across trees", cx);
  click(linkedNote(row), "fold");
  const both = notes.render(cx);
  const linked = fields(linkedNote(both))[0];
  assert.equal(linked.value(), "  \n  First line  \r\nSecond line");
  linked.edit("Now linked", cx);
  main.edit("Now main", cx);
  await settle();
  assert.equal(storage.get("repo:/repo/main"), "Shared across trees");
  assert.equal(storage.get("/repo/main"), "Now main");
  assert.equal(storage.get("/repo/wt"), "Now linked");
  linked.focus();
  click(notes.render(cx), "fold-all");
  const folded = notes.render(cx);
  assert.equal(app.focus, null);
  assert.match(label(folded), /Expand all.*Now main.*Now linked/);
  assert.deepEqual(fields(folded), [repo]);
  click(folded, "fold-all");
  const all = notes.render(cx);
  assert.deepEqual(fields(all).slice(0, 3), [repo, main, linked], "folds keep separate undo histories");
  assert.deepEqual(values(all), ["Shared across trees", "Now main", "Now linked", ""]);
  click(mainNote(all), "fold");
  assert.deepEqual(values(notes.render(cx)), ["Shared across trees", "Now linked", ""]);
  assert.deepEqual(app.commands, []);
});

await test("returning to repo Notes refreshes worktrees even on the same branch", async () => {
  const notes = block();
  assert.equal(linkedNote(await render(notes)), undefined);
  choose(notes, "general");
  app.worktrees = linkedTrees;
  choose(notes, "repo");
  const row = await render(notes);
  assert.match(label(row), /Worktrees 3/);
  assert.ok(linkedNote(row));
  app.worktrees = singleTree;
  choose(notes, "repo");
  assert.equal(linkedNote(await render(notes)), undefined);
});

await test("opening a worktree reads newer text from another window before editing", async () => {
  app.worktrees = linkedTrees;
  const notes = block();
  const first = await render(notes);
  storage.set("/repo/wt", "Saved on linked");
  app.pane.cwd = "/repo/wt";
  const linked = await render(notes);
  const active = editor(linkedNote(linked));
  assert.equal(active.value(), "Saved on linked");
  active.edit("Updated on linked", cx);
  assert.equal(storage.get("/repo/wt"), "Updated on linked");
  assert.equal(storage.has("draft:1:/repo/wt"), false);
  storage.set("/repo/main", "New main text");
  app.readError = true;
  click(mainNote(linked), "fold");
  assert.deepEqual(values(mainNote(notes.render(cx))), []);
  assert.match(app.notices.at(-1).body, /Cannot read/);
  app.readError = false;
  click(mainNote(linked), "fold");
  assert.deepEqual(values(mainNote(notes.render(cx))), ["New main text"]);
  assert.equal(fields(first)[0], fields(linked)[0], "unchanged repo note retains its editor");
});

await test("Notes follows the current checkout, keeps the repo editor and releases obsolete editors", async () => {
  const notes = block();
  app.worktrees = linkedTrees;
  const [repo, main] = fields(await render(notes));
  repo.edit("Common", cx);
  main.edit("Main only", cx);
  app.pane.cwd = "/repo/wt";
  assert.deepEqual(values(notes.render(cx)), []);
  const row = await render(notes);
  assert.equal(fields(row)[0], repo);
  assert.match(label(linkedNote(row)), /feat\/x Current/);
  assert.doesNotMatch(label(mainNote(row)), /Current/);
  assert.deepEqual(values(row), ["Common", ""]);
  click(mainNote(row), "fold");
  assert.equal(fields(mainNote(notes.render(cx)))[0], main);
  app.worktrees = singleTree;
  app.pane.cwd = "/other";
  assert.deepEqual(values(await render(notes)), ["", ""]);
  assert.equal(repo.released, true);
  assert.equal(main.released, true);
  main.edit("Obsolete", cx);
  assert.equal(storage.get("/repo/main"), "Main only");
});

await test("General opens in its own storage context after another block renders", async () => {
  app.pane.focused = false;
  storage.set("general", "My reminder");
  const notes = block();
  // Herdr restores the block's storage when a host task resumes. A plain
  // microtask can still see the last block that rendered.
  const host = {
    ...cx,
    spawn(fn) { tasks.push(fn(host)); },
    async sleep() { await Promise.resolve(); storage.set("general", "My reminder"); },
  };
  notes.render(host);
  storage.set("general", "Other block");
  await settle();
  assert.deepEqual(values(notes.render(host)), ["My reminder"]);
});

await test("Notes has an independent General choice across repos and without a pane, and hides it remotely", async () => {
  const notes = block(), stack = stickies();
  await render(notes);
  await render(stack);
  click(notes.render(cx), "scope");
  const menu = element(notes.render(cx), "scope-menu");
  assert.match(label(menu), /General Across all repositories main Repo and worktree notes/);
  assert.equal(element(menu, "scope-tree"), undefined);
  click(menu, "scope-general");
  const personal = notes.render(cx);
  assert.match(label(personal), /General note Across all repos/);
  assert.equal(element(personal, "worktrees"), undefined);
  const input = editor(personal);
  input.edit("Personal", cx);
  assert.equal(label(element(stack.render(cx), "scope")), "main");
  app.pane.cwd = "/other";
  assert.equal(editor(notes.render(cx)), input);
  assert.equal(editor(await render(notes)), input);
  app.pane.focused = false;
  const empty = await render(block());
  assert.equal(element(empty, "scope"), undefined);
  assert.deepEqual(values(empty), ["Personal"]);
  assert.equal(editor(await render(notes)), input);
  app.machine = "remote";
  assert.deepEqual(values(await render(notes)), []);
  input.edit("Remote", cx);
  assert.equal(storage.get("general"), "Personal");
  app.machine = null;
  app.pane.focused = true;
  app.exec = async () => ({ code: 128, stdout: "", stderr: "fatal: not a git repository (or any of the parent directories): .git\n" });
  assert.deepEqual(values(await render(notes)), ["Personal"]);
  editor(choose(notes, "folder")).edit("Folder only", cx);
  assert.equal(storage.get("/other"), "Folder only");
  assert.deepEqual(values(choose(notes, "general")), ["Personal"]);
});

await test("folded saves can be retried in place and open numbered conflicts without switching checkout", async () => {
  app.worktrees = linkedTrees;
  app.pane.cwd = "/repo/wt";
  const notes = block();
  click(mainNote(await render(notes)), "fold");
  const [repo, main, linked] = fields(notes.render(cx));
  app.writeError = true;
  repo.edit("Repo pending", cx);
  main.edit("Main pending\nOther text", cx);
  linked.edit("Linked pending", cx);
  click(mainNote(notes.render(cx)), "fold");
  const failed = notes.render(cx);
  assert.match(label(failed), /3 unsaved/);
  assert.match(label(mainNote(failed)), /Main pending Not saved Retry/);
  app.writeError = false;
  storage.set("/repo/main", "Another window");
  storage.set("draft:1:/repo/main", "Older draft");
  click(mainNote(failed), "retry-save");
  await settle();
  const retried = notes.render(cx);
  assert.match(label(retried), /2 unsaved/);
  assert.match(label(mainNote(retried)), /Draft 2 View note/);
  assert.equal(storage.get("draft:2:/repo/main"), "Main pending\nOther text");
  click(mainNote(retried), "switch-note");
  assert.deepEqual(values(notes.render(cx)), ["Repo pending", "Another window", "Linked pending"]);
  click(mainNote(notes.render(cx)), "switch-note");
  assert.deepEqual(values(mainNote(notes.render(cx))), ["Older draft"]);
  assert.equal(main.released, true);
  assert.deepEqual(app.commands, []);
});

await test("switching scope retains failed edits and close resolves conflicts for General, repo and worktrees", async () => {
  app.worktrees = linkedTrees;
  const notes = block();
  const [repo, main] = fields(await render(notes));
  app.writeError = true;
  main.edit("Tree", cx);
  repo.edit("Shared", cx);
  editor(choose(notes, "general")).edit("Personal", cx);
  choose(notes, "repo");
  assert.deepEqual(values(await render(notes)), ["Shared", "Tree"]);
  assert.deepEqual(values(choose(notes, "general")), ["Personal"]);
  app.writeError = false;
  storage.set("general", "New personal");
  storage.set("repo:/repo/main", "New shared");
  storage.set("/repo/main", "New tree");
  await notes.close();
  assert.equal(storage.get("draft:1:general"), "Personal");
  assert.equal(storage.get("draft:1:repo:/repo/main"), "Shared");
  assert.equal(storage.get("draft:1:/repo/main"), "Tree");
  const reopened = block();
  const row = await render(reopened);
  assert.deepEqual(values(row), ["New shared", "New tree"]);
  click(element(row, "note-repo:/repo/main"), "switch-note");
  assert.deepEqual(values(reopened.render(cx)), ["Shared", "New tree"]);
  click(choose(reopened, "general"), "switch-note");
  assert.deepEqual(values(reopened.render(cx)), ["Personal"]);
});

await test("Stickies keeps separate General, repository and old checkout stacks without moving content", async () => {
  const stack = stickies(), notes = block();
  const single = app.worktrees;
  app.worktrees = (root) => root.startsWith("/repo/") ? {
    code: 0, stdout: single("/repo/main").stdout + "worktree /repo/wt\0HEAD def\0branch refs/heads/feat/x\0\0",
  } : single(root);
  const note = editor(await render(notes));
  await add(stack, "Main", "here");
  const original = storage.get("stickies:/repo/main");
  app.pane.focused = false;
  assert.deepEqual(values(stack.render(cx)), [], "opening General must hide the previous checkout immediately");
  assert.deepEqual(values(await render(stack)), []);
  app.pane.focused = true;
  assert.deepEqual(values(await render(stack)), ["Main", "here"]);
  assert.deepEqual(values(choose(stack, "repo")), []);
  await add(stack, "Repo", "together");
  assert.equal(storage.get("stickies:/repo/main"), original);
  assert.equal(editor(notes.render(cx)), note);
  app.pane.cwd = "/repo/wt";
  assert.deepEqual(values(await render(stack)), ["Repo", "together"]);
  assert.deepEqual(values(choose(stack, "tree")), []);
  assert.equal(label(element(stack.render(cx), "scope")), "feat/x");
  await add(stack, "Linked", "only");
  choose(stack, "general");
  await add(stack, "Personal", "everywhere");
  app.pane.cwd = "/other";
  assert.deepEqual(values(stack.render(cx)), ["Personal", "everywhere"]);
  assert.deepEqual(values(await render(stack)), ["Personal", "everywhere"]);
  assert.deepEqual(values(choose(stack, "repo")), []);
  app.pane.cwd = "/repo/main";
  const again = stickies();
  assert.deepEqual(values(await render(again)), ["Main", "here"]);
  assert.deepEqual(values(choose(again, "repo")), ["Repo", "together"]);
  assert.deepEqual(values(choose(again, "general")), ["Personal", "everywhere"]);
  const paths = ["/repo/main", "repo:/repo/main", "/repo/wt", "general"];
  assert.deepEqual([...storage.keys()], paths.flatMap((path) => {
    const key = `stickies:${path}`;
    const [{ id }] = JSON.parse(storage.get(key));
    return [`sticky-list:${path}`, key, `sticky:${JSON.stringify([path, id])}`];
  }));
});

await test("General works without a local pane, hides remotely and leaves plain folder keys intact", async () => {
  const stack = stickies();
  app.pane.focused = false;
  app.exec = () => assert.fail("No checkout to discover");
  const empty = await render(stack);
  assert.match(label(empty), /Stickies General No General stickies yet New sticky/);
  assert.equal(element(empty, "scope"), undefined);
  click(empty, "new-sticky");
  fields(stack.render(cx))[0].edit("Personal", cx);
  await settle();
  assert.deepEqual(values(await render(stickies())), ["Personal", ""]);
  const stale = stack.render(cx);
  app.machine = "remote";
  assert.deepEqual(values(await render(stack)), []);
  click(stale, "add-sticky");
  fields(stale)[1].edit("Late input from a hidden sticky", cx);
  assert.equal(JSON.parse(storage.get("stickies:general")).length, 1);
  app.machine = null;
  assert.deepEqual(values(await render(stack)), ["Personal", ""]);
  app.pane.focused = true;
  app.pane.cwd = "/private/plain";
  app.exec = async () => ({ code: 128, stderr: "fatal: not a git repository (or any of the parent directories): .git\n" });
  assert.deepEqual(values(await render(stack)), []);
  await add(stack, "Folder", "local");
  assert.deepEqual(values(choose(stack, "general")), ["Personal", ""]);
  assert.deepEqual(values(choose(stack, "folder")), ["Folder", "local"]);
  assert.ok(storage.has("stickies:/private/plain"));
});

await test("scope choices expose the current selection, accept keys and discard stale actions", async () => {
  const stack = stickies();
  app.width = 252;
  app.height = 156;
  app.sidebar.hidden = true;
  const original = await render(stack);
  click(original, "scope");
  const menu = element(stack.render(cx), "scope-menu");
  assert.equal(label(menu), "General Across all repositories main All worktrees in this repo main Only this worktree");
  assert.equal(element(menu, "scope-tree").selected, true);
  assert.ok(element(element(menu, "scope-tree"), "mods/workspace-chrome/check.svg"));
  assert.ok(menu.bound <= app.height && menu.width <= app.width);
  assert.equal(app.focus, menu.handle);
  menu.keyDown({ key: "down" }, cx);
  element(stack.render(cx), "scope-menu").keyDown({ key: "enter" }, cx);
  assert.equal(label(element(stack.render(cx), "scope")), "General");
  assert.equal(app.focus, element(stack.render(cx), "scope").handle);
  click(original, "add-sticky");
  click(menu, "scope-repo");
  assert.equal(storage.size, 0);
  assert.equal(label(element(stack.render(cx), "scope")), "General");
  for (const close of [(m) => m.outside({}, cx), (m) => m.keyDown({ key: "escape" }, cx)]) {
    click(stack.render(cx), "scope");
    close(element(stack.render(cx), "scope-menu"));
    assert.equal(element(stack.render(cx), "scope-menu"), undefined);
  }
  click(stack.render(cx), "scope");
  const stale = stack.render(cx);
  app.pane.cwd = "/other";
  assert.equal(element(await render(stack), "scope-menu"), undefined);
  click(stale, "scope-tree");
  assert.equal(label(element(stack.render(cx), "scope")), "General");
});

await test("a broken sticky stack keeps the scope menu and can be retried without overwriting it", async () => {
  const stack = stickies();
  storage.set("stickies:/repo/main", "bad");
  const failed = await render(stack);
  assert.equal(element(failed, "add-sticky"), undefined);
  choose(stack, "general");
  click(failed, "retry-load");
  await add(stack, "Safe", "draft");
  assert.equal(storage.get("stickies:/repo/main"), "bad");
  assert.ok(storage.has("stickies:general"));
  const retry = choose(stack, "tree");
  storage.set("stickies:/repo/main", "[]");
  click(retry, "retry-load");
  assert.ok(element(await render(stack), "add-sticky"));
});

await test("Retry and close keep failed edits and conflict copies in their original scopes", async () => {
  const stack = stickies(), other = stickies();
  await render(stack);
  choose(stack, "general");
  const mine = await add(stack, "Task", "base");
  await render(other);
  const theirs = fields(choose(other, "general"))[1];
  app.writeError = true;
  mine.edit("mine", cx);
  choose(stack, "repo");
  await add(stack, "Pending", "on close");
  app.writeError = false;
  theirs.edit("theirs", cx);
  const restored = choose(stack, "general");
  assert.match(label(restored), /Not saved.*Retry/);
  action(cards(restored)[0], "retry");
  assert.match(label(await render(stack)), /Copy/);
  choose(stack, "tree");
  await stack.close();
  const again = stickies();
  assert.deepEqual(values(await render(again)), []);
  assert.deepEqual(values(choose(again, "repo")), ["Pending", "on close"]);
  assert.deepEqual(values(choose(again, "general")), ["Task", "mine", "Task", "theirs"]);
});

await test("a branch change reloads both panels and a failed worktree list never opens a folder instead", async () => {
  const notes = block(), stack = stickies();
  editor(await render(notes)).edit("Private", cx);
  await add(stack, "Private", "task");
  app.pane.branch = "renamed";
  for (const view of [notes, stack]) {
    app.worktrees = () => ({ code: 128, stderr: "fatal: not a git repository (or any of the parent directories): .git\n" });
    assert.equal(editor(view.render(cx)), undefined);
    const failed = await render(view);
    assert.match(label(failed), /not a git repository/);
    assert.equal(editor(failed), undefined);
    assert.equal(element(failed, "add-sticky"), undefined);
    app.worktrees = singleTree;
    click(failed, "retry-load");
    assert.equal(editor(await render(view)).value(), "Private");
  }
});

await test("a late worktree list never replaces a new editor or exposes a local stack remotely", async () => {
  const notes = block(), stack = stickies();
  storage.set("/repo/main", "Private");
  await add(stack, "Private", "task");
  const pending = [];
  app.worktrees = () => new Promise((resolve) => pending.push(resolve));
  app.pane.cwd = "/repo/main";
  notes.render(cx);
  stack.render(cx);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(pending.length, 2);
  const stale = tasks.splice(0);
  app.worktrees = singleTree;
  app.pane.cwd = "/other";
  assert.equal(editor(await render(notes)).value(), "");
  app.machine = "remote";
  assert.equal(editor(stack.render(cx)), undefined);
  for (const finish of pending) finish(singleTree("/repo/main"));
  await Promise.all(stale);
  assert.equal(editor(stack.render(cx)), undefined);
  app.machine = null;
  assert.equal(editor(notes.render(cx)).value(), "");
});

await test("Stickies floats independently of the open Notes panel and hides in one click", async () => {
  const tools = block("tools"), stack = block("stickies");
  app.panel.hidden = false;
  app.panel.size = { px: 348 };
  app.panel.children[0].active = "notes";
  app.width = 1584;
  app.sidebar.size.px = 268;
  assert.equal(stack.render(cx).length, 0);
  click(tools.render(cx), "toggle-stickies");
  const empty = await render(stack);
  assert.match(label(empty), /Stickies.*main/);
  assert.match(element(empty, "scope").tip, /\/repo\/main/);
  assert.equal(empty.width + 2, 272, "the host adds a 1 px frame on each side");
  assert.equal(cards(empty).length, 0);
  const text = await add(stack, "Plan", "Still editing");
  text.focus();
  click(tools.render(cx), "toggle-stickies");
  assert.equal(stack.render(cx).length, 0);
  assert.equal(app.focus, null);
  assert.deepEqual(app.shared, { "workspace.panels": ["files", "changes", "notes"], "repo-notes.stickies": false });
  assert.deepEqual(app.commands, []);
  click(tools.render(cx), "toggle-stickies");
  assert.deepEqual(values(await render(stack)), ["Plan", "Still editing"]);
  app.width = 816;
  app.height = 478;
  app.panel.hidden = app.sidebar.hidden = true;
  const narrow = stack.render(cx);
  assert.equal(narrow.width + 2, 260);
  assert.equal(cards(narrow).scrollMode, "overflow_y_scroll", "the native scrollbar clips the last card in a capped list");
  assert.equal(narrow.bound + 12, 282, "the host adds a frame and vertical padding");
  assert.equal(cards(narrow).bound, 234, "the scroll area must fit below the 32 px header and 4 px gap");
  app.zoom = 1.5;
  assert.ok(stack.render(cx).bound < narrow.bound);
  assert.ok(cards(stack.render(cx)).bound < cards(narrow).bound);
});

await test("sticky titles, plain text, order and folds survive restart without touching Notes or drafts", async () => {
  storage.set("/repo/main", "Note");
  storage.set("draft:1:/repo/main", "Draft");
  const view = stickies();
  const first = await add(view, "One", "  \n  Preserve ✓\n");
  assert.equal(first.lineHeight, "20px");
  const id = cards(view.render(cx))[0].name;
  const second = await add(view, "Two", "Keep me");
  assert.notEqual(first, second);
  assert.equal(fields(cards(view.render(cx))[1])[1], first);
  action(cards(view.render(cx))[1], "fold");
  const row = await render(stickies());
  assert.deepEqual(values(row), ["Two", "Keep me", "One"]);
  assert.equal(cards(row)[1].name, id);
  action(cards(view.render(cx))[1], "fold");
  assert.equal(fields(cards(view.render(cx))[1])[1], first);
  action(cards(view.render(cx))[0], "remove");
  const confirm = cards(view.render(cx))[0];
  assert.match(label(confirm), /Delete.*Two/);
  action(confirm, "cancel");
  action(confirm, "delete");
  assert.equal(fields(cards(view.render(cx))[0])[1], second);
  assert.equal(second.value(), "Keep me");
  action(cards(view.render(cx))[0], "remove");
  action(cards(view.render(cx))[0], "delete");
  assert.deepEqual(values(await render(stickies())), ["One", "  \n  Preserve ✓\n"]);
  assert.equal(storage.get("/repo/main"), "Note");
  assert.equal(storage.get("draft:1:/repo/main"), "Draft");
});

await test("two windows add, edit and delete different stickies without overwriting the stack", async () => {
  const a = stickies(), b = stickies();
  await render(b);
  await add(a, "A", "first");
  await add(b, "B", "second");
  const one = stickies(), two = stickies();
  const left = cards(await render(one)), right = cards(await render(two));
  assert.equal(left.length, 2);
  fields(left[0])[1].edit("edited B", cx);
  fields(right[1])[1].edit("edited A", cx);
  assert.deepEqual(values(await render(stickies())), ["B", "edited B", "A", "edited A"]);
  action(left[0], "remove");
  action(cards(one.render(cx))[0], "delete");
  action(right[1], "remove");
  action(cards(two.render(cx)).at(-1), "delete");
  assert.deepEqual(values(await render(stickies())), []);
});

await test("a stale edit gets a separate editable copy, even after deletion", async () => {
  const a = stickies(), b = stickies(), c = stickies();
  const input = await add(a, "Title", "start");
  const other = fields(await render(b))[1], stale = fields(await render(c))[1];
  const original = cards(a.render(cx))[0].name;
  input.edit("newer", cx);
  other.edit("my draft", cx);
  other.edit("continued", cx);
  const both = await render(stickies());
  assert.deepEqual(values(both), ["Title", "continued", "Title", "newer"]);
  assert.match(label(both), /copy/i);
  const latest = stickies();
  action(cards(await render(latest))[1], "remove");
  action(cards(latest.render(cx))[1], "delete");
  stale.edit("after deletion", cx);
  const recovered = await render(stickies());
  assert.deepEqual(values(recovered), ["Title", "after deletion", "Title", "continued"]);
  assert.ok(cards(recovered).every((card) => card.name !== original));
});

await test("stale confirmation cannot delete a newer edit", async () => {
  const a = stickies(), b = stickies();
  const input = await add(a, "Review", "old");
  action(cards(await render(b))[0], "remove");
  const confirmation = cards(b.render(cx))[0];
  input.edit("updated", cx);
  action(confirmation, "delete");
  assert.deepEqual(values(await render(stickies())), ["Review", "updated"]);
  assert.match(app.notices.at(-1).body, /changed/i);
});

await test("a text edit preserves another window's fold and the editor's undo history", async () => {
  const a = stickies(), b = stickies(), reopened = stickies();
  await add(a, "Memo", "old");
  const body = fields(await render(b))[1];
  action(cards(a.render(cx))[0], "fold");
  body.focus();
  body.edit("changed", cx);
  assert.deepEqual(values(b.render(cx)), ["Memo"]);
  assert.equal(app.focus, null, "the other window's fold must release the hidden body");
  assert.deepEqual(values(await render(reopened)), ["Memo"]);
  action(cards(reopened.render(cx))[0], "fold");
  assert.deepEqual(values(await render(reopened)), ["Memo", "changed"]);
  action(cards(b.render(cx))[0], "fold");
  assert.equal(fields(b.render(cx))[1], body);

  app.writeError = true;
  body.edit("draft", cx);
  action(cards(b.render(cx))[0], "fold");
  app.writeError = false;
  action(cards(b.render(cx))[0], "retry");
  assert.deepEqual(values(await render(stickies())), ["Memo"]);
  action(cards(b.render(cx))[0], "fold");
  assert.deepEqual(values(await render(stickies())), ["Memo", "draft"]);
});

await test("a fold from the previous render keeps a failed edit for Retry", async () => {
  const view = stickies();
  const body = await add(view, "Memo", "original");
  const row = cards(view.render(cx))[0];
  app.writeError = true;
  body.edit("draft", cx);
  app.redraws = 0;
  action(row, "fold");
  assert.equal(app.redraws, 1, "folding must still hide the editor while writes fail");
  app.writeError = false;
  action(cards(view.render(cx))[0], "retry");
  const reopened = stickies();
  action(cards(await render(reopened))[0], "fold");
  assert.deepEqual(values(await render(reopened)), ["Memo", "draft"]);
});

await test("a hidden sticky body cannot change a folded card or leak into a title edit", async () => {
  const view = stickies();
  const body = await add(view, "Memo", "original");
  action(cards(view.render(cx))[0], "fold");
  body.edit("late", cx);
  fields(view.render(cx))[0].edit("Renamed", cx);
  action(cards(view.render(cx))[0], "fold");
  assert.deepEqual(values(await render(view)), ["Renamed", "original"]);
  assert.deepEqual(values(await render(stickies())), ["Renamed", "original"]);
});

await test("submitting a sticky title moves focus only to a visible body", async () => {
  const view = stickies();
  const body = await add(view, "Memo", "text");
  const title = fields(view.render(cx))[0];
  title.submit({}, cx);
  assert.equal(app.focus, body);
  action(cards(view.render(cx))[0], "fold");
  title.focus();
  title.submit({}, cx);
  assert.equal(app.focus === title, true, "A folded sticky must keep focus on its title");
});

await test("a burst of title edits refreshes the sticky action labels once", async () => {
  const view = stickies();
  const body = await add(view, "Before", "text");
  const [title] = fields(view.render(cx));
  app.redraws = 0;
  title.edit("A", cx);
  title.edit("After", cx);
  body.edit("Latest", cx);
  await settle();
  assert.equal(app.redraws, 1);
  const card = cards(view.render(cx))[0];
  assert.equal(element(card, card.name.replace("sticky-", "remove-")).tip, "Delete After…");
});

await test("folding a stale sticky reflects a newer edit or deletion without recovering it", async () => {
  const a = stickies(), b = stickies(), c = stickies();
  const input = await add(a, "Memo", "old");
  await render(b);
  await render(c);
  input.edit("changed", cx);
  action(cards(b.render(cx))[0], "fold");
  await settle();
  action(cards(b.render(cx))[0], "fold");
  assert.deepEqual(values(await render(b)), ["Memo", "changed"]);
  action(cards(a.render(cx))[0], "remove");
  action(cards(a.render(cx))[0], "delete");
  action(cards(c.render(cx))[0], "fold");
  assert.deepEqual(values(await render(c)), []);
  assert.deepEqual(values(await render(stickies())), []);
});

await test("late edits during confirmation leave the title and draft intact on Cancel", async () => {
  const view = stickies();
  const body = await add(view, "Review", "draft");
  const title = fields(view.render(cx))[0];
  action(cards(view.render(cx))[0], "remove");
  title.edit("late title", cx);
  body.edit("late text", cx);
  action(cards(view.render(cx))[0], "cancel");
  assert.deepEqual(values(await render(view)), ["Review", "draft"]);
});

await test("a late change cannot restore a sticky while its confirmed deletion flushes", async () => {
  const view = stickies();
  const body = await add(view, "Review", "original");
  action(cards(view.render(cx))[0], "remove");
  action(cards(view.render(cx))[0], "delete");
  body.edit("late", cx);
  assert.deepEqual(values(await render(stickies())), []);
});

await test("a failed deletion offers Retry and never deletes a newer edit on retry", async () => {
  const a = stickies(), b = stickies();
  const input = await add(a, "Review", "before");
  action(cards(await render(b))[0], "remove");
  app.writeError = true;
  action(cards(b.render(cx))[0], "delete");
  const failed = await render(b);
  assert.match(label(failed), /Review.*Not saved.*Retry/);
  app.writeError = false;
  input.edit("changed", cx);
  action(cards(failed)[0], "retry");
  assert.deepEqual(values(await render(b)), ["Review", "changed"]);
});

await test("an unchanged Retry button saves the newest edit but cannot retry a later deletion", async () => {
  const view = stickies();
  const input = await add(view, "Review", "original");
  app.writeError = true;
  input.edit("one", cx);
  const first = cards(view.render(cx))[0];
  app.redraws = 0;
  input.edit("two", cx);
  assert.equal(app.redraws, 0);
  app.writeError = false;
  action(first, "retry");
  assert.deepEqual(values(await render(stickies())), ["Review", "two"]);
  app.writeError = true;
  input.edit("three", cx);
  const failed = cards(view.render(cx))[0];
  action(failed, "remove");
  action(cards(view.render(cx))[0], "delete");
  app.writeError = false;
  action(failed, "retry");
  assert.deepEqual(values(await render(stickies())), ["Review", "two"]);
});

await test("failed sticky saves keep drafts through checkout changes and retry against the latest version", async () => {
  const view = stickies(), other = stickies();
  const input = await add(view, "Conflict", "before");
  const newer = fields(await render(other))[1];
  app.writeError = true;
  input.edit("mine", cx);
  await add(view, "New", "another draft");
  app.pane.cwd = "/repo/linked";
  assert.equal(fields(view.render(cx)).length, 0);
  assert.deepEqual(values(await render(view)), []);
  app.writeError = false;
  await add(view, "Linked", "separate");
  app.pane.cwd = "/repo/main";
  newer.edit("theirs", cx);
  const restored = await render(view);
  assert.deepEqual(values(restored), ["New", "another draft", "Conflict", "mine"]);
  assert.match(label(restored), /Not saved.*Retry/);
  for (const card of cards(restored)) action(card, "retry");
  assert.match(label(await render(view)), /Saved/);
  assert.deepEqual(values(await render(stickies())), ["Conflict", "mine", "New", "another draft", "Conflict", "theirs"]);
  app.pane.cwd = "/repo/linked";
  assert.deepEqual(values(await render(stickies())), ["Linked", "separate"]);
});

await test("a failed sticky edit stays recoverable after another window deletes it and the scope reloads", async () => {
  const view = stickies(), other = stickies();
  const input = await add(view, "Title", "before");
  const card = cards(await render(other))[0];
  app.writeError = true;
  input.edit("mine", cx);
  choose(view, "general");
  app.writeError = false;
  action(card, "remove");
  action(cards(other.render(cx))[0], "delete");
  await settle();
  assert.deepEqual([...storage.keys()], ["sticky-list:/repo/main", "stickies:/repo/main"]);
  const failed = cards(choose(view, "tree"))[0];
  action(failed, "retry");
  const recovered = await render(stickies());
  assert.deepEqual(values(recovered), ["Title", "mine"]);
  assert.match(label(recovered), /Copy/);
});

await test("out-of-order sticky flushes cannot clear newer errors and final flush failures are reported", async () => {
  const view = stickies();
  const text = await add(view, "Review", "pending");
  let finish;
  app.flush = () => new Promise((resolve) => { finish = resolve; });
  text.edit("older", cx);
  app.flush = async () => { throw Error("Flush failed"); };
  text.edit("latest", cx);
  finish();
  await settle();
  assert.match(label(view.render(cx)), /Not saved.*Retry/);
  await assert.rejects(view.close(), /Flush failed/);
  assert.match(app.notices.at(-1).body, /Flush failed/);
  assert.deepEqual(values(await render(stickies())), ["Review", "latest"]);
});

await test("Retry after a failed flush respects a later confirmed deletion of the accepted edit", async () => {
  const view = stickies(), other = stickies();
  const text = await add(view, "Review", "draft");
  app.flush = async () => { throw Error("Flush failed"); };
  text.edit("reviewed", cx);
  await settle();
  assert.match(label(view.render(cx)), /Not saved.*Retry/);
  app.flush = null;
  const row = await render(other);
  assert.deepEqual(values(row), ["Review", "reviewed"]);
  action(cards(row)[0], "remove");
  action(cards(other.render(cx))[0], "delete");
  await settle();
  let flushes = 0;
  app.flush = () => { flushes++; };
  action(cards(view.render(cx))[0], "retry");
  assert.deepEqual(values(await render(view)), []);
  assert.equal(flushes, 1);
  assert.deepEqual(values(await render(stickies())), []);
});

await test("closing while a flush is pending respects a later confirmed deletion of that edit", async () => {
  const view = stickies();
  const text = await add(view, "Review", "draft");
  let finish;
  app.flush = () => new Promise((resolve) => { finish = resolve; });
  text.edit("reviewed", cx);
  const pending = tasks.shift();
  app.flush = null;
  const other = stickies();
  const row = await render(other);
  assert.deepEqual(values(row), ["Review", "reviewed"]);
  action(cards(row)[0], "remove");
  action(cards(other.render(cx))[0], "delete");
  await settle();
  let flushes = 0;
  app.flush = () => { flushes++; };
  const closing = view.close();
  assert.equal(flushes, 0);
  finish();
  await Promise.all([pending, closing]);
  assert.equal(flushes, 1);
  assert.deepEqual(values(await render(stickies())), []);
});

await test("closing rejects late changes while the retried sticky is flushing", async () => {
  const view = stickies();
  const body = await add(view, "Memo", "original");
  app.writeError = true;
  body.edit("draft", cx);
  app.writeError = false;
  const closing = view.close();
  body.edit("late", cx);
  await closing;
  assert.deepEqual(values(await render(stickies())), ["Memo", "draft"]);
});

await test("closing retries drafts from all checkouts even after one write fails", async () => {
  const view = stickies();
  app.writeError = true;
  await add(view, "A", "still blocked");
  app.pane.cwd = "/other";
  await add(view, "B", "saved on close");
  app.writeError = "stickies:/repo/main";
  await assert.rejects(view.close(), /Disk full/);
  assert.match(app.notices.at(-1).body, /\/repo\/main.*Disk full/);
  assert.deepEqual(values(await render(stickies())), ["B", "saved on close"]);
});

await test("unreadable or malformed stickies cannot be overwritten even by a pending edit", async () => {
  const view = stickies();
  const text = await add(view, "Title", "original");
  const key = "stickies:/repo/main", saved = storage.get(key);
  for (const bad of ["{", "{}", "[null]", '[{"id":"x"}]', JSON.stringify([...JSON.parse(saved), ...JSON.parse(saved)])]) {
    storage.set(key, bad);
    const failed = await render(stickies());
    assert.equal(element(failed, "add-sticky"), undefined);
    assert.equal(fields(failed).length, 0);
    assert.match(label(failed), /Retry/);
    text.edit("draft", cx);
    assert.equal(storage.get(key), bad);
  }
  storage.set(key, saved);
  const cardKey = [...storage.keys()].find((name) => name.startsWith("sticky:"));
  const card = storage.get(cardKey);
  const wrong = JSON.stringify({ ...JSON.parse(card), id: "different" });
  storage.set(cardKey, wrong);
  assert.equal(fields(await render(stickies())).length, 0);
  text.edit("draft", cx);
  assert.equal(storage.get(cardKey), wrong);
  storage.set(cardKey, card);
  await view.close();
  app.readError = true;
  const reloaded = stickies(), failed = await render(reloaded);
  assert.equal(fields(failed).length, 0);
  app.readError = false;
  click(failed, "retry-load");
  assert.deepEqual(values(await render(reloaded)), ["Title", "draft"]);
});

await test("late root results, Git errors and remote spaces never show another checkout's stickies", async () => {
  const view = stickies();
  const same = await add(view, "Main", "shared");
  app.pane = { ...app.pane, cwd: "/repo/main", terminal: "other" };
  assert.equal(fields(view.render(cx)).length, 0);
  assert.equal(fields(await render(view))[1], same);
  let finish;
  app.exec = () => new Promise((resolve) => { finish = resolve; });
  app.pane.cwd = "/delayed";
  assert.equal(fields(view.render(cx)).length, 0);
  app.exec = async () => ({ code: 128, stderr: "fatal: not a git repository (or any of the parent directories): .git\n" });
  app.pane.cwd = "/folder";
  view.render(cx);
  finish({ code: 0, stdout: "/repo/main\n" });
  assert.equal(fields(await render(view)).length, 0);
  await add(view, "Plain", "local");
  app.pane.cwd = "/folder/sub";
  assert.equal(fields(await render(view)).length, 0);
  app.pane.cwd = "/folder";
  app.exec = async () => ({ code: 128, stdout: "", stderr: "fatal: cannot read .git" });
  const failed = await render(view);
  assert.match(label(failed), /cannot read/);
  assert.equal(fields(failed).length, 0);
  app.machine = "remote";
  const remote = await render(view);
  assert.equal(fields(remote).length, 0);
  assert.equal(element(remote, "add-sticky"), undefined);
});

await test("check mode writes nothing and never starts Git", async () => {
  app.checking = true;
  app.exec = () => assert.fail("Unexpected Git call");
  block("tools").render(cx);
  block().render(cx);
  block("stickies").render(cx);
  assert.deepEqual(app.shared, {});
  assert.equal(storage.size, 0);
});

console.log(`herdr-app repo-notes: ${cases} cases passed`);

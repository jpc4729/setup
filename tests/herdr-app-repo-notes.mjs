#!/usr/bin/env node
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// Drive the two Workbench blocks through the buttons and the native editor.
const app = globalThis.notesApp = {};
globalThis.window = { viewport_size: () => ({ width: app.width }) };
const storage = new Map();
globalThis.localStorage = {
  getItem(key) {
    if (app.readError) throw Error("Cannot read notes");
    return storage.get(key) ?? null;
  },
  setItem(key, value) {
    if (app.writeError === true || app.writeError === key) throw Error("Disk full");
    storage.set(key, value);
  },
  flush: () => app.flush?.(),
};
const host = `
  const app = globalThis.notesApp;
  export class View {}
  export const div = () => new Proxy([], {
    get: (row, key, self) => key in row || key === "then" ? row[key] : (arg, fn) => {
      if (key === "child") row.push(arg);
      if (key === "id") row.name = arg;
      if (key === "tooltip") row.tip = arg;
      if (key === "on_click") row.click = arg;
      if (key === "on_size_change") row.resize = arg;
      if (key === "when" && arg) fn(self);
      return self;
    },
  });
  export const h_flex = div, v_flex = div, svg = div, Button = { new: (id) => div().id(id) };
  export const EditorState = { new: ({ value }) => ({
    value: () => value,
    on(event, fn) { this[event] = fn; },
    edit(text, cx) { value = text; this.change({}, cx); },
    release() { this.released = true; },
  }) };
  export const Editor = { new: (state) => div().child(state) };
  export const theme = () => ({}), props = () => app.props, checking = () => app.checking;
  export const layout = () => ({ children: [app.sidebar, app.panel, app.tools] });
  export const settings = () => ({ zoom: app.zoom });
  export const shared = (key) => app.shared[key], setShared = (key, value) => { app.shared[key] = value; };
  export const notify = (note) => app.notices.push(note);
  export const run = (...args) => app.commands.push(args);
  export const spaces = () => [{ id: "s1", active: true, machine: app.machine, tabs: [{id:"a", active:true}] }];
  export const panes = () => [app.pane];
  export const exec = (...args) => app.exec(...args);
`;
registerHooks({
  resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name)
    ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx),
});
const { default: Notes } = await import("../herdr-app/mods/repo-notes/main.js");

const tasks = [];
const cx = { notify() {}, stop_propagation() {}, spawn(fn) { tasks.push(fn(cx)); } };
async function settle() {
  while (tasks.length) await Promise.all(tasks.splice(0));
}
function block(part) {
  app.props = { part };
  const view = new Notes();
  view.init(app.props, cx);
  return view;
}
const element = (row, id) => row.name === id ? row : row.filter(Array.isArray).map((child) => element(child, id)).find(Boolean);
const editor = (row) => row.flat(Infinity).find((v) => v?.edit);
const label = (row) => row.flat(Infinity).filter((v) => typeof v === "string").join(" ");
async function render(view) {
  view.render(cx);
  await settle();
  return view.render(cx);
}
let cases = 0;
async function test(name, fn) {
  storage.clear();
  Object.assign(app, {
    pane: { pane: "p", terminal: "t", tab: "a", focused: true, cwd: "/repo/main/src", branch: "main" },
    width: 1720, zoom: 1, tools: { id: "repo-tools", size: { px: 208 } },
    sidebar: { id: "sidebar", size: { px: 363 } }, panel: { id: "panel", hidden: true, children: [{ id: "panel-body", active: "files" }] },
    commands: [], notices: [], shared: {}, machine: null, checking: false, readError: false, writeError: false, flush: null,
    exec: async (cmd, args, { cwd }) => {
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

await test("the branch action carries the selected checkout and both buttons still work at rail width", async () => {
  app.sidebar.hidden = true;
  const tools = block("tools");
  const bar = tools.render(cx);
  assert.match(label(bar), /main.*Notes/);
  app.width = 304;
  const narrow = tools.render(cx);
  assert.equal(label(narrow), "");
  assert.match(element(narrow, "panel-notes").tip, /Notes/);
  const button = element(narrow, "repo-finish");
  assert.match(button.tip, /main/);
  button.click({}, cx);
  await settle();
  assert.deepEqual(app.commands, [["layout.show", { id: "sidebar" }], ["repo-spaces.finish"]]);
  const request = app.shared["repo-notes.finish"];
  assert.deepEqual([request.path, request.branch], ["/repo/main", "main"]);
  assert.ok(Math.abs(Date.now() - request.at) < 5000);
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
  first.edit("Keep this", cx);
  await settle();
  app.pane.cwd = "/elsewhere";
  assert.equal(editor(await render(notes)).value(), "");
  app.pane.cwd = "/repo/main";
  const again = await render(notes);
  assert.equal(editor(again).value(), "Keep this");
  assert.match(label(again), /Not saved/);
  app.writeError = false;
  element(again, "retry-save").click({}, cx);
  await settle();
  assert.match(label(notes.render(cx)), /Saved/);
  assert.equal(editor(await render(block())).value(), "Keep this");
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

await test("closing during a pending flush never writes a stale edit over another window", async () => {
  const notes = block();
  const input = editor(await render(notes));
  let finish;
  app.flush = () => new Promise((resolve) => { finish = resolve; });
  input.edit("Pending", cx);
  const pending = tasks.shift();
  app.flush = null;
  const other = block();
  editor(await render(other)).edit("Newer", cx);
  await notes.close();
  finish();
  await pending;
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

await test("check mode writes nothing and never starts Git", async () => {
  app.checking = true;
  app.exec = () => assert.fail("Unexpected Git call");
  block("tools").render(cx);
  block().render(cx);
  assert.deepEqual(app.shared, {});
  assert.equal(storage.size, 0);
});

console.log(`herdr-app repo-notes: ${cases} cases passed`);

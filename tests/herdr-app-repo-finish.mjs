#!/usr/bin/env node
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

// Exercise the controls Herdr renders, including changes made without the mouse.
const app = globalThis.finishApp = {};
const host = `
  const app = globalThis.finishApp;
  export class View {}
  export const div = () => new Proxy([], {
    get: (row, key, self) => key in row ? row[key] : (arg, fn) => {
      if (key === "child") row.push(arg);
      if (key === "children") row.push(...arg);
      if (key === "id") row.name = arg;
      if (key === "overflow_y_scrollbar") row.scrolls = true;
      if (key === "h") row.height = arg;
      if (key === "min_h") row.minHeight = arg;
      if (key === "p") row.padding = arg;
      if (key === "track_scroll") row.scroll = arg;
      if (key === "tooltip") row.tip = arg;
      if (key === "text_color") row.color = arg;
      if (key === "disabled") row.off = arg;
      if (key === "checked") row.selected = arg;
      if (key === "on_click") row.click = arg;
      if (key === "on_change") row.change = arg;
      if (key === "on_key_down") row.keyDown = arg;
      if (key === "when" && arg) fn(self);
      return self;
    },
  });
  export const h_flex = div, v_flex = div, svg = div, Button = { new: (id) => div().id(id) };
  export const Radio = Button, RadioGroup = Button;
  export const ScrollHandle = { new: () => ({ scroll_to_item(index) { this.at = index; } }) };
  export const v_virtual_list = (id, count, sizes, key, draw) => Object.assign(div().id(id), { count, sizes, key, draw });
  export const Scrollbar = { vertical: (id) => Object.assign(div(), { forList: id }) };
  export const InputState = { new: () => ({
    text: "", value() { return this.text; }, on(event, fn) { this[event] = fn; },
    edit(text, cx) { this.text = text; this.change({}, cx); },
  }) };
  export const Input = { new: (state) => div().child(state) };
  export const theme = () => ({ dim: "dim", foreground: "foreground" });
  export const props = () => app.props, checking = () => !app.viewport, settings = () => ({ zoom: 3 });
  export const closeOverlay = (id) => app.closed.push(id);
  export const setShared = (key, value) => { app.shared[key] = value; };
  export const run = (name) => app.runs.push(name);
`;
registerHooks({
  resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name)
    ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx),
});
const { default: Finish } = await import("../herdr-app/mods/repo-finish/main.js");
const cx = { notify() {}, stop_propagation() {}, focus_handle: () => ({}) };
const command = "repo-spaces.finish-abcd1-confirmed";
const find = (row, id) => row.name === id ? row : row.filter(Array.isArray).map((item) => find(item, id)).find(Boolean);
const text = (row) => row.flat(Infinity).filter((v) => typeof v === "string").join(" ");

function dialog(fields = {}) {
  const props = {
    command: { name: command }, overlay: "review", path: "~/atlas", branch: "main", target: "origin/main", remote: "origin",
    files: 2, staged: 1, untracked: 1, all: true, ahead: 2, upstream: "origin/main",
    entries: [{ path: "src/search.ts", staged: true }, { path: "test/new.ts", untracked: true }], ...fields,
  };
  Object.assign(app, { props, shared: {}, runs: [], closed: [] });
  const view = new Finish();
  view.init(props, cx);
  const render = () => view.render(cx);
  const control = (id) => find(render(), id);
  const inputs = () => render().flat(Infinity).filter((v) => v?.edit);
  return { render, control, inputs, select: (id) => control(id).change(true, cx) };
}

test("the smallest review still leaves room for a field and the action buttons", () => {
  const { render } = dialog();
  globalThis.window = { viewport_size: () => app.viewport };
  app.viewport = { width: 780, height: 345 };
  try {
    const root = render();
    assert.equal(root.padding, 4);
    assert.equal(find(root, "esc"), undefined);
    assert.ok(find(root, "cancel"));
    assert.ok(find(root, "confirm"));
    const paths = find(root, "paths");
    assert.equal(paths.height, 49);
    assert.equal(paths.minHeight, 49);
    assert.ok(paths.some((child) => child.forList === "finish-files"));
    app.viewport.height = 660;
    assert.equal(render().padding, 4, "the open dialog stays short when the window grows");
  } finally {
    delete app.viewport;
    delete globalThis.window;
  }
});

test("a short review scrolls the files and fields while keeping the buttons outside the scroll area", () => {
  const { control, inputs, select } = dialog();
  const form = control("review-form");
  assert.ok(form?.scrolls);
  assert.ok(find(form, "finish-files"));
  assert.equal(find(form, "confirm"), undefined);
  assert.equal(find(form, "cancel"), undefined);
  inputs()[0].focus({}, cx);
  assert.equal(form.scroll.at, 3);
  select("pr");
  assert.equal(form.scroll.at, 1);
  inputs()[1].focus({}, cx);
  assert.equal(form.scroll.at, 4);
  inputs()[0].focus({}, cx);
  assert.equal(form.scroll.at, 3);
});

test("editing a review reads only the file rows Herdr asks to draw", () => {
  const reads = [];
  const entries = Array.from({ length: 1000 }, (_, i) => ({
    get path() { reads.push(i); return `src/line\n${i}`; },
    staged: i === 997, untracked: i === 999,
  }));
  const { control, inputs, select } = dialog({ entries, files: entries.length });
  select("staged");
  inputs()[0].edit("fix: search", cx);
  const list = control("finish-files");
  assert.equal(reads.length, 0);
  assert.equal(list.count, 1000);
  assert.equal(list.sizes, 20);
  const rows = list.draw({ start: 997, end: 1000 });
  assert.deepEqual(reads, [997, 998, 999]);
  assert.equal(list.key(997), "src/line\n997");
  assert.deepEqual(rows.map(text), ["src/line\\n997 Staged", "src/line\\n998 Unstaged", "src/line\\n999 Untracked"]);
  assert.equal(rows[2].tip, "src/line\\n999");
  assert.deepEqual(rows.map((row) => row[0].color), ["foreground", "dim", "dim"]);
  select("push");
  assert.equal(control("finish-files").draw({ start: 998, end: 999 })[0][0].color, "foreground");
});

test("only a named action with a message can confirm, once", () => {
  const { control, inputs, render, select } = dialog();
  assert.match(text(render()), /Commit changes.*main.*2 files.*1 staged.*1 untracked/);
  assert.match(text(control("finish-files").draw({ start: 0, end: 2 })), /src\/search.ts.*Staged.*test\/new.ts.*Untracked/);
  assert.ok(["staged", "push", "pr"].every((id) => !control(id).selected));
  assert.ok(control("confirm").off);
  select("push");
  assert.match(text(render()), /origin\/main.*2.*unpushed/);
  assert.equal(inputs().length, 1);
  for (const value of [" ", "one\ntwo"]) {
    inputs()[0].edit(value, cx);
    assert.ok(control("confirm").off);
    control("confirm").click();
  }
  inputs()[0].edit("  fix: search  ", cx);
  const button = control("confirm");
  assert.equal(button.off, false);
  assert.match(text(button), /Commit all and push to main/);
  button.click();
  button.click();
  assert.deepEqual(app.runs, [command]);
  assert.deepEqual(app.closed, ["review"]);
  assert.deepEqual(app.shared["repo-spaces.finish"], { command: "finish-abcd1-confirmed", action: "push", message: "fix: search" });
});

test("A first push warns about earlier commits even without a tracked count", () => {
  const { render, select } = dialog({ ahead: 0, upstream: null });
  select("push");
  assert.match(text(render()), /earlier.*commits/);
});

test("PR requires a valid new branch and explains the move, push, base, backup and title", () => {
  const { control, inputs, render, select } = dialog();
  select("pr");
  assert.equal(inputs().length, 2);
  inputs()[1].edit("fix: search", cx);
  for (const name of ["", "bad", "feat/one"]) {
    inputs()[0].edit(name, cx);
    assert.ok(control("confirm").off);
    if (name) assert.ok(text(render()).includes("Use a branch like fix/keep-query with 2 to 5 lowercase words and a slug of at most 40 characters."));
  }
  inputs()[0].edit("fix/restore-search", cx);
  assert.match(text(render()), /PR title.*origin\/fix\/restore-search.*main.*backup/is);
  assert.equal(control("confirm").off, false);
  control("confirm").click();
  assert.equal(app.shared["repo-spaces.finish"].branch, "fix/restore-search");
  assert.equal(app.shared["repo-spaces.finish"].action, "pr");
});

test("switching back to staged keeps the commit local and drops the branch field", () => {
  const { control, inputs, render, select } = dialog();
  select("pr");
  inputs()[0].edit("fix/restore-search", cx);
  inputs()[1].edit("fix: search", cx);
  select("staged");
  assert.equal(inputs().length, 1);
  assert.match(text(render()), /local only/i);
  assert.match(text(control("confirm")), /Commit staged.*main/);
  control("confirm").click();
  assert.deepEqual(app.shared["repo-spaces.finish"], { command: "finish-abcd1-confirmed", action: "staged", message: "fix: search" });
});

test("unavailable actions have reasons and no fallback to publication", () => {
  const blocked = dialog({ staged: 0, pushBlock: "Upstream deleted", prBlock: "No GitHub remote" });
  assert.match(text(blocked.render()), /No staged changes.*Upstream deleted.*No GitHub remote/);
  for (const id of ["staged", "push", "pr"]) {
    assert.ok(blocked.control(id).off);
    const hint = blocked.control(id).at(-1);
    assert.equal(hint.tip, text(hint), "the truncated reason needs its own hover target");
    blocked.select(id);
    assert.ok(!blocked.control(id).selected);
  }
  const staged = dialog({ all: false });
  assert.ok(staged.control("push").off && staged.control("pr").off && !staged.control("staged").off);
  const push = dialog({ staged: 0, prBlock: "Publish the base branch first." });
  assert.ok(push.control("staged").off && !push.control("push").off && push.control("pr").off);
  assert.deepEqual(app.runs, []);
});

test("Esc and Cancel close the review without confirming, even with a valid message", () => {
  for (const cancel of [true, false]) {
    const { control, inputs, render, select } = dialog();
    select("push");
    inputs()[0].edit("fix: search", cx);
    render().keyDown({ key: "enter", is_held: true }, cx);
    if (cancel) control("cancel").click();
    else render().keyDown({ key: "escape" }, cx);
    assert.deepEqual(app.closed, ["review"]);
    assert.deepEqual(app.runs, []);
    assert.deepEqual(app.shared, {});
  }
});

test("an expired review explains why it cannot run", () => {
  const { render, control, select, inputs } = dialog({ expires: Date.now() - 1 });
  select("push");
  inputs()[0].edit("fix: search", cx);
  assert.match(text(render()), /expired/i);
  assert.ok(control("confirm").off);
  control("confirm").click();
  assert.deepEqual(app.runs, []);
});

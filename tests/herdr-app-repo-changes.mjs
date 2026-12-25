#!/usr/bin/env node
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// The panel is Herdr's own, so test only what the clone changes: its folder.
const app = globalThis.changesApp = {};
const host = `
  const app = globalThis.changesApp;
  export class View {}
  export const div = () => {}, h_flex = div, v_flex = div, Input = {}, Scrollbar = {}, v_virtual_list = div;
  export const InputState = { new: () => {
    let value = "";
    return { on(event, fn) { this[event] = fn; }, value: () => value, set_value(text) { value = text; } };
  } };
  export const theme = () => ({}), props = () => ({ bare: true }), settings = () => ({}), window = () => ({ active: true });
  export const spaces = () => app.spaces, panes = () => app.panes, focused = () => app.focused;
  export const exec = (...args) => app.exec(...args), readTextFile = async () => "";
  export const watchFolder = () => Object.assign(new Promise(() => {}), { cancel() {} });
`;
registerHooks({
  resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name)
    ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx),
});
const { default: Changes } = await import("../herdr-app/mods/repo-changes/main.js");

const cx = {
  notify() {}, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 5))), timer: { every() {} }, focus_handle: () => ({}),
  spawn(fn) {
    let done = false;
    Promise.resolve(fn(cx)).finally(() => { done = true; });
    return { is_done: () => done };
  },
};
Object.assign(app, {
  commands: [],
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
console.log("herdr-app repo-changes: passed");

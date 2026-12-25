#!/usr/bin/env node
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// Draw the + menu through a fake Herdr, and use its rows and keys.
const app = globalThis.menuApp = {};
const host = `
  const app = globalThis.menuApp;
  export class View {}
  export const div = () => {
    const row = [], self = new Proxy(row, {
      get: (_, key) => key in row || typeof key === "symbol" || key[0] === "$" ? row[key] : (arg, fn) => {
        if (key === "child") row.push(arg);
        else if (key === "children") row.push(...arg);
        else if (key === "when") { if (arg) fn(self); }
        else row["$" + key] = arg;
        return self;
      },
    });
    return self;
  };
  const picture = (kind) => (path) => { const el = div(); el[kind](path); return el; };
  export const svg = picture("svg"), image = picture("image");
  export const h_flex = div, v_flex = div;
  export const theme = () => ({ foreground: "#f", dim: "#d" }), props = () => ({ overlay: "o1" }), window = () => ({ platform: "macos" });
  export const spaces = () => [{ id: "s1", active: true, machine: app.machine }], panes = () => [{ focused: true, cwd: "/repo" }];
  export const knownAgents = (options) => { app.asked = options; return app.agents; };
  export const run = (...args) => { app.log.push(args); }, closeOverlay = (id) => { app.log.push(["close", id]); };
  export const openOverlay = (spec) => { app.log.push(["overlay", spec.props.action]); };
  export const keys = () => [{ section: "global", action: "tab.new", keys: "cmd-t" }];
  export const shared = (key) => app.shared[key], setShared = (key, value) => { app.shared[key] = value; };
`;
registerHooks({
  resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name)
    ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx),
});
const { default: NewMenu } = await import("../herdr-app/mods/repo-menu/main.js");

const turn = () => new Promise((resolve) => setImmediate(resolve));
const agent = (n, installed = true) => ({ key: `agent${n}`, name: `Agent ${n}`, icon: "icons/agent.svg", tint: true, run: [`agent${n}`], installed });
const all = (el) => [el, ...el.filter(Array.isArray).flatMap(all)];
const rows = (menu) => all(menu).filter((el) => el.$on_click);
const words = (el) => el.flat(Infinity).filter((v) => typeof v === "string" && v).join(" ");
const none = { control: false, platform: false, alt: false };
async function start(agents, shared = {}) {
  Object.assign(app, { log: [], shared, machine: null, agents });
  const view = new NewMenu(), cx = { focus_handle: () => ({ focus() {} }), notify() {}, spawn: (fn) => fn(cx) };
  view.init(null, cx);
  const first = view.render();
  await turn();
  return { first, menu: view.render() };
}

// "Open file…" comes after Terminal, and the other rows are the shipped ones.
const { menu } = await start([agent(1), agent(2), agent(3, false)]);
assert.deepEqual(rows(menu).map((el) => el.$id), ["terminal", "open-file", "agent1", "agent2", "agent3", "space", "worktree", "worktree-open"]);
assert.deepEqual(rows(menu).map(words), ["Terminal ⌘T", "Open file…", "Agent 1 1", "Agent 2 2", "Agent 3 not installed", "+ New space", "New worktree…", "Open worktree…"]);
const [terminal, open, , , , space, worktree, worktreeOpen] = rows(menu);
for (const key of ["$h", "$px", "$gap", "$rounded", "$text_color"]) assert.equal(open[key], terminal[key]);
assert.deepEqual([open[0].$svg, open[0].$size], ["mods/files/file.svg", 14]);

// The menu closes first: its own tasks stop then, so the tab row opens the file.
open.$on_click();
assert.deepEqual(app.log.splice(0), [["close", "o1"], ["repo-tabs.open-file"]]);
for (const row of [terminal, space, worktree, worktreeOpen]) row.$on_click();
assert.deepEqual(app.log.splice(0), [
  ["close", "o1"], ["tab.new", { space: "s1" }], ["close", "o1"], ["space.new"], ["close", "o1"], ["overlay", "new"], ["close", "o1"], ["overlay", "open"],
]);

// Keys 1 to 9 start the installed agents.
menu.$on_key_down({ key: "2", modifiers: none });
assert.deepEqual(app.log.splice(0), [["close", "o1"], ["tab.new", { space: "s1", argv: ["agent2"] }]]);
menu.$on_key_down({ key: "3", modifiers: none });
menu.$on_key_down({ key: "1", modifiers: { ...none, platform: true } });
assert.deepEqual(app.log, []);
const many = await start(Array.from({ length: 12 }, (_, i) => agent(i + 1)));
for (let n = 1; n <= 9; n++) many.menu.$on_key_down({ key: String(n), modifiers: none });
assert.deepEqual(app.log.filter(([name]) => name === "tab.new").map(([, args]) => args.argv[0]), [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `agent${n}`));

// The height has one row of 31 px more than the shipped 167 and 491.
assert.equal(menu.$h, 198 + 3 * 31);
assert.equal((await start([])).menu.$h, 198 + 31);
assert.equal(many.menu.$h, 522);

// The list that new-menu saved shows at once, and the new one replaces it for this machine.
const saved = await start([agent(2)], { "new-menu.agents": { "": [agent(1)], vps: [agent(9)] } });
assert.ok(rows(saved.first).some((el) => el.$id === "agent1"));
assert.ok(rows(saved.menu).some((el) => el.$id === "agent2"));
assert.deepEqual(app.shared["new-menu.agents"], { "": [agent(2)], vps: [agent(9)] });
const failed = await start(Promise.reject(Error("offline")));
assert.match(words(failed.menu), /Could not check installed agents/);
assert.equal(failed.menu.$h, 198 + 31);

console.log("repo-menu tests passed");

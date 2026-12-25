#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";

// Draw the tab row and its popup through a fake Herdr, and send its commands.
const app = globalThis.tabsApp = {};
globalThis.localStorage = { getItem: (key) => app.storage[key] ?? null, setItem(key, value) { app.storage[key] = value; } };
globalThis.window = { paint_path: (...args) => globalThis.tabsApp.div(...args) };
const host = `
  const app = globalThis.tabsApp;
  const chain = new Proxy({}, { get: (_, key) => key === "build" ? () => "path" : () => chain });
  export class View {}
  // An element is an array of its children that remembers the argument of each other call.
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
  app.div = div;
  const picture = (kind) => (path) => { const el = div(); el[kind](path); return el; };
  export const svg = picture("svg"), image = picture("image");
  export const h_flex = div, v_flex = div, Button = { new: (id) => div().id(id) };
  export const PathBuilder = { fill: () => chain }, Background = { linear_gradient: () => "fade" };
  export const ScrollHandle = { new: () => ({ offset: () => ({ x: app.scrolled }), viewport_size: () => ({ width: app.view }), scroll_to_item() {} }) };
  export const spaces = () => app.spaces, panes = () => app.panes, checking = () => false, props = () => app.props;
  export const run = (...args) => { app.log.push(args); };
  export const openOverlay = (spec) => { app.log.push(["overlay", spec]); }, closeOverlay = (id) => { app.log.push(["close", id]); };
  export const theme = () => ({ foreground: "#f", muted: "#m", working: "#w", blocked: "#b", done: "#d", background: "#0", chrome: "#c" });
  export const window = () => ({ platform: "macos", titlebar: "system", buttons: false });
  export const shared = (key) => app.shared[key], setShared = (key, value) => { app.shared[key] = value; };
  export const layout = () => app.layout, layoutOptions = () => ({}), settings = () => ({ zoom: 1, dark: app.dark });
  export const notify = (note) => { app.notices.push(note); }, home = () => "/home/me";
  export const nextCommand = () => new Promise((resolve) => { app.listeners++; app.send = resolve; });
  export const pickFiles = (options) => { app.picks.push(options); return new Promise((resolve, reject) => Object.assign(app, { pick: resolve, fail: reject })); };
  export const exec = async (_command, [path], options) => { app.execs.push([path, options]); return { code: app.missing ? 1 : 0, stdout: path + "\\n", stderr: "" }; };
`;
registerHooks({
  resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name)
    ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx),
});
const { default: Tabs } = await import("../herdr-app/mods/repo-tabs/main.js");
const { DIRTY, fileKey } = await import("../herdr-app/mods/repo-editor/open.js");
const { fileIcon } = await import("../herdr-app/mods/repo-files/icons.js");

const turn = () => new Promise((resolve) => setImmediate(resolve));
const cx = {
  notify() { app.redraws++; }, stop_propagation() {}, sleep: () => new Promise(() => {}), focus_handle: () => ({ focus() {} }),
  spawn(fn) { fn(cx)?.catch((e) => { app.crash = e; }); },
  timer: { after(_ms, fn) { app.timers.push(fn); return { cancel() {} }; } },
};
const TS = "/repo/main.ts", MD = "/repo/README.md";
const claude = { key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: false, agent: true };
const zsh = { key: "shell", name: "zsh", icon: "icons/shell.svg", tint: true, agent: false };
const tab = (id, name, extra = {}) => ({ id, name, named: true, active: false, status: null, zoomed: false, ...extra });
const file = (id, path, on = null) => ({ pane: `p-${path}`, tab: id, mod: "repo-editor", name: fileKey(path, on), title: "repo-editor", terminal: null, program_background: null });
const terminal = (id, program, extra = {}) => ({ pane: `p-${id}`, tab: id, terminal: `t-${id}`, program, title: "", name: null, program_background: null, ...extra });

let cases = 0;
async function test(name, fn) {
  const tabs = [
    tab("a", "main.ts", { active: true }), tab("b", "1", { named: false }), tab("c", "README.md"), tab("d", "Claude Code", { named: false, status: "working" }),
  ];
  Object.assign(app, {
    storage: {}, shared: {}, log: [], notices: [], listeners: 0, picks: [], execs: [], timers: [], redraws: 0, crash: null,
    props: null, dark: true, missing: false, scrolled: 0, view: 0, layout: { id: "root", children: [] }, send: null, tabs,
    spaces: [{ id: "s1", active: true, tabs }, { id: "s2", active: false, tabs: [] }],
    panes: [file("a", TS), terminal("b", zsh), file("c", MD), terminal("d", claude)],
  });
  await fn();
  await turn();
  if (app.crash) throw app.crash;
  cases++;
  if (process.env.VERBOSE) console.log(`ok ${name}`);
}

const all = (el) => [el, ...el.filter(Array.isArray).flatMap(all)];
const find = (el, id) => all(el).find((e) => e.$id === id);
const words = (el) => el.flat(Infinity).filter((v) => typeof v === "string").join(" ");
const pictures = (el) => all(el).map((e) => e.$svg ?? e.$image).filter(Boolean);
const icon = (el) => all(el).find((e) => e.$svg ?? e.$image);
const close = (el) => find(el, "close-a");
const dots = (el) => all(el).filter((e) => e.$bg && e.$rounded && e.$size === 8).map((e) => e.$bg);
const CLOSE = "mods/pane/close.svg";
/** Starts the bar, or the popup of hidden tabs. */
function start(props = null) {
  app.props = props;
  const view = new Tabs();
  view.init(props, cx);
  const draw = () => view.render(cx);
  return { view, draw, tab: (id) => find(draw(), `tab-${id}`) };
}
const send = async (command) => { app.send(command); await turn(); };
/** Starts the bar with no file open yet. */
const startEmpty = () => { app.panes = []; start(); };
const opened = () => app.log.filter(([name]) => name === "tab.new").map(([, args]) => args);

await test("files and terminals share the row, in the order of their tabs", () => {
  const ui = start(), row = find(ui.draw(), "tab-scroll");
  assert.deepEqual(row.map((slot) => slot.$id), ["tab-slot-a", "tab-slot-b", "tab-slot-c", "tab-slot-d"]);
  assert.deepEqual(["a", "b", "c", "d"].map((id) => words(ui.tab(id))), ["main.ts", "zsh", "README.md", "Claude Code"]);
});

await test("a file has its icon and color, and programs keep theirs", () => {
  const ui = start();
  for (app.dark of [true, false]) {
    for (const [id, name] of [["a", "main.ts"], ["c", "README.md"]]) {
      const { $svg, $text_color } = icon(ui.tab(id));
      assert.deepEqual({ path: $svg, color: $text_color }, fileIcon(name, app.dark));
    }
  }
  assert.notDeepEqual(fileIcon("main.ts", true), fileIcon("main.ts", false));
  assert.deepEqual([icon(ui.tab("b")).$svg, icon(ui.tab("b")).$text_color], ["icons/shell.svg", "#m"]);
  assert.deepEqual(pictures(ui.tab("d")), ["icons/claude.svg", "mods/workspace-chrome/spinner.svg"]);
});

await test("names come from the person, then the file, and icons from the file", () => {
  const ui = start();
  app.tabs[0].name = "My notes.md";
  assert.equal(words(ui.tab("a")), "My notes.md");
  assert.equal(icon(ui.tab("a")).$svg, fileIcon("main.ts", true).path);
  Object.assign(app.tabs[0], { name: "1", named: false });
  assert.equal(words(ui.tab("a")), "main.ts");
  // A new pane has no name yet, but its tab has the file's name.
  Object.assign(app.tabs[0], { name: "main.ts", named: true });
  app.panes[0].name = null;
  assert.equal(icon(ui.tab("a")).$svg, fileIcon("main.ts", true).path);
  app.panes[0] = file("a", "/srv/x.py", "vps");
  assert.equal(icon(ui.tab("a")).$svg, fileIcon("x.py", true).path);
});

await test("files with the same name show the folder that tells them apart", () => {
  const place = (path, on) => ({ ...file("", path, on), tab: undefined });
  const show = (...files) => {
    app.tabs.splice(0, 9, ...files.map(([path], i) => tab(`f${i}`, path.split("/").at(-1), { active: !i })));
    app.panes = files.map(([path, on], i) => ({ ...place(path, on), tab: `f${i}` }));
    const ui = start();
    return files.map((_, i) => words(ui.tab(`f${i}`)));
  };
  assert.deepEqual(show(["/r/a/index.js"], ["/r/b/index.js"], ["/r/b/x.js"]), ["index.js a", "index.js b", "x.js"]);
  assert.deepEqual(show(["/r/a/src/index.js"], ["/r/b/src/index.js"]), ["index.js a/src", "index.js b/src"]);
  const [here, there] = show(["/r/a/index.js"], ["/r/a/index.js", "vps"]);
  assert.notEqual(here, there);
  assert.match(there, /vps:/);
  assert.equal(words(find(start({ hidden: ["f1"], overlay: "o1" }).draw(), "hidden-tab-f1")), there, "also in the list of hidden tabs");
  app.tabs[0].name = "mine";
  assert.deepEqual([words(start().tab("f0")), words(start().tab("f1"))], ["mine", "index.js"], "a tab with the person's name needs no folder");
});

await test("the panel buttons follow the toolbar's gaps in Workbench, and keep the window's edge elsewhere", () => {
  const right = (props, width) => {
    const ui = start(props);
    ui.view.rowWidth = width;
    return ui.draw().$pr;
  };
  assert.deepEqual([right({ workbench: true }, 900), right({ workbench: true }, 100)], [0, 0]);
  assert.deepEqual([right(null, 900), right(null, 100)], [12, 4]);
  const path = icon(find(start({ workbench: true }).draw(), "panel-changes")).$svg;
  assert.match(readFileSync(new URL(`../herdr-app/${path}`, import.meta.url), "utf8"), /stroke-width="2"/);
});

await test("a file's tab tells its full path", () => {
  const ui = start();
  assert.match(String(ui.tab("a").$tooltip), /\/repo\/main\.ts/);
  assert.equal(ui.tab("b").$tooltip, undefined);
});

await test("another mod's tab stays as shipped", () => {
  app.panes[0].mod = "other";
  Object.assign(app.tabs[0], { named: false });
  app.shared[DIRTY] = { [fileKey(TS)]: true };
  const el = start().tab("a");
  assert.equal(words(el), "Terminal");
  assert.deepEqual(pictures(el), [CLOSE]);
});

await test("on the active tab the unsaved dot gives way to the × under the pointer", () => {
  const ui = start();
  assert.deepEqual(pictures(close(ui.tab("a"))), [CLOSE]);
  assert.equal(close(ui.tab("a")).$accessibility_label, "Close tab");
  app.shared[DIRTY] = { [fileKey(TS)]: true };
  assert.deepEqual(pictures(close(ui.tab("a"))), []);
  assert.deepEqual(dots(ui.tab("a")), ["#f"], "one dot, in the tab's ink");
  assert.equal(close(ui.tab("a")).$accessibility_label, "Close tab, unsaved edits");
  const before = app.redraws;
  close(ui.tab("a")).$on_hover(true, cx);
  assert.equal(app.redraws, before + 1);
  assert.deepEqual(pictures(close(ui.tab("a"))), [CLOSE]);
  assert.deepEqual(dots(ui.tab("a")), []);
  close(ui.tab("a")).$on_hover(false, cx);
  assert.deepEqual(dots(ui.tab("a")), ["#f"]);
  close(ui.tab("a")).$on_click({}, cx);
  assert.deepEqual(app.log.at(-1), ["tab.close", { id: "a" }]);
});

await test("a tab that hid under the pointer comes back with its dot", () => {
  app.shared[DIRTY] = { [fileKey(TS)]: true };
  const ui = start();
  close(ui.tab("a")).$on_hover(true, cx);
  const show = (id) => { for (const t of app.tabs) t.active = t.id === id; ui.draw(); };
  show("b");
  show("a");
  assert.deepEqual(dots(ui.tab("a")), ["#f"]);
});

await test("other tabs have a muted dot at the right", () => {
  app.shared[DIRTY] = { [fileKey(MD)]: true };
  const ui = start(), el = ui.tab("c"), mark = el.at(-1);
  assert.deepEqual([mark.$id, mark.$bg, mark.$accessibility_label, mark.$tooltip], ["unsaved-c", "#m", "Unsaved edits", "Unsaved edits"]);
  assert.deepEqual(["a", "b", "d"].flatMap((id) => dots(ui.tab(id))), []);
});

await test("a narrow active tab has no × but keeps its dot", () => {
  app.shared[DIRTY] = { [fileKey(TS)]: true };
  const ui = start();
  ui.view.rowWidth = 150;
  assert.equal(close(ui.tab("a")), undefined);
  assert.equal(ui.tab("a").at(-1).$id, "unsaved-a");
});

await test("a split keeps the shipped lead, and its sheet color inks the dot", () => {
  app.panes.push(terminal("a", zsh, { zoomed: true, program_background: "#ffffff" }));
  app.shared[DIRTY] = { [fileKey(TS)]: true };
  const ui = start();
  assert.equal(icon(ui.tab("a")).$svg, fileIcon("main.ts", true).path, "the first pane leads");
  assert.deepEqual(dots(ui.tab("a")), ["#000000"]);
  app.panes.push(terminal("a", claude));
  assert.equal(icon(ui.tab("a")).$image, "icons/claude.svg", "an agent leads");
  assert.equal(dots(ui.tab("a")).length, 1, "the file beside it still has unsaved edits");
});

await test("the count of hidden tabs opens this mod's list, with icons and dots", () => {
  app.shared[DIRTY] = { [fileKey(MD)]: true };
  const ui = start();
  app.view = 200;
  ui.draw();
  for (const { id } of app.tabs) find(ui.draw(), `tab-slot-${id}`).$on_size_change({ width: 100 }, cx);
  for (const fn of app.timers.splice(0)) fn(cx);
  find(ui.draw(), "more-right").$on_click();
  const spec = { mod: "repo-tabs", kind: "popup", width: 220, height: 72, props: { hidden: ["c", "d"] } };
  assert.deepEqual(app.log.at(-1), ["overlay", spec]);

  app.listeners = 0;
  const list = start({ ...spec.props, overlay: "o1" });
  assert.equal(app.listeners, 0, "the bar alone takes the commands");
  const rows = list.draw(), row = find(rows, "hidden-tab-c");
  assert.deepEqual(rows.map((el) => el.$id), ["hidden-tab-c", "hidden-tab-d"]);
  assert.deepEqual([icon(row).$svg, icon(row).$text_color], Object.values(fileIcon("README.md", true)));
  assert.equal(row.at(-1).$accessibility_label, "Unsaved edits");
  assert.deepEqual(pictures(rows[1]), ["icons/claude.svg", "mods/workspace-chrome/spinner.svg"]);
  row.$on_click();
  assert.deepEqual(app.log.slice(-2), [["close", "o1"], ["tab.select", { id: "c" }]]);
});

await test("+ opens the menu with room for one more row", () => {
  find(start().draw(), "tab-new").$on_click();
  assert.deepEqual(app.log.at(-1), ["overlay", { mod: "repo-menu", kind: "popup", width: 250, height: 543 }]);
});

await test("open-file opens the picked file in the space of the command", async () => {
  startEmpty();
  await send("open-file");
  assert.deepEqual(app.picks, [{ prompt: "Open", multiple: false }]);
  app.spaces[0].active = false;
  app.spaces[1].active = true;
  app.pick([TS]);
  await turn();
  assert.deepEqual(app.execs, [[TS, { on: null }]]);
  assert.deepEqual(opened(), [{ mod: "repo-editor", props: { path: TS }, name: "main.ts", space: "s1" }]);
});

await test("a second open-file is ignored while the picker is open, and reopen-file still works", async () => {
  startEmpty();
  await send("open-file");
  await send("open-file");
  assert.equal(app.picks.length, 1);
  await send(`reopen-file:${JSON.stringify(MD)}`);
  assert.deepEqual(app.execs, [[MD, { on: null }]]);
  assert.deepEqual(opened(), [{ mod: "repo-editor", props: { path: MD }, name: "README.md", space: "s1" }]);
});

await test("each notice opens its own file, also one with odd characters", async () => {
  startEmpty();
  const odd = "/repo/a:b \"c\"\n.md";
  for (const path of [odd, TS]) await send(`reopen-file:${JSON.stringify(path)}`);
  assert.deepEqual(app.execs.map(([path]) => path), [odd, TS]);
});

await test("the palette has the command", async () => {
  const { palette } = JSON.parse(readFileSync(new URL("../herdr-app/mods/repo-tabs/mod.json", import.meta.url), "utf8"));
  assert.deepEqual(palette.map((entry) => [entry.title, entry.command]), [["Open file…", "repo-tabs.open-file"]]);
  startEmpty();
  await send(palette[0].command.replace("repo-tabs.", ""));
  assert.equal(app.picks.length, 1);
});

await test("a canceled picker opens nothing, and the next one works", async () => {
  startEmpty();
  await send("open-file");
  app.pick(null);
  await turn();
  assert.deepEqual([app.execs, app.notices], [[], []]);
  await send("open-file");
  assert.equal(app.picks.length, 2);
});

await test("errors are shown and the commands keep working", async () => {
  startEmpty();
  await send("open-file");
  app.fail(Error("No picker"));
  await turn();
  assert.deepEqual(app.notices, [{ level: "error", title: "Cannot open a file", body: "No picker" }]);
  app.missing = true;
  await send("open-file");
  app.pick([TS]);
  await turn();
  assert.equal(app.notices[1].title, "Cannot open main.ts");
  await send("reopen-file");
  await send("open-file");
  assert.equal(app.picks.length, 3);
  assert.deepEqual(opened(), []);
});

console.log(`herdr-app repo-tabs: ${cases} cases passed`);

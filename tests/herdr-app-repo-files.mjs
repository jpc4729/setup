#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

// Draw the panel over real folders and repositories, through a fake Herdr.
const temp = realpathSync(mkdtempSync(join(tmpdir(), "repo-files-")));
process.on("exit", () => rmSync(temp, { recursive: true, force: true }));
Object.assign(process.env, { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", GIT_CEILING_DIRECTORIES: temp });

const app = globalThis.filesApp = {};
const host = `
  const app = globalThis.filesApp;
  export class View {}
  const element = (tag, src) => {
    const node = { tag, src, kids: [] };
    const self = new Proxy(node, {
      get: (_, key) => key in node || /^\\$|^then$|^hoverBg$/.test(String(key)) ? node[key] : (arg, fn) => {
        if (key === "child") node.kids.push(arg);
        else if (key === "children") node.kids.push(...arg);
        else if (key === "when") { if (arg) fn(self); }
        else if (key === "hover") arg({ bg: (color) => { node.hoverBg = color; } });
        else if (key === "on_mouse_down") (node.$on_mouse_down ??= {})[arg] = fn;
        else node["$" + key] = arg ?? true;
        return self;
      },
    });
    return self;
  };
  export const div = () => element("div"), svg = (src) => element("svg", src), h_flex = div, v_flex = div, Popup = {};
  // As in Herdr, a row of a virtual list cannot have a handler.
  export const Scrollbar = { vertical: div }, v_virtual_list = (id, count, height, key, render) => {
    const { start, end } = app.screen ?? { start: 0, end: count }, rows = render({ start, end }), keys = Array.from({ length: count }, (_, i) => key(i));
    const all = (node) => [node, ...(node.kids ?? []).filter((kid) => kid?.kids).flatMap(all)];
    if (new Set(keys).size !== count || rows.length !== end - start || rows.flatMap(all).some((el) => Object.keys(el).some((name) => name.startsWith("$on_")))) throw Error("bad list");
    return div().id(id).children(rows);
  };
  export const VirtualListScrollHandle = { new: () => ({ viewport_size: () => ({ width: 200, height: 72 }), scroll_to_item(at) { app.revealed = at; } }) };
  export const theme = () => ({ accent: "#ring" }), props = () => ({ bare: true }), settings = () => ({ dark: app.dark });
  export const window = () => ({ active: app.active });
  export const nextCommand = () => new Promise((resolve) => { app.send = resolve; });
  export const home = () => "/home/me", checking = () => false;
  export const spaces = () => app.spaces, panes = () => app.panes, focused = () => app.focused;
  export const exec = (...args) => app.exec(...args);
  export const watchFolder = () => { const watch = new Promise((resolve) => { app.change = resolve; }); watch.cancel = () => {}; return watch; };
  export const layout = () => { app.reads++; return app.layout; };
  export const run = (...args) => { app.commands.push(args); };
  export const notify = (note) => { app.notices.push(note); };
  export const shared = (key) => app.shared[key], setShared = (key, value) => { app.shared[key] = value; };
`;
registerHooks({
  resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name)
    ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx),
});
const mods = "../herdr-app/mods";
const { default: RepoFiles } = await import(`${mods}/repo-files/main.js`);
const { compareEntries, gitLetter, sortKey, treeState } = await import(`${mods}/repo-files/tree.js`);
const { fileKey } = await import(`${mods}/repo-editor/open.js`);
const { activeTerminal, location } = await import(`${mods}/repo-files/last-terminal.js`);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const cx = {
  notify() { app.redraws++; }, sleep: (ms) => sleep(Math.min(ms, 5)), timer: { every() {}, after: (_ms, fn) => setTimeout(() => fn(cx)) },
  stop_propagation() { app.stopped++; },
  focus_handle() { const handle = { focus() { app.keys = handle; }, is_focused: () => app.keys === handle, release() {} }; return handle; },
  spawn(fn) {
    let done = false;
    app.tasks++;
    Promise.resolve(fn(cx)).catch((e) => { app.crash = e; }).finally(() => { done = true; app.tasks--; });
    return { is_done: () => done };
  },
};
const shell = (command, args, { cwd } = {}) => new Promise((resolve, reject) => {
  execFile(command, args, { cwd, maxBuffer: 8 << 20 }, (error, stdout, stderr) => {
    if (error && typeof error.code !== "number") reject(error);
    else resolve({ code: error?.code ?? 0, stdout, stderr });
  });
});
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, stdio: ["ignore", "pipe", "ignore"] });
function write(root, ...paths) {
  for (const path of paths) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), `${path}\n`);
  }
}
let repos = 0;
function repository(...paths) {
  const root = join(temp, `repo${++repos}`);
  write(root, ...paths);
  git(root, "init", "-q", "-b", "main");
  git(root, "add", "-A");
  git(root, "commit", "-q", "--allow-empty", "-m", "first");
  return root;
}

const FILE_TAB = { pane: "e1", terminal: null, mod: "repo-editor", tab: "t2", cwd: null, focused: true };
/** One space with a terminal in `cwd`, which has the focus. */
function reset(cwd, machine = null) {
  Object.assign(app, {
    dark: true, active: true, layout: null, reads: 0, stopped: 0, screen: null, tasks: 0, crash: null, redraws: 0, keys: null, commands: [], notices: [], shared: {}, calls: [], exec: (command, args, options) => {
      app.calls.push([command, args, options]);
      return shell(command, args, options);
    },
    spaces: [{ id: "s1", active: true, machine, folder: "/space-folder", tabs: [{ id: "t1", active: true }, { id: "t2", active: false }] }],
    panes: [{ pane: "p1", terminal: "a1", tab: "t1", cwd, focused: true }],
  });
  focus(app.panes[0]);
}
function focus(pane) {
  for (const p of app.panes) p.focused = p === pane;
  for (const tab of app.spaces[0].tabs) tab.active = tab.id === pane.tab;
  app.focused = { space: "s1", tab: pane.tab, pane: pane.pane, terminal: pane.terminal, cwd: pane.cwd };
}
function focusFile(path, on = null) {
  app.panes = app.panes.filter((p) => p.pane !== "e1").concat({ ...FILE_TAB, name: path && fileKey(path, on) });
  focus(app.panes.at(-1));
}

async function settle() {
  for (let i = 0; i < 1000 && app.loads(); i++) await sleep(5);
  assert.ok(!app.loads(), "the panel still loads");
  if (app.crash) throw app.crash;
}
function open() {
  const view = new RepoFiles();
  view.init({}, cx);
  app.loads = () => view.loading || view.pending.size > 0;
  const find = (node, id) => node.$id === id ? node : (node.kids ?? []).map((kid) => find(kid, id)).find(Boolean);
  const ui = {
    view,
    draw: () => view.render(cx),
    list: () => find(ui.draw(), "files-rows"),
    boxes: () => ui.list()?.kids ?? [],
    rows: () => ui.boxes().map((box) => box.kids[0]),
    tree: () => find(ui.draw(), "files-tree"),
    row: (path) => ui.rows().find((row) => row.$id === `file-${path}`),
    names: () => ui.rows().map((row) => row.$id.slice(5)),
    // The name's color, then the letter or a dot, and "gone" for a struck row.
    look(path) {
      const [, name, mark] = ui.row(path).kids;
      return [name.$text_color, mark ? mark.kids[0] ?? "dot" : "", ...(name.$line_through ? ["gone"] : [])].join(" ").trim();
    },
    text: () => JSON.stringify(ui.draw()),
    async click(path) { ui.draw(); await settle(); ui.list().$on_item_click(path, cx); await settle(); },
    async refresh() {
      await settle();
      view.context.dirtyAt = Date.now() + 1;
      view.context.watchAt = 0;
      await sleep(5);
      view.refresh(cx);
      await settle();
    },
  };
  return ui;
}
async function start(cwd, machine) {
  reset(cwd, machine);
  const ui = open();
  await settle();
  return ui;
}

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
/** A panel on /w, whose commands take the ms in `app.took`. `nested`: /w holds the repositories one and two. */
async function startOnClock(pass, nested) {
  globalThis[Symbol.for("herdr.repoStatus.v2")].clear();
  reset("/w");
  app.took = { list: 100, status: 100 };
  app.exec = async (command, args, { cwd }) => {
    const kind = args.includes("status") ? "status" : args.includes("rev-parse") ? "root" : args[1].includes("check-ignore") ? "ignored" : "list";
    app.calls.push([kind, cwd]);
    if (app.took[kind]) await app.wait(app.took[kind]);
    const stdout = { status: "", ignored: "", root: `${cwd}\n`, list: `${args[3]}\n\0${nested && args[3] === "/w" ? "d\0dir\0r\0one\0r\0two\0" : "f\0a\0"}` }[kind];
    return { code: kind === "root" && nested ? 128 : 0, stdout, stderr: "" };
  };
  const ui = open();
  await pass(5000);
  assert.deepEqual([ui.view.loading, ui.view.error], [false, null]);
  return { ui, runs: refreshes(ui.view) };
}

const TEXT = "#bfbfbf", MODIFIED = "#e5ba7d", ADDED = "#73c991", DELETED = "#f48771";
let cases = 0;
async function test(name, fn) {
  for (const memory of ["herdr.repoStatus.v2", "repo-files.terminals"]) globalThis[Symbol.for(memory)].clear();
  try { await fn(); } catch (e) { e.message = `${name}: ${e.message}`; throw e; }
  cases++;
}

await test("status letters", () => {
  const letters = { "!": ["DD", "AU", "UD", "UA", "DU", "AA", "UU"], U: ["??"], A: ["A ", " A"], D: ["D ", " D", "MD", "AD"], M: ["M ", " M", "MM", " T", "AM", "AT"] };
  for (const [letter, codes] of Object.entries(letters)) for (const xy of codes) assert.equal(gitLetter(xy), letter, xy);
});

await test("sort order", () => {
  const sort = (...names) => names.map((name) => ({ name: name.replace("/", ""), dir: name.endsWith("/"), key: sortKey(name.replace("/", "")) })).sort(compareEntries).map((e) => e.name);
  assert.deepEqual(sort("b", "a10", "a2", "B1", "A1", "z/", ".x", "Y2/", "y10/"), ["Y2", "y10", "z", ".x", "A1", "a2", "a10", "b", "B1"]);
  assert.deepEqual(sort("a1b", "a01a", "a001"), ["a001", "a01a", "a1b"]);
});

await test("a folder takes the highest state below it, in any order", () => {
  const letter = (...entries) => treeState([{ root: "/r", status: entries.map((e) => `${e}\0`).join("") }], "/r").letters.get("/r/d");
  assert.equal(letter(" D d/a", "?? d/b"), "U");
  assert.equal(letter("A  d/a", " D d/b"), "A");
  assert.equal(letter("A  d/a", " M d/x/b", "?? d/c"), "M");
  assert.equal(letter("UU d/x/y/a", " M d/b"), "!");
  assert.equal(letter(" D d/a"), undefined, "as in VS Code, a deleted file does not color its folder");
  // A long folder's list is cut, so the state alone must know that "a" is still there.
  const { gone } = treeState([{ root: "/r", status: "D  d/a\0D  d/b\0?? d/a\0" }], "/r");
  assert.deepEqual([...gone.get("/r/d").keys()], ["b"]);
});

await test("the panel can take the keyboard", async () => {
  assert.equal(JSON.parse(readFileSync(new URL(`${mods}/repo-files/mod.json`, import.meta.url), "utf8")).focusable, true);
  const root = repository("d/a", "d/e/b", "z"), ui = await start(root);
  const ringed = () => ui.rows().filter((row) => row.$border_color === "#ring").map((row) => row.$id.slice(5));
  const press = async (keystroke) => {
    ui.tree().$on_key_down({ keystroke }, cx);
    await settle();
    assert.deepEqual(ui.rows().filter((row) => row.$aria_active_descendant).map((row) => row.$id.slice(5)), ringed());
    assert.equal(app.revealed, ui.names().indexOf(ringed()[0]), "the row is in view");
    return ringed()[0];
  };
  assert.equal(ui.tree().$tab_index, 0);
  assert.equal(ui.list().$track_scroll, ui.view.scroll);
  assert.deepEqual(ringed(), []);
  app.send("focus");
  await sleep(5);
  assert.deepEqual(ringed(), ["d"], "the first row");
  assert.equal(await press("right"), "d");
  assert.deepEqual(ui.names(), ["d", "d/e", "d/a", "z"], "→ unfolds");
  assert.equal(await press("right"), "d/e", "then goes in");
  assert.equal(await press("left"), "d", "← goes to the folder above");
  assert.equal(await press("left"), "d");
  assert.deepEqual(ui.names(), ["d", "z"], "then folds it");
  assert.equal(await press("left"), "d", "nothing is above");
  assert.equal(await press("enter"), "d");
  await press("down");
  await press("right");
  const moves = [];
  for (const key of ["down", "down", "right", "up", "end", "down", "home", "up", "pagedown", "pagedown", "pagedown", "pageup", "down", "pagedown", "home", "down", "pageup"]) moves.push(await press(key));
  assert.deepEqual(moves, ["d/e/b", "d/a", "d/a", "d/e/b", "z", "z", "d", "d", "d/e/b", "z", "z", "d/e/b", "d/a", "z", "d", "d/e", "d"]);
  app.stopped = 0;
  await press("end");
  assert.equal(app.stopped, 1, "the list does not scroll too");
  await press("cmd-t");
  assert.equal(app.stopped, 1, "Herdr gets the other keys");
  ui.tree().$on_key_down({ keystroke: "enter", is_held: true }, cx);
  await sleep(20);
  assert.deepEqual(app.commands, []);
  await press("enter");
  for (let i = 0; i < 100 && !app.commands.length; i++) await sleep(5);
  assert.equal(app.commands[0][1].props.path, `${root}/z`);
  // The ring goes when the keyboard leaves, and at a click, which gives the keyboard back.
  app.keys = null;
  await sleep(5);
  assert.deepEqual(ringed(), []);
  ui.tree().$on_key_up({ keystroke: "tab" }, cx);
  ui.view.focus.focus();
  assert.deepEqual(ringed(), ["z"], "Tab returns to the row");
  app.commands = [];
  for (const button of ["left", "right"]) {
    app.commands = [];
    Object.assign(ui.view, { keyboard: true }).focus.focus();
    ui.tree().$on_mouse_down[button]({}, cx);
    assert.deepEqual(ringed(), []);
    await sleep(5);
    assert.deepEqual(app.commands, [["pane.focus", { pane: "p1" }]], button);
  }
  // A folder that closes takes the keyboard from the rows in it.
  await ui.click("d/e/b");
  await ui.click("d");
  Object.assign(ui.view, { keyboard: true }).focus.focus();
  assert.deepEqual(ringed(), ["d"]);
  await ui.click("d");
  focusFile(`${root}/d/a`);
  ui.draw();
  app.send("focus");
  await sleep(5);
  assert.deepEqual(ringed(), ["d/a"], "the row of the shown file");
});

await test("only the rows on screen are built", async () => {
  const root = repository(...Array.from({ length: 300 }, (_, i) => `d/f${i}`)), ui = await start(root);
  await ui.click("d");
  const { row } = ui.view;
  let built = 0;
  ui.view.row = function (...args) { built++; return row.apply(this, args); };
  app.screen = { start: 100, end: 120 };
  const [first] = ui.rows();
  assert.deepEqual([built, first.$id], [20, "file-d/f99"]);
});

await test("a screen reader hears a tree with each row's path, state and level", async () => {
  const root = repository("d/a", "z");
  writeFileSync(join(root, "d/a"), "changed");
  const ui = await start(root);
  await ui.click("d");
  const about = (path) => { const row = ui.row(path); return [row.$role, row.$aria_level, row.$accessibility_label, row.$tooltip]; };
  assert.deepEqual(["d", "d/a", "z"].map(about), [
    ["tree_item", 1, "d · Contains modified files, open", "d · Contains modified files"], ["tree_item", 2, "d/a · Modified", "d/a · Modified"], ["tree_item", 1, "z", "z"],
  ]);
  await ui.click("d");
  assert.match(ui.row("d").$accessibility_label, /, closed$/);
});

await test("ignored names are gray, also in a nested repository and beside links and submodules", async () => {
  const root = repository("d/a", "keep"), IGNORED = "#8C8C8C";
  writeFileSync(join(root, ".gitignore"), "*.log\nout\nnested\n");
  write(root, "x.log", "out/a", "d/y.log", "nested/a", "nested/b.log");
  git(join(root, "nested"), "init", "-q");
  writeFileSync(join(root, "nested/.gitignore"), "a\n");
  symlinkSync("d", join(root, "link"));
  const module = repository("m", "n.log");
  git(root, "-c", "protocol.file.allow=always", "submodule", "--quiet", "add", module, "sub");
  const ui = await start(root);
  assert.equal(ui.view.error, null);
  for (const path of ["d", "link", "nested", "out", "sub"]) await ui.click(path);
  const gray = () => ui.names().filter((name) => ui.look(name) === IGNORED);
  assert.deepEqual(gray(), ["d/y.log", "link/y.log", "nested", "out", "out/a", "x.log"]);
  assert.equal(ui.row("x.log").$tooltip, "x.log · Ignored by Git");
  writeFileSync(join(root, ".gitignore"), "");
  await ui.refresh();
  assert.deepEqual(gray(), []);
});

await test("Git's letters reach names whose accents are stored in two parts", async () => {
  const folder = "re\u0301sume\u0301s", root = repository(`${folder}/e\u0301.md`, `${folder}/u\u0301.md`);
  writeFileSync(join(root, folder, "e\u0301.md"), "changed\n");
  rmSync(join(root, folder, "u\u0301.md"));
  const looks = (ui) => Object.fromEntries(ui.names().map((name) => [name.normalize("NFC"), ui.look(name)]));
  const above = await start(root);
  await above.click(folder);
  assert.deepEqual(looks(above), { "résumés": `${MODIFIED} dot`, "résumés/é.md": `${MODIFIED} M`, "résumés/ú.md": `${DELETED} D gone` });
  assert.deepEqual(looks(await start(join(root, folder))), { "é.md": `${MODIFIED} M`, "ú.md": `${DELETED} D gone` });

  // Git refuses a full path whose root it spells in another way.
  const cafe = join(root, "cafe\u0301");
  write(cafe, "secre\u0301t.txt", ":p.log", "shown");
  git(cafe, "init", "-q");
  writeFileSync(join(cafe, ".gitignore"), "secr\u00e9t.txt\n*.log\n");
  const inside = looks(await start(cafe));
  assert.deepEqual([inside["secrét.txt"], inside[":p.log"], inside.shown], ["#8C8C8C", "#8C8C8C", `${ADDED} U`]);
});

await test("the listing does not look inside the folders that macOS protects", async () => {
  const home = realpathSync(mkdtempSync(join(temp, "home-")));
  for (const name of ["Desktop", "Documents", "Downloads", "Projects"]) {
    write(home, `${name}/a`);
    git(join(home, name), "init", "-q");
  }
  const before = process.env.HOME;
  process.env.HOME = home;
  try {
    const ui = await start(home);
    assert.deepEqual(ui.view.entries.get("").filter((entry) => entry.repo).map((entry) => entry.name), ["Projects"]);
    assert.deepEqual(ui.names(), ["Desktop", "Documents", "Downloads", "Projects"]);
  } finally {
    process.env.HOME = before;
  }
});

await test("5,000 changes are read once, not per render", async () => {
  const status = Array.from({ length: 5000 }, (_, i) => `?? a/b/c/d${i % 50}/f${i}\0`).join("");
  const started = performance.now();
  assert.equal(treeState([{ root: "/r", status }], "/r").letters.size, 5053);
  assert.ok(performance.now() - started < 500);
  const root = repository("a/b"), ui = await start(root);
  const { git: before, children } = ui.view;
  ui.draw();
  const rows = children.get("");
  ui.draw();
  assert.equal(ui.view.git, before);
  assert.equal(ui.view.children.get(""), rows);
});

await test("the scan and its cache match the shipped changes mod", async () => {
  const root = repository("a");
  const ui = await start(root);
  const calls = app.calls.filter(([command]) => command === "git");
  assert.deepEqual(calls, [
    ["git", ["rev-parse", "--show-toplevel"], { cwd: root, on: null }],
    ["git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], { cwd: root, on: null }],
  ]);
  const cache = globalThis[Symbol.for("herdr.repoStatus.v2")];
  assert.deepEqual([...cache.keys()], [`[null,${JSON.stringify(root)}]`]);
  const scan = cache.get(`[null,${JSON.stringify(root)}]`);
  assert.deepEqual(Object.keys(scan).sort(), ["pollAt", "started", "status", "task", "watchAt"]);
  assert.equal(scan.status.code, 0);
  assert.ok(ui.names().includes("a"));
  // The other panel's fresh scan needs no second one.
  scan.started = Date.now() + 1000;
  scan.status = { code: 0, stdout: " M a\0", stderr: "" };
  const second = open();
  await settle();
  assert.equal(app.calls.filter(([, args]) => args.includes("status")).length, 1);
  assert.equal(second.look("a"), `${MODIFIED} M`);
});

await test("each git state colors its file and folders, closed or open", async () => {
  const root = repository("mod/x/a", "del/a", "del/keep", "gone/deep/a", "gone/b", "index/a", "both/a", "both/b", "clean/a", "conflict");
  write(root, "new/a", "add/a", "add/then-gone", "add/changed");
  git(root, "add", "add");
  writeFileSync(join(root, "add/changed"), "more");
  rmSync(join(root, "add/then-gone"));
  writeFileSync(join(root, "mod/x/a"), "changed");
  rmSync(join(root, "del/a"));
  rmSync(join(root, "gone"), { recursive: true });
  git(root, "rm", "-q", "--cached", "index/a");
  writeFileSync(join(root, "both/a"), "changed");
  git(root, "add", "both/a");
  rmSync(join(root, "both/a"));
  const ui = await start(root);
  assert.deepEqual(ui.names(), ["add", "both", "clean", "del", "gone", "index", "mod", "new", "conflict"]);
  assert.deepEqual(ui.names().map(ui.look), [`${MODIFIED} dot`, TEXT, TEXT, TEXT, `${DELETED} dot gone`, `${ADDED} dot`, `${MODIFIED} dot`, `${ADDED} dot`, TEXT]);
  for (const path of ["add", "both", "del", "gone", "index", "mod", "mod/x", "new"]) await ui.click(path);
  assert.deepEqual(ui.names(), [
    "add", "add/a", "add/changed", "add/then-gone", "both", "both/a", "both/b", "clean", "del", "del/a", "del/keep",
    "gone", "gone/deep", "gone/b", "index", "index/a", "mod", "mod/x", "mod/x/a", "new", "new/a", "conflict",
  ]);
  const expected = {
    "add/a": `${ADDED} A`, "add/changed": `${MODIFIED} M`, "add/then-gone": `${DELETED} D gone`, "both/a": `${DELETED} D gone`, "both/b": TEXT,
    "del/a": `${DELETED} D gone`, "del/keep": TEXT, "gone/deep": `${DELETED} dot gone`, "gone/b": `${DELETED} D gone`,
    "index/a": `${ADDED} U`, "mod/x": `${MODIFIED} dot`, "mod/x/a": `${MODIFIED} M`, "new/a": `${ADDED} U`,
  };
  for (const [path, look] of Object.entries(expected)) assert.equal(ui.look(path), look, path);
  const deleted = ui.row("del/a");
  assert.deepEqual([deleted.$cursor_pointer, deleted.$tooltip], [undefined, "del/a · Deleted"]);
  assert.ok(ui.row("index/a").$cursor_pointer, "a file that left only the index still opens");
  await ui.click("del/a");
  await sleep(20);
  assert.deepEqual([app.commands, app.notices], [[], []]);
  await ui.click("gone/deep");
  assert.equal(ui.look("gone/deep/a"), `${DELETED} D gone`);
  app.dark = false;
  assert.equal(ui.look("mod/x/a"), "#667309 M");
  assert.equal(ui.look("new/a"), "#587c0c U");
  assert.equal(ui.look("del/a"), "#ad0707 D gone");
  assert.equal(ui.look("clean"), "#202020");
});

await test("a conflict", async () => {
  const root = repository("d/a");
  git(root, "checkout", "-q", "-b", "other");
  writeFileSync(join(root, "d/a"), "theirs");
  git(root, "commit", "-qam", "theirs");
  git(root, "checkout", "-q", "main");
  writeFileSync(join(root, "d/a"), "ours");
  git(root, "commit", "-qam", "ours");
  assert.throws(() => git(root, "merge", "-q", "other"));
  const ui = await start(root);
  await ui.click("d");
  assert.deepEqual([ui.look("d"), ui.look("d/a")], [`${DELETED} dot`, `${DELETED} !`]);
});

await test("an open folder that is deleted keeps its deleted files, and returns", async () => {
  const root = repository("d/a", "d/b", "e"), ui = await start(root);
  await ui.click("d");
  rmSync(join(root, "d"), { recursive: true });
  await ui.refresh();
  assert.equal(ui.view.error, null);
  assert.deepEqual(ui.names().map((n) => `${n} ${ui.look(n)}`), [`d ${DELETED} dot gone`, `d/a ${DELETED} D gone`, `d/b ${DELETED} D gone`, `e ${TEXT}`]);
  git(root, "checkout", "-q", "d");
  await ui.refresh();
  assert.deepEqual(ui.names().map(ui.look), [TEXT, TEXT, TEXT, TEXT]);
});

await test("a click opens the file with its machine and space", async () => {
  const root = repository("d/a.ts"), ui = await start(root);
  await ui.click("d");
  await ui.click("d/a.ts");
  for (let i = 0; i < 100 && !app.commands.length; i++) await sleep(5);
  assert.deepEqual(app.commands[0], ["tab.new", { mod: "repo-editor", props: { path: `${root}/d/a.ts` }, name: "a.ts", space: "s1" }]);
  app.panes.push({ ...FILE_TAB, name: fileKey(`${root}/d/a.ts`), focused: false });
  await ui.click("d/a.ts");
  for (let i = 0; i < 100 && app.commands.length < 2; i++) await sleep(5);
  assert.deepEqual(app.commands.slice(1), [["tab.select", { id: "t2" }], ["pane.focus", { pane: "e1" }]]);
  await ui.click("d");
  assert.deepEqual(ui.names(), ["d"]);
});

await test("another machine gets every command, and its files open there", async () => {
  const root = repository("a"), ui = await start(root, "vps");
  assert.ok(app.calls.length > 2);
  await ui.click("a");
  for (let i = 0; i < 100 && !app.commands.length; i++) await sleep(5);
  assert.ok(app.calls.every(([, , options]) => options.on === "vps"));
  assert.deepEqual(app.commands[0][1].props, { path: `${root}/a`, on: "vps" });
  focusFile(`${root}/a`, "vps");
  assert.equal(ui.row("a").$bg, "#2C2D2E");
  focusFile(`${root}/a`);
  assert.equal(ui.row("a").$bg, undefined, "the same path here is another file");
});

await test("a focused file tab keeps the folder and its open folders", async () => {
  const root = repository("d/a", "sub/b"), ui = await start(root);
  await ui.click("d");
  focusFile(`${root}/d/a`);
  assert.deepEqual(ui.names(), ["d", "d/a", "sub"]);
  assert.equal(ui.view.context.cwd, root);
  assert.ok(!app.loads(), "the tree did not load again");
  // The branch button acts on the terminal that the panels follow.
  const [terminal] = app.panes, other = { pane: "p0", terminal: "a0", tab: "t1", cwd: "/other" };
  const same = () => { const { cwd } = location(); assert.equal(activeTerminal(app.spaces[0]).cwd, cwd); return cwd; };
  app.panes.unshift(other);
  assert.equal(same(), root, "not the first terminal");
  terminal.cwd = join(root, "sub");
  assert.equal(same(), join(root, "sub"), "a slow cd still counts");
  app.panes = app.panes.filter((p) => p !== terminal);
  assert.equal(same(), "/other", "a closed terminal does not");
  app.panes.unshift(terminal);
  focus(terminal);
  ui.draw();
  await settle();
  assert.deepEqual(ui.names(), ["b"], "the focused pane's folder comes first");
  terminal.cwd = root;
  ui.draw();
  await settle();
  assert.deepEqual(ui.names(), ["d", "d/a", "sub"], "its open folders return");
});

await test("without a remembered folder: the first terminal's, then the space's", async () => {
  const root = repository("a");
  reset(root);
  app.panes.unshift({ pane: "p0", terminal: "a0", tab: "t1", cwd: null }, { pane: "p2", terminal: "a2", tab: "t2", cwd: "/later-tab" });
  focusFile("/elsewhere/x");
  open();
  await settle();
  assert.equal(location().cwd, root);
  // After a restart Herdr no longer knows the last one: the nearest to the file.
  focusFile("/later-tab/x");
  assert.equal(location().cwd, "/later-tab");
  focusFile("/elsewhere/x");
  app.spaces[0] = { ...app.spaces[0], machine: "vps" };
  assert.deepEqual(location(), { cwd: root, on: "vps", space: "s1" });
  app.panes = app.panes.filter((p) => !p.terminal);
  assert.deepEqual(location(), { cwd: "/space-folder", on: "vps", space: "s1" });
  app.focused = { space: "s1", tab: "t1", pane: null, terminal: "mini/a9", cwd: "/there" };
  assert.deepEqual(location(), { cwd: "/there", on: "mini", space: "s1" });
});

await test("geometry, guides, icons and fonts", async () => {
  const root = repository("a/b/c.js", "a/d", "z"), ui = await start(root);
  await ui.click("a");
  await ui.click("a/b");
  assert.deepEqual(ui.names(), ["a", "a/b", "a/b/c.js", "a/d", "z"]);
  const rows = ui.rows();
  assert.deepEqual(rows.map((row) => row.$pl), [7, 15, 23, 15, 7], "with the 1 px of the focus ring");
  for (const row of rows) assert.deepEqual([row.$rounded, row.hoverBg], [4, "#FFFFFF14"]);
  for (const box of ui.boxes()) assert.deepEqual([box.$h, box.$px, box.$relative], [22, 4, true]);
  assert.deepEqual(ui.boxes().map((box) => box.kids.slice(1).map((guide) => guide.$left)), [[], [20], [20, 28], [20], []]);
  const [folder, , file] = rows;
  assert.deepEqual([folder.kids[0].src, folder.kids[0].$size, folder.kids[1].$ml], ["mods/files/chevron-down.svg", 16, 6]);
  assert.deepEqual([file.kids[0].src, file.kids[0].$size, file.kids[0].$mx, file.kids[1].$ml], ["mods/repo-files/icons/javascript.svg", 18, -1, 6]);
  const guide = ui.boxes()[1].kids[1];
  assert.deepEqual([guide.$w, guide.$h, guide.$bg, guide.$absolute], [1, 22, "#58585866", true]);
  assert.deepEqual([ui.draw().$text_size, ui.draw().kids[1].$p], [12, undefined]);
  app.dark = false;
  assert.equal(ui.rows()[0].hoverBg, "#00000014");
  assert.equal(ui.boxes()[1].kids[1].$bg, "#a9a9a966");
});

await test("the shown file is marked, also below links, and keeps its git color", async () => {
  const root = repository("real/a", "real/b", "z");
  symlinkSync("real", join(root, "linked"));
  symlinkSync("real/a", join(root, "to-a"));
  writeFileSync(join(root, "real/a"), "changed");
  const link = `${root}-link`;
  symlinkSync(root, link);
  const ui = await start(link);
  for (const path of ["linked", "real"]) await ui.click(path);
  const marked = () => ui.rows().filter((row) => row.$bg).map((row) => row.$id.slice(5));
  assert.deepEqual(marked(), []);
  const before = app.calls.length;
  focusFile(`${root}/real/a`);
  assert.deepEqual(marked(), ["linked/a", "real/a", "to-a"]);
  assert.deepEqual([ui.row("real/a").$bg, ui.look("real/a"), ui.row("real/a").hoverBg], ["#2C2D2E", `${MODIFIED} M`, undefined]);
  assert.equal(ui.look("linked/a"), `${MODIFIED} M`);
  focusFile(`${root}/z`);
  assert.deepEqual([marked(), ui.look("z")], [["z"], "#ededed"]);
  assert.equal(app.calls.length, before, "a mark needs no process");
  app.dark = false;
  assert.deepEqual([ui.row("z").$bg, ui.look("z")], ["#DADADA99", "#202020"]);
  focus(app.panes[0]);
  assert.deepEqual(marked(), [], "a file whose tab is not shown");
  focusFile(null);
  assert.deepEqual(marked(), [], "a tab whose pane has no name yet");
  focus(app.panes[0]);
  assert.deepEqual(marked(), []);
});

await test("a root below the repository, and through a link", async () => {
  const root = repository("sub/deep/a", "sub/gone", "sub2/x", "top");
  writeFileSync(join(root, "sub/deep/a"), "changed");
  writeFileSync(join(root, "top"), "changed");
  rmSync(join(root, "sub/gone"));
  symlinkSync(join(root, "sub"), join(temp, "sub-link"));
  for (const cwd of [join(root, "sub"), join(temp, "sub-link")]) {
    const ui = await start(cwd);
    assert.deepEqual(ui.names().map((n) => `${n} ${ui.look(n)}`), [`deep ${MODIFIED} dot`, `gone ${DELETED} D gone`]);
    assert.ok(!ui.text().includes("top"));
  }
});

await test("a root above its repositories", async () => {
  const work = join(temp, "work");
  mkdirSync(join(work, "group"), { recursive: true });
  for (const name of ["one", "group/two"]) {
    const root = repository("a", "b");
    writeFileSync(join(root, "a"), "changed");
    rmSync(join(root, "b"));
    renameSync(root, join(work, name));
  }
  write(work, "plain");
  const ui = await start(work);
  assert.deepEqual(ui.names().map((n) => `${n} ${ui.look(n)}`), [`group ${TEXT}`, `one ${MODIFIED} dot`, `plain ${TEXT}`]);
  await ui.click("one");
  assert.deepEqual([ui.look("one/a"), ui.look("one/b")], [`${MODIFIED} M`, `${DELETED} D gone`]);
  await ui.click("group");
  assert.equal(ui.look("group/two"), TEXT);
  ui.view.refreshIfDue(cx);
  await settle();
  assert.deepEqual([ui.look("group"), ui.look("group/two")], [`${MODIFIED} dot`, `${MODIFIED} dot`]);
  const statuses = () => app.calls.filter(([, args]) => args.includes("status")).length, before = statuses();
  await ui.refresh();
  assert.equal(statuses(), before, "a change above the repositories does not scan them again");
  writeFileSync(join(work, "group/two/b"), "b\n");
  git(join(work, "group/two"), "checkout", "-q", "a", "b");
  // The window is in the background while many files change.
  app.active = false;
  for (let i = 0; i < 3; i++) {
    app.change(Array.from({ length: 1000 }, (_, n) => join(work, `group/two/a${n}`)));
    await sleep(1);
  }
  assert.deepEqual([...ui.view.context.changed], [join(work, "group/two")]);
  assert.equal(statuses(), before);
  app.active = true;
  ui.view.refreshIfDue(cx);
  await settle();
  assert.equal(statuses(), before + 1, "a change in one scans only that one");
  assert.deepEqual([ui.look("group"), ui.look("one")], [TEXT, `${MODIFIED} dot`]);
});

await test("many repositories: names first, then colors, a few scans at a time", async () => {
  const work = join(temp, "many");
  mkdirSync(join(work, "group"), { recursive: true });
  for (const name of ["r0", "r1", "r2", "r3", "r4", "r5", "group/late"]) {
    const root = repository("a");
    writeFileSync(join(root, "a"), "changed");
    renameSync(root, join(work, name));
  }
  reset(work);
  const gate = Promise.withResolvers(), { exec } = app;
  let running = 0, peak = 0;
  app.exec = async (command, args, options) => {
    if (!args.includes("status")) return exec(command, args, options);
    peak = Math.max(peak, ++running);
    await gate.promise;
    try { return await exec(command, args, options); } finally { running--; }
  };
  const ui = open();
  for (let i = 0; i < 400 && running < 4; i++) await sleep(5);
  assert.ok(app.redraws > 0);
  assert.deepEqual(ui.names().map(ui.look), Array(7).fill(TEXT), "the names do not wait for Git");
  ui.list().$on_item_click("group", cx); // opens while the first scans run
  for (let i = 0; i < 400 && ui.view.pending.size; i++) await sleep(5);
  app.change([join(work, "r0/a")]);
  gate.resolve();
  await settle();
  assert.equal(peak, 4);
  assert.deepEqual([ui.look("r0"), ui.look("r5"), ui.look("group/late")], [`${MODIFIED} dot`, `${MODIFIED} dot`, TEXT]);
  ui.view.refreshIfDue(cx);
  await settle();
  assert.equal(ui.look("group/late"), `${MODIFIED} dot`, "the next tick colors it");
  const scanned = (name) => app.calls.filter(([, args, { cwd }]) => args.includes("status") && cwd === join(work, name)).length;
  assert.deepEqual([scanned("r0"), scanned("r1")], [2, 1], "a file changed there during the first scans");
  const before = app.calls.length;
  ui.view.refreshIfDue(cx);
  assert.equal(app.calls.length, before);
});

await test("a long listing that is cut shows nothing there as deleted, until the folder itself is gone", async () => {
  const root = repository(...Array.from({ length: 505 }, (_, i) => `big/f${i}`), "big/sub/x", "big/zz/keep", "big/zz/lost", "big/zz.env");
  rmSync(join(root, "big/zz/lost"));
  write(root, ".gitignore");
  writeFileSync(join(root, ".gitignore"), "zz.env\n");
  git(root, "rm", "-q", "--cached", "big/zz.env");
  const ui = await start(root);
  await ui.click("big");
  assert.deepEqual(ui.names().filter((name) => name.startsWith("big/zz")), []);
  rmSync(join(root, "big"), { recursive: true });
  await ui.refresh();
  assert.equal(ui.look("big/sub"), `${DELETED} dot gone`);
  assert.equal(ui.look("big/zz.env"), `${DELETED} D gone`);
});

await test("odd names", async () => {
  const odd = ["two words", "it's \"quoted\"", "line\nbreak", "-n", "$(x) `y`", ".hidden", "..dots", "*", "é"];
  const root = repository(...odd.map((name) => `${name} d/${name}`));
  for (const name of odd) writeFileSync(join(root, `${name} d/${name}`), "changed");
  write(root, "-new\nfile");
  const ui = await start(root);
  assert.equal(ui.names().length, odd.length + 1);
  for (const name of odd) {
    assert.equal(ui.look(`${name} d`), `${MODIFIED} dot`, name);
    await ui.click(`${name} d`);
    assert.equal(ui.look(`${name} d/${name}`), `${MODIFIED} M`, name);
  }
  assert.equal(ui.look("-new\nfile"), `${ADDED} U`);
  assert.equal(ui.row("-new\nfile").kids[1].kids[0], "-new file");
  assert.ok(!ui.names().includes(".git"));
  rmSync(join(root, "line\nbreak d"), { recursive: true });
  await ui.refresh();
  assert.equal(ui.look("line\nbreak d/line\nbreak"), `${DELETED} D gone`);
});

await test("messages and limits", async () => {
  const empty = join(temp, "empty"), big = join(temp, "big");
  mkdirSync(empty);
  write(big, ...Array.from({ length: 502 }, (_, i) => `f${i}`));
  reset(empty);
  let ui = open();
  assert.match(ui.text(), /Loading files…/);
  await settle();
  assert.match(ui.text(), /No files/);
  assert.match(ui.text(), /"Files".*"empty"/);
  ui = await start(big);
  assert.equal(ui.names().length, 500);
  assert.match(ui.text(), /limited to 500 entries per folder/);
  ui = await start(join(temp, "nowhere"));
  assert.match(ui.text(), /Cannot list this folder/);
  reset(null);
  app.spaces = [];
  app.focused = null;
  ui = open();
  assert.match(ui.text(), /No folder/);
  assert.equal(readdirSync(empty).length, 0);
});

await test("a folder that always changes refreshes 2 s after the last refresh ended", async () => {
  for (const nested of [false, true]) await onClock(async (pass) => {
    const { runs } = await startOnClock(pass, nested);
    app.reads = 0;
    const from = Date.now();
    await keepChanging("/w/one/a", 20000, pass);
    assert.equal(runs[0].start, from, "a lone edit does not wait");
    assert.ok(runs.length > 7);
    assert.ok(pauses(runs).every((ms) => ms >= 2000 && ms <= 2100), `${nested}: ${pauses(runs)}`);
    assert.equal(app.reads, runs.length, "one look at the layout for each refresh");
  });
  // The poll is due before a long refresh ends.
  await onClock(async (pass) => {
    const { runs } = await startOnClock(pass, false);
    app.took.ignored = 12000;
    await pass(60000);
    assert.ok(runs.length > 2);
    assert.ok(pauses(runs).every((ms) => ms >= 2000 && ms <= 2500), String(pauses(runs)));
  });
});

await test("a refresh redraws only for what it changes in the panel", async () => {
  for (const nested of [false, true]) await onClock(async (pass) => {
    const { ui, runs } = await startOnClock(pass, nested);
    ui.draw();
    app.redraws = 0;
    await pass(60000);
    assert.ok(runs.length > 3);
    assert.equal(app.redraws, 0, "idle polls");
  });
  const root = repository("a", "b", "d/a", "d/b", ".gitignore"), ui = await start(root);
  symlinkSync("a", join(root, "to"));
  await ui.click("d");
  const redraws = async (change) => {
    ui.draw();
    app.redraws = 0;
    change();
    await ui.refresh();
    return app.redraws;
  };
  await redraws(() => {});
  const steps = {
    "a letter": () => writeFileSync(join(root, "d/a"), "changed"),
    "an ignored name": () => writeFileSync(join(root, ".git/info/exclude"), "new\nto*\na\n?c\n"),
    "a name": () => write(root, "new"),
    "the target of a link": () => { rmSync(join(root, "to")); symlinkSync("b", join(root, "to")); },
    "the name of a link": () => renameSync(join(root, "to"), join(root, "to2")),
    "a file that left the index": () => git(root, "rm", "-q", "--cached", "a"),
    "and then the disk": () => rmSync(join(root, "a")),
    "an ignored file": () => write(root, "!c"),
    "a folder in its place": () => { rmSync(join(root, "!c")); mkdirSync(join(root, "!c")); },
    "another place": () => renameSync(join(root, "new"), join(root, "0new")),
    "a deleted file": () => rmSync(join(root, "b")),
    "a deleted folder": () => rmSync(join(root, "d"), { recursive: true }),
  };
  for (const [name, change] of Object.entries(steps)) {
    assert.equal(await redraws(change), 1, name);
    assert.equal(await redraws(() => {}), 0, `idle after ${name}`);
  }
  // The rows of an open folder that is gone come from Git.
  assert.deepEqual([ui.look("d/a"), ui.look("d")], [`${DELETED} D gone`, `${DELETED} dot gone`]);
  const moved = `${root}-moved`;
  assert.equal(await redraws(() => renameSync(root, moved)), 1, "an error");
  assert.match(ui.text(), /Cannot list this folder/);
  assert.equal(await redraws(() => {}), 0, "the same error");
  assert.equal(await redraws(() => renameSync(moved, root)), 1, "its end");
  assert.doesNotMatch(ui.text(), /Cannot list this folder/);
});

await test("a folder that takes the place of a file with its name redraws", async () => {
  const root = join(temp, "kind");
  mkdirSync(root);
  write(root, "x");
  const ui = await start(root);
  ui.draw();
  app.redraws = 0;
  rmSync(join(root, "x"));
  mkdirSync(join(root, "x"));
  await ui.refresh();
  assert.equal(app.redraws, 1);
});

await test("the end of a load that was drawn midway redraws", () => onClock(async (pass) => {
  const { ui } = await startOnClock(pass, false);
  const { exec } = app, LIMIT = /limited to 500 entries/;
  const drawnMidway = async (during, after) => {
    ui.draw();
    app.redraws = 0;
    app.change(["/w/a"]);
    await pass(25);
    assert.match(ui.text(), during);
    assert.equal(app.redraws, 0);
    await pass(5000);
    assert.equal(app.redraws, 1);
    assert.match(ui.text(), after);
  };
  let names = [];
  app.exec = async (command, args, options) => {
    const result = await exec(command, args, options);
    return args[3] === "/w" ? { ...result, stdout: `/w\n\0${names.map((name) => `f\0${name}\0`).join("")}` } : result;
  };
  await pass(15000);
  await drawnMidway(/Loading files…/, /No files/);
  names = Array.from({ length: 501 }, (_, i) => `f${i}`);
  await pass(15000);
  assert.match(ui.text(), LIMIT);
  await drawnMidway(/^(?!.*limited to 500)/, LIMIT);
}));

await test("a slow scan makes the pause longer, up to a minute", async () => {
  for (const [status, pause] of [[1000, 5000], [15000, 60000]]) await onClock(async (pass) => {
    const { runs } = await startOnClock(pass, false);
    app.took.status = status;
    await keepChanging("/w/a", 3 * (status + pause), pass);
    assert.ok(runs.length > 2);
    assert.ok(pauses(runs).every((ms) => ms >= pause - 100 && ms <= pause + 100), String(pauses(runs)));
  });
});

await test("a visit, a return to the window and an opened folder with repositories do not wait", () => onClock(async (pass) => {
  const { ui, runs } = await startOnClock(pass, true);
  const justRefreshed = async () => {
    await pass(5000);
    app.change(["/w/dir"]);
    await pass(500);
    assert.ok(Date.now() - runs.at(-1).end < 500);
    return runs.length;
  };
  let before = await justRefreshed();
  app.active = false;
  await pass(500);
  app.change(["/w/dir"]);
  await pass(500);
  assert.equal(runs.length, before);
  app.active = true;
  await pass(500);
  assert.equal(runs.length, before + 1, "the return");
  before = await justRefreshed();
  const { exec } = app;
  app.exec = async (command, args, options) => args[3] === "/w/dir" ? { code: 0, stdout: "/w/dir\n\0r\0three\0", stderr: "" } : exec(command, args, options);
  ui.list().$on_item_click("dir", cx);
  await pass(1000);
  assert.equal(runs.length, before + 1, "the opened folder");
  assert.ok(app.calls.some(([kind, cwd]) => kind === "status" && cwd === "/w/dir/three"));
  before = await justRefreshed();
  app.panes[0].cwd = app.focused.cwd = "/other";
  ui.draw();
  assert.equal(runs.at(-1).start, Date.now(), "the visit");
  assert.equal(runs.length, before + 1);
}));

await test("a hidden panel waits, and the timer refreshes it when it shows", async () => {
  for (const hidden of [panel(true, "files"), panel(false, "changes")]) await onClock(async (pass) => {
    const { runs } = await startOnClock(pass, false);
    app.reads = 0;
    app.layout = panel(false, "files");
    await pass(3000);
    assert.deepEqual([runs.length, app.reads], [0, 0], "nothing is due");
    app.layout = hidden;
    await keepChanging("/w/a", 30000, pass);
    app.active = false;
    await pass(500);
    app.active = true;
    await pass(1500);
    assert.equal(runs.length, 0);
    assert.ok(app.reads > 10 && app.reads <= 17, `${app.reads} looks in 32 s`);
    app.layout = panel(false, "files");
    await pass(2500);
    assert.equal(runs.length, 1, "without a render or a change");
    // One change while hidden is enough, also before the next poll.
    app.layout = hidden;
    await pass(2500);
    app.change(["/w/a"]);
    await pass(100);
    app.layout = panel(false, "files");
    await pass(2500);
    assert.equal(runs.length, 2);
  });
  for (const layout of [null, { children: [] }, { children: [{ id: "panel" }] }, { children: [{ id: "panel-body", active: "files" }] }]) await onClock(async (pass) => {
    const { runs } = await startOnClock(pass, false);
    app.layout = layout;
    app.change(["/w/a"]);
    await pass(500);
    assert.equal(runs.length, 1, "a layout without the nodes shows the panel");
  });
});

await test("a change counts while a hidden panel's terminal is in another folder", () => onClock(async (pass) => {
  const { runs } = await startOnClock(pass, false);
  app.layout = panel(true, "files");
  app.panes[0].cwd = app.focused.cwd = "/other";
  app.change(["/w/a"]);
  await pass(500);
  app.panes[0].cwd = app.focused.cwd = "/w";
  assert.equal(runs.length, 0);
  app.layout = panel(false, "files");
  await pass(2100);
  assert.equal(runs.length, 1);
}));

await test("a refresh that an inactive window stops keeps its changed repositories", () => onClock(async (pass) => {
  const { ui, runs } = await startOnClock(pass, true);
  const scans = () => app.calls.filter(([kind]) => kind === "status").map(([, cwd]) => cwd);
  await pass(1000);
  app.calls = [];
  app.change(["/w/one/a"]);
  await pass(50);
  app.active = false;
  await pass(1000);
  assert.deepEqual([runs.length, ui.view.loading, scans()], [1, false, []], "stopped before the scan");
  app.active = true;
  await pass(1000);
  assert.deepEqual([runs.length, scans()], [2, ["/w/one"]]);
  await pass(1500);
  app.change(["/w/a"]);
  await pass(1000);
  assert.deepEqual([runs.length, scans()], [3, ["/w/one"]], "a finished refresh keeps none");
}));

console.log(`herdr-app repo-files: ${cases} cases passed`);

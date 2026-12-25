#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";

// Open files and edit them through a fake Herdr with a disk, tabs and a clock.
const app = globalThis.editorApp = {};
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key), // Herdr gives undefined for a store that is not there yet
  key: (i) => [...storage.keys()][i] ?? null,
  get length() { return storage.size; },
  clear() { storage.clear(); },
  setItem(key, value) {
    if (app.storageError) throw Error("Disk full");
    // Herdr 0.1.21 measures the JSON of a value and of the whole store.
    const size = (text) => Buffer.byteLength(JSON.stringify(text));
    if (size(value) > 2 ** 20) throw Error("over the per-value limit");
    if (size(Object.fromEntries([...storage, [key, value]])) > 2 ** 23) throw Error("over the store limit");
    if (key === "draft") app.draftWrites++;
    storage.set(key, value);
  },
  removeItem(key) { storage.delete(key); },
  flush: async () => { if (app.flushError) throw Error("Flush failed"); app.flushed = new Map(storage); },
};
const host = `
  const app = globalThis.editorApp;
  export class View {}
  export const div = () => new Proxy([], {
    get: (row, key, self) => key in row || key === "then" ? row[key] : (arg, fn) => {
      if (key === "child") row.push(arg);
      if (key === "children") row.push(...arg);
      if (key === "id") row.name = arg;
      if (key === "tooltip") row.tip = arg;
      if (key === "accessibility_label") row.label = arg;
      if (key === "disabled") row.off = arg;
      if (key === "font_family") row.font = arg;
      if (key === "text_size") row.size = arg;
      if (key === "focus") row.focusLook = true;
      if (key === "on_click") row.click = arg;
      if (key === "on_key_down") row.keyDown = arg;
      if (key === "when" && arg) fn(self);
      return self;
    },
  });
  export const h_flex = div, v_flex = div, Button = { new: (id) => div().id(id) };
  export const EditorState = { new: ({ value, ...options }) => {
    if (app.rendering) throw Error("Cannot create native state during render");
    let range = { start: 0, end: 0 };
    return {
      options,
      value() { if (this.released) throw Error("released"); return value; },
      set_value(text) { value = text; range = { start: 0, end: 0 }; },
      selected_range: () => range,
      set_selected_range(next) { if (next.end > value.length) throw Error("outside"); range = next; },
      replace(text) {
        if (options.readonly) throw Error("read-only");
        app.undo.push(value);
        const { start, end } = range;
        value = value.slice(0, start) + text + value.slice(end);
        range = { start: start + text.length, end: start + text.length };
        app.replaced = [start, end, text];
        this.change({}, app.cx);
      },
      on(event, fn) { this[event] = fn; },
      edit(text) { value = text; this.change({}, app.cx); },
      focus() { app.focus = this; },
      release() { this.released = true; },
    };
  } };
  export const Editor = { new: (state) => div().child(state) };
  export const theme = () => ({ foreground: "#f" }), props = () => app.props, checking = () => app.checking, home = () => "/home/me";
  export const settings = () => ({ font_family: "Mono", font_size: 15, dark: true });
  export const window = () => ({ active: app.active });
  export const shared = (key) => app.shared[key];
  export const setShared = (key, value) => { app.shared[key] = value; app.shares.push(key); };
  export const notify = (note) => { app.notices.push(note); };
  export const run = (...args) => app.run(...args);
  export const nextCommand = () => new Promise((resolve) => { app.send = resolve; });
  export const spaces = () => app.spaces, panes = () => { app.paneReads++; return app.panes.map((pane) => ({ ...pane })); };
  export const exec = (...args) => app.exec(...args);
  export const readTextFile = (...args) => app.read(...args);
  export const writeTextFile = (...args) => app.write(...args);
`;
registerHooks({
  resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name)
    ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx),
});
const mod = "../herdr-app/mods/repo-editor";
const { default: FileEditor } = await import(`${mod}/main.js`);
const { DIRTY, EDITOR, errorMessage, fileKey, isKey, keyPath, keyPlace, openFile } = await import(`${mod}/open.js`);
const { readDraft, removeDraft, writeDraft } = await import(`${mod}/draft.js`);
const { indentOf, syntaxOf } = await import(`${mod}/syntax.js`);

// Timers and sleeps run in order of their time, only when a test advances it.
let now = 0, timers = [];
Date.now = () => now;
const turn = () => new Promise((resolve) => setImmediate(resolve));
async function advance(ms) {
  const end = now + ms;
  await turn();
  for (;;) {
    timers.sort((a, b) => a.at - b.at);
    if (!(timers[0]?.at <= end)) break;
    const { at, fn } = timers.shift();
    now = at;
    fn();
    await turn();
  }
  now = end;
}
const after = (ms, fn) => { timers.push({ at: now + ms, fn }); };
const makeCx = (life = { alive: true }) => {
  const cx = {
    notify() { app.redraws++; }, stop_propagation() {},
    spawn(fn) { const task = fn(cx); task?.catch((e) => { app.crash = e; }); },
    sleep: (ms) => new Promise((resolve) => after(ms, () => { if (life.alive) resolve(); })),
    timer: {
      after: (ms, fn) => after(ms, () => { if (life.alive) fn(cx); }),
      every(ms, fn) { const tick = () => { if (!life.alive) return; fn(cx); after(ms, tick); }; after(ms, tick); },
    },
  };
  return cx;
};

const PATH = "/repo/main.ts";
/** Adds a tab whose only pane is a mod, and shows it. */
function addTab({ mod = EDITOR, props, name = null, space = "s1" }, paneName = null) {
  const id = `tab${++app.ids}`;
  for (const s of app.spaces) for (const t of s.tabs) t.active = false;
  for (const s of app.spaces) s.active = s.id === space;
  app.spaces.find((s) => s.id === space).tabs.push({ id, name, active: true });
  app.panes.push({ pane: `pane${app.ids}`, terminal: null, mod, tab: id, name: paneName, focused: true, props });
  return app.panes.at(-1);
}
let cases = 0;
async function test(name, fn) {
  storage.clear();
  timers = [];
  const disk = new Map([[PATH, "one\ntwo\n"]]);
  Object.assign(app, {
    ids: 0, checking: false, active: true, props: null, shared: {}, shares: [], notices: [], commands: [], redraws: 0,
    draftWrites: 0, reads: 0, focus: null, undo: [], replaced: null, storageError: false, flushError: false, crash: null, disk, cx: makeCx(),
    spaces: [{ id: "s1", active: true, tabs: [] }, { id: "s2", active: false, tabs: [] }], panes: [], delay: 50, lost: false,
    links: {},
    locked: false,
    exec: async (command, args, options) => {
      const [path] = args;
      if (command === "test") {
        assert.deepEqual(args, ["-e", args[1], "-a", "!", "-w", args[1]]);
        return { code: disk.has(args[1]) && app.locked ? 0 : 1, stdout: "", stderr: "" };
      }
      assert.equal(command, "realpath");
      app.execOptions = options;
      const real = app.links[path] ?? path;
      return disk.has(real) ? { code: 0, stdout: `${real}\n`, stderr: "" } : { code: 1, stdout: "", stderr: "No such file" };
    },
    read: async (path, options) => {
      app.reads++;
      app.readOptions = options;
      const text = disk.get(path) ?? null;
      if (text instanceof Error) throw text;
      return text;
    },
    write: async (path, text, expected) => {
      if ((disk.get(path) ?? null) !== expected) throw Error("The file changed outside Herdr.");
      disk.set(path, text);
    },
    run(command, args) {
      app.commands.push([command, args]);
      if (command === "tab.new" && !app.lost) after(app.delay, () => addTab(args));
      if (command === "pane.rename") after(app.delay, () => { const p = app.panes.find((p) => p.pane === args.pane); if (p) p.name = args.name; });
      if (command === "tab.select") app.selected = args.id;
    },
  });
  await fn();
  await turn();
  if (app.crash) throw app.crash;
  cases++;
  if (process.env.VERBOSE) console.log(`ok ${name}`);
}

const element = (row, id) => row.name === id ? row : row.filter(Array.isArray).map((child) => element(child, id)).find(Boolean);
const words = (row) => row.flat(Infinity).filter((v) => typeof v === "string").join(" ");
/** Starts the editor of a file, in its own tab unless the test made one. */
async function start({ path = PATH, on = null, tab = true } = {}) {
  app.props = { path, on };
  if (tab) app.panes = [], addTab({ props: app.props }, fileKey(path, on));
  const life = { alive: true }, cx = makeCx(life), view = new FileEditor();
  view.init(app.props, cx);
  await turn();
  const draw = () => {
    app.rendering = true;
    try { return view.render(cx); } finally { app.rendering = false; }
  };
  return {
    view, draw,
    text: () => words(draw()).replace(`${keyPlace(fileKey(path, on))} `, ""),
    get field() { return draw().flat(Infinity).find((v) => v?.edit); },
    get save() { return element(draw(), "save"); },
    async click(id) { element(draw(), id).click({}, cx); await turn(); },
    async key(modifiers = { platform: true }) { draw().keyDown({ key: "s", modifiers }, cx); await turn(); },
    async close() {
      const done = view.close(makeCx());
      life.alive = false;
      await advance(200);
      await done;
    },
    crash() { life.alive = false; },
  };
}
const draft = readDraft;
const opened = () => app.commands.filter(([name]) => name === "tab.new").length;
const names = () => app.panes.map((p) => [p.props.path, p.name]);

await test("a key names the real path and the machine", () => {
  assert.equal(fileKey("/a/b"), "b · /a/b");
  assert.equal(fileKey("/a/b", null), "b · /a/b");
  assert.equal(fileKey("/a:b/c", "vps"), "c · vps:/a:b/c");
  assert.equal(keyPath(fileKey("/a:b/c · d", "vps")), "/a:b/c · d");
  assert.equal(keyPath(fileKey("/a:b/c")), "/a:b/c");
  assert.deepEqual([fileKey("/a/b · c", "vps"), fileKey("/a"), "notes", "a/b", "", null].map(isKey), [true, true, false, false, false, false]);
});

await test("names with outer spaces, and what a person reads", () => {
  // Herdr trims a pane's name.
  for (const path of ["/a/ b ", "/a/b\n"]) assert.deepEqual([fileKey(path).trim(), isKey(fileKey(path))], [fileKey(path), true]);
  const place = (...file) => keyPlace(fileKey(...file));
  assert.deepEqual([place("/home/me/a/b"), place("/home/mel/b"), place("/a/ b"), place("/home/me/b", "vps")], ["~/a/b", "/home/mel/b", "/a/ b", "vps:/home/me/b"]);
});

await test("errors say what to do, and others keep only their text", () => {
  const cases = [
    ["`herdr.readTextFile`: stream did not contain valid UTF-8", "This is not a UTF-8 text file. Open it in another app."],
    ["`herdr.readTextFile`: Text file exceeds 1 MiB", "Herdr edits text up to 1 MiB. Use another app for this file."],
    ["`herdr.writeTextFile`: Permission denied (os error 13)", "You do not have permission. Check the permissions of the file and its folder."],
    ["`localStorage.setItem`: over the 1048576-byte limit", "They are too large to keep. Save the file."],
    ["`herdr.writeTextFile`: No space left on device (os error 28)", "No space left on device"],
  ];
  for (const [text, message] of cases) assert.equal(errorMessage(Error(text)), message);
  assert.equal(errorMessage("vps is offline"), "vps is offline");
});

await test("a new file opens a tab in the space, named after the link the person clicked", async () => {
  app.links["/repo/link.ts"] = PATH;
  openFile({ path: "/repo/link.ts", space: "s2" }, app.cx);
  await advance(300);
  assert.deepEqual(app.commands[0], ["tab.new", { mod: EDITOR, props: { path: PATH }, name: "link.ts", space: "s2" }]);
  assert.deepEqual(names(), [[PATH, fileKey(PATH)]]);
  assert.equal(opened(), 1);
  openFile({ path: PATH, space: "s1" }, app.cx);
  await advance(300);
  assert.equal(opened(), 1, "the target of the link is the same file");
  assert.deepEqual(app.commands.slice(-2), [["tab.select", { id: app.panes[0].tab }], ["pane.focus", { pane: app.panes[0].pane }]]);
});

await test("a double click opens one tab", async () => {
  openFile({ path: PATH, space: "s1" }, app.cx);
  openFile({ path: PATH, space: "s1" }, makeCx());
  await advance(30);
  openFile({ path: PATH, space: "s1" }, makeCx());
  await advance(500);
  assert.equal(opened(), 1);
  assert.deepEqual(names(), [[PATH, fileKey(PATH)]]);
  assert.ok(!app.commands.some(([name]) => name === "tab.select"), "the new tab already shows, and the person can have left it");
});

await test("a tab that the person closes at once is no error", async () => {
  for (const ms of [65, 130]) {
    openFile({ path: PATH, space: "s1" }, app.cx);
    openFile({ path: PATH, space: "s1" }, makeCx());
    await advance(ms);
    assert.equal(app.panes.length, 1);
    app.panes = [];
    await advance(6000);
    assert.deepEqual(app.notices, []);
  }
  assert.equal(opened(), 2);
});

await test("files with the same name each get their own key", async () => {
  const paths = ["/a/index.js", "/b/index.js", "/c/index.js"];
  for (const path of paths) app.disk.set(path, "");
  for (const path of paths) openFile({ path, space: "s1" }, makeCx());
  await advance(2000);
  assert.deepEqual(names().sort(), paths.map((path) => [path, fileKey(path)]));
  assert.equal(app.notices.length, 0);
});

await test("a caller that closes halfway leaves a named tab and blocks nothing", async () => {
  const life = { alive: true };
  openFile({ path: PATH, space: "s1" }, makeCx(life));
  await advance(10);
  life.alive = false;
  await advance(60_000);
  assert.deepEqual(names(), [[PATH, null]]);
  openFile({ path: PATH, space: "s1" }, makeCx());
  await advance(500);
  assert.deepEqual(names(), [[PATH, fileKey(PATH)]], "the next call names the pane it finds");
  assert.equal(opened(), 1);
});

await test("a pane that lost its name keeps no other file's key", async () => {
  addTab({ props: { path: "/other" } });
  openFile({ path: PATH, space: "s1" }, app.cx);
  await advance(500);
  assert.deepEqual(names(), [["/other", null], [PATH, fileKey(PATH)]]);
});

await test("a tab that never opens says so, and the next try works", async () => {
  app.lost = true;
  openFile({ path: PATH, space: "s1" }, app.cx);
  await advance(6000);
  assert.equal(app.notices[0].title, "Cannot open main.ts");
  app.lost = false;
  openFile({ path: PATH, space: "s1" }, app.cx);
  await advance(500);
  assert.deepEqual(names(), [[PATH, fileKey(PATH)]]);
});

await test("a missing file opens nothing, unless it has unsaved edits", async () => {
  openFile({ path: "/gone", space: "s1" }, app.cx);
  await advance(100);
  assert.equal(app.notices.length, 1);
  assert.equal(opened(), 0);
  app.shared[DIRTY] = { [fileKey("/gone")]: true };
  openFile({ path: "/gone", space: "s1" }, app.cx);
  await advance(500);
  assert.deepEqual(names(), [["/gone", fileKey("/gone")]]);
});

await test("a remote file and an unreachable machine", async () => {
  openFile({ path: PATH, on: "vps", space: "s1" }, app.cx);
  await advance(500);
  assert.deepEqual(app.execOptions, { on: "vps" });
  assert.deepEqual(names(), [[PATH, fileKey(PATH, "vps")]]);
  app.exec = async () => { throw Error("vps is offline"); };
  openFile({ path: "/x", on: "vps" }, app.cx);
  await advance(100);
  assert.equal(app.notices[0].body, "vps is offline");
});

await test("the editor shows the file with its font, language and indent, and takes the keyboard", async () => {
  app.disk.set(PATH, "a {\n\tb {\n\t\tc\n");
  const ui = await start();
  assert.equal(ui.field.value(), "a {\n\tb {\n\t\tc\n");
  const { language, soft_wrap, readonly, tab_size, hard_tabs, syntax } = ui.field.options;
  assert.deepEqual({ language, soft_wrap, readonly, tab_size, hard_tabs }, { language: "go", soft_wrap: false, readonly: false, tab_size: 4, hard_tabs: true });
  assert.deepEqual([syntax.keyword, syntax.variable, syntax.punctuation], ["#c586c0", "#d2a8ff", "#f"]);
  const box = ui.draw().find((child) => child.font);
  assert.deepEqual([box.font, box.size, box.label], ["Mono", 15, "Text of main.ts"]);
  assert.equal(app.focus, ui.field);
  assert.equal(ui.save.off, true);
  assert.equal(ui.save.tip, "Save (⌘S)");
  assert.equal(ui.save.label, "Save");
  assert.equal(ui.save.focusLook, true);
  assert.equal(ui.text(), "Save", "a clean file has no notice");
});

await test("the keyboard also goes to a pane that has no name yet, and to a tab when it shows again", async () => {
  addTab({ props: { path: PATH } });
  let ui = await start({ tab: false });
  ui.draw();
  await turn();
  assert.equal(app.focus, ui.field);
  app.focus = null;
  const other = addTab({ mod: "other" }, "x");
  await advance(1000);
  assert.equal(app.focus, null);
  const [file] = app.panes, tabs = app.spaces[0].tabs;
  tabs.forEach((t) => { t.active = t.id === file.tab; });
  ui.draw();
  await turn();
  assert.equal(app.focus, ui.field);
  app.focus = null;
  ui.draw();
  await advance(1000);
  assert.equal(app.focus, null, "it takes the keyboard once");
  // A split: the other pane in this tab has the focus, then this one.
  Object.assign(other, { tab: file.tab, focused: true });
  file.focused = false;
  await advance(1000);
  assert.equal(app.focus, null);
  Object.assign(other, { focused: false });
  file.focused = true;
  await advance(500);
  assert.equal(app.focus, ui.field);
});

await test("the indent comes from the content", () => {
  assert.deepEqual(indentOf("a\n  b\n    c\nd\n  e\n"), { tab_size: 2 });
  assert.deepEqual(indentOf("a\n    b\n        c\r\n"), { tab_size: 4 });
  assert.deepEqual(indentOf("/**\n * a\n */\n"), {});
  assert.deepEqual(indentOf(""), {});
});

await test("the language comes from the name, then from the first line", () => {
  const language = (name, text = "") => syntaxOf(name, text, true, "#f").language;
  for (const [expected, ...names] of [
    ["go", "a.b.TSX", "a.d.ts", "main.go"], ["js", "a.mjs"], ["py", "a.py"], ["rs", "a.rs"], ["rb", "Gemfile", "Cargo.toml", "Dockerfile", "Dockerfile.dev"],
    ["sh", ".zshrc", ".gitignore", ".envrc"], ["properties", ".env", ".env.local"], ["json", "bun.lock", "a.js.map"], ["makefile", "Makefile", "justfile"],
    ["hs", "a.hs"], ["txt", "LICENSE", "go", "a.", ""],
  ]) for (const name of names) assert.equal(language(name), expected, name);
  assert.equal(language("run", "#!/usr/bin/env -S python3.12 -I\nimport os"), "py");
  assert.equal(language("run", "#!/bin/bash\r\n"), "sh");
  assert.equal(language("a.sh.tmpl", "#!/bin/sh"), "sh", "the name says nothing");
  assert.equal(language("run", "text\n#!/bin/bash"), "txt", "only the first line counts");
  for (const name of ["a.rs", "a.pl"]) assert.equal(language(name, "#!/bin/sh"), name.slice(2), "the name wins");
  assert.equal(language("icon", "<?xml version='1.0'?>"), "xml");
  assert.equal(language("a.js", "x".repeat(20_000)), "js");
  assert.equal(language("a.js", "x".repeat(20_001)), "txt", "colors make typing slow in a large file");
});

await test("each language has VS Code's colors for a dark and a light theme", () => {
  const syntax = (name, dark) => syntaxOf(name, "", dark, "#f").syntax;
  assert.deepEqual([syntax("a.rs", true).keyword, syntax("a.rs", false).keyword], ["#ff7b72", "#cf222e"]);
  assert.deepEqual([syntax("a.py", true).keyword, syntax("a.py", false).keyword], ["#c586c0", "#af00db"]);
  assert.equal(syntax("a.css", true).type, "#9cdcfe");
  assert.equal(syntax("a.md", true).heading, "#79c0ff");
  assert.deepEqual([syntax("a.vue", true).keyword, syntax("a.vue", true).function], ["#ff7b72", "#d2a8ff"], "scripts, not only CSS");
  // A wrong color name would silently become the color of the text.
  for (const [name, plain] of [["a.hs", "punctuation variable"], ["a.go", "punctuation"], ["a.html", "punctuation variable"], ["a.md", "emphasis punctuation strong variable"]]) {
    const groups = Object.entries(syntax(name, true)).filter(([, color]) => color === "#f").map(([group]) => group);
    assert.equal(groups.sort().join(" "), plain, name);
  }
});

await test("the largest file that opens has a draft too, soon after an edit", async () => {
  const text = "\"\n".repeat(2 ** 19);
  app.disk.set(PATH, text);
  const ui = await start();
  for (const edit of ["1", "12", "123"]) {
    ui.field.edit(edit + text);
    await advance(150);
    assert.equal(draft().base === text && draft().text === edit + text, true);
    assert.equal(app.flushed.get("draft"), storage.get("draft"));
    assert.doesNotMatch(ui.text(), /No backup/);
  }
  assert.equal(storage.size, 1 + 8 + 9, "one head, and only the parts of the last draft");
});

await test("a draft in parts keeps each character, and a failed write keeps the earlier draft", async () => {
  const base = "é".repeat(200_000), text = "a" + "😀".repeat(200_000);
  writeDraft({ base, text }, null);
  assert.deepEqual([...storage.values()].filter((part) => !part.isWellFormed()), []);
  const first = readDraft();
  assert.equal(first.base === base && first.text === text, true);
  assert.throws(() => writeDraft({ base, text: "\u0001".repeat(2 ** 21) }, first), /limit/);
  assert.deepEqual(readDraft(), first);
  const { size } = storage;
  writeDraft({ base, text }, first);
  assert.equal(storage.size, size, "the failed write left no parts");
  removeDraft();
  assert.equal(readDraft(), null);
});

await test("Cmd+S and the button save, and drop the draft", async () => {
  const ui = await start();
  ui.field.edit("1");
  assert.equal(ui.save.off, false);
  assert.deepEqual(app.shared[DIRTY], { [fileKey(PATH)]: true });
  await advance(600);
  assert.deepEqual(draft(), { base: "one\ntwo\n", text: "1" });
  await ui.key({ platform: true, shift: true });
  assert.equal(app.disk.get(PATH), "one\ntwo\n");
  await ui.key();
  assert.equal(app.disk.get(PATH), "1");
  assert.equal(draft(), null);
  assert.equal(app.flushed.size, 0, "a crash cannot bring back a saved draft");
  assert.deepEqual(app.shared[DIRTY], {});
  assert.equal(ui.save.off, true);
  ui.field.edit("2");
  await ui.click("save");
  assert.equal(app.disk.get(PATH), "2");
});

await test("the text takes the keyboard each time its pane gets it", async () => {
  assert.equal(JSON.parse(readFileSync(new URL(`${mod}/mod.json`, import.meta.url), "utf8")).focusable, true);
  const ui = await start();
  for (const command of ["focus", "other", "focus"]) {
    app.focus = null;
    app.send(command);
    await turn();
    assert.equal(app.focus, command === "focus" ? ui.field : null);
  }
});

await test("a renamed pane gets its name back, so the file cannot open twice", async () => {
  await start();
  await advance(2000);
  assert.deepEqual(app.commands, []);
  for (const name of ["notes", null]) {
    app.panes[0].name = name;
    await advance(2100);
    assert.equal(app.panes[0].name, fileKey(PATH));
  }
  app.panes[0].name = "again";
  openFile({ path: PATH, space: "s1" }, app.cx);
  await advance(1000);
  assert.deepEqual([opened(), app.panes[0].name], [0, fileKey(PATH)], "also right after the rename");
});

await test("a renamed pane that nobody corrects does not block another file", async () => {
  addTab({ props: { path: "/other" } }, "notes");
  openFile({ path: PATH, space: "s1" }, app.cx);
  await advance(1500);
  assert.deepEqual(names(), [["/other", "notes"], [PATH, fileKey(PATH)]]);
});

await test("a CRLF file keeps its line breaks, and a mixed one its text", async () => {
  app.disk.set(PATH, "a\r\nb\r\n");
  let ui = await start();
  ui.field.edit("a\n\r\nb\r\n");
  await advance(200);
  assert.equal(draft().text, "a\r\n\r\nb\r\n");
  await ui.key();
  assert.equal(app.disk.get(PATH), "a\r\n\r\nb\r\n");
  assert.equal(ui.save.off, true);
  await advance(2000);
  assert.equal(ui.text(), "Save");
  await ui.close();
  app.disk.set(PATH, "a\r\nb\n");
  ui = await start();
  ui.field.edit("a\r\nb\nc\n");
  await ui.key();
  assert.equal(app.disk.get(PATH), "a\r\nb\nc\n");
});

await test("a file that changes from CRLF to LF on disk is saved with LF", async () => {
  app.disk.set(PATH, "a\r\nb\r\n");
  const ui = await start();
  app.disk.set(PATH, "a\nb\n");
  await advance(2000);
  assert.equal(ui.field.value(), "a\nb\n");
  assert.equal(ui.text(), "Save");
  ui.field.edit("a\nb\nc\n");
  await ui.key();
  assert.equal(app.disk.get(PATH), "a\nb\nc\n");
});

await test("a change on disk splits no character and no CRLF", async () => {
  for (const [from, to, change] of [["a😀b", "a😁b", [1, 3, "😁"]], ["a\u{10000}b", "a\u{10400}b", [1, 3, "\u{10400}"]], ["a\r\nb", "a\nb", [1, 3, "\n"]], ["ab", "abab", [2, 2, "ab"]], ["", "x", [0, 0, "x"]]]) {
    app.disk.set(PATH, from);
    const ui = await start();
    app.disk.set(PATH, to);
    await advance(2000);
    assert.deepEqual([ui.field.value(), app.replaced], [to, change]);
    await ui.close();
  }
});

await test("the cursor stays near its place when the disk changes above and below it", async () => {
  app.disk.set(PATH, "import a\n\nfirst\nmiddle\nlast\n");
  const ui = await start();
  ui.field.set_selected_range({ start: 18, end: 20 });
  app.disk.set(PATH, "import a, b\n\nfirst\nmiddle\nlast 2\n");
  await advance(2000);
  assert.deepEqual(ui.field.selected_range(), { start: 18, end: 20 });
  app.disk.set(PATH, "x\n");
  await advance(2000);
  assert.deepEqual(ui.field.selected_range(), { start: 1, end: 1 });
  ui.field.set_selected_range({ start: 0, end: 2 });
  app.disk.set(PATH, "x\nadded\n");
  await advance(2000);
  assert.deepEqual(ui.field.selected_range(), { start: 0, end: 2 }, "text added after a selection stays out of it");
  app.disk.set(PATH, "abcd");
  await advance(2000);
  ui.field.set_selected_range({ start: 2, end: 2 });
  app.disk.set(PATH, "x😀y");
  await advance(2000);
  assert.deepEqual(ui.field.selected_range(), { start: 1, end: 1 }, "not inside a character");
});

await test("a deleted file is not called read-only", async () => {
  const ui = await start();
  app.locked = true;
  app.disk.delete(PATH);
  ui.field.edit("mine");
  await turn();
  assert.equal(ui.text(), "Save");
  await advance(2000);
  assert.equal(ui.text(), "This file was deleted on disk. Save to create it again. Save");
});

await test("a read-only file says so while it has edits", async () => {
  const ui = await start();
  app.locked = true;
  assert.equal(ui.text(), "Save");
  ui.field.edit("mine");
  await turn();
  assert.equal(ui.text(), "This file is read-only. Save replaces it anyway. Save");
  ui.field.edit("one\ntwo\n");
  assert.equal(ui.text(), "Save");
  ui.field.edit("mine");
  await ui.key();
  assert.deepEqual([ui.text(), app.disk.get(PATH)], ["Save", "mine"]);
});

await test("the bar shows the path while there is nothing else to say", async () => {
  const ui = await start();
  assert.deepEqual([...element(ui.draw(), "place")], [PATH]);
  ui.field.edit("mine");
  app.disk.set(PATH, "theirs");
  await advance(2000);
  assert.equal(element(ui.draw(), "place"), undefined);
});

await test("a save after a failed backup leaves no old draft", async () => {
  let ui = await start();
  app.flushError = true;
  ui.field.edit("old idea");
  await advance(200);
  app.flushError = false;
  ui.field.edit("final");
  await ui.key();
  assert.equal(draft(), null);
  await ui.close();
  ui = await start();
  assert.equal(ui.field.value(), "final");
  assert.equal(ui.text(), "Save");
});

await test("typing redraws and shares only when the state changes", async () => {
  app.shared[DIRTY] = { "/other": true };
  const ui = await start();
  app.redraws = 0;
  app.shares = [];
  for (const text of ["a", "ab", "abc"]) ui.field.edit(text);
  await advance(1900);
  assert.equal(app.redraws, 1);
  assert.deepEqual(app.shares, [DIRTY]);
  assert.equal(app.draftWrites, 1);
  await advance(10_000);
  assert.deepEqual([app.redraws, app.draftWrites], [1, 1], "a poll without news does nothing");
  assert.deepEqual(app.shared[DIRTY], { "/other": true, [fileKey(PATH)]: true });
  ui.field.edit("one\ntwo\n");
  assert.equal(draft(), null, "typing back to the disk text drops the draft");
  assert.deepEqual(app.shared[DIRTY], { "/other": true });
  assert.equal(ui.save.off, true);
});

await test("edits made during a save stay, and no second save starts", async () => {
  const ui = await start();
  const gate = Promise.withResolvers(), write = app.write;
  let writes = 0;
  app.write = async (...args) => { writes++; await gate.promise; return write(...args); };
  ui.field.edit("first");
  await ui.key();
  ui.field.edit("first and more");
  await ui.key();
  app.reads = 0;
  await advance(2500);
  assert.deepEqual([writes, app.reads], [1, 0], "no poll during a save");
  gate.resolve();
  await advance(600);
  assert.equal(app.disk.get(PATH), "first");
  assert.equal(ui.field.value(), "first and more");
  assert.equal(ui.save.off, false);
  assert.deepEqual(draft(), { base: "first", text: "first and more" });
  await ui.key();
  assert.equal(app.disk.get(PATH), "first and more");
});

await test("a poll that read the disk before a save does not undo it", async () => {
  const ui = await start();
  const gate = Promise.withResolvers(), read = app.read;
  app.read = async (...args) => { const text = await read(...args); await gate.promise; return text; };
  await advance(2000);
  ui.field.edit("saved");
  await ui.key();
  gate.resolve();
  await turn();
  assert.equal(ui.field.value(), "saved");
  assert.equal(ui.text(), "Save");
});

await test("a failed save keeps the edits and shows the reason", async () => {
  const ui = await start();
  const { write } = app;
  app.write = async () => { throw Error("Permission denied"); };
  ui.field.edit("mine");
  await ui.key();
  assert.match(ui.text(), /Not saved: You do not have permission\./);
  assert.equal(ui.field.value(), "mine");
  assert.equal(ui.save.off, false);
  await advance(600);
  assert.equal(draft().text, "mine");
  app.write = write;
  await ui.key();
  assert.equal(ui.text(), "Save");
  assert.equal(app.disk.get(PATH), "mine");
});

await test("a clean editor follows the disk and keeps a selection around the change", async () => {
  const ui = await start();
  ui.field.set_selected_range({ start: 0, end: 7 });
  app.disk.set(PATH, "one\nthree\n");
  await advance(2000);
  assert.equal(ui.field.value(), "one\nthree\n");
  assert.deepEqual(app.replaced, [5, 7, "hree"], "only the part that differs, so the view stays");
  assert.deepEqual(ui.field.selected_range(), { start: 0, end: 9 });
  app.disk.set(PATH, "x");
  await advance(2000);
  assert.equal(ui.field.value(), "x");
  assert.equal(ui.text(), "Save");
  assert.equal(draft(), null);
});

await test("only a shown tab in an active window reads the disk", async () => {
  await start();
  app.reads = 0;
  app.active = false;
  await advance(10_000);
  app.active = true;
  const shown = app.spaces[0].tabs.find((t) => t.active);
  shown.active = false;
  await advance(10_000);
  shown.active = true;
  app.spaces[0].active = false;
  await advance(10_000);
  assert.equal(app.reads, 0);
  app.spaces[0].active = true;
  await advance(500);
  assert.equal(app.reads, 1);
});

await test("a tab that shows again and a window that returns read the disk at once", async () => {
  const ui = await start(), [{ tab }] = app.panes, tabs = app.spaces[0].tabs;
  addTab({ mod: "other" }, "x");
  await advance(3000);
  app.disk.set(PATH, "while hidden");
  for (const t of tabs) t.active = t.id === tab;
  ui.draw();
  await turn();
  assert.equal(ui.field.value(), "while hidden");
  app.active = false;
  await advance(3000);
  app.disk.set(PATH, "in another app");
  app.active = true;
  await advance(500);
  assert.equal(ui.field.value(), "in another app");
});

await test("an inactive window gets one last pane poll without the focus, and an active one keeps names in hidden tabs", async () => {
  const ui = await start(), [pane] = app.panes;
  app.focus = null;
  pane.focused = false;
  app.active = false;
  app.paneReads = 0;
  await advance(500);
  assert.ok(app.paneReads > 0, "the poll that sees the change");
  app.paneReads = 0;
  await advance(1000); // ends before the next disk poll, which looks for the pane too
  assert.equal(app.paneReads, 0);
  app.disk.set(PATH, "in another app");
  app.active = true;
  await advance(500);
  assert.equal(ui.field.value(), "in another app");
  pane.focused = true;
  await advance(500);
  assert.equal(app.focus, ui.field);
  addTab({ mod: "other" }, "x");
  pane.name = "renamed";
  await advance(1000);
  assert.equal(pane.name, fileKey(PATH, null));
});

await test("the text takes the keyboard when the return to the window shows its tab again", async () => {
  const ui = await start(), [pane] = app.panes, tabs = app.spaces[0].tabs;
  await advance(500);
  app.active = false;
  await advance(3000);
  addTab({ mod: "other" }, "x"); // for example from the CLI
  pane.focused = false;
  await advance(500);
  app.focus = null;
  for (const t of tabs) t.active = t.id === pane.tab;
  pane.focused = true;
  app.active = true;
  await advance(500);
  assert.equal(app.focus, ui.field);
});

await test("a first read that ends in an inactive window still lets the return read the disk", async () => {
  const { read } = app;
  app.read = async (...args) => { await new Promise((resolve) => after(3000, resolve)); return read(...args); };
  const ui = await start();
  app.panes[0].focused = false;
  app.active = false;
  await advance(4000);
  app.paneReads = 0;
  await advance(1000);
  assert.equal(app.paneReads, 0);
  app.read = read;
  app.disk.set(PATH, "after a slow read");
  app.active = true;
  await advance(500);
  assert.equal(ui.field.value(), "after a slow read");
});

await test("only Overwrite replaces newer disk text, with the text just read", async () => {
  const ui = await start();
  ui.field.edit("mine");
  app.disk.set(PATH, "theirs");
  await ui.key();
  assert.equal(app.disk.get(PATH), "theirs", "a save before the first poll is refused");
  assert.match(ui.text(), /This file changed on disk/);
  assert.equal(ui.save.off, true);
  await ui.key();
  assert.equal(app.disk.get(PATH), "theirs");
  assert.equal(ui.field.value(), "mine");
  app.disk.set(PATH, "theirs again");
  app.focus = null;
  await ui.click("overwrite");
  assert.equal(app.disk.get(PATH), "mine");
  assert.equal(ui.text(), "Save");
  assert.equal(app.focus, ui.field, "the keyboard goes back to the text");
});

await test("an Overwrite that loses a race keeps both texts", async () => {
  const ui = await start(), { write } = app;
  ui.field.edit("mine");
  app.disk.set(PATH, "theirs");
  await advance(2000);
  app.write = (...args) => { app.disk.set(PATH, "even newer"); return write(...args); };
  await ui.click("overwrite");
  assert.equal(app.disk.get(PATH), "even newer");
  assert.equal(ui.field.value(), "mine");
  assert.match(ui.text(), /^This file changed on disk Reload Overwrite Save$/);
});

await test("Reload takes the disk text, and a conflict ends when the disk goes back", async () => {
  const ui = await start();
  ui.field.edit("mine");
  app.disk.set(PATH, "theirs");
  await advance(2000);
  assert.match(ui.text(), /changed on disk/);
  app.disk.set(PATH, "one\ntwo\n");
  await advance(2000);
  assert.equal(ui.text(), "Save");
  app.disk.set(PATH, "theirs");
  await advance(2000);
  app.focus = null;
  await ui.click("reload");
  assert.equal(ui.field.value(), "theirs");
  assert.equal(app.undo.at(-1), "mine", "Cmd+Z brings the edits back");
  assert.equal(app.focus, ui.field);
  assert.equal(draft(), null);
  assert.deepEqual(app.shared[DIRTY], {});
});

await test("a reload that cannot read the disk keeps the edits", async () => {
  const ui = await start();
  ui.field.edit("mine");
  app.disk.set(PATH, "theirs");
  await advance(2000);
  app.disk.set(PATH, Error("Permission denied"));
  await ui.click("reload");
  assert.equal(ui.field.value(), "mine");
  assert.match(ui.text(), /Cannot read the file on disk: You do not have permission\./);
});

await test("a deleted file says so, and a save creates it again", async () => {
  const ui = await start();
  app.disk.delete(PATH);
  await advance(2000);
  assert.match(ui.text(), /deleted on disk/);
  assert.deepEqual(app.shared[DIRTY] ?? {}, {}, "text that the person did not edit is no draft");
  assert.equal(ui.save.off, false);
  ui.field.edit("again");
  await ui.key();
  assert.equal(app.disk.get(PATH), "again");
  app.disk.delete(PATH);
  ui.field.edit("mine");
  await advance(2000);
  app.disk.set(PATH, "came back");
  await ui.key();
  assert.equal(app.disk.get(PATH), "came back");
  assert.equal(ui.field.value(), "mine");
  assert.match(ui.text(), /changed on disk/);
});

await test("a closed tab with edits offers to reopen, and Revert loads the disk text", async () => {
  let ui = await start();
  ui.field.edit("mine");
  await ui.close();
  assert.deepEqual(draft(), { base: "one\ntwo\n", text: "mine" });
  assert.equal(app.notices.length, 1);
  assert.equal(app.notices[0].body, `They are kept. Click to open ${PATH} again.`);
  assert.deepEqual(app.notices[0].action, { name: `repo-tabs.reopen-file:${JSON.stringify(PATH)}` });
  assert.deepEqual(app.shared[DIRTY], { [fileKey(PATH)]: true });
  ui = await start();
  assert.equal(ui.field.value(), "mine");
  assert.match(ui.text(), /Your unsaved edits are back Revert/);
  app.focus = null;
  await ui.click("revert");
  assert.equal(app.focus, ui.field);
  assert.equal(ui.field.value(), "one\ntwo\n");
  assert.equal(ui.text(), "Save");
  assert.equal(draft(), null);
  assert.deepEqual(app.shared[DIRTY], {});
  await ui.close();
  assert.equal(app.notices.length, 1, "a clean tab closes without a notice");
});

await test("a draft outlives a crash", async () => {
  let ui = await start();
  ui.field.edit("mi");
  await advance(400);
  ui.field.edit("mine");
  await advance(100);
  ui.crash();
  ui = await start();
  assert.equal(ui.field.value(), "mine");
});

await test("a draft whose file changed opens with the conflict", async () => {
  let ui = await start();
  ui.field.edit("mine");
  await ui.close();
  app.disk.set(PATH, "theirs");
  ui = await start();
  assert.equal(ui.field.value(), "mine");
  assert.match(ui.text(), /This file changed on disk Reload Overwrite/);
  await ui.key();
  assert.equal(app.disk.get(PATH), "theirs");
  await ui.close();
  assert.equal(draft().base, "one\ntwo\n", "the second draft still knows its base");
  ui = await start();
  await ui.click("overwrite");
  assert.equal(app.disk.get(PATH), "mine");
  assert.equal(draft(), null);
});

await test("a draft of a deleted or an already saved file", async () => {
  let ui = await start();
  ui.field.edit("mine");
  await ui.close();
  app.disk.delete(PATH);
  ui = await start();
  assert.equal(ui.field.value(), "mine");
  assert.match(ui.text(), /deleted on disk/);
  await ui.close();
  app.disk.set(PATH, "mine");
  ui = await start();
  assert.equal(ui.text(), "Save");
  assert.equal(draft(), null);
  assert.deepEqual(app.shared[DIRTY], {});
});

await test("Cmd+S and an immediate close: a save that lands leaves no notice, one that fails leaves the draft", async () => {
  let ui = await start();
  const { write } = app;
  app.write = async (...args) => { await app.cx.sleep(20); return write(...args); };
  ui.field.edit("mine");
  await ui.key();
  await ui.close();
  assert.equal(app.disk.get(PATH), "mine");
  assert.equal(app.notices.length, 0);
  assert.equal(draft(), null);
  assert.deepEqual(app.shared[DIRTY], {});
  app.write = async (...args) => { await app.cx.sleep(80); return write(...args); };
  ui = await start();
  ui.field.edit("slow");
  await ui.key();
  await ui.close();
  assert.deepEqual([app.disk.get(PATH), app.notices.length, draft()], ["slow", 0, null]);
  ui = await start();
  ui.field.edit("saved");
  await ui.key();
  ui.field.edit("saved and more");
  await ui.close();
  assert.deepEqual(draft(), { base: "saved", text: "saved and more" });
  ui = await start();
  assert.match(ui.text(), /^Your unsaved edits are back/, "the person's own save is no conflict");
  await ui.click("revert");
  await ui.close();
  app.notices = [];
  app.write = () => new Promise(() => {});
  ui = await start();
  ui.field.edit("more");
  await ui.key();
  await ui.close();
  assert.equal(draft().text, "more");
  assert.equal(app.notices.length, 1);
});

await test("Revert drops the old draft also after a newer one could not be stored", async () => {
  let ui = await start();
  ui.field.edit("mine");
  await ui.close();
  ui = await start();
  app.storageError = true;
  ui.field.edit("mine and more");
  await advance(200);
  assert.match(ui.text(), /No backup/);
  await ui.click("revert");
  assert.deepEqual([ui.field.value(), ui.text(), draft()], ["one\ntwo\n", "Save", null]);
});

await test("a draft that cannot be stored says so, also at close", async () => {
  const ui = await start();
  app.storageError = true;
  ui.field.edit("mine");
  await advance(600);
  assert.match(ui.text(), /No backup of your unsaved edits: Disk full/);
  app.storageError = false;
  await advance(3000);
  assert.equal(ui.text(), "Save", "the next poll stores it");
  assert.equal(draft().text, "mine");
  app.flushError = true;
  await ui.close();
  assert.equal(app.notices.at(-1).level, "error");
  assert.equal(app.notices.at(-1).body, "Flush failed");
});

await test("a file that is no text shows a message and no editor", async () => {
  for (const [text, message] of [[undefined, /no longer exists/], ["a\0b", /not a text file/], [Error("`herdr.readTextFile`: Text file exceeds 1 MiB"), /Herdr edits text up to 1 MiB/]]) {
    if (text === undefined) app.disk.delete(PATH);
    else app.disk.set(PATH, text);
    const ui = await start();
    assert.equal(ui.field, undefined);
    assert.match(ui.text(), message);
    await ui.close();
  }
  assert.equal(app.notices.length, 0);
  const ui = await start();
  app.disk.set(PATH, "text now");
  await advance(2000);
  assert.equal(ui.field.value(), "text now");
});

await test("a file that turns unreadable keeps the editor and its draft", async () => {
  let ui = await start();
  ui.field.edit("mine");
  app.disk.set(PATH, "a\0b");
  await advance(2000);
  assert.equal(ui.field.value(), "mine");
  assert.match(ui.text(), /not a text file/);
  await ui.close();
  ui = await start();
  assert.equal(ui.field, undefined);
  assert.match(ui.text(), /Your unsaved edits are kept/);
  await ui.close();
  assert.equal(draft().text, "mine");
  assert.deepEqual(app.shared[DIRTY], { [fileKey(PATH)]: true });
});

await test("a file on another machine is read-only", async () => {
  const ui = await start({ on: "vps" });
  assert.deepEqual(app.readOptions, { on: "vps" });
  assert.equal(ui.field.options.readonly, true);
  assert.equal(ui.text(), "Read-only, because this file is on vps");
  app.reads = 0;
  await advance(30_000);
  assert.equal(app.reads, 2, "a poll sends the whole file, so there are few");
  app.disk.set(PATH, "changed there");
  await advance(15_000);
  assert.equal(ui.field.value(), "changed there");
  app.write = () => assert.fail("a remote file must not be written here");
  await ui.key();
  await ui.close();
  assert.equal(app.notices.length, 0);
});

await test("a check and missing props draw without side effects", async () => {
  for (const checking of [true, false]) {
    app.checking = checking;
    app.props = null;
    const view = new FileEditor();
    view.init(null, app.cx);
    assert.ok(view.render(app.cx).length);
  }
  assert.deepEqual([app.reads, app.shares.length, timers.length], [0, 0, 0]);
});

console.log(`herdr-app repo-editor: ${cases} cases passed`);

#!/usr/bin/env node
// Tests the data of the Herdr app's repo-spaces sidebar mod: the repo groups,
// the checkout and folder rows that each session goes under by its own folder,
// their keys and paths, the session rows and titles, the sub-agent rows, the
// most urgent state, the count of each state, the waiting rows and the next one
// to show, the shown session, the space.move calls that make the app's order
// follow the list, and a checkout's saved sessions from cs and when they load
// again. The UI part runs only in the app:
// `just herdr-app-check` also loads the mod with `herdr-app check` when the app
// is installed.
import assert from "node:assert/strict";
import { build, moves, counts, nextWaiting, sessionTitle, paletteHint, savedSessions, savedDue, resumeArgs, ownerHint } from "../herdr-app/mods/repo-spaces/model.js";

const home = "/Users/me";
const src = `${home}/.local/src/`;
let tabs = 0;
// A space with one tab per item of `tabList`, each a list of panes given as
// { cwd, title, status, agent, branch, name, terminal, focused }.
function space(id, tabList, extra = {}) {
  const ps = [];
  const tabIds = tabList.map((panes) => {
    const tab = `tab${++tabs}`;
    for (const p of panes) {
      const n = ps.length;
      ps.push({
        pane: `${id}-p${n}`,
        terminal: p.terminal ?? `${id}-t${n}`,
        tab,
        cwd: p.cwd ?? null,
        title: p.title ?? "",
        status: p.status ?? null,
        focused: Boolean(p.focused),
        branch: p.branch ?? null,
        program: { name: p.name ?? (p.agent ? "Claude Code" : "zsh"), agent: Boolean(p.agent), icon: p.agent ? "icons/claude.svg" : "icons/shell.svg" },
      });
    }
    return { id: tab };
  });
  return {
    s: { id, name: extra.name ?? id, named: Boolean(extra.named), folder: extra.folder ?? "", machine: extra.machine ?? null, branch: extra.branch ?? null, active: Boolean(extra.active), tabs: tabIds.map((tab, n) => ({ ...tab, active: n === (extra.activeTab ?? 0) })) },
    ps,
  };
}
// One tab of agent sessions in `cwd`.
const agents = (id, cwd, titles, extra = {}) => space(id, [titles.map((title) => ({ cwd, title, agent: true, branch: "branch" in extra ? extra.branch : "main" }))], extra);
const sidebar = (list, ts = []) => build(list.map((x) => x.s), list.flatMap((x) => x.ps), ts, home);
const run = (list, ts) => sidebar(list, ts).items;
const places = (items) => items.flatMap((i) => (i.group ? i.group.places.map((x) => [i.group.label, x]) : [[null, i.place]]));
const titles = (items) => places(items).map(([g, x]) => [g, x.label, x.entries.map((e) => e.title)]);
let cases = 0;
function test(name, fn) {
  fn();
  cases++;
  if (process.env.VERBOSE) console.log(`ok ${name}`);
}

test("the search button fills the gap below the Mac window buttons", () => {
  const win = { platform: "macos", fullscreen: false };
  assert.equal(paletteHint(win, 210, "cmd-shift-p"), "⌘⇧P");
  assert.equal(paletteHint(win, 210, "cmd-P"), "⌘⇧P");
  assert.equal(paletteHint(win, 210, "cmd-p"), "⌘P");
  assert.equal(paletteHint(win, 210, "ctrl-alt-k"), "⌃⌥K");
  assert.equal(paletteHint(win, 210), "");
  assert.equal(paletteHint(win, 209, "cmd-p"), "");
  assert.equal(paletteHint(win, 159, "cmd-p"), null);
  assert.equal(paletteHint({ ...win, fullscreen: true }, 400), null);
  assert.equal(paletteHint({ platform: "linux" }, 400), null);
  assert.equal(paletteHint(null, 400), null);
});

test("a session goes under the checkout of its own folder, not under its space's first terminal", () => {
  // The reported case: a "+" tab in a space that already had a session in main,
  // where a session in feat-responsive-web-app was resumed.
  const items = run([space("sp", [
    [{ cwd: `${src}jpc/atlas/main`, branch: "main", agent: true, title: "Analyze product changes", status: "idle" }],
    [{ cwd: `${src}jpc/atlas/feat-responsive-web-app`, branch: "feat/responsive-web-app", agent: true, title: "Uncommitted changes", status: "working" }],
  ])]);
  assert.deepEqual(titles(items), [
    ["atlas", "main", ["Analyze product changes"]],
    ["atlas", "feat-responsive-web-app", ["Uncommitted changes"]],
  ]);
  assert.equal(items[0].group.places[1].branch, "feat/responsive-web-app");
});

test("repos and checkouts come in first-seen order; sessions of one folder share its row, whatever their spaces", () => {
  const { items, order } = sidebar([
    agents("a", `${src}jpc/atlas/main`, ["One"]),
    agents("b", `${src}jpc/setup/main`, ["Two"]),
    agents("c", `${src}jpc/atlas/feat-x/sub/dir`, ["Three"], { branch: "feat/x" }),
    agents("d", `${src}jpc/atlas/main/web`, ["Four"]),
  ]);
  assert.deepEqual(titles(items), [
    ["atlas", "main", ["One", "Four"]],
    ["atlas", "feat-x", ["Three"]],
    ["setup", "main", ["Two"]],
  ]);
  assert.deepEqual(order, ["a", "d", "c", "b"]);
});

test("a space with agents shows each agent, and a shell beside them gets no row", () => {
  const items = run([space("a", [[
    { cwd: `${src}jpc/atlas/main` },
    { cwd: `${src}jpc/atlas/main`, agent: true, title: "✳ Fix login redirect", status: "working" },
    { cwd: `${src}jpc/atlas/main`, title: "build", status: "done", name: "make" },
    { cwd: `${src}jpc/atlas/main`, agent: true, title: "" },
  ]])]);
  const [e1, e2, e3] = items[0].group.places[0].entries;
  assert.deepEqual([e1, e2, e3].map((e) => [e.title, e.status, e.program.icon]), [
    ["Fix login redirect", "working", "icons/claude.svg"],
    ["build", "done", "icons/shell.svg"],
    ["Claude Code", null, "icons/claude.svg"],
  ]);
  assert.equal(items[0].group.places[0].entries.length, 3);
});

test("a space with no agent shows its first terminal, and one with no terminal shows itself, under their folders", () => {
  const items = run([
    space("a", [[{ cwd: `${src}jpc/atlas/main` }, { cwd: "/tmp" }]]),
    space("n", [], { folder: `${src}jpc/atlas/feat-x`, name: "atlas" }),
    space("e", [], { name: "empty" }),
  ]);
  assert.deepEqual(titles(items), [["atlas", "main", ["zsh"]], ["atlas", "feat-x", ["atlas"]], [null, "empty", ["empty"]]]);
  const [shell, bare] = items[0].group.places.map((x) => x.entries[0]);
  assert.deepEqual([shell.pane, bare.pane, bare.space], ["a-p0", null, "n"]);
  assert.equal(items[1].place.path, null, "no folder, so no + on it");
});

test("sub-agents: the live hc terminals a session started, depth first, with their state, name and logo", () => {
  const items = run([space("a", [[{ cwd: `${src}jpc/atlas/main`, agent: true, title: "Lead", terminal: "t1", status: "working" }]])], [
    { address: "w1", parent: "t1", state: "live", name: "auth-tests", template: "claude-worker", status: "working", program: { icon: "icons/claude.svg" } },
    { address: "w2", parent: "t1", state: "live", name: null, template: "codex-worker", status: "error", program: { icon: "icons/codex.svg" } },
    { address: "w3", parent: "w1", state: "live", name: null, template: null, status: "done", program: { name: "Grok" } },
    { address: "w4", parent: "t1", state: "finished", name: "gone", status: "done" },
    { address: "w5", parent: "t9", state: "live", name: "other", status: "working" },
  ]);
  const [lead] = items[0].group.places[0].entries;
  assert.deepEqual(lead.kids.map((k) => [k.terminal, k.depth, k.title, k.status, k.program?.icon ?? null, k.pane]), [
    ["w1", 0, "auth-tests", "working", "icons/claude.svg", null],
    ["w3", 1, "Grok", "idle", null, null],
    ["w2", 0, "codex-worker", "blocked", "icons/codex.svg", null],
  ]);
});

test("a sub-agent with a pane shows under its parent with its pane's state, not on a row of its own", () => {
  const { items, order } = sidebar([
    space("a", [[{ cwd: `${src}jpc/atlas/main`, agent: true, title: "Lead", terminal: "t1", status: "idle" }]]),
    space("k", [[{ cwd: `${src}jpc/atlas/main`, agent: true, title: "Kept worker", terminal: "w1", status: "done" }]]),
  ], [{ address: "w1", parent: "t1", state: "live", name: "kept", status: "working" }]);
  const [x] = items[0].group.places;
  assert.deepEqual(x.entries.map((e) => e.title), ["Lead"]);
  assert.deepEqual(x.entries[0].kids.map((k) => [k.title, k.status, k.pane]), [["kept", "done", "k-p0"]]);
  assert.equal(x.status, "done", "a row's state counts its sub-agents");
  assert.deepEqual(order, ["a", "k"], "a space with no row of its own still has a place in the order");
});

test("folded counts, selection and waiting follow a kept worker when its parent exits", () => {
  const pane = space("k", [[{ cwd: `${src}jpc/atlas/main`, terminal: "w", title: "Worker", status: "blocked" }]], { active: true });
  const lead = agents("lead", `${src}jpc/atlas/feat-x`, ["Lead"]);
  const other = agents("other", `${src}jpc/atlas/main`, ["Other"]);
  const ts = [{ address: "w", parent: "middle", state: "live" }, { address: "middle", parent: "lead-t0", state: "live" }];
  const before = sidebar([pane, other, lead], ts);
  const group = before.items[0].group;
  assert.deepEqual([group.count, group.status, group.selected], [2, "blocked", true]);
  assert.deepEqual(group.places.map((x) => [x.label, x.count, x.status, x.selected]), [["main", 1, null, false], ["feat-x", 1, "blocked", true]]);
  assert.deepEqual(before.order, ["other", "lead", "k"]);
  assert.deepEqual(before.waiting, [["blocked", 1]]);
  ts[1].state = "finished";
  pane.ps[0].status = "done";
  const after = sidebar([pane, other, lead], ts);
  const updated = after.items[0].group;
  assert.deepEqual([updated.count, updated.status, updated.selected], [3, "done", true]);
  assert.deepEqual(updated.places.map((x) => [x.label, x.count, x.status, x.selected]), [["main", 2, "done", true], ["feat-x", 1, null, false]]);
  assert.deepEqual(after.order, ["k", "other", "lead"]);
  assert.deepEqual(after.waiting, [["done", 1]]);
  assert.equal(nextWaiting(after).row, null);
});

test("a deep chain keeps the last pane under the lead, even when that pane comes first", () => {
  const last = space("last", [[{ cwd: home, terminal: "w4096", status: "blocked" }]], { active: true });
  const lead = agents("lead", `${src}jpc/atlas/main`, ["Lead"]);
  const chain = Array.from({ length: 4096 }, (_, i) => ({
    address: `w${i + 1}`, parent: i ? `w${i}` : "lead-t0", state: "live", status: "working",
  }));
  const items = run([last, lead], chain);
  assert.deepEqual(titles(items), [["atlas", "main", ["Lead"]]]);
  const [entry] = items[0].group.places[0].entries;
  assert.equal(entry.kids.length, 4096);
  assert.equal(entry.kids.at(-1).depth, 4095);
  assert.equal(entry.kids.at(-1).selected, true);
  assert.equal(items[0].group.places[0].status, "blocked");
});

test("a row's state is the most urgent of its sessions and their sub-agents", () => {
  const items = run([
    space("a", [[{ cwd: `${src}jpc/atlas/main`, agent: true, status: "idle", terminal: "t1" }]]),
    space("b", [[{ cwd: `${src}jpc/atlas/main`, agent: true, status: "working" }]]),
  ], [{ address: "w1", parent: "t1", state: "live", status: "blocked" }]);
  assert.equal(items[0].group.places[0].status, "blocked");
});

test("outside src: a row per root folder and branch, from a subfolder too; a named space goes by its own folder", () => {
  const dot = "/Users/me/.dotfiles";
  const items = run([
    agents("a", dot, ["One"], { name: ".dotfiles" }),
    agents("b", `${dot}/scripts`, ["Two"], { name: ".dotfiles" }),
    agents("c", dot, ["Three"], { name: ".dotfiles", branch: "feat/x" }),
    agents("n", "/Users/me/work/project", ["Four"], { name: "me", named: true }),
    agents("h", home, ["Five"], { name: "~", branch: null }),
    agents("t", "/tmp", ["Six"], { name: "tmp", branch: null }),
  ]);
  assert.deepEqual(items.map((i) => [i.place.key, i.place.label, i.place.branch, i.place.path, i.place.entries.map((e) => e.title)]), [
    ["dir:/Users/me/.dotfiles:main", ".dotfiles", "main", dot, ["One", "Two"]],
    ["dir:/Users/me/.dotfiles:feat/x", ".dotfiles", "feat/x", dot, ["Three"]],
    ["dir:/Users/me/work/project:main", "project", "main", "/Users/me/work/project", ["Four"]],
    ["dir:/Users/me:", "~", null, home, ["Five"]],
    ["dir:/tmp:", "tmp", null, "/tmp", ["Six"]],
  ]);
});

test("a repo with a folder of its own name inside, or a home of that name, still reads as the repo", () => {
  const items = run([
    agents("a", "/Users/me/atlas", ["A"], { name: "atlas" }),
    agents("b", "/Users/me/atlas/atlas/models", ["B"], { name: "atlas" }),
    agents("c", "/Users/me/work/me/src", ["C"], { name: "me" }),
  ]);
  assert.deepEqual(items.map((i) => [i.place.path, i.place.entries.map((e) => e.title)]), [["/Users/me/atlas", ["A", "B"]], ["/Users/me/work/me", ["C"]]]);
});

test("a named space keeps its folder when another space uses an ancestor", () => {
  const items = run([agents("a", "/tmp", ["A"]), agents("b", "/tmp/project", ["B"], { named: true })]);
  assert.deepEqual(items.map((i) => i.place.path), ["/tmp", "/tmp/project"]);
});

test("a remote space keeps a row of its own, and its + starts on its machine", () => {
  const items = run([
    agents("r", `${src}jpc/atlas/main`, ["Remote"], { machine: "box", name: "atlas" }),
    agents("l", `${src}jpc/atlas/main`, ["Local"]),
  ]);
  assert.deepEqual(items.map((i) => (i.group ? `repo:${i.group.label}` : [i.place.key, i.place.label, i.place.machine, i.place.path])), [
    ["id:r", "atlas", "box", `${src}jpc/atlas/main`],
    "repo:atlas",
  ]);
  assert.equal(items[1].group.places[0].machine, "");
});

test("paths: a repo starts new sessions in its main or master checkout, else its first; a checkout in itself", () => {
  const items = run([
    agents("a", `${src}jpc/atlas/feat-x/sub`, ["A"]),
    agents("b", `${src}jpc/atlas/master/web`, ["B"]),
    agents("c", `${src}jpc/setup/feat-y`, ["C"]),
  ]);
  assert.deepEqual(items.map((i) => [i.group.path, i.group.places.map((x) => x.path)]), [
    [`${src}jpc/atlas/master`, [`${src}jpc/atlas/feat-x`, `${src}jpc/atlas/master`]],
    [`${src}jpc/setup/feat-y`, [`${src}jpc/setup/feat-y`]],
  ]);
});

test("a repo folder itself and a folder beside src are not checkouts", () => {
  const items = run([agents("p", `${src}jpc/atlas`, ["P"], { name: "atlas" }), agents("o", "/Users/me/.local/srcx/jpc/atlas/main", ["O"], { name: "main" })]);
  assert.ok(items.every((i) => i.place), "no groups");
});

test("keys never repeat across rows, so one click folds one row", () => {
  const items = run([
    agents("a", `${src}jpc/atlas/main`, ["A"]),
    agents("b", `${src}jpc/web/main`, ["B"]),
    agents("c", "/Users/me/.dotfiles", ["C"], { name: ".dotfiles" }),
    agents("d", "/Users/me/.dotfiles", ["D"], { name: ".dotfiles", branch: "x" }),
    agents("r", "/srv/api", ["R"], { machine: "box" }),
    agents("s", "/srv/api", ["S"], { machine: "box" }),
  ]);
  const keys = [...items.filter((i) => i.group).map((i) => i.group.key), ...places(items).map(([, x]) => x.key)];
  assert.deepEqual(keys, ["jpc/atlas", "jpc/web", "repo:jpc/atlas/main", "repo:jpc/web/main", "dir:/Users/me/.dotfiles:main", "dir:/Users/me/.dotfiles:x", "id:r", "id:s"]);
});

test("two owners with one repo name show as owner/repo", () => {
  const items = run([agents("a", `${src}jpc/api/main`, ["A"]), agents("b", `${src}acme/api/main`, ["B"]), agents("c", `${src}jpc/web/main`, ["C"])]);
  assert.deepEqual(items.map((i) => i.group.label), ["jpc/api", "acme/api", "web"]);
});

test("the shown session: the focused one of the shown space, else its first; and the rows over it", () => {
  const focused = run([
    agents("a", `${src}jpc/atlas/main`, ["A"]),
    space("b", [[{ cwd: `${src}jpc/atlas/main`, agent: true, title: "B1" }, { cwd: `${src}jpc/atlas/feat-x`, agent: true, title: "B2", focused: true }]], { active: true }),
  ]);
  const flat = places(focused).flatMap(([, x]) => x.entries.map((e) => [e.title, e.selected]));
  assert.deepEqual(flat, [["A", false], ["B1", false], ["B2", true]]);
  assert.deepEqual(focused[0].group.places.map((x) => x.selected), [false, true]);
  assert.equal(focused[0].group.selected, true);
  const first = run([space("b", [[{ cwd: `${src}jpc/atlas/main`, agent: true, title: "B1" }, { cwd: `${src}jpc/atlas/main`, agent: true, title: "B2" }]], { active: true })]);
  assert.deepEqual(first[0].group.places[0].entries.map((e) => e.selected), [true, false]);
});

test("outside src, a session in a later tab goes under the known root folder that holds it, never under home", () => {
  const items = run([
    space("h", [[{ cwd: home, branch: "main", agent: true, title: "Home" }]], { name: "~" }),
    space("a", [
      [{ cwd: "/Users/me/.dotfiles", branch: "main" }],
      [{ cwd: "/Users/me/work/proj/sub", branch: "main", agent: true, title: "Sub" }],
      [{ cwd: "/Users/me/notes", branch: "main", agent: true, title: "Notes" }],
    ], { name: ".dotfiles" }),
    agents("b", "/Users/me/work/proj", ["Proj"], { name: "proj" }),
  ]);
  assert.deepEqual(items.map((i) => [i.place.key, i.place.entries.map((e) => e.title)]), [
    ["dir:/Users/me:main", ["Home"]],
    ["dir:/Users/me/work/proj:main", ["Sub", "Proj"]],
    ["dir:/Users/me/notes:main", ["Notes"]],
  ]);
});

test("the shown session is in the space's shown tab, also when a shell there has the focus", () => {
  const items = run([space("s", [
    [{ cwd: `${src}jpc/atlas/main`, agent: true, title: "X" }],
    [{ cwd: `${src}jpc/atlas/main`, agent: true, title: "Y" }, { cwd: `${src}jpc/atlas/main`, focused: true }],
  ], { active: true, activeTab: 1 })]);
  assert.deepEqual(items[0].group.places[0].entries.map((e) => [e.title, e.selected]), [["X", false], ["Y", true]]);
});

test("a kept sub-agent in a space of its own: its space follows its parent's, and its row is the shown one", () => {
  const sp = [
    space("a", [[{ cwd: `${src}jpc/atlas/main`, agent: true, title: "Lead", terminal: "t1" }]]),
    space("k", [[{ cwd: `${src}jpc/atlas/main`, agent: true, title: "Kept", terminal: "w1" }]], { active: true }),
    agents("b", `${src}jpc/setup/main`, ["Other"]),
  ];
  const { items, order } = sidebar([sp[0], sp[2], sp[1]], [{ address: "w1", parent: "t1", state: "live", name: "kept", status: "working" }]);
  assert.deepEqual(order, ["a", "k", "b"]);
  const [lead] = items[0].group.places[0].entries;
  assert.deepEqual(lead.kids.map((k) => [k.title, k.space, k.selected]), [["kept", "k", true]]);
  assert.equal(lead.selected, false);
  assert.equal(items[0].group.places[0].selected, true);
  assert.equal(items[0].group.selected, true);
});

test("a kept terminal without agent status can be selected in its own tab", () => {
  const items = run([space("a", [
    [{ cwd: home, agent: true, terminal: "t1" }],
    [{ cwd: home, terminal: "w1", focused: true }],
  ], { active: true, activeTab: 1 })], [{ address: "w1", parent: "t1", state: "live" }]);
  const place = items[0].place;
  assert.equal(place.entries[0].kids[0].selected, true);
  assert.equal(place.selected, true);
});

test("a title that names only a place or the terminal falls back to the program", () => {
  const p = (title) => ({ title, terminal: "t7", program: { name: "Claude Code" } });
  assert.equal(sessionTitle(p("✳ Port herdr sessions")), "Port herdr sessions");
  assert.equal(sessionTitle(p("~/.local/src/jpc/atlas/main")), "Claude Code");
  assert.equal(sessionTitle(p("/tmp")), "Claude Code");
  assert.equal(sessionTitle(p("me@host: ~")), "Claude Code");
  assert.equal(sessionTitle(p("t7")), "Claude Code");
  assert.equal(sessionTitle(p("⠋ ")), "Claude Code");
  assert.equal(sessionTitle({ title: "", program: null }), "agent");
});

test("urgent: blocked > done > working > idle", () => {
  const urgent = (states) => run([space("s", [states.map((status) => ({ cwd: home, agent: true, status }))])])[0].place.status;
  assert.equal(urgent(["idle", "working", "done"]), "done");
  assert.equal(urgent(["done", "blocked", "working"]), "blocked");
  assert.equal(urgent(["idle", null]), "idle");
  assert.equal(urgent([null]), null);
  assert.equal(urgent([]), null);
});

test("counts: each state's count, most urgent first, none for a state not there", () => {
  const herd = (...statuses) => counts(statuses.map((status) => ({ status })));
  assert.deepEqual(herd("working", "done", null, "working", "idle", "blocked"), [["blocked", 1], ["done", 1], ["working", 2], ["idle", 1]]);
  assert.deepEqual(herd("working", null), [["working", 1]]);
  assert.deepEqual(counts([]), []);
});

test("a session's herd: its sub-agents at all depths, by state", () => {
  const items = run([space("a", [[{ cwd: `${src}jpc/atlas/main`, agent: true, title: "Lead", terminal: "t1", status: "idle" }]])], [
    { address: "w1", parent: "t1", state: "live", status: "working" },
    { address: "w2", parent: "w1", state: "live", status: "working" },
    { address: "w3", parent: "w2", state: "live", status: "error" },
    { address: "w4", parent: "t1", state: "live", status: "done" },
  ]);
  const [lead] = items[0].group.places[0].entries;
  assert.deepEqual(counts(lead.kids), [["blocked", 1], ["working", 2], ["idle", 1]]);
});

// Sessions A (done) and B (blocked) in atlas, C (working) with a blocked
// sub-agent K in setup, then D (done) in /tmp; `active` is the shown space.
const waitingList = (active) => sidebar([
  space("a", [[{ cwd: `${src}jpc/atlas/main`, agent: true, title: "A", status: "done" }]], { active: active === "a" }),
  space("b", [[{ cwd: `${src}jpc/atlas/main`, agent: true, title: "B", status: "blocked" }]], { active: active === "b" }),
  space("c", [[{ cwd: `${src}jpc/setup/main`, agent: true, title: "C", status: "working", terminal: "tc" }]], { active: active === "c" }),
  space("d", [[{ cwd: "/tmp", agent: true, title: "D", status: "done" }]], { active: active === "d", name: "tmp" }),
], [{ address: "k", parent: "tc", state: "live", name: "K", status: "error" }]);

test("open folders: the local checkouts and folders with sessions, ~/.dotfiles too, never a remote one", () => {
  const { open } = sidebar([
    agents("a", `${src}jpc/atlas/feat-x/web`, ["A"]),
    agents("d", `${home}/.dotfiles`, ["D"], { name: ".dotfiles" }),
    agents("r", `${src}jpc/atlas/main`, ["R"], { machine: "box", name: "atlas" }),
  ]);
  assert.deepEqual(open, [`${src}jpc/atlas/feat-x`, `${home}/.dotfiles`]);
});

test("waiting: the blocked and the done sessions and sub-agents, blocked first", () => {
  assert.deepEqual(waitingList(null).waiting, [["blocked", 2], ["done", 2]]);
  assert.deepEqual(sidebar([agents("a", `${src}jpc/atlas/main`, ["A"])]).waiting, []);
});

test("nextWaiting: the next blocked row after the shown one in list order, wrapping, sub-agents included", () => {
  const next = (active) => nextWaiting(waitingList(active)).row?.title ?? null;
  assert.equal(next(null), "B", "with none shown, the first blocked one");
  assert.equal(next("b"), "K");
  assert.equal(next("c"), "K");
  assert.equal(next("d"), "B");
});

test("nextWaiting: terminal.peek keeps the shown session, so the next jump starts after the sub-agent it showed", () => {
  // B (blocked), then C (working) with blocked workers K1 and K2 that have no pane.
  const list = (active) => sidebar([
    space("b", [[{ cwd: `${src}jpc/atlas/main`, agent: true, title: "B", status: "blocked" }]], { active: active === "b" }),
    space("c", [[{ cwd: `${src}jpc/setup/main`, agent: true, title: "C", status: "working", terminal: "tc" }]], { active: active === "c" }),
  ], [
    { address: "k1", parent: "tc", state: "live", name: "K1", status: "error" },
    { address: "k2", parent: "tc", state: "live", name: "K2", status: "error" },
  ]);
  const seen = [];
  let active = "c", jump = null;
  for (let i = 0; i < 4; i++) {
    const next = nextWaiting(list(active), jump);
    seen.push(next.row.title);
    jump = next.jump;
    // pane.focus shows a row's space; terminal.peek leaves the shown one.
    if (next.row.pane) active = next.row.space;
  }
  assert.deepEqual(seen, ["K1", "K2", "B", "K1"]);
  const toK1 = nextWaiting(list("c")).jump;
  assert.equal(nextWaiting(list("b"), toK1).row.title, "K1", "once another session shows, the jump starts after it again");
});

test("nextWaiting: with no other blocked row, the next done one; null when only the shown one waits", () => {
  const list = (active, statuses) => sidebar(statuses.map((status, n) => space(`s${n}`, [[{ cwd: `${src}jpc/atlas/main`, agent: true, title: `S${n}`, status }]], { active: active === n })));
  const next = (active, statuses) => nextWaiting(list(active, statuses)).row?.title ?? null;
  assert.equal(next(0, ["done", "done", "working"]), "S1");
  assert.equal(next(1, ["done", "done", "working"]), "S0");
  assert.equal(next(2, ["done", "done", "working"]), "S0");
  assert.equal(next(0, ["blocked", "working", "done"]), "S2");
  assert.equal(next(0, ["blocked", "working", "idle"]), null);
  assert.equal(next(0, ["working", "idle"]), null);
});

test("resumeArgs: a Codex session names its account, as both can own one thread", () => {
  assert.deepEqual(resumeArgs({ kind: "x", target: "0194", profile: "codex-reserve" }), ["cs", "--here", "--session", "0194", "--codex-reserve"]);
  assert.deepEqual(resumeArgs({ kind: "x", target: "0194", profile: "codex" }), ["cs", "--here", "--session", "0194", "--codex"]);
  assert.deepEqual(resumeArgs({ kind: "r", target: "/h/a.jsonl", profile: "mode1" }, "/bin/cs"), ["/bin/cs", "--here", "--session", "/h/a.jsonl"]);
});

test("ownerHint: no hint for the default home, primary Codex and agy", () => {
  assert.equal(ownerHint("default", "claude"), "");
  assert.equal(ownerHint("codex", "codex"), "");
  assert.equal(ownerHint("agy", "agy"), "");
  assert.equal(ownerHint("agy", "claude"), "agy");
  assert.equal(ownerHint("/Users/me/.claude-default", "claude"), ".claude-default");
});

test("savedSessions: cs's TSV lines in its order, with no blank or short line, at most 10", () => {
  const line = (n, tool = "claude") => [n % 2 ? "x" : "r", `t${n}`, tool, `p${n}`, `${n}m`, "/repo/main", `Title ${n}`].join("\t");
  const out = ["", line(1, "codex"), "r\tshort\tclaude", "   ", line(2), "\t\t\t\t\t\t", line(3, "agy"), ""].join("\n");
  assert.deepEqual(savedSessions(out), [
    { kind: "x", target: "t1", tool: "codex", profile: "p1", age: "1m", folder: "/repo/main", title: "Title 1" },
    { kind: "r", target: "t2", tool: "claude", profile: "p2", age: "2m", folder: "/repo/main", title: "Title 2" },
    { kind: "x", target: "t3", tool: "agy", profile: "p3", age: "3m", folder: "/repo/main", title: "Title 3" },
  ]);
  const many = Array.from({ length: 12 }, (_, n) => line(n + 1)).join("\n");
  assert.deepEqual(savedSessions(many).map((s) => s.target), ["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8", "t9", "t10"]);
  assert.deepEqual(savedSessions(""), []);
  assert.equal(savedSessions("r\tt1\tclaude\tdefault\t5m\t/repo\t").at(0).title, "", "an empty title keeps its row");
});

test("savedDue: a place's saved list loads first, again when its live sessions change, else 30 s after the last load ends", () => {
  assert.equal(savedDue(null, "p1", 0), true, "the eye turned on");
  const loading = { live: "p1", loading: true, at: 0 };
  assert.equal(savedDue(loading, "p1", 60_000), false, "one load per place in flight");
  assert.equal(savedDue(loading, "p1 p2", 1), true, "a new live session starts a newer load");
  const loaded = { live: "p1", loading: false, at: 1_000 };
  assert.equal(savedDue(loaded, "p1", 30_999), false);
  assert.equal(savedDue(loaded, "p1", 31_000), true);
  assert.equal(savedDue(loaded, "p2", 1_001), true);
});

test("moves: none when in order, one for a space out of its block", () => {
  assert.deepEqual(moves(["a", "b", "c"], ["a", "b", "c"]), []);
  assert.deepEqual(moves(["a", "b", "c", "d"], ["a", "c", "b", "d"]), [{ id: "c", index: 2 }]);
});

test("moves, applied as the app applies them, give the target order", () => {
  const ids = ["a", "b", "c", "d", "e", "f"];
  for (let seed = 1; seed <= 200; seed++) {
    const target = [...ids];
    let x = seed;
    for (let i = target.length - 1; i > 0; i--) {
      x = (x * 1103515245 + 12345) % 2147483648;
      const j = x % (i + 1);
      [target[i], target[j]] = [target[j], target[i]];
    }
    const now = [...ids];
    for (const { id, index } of moves(ids, target)) now.splice(index - 1, 0, ...now.splice(now.indexOf(id), 1));
    assert.deepEqual(now, target, `seed ${seed}`);
  }
});

console.log(`herdr-app repo-spaces: ${cases} cases passed`);

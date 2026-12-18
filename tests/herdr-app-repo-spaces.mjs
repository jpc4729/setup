#!/usr/bin/env node
import assert from "node:assert/strict";
import { build, reorder, moves, counts, nextWaiting, paletteHint, freshProfiles, savedSessions, liveSessionKey, savedDue, resumeArgs, ownerHint } from "../herdr-app/mods/repo-spaces/model.js";

const home = "/Users/me";
const src = `${home}/.local/src/`;
const atlas = `${src}jpc/atlas`;
const main = `${atlas}/main`;
const setup = `${src}jpc/setup/main`;

// Herdr reports a space's tabs and its terminal panes separately.
function space(id, tabList, { activeTab = 0, ...props } = {}) {
  const ps = [];
  const tabs = tabList.map((panes, index) => {
    const tab = `${id}-tab${index}`;
    for (const { agent, ...pane } of panes) {
      const n = ps.length;
      ps.push({
        tab, pane: `${id}-p${n}`, terminal: `${id}-t${n}`, status: null,
        program: { agent, name: agent ? "Claude Code" : "zsh" },
        ...pane,
      });
    }
    return { id: tab, active: index === activeTab };
  });
  return { s: { id, name: id, tabs, ...props }, ps };
}

function agent(id, cwd, { branch = "main", status = null, ...props } = {}) {
  return space(id, [[{ cwd, branch, status, title: id, agent: true }]], props);
}

const sidebar = (list, ts = [], order) => build(list.map((x) => x.s), list.flatMap((x) => x.ps), ts, home, order);
const run = (list, ts) => sidebar(list, ts).items;
const titles = (items) => items.flatMap(({ group, place }) =>
  (group?.places ?? [place]).map((x) => [group?.label ?? null, x.label, x.entries.map((e) => e.title)]));
let cases = 0;
function test(name, fn) {
  fn();
  cases++;
  if (process.env.VERBOSE) console.log(`ok ${name}`);
}

test("the windowed Mac sidebar shows the palette shortcut outside the rail", () => {
  const win = { platform: "macos", fullscreen: false };
  assert.equal(paletteHint(win, 210, "cmd-shift-p"), "⌘⇧P");
  assert.equal(paletteHint(win, 210, "cmd-P"), "⌘⇧P");
  assert.equal(paletteHint(win, 159, "cmd-p"), null);
  assert.equal(paletteHint({ ...win, fullscreen: true }, 400), null);
});

test("each tab follows its own checkout and a focused shell leaves its tab's agent selected", () => {
  const items = run([space("sp", [
    [{ cwd: main, agent: true, title: "Review" }],
    [{ cwd: `${atlas}/feat-x`, branch: "feat/x", agent: true, title: "Fix" }, { cwd: main, focused: true }],
  ], { active: true, activeTab: 1 })]);
  assert.deepEqual(titles(items), [["atlas", "main", ["Review"]], ["atlas", "feat-x", ["Fix"]]]);
  const [first, second] = items[0].group.places;
  assert.equal(second.branch, "feat/x");
  assert.equal(second.key, "repo:jpc/atlas/feat-x", "the saved list reopens under its stored checkout key");
  assert.deepEqual([first.selected, second.selected], [false, true]);
});

test("sessions share checkouts in first-seen order and space.move uses one-based positions", () => {
  const { items, order } = sidebar([
    agent("A", main),
    agent("B", setup),
    agent("C", `${atlas}/feat-x/sub`, { branch: "feat/x" }),
    agent("D", `${main}/web`),
  ]);
  assert.deepEqual(titles(items), [
    ["atlas", "main", ["A", "D"]],
    ["atlas", "feat-x", ["C"]],
    ["setup", "main", ["B"]],
  ]);
  assert.deepEqual(order, ["A", "D", "C", "B"]);
  assert.deepEqual(moves(["A", "B", "C", "D"], order), [{ id: "D", index: 2 }, { id: "C", index: 3 }]);
});

test("dragging siblings keeps children together and restores the order after space.move", () => {
  const split = space("AB", [[{ cwd: main, title: "A", status: "blocked" }], [{ cwd: "/tmp", title: "B", agent: true }]]);
  const feature = agent("C", `${atlas}/feat`), lead = agent("D", main, { status: "blocked" });
  const remote = agent("Remote", main, { machine: "box" });
  const list = [feature, split, lead, remote];
  const ts = [{ address: "kid", parent: "D-t0", state: "live", name: "Child" }];
  const drag = (from, to, saved) => reorder(sidebar(list, ts, saved).siblings, from, to);
  assert.equal(drag("repo-jpc/atlas", "place-id:Remote"), null);
  assert.equal(drag("session-D-p0", "session-C-p0"), null);
  let order = drag("repo-jpc/atlas", "place-dir:/tmp:");
  order = drag("place-repo:jpc/atlas/main", "place-repo:jpc/atlas/feat", order);
  order = drag("session-D-p0", "session-AB-p0", order);
  const view = sidebar(list, ts, order);
  assert.deepEqual(view.rows.map((row) => row.title), ["B", "D", "Child", "A", "C", "Remote"]);
  assert.equal(nextWaiting(view).row.title, "D");
  assert.deepEqual(view.order, ["AB", "D", "C", "Remote"]);
  assert.deepEqual(sidebar([split, lead, feature, remote], ts, order).order, view.order);
});

test("a local drop preserves the pane order of an unavailable machine", () => {
  const box = space("box/remote", [[{ agent: true, title: "A" }, { agent: true, title: "B" }]], { machine: "box" });
  const local = [agent("one", main), agent("two", setup)];
  const all = [...local, box];
  const saved = reorder(sidebar(all).siblings, "session-box/remote-p1", "session-box/remote-p0");
  const order = reorder(sidebar(local).siblings, "repo-jpc/setup", "repo-jpc/atlas", saved);
  assert.deepEqual(sidebar(all, [], order).rows.map((r) => r.title), ["two", "one", "B", "A"]);
});

test("a split shows agent titles and the focused agent takes precedence", () => {
  const { rows, shown } = sidebar([space("a", [[
    { cwd: main },
    { cwd: main, title: "✳ Fix login redirect", status: "working" },
    { cwd: main, agent: true, title: "~/.local/src", focused: true },
  ]], { active: true })]);
  assert.deepEqual(rows.map((e) => e.title), ["Fix login redirect", "Claude Code"]);
  assert.equal(shown.pane, "a-p2");
});

test("spaces without agents remain reachable through their first terminal or the space itself", () => {
  const items = run([
    space("a", [[{ cwd: main }, { cwd: "/tmp" }]]),
    space("n", [], { folder: `${atlas}/feat-x`, name: "atlas" }),
    space("e", [], { name: "empty" }),
  ]);
  assert.deepEqual(titles(items), [["atlas", "main", ["zsh"]], ["atlas", "feat-x", ["atlas"]], [null, "empty", ["empty"]]]);
  const [shell, bare] = items[0].group.places.map((x) => x.entries[0]);
  assert.deepEqual([shell.pane, bare.pane, bare.space], ["a-p0", null, "n"]);
  assert.equal(items[1].place.path, null, "no folder, so no + on it");
});

test("live workers appear depth first and a blocked worker takes priority in a folded checkout", () => {
  const { items } = sidebar([agent("Lead", main, { status: "working" })], [
    { address: "w1", parent: "Lead-t0", state: "live", name: "auth-tests", status: "working" },
    { address: "w2", parent: "Lead-t0", state: "live", template: "codex-worker", status: "error" },
    { address: "w3", parent: "w1", state: "live", program: { name: "Grok" }, status: "done" },
    { address: "w4", parent: "Lead-t0", state: "live", name: "review", status: "working" },
    { address: "w5", parent: "Lead-t0", state: "finished", name: "gone" },
  ]);
  const [place] = items[0].group.places;
  const { kids } = place.entries[0];
  assert.deepEqual(kids.map((k) => [k.depth, k.title, k.status]), [
    [0, "auth-tests", "working"],
    [1, "Grok", "idle"],
    [0, "codex-worker", "blocked"],
    [0, "review", "working"],
  ]);
  assert.deepEqual(counts(kids), [["blocked", 1], ["working", 2], ["idle", 1]]);
  assert.equal(place.status, "blocked");
});

test("a kept worker follows its parent in space order and uses its pane's status", () => {
  const { items, order, shown } = sidebar([
    agent("Lead", main),
    agent("Other", setup),
    agent("Worker", main, { status: "done", active: true }),
  ], [{ address: "Worker-t0", parent: "Lead-t0", state: "live", status: "working" }]);
  assert.deepEqual(order, ["Lead", "Worker", "Other"]);
  assert.deepEqual(titles(items), [["atlas", "main", ["Lead"]], ["setup", "main", ["Other"]]]);
  assert.deepEqual([shown.space, shown.pane, shown.status], ["Worker", "Worker-p0", "done"]);
});

test("dragging a repo keeps a remote worker nested without moving its space", () => {
  const list = [agent("A", main), agent("B", setup), agent("Other", main, { machine: "box" })];
  const ts = [{ address: "Other-t0", parent: "B-t0", state: "live" }];
  const saved = reorder(sidebar(list, ts).siblings, "repo-jpc/setup", "repo-jpc/atlas");
  const { rows, order } = sidebar(list, ts, saved);
  assert.equal(rows[0].kids[0].space, "Other");
  assert.deepEqual(order, ["B", "A", "Other"]);
  assert.deepEqual(moves(["A", "B", "Other"], order), [{ id: "B", index: 1 }]);
});

test("folded counts, selection and waiting follow a kept worker when its parent exits", () => {
  const worker = agent("Worker", main, { status: "blocked", active: true });
  const spaces = [worker, agent("Other", main), agent("Lead", `${atlas}/feat-x`)];
  const terminals = [
    { address: "Worker-t0", parent: "middle", state: "live" },
    { address: "middle", parent: "Lead-t0", state: "live" },
  ];
  const before = sidebar(spaces, terminals);
  const summary = (group) => group.places.map((x) => [x.label, x.count, x.status, x.selected]);
  const group = before.items[0].group;
  assert.deepEqual([group.count, group.status, group.selected], [2, "blocked", true]);
  assert.deepEqual(summary(group), [["main", 1, null, false], ["feat-x", 1, "blocked", true]]);
  assert.deepEqual(before.waiting, [["blocked", 1]]);

  terminals[1].state = "finished";
  worker.ps[0].status = "done";
  const after = sidebar(spaces, terminals);
  const updated = after.items[0].group;
  assert.deepEqual([updated.count, updated.status, updated.selected], [3, "done", true]);
  assert.deepEqual(summary(updated), [["main", 2, "done", true], ["feat-x", 1, null, false]]);
  assert.deepEqual(after.order, ["Worker", "Other", "Lead"]);
  assert.deepEqual(after.waiting, [["done", 1]]);
  assert.equal(nextWaiting(after).row, null);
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

test("outside src, each root and branch keeps its own saved sessions and fold state", () => {
  const dot = `${home}/.dotfiles`;
  const items = run([
    agent("A", dot, { name: ".dotfiles" }),
    agent("B", `${dot}/scripts`, { name: ".dotfiles" }),
    agent("C", dot, { name: ".dotfiles", branch: "feat/x" }),
    agent("D", `${dot}/scripts`, { named: true }),
  ]);
  assert.deepEqual(titles(items), [
    [null, ".dotfiles", ["A", "B"]],
    [null, ".dotfiles", ["C"]],
    [null, "scripts", ["D"]],
  ]);
  assert.deepEqual(items.map(({ place }) => place.key), [
    "dir:/Users/me/.dotfiles:main", "dir:/Users/me/.dotfiles:feat/x", "dir:/Users/me/.dotfiles/scripts:main",
  ]);
});

test("later tabs use the known project root and keep unrelated folders separate from home", () => {
  const project = `${home}/work/proj`;
  const items = run([
    agent("Home", home, { name: "~" }),
    space("a", [
      [{ cwd: `${home}/.dotfiles` }],
      [{ cwd: `${project}/sub`, branch: "main", agent: true, title: "Sub" }],
      [{ cwd: `${home}/notes`, branch: "main", agent: true, title: "Notes" }],
    ], { name: ".dotfiles" }),
    agent("Proj", project, { name: "proj" }),
  ]);
  assert.deepEqual(titles(items), [
    [null, "~", ["Home"]],
    [null, "proj", ["Sub", "Proj"]],
    [null, "notes", ["Notes"]],
  ]);
});

test("remote spaces keep their machine and only local folders count as open", () => {
  const { items, open } = sidebar([
    agent("Remote", main, { machine: "box", name: "atlas" }),
    agent("Local", `${atlas}/feat-x/web`),
    agent("Dot", `${home}/.dotfiles`, { name: ".dotfiles" }),
  ]);
  assert.deepEqual([items[0].place.machine, items[0].place.path], ["box", main]);
  assert.deepEqual(open, [`${atlas}/feat-x`, `${home}/.dotfiles`]);
});

test("a repo opens its primary checkout when available, otherwise its first checkout", () => {
  const items = run([
    agent("A", `${atlas}/feat-x/sub`),
    agent("B", `${atlas}/master/web`),
    agent("C", `${src}jpc/setup/feat-y`),
  ]);
  assert.deepEqual(items.map(({ group }) => group.path), [`${atlas}/master`, `${src}jpc/setup/feat-y`]);
});

test("the owner disambiguates repositories with the same name", () => {
  const items = run([agent("A", main), agent("B", `${src}acme/atlas/main`), agent("C", setup)]);
  assert.deepEqual(items.map(({ group }) => group.label), ["jpc/atlas", "acme/atlas", "setup"]);
});

test("waiting jumps visit blocked rows first and advance after a worker preview leaves focus unchanged", () => {
  const list = (active) => sidebar([
    agent("Done", main, { status: "done" }),
    agent("Blocked", main, { status: "blocked", active: active === "Blocked" }),
    agent("Lead", setup, { status: "working", active: active === "Lead" }),
  ], [
    { address: "K1", parent: "Lead-t0", state: "live", status: "error" },
    { address: "K2", parent: "Lead-t0", state: "live", status: "error" },
  ]);
  const lead = list("Lead");
  assert.deepEqual(lead.waiting, [["blocked", 3], ["done", 1]]);
  assert.equal(nextWaiting(list()).row.title, "Blocked");
  const first = nextWaiting(lead);
  const second = nextWaiting(lead, first.jump);
  assert.equal(first.row.terminal, "K1");
  assert.equal(second.row.terminal, "K2");
  assert.equal(nextWaiting(lead, second.jump).row.title, "Blocked");
  assert.equal(nextWaiting(list("Blocked"), first.jump).row.terminal, "K1", "changing focus resets the preview");
});

test("the next finished agent is selected when only the shown agent is blocked", () => {
  const list = sidebar([
    agent("A", main, { status: "done" }),
    agent("B", main, { status: "blocked", active: true }),
    agent("C", main, { status: "done" }),
  ]);
  assert.equal(nextWaiting(list).row.title, "C");
});

test("saved sessions resume with the correct owner even when Codex accounts share a thread", () => {
  const [reserve, primary, claude] = savedSessions([
    "x\t0194\tcodex\tcodex-reserve\t1m\t/repo\tReview",
    "x\t0194\tcodex\tcodex\t2m\t/repo\tReview",
    "r\t/h/a.jsonl\tclaude\tmode1\t3m\t/repo\tFix login",
  ].join("\n"));
  assert.deepEqual(resumeArgs(reserve), ["cs", "--here", "--session", "0194", "--codex-reserve"]);
  assert.deepEqual(resumeArgs(primary), ["cs", "--here", "--session", "0194", "--codex"]);
  assert.equal(claude.title, "Fix login");
  assert.deepEqual(resumeArgs(claude, "/bin/cs"), ["/bin/cs", "--here", "--session", "/h/a.jsonl"]);
});

test("ownerHint: no hint for the default home, primary Codex and agy", () => {
  assert.equal(ownerHint("default", "claude"), "");
  assert.equal(ownerHint("codex", "codex"), "");
  assert.equal(ownerHint("agy", "agy"), "");
  assert.equal(ownerHint("agy", "claude"), "agy");
  assert.equal(ownerHint("/Users/me/.claude-default", "claude"), ".claude-default");
});

test("the ten newest valid saved sessions keep cs order, including untitled sessions", () => {
  const lines = Array.from({ length: 11 }, (_, i) => `a\tt${i + 1}\tagy\tagy\t${i + 1}m\t/repo\t`);
  const saved = savedSessions(["r\tshort\tclaude", "", ...lines].join("\n"));
  assert.deepEqual(saved[0], { kind: "a", target: "t1", tool: "agy", profile: "agy", age: "1m", folder: "/repo", title: "" });
  assert.deepEqual(saved.map((s) => s.target), ["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8", "t9", "t10"]);
});

test("the popup gets the original profile list only while it is fresh", () => {
  const tsv = "team\tTeam\tclaude\t12%\t34%\t1h\t1\n";
  const cached = { tsv, at: 1_000 };
  assert.equal(freshProfiles(null, 0), null);
  assert.equal(freshProfiles(cached, 999), null);
  assert.equal(freshProfiles(cached, 30_999), tsv);
  assert.equal(freshProfiles(cached, 31_000), null);
});

test("saved sessions reload on live changes or 30 seconds after the last load finishes", () => {
  const session = agent("Claude", main);
  const key = () => liveSessionKey(sidebar([session]).rows);
  const live = key();
  assert.equal(savedDue(null, live, 0), true, "the eye turned on");
  const loading = { live, loading: true, at: 0 };
  assert.equal(savedDue(loading, key(), 60_000), false, "one load per place in flight");
  const loaded = { live, loading: false, at: 1_000 };
  assert.equal(savedDue(loaded, key(), 30_999), false);
  assert.equal(savedDue(loaded, key(), 31_000), true);
  session.ps[0].title = "Another session";
  assert.equal(savedDue(loading, key(), 1), false, "a title change waits for the current scan");
  assert.equal(savedDue(loaded, key(), 1_001), true, "the latest title triggers the next scan");
});

console.log(`herdr-app repo-spaces: ${cases} cases passed`);

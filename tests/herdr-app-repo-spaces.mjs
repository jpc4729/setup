#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build, reorder, moves, counts, nextWaiting, paletteHint, freshProfiles, savedSessions, liveSessionKey, savedDue, resumeArgs, ownerHint, herdOpen, revealTarget, toggleHerds, gitArgv, GIT_READS, trackArgs, gitState, countParts, countTip, placeLabel, fetchArgs, CONFIG_ARGS, repoConfig, autoFetchDue, logPath, logLine, appendLog, repoLabel, gitError, opArgs, GIT_DIR_ARGS, CONFLICT_ARGS, STATUS_ARGS, STASH_ARGS, stashBranch, ago, gitActions, menuHeader, liveAgents, confirmText, doneToast, placeAt, shownPlace, keepShutAfter, configDue, newestStash, stashMoved, incomingArgs, failureAfterRead, sidebarLayout } from "../herdr-app/mods/repo-spaces/model.js";

const home = "/Users/me";
const src = `${home}/.local/src/`;
const atlas = `${src}demo/atlas`;
const main = `${atlas}/main`;
const setup = `${src}demo/setup/main`;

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

const sidebar = (list, ts = [], order, pins) => build(list.map((x) => x.s), list.flatMap((x) => x.ps), ts, home, order, pins);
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
  assert.equal(second.key, "repo:demo/atlas/feat-x", "the saved list reopens under its stored checkout key");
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
  assert.equal(drag("repo-demo/atlas", "place-id:Remote"), null);
  assert.equal(drag("session-D-p0", "session-C-p0"), null);
  let order = drag("repo-demo/atlas", "place-dir:/tmp:");
  order = drag("place-repo:demo/atlas/main", "place-repo:demo/atlas/feat", order);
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
  const order = reorder(sidebar(local).siblings, "repo-demo/setup", "repo-demo/atlas", saved);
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

test("each worker gets the shipped agents mod's tree lines and a finished sibling draws none", () => {
  const { rows } = sidebar([agent("Lead", main)], [
    { address: "w1", parent: "Lead-t0", state: "live" },
    { address: "w2", parent: "w1", state: "live" },
    { address: "w3", parent: "Lead-t0", state: "live" },
    { address: "w4", parent: "w3", state: "live" },
    { address: "w5", parent: "w4", state: "live" },
    { address: "w6", parent: "w3", state: "live" },
    { address: "w7", parent: "Lead-t0", state: "finished" },
  ]);
  assert.deepEqual(rows[0].kids.map((k) => [k.terminal, k.lines]), [
    ["w1", ["├"]],
    ["w2", ["│", "└"]],
    ["w3", ["└"]],
    ["w4", ["", "├"]],
    ["w5", ["", "│", "└"]],
    ["w6", ["", "└"]],
  ]);
});

test("a collapsed herd opens only for its selected or peeked worker until its chip shuts it", () => {
  const view = (shownWorker) => sidebar([space("L", [
    [{ cwd: main, agent: true, title: "Lead", status: "working" }],
    [{ cwd: main, terminal: "paned", focused: true }],
  ], { active: true, activeTab: shownWorker ? 1 : 0 })], [
    { address: "paned", parent: "L-t0", state: "live", status: "working" },
    { address: "peek", parent: "L-t0", state: "live", status: "error" },
  ]);
  const lead = view(false);
  const [session] = lead.rows;
  const shut = new Set([session.id]);
  assert.equal(herdOpen(session, new Set(), null, null), true, "open by default");
  assert.equal(herdOpen(session, shut, revealTarget(lead.shown, null), null), false, "a blocked worker does not open it");
  const jump = nextWaiting(lead).jump;
  assert.equal(revealTarget(lead.shown, jump), "peek");
  assert.equal(herdOpen(session, shut, "peek", null), true, "the peeked worker opens it");
  assert.equal(herdOpen(session, shut, "peek", "peek"), false, "its chip shut it on this target");
  const worker = view(true);
  assert.equal(revealTarget(worker.shown, jump), "paned", "the selected worker wins, and a stale jump is ignored");
  assert.equal(revealTarget(lead.shown, { ...jump, shown: "L-t9" }), null);
  assert.equal(herdOpen(worker.rows[0], shut, "paned", "peek"), true);
  assert.equal(herdOpen(session, shut, "elsewhere", null), false);
});

test("a chip click keeps a herd shut only for its reveal: a later jump to the same worker shows it again", () => {
  const view = sidebar([agent("L", main, { status: "working", active: true })], [
    { address: "peek", parent: "L-t0", state: "live", status: "error" },
  ]);
  const [session] = view.rows;
  const shut = new Set([session.id]);
  const jump = nextWaiting(view).jump;
  const target = revealTarget(view.shown, jump);
  assert.equal(target, "peek");
  let keepShut = target; // the chip click during this reveal
  keepShut = keepShutAfter(keepShut, target);
  assert.equal(herdOpen(session, shut, target, keepShut), false, "the same reveal stays shut");
  keepShut = keepShutAfter(keepShut, null); // the user shows another session
  const again = nextWaiting(view).jump;
  keepShut = keepShutAfter(keepShut, revealTarget(view.shown, again));
  assert.equal(herdOpen(session, shut, "peek", keepShut), true, "a later jump to the worker shows it");
});

test("a chip click stores the collapsed sessions and prunes gone ones only while every layout is ready", () => {
  const { rows } = sidebar([agent("A", main), agent("B", setup)]);
  const [a, b] = rows.map((r) => r.id);
  assert.deepEqual(toggleHerds([a, "session-gone"], b, true, rows, true), [a, b]);
  assert.deepEqual(toggleHerds([a, "session-gone"], b, true, rows, false), [a, "session-gone", b]);
  assert.deepEqual(toggleHerds([a, b], a, false, rows, true), [b]);
  const many = Array.from({ length: 100 }, (_, i) => `session-${i}`);
  const kept = toggleHerds(many, a, true, rows, false);
  assert.deepEqual([kept.length, kept[0], kept[99]], [100, "session-1", a]);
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
  const saved = reorder(sidebar(list, ts).siblings, "repo-demo/setup", "repo-demo/atlas");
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
  const dot = `${home}/.sample`;
  const items = run([
    agent("A", dot, { name: ".sample" }),
    agent("B", `${dot}/scripts`, { name: ".sample" }),
    agent("C", dot, { name: ".sample", branch: "feat/x" }),
    agent("D", `${dot}/scripts`, { named: true }),
  ]);
  assert.deepEqual(titles(items), [
    [null, ".sample", ["A", "B"]],
    [null, ".sample", ["C"]],
    [null, "scripts", ["D"]],
  ]);
  assert.deepEqual(items.map(({ place }) => place.key), [
    "dir:/Users/me/.sample:main", "dir:/Users/me/.sample:feat/x", "dir:/Users/me/.sample/scripts:main",
  ]);
});

test("later tabs use the known project root and keep unrelated folders separate from home", () => {
  const project = `${home}/work/proj`;
  const items = run([
    agent("Home", home, { name: "~" }),
    space("a", [
      [{ cwd: `${home}/.sample` }],
      [{ cwd: `${project}/sub`, branch: "main", agent: true, title: "Sub" }],
      [{ cwd: `${home}/notes`, branch: "main", agent: true, title: "Notes" }],
    ], { name: ".sample" }),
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
    agent("Dot", `${home}/.sample`, { name: ".sample" }),
  ]);
  assert.deepEqual([items[0].place.machine, items[0].place.path], ["box", main]);
  assert.deepEqual(open, [`${atlas}/feat-x`, `${home}/.sample`]);
});

test("a repo opens its primary checkout when available, otherwise its first checkout", () => {
  const items = run([
    agent("A", `${atlas}/feat-x/sub`),
    agent("B", `${atlas}/master/web`),
    agent("C", `${src}demo/setup/feat-y`),
  ]);
  assert.deepEqual(items.map(({ group }) => group.path), [`${atlas}/master`, `${src}demo/setup/feat-y`]);
});

test("the owner disambiguates repositories with the same name", () => {
  const items = run([agent("A", main), agent("B", `${src}acme/atlas/main`), agent("C", setup)]);
  assert.deepEqual(items.map(({ group }) => group.label), ["demo/atlas", "acme/atlas", "setup"]);
});

const atlasPin = { key: "demo/atlas", path: main };
const setupPin = { key: "demo/setup", path: setup };

test("idle repos keep pin order, take part in local drags and never count as sessions or open checkouts", () => {
  const pins = [setupPin, atlasPin];
  const idle = sidebar([], [], [], pins);
  assert.deepEqual(idle.items.map(({ group }) => [group.label, group.path, group.places]), [
    ["setup", setup, []], ["atlas", main, []],
  ]);
  assert.deepEqual([idle.order, idle.open, idle.rows, idle.waiting], [[], [], [], []]);
  assert.equal(placeAt(idle.items, main), null);
  const order = reorder(idle.siblings, "repo-demo/atlas", "repo-demo/setup");
  const active = [agent("A", `${atlas}/feat-x`, { active: true, status: "blocked" })];
  const view = sidebar(active, [], order, pins);
  assert.deepEqual(view.items.map(({ group }) => [group.label, group.path, group.count]), [
    ["atlas", `${atlas}/feat-x`, 1], ["setup", setup, 0],
  ]);
  assert.deepEqual(view.open, [`${atlas}/feat-x`]);
  assert.deepEqual(view.order, ["A"]);
  assert.equal(view.shown.title, "A");
  assert.deepEqual(sidebar(active, [], order, []).items, [view.items[0]], "unpinning leaves the live group alone");
  assert.deepEqual(sidebar([], [], order, pins).items, idle.items.toReversed(), "closing the last session restores its pin in drag order");
});

test("a pinned primary clone outside src keeps its drag position across opening and closing", () => {
  const dot = { key: "demo/dotfiles", path: `${home}/.dotfiles` };
  const pins = [atlasPin, dot];
  const idle = sidebar([], [], [], pins);
  const order = reorder(idle.siblings, "repo-demo/dotfiles", "repo-demo/atlas");
  const sessions = [agent("A", main), agent("D", dot.path)];
  const live = sidebar(sessions, [], order, pins);
  assert.deepEqual(live.items.map(({ group, place }) => (group ?? place).label), [".dotfiles", "atlas"]);
  const moved = reorder(live.siblings, "repo-demo/atlas", "repo-demo/dotfiles");
  assert.deepEqual(sidebar([], [], moved, pins).items, idle.items);
  const previous = reorder(sidebar(sessions).siblings, `place-dir:${dot.path}:main`, "repo-demo/atlas");
  assert.equal(sidebar(sessions, [], previous, pins).items[0].place.path, dot.path);
});

test("a pin matches a local owner/repo or dotfiles path, never a remote space", () => {
  const dot = { key: "demo/dotfiles", path: `${home}/.dotfiles` };
  const live = [agent("B", `${src}other/atlas/main`), agent("Dot", `${dot.path}/scripts`, { name: ".dotfiles" }), agent("Remote", main, { machine: "box" })];
  const view = sidebar(live, [], [], [atlasPin, dot]);
  assert.deepEqual(view.items.map(({ group, place }) => (group ?? place).label), ["other/atlas", ".dotfiles", "demo/atlas", "Remote"]);
  assert.deepEqual(view.open, [`${src}other/atlas/main`, dot.path]);
  assert.equal(reorder(view.siblings, "repo-demo/atlas", "place-id:Remote"), null);
  const linked = sidebar([agent("Work", `${src}demo/dotfiles/feat`)], [], [], [dot]);
  assert.deepEqual(linked.items.map(({ group }) => group.path), [`${src}demo/dotfiles/feat`]);
  const nested = sidebar([agent("Scripts", `${dot.path}/scripts`, { named: true })], [], [], [atlasPin, dot]);
  assert.deepEqual(nested.items.map(({ group, place }) => (group ?? place).path), [`${dot.path}/scripts`, main, dot.path]);
  assert.ok(reorder(nested.siblings, "repo-demo/atlas", "place-dir:/Users/me/.dotfiles/scripts:main").includes("repo-demo/dotfiles"));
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
    "r\t/h/a.jsonl\tclaude\tteam1\t3m\t/repo\tFix login",
  ].join("\n"));
  assert.deepEqual(resumeArgs(reserve), ["workbench", "--here", "--session", "0194", "--codex-reserve"]);
  assert.deepEqual(resumeArgs(primary), ["workbench", "--here", "--session", "0194", "--codex"]);
  assert.equal(claude.title, "Fix login");
  assert.deepEqual(resumeArgs(claude, "/bin/workbench"), ["/bin/workbench", "--here", "--session", "/h/a.jsonl"]);
});

test("ownerHint: no hint for the default home, primary Codex and agy", () => {
  assert.equal(ownerHint("default", "claude"), "");
  assert.equal(ownerHint("codex", "codex"), "");
  assert.equal(ownerHint("agy", "agy"), "");
  assert.equal(ownerHint("agy", "claude"), "agy");
  assert.equal(ownerHint("/Users/me/.claude-default", "claude"), ".claude-default");
});

test("the ten newest valid saved sessions keep workbench order, including untitled sessions", () => {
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

test("checkout counts come from local ref reads that cannot prompt", () => {
  const reads = [GIT_READS.common, GIT_READS.head, trackArgs("refs/heads/feat/x")];
  assert.deepEqual(reads.map((args) => args[0]), ["rev-parse", "symbolic-ref", "for-each-ref"]);
  assert.equal(trackArgs("refs/heads/feat/x").at(-1), "refs/heads/feat/x");
  assert.deepEqual(gitArgv(["fetch"]), ["GIT_TERMINAL_PROMPT=0", "git", "fetch"]);
});

test("a checkout's git state reads its branch, upstream and counts", () => {
  const head = "refs/heads/main\n";
  assert.deepEqual(gitState(head, "origin/main\tbehind 3\torigin\trefs/heads/main\tabcd\n"),
    { branch: "main", detached: false, upstream: "origin/main", gone: false, behind: 3, ahead: 0, pushTarget: { remote: "origin", remoteRef: "refs/heads/main", commit: "abcd" } });
  assert.deepEqual(gitState(head, "origin/main\tahead 1, behind 3\n"),
    { branch: "main", detached: false, upstream: "origin/main", gone: false, behind: 3, ahead: 1, pushTarget: null });
  assert.deepEqual(gitState(head, "origin/main\t\n"),
    { branch: "main", detached: false, upstream: "origin/main", gone: false, behind: 0, ahead: 0, pushTarget: null });
  assert.deepEqual(gitState("refs/heads/feat-x\n", "\t\n"),
    { branch: "feat-x", detached: false, upstream: null, gone: false, behind: 0, ahead: 0, pushTarget: null });
  assert.deepEqual(gitState("refs/heads/feat-x\n", "origin/feat-x\tgone\n"),
    { branch: "feat-x", detached: false, upstream: "origin/feat-x", gone: true, behind: 0, ahead: 0, pushTarget: null });
  assert.deepEqual(gitState("", ""),
    { branch: null, detached: true, upstream: null, gone: false, behind: 0, ahead: 0, pushTarget: null });
  assert.equal(gitState("refs/heads/new\n", "").upstream, null, "an unborn branch has no upstream");
});

test("the count chip shows incoming then outgoing commits, and nothing without counts", () => {
  const at = (behind, ahead, more = {}) => ({ branch: "main", detached: false, upstream: "origin/main", gone: false, behind, ahead, ...more });
  assert.deepEqual(countParts(at(3, 0)), ["↓3"]);
  assert.deepEqual(countParts(at(3, 1)), ["↓3", "↑1"]);
  assert.deepEqual(countParts(at(0, 1)), ["↑1"]);
  assert.deepEqual(countParts(at(0, 0)), []);
  assert.deepEqual(countParts(at(0, 0, { upstream: null })), []);
  assert.deepEqual(countParts(at(0, 0, { gone: true })), []);
  assert.deepEqual(countParts({ ...at(0, 0), branch: null, detached: true, upstream: null }), []);
  assert.deepEqual(countParts(null), []);
  assert.equal(countTip(at(3, 1)), "3 commits to pull from origin/main, 1 commit to push, as of the last fetch");
  assert.equal(countTip(at(1, 0)), "1 commit to pull from origin/main, as of the last fetch");
  assert.equal(countTip(at(0, 2)), "2 commits to push to origin/main, as of the last fetch");
});

test("Fetch and Pull always show outside the rail, and \"…\" from 300 px", () => {
  assert.deepEqual(sidebarLayout(249), { rail: true, more: false }, "no room for the git group: the rail");
  assert.deepEqual(sidebarLayout(250), { rail: false, more: false });
  assert.deepEqual(sidebarLayout(268), { rail: false, more: false }, "the default width: right-click and the palette reach the menu");
  assert.deepEqual(sidebarLayout(300), { rail: false, more: true });
});

test("a checkout row's label carries its git summary", () => {
  const git = { branch: "main", detached: false, upstream: "origin/main", gone: false, behind: 3, ahead: 1 };
  assert.equal(placeLabel("main", "main", git), "main, 3 to pull, 1 to push");
  assert.equal(placeLabel("feat-x", "feat/x", { ...git, behind: 0, ahead: 0 }), "feat-x, feat/x");
  assert.equal(placeLabel("feat-x", "feat/x", { ...git, behind: 0, ahead: 0, upstream: null }), "feat-x, feat/x, no upstream branch");
  assert.equal(placeLabel("feat-x", "feat/x", { ...git, behind: 0, ahead: 0, gone: true }), "feat-x, feat/x, upstream branch deleted");
  assert.equal(placeLabel("main", null, { ...git, branch: null, detached: true, upstream: null, behind: 0, ahead: 0 }), "main, detached HEAD");
  assert.equal(placeLabel("tmp", null, null), "tmp", "a folder that is not a repo has no git summary");
});

test("a fetch fetches every remote and cannot wait on ssh unless the user set its ssh command", () => {
  assert.deepEqual(fetchArgs(false), ["-c", "core.sshCommand=ssh -o BatchMode=yes", "fetch", "--all"]);
  assert.deepEqual(fetchArgs(true), ["fetch", "--all"]);
});

const defaults = { ssh: false, autofetch: false, minutes: 10, rebase: false, ffOnly: false };

test("a repo's config gives its ssh command, auto-fetch and pull strategy, with git's defaults", () => {
  assert.deepEqual(repoConfig(""), defaults);
  assert.deepEqual(repoConfig("herdr.autofetch\0herdr.autofetchminutes\n5\0core.sshcommand\nssh -i k\0"), { ...defaults, ssh: true, autofetch: true, minutes: 5 });
  assert.deepEqual(repoConfig("herdr.autofetch\ntrue\0herdr.autofetch\noff\0herdr.autofetchminutes\nsoon\0"), defaults, "the last value wins; a bad interval is the default");
  assert.deepEqual(repoConfig("herdr.autofetch\nYes\0herdr.autofetchminutes\n0\0"), { ...defaults, autofetch: true });
  assert.deepEqual(repoConfig("pull.rebase\nfalse\0pull.ff\nonly\0"), { ...defaults, ffOnly: true });
  assert.deepEqual(repoConfig("pull.rebase\nmerges\0pull.ff\nonly\0"), { ...defaults, rebase: true }, "a rebase pull is no fast-forward-only pull");
  assert.deepEqual(repoConfig("pull.rebase\0pull.ff\ntrue\0"), { ...defaults, rebase: true });
});

test("auto-fetch runs when on and its interval has passed since the repo's last fetch", () => {
  const on = { autofetch: true, minutes: 1 };
  assert.equal(autoFetchDue(on, 0, 60_000), true);
  assert.equal(autoFetchDue(on, 1_000, 60_999), false);
  assert.equal(autoFetchDue(on, 1_000, 61_000), true);
  assert.equal(autoFetchDue({ ...on, autofetch: false }, 0, 1e12), false);
});

test("a git read after a watch or the 60 s re-read reads the checkout's config again", () => {
  assert.equal(configDue(null, 0), true, "the first read");
  assert.equal(configDue({ at: 1_000 }, 61_000), true, "a value set by hand since then shows");
  assert.equal(configDue({ at: 1_000 }, 1_000), false, "an overlapping read of the same checkout shares the config read");
  assert.equal(configDue({ at: 1_000 }, 0), false, "an action uses what is known");
});

test("the log keeps one JSON line per operation, cut to 8 KB of output and 500 lines", () => {
  assert.equal(logPath(home), `${home}/.local/state/herdr-app/repo-git.log`);
  const entry = { at: "2026-12-18T10:00:00.000Z", repo: "demo/atlas", path: main, argv: ["env", "GIT_TERMINAL_PROMPT=0", "git", "fetch", "--all"], code: 1, ms: 120, stdout: "x".repeat(9000), stderr: "fatal: no\n" };
  const line = logLine(entry);
  assert.ok(!line.includes("\n"));
  const back = JSON.parse(line);
  assert.deepEqual(Object.keys(back), ["at", "repo", "path", "argv", "code", "ms", "stdout", "stderr"]);
  assert.equal(back.stdout.length, 8192);
  assert.equal(back.stderr, "fatal: no\n");
  assert.equal(appendLog(null, line), `${line}\n`);
  const full = Array.from({ length: 500 }, (_, i) => `{"n":${i}}`).join("\n") + "\n";
  const next = appendLog(full, "{\"n\":500}").split("\n").filter(Boolean);
  assert.deepEqual([next.length, next[0], next[499]], [500, "{\"n\":1}", "{\"n\":500}"]);
  const big = appendLog(Array.from({ length: 40 }, () => line).join("\n") + "\n", line);
  assert.ok(big.length <= 250_000, "the log stays well under readTextFile's 1 MiB");
  assert.ok(big.endsWith(`${line}\n`));
});

test("the log names a checkout's repo as owner/repo, else by its git folder", () => {
  assert.equal(repoLabel(main, `${main}/.git`, home), "demo/atlas");
  assert.equal(repoLabel(`${home}/.sample`, `${home}/.sample/.git`, home), ".sample");
  assert.equal(repoLabel("/tmp/x", "/tmp/repos/x.git", home), "x");
});

test("a failed git run shows the line that says why, else its exit code", () => {
  assert.equal(gitError({ code: 128, stderr: "\nfatal: could not read Username\nmore\n", stdout: "" }, "fetch"), "fatal: could not read Username");
  assert.equal(gitError({ code: 1, stderr: "", stdout: "" }, "fetch"), "git fetch exited with 1");
  const push = { code: 1, stdout: "", stderr: "To /r.git\n ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs to '/r.git'\nhint: Updates were rejected\n" };
  assert.equal(gitError(push, "push"), "[rejected]        main -> main (fetch first)");
  const ffOnly = { code: 128, stdout: "", stderr: "From /r\n   587509a..46a4327  main       -> origin/main\nhint: Diverging branches can't be fast-forwarded\nfatal: Not possible to fast-forward, aborting.\n" };
  assert.equal(gitError(ffOnly, "pull"), "fatal: Not possible to fast-forward, aborting.");
  const rebase = { code: 1, stdout: "Auto-merging f\nCONFLICT (content): Merge conflict in f\n", stderr: "Rebasing (1/1)error: could not apply ef35144... 3\n" };
  assert.equal(gitError(rebase, "pull"), "CONFLICT (content): Merge conflict in f");
  assert.equal(gitError({ code: 1, stdout: "", stderr: "Rebasing (1/1)error: could not apply ef35144... 3\n" }, "pull"), "error: could not apply ef35144... 3");
  const noUpstream = { code: 1, stdout: "", stderr: "There is no tracking information for the current branch.\nPlease specify\n" };
  assert.equal(gitError(noUpstream, "pull"), "There is no tracking information for the current branch.");
});

// Keep inherited Git settings and repository paths out of the fixture commands.
const gitEnv = (dir) => ({
  PATH: process.env.PATH, HOME: dir, GIT_CONFIG_GLOBAL: join(dir, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com",
});

// A scratch bare remote and two clones, never a repo of the user's.
test("the fetch argv updates the counts of a clone from a scratch bare remote", () => {
  const dir = mkdtempSync(join(tmpdir(), "repo-spaces-fetch-"));
  const env = gitEnv(dir);
  const git = (cwd, args) => execFileSync("env", gitArgv(args), { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  // CONFIG_ARGS exits 1 when no key is set, as exec in the app reports it.
  const config = (cwd) => {
    const r = spawnSync("env", gitArgv(CONFIG_ARGS), { cwd, env, encoding: "utf8" });
    assert.ok(r.status === 0 || r.status === 1, r.stderr);
    return repoConfig(r.stdout);
  };
  try {
    git(dir, ["init", "-q", "--bare", "-b", "main", "remote.git"]);
    git(dir, ["clone", "-q", "remote.git", "a"]);
    const a = join(dir, "a");
    git(a, ["commit", "-q", "--allow-empty", "-m", "one"]);
    git(a, ["push", "-q", "-u", "origin", "main"]);
    git(dir, ["clone", "-q", "remote.git", "b"]);
    const b = join(dir, "b");
    git(b, ["commit", "-q", "--allow-empty", "-m", "two"]);
    git(b, ["commit", "-q", "--allow-empty", "-m", "three"]);
    git(b, ["push", "-q"]);
    const state = () => {
      const head = git(a, GIT_READS.head);
      return gitState(head, git(a, trackArgs(head.trim())));
    };
    assert.equal(state().behind, 0, "the counts read no network");
    git(a, fetchArgs(false));
    assert.deepEqual(countParts(state()), ["↓2"]);
    assert.deepEqual(config(a), defaults);
    git(a, ["config", "herdr.autofetch", "true"]);
    git(a, ["config", "herdr.autofetchMinutes", "1"]);
    git(a, ["config", "pull.ff", "only"]);
    assert.deepEqual(config(a), { ...defaults, autofetch: true, minutes: 1, ffOnly: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("each git operation runs plain git, and only the network ones refuse an ssh prompt", () => {
  const ssh = ["-c", "core.sshCommand=ssh -o BatchMode=yes"];
  assert.deepEqual(opArgs("pull", false), [...ssh, "pull"]);
  assert.deepEqual(opArgs("push", true, { remote: "origin", remoteRef: "refs/heads/main", commit: "abcd" }), ["push", "--no-follow-tags", "--", "origin", "abcd:refs/heads/main"]);
  assert.deepEqual(opArgs("stash", false), ["stash", "push"]);
  assert.deepEqual(opArgs("pop", false), ["stash", "pop"]);
  assert.deepEqual(opArgs("abort-merge", false), ["merge", "--abort"]);
  assert.deepEqual(opArgs("abort-rebase", false), ["rebase", "--abort"]);
  assert.throws(() => opArgs("commit", false));
});

test("Pop takes only a stash of this branch, and ages read in minutes, hours and days", () => {
  assert.equal(stashBranch("WIP on main: 413ad5d 1"), "main");
  assert.equal(stashBranch("On feat/x: msg: more"), "feat/x");
  assert.equal(stashBranch(""), null);
  assert.deepEqual([ago(0, 59_999), ago(0, 12 * 60_000), ago(0, 3 * 3_600_000), ago(0, 50 * 3_600_000)], ["just now", "12 min ago", "3 h ago", "2 d ago"]);
});

const checkout = (more = {}) => ({ branch: "main", detached: false, upstream: "origin/main", pushTarget: { remote: "origin", remoteRef: "refs/heads/main", commit: "abcd" }, gone: false, behind: 0, ahead: 0, conflict: null, ...more });
const act = (git, more = {}) => gitActions({ git: checkout(git), config: defaults, net: null, busy: null, path: main, repo: "demo/atlas", facts: { dirty: true, stash: "WIP on main: 1 x" }, fetchedAgo: null, ...more });
const look = ({ enabled, busy, tip, hint }) => [enabled, busy, tip, hint];

test("Pull's state and words follow the checkout's counts, upstream and strategy", () => {
  assert.deepEqual(look(act({}).pull), [true, false, "Up to date with origin/main as of last fetch", ""]);
  assert.equal(act({}, { fetchedAgo: "12 min ago" }).pull.tip, "Up to date with origin/main as of last fetch, 12 min ago");
  assert.deepEqual(look(act({ behind: 3 }).pull), [true, false, "Pull 3 commits from origin/main", "↓3"]);
  assert.equal(act({ ahead: 1 }).pull.tip, "Nothing to pull as of last fetch · 1 to push");
  assert.deepEqual(look(act({ behind: 3, ahead: 1 }).pull), [true, false, "Pull 3 commits from origin/main", "↓3"]);
  assert.deepEqual(look(act({ behind: 3, ahead: 1 }, { config: { ...defaults, ffOnly: true } }).pull),
    [false, false, "Can't fast-forward: 1 local commit isn't on origin/main. Change the pull strategy in Git settings.", "can't fast-forward"]);
  assert.deepEqual(look(act({ upstream: null, branch: "feat-x" }).pull), [false, false, "feat-x has no upstream branch", "no upstream"]);
  assert.deepEqual(look(act({ upstream: "origin/feat-x", gone: true }).pull), [false, false, "origin/feat-x was deleted upstream", "upstream deleted"]);
  assert.deepEqual(look(act({ branch: null, detached: true, upstream: null }).pull), [false, false, "Detached HEAD: not on a branch", "detached HEAD"]);
  assert.deepEqual(look(act({ conflict: { op: "merge", files: 3 } }).pull), [false, false, "Pull stopped with conflicts in 3 files", "conflicts"]);
});

test("one network operation runs per repo: a fetch spins everywhere and stops the rest", () => {
  const fetching = act({ behind: 1 }, { net: { op: "fetch", path: `${atlas}/feat` } });
  assert.deepEqual(look(fetching.fetch), [false, true, "Fetching demo/atlas", "running"]);
  assert.deepEqual(look(fetching.pull), [false, false, "Waiting for fetch", "busy"]);
  assert.equal(fetching.stash.enabled, true, "another checkout's fetch leaves this one's files alone");
  const pulling = act({ behind: 1 }, { net: { op: "pull", path: main } });
  assert.deepEqual(look(pulling.pull), [false, true, "Pulling from origin/main", "running"]);
  assert.deepEqual([pulling.fetch.enabled, pulling.push.enabled, pulling.stash.enabled, pulling.pop.enabled], [false, false, false, false]);
  const syncing = act({ behind: 1 }, { net: { op: "sync", path: main } });
  assert.deepEqual([syncing.pull.busy, syncing.sync.busy], [true, true]);
  const elsewhere = act({ behind: 1 }, { net: { op: "push", path: `${atlas}/feat` } });
  assert.deepEqual([elsewhere.pull.busy, elsewhere.pull.tip], [false, "Waiting for push"]);
});

test("Push, Sync, Stash, Pop and Abort say why they are off", () => {
  assert.deepEqual(look(act({ ahead: 1 }).push), [true, false, "Push 1 commit to origin/main", "↑1"]);
  assert.equal(act({}).push.hint, "nothing to push");
  assert.equal(act({ ahead: 1, behind: 2 }).push.hint, "pull first");
  assert.equal(act({ ahead: 1, upstream: null }).push.hint, "no upstream");
  assert.deepEqual(look(act({ ahead: 1, behind: 2 }).sync), [true, false, "Pull from origin/main, then push if the pull works", "↓2 ↑1"]);
  assert.equal(act({ upstream: null }).sync.enabled, false);
  assert.equal(act({}, { facts: { dirty: false, stash: "" } }).stash.hint, "clean");
  assert.equal(act({}, { facts: null }).stash.hint, "checking");
  assert.equal(act({}).pop.enabled, true);
  assert.equal(act({}, { facts: { dirty: false, stash: "WIP on feat-y: 1 x" } }).pop.hint, "newest stash is from feat-y");
  assert.equal(act({}, { facts: { dirty: false, stash: "" } }).pop.hint, "no stash");
  assert.deepEqual(look(act({}, { busy: "stash" }).stash), [false, true, "Stashing…", "running"]);
  const sibling = act({}, { stashing: { op: "stash", path: `${atlas}/feat` } });
  assert.deepEqual(look(sibling.stash), [false, false, "Stashing in another checkout of demo/atlas…", "busy"], "refs/stash is shared by the repo's checkouts");
  assert.deepEqual(look(sibling.pop), [false, false, "Stashing in another checkout of demo/atlas…", "busy"]);
  assert.equal(sibling.pull.enabled, true, "a sibling's stash leaves this checkout's pull alone");
  assert.equal(act({}).abort, null, "Abort shows only after a pull stopped");
  const stopped = act({ conflict: { op: "rebase", files: 1 } });
  assert.deepEqual([stopped.abort.enabled, stopped.abort.tip], [true, "Abort the rebase and go back to before the pull"]);
  assert.deepEqual([stopped.fetch.enabled, stopped.stash.enabled, stopped.pop.enabled], [false, false, false]);
});

test("the menu's header names the branch, its upstream, its counts and the last fetch", () => {
  assert.equal(menuHeader(checkout({ behind: 3, ahead: 1 }), "12 min ago"), "main → origin/main · ↓3 ↑1 · fetched 12 min ago");
  assert.equal(menuHeader(checkout({ branch: "feat-x", upstream: null }), null), "feat-x · no upstream");
  assert.equal(menuHeader(checkout({ upstream: "origin/x", gone: true }), null), "main · upstream deleted");
  assert.equal(menuHeader(checkout({ branch: null, detached: true, upstream: null }), null), "Detached HEAD");
});

test("the confirm lists the working and blocked agents of the checkout, and only those", () => {
  const { items, shown } = sidebar([agent("A", main, { status: "working", active: true }), agent("B", main, { status: "idle" }), agent("C", setup, { status: "blocked" })],
    [{ address: "w1", parent: "B-t0", state: "live", name: "Update docs", status: "error" }]);
  const place = placeAt(items, main);
  assert.equal(shownPlace(items, shown), place);
  assert.equal(shownPlace(items, place.entries[1].kids[0]), place, "a shown sub-agent is in its session's checkout");
  assert.equal(placeAt(items, "/nowhere"), null);
  const agents = liveAgents(place);
  assert.deepEqual(agents, [{ path: main, status: "working", title: "A" }, { path: main, status: "blocked", title: "Update docs" }]);
  const git = checkout({ behind: 3 });
  assert.deepEqual(confirmText("pull", { label: "main", shownPath: "~/.local/src/demo/atlas/main", git, config: defaults, agents }), {
    title: "Pull into main while 2 agents work there?",
    detail: "Merges 3 commits from origin/main into ~/.local/src/demo/atlas/main. Files can change under: ◐ A, × Update docs. Agents may act on what they read before the pull.",
  });
  assert.equal(confirmText("stash", { label: "main", shownPath: "~/x", git, config: defaults, agents: agents.slice(0, 1) }).title, "Stash the changes in main while 1 agent works there?");
  assert.match(confirmText("pull", { label: "main", shownPath: "~/x", git, config: { ...defaults, rebase: true }, agents }).detail, /^Rebases onto 3 commits/);
  assert.match(confirmText("sync", { label: "main", shownPath: "~/x", git, config: { ...defaults, rebase: true }, agents }).detail, /^Rebases onto 3 commits from origin\/main into ~\/x, then pushes\./);
  assert.deepEqual(liveAgents(placeAt(items, setup)), [{ path: setup, status: "blocked", title: "C" }]);
});

test("pull, push and sync toast what they moved; other operations stay quiet", () => {
  assert.equal(doneToast("pull", "main", { pulled: 3 }), "Pulled 3 commits into main");
  assert.equal(doneToast("pull", "main"), "main was already up to date");
  assert.equal(doneToast("push", "main", { pushed: 1 }), "Pushed 1 commit from main");
  assert.equal(doneToast("sync", "main", { pulled: 2, pushed: 1 }), "Synced main: pulled 2 commits, pushed 1 commit");
  assert.equal(doneToast("sync", "main", { pushed: 1 }), "Synced main: pushed 1 commit");
  assert.equal(doneToast("stash", "main"), null);
});

test("a failed action shows until a fresh read finds its checkout changed, as after a conflict fixed in a terminal", () => {
  const stopped = checkout({ behind: 1, ahead: 1, conflict: { op: "merge", files: 1 } });
  const failed = { op: "pull", error: "CONFLICT (content): Merge conflict in f", at: 1_000 };
  assert.equal(failureAfterRead(failed, checkout({ behind: 1, ahead: 1 }), 999), failed, "a read from before the failure changes nothing");
  const seen = failureAfterRead(failed, stopped, 1_000);
  assert.equal(seen.error, failed.error, "the first read after it keeps it");
  assert.equal(failureAfterRead(seen, stopped, 5_000), seen, "an unchanged checkout keeps it");
  assert.equal(failureAfterRead(seen, checkout({ ahead: 2 }), 9_000), null, "the merge committed: ↑2 shows again");
  assert.equal(failureAfterRead(null, stopped, 9_000), null);
});

// A scratch bare remote and its clones in `dir`, never a repo of the user's.
function scratchRepos(prefix, fn) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  const env = gitEnv(dir);
  const git = (cwd, args) => {
    const r = spawnSync("env", gitArgv(args), { cwd, env, encoding: "utf8" });
    assert.equal(r.status, 0, `${args.join(" ")}: ${r.stderr}`);
    return r.stdout;
  };
  const commit = (cwd, file, text) => {
    execFileSync("sh", ["-c", `printf '%s\\n' "$1" > "$2"`, "sh", text, file], { cwd });
    git(cwd, ["add", file]);
    git(cwd, ["commit", "-qm", `${file} ${text}`]);
  };
  try {
    git(dir, ["init", "-q", "--bare", "-b", "main", "remote.git"]);
    git(dir, ["clone", "-q", "remote.git", "a"]);
    const a = join(dir, "a");
    commit(a, "f", "1");
    git(a, ["push", "-q", "-u", "origin", "main"]);
    fn({ dir, a, git, commit });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("in scratch repos, a pull counts only the commits that came in, with merge and with rebase", () => {
  for (const rebase of ["false", "true"]) {
    scratchRepos("repo-spaces-pulled-", ({ dir, a, git, commit }) => {
      git(dir, ["clone", "-q", "remote.git", "b"]);
      const b = join(dir, "b");
      for (const n of [1, 2, 3]) commit(b, `g${n}`, String(n));
      git(b, ["push", "-q"]);
      commit(a, "h", "local");
      git(a, ["config", "pull.rebase", rebase]);
      const before = git(a, ["rev-parse", "HEAD"]).trim();
      git(a, opArgs("pull", false));
      assert.equal(git(a, incomingArgs(before)).trim(), "3", `pull.rebase=${rebase}: diverged ahead 1, behind 3`);
    });
  }
  scratchRepos("repo-spaces-pulled-", ({ a, git }) => {
    assert.equal(git(a, incomingArgs(git(a, ["rev-parse", "HEAD"]).trim())).trim(), "0", "nothing came in");
  });
});

test("in a scratch repo with a sibling worktree, Pop refuses a stash that the sibling pushed after its check", () => {
  scratchRepos("repo-spaces-stash-", ({ dir, a, git }) => {
    const b = join(dir, "b");
    git(a, ["worktree", "add", "-q", "-b", "feat", b]);
    const dirty = (cwd, text) => execFileSync("sh", ["-c", `printf '%s\\n' "$1" > f`, "sh", text], { cwd });
    dirty(a, "mine");
    git(a, opArgs("stash", false));
    const checked = newestStash(git(a, STASH_ARGS));
    assert.equal(stashBranch(checked.subject), "main");
    assert.match(checked.sha, /^[0-9a-f]{40}$/);
    assert.equal(stashMoved(checked.sha, newestStash(git(a, STASH_ARGS)).sha), null, "unchanged: Pop runs");
    dirty(b, "theirs");
    git(b, opArgs("stash", false));
    assert.equal(stashBranch(newestStash(git(a, STASH_ARGS)).subject), "feat", "refs/stash is shared");
    assert.match(stashMoved(checked.sha, newestStash(git(a, STASH_ARGS)).sha) ?? "", /changed/, "Pop would take the sibling's stash");
  });
  assert.deepEqual(newestStash(""), { sha: "", subject: "" });
});

// Scratch repos only: a bare remote and two clones, never a repo of the user's.
test("in scratch repos, the operations' argv pull, push, stash, pop and leave a readable conflict", () => {
  const dir = mkdtempSync(join(tmpdir(), "repo-spaces-ops-"));
  const env = gitEnv(dir);
  const run = (cwd, args, extra = []) => spawnSync("env", [...extra, ...gitArgv(args)], { cwd, env, encoding: "utf8" });
  const git = (cwd, args) => {
    const r = run(cwd, args);
    assert.equal(r.status, 0, `${args.join(" ")}: ${r.stderr}`);
    return r.stdout;
  };
  const write = (cwd, text) => execFileSync("sh", ["-c", `printf '%s\\n' "$1" > f`, "sh", text], { cwd });
  try {
    git(dir, ["init", "-q", "--bare", "-b", "main", "remote.git"]);
    git(dir, ["clone", "-q", "remote.git", "a"]);
    const a = join(dir, "a"), b = join(dir, "b");
    write(a, "1");
    git(a, ["add", "f"]);
    git(a, ["commit", "-qm", "one"]);
    git(a, ["push", "-q", "-u", "origin", "main"]);
    git(dir, ["clone", "-q", "remote.git", "b"]);
    write(b, "2");
    git(b, ["commit", "-qam", "two"]);
    assert.equal(run(b, opArgs("push", false, gitState("refs/heads/main", git(b, trackArgs("refs/heads/main"))).pushTarget)).status, 0);
    assert.equal(run(a, opArgs("pull", false)).status, 0);
    assert.equal(git(a, ["log", "-1", "--format=%s"]).trim(), "two");

    write(a, "dirty");
    assert.notEqual(run(a, STATUS_ARGS, ["GIT_OPTIONAL_LOCKS=0"]).stdout, "", "a change to a tracked file is something to stash");
    assert.equal(run(a, opArgs("stash", false)).status, 0);
    assert.equal(run(a, STATUS_ARGS, ["GIT_OPTIONAL_LOCKS=0"]).stdout, "");
    assert.equal(stashBranch(newestStash(git(a, STASH_ARGS)).subject), "main");
    assert.equal(run(a, opArgs("pop", false)).status, 0);
    assert.equal(git(a, STASH_ARGS), "");
    git(a, ["checkout", "-q", "--", "f"]);

    write(b, "3");
    git(b, ["commit", "-qam", "three"]);
    git(b, ["push", "-q"]);
    write(a, "4");
    git(a, ["commit", "-qam", "four"]);
    git(a, ["config", "pull.rebase", "false"]);
    const pulled = run(a, opArgs("pull", false));
    assert.notEqual(pulled.status, 0);
    assert.equal(gitError({ code: pulled.status, stdout: pulled.stdout, stderr: pulled.stderr }, "pull"), "CONFLICT (content): Merge conflict in f");
    const gitDir = git(a, GIT_DIR_ARGS).trim();
    assert.equal(gitDir, join(execFileSync("pwd", ["-P"], { cwd: a, encoding: "utf8" }).trim(), ".git"));
    assert.ok(spawnSync("test", ["-e", join(gitDir, "MERGE_HEAD")]).status === 0, "a stopped merge leaves MERGE_HEAD");
    assert.deepEqual(git(a, CONFLICT_ARGS).split("\0").filter(Boolean), ["f"]);
    assert.equal(run(a, opArgs("abort-merge", false)).status, 0);
    assert.ok(spawnSync("test", ["-e", join(gitDir, "MERGE_HEAD")]).status !== 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// git.js imports the app's "herdr" module, which only the app has. Here a
// stand-in answers it: exec runs the command for real, in the scratch repos
// below with their own HOME and git config, files are real files, a folder
// watch fails at once, as one that the app drops, and notify and openOverlay
// only record what they get.
const app = { env: null, home: null, notes: [], overlays: [], shared: new Map() };
globalThis.herdrStandIn = {
  exec: (command, args = [], { cwd, timeout } = {}) => new Promise((resolve, reject) => {
    execFile(command, args, { cwd, env: app.env, timeout, encoding: "utf8", maxBuffer: 1 << 24 }, (e, stdout, stderr) => {
      // A command that cannot start rejects; one that fails or times out gives its code.
      if (typeof e?.code === "string") reject(e);
      else resolve({ code: e ? e.code ?? -1 : 0, stdout, stderr });
    });
  }),
  readTextFile: (path) => readFile(path, "utf8").catch((e) => (e.code === "ENOENT" || e.code === "ENOTDIR" ? null : Promise.reject(e))),
  writeTextFile: async (path, text, expected) => {
    const now = await globalThis.herdrStandIn.readTextFile(path);
    if (now !== expected) throw new Error(`${path} changed since it was read`);
    writeFileSync(path, text);
    return null;
  },
  watchFolder: () => {
    const watch = Promise.reject(new Error("no watch here"));
    watch.catch(() => {});
    return Object.assign(watch, { cancel() {} });
  },
  notify: (n) => { app.notes.push(n); },
  openOverlay: (spec) => { app.overlays.push(spec); return "overlay"; },
  props: () => ({ overlay: "popup" }),
  closeOverlay: (id) => { app.closed = id; },
  run: (command, args) => app.launches.push([command, args]),
  home: () => app.home,
  checking: () => false,
  window: () => ({ active: true, visible: true }),
  shared: (key) => app.shared.get(key) ?? null,
  setShared: (key, value) => app.shared.set(key, value),
  spaces: () => [],
};
const standIn = Object.keys(globalThis.herdrStandIn).map((name) => `export const ${name} = (...a) => globalThis.herdrStandIn.${name}(...a);`).join("\n");
const host = `
  ${standIn}
  export class View {}
  export const image = null, v_flex = null, Popup = null, ScrollHandle = null;
  export const InputState = null, Input = null, v_virtual_list = null, VirtualListScrollHandle = null, Scrollbar = null;
  export const div = () => Button.new(), h_flex = div;
  export const svg = (src) => Object.assign(div(), { src });
  export const Button = { new() {
    return new Proxy([], { get: (button, key, self) => key in button ? button[key] : (arg, fn) => {
      if (key === "when" && arg) return fn(self);
      if (key === "children") button.push(...arg);
      if (key === "child") button.push(arg);
      if (key === "on_click") button.click = arg;
      if (key === "accessibility_label") button.label = arg;
      if (key === "tooltip") button.tip = arg;
      return self;
    } });
  } };
  export const machines = null, panes = null, terminals = null, theme = null, layout = null, nextCommand = null, keys = null, knownAgents = null;
`;
registerHooks({
  resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name)
    ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx),
});
const { GitEngine, factsOf } = await import("../herdr-app/mods/repo-spaces/git.js");
const { default: RepoSpaces } = await import("../herdr-app/mods/repo-spaces/main.js");
const { default: RepoStart } = await import("../herdr-app/mods/repo-start/main.js");

// The view's cx as the engine uses it; settle waits until every task, also
// those that tasks started, has ended, and throws the first failure.
function context() {
  const tasks = [];
  const cx = {
    notify() {},
    spawn(fn) {
      const task = Promise.resolve().then(() => fn(cx));
      tasks.push(task);
      return task;
    },
    async settle() {
      while (tasks.length) for (const r of await Promise.allSettled(tasks.splice(0))) if (r.status === "rejected") throw r.reason;
    },
  };
  return cx;
}

async function testAsync(name, fn) {
  await fn();
  cases++;
  if (process.env.VERBOSE) console.log(`ok ${name}`);
}

test("Spaces shows a matching branch once and keeps full titles for live and saved sessions", () => {
  const path = `${atlas}/feat-responsive-web-app`;
  const branch = "feat/responsive-web-app";
  const view = sidebar([
    agent("Debug the displayed issue | main", main),
    agent("main", main),
    agent("Action Required | Assess RFC compliance", main),
    agent("Review | feature | feat-responsive-web-app", path, { branch }),
    agent("Fix login | feat/responsive-web-app", path, { branch }),
    agent("Another task | main", path, { branch }),
    agent("Identify uncommitted changes | .dotfiles", `${home}/.dotfiles`),
    agent("Compare | MAIN", `${home}/.dotfiles`),
    agent("Remote | feat-responsive-web-app", path, { branch, name: "feat-responsive-web-app", machine: "box" }),
  ]);
  const checkout = view.items[0].group.places[1];
  const list = savedSessions(`x\tid\tcodex\tcodex\t1h\t${path}\tSaved work | feat-responsive-web-app`);
  const panel = new RepoSpaces();
  panel.engine = new GitEngine();
  panel.folded = new Set();
  panel.herds = new Set();
  panel.agents = [];
  panel.eyes = new Set([checkout.key]);
  panel.saved = new Map([[checkout.key, { list, loading: true }]]);
  const { out } = panel.rows(view.items, view.siblings, view.open, null, true, context(), {});
  const text = out.map((row) => row.flat(Infinity).filter((s) => s && s !== "·"));
  assert.deepEqual(text, [
    ["atlas"], ["main"], ["Debug the displayed issue"], ["main"], ["Action Required | Assess RFC compliance"],
    ["feat/responsive-web-app"], ["Review | feature"], ["Fix login"], ["Another task | main"], ["Saved work", "1h"],
    [".dotfiles", "main"], ["Identify uncommitted changes"], ["Compare | MAIN"],
    ["feat-responsive-web-app", "feat/responsive-web-app"], ["Remote | feat-responsive-web-app"],
  ]);
  assert.equal(out[2].tip, "Debug the displayed issue | main");
  assert.equal(out[5].tip, `${branch}\n${path}`);
  assert.equal(out[6].label, "Review | feature | feat-responsive-web-app");
  assert.equal(out[9].tip, "Resume “Saved work | feat-responsive-web-app”");
  assert.equal(out[9].label, out[9].tip);
  assert.equal(checkout.entries[1].title, "Fix login | feat/responsive-web-app");
  assert.equal(list[0].title, "Saved work | feat-responsive-web-app");
});

test("an idle pin opens the checkout picker from its row or plus, and offers a new worktree even if previously folded", () => {
  const panel = new RepoSpaces();
  panel.folded = new Set(["demo/atlas"]);
  const { items, siblings, open } = sidebar([], [], [], [atlasPin]);
  const { out, activeAt } = panel.rows(items, siblings, open, null, true, context(), {});
  assert.equal(activeAt, -1);
  assert.equal(out.length, 1);
  const [row] = out;
  assert.equal(row[0].src, "mods/workspace-chrome/pin.svg");
  assert.deepEqual(row.flat(Infinity).filter(Boolean), ["atlas"]);
  assert.match(row.label, /demo\/atlas/);
  for (const target of [row, row.at(-1), row.at(-2)]) target.click(null, { stop_propagation() {} });
  const props = { repo: "demo/atlas", path: main, open: [] };
  assert.deepEqual(app.overlays.map((o) => [o.mod, o.props]), [
    ["repo-start", props], ["repo-start", props], ["repo-start", { ...props, step: "branch" }],
  ]);
});

await testAsync("a sidebar reloaded before its pins helper retries startup once without a hover", async () => {
  const { exec } = globalThis.herdrStandIn;
  app.home = home;
  try {
    for (const installed of [true, false]) {
      const panel = new RepoSpaces(), cx = context();
      let calls = 0;
      cx.sleep = async () => {};
      globalThis.herdrStandIn.exec = async () => ++calls === 1 || !installed
        ? { code: 1, stderr: "unknown data request" }
        : { code: 0, stdout: `demo/atlas\tatlas\t${main}\t1\n` };
      panel.refreshPins(cx);
      await cx.settle();
      panel.refreshPins(cx);
      await cx.settle();
      assert.equal(calls, 2);
      assert.deepEqual(panel.pins, installed ? [atlasPin] : undefined);
    }
  } finally {
    globalThis.herdrStandIn.exec = exec;
  }
});

await testAsync("pin writes refresh the sidebar without overlapping scans, stale results or retries on every render", async () => {
  const panel = new RepoSpaces(), popup = new RepoStart(), cx = context();
  const initial = Promise.withResolvers();
  const { exec } = globalThis.herdrStandIn;
  app.home = home;
  const updated = [
    `demo/atlas\tatlas\t${main}\t1`, `demo/setup\tsetup\t${setup}\t0`, "bad\tbad\t/\t1",
    "demo/other\tother\trelative\t1", `demo/dotfiles\tdotfiles\t${home}/.dotfiles\t1`,
    `other/dotfiles\tdotfiles\t${home}/.dotfiles\t1`,
  ].join("\n");
  const replies = [initial.promise, { code: 0, stdout: updated }, { code: 1, stdout: "" }, { code: 0, stdout: "" }];
  const scans = [];
  globalThis.herdrStandIn.exec = (command, args) => {
    assert.equal(command, "zsh");
    if (args[2] === "pin") return Promise.resolve({ code: 0, stdout: "demo/atlas\n" });
    assert.deepEqual(args, ["-f", `${home}/.local/bin/cs-data.zsh`, "pins"]);
    scans.push(panel.pins);
    return Promise.resolve(replies.shift());
  };
  try {
    panel.refreshPins(cx);
    const repos = [{ ...atlasPin, label: "atlas", pinned: false }];
    Object.assign(popup, { step: "repos", at: 0, filters: { repos: { value: () => "", focus() {} } }, pendingPins: new Set(), repoOrder: repos, lists: { repos } });
    popup.updateChoices();
    const pin = popup.pinButton(0, popup.rows[0], {});
    assert.match(pin.tip, /Spaces.*Ctrl-S/);
    assert.equal(pin.label, pin.tip);
    const write = context();
    // A closed popup cancels its own tasks. The write and notification must survive Esc.
    const keys = {
      ...write, stop_propagation() {},
      spawn(fn, options) {
        return write.spawn((cx) => app.closed !== "popup" || options?.owner === null ? fn(cx) : undefined);
      },
    };
    popup.trail = [];
    popup.onKey({ keystroke: "ctrl-s" }, keys);
    popup.onKey({ key: "escape" }, keys);
    await write.settle();
    assert.ok(app.shared.has("repo-start.pinsChanged"));
    panel.refreshPins(cx);
    assert.equal(scans.length, 1);
    initial.resolve({ code: 0, stdout: `demo/setup\tsetup\t${setup}\t1\n` });
    await cx.settle();
    assert.deepEqual(scans, [undefined, undefined], "a pin write during discovery discards the stale list before a second scan");
    assert.deepEqual(panel.pins, [atlasPin, { key: "demo/dotfiles", path: `${home}/.dotfiles` }]);
    const pins = panel.pins;
    panel.refreshPins(cx, true);
    await cx.settle();
    assert.equal(scans.length, 2, "hovering while fresh does not scan again");
    panel.pinsAt -= 60_000;
    panel.refreshPins(cx, true);
    await cx.settle();
    assert.equal(panel.pins, pins, "a failed refresh keeps the last good list");
    panel.refreshPins(cx, true);
    await cx.settle();
    assert.equal(scans.length, 3);
    panel.pinsAt -= 60_000;
    panel.refreshPins(cx, true);
    await cx.settle();
    assert.deepEqual(panel.pins, [], "a later hover picks up an unpin in the shell");
  } finally {
    globalThis.herdrStandIn.exec = exec;
  }
});

test("the popup starts local sessions with the installed workbench and remote rows use the remote command", () => {
  app.home = home;
  app.launches = [];
  const popup = new RepoStart(), panel = new RepoSpaces(), cx = context();
  popup.target = { folder: main };
  popup.rows = [{ profile: { id: "team1" } }, { action: "saved" }];
  popup.choose(0, cx);
  popup.choose(1, cx);
  popup.step = "continue";
  popup.session = { target: "/h/a.jsonl" };
  popup.choose(0, cx);
  panel.placeButtons({ path: "/remote", machine: "box" })[0].start();
  const script = `${home}/.local/bin/workbench`;
  assert.deepEqual(app.launches, [
    ["space.new", { folder: main, machine: "", argv: [script, "--here", "--start", "team1"] }],
    ["space.new", { folder: main, machine: "", argv: [script, "--here"] }],
    ["space.new", { folder: main, machine: "", argv: [script, "--here", "--session", "/h/a.jsonl", "--config", `${home}/.claude-team1`] }],
    ["space.new", { folder: "/remote", machine: "box", argv: ["workbench", "--here"] }],
  ]);
});

// A scratch bare remote, its clone `a` with one pushed commit of the file f,
// and a second clone `b`, all with their own HOME and git config, never a
// repo of the user's; and a GitEngine whose sidebar shows `view`.
async function engineRepos(fn) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "repo-spaces-engine-")));
  Object.assign(app, { home: dir, notes: [], overlays: [] });
  app.env = gitEnv(dir);
  const git = (cwd, args) => {
    const r = spawnSync("env", gitArgv(args), { cwd, env: app.env, encoding: "utf8" });
    assert.equal(r.status, 0, `${args.join(" ")}: ${r.stderr}`);
    return r.stdout;
  };
  const write = (cwd, text) => writeFileSync(join(cwd, "f"), `${text}\n`);
  const commit = (cwd, text) => {
    write(cwd, text);
    git(cwd, ["commit", "-qam", text]);
  };
  // Each logged run as its git command and first argument, such as "stash pop".
  const logged = () => {
    let text = "";
    try { text = readFileSync(logPath(dir), "utf8"); } catch {}
    return text.split("\n").filter(Boolean).map((l) => {
      const args = JSON.parse(l).argv.slice(3);
      while (args[0] === "-c") args.splice(0, 2);
      return args.slice(0, 2).join(" ");
    });
  };
  const view = { items: [], shown: null };
  const done = [];
  const engine = new GitEngine(() => view, (path) => done.push(path));
  const cx = context();
  try {
    git(dir, ["init", "-q", "--bare", "-b", "main", "remote.git"]);
    git(dir, ["clone", "-q", "remote.git", "a"]);
    const a = join(dir, "a");
    write(a, "1");
    git(a, ["add", "f"]);
    git(a, ["commit", "-qm", "1"]);
    git(a, ["push", "-q", "-u", "origin", "main"]);
    git(dir, ["clone", "-q", "remote.git", "b"]);
    const b = join(dir, "b");
    // The sidebar reads a shown checkout before any action on it.
    engine.refreshDue([a], cx);
    await cx.settle();
    await fn({ dir, a, b, git, write, commit, logged, engine, cx, view, done });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const toasts = () => app.notes.map((n) => n.title);

await testAsync("the worktree menu copies the root from a nested session even while Git is busy", () => engineRepos(async ({ a, dir, git, engine, cx, logged }) => {
  const root = join(dir, "review folder ");
  git(a, ["worktree", "add", "-q", "-b", "feat/review", root]);
  const nested = join(root, "scripts");
  mkdirSync(nested);
  const [{ place: { path } }] = run([agent("Review", nested, { named: true, branch: "feat/review" })]);
  assert.equal(path, nested);
  engine.refreshDue([path], cx);
  await cx.settle();
  const state = engine.git.get(path);
  const panel = new RepoSpaces();
  panel.engine = engine;
  panel.engine.net.set(state.common, { op: "fetch", path });
  const items = panel.menuItems(path, state);
  const at = items.findIndex((item) => item?.[1] === "Copy worktree path");
  assert.equal(items[at - 1], null);
  assert.equal(items[at + 1][1], "Copy worktree name");
  const copied = [];
  cx.write_to_clipboard = (text) => copied.push(text);
  let focused = 0;
  panel.moreFocus = { focus() { focused++; } };
  for (const [id, , , action] of items.slice(at, at + 2)) {
    assert.equal(action.enabled, true);
    panel.menu = { path };
    panel.chooseItem(id, path, cx);
    assert.equal(panel.menu, null);
    await cx.settle();
  }
  assert.equal(focused, 2);
  assert.deepEqual(copied, [root, "review folder "]);
  panel.chooseItem("copy-path", dir, cx);
  await cx.settle();
  assert.deepEqual(copied, [root, "review folder "], "failed lookup leaves the clipboard unchanged");
  assert.equal(app.notes.at(-1).level, "error");
  assert.deepEqual(logged(), []);
}));

await testAsync("Pull refuses a branch change after the button was drawn", () => engineRepos(async ({ a, git, engine, cx, logged }) => {
  const panel = new RepoSpaces();
  panel.engine = engine;
  const [[, pull]] = panel.gitGroup({ id: "place", path: a }, engine.git.get(a), false, {});
  git(a, ["switch", "-qc", "other", "--track", "origin/main"]);
  pull.click(null, { ...cx, stop_propagation() {} });
  await cx.settle();
  assert.deepEqual(logged(), []);
  assert.match(app.notes[0].body, /branch or upstream changed/);
}));

await testAsync("a pull and a stash exclude each other across folders of one checkout", () => engineRepos(async ({ a, engine, cx }) => {
  const sub = join(a, "sub");
  mkdirSync(sub);
  engine.refreshDue([a, sub], cx);
  await cx.settle();
  const state = engine.git.get(a);
  const actions = () => engine.actionsOf(sub, engine.git.get(sub), { dirty: true });
  const pull = engine.perform("pull", a, state, defaults, null, "a", cx);
  const stashEnabled = actions().stash.enabled;
  await pull;
  await cx.settle();
  const stash = engine.perform("stash", a, state, defaults, {}, "a", cx);
  const pullEnabled = actions().pull.enabled;
  await stash;
  await cx.settle();
  assert.deepEqual([stashEnabled, pullEnabled], [false, false]);
}));

await testAsync("a selected worker uses its own checkout for commands and warnings", () => engineRepos(async ({ a, b, engine }) => {
  const worker = agent("Worker", b, { status: "blocked", active: true });
  const buildView = () => sidebar([worker, agent("Lead", a)], [{ address: "Worker-t0", parent: "Lead-t0", state: "live" }]);
  const { items, shown } = buildView();
  const agents = (path) => engine.agentsIn(items, path, join(path, ".git"));
  assert.deepEqual([shownPlace(items, shown)?.path, (await agents(a)).length, (await agents(b)).length], [b, 0, 1]);
  worker.s.machine = "remote";
  const remote = buildView();
  assert.equal(shownPlace(remote.items, remote.shown), null);
  const background = sidebar([agent("Lead", a)], [
    { address: "bg", parent: "Lead-t0", state: "live", status: "working", cwd: b },
  ]);
  assert.equal((await engine.agentsIn(background.items, b, join(b, ".git"))).length, 1);
}));

await testAsync("a non-repo outside the checkout cannot block Pull under a translated Git locale", () => engineRepos(async ({ a, dir, engine, view, cx, logged }) => {
  app.env.LC_ALL = "es_ES.UTF-8";
  view.items = [{ place: { path: dir, entries: [{ status: "working", kids: [] }] } }];
  await engine.request("pull", a, cx);
  await cx.settle();
  assert.deepEqual(logged(), ["pull"]);
}));

function menuFor(path, engine, cx) {
  const sidebar = new RepoSpaces();
  sidebar.engine = engine;
  sidebar.menuFocus = sidebar.moreFocus = { focus() {} };
  sidebar.openMenu({ id: "place", path }, cx);
  return sidebar;
}

await testAsync("a stale status read cannot replace a newer one for the same open menu", () => engineRepos(async ({ a, write, engine }) => {
  const { exec } = globalThis.herdrStandIn;
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  globalThis.herdrStandIn.exec = async (...args) => {
    const reply = await exec(...args);
    if (args[1].includes("status")) {
      started.resolve();
      await release.promise;
    }
    return reply;
  };
  const first = context(), next = context();
  const sidebar = menuFor(a, engine, first);
  await started.promise;
  globalThis.herdrStandIn.exec = exec;
  write(a, "changed");
  sidebar.loadFacts(a, next);
  await next.settle();
  release.resolve();
  await first.settle();
  assert.equal(sidebar.menuItems(a, engine.git.get(a)).find((item) => item?.[0] === "stash")[3].enabled, true);
}));

await testAsync("Pop uses the stash selected in the menu or stops if it changed", () => engineRepos(async ({ a, git, write, engine, cx, logged }) => {
  write(a, "mine");
  git(a, ["stash", "push"]);
  const sidebar = menuFor(a, engine, cx);
  await cx.settle();
  write(a, "theirs");
  git(a, ["stash", "push"]);
  sidebar.chooseItem("pop", a, cx);
  await cx.settle();
  assert.deepEqual(logged(), []);
  assert.match(app.notes[0].body, /newest stash changed/);
}));

await testAsync("Abort merge from a stale menu cannot abort a later rebase", () => engineRepos(async (repos) => {
  const { a, git, engine, cx, logged } = repos;
  await conflictedPull(repos);
  const sidebar = menuFor(a, engine, cx);
  await cx.settle();
  assert.equal(sidebar.menuItems(a, engine.git.get(a)).find((item) => item?.[0] === "abort")[1], "Abort merge");
  git(a, ["merge", "--abort"]);
  const rebase = spawnSync("git", ["rebase", "origin/main"], { cwd: a, env: app.env, encoding: "utf8" });
  assert.equal(rebase.status, 1, rebase.stderr);
  sidebar.chooseItem("abort", a, cx);
  await cx.settle();
  assert.deepEqual(logged(), ["pull"]);
  assert.equal(git(a, ["diff", "--name-only", "--diff-filter=U"]), "f\n");
}));

await testAsync("the sidebar reads pull and auto-fetch settings for each worktree and fetches from the one that enabled it", () => engineRepos(async ({ dir, a, git, logged, engine, cx }) => {
  const sibling = join(dir, "feat");
  git(a, ["worktree", "add", "-q", "-b", "feat", sibling]);
  git(a, ["config", "extensions.worktreeConfig", "true"]);
  git(sibling, ["config", "--worktree", "pull.ff", "only"]);
  git(sibling, ["config", "--worktree", "herdr.autofetch", "true"]);
  git(sibling, ["branch", "--set-upstream-to=origin/main"]);
  engine.refreshDue([a, sibling], cx);
  await cx.settle();
  const pull = (path) => engine.actionsOf(path, { ...engine.git.get(path), ahead: 1, behind: 1 }).pull;
  assert.equal(pull(sibling).enabled, false);
  assert.equal(pull(a).enabled, true);
  engine.autoFetch(cx);
  await cx.settle();
  assert.deepEqual(logged(), ["fetch --all"]);
  assert.equal(JSON.parse(readFileSync(logPath(dir), "utf8")).path, sibling);
}));

await testAsync("Sync reports an unreadable branch after pull and never pushes it", () => engineRepos(async ({ a, commit, logged, engine, cx }) => {
  commit(a, "local");
  const { exec } = globalThis.herdrStandIn;
  let reads = 0;
  globalThis.herdrStandIn.exec = (command, args, options) => {
    if (args.includes("for-each-ref") && ++reads === 2) return Promise.resolve({ code: 128, stdout: "", stderr: "failed to read refs" });
    return exec(command, args, options);
  };
  try {
    await engine.request("sync", a, cx);
    await cx.settle();
    assert.deepEqual(logged(), ["pull"]);
    assert.deepEqual(toasts(), ["Sync failed in a"]);
  } finally {
    globalThis.herdrStandIn.exec = exec;
  }
}));

await testAsync("Push targets the displayed upstream even with a different pushRemote", () => engineRepos(async ({ a, dir, git, commit, engine, cx }) => {
  git(dir, ["clone", "-q", "--bare", "remote.git", "other.git"]);
  git(a, ["remote", "add", "other", join(dir, "other.git")]);
  git(a, ["config", "branch.main.pushRemote", "other"]);
  const base = git(a, ["rev-parse", "HEAD"]);
  commit(a, "local");
  await engine.request("push", a, cx);
  await cx.settle();
  assert.equal(git(join(dir, "other.git"), ["rev-parse", "main"]), base);
  assert.equal(git(join(dir, "remote.git"), ["rev-parse", "main"]), git(a, ["rev-parse", "HEAD"]));
}));

await testAsync("Sync leaves matching branches other than the shown one alone", () => engineRepos(async ({ a, dir, git, commit, engine, cx }) => {
  git(a, ["config", "push.default", "matching"]);
  git(a, ["push", "-q", "origin", "main:refs/heads/private"]);
  const base = git(a, ["rev-parse", "HEAD"]);
  commit(a, "private");
  git(a, ["branch", "private"]);
  commit(a, "local");
  await engine.request("sync", a, cx);
  await cx.settle();
  assert.equal(git(join(dir, "remote.git"), ["rev-parse", "private"]), base);
  assert.equal(git(join(dir, "remote.git"), ["rev-parse", "main"]), git(a, ["rev-parse", "HEAD"]));
}));

const working = (path) => ({ place: { path, machine: "", label: "main", entries: [{ status: "working", title: "Fix", kids: [] }] } });
const answer = (overlay) => overlay.props.command.name.slice("repo-spaces.".length);

await testAsync("a session that starts during the git read gets a confirmation", () => engineRepos(async ({ a, engine, cx, view, logged }) => {
  const request = engine.request("pull", a, cx);
  view.items = [working(a)];
  await request;
  await cx.settle();
  assert.deepEqual(logged(), []);
  assert.equal(app.overlays[0]?.mod, "confirm");
}));

await testAsync("a session in another folder of the checkout also needs confirmation", () => engineRepos(async ({ a, b, engine, cx, view, logged }) => {
  const sub = join(a, "sub");
  mkdirSync(sub);
  engine.refreshDue([a, sub], cx);
  await cx.settle();
  view.items = [working(sub), working(b)];
  await engine.request("pull", a, cx);
  await cx.settle();
  assert.deepEqual(logged(), []);
  assert.equal(app.overlays[0]?.mod, "confirm");
  engine.refreshDue([], cx); // The rail hides Git controls, but the palette still works.
  await engine.request("pull", a, cx);
  await cx.settle();
  assert.deepEqual(logged(), []);
  assert.match(app.overlays[1]?.props.title, /1 agent works there/);
  writeFileSync(join(sub, ".git"), "broken");
  await engine.request("pull", a, cx);
  await cx.settle();
  assert.deepEqual(logged(), []);
  assert.match(app.notes[0].body, /Could not check the agents/);
}));

await testAsync("an old confirmation cannot run a newer operation in a different checkout", () => engineRepos(async ({ a, b, engine, cx, view, logged }) => {
  view.items = [working(a), working(b)];
  await engine.request("pull", a, cx);
  await engine.request("pull", b, cx);
  engine.gitCommand(answer(app.overlays[0]), cx);
  await cx.settle();
  assert.deepEqual(logged(), []);
  engine.gitCommand(answer(app.overlays[1]), cx);
  await cx.settle();
  assert.deepEqual(logged(), ["pull"]);
}));

await testAsync("Pop keeps a replacement stash from the same branch made after its prompt", () => engineRepos(async ({ a, git, write, engine, cx, view, logged }) => {
  view.items = [working(a)];
  write(a, "mine");
  git(a, ["stash", "push"]);
  await engine.request("pop", a, cx);
  write(a, "theirs");
  git(a, ["stash", "push"]);
  engine.gitCommand(answer(app.overlays[0]), cx);
  await cx.settle();
  assert.deepEqual(logged(), []);
  assert.equal(git(a, ["stash", "list"]).trim().split("\n").length, 2);
  assert.match(app.notes[0].body, /newest stash changed/);
}));

await testAsync("a changed upstream cancels the pending pull", () => engineRepos(async ({ a, git, engine, cx, view, logged }) => {
  view.items = [working(a)];
  await engine.request("pull", a, cx);
  git(a, ["push", "-q", "origin", "main:refs/heads/other"]);
  git(a, ["branch", "--set-upstream-to=origin/other"]);
  engine.gitCommand(answer(app.overlays[0]), cx);
  await cx.settle();
  assert.deepEqual(logged(), []);
  assert.match(app.notes[0].body, /changed/);
}));

await testAsync("a local upstream disables Push and Sync before any pull", () => engineRepos(async ({ a, git, commit, engine, cx, logged }) => {
  git(a, ["branch", "other"]);
  git(a, ["branch", "--set-upstream-to=other"]);
  commit(a, "local");
  await engine.request("sync", a, cx);
  await cx.settle();
  assert.deepEqual(logged(), []);
  assert.match(app.notes[0].body, /remote branch/);
  engine.refreshGit([a], cx);
  await cx.settle();
  const actions = engine.actionsOf(a, engine.git.get(a));
  assert.equal(actions.push.enabled, false);
  assert.equal(actions.sync.enabled, false);
  assert.equal(actions.pull.enabled, true);
}));

await testAsync("auto-fetch waits for the latest settings before starting another fetch", () => engineRepos(async ({ a, git, engine, cx, logged }) => {
  git(a, ["config", "herdr.autofetch", "true"]);
  engine.refreshGit([a], cx);
  await cx.settle();
  git(a, ["config", "herdr.autofetch", "false"]);
  const { shared } = globalThis.herdrStandIn;
  globalThis.herdrStandIn.shared = () => 1;
  try {
    engine.followConfigChange(cx);
    engine.autoFetch(cx);
    await cx.settle();
    assert.deepEqual(logged(), []);
  } finally {
    globalThis.herdrStandIn.shared = shared;
  }
}));

await testAsync("the engine fetches a repo once at a time, logs it, reads its counts again and shows a failure", () => engineRepos(async ({ a, b, git, commit, logged, engine, cx }) => {
  const common = engine.git.get(a).common;
  commit(b, "2");
  commit(b, "3");
  git(b, ["push", "-q"]);
  assert.equal(engine.git.get(a).behind, 0, "the counts read no network");
  await Promise.all([engine.fetchRepo(common, a, cx), engine.fetchRepo(common, a, cx)]);
  await cx.settle();
  assert.deepEqual(logged(), ["fetch --all"], "a second fetch of the repo while one runs does nothing");
  assert.deepEqual(countParts(engine.git.get(a)), ["↓2"]);
  assert.equal(engine.fetched.get(common).error, null);
  assert.equal(engine.net.size, 0);
  assert.deepEqual(app.notes, []);

  git(a, ["remote", "set-url", "origin", "/nowhere/remote.git"]);
  await engine.request("fetch", a, cx);
  await cx.settle();
  assert.deepEqual(logged(), ["fetch --all", "fetch --all"]);
  assert.deepEqual(toasts(), ["Fetch failed in a"]);
  assert.match(engine.fetched.get(common).error, /nowhere/);
  engine.gitCommand("git-output", cx);
  assert.deepEqual(app.overlays.map((o) => [o.mod, o.props.tab, o.props.path]), [["repo-git", "output", a]], "the toast's action shows the failed checkout's output");
}));

await testAsync("auto-fetch fetches a repo with herdr.autofetch set, once per its minutes", () => engineRepos(async ({ a, git, logged, engine, cx }) => {
  engine.autoFetch(cx);
  await cx.settle();
  assert.deepEqual(logged(), [], "off by default");
  git(a, ["config", "herdr.autofetch", "true"]);
  engine.refreshGit([a], cx);
  await cx.settle();
  engine.autoFetch(cx);
  await cx.settle();
  engine.autoFetch(cx);
  await cx.settle();
  assert.deepEqual(logged(), ["fetch --all"], "the next one waits herdr.autofetchMinutes");
}));

await testAsync("the engine pulls with the repo's strategy: merge, rebase, and fast-forward only, which refuses a diverged branch", async () => {
  for (const [strategy, config] of [["merge", ["pull.rebase", "false"]], ["rebase", ["pull.rebase", "true"]], ["ff-only", ["pull.ff", "only"]]]) {
    await engineRepos(async ({ a, b, git, commit, logged, engine, cx }) => {
      git(a, ["config", ...config]);
      commit(b, "2");
      commit(b, "3");
      git(b, ["push", "-q"]);
      writeFileSync(join(a, "g"), "local\n");
      git(a, ["add", "g"]);
      git(a, ["commit", "-qm", "local"]);
      git(a, ["fetch", "-q"]);
      engine.refreshGit([a], cx);
      await cx.settle();
      assert.deepEqual(countParts(engine.git.get(a)), ["↓2", "↑1"], strategy);
      await engine.request("pull", a, cx);
      await cx.settle();
      if (strategy === "ff-only") {
        assert.deepEqual(toasts(), ["Can't pull in a"]);
        assert.match(app.notes[0].body, /Can't fast-forward/);
        assert.deepEqual(logged(), [], "a refused pull runs nothing");
        git(a, ["reset", "-q", "--hard", "HEAD~1"]);
        engine.refreshGit([a], cx);
        await cx.settle();
        app.notes.length = 0;
        await engine.request("pull", a, cx);
        await cx.settle();
      }
      assert.deepEqual(toasts(), ["Pulled 2 commits into a"], strategy);
      assert.deepEqual(logged(), ["pull"], strategy);
      assert.equal(git(a, ["show", "HEAD:f"]), "3\n", strategy);
      const merges = Number(git(a, ["rev-list", "--count", "--merges", "HEAD"]));
      const ahead = { merge: 2, rebase: 1, "ff-only": 0 }[strategy];
      assert.deepEqual([merges, engine.git.get(a).behind, engine.git.get(a).ahead], [strategy === "merge" ? 1 : 0, 0, ahead], strategy);
      assert.match(git(a, ["log", "-1", "--format=%s"]), { merge: /^Merge /, rebase: /^local$/m, "ff-only": /^3$/m }[strategy], strategy);
    });
  }
});

await testAsync("Sync pulls, then pushes what the branch has ahead after the pull; Push pushes alone", () => engineRepos(async ({ a, b, git, commit, logged, engine, cx }) => {
  git(a, ["config", "pull.rebase", "true"]);
  commit(b, "2");
  git(b, ["push", "-q"]);
  writeFileSync(join(a, "g"), "local\n");
  git(a, ["add", "g"]);
  git(a, ["commit", "-qm", "local"]);
  await engine.request("sync", a, cx);
  await cx.settle();
  assert.deepEqual(toasts(), ["Synced a: pulled 1 commit, pushed 1 commit"]);
  assert.deepEqual(logged(), ["pull", "push --no-follow-tags"], "a sync that pushes logs two runs");
  assert.equal(git(b, ["ls-remote", "origin", "main"]).split("\t")[0], git(a, ["rev-parse", "HEAD"]).trim());
  commit(a, "4");
  engine.refreshGit([a], cx);
  await cx.settle();
  await engine.request("push", a, cx);
  await cx.settle();
  assert.deepEqual(toasts().slice(1), ["Pushed 1 commit from a"]);
  assert.deepEqual(engine.git.get(a).ahead, 0);
}));

await testAsync("a pull asks first while an agent works in the checkout, and its confirm runs it", () => engineRepos(async ({ a, b, git, commit, logged, engine, cx, view }) => {
  git(a, ["config", "pull.rebase", "false"]);
  commit(b, "2");
  git(b, ["push", "-q"]);
  view.items = [{ place: { path: a, machine: "", label: "main", entries: [{ status: "working", title: "Fix", kids: [] }] } }];
  await engine.request("pull", a, cx);
  assert.deepEqual(app.overlays.map((o) => [o.mod, o.props.title]), [["confirm", "Pull into main while 1 agent works there?"]]);
  assert.match(app.overlays[0].props.command.name, /^repo-spaces\.pull-\d+-confirmed$/);
  assert.deepEqual(logged(), []);
  engine.gitCommand("stash-confirmed", cx);
  await cx.settle();
  assert.deepEqual(logged(), [], "another confirm's answer runs nothing");
  await engine.request("pull", a, cx);
  engine.gitCommand(answer(app.overlays[1]), cx);
  await cx.settle();
  assert.deepEqual(logged(), ["pull"]);
  assert.deepEqual(toasts(), ["Pulled 1 commit into main"]);
}));

// A merge conflict in f: b and a each change f, and a pulls with merge.
async function conflictedPull({ a, b, git, commit, engine, cx }) {
  git(a, ["config", "pull.rebase", "false"]);
  commit(b, "theirs");
  git(b, ["push", "-q"]);
  commit(a, "mine");
  await engine.request("pull", a, cx);
  await cx.settle();
}

await testAsync("a failed pull shows until a read finds its checkout changed, as after a conflict fixed in a terminal", () => engineRepos(async (repos) => {
  const { a, git, write, engine, cx } = repos;
  await conflictedPull(repos);
  assert.deepEqual(toasts(), ["Pull failed in a"]);
  assert.equal(app.notes[0].body, "CONFLICT (content): Merge conflict in f");
  assert.deepEqual(engine.git.get(a).conflict, { op: "merge", files: 1 });
  assert.equal(engine.failed.get(a)?.op, "pull", "the read after the failure keeps it");
  engine.refreshGit([a], cx);
  await cx.settle();
  assert.equal(engine.failed.get(a)?.op, "pull", "an unchanged checkout keeps it");
  write(a, "both");
  git(a, ["commit", "-qam", "merged"]);
  engine.refreshGit([a], cx);
  await cx.settle();
  assert.equal(engine.failed.get(a), undefined, "the merge committed");
  assert.deepEqual([engine.git.get(a).conflict, engine.git.get(a).ahead], [null, 2]);
}));

await testAsync("Abort ends a stopped merge and clears its failure", () => engineRepos(async (repos) => {
  const { a, git, logged, engine, cx } = repos;
  await conflictedPull(repos);
  await engine.request("abort", a, cx);
  await cx.settle();
  assert.deepEqual(logged(), ["pull", "merge --abort"]);
  assert.deepEqual([engine.git.get(a).conflict, engine.failed.get(a)], [null, undefined]);
  assert.equal(git(a, ["status", "--porcelain"]), "");
}));

await testAsync("Stash and Pop run in the checkout, and Pop refuses a stash that a sibling worktree pushed after its check", () => engineRepos(async ({ dir, a, git, write, logged, engine, cx, done }) => {
  const sibling = join(dir, "feat");
  git(a, ["worktree", "add", "-q", "-b", "feat", sibling]);
  write(a, "mine");
  await engine.request("stash", a, cx);
  await cx.settle();
  assert.deepEqual([git(a, ["status", "--porcelain"]), git(a, ["stash", "list"]).split("\n").filter(Boolean).length], ["", 1]);
  await engine.request("pop", a, cx);
  await cx.settle();
  assert.deepEqual([readFileSync(join(a, "f"), "utf8"), git(a, STASH_ARGS)], ["mine\n", ""]);
  assert.deepEqual(logged(), ["stash push", "stash pop"]);
  assert.deepEqual(done, [a, a], "each operation's end lets the view load the menu's state again");

  await engine.request("stash", a, cx);
  await cx.settle();
  const checked = await factsOf(a);
  assert.deepEqual([checked.dirty, checked.stash.startsWith("WIP on main:")], [false, true]);
  write(sibling, "theirs");
  git(sibling, opArgs("stash", false));
  const state = engine.git.get(a);
  await engine.perform("pop", a, state, await engine.configOf(a), checked, "a", cx);
  await cx.settle();
  assert.deepEqual(toasts(), ["Pop failed in a"]);
  assert.match(app.notes[0].body, /newest stash changed/);
  assert.deepEqual(logged(), ["stash push", "stash pop", "stash push"], "the refused pop runs no git stash pop");
  assert.equal(readFileSync(join(a, "f"), "utf8"), "1\n");
  assert.equal(git(a, ["stash", "list"]).split("\n").filter(Boolean).length, 2);
  app.notes.length = 0;
  await engine.request("pop", a, cx);
  assert.deepEqual(toasts(), ["Can't pop in a"], "a fresh check finds the sibling's stash on top");
}));

console.log(`herdr-app repo-spaces: ${cases} cases passed`);

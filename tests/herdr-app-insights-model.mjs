#!/usr/bin/env node
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const host = ["checking", "machines", "exec", "home", "terminals", "panes", "agents", "run"]
  .map((name) => `export const ${name} = (...a) => globalThis.app.${name}(...a);`).join("\n");
registerHooks({
  resolve: (name, ctx, next) => name === "herdr"
    ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx),
});
const { Insights } = await import("../herdr-app/mods/prompt-insights/model.js");

const tick = () => new Promise((resolve) => setImmediate(resolve));
const ready = (name) => ({ name: name || null, layout: "ready" });
const prompt = (key, time, at = 0) => ({
  key, time, tool: "codex", id: key, name: key, cwd: "/sample", profile: "codex",
  sessionRevision: "saved", prompts: 1, messages: 2, matched: 1, stale: false, ordered: true,
  at, turn: String(at), role: "user", anchor: "text", byte: 0, excerpt: "hello",
});
const changed = { code: "changed", error: "Saved history changed." };
function page(input, data, revision = "r1", size = 30) {
  const start = input.cursor?.offset ?? 0;
  if (input.revision && input.revision !== revision) return changed;
  const rows = data.slice(start, start + Math.min(size, input.limit));
  const offset = start + rows.length;
  const counts = { prompts: data.length, sessions: new Set(data.map((r) => r.key)).size };
  return {
    rows, revision, next: offset < data.length ? { revision, offset, scope: "bound" } : null,
    counts: { ...counts, projects: data.length ? 1 : 0 }, tools: { codex: counts }, warnings: [],
    coverage: { stale: 0, unordered: 0, titleOnly: 0, withoutReplies: 0 },
  };
}

function setup(history, refresh = () => ({ changed: false })) {
  const tasks = [], calls = [];
  const cx = {
    spawn(fn) { tasks.push(Promise.resolve().then(() => fn(cx))); },
    notify() {},
    async settle() { while (tasks.length) await Promise.all(tasks.splice(0)); },
  };
  const app = globalThis.app = {
    machines: () => [ready("")], checking: () => false, home: () => "/viewer",
    async exec(file, args, { on }) {
      const { op, ...input } = JSON.parse(args[0]);
      const machine = on ?? "";
      calls.push({ op, machine, ...input });
      const result = await (op === "refresh" ? refresh : history)(input, machine);
      return { code: 0, stdout: JSON.stringify(result) };
    },
  };
  return { model: new Insights(), app, cx, calls };
}

const pattern = (key, independent = 3) => ({
  key, name: "No bold text", version: "v1", occurrences: 9, sessions: 7, independent,
  rule: independent < 3 ? "" : "No bold text", reason: "", feedback: "",
});
function groups(input, rows, revision = "r1") {
  const result = page(input, rows, revision, 5);
  if (result.counts) result.counts.patterns = rows.length;
  return result;
}

test("patterns merge by independent origins and only fetch selected evidence on its own machine", async () => {
  const data = Array.from({ length: 18 }, (_, i) => pattern(String(i), 6 - (i >> 2)));
  const { model, cx, app, calls } = setup((input) => input.view === "examples"
    ? page(input, Array.from({ length: 9 }, (_, i) => prompt("e" + i, 12 - i, i)), "r1", 4)
    : groups(input, data));
  app.machines = () => [ready("studio"), ready("")];
  model.init(cx);
  model.setView(cx, "patterns");
  await cx.settle();
  assert.equal(model.counts.patterns, 36);
  assert.deepEqual(model.patterns.slice(0, 9).map((p) => [p.machine, p.independent]),
    [...Array(4).fill(["", 6]), ...Array(4).fill(["studio", 6]), ["", 5]]);
  assert.ok(calls.filter((r) => r.op === "insights").every((r) => r.sort === "independent"));
  const first = model.patterns;
  model.page(cx, 1);
  await cx.settle();
  assert.equal(new Set([...first, ...model.patterns].map((p) => p.key)).size, 36);
  model.page(cx, -1);
  await cx.settle();
  const selected = model.patterns[4];
  model.choosePattern(cx, selected);
  await cx.settle();
  assert.equal(model.examples.length, 4);
  assert.equal(model.examples[3].at, 3);
  assert.equal(model.moreExamples, true);
  for (const step of [1, 1, -1]) {
    model.pageExamples(cx, step);
    await cx.settle();
  }
  assert.equal(model.examplePage, 1);
  assert.equal(model.examples[0].sourceKey, "e4");
  assert.ok(calls.filter((r) => r.view === "examples").every((r) =>
    r.machine === "studio" && r.pattern === selected.sourceKey && r.revision === "r1"));
  app.machines = () => [ready("")];
  model.sync(cx);
  await cx.settle();
  assert.equal(model.unavailable, true);
  assert.equal(model.examples.length, 0);
  assert.equal(model.counts.patterns, 18);
  model.choosePattern(cx, null);
  assert.equal(model.unavailable, false);
});

test("a delayed example cannot enable a different rule, and feedback never sends the rule text", async () => {
  const late = Promise.withResolvers();
  let state = "", revision = "r1";
  const { model, cx, calls } = setup((input) => {
    if (input.feedback !== undefined) {
      state = input.feedback;
      return { feedback: state, revision: revision += "x" };
    }
    if (input.view === "examples") return input.pattern === "a" ? late.promise : page(input, [prompt("e", 1)], revision);
    return groups(input, [pattern("a"), { ...pattern("b"), feedback: state }], revision);
  });
  model.init(cx);
  model.setView(cx, "recommendations");
  await cx.settle();
  model.choosePattern(cx, model.patterns[0]);
  await tick();
  model.choosePattern(cx, model.patterns[1]);
  late.resolve({ error: "old request" });
  await cx.settle();
  assert.equal(model.patternError, "");
  assert.equal(model.examples[0].sourceKey, "e");
  for (const action of ["useful", "dismissed", ""]) {
    model.feedback(cx, action);
    await cx.settle();
    assert.equal(model.pattern.sourceKey, "b");
    assert.equal(model.pattern.feedback, action);
  }
  const writes = calls.filter((r) => r.op === "insight-feedback");
  assert.equal(writes.length, 3);
  assert.ok(writes.every((r) => r.key === "b" && r.version === "v1" && !JSON.stringify(r).includes("bold")));
});

test("deep example pages replay a bounded history and an offline selected example drops its evidence", async () => {
  let fail = false;
  const { model, cx, app } = setup((input) => {
    if (input.view !== "examples") return groups(input, [pattern("a")]);
    if (fail) return { error: "offline" };
    return page(input, Array.from({ length: 25 }, (_, i) => prompt("e" + i, 25 - i, i)), "r1", 1);
  });
  model.init(cx);
  model.setView(cx, "patterns");
  await cx.settle();
  model.choosePattern(cx, model.patterns[0]);
  await cx.settle();
  for (const delta of [1, -1]) for (let i = 0; i < 24; i++) {
    const expected = model.examplePage + delta;
    model.pageExamples(cx, delta);
    await cx.settle();
    assert.equal(model.examples[0].at, expected);
  }
  fail = true;
  model.pageExamples(cx, 1);
  await cx.settle();
  assert.ok(model.patternError);
  assert.equal(model.examplePage, 0);
  fail = false;
  model.pageExamples(cx, 0);
  await cx.settle();
  assert.equal(model.examples[0].at, 1);
  model.select(model.examples[0]);
  app.machines = () => [];
  model.sync(cx);
  assert.equal(model.unavailable, true);
  assert.equal(model.pattern.sourceKey, "a");
  assert.deepEqual(model.examples, []);
});

test("a changed evidence page restarts on a fresh list only once", async () => {
  for (const failures of [1, 2]) {
    let reads = 0, revision = "r1";
    const { model, cx } = setup((input) => {
      if (input.view !== "examples") return groups(input, [pattern("a")], revision);
      if (++reads <= failures) revision += "x";
      return page(input, [prompt("e", 1)], revision);
    });
    model.init(cx);
    model.setView(cx, "patterns");
    await cx.settle();
    model.choosePattern(cx, model.patterns[0]);
    await cx.settle();
    assert.equal(reads, 2);
    if (failures === 1) assert.equal(model.examples[0].sourceKey, "e");
    else assert.match(model.patternError, /changed/);
  }
});

test("three streams match a complete sort through short helper pages, ties and undated turns", async () => {
  const machines = ["studio", "", "air"];
  const data = Array.from({ length: 183 }, (_, i) => prompt(`s${String(i >> 1).padStart(3, "0")}`, 22 - (i >> 3), i % 2));
  const { model, app, cx, calls } = setup((input) => page(input, data, "r1", 11));
  app.machines = () => machines.map(ready);
  model.init(cx);
  await cx.settle();
  assert.equal(model.rows.length, 4);
  assert.equal(model.more, false);
  model.setView(cx, "prompts");
  model.filter(cx, { days: 0 });
  await cx.settle();
  assert.deepEqual(model.counts, { prompts: 549, sessions: 276, projects: 3 });
  assert.deepEqual(model.tools.codex, { prompts: 549, sessions: 276 });
  const expected = machines.flatMap((machine) => data.map((r) => [r.time, machine, r.key, r.at]))
    .sort((a, b) => b[0] - a[0] || a[1].localeCompare(b[1]) || a[2].localeCompare(b[2]) || a[3] - b[3]);
  const ids = () => model.rows.map((r) => [r.time, r.machine, r.sourceKey, r.at]);
  const seen = new Set();
  for (let i = 0; i < 19; i++) {
    assert.equal(model.pageIndex, i);
    assert.deepEqual(ids(), expected.slice(i * 30, i * 30 + 30));
    for (const row of model.rows) seen.add(row.key);
    if (i === 18) break;
    model.page(cx, 1);
    await cx.settle();
  }
  assert.equal(seen.size, 549);
  assert.equal(model.more, false);
  assert.ok(calls.filter((c) => c.cursor).every((c) => c.revision === "r1" && c.cursor.scope === "bound"));
  for (let i = 17; i >= 0; i--) {
    model.page(cx, -1);
    await cx.settle();
    assert.deepEqual(ids(), expected.slice(i * 30, i * 30 + 30));
  }
});

test("replaying beyond the bookmarks checks for external changes on a machine exhausted on page one", async () => {
  const data = Array.from({ length: 500 }, (_, i) => prompt(String(i), 500 - i));
  let remote = "old";
  const { model, cx, app } = setup((input, machine) => machine
    ? page(input, [prompt(remote, 501)], remote) : page(input, data));
  app.machines = () => [ready(""), ready("air")];
  model.init(cx);
  model.setView(cx, "prompts");
  await cx.settle();
  for (let i = 0; i < 16; i++) {
    model.page(cx, 1);
    await cx.settle();
  }
  remote = "new";
  for (let i = 0; i < 16; i++) {
    model.page(cx, -1);
    await cx.settle();
  }
  assert.equal(model.pageIndex, 0);
  assert.equal(model.rows[0].id, "new");
});

test("an oversized continuation leaves the valid prefix readable and can be retried", async () => {
  let blocked = true;
  const { model, cx } = setup((input) => blocked && input.cursor
    ? { error: "Too large", code: "oversized" }
    : page(input, [prompt("first", 2), prompt("large", 1)], "r1", 1));
  model.init(cx);
  model.setView(cx, "prompts");
  await cx.settle();
  assert.deepEqual(model.rows.map(r => r.id), ["first"]);
  assert.equal(model.counts.prompts, 2);
  assert.match(model.warnings.join(), /too large/);
  assert.equal(model.more, false);
  blocked = false;
  model.retry(cx);
  await cx.settle();
  assert.deepEqual(model.rows.map(r => r.id), ["first", "large"]);
  assert.deepEqual(model.warnings, []);
});

test("a failed page keeps the last committed cursor, including partially consumed hosts", async () => {
  const data = Array.from({ length: 64 }, (_, i) => prompt(String(i), 100 - i));
  let fail = true;
  const { model, app, cx, calls } = setup((input, machine) => {
    if (machine && input.cursor && fail) return { error: "contains a private query" };
    return page(input, machine ? data : data.slice(0, 9));
  });
  app.machines = () => [ready("air"), ready("")];
  model.init(cx);
  model.setView(cx, "sessions");
  await cx.settle();
  const first = model.rows;
  model.page(cx, 1);
  await cx.settle();
  assert.equal(model.pageIndex, 0);
  assert.deepEqual(model.rows, first);
  assert.equal(model.counts.sessions, 73);
  assert.match(model.warnings.join(), /air/);
  assert.doesNotMatch(model.warnings.join(), /private query/);
  fail = false;
  model.retry(cx);
  await cx.settle();
  assert.equal(model.pageIndex, 1);
  assert.deepEqual(model.rows.map((r) => r.id), data.slice(21, 51).map((r) => r.id));
  assert.deepEqual(calls.filter((c) => c.cursor).map((c) => c.cursor.offset), [30, 30]);
  assert.deepEqual(model.warnings, []);
});

test("a missing continuation cannot silently end a list or hide repeated turn IDs", async () => {
  const rows = [prompt("session", 1), { ...prompt("session", 1, 1), turn: "0" }];
  let incomplete = true;
  const { model, cx } = setup((input) => {
    const reply = page(input, rows, "r1", 1);
    if (incomplete) reply.next = null;
    return reply;
  });
  model.init(cx);
  model.setView(cx, "prompts");
  await cx.settle();
  assert.equal(model.known, false);
  assert.deepEqual(model.rows, []);
  assert.match(model.warnings.join(), /invalid/i);
  incomplete = false;
  model.retry(cx);
  await cx.settle();
  assert.equal(model.rows.length, 2);
  assert.notEqual(model.rows[0].key, model.rows[1].key);
});

test("restart a changed revision once, then require Retry if the new snapshot also changed", async () => {
  const data = Array.from({ length: 64 }, (_, i) => prompt(String(i), 100 - i));
  let revision = "old", unstable = false;
  const { model, cx, calls } = setup((input) => unstable && input.cursor ? changed : page(input, data, revision));
  model.init(cx);
  model.setView(cx, "prompts");
  await cx.settle();
  revision = "new";
  model.page(cx, 1);
  await cx.settle();
  assert.equal(model.pageIndex, 1);
  assert.equal(model.rows[0].id, "30");
  assert.deepEqual(calls.filter((c) => c.cursor).map((c) => c.revision), ["old", "new"]);
  unstable = true;
  model.page(cx, 1);
  await cx.settle();
  assert.deepEqual(calls.filter((c) => c.cursor).map((c) => c.cursor.offset), [30, 30, 60, 30]);
  assert.match(model.warnings.join(), /changed.*retry/i);
  unstable = false;
  model.retry(cx);
  await cx.settle();
  assert.equal(model.pageIndex, 2);
  assert.equal(model.rows[0].id, "60");
});

test("a failed refresh never publishes new counts over old rows or abandons the target page", async () => {
  let data = Array.from({ length: 64 }, (_, i) => prompt(String(i), 100 - i));
  let fail = false;
  const { model, cx } = setup((input) =>
    fail && input.cursor ? { code: "oversized", error: "too large" } : page(input, data));
  model.init(cx);
  model.setView(cx, "prompts");
  await cx.settle();
  model.page(cx, 1);
  await cx.settle();
  data = [prompt("added", 101), ...data];
  fail = true;
  model.retry(cx);
  await cx.settle();
  assert.equal(model.counts.prompts, 64);
  assert.equal(model.rows[0].id, "30");
  assert.match(model.warnings.join(), /too large/);
  fail = false;
  model.retry(cx);
  await cx.settle();
  assert.equal(model.counts.prompts, 65);
  assert.equal(model.pageIndex, 1);
  assert.equal(model.rows[0].id, "29");
});

test("disconnect the only row on page two and reject the delayed response after reconnect", async () => {
  const late = Promise.withResolvers();
  const data = Array.from({ length: 30 }, (_, i) => prompt(String(i), 100 - i));
  let delay = false;
  const { model, cx, app } = setup((input, machine) =>
    machine && delay ? late.promise : page(input, machine ? [prompt("remote", 1)] : data));
  app.machines = () => [ready(""), ready("air")];
  model.init(cx);
  model.setView(cx, "prompts");
  await cx.settle();
  model.page(cx, 1);
  await cx.settle();
  assert.equal(model.rows.length, 1);
  const [row] = model.rows;
  assert.equal(row.machine, "air");
  model.select(row);
  delay = true;
  model.retry(cx);
  await tick();
  app.machines = () => [ready(""), { name: "air", layout: "unavailable" }];
  model.sync(cx);
  assert.equal(model.counts.prompts, 30);
  assert.ok(model.rows.every((r) => !r.machine));
  assert.equal(model.selected, row);
  assert.equal(model.unavailable, true);
  assert.match(model.warnings.join(), /air.*offline/i);
  await tick();
  assert.equal(model.pageIndex, 0);
  assert.equal(model.rows.length, 30);
  model.select(null);
  delay = false;
  app.machines = () => [ready(""), ready("air")];
  model.sync(cx);
  await tick();
  assert.equal(model.counts.prompts, 31);
  assert.equal(model.selected, null);
  model.select(model.rows[4]);
  late.resolve(page({ limit: 30 }, [prompt("obsolete", 999), prompt("wrong", 998)]));
  await cx.settle();
  assert.equal(model.selected.id, "4");
  assert.equal(model.counts.prompts, 31);
  assert.equal(model.rows[0].id, "0");
});

test("scope resolves dates once, sends private filters to selected ready machines only and stops on close", async () => {
  const late = Promise.withResolvers();
  const { model, app, cx, calls } = setup((input) => input.q === "old" ? late.promise : page(input, [prompt(input.q || "all", 1)]));
  app.machines = () => [ready(""), ready("air"), { name: "studio", layout: "unavailable" }];
  model.sync(cx);
  app.checking = () => true;
  model.init(cx);
  await cx.settle();
  assert.deepEqual(calls, []);
  app.checking = () => false;
  model.init(cx);
  await cx.settle();
  const initial = calls.filter((c) => c.op === "insights");
  assert.ok(initial.length >= 2);
  assert.equal(new Set(initial.map((c) => c.to)).size, 1);
  assert.equal(initial[0].to - initial[0].from, 30 * 86400000);
  model.filter(cx, { machine: "air", project: "/private", q: "old", tool: "codex" });
  await tick();
  model.filter(cx, { q: '"new filter"', days: 0 });
  await tick();
  assert.equal(model.rows[0].name, '"new filter"');
  assert.ok(calls.filter((c) => c.q).every((c) => c.machine === "air" && c.project === "/private" && c.tool === "codex"));
  assert.ok(calls.filter((c) => c.q === '"new filter"').every((c) => !("from" in c) && !("to" in c)));
  model.filter(cx, { machine: "studio" });
  assert.equal(model.scope.project, "");
  assert.equal(model.known, false);
  assert.deepEqual(model.rows, []);
  assert.ok(calls.every((c) => c.machine !== "studio"));
  model.close();
  late.resolve(page({ limit: 30 }, [prompt("late", 2)]));
  await cx.settle();
  assert.deepEqual(model.rows, []);
  assert.equal(model.known, false);
});

test("an unrelated new revision keeps the selected example on its later page", async () => {
  let revision = "one";
  const data = Array.from({ length: 9 }, (_, i) => prompt("e" + i, 10 - i));
  const { model, cx } = setup((input) => input.view === "examples"
    ? page(input, data, revision, 4) : groups(input, [pattern("a")], revision));
  model.init(cx);
  model.setView(cx, "patterns");
  await cx.settle();
  model.choosePattern(cx, model.patterns[0]);
  await cx.settle();
  model.pageExamples(cx, 1);
  await cx.settle();
  model.select(model.examples[1]);
  revision = "two";
  model.retry(cx);
  await cx.settle();
  assert.equal(model.examplePage, 1);
  assert.equal(model.examples[1].key, model.selected.key);
});

test("manual refresh includes newly saved sessions under one updated date range", async () => {
  const added = Date.now() - 1000;
  const { model, app, cx, calls } = setup((input) => page(input, input.to > added ? [prompt("new", added)] : []));
  app.machines = () => [ready(""), ready("studio")];
  model.init(cx);
  await cx.settle();
  model.until = added - 1;
  model.load(cx);
  await cx.settle();
  assert.equal(model.counts.prompts, 0);
  calls.length = 0;
  model.retry(cx);
  await cx.settle();
  assert.equal(model.counts.prompts, 2);
  assert.equal(new Set(calls.filter((r) => r.op === "insights").map((r) => r.to)).size, 1);
});

test("saved hit selection stays independent of filtered pages and uses the same date bounds", async () => {
  const { model, app, cx, calls } = setup((input) => page(input, [prompt("other", 101)]));
  const hit = { ...prompt("old", 0, 3), machine: "air", sourceKey: "old", key: '["air","old"]' };
  app.machines = () => [ready(""), ready("air")];
  model.init(cx, hit);
  await cx.settle();
  const selected = model.selected;
  assert.equal(selected?.machine, "air");
  assert.equal(selected.at, 3);
  assert.ok(model.rows.every((r) => r.id !== selected.id));
  const { from, to } = calls.find((c) => c.op === "insights");
  assert.equal(model.outsideScope(selected), "undated");
  assert.equal(model.outsideScope({ ...selected, time: from - 1 }), "dates");
  assert.equal(model.outsideScope({ ...selected, time: from }), "");
  assert.equal(model.outsideScope({ ...selected, time: to }), "dates");
  model.filter(cx, { machine: "", days: 0 });
  assert.equal(model.outsideScope(selected), "filters");
  assert.equal(model.outsideScope({ ...selected, machine: "" }), "");
  await cx.settle();
});

test("staggered refreshes reread only their own machine and keep the selected page after external commits", async () => {
  const names = ["", "air", "studio", "mini"];
  const stages = ["main", "exports"];
  const pending = new Map(names.map((name) => [name, new Map(stages.map((stage) => [stage, Promise.withResolvers()]))]));
  const data = new Map(names.map((name, i) => [name, Array.from({ length: 10 }, (_, j) => prompt(name + j, 100 - 4 * j - i))]));
  const { app, cx, model, calls } = setup(
    (input, machine) => page(input, data.get(machine), "r" + data.get(machine).length, 5),
    ({ stage }, machine) => pending.get(machine).get(stage).promise,
  );
  app.machines = () => names.map(ready);
  model.init(cx);
  model.setView(cx, "prompts");
  await tick();
  model.page(cx, 1);
  await tick();
  const sorted = () => [...data.values()].flat().sort((a, b) => b.time - a.time).map((r) => r.id);
  let time = 100;
  for (const stage of stages) for (const name of names) {
    data.get(name).unshift(prompt(name + stage, ++time));
    pending.get(name).get(stage).resolve({ changed: stage === "main", more: stage === "main" });
    await tick();
    assert.equal(model.pageIndex, 1);
    assert.deepEqual(model.rows.map((r) => r.id), sorted().slice(30));
    assert.equal(model.counts.prompts, sorted().length);
  }
  await cx.settle();
  const reads = calls.filter((c) => c.op === "insights" && !c.cursor);
  assert.deepEqual(names.map((name) => reads.filter((c) => c.machine === name).length), [3, 3, 3, 3]);
  const continuations = calls.filter((c) => c.cursor);
  assert.deepEqual(names.map((name) => continuations.filter((c) => c.machine === name).length), [5, 5, 5, 5]);
  model.page(cx, -1);
  await cx.settle();
  assert.deepEqual(model.rows.map((r) => r.id), sorted().slice(0, 30));
});

test("overlapping refreshes share pending first pages and discard a superseded reply", async () => {
  const local = Promise.withResolvers(), air = Promise.withResolvers(), stale = Promise.withResolvers();
  let fresh = false;
  const { app, cx, model, calls } = setup((input, machine) => {
    if (machine && !fresh) return stale.promise;
    return page(input, [prompt(machine || "local", 1)]);
  }, (_, machine) => machine ? air.promise : local.promise);
  app.machines = () => [ready(""), ready("air")];
  model.init(cx);
  await tick();
  local.resolve({ changed: false });
  await tick();
  fresh = true;
  air.resolve({ changed: false });
  await tick();
  assert.deepEqual(model.rows.map((r) => r.id), ["local", "air"]);
  stale.resolve(page({ limit: 4 }, [prompt("obsolete", 2)]));
  await cx.settle();
  assert.deepEqual(model.rows.map((r) => r.id), ["local", "air"]);
  assert.equal(calls.filter((c) => c.op === "insights").length, 4);
});

test("show cached history through both refresh stages, plus explicit partial, stale and upgrade notices", async () => {
  const main = Promise.withResolvers(), exports = Promise.withResolvers();
  let name = "cached";
  const { app, cx, model } = setup((input, machine) => {
    if (machine === "air") return { code: "upgrade", error: "Refresh history" };
    if (machine === "studio") return { error: "Session history is unavailable. Check the private cache and try again." };
    const result = page(input, [prompt(name, 1)]);
    result.coverage.stale = 1;
    result.warnings = ["stale"];
    return result;
  }, ({ stage }) => stage === "main" ? main.promise : exports.promise);
  app.machines = () => [ready(""), ready("air"), ready("studio")];
  model.init(cx);
  await tick();
  assert.equal(model.refreshing, true);
  assert.equal(model.rows[0].name, "cached");
  name = "main";
  main.resolve({ changed: true, more: true });
  await tick();
  assert.equal(model.rows[0].name, "main");
  assert.equal(model.refreshing, true);
  name = "exports";
  exports.resolve({ changed: true });
  await cx.settle();
  assert.equal(model.rows[0].name, "exports");
  assert.equal(model.refreshing, false);
  assert.equal(model.known, true);
  assert.equal(model.coverage.stale, 1);
  assert.equal(model.counts.sessions, 1);
  assert.match(model.warnings.join(), /air.*upgrade/i);
  assert.match(model.warnings.join(), /studio.*upgrade/i);
  assert.match(model.warnings.join(), /local.*stale/i);
});

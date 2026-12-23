#!/usr/bin/env node
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const host = ["checking", "machines", "terminals", "panes", "agents", "exec", "run", "home"]
  .map((name) => `export const ${name} = (...a) => globalThis.app.${name}(...a);`).join("\n");
registerHooks({
  resolve: (name, ctx, next) => name === "herdr"
    ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx),
});
const { SessionSearch, canAnalyze } = await import("../herdr-app/mods/repo-spaces/search.js");
const modal = await import("../herdr-app/mods/repo-start/search.js");
assert.equal(modal.SessionSearch, SessionSearch);

const ready = { name: null, layout: "ready" };
const studio = { name: "studio", layout: "ready" };
const hit = (key, time = 1, role = "name", extra = {}) => ({
  key, tool: "codex", profile: "codex", id: key, cwd: "/repo", name: key, time,
  count: 1, role, excerpt: "excerpt", at: 12, ...extra,
});
const page = (rows, more = false) => ({ rows, more, counts: { all: rows.length, running: 0, blocked: 0, completed: 0 } });
const message = (at) => ({ at, role: "user", text: `message ${at}` });
const read = { messages: [message(12)], offset: 12, more: false };
const cursor = (offset, reverse = false) => ({ offset, byte: 0, reverse });
const tick = () => new Promise((resolve) => setImmediate(resolve));

function setup(handle, inline = false) {
  const calls = [], runs = [], tasks = [];
  const cx = {
    async sleep() {},
    spawn(fn) { tasks.push(inline ? fn(cx) : Promise.resolve().then(() => fn(cx))); },
    notify() {},
    async settle() { while (tasks.length) await Promise.all(tasks.splice(0)); },
  };
  const app = globalThis.app = {
    machines: () => [ready], checking: () => false, home: () => "/my home",
    terminals: () => [], agents: () => [], panes: () => [],
    run: (...a) => runs.push(a),
    async exec(file, args, { on }) {
      const input = JSON.parse(args[0]);
      calls.push({ file, args, on, ...input });
      const result = await handle(input, on);
      return { code: 0, stdout: JSON.stringify(result), stderr: "" };
    },
  };
  return { app, calls, runs, cx, search: new SessionSearch() };
}

test("only saved names and anchored turns have an Insights action, including saved hits with a live pane", () => {
  const name = { ...hit("one"), sourceKey: "one", key: '["studio","one"]', machine: "studio", sessionRevision: "r", at: 0 };
  const turn = { ...name, role: "user", turn: "first", anchor: "a", byte: 0 };
  assert.ok(canAnalyze(name));
  assert.ok(canAnalyze(turn));
  assert.ok(canAnalyze({ ...turn, role: "assistant", terminal: "studio/t2", savedTime: 0 }));
  assert.equal(canAnalyze(undefined), false);
  for (const extra of [{ sourceKey: "live:t1" }, { role: "other" }, { turn: "" }, { anchor: "" }, { role: "name" },
    { sessionRevision: "" }, { machine: null }, { at: -1 }, { at: 1.5 }, { byte: -1 }, { byte: 0.3 }]) {
    assert.equal(canAnalyze({ ...turn, ...extra }), false, JSON.stringify(extra));
  }
  assert.equal(canAnalyze({ ...name, sessionRevision: undefined }), false);
});

test("the two views do no idle work and keep requests and filters separate", async () => {
  const { cx, app, calls, search } = setup(({ op, q }) => op === "refresh" ? { changed: false } : page([hit(q)]));
  const sidebar = new SessionSearch();
  sidebar.sync(cx);
  app.checking = () => true;
  sidebar.open(cx);
  sidebar.close();
  await cx.settle();
  assert.deepEqual(calls, []);
  app.checking = () => false;
  const query = 'you:"a b" $(touch /tmp/no)\n*';
  search.open(cx, query);
  sidebar.open(cx, "fix", "running", "oldest");
  await cx.settle();
  assert.equal(calls.length, 6, "each view reads before and after its refresh");
  assert.ok(calls.every((c) => c.file === "/my home/.local/bin/workbench-search" && c.args.length === 1 && !c.on));
  assert.deepEqual(calls.filter((c) => c.op === "query").map((c) => [c.q, c.state, c.sort]), [
    [query, undefined, "best"], ["fix", "running", "oldest"],
    [query, undefined, "best"], ["fix", "running", "oldest"],
  ]);
  search.sync(cx);
  sidebar.update(cx, "fix", "running", "oldest");
  await cx.settle();
  assert.equal(calls.length, 6);
  sidebar.update(cx, "you:", "completed");
  await cx.settle();
  assert.equal(search.rows[0].name, query);
  assert.equal(sidebar.rows[0].name, "you:");
  assert.equal(sidebar.sort, "oldest");
  assert.equal(calls.at(-1).state, "completed");
  assert.equal(calls.length, 7);
});

test("cached rows arrive before refresh, and old query, refresh and closed-view replies cannot overwrite them", async () => {
  const first = Promise.withResolvers(), refresh = Promise.withResolvers(), late = Promise.withResolvers();
  let changed = false;
  const { cx, calls, search } = setup(({ op, q }) => {
    if (op === "refresh") return refresh.promise;
    if (q === "old") return first.promise;
    if (q === "close") return late.promise;
    return page([hit(changed ? "new index" : q)]);
  });
  search.open(cx, "old");
  await tick();
  search.update(cx, "current");
  await tick();
  assert.equal(search.rows[0].name, "current");
  assert.equal(search.refreshing, true);
  assert.equal(search.loading, false);
  changed = true;
  refresh.resolve({ changed: true });
  await tick();
  assert.equal(calls.at(-1).q, "current");
  first.resolve(page([hit("old")]));
  await cx.settle();
  assert.equal(search.rows[0].name, "new index");
  search.update(cx, "close");
  await tick();
  search.close();
  late.resolve(page([hit("late")]));
  await cx.settle();
  assert.deepEqual(search.rows, []);
});

test("rapid edits dispatch only the settled query even when spawn starts inline and another query stalls", async () => {
  const stalled = Promise.withResolvers(), refresh = Promise.withResolvers();
  const { cx, calls, search } = setup(({ op, q }) => {
    if (op === "refresh") return refresh.promise;
    return q === "stalled" ? stalled.promise : page([hit(q)]);
  }, true);
  const queries = () => calls.filter((c) => c.op === "query").map((c) => c.q);
  let wait = Promise.withResolvers();
  cx.sleep = () => wait.promise;
  search.open(cx, "cached");
  await tick();
  assert.equal(search.rows[0].name, "cached");
  search.update(cx, "stalled");
  assert.deepEqual(search.rows, []);
  assert.equal(search.selected, "");
  assert.equal(search.loading, true);
  refresh.resolve({ changed: false });
  await tick();
  assert.deepEqual(queries(), ["cached"], "a refresh must not bypass the pending edit");
  wait.resolve();
  await tick();
  assert.deepEqual(queries(), ["cached", "stalled"]);
  wait = Promise.withResolvers();
  for (let i = 1; i <= 20; i++) {
    search.update(cx, "a".repeat(i));
    await Promise.resolve();
  }
  assert.equal(queries().length, 2);
  wait.resolve();
  await tick();
  assert.deepEqual(queries(), ["cached", "stalled", "a".repeat(20)]);
  assert.equal(search.rows[0].name, "a".repeat(20));
  assert.equal(search.loading, false);
  stalled.resolve(page([hit("late")]));
  await cx.settle();
  assert.equal(search.rows[0].name, "a".repeat(20));
});

test("typing into the inactive sidebar coalesces the opening edit with the rest of the word", async () => {
  const wait = Promise.withResolvers(), refresh = Promise.withResolvers();
  const { cx, calls, search } = setup(({ op, q }) => op === "refresh" ? refresh.promise : page([hit(q)]), true);
  cx.sleep = () => wait.promise;
  search.update(cx, "t");
  search.update(cx, "test");
  await tick();
  assert.equal(search.loading, true);
  assert.equal(calls.filter((c) => c.op === "query").length, 0);
  wait.resolve();
  await tick();
  assert.deepEqual(calls.filter((c) => c.op === "query").map((c) => c.q), ["test"]);
  assert.equal(search.rows[0].name, "test");
  refresh.resolve({ changed: false });
  await cx.settle();
  assert.deepEqual(calls.filter((c) => c.op === "query").map((c) => c.q), ["test", "test"]);
});

test("a machine removed while an edit settles cannot supply a result or warning", async () => {
  const { app, cx, calls, search } = setup(({ op, q }) => op === "refresh" ? {} : page([hit(q)]), true);
  app.machines = () => [ready, studio];
  search.open(cx);
  await cx.settle();
  calls.length = 0;
  const wait = Promise.withResolvers();
  cx.sleep = () => wait.promise;
  search.update(cx, "new");
  app.machines = () => [ready];
  search.sync(cx);
  wait.resolve();
  await cx.settle();
  assert.equal(calls.length, 1);
  assert.deepEqual(search.warnings, []);
  assert.deepEqual(search.rows.map((r) => r.name), ["new"]);
});

test("filters and sorts use the new text immediately and closing cancels any remaining edits", async () => {
  const wait = Promise.withResolvers();
  const { cx, calls, search } = setup(({ op, q }) => op === "refresh" ? {} : page([hit(q)]), true);
  cx.sleep = () => wait.promise;
  search.open(cx);
  await cx.settle();
  calls.length = 0;
  search.update(cx, "filter");
  search.update(cx, "filter", "running");
  search.update(cx, "sort");
  search.update(cx, "sort", "running", "recent");
  assert.deepEqual(calls.map((c) => [c.q, c.state, c.sort]), [
    ["filter", "running", "best"], ["sort", "running", "recent"],
  ]);
  search.update(cx, "closed");
  search.close();
  wait.resolve();
  await cx.settle();
  assert.equal(calls.length, 2);
  assert.deepEqual(search.rows, []);
  assert.equal(search.loading, false);
});

test("second-stage history can finish while the first stage is searchable", async () => {
  const last = Promise.withResolvers();
  let index = "main";
  const { cx, calls, search } = setup(({ op, stage }) => {
    if (op !== "refresh") return page([hit(index)]);
    return stage === "main" ? { changed: true, more: true } : last.promise;
  });
  search.open(cx);
  await tick();
  assert.equal(search.rows[0].name, "main");
  assert.equal(search.refreshing, true);
  assert.deepEqual(calls.filter((c) => c.op === "refresh").map((c) => c.stage), ["main", "exports"]);
  index = "exports";
  last.resolve({ changed: true });
  await cx.settle();
  assert.equal(search.rows[0].name, "exports");
  assert.equal(search.refreshing, false);
});

test("the opening query sees another writer's changes after an unchanged refresh", async () => {
  const barrier = Promise.withResolvers();
  let current = "old";
  const { cx, search } = setup(({ op }) => op === "refresh" ? barrier.promise : page([hit(current)]));
  search.open(cx);
  await tick();
  assert.equal(search.rows[0].name, "old");
  current = "other writer";
  barrier.resolve({ changed: false });
  await cx.settle();
  assert.equal(search.rows[0].name, "other writer");
});

test("machine replies merge by role then time without collapsing equal names, ids or profiles on other machines", async () => {
  const { cx, app, calls, search } = setup(({ op }, on) => {
    if (op === "refresh") return { changed: false };
    return page(on ? [hit("same", 2), hit("C", 5, "user")] : [
      hit("same", 1), hit("b", 6, "user", { id: "same", profile: "codex-reserve", name: "same" }),
      hit("A", 7, "assistant"),
    ]);
  });
  app.machines = () => [ready, studio];
  search.open(cx, "find");
  await cx.settle();
  assert.deepEqual(search.rows.map((r) => r.time), [2, 1, 6, 5, 7]);
  assert.equal(new Set(search.rows.map((r) => r.key)).size, 5);
  assert.equal(search.counts.all, 5);
  assert.ok(calls.some((c) => c.on === "studio" && c.file === "./.local/bin/workbench-search" && c.args.length === 1));
  search.selected = search.rows[0].key;
  app.machines = () => [ready, { ...studio, layout: "unavailable" }];
  search.sync(cx);
  assert.equal(search.selected, search.rows[0].key);
  assert.match(search.warnings.join(" "), /studio.*offline/i);
  assert.equal(calls.length, 6);
  app.machines = () => [ready, studio];
  search.sync(cx);
  await cx.settle();
  assert.deepEqual(search.warnings, []);
  for (const [sort, expected] of [["recent", [7, 6, 5, 2, 1]], ["oldest", [1, 2, 5, 6, 7]], ["name", [7, 5, 6, 2, 1]]]) {
    search.update(cx, "find", "all", sort);
    await cx.settle();
    assert.deepEqual(search.rows.map((r) => r.time), expected);
  }
});

test("a title with a matching reply still ranks above prompt matches on another machine", async () => {
  const { cx, app, search } = setup(({ op }, on) => op === "refresh" ? { changed: false }
    : page([on ? hit("bold", 1, "assistant", { nameMatch: true }) : hit("other", 2, "user")]));
  app.machines = () => [ready, studio];
  search.open(cx, "bold");
  await cx.settle();
  assert.deepEqual(search.rows.map((r) => r.name), ["bold", "other"]);
});

test("a late machine cannot leave Enter pointing outside the visible page", async () => {
  const remote = Promise.withResolvers();
  const { cx, app, search } = setup(({ op }, on) => {
    if (op === "refresh") return { changed: false };
    return on ? remote.promise : page([hit("local")]);
  });
  app.machines = () => [ready, studio];
  search.open(cx);
  await tick();
  assert.equal(search.rows[0].id, "local");
  remote.resolve(page(Array.from({ length: 30 }, (_, i) => hit("new" + i, 100 - i))));
  await cx.settle();
  assert.equal(search.selected, search.rows[0].key);
});

test("pages globally with no gaps, duplicates or repeated calls for exhausted machines", async () => {
  const { cx, app, calls, search } = setup(({ op, offset, limit }, on) => {
    if (op === "refresh") return { changed: false };
    const rows = Array.from({ length: on ? 15 : 52 }, (_, i) => hit(String(i), 500 - 2 * i - (on ? 1 : 0)));
    return page(rows.slice(offset, offset + limit), offset + limit < rows.length);
  });
  app.machines = () => [ready, studio];
  search.open(cx);
  await cx.settle();
  assert.deepEqual(search.rows.map((r) => r.time), Array.from({ length: 30 }, (_, i) => 500 - i));
  search.selected = search.rows[4].key;
  search.next(cx);
  await cx.settle();
  assert.equal(search.rows.length, 60);
  assert.equal(search.more, true);
  assert.equal(search.selected, search.rows[4].key);
  search.next(cx);
  await cx.settle();
  assert.equal(search.rows.length, 67);
  assert.equal(search.more, false);
  assert.equal(new Set(search.rows.map((r) => r.key)).size, 67);
  assert.deepEqual(calls.filter((c) => c.op === "query").map((c) => [c.on || "", c.offset]), [
    ["", 0], ["studio", 0], ["", 0], ["studio", 0], ["", 30],
  ]);
});

test("Load more restarts a changed result set instead of skipping the next result", async () => {
  const rows = Array.from({ length: 31 }, (_, i) => hit(String(i), 31 - i));
  const { cx, search } = setup(({ op, offset, limit }) => op === "refresh" ? {} : {
    ...page(rows.slice(offset, offset + limit), offset + limit < rows.length), revision: String(rows.length),
  });
  search.open(cx);
  await cx.settle();
  assert.equal(search.more, true);
  rows.shift();
  search.next(cx);
  await cx.settle();
  assert.deepEqual(search.rows.map((r) => r.id), rows.map((r) => r.id));
  assert.equal(search.more, false);
});

test("paging stops with a retry message if results keep changing during reload", async () => {
  let revision = 0;
  const { cx, search } = setup(({ op, offset }) => op === "refresh" ? {} : {
    ...page(Array.from({ length: 30 }, (_, i) => hit(String(offset + i))), offset === 0), revision: String(++revision),
  });
  search.open(cx);
  await cx.settle();
  search.next(cx);
  await cx.settle();
  assert.match(search.warnings.join(" "), /changed/i);
  assert.equal(search.rows.length, 30);
});

test("a connecting machine does not block paging through ready results", async () => {
  const { cx, app, search } = setup(({ op, offset }) => op === "refresh" ? {}
    : offset ? page([hit("last")]) : page(Array.from({ length: 30 }, (_, i) => hit(String(i))), true));
  app.machines = () => [ready, { ...studio, layout: "loading" }];
  search.open(cx);
  await cx.settle();
  search.next(cx);
  await cx.settle();
  assert.equal(search.rows.length, 31);
  assert.equal(search.more, false);
});

test("failed machines keep cached results until retry and never leak process diagnostics", async () => {
  let failed = false;
  const { cx, search } = setup(({ op }) => {
    if (failed) throw new Error("private prompt");
    return op === "refresh" ? { changed: false } : { ...page([hit("cached")]), warnings: ["Skipped a damaged log"] };
  });
  search.open(cx);
  await cx.settle();
  assert.match(search.warnings.join(" "), /damaged/);
  failed = true;
  search.retry(cx);
  await cx.settle();
  assert.ok(search.warnings.length);
  assert.doesNotMatch(search.warnings.join(" "), /private/);
  assert.equal(search.rows[0].name, "cached");
  failed = false;
  search.retry(cx);
  await cx.settle();
  assert.equal(search.warnings.length, 1);
});

test("read uses the exact machine, session and message, pages both ways, and ignores late reads after Back", async () => {
  const late = Promise.withResolvers();
  const { cx, app, calls, runs, search } = setup(({ op, cursor: position }) => {
    if (op === "refresh") return { changed: false };
    if (op === "query") return page([hit("focus", 1, "user", { anchor: "abc" })]);
    if (position?.reverse) return { messages: Array.from({ length: 12 }, (_, i) => message(i)), offset: 0, next: cursor(12), more: true };
    if (position?.offset === 13) return late.promise;
    return { ...read, prev: cursor(11, true), next: cursor(13), more: true };
  });
  app.machines = () => [studio];
  search.open(cx);
  await cx.settle();
  const before = search.rows;
  search.read(cx, before[0]);
  await cx.settle();
  assert.equal(calls.at(-1).at, 12);
  assert.equal(calls.at(-1).key, "focus");
  assert.equal(calls.at(-1).anchor, "abc");
  assert.equal(calls.at(-1).on, "studio");
  assert.deepEqual(search.detail.prev, cursor(11, true));
  search.page(cx, -1);
  await cx.settle();
  assert.equal(search.detail.prev, undefined);
  assert.equal(search.detail.messages.at(-1).at, 11);
  search.page(cx, 1);
  await cx.settle();
  assert.deepEqual(calls.at(-1).cursor, cursor(12));
  search.page(cx, 1);
  await tick();
  assert.deepEqual(calls.at(-1).cursor, cursor(13));
  search.back();
  late.resolve(read);
  await cx.settle();
  assert.equal(search.detail, null);
  assert.deepEqual(search.rows, before);
  assert.deepEqual(runs, []);
});

test("long messages keep their exact byte position across both directions of paging", async () => {
  const prev = { offset: 0, byte: 500, reverse: true }, next = { offset: 0, byte: 900, reverse: false };
  const { cx, calls, search } = setup(({ op }) => op === "read" ? { ...read, next, prev, offset: 0, more: true }
    : op === "refresh" ? {} : page([hit("large", 1, "user", { byte: 750 })]));
  search.open(cx);
  await cx.settle();
  search.read(cx, search.rows[0]);
  await cx.settle();
  assert.equal(calls.at(-1).byte, 750);
  assert.deepEqual(search.detail.prev, prev);
  for (const [dir, cursor] of [[-1, prev], [1, next]]) {
    search.page(cx, dir);
    await cx.settle();
    assert.deepEqual(calls.at(-1).cursor, cursor);
    assert.equal(calls.at(-1).offset, undefined);
  }
});

test("retry after a failed read requests the same conversation page", async () => {
  const next = { offset: 13, byte: 150, reverse: false };
  let fail = true;
  const { cx, calls, search } = setup(({ op, cursor }) => {
    if (op === "refresh") return {};
    if (op === "query") return page([hit("large", 1, "user")]);
    if (!cursor) return { ...read, next, more: true };
    if (fail) throw new Error("offline");
    return { messages: [message(13)], offset: 13, more: false };
  });
  search.open(cx);
  await cx.settle();
  search.read(cx, search.rows[0]);
  await cx.settle();
  assert.deepEqual(search.detail.messages, [message(12)]);
  search.page(cx, 1);
  await cx.settle();
  assert.ok(search.detail.error);
  fail = false;
  search.retry(cx);
  await cx.settle();
  assert.deepEqual(calls.at(-1).cursor, next);
  assert.deepEqual(search.detail.messages, [message(13)]);
});

test("prompt browsing keeps absolute message anchors and pages by user-only offsets", async () => {
  const { cx, calls, search } = setup(({ op, prompts, cursor: position }) => {
    if (op === "refresh") return { changed: false };
    if (op === "query") return page([hit("anchor", 4, "assistant")]);
    if (!prompts) return { ...read, messages: [{ ...message(12), role: "assistant" }] };
    if (position?.reverse) return { messages: [message(0), message(3)], offset: 0, next: cursor(2), more: true };
    return { messages: [message(11), message(20)], offset: 2, prev: cursor(1, true), more: false };
  });
  search.open(cx);
  await cx.settle();
  search.read(cx, search.rows[0]);
  await cx.settle();
  search.prompts(cx, true);
  await cx.settle();
  assert.equal(calls.at(-1).prompts, true);
  assert.equal(calls.at(-1).at, 12);
  assert.equal(search.detail.prompts, true);
  assert.deepEqual(search.detail.messages.map((m) => m.at), [11, 20]);
  search.page(cx, -1);
  await cx.settle();
  assert.deepEqual(calls.at(-1).cursor, cursor(1, true));
  assert.equal(calls.at(-1).prompts, true);
  search.page(cx, 1);
  await cx.settle();
  assert.deepEqual(calls.at(-1).cursor, cursor(2));
  search.retry(cx);
  await cx.settle();
  assert.equal(search.detail.prompts, true);
  search.prompts(cx, false);
  await cx.settle();
  assert.equal(search.detail.prompts, false);
  assert.equal(search.detail.messages[0].role, "assistant");
  assert.equal(search.detail.messages[0].at, 12);
});

test("live input follows machine and status, passes only identity fields, and never merges on a title", async () => {
  const { app, cx, calls, search, runs } = setup(({ op, live }) => {
    if (op === "refresh") return { changed: false };
    if (op === "identify") return { live };
    return page(live.map((row) => hit(row.terminal, row.time, "name", row)));
  });
  app.machines = () => [ready, studio];
  app.agents = () => [{ address: "studio/t1", since: 900, status: "working" }];
  const raw = { program: { key: "codex" }, name: "Same", state: "live", cwd: "/other", created_ms: 3, pid: 42 };
  const foreground = { pid: 56, name: "codex", argv: ["codex", "--no-daemon", "resume", "00000000-0012-0034-0056-000000000000", "private"] };
  const remote = { ...raw, address: "studio/t1", machine: "studio", foreground };
  app.terminals = () => [remote, { ...raw, address: "t2", status: "done" }, { ...raw, address: "t3", state: "finished" }];
  app.panes = () => [{ terminal: "studio/t1", cwd: "/repo", status: "working" }, { terminal: "t2", status: "idle" }];
  search.open(cx);
  await cx.settle();
  const { live } = calls.find((c) => c.op === "query" && c.on === "studio");
  assert.deepEqual(live, [{
    tool: "codex", id: "00000000-0012-0034-0056-000000000000", profile: "", cwd: "/repo", pid: 56, created: 3, terminalPid: 42,
    time: 900, state: "running", name: "Same", terminal: "studio/t1",
  }]);
  assert.doesNotMatch(JSON.stringify(calls), /private/);
  assert.equal(search.rows.length, 2);
  assert.equal(search.rows.find((r) => r.terminal === "t2").state, "completed");
  const target = search.rows.find((r) => r.terminal === "studio/t1");
  search.read(cx, target);
  await cx.settle();
  search.act(cx);
  await cx.settle();
  assert.deepEqual(runs, [["pane.focus", { terminal: "studio/t1" }]]);
  foreground.pid++;
  search.read(cx, target);
  await cx.settle();
  search.act(cx);
  await cx.settle();
  assert.equal(runs.length, 1);
  assert.ok(search.detail.error);
  search.back();
  search.sync(cx);
  await cx.settle();
  assert.equal(calls.at(-1).live[0].pid, 57);
});

test("Focus checks the launch ID even without a saved profile", async () => {
  const id = "00000000-0012-0034-0056-000000000000";
  const { app, cx, search, runs } = setup(({ op, live }) => {
    if (op === "identify") return { live: [{ ...live[0], profile: "codex", id: "other" }] };
    return op === "refresh" ? {} : page([hit("live:t1", 1, "name", live[0])]);
  });
  app.terminals = () => [{ address: "t1", state: "live", program: { key: "codex" },
    foreground: { name: "codex", pid: 42, argv: ["codex", "resume", id] } }];
  search.open(cx);
  await cx.settle();
  search.read(cx, search.rows[0]);
  search.act(cx);
  await cx.settle();
  assert.deepEqual(runs, []);
  assert.match(search.detail.error, /session changed/i);
});

test("Focus works for a terminal whose session cannot be verified, and only while its process stays", async () => {
  const id = "00000000-0012-0034-0056-000000000000";
  const { app, cx, search, runs } = setup(({ op, live }) => {
    if (op === "identify") return { live: [{ ...live[0], profile: "", id: "" }] };
    return op === "refresh" ? {} : page([hit("live:t1", 1, "name", live[0])]);
  });
  const foreground = { name: "codex", pid: 42, argv: ["codex", "resume", id] };
  app.terminals = () => [{ address: "t1", state: "live", program: { key: "codex" }, foreground }];
  search.open(cx);
  await cx.settle();
  const act = async () => {
    search.read(cx, search.rows[0]);
    search.act(cx);
    await cx.settle();
  };
  await act();
  assert.deepEqual(runs, [["terminal.peek", { terminal: "t1" }]]);
  foreground.pid++;
  await act();
  assert.equal(runs.length, 1);
});

test("frequent title changes neither restart a running query nor show a spinner", async () => {
  const replies = [];
  const { app, cx, calls, search } = setup(({ op, live }) => op === "refresh" ? {}
    : new Promise((resolve) => replies.push(() => resolve(page([hit("live:t1", 1, "name", live[0])])))));
  let title = "✳ First", status = "working";
  app.terminals = () => [{ address: "t1", state: "live", program: { key: "claude" }, title, status, foreground: { pid: 42 } }];
  const queries = () => calls.filter((c) => c.op === "query");
  search.open(cx);
  await tick();
  const before = queries().length;
  for (title of ["⠂ First", "Second", "⠂ Third"]) {
    search.sync(cx);
    await tick();
  }
  assert.equal(queries().length, before);
  replies.splice(0).forEach((reply) => reply());
  await tick();
  assert.equal(search.rows[0].name, "First");
  search.sync(cx);
  await tick();
  assert.equal(queries().at(-1).live[0].name, "Third");
  const last = queries().length;
  status = "blocked";
  search.sync(cx);
  await tick();
  assert.equal(queries().length, last + 1, "a new state restarts the query at once");
  replies.splice(0).forEach((reply) => reply());
  await cx.settle();
});

test("Resume ignores another terminal's new title, but not a new process of the same tool", async () => {
  const row = hit("saved");
  let change;
  const { app, cx, search, runs } = setup(({ op, live }) => {
    if (op === "identify") return { live: live.map((s) => ({ ...s, id: "other" })) };
    if (op === "validate") {
      change();
      return { row, argv: ["codex", "resume", "saved"] };
    }
    return op === "read" ? read : op === "refresh" ? {} : page([row]);
  });
  const other = { address: "t9", state: "live", program: { key: "codex" }, title: "One", foreground: { pid: 42 } };
  app.terminals = () => [other];
  search.open(cx);
  await cx.settle();
  const act = async () => {
    search.read(cx, search.rows[0]);
    await cx.settle();
    search.act(cx);
    await cx.settle();
  };
  change = () => { other.foreground = { pid: 43 }; };
  await act();
  assert.deepEqual(runs, []);
  change = () => { other.title = "Two"; };
  await act();
  assert.equal(runs.length, 1);
});

test("Grok passes only a resumed UUID, never a title or an argument after --", async () => {
  const id = "00000000-0012-0034-0056-000000000000";
  const { app, cx, calls, search } = setup(({ op }) => op === "refresh" ? {} : page([]));
  app.terminals = () => [["--resume", id], ["-r", id], ["--resume", "private"], ["--", "--resume", id]].map((args, i) => ({
    address: "t" + i, state: "live", program: { key: "grok" }, foreground: { name: "grok", pid: 40 + i, argv: ["grok", ...args] },
  }));
  search.open(cx);
  await cx.settle();
  assert.deepEqual(calls[0].live.map((s) => s.id), [id, id, "", ""]);
  assert.doesNotMatch(JSON.stringify(calls), /private/);
});

test("a saved live match rechecks the owner and ID before focus, even if the foreground PID is unchanged", async () => {
  const row = hit("first", 3, "name", { tool: "claude", profile: "claude", terminal: "t1", state: "blocked" });
  let id = "second";
  const { cx, app, runs, search } = setup(({ op, live }) => {
    if (op === "identify") return { live: [{ ...live[0], id, profile: "claude" }] };
    if (op === "read") return read;
    return op === "refresh" ? { changed: false } : page([row]);
  });
  app.terminals = () => [{ program: { key: "claude" }, address: "t1", status: "blocked", state: "live", cwd: "/repo", foreground: { pid: 24 } }];
  search.open(cx);
  await cx.settle();
  const [target] = search.rows;
  search.read(cx, target);
  await cx.settle();
  search.act(cx);
  await cx.settle();
  assert.deepEqual(runs, []);
  assert.ok(search.detail.error);
  id = "first";
  search.retry(cx);
  await cx.settle();
  search.act(cx);
  await cx.settle();
  assert.deepEqual(runs, [["terminal.peek", { terminal: "t1" }]]);
});

test("resuming requires a successful read and revalidation on the right machine and in the right folder and profile", async () => {
  const row = hit("saved", 1, "user", { profile: "codex-reserve" });
  const argv = ["env", "CODEX_HOME=/remote/.codex-reserve", "codex", "--no-daemon", "resume", "saved"];
  let validation, succeeded = 0;
  const { app, cx, calls, search, runs } = setup(({ op }) => {
    if (op === "read") return read;
    if (op === "validate") return validation;
    return op === "refresh" ? { changed: false } : page([row]);
  });
  app.machines = () => [studio];
  search.open(cx);
  await cx.settle();
  const popup = new SessionSearch();
  const open = async () => {
    popup.read(cx, JSON.parse(JSON.stringify(search.rows[0])));
    popup.act(cx);
    await cx.settle();
    assert.equal(calls.at(-1).op, "read");
  };
  const act = () => popup.act(cx, () => { succeeded++; });
  for (const change of [{ cwd: "/wrong" }, { profile: "codex" }, { id: "other" }, { tool: "claude" }, { key: "other" }]) {
    validation = { row: { ...row, ...change }, argv };
    await open();
    act();
    await cx.settle();
    assert.ok(popup.detail.error);
  }
  const late = Promise.withResolvers();
  validation = late.promise;
  await open();
  act();
  await tick();
  popup.back();
  validation = { row, argv };
  late.resolve(validation);
  await cx.settle();
  await open();
  app.machines = () => [{ ...studio, layout: "unavailable" }];
  act();
  await cx.settle();
  assert.ok(popup.detail.error);
  assert.equal(succeeded, 0);
  assert.deepEqual(runs, []);
  app.machines = () => [studio];
  await open();
  act();
  act();
  await cx.settle();
  assert.equal(calls.at(-1).key, "saved");
  assert.equal(calls.at(-1).on, "studio");
  assert.equal(succeeded, 1);
  assert.deepEqual(runs, [["space.new", { machine: "studio", folder: "/repo", argv }]]);
});

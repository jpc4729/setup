#!/usr/bin/env node
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

// Keep GPUI builders as a tree so tests can check actual control order, scroll
// boundaries and focus rings in the same render as the data being inspected.
const host = `
  export class View {}
  export const div = () => new Proxy({ nodes: [], styles: {}, then: undefined }, {
    get: (target, key, self) => key in target ? target[key] : (...args) => {
      if (key === "child") target.nodes.push(args[0]);
      else if (key === "children") target.nodes.push(...args[0]);
      else if (key === "when") { if (args[0]) args[1](self); }
      else target.styles[key] = args.at(-1) ?? true;
      return self;
    },
  });
  export const h_flex = div, v_flex = div, svg = div, Input = {new: div}, Editor = Input;
  export const InputState = {new: (opts) => ({
    text: opts?.value ?? "", on(event, fn) { this[event + "Event"] = fn; },
    set_value(value) { this.text = value; }, value() { return this.text; },
    set_selected_range(range) { this.range = range; },
    focus() { globalThis.app.focus = this; }, blur() {}, release() {},
  })}, EditorState = InputState;
  export const ScrollHandle = {new: () => ({scroll_to_item(i) { this.index = i; }, release() {}})};
  export const checking = () => false, props = () => globalThis.app.props,
    theme = () => ({ accent: "#d2fcff", ...globalThis.app.colors }), settings = () => ({zoom: globalThis.app.zoom}),
    machines = () => globalThis.app.machines, spaces = () => globalThis.app.spaces,
    nextCommand = () => new Promise(resolve => globalThis.app.command = resolve),
    closeOverlay = id => globalThis.app.closed = id, home = () => "/fixture",
    exec = (...a) => globalThis.app.exec(...a), agents = () => [], terminals = agents, panes = agents,
    openOverlay = spec => globalThis.app.actions.push([globalThis.app.closed, spec]),
    run = cmd => globalThis.app.actions.push([globalThis.app.closed, cmd]);
`;
registerHooks({
  resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name)
    ? { url: "data:text/javascript," + encodeURIComponent(host), shortCircuit: true } : next(name, ctx),
});
const { default: PromptInsights } = await import("../herdr-app/mods/prompt-insights/main.js");
const tick = () => new Promise((resolve) => setImmediate(resolve));

const ready = (name) => ({ name, layout: "ready" });
function sample(input, machine) {
  const { op, view, limit, cursor, at = 0 } = input;
  if (op === "refresh") return { changed: false };
  if (op === "read") {
    const text = "x".repeat(500) + "bold-00";
    return { key: input.key, sessionRevision: "rev", promptCount: 1, messageCount: 1, offset: at,
      messages: [{ role: "user", at, text, turn: "u", anchor: "a", start: 0, end: text.length, total: text.length }],
      ordered: true, stale: false };
  }
  const size = machine ? 1 : 30, start = cursor?.offset ?? 0;
  const rows = Array.from({ length: Math.min(size - start, limit) }, (_, i) => ({
    key: "k" + i, tool: "codex", id: "id-" + i, cwd: "/repo", profile: "codex", name: "Session " + i,
    sessionRevision: "rev", prompts: 1, messages: 1, matched: 1, ordered: true, stale: false, time: machine ? 1 : 100 - i,
    ...(view === "prompts" ? { role: "user", at: 0, turn: "u", anchor: "a", byte: 500, excerptAt: 81,
      excerpt: "…" + "x".repeat(80) + "bold-" + String(i).padStart(2, "0") + "y".repeat(131) + "…" } : {}),
  }));
  const offset = start + rows.length, counts = { prompts: size, sessions: size };
  return { revision: "r", rows, counts: { ...counts, projects: 1 }, tools: { codex: counts },
    next: offset < size ? { revision: "r", scope: "s", offset } : null, warnings: [],
    coverage: { titleOnly: 0, stale: 0, unordered: 0, withoutReplies: size } };
}

function setup(read = sample, screen = { width: 2112, height: 1472 }, props = {}, machines = [ready(null)]) {
  const app = globalThis.app = {
    machines, spaces: [], calls: [], zoom: 1, props: { overlay: "window", ...props }, actions: [],
    timeouts: [],
    async exec(_cmd, args, { on, timeout }) {
      const input = JSON.parse(args[0]);
      app.timeouts.push([input.op, timeout]);
      app.calls.push({ ...input, on });
      return { code: 0, stdout: JSON.stringify(await read(input, on)) };
    },
  };
  globalThis.window = { viewport_size: () => screen };
  const cx = {
    notify() {}, stop_propagation() {}, spawn(fn) { void fn(cx); },
    focus_handle: () => ({ focus() { app.focus = this; } }),
    timer: { after(_delay, fn) { app.timer = () => fn(cx); } },
  };
  const view = new PromptInsights();
  view.init(undefined, cx);
  let root;
  function draw() {
    root = view.render(cx);
    return root;
  }
  function resize(width, height = 640, zoom = 1) {
    app.zoom = zoom;
    draw().styles.on_size_change({ width: width * zoom, height: height * zoom }, cx);
    return draw();
  }
  async function command(value) {
    app.command(value);
    await tick();
    return draw();
  }
  function press(key, shift = false) {
    root.styles.on_key_down({ key, modifiers: { shift } }, cx);
    return draw();
  }
  function tabTo(id) {
    const visited = new Set();
    while (view.ui.focused !== id) {
      assert.ok(!visited.has(view.ui.focused), "could not reach " + id + " with Tab");
      visited.add(view.ui.focused);
      press("tab");
    }
    assert.equal(find(root, id).styles.border_color, "#d2fcff", "visible focus on " + id);
  }
  async function activate(id) {
    tabTo(id);
    press("enter");
    await tick();
    return draw();
  }
  return { app, view, cx, draw, resize, command, press, tabTo, activate };
}

function tree(node) {
  return typeof node === "string" ? [node] : [node, ...node.nodes.flatMap(tree)];
}
function find(node, id) {
  return tree(node).find((el) => el.styles?.id === id);
}
const text = (node) => tree(node).filter((el) => typeof el === "string").join(" ");

const result = { kind: "prompt", score: 75, coverage: 4, model: "sample", rubric: "v1",
  criteria: [{ name: "clarity", score: 7, reason: "Unclear", at: 0, quote: "bold-00" }],
  improvementCriterion: "clarity", cannotAssess: ["consistency", "efficiency"],
  improvement: "Name the headings.", rewrite: "Keep the headings plain.".repeat(600), assumptions: "Keep the structure." };
function reviewData(overrides = {}) {
  const expires = Date.now() + 600000;
  return (input, on) => {
    if (overrides[input.op]) return overrides[input.op](input);
    if (input.op === "assess-result") return { result: null };
    if (input.op === "assess-prepare") return {
      reference: "one", expires, recipient: "Recipient", provider: "Provider", model: "sample",
      organization: "org", account: "Personal · " + "default".repeat(150) + " ••••3821", billing: "test route",
      usage: "Test usage", allowed: true, included: 5, omitted: 1, omittedAt: 5, gaps: "One omitted for size",
      input: input.cursor ? "second part" : "secret\n  exact text", next: input.cursor ? null : "page2",
      inputBytes: 180, bodyBytes: 20, instructionBytes: 100, framingBytes: 60, outputLimit: 2048,
    };
    if (input.op === "assess-consent") return { authorized: true };
    if (input.op === "assess-run") return { result };
    if (input.op === "assess-cancel") return { cancelled: true };
    if (input.op === "assess-lease") return { active: true };
    return sample(input, on);
  };
}

async function reviewCase(overrides, width = 420, remote = false) {
  const s = setup(reviewData(overrides), undefined, {}, remote ? [ready("studio")] : undefined);
  await tick();
  s.resize(width, 640);
  const list = await s.activate("browse-prompts");
  await s.activate(find(list, "results").nodes[0].styles.id);
  return s;
}

test("review pages keep exact text and destination, focus Cancel, and never send on Back", async () => {
  for (const width of [420, 719, 720, 780, 900, 959, 960, 1040]) {
    const s = await reviewCase({}, width);
    const page = await s.activate("review");
    assert.equal(s.view.ui.focused, "cancel-review");
    assert.match(text(page), /secrets/i);
    assert.match(text(page), /omitted/i);
    assert.ok(tree(page).some((label) => typeof label === "string" && label.length < 100 && label.includes("3821")));
    const editor = () => s.view.ui.controls.get("review-text").input.value();
    assert.equal(editor(), "secret\n  exact text");
    await s.activate("next-preview");
    assert.equal(editor(), "second part");
    await s.activate("previous-preview");
    assert.equal(editor(), "secret\n  exact text");
    await s.activate("destination");
    assert.match(editor(), /3821/);
    assert.match(editor(), /test route/);
    s.press("escape");
    await tick();
    assert.equal(s.view.ui.focused, "review");
    assert.ok(find(s.draw(), "reader"));
    const calls = s.app.calls.filter((r) => r.op.startsWith("assess-"));
    assert.equal(calls.at(-1).op, "assess-cancel");
    assert.ok(!calls.some((r) => ["assess-consent", "assess-run"].includes(r.op)));
    assert.doesNotMatch(JSON.stringify(calls), /secret|3821|bold-00/);
  }
});

test("a pending export refresh suspends review controls without cancelling an unchanged target", async () => {
  for (const stage of ["preview", "running"]) {
    const exports = Promise.withResolvers(), check = Promise.withResolvers(), run = Promise.withResolvers();
    let checking = false;
    const s = await reviewCase({
      refresh: (r) => r.stage === "main" ? { more: true } : exports.promise,
      read: (r) => checking ? check.promise : sample(r),
      "assess-run": () => run.promise,
    });
    await s.activate("review");
    if (stage === "running") await s.activate("send-review");
    checking = true;
    exports.resolve({ changed: true });
    await tick();
    const pending = s.draw();
    assert.equal(s.view.review.stage, stage);
    assert.ok(!find(pending, "send-review"));
    assert.ok(find(pending, stage === "running" ? "stop-review" : "cancel-review"));
    check.resolve(sample(s.app.calls.filter((r) => r.op === "read").at(-1)));
    await tick();
    s.draw();
    assert.equal(s.view.review.stage, stage);
    assert.ok(!s.app.calls.some((r) => r.op === "assess-cancel"));
    if (stage === "preview") assert.ok(s.view.review.sendable);
    else { run.resolve({ result }); await tick(); assert.equal(s.view.review.stage, "result"); }
  }
});

test("review blocks remote, stale, unverified and expired destinations", async () => {
  const remote = await reviewCase({}, 420, true);
  assert.ok(!remote.view.ui.controls.has("review"));
  assert.ok(remote.app.calls.every((r) => !r.op.startsWith("assess-") && !r.ratings));
  const stale = await reviewCase({ read: (r) => ({ ...sample(r), stale: true }) });
  assert.ok(!stale.view.ui.controls.has("review"));
  for (const patch of [{ account: "" }, { billing: "" }, { allowed: false, reason: "Account unknown" }, { expires: 1 }]) {
    const s = await reviewCase({ "assess-prepare": (r) => ({ ...reviewData()(r), ...patch }) });
    await s.activate("review");
    assert.ok(!s.view.ui.controls.has("send-review"));
    s.view.close();
    await tick();
    assert.ok(!s.app.calls.some((r) => r.op === "assess-run"));
  }
});

test("only explicit consent runs once, rating is a versioned estimate and a rewrite copies as inert text", async () => {
  const s = await reviewCase({});
  await s.activate("review");
  const send = s.view.ui.controls.get("send-review");
  send.action(s.cx);
  send.action(s.cx);
  await tick();
  const output = s.draw();
  assert.match(text(output), /7.5.*4.*10/);
  assert.match(text(output), /sample.*v1/);
  assert.deepEqual(s.app.calls.filter((r) => ["assess-consent", "assess-run"].includes(r.op)).map((r) => r.op),
    ["assess-consent", "assess-run"]);
  assert.deepEqual(s.app.timeouts.filter(([op]) => op.startsWith("assess-") && op !== "assess-run").map(([,t]) => t).filter((t) => t > 30000), []);
  assert.ok(s.app.timeouts.some(([op, t]) => op === "assess-run" && t === 120000));
  const writes = [];
  s.cx.write_to_clipboard = (v) => writes.push(v);
  await s.activate("copy-rewrite");
  assert.deepEqual(writes, [result.rewrite]);
  assert.deepEqual(s.app.actions, []);
  assert.ok(s.view.review.text.value().includes("clarity"));
  await s.activate("next-feedback");
  assert.match(s.view.review.text.value(), /bold-00/);
  await s.activate("next-feedback");
  assert.match(s.view.review.text.value(), /Cannot assess.*consistency.*efficiency/s);
});

test("session feedback identifies the supported action and pages citations before jumping", async () => {
  const citations = Array.from({ length: 20 }, (_, at) => ({ at, quote: "Quote " + at }));
  const feedback = { kind: "session", model: "sample", rubric: "1", action: "List headings", actionObservation: 0,
    observations: [{ text: "The headings changed", citations }] };
  const s = setup(reviewData({
    read: (r) => ({ ...sample({ ...r, at: r.offset }), messageCount: 20 }),
    "assess-result": (r) => { assert.equal(r.kind, "session"); return { result: feedback }; },
  }));
  await tick();
  s.resize(420);
  const list = await s.activate("browse-sessions");
  await s.activate(find(list, "results").nodes[0].styles.id);
  assert.doesNotMatch(text(await s.activate("review")), /overall|criteria/);
  assert.match(s.view.review.text.value(), /observation 1/i);
  await s.activate("next-feedback");
  assert.ok([...s.view.ui.controls.keys()].filter((id) => id.startsWith("cite-")).length <= 2);
  await s.activate("next-feedback");
  assert.match(s.view.review.text.value(), /Quote 2/);
  await s.activate("cite-1");
  assert.equal(s.view.detail.page.message.at, 3);
  assert.deepEqual(s.app.calls.filter((r) => r.op.startsWith("assess-")).map((r) => r.op), ["assess-result"]);
});

test("a direct edit detected during review refreshes the local index before showing cached ratings", async () => {
  const s = await reviewCase({ "assess-prepare": () => ({ error: "ignored", code: "changed" }) });
  const start = s.app.calls.length;
  assert.match(text(await s.activate("review")), /changed/);
  assert.ok(s.app.calls.slice(start).some((r) => r.op === "refresh" && !r.on));
});

test("only local, rated samples have a median, split by model and rubric", async () => {
  const data = (r, on) => ({ ...sample(r, on), ratings: on ? [{ model: "remote", rubric: "1", rated: 1, median: 100 }] :
    [{ model: "v2", rubric: "1", rated: 4, median: 75 }, { model: "v3", rubric: "1", rated: 0, median: null },
      { model: "v2", rubric: "2", rated: 1, median: 80 }] });
  const s = setup(data, undefined, {}, [ready(null), ready("studio")]);
  await tick();
  const summary = text(s.resize(420));
  assert.match(summary, /v2.*1.*7\.5.*4 of 30.*v2.*2.*8\.0.*1 of 30/);
  assert.doesNotMatch(summary, /remote|v3|NaN/);
});

test("Stop, close, lease loss and timeout suppress late output and never retry a send", async () => {
  for (const end of ["stop", "close", "lease", "timeout"]) {
    const late = Promise.withResolvers();
    const s = await reviewCase({ "assess-run": () => late.promise, "assess-lease": () => ({ active: false }) });
    await s.activate("review");
    await s.activate("send-review");
    assert.equal(s.view.ui.focused, "stop-review");
    if (end === "stop") await s.activate("stop-review");
    if (end === "close") s.view.close();
    if (end === "lease") { s.app.timer(); await tick(); }
    late.resolve(end === "timeout" ? { error: "hidden", code: "timeout" } : { result });
    await tick();
    if (end !== "close") {
      const status = text(s.draw());
      assert.doesNotMatch(status, /7\.5|hidden/);
      assert.match(status, /usage|quota/i);
      await s.activate("retry-review");
      assert.equal(s.app.calls.filter((r) => r.op === "assess-prepare").length, 2);
    }
    assert.equal(s.app.calls.filter((r) => r.op === "assess-run").length, 1);
    assert.ok(s.app.calls.some((r) => r.op === "assess-cancel"));
  }
});

const rule = "No bold text.";
function history() {
  let feedback = "", revision = "r";
  const examples = Array.from({ length: 9 }, (_, i) => ({
    ...sample({ view: "prompts", limit: 1 }).rows[0],
    key: "source-" + (i % 7), id: "session-" + (i % 7), name: "a".repeat(220) + " " + i,
    cwd: "/" + "project".repeat(100), profile: "profile".repeat(100),
    excerpt: "Use plain text. NO bold text.", at: i, anchor: "a" + i, turn: "u" + i, byte: 16,
    messages: 10, prompts: 2,
  }));
  return (input, machine) => {
    if (input.op === "read") {
      const row = examples[input.at], text = row.excerpt;
      return { key: row.key, sessionRevision: "rev", promptCount: 2, messageCount: 10, offset: row.at,
        messages: [{ ...row, text, start: 0, end: text.length, total: text.length }], ordered: true, stale: false };
    }
    if (input.op === "insight-feedback") {
      feedback = input.feedback;
      return { feedback, revision: revision += "x" };
    }
    const data = sample(input, machine);
    if (!["patterns", "recommendations", "examples"].includes(input.view)) return data;
    data.revision = revision;
    data.counts = { prompts: 9, sessions: 7, projects: 1 };
    if (input.view === "examples") {
      const offset = input.cursor?.offset ?? 0;
      data.rows = examples.slice(offset, offset + 4);
      data.next = offset + 4 < examples.length ? { revision, offset: offset + 4, scope: "s" } : null;
    } else {
      const p = { key: "bold", version: "v1", name: "No bold text", rule, feedback,
        occurrences: 9, sessions: 7, independent: 3, reason: "" };
      data.rows = [p];
      if (input.view === "patterns") data.rows.push({ ...p, key: "conflict", name: "Run tests",
        rule: "", feedback: "", reason: "Conflicting instructions" });
      data.counts.patterns = data.rows.length;
    }
    return data;
  };
}

test("Overview opens Patterns and Recommendations with keyboard access to long evidence at every width", async () => {
  const s = setup(history());
  await tick();
  for (const width of [420, 719, 720, 780, 900, 959, 960, 1040]) {
    for (const view of ["patterns", "recommendations"]) {
      s.resize(width, width === 1040 ? 720 : 640, 2);
      const list = await s.activate("browse-" + view);
      const first = find(list, "results").nodes[0].styles.id;
      assert.match(text(list), /9 occurrences.*7 sessions.*3 independent/);
      assert.match(text(list), /English/);
      const detail = await s.activate(first);
      assert.equal(s.view.ui.focused, "back");
      assert.equal(!!find(detail, "results"), width >= 960);
      if (width >= 960) assert.equal(find(detail, first).styles.aria_selected, true);
      assert.equal(tree(detail).some((el) => el.styles?.border_l_1 || el.styles?.overflow_x_scroll), false);
      const evidence = find(detail, "examples");
      assert.equal(evidence.styles.overflow_y_scrollbar, true);
      assert.match(text(evidence), /NO bold text.*Turn 1.*ssion-0/);
      assert.ok(evidence.nodes[0].styles.tooltip.includes("/" + "project".repeat(100)));
      const action = view === "patterns" ? "show-recommendation" : "show-pattern";
      await s.activate(action);
      if (view === "patterns") s.tabTo("copy-rule");
      s.press("escape");
      assert.equal(s.view.ui.focused, action);
      s.press("escape");
      assert.equal(s.view.ui.focused, first);
      s.press("escape");
      await tick();
    }
  }
});

test("nine examples open their exact prompts and Back preserves the evidence page, scroll and focus", async () => {
  const s = setup(history());
  await tick();
  s.resize(420);
  const list = await s.activate("browse-patterns");
  assert.ok(!s.app.calls.some((c) => c.view === "examples"));
  let root = await s.activate(find(list, "results").nodes[0].styles.id);
  for (let page = 0; page < 3; page++) {
    const examples = find(root, "examples");
    for (const [i, row] of examples.nodes.entries()) {
      const at = 4 * page + i, id = row.styles.id;
      const detail = await s.activate(id);
      assert.ok(find(detail, "reader") && find(detail, "context"));
      assert.equal(s.view.ui.controls.get("reader").input.range.start, 16);
      assert.deepEqual(s.app.calls.at(-1), {
        op: "read", key: "source-" + (at % 7), sessionRevision: "rev", role: "user", at,
        turn: "u" + at, anchor: "a" + at, byte: 16, single: true, limit: 1, on: null,
      });
      if (!at) {
        await s.activate("context");
        assert.ok(find(s.press("escape"), "context"));
      }
      s.resize(1040);
      const returned = s.press("escape");
      assert.equal(s.view.ui.focused, id);
      assert.equal(find(returned, "examples").styles.track_scroll, examples.styles.track_scroll);
      assert.equal(s.view.model.examplePage, page);
      s.resize(420);
    }
    if (page < 2) root = await s.activate("next-examples");
  }
  await s.activate("prev-examples");
  assert.equal(s.view.model.examplePage, 1);
  assert.equal(s.app.calls.filter((c) => c.op === "read").length, 9);
});

test("pattern filters run only on submit or Clear, and conflicting guidance keeps links without a rule", async () => {
  const s = setup(history());
  await tick();
  s.resize(420);
  await s.activate("browse-patterns");
  const calls = s.app.calls.length;
  for (const q of ["no", "no bold", "no bold text"]) {
    s.view.query.set_value(q);
    s.view.query.changeEvent({}, s.cx);
    s.app.timer?.();
    await tick();
    s.draw();
  }
  assert.equal(s.app.calls.length, calls);
  await s.activate("search-patterns");
  assert.equal(s.app.calls.at(-1).q, "no bold text");
  const root = await s.activate("clear");
  assert.equal(s.app.calls.at(-1).q, "");
  s.tabTo(find(root, "results").nodes[0].styles.id);
  s.press("down");
  const conflict = await s.activate(s.view.ui.focused);
  assert.match(text(conflict), /Conflicting instructions/);
  assert.ok(find(conflict, "examples"));
  for (const id of ["show-recommendation", "copy-rule", "useful", "dismiss", "restore"]) assert.ok(!find(conflict, id));
});

test("rules support clipboard-only copy and source feedback, and offline evidence disables every action", async () => {
  const s = setup(history()), writes = [];
  s.cx.write_to_clipboard = (value) => writes.push(value);
  await tick();
  s.resize(420);
  const list = await s.activate("browse-recommendations");
  await s.activate(find(list, "results").nodes[0].styles.id);
  const calls = s.app.calls.length;
  assert.match(text(await s.activate("copy-rule")), /Rule copied/);
  assert.deepEqual(writes, [rule]);
  assert.equal(s.app.calls.length, calls);
  assert.match(text(await s.activate("useful")), /✓ Useful/);
  const dismissed = await s.activate("dismiss");
  assert.ok(find(dismissed, "restore") && !find(dismissed, "copy-rule"));
  assert.ok(find(await s.activate("restore"), "copy-rule"));
  assert.deepEqual(s.app.calls.filter((c) => c.op === "insight-feedback").map((c) => c.feedback),
    ["useful", "dismissed", ""]);
  const old = s.view.ui.controls.get("copy-rule");
  s.app.machines[0].layout = "unavailable";
  const offline = s.draw();
  assert.match(text(offline), /Pattern unavailable.*This Mac/);
  assert.equal(s.view.ui.focused, "back");
  assert.ok(!find(offline, "copy-rule") && !find(offline, "useful") && !find(offline, "examples"));
  old.action(s.cx);
  assert.deepEqual(writes, [rule]);
  s.press("escape");
  assert.equal(s.view.model.pattern, null);
  assert.equal(s.view.ui.focused, "views");
  assert.deepEqual(s.app.actions, []);
});

test("pending or changed evidence withholds rule actions", async () => {
  const read = history(), late = Promise.withResolvers();
  const s = setup((input, machine) => input.view === "examples" ? late.promise : read(input, machine));
  await tick();
  s.resize(420);
  const list = await s.activate("browse-recommendations");
  await s.activate(find(list, "results").nodes[0].styles.id);
  assert.ok(!s.view.ui.controls.has("copy-rule") && !s.view.ui.controls.has("dismiss"));
  late.resolve({ error: "Changed", code: "changed" });
  await tick();
  assert.match(text(s.draw()), /changed/i);
  assert.ok(!s.view.ui.controls.has("copy-rule") && !s.view.ui.controls.has("useful"));
});

test("refreshing a deleted source removes its open reader and rule actions", async () => {
  const read = history();
  let deleted = false;
  const s = setup((input, machine) => {
    const data = read(input, machine);
    if (!deleted || input.view !== "recommendations") return data;
    return { ...data, revision: "after", rows: [], counts: { ...data.counts, patterns: 0 } };
  });
  await tick();
  s.resize(420);
  const list = await s.activate("browse-recommendations");
  const detail = await s.activate(find(list, "results").nodes[0].styles.id);
  assert.ok(find(await s.activate(find(detail, "examples").nodes[0].styles.id), "reader"));
  deleted = true;
  const changed = await s.activate("refresh");
  assert.match(text(changed), /evidence changed/i);
  for (const id of ["reader", "copy-prompt", "copy-rule", "useful", "dismiss"]) assert.ok(!find(changed, id));
  assert.equal(s.view.detail.row, null);
  assert.ok(!find(s.press("escape"), "results"));
});

const saved = {
  machine: "", sourceKey: "codex:fixture", key: JSON.stringify(["", "codex:fixture"]),
  id: "fixture", name: "Saved session", tool: "codex", profile: "codex", cwd: "/repo", sessionRevision: "rev",
  role: "user", at: 0, count: 1, anchor: "a", turn: "u", byte: 500, time: Date.now() - 60000,
};

test("an unchanged opening refresh rechecks a hit deleted by another search", async () => {
  const opening = Promise.withResolvers();
  let deleted = false;
  const s = setup((input, machine) => {
    if (input.op === "refresh") return opening.promise;
    if (deleted && input.op === "read") return { error: "Deleted." };
    return sample(input, machine);
  }, undefined, { hit: saved, caller: "sidebar", restore: {} });
  await tick();
  assert.ok(find(s.draw(), "reader"));
  deleted = true;
  opening.resolve({ changed: false });
  await tick();
  const root = s.draw();
  assert.ok(find(root, "search-again"));
  for (const id of ["reader", "copy-prompt", "review"]) assert.ok(!find(root, id));
});

test("a refresh that deletes the saved hit clears its reader and disables copy", async () => {
  let deleted = false;
  const s = setup((input, machine) => {
    if (deleted && input.op === "refresh") return { changed: true };
    if (deleted && input.op === "read") return { error: "Saved session deleted." };
    return sample(input, machine);
  }, undefined, { hit: saved, caller: "sidebar", restore: {} });
  await tick();
  assert.ok(find(s.draw(), "reader"));
  deleted = true;
  const root = await s.activate("refresh");
  assert.ok(!find(root, "reader") && !find(root, "copy-prompt"));
  assert.ok(find(root, "search-again"));
});

test("Refresh rechecks a saved hit when another search already committed the change", async () => {
  for (const scenario of ["deletion", "replacement", "failed page"]) {
    const change = scenario === "deletion" ? { error: "Deleted." } : { sessionRevision: "replacement" };
    let changed = false;
    const s = setup((input, machine) => {
      const reply = sample(input, machine);
      if (!changed && scenario === "failed page" && input.op === "insights") return { error: "Retry.", code: "changed" };
      return changed && input.op === "read" ? { ...reply, ...change } : reply;
    }, undefined, { hit: saved, caller: "popup", restore: {} });
    await tick();
    assert.ok(find(s.draw(), "reader"));
    changed = true;
    const start = s.app.calls.length;
    const root = await s.activate("refresh");
    assert.ok(s.app.calls.slice(start).some((c) => c.op === "refresh"), "Refresh must rescan history even after a page failure");
    for (const id of ["reader", "copy-prompt", "review", "results"]) assert.ok(!find(root, id), id);
    assert.ok(find(root, "search-again"));
  }
});

test("a saved prompt outside the date range keeps the filters and returns to the popup by keyboard", async () => {
  const hit = { ...saved, terminal: "t1", savedTime: Date.now() - 31 * 86400000 };
  const restore = { query: "bold", scroll: 19 };
  const s = setup(sample, undefined, { hit, caller: "popup", restore });
  await tick();
  const root = s.resize(420), { view, app } = s;
  assert.equal(view.model.view, "prompts");
  assert.deepEqual(view.model.scope, { machine: "*", tool: "", q: "", project: "", days: 30 });
  assert.match(text(root), /Outside.*30 days/i);
  assert.equal(view.ui.focused, "back");
  assert.equal(view.ui.controls.get("reader").input.range.start, 500);
  const read = {
    op: "read", key: "codex:fixture", sessionRevision: "rev", at: 0, role: "user", turn: "u", anchor: "a",
    byte: 500, single: true, limit: 1, on: null,
  };
  assert.deepEqual(app.calls.filter((c) => c.op === "read"), [read, read], "open and recheck after refresh");
  assert.ok(app.calls.every((c) => ["refresh", "read", "insights"].includes(c.op)));
  assert.ok(find(s.resize(1040), "results"));
  await s.activate("context");
  s.press("escape");
  assert.deepEqual(app.actions, [], "Escape first returns from context to the prompt");
  s.press("escape");
  assert.equal(app.actions.length, 1);
  const [[closed, spec]] = app.actions;
  assert.equal(closed, "window");
  assert.equal(spec.mod, "repo-start");
  assert.equal(spec.props.step, "search");
  assert.deepEqual(spec.props.restore, restore);
});

test("assistant and title hits open Sessions, including an undated title-only session", async () => {
  for (const role of ["assistant", "name"]) {
    const title = role === "name";
    const hit = { ...saved, role, time: 0, at: title ? 0 : 2, byte: undefined,
      turn: title ? undefined : "a2", anchor: title ? undefined : "b" };
    const s = setup((input, on) => {
      if (input.op !== "read") return sample(input, on);
      return { key: "codex:fixture", sessionRevision: "rev", ordered: true, stale: false,
        messageCount: title ? 0 : 3, promptCount: title ? 0 : 1, offset: hit.at,
        messages: title ? [] : [{ at: 2, role: "assistant", turn: "a2", anchor: "b", text: "OK", start: 0, end: 2, total: 2 }] };
    }, undefined, { hit, caller: "sidebar", restore: {} });
    await tick();
    const root = s.resize(420);
    assert.equal(s.view.model.view, "sessions");
    assert.match(text(root), /Undated.*Outside/i);
    assert.match(text(root), title ? /Title only/ : /Message 3 of 3.*Assistant/);
    const read = s.app.calls.find((c) => c.op === "read");
    assert.equal(read.sessionRevision, "rev");
    assert.equal(read.at, title ? undefined : 2);
    assert.equal(read.role, title ? undefined : "assistant");
    assert.equal(read.turn, hit.turn);
    assert.equal(find(root, "back").styles.border_color, "#00000000", "no ring after the click that opened the window");
    s.press("shift");
    await s.activate("back");
    assert.deepEqual(s.app.actions, [["window", "repo-spaces.return-search"]]);
  }
});

test("assistant-only history stays readable and explains why session review is unavailable", async () => {
  const hit = { ...saved, role: "assistant", byte: 0 };
  const s = setup((input, machine) => {
    const data = sample(input, machine);
    if (input.op === "read") {
      data.promptCount = 0;
      data.messages[0].role = "assistant";
    }
    return data;
  }, undefined, { hit, caller: "popup", restore: {} });
  await tick();
  const root = s.resize(420);
  assert.ok(find(root, "reader"));
  assert.match(text(root), /No indexed user prompt/i);
  assert.ok(!s.view.ui.controls.has("review"));
  s.view.review.open(s.cx);
  assert.ok(!s.app.calls.some((c) => c.op.startsWith("assess-")));
});

test("a changed or unverified hit never exposes the old reader or results and offers a fresh search", async () => {
  for (const patch of [{}, { sourceKey: "live:t1" }, { sessionRevision: undefined }, { turn: undefined }, { anchor: "" }]) {
    const s = setup((input, on) => input.op === "read" ? { ...sample(input, on), sessionRevision: "new" } : sample(input, on),
      undefined, { hit: { ...saved, ...patch }, caller: "sidebar", restore: {} });
    await tick();
    const root = s.draw();
    assert.equal(s.app.calls.filter((c) => c.op === "read").length, Object.keys(patch).length ? 0 : 2);
    assert.doesNotMatch(text(root), /Saved session/);
    assert.ok(!find(root, "reader") && !find(root, "results"));
    assert.match(text(root), /Search again/);
    await s.activate("search-again");
    assert.deepEqual(s.app.actions, [["window", "repo-spaces.return-search"]]);
  }
});

test("an offline search hit cannot reveal an unverified title", async () => {
  const hit = { ...saved, machine: "offline", key: JSON.stringify(["offline", saved.sourceKey]) };
  const s = setup(sample, undefined, { hit, caller: "sidebar", restore: {} });
  await tick();
  const root = s.resize(420);
  assert.match(text(root), /Session unavailable.*offline/);
  assert.doesNotMatch(text(root), /Saved session/);
  assert.ok(!s.app.calls.some((c) => c.op === "read"));
  s.press("escape");
  assert.deepEqual(s.app.actions, [["window", "repo-spaces.return-search"]]);
});

test("a copy failure from search hides obsolete text and preserves its reason", async () => {
  const s = setup((input, on) => {
    const reply = sample(input, on);
    if (input.op === "read" && input.byte === 0) reply.sessionRevision = "changed";
    return reply;
  }, undefined, { hit: saved, caller: "sidebar", restore: {} });
  await tick();
  s.resize(420);
  const result = await s.activate("copy-prompt");
  assert.match(text(result), /saved session changed.*Search again/i);
  assert.ok(!find(result, "reader"));
  assert.equal(s.view.ui.focused, "back");
  s.press("escape");
  assert.deepEqual(s.app.actions, [["window", "repo-spaces.return-search"]]);
});

test("return or disconnection cancels an in-flight copy even if the machine reconnects", async () => {
  for (const disconnect of [true, false]) {
    const late = Promise.withResolvers(), writes = [];
    const s = setup((input, on) => input.op === "read" && input.byte === 0 ? late.promise : sample(input, on),
      undefined, { hit: saved, caller: "sidebar", restore: {} });
    s.cx.write_to_clipboard = (value) => writes.push(value);
    await tick();
    s.resize(420);
    const pending = await s.activate("copy-prompt");
    assert.match(text(pending), /Cancel copy/);
    if (disconnect) {
      s.app.machines.length = 0;
      assert.match(text(s.draw()), /Session unavailable/);
      s.app.machines.push(ready(null));
      assert.match(text(s.draw()), /Session unavailable/);
      assert.equal(s.view.ui.focused, "back");
    } else s.press("escape");
    late.resolve(sample({ op: "read", key: "codex:fixture" }));
    await tick();
    assert.deepEqual(writes, []);
    if (disconnect) s.press("escape");
    assert.deepEqual(s.app.actions, [["window", "repo-spaces.return-search"]]);
  }
});

test("all 30 rows stay within a bounded list between its title and pager, even beside a detail", async () => {
  const s = setup();
  await s.command("prompts");
  for (const [width, height] of [[1040, 720], [420, 640]]) {
    const root = s.resize(width, height), list = find(root, "results");
    assert.equal(list.nodes.length, 30);
    assert.equal(list.styles.overflow_y_scrollbar, true);
    const column = tree(root).find((el) => el.nodes?.includes(list));
    const split = tree(root).find((el) => el.nodes?.includes(column));
    const frame = tree(root).find((el) => el.nodes?.includes(split));
    assert.ok(frame.styles.h > 0 && frame.styles.h < height);
    assert.equal(split.styles.items_stretch, true, "the list and detail must fill the same bounded height");
    assert.equal(split.styles.overflow_hidden, true, "tall rows cannot escape over the toolbar or footer");
    assert.ok(find(column, "next-page"));
    assert.ok(find(column, "prev-page"));
  }
});

test("view menu, filters and row keyboard focus follow the measured width and zoom", async () => {
  const s = setup();
  const { view, app } = s;
  await tick();
  assert.equal(app.focus, view.ui.handle);
  s.resize(1040);
  assert.equal(find(s.draw(), "view-overview").styles.border_color, "#00000000", "no ring before a key press");
  s.press("tab");
  s.press("tab", true);
  s.tabTo("view-overview");
  for (const width of [420, 719, 720, 780, 900, 959, 960, 1040]) {
    const root = s.resize(width, width === 1040 ? 720 : 640, 2);
    assert.equal(!!find(root, "views"), width < 960);
    assert.equal(!!find(root, "view-prompts"), width >= 960);
    assert.equal(tree(root).some((el) => el.styles?.overflow_x_scroll || el.styles?.border_l_1), false);
    assert.doesNotMatch(text(root), /median|typical rating/i);
    assert.match(text(root), /Prompts by tool/);
    if (width < 960) {
      await s.activate("views");
      s.press("down");
      assert.equal(view.ui.focused, "choice-1");
      s.press("escape");
      assert.equal(view.ui.focused, "views");
    } else {
      s.tabTo("view-overview");
      s.press("right");
      assert.equal(view.ui.focused, "view-prompts");
    }
    const prompts = await s.activate("browse-prompts");
    const ids = find(prompts, "results").nodes.map((row) => row.styles.id);
    s.tabTo(ids[0]);
    s.press("down");
    assert.equal(view.ui.focused, ids[1]);
    s.press("tab");
    assert.equal(view.ui.focused, "refresh", "one Tab stop for the list, arrow keys within it");
    s.press("escape");
    await tick();
    s.draw();
    await s.activate("browse-sessions");
    assert.equal(view.model.view, "sessions");
    s.press("escape");
    await tick();
    s.draw();
  }
});

test("a click hides the focus ring and the next key shows it on the same control", async () => {
  const s = setup();
  await tick();
  s.resize(1040);
  s.tabTo("browse-prompts");
  const ring = () => find(s.draw(), "browse-prompts").styles.border_color;
  let redraws = 0;
  s.cx.notify = () => redraws++;
  // Disabled Clear leaves the focus where it was.
  for (const id of ["browse-prompts", "clear"]) {
    redraws = 0;
    find(s.draw(), id).styles.on_mouse_down({}, s.cx);
    assert.equal(redraws, 1);
    assert.equal(ring(), "#00000000");
    s.press("shift");
    assert.equal(redraws, 2);
    assert.equal(ring(), "#d2fcff");
  }
});

test("the tabs stay first in a wide window and Back appears only for an open row", async () => {
  const s = setup();
  await s.command("prompts");
  const root = s.resize(1040);
  assert.ok(!find(root, "back"));
  const open = await s.activate(find(root, "results").nodes[0].styles.id);
  const ids = tree(open).map((el) => el.styles?.id).filter(Boolean);
  assert.ok(ids.indexOf("back") > ids.indexOf("view-recommendations"));
});

test("limits of the history are muted and explained, and only problems use the warning color", async () => {
  let limits = {};
  const s = setup((input, on) => {
    const page = sample(input, on);
    if (input.op === "read") return { ...page, ...limits };
    if (page.coverage) Object.assign(page.coverage, { unordered: 2, titleOnly: 1, stale: input.tool ? 1 : 0 });
    return page;
  });
  const colors = { muted: "#muted", blocked: "#blocked" };
  Object.assign(globalThis.app, { colors });
  await tick();
  const color = (root, label) => tree(root).find((el) => el.nodes?.some((node) => typeof node === "string" && node.includes(label)))?.styles.text_color;
  const page = () => s.resize(1040);
  assert.match(text(page()), /30 sessions without replies · 1 session with only a title/);
  assert.equal(color(page(), "uncertain order"), colors.muted);
  const list = await s.command("prompts");
  for (const stale of [false, true]) {
    limits = { ordered: false, stale };
    const open = await s.activate(find(list, "results").nodes[0].styles.id);
    assert.equal(color(open, "Order unknown"), colors.muted);
    assert.equal(color(open, "Stale history"), stale ? colors.blocked : undefined);
    s.press("escape");
  }
  assert.match(text(await s.activate("status")), /cannot support a recommendation/);
  s.press("escape");
  s.view.model.filter(s.cx, { tool: "codex" });
  await tick();
  assert.equal(color(page(), "1 session with stale data"), colors.blocked);
  assert.equal(color(page(), "uncertain order"), colors.muted, "a problem does not turn the limits red");
});

test("the preview shows what the request leaves out in gray", async () => {
  const s = await reviewCase({}, 1040);
  Object.assign(globalThis.app, { colors: { muted: "#muted", blocked: "#blocked" } });
  const gap = tree(await s.activate("review")).find((el) => el.nodes?.includes("One omitted for size"));
  assert.equal(gap.styles.text_color, "#muted");
});

test("an original leading ellipsis never hides the actual match", async () => {
  const s = setup((q, on) => {
    const page = sample(q, on);
    if (q.view === "prompts") for (const row of page.rows) {
      Object.assign(row, { byte: 4, excerptAt: 2, excerpt: "… bold " + "x".repeat(200) });
    }
    return page;
  });
  await s.command("prompts");
  s.resize(420);
  s.view.query.set_value("bold");
  s.view.search(s.cx);
  await tick();
  assert.ok(text(find(s.draw(), "results").nodes[0]).includes("bold"));
});

test("search keeps suffixes and identity visible, and Clear is outside the input", async () => {
  const s = setup();
  const { app, view } = s;
  await s.command("prompts");
  s.resize(420);
  s.tabTo("query");
  assert.equal(app.focus, view.query);
  for (const phrase of ["of bold fonts in the release", "overuse of bold fonts in the release summary"]) {
    view.query.set_value(phrase);
    view.query.changeEvent({}, s.cx);
    s.press("left");
    s.press("right");
    assert.equal(view.ui.focused, "query");
    app.timer();
    await tick();
  }
  const root = s.draw(), list = find(root, "results");
  assert.equal(app.calls.at(-1).q, "overuse of bold fonts in the release summary");
  assert.match(text(list.nodes[0]), /…x+bold-00y+….*Unrated.*Turn 1.*id-0/);
  assert.match(text(list.nodes[1]), /bold-01/);
  assert.equal(find(find(root, "query"), "clear"), undefined);
  const first = list.nodes[0].styles.id;
  const detail = await s.activate(first);
  assert.ok(find(detail, "reader"));
  assert.equal(view.ui.focused, "back");
  assert.equal(view.model.selected.id, "id-0");
  const expanded = s.resize(1040, 720);
  assert.equal(find(expanded, first).styles.aria_selected, true);
  assert.match(text(find(expanded, first)), /✓/);
  s.resize(420);
  const returned = s.press("escape");
  assert.equal(view.ui.focused, first);
  assert.match(text(find(returned, first)), /bold-00/);
  await s.activate("clear");
  assert.equal(view.query.value(), "");
  assert.equal(app.calls.at(-1).q, "");
  assert.equal(view.ui.focused, "query");
});

test("a project belongs to one machine, even when the same path exists on two", async () => {
  const s = setup();
  s.app.machines.push(ready("studio"));
  s.app.spaces = [{ machine: null, folder: "/repo" }, { machine: "studio", folder: "/repo" }];
  await s.command("overview");
  s.resize(420);
  await s.activate("filters");
  const picker = await s.activate("project");
  assert.match(text(picker), /This Mac.*\/repo.*studio.*\/repo/);
  const path = "/outside/the/current/page";
  s.view.path.set_value(path);
  s.view.path.changeEvent({}, s.cx);
  s.draw();
  s.press("down");
  s.press("down");
  s.press("enter");
  await tick();
  s.draw();
  assert.equal(s.view.model.scope.project, path);
  assert.equal(s.view.model.scope.machine, "studio");
  assert.deepEqual(s.app.calls.filter((c) => c.project === path).map((c) => c.on), ["studio"]);
  await s.activate("machine");
  await s.activate("choice-0");
  assert.equal(s.view.model.scope.project, "");
  await s.activate("tool");
  await s.activate("choice-2");
  assert.equal(s.view.model.scope.tool, "codex");
  await s.activate("days");
  await s.activate("choice-3");
  assert.equal(s.view.model.scope.days, 0);
  s.press("escape");
  assert.equal(s.view.ui.focused, "filters");
});

test("going offline on page two keeps Back, drops totals and never selects a replacement", async () => {
  const late = Promise.withResolvers();
  const s = setup((input, on) => input.op === "read" ? late.promise : sample(input, on));
  const { app, view } = s;
  app.machines.push(ready("studio"));
  await s.command("sessions");
  await tick();
  s.resize(420);
  const second = await s.activate("next-page");
  const [remote] = find(second, "results").nodes;
  assert.equal(view.model.counts.sessions, 31);
  assert.equal(view.model.pageIndex, 1);
  await s.activate(remote.styles.id);
  assert.equal(view.model.selected.machine, "studio");
  app.machines[1].layout = "unavailable";
  const offline = s.draw();
  assert.match(text(offline), /Session unavailable.*studio/);
  assert.equal(view.model.counts.sessions, 30);
  assert.equal(view.ui.focused, "back");
  assert.ok(!find(offline, "reader"));
  assert.equal(view.detail.row, null, "disconnect cancels pending reader work before Back");
  await s.activate("back");
  assert.equal(view.model.selected, null);
  assert.equal(view.model.pageIndex, 0);
  assert.equal(view.ui.focused, "views");
  app.machines[1].layout = "ready";
  s.draw();
  late.resolve(sample({ op: "read", key: "k0" }));
  await tick();
  const connected = s.draw();
  assert.equal(view.model.counts.sessions, 31);
  assert.equal(view.model.selected, null);
  assert.equal(view.ui.focused, "views");
  assert.ok(!find(connected, "reader"));
});

test("the open window follows the viewport when zoom changes and again when there is room", async () => {
  const screen = { width: 500, height: 700 };
  const s = setup(sample, screen);
  await tick();
  const small = s.draw();
  assert.deepEqual([small.styles.w, small.styles.h], [484, 684]);
  Object.assign(screen, { width: 1200, height: 800 });
  await s.command("sessions");
  const row = find(s.draw(), "results").nodes[0].styles.id;
  await s.activate(row);
  for (const [zoom, width, height] of [[1, 1040, 760], [2, 584, 384], [1, 1040, 760]]) {
    const root = s.resize(width, height, zoom);
    assert.deepEqual([root.styles.w, root.styles.h], [width, height]);
    assert.ok(find(root, "back") && find(root, "reader"));
    assert.equal(s.view.model.selected.id, "id-0");
    assert.equal(s.view.ui.focused, "back");
    if (height < 400) {
      assert.ok(root.styles.overflow_y_scrollbar);
      s.tabTo("reader");
      assert.ok(root.styles.track_scroll?.index > 0, "focus reveals the body on short screens");
      s.tabTo("back");
      assert.equal(root.styles.track_scroll.index, 0);
    }
  }
});

test("no recent history, no saved history, no matches and unavailable totals are distinct", async () => {
  const s = setup((input) => {
    if (input.op === "refresh") return { changed: false };
    if (input.q === "upgrade") return { code: "upgrade", error: "old history" };
    return { rows: [], warnings: [], next: null, tools: {}, revision: "empty",
      counts: { sessions: 0, prompts: 0, projects: 0 }, coverage: { titleOnly: 0, unordered: 0, stale: 0, withoutReplies: 0 } };
  });
  assert.match(text(s.draw()), /Loading/);
  await tick();
  assert.match(text(s.draw()), /No recent history/);
  assert.match(text(await s.activate("all-dates")), /No saved history/);
  s.tabTo("query");
  for (const value of ["absent", "upgrade"]) {
    s.view.query.set_value(value);
    s.view.query.submitEvent({}, s.cx);
    await tick();
    const root = s.draw();
    if (value === "absent") assert.match(text(root), /No matches/);
    else {
      assert.match(text(root), /upgrade required/);
      assert.match(text(find(root, "browse-prompts")), /—/);
      assert.ok(find(root, "retry"));
    }
  }
  s.press("escape");
  assert.equal(s.app.closed, "window");
});

test("history without a qualifying rule does not look like a failed search", async () => {
  const s = setup((input, on) => {
    const page = sample(input, on);
    return input.view === "recommendations" ? { ...page, rows: [], next: null, counts: { ...page.counts, patterns: 0 } } : page;
  });
  await s.command("recommendations");
  const shown = text(s.resize(1040));
  assert.match(shown, /No recommendations yet/);
  assert.doesNotMatch(shown, /No matches|Select an item/);
});

test("only controls stop the opening press and Escape dismisses the menu before the window", async () => {
  const s = setup();
  await tick();
  const root = s.resize(420);
  const filters = find(root, "filters");
  let stopped = false;
  filters.styles.on_mouse_down("left", { ...s.cx, stop_propagation() { stopped = true; } });
  assert.equal(stopped, true);
  assert.equal(root.styles.on_mouse_down, undefined);
  filters.styles.on_click({}, s.cx);
  assert.equal(s.view.menu, "filters");
  s.draw();
  s.press("escape");
  assert.equal(s.view.menu, null);
  assert.equal(s.app.closed, undefined);
  s.press("escape");
  assert.equal(s.app.closed, "window");
});

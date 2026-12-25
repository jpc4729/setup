#!/usr/bin/env node
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const host = `
  export const div = () => new Proxy([], {
    get: (items, key, self) => key in items ? items[key] : (arg, fn) => {
      if (items.used) throw Error("GPUI consumes an appended child");
      if (key === "child") {
        if (Array.isArray(arg)) arg.used = true;
        items.push(arg);
      }
      if (key === "when" && arg) fn(self);
      return self;
    },
  });
  export const h_flex = div, v_flex = div, svg = div;
  export const EditorState = { new: (options = {}) => ({
    options, text: options.value ?? "",
    value() { return this.text; },
    set_value(text) { this.text = text; },
    set_selected_range(range) { this.range = range; },
    on(event, fn) { this.events[event] = fn; }, events: {},
    blur() { this.focused = false; },
    focus() { this.focused = true; },
    release() { this.released = true; },
  }) };
  export const InputState = EditorState;
  export const Editor = { new: (state) => div().child(state) }, Input = Editor;
  export const exec = (...args) => globalThis.readHistory(...args);
  export const machines = () => [{ name: "studio", layout: globalThis.layout }];
  export const checking = () => false, theme = () => ({});
  export const agents = () => [], terminals = agents, panes = agents, run = agents, home = agents;
`;
registerHooks({
  resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name)
    ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx),
});
const { Detail } = await import("../herdr-app/mods/prompt-insights/detail.js");
const { UI } = await import("../herdr-app/mods/prompt-insights/ui.js");

const row = {
  machine: "studio", key: "studio:session", sourceKey: "key", sessionRevision: "rev",
  name: "Release notes", tool: "claude", profile: "claude", cwd: "/repo", id: "session",
  ordered: true, stale: false, messages: 500, prompts: 500,
};
const hit = { ...row, at: 114, role: "user", anchor: "a114", turn: "t114", byte: 0 };
const message = (at, text = `Turn ${at + 1}`) => ({
  at, anchor: "a" + at, turn: "t" + at, role: "user", text,
  start: 0, end: Buffer.byteLength(text), total: Buffer.byteLength(text),
});
const page = (body, total = 500) => ({
  key: "key", sessionRevision: "rev", ordered: true, stale: false,
  messageCount: total, promptCount: total, messages: body ? [body] : [], offset: body?.at ?? 0,
});

function setup(read) {
  const detail = new Detail(), requests = [], tasks = [];
  globalThis.layout = "ready";
  globalThis.readHistory = async (_cmd, args, { on }) => {
    requests.push({ ...JSON.parse(args[0]), on });
    return { code: 0, stdout: JSON.stringify(await read(requests.at(-1))) };
  };
  const cx = {
    focus_handle: () => ({ focus() {} }),
    notify() {},
    clipboard: "keep this", writes: [],
    write_to_clipboard(text) { this.writes.push(text); this.clipboard = text; },
    spawn(fn) { tasks.push(fn(cx)); },
  };
  const ui = new UI(cx), { controls } = ui;
  function draw(width = 380) {
    ui.begin();
    return detail.render(ui, width, 460).flat(Infinity).filter((item) => typeof item === "string").join(" ");
  }
  async function settle() {
    while (tasks.length) await Promise.all(tasks.splice(0));
    return draw();
  }
  async function click(id) {
    ui.focus(id);
    assert.ok(ui.key({ key: "enter" }, cx), id);
    return settle();
  }
  async function jump(value) {
    const field = controls.get("jump").input;
    field.set_value(String(value));
    field.events.submit({}, cx);
    return settle();
  }
  return { detail, requests, controls, cx, ui, draw, settle, click, jump, reader: () => controls.get("reader")?.input };
}

test("sessions use one-based indexed message positions and bounded jumps", async () => {
  for (const total of [1, 40, 100, 500]) {
    const s = setup(({ offset = 0 }) => page(message(offset), total));
    s.detail.open(s.cx, { ...row, messages: total, prompts: total }, "sessions");
    assert.match(await s.settle(), new RegExp(`1 of ${total}\\b`));
    assert.equal(s.controls.has("previous"), false);
    if (total > 1) {
      await s.click("next");
      assert.equal(s.reader().value(), "Turn 2");
      await s.click("previous");
      assert.equal(s.reader().value(), "Turn 1");
    }
    await s.jump(total);
    assert.equal(s.reader().value(), "Turn " + total);
    assert.equal(s.controls.has("next"), false);
    const n = s.requests.length;
    for (const value of [0, total + 1, -1, "", "1.5", "1e1", "9".repeat(100)]) {
      assert.match(await s.jump(value), new RegExp(`Enter.*1.*${total}\\b`));
      assert.equal(s.reader().value(), "Turn " + total);
    }
    assert.equal(s.requests.length, n);
    await s.jump(1);
    assert.equal(s.reader().value(), "Turn 1");
    assert.ok(s.requests.every((r) => r.op === "read" && r.limit === 1 && r.key === "key"
      && r.sessionRevision === "rev" && r.on === "studio"));
    s.detail.close();
  }
});

test("the native reader preserves source, match and selection through resize, expansion and session navigation", async () => {
  const code = Array.from({ length: 300 }, (_, i) => `    line\t${i}`).join("\n");
  const text = "x".repeat(10_000) + "🐦 bold\n" + code;
  const s = setup(({ offset, at }) => page(offset === undefined ? message(at, text) : message(offset)));
  s.detail.open(s.cx, { ...hit, byte: 10005 }, "prompts");
  assert.match(await s.settle(), /Unrated/);
  const reader = s.reader();
  assert.equal(reader.value(), text);
  assert.equal(reader.options.soft_wrap, true);
  assert.equal(reader.options.readonly, true);
  assert.equal(reader.range.start, 10003);
  reader.set_selected_range({ start: 10003, end: 10007 });
  s.ui.focus("reader");
  for (const width of [420, 719, 720, 780, 900, 959, 960, 1040]) {
    s.draw(width);
    assert.equal(s.reader(), reader);
    assert.equal(s.ui.focused, "reader");
    assert.equal(s.ui.key({ key: "right" }, s.cx), false);
  }
  await s.click("detail-labels");
  assert.match(s.reader().value(), /Release notes/);
  assert.equal(s.detail.back(s.cx, s.ui), true);
  assert.equal(s.ui.focused, "detail-labels");
  s.draw();
  assert.equal(s.reader(), reader);
  assert.match(await s.click("context"), /115 of 500/);
  assert.equal(s.controls.get("jump").input.focused, true);
  await s.jump(500);
  assert.equal(s.reader().value(), "Turn 500");
  assert.equal(s.detail.back(s.cx, s.ui), true);
  assert.equal(s.ui.focused, "context");
  assert.match(s.draw(), /115 of 500/);
  assert.equal(s.reader(), reader);
  assert.deepEqual(reader.range, { start: 10003, end: 10007 });
  assert.equal(s.detail.back(s.cx, s.ui), false);
  s.detail.close();
  assert.ok(reader.released);
});

test("a late UTF-8 match reads contiguous fragments with the same verified target in both directions", async () => {
  const earlier = { offset: 114, byte: 65412, reverse: true, binding: "before" };
  const later = { offset: 114, byte: 65412, reverse: false, binding: "after" };
  const first = { ...message(114, "x".repeat(65412)), total: 65544 };
  const last = { ...message(114, "x".repeat(123) + "🐦 bold"), start: 65412, end: 65544, total: 65544 };
  const s = setup(({ cursor }) => cursor?.reverse ? { ...page(first), next: later } : { ...page(last), prev: earlier });
  s.detail.open(s.cx, { ...hit, byte: 65540 }, "prompts");
  assert.match(await s.settle(), /Bytes 65413–65544 of 65544/);
  assert.equal(s.reader().range.start, 126);
  assert.match(await s.click("earlier"), /Bytes 1–65412 of 65544/);
  assert.equal(s.reader().value(), first.text);
  assert.match(await s.click("later"), /Bytes 65413–65544 of 65544/);
  assert.equal(s.reader().value(), last.text);
  assert.deepEqual(s.requests.map((r) => r.cursor), [undefined, earlier, later]);
  for (const r of s.requests) {
    assert.deepEqual([r.key, r.sessionRevision, r.role, r.at, r.turn, r.anchor, r.byte],
      ["key", "rev", "user", 114, "t114", "a114", 65540]);
  }
});

test("Copy prompt reads a complete verified user turn from zero without moving the late match", async () => {
  for (const prefix of ["x".repeat(65_535), '\n  line\t"\\🐦'.repeat(11_000)]) {
    const text = prefix + "🐦 bold", bytes = Buffer.from(text);
    if (prefix.startsWith("x")) assert.equal(bytes.length, 65_544);
    const at = hit.at, byte = bytes.length - 4;
    const cursorAt = (byte, reverse) => ({ offset: at, byte, reverse, binding: "part-" + byte });
    const s = setup(({ cursor, byte }) => {
      let start = cursor?.byte ?? Math.max(0, byte - 128);
      while ((bytes[start] & 0xc0) === 0x80) start++;
      let end = Math.min(start + 65536, bytes.length);
      while ((bytes[end] & 0xc0) === 0x80) end--;
      return {
        ...page({ ...message(at, bytes.toString("utf8", start, end)), start, end, total: bytes.length }),
        prev: start ? cursorAt(start, true) : null, next: end < bytes.length ? cursorAt(end, false) : null,
      };
    });
    s.detail.open(s.cx, { ...hit, byte }, "prompts");
    await s.settle();
    const reader = s.reader();
    assert.ok(reader.value().endsWith("bold") && reader.value().length < text.length);
    assert.match(await s.click("copy-prompt"), /copied/i);
    assert.deepEqual(s.cx.writes, [text]);
    assert.equal(s.reader(), reader);
    assert.equal(s.requests[1].cursor, undefined);
    assert.ok(s.requests.length >= 3);
    for (const r of s.requests.slice(1)) {
      assert.deepEqual([r.on, r.op, r.key, r.sessionRevision, r.role, r.at, r.turn, r.anchor, r.byte, r.single, r.limit],
        ["studio", "read", "key", "rev", "user", 114, "t114", "a114", 0, true, 1]);
    }
  }
});

test("session copy targets only the selected user message, including after a jump from an assistant hit", async () => {
  const s = setup(({ at, offset = at }) => page({ ...message(offset), role: offset === 114 ? "assistant" : "user" }));
  s.detail.open(s.cx, { ...hit, role: "assistant" }, "sessions");
  await s.settle();
  assert.equal(s.controls.has("copy-prompt"), false);
  await s.jump(50);
  await s.click("copy-prompt");
  assert.deepEqual(s.cx.writes, ["Turn 50"]);
  const r = s.requests.at(-1);
  assert.deepEqual([r.at, r.turn, r.role, r.anchor, r.single, r.byte], [49, "t49", "user", "a49", true, 0]);
});

const nextPart = { offset: 114, byte: 4, reverse: false, binding: "part" };
const opening = { ...page({ ...message(114, "part"), total: 9 }), next: nextPart };
const ending = { ...page({ ...message(114, " two!"), start: 4, end: 9, total: 9 }), prev: { ...nextPart, reverse: true } };

function unchanged(s) {
  assert.deepEqual(s.cx.writes, []);
  assert.equal(s.cx.clipboard, "keep this");
}

test("copy rejects changed sources, roles and identities, missing bytes and failed reads", async () => {
  const last = ending.messages[0];
  for (const reply of [
    { ...ending, key: "neighbor" }, { ...ending, sessionRevision: "new" }, { error: "Unavailable" },
    { ...ending, messages: [last, message(115)] },
    { ...ending, messages: [{ ...last, start: 5, text: "two!" }], prev: { ...ending.prev, byte: 5 } },
    ...[{ role: "assistant" }, { anchor: "bad" }, { turn: "wrong" }, { total: 8, end: 8, text: " two" },
      { text: "two!" }, { text: "a\ud800b" }].map((change) => ({ ...ending, messages: [{ ...last, ...change }] })),
  ]) {
    const replies = [opening, opening, reply];
    const s = setup(() => replies.shift());
    s.detail.open(s.cx, hit, "prompts");
    assert.doesNotMatch(s.draw(), /Release notes/);
    assert.match(await s.settle(), /Release notes/);
    const status = await s.click("copy-prompt");
    assert.match(status, /could not|changed|invalid|missing/i);
    assert.doesNotMatch(status, /Release notes/);
    unchanged(s);
  }
});

test("copy allows 8 MiB, refuses one more byte before reading and keeps paging available", async () => {
  const limit = 8 * 1024 * 1024;
  const block = "🐦".repeat(16384);
  for (const total of [limit, limit + 1]) {
    const s = setup(({ cursor, copy }) => {
      const start = cursor?.byte ?? 0, end = start + (copy ? 1024 * 1024 : 65536);
      return {
        ...page({ ...message(114, copy ? block.repeat(16) : block), start, end, total }),
        next: end < total ? { ...nextPart, byte: end } : null,
        prev: start ? { ...nextPart, byte: start, reverse: true } : null,
      };
    });
    s.detail.open(s.cx, hit, "prompts");
    await s.settle();
    const status = await s.click("copy-prompt");
    if (total === limit) {
      assert.match(status, /copied/i);
      assert.equal(s.cx.writes.length, 1);
      assert.equal(s.cx.clipboard, block.repeat(128));
      assert.equal(s.requests.length, 10);
      assert.ok(s.requests.slice(1, -1).every((r) => r.copy === true));
      assert.equal(s.requests.at(-1).copy, undefined);
    } else {
      assert.match(status, /8 MiB/);
      assert.equal(s.requests.length, 1);
      assert.match(await s.click("later"), /Bytes 65537–131072/);
      unchanged(s);
    }
  }
});

test("larger copy chunks keep separate limits from reader pages", async () => {
  const large = page(message(114, "x".repeat(65537)));
  const reader = setup(() => large);
  reader.detail.open(reader.cx, hit, "prompts");
  await reader.settle();
  assert.equal(reader.reader(), undefined);

  const total = 1024 * 1024 + 1;
  const s = setup(({ copy }) => copy ? page(message(114, "x".repeat(total))) :
    { ...opening, messages: [{ ...opening.messages[0], total }] });
  s.detail.open(s.cx, hit, "prompts");
  await s.settle();
  assert.match(await s.click("copy-prompt"), /invalid/i);
  unchanged(s);
});

test("copy reports allocation failure and leaves the full reader available", async () => {
  const s = setup(({ cursor }) => cursor ? ending : opening);
  s.cx.write_to_clipboard = () => { throw new RangeError("allocation refused"); };
  s.detail.open(s.cx, hit, "prompts");
  await s.settle();
  assert.match(await s.click("copy-prompt"), /memory/i);
  assert.equal(s.reader().value(), "part");
  await s.click("later");
  assert.equal(s.reader().value(), " two!");
  unchanged(s);
});

test("cancelling, leaving the turn, a changed revision or disconnect blocks even a delayed final fragment", async () => {
  for (const action of ["cancel", "close", "reopen", "revision", "offline"]) {
    const pending = Promise.withResolvers(), started = Promise.withResolvers(), selected = { ...hit };
    const s = setup(({ cursor }) => {
      if (!cursor) return opening;
      started.resolve();
      return pending.promise;
    });
    s.detail.open(s.cx, selected, "prompts");
    await s.settle();
    s.controls.get("copy-prompt").action(s.cx);
    await started.promise;
    assert.match(s.draw(), /Cancel copy/);
    if (action === "cancel") s.controls.get("copy-prompt").action(s.cx);
    if (action === "close") s.detail.close();
    if (action === "reopen") s.detail.open(s.cx, selected, "prompts");
    if (action === "revision") selected.sessionRevision = "changed";
    if (action === "offline") globalThis.layout = "unavailable";
    pending.resolve(ending);
    const status = await s.settle();
    if (action === "cancel") assert.match(status, /cancelled/i);
    if (action === "revision" || action === "offline") assert.match(status, /could not|changed|offline/i);
    unchanged(s);
  }
});

test("copy rechecks the saved revision after the last fragment arrives", async () => {
  let changed = false;
  const s = setup(({ cursor }) => {
    if (changed) return { ...opening, sessionRevision: "replacement" };
    if (!cursor) return opening;
    changed = true;
    return ending;
  });
  s.detail.open(s.cx, hit, "prompts");
  await s.settle();
  const status = await s.click("copy-prompt");
  unchanged(s);
  assert.match(status, /changed/i);
  assert.equal(s.reader(), undefined);
});

test("a pending refresh check blocks a delayed final fragment and new copy actions", async () => {
  const fragment = Promise.withResolvers(), check = Promise.withResolvers(), started = Promise.withResolvers();
  let refreshing = false;
  const s = setup(({ cursor }) => {
    if (cursor) {
      started.resolve();
      return fragment.promise;
    }
    return refreshing ? check.promise : opening;
  });
  s.detail.open(s.cx, hit, "prompts");
  await s.settle();
  s.controls.get("copy-prompt").action(s.cx);
  await started.promise;
  refreshing = true;
  s.detail.verify(s.cx);
  fragment.resolve(ending);
  await new Promise((resolve) => setImmediate(resolve));
  unchanged(s);
  s.draw();
  assert.ok(!s.controls.has("copy-prompt"));
  check.resolve({ error: "Deleted." });
  assert.match(await s.settle(), /could not verify|changed/i);
  assert.equal(s.reader(), undefined);
  unchanged(s);
});

test("a delayed first read cannot clear a newer stale warning", async () => {
  const delayed = Promise.withResolvers();
  let stale = false;
  const s = setup(() => stale ? { ...page(message(hit.at)), stale } : delayed.promise);
  s.detail.open(s.cx, hit, "prompts");
  stale = true;
  s.detail.verify(s.cx);
  await new Promise(resolve => setImmediate(resolve));
  delayed.resolve(page(message(hit.at)));
  assert.match(await s.settle(), /Stale history/);
});

test("each verified user turn distinguishes unknown and inherited authorship", async () => {
  const s = setup(({ offset = 0 }) => page({ ...message(offset), origin: [null, "parent", row.sourceKey][offset] }));
  s.detail.open(s.cx, row, "sessions");
  assert.match(await s.settle(), /Origin unknown/);
  assert.match(await s.jump(2), /Inherited/);
  assert.doesNotMatch(await s.jump(3), /Origin unknown|Inherited/);
});

test("invalid or changed fragments never replace a selected message with a neighbor", async () => {
  for (const change of [{ key: "other" }, { sessionRevision: "new" }, { messages: [message(115)] },
    ...[{ role: "assistant" }, { turn: "wrong" }, { anchor: "wrong" }, { end: 1 }].map((m) => ({
      messages: [{ ...message(114), ...m }],
    }))]) {
    const s = setup(() => ({ ...page(message(114)), ...change }));
    s.detail.open(s.cx, hit, "prompts");
    assert.match(await s.settle(), /Retry/);
    assert.equal(s.reader(), undefined);
  }
  const s = setup(() => page(message(0)));
  s.detail.open(s.cx, { ...hit, turn: undefined }, "prompts");
  assert.match(await s.settle(), /Retry/);
  assert.equal(s.requests.length, 0);
});

test("a changed source or gap on a continuation hides the old body and retries at the same byte", async () => {
  const next = { offset: 114, byte: 4, reverse: false, binding: "continuation" };
  const first = { ...message(114, "part"), total: 9 };
  const last = { ...message(114, " two!"), start: 4, end: 9, total: 9 };
  const prev = { ...next, reverse: true };
  const replies = [
    { ...page(first), next },
    { ...page({ ...last, start: 5, text: "two!" }), prev: { ...prev, byte: 5 } },
    { ...page(last), prev, sessionRevision: "changed" },
    { ...page(last), prev },
  ];
  const s = setup(() => replies.shift());
  s.detail.open(s.cx, hit, "prompts");
  await s.settle();
  assert.match(await s.click("later"), /Retry/);
  assert.equal(s.reader(), undefined);
  s.controls.get("detail-retry").action(s.cx);
  s.draw();
  assert.equal(s.reader(), undefined);
  assert.match(await s.settle(), /Retry/);
  assert.equal(s.reader(), undefined);
  await s.click("detail-retry");
  assert.equal(s.reader().value(), last.text);
  assert.deepEqual(s.requests.slice(1).map((r) => r.cursor), [next, next, next]);
});

test("a failed read can retry and a delayed read cannot replace a new selection or reopen a closed reader", async () => {
  const late = Promise.withResolvers(), closed = Promise.withResolvers();
  const replies = [late.promise, { error: "Unavailable" }, page(message(0)), closed.promise];
  const s = setup(() => replies.shift());
  s.detail.open(s.cx, hit, "prompts");
  s.detail.open(s.cx, row, "sessions");
  late.resolve(page(message(114)));
  assert.match(await s.settle(), /Retry/);
  await s.click("detail-retry");
  assert.equal(s.reader().value(), "Turn 1");
  s.controls.get("next").action(s.cx);
  s.detail.close();
  closed.resolve(page(message(1)));
  await s.settle();
  assert.equal(s.reader(), undefined);
});

test("title-only, missing replies, stale sources and uncertain order remain explicit", async () => {
  const empty = setup(() => page(null, 0));
  empty.detail.open(empty.cx, { ...row, messages: 0, prompts: 0 }, "sessions");
  assert.match(await empty.settle(), /No indexed messages/);
  assert.equal(empty.reader(), undefined);
  const s = setup(() => ({ ...page(message(0)), stale: true, ordered: false }));
  s.detail.open(s.cx, { ...row, stale: true, ordered: false }, "sessions");
  const labels = await s.settle();
  assert.match(labels, /stale/i);
  assert.match(labels, /order.*unknown/i);
  assert.match(labels, /replies.*unavailable/i);
});

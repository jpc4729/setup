import { div } from "gpui-kit";
import { Editor, EditorState, h_flex, Input, InputState, v_flex } from "gpui-base";
import { machines } from "herdr";
import { request } from "./search.js";
import { readerState } from "./ui.js";

/** @import { Context } from "gpui-kit" */
/** @import { Selection } from "./model.js" */
/** @import { UI } from "./ui.js" */
/** @typedef {{at: number, role: string, turn: string, anchor: string, start: number, end: number, total: number, text: string, origin?: string | null}} Message */
/** @typedef {{offset: number, byte: number, reverse: boolean, binding: string}} Cursor */
/** @typedef {{at: number, cursor?: Cursor, stale?: boolean, copy?: boolean}} Position */
/** @typedef {{messageCount: number, promptCount: number, ordered: boolean, stale: boolean, prev?: Cursor, next?: Cursor}} Coverage */
/** @typedef {Coverage & {key: string, sessionRevision: string, offset: number, messages: Message[], more?: boolean}} Reply */
/** @typedef {Coverage & {message?: Message, index?: number, editor?: EditorState}} Page */

// A UTF-8 turn can take twice its byte count in JS before the native clipboard copy.
const COPY_MIB = 8;
const COPY_CHUNK = 1024 * 1024;
class InvalidRead extends Error {}

/** @param {InputState | EditorState} state */
function release(state) {
  state?.blur();
  state?.release();
}

// Search uses UTF-8 byte offsets. The editor selects UTF-16 code units.
/** @param {Message} message @param {number} byte */
function matchIndex({ text, start, end }, byte) {
  let offset = start, index = 0, match = -1;
  for (const char of text) {
    if (offset === byte) match = index;
    const n = char.codePointAt(0);
    if (n >= 0xd800 && n <= 0xdfff) throw new InvalidRead("Invalid UTF-8 text.");
    offset += n < 0x80 ? 1 : n < 0x800 ? 2 : n < 0x10000 ? 3 : 4;
    index += char.length;
  }
  if (offset !== end) throw new InvalidRead("Invalid byte range.");
  return match;
}

/** @param {Message} a @param {Pick<Message, "role" | "turn" | "anchor" | "at"> | Selection} b */
const sameTurn = (a, b) => a.at === b.at && a.role === b.role && a.turn === b.turn && a.anchor === b.anchor;

/** @param {Cursor} cursor @param {number} at @param {number} byte @param {boolean} reverse */
const boundary = (cursor, at, byte, reverse) => cursor?.offset === at && cursor.byte === byte
  && cursor.reverse === reverse && typeof cursor.binding === "string" && cursor.binding.length > 0;

/** @param {Selection} row @param {Position} position @returns {Promise<Reply>} */
async function read(row, { at, cursor, copy }) {
  const hit = row.turn != null;
  if (!row.sessionRevision || !row.sourceKey || (row.role && !hit)
    || (hit && (!row.turn || !row.role || !row.anchor || !Number.isSafeInteger(row.at)))) {
    throw Error("Missing saved message identity");
  }
  // A jump changes the offset, never the original hit's identity. The helper
  // verifies that identity again, including when following a fragment cursor.
  const target = hit ? { at: row.at, role: row.role, turn: row.turn, anchor: row.anchor, byte: row.byte } : {};
  return request(row.machine, {
    op: "read", key: row.sourceKey, sessionRevision: row.sessionRevision, ...target, limit: 1,
    single: hit && at === row.at, offset: cursor || at === (row.at ?? 0) ? undefined : at, cursor, copy,
  });
}

/** @param {Reply} data @param {Selection} row @param {Position} position @param {Message} previous @returns {Page} */
function verifiedPage(data, row, { at, cursor, copy }, previous) {
  const { key, sessionRevision, messageCount, promptCount, ordered, stale, messages, offset, prev, next } = data;
  if (key !== row.sourceKey || sessionRevision !== row.sessionRevision) throw new InvalidRead("The saved session changed.");
  if (!Array.isArray(messages)
    || !Number.isSafeInteger(messageCount) || messageCount < 0 || !Number.isSafeInteger(promptCount)
    || promptCount < 0 || promptCount > messageCount || typeof ordered !== "boolean" || typeof stale !== "boolean"
    || offset !== at || messages.length !== (messageCount ? 1 : 0)) throw Error("Invalid session");
  const coverage = { messageCount, promptCount, ordered, stale };
  if (!messageCount && !row.turn && at === 0 && !cursor) return coverage;
  const m = messages[0];
  if (row.turn && row.at === at && (!m || !sameTurn(m, row))) throw new InvalidRead("The selected message changed.");
  if (!m || at >= messageCount || at !== m.at || !["user", "assistant"].includes(m.role)
    || typeof m.turn !== "string" || !m.turn || typeof m.anchor !== "string" || !m.anchor
    || typeof m.text !== "string" || ![m.start, m.end, m.total].every(Number.isSafeInteger)
    || m.start < 0 || m.end <= m.start || m.end > m.total || m.end - m.start > (copy ? COPY_CHUNK : 65536)
    || (m.start && !boundary(prev, at, m.start, true)) || (m.end < m.total && !boundary(next, at, m.end, false))
    || (cursor && (!sameTurn(m, previous) || previous.total !== m.total
      || (cursor.reverse ? m.end !== previous.start : m.start !== previous.end)))) throw new InvalidRead("Invalid message or byte range.");
  const byte = row.at === at ? row.byte ?? 0 : 0;
  const index = matchIndex(m, byte);
  if (!cursor && index < 0) throw Error("Missing match");
  return { ...coverage, message: m, prev, next, index };
}

export class Detail {
  /** @type {Selection} */
  row;
  /** @type {Page} */
  page;
  /** @type {Page} */
  origin;
  /** @type {Position} */
  loading;
  /** @type {symbol} */
  check;
  /** @type {Position} */
  failed;
  /** @type {InputState} */
  jump;
  /** @type {EditorState} */
  labels;
  /** @type {{text: string}} */
  copying;
  copyStatus = "";
  prompt = false;
  invalid = false;

  get pending() {
    return !!(this.loading || this.check);
  }

  /** @param {Context} cx @param {Selection} row @param {string} view */
  open(cx, row, view) {
    this.close();
    this.row = row;
    this.prompt = view === "prompts";
    const field = this.jump = InputState.new();
    field.on("submit", (_event, cx) => {
      if (this.jump === field) { this.submit(cx); cx.notify(); }
    });
    this.load(cx, { at: row.at ?? 0 });
  }

  close() {
    this.resetCopy();
    release(this.jump);
    release(this.labels);
    release(this.page?.editor);
    if (this.origin !== this.page) release(this.origin?.editor);
    this.labels = this.jump = this.row = null;
    this.page = this.origin = null;
    this.loading = this.failed = null;
    this.check = null;
  }

  /** @param {Context} cx @param {UI} ui */
  back(cx, ui) {
    if (this.labels) {
      release(this.labels);
      this.labels = null;
      ui.focus("detail-labels");
      cx.notify();
      return true;
    }
    if (!this.origin || this.failed) return false;
    this.resetCopy();
    if (this.page !== this.origin) release(this.page.editor);
    this.loading = null;
    this.page = this.origin;
    this.origin = null;
    this.prompt = true;
    this.invalid = false;
    this.jump.set_value("");
    ui.focus("context");
    cx.notify();
    return true;
  }

  /** @param {Context} cx @param {Position} position */
  load(cx, position) {
    if (this.pending || !this.row) return;
    this.resetCopy();
    const row = this.row;
    this.invalid = false;
    delete position.stale;
    this.loading = position;
    cx.spawn(async (cx) => {
      if (this.loading !== position) return;
      try {
        const data = await read(row, position);
        if (this.loading !== position) return;
        const page = verifiedPage(data, row, position, this.page?.message);
        if (position.stale !== undefined) page.stale = position.stale;
        if (page.message) {
          page.editor = readerState(page.message.text);
          if (page.index > 0) page.editor.set_selected_range({ start: page.index, end: page.index });
        }
        if (this.page !== this.origin) release(this.page?.editor);
        this.page = page;
        this.failed = null;
      } catch {
        if (this.loading !== position) return;
        this.failed = position;
      }
      this.loading = null;
      cx.notify();
    });
  }

  // A refresh can delete a result outside the visible list. Recheck its
  // original anchor without replacing the editor or its scroll position.
  /** @param {Context} cx */
  verify(cx) {
    const row = this.row, position = { at: row.at ?? 0 };
    const token = this.check = Symbol();
    if (this.copying) {
      this.resetCopy();
      this.copyStatus = "Copy cancelled while refreshing saved history.";
    }
    cx.spawn(async (cx) => {
      try {
        const data = await read(row, position);
        if (this.check !== token || this.row !== row) return;
        const { stale } = verifiedPage(data, row, position, undefined);
        if (this.loading) this.loading.stale = stale;
        if (this.page) this.page.stale = stale;
        if (this.origin) this.origin.stale = stale;
      } catch {
        if (this.check !== token || this.row !== row) return;
        this.resetCopy();
        this.loading = null;
        this.failed = position;
      }
      this.check = null;
      cx.notify();
    });
  }

  resetCopy() {
    // Release the accumulated text even if a cancelled request is still in flight.
    if (this.copying) this.copying.text = "";
    this.copying = null;
    this.copyStatus = "";
  }

  /** @param {Selection} target @param {number} total @param {{text: string}} copy */
  async readCopy(target, total, copy) {
    /** @type {Message} */
    let previous;
    /** @type {Cursor} */
    let cursor;
    do {
      if (this.copying !== copy) return;
      const position = { at: target.at, cursor, copy: true };
      const data = await read(target, position);
      if (this.copying !== copy) return;
      const { message, next } = verifiedPage(data, target, position, previous);
      if (message.total !== total || !!next !== (message.end < total)
        || (data.more !== undefined && data.more !== !!next)) throw new InvalidRead("Invalid prompt length.");
      copy.text += message.text;
      previous = message;
      cursor = next;
    } while (cursor);
  }

  /** @param {Context} cx @param {Page} page */
  copyPrompt(cx, page) {
    if (this.page !== page || this.pending || this.failed || this.labels || page.message.role !== "user") return;
    if (this.copying) {
      this.resetCopy();
      this.copyStatus = "Copy cancelled.";
      return;
    }
    const { at, turn, anchor, total } = page.message;
    if (total > COPY_MIB * 1024 * 1024) {
      this.copyStatus = `The copy limit is ${COPY_MIB} MiB. You can still read all pages.`;
      return;
    }
    // In Sessions the visible turn may differ from the original search hit.
    /** @type {Selection} */
    const target = { ...this.row, at, turn, anchor, role: "user", byte: 0 };
    const copy = this.copying = { text: "" };
    this.copyStatus = "";
    cx.spawn(async (cx) => {
      let writing = false;
      try {
        await this.readCopy(target, total, copy);
        if (this.copying !== copy) return;
        // The last fragment can arrive after another search replaced the session.
        const position = { at };
        const data = await read(target, position);
        if (this.copying !== copy) return;
        const { message } = verifiedPage(data, target, position, undefined);
        if (message.total !== total || this.page !== page || this.row.machine !== target.machine
          || this.row.sourceKey !== target.sourceKey || this.row.sessionRevision !== target.sessionRevision
          || !sameTurn(page.message, target)) {
          throw new InvalidRead("The selected prompt changed.");
        }
        if (!machines().some((m) => (m.name ?? "") === target.machine && m.layout === "ready")) {
          throw new InvalidRead("Machine offline.");
        }
        writing = true;
        cx.write_to_clipboard(copy.text);
        this.copyStatus = "Prompt copied.";
      } catch (error) {
        if (this.copying !== copy) return;
        if (error instanceof RangeError) this.copyStatus = "Not enough memory to copy. You can still read all pages.";
        else if (writing) this.copyStatus = "Could not write to the clipboard.";
        else {
          this.failed = { at };
          this.copyStatus = error instanceof InvalidRead ? error.message : "Could not verify the complete prompt.";
        }
      } finally {
        if (this.copying === copy) {
          this.copying = null;
          copy.text = "";
          cx.notify();
        }
      }
    });
  }

  /** @param {Context} cx */
  submit(cx) {
    if (!this.page?.message || this.prompt || this.labels || this.failed || this.pending) return;
    const value = this.jump.value().trim(), number = Number(value);
    this.invalid = !/^\d+$/.test(value) || number < 1 || number > this.page.messageCount;
    if (this.invalid) return;
    this.jump.set_value("");
    if (number !== this.page.message.at + 1) this.load(cx, { at: number - 1 });
  }

  /** @param {UI} ui @param {number} width */
  navigation(ui, width) {
    const page = this.page, at = page.message.at, total = page.messageCount;
    /** @param {number} index */
    const go = (index) => /** @param {Context} cx */ (cx) => {
      if (this.page === page && !this.prompt && index >= 0 && index < total) this.load(cx, { at: index });
    };
    const step = h_flex().gap(6).items_center().flex_none().flex_wrap()
      .child(ui.button("previous", "Previous", go(at - 1), { disabled: !at }))
      .child(div().font_medium().child(`Message ${at + 1} of ${total}`))
      .child(ui.button("next", "Next", go(at + 1), { disabled: at + 1 >= total }));
    const label = `Jump to message 1–${total}`;
    const jump = h_flex().items_center().gap(6).flex_none().flex_wrap().child(`Jump to 1–${total}`)
      .child(ui.bind("jump", div().rounded(6).px(6).w(66).h(29).bg(ui.t.background)
        .child(Input.new(this.jump).size_full().accessibility_label(label)), (cx) => this.submit(cx), { input: this.jump, tooltip: label }))
      .child(ui.button("go", "Go", (cx) => this.submit(cx), { tooltip: label }));
    return (width < 540 ? v_flex() : h_flex().items_center().justify_between()).flex_none().gap(6).child(step).child(jump);
  }

  /** @param {UI} ui */
  heading(ui) {
    const { row, page } = this;
    const name = row.name || row.id;
    const fields = [row.machine || "This Mac", row.tool, row.profile !== row.tool && row.profile, row.cwd].filter(Boolean);
    const source = fields.join(" · ");
    const title = h_flex().flex_none().items_center().gap(6)
      .child(div().flex_1().min_w(0).truncate().text_size(14).font_semibold().tooltip(name).child(name));
    title.child(ui.button("detail-labels", this.labels ? "Hide details" : "Details", (cx) => {
      if (this.page !== page || this.pending) return;
      this.resetCopy();
      if (this.labels) this.back(cx, ui);
      else this.labels = readerState([name, ...fields, row.id].join("\n"));
    }));
    return v_flex().flex_none().gap(4).child(title).child(div().truncate().text_color(ui.t.muted).tooltip(source).child(source));
  }

  /** @param {UI} ui @param {number} width */
  fragments(ui, width) {
    const page = this.page, m = page.message;
    const range = `Bytes ${m.start + 1}–${m.end} of ${m.total}`;
    /** @param {Cursor} cursor */
    const part = (cursor) => /** @param {Context} cx */ (cx) => {
      if (this.page === page) this.load(cx, { at: m.at, cursor });
    };
    return (width < 400 ? v_flex() : h_flex().items_center()).gap(6).flex_none().child(range)
      .child(h_flex().items_center().gap(6)
        .child(ui.button("earlier", "Earlier", part(page.prev), { disabled: !m.start }))
        .child(ui.button("later", "Later", part(page.next), { disabled: m.end >= m.total })));
  }

  /** @param {UI} ui @param {number} width @param {number} height @param {import("./review.js").Review} [review] */
  render(ui, width, height, review) {
    const { t } = ui, { page, failed } = this;
    const root = v_flex().size_full().min_h(0).min_w(0).gap(height < 380 ? 4 : 6).text_size(12.5);
    if (!this.row) return root;
    if (this.check) return root.child(div().role("status").child("Verifying saved message…"));
    if (failed && this.pending) return root.child(div().role("status").child("Retrying…"));
    if (failed) return root.child(div().role("status").whitespace_normal().text_color(t.blocked)
      .child((this.copyStatus || "Could not verify the saved message.") + " Go back and refresh or retry."))
      .child(h_flex().child(ui.button("detail-retry", "Retry", (cx) => {
        if (failed === this.failed) this.load(cx, failed);
      })));
    if (!page) return root.child(div().role("status").child("Loading message…"));
    root.child(this.heading(ui));
    const { message: m, messageCount: count, promptCount: prompts } = page;
    const limits = [
      !page.ordered && "Order unknown",
      count && prompts === count && "Replies unavailable",
      count && !prompts && "No indexed user prompt · Review unavailable",
      m?.role === "user" && (m.origin === null ? "Origin unknown" : m.origin && m.origin !== this.row.sourceKey && "Inherited prompt"),
    ].filter(Boolean).join(" · ");
    if (page.stale) root.child(div().role("status").flex_none().text_color(t.blocked).child("Stale history"));
    if (limits) root.child(div().role("status").flex_none().whitespace_normal().text_color(t.muted).child(limits));
    if (!count) root.child("Title only · No indexed messages");
    if (this.labels) return root.child(this.body(ui, this.labels, "Session details"));
    if (!m) return root;
    const speaker = m.role === "user" ? "You" : "Assistant";
    const rating = review?.model.rows.find((r) => r.key === this.row.key)?.score;
    const label = Number.isInteger(rating) ? (rating / 10).toFixed(1) + " / 10" : "Unrated";
    const heading = this.prompt ? `Message ${m.at + 1} of ${count} · ${label}` : `${speaker} · ${prompts} indexed prompt${prompts === 1 ? "" : "s"}`;
    const bar = h_flex().flex_none().items_center().flex_wrap().gap(6).child(div().font_medium().text_color(t.accent).child(heading));
    if (this.prompt) {
      bar.child(ui.button("context", "View session", () => {
        if (this.page !== page || !this.prompt || this.pending) return;
        this.resetCopy();
        this.origin = page;
        this.prompt = false;
        ui.focused = "jump";
        this.jump.focus();
      }, { primary: true, tooltip: "View this prompt in the full session" }));
    } else root.child(this.navigation(ui, width));
    const copying = this.copying;
    if (m.role === "user") bar.child(ui.button("copy-prompt", copying ? "Cancel copy" : "Copy prompt", (cx) => {
      if (this.copying === copying) this.copyPrompt(cx, page);
    }, { disabled: this.pending }));
    if (review && !this.row.machine) bar.child(ui.button("review", this.prompt ? "Review prompt…" : "Review session…",
      (cx) => { if (this.page === page) review.open(cx); }, { disabled: !review.eligible, primary: true,
        tooltip: "Check the exact request and destination before sending" }));
    root.child(bar);
    if (this.copyStatus) root.child(div().role("status").flex_none().whitespace_normal().child(this.copyStatus));
    if (this.invalid) root.child(div().role("status").flex_none().text_color(t.blocked).child(`Enter a message number from 1 to ${count}.`));
    if (m.start || m.end < m.total) root.child(this.fragments(ui, width));
    if (this.pending) root.child(div().role("status").child("Loading message…"));
    return root.child(this.body(ui, page.editor, `${speaker} · Message ${m.at + 1} of ${count}`));
  }

  /** @param {UI} ui @param {EditorState} state @param {string} label */
  body(ui, state, label) {
    const box = div().relative().flex_1().min_w(0).min_h(0).rounded(6).p(6)
      .child(Editor.new(state).size_full().accessibility_label(label));
    return ui.bind("reader", box, () => state.focus(), { input: state });
  }
}

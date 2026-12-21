import { div, svg } from "gpui-kit";
import { Button, Input, InputState, ScrollHandle, Textarea, TextareaState, h_flex, v_flex } from "gpui-base";
import { notify } from "herdr";

/** @import { Color, Context, Element } from "gpui-kit" */
/** @import { ScopeMenu } from "./scope.js" */
/** @typedef {{ id: string, title: string, body: string, folded: boolean, color: number, copy?: boolean }} Sticky */
/** @typedef {"edit" | "fold" | "delete"} Change */
/** @typedef {{ change: Change, written: boolean, error: string }} Pending */

/** @type {Color[][]} */
const colors = [
  ["#38352C", "#F5E5A8"], ["#2A3933", "#C6E7D5"],
  ["#353240", "#DCD2F6"], ["#3C3030", "#F4BBA8"],
];
export const stickyIcon = () => svg("mods/repo-notes/sticky-note.svg").size(14).flex_none();
const newId = () => Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
/** @param {string} path */
const key = (path) => `stickies:${path}`;

/** @param {string} path @returns {Sticky[]} */
function read(path) {
  const items = JSON.parse(localStorage.getItem(key(path)) ?? "[]");
  const ids = new Set();
  if (!Array.isArray(items)) throw Error("Invalid sticky list");
  for (const item of items) {
    if (!item || typeof item.id !== "string" || !item.id || ids.has(item.id) ||
      typeof item.title !== "string" || typeof item.body !== "string" || typeof item.folded !== "boolean" ||
      !Number.isInteger(item.color) || !colors[item.color] || ("copy" in item && typeof item.copy !== "boolean")) {
      throw Error("Invalid sticky data");
    }
    ids.add(item.id);
  }
  return items;
}

/** @param {Sticky} a @param {Sticky} b */
const sameText = (a, b) => a.title === b.title && a.body === b.body;

// Merge only this card into the latest list, in one synchronous storage turn.
// A stale text edit becomes a new card. A stale fold or delete has no text
// to recover and must never bring a removed item back.
/** @param {Card} card @param {Change} change */
function write(card, change) {
  const { path, base } = card;
  const items = read(path);
  let next = card.item;
  const index = items.findIndex((item) => item.id === next.id);
  const current = items[index];
  if (change === "delete") {
    if (!current) return items;
    if (!base || !sameText(current, base)) {
      notify({ level: "warning", title: "Sticky kept", body: "Another window changed this sticky. Review it before deleting." });
      return items;
    }
    items.splice(index, 1);
  } else if (change === "fold") {
    if (!current) return items;
    items[index] = { ...current, folded: next.folded };
  } else if (!base || !current || (!sameText(current, base) && !sameText(current, next))) {
    if (base || current) next = { ...next, id: newId(), copy: true };
    items.unshift(next);
  } else {
    // Preserve the latest fold unless this draft also changed it locally.
    if (next.folded === base.folded) next = { ...next, folded: current.folded };
    items[index] = next;
  }
  localStorage.setItem(key(path), JSON.stringify(items));
  if (change !== "delete") card.accept(next);
  return items;
}

class Card {
  /** @param {Stickies} stack @param {string} path @param {Sticky} item @param {boolean} saved */
  constructor(stack, path, item, saved) {
    this.stack = stack;
    this.path = path;
    this.item = item;
    this.base = saved ? item : null;
    this.recovered = false;
    this.createInputs();
  }

  createInputs() {
    const { item } = this;
    this.title = InputState.new({ value: item.title, placeholder: "Untitled" });
    this.body = TextareaState.new({ value: item.body, placeholder: "Write a sticky…" });
    this.body.set_auto_grow(2, 6);
    this.title.on("submit", () => { if (this.editable() && !this.item.folded) this.body.focus(); });
    for (const input of [this.title, this.body]) {
      input.on("change", (_e, cx) => {
        if (input !== this.title && input !== this.body) return;
        if (!this.editable() || (input === this.body && this.item.folded)) {
          // A delayed native change already changed the hidden input's buffer.
          const saved = input === this.title ? this.item.title : this.item.body;
          if (this.current() && input.value() !== saved) input.set_value(saved);
          return;
        }
        this.item = { ...this.item, title: this.title.value(), body: this.body.value() };
        this.recovered = false;
        this.stack.save(this, "edit", cx);
      });
    }
  }

  current() {
    return this.stack.path === this.path && this.stack.cards.includes(this);
  }

  editable() {
    return this.current() && this.stack.confirm !== this && this.stack.pending.get(this)?.change !== "delete";
  }

  /** @param {Sticky} item */
  accept(item) {
    if (item.folded && !this.item.folded) this.body.blur();
    this.base = this.item = item;
  }

  blur() {
    this.title.blur();
    this.body.blur();
  }

  release() {
    this.title.release();
    this.body.release();
  }
}

/** @param {string} id @param {string} label */
function button(id, label) {
  return Button.new(id).tooltip(label).accessibility_label(label).h(24).flex_none().flex().items_center().justify_center()
    .rounded(5).cursor_pointer().text_color("#C3C3C6")
    .hover((el) => el.bg("#FFFFFF18")).focus((el) => el.bg("#FFFFFF30"))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation());
}

export class Stickies {
  path = "";
  error = "";
  scroll = ScrollHandle.new();
  /** @type {Card[]} */
  cards = [];
  /** @type {Map<Card, Pending>} */
  pending = new Map();
  /** @type {Card | null} */
  confirm = null;

  dismiss() {
    this.confirm = null;
    this.path = "";
    this.error = "";
    for (const card of this.cards) card.blur();
  }

  /** @param {string} path */
  open(path) {
    this.dismiss();
    try {
      const items = read(path);
      if (this.cards[0]?.path !== path) this.scroll.scroll_to_item(0);
      this.path = path;
      this.sync(items);
      // A late native edit can change a hidden buffer even when its callback
      // was ignored. Keep the pending save on the card and reset only its inputs.
      for (const card of this.cards) {
        if (card.title.value() === card.item.title && card.body.value() === card.item.body) continue;
        card.release();
        card.createInputs();
      }
    } catch (e) {
      this.path = "";
      this.error = String(e);
    }
  }

  // Keep each editor's undo history while its text is current. Pending cards
  // belong to their original checkout, including additions that never landed.
  /** @param {Sticky[]} items */
  sync(items) {
    const drafts = [...this.pending.keys()].filter((card) => card.path === this.path);
    const existing = new Map([...this.cards, ...drafts].filter((card) => card.path === this.path).map((card) => [card.item.id, card]));
    const cards = items.map((item) => {
      const card = existing.get(item.id);
      if (!card) return new Card(this, this.path, item, true);
      if (this.pending.has(card)) return card;
      if (!sameText(card.item, item)) return new Card(this, this.path, item, true);
      card.accept(item);
      return card;
    });
    const retained = new Set(cards);
    for (const card of drafts) if (!retained.has(card)) cards.unshift(card);
    for (const card of this.cards) {
      if (!retained.has(card) && !this.pending.has(card)) card.release();
    }
    if (this.confirm && !cards.includes(this.confirm)) this.confirm = null;
    this.cards = cards;
  }

  /** @param {Card} card @param {Change} change @param {Context} cx */
  save(card, change, cx) {
    if (!card.current()) return;
    this.confirm = null;
    const draft = { change, written: false, error: "" };
    this.pending.set(card, draft);
    try {
      const items = write(card, change);
      draft.written = true;
      const current = items.find((item) => item.id === card.item.id);
      if ((change === "delete" && current) || (change === "fold" && !current)) {
        this.pending.delete(card);
        this.sync(items);
        cx.notify();
        return;
      }
      if (change === "fold" && current && !sameText(current, card.item)) {
        // The other window changed the text under this fold. Start its own
        // undo history and keep any flush error on the replacement card.
        this.pending.delete(card);
        card = new Card(this, this.path, current, true);
        this.pending.set(card, draft);
      }
      this.sync(items);
      this.flush(card, draft, cx);
    } catch (e) {
      draft.error = String(e);
      cx.notify();
    }
  }

  // Once setItem succeeds, another window can edit or delete that version.
  // Retry only the flush and show the latest list when it succeeds.
  /** @param {Card} card @param {Pending} draft @param {Context} cx */
  flush(card, draft, cx) {
    draft.error = "";
    cx.spawn(async (cx) => {
      try {
        await localStorage.flush();
        if (this.pending.get(card) !== draft) return;
        const latest = card.recovered && card.path === this.path ? read(card.path) : null;
        this.pending.delete(card);
        if (latest) this.sync(latest);
        else if (draft.change === "delete" || !this.cards.includes(card)) {
          this.cards = this.cards.filter((entry) => entry !== card);
          card.release();
        }
      } catch (e) {
        draft.error = String(e);
      }
      cx.notify();
    });
    cx.notify();
  }

  retryPending() {
    const failures = [];
    for (const [card, { change, written }] of this.pending) {
      if (written) continue;
      try {
        write(card, change);
      } catch (e) {
        failures.push(`${card.path}: ${e}`);
      }
    }
    return failures;
  }

  /** @param {Context} cx */
  add(cx) {
    const item = { id: newId(), title: "", body: "", folded: false, color: this.cards.length % colors.length };
    const card = new Card(this, this.path, item, false);
    this.cards.unshift(card);
    this.save(card, "edit", cx);
    this.scroll.scroll_to_item(0);
    card.title.focus();
  }

  /** @param {Card} card */
  row(card) {
    const { id, title, folded, color, copy } = card.item;
    const name = title.trim() || "Untitled";
    const [surface, stripe] = colors[color];
    const draft = this.pending.get(card);
    const row = v_flex().id(`sticky-${id}`).flex_none().rounded(5).bg(surface).border_l(3).border_color(stripe)
      .pl(5).pr(5).py(4).gap(2).text_color("#F1F1F2");
    if (this.confirm === card) {
      return row.p(8).child(div().truncate().tooltip(name).child(`Delete “${name}”?`))
        .child(h_flex().justify_end().gap(6)
          .child(button(`cancel-${id}`, "Cancel").px(8).on_click((_e, cx) => { if (this.confirm === card) { this.confirm = null; cx.notify(); } }).child("Cancel"))
          .child(button(`delete-${id}`, `Delete ${name}`).px(8).text_color("#F9BEAA")
            .on_click((_e, cx) => { if (this.confirm === card) this.save(card, "delete", cx); }).child("Delete")));
    }
    if (draft?.change === "delete") {
      row.child(div().truncate().child(name));
    } else {
      row.child(h_flex().h(28).items_center()
        .child(button(`fold-${id}`, `${folded ? "Expand" : "Collapse"} ${name}`).w(19)
          .on_click((_e, cx) => {
            if (!card.editable()) return;
            card.blur();
            card.item = { ...card.item, folded: !folded };
            const pending = this.pending.get(card);
            this.save(card, pending?.change === "edit" && !pending.written ? "edit" : "fold", cx);
          })
          .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(13)))
        .child(Input.new(card.title).accessibility_label("Sticky title").flex_1().min_w(0).h(26).text_size(13).font_medium().text_color("#F1F1F2"))
        .when(Boolean(copy), (el) => el.child(div().text_size(11).text_color(stripe).child("Copy")))
        .child(button(`remove-${id}`, `Delete ${name}…`).w(24)
          .on_click((_e, cx) => { if (card.editable()) { card.blur(); this.confirm = card; cx.notify(); } })
          .child(svg("mods/repo-spaces/icons/ellipsis.svg").size(14))));
      if (!folded) row.pb(12).child(div().pl(19).pr(8)
        .child(Textarea.new(card.body).accessibility_label(`Text for ${name}`).w_full().text_size(12.8).line_height("20px").text_color("#DCE4E0")));
    }
    if (draft?.error) {
      row.child(h_flex().h(28).pl(19).pr(4).gap(5).items_center().text_size(12)
        .child(div().flex_1().text_color("#F9BEAA").child("Not saved"))
        .child(button(`retry-${id}`, `Retry saving sticky\n${draft.error}`).px(9).h(25).bg("#FFFFFF18").text_color("#F5F1F0")
          .on_click((_e, cx) => {
            if (!card.current() || this.pending.get(card) !== draft || !draft.error) return;
            card.recovered = true;
            if (draft.written) this.flush(card, draft, cx);
            else this.save(card, draft.change, cx);
          }).child("Retry")));
    } else if (!draft && card.recovered) {
      row.child(h_flex().pl(19).gap(5).items_center().h(21).text_size(12)
        .child(svg("mods/workspace-chrome/check.svg").size(13)).child("Saved"));
    }
    return row;
  }

  /** @param {Element} panel @param {Record<string, Color>} t @param {{width: number, height: number}} size @param {ScopeMenu} menu */
  render(panel, t, { width, height }, menu) {
    const header = 32, gap = 4;
    const { selected, options } = menu;
    /** @param {unknown} _e @param {Context} cx */
    const add = (_e, cx) => {
      if (this.path === selected.key && menu.options === options && menu.selected === selected) this.add(cx);
    };
    const title = `New sticky in ${selected.label}`;
    panel.gap(gap).child(h_flex().h(header).flex_none().pl(7).pr(2).gap(6).items_center()
      .when(width >= 155, (el) => el.child(stickyIcon().text_color(t.muted)))
      .when(width >= 215, (el) => el.child(div().flex_none().font_semibold().child("Stickies")))
      .child(h_flex().flex_1().min_w(0).child(menu.render(t, () => this.open(menu.selected.key))))
      .when(!this.error, (el) => el.child(button("add-sticky", title).w(25).text_color(t.foreground).on_click(add)
        .child(svg("mods/workspace-chrome/plus.svg").size(16)))));
    if (this.error) return panel.child(v_flex().p(8).gap(4).text_color(t.muted)
      .child(div().truncate().tooltip(this.error).child(this.error))
      .child(button("retry-load", "Retry opening stickies").on_click((_e, cx) => {
        if (this.error && menu.options === options && menu.selected === selected) {
          this.open(selected.key);
          cx.notify();
        }
      }).child("Retry")));
    const visible = this.cards.filter((card) => {
      const draft = this.pending.get(card);
      return draft?.change !== "delete" || draft.error;
    });
    if (!visible.length) return panel.child(v_flex().p(11).gap(8).items_center().rounded(5).bg(t.background)
      .child(div().truncate().text_color(t.muted).child(`No ${selected.label} stickies yet`))
      .child(button("new-sticky", title).px(10).h(26).gap(6).bg("#35373A").text_color(t.foreground).text_size(12).font_medium()
        .on_click(add).child(svg("mods/workspace-chrome/plus.svg").size(13).text_color(t.accent)).child("New sticky")));
    return panel.child(v_flex().id("sticky-list").min_h(0).max_h(height - header - gap).overflow_y_scroll().gap(gap).track_scroll(this.scroll)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .children(visible.map((card) => this.row(card))));
  }
}

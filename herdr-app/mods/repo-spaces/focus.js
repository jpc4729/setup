// Keyboard focus for a list's rows: each row is a tab stop in list order, with
// an accent ring while it has the keyboard after Tab or an arrow moved it there,
// and Enter does what a click does. A row can also have a menu, which the
// context-menu key and Shift-F10 open, and fold, with ← and →. Pane navigation
// (pane.go) gives the keyboard to the row the list names, else the first, and
// so does an overlay of this copy that closes, if a row had the keyboard when
// it opened. A click leaves it on its pane.
import { checking, focused, run } from "herdr";
import { div } from "gpui-kit";
import { Popup } from "gpui-base";

/** @import { Color, Context, Element, FocusHandle, KeyEvent } from "gpui-kit" */
/** @typedef {(cx: Context) => void} RowAction */
/** @typedef {{activate: RowAction, menu?: RowAction, fold?: (folded: boolean, cx: Context) => void}} RowKeys */

// A row's focus ring is a 1 px border, clear until the row has the keyboard.
// Each row takes it off its padding, so its lanes stay where they were.
export const RING = 1;
const NO_RING = "#00000000";
// The keys that move the keyboard between rows: a focused row shows its ring
// only after one of them, not after a click.
const MOVE_KEYS = new Set(["tab", "shift-tab", "up", "down", "left", "right"]);
// The context-menu key and Shift-F10 open a focused row's menu, as a right-click does.
const MENU_KEYS = new Set(["menu", "shift-f10"]);
// On a focused row that folds, ← folds it and → unfolds it, as in a tree.
const FOLD_KEYS = new Map([["left", true], ["right", false]]);

// Gives the keyboard to the pane that herdr says has the focus, else to its
// layout terminal block.
export function giveKeyboardBack() {
  const pane = focused();
  if (pane?.pane) run("pane.focus", { pane: pane.pane });
  else if (pane?.terminal) run("pane.focus", { terminal: pane.terminal });
}

export class RowFocus {
  // `menuFocus` is the focus handle of the rows' menu, for a list whose rows have one.
  /** @param {FocusHandle | null} menuFocus */
  constructor(menuFocus = null) {
    /** @type {Map<string, FocusHandle>} */
    this.handles = new Map(); // each drawn row's id to its focus handle
    /** @type {Set<string>} */
    this.drawn = new Set(); // the ids of the rows this render drew
    /** @type {string[]} */
    this.listed = []; // the ids of the rows the last render drew, in list order
    this.keyboard = false; // whether the keyboard moved last, not the pointer: only then a focused row shows its ring
    // Whether a row had the keyboard when this copy last opened an overlay,
    // until the next "focus", key or row press, null after: an open overlay
    // keeps keys and presses from the list, so one that reaches it shows the
    // overlay closed, also when its close sent no "focus".
    /** @type {boolean | null} */
    this.overlayKeys = null;
    this.menuFocus = menuFocus;
    /** @type {boolean | null} */
    this.menuKeys = null; // whether a row had the keyboard when the open menu opened, null with none open
    /** @type {Set<string> | null} */
    this.pending = null;
    /** @type {string | null} */
    this.detail = null;
    this.watching = false;
  }

  // A Tab or pane change can move focus without rerendering this mod.
  // Watch only while a tip is up and repaint only when focus moves.
  /** @param {Context} cx */
  watchDetail(cx) {
    if (this.watching || !this.detail) return;
    this.watching = true;
    cx.timer.after(80, (cx) => {
      this.watching = false;
      if (!this.detail) return;
      if (this.handles.get(this.detail)?.is_focused()) this.watchDetail(cx);
      else { this.detail = null; cx.notify(); }
    });
  }

  // The focus handle of the row `id`, or null on the frame that first draws
  // it: cx.focus_handle() throws in render, so sync makes it after.
  /** @param {string} id */
  handle(id) {
    this.drawn.add(id);
    return this.handles.get(id) ?? null;
  }

  // After a render, outside it: frees the handles of the rows it no longer
  // drew and makes those of the rows it drew without one, then draws again.
  /** @param {Context} cx */
  sync(cx) {
    const drawn = this.drawn;
    this.drawn = new Set();
    this.listed = [...drawn];
    if (this.detail && (!this.keyboard || !drawn.has(this.detail))) this.detail = null;
    if (checking()) return;
    this.watchDetail(cx);
    // Several renders can finish before the timer runs. Only the last one
    // decides which handles to release, including the one with the keyboard.
    if (this.pending) {
      this.pending = drawn;
      return;
    }
    if (drawn.size === this.handles.size && this.listed.every(id => this.handles.has(id))) return;
    this.pending = drawn;
    cx.timer.after(0, (cx) => {
      const latest = this.pending;
      this.pending = null;
      let changed = false;
      for (const [id, handle] of this.handles) {
        if (latest.has(id)) continue;
        handle.release();
        this.handles.delete(id);
        changed = true;
      }
      for (const id of latest) {
        if (this.handles.has(id)) continue;
        this.handles.set(id, cx.focus_handle());
        changed = true;
      }
      if (changed) cx.notify();
    });
  }

  // Before this copy opens a popup or dialog, which sends "focus" when it closes.
  overlayOpening() {
    this.overlayKeys = this.hasKeyboard();
  }

  // The "focus" command: pane navigation (pane.go) gave the list the
  // keyboard, or an overlay over it closed. After an overlay that this copy
  // opened while the keyboard was elsewhere, it stays where that overlay left it.
  /** @param {string | null} first @param {FocusHandle} [empty] */
  focusCommand(first, empty) {
    const hadKeys = this.overlayKeys;
    this.overlayKeys = null;
    if (hadKeys === false) return;
    if (empty && !this.listed.length) return empty.focus();
    this.enter(first);
  }

  // Whether a row, or a menu that opened while one had it, has the keyboard.
  hasKeyboard() {
    return [...this.handles.values()].some((handle) => handle.is_focused()) || Boolean(this.menuKeys && this.menuFocus.is_focused());
  }

  // Before the list opens a row's menu, which takes the keyboard.
  menuOpening() {
    this.menuKeys = this.hasKeyboard();
    this.menuFocus.focus();
  }

  // After the menu of the row `id` closed: `refocus` gives the keyboard back,
  // to the row when a row had it as the menu opened, else to the focused
  // pane, as after a click.
  /** @param {string} id @param {boolean} refocus */
  menuClosed(id, refocus) {
    const hadKeys = this.menuKeys;
    this.menuKeys = null;
    if (refocus && hadKeys) this.handles.get(id)?.focus();
    else if (refocus) giveKeyboardBack();
  }

  // Pane navigation (pane.go) gave the list the keyboard: the row `first`
  // takes it, else the first row, with its ring.
  /** @param {string | null} first */
  enter(first) {
    const handle = [first, ...this.listed].map((id) => id != null && this.handles.get(id)).find(Boolean);
    if (!handle) return;
    this.keyboard = true;
    handle.focus();
  }

  // A key that moves the keyboard between rows shows the focused row's ring.
  /** @param {KeyEvent} e @param {Context} cx */
  keyMoved(e, cx) {
    this.overlayKeys = null;
    if (!MOVE_KEYS.has(e.keystroke)) return;
    this.keyboard = true;
    cx.notify();
  }

  // A press of the pointer in the list hides the ring.
  /** @param {Context} cx */
  pointerUsed(cx) {
    if (!this.keyboard) return;
    this.keyboard = false;
    cx.notify();
  }

  // A press of the pointer on the row `id` hides the ring. GPUI gives a
  // tracked row the keyboard on a press of any button, and no mod API stops
  // that, so once the press is over a row that kept it gives it back to the
  // focused pane: typing and ⌘V still reach the terminal, or to the menu that
  // the press opened. A click that shows another pane has moved the keyboard
  // there by then.
  /** @param {string} id @param {Context} cx */
  pointerPressed(id, cx) {
    this.overlayKeys = null;
    this.pointerUsed(cx);
    cx.timer.after(0, () => {
      if (!this.handles.get(id)?.is_focused()) return;
      if (this.menuKeys !== null) this.menuFocus.focus();
      else giveKeyboardBack();
    });
  }

  // Makes the row `id` a tab stop in list order, with an accent ring while it
  // has the keyboard after a key moved it there, which a press leaves where
  // it was (see pointerPressed): Enter runs `activate(cx)`, as a click does,
  // the context-menu key or Shift-F10 runs `menu(cx)`, if any, as a
  // right-click does, and ← and → run `fold(folded, cx)`, if any, with true
  // and false. A key that reaches the row from inside it, such as from its
  // "…" or its open menu, is theirs.
  /**
   * @param {Element} row
   * @param {string} id
   * @param {RowKeys} actions
   * @param {Record<string, Color>} t
   * @param {string} [tip]
   */
  focusable(row, id, actions, t, tip) {
    const handle = this.handle(id);
    // Herdr's tooltip is pointer-only. Anchor the same text beside the row
    // without moving focus, taking a tab stop or changing the row's width.
    if (tip && this.keyboard && handle?.is_focused()) {
      this.detail = id;
      const detail = div().role("tooltip").max_w(380).p(9).rounded(7).bg(t.popover).border_1().border_color(t.border)
        .text_size(12).line_height("18px").whitespace_normal().text_color(t.foreground).child(tip);
      row = row.relative().child(div().absolute().right(0).bottom(0)
        .child(Popup.new(`details-${id}`, div().size(1)).anchor("top_left").content(detail)));
    }
    return this.tabStop(row, handle, actions)
      .border_1().border_color(NO_RING).focus((s) => s.border_color(this.keyboard ? t.accent : NO_RING))
      .on_mouse_down("left", (_e, cx) => this.pointerPressed(id, cx))
      .on_mouse_down("right", (_e, cx) => this.pointerPressed(id, cx));
  }

  // Preserve native traversal and immediate keyboard activation even if the
  // scroll area has not repainted the newly focused row yet.
  /** @param {Element} row @param {FocusHandle} handle @param {RowKeys} actions */
  tabStop(row, handle, { activate, menu, fold }) {
    return row.when(Boolean(handle), (el) => el.track_focus(handle)).tab_index(0)
      .on_key_down((e, cx) => {
        if (!handle?.is_focused()) return;
        // An arrow goes on to the list too, which shows the ring after it.
        if (fold && FOLD_KEYS.has(e.keystroke)) return fold(FOLD_KEYS.get(e.keystroke), cx);
        if (e.keystroke === "enter" && !e.is_held) activate(cx);
        else if (menu && MENU_KEYS.has(e.keystroke)) menu(cx);
        else return;
        cx.stop_propagation();
      });
  }
}

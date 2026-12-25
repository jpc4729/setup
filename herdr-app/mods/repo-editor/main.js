// Edits one file in its own tab. The text on disk that the edits are based on
// goes with each save, so a save cannot replace text the person has not seen.
// Unsaved edits are also a draft in localStorage, which outlives the tab.
import { View, div } from "gpui-kit";
import { Button, Editor, EditorState, h_flex, v_flex } from "gpui-base";
import { checking, exec, nextCommand, notify, panes, props, readTextFile, run, setShared, settings, shared, spaces, theme, window as appWindow, writeTextFile } from "herdr";
import { readDraft, removeDraft, writeDraft } from "./draft.js";
import { DIRTY, EDITOR, baseName, errorMessage, fileKey, isKey, keyPlace } from "./open.js";
import { indentOf, syntaxOf } from "./syntax.js";

/** @import { AsyncContext, Color, Context } from "gpui-kit" */
/** @import { Draft } from "./draft.js" */
/** @typedef {{ id: string, text: string, tip: string, click: (cx: AsyncContext) => Promise<void> }} Action */
/** @typedef {{ text: string, alert?: boolean, actions?: Action[] }} Notice */

// Quitting Herdr ends the app before close() can store text, so keep this short.
const DRAFT_DELAY = 100;
const POLL = 2000;
const REMOTE_POLL = 15_000; // each poll sends the whole file
const PANE_POLL = 500;

/** Whether `at` is inside a CRLF or a surrogate pair. @param {string} text @param {number} at */
const splitsPair = (text, at) => /^(\r\n|[\uD800-\uDBFF][\uDC00-\uDFFF])$/.test(text.slice(at - 1, at + 1));

/** The range of `old` that differs from `text`, and what `text` has there. @param {string} old @param {string} text @returns {[number, number, string]} */
function difference(old, text) {
  const shorter = Math.min(old.length, text.length);
  let start = 0, end = 0;
  while (start < shorter && old[start] === text[start]) start++;
  while (end < shorter - start && old.at(-1 - end) === text.at(-1 - end)) end++;
  if (splitsPair(old, start)) start--;
  if (splitsPair(old, old.length - end)) end--;
  return [start, old.length - end, text.slice(start, text.length - end)];
}

/** @param {string | null} text */
const isCrlf = (text) => Boolean(text?.includes("\r\n")) && !/(^|[^\r])\n/.test(text);

export default class FileEditor extends View {
  path = "";
  /** @type {string | null} */
  on = null;
  key = "";
  /** @type {EditorState | null} */
  editor = null;
  /** @type {{ title: string, detail: string }} */
  message = { title: "", detail: "" };
  // The disk text that the editor's text is based on.
  disk = "";
  dirty = false;
  gone = false; // the file was deleted while its text is still here
  conflict = false; // the disk has newer text than `disk`
  locked = false; // the file with unsaved edits is read-only
  restored = false;
  saveError = "";
  readError = "";
  draftError = "";
  /** @type {Draft | null} */
  stored = null;
  draftWaits = false;
  busy = false; // a save or a reload runs
  reading = false;
  turn = 0; // counts saves and reloads: an older read says nothing about the disk
  closed = false;
  crlf = false; // each line of the disk's text ends in CRLF
  /** @type {string | null} */
  saving = null; // the text that a save is writing
  focused = false; // this pane has the keyboard
  watched = false; // this pane is shown in an active window
  view = "";

  /** @param {unknown} _props @param {AsyncContext} cx */
  init(_props, cx) {
    /** @type {{ path?: string, on?: string | null } | null} */
    const p = props();
    if (checking()) {
      // Let the check draw the native editor and the buttons.
      this.edit("");
      this.dirty = this.conflict = this.restored = true;
      return;
    }
    if (!p?.path) {
      this.message = { title: "No file", detail: "Open a file from the Files panel." };
      return;
    }
    this.path = p.path;
    this.on = p.on ?? null;
    this.key = fileKey(this.path, this.on);
    cx.spawn((cx) => this.refresh(cx));
    cx.timer.every(this.on ? REMOTE_POLL : POLL, (cx) => {
      if (this.shownPane() && appWindow()?.active) cx.spawn((cx) => this.refresh(cx));
    });
    cx.timer.every(PANE_POLL, (cx) => {
      // In an inactive window, poll until this pane is neither watched nor
      // focused: then its return reads the disk and takes the keyboard.
      if (!appWindow()?.active && !this.watched && !this.focused) return;
      this.keepName();
      this.followPane(cx);
    });
    cx.spawn(async () => {
      for (;;) {
        if (await nextCommand() === "focus") this.editor?.focus();
      }
    });
  }

  // This file's pane in the shown tab. A new pane gets its name a moment
  // after this copy starts.
  shownPane(unnamed = false) {
    const tab = spaces().find((s) => s.active)?.tabs.find((t) => t.active);
    return tab && panes().find((p) => p.tab === tab.id && p.mod === EDITOR && (p.name === this.key || (unnamed && !p.name)));
  }

  // The pane's name says which file it shows, so undo a rename: else the file
  // could open twice. The tab can have any name. Herdr does not tell a mod its
  // pane, but only this one can lack a file's name when this file has no pane.
  keepName() {
    if (this.closed) return;
    const editors = panes().filter((p) => p.mod === EDITOR), renamed = editors.filter((p) => !isKey(p.name));
    if (renamed.length !== 1 || editors.some((p) => p.name === this.key)) return;
    run("pane.rename", { pane: renamed[0].pane, name: this.key });
  }

  // Herdr does not always give the keyboard back to the text of a tab that
  // shows again, so take it when this pane becomes the focused one. Read the
  // disk too: an edit of older text would be a conflict.
  /** @param {Context} cx */
  followPane(cx) {
    if (!this.editor) return;
    const pane = this.shownPane(true), focused = Boolean(pane?.focused), watched = Boolean(pane && appWindow()?.active);
    if (focused && !this.focused) cx.spawn(async () => this.editor?.focus());
    if (watched && !this.watched) cx.spawn((cx) => this.refresh(cx));
    Object.assign(this, { focused, watched });
  }

  // The editor puts a plain line break in a CRLF file.
  value() {
    const value = this.editor.value();
    return this.crlf ? value.replace(/\r?\n/g, "\r\n") : value;
  }

  async read() {
    const text = await readTextFile(this.path, { on: this.on });
    if (text?.includes("\0")) throw Error("This is not a text file. Open it in another app.");
    return text;
  }

  /** @param {string} value */
  edit(value) {
    const editor = EditorState.new({
      value, readonly: Boolean(this.on), soft_wrap: false, ...indentOf(value),
      ...syntaxOf(baseName(this.path), value, Boolean(settings().dark), theme().foreground),
    });
    editor.on("change", (_e, cx) => { if (this.editor === editor) this.update(cx); });
    this.editor = editor;
  }

  // Opens the text just read, with the draft of an earlier edit on top.
  /** @param {string | null} text */
  open(text) {
    this.stored = readDraft();
    if (text === null && !this.stored) {
      this.message = { title: "This file no longer exists", detail: "" };
      this.share(false);
      return;
    }
    const draft = this.stored?.text === text ? null : this.stored;
    this.restored = Boolean(draft);
    this.gone = text === null;
    this.disk = draft?.base ?? text;
    this.conflict = !this.gone && this.disk !== text;
    this.crlf = isCrlf(this.disk);
    this.edit(draft?.text ?? text);
    this.watched = true; // the text is new
  }

  // Compares the text just read with the editor's.
  /** @param {string | null} text */
  compare(text) {
    this.gone = text === null;
    this.conflict = false;
    if (text === null || text === this.disk) return;
    const value = this.value();
    if (value === text) this.disk = text;
    else if (value === this.disk) this.replace(text);
    else this.conflict = true;
  }

  // Only the part that differs changes, as one edit: the view stays, and Cmd+Z
  // brings back what a Reload discards.
  /** @param {string} text */
  replace(text) {
    const old = this.editor.value(), { start, end } = this.editor.selected_range();
    this.disk = text; // first, because replace() reports a change
    this.crlf = isCrlf(text);
    if (this.on) this.editor.set_value(text); // Herdr edits no read-only text
    else if (old !== text) {
      const [from, to, part] = difference(old, text);
      this.editor.set_selected_range({ start: from, end: to });
      this.editor.replace(part);
      // Two changes at once make one range, and the cursor can be between them.
      const moved = (/** @type {number} */ at) => {
        if (at > from && at >= to) return at + text.length - old.length;
        const near = Math.min(at, from + part.length);
        return near > from && splitsPair(text, near) ? near - 1 : near;
      };
      this.editor.set_selected_range({ start: moved(start), end: moved(end) });
    }
  }

  // Reads the disk, to open the file or to find what others changed.
  /** @param {AsyncContext} cx */
  async refresh(cx) {
    if (this.reading || this.busy || this.closed) return;
    this.reading = true;
    const { turn } = this;
    const old = () => this.closed || turn !== this.turn;
    try {
      const text = await this.read();
      if (old()) return;
      if (this.editor) this.compare(text);
      else this.open(text);
      this.readError = "";
    } catch (e) {
      if (old()) return;
      if (this.editor) this.readError = errorMessage(e);
      else this.message = { title: "Cannot open this file", detail: errorMessage(e) };
    } finally {
      this.reading = false;
    }
    this.update(cx);
  }

  /** @param {AsyncContext} cx @param {boolean} [overwrite] */
  async save(cx, overwrite = false) {
    if (!this.editor || this.on || this.busy || (this.conflict && !overwrite)) return;
    if (!overwrite && !this.gone && this.value() === this.disk) return;
    this.busy = true;
    this.turn++;
    this.saveError = "";
    try {
      const expected = overwrite ? await this.read() : this.gone ? null : this.disk;
      if (this.closed) return;
      const text = this.saving = this.value();
      await writeTextFile(this.path, text, expected);
      // The editor can have newer edits by now: update() compares them.
      this.disk = text;
      this.gone = this.conflict = this.restored = false;
      this.readError = "";
    } catch (e) {
      this.saveError = errorMessage(e) || "Save failed";
    } finally {
      this.busy = false;
      this.saving = null;
    }
    // A write also fails because the disk changed: find out and offer a choice.
    if (this.saveError) await this.refresh(cx);
    if (!this.closed) this.update(cx);
  }

  /** @param {AsyncContext} cx */
  async reload(cx) {
    if (!this.editor || this.busy) return;
    this.busy = true;
    this.turn++;
    try {
      const text = await this.read();
      if (this.closed) return;
      this.gone = text === null;
      this.conflict = false;
      if (text !== null) this.replace(text);
      this.readError = this.saveError = "";
    } catch (e) {
      this.readError = errorMessage(e);
    } finally {
      this.busy = false;
    }
    if (!this.closed) this.update(cx);
  }

  /** @param {boolean} dirty */
  share(dirty) {
    const files = /** @type {Record<string, boolean>} */ (shared(DIRTY)) ?? {};
    if (Boolean(files[this.key]) === dirty) return;
    const { [this.key]: _, ...others } = files;
    setShared(DIRTY, dirty ? { ...others, [this.key]: true } : others);
  }

  /** @param {string} text */
  keepDraft(text) {
    const draft = { base: this.disk, text };
    writeDraft(draft, this.stored);
    this.stored = draft;
  }

  /** @param {Context} cx */
  dropDraft(cx) {
    if (!localStorage.length) return; // `stored` is also null after a failed write
    removeDraft();
    this.stored = null;
    // Without a flush, a crash would bring back a draft that was saved. If it
    // fails, that is still the only harm.
    cx.spawn(() => localStorage.flush().catch(() => {}));
  }

  /** @param {AsyncContext} cx */
  async saveDraft(cx) {
    this.draftWaits = false;
    if (this.closed || !this.dirty) return;
    let error = "";
    try {
      this.keepDraft(this.value());
      await localStorage.flush();
    } catch (e) {
      this.stored = null; // the next poll tries again
      error = errorMessage(e) || "Storage failed";
    }
    if (this.closed) return;
    this.draftError = error;
    this.paint(cx);
  }

  // Herdr's write also replaces a file without write permission, so say so
  // before the save.
  /** @param {AsyncContext} cx */
  async checkMode(cx) {
    const { code } = await exec("test", ["-e", this.path, "-a", "!", "-w", this.path]);
    if (this.closed) return;
    this.locked = code === 0 && this.dirty;
    this.paint(cx);
  }

  // Follows each change of the editor's text or of what is known of the disk.
  /** @param {Context} cx */
  update(cx) {
    if (this.editor && !this.on) {
      const value = this.value(), edited = this.dirty;
      this.dirty = value !== this.disk;
      if (this.dirty && !edited) cx.spawn((cx) => this.checkMode(cx));
      this.share(this.dirty);
      if (!this.dirty) {
        this.dropDraft(cx);
        this.restored = this.locked = false;
        this.draftError = "";
        if (!this.gone) this.saveError = "";
      } else if (!this.draftWaits && (this.stored?.text !== value || this.stored.base !== this.disk)) {
        this.draftWaits = true;
        cx.timer.after(DRAFT_DELAY, (cx) => { cx.spawn((cx) => this.saveDraft(cx)); });
      }
    }
    this.paint(cx);
  }

  // The native editor repaints its own text. A redraw of this view redraws
  // the whole window, so ask for one only when something around it changed.
  /** @param {Context} cx */
  paint(cx) {
    const view = JSON.stringify([Boolean(this.editor), this.message, this.dirty, this.gone, this.notices().map((n) => n.text)]);
    if (view === this.view) return;
    this.view = view;
    cx.notify();
  }

  // The tab, the pane or the app closes: 250 ms at most.
  /** @param {AsyncContext} cx */
  async close(cx) {
    const { editor, saving } = this;
    this.closed = true;
    if (!editor) return;
    const text = this.value();
    this.editor = null;
    editor.release();
    if (this.on) return;
    let clean = text === this.disk && saving === null, error = "";
    if (!clean) {
      try {
        this.keepDraft(text);
      } catch (e) {
        error = errorMessage(e) || "Storage failed";
      }
      // A save can be on its way, as after Cmd+S and Cmd+W. Its task may not
      // run again, so ask the disk.
      for (let i = 0; saving !== null && this.disk !== saving && i < 4; i++) {
        await cx.sleep(40);
        if (await this.read().catch(/** @returns {null} */ () => null) === saving) this.disk = saving;
      }
      clean = text === this.disk;
      if (!clean && this.disk === saving) {
        try {
          this.keepDraft(text); // newer edits, now based on the saved text
        } catch {
          // The first draft is still there.
        }
      }
    }
    this.share(!clean);
    if (clean) {
      this.dropDraft(cx);
      return localStorage.flush();
    }
    const name = baseName(this.path);
    if (!error) {
      notify({
        level: "warning", title: `${name} has unsaved edits`, body: `They are kept. Click to open ${keyPlace(this.key)} again.`,
        action: { name: `repo-tabs.reopen-file:${JSON.stringify(this.path)}` },
      });
      try {
        await localStorage.flush();
      } catch (e) {
        error = errorMessage(e) || "Storage failed";
      }
    }
    if (error) notify({ level: "error", title: `Could not keep the unsaved edits of ${name}`, body: error });
  }

  notices() {
    /** @type {Notice[]} */
    const list = [];
    if (!this.editor) return list;
    if (this.on) list.push({ text: `Read-only, because this file is on ${this.on}` });
    if (this.conflict) {
      list.push({ text: "This file changed on disk", alert: true, actions: [
        { id: "reload", text: "Reload", tip: "Discard your edits and load the text on disk", click: (cx) => this.reload(cx) },
        { id: "overwrite", text: "Overwrite", tip: "Replace the text on disk with yours", click: (cx) => this.save(cx, true) },
      ] });
    } else if (this.restored) {
      list.push({ text: "Your unsaved edits are back", actions: this.gone ? [] : [
        { id: "revert", text: "Revert", tip: "Discard your edits and load the text on disk", click: (cx) => this.reload(cx) },
      ] });
    }
    if (this.locked && !this.gone) list.push({ text: "This file is read-only. Save replaces it anyway.", alert: true });
    if (this.gone) list.push({ text: "This file was deleted on disk. Save to create it again.", alert: true });
    if (this.saveError && !this.conflict) list.push({ text: `Not saved: ${this.saveError}`, alert: true });
    if (this.readError) list.push({ text: `Cannot read the file on disk: ${this.readError}`, alert: true });
    if (this.draftError) list.push({ text: `No backup of your unsaved edits: ${this.draftError}`, alert: true });
    return list;
  }

  /** @param {Action} action @param {Record<string, Color>} t @param {boolean} [disabled] */
  button({ id, text, tip, click }, t, disabled = false) {
    return Button.new(id).disabled(disabled).tooltip(tip).accessibility_label(text).flex().flex_none().items_center()
      .h(22).px(9).rounded(5).border_1().border_color(t.border).focus((s) => s.border_color(t.accent))
      .text_color(disabled ? t.dim : t.foreground)
      .when(!disabled, (el) => el.bg(t.raised).cursor_pointer().hover((s) => s.bg(t.hover)))
      .on_click((_e, cx) => {
        // The button can go or turn off. Give the keyboard back to the text.
        this.editor?.focus();
        cx.spawn(click);
      })
      .child(text);
  }

  /** @param {Context} cx */
  render(cx) {
    this.followPane(cx);
    const t = /** @type {Record<string, Color>} */ (theme());
    const root = v_flex().id("repo-editor").size_full().min_h(0).overflow_hidden().bg(t.background).text_color(t.foreground).text_size(12);
    if (!this.editor) {
      const { title, detail } = this.message;
      const drafts = /** @type {Record<string, boolean>} */ (shared(DIRTY));
      return root.items_center().justify_center().gap(4).p(16)
        .child(div().text_size(13).font_medium().child(title))
        .when(Boolean(detail), (el) => el.child(div().text_color(t.muted).child(detail)))
        .when(Boolean(drafts?.[this.key]), (el) => el.child(div().text_color(t.muted).child("Your unsaved edits are kept.")));
    }
    const font = /** @type {{ font_family: string, font_size: number }} */ (settings());
    const notices = this.notices(), place = keyPlace(this.key);
    return root
      .on_key_down((e, cx) => {
        const { platform, shift, alt, control } = e.modifiers;
        if (e.key !== "s" || !platform || shift || alt || control) return;
        cx.stop_propagation();
        cx.spawn((cx) => this.save(cx));
      })
      .child(Editor.new(this.editor).accessibility_label(`Text of ${baseName(this.path)}`)
        .font_family(font.font_family).text_size(font.font_size).flex_1().min_h(0))
      .child(h_flex().id("editor-bar").flex_none().items_end().gap(8).px(10).border_t_1().border_color(t.border)
        .child(v_flex().flex_1().min_w(0)
          .when(!notices.length, (el) => el.child(h_flex().h(30).items_center().text_color(t.muted)
            .child(div().id("place").min_w(0).truncate().tooltip(place).child(place))))
          .children(notices.map(({ text, alert, actions = [] }) =>
            h_flex().role(alert ? "alert" : "status").h(30).gap(8).items_center().text_color(alert ? t.foreground : t.muted)
              .when(Boolean(alert), (el) => el.child(div().size(6).flex_none().rounded(3).bg(t.blocked)))
              .child(div().min_w(0).truncate().tooltip(text).child(text))
              .children(actions.map((action) => this.button(action, t))))))
        .when(!this.on, (el) => el.child(h_flex().h(30).flex_none().items_center()
          .child(this.button({ id: "save", text: "Save", tip: "Save (⌘S)", click: (cx) => this.save(cx) }, t,
            this.conflict || !(this.dirty || this.gone))))));
  }
}

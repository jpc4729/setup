import { div, svg } from "gpui-kit";
import { Button, Editor, EditorState, ScrollHandle, h_flex, v_flex } from "gpui-base";
import { notify } from "herdr";

/** @import { Color, Context, Element } from "gpui-kit" */
/** @import { Repository, Worktree } from "./discovery.js" */
/** @import { ScopeMenu } from "./scope.js" */
/** @typedef {{ path: string, index: number, next: number, base: string, expanded: boolean, editor?: EditorState }} Note */
/** @typedef {{ note: Note, text: string, error: string }} Draft */

/** @param {unknown} error */
export const errorMessage = (error) => error instanceof Error ? error.message : String(error);

async function flush() {
  try {
    await localStorage.flush();
    return "";
  } catch (e) {
    return errorMessage(e) || "Save failed";
  }
}

// setItem publishes each edit to other windows immediately. Only the wait
// for disk and the result for each editor can be shared across edits.
export class FlushQueue {
  /** @type {Map<object, (error: string) => boolean>} */
  waiting = new Map();
  /** @type {Promise<string> | null} */
  active = null;

  /** @param {object} editor @param {(error: string) => boolean} complete @param {Context} cx */
  schedule(editor, complete, cx) {
    const idle = !this.active && !this.waiting.size;
    this.waiting.set(editor, complete);
    if (!idle) return;
    cx.spawn(async (cx) => {
      while (this.waiting.size) {
        const batch = this.waiting;
        this.waiting = new Map();
        this.active = flush();
        const error = await this.active;
        this.active = null;
        let changed = false;
        for (const done of batch.values()) if (done(error)) changed = true;
        if (changed) cx.notify();
      }
    });
  }

  // Close has retried every outstanding write. Its final flush covers the
  // waiting batch and retries any failure of the running flush.
  async finish() {
    this.waiting.clear();
    if (this.active) await this.active;
    await localStorage.flush();
  }
}

const saveAlert = () => svg("mods/repo-spaces/icons/triangle-alert.svg").size(13);

// Keep existing checkout and draft keys. Missing keys can be null or undefined.
/** @param {string} path @param {number} index */
const noteKey = (path, index) => index ? `draft:${index}:${path}` : path;

/** @param {Draft} draft */
function write({ note, text }) {
  // Read and write in one turn. Another window may have saved since this
  // editor opened, including while our last flush was pending or failed.
  const { path, index, base } = note;
  const key = noteKey(path, index);
  const current = localStorage.getItem(key) ?? "";
  if (current !== base && current !== text) {
    let free = index + 1;
    while (localStorage.getItem(noteKey(path, free)) != null) free++;
    localStorage.setItem(noteKey(path, free), text);
    note.index = free;
    note.next = 0;
  } else {
    localStorage.setItem(key, text);
  }
  note.base = text;
}

/** @param {Note} note */
function release(note) {
  note.editor?.blur();
  note.editor?.release();
  note.editor = undefined;
}

/** @param {string} id @param {string} label @param {Record<string, Color>} t */
function button(id, label, t) {
  return Button.new(id).flex().items_center().gap(6).h(26).rounded(5).cursor_pointer()
    .tooltip(label).accessibility_label(label).hover((el) => el.bg(t.hover)).focus((el) => el.bg(t.selected))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation());
}

export class NotesPanel {
  path = "";
  error = "";
  flushes = new FlushQueue();
  scroll = ScrollHandle.new();
  /** @type {Map<string, Note>} */
  notes = new Map();
  /** @type {Map<string, Draft>} */
  pending = new Map();
  /** @type {Worktree[]} */
  trees = [];

  // Keep each draft tied to its destination, even while a save is in flight or
  // after it fails. An older flush must never mark a newer edit as saved.
  /** @param {Note} note @param {string} text @param {Context} cx */
  save(note, text, cx) {
    const { path, index } = note;
    const previous = this.pending.get(path);
    const emptyChanged = Boolean(previous?.text) !== Boolean(text);
    const draft = { note, text, error: "" };
    this.pending.set(path, draft);
    try {
      write(draft);
      this.flushes.schedule(note, (error) => {
        if (this.pending.get(path) !== draft) return false;
        if (error) draft.error = error;
        else this.pending.delete(path);
        return this.current(note);
      }, cx);
    } catch (e) {
      draft.error = errorMessage(e) || "Save failed";
      if (previous?.error === draft.error) {
        // The same Retry button is still on screen.
        previous.text = text;
        this.pending.set(path, previous);
      }
    }
    // The native editor repaints its text. Only the save status, draft
    // number and empty-note hint or height can change outside it.
    if (!previous || previous.error !== draft.error || index !== note.index || emptyChanged) cx.notify();
  }

  retryPending() {
    const failures = [];
    for (const [path, draft] of this.pending) {
      try {
        write(draft);
      } catch (e) {
        failures.push(`${path}: ${errorMessage(e)}`);
      }
    }
    return failures;
  }

  dismiss() {
    this.path = this.error = "";
    for (const note of this.notes.values()) note.editor?.blur();
  }

  release() {
    this.path = "";
    for (const note of this.notes.values()) release(note);
    this.notes.clear();
    this.scroll.release();
  }

  /** @param {string} path @param {number} index @returns {Note} */
  read(path, index) {
    const draft = this.pending.get(path);
    if (draft) return draft.note;
    const base = localStorage.getItem(noteKey(path, index)) ?? "";
    const old = this.notes.get(path);
    if (old?.index === index && old.base === base) return old;
    return { path, index, base, next: 0, expanded: old?.expanded ?? false };
  }

  /** @param {Note} note */
  current(note) {
    return Boolean(this.path) && this.notes.get(note.path) === note;
  }

  /** @param {Note} note */
  text(note) {
    return this.pending.get(note.path)?.text ?? note.base;
  }

  // A folded note needs only its preview until first expanded. Keep the
  // editor across folds so each note and each version has its own undo stack.
  /** @param {Note} note @param {boolean} expanded */
  expand(note, expanded) {
    // A late native change from a hidden editor was ignored. Discard its
    // private buffer before making that destination editable again.
    if (expanded && note.editor && note.editor.value() !== this.text(note)) release(note);
    if (!expanded) note.editor?.blur();
    else if (!note.editor) {
      const value = this.text(note);
      const editor = EditorState.new({ value, soft_wrap: true, line_numbers: false, folding: false, font_size: 12.8 });
      editor.on("change", (_e, cx) => {
        if (this.current(note) && note.expanded && note.editor === editor) this.save(note, editor.value(), cx);
      });
      note.editor = editor;
    }
    note.expanded = expanded;
  }

  /** @param {string} path @param {Repository | null} [repo] */
  open(path, repo) {
    this.dismiss();
    try {
      const trees = repo?.key === path ? repo.trees : [];
      const same = trees.some((tree) => tree.current && this.trees.some((old) => old.current && old.path === tree.path));
      const paths = [path, ...trees.map((tree) => tree.path)];
      // Read the whole destination before replacing any editor. A failed
      // read must never become an editable blank note.
      const notes = new Map(paths.map((key) => [key, this.read(key, this.notes.get(key)?.index ?? 0)]));
      for (const [key, note] of this.notes) if (notes.get(key) !== note) release(note);
      this.notes = notes;
      this.trees = trees;
      if (!same) this.scroll.scroll_to_item(0);
      this.expand(notes.get(path), true);
      for (const tree of trees) {
        const note = notes.get(tree.path);
        this.expand(note, same ? note.expanded : tree.current);
      }
      this.path = path;
    } catch (e) {
      this.error = errorMessage(e);
    }
  }

  // A folded preview may predate another window's save.
  /** @param {Note} note @param {number} [index] */
  reveal(note, index = note.index) {
    try {
      const latest = this.read(note.path, index);
      this.expand(latest, true);
      if (latest !== note) {
        this.notes.set(note.path, latest);
        release(note);
      }
      return true;
    } catch (e) {
      notify({ level: "error", title: "Cannot open notes", body: errorMessage(e) });
      return false;
    }
  }

  /** @param {Note} note @param {Record<string, Color>} t */
  status(note, t) {
    const { path, index } = note;
    const draft = this.pending.get(path);
    const row = h_flex().h(24).flex_none().gap(6).items_center().text_size(12).text_color(t.muted);
    if (index) row.child(div().font_medium().child(`Draft ${index}`));
    if (draft?.error) {
      return row.text_color("#F4BBA8")
        .child(saveAlert())
        .child(div().flex_1().child("Not saved"))
        .child(button("retry-save", `Retry saving notes\n${draft.error}`, t).h(23).px(9).bg("#3F3635")
          .on_click((_e, cx) => {
            if (this.current(note) && this.pending.get(path) === draft) this.save(note, draft.text, cx);
          }).child("Retry"));
    }
    if (draft) return row.child("Saving…");
    // Another window can add a draft while this note is open or folded.
    try {
      if (!note.next && localStorage.getItem(noteKey(path, index + 1)) != null) note.next = index + 1;
    } catch (e) {
      return row.child(button("retry-drafts", `Retry finding drafts\n${errorMessage(e)}`, t).text_color(t.blocked)
        .on_click((_e, cx) => cx.notify()).child("Retry drafts"));
    }
    if (!index && !note.next) return null;
    const next = note.next ? `View draft ${note.next}` : "View note";
    return row.child(button("switch-note", `${next}\nAnother window edited this note. All versions are saved.`, t)
      .on_click((_e, cx) => {
        if (!this.current(note) || this.pending.has(path)) return;
        if (this.reveal(note, note.next)) cx.notify();
      }).child(next));
  }

  /** @param {Note} note @param {Record<string, Color>} t @param {boolean} tree */
  editor(note, t, tree) {
    const text = this.text(note);
    const field = Editor.new(note.editor).accessibility_label(`Notes for ${note.path}`).size_full();
    const box = div().relative().min_w(0).child(field);
    if (!this.trees.length) box.flex_1().min_h(0);
    else box.flex_none().h(tree ? (text ? 110 : 28) : 84);
    if (!text) box.child(div().absolute().left(4).top(3).truncate().text_color(t.muted).text_size(12.8)
      .child(tree ? "Write a note for this worktree…" : "Write a note…"));
    return box;
  }

  /** @param {Worktree} tree @param {Record<string, Color>} t */
  worktree({ path, label, current }, t) {
    const note = this.notes.get(path);
    const { expanded } = note;
    const tip = `${expanded ? "Collapse" : "Expand"} ${label}\n${path}`;
    const row = v_flex().id(`note-${path}`).flex_none().border_t_1().border_color(t.border)
      .px(16).pt(10).pb(expanded ? 18 : 12).gap(4)
      .child(button("fold", tip, t).w_full()
        .on_click((_e, cx) => {
          if (!this.current(note)) return;
          if (expanded) this.expand(note, false);
          else this.reveal(note);
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/chevron-${expanded ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.muted))
        .child(svg("mods/workspace-chrome/git-branch.svg").size(13).flex_none().text_color(current ? "#D9B9FF" : t.muted))
        .child(div().flex_1().min_w(0).truncate().font_semibold().child(label))
        .when(current, (el) => el.child(div().flex_none().px(6).h(19).rounded(4).bg("#3A3246").text_size(11)
          .font_medium().text_color("#D9B9FF").child("Current"))));
    if (expanded) {
      row.child(div().ml(6).border_l_1().border_color(current ? "#70617F" : t.border).pl(13)
        .child(this.editor(note, t, true)));
    } else {
      const preview = this.text(note).trim().split(/[\r\n]/, 1)[0].trim();
      row.child(div().pl(19).truncate().text_size(12).text_color(t.muted).child(preview || "No note yet"));
    }
    const status = this.status(note, t);
    if (status) row.child(status.pl(19));
    return row;
  }

  /** @param {Record<string, Color>} t */
  worktrees(t) {
    const { trees } = this;
    const collapse = trees.some((tree) => this.notes.get(tree.path).expanded);
    const action = collapse ? "Collapse all" : "Expand all";
    return v_flex().id("worktrees").flex_none()
      .child(h_flex().flex_none().h(47).px(16).gap(7).items_center().border_t_1().border_color(t.border)
        .child(div().text_size(14).font_semibold().child("Worktrees"))
        .child(div().flex_1().text_size(12).text_color(t.muted).child(String(trees.length)))
        .child(button("fold-all", `${action} worktree notes`, t).text_size(12).text_color(t.muted)
          .on_click((_e, cx) => {
            if (!this.path || this.trees !== trees) return;
            for (const tree of trees) {
              const note = this.notes.get(tree.path);
              if (collapse) this.expand(note, false);
              else if (!this.reveal(note)) break;
            }
            cx.notify();
          }).child(action)))
      .children(trees.map((tree) => this.worktree(tree, t)));
  }

  /** @param {Element} panel @param {Record<string, Color>} t @param {ScopeMenu} menu @param {(cx: Context) => void} choose */
  render(panel, t, menu, choose) {
    const { selected } = menu;
    const pending = [...this.pending.values()].filter(({ note }) => this.current(note));
    const failed = pending.filter((draft) => draft.error).length;
    panel.child(h_flex().h(48).flex_none().px(16).gap(10).items_center().border_b_1().border_color(t.border)
      .child(h_flex().gap(6).items_center().flex_none().text_size(13).font_semibold()
        .child(svg("mods/workspace-chrome/file-text.svg").size(14).text_color(t.muted)).child("Notes"))
      .child(h_flex().flex_1().min_w(0).child(menu.render(t, choose)))
      .when(!this.error, (el) => el.child(h_flex().flex_none().gap(5).items_center().text_size(12).text_color(failed ? "#F4BBA8" : t.muted)
        .when(failed > 0, (s) => s.child(saveAlert()))
        .when(!pending.length, (s) => s.child(svg("mods/workspace-chrome/check.svg").size(13).text_color("#32D6A0")))
        .child(failed ? `${failed} unsaved` : pending.length ? "Saving…" : "Saved"))));
    if (this.error) return panel.child(v_flex().p(16).gap(4).text_color(t.muted)
      .child(div().truncate().tooltip(this.error).child(this.error))
      .child(button("retry-load", "Retry opening notes", t).on_click((_e, cx) => {
        if (!this.error || menu.selected !== selected) return;
        choose(cx);
        cx.notify();
      }).child("Retry")));
    const repoView = selected.kind === "repo";
    const general = selected.kind === "general";
    const note = this.notes.get(this.path);
    const top = v_flex().id(`note-${this.path}`).px(16).pt(18).pb(21).gap(9)
      .child(h_flex().items_center().gap(8).h(19).flex_none()
        .child(div().flex_1().truncate().text_size(14).font_semibold().child(repoView ? "Repository note" : general ? "General note" : "Folder note"))
        .child(div().truncate().text_size(12).text_color(t.muted).child(repoView ? "All worktrees" : general ? "Across all repos" : "Only this folder")))
      .child(this.editor(note, t, false));
    const status = this.status(note, t);
    if (status) top.child(status);
    if (!repoView) return panel.child(top.flex_1().min_h(0));
    return panel.child(v_flex().id("notes-list").flex_1().min_h(0).overflow_y_scrollbar().mode("hover").track_scroll(this.scroll)
      .child(top.flex_none()).child(this.worktrees(t)));
  }
}

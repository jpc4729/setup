// Workbench gives the tab bar and the resizable Notes panel one copy each.
import { View, div, svg } from "gpui-kit";
import { Button, Editor, EditorState, h_flex, v_flex } from "gpui-base";
import { checking, exec, layout, notify, panes, props, run, setShared, settings, shared, spaces, theme } from "herdr";

/** @import { Color, Context } from "gpui-kit" */
/** @import { PaneInfo } from "herdr" */
/** @typedef {{ path: string, index: number, next: number, base: string }} Note */
/** @typedef {{ note: Note, text: string, error: string }} Draft */

/** @param {unknown} error */
const message = (error) => error instanceof Error ? error.message : String(error);

function localPane() {
  const space = spaces().find((s) => s.active);
  if (!space || space.machine) return null;
  const tab = space.tabs.find((t) => t.active);
  return panes().find((p) => p.tab === tab?.id && p.focused && p.terminal && p.cwd);
}

/** @param {string} cwd */
async function checkout(cwd) {
  const result = await exec("env", ["LC_ALL=C", "git", "rev-parse", "--show-toplevel"], { cwd });
  if (result.code === 128 && /^fatal: not a git repository \(/.test(result.stderr)) return null;
  const path = result.stdout.replace(/\n$/, "");
  if (result.code !== 0 || !path.startsWith("/")) throw Error(result.stderr?.trim() || "No local checkout");
  return path;
}

/** @param {unknown} node @param {string} id @returns {{ id: unknown, hidden?: unknown, active?: unknown, size?: { px?: number } }} */
function find(node, id) {
  if (!node || typeof node !== "object") return;
  if ("id" in node && node.id === id) return node;
  if (!("children" in node) || !Array.isArray(node.children)) return;
  for (const child of node.children) {
    const match = find(child, id);
    if (match) return match;
  }
}

/** @param {PaneInfo} pane @param {Context} cx */
function finish({ cwd, branch }, cx) {
  // Commands reach only visible mods. Reveal the sidebar before dispatch.
  if (find(layout(), "sidebar")?.hidden) run("layout.show", { id: "sidebar" });
  cx.spawn(async () => {
    try {
      const path = await checkout(cwd);
      if (!path) throw Error("This folder is outside Git.");
      const active = localPane();
      if (cwd !== active?.cwd || branch !== active.branch) throw Error("The selected checkout or branch changed.");
      setShared("repo-notes.finish", { path, branch, at: Date.now() });
      run("repo-spaces.finish");
    } catch (e) {
      notify({ level: "error", title: "Cannot open branch actions", body: message(e) });
    }
  });
}

/** @param {boolean} open */
function toggleNotes(open) {
  if (!open) run("layout.select", { stack: "panel-body", child: "notes" });
  run(open ? "layout.hide" : "layout.show", { id: "panel" });
}

/** @param {string} id @param {string} text @param {Record<string, Color>} t */
function button(id, text, t) {
  return Button.new(id).h(28).flex().items_center().gap(6).px(9).rounded(7).cursor_pointer()
    .tooltip(text).accessibility_label(text).text_color(t.muted)
    .hover((s) => s.bg(t.hover).text_color(t.foreground)).focus((s) => s.bg(t.selected))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation());
}

// The checkout path holds the shared note. Numbered drafts cannot collide
// with an absolute path, and each can be reopened and edited like the note.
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
    while (localStorage.getItem(noteKey(path, free)) !== null) free++;
    localStorage.setItem(noteKey(path, free), text);
    note.index = free;
    note.next = 0;
  } else {
    localStorage.setItem(key, text);
  }
  note.base = text;
}

export default class Notes extends View {
  /** @type {Map<string, Draft>} */
  drafts = new Map();

  init() {
    this.tools = props()?.part === "tools";
    if (!this.tools || checking()) return;
    // sheet-tabs restores a space's last panel only if its name is enabled.
    const enabled = shared("workspace.panels") ?? ["files", "changes"];
    if (Array.isArray(enabled) && !enabled.includes("notes")) setShared("workspace.panels", [...enabled, "notes"]);
  }

  /** @param {PaneInfo} pane @param {Record<string, Color>} t */
  toolbar(pane, t) {
    const root = layout(), panel = find(root, "panel"), sidebar = find(root, "sidebar");
    const open = panel && !panel.hidden && find(panel, "panel-body")?.active === "notes";
    const zoom = Number(settings().zoom) || 1;
    // Use the whole tab bar to decide which labels fit. A short branch must
    // not keep the next, longer branch stuck at the previous button width.
    const available = checking() ? Infinity : window.viewport_size().width / zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0);
    const limit = Math.max(76, Math.min(208, Math.floor(available / 4)));
    return h_flex().id("repo-tools").size_full().min_w(0).items_end().justify_end().text_size(12.5)
      .child(h_flex().id("toolbar-buttons").h(35).flex_none().max_w(limit).pr(10).items_center()
        .on_size_change(({ width }) => {
          const px = Math.ceil(width / zoom);
          if (px > 0 && px !== find(root, "repo-tools")?.size?.px) run("layout.resize", { id: "repo-tools", px });
        })
        .when(Boolean(pane?.branch), (row) => row.child(
          button("repo-finish", `Commit or push ${pane.branch}\n${pane.cwd}`, t).min_w(0).pl(2)
            .on_click((_e, cx) => finish(pane, cx))
            .child(svg("mods/workspace-chrome/git-branch.svg").size(14).flex_none())
            .when(limit >= 122, (el) => el.child(div().min_w(0).truncate().child(pane.branch))
              .child(svg("mods/workspace-chrome/chevron-down.svg").size(12).flex_none()))))
        .child(button("panel-notes", "Notes", t).flex_none()
          .when(!pane?.branch, (el) => el.pl(2))
          .when(open, (el) => el.bg(t.selected).text_color(t.foreground))
          .on_click(() => toggleNotes(open))
          .child(svg("mods/workspace-chrome/square-pen.svg").size(14))
          .when(limit >= (pane?.branch ? 164 : 90), (el) => el.child("Notes"))));
  }

  // Keep each draft tied to its checkout, even while a save is in flight or
  // after it fails. An older flush must never mark a newer edit as saved.
  /** @param {Note} note @param {string} text @param {Context} cx */
  save(note, text, cx) {
    const { path } = note;
    const draft = { note, text, error: "" };
    this.drafts.set(path, draft);
    try {
      write(draft);
      cx.spawn(async (cx) => {
        try {
          await localStorage.flush();
          if (this.drafts.get(path) === draft) this.drafts.delete(path);
        } catch (e) {
          draft.error = message(e);
        }
        cx.notify();
      });
    } catch (e) {
      draft.error = message(e);
    }
    cx.notify();
  }

  /** @param {string} path @param {number} index */
  openNote(path, index) {
    const draft = this.drafts.get(path);
    const note = draft?.note ?? {
      path, index,
      base: localStorage.getItem(noteKey(path, index)) ?? "",
      next: 0,
    };
    // Never share undo history between different notes or drafts.
    const editor = EditorState.new({ value: draft?.text ?? note.base, soft_wrap: true, line_numbers: false, folding: false });
    editor.on("change", (_e, cx) => this.save(note, editor.value(), cx));
    this.editor?.release();
    this.editor = editor;
    this.note = note;
  }

  /** @param {string} cwd @param {Context} cx */
  load(cwd, cx) {
    const request = this.request = { cwd, path: "", error: "" };
    if (!cwd) return;
    cx.spawn(async (cx) => {
      try {
        const path = await checkout(cwd) ?? cwd;
        if (this.request !== request) return;
        if (this.note?.path !== path) this.openNote(path, 0);
        request.path = path;
      } catch (e) {
        request.error = message(e);
      }
      cx.notify();
    });
  }

  async close() {
    if (!this.drafts.size) return;
    const failures = [];
    for (const [path, draft] of this.drafts) {
      try {
        write(draft);
      } catch (e) {
        failures.push(`${path}: ${message(e)}`);
      }
    }
    try {
      await localStorage.flush();
    } catch (e) {
      failures.push(message(e));
    }
    if (failures.length) {
      const body = failures.join("\n");
      notify({ level: "error", title: "Could not save all notes", body });
      throw Error(body);
    }
  }

  /** @param {Context} cx */
  render(cx) {
    const pane = localPane();
    const t = /** @type {Record<string, Color>} */ (theme());
    if (this.tools) return this.toolbar(pane, t);
    const cwd = pane?.cwd;
    if (!checking() && this.request?.cwd !== cwd) this.load(cwd, cx);
    const path = this.request?.path, error = this.request?.error;
    const panel = v_flex().id("notes").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(12.5);
    if (!path) return panel.p(14).gap(8).text_color(t.muted)
      .child(error || (cwd ? "Opening notes…" : "Select a local checkout to take notes."))
      .when(Boolean(error), (el) => el.child(button("retry-load", "Retry opening notes", t)
        .on_click((_e, cx) => this.load(cwd, cx)).child("Retry")));
    const draft = this.drafts.get(path);
    const note = this.note;
    // Drafts can appear while this editor is open. Cache only a positive lookup.
    let lookupError = "";
    if (!draft && !note.next) {
      try {
        if (localStorage.getItem(noteKey(path, note.index + 1)) !== null) note.next = note.index + 1;
      } catch (e) {
        lookupError = message(e);
      }
    }
    const next = note.next ? `View draft ${note.next}` : "View note";
    return panel.child(h_flex().h(32).flex_none().px(14).gap(8).items_center()
      .child(div().flex_none().font_medium().child(note.index ? `Draft ${note.index}` : "Notes"))
      .child(div().id("note-path").flex_1().min_w(0).truncate().tooltip(path).text_color(t.muted)
        .child(`· ${path.split("/").slice(-2).join("/")}`))
      .child(draft?.error
        ? button("retry-save", `Retry saving notes\n${draft.error}`, t).flex_none().text_color(t.blocked)
          .on_click((_e, cx) => { if (this.drafts.get(path) === draft) this.save(note, draft.text, cx); }).child("Not saved · Retry")
        : div().flex_none().text_color(t.dim).child(draft ? "Saving…" : "Saved"))
      .when(Boolean(lookupError), (row) => row.child(
        button("retry-drafts", `Retry finding drafts\n${lookupError}`, t).flex_none().text_color(t.blocked)
          .on_click((_e, cx) => cx.notify()).child("Retry drafts")))
      .when(!draft && !lookupError && Boolean(note.index || note.next), (row) => row.child(
        button("switch-note", `${next}\nAnother window edited this note. All versions are saved.`, t).flex_none()
          .on_click((_e, cx) => {
            if (this.note !== note || this.drafts.has(path)) return;
            try {
              this.openNote(path, note.next);
              cx.notify();
            } catch (e) {
              notify({ level: "error", title: "Cannot open notes", body: message(e) });
            }
          }).child(next))))
      .child(Editor.new(this.editor).accessibility_label(`Notes for ${path}`).flex_1().min_h(0));
  }
}

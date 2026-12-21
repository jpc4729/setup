// The toolbar, Notes panel and floating Stickies each have their own copy.
import { View, div, svg } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { checking, layout, notify, panes, props, run, setShared, settings, shared, spaces, theme } from "herdr";
import { checkout, repository } from "./discovery.js";
import { NotesPanel, errorMessage } from "./notes.js";
import { ScopeMenu } from "./scope.js";
import { Stickies, stickyIcon } from "./stickies.js";

/** @import { Color, Context } from "gpui-kit" */
/** @import { PaneInfo } from "herdr" */

const visibility = "repo-notes.stickies";

function localPane() {
  const space = spaces().find((s) => s.active);
  // Only a remote space hides General. An empty local workspace can use it.
  if (space?.machine) return null;
  const tab = space?.tabs.find((t) => t.active);
  if (tab) return panes().find((p) => p.tab === tab.id && p.focused && p.terminal && p.cwd);
}

/** @param {unknown} node @param {string} id @returns {{ id: unknown, hidden?: unknown, active?: unknown, size?: { px?: number } } | undefined} */
function findLayoutNode(node, id) {
  if (!node || typeof node !== "object") return;
  if ("id" in node && node.id === id) return node;
  if (!("children" in node) || !Array.isArray(node.children)) return;
  for (const child of node.children) {
    const match = findLayoutNode(child, id);
    if (match) return match;
  }
}

/** @param {ReturnType<typeof findLayoutNode>} node */
const visibleWidth = (node) => node?.hidden ? 0 : node?.size?.px ?? 0;

/** @param {PaneInfo} pane @param {Context} cx */
function openBranchActions({ cwd, branch }, cx) {
  // Commands reach only visible mods. Reveal the sidebar before dispatch.
  if (findLayoutNode(layout(), "sidebar")?.hidden) run("layout.show", { id: "sidebar" });
  cx.spawn(async () => {
    try {
      const path = await checkout(cwd);
      if (!path) throw Error("This folder is outside Git.");
      const active = localPane();
      if (cwd !== active?.cwd || branch !== active.branch) throw Error("The selected checkout or branch changed.");
      setShared("repo-notes.finish", { path, branch, at: Date.now() });
      run("repo-spaces.finish");
    } catch (e) {
      notify({ level: "error", title: "Cannot open branch actions", body: errorMessage(e) });
    }
  });
}

/** @param {boolean} open */
function toggleNotes(open) {
  if (!open) run("layout.select", { stack: "panel-body", child: "notes" });
  run(open ? "layout.hide" : "layout.show", { id: "panel" });
}

// The native float supplies the frame and insets. Keep the prompt clear
// below the list, including in a short window with the sidebar folded.
function floatingSize() {
  const root = layout(), sidebar = findLayoutNode(root, "sidebar"), panel = findLayoutNode(root, "panel");
  const { width, height } = window.viewport_size(), zoom = Number(settings().zoom) || 1;
  const room = width / zoom - visibleWidth(sidebar) - visibleWidth(panel);
  const outerWidth = Math.min(room >= 900 ? 272 : 260, room - 34);
  const outerHeight = Math.min(440, Math.max(124, height / zoom - 196));
  return { width: Math.max(0, outerWidth - 2), height: outerHeight - 12 };
}

/** @param {string} id @param {string} text @param {Record<string, Color>} t */
function button(id, text, t) {
  return Button.new(id).h(28).flex().items_center().gap(6).px(9).rounded(7).cursor_pointer()
    .tooltip(text).accessibility_label(text).text_color(t.muted)
    .hover((s) => s.bg(t.hover).text_color(t.foreground)).focus((s) => s.bg(t.selected))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation());
}

export default class Notes extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.tools = props()?.part === "tools";
    if (checking()) return;
    if (!this.tools) {
      const stickies = props()?.part === "stickies";
      this.menu = new ScopeMenu(cx, stickies);
      this.content = stickies ? new Stickies() : new NotesPanel();
      return;
    }
    // sheet-tabs restores a space's last panel only if its name is enabled.
    const enabled = shared("workspace.panels") ?? ["files", "changes"];
    if (Array.isArray(enabled) && !enabled.includes("notes")) setShared("workspace.panels", [...enabled, "notes"]);
  }

  /** @param {PaneInfo} pane @param {Record<string, Color>} t */
  toolbar(pane, t) {
    const root = layout(), panel = findLayoutNode(root, "panel"), sidebar = findLayoutNode(root, "sidebar");
    const open = panel && !panel.hidden && findLayoutNode(panel, "panel-body")?.active === "notes";
    const zoom = Number(settings().zoom) || 1;
    // Use the whole tab bar to decide which labels fit. A short branch must
    // not keep the next, longer branch stuck at the previous button width.
    const available = checking() ? Infinity : window.viewport_size().width / zoom - visibleWidth(sidebar);
    const limit = Math.max(100, Math.min(300, Math.floor(available / 4)));
    const labels = limit >= (pane?.branch ? 252 : 170);
    const visible = shared(visibility) === true;
    return h_flex().id("repo-tools").size_full().min_w(0).items_end().justify_end().text_size(12.5)
      .child(h_flex().id("toolbar-buttons").h(35).flex_none().max_w(limit).pr(10).items_center()
        .on_size_change(({ width }) => {
          const px = Math.ceil(width / zoom);
          if (px > 0 && px !== findLayoutNode(root, "repo-tools")?.size?.px) run("layout.resize", { id: "repo-tools", px });
        })
        .when(Boolean(pane?.branch), (row) => row.child(
          button("repo-finish", `Commit or push ${pane.branch}\n${pane.cwd}`, t).min_w(0).pl(2)
            .on_click((_e, cx) => openBranchActions(pane, cx))
            .child(svg("mods/workspace-chrome/git-branch.svg").size(14).flex_none())
            .when(limit >= 156, (el) => el.child(div().min_w(0).truncate().child(pane.branch))
              .child(svg("mods/workspace-chrome/chevron-down.svg").size(12).flex_none()))))
        .child(button("panel-notes", "Notes", t).flex_none()
          .when(!labels, (el) => el.px(7))
          .when(open, (el) => el.bg(t.selected).text_color(t.foreground))
          .on_click(() => toggleNotes(open))
          .child(svg("mods/workspace-chrome/file-text.svg").size(14))
          .when(labels, (el) => el.child("Notes")))
        .child(button("toggle-stickies", "Stickies", t).flex_none()
          .when(!labels, (el) => el.px(7))
          .when(visible, (el) => el.bg(t.selected).text_color(t.foreground))
          .on_click(() => setShared(visibility, !visible))
          .child(stickyIcon())
          .when(labels, (el) => el.child("Stickies"))));
  }

  /** @param {PaneInfo} pane @param {Context} cx */
  load(pane, cx) {
    const cwd = pane?.cwd;
    const request = { cwd, branch: pane?.branch, error: "" };
    this.request = request;
    this.menu.reset();
    const general = !cwd || this.menu.preferred === "general";
    if (!general || this.content.path !== "general") this.content.dismiss();
    cx.spawn(async (cx) => {
      try {
        // Create inputs after render. Only a host task restores this block's
        // storage if another block rendered in the meantime.
        if (general && this.content.path !== "general") {
          await cx.sleep(0);
          if (this.request !== request) return;
          this.content.open("general");
          cx.notify();
        }
        if (!cwd) return;
        const root = await checkout(cwd);
        if (this.request !== request) return;
        const repo = root ? await repository(root) : null;
        if (this.request !== request) return;
        const path = root ?? cwd;
        this.menu.reset(repo, path);
        if (this.menu.selected.kind !== "general") this.content.open(this.menu.selected.key, repo);
      } catch (e) {
        if (this.request !== request) return;
        request.error = errorMessage(e);
      }
      cx.notify();
    });
  }

  async close() {
    this.request = undefined;
    this.menu?.scroll.release();
    if (this.content instanceof NotesPanel) this.content.release();
    else this.content?.dismiss();
    if (!this.content?.pending.size) return;
    const failures = this.content.retryPending();
    try {
      await localStorage.flush();
    } catch (e) {
      failures.push(errorMessage(e));
    }
    if (failures.length) {
      const body = failures.join("\n");
      notify({ level: "error", title: this.content instanceof Stickies ? "Could not save all stickies" : "Could not save all notes", body });
      throw Error(body);
    }
  }

  /** @param {Context} cx */
  render(cx) {
    const pane = localPane();
    const t = /** @type {Record<string, Color>} */ (theme());
    if (this.tools) return this.toolbar(pane, t);
    if (checking()) return div();
    const stack = this.content instanceof Stickies;
    const hidden = stack && shared(visibility) !== true;
    if (hidden || pane === null) {
      if (this.request) {
        this.content.dismiss();
        this.menu.reset();
      }
      this.request = undefined;
      if (hidden) return div();
    }
    const cwd = pane?.cwd;
    if (pane !== null && (!this.request || this.request.cwd !== cwd || this.request.branch !== pane?.branch)) {
      this.load(pane, cx);
    }
    const request = this.request, error = request?.error;
    const size = stack ? floatingSize() : null;
    const panel = size ? v_flex().id("stickies").w(size.width).max_h(size.height).px(5).overflow_hidden().text_size(13)
      : v_flex().id("notes").size_full().min_h(0).overflow_hidden().text_size(12.5);
    panel.text_color(t.foreground);
    const name = stack ? "stickies" : "notes";
    const retry = () => button(this.content.error ? "retry-discovery" : "retry-load", `Retry opening ${name}`, t)
      .on_click((_e, cx) => { if (this.request === request) this.load(pane, cx); }).child("Retry");
    if (this.content.path || this.content.error) {
      if (error) panel.child(h_flex().items_center().child(div().flex_1().truncate().tooltip(error).child(error)).child(retry()));
      if (this.content instanceof Stickies) return this.content.render(panel, t, size, this.menu);
      return this.content.render(panel, t, this.menu, (cx) => {
        if (request !== this.request) return;
        // Another window can add or remove worktrees without changing this pane.
        if (this.menu.selected.kind === "repo") this.load(pane, cx);
        else this.content.open(this.menu.selected.key);
      });
    }
    return panel.p(14).gap(8).text_color(t.muted)
      .child(error || (request ? `Opening ${name}…` : `Select a local checkout to ${stack ? "use Stickies" : "take notes"}.`))
      .when(Boolean(error), (el) => el.child(retry()).child(button("open-general", "Open General", t)
        .on_click((_e, cx) => {
          if (this.request !== request) return;
          this.menu.preferred = "general";
          this.content.open("general");
          cx.notify();
        }).child("Open General")));
  }
}

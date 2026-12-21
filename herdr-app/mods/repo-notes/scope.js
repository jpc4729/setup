import { div, svg } from "gpui-kit";
import { Button, Popup, ScrollHandle, h_flex, v_flex } from "gpui-base";
import { settings } from "herdr";

/** @import { Color, Context } from "gpui-kit" */
/** @import { Repository } from "./discovery.js" */
/** @typedef {{ kind: string, key: string, label: string, detail: string, icon: string, path?: string }} Scope */

/** @type {Scope} */
const general = { kind: "general", key: "general", label: "General", detail: "Across all repositories", icon: "mods/repo-notes/person.svg" };
const folder = "mods/workspace-chrome/folder.svg";

export class ScopeMenu {
  /** @param {Context} cx @param {boolean} stickies */
  constructor(cx, stickies) {
    this.stickies = stickies;
    this.preferred = stickies ? "tree" : "repo";
    this.trigger = cx.focus_handle();
    this.list = cx.focus_handle();
  }

  scroll = ScrollHandle.new();
  /** @type {{ at: number } | null} */
  popup = null;
  /** @type {Scope} */
  selected = general;

  // A temporary fallback (no pane, or a plain folder) must not change the
  // user's choice when they return to a repository.
  /** @param {Repository | null} [repo] @param {string} [path] */
  reset(repo = null, path = "") {
    this.popup = null;
    this.options = [general];
    if (repo) {
      this.options.push({ kind: "repo", key: repo.key, label: repo.name, path: repo.primary, icon: folder,
        detail: this.stickies ? "All worktrees in this repo" : "Repo and worktree notes" });
      if (this.stickies) {
        const current = repo.trees.find((tree) => tree.current);
        this.options.push({ kind: "tree", key: current.path, label: current.label, path: current.path,
          detail: "Only this worktree", icon: "mods/workspace-chrome/git-branch.svg" });
      }
    } else if (path) {
      this.options.push({ kind: "folder", key: path, label: path.split("/").pop() || "/", path, detail: "Only this folder", icon: folder });
    }
    this.selected = this.options.find((item) => item.kind === this.preferred) ?? this.options.at(-1);
  }

  /** @param {Record<string, Color>} t @param {(cx: Context) => void} choose */
  render(t, choose) {
    const { options, selected, popup } = this;
    const tip = [selected.label, selected.detail, selected.path].filter(Boolean).join("\n");
    const label = div().min_w(0).truncate().child(selected.label);
    const icon = svg(selected.icon).size(13).flex_none().text_color(popup ? "#D5B6FB" : t.muted);
    if (options.length === 1) return h_flex().min_w(0).gap(5).px(7).items_center().text_size(12).tooltip(tip).child(icon).child(label);
    const trigger = Button.new("scope").track_focus(this.trigger).min_w(0).h(26).px(6).gap(5).flex().items_center()
      .text_size(12).font_medium().rounded(6).bg(popup ? "#3E384A" : "#303134").border_1().border_color(popup ? t.accent : "#00000000")
      .cursor_pointer().tooltip(tip).accessibility_label(`Choose where to save ${this.stickies ? "stickies" : "notes"}. ${tip}`)
      .hover((el) => el.bg(t.hover)).focus((el) => el.border_color(t.accent))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        if (options !== this.options || selected !== this.selected || this.popup !== popup) return;
        if (popup) this.popup = null;
        else {
          this.popup = { at: options.indexOf(selected) };
          this.scroll.scroll_to_item(this.popup.at);
          this.list.focus();
        }
        cx.notify();
      })
      .child(icon).child(label).child(svg("mods/workspace-chrome/chevron-down.svg").size(12).flex_none().text_color(t.muted));
    const anchor = Popup.new("scope-popup", trigger).min_w(0).anchor(this.stickies ? "top_center" : "top_left");
    if (!popup) return anchor;

    /** @param {Context} cx @param {Scope} [item] */
    const close = (cx, item) => {
      if (this.popup !== popup) return;
      this.popup = null;
      this.trigger.focus();
      if (item && (item !== selected || item.kind === "repo")) {
        this.preferred = item.kind;
        this.selected = item;
        choose(cx);
      }
      cx.notify();
    };
    const { width, height } = window.viewport_size(), zoom = Number(settings().zoom) || 1;
    return anchor.content(v_flex().id("scope-menu").track_focus(this.list).role("list_box").accessibility_label("Choose a destination")
      .w(Math.min(250, Math.max(0, width / zoom - 16))).max_h(Math.max(0, height / zoom - 16)).min_h(0)
      .overflow_y_scroll().track_scroll(this.scroll).p(4).gap(2).rounded(9).bg("#27282B").border_1().border_color("#525358").shadow_lg()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_mouse_down_out((_e, cx) => { if (this.popup === popup) { this.popup = null; cx.notify(); } })
      .on_key_down((e, cx) => {
        if (this.popup !== popup) return;
        if (e.key === "escape" || e.key === "tab") close(cx);
        else if (e.key === "enter" && !e.is_held) close(cx, options[popup.at]);
        else if (e.key === "down" || e.key === "up") {
          popup.at = (popup.at + options.length + (e.key === "down" ? 1 : -1)) % options.length;
          this.scroll.scroll_to_item(popup.at);
          cx.notify();
        } else return;
        if (e.key !== "tab") cx.stop_propagation();
      })
      .children(options.map((item, index) => h_flex().id(`scope-${item.kind}`).h(54).flex_none().px(10).gap(10).rounded(6).items_center()
        .role("list_box_option").aria_selected(item === selected).accessibility_label(`${item.label}. ${item.detail}`)
        .tooltip([item.label, item.detail, item.path].filter(Boolean).join("\n")).cursor_pointer().hover((el) => el.bg(t.hover))
        .when(index === popup.at, (el) => el.bg("#3E384A").aria_active_descendant())
        .on_click((_e, cx) => { cx.stop_propagation(); close(cx, item); })
        .child(svg(item.icon).size(13).flex_none().text_color(index === popup.at ? "#D5B6FB" : t.muted))
        .child(v_flex().flex_1().min_w(0).gap(1)
          .child(div().truncate().text_size(13).font_medium().text_color(t.foreground).child(item.label))
          .child(div().truncate().text_size(12).text_color(index === popup.at ? "#D4CADF" : "#BCBDC1").child(item.detail)))
        .when(item === selected, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(13).flex_none().text_color("#D5B6FB"))))));
  }
}

// The sidebar owns the Git snapshot and runs a confirmed action once.
// This dialog gets only display data and the command for that review.
import { View, div, svg } from "gpui-kit";
import { Button, Input, InputState, Radio, RadioGroup, Scrollbar, ScrollHandle, h_flex, v_flex, v_virtual_list } from "gpui-base";
import { checking, closeOverlay, props, run, setShared, theme } from "herdr";
import { choices, files, review } from "./model.js";
import { overlaySize } from "./popup.js";

/** @import { Color, Context } from "gpui-kit" */
/** @import { ReviewProps } from "./model.js" */

const FILE_HEIGHT = 20;
const MIN_PATHS_HEIGHT = 2 * FILE_HEIGHT + 8 + 1; // Two rows, top padding and border.

export default class RepoFinish extends View {
  /** @type {ReturnType<typeof overlaySize> | undefined} */
  openingSize;
  /** @type {ReviewProps} */
  p;

  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.p = { entries: [], files: 0, staged: 0, untracked: 0, ...props() };
    this.scroll = ScrollHandle.new();
    this.message = InputState.new({ placeholder: "Describe the change" });
    this.branch = InputState.new({ placeholder: "fix/restore-filters" });
    for (const input of [this.message, this.branch]) {
      input.on("change", (_e, cx) => cx.notify());
      input.on("focus", (_e, cx) => {
        this.focused = input;
        // Checkout, choices and files precede the fields. PR adds the branch first.
        this.scroll.scroll_to_item(input === this.message && this.action === "pr" ? 4 : 3);
        cx.notify();
      });
      input.on("blur", (_e, cx) => { this.focused = null; cx.notify(); });
    }
    if (checking() || !this.p.command) return;
    cx.timer.after(Math.max(0, this.p.expires - Date.now()), (cx) => cx.notify());
    this.message.focus();
    cx.timer.after(600, () => { if (!this.action && !this.focused) this.message.focus(); });
  }

  cancel() {
    this.closed = true;
    closeOverlay(this.p.overlay);
  }

  selection() {
    return review(this.p, this.action, this.message.value(), this.branch.value().trim());
  }

  confirm() {
    if (this.closed) return;
    const { request } = this.selection();
    if (!request) return;
    const name = this.p.command.name;
    this.closed = true;
    setShared("repo-spaces.finish", { command: name.slice("repo-spaces.".length), ...request });
    run(name);
    closeOverlay(this.p.overlay);
  }

  /** @param {Record<string, Color>} t */
  options(t) {
    const items = choices(this.p);
    return RadioGroup.new("actions").axis("vertical").accessibility_label("What to commit").flex().flex_col().flex_none().gap(2)
      .children(items.map(({ id, label, hint, reason }, i) => {
        const on = id === this.action;
        const about = reason || hint;
        return Radio.new(id).checked(on).disabled(Boolean(reason)).set_position(i + 1, items.length)
          .accessibility_label(`${label}. ${about}`)
          .flex().flex_row().items_center().gap(10).h(34).px(10).rounded(7)
          .border_1().border_color(t.popover).focus((s) => s.border_color(t.accent))
          .when(on, (el) => el.bg(t.selected))
          .when(!reason, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)))
          .on_change((_value, cx) => {
            if (reason) return;
            this.action = id;
            this.scroll.scroll_to_item(1);
            cx.notify();
          })
          .child(div().size(14).flex_none().flex().items_center().justify_center().rounded(7)
            .border_1().border_color(on ? t.accent : t.dim)
            .when(on, (el) => el.child(div().size(6).rounded(3).bg(t.accent))))
          .child(div().flex_initial().min_w(0).truncate().tooltip(label).text_color(reason ? t.dim : t.foreground).when(on, (el) => el.font_semibold()).child(label))
          .child(div().flex_1().min_w(0))
          .child(div().id(`hint-${id}`).min_w(0).truncate().tooltip(about).text_size(12).text_color(t.muted).child(about));
      }));
  }

  /** @param {Record<string, Color>} t */
  paths(t) {
    const { entries } = this.p;
    const list = v_virtual_list("finish-files", entries.length, FILE_HEIGHT, (i) => entries[i].path,
      ({ start, end }) => entries.slice(start, end).map(({ path, staged, untracked }, i) => {
        const name = JSON.stringify(path).slice(1, -1);
        const status = [staged && "Staged", untracked && "Untracked"].filter(Boolean).join(" · ") || "Unstaged";
        return h_flex().id(`file-${start + i}`).h(FILE_HEIGHT).flex_none().items_center().gap(8).pr(10).tooltip(name)
          .child(div().flex_1().min_w(0).truncate().font_family("monospace")
            .text_color(this.action === "staged" && !staged ? t.dim : t.foreground).child(name))
          .child(div().flex_none().text_color(untracked ? t.done : t.muted).child(status));
      }));
    // Give the virtual list a definite height even when the outer form scrolls.
    return v_flex().id("paths").relative().flex_auto().h(MIN_PATHS_HEIGHT).min_h(MIN_PATHS_HEIGHT)
      .pt(8).border_t(1).border_color(t.border).text_size(12)
      .child(list.size_full())
      .child(Scrollbar.vertical("finish-files").absolute().inset_0());
  }

  /** @param {Record<string, Color>} t @param {string} label @param {InputState} input */
  field(t, label, input) {
    return v_flex().gap(6).flex_none()
      .child(div().text_size(12).font_semibold().child(label))
      .child(Input.new(input).accessibility_label(label).h(36).px(10).rounded(8).border_1()
        .border_color(this.focused === input ? t.accent : t.input).bg(t.background).text_size(13).text_color(t.foreground));
  }

  render() {
    const t = /** @type {Record<string, Color>} */ (theme());
    const p = this.p;
    /** @param {string} id @param {string} label @param {() => void} click */
    const button = (id, label, click, primary = false, disabled = false) =>
      Button.new(id).disabled(disabled).accessibility_label(label).tooltip(label).h(32).min_w(0).px(14).rounded(7).text_size(12.5)
        .bg(primary && !disabled ? t.solid : t.raised)
        .text_color(disabled ? t.dim : primary ? t.solid_foreground : t.foreground)
        .border_1().border_color(t.popover).focus((s) => s.border_color(t.accent))
        .when(!disabled, (el) => el.cursor_pointer().hover((s) => s.opacity(0.88)))
        .on_click(click).child(div().min_w(0).truncate().child(label));
    const size = overlaySize(this.openingSize);
    this.openingSize ??= size;
    const short = size.height < 190;
    const root = v_flex().id("repo-finish").size_full().min_h(0).p(short ? 4 : 20).gap(short ? 4 : 14).text_size(13)
      .accessibility_label("Commit changes")
      .bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        this.cancel();
        cx.stop_propagation();
      })
      .when(!short, (el) => el.child(h_flex().items_center().child(div().flex_1().text_size(15).font_semibold().child("Commit changes"))
        .child(Button.new("esc").accessibility_label("Close").px(7).rounded(5).border_1().border_color(t.border)
          .text_size(11).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover)).focus((s) => s.border_color(t.accent))
          .on_click(() => this.cancel()).child("Esc"))));
    if (!p.command && !checking()) return root.child(div().child("Select a branch in the Workbench layout."));
    const { label, detail, error, request } = this.selection();
    const counts = `${files(p.files)} · ${p.staged} staged · ${p.untracked} untracked`;
    const form = v_flex().id("review-form").flex_1().min_h(0).pr(10).overflow_y_scrollbar().mode("always").track_scroll(this.scroll).gap(short ? 4 : 14)
      .child(h_flex().gap(8).items_center().flex_none()
        .child(svg("mods/workspace-chrome/git-branch.svg").size(14).flex_none().text_color(t.muted))
        .child(h_flex().id("checkout").flex_1().min_w(100).gap(8).font_semibold().tooltip(`${p.path}\n${p.branch}`)
          .child(div().min_w(0).truncate().child(p.path ?? ""))
          .child(div().flex_none().text_color(t.muted).child("›"))
          .child(div().min_w(0).truncate().child(p.branch ?? "")))
        .child(div().min_w(0).truncate().tooltip(counts).text_size(12).child(counts)))
      .child(this.options(t))
      .child(this.paths(t))
      .when(this.action === "pr", (el) => el.child(this.field(t, "New branch", this.branch)))
      .child(this.field(t, this.action === "pr" ? "Commit message and PR title" : "Commit message", this.message))
      .child(div().flex_none().text_size(12).text_color(error ? t.blocked : t.muted).child(error || detail));
    return root.child(form)
      .child(h_flex().flex_none().justify_end().gap(8)
        .child(button("cancel", "Cancel", () => this.cancel()))
        .child(button("confirm", label, () => this.confirm(), true, !request)));
  }
}

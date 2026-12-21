// Asks before the sidebar's git runs something that can surprise, e.g. "Pull
// into main while 1 agent works there?". A clone of Herdr's confirm mod,
// under the Apache License 2.0 in LICENSE, opened as a dialog with props {
// title, detail, lines, verb, destructive, command: { name, args } }: see
// confirmView in model.js. Enter runs the primary button's command, but not
// while held, and Esc cancels.

import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, props, closeOverlay, theme } from "herdr";
import { confirmView, primaryColors, confirmKey } from "./model.js";
import { overlaySize } from "./popup.js";

/** @import { Color, Context } from "gpui-kit" */

export default class RepoConfirm extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.openingSize = overlaySize();
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  yes() {
    /** @type {{overlay: string, command: {name: string, args?: Record<string, unknown>}}} */
    const p = props();
    closeOverlay(p.overlay);
    run(p.command.name, p.command.args ?? {});
  }

  render() {
    const t = /** @type {Record<string, Color>} */ (theme());
    const { title, detail, lines, verb, destructive } = confirmView(props());
    const primary = primaryColors(t, destructive);
    const { width, height } = overlaySize(this.openingSize);
    const compact = height < 180 || width < 300;
    /** @param {string} id @param {string} label @param {Color} bg @param {Color} fg @param {() => void} onClick */
    const button = (id, label, bg, fg, onClick) =>
      h_flex().id(id).h(32).px(compact ? 4 : 14).items_center().rounded(8).border_1().border_color(id === "no" ? t.input : bg).bg(bg).text_color(fg).cursor_pointer().hover((s) => s.opacity(0.88)).on_click(onClick).child(label);
    const heading = h_flex().flex_none().items_center()
      .child(div().flex_1().text_size(15).font_semibold().text_color(t.foreground).child(title))
      .child(div().text_size(11).text_color(t.dim).child("Esc"));
    return v_flex()
      .id("repo-confirm")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        const key = confirmKey(e);
        if (!key) return;
        if (key === "yes") this.yes();
        if (key === "no") closeOverlay(props().overlay);
        cx.stop_propagation();
      })
      .size_full()
      .min_h(0)
      .p(compact ? 4 : 18)
      .gap(compact ? 4 : 12)
      .rounded(8)
      .bg(t.popover)
      .text_size(13)
      .when(!compact, (el) => el.child(heading))
      .child(
        v_flex()
          .id("repo-confirm-detail")
          .flex_1()
          .min_h(0)
          .gap(6)
          .overflow_y_scrollbar()
          .text_color(t.muted)
          .when(compact, (el) => el.child(heading))
          .child(div().flex_none().child(detail))
          .children(lines.map((line) => div().flex_none().truncate().text_color(t.foreground).child(line))),
      )
      .child(
        h_flex()
          .flex_none()
          .justify_end()
          .gap(8)
          .text_size(12)
          .child(button("no", "Cancel", t.raised, t.foreground, () => closeOverlay(props().overlay)))
          .child(button("yes", verb, primary.bg, primary.fg, () => this.yes())),
      );
  }
}

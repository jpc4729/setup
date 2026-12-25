import { div, svg } from "gpui-kit";
import { EditorState, h_flex } from "gpui-base";
import { theme } from "herdr";

/** @import { Color, Context, Element, KeyEvent, Role } from "gpui-kit" */
/** @typedef {(cx: Context) => void} Action */
/** @typedef {{tooltip?: string, primary?: boolean, disabled?: boolean, role?: Role, input?: Pick<import("gpui-base").InputState, "focus" | "on">, group?: string, reveal?: () => void, icon?: string, menu?: boolean}} Options */

export function readerState(value = "") {
  return EditorState.new({ value, readonly: true, soft_wrap: true, line_numbers: false, folding: false, font_size: 13 });
}

// One focus path for the window. Keep a stable control ID across reflow and
// give native text fields their own keyboard while they are active.
export class UI {
  /** @param {Context} cx */
  constructor(cx) {
    this.handle = cx.focus_handle();
  }

  focused = "";
  // Draw the focus ring only while the keyboard is in use. Text fields always show it.
  keyboard = false;
  fields = new WeakSet();
  /** @type {Map<string, Options & {action: Action}>} */
  controls = new Map();

  begin() {
    this.t = /** @type {Record<string, Color>} */ (theme());
    this.controls.clear();
  }

  /** @param {string} id */
  focus(id) {
    this.focused = id;
    const control = this.controls.get(id);
    if (control?.input) control.input.focus();
    else this.handle.focus();
    control?.reveal?.();
  }

  /** @param {string} id @param {Element} element @param {Action} action @param {Options} [options] */
  bind(id, element, action, options = {}) {
    const { t } = this;
    const { input, disabled, tooltip, role } = options;
    const ring = this.focused === id && !disabled && (this.keyboard || !!input);
    element.id(id).border_1().border_color(ring ? t.accent : input ? t.input : "#00000000")
      .on_mouse_down("left", (_e, cx) => {
        cx.stop_propagation();
        this.keyboard = false;
        if (!disabled && this.controls.has(id)) this.focus(id);
        cx.notify();
      });
    if (tooltip) element.accessibility_label(tooltip).tooltip(tooltip);
    if (!input) element.role(role ?? "button");
    if (disabled) return element.text_color(t.muted);
    this.controls.set(id, { ...options, action });
    if (id === this.focused && !input) element.aria_active_descendant();
    if (input) {
      if (!this.fields.has(input)) {
        this.fields.add(input);
        input.on("focus", (_e, cx) => {
          if (this.controls.get(id)?.input !== input || this.focused === id) return;
          this.focused = id;
          cx.notify();
        });
      }
      return element;
    }
    return element.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => {
      cx.stop_propagation();
      if (!this.controls.has(id)) return;
      this.focus(id);
      action(cx);
      cx.notify();
    });
  }

  /** @param {string} id @param {string} label @param {Action} action @param {Options} [options] */
  button(id, label, action, options = {}) {
    const { t } = this;
    const { icon, menu, disabled } = options, primary = options.primary && !disabled;
    const color = disabled ? t.muted : primary ? t.solid_foreground : t.foreground;
    const button = h_flex().min_w(0).h(29).px(9).gap(5).items_center().justify_center().rounded(6).text_size(12.5)
      .bg(primary ? t.solid : t.raised).text_color(color)
      .when(!!icon, (el) => el.child(svg(icon).size(13).flex_none().text_color(color)))
      .when(!!label, (el) => el.child(div().min_w(0).truncate().child(label)))
      .when(!!menu, (el) => el.child(svg("mods/workspace-chrome/chevron-down.svg").size(12).flex_none().text_color(t.muted)));
    return this.bind(id, button, action, { tooltip: label, ...options });
  }

  /** @param {KeyEvent} event @param {Context} cx */
  key(event, cx) {
    const { key } = event, active = this.controls.get(this.focused);
    if (!active) return false;
    let ids = [...this.controls.keys()], step;
    if (key === "tab") {
      step = event.modifiers.shift ? -1 : 1;
      const row = active.group === "results" ? this.focused : ids.find((id) => this.controls.get(id).group === "results");
      ids = ids.filter((id) => id === row || this.controls.get(id).group !== "results");
    } else if (active.input) {
      return false;
    } else if (key === "enter" || key === "space") {
      if (!event.is_held) active.action(cx);
      return true;
    } else if (active.group && (active.group === "tabs" ? ["left", "right"] : ["up", "down"]).includes(key)) {
      ids = ids.filter((id) => this.controls.get(id).group === active.group);
      step = key === "up" || key === "left" ? -1 : 1;
    } else return false;
    this.focus(ids[(ids.indexOf(this.focused) + step + ids.length) % ids.length]);
    return true;
  }
}

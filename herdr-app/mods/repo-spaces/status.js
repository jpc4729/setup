// SVG paths are relative to the Herdr home.
import { div, image, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { ROW_HEIGHT } from "./layout.js";

/** @import { Program, Status } from "herdr" */
/** @import { Machine } from "./live.js" */
/** @typedef {Record<string, import("gpui-kit").Color>} Palette */

const GLYPHS = { blocked: "message-square-warning", done: "circle-check", working: "activity", idle: "moon" };
/** @type {Record<Status, import("gpui-kit").Color>} */
const COLORS = { blocked: "#F14C4C", done: "#23D18B", working: "#BD93F9", idle: "#A6A7AA" };

/** @param {string} name @param {number} [size] */
export const symbol = (name, size = 12) => svg(`mods/repo-spaces/icons/${name}.svg`).size(size).flex_none();

/** @param {Status | null} status @param {string} [fallback] */
export const stateIcon = (status, fallback = "circle-help") =>
  symbol(GLYPHS[status] ?? fallback).text_color(COLORS[status] ?? COLORS.idle);

// Herdr supplies either a tintable glyph or a full-color picture. Keep titles aligned without an icon.
/** @param {Program} program @param {import("gpui-kit").Color} tint @param {number} [size] */
export function logo(program, tint, size = 13) {
  if (!program?.icon) return div().w(size).flex_none();
  return program.tint ? svg(program.icon).size(size).flex_none().text_color(tint) : image(program.icon).size(size).flex_none();
}

/** @param {Status | null} status */
export const dot = (status) => symbol(`dot-${status ?? "unreported"}`, 12)
  .text_color(!status || status === "idle" ? "#858585" : COLORS[status]);

/** @param {number} count */
export const number = (count) => div().flex_none().min_w(9).text_center().text_size(11).font_medium()
  .text_color("#CCCCCC").child(count > 99 ? "99+" : String(count));

/** @param {number} n @param {string} noun */
export const total = (n, noun) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** @param {Machine[]} offline @param {boolean} rail @param {Palette} t @param {(index: number) => boolean} [visible] */
export function machineRows(offline, rail, t, visible) {
  return offline.map(({ name, layout }, index) => {
    const loading = layout === "loading";
    const state = loading ? "Loading" : "Unavailable";
    const tip = `${name} · ${state}`;
    const row = h_flex().id(`machine-${name}`).h(ROW_HEIGHT).flex_none().role("group").accessibility_label(tip);
    if (visible && !visible(index)) return row;
    return row.items_center().gap(5).text_size(12).tooltip(tip)
      .when(rail, (el) => el.justify_center())
      .when(!rail, (el) => el.px(6))
      .child(symbol("server").text_color(t.muted))
      .when(!rail, (el) => el.child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(name)))
      .child(symbol(loading ? "loader" : "cloud-off").text_color("#A6A7AA"))
      .when(!rail, (el) => el.child(div().flex_none().text_color("#A6A7AA").child(state)));
  });
}

// The Mac's vitals on one sidebar line, such as `CPU 23%  RAM 18/36 GB  Disk
// 412 GB free`, in the sidebar's small dim text: a value turns to the blocked
// color at high use, and the tooltip has the exact numbers. Below 260 px the
// line is short (`RAM 18/36G`, `Disk 412G`), and in the rail it is three bars.
// One cheap command reads them every 5 s while the window shows; the data is in
// model.js.

import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, layout, theme, window, checking } from "herdr";
import { SCRIPT, parse, parts, tip, form } from "./model.js";

/** @import { Color, Context } from "gpui-kit" */
/** @typedef {{id?: string, size?: {px?: number}, children?: LayoutNode[]}} LayoutNode */

const EVERY = 5000;

/** @param {LayoutNode} node @param {string} id @returns {LayoutNode | null} */
function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

const sidebarWidth = () => find(/** @type {LayoutNode} */ (layout()), "sidebar")?.size?.px ?? Infinity;

// A part's use as a bar 14 px high, for the rail.
/** @param {ReturnType<typeof parts>[number]} p @param {Record<string, Color>} t */
const bar = (p, t) => v_flex().w(4).h(14).flex_none().justify_end().rounded(2).overflow_hidden().bg(t.hover)
  .child(div().w_full().h(Math.max(1, Math.round(14 * Math.min(1, p.use)))).bg(p.warn ? t.blocked : t.dim));

export default class Vitals extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.vitals = null;
    this.error = null;
    this.running = false;
    if (checking()) return;
    this.refresh(cx);
    cx.timer.every(EVERY, (cx) => this.refresh(cx));
  }

  // Reads the vitals again, unless a read is still running or the window is hidden.
  /** @param {Context} cx */
  refresh(cx) {
    if (this.running || window()?.visible === false) return;
    this.running = true;
    cx.spawn(async (cx) => {
      try {
        const r = await exec("/bin/sh", ["-c", SCRIPT], { timeout: EVERY });
        this.vitals = r.code === 0 ? parse(r.stdout) : null;
        this.error = this.vitals ? null : `The vitals command failed: ${r.code === 0 ? "unexpected output" : r.stderr.trim() || `exit ${r.code}`}`;
      } catch (e) {
        this.vitals = null;
        const message = e && typeof e === "object" && "message" in e ? e.message : null;
        this.error = `The vitals command failed: ${message ?? e}`;
      } finally {
        this.running = false;
      }
      cx.notify();
    });
  }

  render() {
    const t = /** @type {Record<string, Color>} */ (theme());
    const shape = form(sidebarWidth());
    const row = h_flex().id("vitals").size_full().items_center().text_size(11.5).text_color(t.dim)
      .when(shape === "bars", (el) => el.justify_center().gap(3))
      .when(shape !== "bars", (el) => el.px(16).gap(10).border_t(1).border_color(t.border));
    if (!this.vitals) return row.tooltip(this.error ?? "Reading CPU, RAM and disk").child(this.error ? "–" : "");
    const ps = parts(this.vitals);
    if (shape === "bars") return row.tooltip(tip(this.vitals)).children(ps.map((p) => bar(p, t)));
    // The last part gives way first when the line is too long.
    return row.tooltip(tip(this.vitals)).children(ps.map((p, i) => div().min_w(0).truncate()
      .when(i < ps.length - 1, (el) => el.flex_none())
      .when(p.warn, (el) => el.text_color(t.blocked)).child(p[shape])));
  }
}

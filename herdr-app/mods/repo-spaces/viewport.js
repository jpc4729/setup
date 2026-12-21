import { checking, settings, window as appWindow } from "herdr";
import { ROW_HEIGHT } from "./layout.js";

/** @import { Context } from "gpui-kit" */
/** @import { ScrollHandle } from "gpui-base" */

// ScrollHandle reports script pixels after layout. Before the first
// measurement the whole window is an upper bound on the list height.
export class RowViewport {
  first = 0;
  end = checking() ? 0 : Math.ceil(window.viewport_size().height / (Number(settings().zoom) || 1) / ROW_HEIGHT);
  count = 0;
  /** @type {import("gpui-kit").Task} */
  pending = null;
  hovered = false;

  /** @param {number} index */
  includes(index) {
    return index >= this.first && index < this.end;
  }

  // Wheel, resize, scrollbar drag and reveal can all arrive before layout.
  // Coalesce them, then watch until scrolling settles. A scrollbar can take
  // the press itself, so also check while the pointer is over a long list.
  /** @param {ScrollHandle} scroll @param {Context} cx @param {number} delay */
  watch(scroll, cx, delay = 16) {
    if (checking() || (this.pending && this.delay <= delay)) return;
    this.pending?.cancel();
    this.delay = delay;
    this.pending = cx.timer.after(delay, (cx) => {
      this.pending = null;
      const height = appWindow()?.visible && scroll.viewport_size().height;
      if (!height) {
        // A reveal or shrink can settle while hidden. Remeasure on return
        // even if the row count and the viewport dimensions still match.
        this.count = -1;
        return;
      }
      const y = scroll.offset().y;
      // Allow a few rows for the next frame of a wheel gesture.
      const first = Math.max(0, Math.floor(y / ROW_HEIGHT) - 3);
      const end = Math.ceil((y + height) / ROW_HEIGHT) + 3;
      if (first !== this.first || end !== this.end) {
        this.first = first;
        this.end = end;
        cx.notify();
        this.watch(scroll, cx);
      } else if (this.hovered && this.count * ROW_HEIGHT > height) {
        this.watch(scroll, cx, 80);
      }
    });
  }
}

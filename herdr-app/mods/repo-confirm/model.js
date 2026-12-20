// The data of the repo-confirm dialog, with no UI and no herdr import, so that
// node can test it.

/** @import { Color } from "gpui-kit" */

// Ink on the blocked color: the theme names no foreground for it, and its
// red reads in light and dark themes alike.
const DANGER_INK = "#ffffff";

// What the dialog shows for its props: `title` asks the question, `detail`
// says in one sentence what runs, `lines` holds one line each (an agent that
// works there), `verb` names the primary button and `destructive` marks an
// action that throws work away.
/** @param {{title?: string, detail?: string, lines?: string[], verb?: string, destructive?: boolean} | null} p */
export function confirmView(p) {
  return {
    title: p?.title || "Are you sure?",
    detail: p?.detail ?? "",
    lines: p?.lines ?? [],
    verb: p?.verb || "Confirm",
    destructive: p?.destructive === true,
  };
}

// The primary button's background and text in the theme `t`: the blocked
// color for a destructive action, else Herdr's primary button.
/** @param {Record<string, Color>} t @param {boolean} destructive @returns {{bg: Color, fg: Color}} */
export function primaryColors(t, destructive) {
  return destructive ? { bg: t.blocked, fg: DANGER_INK } : { bg: t.solid, fg: t.solid_foreground };
}

// What the key event `e` does: "yes" runs the primary button's command, "no"
// cancels, "held" is an Enter that repeats while held down, which the dialog
// swallows so that holding Enter on a menu item cannot confirm at once, and
// null leaves the key to others.
/** @param {{key: string, is_held?: boolean}} e */
export function confirmKey(e) {
  if (e.key === "enter") return e.is_held ? "held" : "yes";
  return e.key === "escape" ? "no" : null;
}

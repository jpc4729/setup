// The terminal that a file's tab stands for, because the tab has no folder of
// its own: Files and Changes show the terminal's folder, and the branch button,
// Notes and Stickies use its branch. All mods share one memory of it.
import { focused, panes, spaces } from "herdr";

const EDITOR = "repo-editor";

/** @import { PaneInfo, SpaceInfo } from "herdr" */
/** @typedef {{ cwd: string, on: string | null, space?: string }} Place */

/** The pane of the last focused terminal of each space. @type {Map<string, string>} */
const last = (/** @type {any} */ (globalThis))[Symbol.for("repo-files.terminals")] ??= new Map();

/** How many folders two paths share. @param {string} a @param {string} b */
function commonFolders(a, b) {
  const [x, y] = [a.split("/"), b.split("/")];
  const end = x.findIndex((name, i) => name !== y[i]);
  return end < 0 ? x.length : end;
}

/** The space's last focused terminal. After a restart, the one nearest to the shown file. @param {SpaceInfo | undefined} space @returns {PaneInfo | undefined} */
function lastTerminal(space) {
  const all = panes(), tabs = space?.tabs ?? [];
  const terminals = tabs.flatMap((tab) => all.filter((p) => p.tab === tab.id && p.terminal && p.cwd));
  const shown = tabs.find((tab) => tab.active)?.id;
  const file = all.find((p) => p.tab === shown && p.mod === EDITOR)?.name ?? "";
  const path = file.slice(file.indexOf("/")); // as keyPath() in repo-editor/open.js
  return terminals.find((p) => p.pane === last.get(space.id))
    ?? terminals.sort((a, b) => commonFolders(path, b.cwd) - commonFolders(path, a.cwd))[0];
}

/** The folder that Files and Changes show. @returns {Place} */
export function location() {
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : undefined;
  if (space && pane?.terminal) last.set(space.id, pane.pane);
  // A terminal in the layout can be on another machine than the space.
  const layoutTerminal = f?.pane === null && f.cwd ? f.terminal : null;
  const on = layoutTerminal ? (layoutTerminal.includes("/") ? layoutTerminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || lastTerminal(space)?.cwd || space?.folder, on, space: space?.id };
}

/** The active tab's terminal, or for a file's tab the space's last one. @param {SpaceInfo | undefined} space */
export function activeTerminal(space) {
  location(); // remember it, also while the panels are hidden
  const tab = space?.tabs.find((t) => t.active);
  const pane = tab && panes().find((p) => p.tab === tab.id && p.focused);
  if (pane?.mod === EDITOR) return lastTerminal(space);
  return pane?.terminal && pane.cwd ? pane : undefined;
}

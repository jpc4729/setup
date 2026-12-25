// What the tab bar adds for files: their names, icons and unsaved edits, and
// the commands open-file and reopen-file.
import { div, svg } from "gpui-kit";
import { nextCommand, notify, pickFiles, settings, shared, spaces } from "herdr";
import { fileIcon } from "./icons.js";
import { DIRTY, EDITOR, baseName, errorMessage, keyPath, keyPlace, openFile } from "./open.js";

/** @import { AsyncContext, Color } from "gpui-kit" */
/** @import { PaneInfo, TabInfo } from "herdr" */
/** `folder` tells files with the same name apart. @typedef {{ name: string, place: string, folder?: string }} TabFile */

/** The last `depth` folders above a file. @param {string} place @param {number} depth */
const folders = (place, depth) => place.split("/").slice(-1 - depth, -1).join("/");

/**
 * The file of each tab that shows one, by the tab's id. `lead` gives a tab's
 * main pane. A pane gets its file's key a moment after its tab opens with the
 * file's name.
 * @param {TabInfo[]} tabs @param {(tab: TabInfo) => PaneInfo | undefined} lead @returns {Map<string, TabFile>}
 */
export function tabFiles(tabs, lead) {
  /** @type {Map<string, TabFile>} */
  const files = new Map();
  for (const tab of tabs) {
    const pane = lead(tab);
    if (pane?.mod === EDITOR) files.set(tab.id, pane.name ? { name: baseName(keyPath(pane.name)), place: keyPlace(pane.name) } : { name: tab.name, place: tab.name });
  }
  // A tab that the person renamed needs no folder.
  const named = tabs.filter((tab) => files.has(tab.id) && (!tab.named || tab.name === files.get(tab.id).name)).map((tab) => files.get(tab.id));
  for (const file of named) {
    const twins = named.filter((other) => other !== file && other.name === file.name && other.place !== file.place);
    if (!twins.length) continue;
    let depth = 1;
    while (depth < file.place.split("/").length && twins.some((twin) => folders(twin.place, depth) === folders(file.place, depth))) depth++;
    file.folder = folders(file.place, depth);
  }
  return files;
}

// A split tab counts each of its files: closing the tab closes them all.
/** @param {PaneInfo[]} onTab */
export function unsaved(onTab) {
  const files = /** @type {Record<string, boolean>} */ (shared(DIRTY));
  return onTab.some((p) => p.mod === EDITOR && files?.[p.name]);
}

// Seti glyphs have wide margins: at 1.5 times the text they fill the place of a program's icon.
/** @param {string} name */
export function fileGlyph(name) {
  const { path, color } = fileIcon(name, Boolean(settings().dark));
  return div().size(14).flex_none().flex().items_center().justify_center().child(svg(path).size(19).flex_none().text_color(color));
}

// Larger than an agent's 6 px status dot, and never in a status color.
/** @param {Color} ink */
export const unsavedDot = (ink) => div().size(8).rounded(4).flex_none().bg(ink);
/** @param {string} id @param {Color} ink */
export const unsavedMark = (id, ink) => unsavedDot(ink).id(`unsaved-${id}`).accessibility_label("Unsaved edits").tooltip("Unsaved edits");

/** Runs open-file and reopen-file for as long as the tab bar is there. @param {AsyncContext} cx */
export async function fileCommands(cx) {
  let picking = false;
  /** @param {string | null} space @param {AsyncContext} cx */
  async function pickFile(space, cx) {
    if (picking) return;
    picking = true;
    try {
      const paths = await pickFiles({ prompt: "Open", multiple: false });
      if (paths?.length) cx.spawn((cx) => openFile({ path: paths[0], space }, cx));
    } catch (e) {
      notify({ level: "error", title: "Cannot open a file", body: errorMessage(e) });
    } finally {
      picking = false;
    }
  }
  for (;;) {
    const command = await nextCommand();
    // The person can go to another space while the picker is open.
    const space = spaces().find((s) => s.active)?.id ?? null;
    if (command === "open-file") cx.spawn((cx) => pickFile(space, cx));
    const [, path] = /^reopen-file:(.+)/.exec(command) ?? [];
    if (path) cx.spawn((cx) => openFile({ path: JSON.parse(path), space }, cx));
  }
}

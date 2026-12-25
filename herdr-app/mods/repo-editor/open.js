// Opens a file in its own tab, or shows the tab that has it. Other mods link
// to this module, so it draws nothing. The pane's name is the file's key.
import { exec, home, notify, panes, run, setShared, shared } from "herdr";

/** @import { AsyncContext } from "gpui-kit" */
/** @typedef {{ id: string, key: string, before: string[], until: number }} Claim */

export const EDITOR = "repo-editor";
// Shared: file key to true for each file with unsaved edits, open or closed.
export const DIRTY = "repo-editor.dirty";
const OPENING = "repo-editor.opening";
const OPEN_LIMIT = 5000;

// Herdr's errors that the person can meet, and what to do about them.
/** @type {[RegExp, string][]} */
const ERRORS = [
  [/valid UTF-8/, "This is not a UTF-8 text file. Open it in another app."],
  [/exceeds 1 MiB/, "Herdr edits text up to 1 MiB. Use another app for this file."],
  [/Permission denied/, "You do not have permission. Check the permissions of the file and its folder."],
  [/over the \d+-byte limit/, "They are too large to keep. Save the file."],
];

/** @param {unknown} error */
export function errorMessage(error) {
  const text = error instanceof Error ? error.message : String(error);
  const known = ERRORS.find(([pattern]) => pattern.test(text));
  return known ? known[1] : text.replace(/^`herdr\.\w+`: /, "").replace(/ \(os error \d+\)$/, "");
}

/** @param {string} path */
export const baseName = (path) => path.slice(path.lastIndexOf("/") + 1);

// The file's name comes first, so that it still shows where a long key is cut off.
// Herdr trims a pane's name, so the key has no outer spaces.
/** @param {string} path @param {string | null} [on] */
export const fileKey = (path, on) => `${baseName(path).trim()} · ${on ? `${on}:` : ""}${path}`.trim();

// Neither a file's name nor a machine's has a slash, so the first one starts the path.
/** @param {string} key */
export const keyPath = (key) => key.slice(key.indexOf("/"));

/** Where a key's file is, as a person reads it. @param {string} key */
export function keyPlace(key) {
  const path = keyPath(key), name = `${baseName(path).trim()} · `;
  if (key.slice(name.length) !== path) return key.slice(name.length); // on another machine
  return path.startsWith(`${home()}/`) ? `~${path.slice(home().length)}` : path;
}

/** Whether a pane still has the name that openFile gave it. @param {string | null} name */
export const isKey = (name) => Boolean(name?.startsWith(`${baseName(keyPath(name)).trim()} · `));

/** @param {string} path @param {string | null} on */
async function realPath(path, on) {
  const { code, stdout } = await exec("realpath", [path], { on });
  if (code === 0) return stdout.replace(/\n$/, "");
  // A deleted file with unsaved edits must still open, to give them back.
  const drafts = /** @type {Record<string, boolean>} */ (shared(DIRTY));
  if (drafts?.[fileKey(path, on)]) return path;
  throw Error("This file no longer exists.");
}

// A new pane has no name and does not say which file it shows. So one file
// opens at a time, in all mods: a shared claim holds the key that the next
// new pane gets. Each waiting call can name that pane, so a caller that
// closes halfway leaves no second tab, and its claim expires.
/** @param {{ path: string, on?: string | null, space?: string | null }} file @param {AsyncContext} cx */
export async function openFile({ path, space, ...file }, cx) {
  const name = baseName(path), on = file.on || null;
  /** @type {string} */
  let real;
  try {
    real = await realPath(path, on);
  } catch (e) {
    notify({ level: "error", title: `Cannot open ${name}`, body: errorMessage(e) });
    return;
  }
  const key = fileKey(real, on);
  // A pane that the person just renamed gets its key back within 500 ms.
  for (let i = 0; i < 30 && panes().some((p) => p.mod === EDITOR && p.name && !isKey(p.name)); i++) await cx.sleep(20);
  let first = true, mine = "";
  /** The new pane that this call named. @type {{ pane: string, key: string } | null} */
  let renamed = null;
  for (;;) {
    const editors = panes().filter((p) => p.mod === EDITOR);
    let claim = /** @type {Claim | null} */ (shared(OPENING));
    if (claim && editors.some((p) => p.name === claim.key)) {
      setShared(OPENING, null);
      claim = null;
    }
    const open = editors.find((p) => p.name === key);
    if (open) {
      // A tab that opened during the wait has already been shown. The person
      // may have opened another file since.
      if (first) {
        run("tab.select", { id: open.tab });
        run("pane.focus", { pane: open.pane }); // in a split, another pane can have the focus
      }
      return;
    }
    // The person can close the new tab at once.
    if (renamed?.key === key && !editors.some((p) => p.pane === renamed.pane)) {
      if (claim?.key === key) setShared(OPENING, null);
      return;
    }
    if (mine && claim?.id !== mine) return; // another call saw the name and cleared the claim
    const expired = !claim || Date.now() > claim.until;
    const fresh = claim && editors.find((p) => !p.name && !claim.before.includes(p.pane));
    if (fresh && fresh.pane !== renamed?.pane) {
      renamed = { pane: fresh.pane, key: claim.key };
      // An old claim needs time for the name to show.
      if (expired) setShared(OPENING, { ...claim, until: Date.now() + OPEN_LIMIT });
      run("pane.rename", { pane: fresh.pane, name: claim.key });
    } else if (expired && mine) {
      setShared(OPENING, null);
      notify({ level: "error", title: `Cannot open ${name}`, body: "Herdr did not open a tab for it." });
      return;
    } else if (expired) {
      mine = `${Date.now()}-${Math.random()}`;
      setShared(OPENING, { id: mine, key, before: editors.map((p) => p.pane), until: Date.now() + OPEN_LIMIT });
      // localStorage goes by the text of the props, and a restart sorts their
      // names. Only a local file has a draft, so it gets one prop.
      const props = on ? { on, path: real } : { path: real };
      run("tab.new", { mod: EDITOR, props, name, ...(space ? { space } : {}) });
    }
    first = false;
    await cx.sleep(20);
  }
}

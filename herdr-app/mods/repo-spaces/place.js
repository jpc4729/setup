/** @import { PaneInfo, SpaceInfo } from "herdr" */
/** @typedef {Pick<SpaceInfo, "id" | "name"> & Partial<SpaceInfo>} Space */

// Herdr names an unnamed space after its first terminal's repo or folder.
// Use the first match below home so atlas/atlas/models stays under atlas.
// Later terminals can share this root, but never inherit home as a root.
/** @param {SpaceInfo} space @param {PaneInfo | null} first @param {Set<string>} roots @param {string} home */
export function addSpaceRoot(space, first, roots, home) {
  if (space.machine || space.named) return null;
  const cwd = first?.cwd || space.folder;
  if (!cwd) return null;
  const parts = cwd.split("/");
  const at = parts.indexOf(space.name, cwd.startsWith(`${home}/`) ? home.split("/").length : 1);
  const root = at > 0 ? parts.slice(0, at + 1).join("/") : cwd;
  if (root && root !== home) roots.add(root);
  return root;
}

// Check the nearest ancestor first, without scanning the other spaces' roots.
/** @param {string} cwd @param {Set<string>} roots */
function knownRoot(cwd, roots) {
  let dir = cwd;
  while (!roots.has(dir)) {
    const slash = dir.lastIndexOf("/");
    if (slash <= 0) return cwd;
    dir = dir.slice(0, slash);
  }
  return dir;
}

// A checkout in src groups by owner, repo and folder. Other local folders
// group by root and branch. Remote spaces and spaces without a folder stay separate.
/**
 * @param {{cwd: string | null, root?: string | null, branch?: string | null}} e
 * @param {Space} s
 * @param {{src: string, home: string, roots: Set<string>}} context
 */
export function placeOf(e, s, { src, home, roots }) {
  if (s.machine || !e.cwd) return { key: `id:${s.id}`, label: s.name, path: s.machine ? e.cwd : null, machine: s.machine ?? "" };
  const parts = e.cwd.startsWith(src) ? e.cwd.slice(src.length).split("/") : [];
  if (parts[0] && parts[1] && parts[2]) {
    const repo = `${parts[0]}/${parts[1]}`;
    return { repo, name: parts[1], key: `repo:${repo}/${parts[2]}`, label: parts[2], path: `${src}${repo}/${parts[2]}`, machine: "" };
  }
  const root = s.named ? e.cwd : e.root ?? knownRoot(e.cwd, roots);
  return { key: `dir:${root}:${e.branch ?? ""}`, label: root === home ? "~" : root.split("/").pop() || root, path: root, machine: "" };
}

// Drop the status glyph or spinner and the separator before a title.
/** @param {string} s */
export const clean = (s) => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

// Check for a path before cleaning can strip the leading slash or tilde.
/** @param {string} title @param {string} terminal */
export function terminalTitle(title, terminal) {
  const path = /^[~/]|^[A-Za-z]:\\/.test((title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const live = clean(title);
  return path || live.includes("@") || live === terminal ? "" : live;
}

// Remote rows show the space name, which is not a folder suffix.
/** @param {{path: string | null, machine: string, label: string}} place */
export function folderLabel(place) {
  return place.path && !place.machine ? place.label : null;
}

// Drop the first matching suffix only if the title still has text.
/** @param {string} title @param {(string | null)[]} names */
export function withoutPlace(title, names) {
  for (const name of names) {
    if (!name) continue;
    const suffix = ` | ${name}`;
    if (title.endsWith(suffix)) return title.slice(0, -suffix.length).trimEnd() || title;
  }
  return title;
}

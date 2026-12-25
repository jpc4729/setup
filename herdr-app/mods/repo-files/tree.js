// What Git's status means for a tree of files, and the order of its rows.

/** Conflicted, modified, added, untracked or deleted. @typedef {"!" | "M" | "A" | "U" | "D"} Letter */

// A folder shows the highest one below it. As in VS Code, a deleted file does
// not color the folders above it.
/** @type {Record<Letter, number>} */
const RANK = { "!": 4, M: 3, A: 2, U: 2, D: 1 };
const CONFLICTS = new Set(["DD", "AU", "UD", "UA", "DU", "AA", "UU"]);
const LIMIT = 5000;

// As in VS Code, a change after `git add` counts, not the one before it.
/** @param {string} xy The two status letters: the index, then the folder @returns {Letter} */
export function gitLetter(xy) {
  if (xy === "??") return "U";
  if (CONFLICTS.has(xy)) return "!";
  const last = xy[1] === " " ? xy[0] : xy[1];
  return last === "A" || last === "D" ? last : "M"; // " A" is from git add --intent-to-add
}

/** @param {string} path @returns {[string, string]} The folder and the name */
function split(path) {
  const slash = path.lastIndexOf("/");
  return [path.slice(0, slash) || "/", path.slice(slash + 1)]; // a nested repository ends in a slash
}

/**
 * The letter of each path and of each folder above it, and what is gone from
 * each folder: a name, and whether it was a folder. All paths are real and full,
 * with composed accents (NFC): Git reports those even if the disk has é in two parts.
 * @param {{ root: string, status: string }[]} repos Each repository and its `git status --porcelain=v1 -z`
 * @param {string} top The folder that the tree shows
 */
export function treeState(repos, top) {
  top = top.normalize("NFC");
  /** @type {Map<string, Letter>} */
  const letters = new Map();
  /** @type {Map<string, Map<string, boolean>>} */
  const gone = new Map();
  for (const repo of repos) {
    const root = repo.root.normalize("NFC"), status = repo.status.normalize("NFC");
    const base = root.endsWith("/") ? root : `${root}/`;
    // The tree can start above or below the repository.
    const end = base.startsWith(top.endsWith("/") ? top : `${top}/`) ? top : root;
    /** @type {Set<string>} */
    const missing = new Set();
    for (const entry of status.split("\0").filter(Boolean).slice(0, LIMIT)) {
      const xy = entry.slice(0, 2), letter = gitLetter(xy);
      const path = base + entry.slice(3);
      // The folders above a path never rank lower than it, so stop at the first that does not change.
      for (let p = path; p.length > end.length && !(RANK[letters.get(p)] >= RANK[letter]); [p] = split(p)) {
        letters.set(p, letter);
        if (letter === "D") break;
      }
      if (xy.includes("D")) missing.add(path);
      // Git lists a file that left only the index twice: deleted, then untracked.
      if (xy === "??") missing.delete(path);
    }
    for (const path of missing) {
      let dir = false;
      for (let p = path; p.length > end.length; dir = true) {
        const [folder, name] = split(p), names = gone.get(folder) ?? new Map();
        if (names.has(name)) break;
        gone.set(folder, names.set(name, dir));
        p = folder;
      }
    }
  }
  return { letters, gone };
}

// Herdr's localeCompare has no numeric option, so pad the numbers instead.
/** @param {string} name */
export const sortKey = (name) => name.toLowerCase().replace(/\d+/g, (n) => n.replace(/^0+(?=\d)/, "").padStart(24, "0"));

/** Folders first, then by name. @template {{ name: string, key: string, dir: boolean }} T @param {T} a @param {T} b */
export const compareEntries = (a, b) => Number(b.dir) - Number(a.dir) || a.key.localeCompare(b.key) || (a.name < b.name ? -1 : 1);

// Keeps a file's unsaved edits in localStorage. Herdr takes up to 1 MiB of
// JSON per value and 8 MiB per store, so a text goes in as parts. The head
// names the parts in use and changes last: a crash or a full store halfway
// leaves the earlier draft whole.

/** @typedef {{ base: string, text: string }} Draft */
/** The number of a write and how many parts it has. @typedef {[number, number]} Slot */
/** @typedef {{ base?: Slot, text?: Slot }} Head */

const HEAD = "draft";
// A character takes at most 6 bytes of JSON.
const PART = 128 * 1024;

/** @returns {Head | null} */
function readHead() {
  const head = localStorage.getItem(HEAD); // a missing key can be null or undefined
  return typeof head === "string" ? JSON.parse(head) : null;
}

/** @param {string} name @param {Slot} [slot] */
const keys = (name, [id, count] = [0, 0]) => Array.from({ length: count }, (_, i) => `${name}:${id}:${i}`);

/** @param {string} text */
function split(text) {
  const parts = [];
  for (let start = 0; start < text.length;) {
    let end = start + PART;
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--; // keep a surrogate pair whole
    parts.push(text.slice(start, end));
    start = end;
  }
  return parts;
}

/** @param {string} name @param {string} text @param {Slot} [old] @returns {Slot} */
function put(name, text, old) {
  const parts = split(text);
  /** @type {Slot} */
  const slot = [(old?.[0] ?? 0) + 1, parts.length];
  keys(name, slot).forEach((key, i) => localStorage.setItem(key, parts[i]));
  return slot;
}

// Removes the parts that the head does not name.
function tidy() {
  const head = readHead();
  const used = new Set([HEAD, ...keys("base", head?.base), ...keys("text", head?.text)]);
  const all = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i));
  for (const key of all) if (!used.has(key)) localStorage.removeItem(key);
}

/** @returns {Draft | null} */
export function readDraft() {
  const head = readHead();
  if (!head) return null;
  /** @param {string} name @param {Slot} [slot] */
  const join = (name, slot) => keys(name, slot).map((key) => localStorage.getItem(key)).join("");
  return { base: join("base", head.base), text: join("text", head.text) };
}

// `stored` is the draft that is there now. Its base mostly stays, so it is not
// written again.
/** @param {Draft} draft @param {Draft | null} stored */
export function writeDraft({ base, text }, stored) {
  const head = readHead();
  try {
    const next = {
      base: head && stored?.base === base ? head.base : put("base", base, head?.base),
      text: put("text", text, head?.text),
    };
    localStorage.setItem(HEAD, JSON.stringify(next));
  } finally {
    tidy();
  }
}

export const removeDraft = () => localStorage.clear();

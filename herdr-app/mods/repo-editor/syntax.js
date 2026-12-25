// How a file's text shows. The language map and the syntax colors come from
// Herdr 0.1.21's mods/files/main.js, under the Apache License 2.0 in LICENSE,
// changed: the extension comes from the file's name, not from its whole path.

/** @type {Record<string, string>} */
const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html" };

// Herdr colors the whole text again at each key, and the window waits for it:
// 50 ms for 20 KB of code, 270 ms for 100 KB.
const COLOR_LIMIT = 20_000;

/** @param {string} name @param {number} [length] of the text */
export function languageOf(name, length = 0) {
  if (length > COLOR_LIMIT) return "txt";
  const ext = name.includes(".") ? name.split(".").pop().toLowerCase() : "txt";
  return LANG[ext] ?? ext;
}

/** @param {Record<string, string>} t */
export const syntaxColors = (t) => ({
  keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6,
});

// Each line that goes deeper than the one before votes for its step.
/** @param {string} text @returns {{ tab_size?: number, hard_tabs?: boolean }} */
export function indentOf(text) {
  let tabs = 0, two = 0, four = 0, previous = 0;
  for (const line of text.split("\n", 2000)) {
    const [, indent, start] = /^([ \t]*)(\S?)/.exec(line);
    // Blank lines have no indent, and a block comment's body has one more space.
    if (!start || start === "*") continue;
    if (indent.startsWith("\t")) {
      tabs++;
      previous = 0;
      continue;
    }
    const step = indent.length - previous;
    if (step === 2) two++;
    if (step === 4) four++;
    previous = indent.length;
  }
  if (tabs > two + four) return { tab_size: 4, hard_tabs: true };
  if (tabs === two + four || two === four) return {};
  return { tab_size: two > four ? 2 : 4 };
}

// How a file's text shows. As in VS Code, the file's name picks its language,
// or else its first line, and the colors are those of VS Code's default themes,
// Dark 2026 and Light 2026.

// Herdr colors groups of words, not each scope of VS Code's themes. Each group
// has the color that VS Code gave most of its words in sample files. Go is an
// exception: Herdr's keywords there include the names of basic types.
/** @type {Record<string, [dark: string, light: string]>} */
const COLORS = {
  keyword: ["#ff7b72", "#cf222e"],
  control: ["#c586c0", "#af00db"], // if, return, import
  constant: ["#569cd6", "#0000ff"],
  name: ["#79c0ff", "#0550ae"],
  parameter: ["#ffa657", "#953800"],
  function: ["#d2a8ff", "#8250df"],
  builtin: ["#dcdcaa", "#795e26"],
  type: ["#4ec9b0", "#267f99"],
  property: ["#9cdcfe", "#e50000"],
  string: ["#a5d6ff", "#0a3069"],
  value: ["#a5d6ff", "#0000ff"], // an HTML attribute, text in YAML
  cssValue: ["#ce9178", "#0451a5"],
  escape: ["#d7ba7d", "#ee0000"],
  number: ["#b5cea8", "#098658"],
  operator: ["#d4d4d4", "#000000"],
  comment: ["#8b949e", "#6e7781"],
  quote: ["#7ee787", "#116329"],
};

// Herdr's groups and their colors. Punctuation includes quotes and the marks of
// comments, so it can only have the color of the text.
/** @type {Record<string, string>} */
const GROUPS = {
  keyword: "keyword", string: "string", "string.escape": "escape", comment: "comment", function: "function", type: "type",
  number: "number", constant: "constant", boolean: "constant", operator: "operator", variable: "text", punctuation: "text",
};

// The names of files, their Herdr grammar and the groups with another color.
// Herdr has no grammar for TypeScript, TOML, Swift, Dart, SCSS and Dockerfiles:
// these use the one that is right most often. A type in a class makes Herdr's
// JavaScript grammar lose the rest of the class, and Go's does not.
/** @type {[names: string, grammar: string, groups?: Record<string, string>][]} */
const LANGUAGES = [
  [".ts .mts .cts .tsx .jsx", "go", { keyword: "control", variable: "function", function: "constant" }],
  [".js .mjs .cjs .es6 .pac jakefile", "js", { keyword: "control", type: "text" }],
  [".go", "go", { keyword: "control", variable: "function" }],
  [".py .pyi .pyw .ipy sconstruct sconscript", "py", { keyword: "control" }],
  [".rs", "rs", { constant: "name" }],
  [".rb .rake .gemspec .podspec .ru .rbi gemfile rakefile brewfile podfile guardfile vagrantfile fastfile appfile dangerfile", "rb", { keyword: "control" }],
  [".java", "java", { keyword: "constant", type: "text", variable: "function" }],
  [".swift", "java", { keyword: "control", type: "text", variable: "builtin" }],
  [".dart", "js"],
  [".php .phtml", "php", { function: "builtin" }],
  [".lua", "lua", { keyword: "control" }],
  [".c", "c", { variable: "function" }],
  [".cpp .cc .cxx .hpp .hh .hxx .h .inl .ipp .cppm .ixx .ino .tpp .txx", "cpp", { variable: "function" }],
  // These can start with the first line of a shell script.
  [".pl .pm .t", "pl"],
  [".tcl", "tcl"],
  [".fs .fsi .fsx", "ml"],
  [".cljs .cljc .edn", "clj"],
  [".jenkinsfile .nf jenkinsfile", "groovy"],
  [".sql .dsql", "sql", { constant: "name" }],
  [".sh .bash .zsh .fish .ksh .csh .zsh-theme .bashrc .bash_profile .bash_login .bash_logout .bash_aliases .profile .zshrc .zprofile .zshenv .zlogin .zlogout .cshrc .tcshrc .envrc zshrc zshenv zprofile pkgbuild",
    "sh", { keyword: "control", function: "builtin", number: "operator" }],
  // Here only comments and text in quotes have a color.
  [".conf .gitattributes .gitignore .gitignore_global .dockerignore .npmignore .prettierignore .vscodeignore .git-blame-ignore-revs", "sh",
    { keyword: "text", function: "text", number: "text", operator: "text", constant: "text", "string.escape": "text" }],
  // In the properties grammar, the /* of a section such as [lib/**.js] starts a comment.
  [".editorconfig", "sh", { variable: "keyword" }],
  [".properties .ini .cfg .gitconfig .gitmodules .npmrc gitconfig", "properties"],
  [".env .flaskenv", "properties", { keyword: "parameter" }],
  [".toml", "rb", { function: "text" }],
  [".yaml .yml .cff", "yaml", { string: "value" }],
  [".json .jsonc .jsonl .ndjson .jsonld .geojson .webmanifest .code-workspace .code-snippets .ipynb .har .map .eslintrc .babelrc .swcrc .jshintrc bun.lock composer.lock", "json"],
  [".css .scss .less", "css", { type: "property", keyword: "number", function: "builtin", constant: "cssValue" }],
  [".html .htm .xhtml .vue .svelte .hbs .handlebars .ejs .aspx .cshtml .razor", "html", { type: "property", string: "value", constant: "cssValue" }],
  [".xaml .xsl .csproj .fsproj .vbproj .vcxproj .props .targets .plist .storyboard .xib", "xml"],
  [".md .markdown .mdown .mkd .mdx .mdc", "md",
    { heading: "name", code: "name", quote: "quote", list: "parameter", link: "string", strong: "text", emphasis: "text" }],
  ["makefile gnumakefile .mk .mak justfile .just", "makefile", { string: "text", keyword: "string", constant: "control", number: "text" }],
  ["dockerfile containerfile .dockerfile .containerfile", "rb", { variable: "keyword", number: "text", operator: "text", constant: "text" }],
];
const BY_NAME = new Map(LANGUAGES.flatMap((language) => language[0].split(" ").map((name) => /** @type {const} */ ([name, language]))));

// The first line of a file whose name is not in the list.
/** @type {[RegExp, string][]} */
const FIRST_LINES = [
  [/^#!.*\bpython[\d.]*\b/, ".py"], [/^#!.*\b(deno|bun|ts-node)\b/, ".ts"], [/^#!.*\bnode\b/, ".js"], [/^#!.*\bruby\b/, ".rb"],
  [/^#!.*\bphp\b/, ".php"], [/^#!.*\bperl\b/, ".pl"], [/^#!.*\b(ba|z|fi|k|da|a|c|tc)?sh\b/, ".sh"], [/^<\?xml/, ".xaml"],
];

// Herdr colors the whole text again at each key, and the window waits for it:
// 50 ms for 20 KB of code, 270 ms for 100 KB.
const COLOR_LIMIT = 20_000;

/** @param {string} name @param {string} text @returns {[grammar: string, groups?: Record<string, string>]} */
function languageOf(name, text) {
  if (text.length > COLOR_LIMIT) return ["txt"];
  const file = name.toLowerCase().replace(/^(dockerfile|containerfile|\.env)\..*/, "$1");
  const extension = /\.[^.]*$/.exec(file)?.[0] ?? "";
  const first = () => FIRST_LINES.find(([pattern]) => pattern.test(text.split("\n", 1)[0]))?.[1] ?? "";
  const key = [file, extension].find((key) => BY_NAME.has(key)) ?? (first() || extension);
  const [, grammar, groups] = BY_NAME.get(key) ?? [];
  // Herdr knows more languages by their extension, and shows others as plain text.
  return grammar ? [grammar, groups] : [key.slice(1) || "txt"];
}

/** The editor's options for a file. @param {string} name @param {string} text @param {boolean} dark @param {string} foreground */
export function syntaxOf(name, text, dark, foreground) {
  const [language, groups] = languageOf(name, text);
  const colors = Object.entries({ ...GROUPS, ...groups }).map(([group, color]) => [group, COLORS[color]?.[dark ? 0 : 1] ?? foreground]);
  return { language, syntax: /** @type {Record<string, string>} */ (Object.fromEntries(colors)) };
}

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

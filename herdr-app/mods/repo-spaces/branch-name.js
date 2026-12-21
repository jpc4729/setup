const TYPES = ["feat", "fix", "refactor", "perf", "docs", "test", "build", "ci", "chore", "exp"];

// Null for a branch name that follows ~/.local/src/AGENTS.md, else why not:
// <type>/<slug> with one "/", a known type, and a slug of 2 to 5 lowercase
// kebab-case words in at most 40 characters. A ticket key first, as in
// fix/eng-142-token-refresh, counts as words.
/** @param {unknown} name */
export function branchError(name) {
  const parts = typeof name === "string" ? name.split("/") : [];
  if (parts.length !== 2) return "Use <type>/<slug> with one /";
  const [type, slug] = parts;
  if (!TYPES.includes(type)) return `Type is one of ${TYPES.join(", ")}`;
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return "Slug is lowercase kebab-case";
  const words = slug.split("-").length;
  if (words < 2 || words > 5) return "Slug has 2 to 5 words";
  if (slug.length > 40) return "Slug has at most 40 characters";
  return null;
}

/** @param {unknown} name */
export function finishBranchError(name) {
  return branchError(name) ? "Use a branch like fix/keep-query with 2 to 5 lowercase words and a slug of at most 40 characters." : null;
}

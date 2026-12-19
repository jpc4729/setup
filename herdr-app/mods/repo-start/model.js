// The data of the repo-start popup, with no UI and no herdr import, so that
// node can test it. The popup goes from repos to the checkouts of one repo to
// the workbench profiles, or takes a folder path straight to profiles, or opens at the other
// Claude profiles to continue a saved session in. Git and workbench give the lists.

// The step the popup opens at, from its props: with a `folder`, its profiles,
// or the Claude profiles to continue a session in for `step: "continue"`;
// else the repos with no `repo`, the branch name of a new worktree for
// `step: "branch"`, else the checkouts.
export function firstStep(p) {
  if (p?.folder) return p.step === "continue" ? "continue" : "profiles";
  if (!p?.repo) return "repos";
  return p.step === "branch" ? "branch" : "checkouts";
}

// The checkouts of a repo from `git worktree list --porcelain`, in git's order,
// which puts the primary clone first. Each row is { path, branch, folder,
// primary, open }: `branch` is null for a detached HEAD, so the row shows its
// folder; `open` is true when `openPaths` (a Set or array) holds its path, as a
// live session runs there. A bare entry has no files, and a prunable one's
// folder is gone, so neither can start a session.
export function checkouts(porcelain, openPaths = []) {
  const open = new Set(openPaths);
  const entries = (porcelain ?? "").split(/\n\s*\n/).map((block) => {
    const lines = block.split("\n");
    const field = (name) => lines.find((l) => l === name || l.startsWith(`${name} `))?.slice(name.length + 1);
    return { path: field("worktree"), branch: field("branch"), bare: field("bare") != null, prunable: field("prunable") != null };
  }).filter((e) => e.path);
  return entries.flatMap((e, i) => (e.bare || e.prunable ? [] : [{
    path: e.path,
    branch: e.branch?.replace(/^refs\/heads\//, "") ?? null,
    folder: e.path.split("/").pop(),
    primary: i === 0,
    open: open.has(e.path),
  }]));
}

// The rows of a tab-separated list, with blank lines dropped.
const lines = (tsv) => (tsv ?? "").split("\n").filter((l) => l.trim()).map((l) => l.split("\t"));

// Git cannot store both "release" and "release/v2" as local branches.
function branchPrefixes(branch) {
  const prefixes = [];
  for (let i = branch.indexOf("/"); i >= 0; i = branch.indexOf("/", i + 1)) {
    prefixes.push(branch.slice(0, i));
  }
  return prefixes;
}

// A remote name can contain slashes. Match the longest configured prefix.
// A local branch must track this exact ref. A local branch or tag named
// like the qualified base would make --base ambiguous.
export function remoteBranches(local, refs, names, repoDir, ignoreCase = false) {
  const remotes = names.split("\n").filter(Boolean).sort((a, b) => b.length - a.length);
  // Loose refs and worktree folders can collide on a case-insensitive volume.
  const pathKey = (path) => ignoreCase ? path?.toLowerCase() : path;
  const checkedOut = new Set(local.map((c) => pathKey(c.branch)));
  const occupied = new Set(local.map((c) => pathKey(c.path)));
  const localBranches = new Map();
  const localPrefixes = new Set();
  const unavailable = new Set();
  const rows = lines(refs);
  for (const [ref, , upstream] of rows) {
    if (ref.startsWith("refs/heads/")) {
      const branch = ref.slice("refs/heads/".length);
      const key = pathKey(branch);
      localBranches.set(key, { branch, upstream });
      for (const prefix of branchPrefixes(key)) localPrefixes.add(prefix);
      if (checkedOut.has(key)) unavailable.add(pathKey(upstream));
    }
    if (ref.startsWith("refs/tags/")) unavailable.add(pathKey(`refs/remotes/${ref.slice("refs/tags/".length)}`));
  }
  const result = [];
  for (const [ref, symref] of rows) {
    if (!ref.startsWith("refs/remotes/") || symref || unavailable.has(pathKey(ref))) continue;
    const base = ref.slice("refs/remotes/".length);
    const name = remotes.find((r) => base.startsWith(`${r}/`));
    if (!name || localBranches.has(pathKey(base))) continue;
    const branch = base.slice(name.length + 1);
    const key = pathKey(branch);
    // Git allows names that wt interprets as options, shortcuts or templates.
    if (!branch || checkedOut.has(key) || branch === "HEAD" || branch === "@"
        || branch.startsWith("-") || /^-|[{}:]/.test(base)) continue;
    if (occupied.has(pathKey(worktreeFolder(repoDir, branch)))) continue;
    if (localPrefixes.has(key) || branchPrefixes(key).some((prefix) => localBranches.has(prefix))) continue;
    const existing = localBranches.get(key);
    if (!existing) result.push({ branch, base });
    else if (existing.branch === branch && existing.upstream === ref) result.push({ branch, base, existing: true });
  }
  return result;
}

// A usage percent, null when the column is empty or not a number.
const percent = (s) => (s && Number.isFinite(parseFloat(s)) ? parseFloat(s) : null);

// The profiles of `workbench --list profiles`, whose columns are id, label, tool, the
// 5-hour and weekly percents used, the reset time, and picked ("1" for the one
// workbench would preselect). A row with no id is a second pool of the profile above,
// as agy has Gemini and Claude/GPT: it goes in that profile's `pools`, since
// it cannot start a session of its own. Gives { rows, picked }, with `picked`
// the index of the preselected row, else 0. This is the only reader of that
// format.
export function profiles(tsv) {
  const rows = [];
  let picked = 0;
  for (const [id, label = "", tool = "", fiveHour, week, resets = "", pick] of lines(tsv)) {
    const usage = { label, tool, fiveHour: percent(fiveHour), week: percent(week), resets: resets || null };
    if (!id) {
      rows.at(-1)?.pools.push(usage);
      continue;
    }
    if (pick === "1") picked = rows.length;
    rows.push({ id, ...usage, pools: [] });
  }
  return { rows, picked };
}

// The profiles of `list` that can continue a Claude session of profile
// `current`: the other Claude ones, as { rows, picked }, with `picked` on workbench's
// preselected row when it is among them, else on the first.
export function otherClaudeProfiles(list, current) {
  const preselected = list.rows[list.picked];
  const rows = list.rows.filter((r) => r.tool === "claude" && r.id !== current);
  return { rows, picked: Math.max(0, rows.indexOf(preselected)) };
}

// The Claude home of the profile `id`, as workbench names them: an absolute path as
// is, default for ~/.claude, else ~/.claude-<id>. `homeDir` is the user's home.
export function claudeHome(id, homeDir) {
  if (id.startsWith("/")) return id;
  return id === "default" ? `${homeDir}/.claude` : `${homeDir}/.claude-${id}`;
}

// The repos of `workbench --list repos`, in its order: { key, label, path, pinned },
// with `key` as owner/repo and pinned "1" for a repo pinned in workbench.
export const repos = (tsv) => lines(tsv)
  .filter(([key]) => key)
  .map(([key, label = key, path = "", pinned]) => ({ key, label, path, pinned: pinned === "1" }));

// workbench returns all the pins in order. Keep discovery order for the rest.
export function withPins(rows, pins) {
  const order = new Map(pins.split("\n").map((key, i) => [key, i]));
  return rows.map((r) => ({ ...r, pinned: order.has(r.key) }))
    .sort((a, b) => (order.get(a.key) ?? order.size) - (order.get(b.key) ?? order.size));
}

export function expandHome(path, homeDir) {
  if (path === "~" || path === "~/" || path === "~/.") return homeDir;
  return path.startsWith("~/") ? homeDir + path.slice(1) : path;
}

// True when the letters of `term` appear in `text` in order, as in fzf.
function subsequence(term, text) {
  let at = 0;
  for (const c of term) {
    at = text.indexOf(c, at);
    if (at < 0) return false;
    at += c.length;
  }
  return true;
}

// Match each term against the repo label or key, or the branch (including
// the remote) or detached folder. Keep the original order.
export function filter(rows, query) {
  const terms = (query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return rows;
  return rows.filter((r) => {
    const label = (r.label ?? "").toLowerCase();
    const key = (r.key ?? r.base ?? r.branch ?? r.folder ?? "").toLowerCase();
    return terms.every((term) => subsequence(term, label) || subsequence(term, key));
  });
}

// Only rows the cursor can pick, in display order. Loading messages and extra
// usage pools never take a cursor position.
export function choices(step, list, query, target) {
  if (step === "repos") {
    if (query === "~" || query?.startsWith("~/") || query?.startsWith("/")) return [{ folder: query }];
    const rows = filter(list ?? [], query).map((repo) => ({ repo }));
    rows.push({ action: "empty" });
    return rows;
  }
  if (step === "checkouts" && list) {
    const rows = filter(list.local, query).map((checkout) => ({ checkout }));
    if (!query?.trim()) rows.push({ action: "branch" });
    for (const remote of filter(list.remote, query)) rows.push({ remote });
    return rows;
  }
  if (step === "profiles" || step === "continue") {
    const rows = (list?.rows ?? []).map((profile) => ({ profile }));
    if (step === "profiles" && !target.branch) rows.push({ action: "terminal" }, { action: "saved" });
    return rows;
  }
  return [];
}

const TYPES = ["feat", "fix", "refactor", "perf", "docs", "test", "build", "ci", "chore", "exp"];

// Null for a branch name that follows ~/.local/src/AGENTS.md, else why not:
// <type>/<slug> with one "/", a known type, and a slug of 2 to 5 lowercase
// kebab-case words in at most 40 characters. A ticket key first, as in
// fix/eng-142-token-refresh, counts as words.
export function branchError(name) {
  const parts = (name ?? "").split("/");
  if (parts.length !== 2) return "Use <type>/<slug> with one /";
  const [type, slug] = parts;
  if (!TYPES.includes(type)) return `Type is one of ${TYPES.join(", ")}`;
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return "Slug is lowercase kebab-case";
  const words = slug.split("-").length;
  if (words < 2 || words > 5) return "Slug has 2 to 5 words";
  if (slug.length > 40) return "Slug has at most 40 characters";
  return null;
}

// Worktrunk maps feat/login and feat-login to the same checkout folder.
export const worktreeFolder = (repoDir, branch) => `${repoDir}/${branch.replaceAll("/", "-")}`;

// wt asks for hook approval in the primary clone, then -x runs zsh in the new
// worktree. wt expands templates in each argument after --. Keep the profile
// id in the environment until zsh can pass it to workbench as data.
export function newWorktreeArgs({ branch, base, existing }, id) {
  const args = existing ? [branch] : ["-c", branch];
  if (base && !existing) args.push("--base", base);
  return [
    "env", `HERDR_CS_PROFILE=${id}`, "wt", "switch", ...args,
    "--no-cd", "-x", "zsh", "--", "-c",
    'set -- "$HERDR_CS_PROFILE"; unset HERDR_CS_PROFILE; "$HOME/.local/bin/workbench" --here --start "$1"; exec zsh -i',
  ];
}

// The row that Enter picks: the cursor's, `at` of `count`, or null for none.
// None while the step's list is `loading`, so Enter never takes a row that is
// there before the list (Empty space, Terminal) for one still to come;
// none either when the repo filter has text that matches no repo
// (`unmatched`), unless the arrows `moved` the cursor onto the row left.
export function enterAt({ at, count, loading = false, unmatched = false, moved = false }) {
  if (loading || at < 0 || at >= count) return null;
  if (unmatched && !moved) return null;
  return at;
}

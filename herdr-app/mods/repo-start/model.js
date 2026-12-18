// The data of the repo-start popup, with no UI and no herdr import, so that
// node can test it. The popup goes from repos to the checkouts of one repo to
// the cs profiles, or opens at the profiles of one folder, or at the other
// Claude profiles to continue a saved session in. cs gives the lists, so this
// only reads its output.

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

// A usage percent, null when the column is empty or not a number.
const percent = (s) => (s && Number.isFinite(parseFloat(s)) ? parseFloat(s) : null);

// The profiles of `cs --list profiles`, whose columns are id, label, tool, the
// 5-hour and weekly percents used, the reset time, and picked ("1" for the one
// cs would preselect). A row with no id is a second pool of the profile above,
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
// `current`: the other Claude ones, as { rows, picked }, with `picked` on cs's
// preselected row when it is among them, else on the first.
export function otherClaudeProfiles(list, current) {
  const preselected = list.rows[list.picked];
  const rows = list.rows.filter((r) => r.tool === "claude" && r.id !== current);
  return { rows, picked: Math.max(0, rows.indexOf(preselected)) };
}

// The Claude home of the profile `id`, as cs names them: an absolute path as
// is, default for ~/.claude, else ~/.claude-<id>. `homeDir` is the user's home.
export function claudeHome(id, homeDir) {
  if (id.startsWith("/")) return id;
  return id === "default" ? `${homeDir}/.claude` : `${homeDir}/.claude-${id}`;
}

// The repos of `cs --list repos`, in its order: { key, label, path, pinned },
// with `key` as owner/repo and pinned "1" for a repo pinned in cs.
export const repos = (tsv) => lines(tsv)
  .filter(([key]) => key)
  .map(([key, label = key, path = "", pinned]) => ({ key, label, path, pinned: pinned === "1" }));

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

// The rows whose label or key holds each space-separated term of `query` as a
// subsequence, ignoring case. The input order stays, as cs already sorts it.
export function filter(rows, query) {
  const terms = (query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return rows;
  return rows.filter((r) => {
    const label = (r.label ?? "").toLowerCase();
    const key = (r.key ?? "").toLowerCase();
    return terms.every((term) => subsequence(term, label) || subsequence(term, key));
  });
}

// Only rows the cursor can pick, in display order. Loading messages and extra
// usage pools never take a cursor position.
export function choices(step, list, query, target) {
  if (step === "repos") {
    const rows = filter(list ?? [], query).map((repo) => ({ repo }));
    rows.push({ action: "empty" });
    return rows;
  }
  if (step === "checkouts" && list) {
    const rows = list.map((checkout) => ({ checkout }));
    rows.push({ action: "branch" });
    return rows;
  }
  if (step === "profiles") {
    const rows = (list?.rows ?? []).map((profile) => ({ profile }));
    if (!target.branch) rows.push({ action: "terminal" }, { action: "saved" });
    return rows;
  }
  if (step === "continue") return (list?.rows ?? []).map((profile) => ({ profile }));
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

// Where wt's worktree-path template puts a new worktree of `branch`, for the
// popup's hint only: <src><owner>/<repo>/<folder>, with each "/" of the branch
// as "-" in the folder. `src` ends in "/".
export const worktreeFolder = (src, repoKey, branch) => `${src}${repoKey}/${branch.replaceAll("/", "-")}`;

// wt asks for hook approval in the primary clone, then -x runs zsh in the new
// worktree. wt expands templates in each argument after --. Keep the profile
// id in the environment until zsh can pass it to the installed cs script as data.
export function newWorktreeArgs(branch, id) {
  return [
    "env", `HERDR_CS_PROFILE=${id}`, "wt", "switch", "-c", branch, "--no-cd", "-x", "zsh", "--", "-c",
    'set -- "$HERDR_CS_PROFILE"; unset HERDR_CS_PROFILE; "$HOME/.local/bin/cs" --here --start "$1"; exec zsh -i',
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

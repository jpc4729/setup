// Checkout discovery and branch rules. The command runner in git.js supplies
// git, wt and gh output. Parsing and ranking need no Herdr host.

/** @typedef {{path: string, branch: string | null}} Subject */
/** @typedef {ReturnType<typeof checkouts>[number]} Checkout */
/** @typedef {{merged: boolean}} Gone */
/** @typedef {{branch: string, base?: string, existing?: boolean, gone?: Gone}} WorktreeChoice */
/** @typedef {{remote: string | null, head: string, gone: boolean, ahead: number}} Upstream */
/** @typedef {{merged: boolean, changes: boolean}} Worktree */
/** @typedef {{number: number, state: "OPEN" | "CLOSED" | "MERGED", draft: boolean, url: string, endedAt: string[], fork?: boolean}} PullRequest */
/** @typedef {{wt?: Map<string, Worktree>, prs?: Map<string, PullRequest>, upstreams?: Map<string, Upstream>, done?: Set<string>}} Hints */
/** @typedef {{local: Checkout[], branches: (WorktreeChoice & {existing: boolean})[], remote: ReturnType<typeof remoteBranches>, upstreams: Map<string, Upstream>, warning?: string}} Branches */
/** @typedef {{checkout?: Checkout, branch?: Branches["branches"][number], remote?: Branches["remote"][number]}} BranchRow */

// The checkouts of a repo from `git worktree list --porcelain`, in git's order,
// which puts the primary clone first. Each row is { path, branch, folder,
// primary, open }: `branch` is null for a detached HEAD, so the row shows its
// folder; `open` is true when `openPaths` (a Set or array) holds its path, as a
// live session runs there. A bare entry has no files, and a prunable one's
// folder is gone, so neither can start a session.
/** @param {string} porcelain @param {Iterable<string>} [openPaths] */
export function checkouts(porcelain, openPaths = []) {
  const open = new Set(openPaths);
  const entries = worktreeEntries(porcelain);
  return entries.flatMap((e, i) => (e.bare || e.prunable ? [] : [{
    path: e.path,
    branch: e.branch?.replace(/^refs\/heads\//, "") ?? null,
    folder: e.path.split("/").pop(),
    primary: i === 0,
    open: open.has(e.path),
  }]));
}

// The entries of `git worktree list --porcelain`: { path, branch, bare,
// prunable }, `branch` as its full ref.
/** @param {string} porcelain */
const worktreeEntries = (porcelain) => (porcelain ?? "").split(/\n\s*\n/).map((block) => {
  const lines = block.split("\n");
  /** @param {string} name */
  const field = (name) => lines.find((l) => l === name || l.startsWith(`${name} `))?.slice(name.length + 1);
  return { path: field("worktree"), branch: field("branch"), bare: field("bare") != null, prunable: field("prunable") != null };
}).filter((e) => e.path);

// The local branches whose only worktree in `git worktree list --porcelain`
// is prunable, its folder gone, so that checkouts leaves it out and the
// branch shows under Local branches.
/** @param {string} porcelain */
export function prunableBranches(porcelain) {
  const entries = worktreeEntries(porcelain);
  const live = new Set(entries.filter((e) => !e.prunable).map((e) => e.branch));
  const gone = entries.filter((e) => e.prunable && e.branch && !live.has(e.branch)).map((e) => e.branch.replace(/^refs\/heads\//, ""));
  return [...new Set(gone)];
}

// The rows of a tab-separated list, with blank lines dropped.
/** @param {string} tsv */
export const lines = (tsv) => (tsv ?? "").split("\n").filter((l) => l.trim()).map((l) => l.split("\t"));

// The folders of `branch`'s prunable worktrees in `git worktree list
// --porcelain`, whose records opening that branch drops one by one: a bare
// prune would also drop a worktree that was moved by hand, which repair can
// bring back only while its record is there.
/** @param {string} porcelain @param {string} branch */
export function stalePaths(porcelain, branch) {
  return worktreeEntries(porcelain).filter((e) => e.prunable && e.branch === `refs/heads/${branch}`).map((e) => e.path);
}

// Git cannot store both "release" and "release/v2" as local branches.
/** @param {string} branch */
function branchPrefixes(branch) {
  const prefixes = [];
  for (let i = branch.indexOf("/"); i >= 0; i = branch.indexOf("/", i + 1)) {
    prefixes.push(branch.slice(0, i));
  }
  return prefixes;
}

// The configured remotes, longest first: a remote name can contain slashes,
// so a ref matches the longest prefix.
/** @param {string} names */
const remoteNames = (names) => names.split("\n").filter(Boolean).sort((a, b) => b.length - a.length);
/** @param {string[]} remotes @param {string} base */
const remoteOf = (remotes, base) => remotes.find((r) => base.startsWith(`${r}/`)) ?? null;

// Git allows names that wt interprets as options, shortcuts or templates.
/** @param {string} name */
const wtUnsafe = (name) => name === "HEAD" || name === "@" || /^-|[{}:]/.test(name);

// Loose refs and worktree folders can collide on a case-insensitive volume.
/** @param {Checkout[]} local @param {boolean} ignoreCase */
function taken(local, ignoreCase) {
  /** @param {string} path */
  const pathKey = (path) => ignoreCase ? path?.toLowerCase() : path;
  return {
    pathKey,
    checkedOut: new Set(local.map((c) => pathKey(c.branch))),
    occupied: new Set(local.map((c) => pathKey(c.path))),
  };
}

// The local branches with no checkout that wt can make one for, in git's
// order, as { branch, existing: true }: also one that tracks nothing, and one
// that tracks a remote, which then shows here and not under remote branches.
// `refs` is for-each-ref's refname, symref, upstream and upstream:track.
/** @param {Checkout[]} local @param {string} refs @param {string} repoDir @param {boolean} [ignoreCase] */
export function localBranches(local, refs, repoDir, ignoreCase = false) {
  const { pathKey, checkedOut, occupied } = taken(local, ignoreCase);
  return lines(refs).flatMap(([ref]) => {
    if (!ref.startsWith("refs/heads/")) return [];
    const branch = ref.slice("refs/heads/".length);
    if (checkedOut.has(pathKey(branch)) || wtUnsafe(branch)) return [];
    if (occupied.has(pathKey(worktreeFolder(repoDir, branch)))) return [];
    return [{ branch, existing: true }];
  });
}

// What git knows of each local branch's upstream on a remote, by branch:
// { remote, head, gone, ahead }, with `ahead` the commits not pushed there. A
// branch that tracks nothing, or a local branch, is not in the map.
/** @param {string} refs @param {string} names */
export function upstreams(refs, names) {
  const remotes = remoteNames(names);
  /** @type {Map<string, Upstream>} */
  const facts = new Map();
  for (const [ref, , upstream = "", track = ""] of lines(refs)) {
    if (!ref.startsWith("refs/heads/") || !upstream.startsWith("refs/remotes/")) continue;
    const base = upstream.slice("refs/remotes/".length);
    const remote = remoteOf(remotes, base);
    facts.set(ref.slice("refs/heads/".length), {
      remote, head: remote ? base.slice(remote.length + 1) : "",
      gone: track === "[gone]",
      ahead: Number(/ahead (\d+)/.exec(track)?.[1] ?? 0),
    });
  }
  return facts;
}

// Remote branches that wt can make a new local branch and checkout for, as
// { branch, base, remote }. A local branch of the same name shows under local
// branches instead. A local branch or tag named like the qualified base would
// make --base ambiguous.
/** @param {Checkout[]} local @param {string} refs @param {string} names @param {string} repoDir @param {boolean} [ignoreCase] */
export function remoteBranches(local, refs, names, repoDir, ignoreCase = false) {
  const remotes = remoteNames(names);
  const { pathKey, checkedOut, occupied } = taken(local, ignoreCase);
  const heads = new Set();
  const localPrefixes = new Set();
  const unavailable = new Set();
  const rows = lines(refs);
  for (const [ref, , upstream] of rows) {
    if (ref.startsWith("refs/heads/")) {
      const branch = ref.slice("refs/heads/".length);
      const key = pathKey(branch);
      heads.add(key);
      for (const prefix of branchPrefixes(key)) localPrefixes.add(prefix);
      if (checkedOut.has(key)) unavailable.add(pathKey(upstream));
    }
    if (ref.startsWith("refs/tags/")) unavailable.add(pathKey(`refs/remotes/${ref.slice("refs/tags/".length)}`));
  }
  const result = [];
  for (const [ref, symref] of rows) {
    if (!ref.startsWith("refs/remotes/") || symref || unavailable.has(pathKey(ref))) continue;
    const base = ref.slice("refs/remotes/".length);
    const remote = remoteOf(remotes, base);
    if (!remote || heads.has(pathKey(base))) continue;
    const branch = base.slice(remote.length + 1);
    const key = pathKey(branch);
    if (!branch || checkedOut.has(key) || heads.has(key) || wtUnsafe(branch) || wtUnsafe(base)) continue;
    if (occupied.has(pathKey(worktreeFolder(repoDir, branch)))) continue;
    if (localPrefixes.has(key) || branchPrefixes(key).some((prefix) => heads.has(prefix))) continue;
    result.push({ branch, base, remote });
  }
  return result;
}

// The change flags of wt's `worktree.changes`.
const CHANGES = ["staged", "modified", "untracked", "renamed", "deleted", "conflicted"];

// What `wt list --format=json --branches` says of each local branch, or of a
// detached worktree by its path: { merged, changes }. wt calls a branch
// integrated or empty when it is safe to delete, and gives its integration
// reason also when `display.state` shows a state of higher priority, such as
// `behind` for a merged worktree with changes. Throws on output that is not
// JSON.
/** @param {string} json */
export function worktreeFacts(json) {
  /** @type {Map<string, Worktree>} */
  const facts = new Map();
  for (const item of JSON.parse(json)?.items ?? []) {
    const key = item.branch ?? item.worktree?.path;
    if (item.remote || !key) continue;
    const changes = item.worktree?.changes;
    facts.set(key, {
      merged: ["integrated", "empty"].includes(item.display?.state) || Boolean(item.default_branch?.integration?.reason),
      changes: Boolean(changes && CHANGES.some((flag) => changes[flag])),
    });
  }
  return facts;
}

// One pull request per head branch from `gh pr list --json
// number,state,headRefName,headRefOid,isCrossRepository,isDraft,url`: an open one, else the
// newest, as { number, state, draft, url, endedAt }, with `state` OPEN,
// CLOSED or MERGED and `endedAt` the head commits of all the branch's merged
// or closed PRs, as the engine's remote delete checks them.
/** @param {string} json */
export function pullRequests(json) {
  /** @type {Map<string, PullRequest>} */
  const byBranch = new Map();
  /** @type {Map<string, string[]>} */
  const ended = new Map();
  /** @param {PullRequest} pr */
  const rank = (pr) => pr.state !== "OPEN" ? 0 : pr.fork ? 1 : 2;
  for (const pr of JSON.parse(json)) {
    if (!pr?.headRefName || !Number.isInteger(pr.number)) continue;
    // As in remoteDeleteBlock, any open PR blocks deletion. A fork's merge does not authorize it.
    if (pr.state !== "OPEN" && pr.isCrossRepository !== false) continue;
    /** @type {PullRequest} */
    const candidate = { number: pr.number, state: pr.state, draft: Boolean(pr.isDraft), url: pr.url, endedAt: [],
      ...(pr.isCrossRepository !== false && { fork: true }) };
    const kept = byBranch.get(pr.headRefName);
    if (!kept || rank(candidate) > rank(kept) || (rank(candidate) === rank(kept) && pr.number > kept.number)) {
      byBranch.set(pr.headRefName, candidate);
    }
    if ((pr.state === "MERGED" || pr.state === "CLOSED") && pr.headRefOid) ended.set(pr.headRefName, [...(ended.get(pr.headRefName) ?? []), pr.headRefOid]);
  }
  for (const [branch, pr] of byBranch) pr.endedAt = ended.get(branch) ?? [];
  return byBranch;
}

// The one state hint of a branch row, { text, tone }, by priority, else null:
// primary, merged, folder gone, upstream gone, changes, unpushed, local only,
// the PR, else the remote. A local branch's `gone` ({ merged }) says that its
// only worktree's folder is gone, which wt gives no integration, so git's
// ancestry decides merged. `tone` names a theme color. `facts` holds the maps that git's `upstreams`,
// wt's `worktreeFacts` and gh's `pullRequests` give, each absent until it
// loads or when its tool fails, so the row shows only what is known.
/** @param {BranchRow} row @param {Hints} [facts] */
export function stateHint({ checkout, branch, remote }, { upstreams, wt, prs } = {}) {
  if (checkout?.primary) return { text: "primary", tone: "dim" };
  const name = checkout ? checkout.branch : branch?.branch ?? remote?.branch;
  const local = !remote && name != null;
  const upstream = local ? upstreams?.get(name) : null;
  const facts = remote ? null : wt?.get(checkout ? checkout.branch ?? checkout.path : name);
  const on = remote?.remote ?? upstream?.remote;
  const origin = (!on || on === "origin") && (!upstream?.head || upstream.head === name);
  const pr = name != null && origin ? prs?.get(name) : null;
  if (facts?.merged || branch?.gone?.merged || pr?.state === "MERGED") return { text: "merged", tone: "done" };
  if (branch?.gone) return { text: "folder gone", tone: "muted" };
  if (upstream?.gone) return { text: "upstream gone", tone: "muted" };
  if (facts?.changes) return { text: "changes", tone: "working" };
  if (upstream?.ahead) return { text: `↑${upstream.ahead} unpushed`, tone: "working" };
  if (local && upstreams && !upstream) return { text: "local only", tone: "muted" };
  if (pr?.state === "OPEN" && !pr.fork) return { text: `PR #${pr.number}`, tone: "muted" };
  if (pr?.state === "CLOSED") return { text: "PR closed", tone: "muted" };
  if (on) return { text: on, tone: "muted" };
  return checkout && !checkout.branch ? { text: "detached", tone: "muted" } : null;
}

// The commit and upstream of `branch` from for-each-ref's refname, symref,
// upstream, upstream:track and objectname, with `names` from `git remote`:
// { head, upstream } (see upstreams), or null when the branch is not there.
/** @param {string} refs @param {string} names @param {string} branch */
export function branchFacts(refs, names, branch) {
  const line = lines(refs).find(([ref]) => ref === `refs/heads/${branch}`);
  if (!line) return null;
  return { head: line[4] ?? "", upstream: upstreams(refs, names).get(branch) ?? null };
}

// What the branch hints say of `branch` for its actions, from the popup's
// `hints` ({ wt, prs, done }, see worktreeFacts and pullRequests, `done` the
// sources read this time): `merged`, null until wt is read and false when wt
// failed, so that a delete asks first, or `gone.merged` for a branch whose
// worktree folder is gone (see stateHint); its `pr`; and `gh`, "checking",
// "ok" or "missing" for a gh that is missing, signed out or failed.
/** @param {Hints} hints @param {string} branch @param {Gone} [gone] @param {Pick<Hints, "prs">} [facts] */
export function actionHints({ wt, prs, done }, branch, gone = null, facts) {
  if (facts) prs = facts.prs;
  const checked = facts ? prs !== undefined : done?.has("prs");
  return {
    merged: gone ? gone.merged : wt ? Boolean(wt.get(branch)?.merged) : done?.has("wt") ? false : null,
    pr: prs?.get(branch) ?? null,
    gh: prs ? "ok" : checked ? "missing" : "checking",
  };
}

// The submodule names in the records of `git config -z --get-regexp
// '^submodule\..*\.path$'` ("key\nvalue", each ended by NUL), as the engine
// reads them, so names and paths may hold spaces.
/** @param {string} stdout */
export const submoduleNames = (stdout) => stdout.split("\0").filter(Boolean)
  .map((record) => record.slice("submodule.".length, record.indexOf("\n") - ".path".length));

// The candidates of `wt step prune --dry-run --format json`, the merged
// worktrees and branches that wt would remove, as { branch, path }, `path`
// null for a branch with no worktree. A `branch_only` one can keep the path
// of a worktree whose folder is gone, which git lists as prunable. Throws on
// output that is not a JSON array.
/** @param {string} json @returns {Subject[]} */
export function pruneCandidates(json) {
  const list = JSON.parse(json);
  if (!Array.isArray(list)) throw new Error("wt step prune printed no list");
  return list.filter((c) => typeof c?.branch === "string" && c.branch)
    .map((c) => ({ branch: c.branch, path: c.kind === "worktree" && typeof c.path === "string" ? c.path : null }));
}

// The linked worktrees of `listed` (see checkouts) that wt's `wt` (see
// worktreeFacts) calls merged but that have changes, which prune leaves
// out: { branch, path } each, for the cleanup's Skipped section. Those among
// `candidates` already show.
/** @param {Checkout[]} listed @param {Map<string, Worktree>} wt @param {Subject[]} candidates */
export function mergedWithChanges(listed, wt, candidates) {
  const shown = new Set(candidates.map((c) => c.branch));
  return listed.filter((c) => !c.primary && c.branch && !shown.has(c.branch) && wt?.get(c.branch)?.merged && wt.get(c.branch).changes)
    .map((c) => ({ branch: c.branch, path: c.path }));
}

// How many worktrees, not the primary, and local branches of the branch
// list `list` wt's `wt` calls merged, or git for a branch whose worktree
// folder is gone (see stateHint), for its pinned Clean up row.
/** @param {Branches} list @param {Map<string, Worktree>} wt */
export function mergedCount(list, wt) {
  if (!list || !wt) return 0;
  const worktrees = list.local.filter((c) => !c.primary && c.branch && wt.get(c.branch)?.merged).length;
  return worktrees + (list.branches ?? []).filter((b) => (b.gone ? b.gone.merged : wt.get(b.branch)?.merged)).length;
}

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

// Worktrunk maps feat/login and feat-login to the same checkout folder.
/** @param {string} repoDir @param {string} branch */
export const worktreeFolder = (repoDir, branch) => `${repoDir}/${branch.replaceAll("/", "-")}`;

// wt asks for hook approval in the primary clone, then -x runs zsh in the new
// worktree. wt expands templates in each argument after --. Keep the profile
// id in the environment until zsh can pass it to workbench as data.
/** @param {WorktreeChoice} choice @param {string} id */
export function newWorktreeArgs({ branch, base, existing }, id) {
  const args = existing ? [branch] : ["-c", branch];
  if (base && !existing) args.push("--base", base);
  return [
    "env", `HERDR_WORKBENCH_PROFILE=${id}`, "wt", "switch", ...args,
    "--no-cd", "-x", "zsh", "--", "-c",
    'set -- "$HERDR_WORKBENCH_PROFILE"; unset HERDR_WORKBENCH_PROFILE; "$HOME/.local/bin/workbench" --here --start "$1"; exec zsh -i',
  ];
}

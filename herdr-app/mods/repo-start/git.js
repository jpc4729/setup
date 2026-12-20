// Git and Worktrunk discovery for Start. All reads use the same clone as
// the repo-spaces engine. The popup owns the lifetime of each request.
import { exec, home } from "herdr";
import { githubRemote } from "./github.js";
import {
  checkouts, localBranches, remoteBranches, upstreams, prunableBranches, stalePaths, branchFacts, submoduleNames,
  worktreeFacts, pullRequests, pruneCandidates, mergedWithChanges,
} from "./branches.js";

/** @import { ExecResult } from "herdr" */
/** @import { Checkout, Subject, Gone, Branches, Hints } from "./branches.js" */
/** @import { ActionFacts, CleanupFacts } from "./actions.js" */
/** @typedef {Required<Pick<Hints, "wt" | "prs">>} HintMaps */

/** @param {unknown} error @param {string} [fallback] */
export function errorMessage(error, fallback) {
  const message = error && typeof error === "object" && "message" in error ? error.message : null;
  return String(message ?? fallback ?? error);
}

// Why the command `name` failed with the result `r`: the last line of its
// stderr, else its exit code.
/** @param {ExecResult} r @param {string} name */
export const failure = (r, name) => r.stderr.trim().split("\n").pop() || `${name} exited with ${r.code}`;

/** @param {string} path @param {...string} args */
async function git(path, ...args) {
  const r = await exec("git", ["-C", path, ...args]);
  if (r.code !== 0) throw new Error(failure(r, "git"));
  return r.stdout;
}

// A ref that is not there gives "", any other failure throws.
/** @param {string} path @param {string} ref */
async function commitOf(path, ref) {
  const r = await exec("git", ["-C", path, "rev-parse", "-q", "--verify", ref]);
  if (r.code === 1) return "";
  if (r.code !== 0) throw new Error(failure(r, "git"));
  return r.stdout.trim();
}

// Whether `commit` is in any of `refs` in the repo of `path`, as the engine's
// remote delete checks it.
/** @param {string} path @param {string} commit @param {string[]} refs */
async function inAny(path, commit, refs) {
  for (const ref of refs) if ((await exec("git", ["-C", path, "merge-base", "--is-ancestor", commit, ref])).code === 0) return true;
  return false;
}

// Runs git on the repo in the git folder `dir`, as the engine reads submodules.
/** @param {string} dir @param {...string} args */
const gitIn = (dir, ...args) => exec("git", ["--git-dir", dir, ...args]);

// The submodule repos of the checkout with the git folder `gitDir` that were
// ever checked out, nested ones too, as { name, dir }: the engine's
// submoduleRepos, in its order, so that the popup sends the same snapshot.
// `config` are the arguments of git config that read the parent's .gitmodules.
/** @param {string} gitDir @param {string[]} config @param {{name: string, dir: string}[]} [out] @param {string} [parent] */
async function submoduleRepos(gitDir, config, out = [], parent = "") {
  const keys = await gitIn(gitDir, "config", ...config, "-z", "--get-regexp", "^submodule\\..*\\.path$");
  if (keys.code === 1 && !keys.stderr.trim()) return out; // no .gitmodules, or no submodule in it
  if (keys.code !== 0) throw new Error(`couldn't check submodules: ${failure(keys, "git")}`);
  for (const name of submoduleNames(keys.stdout)) {
    const dir = `${gitDir}/modules/${name}`;
    const probe = await gitIn(dir, "rev-parse", "--git-dir");
    if (probe.code !== 0) {
      // test -e cannot distinguish a missing directory from a denied stat.
      const absent = await exec("python3", ["-IS", "-c", `import os, sys
try: os.lstat(sys.argv[1])
except FileNotFoundError: sys.exit(0)
sys.exit(1)`, dir]);
      if (absent.code === 0) continue; // never checked out
      throw new Error(`couldn't check submodule ${name}: ${failure(probe, "git")}`);
    }
    out.push({ name: parent + name, dir });
    const nested = await gitIn(dir, "ls-tree", "--full-tree", "HEAD", "--", ".gitmodules");
    if (nested.code !== 0) throw new Error(`couldn't check submodule ${name}: ${failure(nested, "git")}`);
    if (nested.stdout) await submoduleRepos(dir, ["--blob", "HEAD:.gitmodules"], out, `${parent + name}/`);
  }
  return out;
}

// The submodules of the worktree `path` with commits on no remote, which a
// remove deletes, as { name, ids }: the engine's unpushedSubmodules.
/** @param {string} path */
async function unpushedSubmodules(path) {
  const gitDir = (await git(path, "rev-parse", "--absolute-git-dir")).replace(/\n$/, "");
  const out = [];
  for (const m of await submoduleRepos(gitDir, ["--file", `${path}/.gitmodules`])) {
    const r = await gitIn(m.dir, "rev-list", "--all", "--not", "--remotes");
    if (r.code !== 0) throw new Error(`couldn't check submodule ${m.name}: ${failure(r, "git")}`);
    const ids = r.stdout.split("\n").filter(Boolean).sort();
    if (ids.length) out.push({ name: m.name, ids });
  }
  return out;
}

// Reads together, as the engine reads checkouts: a few hundred at once would
// run out of the app's open files.
const GIT_AT_ONCE = 6;

// `read` of each of `items`, GIT_AT_ONCE at a time, in their order.
/** @template T, R @param {T[]} items @param {(item: T) => Promise<R>} read */
async function eachAtOnce(items, read) {
  /** @type {R[]} */
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(GIT_AT_ONCE, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await read(items[i]);
    }
  }));
  return out;
}

// The repo's default branch as wt names it, the engine's own read, else "".
/** @param {string} primary */
async function defaultBranch(primary) {
  const pending = exec("wt", ["-C", primary, "config", "state", "default-branch", "get"], { cwd: primary, timeout: HINT_TIMEOUT });
  return (await quietly(pending, (out) => out.trim())) ?? "";
}

// The local branches whose only worktree is prunable (see prunableBranches),
// each as { merged }: in the default branch by the ancestry check of the
// engine's remote delete, as wt gives such a branch no integration.
/** @param {string} primary @param {string} porcelain */
async function goneBranches(primary, porcelain) {
  const names = prunableBranches(porcelain);
  /** @type {Map<string, Gone>} */
  const gone = new Map();
  if (!names.length) return gone;
  const main = await defaultBranch(primary);
  for (const name of names) gone.set(name, { merged: Boolean(main) && name !== main && await inAny(primary, `refs/heads/${name}`, [`refs/heads/${main}`]) });
  return gone;
}

/** @param {string} key @param {string} [root] */
export const repoDir = (key, root = home()) => `${root}/.local/src/${key}`;
const HINT_TIMEOUT = 15000;
// for-each-ref's columns for upstreams, then the commit, as branchFacts reads them.
const BRANCH_REF_FORMAT = "--format=%(refname)%09%(symref)%09%(upstream)%09%(upstream:track)%09%(objectname)";
// A directory summary would hide new files added after the loss review.
const REMOVAL_STATUS = ["status", "--porcelain", "--untracked-files=all"];

// The state hints of the branch list, read in the repo's primary clone. A
// missing, signed-out or failing tool gives null: no hints and no message.
// Never pass wt --full: the user's config would start a Claude call per branch.
/** @type {{[K in keyof HintMaps]: (primary: string) => Promise<HintMaps[K] | null>}} */
export const HINT_READS = {
  wt: (primary) => quietly(exec("wt", ["-C", primary, "list", "--format=json", "--branches"], { timeout: HINT_TIMEOUT }), worktreeFacts),
  prs: async (primary) => readPrs(primary, await githubRemote(exec, primary, "origin")),
};

/** @param {string} primary @param {string | null} repo @param {string} [head] */
export async function readPrs(primary, repo, head) {
  if (!repo) return null;
  return quietly(exec("gh", ["pr", "list", "--state", "all", "--json", "number,state,headRefName,headRefOid,isCrossRepository,isDraft,url",
    "--limit", "200", "--repo", `github.com/${repo}`, ...(head ? ["--head", head] : [])], { cwd: primary, timeout: HINT_TIMEOUT }), pullRequests);
}

/** @template T @param {Promise<ExecResult>} pending @param {(stdout: string) => T} parse */
async function quietly(pending, parse) {
  try {
    const r = await pending;
    return r.code === 0 ? parse(r.stdout) : null;
  } catch { return null; }
}

// The last hints of `source` read for the repo `key`, as a Map, else null.
/** @param {keyof HintMaps} source @param {string} key */
const hintsKey = (source, key) => `hints.${source}.${key}`;
/** @template T @param {keyof HintMaps} source @param {string} key @returns {Map<string, T> | null} */
function cached(source, key) {
  try {
    const kept = localStorage.getItem(hintsKey(source, key));
    return kept ? new Map(JSON.parse(kept)) : null;
  } catch { return null; }
}

/** @param {string} key @returns {HintMaps} */
export function cachedHints(key) {
  return { wt: cached("wt", key), prs: cached("prs", key) };
}

/** @param {keyof HintMaps} source @param {string} key @param {HintMaps[keyof HintMaps]} facts */
export function keepHints(source, key, facts) {
  if (facts) localStorage.setItem(hintsKey(source, key), JSON.stringify([...facts]));
  else localStorage.removeItem(hintsKey(source, key));
}

/** @param {string} path */
function checkoutsOf(path) {
  return git(path, "worktree", "list", "--porcelain").then((out) => checkouts(out));
}

// A bare primary is absent from the list. Use the checkout the popup opened on.
/** @param {Checkout[]} list @param {string} fallback */
const primaryPath = (list, fallback) => list.find((c) => c.primary)?.path ?? fallback;

/** @param {{key: string, path: string}} repo @param {string[]} [open] @returns {Promise<Branches>} */
export async function branchesOf({ key, path }, open = []) {
  const [porcelain, refs, names, ignoreCase] = await Promise.allSettled([
    git(path, "worktree", "list", "--porcelain"),
    git(path, "for-each-ref", "--format=%(refname)%09%(symref)%09%(upstream)%09%(upstream:track)", "refs/heads", "refs/remotes", "refs/tags"),
    git(path, "remote"),
    git(path, "config", "--bool", "--default", "false", "--get", "core.ignorecase"),
  ]);
  if (porcelain.status === "rejected") throw porcelain.reason;
  const local = checkouts(porcelain.value, open);
  /** @param {unknown} reason @returns {Branches} */
  const partial = (reason) => ({ local, branches: [], remote: [], upstreams: null, warning: errorMessage(reason) });
  if (refs.status === "rejected") return partial(refs.reason);
  if (names.status === "rejected") return partial(names.reason);
  if (ignoreCase.status === "rejected") return partial(ignoreCase.reason);
  const folders = repoDir(key);
  const caseless = ignoreCase.value.trim() === "true";
  const gone = await goneBranches(primaryPath(local, path), porcelain.value);
  return {
    local,
    branches: localBranches(local, refs.value, folders, caseless).map((b) => (gone.has(b.branch) ? { ...b, gone: gone.get(b.branch) } : b)),
    remote: remoteBranches(local, refs.value, names.value, folders, caseless),
    upstreams: upstreams(refs.value, names.value),
  };
}

// Reuse the list already loaded in the popup when choosing where wt runs.
/** @param {string} repoPath @param {Checkout[]} [local] */
export async function primaryCheckout(repoPath, local) {
  return primaryPath(local ?? await checkoutsOf(repoPath), repoPath);
}

// What the actions step shows and the engine checks again, from git's
// fresh reads: the worktree at `path` and its branch, else the local
// `branch`, as actionRows takes `facts`. `status` is plain git status
// --porcelain, as the engine reads it.
/** @param {string} repoPath @param {Subject} subject @returns {Promise<ActionFacts>} */
export async function actionFacts(repoPath, { path, branch }) {
  const porcelain = await git(repoPath, "worktree", "list", "--porcelain");
  const listed = checkouts(porcelain);
  const primary = primaryPath(listed, repoPath);
  const at = path ? listed.find((c) => c.path === path) : null;
  if (path && !at) throw new Error("it is not a worktree of this repo");
  const name = at ? at.branch : branch;
  const base = { primary, path: path ?? null, branch: name, isPrimary: Boolean(at?.primary), detached: !name };
  if (!name) return base;
  const [refs, names, status, main, submodules, gone] = await Promise.all([
    git(primary, "for-each-ref", BRANCH_REF_FORMAT, `refs/heads/${name}`),
    git(primary, "remote"),
    path ? git(path, ...REMOVAL_STATUS) : null,
    defaultBranch(primary),
    path ? unpushedSubmodules(path) : [],
    path ? null : goneBranches(primary, porcelain).then((all) => all.get(name) ?? null),
  ]);
  const ref = branchFacts(refs, names, name);
  if (!ref) throw new Error(`${name} is not a local branch`);
  const remote = ref.upstream?.remote;
  const sameName = !ref.upstream || ref.upstream.head === name;
  const [notInMain, remoteHead, repo] = await Promise.all([
    main ? git(primary, "rev-list", "--count", `refs/heads/${main}..refs/heads/${name}`).then(Number, /** @returns {null} */ () => null) : null,
    remote && sameName ? commitOf(primary, `refs/remotes/${remote}/${name}`) : "",
    sameName ? githubRemote(exec, primary, remote ?? "origin") : null,
  ]);
  const remoteInMain = Boolean(remoteHead && main) && await inAny(primary, remoteHead, [`refs/remotes/${remote}/${main}`, `refs/heads/${main}`]);
  return { ...base, head: ref.head, status, main, notInMain, upstream: ref.upstream, remoteHead, remoteInMain, repo, submodules, gone };
}

// What the cleanup step shows and the engine checks again: wt's prune
// preview in the primary clone, each branch with its commit and, in a
// worktree, plain git status --porcelain and the submodules with commits on
// no remote, as the engine reads them. Also read the default branch and
// the merged worktrees with changes that prune leaves out, from wt list.
/** @param {string} repoPath @returns {Promise<CleanupFacts>} */
export async function cleanupFacts(repoPath) {
  const listed = await checkoutsOf(repoPath);
  const primary = primaryPath(listed, repoPath);
  const [pruned, wt, main] = await Promise.all([
    exec("wt", ["-C", primary, "step", "prune", "--dry-run", "--format", "json"], { cwd: primary, timeout: HINT_TIMEOUT }),
    HINT_READS.wt(primary),
    defaultBranch(primary),
  ]);
  if (pruned.code !== 0) throw new Error(failure(pruned, "wt"));
  const candidates = await eachAtOnce(pruneCandidates(pruned.stdout), async (c) => ({
    ...c,
    head: await commitOf(primary, `refs/heads/${c.branch}`),
    status: c.path ? await git(c.path, ...REMOVAL_STATUS) : null,
    submodules: c.path ? await unpushedSubmodules(c.path) : [],
  }));
  return { primary, main, candidates, changed: mergedWithChanges(listed, wt, candidates) };
}

// wt switch cannot reopen a branch with a stale worktree. Drop only that
// branch's records, leaving moved worktrees available for git worktree repair.
/** @param {string} primary @param {string} branch */
export async function dropStale(primary, branch) {
  const list = await git(primary, "worktree", "list", "--porcelain");
  for (const path of stalePaths(list, branch)) await git(primary, "worktree", "remove", "--", path);
}

/** @param {string[]} args @param {string} cwd */
export async function openPr(args, cwd) {
  const r = await exec("gh", args, { cwd, timeout: HINT_TIMEOUT });
  if (r.code !== 0) throw new Error(failure(r, "gh"));
}

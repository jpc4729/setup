// The expanded sidebar's open pull requests. A branch name is unique only
// within its head repo. Pin both gh commands to that repo, even with GH_REPO
// or a different default repo in a fork, and skip heads from other forks.
import { exec } from "herdr";
import { githubRemote } from "./github.js";

/** @typedef {{repo: string, head: string}} Target */
/** @typedef {Map<string, {pending: boolean, next: number, open: Map<string, number> | null}>} PrCache */

const REFRESH = 60_000;
const AT_ONCE = 3;
const TIMEOUT = 15_000;

/** @param {ReturnType<typeof import("./git-state.js").gitState>} git @param {string} cwd @returns {Promise<Target | null>} */
export async function prTarget(git, cwd) {
  if (!git?.branch || git.gone || (git.upstream && !git.pushTarget)) return null;
  const repo = await githubRemote(exec, cwd, git.pushTarget?.remote ?? "origin");
  const head = git.pushTarget?.remoteRef.slice("refs/heads/".length) ?? git.branch;
  return repo ? { repo, head } : null;
}

// As in repo-start, keep the newest PR per head. A failed read, including
// a missing or signed-out gh, leaves no hints from the previous read.
/** @param {string} repo @param {string} cwd */
async function readPrs(repo, cwd) {
  try {
    const r = await exec("gh", ["pr", "list", "--state", "open", "--json", "number,state,headRefName,isCrossRepository",
      "--limit", "200", "--repo", `github.com/${repo}`], { cwd, timeout: TIMEOUT });
    if (r.code !== 0) return null;
    /** @type {Map<string, number>} */
    const open = new Map();
    for (const pr of JSON.parse(r.stdout)) {
      if (pr?.state !== "OPEN" || pr.isCrossRepository !== false || !pr.headRefName || !Number.isSafeInteger(pr.number)) continue;
      if (pr.number > (open.get(pr.headRefName) ?? 0)) open.set(pr.headRefName, pr.number);
    }
    return open;
  } catch { return null; }
}

// One list per GitHub repo across all shown worktrees. Late reads write
// only their own entry, never a replacement after the repo left the sidebar.
/** @param {PrCache} cache @param {Map<string, {prTarget?: Target}>} git @param {boolean} visible @param {import("gpui-kit").Context} cx */
export function refreshPrs(cache, git, visible, cx) {
  /** @type {Map<string, string>} */
  const shown = new Map();
  for (const [path, state] of git) if (state?.prTarget) shown.set(state.prTarget.repo, path);
  for (const repo of cache.keys()) if (!shown.has(repo)) cache.delete(repo);
  if (!visible) return Infinity;
  const now = Date.now();
  let available = AT_ONCE - [...cache.values()].filter((entry) => entry.pending).length;
  let next = Infinity;
  for (const [repo, path] of shown) {
    const entry = cache.get(repo);
    if (entry && entry.next > now) {
      next = Math.min(next, entry.next);
      continue;
    }
    if (available < 1) continue;
    available--;
    // Avoid moving a menu under the pointer on each periodic refresh. Discard
    // old hints after a long absence, for example when the Mac wakes up.
    const read = { pending: true, next: now + REFRESH, open: entry && now - entry.next < TIMEOUT ? entry.open : null };
    cache.set(repo, read);
    cx.spawn(async (cx) => {
      read.open = await readPrs(repo, path);
      read.pending = false;
      if (cache.get(repo) === read) cx.notify();
    });
  }
  return next;
}

/** @param {PrCache} cache @param {Target} target */
export function openPr(cache, target) {
  const number = target && cache.get(target.repo)?.open?.get(target.head);
  return number ? { ...target, number } : null;
}

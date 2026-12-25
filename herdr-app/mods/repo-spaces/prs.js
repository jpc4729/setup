// The expanded sidebar's open pull requests. A branch name is unique only
// within its head repo. Pin both gh commands to that repo, even with GH_REPO
// or a different default repo in a fork, and skip heads from other forks.
import { exec } from "herdr";
import { githubRemote } from "./github.js";

/** @typedef {{repo: string, head: string}} Target */
/** @typedef {Map<string, {next: number, open: Map<string, number> | null}>} PrCache */

const REFRESH = 60_000;
const AT_ONCE = 3;
const TIMEOUT = 15_000;

// A hidden repo loses its hints immediately, but its gh command still owns
// a slot in this sidebar until it exits.
/** @type {WeakMap<PrCache, Set<string>>} */
const inFlight = new WeakMap();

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

// Forgets repos no longer shown. Gives each repo whose list is due, and has a
// free slot, with a checkout to read it in.
/** @param {PrCache} cache @param {Map<string, {prTarget?: Target}>} git @param {boolean} visible */
export function duePrs(cache, git, visible) {
  /** @type {Map<string, string>} */
  const shown = new Map();
  for (const [path, state] of git) if (state?.prTarget) shown.set(state.prTarget.repo, path);
  for (const repo of cache.keys()) if (!shown.has(repo)) cache.delete(repo);
  if (!visible) return [];
  const now = Date.now(), pending = inFlight.get(cache);
  return [...shown].filter(([repo]) => !pending?.has(repo) && !(cache.get(repo)?.next > now))
    .slice(0, AT_ONCE - (pending?.size ?? 0));
}

// One list per GitHub repo across all shown worktrees. Late reads write
// only their own entry, never a replacement after the repo left the sidebar.
/** @param {PrCache} cache @param {Map<string, {prTarget?: Target}>} git @param {ReturnType<typeof duePrs>} due @param {import("gpui-kit").Context} cx */
export function refreshPrs(cache, git, due, cx) {
  const now = Date.now();
  if (!inFlight.has(cache)) inFlight.set(cache, new Set());
  const pending = inFlight.get(cache);
  for (const [repo, path] of due) {
    const entry = cache.get(repo);
    pending.add(repo);
    const read = { next: now + REFRESH, open: entry?.open ?? null };
    cache.set(repo, read);
    /** @param {Map<string, number> | null} open @param {import("gpui-kit").Context} cx */
    const publish = (open, cx) => {
      const previous = read.open;
      read.open = open;
      for (const state of git.values()) {
        const target = state?.prTarget;
        if (target?.repo === repo && previous?.get(target.head) !== open?.get(target.head)) {
          cx.notify();
          return;
        }
      }
    };
    // Keep the menu still during a normal refresh. Drop stale hints on wake.
    if (read.open && now - entry.next >= TIMEOUT) publish(null, cx);
    cx.spawn(async (cx) => {
      const open = await readPrs(repo, path);
      pending.delete(repo);
      if (cache.get(repo) !== read) return;
      publish(open, cx);
    });
  }
}

/** @param {PrCache} cache @param {Target} target */
export function openPr(cache, target) {
  const number = target && cache.get(target.repo)?.open?.get(target.head);
  return number ? { ...target, number } : null;
}

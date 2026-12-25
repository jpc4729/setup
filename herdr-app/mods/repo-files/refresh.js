// When Files and Changes refresh, and the Git scan that they share. Most of it
// is from Herdr 0.1.21's files and changes mods, under the Apache License 2.0
// in LICENSE. The pause after a refresh and the check for a hidden panel are not.
import { exec, layout, watchFolder, window } from "herdr";
import { findNode } from "./layout.js";

/** @import { Context } from "gpui-kit" */
/** @typedef {{ root: string, pending?: import("herdr").FolderWatch }} Watch */
/** One stay in a folder. `catchUp`: refresh now, without a pause. @typedef {{ on: string | null, dirtyAt: number, watchAt?: number, pollAt?: number, catchUp?: boolean, watch?: Watch | null }} Visit */
/** What this module uses of a view. It sets the last two. @typedef {{ context: Visit | null, loading?: boolean, busy?: boolean, refreshIfDue(cx: Context): void, windowActive?: boolean, hiddenUntil?: number }} Panel */

// The panels share data in one VM, but their host tasks belong to separate copies.
/** @typedef {{ task?: import("gpui-kit").Task, started?: number, status?: import("herdr").ExecResult, error?: unknown, watchAt?: number, pollAt?: number }} Scan */
/** Herdr's own mods use this map too, so keep its key and its records. @type {Map<string, Scan>} */
const scans = (/** @type {any} */ (globalThis))[Symbol.for("herdr.repoStatus.v2")] ??= new Map();

/**
 * @param {string} root @param {string | null} on
 * @param {{ after: number, visiting: boolean, urgent: boolean, allowInactive: boolean }} request
 * @param {Context} cx @param {() => boolean} current @returns {Promise<Scan | null>}
 */
export async function repoStatus(root, on, { after, visiting, urgent, allowInactive }, cx, current) {
  const repo = JSON.stringify([on, root]), now = Date.now();
  for (const [key, scan] of scans) {
    if (scan.pollAt <= now || (!scan.pollAt && scan.task.is_done())) scans.delete(key);
  }
  while (current()) {
    let scan = scans.get(repo);
    const pending = scan && !scan.pollAt && !scan.task.is_done();
    const reusable = scan?.status?.code === 0 && Date.now() < scan.pollAt
      && (scan.started >= after || (!urgent && Date.now() < scan.watchAt));
    if (!reusable && (!pending || (visiting && scan.started !== undefined && scan.started < after))) {
      if (!allowInactive && window()?.active === false) return null;
      /** @type {Scan} */
      const next = {};
      next.task = cx.spawn(async cx => {
        await cx.sleep(25); // Let both listeners for a watch batch join before starting Git.
        if (!allowInactive && window()?.active === false) return;
        next.started = Date.now();
        try {
          next.status = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], { cwd: root, on });
        } catch (error) {
          next.error = error;
        } finally {
          const finished = Date.now(), duration = finished - next.started;
          const delay = duration < 500 ? 0 : Math.min(60000, 5 * duration);
          next.watchAt = finished + delay;
          next.pollAt = finished + Math.max(10000, delay);
          if (next.status?.code !== 0 && scans.get(repo) === next) scans.delete(repo);
        }
      });
      scans.set(repo, next);
      scan = next;
    }
    // Resume through our own host task, so another copy's close cannot cancel our follow-up work.
    while (current() && !scan.pollAt && !scan.task.is_done()) await cx.sleep(50);
    if (!current()) return null;
    if (!scan.pollAt) continue; // The scanning copy closed or reloaded.
    return scan;
  }
  return null;
}

const PAUSE = 2000;

/** Call at the end of a refresh: in a folder that always changes, the next one must not follow at once. @param {Visit} context */
export function pause(context) {
  const next = Date.now() + PAUSE;
  context.watchAt = Math.max(context.watchAt, next);
  context.pollAt = Math.max(context.pollAt, next);
}

/** Whether the panel must refresh now. Call it often: it also notes a return to the window and when a hidden panel was last looked at. @param {Panel} panel @param {string} id the panel's block in the layout */
export function refreshDue(panel, id) {
  const active = window()?.active !== false, { context } = panel;
  const refocused = active && panel.windowActive === false;
  panel.windowActive = active;
  if (!context) return false;
  if (refocused && (context.dirtyAt || !context.watch)) context.catchUp = true;
  if (!active || panel.loading || panel.busy) return false;
  const now = Date.now();
  if (!context.catchUp && !(context.dirtyAt && now >= context.watchAt) && now < context.pollAt) return false;
  // layout() converts the whole tree, so read it last and seldom.
  if (now < panel.hiddenUntil) return false;
  const root = layout(), shown = !findNode(root, "panel")?.hidden && (findNode(root, "panel-body")?.active ?? id) === id;
  if (!shown) panel.hiddenUntil = now + PAUSE;
  return shown;
}

/**
 * Marks the visit when a file in `root` changes, also while the panel is hidden.
 * @param {Panel} panel @param {string} root @param {Visit} context @param {Context} cx
 * @param {(paths: string[]) => void} [changed]
 */
export function watchRepo(panel, root, context, cx, changed) {
  if (context.on || context.watch?.root === root) return;
  context.watch?.pending?.cancel();
  /** @type {Watch} */
  const watch = { root };
  context.watch = watch;
  cx.spawn(async cx => {
    try {
      while (panel.context === context && context.watch === watch) {
        watch.pending = watchFolder(root);
        const paths = await watch.pending;
        if (paths.length && panel.context === context && context.watch === watch) {
          context.dirtyAt = Date.now() + 1;
          changed?.(paths);
          panel.refreshIfDue(cx);
        }
      }
    } catch {
      if (context.watch === watch) context.watch = null;
    }
  });
}

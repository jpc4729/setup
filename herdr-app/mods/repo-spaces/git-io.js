// Shared process and file operations for Git, worktrees and submodules.
import { exec, home, notify, readTextFile, writeTextFile } from "herdr";
import {
  appendLog, CONFLICT_ARGS, GIT_DIR_ARGS, GIT_READS, gitArgv, gitError, gitState, incomingArgs, newestStash,
  STASH_ARGS, stashMoved, STATUS_ARGS, trackArgs,
} from "./git-state.js";
import { errorText, withWarningIcon } from "./menus.js";

/** @import { Toast } from "./menus.js" */

// A ref read that git does not finish in this long counts as unanswered.
export const GIT_TIMEOUT = 10_000;
// A pull, push or sync that git does not finish in this long fails.
export const NET_TIMEOUT = 120_000;
// A gh pr list that does not answer in this long counts as failed.
export const GH_TIMEOUT = 20_000;

/** @param {unknown} error @returns {import("herdr").ExecResult} */
export const failedCommand = (error) => ({ code: -1, stdout: "", stderr: errorText(error) });
/** @param {string} path */
export const tilde = (path) => (path.startsWith(`${home()}/`) ? `~${path.slice(home().length)}` : path);
/** @param {string} title @param {string} [body] @param {Toast["action"]} [action] */
export const warnToast = (title, body, action) => notify(withWarningIcon({ title, body, level: "warning", ...(action ? { action } : {}) }));

// Git reads distinguish a folder outside a repo by the diagnostic text.
/** @param {string} cwd @param {string[]} args */
export const runGit = (cwd, args) => exec("env", ["LC_ALL=C", ...gitArgv(args)], { cwd, timeout: GIT_TIMEOUT });

// Wait for every process to release its slot before propagating a failure.
// Promise.all then unwraps the results in the input tuple's order.
/** @template {unknown[]} T @param {[...T]} runs */
export async function settled(runs) {
  await Promise.allSettled(runs);
  return Promise.all(runs);
}

// The gitState of the folder `path` with `common`, its repo's git folder, and
// `conflict`, what a pull that stopped left. null when it is not in a repo;
// undefined when git did not answer. Rejects when git cannot start, as in a
// deleted folder. It runs no git status: with core.fsmonitor, a status writes
// a cookie in the watched git folder.
/** @param {string} path */
export async function gitOf(path) {
  const [common, dir, head] = await settled([runGit(path, GIT_READS.common), runGit(path, GIT_DIR_ARGS), runGit(path, GIT_READS.head)]);
  // Only git's own "no" is remembered as no repo.
  if (common.code !== 0) return /not a git repository/i.test(common.stderr) ? null : undefined;
  // symbolic-ref exits 1 on a detached HEAD.
  if (dir.code !== 0 || head.code > 1) return undefined;
  const ref = head.stdout.trim();
  const track = ref ? await runGit(path, trackArgs(ref)) : null;
  if (track && track.code !== 0) return undefined;
  const gitDir = dir.stdout.replace(/\n$/, "");
  const conflict = await conflictIn(path, gitDir);
  return { ...gitState(ref, track?.stdout ?? ""), common: common.stdout.replace(/\n$/, ""), gitDir, conflict };
}

// Whether the tracked files of the checkout `path` changed. The status read
// takes no lock and writes no index.
/** @param {string} path */
export async function dirtyOf(path) {
  const status = await exec("env", ["GIT_OPTIONAL_LOCKS=0", ...gitArgv(STATUS_ARGS)], { cwd: path, timeout: GIT_TIMEOUT });
  if (status.code !== 0) throw new Error(`git status exited with ${status.code}`);
  return status.stdout.trim() !== "";
}

// What a merge or rebase that stopped left in the checkout `path` with the git
// folder `dir`: { op, files }, with how many files have conflicts, else null.
/** @param {string} path @param {string} dir */
async function conflictIn(path, dir) {
  const [merge, rebaseMerge, rebaseApply] = await settled(["MERGE_HEAD", "rebase-merge/head-name", "rebase-apply/rebasing"].map((f) => readTextFile(`${dir}/${f}`)));
  const op = merge != null ? "merge" : rebaseMerge != null || rebaseApply != null ? "rebase" : null;
  if (!op) return null;
  const files = await runGit(path, CONFLICT_ARGS);
  return { op, files: files.stdout.split("\0").filter(Boolean).length };
}

// What Stash and Pop need of the checkout `path`: `dirty`, whether tracked
// files changed, and `stash` and `stashSha`, the newest stash's subject and
// commit ("" for none).
/** @param {string} path */
export async function factsOf(path) {
  const [dirty, stash] = await settled([dirtyOf(path), runGit(path, STASH_ARGS)]);
  if (stash.code !== 0) throw new Error(`git stash list exited with ${stash.code}`);
  const newest = newestStash(stash.stdout);
  return { dirty, stash: newest.subject, stashSha: newest.sha };
}

// Rejects when the newest stash of the checkout `path` is no longer `sha`.
/** @param {string} path @param {string} sha */
export async function checkStash(path, sha) {
  const r = await runGit(path, STASH_ARGS);
  if (r.code !== 0) throw new Error(`git stash list exited with ${r.code}`);
  const moved = stashMoved(sha, newestStash(r.stdout).sha);
  if (moved) throw new Error(moved);
}

// The commit that HEAD names in `path`, or null on an unborn branch.
/** @param {string} path */
export async function headOf(path) {
  const r = await runGit(path, ["rev-parse", "-q", "--verify", "HEAD"]);
  return r.code === 0 ? r.stdout.trim() : null;
}

// How many commits a pull brought into `path`, whose HEAD was `before`.
/** @param {string} path @param {string} before */
export async function commitsIn(path, before) {
  const r = await runGit(path, incomingArgs(before));
  return r.code === 0 ? Number(r.stdout.trim()) : 0;
}

// `path`, or a throw when git did not give an absolute path.
/** @param {string} path */
export function absolute(path) {
  if (!path.startsWith("/")) throw new Error("Git did not return an absolute worktree path.");
  return path;
}

// A named space can put a subfolder on the row. Strip just Git's final newline.
/** @param {string} path */
export async function worktreeRoot(path) {
  const r = await runGit(path, ["rev-parse", "--show-toplevel"]);
  if (r.code !== 0) throw new Error(gitError(r, "rev-parse"));
  return absolute(r.stdout.replace(/\n$/, ""));
}

// Appends `line` to the log at `file`. writeTextFile writes only over the text
// it read, so a write from another window in between makes it read again, once.
/** @param {string} file @param {string} line */
export async function writeLog(file, line) {
  await exec("mkdir", ["-p", file.slice(0, file.lastIndexOf("/"))]);
  for (let tries = 1; ; tries++) {
    const text = await readTextFile(file);
    try {
      return await writeTextFile(file, appendLog(text, line), text);
    } catch (e) {
      if (tries === 2) throw e;
    }
  }
}

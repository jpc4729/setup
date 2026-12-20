// Read the worktree and submodule state again under GitEngine's lock before a removal.
import { exec, notify, panes, run, spaces } from "herdr";
import { absolute, failedCommand, gitOf, runGit, tilde, warnToast, GH_TIMEOUT, GIT_TIMEOUT, NET_TIMEOUT } from "./git-io.js";
import { gitArgv, gitError, GIT_READS, MAIN_WORKTREE_ARGS } from "./git-state.js";
import { capital, errorText, withWarningIcon } from "./menus.js";
import { githubRemote } from "./github.js";
import { terminalList } from "./sessions.js";
import {
  worktreeList, worktreeRequestError, seenChanged, removeArgs, wtArgv, deleteRemoteArgs, prArgs, remoteDeleteBlock,
  removeOutcome, removedToast, wtError, needsApproval, HOOKS_ARGS, removeNeedsApproval, approveArgs, submoduleLoss,
  submoduleNames, spacesIn, cleanupRemovals, cleanupToast, PR_LIMIT,
} from "./worktree.js";

/** @import { Context } from "gpui-kit" */
/** @import { GitEngine, ReserveCheckout } from "./git.js" */
/** @import { Toast } from "./menus.js" */
/** @import { Cleanup, CleanupResult, PullRequest, Seen, Worktree, WorktreeRequest } from "./worktree.js" */
/** @typedef {{dir: string, name: string}} ModuleRepo */
/** @typedef {{primary: string, common: string, main: string, target: Worktree, gitDir: string, closing: ReturnType<typeof spacesIn>["close"]}} Plan */

// A wt remove or its hooks that do not finish in this long fail.
const REMOVE_TIMEOUT = 120_000;
// How long a remove waits for the terminals of the spaces it closed to stop.
const CLOSE_WAIT = 10_000;

// Why a worktree request runs nothing: `reason` ends the warning's title,
// `body`, if any, is its text and `action`, if any, what a click on it runs.
export class Refusal extends Error {
  /** @param {string} reason @param {string} [body] @param {Toast["action"]} [action] */
  constructor(reason, body, action) {
    super(reason);
    this.body = body;
    this.action = action;
  }
}

// The default branch of the repo with the primary checkout `primary`, as wt
// and the popup name it, or "" when wt can't say.
/** @param {string} primary */
async function defaultBranch(primary) {
  const r = await exec("wt", ["-C", primary, "config", "state", "default-branch", "get"], { cwd: primary, timeout: GIT_TIMEOUT }).catch(/** @returns {null} */ () => null);
  return r?.code === 0 ? r.stdout.trim() : "";
}

// The commit that `ref` names in the repo of `path`, or "" for none.
/** @param {string} path @param {string} ref */
async function commitOf(path, ref) {
  const r = await runGit(path, ["rev-parse", "-q", "--verify", ref]);
  return r.code === 0 ? r.stdout.trim() : "";
}

// Whether `commit` is in any of `refs`, in the repo of `path`.
/** @param {string} path @param {string} commit @param {string[]} refs */
async function inAny(path, commit, refs) {
  for (const ref of refs) if ((await runGit(path, ["merge-base", "--is-ancestor", commit, ref])).code === 0) return true;
  return false;
}

// The submodule repos that git keeps for the checkout with the git folder
// `gitDir`, nested ones too, that were ever checked out: { name, dir }, as
// Herdr's worktree mod finds them. `config` are the arguments of git config
// that read the parent's .gitmodules.
/** @param {string} gitDir @param {string[]} config @param {ModuleRepo[]} [out] @param {string} [parent] @returns {Promise<ModuleRepo[]>} */
async function submoduleRepos(gitDir, config, out = [], parent = "") {
  const keys = await runGit(gitDir, ["--git-dir", gitDir, "config", ...config, "-z", "--get-regexp", "^submodule\\..*\\.path$"]);
  if (keys.code === 1 && !keys.stderr.trim()) return out; // no .gitmodules, or no submodule in it
  if (keys.code !== 0) throw new Refusal("couldn't check its submodules", gitError(keys, "config"));
  for (const name of submoduleNames(keys.stdout)) {
    const dir = `${gitDir}/modules/${name}`;
    const probe = await runGit(gitDir, ["--git-dir", dir, "rev-parse", "--git-dir"]);
    if (probe.code !== 0) {
      // test -e cannot distinguish a missing directory from a denied stat.
      const absent = await exec("python3", ["-IS", "-c", `import os, sys
try: os.lstat(sys.argv[1])
except FileNotFoundError: sys.exit(0)
sys.exit(1)`, dir]);
      if (absent.code === 0) continue; // never checked out
      throw new Refusal(`couldn't check submodule ${name}`, gitError(probe, "rev-parse"));
    }
    // Names are unique only within their parent: nested ones carry its name.
    out.push({ name: parent + name, dir });
    const nested = await runGit(gitDir, ["--git-dir", dir, "ls-tree", "--full-tree", "HEAD", "--", ".gitmodules"]);
    if (nested.code !== 0) throw new Refusal(`couldn't check submodule ${name}`, gitError(nested, "ls-tree"));
    if (nested.stdout) await submoduleRepos(dir, ["--blob", "HEAD:.gitmodules"], out, `${parent + name}/`);
  }
  return out;
}

// The submodules and commit IDs of the worktree `path` with the git folder
// `gitDir` that hold commits on no remote: a remove deletes their git
// folders, and wt removes a clean worktree anyway. Unlike Herdr's worktree
// mod, the commit that the parent pins counts too, as one made in the
// worktree is on no remote either.
/** @param {string} path @param {string} gitDir */
async function unpushedSubmodules(path, gitDir) {
  const submodules = [];
  for (const m of await submoduleRepos(gitDir, ["--file", `${path}/.gitmodules`])) {
    const local = await runGit(gitDir, ["--git-dir", m.dir, "rev-list", "--all", "--not", "--remotes"]);
    if (local.code !== 0) throw new Refusal(`couldn't check submodule ${m.name}`, gitError(local, "rev-list"));
    const ids = local.stdout.split("\n").filter(Boolean).sort();
    if (ids.length) submodules.push({ name: m.name, ids });
  }
  return submodules;
}

// Refuses while a remove hook of the repo with the primary checkout
// `primary` needs approval, which wt can't ask for without a terminal: the
// warning's click asks for it in one.
/** @param {string} primary */
async function checkRemoveHooks(primary) {
  const r = await exec("wt", HOOKS_ARGS(primary), { cwd: primary, timeout: GIT_TIMEOUT }).catch(failedCommand);
  const asks = r.code === 0 ? removeNeedsApproval(r.stdout) : null;
  if (asks === null) throw new Refusal("couldn't check its project hooks", r.stderr.trim().split("\n").pop() || `wt exited with ${r.code}`);
  if (asks) throw new Refusal("a project hook needs approval", "Click to approve it in a terminal, then remove again.", { name: "space.new", args: { folder: primary, machine: "", argv: ["wt", ...approveArgs(primary)] } });
}

// gh lists heads named `branch` in the base repo, including heads from forks.
// A gh that is missing, signed out or fails refuses: no open PR is then sure.
/** @param {string} path @param {string} branch @param {string} repo @param {boolean} [openOnly] @returns {Promise<PullRequest[]>} */
async function pullRequestsOf(path, branch, repo, openOnly = false) {
  const r = await exec("gh", prArgs(branch, repo, openOnly), { cwd: path, timeout: GH_TIMEOUT }).catch(failedCommand);
  let prs = null;
  try {
    prs = r.code === 0 ? JSON.parse(r.stdout) : null;
  } catch {}
  if (!Array.isArray(prs)) throw new Refusal("couldn't check its pull requests", r.stderr.trim().split("\n").pop() || `gh exited with ${r.code}`);
  // A full history page cannot rule out an older open PR.
  if (!openOnly && prs.length >= PR_LIMIT) return prs.concat(await pullRequestsOf(path, branch, repo, true));
  return prs;
}

// What the request `req` acts on, from the engine's own reads, or a
// Refusal: `primary`, the first of git worktree list; `common`, the repo's
// git folder; `target`, the worktree at req.path, if any, and its `gitDir`;
// and `closing`, the spaces that a remove closes (see spacesIn).
/** @param {GitEngine} engine @param {WorktreeRequest} req @returns {Promise<Plan>} */
export async function worktreePlan(engine, req) {
  const listed = await runGit(req.primary, MAIN_WORKTREE_ARGS);
  if (listed.code !== 0) throw new Refusal(gitError(listed, "worktree list"));
  const list = worktreeList(listed.stdout);
  const primary = list[0]?.path;
  if (primary !== req.primary) throw new Refusal("its repo's primary checkout is elsewhere");
  const target = req.path ? list.find((w) => w.path === req.path) : null;
  if (req.path && !target) throw new Refusal("it is not a worktree of this repo");
  if (target === list[0]) throw new Refusal("it is the primary checkout");
  if (target && target.branch !== req.branch) throw new Refusal(target.detached ? "it has a detached HEAD" : `it is on ${target.branch} now`);
  if (req.action === "remove" && target && target.locked !== null) throw new Refusal("it is locked", target.locked || undefined);
  // wt deletes the branch of a worktree whose folder is gone, and prunes it.
  const holder = !req.path && req.action === "remove" && list.find((w) => w.branch === req.branch && !w.prunable);
  if (holder) throw new Refusal(`it is checked out in ${tilde(holder.path)}`);
  const main = await defaultBranch(primary);
  if (!main) throw new Refusal("Worktrunk could not name the default branch");
  if (req.branch === main) throw new Refusal("it is the default branch");
  if (req.action === "delete-remote" && !(await runGit(primary, ["remote"])).stdout.split("\n").includes(req.remote)) throw new Refusal(`${req.remote} is not a remote of this repo`);
  const repo = await runGit(primary, GIT_READS.common);
  if (repo.code !== 0) throw new Refusal(gitError(repo, "rev-parse"));
  const common = absolute(repo.stdout.replace(/\n$/, ""));
  if (!target) return { primary, common, main, target: null, gitDir: null, closing: [] };
  const current = await gitOf(target.path);
  if (!current || current.common !== common || current.branch !== target.branch) throw new Refusal("the checkout changed");
  const { gitDir } = current;
  await engine.refuseWorking(target.path, gitDir);
  if (req.action !== "remove") return { primary, common, main, target, gitDir, closing: [] };
  const { close, blocker } = spacesIn(spaces(), panes(), target.path);
  if (blocker) throw new Refusal(`its space ${blocker.space} also has a terminal in ${blocker.cwd ? tilde(blocker.cwd) : "another folder"}`);
  await checkRemoveHooks(primary);
  return { primary, common, main, target, gitDir, closing: close };
}

// The engine's fresh read of what the popup showed (see seenChanged).
/** @param {WorktreeRequest} req @param {Plan} plan @returns {Promise<Seen>} */
async function seenNow(req, { primary, target, gitDir }) {
  if (req.action === "delete-remote") return { remoteHead: await commitOf(primary, `refs/remotes/${req.remote}/${req.branch}`) };
  const head = await commitOf(primary, `refs/heads/${req.branch}`);
  if (!target) return { head };
  const status = await exec("env", ["GIT_OPTIONAL_LOCKS=0", ...gitArgv(["status", "--porcelain", "--untracked-files=all"])], { cwd: target.path, timeout: GIT_TIMEOUT });
  if (status.code !== 0) throw new Refusal(gitError(status, "status"));
  return { head, status: status.stdout, submodules: await unpushedSubmodules(target.path, gitDir) };
}

/** @param {GitEngine} engine @param {WorktreeRequest} req @param {Plan} plan @param {string} label */
export async function checkApproval(engine, req, plan, label) {
  const now = await seenNow(req, plan);
  if (!seenChanged(req, now)) return now;
  const lost = now.submodules?.length && req.accept?.submodules !== true ? `${capital(submoduleLoss(now.submodules))}.` : undefined;
  warnToast(`${label} changed. Check it again.`, lost);
  engine.openStart(engine.actionsProps(req, plan.primary));
  return null;
}

// Closes each space of `closing` (see spacesIn) and waits up to CLOSE_WAIT
// for their terminals to stop, as Herdr's worktree mod does; false when
// they did not.
/** @param {Plan["closing"]} closing @param {Context} cx */
async function closeSpaces(closing, cx) {
  const ending = new Set(closing.flatMap((c) => c.terminals));
  for (const { id } of closing) run("space.close", { id, confirmed: true });
  const deadline = Date.now() + CLOSE_WAIT;
  while (ending.size && terminalList().some((t) => t.state === "live" && ending.has(t.address))) {
    if (Date.now() >= deadline) return false;
    await cx.sleep(50);
  }
  return true;
}

// Removes the worktree or branch of `req` with wt, under the lock that
// runWorktreeRequest() holds, after closing the spaces there, while no agent there
// works or waits, checked again before and after the closes. `now` is the
// fresh read: -f only for changes it found and the request accepts.
/** @param {GitEngine} engine @param {WorktreeRequest} req @param {Plan} plan @param {Seen} now @param {string} label @param {Context} cx */
export async function removeWorktree(engine, req, { primary, common, target, gitDir, main, closing }, now, label, cx) {
  if (target && closing.length) {
    await engine.refuseWorking(target.path, gitDir);
    if (!(await closeSpaces(closing, cx))) throw new Refusal("its sessions haven't stopped yet", "Nothing was removed.");
    // A terminal can write files, switch branches or start a new session as it exits.
    const fresh = await worktreePlan(engine, req);
    if (fresh.common !== common || fresh.gitDir !== gitDir || fresh.main !== main) throw new Refusal("the checkout changed");
    if (fresh.closing.length) throw new Refusal("a session is open there");
    now = await checkApproval(engine, req, fresh, label);
    if (!now) return;
  }
  if (target) await engine.refuseWorking(target.path, gitDir);
  const args = removeArgs(primary, req, Boolean(now.status));
  const r = await engine.runLogged(primary, common, wtArgv(args), REMOVE_TIMEOUT, cx);
  if (r.code === 0) {
    return notify(withWarningIcon(removedToast(req, removeOutcome(r.stdout))));
  }
  engine.noteFailure(primary, common);
  if (!needsApproval(r)) return engine.toastFailure("remove", label, wtError(r));
  // Even a clean worktree can gain unpushed submodule commits before the click.
  notify({
    title: `Remove failed in ${label}`, level: "error",
    body: "A project hook needs approval. Click to confirm the removal again.",
    action: { name: `repo-spaces.${engine.actionsCommand(req, primary)}` },
  });
}

// Runs the popup's `cleanup` request: one remove request per branch (see
// cleanupRemovals), each through a remove's own refusals and fresh read
// (see cleanOne), under the repo's lock, held once. One toast says what it
// removed and names each branch it kept, with why.
/** @param {GitEngine} engine @param {Cleanup} req @param {Context} cx */
export async function cleanup(engine, req, cx) {
  const invalid = worktreeRequestError(req);
  if (invalid) return warnToast(`Can't clean up merged: ${invalid}`);
  /** @type {CleanupResult[]} */
  const results = [];
  try {
    const r = await runGit(req.primary, GIT_READS.common);
    if (r.code !== 0) throw new Error(gitError(r, "rev-parse"));
    const common = r.stdout.replace(/\n$/, "");
    await engine.withWorktreeLock(req.action, { primary: req.primary, common }, cx, async (reserve) => {
      for (const removal of cleanupRemovals(req)) {
        const { branch, path } = removal;
        try {
          results.push({ branch, path, outcome: await cleanOne(engine, removal, reserve, cx) });
        } catch (e) {
          results.push({ branch, path, reason: errorText(e) });
        }
      }
    });
  } catch (e) {
    if (e instanceof Refusal) return warnToast(`Can't clean up merged: ${e.message}`);
    return warnToast("Can't clean up merged", errorText(e));
  }
  notify(withWarningIcon(cleanupToast(results)));
}

// Removes one branch of a cleanup, the remove request `req`, under the lock
// that cleanup() holds, after the refusals of worktreePlan and the fresh
// read of a remove. It closes no session, so a worktree with one stays.
// Gives wt's branch outcome; a throw says why it stayed.
/** @param {GitEngine} engine @param {WorktreeRequest} req @param {ReserveCheckout} reserve @param {Context} cx */
async function cleanOne(engine, req, reserve, cx) {
  const plan = await worktreePlan(engine, req);
  reserve(plan);
  const now = await seenNow(req, plan);
  if (now.submodules?.length) throw new Refusal(submoduleLoss(now.submodules));
  if (seenChanged(req, now)) throw new Refusal("it changed since the list showed");
  const r = await engine.runLogged(plan.primary, plan.common, wtArgv(removeArgs(plan.primary, req, Boolean(now.status))), REMOVE_TIMEOUT, cx);
  if (r.code !== 0) throw new Refusal(needsApproval(r) ? "a project hook needs approval" : wtError(r));
  return removeOutcome(r.stdout);
}

// Deletes the remote branch of `req` with --force-with-lease at the commit
// the popup showed, under the lock that runWorktreeRequest() holds: never while a PR
// from it is open, else only when its commit is in the default branch or a
// PR from it that was merged or closed ended at that commit.
/** @param {GitEngine} engine @param {WorktreeRequest} req @param {Plan} plan @param {string} label @param {Context} cx */
export async function deleteRemote(engine, req, { primary, common, main }, label, cx) {
  const repo = await githubRemote(exec, primary, req.remote);
  if (!repo) throw new Refusal("fetch and push must name one GitHub repository");
  if (repo !== req.seen.repo) throw new Refusal("the remote changed since review");
  const merged = await inAny(primary, req.seen.remoteHead, [`refs/remotes/${req.remote}/${main}`, `refs/heads/${main}`]);
  const block = remoteDeleteBlock(await pullRequestsOf(primary, req.branch, repo), merged, req.seen.remoteHead);
  if (block) throw new Refusal(block);
  const config = await engine.configOf(primary);
  if (repo !== await githubRemote(exec, primary, req.remote)) throw new Refusal("the remote changed during the PR check");
  const r = await engine.runLogged(primary, common, gitArgv(deleteRemoteArgs(config.ssh, req.remote, req.branch, req.seen.remoteHead)), NET_TIMEOUT, cx);
  if (r.code === 0) return notify({ title: `Deleted ${label}`, level: "success" });
  engine.noteFailure(primary, common);
  engine.toastFailure("delete", label, gitError(r, "push"));
}

// The sidebar's git engine: what it knows of each shown local checkout's git
// and what it runs there. It reads each checkout's branch, upstream, counts
// and stopped pull from local refs, watches each repo's git folder, fetches
// on a click and on auto-fetch, and runs pull, push, sync, stash, pop and
// abort, one network operation per repo and one local operation per checkout
// at a time. It also takes the repo-start popup's worktree requests: it
// removes a linked worktree with wt, with or without its branch, deletes a
// merged remote branch, and cleans up merged worktrees and branches one
// remove at a time, each after it checks the repo again itself. Each
// fetch and git or wt write goes to the log that the repo-git dialog reads,
// and pull, push, sync, removals and failures show a toast. main.js draws the
// rows and the menu from its state and calls it; the data is in model.js,
// and the worktree requests' checks, arguments and toasts in worktree.js.

import { spaces, panes, terminals, run, exec, notify, home, checking, window, shared, watchFolder, readTextFile, writeTextFile } from "herdr";
import { gitArgv, GIT_READS, trackArgs, gitState, fetchArgs, CONFIG_ARGS, repoConfig, autoFetchDue, logPath, logLine, appendLog, repoLabel, gitError, opArgs, GIT_DIR_ARGS, CONFLICT_ARGS, STATUS_ARGS, STASH_ARGS, ago, gitActions, liveAgents, confirmText, doneToast, placeAt, shownPlace, configDue, newestStash, stashMoved, incomingArgs, failureAfterRead, offWarning, cantTitle, copiedToast, fsmonitorOnly, MAIN_WORKTREE_ARGS, mainWorktree, srcRepo, agentLines, withWarningIcon } from "./model.js";
import { worktreeList, worktreeRequestError, worktreeLabel, seenChanged, removeArgs, wtArgv, deleteRemoteArgs, prArgs, remoteDeleteBlock, removeOutcome, removedToast, wtError, needsApproval, HOOKS_ARGS, removeNeedsApproval, approveArgs, submoduleLoss, submoduleNames, spacesIn, cleanupRemovals, cleanupToast } from "./worktree.js";

// A ref read that git does not finish in this long counts as unanswered.
const GIT_TIMEOUT = 10_000;
// Checkouts read together, as in the shipped spaces mod: all at once, a few
// hundred would run out of the app's open files.
const GIT_AT_ONCE = 6;
// With the window in front, a checkout's refs are read again this long after
// the last read, for changes that its repo's watch missed.
const GIT_FALLBACK = 60_000;

// Git reads distinguish a folder outside a repo by the diagnostic text.
const runGit = (cwd, args) => exec("env", ["LC_ALL=C", ...gitArgv(args)], { cwd, timeout: GIT_TIMEOUT });

// All runs, finished: a checkout is not done while one of its runs still holds a slot.
async function settled(runs) {
  const done = await Promise.allSettled(runs);
  const failed = done.find((d) => d.status === "rejected");
  if (failed) throw failed.reason;
  return done.map((d) => d.value);
}

// The gitState of the folder `path` with `common`, its repo's git folder, and
// `conflict`, what a pull that stopped left. null when it is not in a repo;
// undefined when git did not answer. Rejects when git cannot start, as in a
// deleted folder. It runs no git status: with core.fsmonitor, a status writes
// a cookie in the watched git folder.
async function gitOf(path) {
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
async function dirtyOf(path) {
  const status = await exec("env", ["GIT_OPTIONAL_LOCKS=0", ...gitArgv(STATUS_ARGS)], { cwd: path, timeout: GIT_TIMEOUT });
  if (status.code !== 0) throw new Error(`git status exited with ${status.code}`);
  return status.stdout.trim() !== "";
}

// What a merge or rebase that stopped left in the checkout `path` with the git
// folder `dir`: { op, files }, with how many files have conflicts, else null.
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
export async function factsOf(path) {
  const [dirty, stash] = await settled([dirtyOf(path), runGit(path, STASH_ARGS)]);
  if (stash.code !== 0) throw new Error(`git stash list exited with ${stash.code}`);
  const newest = newestStash(stash.stdout);
  return { dirty, stash: newest.subject, stashSha: newest.sha };
}

// Rejects when the newest stash of the checkout `path` is no longer `sha`.
async function checkStash(path, sha) {
  const r = await runGit(path, STASH_ARGS);
  if (r.code !== 0) throw new Error(`git stash list exited with ${r.code}`);
  const moved = stashMoved(sha, newestStash(r.stdout).sha);
  if (moved) throw new Error(moved);
}

// The commit that HEAD names in `path`, or null on an unborn branch.
async function headOf(path) {
  const r = await runGit(path, ["rev-parse", "-q", "--verify", "HEAD"]);
  return r.code === 0 ? r.stdout.trim() : null;
}

// How many commits a pull brought into `path`, whose HEAD was `before`.
async function commitsIn(path, before) {
  const r = await runGit(path, incomingArgs(before));
  return r.code === 0 ? Number(r.stdout.trim()) : 0;
}

const tilde = (path) => (path.startsWith(`${home()}/`) ? `~${path.slice(home().length)}` : path);

// The commit may move during a pull, but its checkout and destination must not.
const sameTarget = (a, b) => a.gitDir === b.gitDir && a.branch === b.branch && a.upstream === b.upstream
  && a.pushTarget?.remote === b.pushTarget?.remote && a.pushTarget?.remoteRef === b.pushTarget?.remoteRef;

const warnToast = (title, body, action) => notify(withWarningIcon({ title, body, level: "warning", ...(action ? { action } : {}) }));

// The repo-confirm dialog's height with no agent line, and each line's.
const CONFIRM_HEIGHT = 200;
const CONFIRM_LINE = 20;

// A fetch that git does not finish in this long fails.
const FETCH_TIMEOUT = 60_000;
// Repos that fetch on their own at the same time, at most.
const FETCH_AT_ONCE = 3;
// How often the sidebar looks for a repo whose auto-fetch is due.
export const AUTOFETCH_TICK = 15_000;
// A pull, push or sync that git does not finish in this long fails.
const NET_TIMEOUT = 120_000;
// A stash, pop or abort that git does not finish in this long fails.
const LOCAL_TIMEOUT = 60_000;
// A confirm answered later than this after it opened runs nothing and says so.
const CONFIRM_TTL = 60_000;
const EXPIRED = "Confirmation expired. Nothing ran.";
// A wt remove or its hooks that do not finish in this long fail.
const REMOVE_TIMEOUT = 120_000;
// How long a remove waits for the terminals of the spaces it closed to stop.
const CLOSE_WAIT = 10_000;
// A gh pr list that does not answer in this long counts as failed.
const GH_TIMEOUT = 20_000;
// For this long after a failure, repo-spaces.git-output (its toast's action)
// shows the failed checkout's output rather than the shown checkout's.
const FAILED_RECENT = 120_000;
// The operations that ask first while an agent works or waits in the checkout,
// and those that always ask first, as they drop work.
const ASKS = new Set(["pull", "sync", "stash", "pop", "abort"]);
const ALWAYS_ASKS = new Set(["abort"]);
export const capital = (s) => s[0].toUpperCase() + s.slice(1);

// Copies the text that `read` resolves to and says so by `what` it is, such
// as "path", or says why it could not.
async function copyFrom(what, read, cx) {
  try {
    const text = await read();
    cx.write_to_clipboard(text);
    notify(copiedToast(what, text));
  } catch (e) {
    notify({ title: `Couldn't copy ${what}`, body: String(e?.message ?? e), level: "error" });
  }
}

// `path`, or a throw when git did not give an absolute path.
function absolute(path) {
  if (!path.startsWith("/")) throw new Error("Git did not return an absolute worktree path.");
  return path;
}

// Appends `line` to the log at `file`. writeTextFile writes only over the text
// it read, so a write from another window in between makes it read again, once.
async function writeLog(file, line) {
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

// Why a worktree request runs nothing: `reason` ends the warning's title,
// `body`, if any, is its text and `action`, if any, what a click on it runs.
class Refusal extends Error {
  constructor(reason, body, action) {
    super(reason);
    this.body = body;
    this.action = action;
  }
}

// The default branch of the repo with the primary checkout `primary`, as wt
// and the popup name it, or "" when wt can't say.
async function defaultBranch(primary) {
  const r = await exec("wt", ["-C", primary, "config", "state", "default-branch", "get"], { cwd: primary, timeout: GIT_TIMEOUT }).catch(() => null);
  return r?.code === 0 ? r.stdout.trim() : "";
}

// The commit that `ref` names in the repo of `path`, or "" for none.
async function commitOf(path, ref) {
  const r = await runGit(path, ["rev-parse", "-q", "--verify", ref]);
  return r.code === 0 ? r.stdout.trim() : "";
}

// Whether `commit` is in any of `refs`, in the repo of `path`.
async function inAny(path, commit, refs) {
  for (const ref of refs) if ((await runGit(path, ["merge-base", "--is-ancestor", commit, ref])).code === 0) return true;
  return false;
}

// The submodule repos that git keeps for the checkout with the git folder
// `gitDir`, nested ones too, that were ever checked out: { name, dir }, as
// Herdr's worktree mod finds them. `config` are the arguments of git config
// that read the parent's .gitmodules.
async function submoduleRepos(gitDir, config, out = [], parent = "") {
  const keys = await runGit(gitDir, ["--git-dir", gitDir, "config", ...config, "-z", "--get-regexp", "^submodule\\..*\\.path$"]);
  if (keys.code !== 0) return out; // no .gitmodules, or no submodule in it
  for (const name of submoduleNames(keys.stdout)) {
    const dir = `${gitDir}/modules/${name}`;
    if ((await runGit(gitDir, ["--git-dir", dir, "rev-parse", "--git-dir"])).code !== 0) continue; // never checked out
    // Names are unique only within their parent: nested ones carry its name.
    out.push({ name: parent + name, dir });
    if ((await runGit(gitDir, ["--git-dir", dir, "cat-file", "-e", "HEAD:.gitmodules"])).code === 0) await submoduleRepos(dir, ["--blob", "HEAD:.gitmodules"], out, `${parent + name}/`);
  }
  return out;
}

// The names of the submodules of the worktree `path` with the git folder
// `gitDir` that hold commits on no remote: a remove deletes their git
// folders, and wt removes a clean worktree anyway. Unlike Herdr's worktree
// mod, the commit that the parent pins counts too, as one made in the
// worktree is on no remote either.
async function unpushedSubmodules(path, gitDir) {
  const names = [];
  for (const m of await submoduleRepos(gitDir, ["--file", `${path}/.gitmodules`])) {
    const local = await runGit(gitDir, ["--git-dir", m.dir, "rev-list", "-n1", "--all", "--not", "--remotes"]);
    if (local.code !== 0) throw new Refusal(`couldn't check submodule ${m.name}`, gitError(local, "rev-list"));
    if (local.stdout.trim()) names.push(m.name);
  }
  return names;
}

// Refuses while a remove hook of the repo with the primary checkout
// `primary` needs approval, which wt can't ask for without a terminal: the
// warning's click asks for it in one.
async function checkRemoveHooks(primary) {
  const r = await exec("wt", HOOKS_ARGS(primary), { cwd: primary, timeout: GIT_TIMEOUT }).catch((e) => ({ code: -1, stdout: "", stderr: String(e?.message ?? e) }));
  const asks = r.code === 0 ? removeNeedsApproval(r.stdout) : null;
  if (asks === null) throw new Refusal("couldn't check its project hooks", r.stderr.trim().split("\n").pop() || `wt exited with ${r.code}`);
  if (asks) throw new Refusal("a project hook needs approval", "Click to approve it in a terminal, then remove again.", { name: "space.new", args: { folder: primary, machine: "", argv: ["wt", ...approveArgs(primary)] } });
}

// gh's pull requests from `branch` in the repo of `path`, [{ number, state, headRefOid }].
// A gh that is missing, signed out or fails refuses: no open PR is then sure.
async function pullRequestsOf(path, branch) {
  const r = await exec("gh", prArgs(branch), { cwd: path, timeout: GH_TIMEOUT }).catch((e) => ({ code: -1, stdout: "", stderr: String(e?.message ?? e) }));
  let prs = null;
  try {
    prs = r.code === 0 ? JSON.parse(r.stdout) : null;
  } catch {}
  if (!Array.isArray(prs)) throw new Refusal("couldn't check its pull requests", r.stderr.trim().split("\n").pop() || `gh exited with ${r.code}`);
  return prs;
}

export class GitEngine {
  // `sidebar` builds the sidebar's model from spaces(), for the label and the
  // agents of a checkout and for the shown one; `done(path, cx)` runs after
  // each operation in the checkout `path`; `openStart(props)` opens the
  // repo-start popup as the sidebar does, for a worktree's actions; and
  // `showOverlay(spec)` opens its dialogs as the sidebar opens every overlay.
  constructor(sidebar, done, openStart, showOverlay) {
    this.sidebar = sidebar;
    this.done = done;
    this.openStart = openStart;
    this.showOverlay = showOverlay;
    this.staleAt = Infinity; // when a shown checkout's git is due again
    this.git = new Map(); // each local place's path to its gitState with `common`, its repo's git folder; null for no repo
    this.gitAt = new Map(); // each local place's path to when its git read last started
    this.gitUnsure = new Set(); // the paths whose last read git did not answer, read again later
    this.gitQueue = new Set(); // the paths to read next
    this.gitReading = false; // whether refreshGit's loop runs
    this.watching = new Map(); // each watched repo's git folder to its pending watch
    this.net = new Map(); // each repo's git folder to its running network operation: { op, path, gitDir? }
    this.busy = new Map(); // each checkout's gitDir to its running local operation: stash, pop, abort-merge or abort-rebase
    this.stashing = new Map(); // each repo's git folder to its running stash or pop: { op, path }, as its checkouts share refs/stash
    this.fetched = new Map(); // each repo's git folder to its last fetch: { started, ended, error, okAt }
    this.failed = new Map(); // each checkout's path to its last failed operation: failureAfterRead's { op, error, at, stamp }
    this.lastFailed = null; // the last failure: { path, repo, at }, for repo-spaces.git-output
    this.config = new Map(); // each checkout path to its last read of git config: { at, pending }
    this.configKnown = new Map(); // each checkout path to its loaded repoConfig
    this.configStamp = shared("repo-git.changed"); // the repo-git dialog's last write, which reads every checkout again
    this.logging = Promise.resolve(); // the last log write, which the next one waits for
    this.pending = null; // the operation and target of the most recent confirmation
    this.confirmId = 0;
    this.answered = new Set(); // the confirm answers this copy handled, so a second delivery stays quiet
    this.worktreeTaken = 0; // the `at` of the last worktree request this copy took
    this.actionsLater = new Map(); // each toast action's command to the popup props that it opens
    // Every shown copy of the sidebar gets each answer, so a confirm's command
    // names the copy that opened it.
    this.copyId = Math.random().toString(36).slice(2, 8);
  }

  // Starts the git reads of the local places at `paths` that are due: new
  // ones, and with the window in front, those not read for GIT_FALLBACK. Forgets
  // the other places and stops watching the repos that none of them is in.
  // Never in `herdr-app check`.
  refreshDue(paths, cx) {
    this.staleAt = Infinity;
    if (checking()) return;
    const shown = new Set(paths);
    for (const path of this.gitAt.keys()) if (!shown.has(path)) {
      this.git.delete(path);
      this.gitAt.delete(path);
      this.gitUnsure.delete(path);
    }
    const repos = new Set([...this.git.values()].filter(Boolean).map((g) => g.common));
    for (const [common, pending] of this.watching) if (!repos.has(common)) {
      this.watching.delete(common);
      pending.cancel();
    }
    for (const common of this.fetched.keys()) if (!repos.has(common)) this.fetched.delete(common);
    for (const path of this.config.keys()) if (!shown.has(path)) this.config.delete(path);
    for (const path of this.configKnown.keys()) if (!shown.has(path)) this.configKnown.delete(path);
    for (const path of this.failed.keys()) if (!shown.has(path)) this.failed.delete(path);
    const now = Date.now();
    const front = window().active;
    const due = [];
    for (const path of paths) {
      if (!this.gitAt.has(path)) { due.push(path); continue; }
      if (!front || !(this.git.get(path) || this.gitUnsure.has(path))) continue;
      const next = this.gitAt.get(path) + GIT_FALLBACK;
      if (now >= next) due.push(path);
      else this.staleAt = Math.min(this.staleAt, next);
    }
    if (due.length) this.refreshGit(due, cx);
  }

  // The repo-git dialog changed git config: a read of each checkout reads
  // its repo's config again.
  followConfigChange(cx) {
    const configStamp = shared("repo-git.changed");
    if (!checking() && configStamp !== this.configStamp) {
      this.configStamp = configStamp;
      this.config.clear();
      this.configKnown.clear();
      this.refreshGit([...this.git.keys()], cx);
    }
  }

  // Reads GIT_AT_ONCE checkouts at a time, each once however often it was
  // asked for meanwhile, as in the shipped spaces mod.
  refreshGit(paths, cx) {
    for (const path of paths) this.gitQueue.add(path);
    if (this.gitReading) return;
    this.gitReading = true;
    cx.spawn(async (cx) => {
      while (this.gitQueue.size) {
        const list = [...this.gitQueue];
        this.gitQueue.clear();
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(GIT_AT_ONCE, list.length) }, async () => {
          while (next < list.length) await this.readGit(list[next++], cx);
        }));
      }
      this.gitReading = false;
      cx.notify();
    });
  }

  // One place's branch, upstream and counts, from local refs only, with
  // `dirty`, whether its tracked files changed (null when that read failed),
  // then a watch on its repo's git folder. A place that went or was read again
  // meanwhile drops this result. On undefined, git did not answer: the place
  // keeps what it showed and is read again later.
  async readGit(path, cx) {
    const at = Date.now();
    this.gitAt.set(path, at);
    let git;
    try {
      const [state, dirty] = await settled([gitOf(path), dirtyOf(path).catch(() => null)]);
      git = state && { ...state, dirty };
    } catch {
      // git could not start, as in a deleted folder.
    }
    if (this.gitAt.get(path) !== at) return;
    if (git === undefined) { this.gitUnsure.add(path); return; }
    this.gitUnsure.delete(path);
    this.git.set(path, git);
    const failed = failureAfterRead(this.failed.get(path), git, at);
    if (failed) this.failed.set(path, failed);
    else this.failed.delete(path);
    if (!git) return;
    this.watch(git.common, cx);
    // Pull's state needs its repo's pull strategy, which can change by hand:
    // a git config write changes the watched git folder.
    await this.configOf(path, at);
  }

  // Fetches, commits and branch switches in any checkout of a repo change its
  // git folder, so a change there reads its checkouts again. As in the shipped
  // spaces mod, a watch that fails is dropped: the next read starts it again.
  // The cookies that the sidebar's own git status writes there change nothing.
  watch(common, cx) {
    if (this.watching.has(common)) return;
    const pending = watchFolder(common);
    this.watching.set(common, pending);
    cx.spawn(async (cx) => {
      let current = pending;
      try {
        for (;;) {
          const changed = await current;
          if (this.watching.get(common) !== current) return;
          if (!fsmonitorOnly(changed)) {
            const paths = this.checkoutsOf(common);
            if (!paths.length) break;
            this.refreshGit(paths, cx);
          }
          current = watchFolder(common);
          this.watching.set(common, current);
        }
      } catch {}
      if (this.watching.get(common) === current) this.watching.delete(common);
    });
  }

  // The shown local places in the repo with the git folder `common`.
  checkoutsOf(common) {
    return [...this.git].filter(([, g]) => g?.common === common).map(([path]) => path);
  }

  // Effective config can differ between worktrees. Reuse a read for this
  // path only if it started at `since` or later.
  async configOf(path, since = 0) {
    if (configDue(this.config.get(path), since)) {
      // --get-regexp exits 1 when none of the keys is set.
      this.config.set(path, { at: Date.now(), pending: runGit(path, CONFIG_ARGS).then((r) => (r.code === 0 || r.code === 1 ? repoConfig(r.stdout) : null), () => null) });
    }
    const entry = this.config.get(path);
    const config = await entry.pending;
    if (this.config.get(path) !== entry) return config ?? repoConfig("");
    if (config) this.configKnown.set(path, config);
    else this.config.delete(path);
    return config ?? repoConfig("");
  }

  // Fetches each shown repo whose auto-fetch is due, FETCH_AT_ONCE at most,
  // and only while the window shows.
  autoFetch(cx) {
    if (!window()?.visible) return;
    for (const [path, g] of this.git) {
      const config = this.configKnown.get(path);
      if (!g || !config || !autoFetchDue(config, this.fetched.get(g.common)?.started ?? 0, Date.now())) continue;
      cx.spawn((cx) => {
        if (this.net.size < FETCH_AT_ONCE) return this.fetchRepo(g.common, path, cx, true);
      });
    }
  }

  // Fetches the repo with the git folder `common` in its checkout `path`, as
  // the only network operation of that repo, logs it and reads its checkouts
  // again. Its error shows until the repo fetches or pulls again, with a toast,
  // which an `auto` fetch gives only for the first of a run of failures. A
  // fetch that is not `auto` toasts when it worked.
  async fetchRepo(common, path, cx, auto = false) {
    if (this.net.has(common)) return;
    this.net.set(common, { op: "fetch", path });
    cx.notify();
    const started = Date.now();
    const last = this.fetched.get(common);
    let r;
    try {
      r = await this.runLogged(path, common, gitArgv(fetchArgs((await this.configOf(path)).ssh)), FETCH_TIMEOUT, cx);
    } finally {
      this.net.delete(common);
    }
    const ended = Date.now();
    const error = r.code === 0 ? null : gitError(r, "fetch");
    this.fetched.set(common, { started, ended, error, okAt: error ? last?.okAt : ended });
    const label = repoLabel(path, common, home());
    if (error) {
      this.lastFailed = { path, repo: label, at: ended };
      if (!auto || !last?.error) this.toastFailure("fetch", label, error);
    } else if (!auto) {
      notify({ title: doneToast("fetch", label), level: "success" });
    }
    this.refreshGit(this.checkoutsOf(common), cx);
    cx.notify();
  }

  // Runs `env` with `argv` (gitArgv's or wtArgv's) in the checkout `path` of
  // the repo `common` with `timeout`, logs the run and gives exec's result; a
  // program that cannot start gives code -1 with the reason.
  async runLogged(path, common, argv, timeout, cx) {
    const started = Date.now();
    let r;
    try {
      r = await exec("env", argv, { cwd: path, timeout });
    } catch (e) {
      r = { code: -1, stdout: "", stderr: String(e?.message ?? e) };
    }
    this.log({ at: new Date(started).toISOString(), repo: repoLabel(path, common, home()), path, argv: ["env", ...argv], code: r.code, ms: Date.now() - started, stdout: r.stdout, stderr: r.stderr }, cx);
    return r;
  }

  // Remembers a failure in the checkout `path` of the repo `common` now, for
  // repo-spaces.git-output.
  noteFailure(path, common) {
    this.lastFailed = { path, repo: repoLabel(path, common, home()), at: Date.now() };
  }

  // The error toast of `op` in `label`; a click on it shows the git output.
  toastFailure(op, label, error) {
    notify({ title: `${capital(op)} failed in ${label}`, body: error, level: "error", action: { name: "repo-spaces.git-output" } });
  }

  // gitActions for the checkout `path` with `git` (its gitState), from what
  // the sidebar knows now: its repo's config, network operation and last
  // fetch, its own running operation, and `facts` for Stash and Pop.
  actionsOf(path, git, facts, config = this.configKnown.get(path) ?? repoConfig("")) {
    return gitActions({
      git, config, path, facts,
      net: this.net.get(git.common) ?? null,
      busy: this.busy.get(git.gitDir) ?? null,
      stashing: this.stashing.get(git.common) ?? null,
      repo: repoLabel(path, git.common, home()),
      fetchedAgo: this.fetchedAgo(git.common),
    });
  }

  // A named space can put a subfolder on the row. Resolve the worktree
  // only when copying, and strip just Git's final newline.
  copyWorktree(path, nameOnly, cx) {
    return copyFrom(nameOnly ? "name" : "path", async () => {
      const r = await runGit(path, ["rev-parse", "--show-toplevel"]);
      if (r.code !== 0) throw new Error(gitError(r, "rev-parse"));
      const root = absolute(r.stdout.replace(/\n$/, ""));
      return nameOnly ? root.split("/").pop() || root : root;
    }, cx);
  }

  // The repo of the checkout `path` is its main worktree, the primary clone,
  // which git worktree lists first, also when `path` is a linked worktree.
  copyRepoPath(path, cx) {
    return copyFrom("repo path", async () => {
      const r = await runGit(path, MAIN_WORKTREE_ARGS);
      if (r.code !== 0) throw new Error(gitError(r, "worktree list"));
      return absolute(mainWorktree(r.stdout));
    }, cx);
  }

  // The palette still works in the rail, where no sidebar Git reads run.
  async checkoutDir(path) {
    if (this.git.has(path)) return this.git.get(path)?.gitDir;
    const read = await runGit(path, GIT_DIR_ARGS);
    if (read.code === 0) return read.stdout.replace(/\n$/, "");
    if (/not a git repository/i.test(read.stderr)) return null;
    throw new Error(`Could not check the agents in ${path}.`);
  }

  // Named spaces can put folders of one checkout on different rows. With
  // `below`, an agent whose row or live folder is `path` or under it counts
  // too, as in a repo nested there or a worktree inside its own checkout,
  // whose agents sit on the checkout's row.
  async agentsIn(items, path, gitDir, below = false) {
    const agents = [], matches = new Map([[path, true]]);
    const under = (dir) => below && Boolean(dir) && (dir === path || dir.startsWith(`${path}/`));
    for (const row of items.flatMap(({ group, place }) => group?.places ?? [place])) {
      for (const agent of liveAgents(row)) {
        if (under(agent.cwd)) { agents.push(agent); continue; }
        if (!matches.has(agent.path)) matches.set(agent.path, under(agent.path) || await this.checkoutDir(agent.path) === gitDir);
        if (matches.get(agent.path)) agents.push(agent);
      }
    }
    return agents;
  }

  // Runs the action `name` (pull, push, fetch, sync, stash, pop or abort) in
  // the local checkout at `path`, from a button, the menu or the palette. It
  // reads the checkout's state again first, and says why when the action is
  // off. Pull, Sync, Stash and Pop ask first while a session or sub-agent
  // works or waits there, and Abort always asks, unless this answers the
  // matching confirmation.
  async request(name, path, cx, selected = {}) {
    let git;
    try {
      git = await gitOf(path);
    } catch {
      // git could not start, as in a deleted folder.
    }
    const warn = (body) => warnToast(cantTitle(name, this.labelOf(path), "", git?.conflict?.op), body);
    if (!git) return warn(git === null ? "This folder is not in a git repo." : "Git did not answer.");
    if (name === "abort" && selected.git && selected.git.conflict?.op !== git.conflict?.op) return warn("The stopped operation changed. Open the git menu again.");
    if (selected.git && !sameTarget(selected.git, git)) return warn("The checkout, branch or upstream changed. Try again.");
    const config = await this.configOf(path, Date.now());
    let facts = null, agents = [], items;
    try {
      if (name === "stash" || name === "pop") facts = await factsOf(path);
      items = this.sidebar(spaces()).items;
      if (ASKS.has(name) && !selected.command) agents = await this.agentsIn(items, path, git.gitDir);
    } catch (e) {
      return warn(String(e?.message ?? e));
    }
    if (name === "pop" && selected.stashSha !== undefined) {
      const moved = stashMoved(selected.stashSha, facts.stashSha);
      if (moved) return warn(moved);
    }
    const label = this.labelOf(path);
    const action = this.actionsOf(path, git, facts, config)[name];
    if (!action) return warn(name === "abort" ? "No merge or rebase stopped here." : `No git action ${name}.`);
    if (!action.enabled) {
      if (!action.busy) {
        const { title, body } = offWarning(name, label, action, git.conflict?.op);
        warnToast(title, body);
      }
      return;
    }
    const op = name === "abort" ? `abort-${git.conflict.op}` : name;
    if (agents.length || (ALWAYS_ASKS.has(name) && !selected.command)) {
      const command = `${name}-${this.copyId}${++this.confirmId}-confirmed`;
      this.pending = { op: name, path, command, at: Date.now(), git, stashSha: facts?.stashSha };
      const text = confirmText(op, { label, shownPath: tilde(path), git, config, agents });
      const height = CONFIRM_HEIGHT + CONFIRM_LINE * text.lines.length;
      this.showOverlay({ mod: "repo-confirm", kind: "dialog", width: 460, height, props: { ...text, command: { name: `repo-spaces.${command}` } } });
      return;
    }
    if (name === "fetch") await this.fetchRepo(git.common, path, cx);
    else await this.perform(op, path, git, config, facts, label, cx);
  }

  // Runs `op` in the checkout `path` with `git` (its gitState), `config` (its
  // repo's) and `facts` (factsOf's, for Stash and Pop), as the only network
  // operation of its repo for pull, push and sync, and as the only operation
  // of the checkout otherwise; a stash or pop is also the only one of its
  // repo, and Pop runs only while the newest stash is still the one checked.
  // Sync pushes only after a pull that worked, and only when the branch is
  // then ahead.
  async perform(op, path, git, config, facts, label, cx) {
    const common = git.common;
    const network = op === "pull" || op === "push" || op === "sync";
    const stashes = op === "stash" || op === "pop";
    const net = this.net.get(common);
    if (this.busy.has(git.gitDir) || (net && (network || net.gitDir === git.gitDir)) || (stashes && this.stashing.has(common))) return;
    if (network) this.net.set(common, { op, path, gitDir: git.gitDir });
    else this.busy.set(git.gitDir, op);
    if (stashes) this.stashing.set(common, { op, path });
    cx.notify();
    let r, step = op, pulled = 0, pushed = 0;
    try {
      if (op === "pull" || op === "sync") {
        step = "pull";
        const before = await headOf(path);
        r = await this.runLogged(path, common, gitArgv(opArgs("pull", config.ssh)), NET_TIMEOUT, cx);
        if (r.code === 0) {
          pulled = await commitsIn(path, before);
          // A pull fetches too: it clears the repo's fetch error.
          this.fetched.set(common, { ...this.fetched.get(common), error: null, okAt: Date.now() });
        }
      }
      let toPush = op === "push" ? git : null;
      if (op === "sync" && r.code === 0) {
        step = "sync";
        toPush = await gitOf(path);
        if (!toPush || !sameTarget(git, toPush) || toPush.gone || toPush.behind || toPush.conflict) {
          throw new Error("Could not verify the branch and upstream after pulling. Nothing was pushed.");
        }
      }
      if (toPush?.ahead) {
        step = "push";
        r = await this.runLogged(path, common, gitArgv(opArgs("push", config.ssh, toPush.pushTarget)), NET_TIMEOUT, cx);
        if (r.code === 0) pushed = toPush.ahead;
      }
      if (op === "pop") await checkStash(path, facts.stashSha);
      if (!network) r = await this.runLogged(path, common, gitArgv(opArgs(op, config.ssh)), LOCAL_TIMEOUT, cx);
    } catch (e) {
      r = { code: -1, stdout: "", stderr: String(e?.message ?? e) };
    } finally {
      if (network) this.net.delete(common);
      else this.busy.delete(git.gitDir);
      if (stashes) this.stashing.delete(common);
    }
    if (r.code === 0) {
      this.failed.delete(path);
      const text = doneToast(op, label, { pulled, pushed });
      if (text) notify({ title: text, level: "success" });
    } else {
      const error = gitError(r, step);
      // A read of the checkout after this one drops it once the checkout changed.
      this.failed.set(path, { op: step, error, at: Date.now() });
      this.noteFailure(path, common);
      this.toastFailure(step.startsWith("abort") ? "abort" : step, label, error);
    }
    this.done(path, cx);
    this.refreshGit([path, ...this.checkoutsOf(common)], cx);
    cx.notify();
  }

  // A palette command or a confirm's answer: git-<action> acts on the shown
  // session's checkout, git-output on the last failed one for a while after
  // its toast. A confirm's answer applies only to the latest prompt, once, and
  // within CONFIRM_TTL; any other answer runs nothing and says so, but one
  // this copy already handled, which it ignores.
  gitCommand(command, cx) {
    if (command.endsWith("-confirmed")) {
      const p = this.pending;
      // Another copy of the sidebar, or this one before a reload, opened
      // that prompt; this copy leaves it alone.
      if (!command.split("-").at(-2).startsWith(this.copyId) || this.answered.has(command)) return;
      this.answered.add(command);
      // A newer confirm replaced that prompt.
      if (command !== p?.command) return warnToast(EXPIRED);
      this.pending = null;
      if (Date.now() - p.at > CONFIRM_TTL) warnToast(EXPIRED);
      else cx.spawn((cx) => this.request(p.op, p.path, cx, p));
      return;
    }
    const recent = this.lastFailed && Date.now() - this.lastFailed.at <= FAILED_RECENT ? this.lastFailed : null;
    if (command === "git-output" && recent) {
      this.openGit("output", recent.repo, recent.path);
      return;
    }
    const view = this.sidebar(spaces());
    const x = shownPlace(view.items, view.shown);
    if (!x) {
      notify({ title: "No checkout shown", body: "Git commands act on the checkout of the shown session.", level: "info" });
      return;
    }
    const name = command.slice("git-".length);
    if (name === "output" || name === "settings") this.openGitFor(name, x.path);
    else cx.spawn((cx) => this.request(name, x.path, cx));
  }

  // The popup's worktree request, `worktree-<copyId>` with the request in
  // shared("repo-spaces.worktree"): only the copy it names takes it, once,
  // and not after CONFIRM_TTL. `worktree-remove` and `worktree-cleanup`, from
  // the palette, open the shown checkout's worktree actions and its repo's
  // clean up; `worktree-actions-<copyId><n>`, a toast's action (see
  // actionsCommand), opens the actions that it names.
  worktreeCommand(command, cx) {
    if (command === "worktree-remove") return this.openShownActions(cx);
    if (command === "worktree-cleanup") return this.openShownCleanup(cx);
    if (command.startsWith("worktree-actions-")) {
      const props = this.actionsLater.get(command);
      if (props) this.openStart(props);
      return;
    }
    if (command !== `worktree-${this.copyId}`) return;
    const req = shared("repo-spaces.worktree");
    if (typeof req?.at !== "number" || req.at <= this.worktreeTaken) return;
    this.worktreeTaken = req.at;
    if (Date.now() - req.at > CONFIRM_TTL) return warnToast(EXPIRED);
    cx.spawn((cx) => this.runWorktreeRequest(req, cx));
  }

  // The label of the local place at `path` now, else its folder's name.
  labelOf(path) {
    return placeAt(this.sidebar(spaces()).items, path)?.label ?? path.split("/").pop();
  }

  // The shown session's local place, else null after saying none shows.
  shownForWorktree() {
    const view = this.sidebar(spaces());
    const x = shownPlace(view.items, view.shown);
    if (!x) notify({ title: "No checkout shown", body: "Worktree commands act on the checkout of the shown session.", level: "info" });
    return x;
  }

  // The popup at the worktree actions of the shown session's checkout.
  openShownActions(cx) {
    const x = this.shownForWorktree();
    if (x) cx.spawn(() => this.openActions(x.path));
  }

  // The popup props at the actions of the worktree or branch of the request
  // `req` in the repo with the primary checkout `primary`.
  actionsProps(req, primary) {
    return { step: "actions", repo: srcRepo(primary, home()), path: primary, worktree: req.path, branch: req.branch };
  }

  // A command for a toast's action that opens the popup at the actions of
  // `req` (see actionsProps) when this copy gets it.
  actionsCommand(req, primary) {
    const command = `worktree-actions-${this.copyId}${++this.confirmId}`;
    this.actionsLater.set(command, this.actionsProps(req, primary));
    return command;
  }

  // The popup at the clean up of the shown session's repo.
  openShownCleanup(cx) {
    const x = this.shownForWorktree();
    if (x) cx.spawn(() => this.openCleanup(x.path));
  }

  // The popup at the clean up of the repo that holds `path`, with its primary
  // checkout, or a warning when it is outside git.
  async openCleanup(path) {
    let listed;
    try {
      listed = await runGit(path, MAIN_WORKTREE_ARGS);
    } catch (e) {
      listed = { code: -1, stdout: "", stderr: String(e?.message ?? e) };
    }
    const primary = listed.code === 0 ? worktreeList(listed.stdout)[0]?.path : null;
    if (primary) return this.openStart({ step: "cleanup", repo: srcRepo(primary, home()), path: primary });
    const reason = /not a git repository/i.test(listed.stderr) ? "this folder is not in a git repo" : gitError(listed, "worktree list");
    warnToast(`Can't clean up merged in ${this.labelOf(path)}: ${reason}`);
  }

  // The popup at the actions of the worktree that holds `path`, or a warning
  // when it is the primary checkout or outside git.
  async openActions(path) {
    const refuse = (reason) => warnToast(`Can't remove ${this.labelOf(path)}: ${reason}`);
    let top, dir, common, listed;
    try {
      [top, dir, common, listed] = await settled([["rev-parse", "--show-toplevel"], GIT_DIR_ARGS, GIT_READS.common, MAIN_WORKTREE_ARGS].map((args) => runGit(path, args)));
    } catch (e) {
      return refuse(String(e?.message ?? e));
    }
    if (top.code !== 0) return refuse(/not a git repository/i.test(top.stderr) ? "this folder is not in a git repo" : gitError(top, "rev-parse"));
    const primary = worktreeList(listed.stdout)[0]?.path;
    if (!primary || dir.stdout === common.stdout) return refuse("it is the primary checkout");
    this.openStart({ step: "actions", repo: srcRepo(primary, home()), path: primary, worktree: top.stdout.replace(/\n$/, "") });
  }

  // Runs the worktree request `req` (see worktreeRequestError): it refuses
  // with a warning, running nothing, for the primary checkout, the default
  // branch, a locked worktree, a working or blocked agent there, a space to
  // close that also has a terminal elsewhere, a remove hook that needs
  // approval, or a git operation running in the repo. Then it holds the
  // repo's lock, so fetch, pull, push and sync wait, and reads what the popup
  // showed again: a difference, or changes or submodule commits on no remote
  // that the request does not accept, runs nothing and opens the popup
  // again. A remove closes the idle sessions there and runs wt; a remote
  // delete runs git push.
  async runWorktreeRequest(req, cx) {
    if (req?.action === "cleanup") return this.cleanup(req, cx);
    const invalid = worktreeRequestError(req);
    const label = invalid ? "worktree" : worktreeLabel(req);
    // A remote branch or a branch with no worktree is deleted; a worktree removed.
    const verb = req?.action === "delete-remote" || (req && !req.path) ? "delete" : "remove";
    try {
      if (invalid) throw new Refusal(invalid);
      const plan = await this.worktreePlan(req);
      const { primary, common, gitDir } = plan;
      if (this.net.has(common) || (gitDir && this.busy.has(gitDir)) || this.stashing.has(common)) throw new Refusal("another git operation runs in this repo");
      this.net.set(common, { op: req.action, path: primary, gitDir: gitDir ?? undefined });
      cx.notify();
      try {
        const now = await this.seenNow(req, plan);
        if (seenChanged(req, now)) {
          const lost = now.submodules?.length && req.accept?.submodules !== true ? `${capital(submoduleLoss(now.submodules))}.` : undefined;
          warnToast(`${label} changed. Check it again.`, lost);
          this.openStart(this.actionsProps(req, primary));
          return;
        }
        if (req.action === "delete-remote") await this.deleteRemote(req, plan, label, cx);
        else await this.removeWorktree(req, plan, now, label, cx);
      } finally {
        this.net.delete(common);
        this.refreshGit(this.checkoutsOf(common), cx);
        cx.notify();
      }
    } catch (e) {
      if (e instanceof Refusal) warnToast(`Can't ${verb} ${label}: ${e.message}`, e.body, e.action);
      else warnToast(`Can't ${verb} ${label}`, String(e?.message ?? e));
    }
  }

  // What the request `req` acts on, from the engine's own reads, or a
  // Refusal: `primary`, the first of git worktree list; `common`, the repo's
  // git folder; `target`, the worktree at req.path, if any, and its `gitDir`;
  // and `closing`, the spaces that a remove closes (see spacesIn).
  async worktreePlan(req) {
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
    const common = (await runGit(primary, GIT_READS.common)).stdout.replace(/\n$/, "");
    if (!target) return { primary, common, main, target: null, gitDir: null, closing: [] };
    const gitDir = await this.checkoutDir(target.path);
    await this.refuseWorking(target.path, gitDir);
    if (req.action !== "remove") return { primary, common, main, target, gitDir, closing: [] };
    const { close, blocker } = spacesIn(spaces(), panes(), target.path);
    if (blocker) throw new Refusal(`its space ${blocker.space} also has a terminal in ${blocker.cwd ? tilde(blocker.cwd) : "another folder"}`);
    await checkRemoveHooks(primary);
    return { primary, common, main, target, gitDir, closing: close };
  }

  // Refuses while an agent works or waits in the worktree `path` with the git
  // folder `gitDir` or in a folder under it, whose spaces a remove closes too.
  async refuseWorking(path, gitDir) {
    const agents = await this.agentsIn(this.sidebar(spaces()).items, path, gitDir, true);
    if (agents.length) throw new Refusal(agents.length === 1 ? "an agent works there" : `${agents.length} agents work there`, agentLines(agents).join("\n"));
  }

  // The engine's fresh read of what the popup showed (see seenChanged).
  async seenNow(req, { primary, target, gitDir }) {
    if (req.action === "delete-remote") return { remoteHead: await commitOf(primary, `refs/remotes/${req.remote}/${req.branch}`) };
    const head = await commitOf(primary, `refs/heads/${req.branch}`);
    if (!target) return { head };
    const status = await exec("env", ["GIT_OPTIONAL_LOCKS=0", ...gitArgv(["status", "--porcelain"])], { cwd: target.path, timeout: GIT_TIMEOUT });
    if (status.code !== 0) throw new Refusal(gitError(status, "status"));
    return { head, status: status.stdout, submodules: await unpushedSubmodules(target.path, gitDir) };
  }

  // Closes each space of `closing` (see spacesIn) and waits up to CLOSE_WAIT
  // for their terminals to stop, as Herdr's worktree mod does; false when
  // they did not.
  async closeSpaces(closing, cx) {
    const ending = new Set(closing.flatMap((c) => c.terminals));
    for (const { id } of closing) run("space.close", { id, confirmed: true });
    const deadline = Date.now() + CLOSE_WAIT;
    while (ending.size && terminals().some((t) => t.state === "live" && ending.has(t.address))) {
      if (Date.now() >= deadline) return false;
      await cx.sleep(50);
    }
    return true;
  }

  // Removes the worktree or branch of `req` with wt, under the lock that
  // runWorktreeRequest() holds, after closing the spaces there, while no agent there
  // works or waits, checked again before and after the closes. `now` is the
  // fresh read: -f only for changes it found and the request accepts.
  async removeWorktree(req, { primary, common, target, gitDir, closing }, now, label, cx) {
    if (target) await this.refuseWorking(target.path, gitDir);
    if (!(await this.closeSpaces(closing, cx))) throw new Refusal("its sessions haven't stopped yet", "Nothing was removed.");
    if (target) await this.refuseWorking(target.path, gitDir);
    const args = removeArgs(primary, req, Boolean(now.status));
    const r = await this.runLogged(primary, common, wtArgv(args), REMOVE_TIMEOUT, cx);
    if (r.code === 0) {
      return notify(withWarningIcon(removedToast(req, removeOutcome(r.stdout))));
    }
    this.noteFailure(primary, common);
    if (!needsApproval(r)) return this.toastFailure("remove", label, wtError(r));
    // In a terminal wt can ask for the hook's approval. A loss that the
    // request accepted is never run later with -f or -D: the user confirms
    // it again in the popup, on what is there then.
    const loss = args.includes("-f") || args.includes("-D");
    notify({
      title: `Remove failed in ${label}`, level: "error",
      body: `A project hook needs approval. Click to ${loss ? "confirm the removal again" : "run the removal in a terminal"}.`,
      action: loss ? { name: `repo-spaces.${this.actionsCommand(req, primary)}` } : { name: "space.new", args: { folder: primary, machine: "", argv: ["wt", ...args] } },
    });
  }

  // Runs the popup's `cleanup` request: one remove request per branch (see
  // cleanupRemovals), each through a remove's own refusals and fresh read
  // (see cleanOne), under the repo's lock, held once. One toast says what it
  // removed and names each branch it kept, with why.
  async cleanup(req, cx) {
    const invalid = worktreeRequestError(req);
    if (invalid) return warnToast(`Can't clean up merged: ${invalid}`);
    let common;
    try {
      const r = await runGit(req.primary, GIT_READS.common);
      if (r.code !== 0) throw new Error(gitError(r, "rev-parse"));
      common = r.stdout.replace(/\n$/, "");
    } catch (e) {
      return warnToast("Can't clean up merged", String(e?.message ?? e));
    }
    if (this.net.has(common) || this.stashing.has(common)) return warnToast("Can't clean up merged: another git operation runs in this repo");
    this.net.set(common, { op: "cleanup", path: req.primary });
    cx.notify();
    const results = [];
    try {
      for (const removal of cleanupRemovals(req)) {
        const { branch, path } = removal;
        try {
          results.push({ branch, path, outcome: await this.cleanOne(removal, cx) });
        } catch (e) {
          results.push({ branch, path, reason: String(e?.message ?? e) });
        }
      }
    } finally {
      this.net.delete(common);
      this.refreshGit(this.checkoutsOf(common), cx);
      cx.notify();
    }
    notify(withWarningIcon(cleanupToast(results)));
  }

  // Removes one branch of a cleanup, the remove request `req`, under the lock
  // that cleanup() holds, after the refusals of worktreePlan and the fresh
  // read of a remove. It closes no session, so a worktree with one stays.
  // Gives wt's branch outcome; a throw says why it stayed.
  async cleanOne(req, cx) {
    const plan = await this.worktreePlan(req);
    if (plan.gitDir && this.busy.has(plan.gitDir)) throw new Refusal("another git operation runs in this repo");
    if (plan.closing.length) throw new Refusal("a session is open there");
    const now = await this.seenNow(req, plan);
    if (now.submodules?.length) throw new Refusal(submoduleLoss(now.submodules));
    if (seenChanged(req, now)) throw new Refusal("it changed since the list showed");
    const r = await this.runLogged(plan.primary, plan.common, wtArgv(removeArgs(plan.primary, req, Boolean(now.status))), REMOVE_TIMEOUT, cx);
    if (r.code !== 0) throw new Refusal(needsApproval(r) ? "a project hook needs approval" : wtError(r));
    return removeOutcome(r.stdout);
  }

  // Deletes the remote branch of `req` with --force-with-lease at the commit
  // the popup showed, under the lock that runWorktreeRequest() holds: never while a PR
  // from it is open, else only when its commit is in the default branch or a
  // PR from it that was merged or closed ended at that commit.
  async deleteRemote(req, { primary, common, main }, label, cx) {
    const merged = await inAny(primary, req.seen.remoteHead, [`refs/remotes/${req.remote}/${main}`, `refs/heads/${main}`]);
    const block = remoteDeleteBlock(await pullRequestsOf(primary, req.branch), merged, req.seen.remoteHead);
    if (block) throw new Refusal(block);
    const config = await this.configOf(primary);
    const r = await this.runLogged(primary, common, gitArgv(deleteRemoteArgs(config.ssh, req.remote, req.branch, req.seen.remoteHead)), NET_TIMEOUT, cx);
    if (r.code === 0) return notify({ title: `Deleted ${label}`, level: "success" });
    this.noteFailure(primary, common);
    this.toastFailure("delete", label, gitError(r, "push"));
  }

  // The repo-git dialog at `tab` for the checkout `path`.
  openGitFor(tab, path) {
    const common = this.git.get(path)?.common;
    this.openGit(tab, common ? repoLabel(path, common, home()) : null, path);
  }

  // The repo-git dialog at its `tab` ("settings" or "output") for the checkout
  // `path` of `repo` (owner/repo, or null for the dialog to name it).
  openGit(tab, repo, path) {
    this.showOverlay({ mod: "repo-git", kind: "dialog", width: 560, height: 600, props: { tab, repo, path } });
  }

  // How long ago the repo `common` last fetched or pulled here, or null.
  fetchedAgo(common) {
    const okAt = this.fetched.get(common)?.okAt;
    return okAt ? ago(okAt, Date.now()) : null;
  }

  // Appends the operation `entry` to the log after this sidebar's last write.
  // The task reports a write that failed; the next write goes on regardless.
  log(entry, cx) {
    const line = logLine(entry);
    this.logging = this.logging.catch(() => {}).then(() => writeLog(logPath(home()), line));
    cx.spawn(() => this.logging);
  }
}

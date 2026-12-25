// Coordinate Git operations and confirmation dialogs across copies of the sidebar.
// All mutations, including worktree removal and finish, share these locks.
import { spaces, exec, notify, closeOverlay, home, checking, window, layout, shared, setShared, watchFolder } from "herdr";
import { findNode } from "./layout.js";
import { activeTerminal } from "./last-terminal.js";
import { reviewFinish, runFinish } from "./finish.js";
import { duePrs, openPr, prTarget, refreshPrs } from "./prs.js";
import { liveAgents, placeAt, shownPlace } from "./model.js";
import { terminalList } from "./sessions.js";
import {
  capital, errorText, agentLines, gitActions, confirmText, doneToast, offWarning, cantTitle, copiedToast,
} from "./menus.js";
import {
  gitArgv, GIT_READS, fetchArgs, CONFIG_ARGS, repoConfig, autoFetchDue, logPath, logLine, repoLabel, gitError,
  opArgs, GIT_DIR_ARGS, ago, configDue, stashMoved, failureAfterRead, fsmonitorOnly, MAIN_WORKTREE_ARGS,
  mainWorktree, srcRepo,
} from "./git-state.js";
import {
  absolute, checkStash, commitsIn, failedCommand, factsOf, gitOf, headOf, runGit, settled, tilde, warnToast,
  worktreeRoot, writeLog, GH_TIMEOUT, GIT_TIMEOUT, NET_TIMEOUT,
} from "./git-io.js";
import { GitReads, readStatus } from "./git-reads.js";
import { worktreeList, worktreeRequestError, worktreeLabel } from "./worktree.js";
import { Refusal, worktreePlan, checkApproval, removeWorktree, cleanup, deleteRemote } from "./worktree-run.js";

/** @import { Context } from "gpui-kit" */
/** @import { FinishRequest, Snapshot } from "./finish.js" */
/** @import { FolderWatch, OverlaySpec, SpaceInfo } from "herdr" */
/** @import { ReadKind, Scan } from "./git-reads.js" */
/** @import { Config, Facts, Failure, Git, LogEntry, Operation } from "./git-state.js" */
/** @import { Item, LiveAgent, Sidebar } from "./model.js" */
/** @import { PrCache } from "./prs.js" */
/** @import { Cleanup, WorktreeRequest } from "./worktree.js" */
/** @import { Plan } from "./worktree-run.js" */
/** @typedef {(plan: Plan) => void} ReserveCheckout */
/** @typedef {{folder: string, branch: string, root?: string, active?: boolean, git?: Git}} Selection */
/** @typedef {Cleanup | WorktreeRequest} Request */
/** @typedef {{step: string, repo: string, path: string, worktree?: string, branch?: string}} StartProps */
/** @typedef {{command: string, op: string, path: string, expires: number, git: Git, stashSha: string}} Confirmation */
/** @typedef {{command: string, op: "finish", expires: number, source: Snapshot, selected: Selection}} Review */
/** @typedef {{path: string, repo: string, pr?: {repo: string, number: string}}} Receipt */

// The commit may move during a pull, but its checkout and destination must not.
/** @param {Git} a @param {Git} b */
const sameTarget = (a, b) => a.gitDir === b.gitDir && a.branch === b.branch && a.upstream === b.upstream
  && a.pushTarget?.remote === b.pushTarget?.remote && a.pushTarget?.remoteRef === b.pushTarget?.remoteRef;

// The repo-confirm dialog's height with no agent line, and each line's.
const CONFIRM_HEIGHT = 200;
const CONFIRM_LINE = 20;

// A fetch that git does not finish in this long fails.
const FETCH_TIMEOUT = 60_000;
// Repos that fetch on their own at the same time, at most.
const FETCH_AT_ONCE = 3;
// How often the sidebar looks for a repo whose auto-fetch is due.
export const AUTOFETCH_TICK = 15_000;
// A stash, pop or abort that git does not finish in this long fails.
const LOCAL_TIMEOUT = 60_000;
// A confirm answered later than this after it opened runs nothing and says so.
const CONFIRM_TTL = 60_000;
const MAX_COMMANDS = 64;
const TAB_TTL = 5_000;
const REVIEW_TTL = 10 * 60_000; // time to review paths and compose a message
const FINISH_KEY = "repo-spaces.finish";
const EXPIRED = "Confirmation expired. Nothing ran.";
// For this long after a failure, repo-spaces.git-output (its toast's action)
// shows the failed checkout's output rather than the shown checkout's.
const FAILED_RECENT = 120_000;
// The operations that ask first while an agent works or waits in the checkout,
// and those that always ask first, as they drop work.
const ASKS = new Set(["pull", "sync", "stash", "pop", "abort"]);
const ALWAYS_ASKS = new Set(["abort"]);

// Copies the text that `read` resolves to and says so by `what` it is, such
// as "path", or says why it could not.
/** @param {string} what @param {() => Promise<string>} read @param {Context} cx */
async function copyFrom(what, read, cx) {
  try {
    const text = await read();
    cx.write_to_clipboard(text);
    notify(copiedToast(what, text));
  } catch (e) {
    notify({ title: `Couldn't copy ${what}`, body: errorText(e), level: "error" });
  }
}

// Use the same local terminal as the branch button in repo-notes. A space's
// first terminal can have a different checkout from the one beside the tabs.
function finishPane() {
  const space = spaces().find((s) => s.active);
  return space && !space.machine ? activeTerminal(space) : null;
}

/** @param {Selection} selected @param {Snapshot} source */
function checkFinishTarget({ folder, branch, root, active, git }, source) {
  const pane = active && finishPane();
  if (source.branch !== branch || (root && root !== source.path)
    || (active && (pane?.cwd !== folder || pane.branch !== branch))
    || (git && (git.branch !== branch || git.gitDir !== source.gitDir || git.common !== source.common || git.upstream !== source.upstream))) {
    throw new Error("The checkout or branch changed. Review the branch again.");
  }
}

/** @param {Snapshot} source @param {string} action @param {Awaited<ReturnType<typeof runFinish>>} result */
function finishReceipt(source, action, result) {
  const { path, branch, url, backup } = result;
  const title = url ? `Opened PR #${url.split("/").pop()} from ${branch} into ${source.branch}`
    : action === "push" ? `Committed and pushed to ${source.target}` : `Committed staged changes locally on ${branch}`;
  const body = [tilde(path), url, result.warning, backup && `Stash backup ${backup}`].filter(Boolean).join("\n");
  return { title, body };
}

// Herdr shares the module across copies. A cancelled task can miss its
// finally block. Retain only the owner's deadline, never the sidebar itself.
/** @typedef {{expires: number}} Owner */
/** @template T @typedef {{owner: Owner, value: T}} Lock */
/** @type {Map<string, Lock<Operation>>} */
const networkLocks = new Map();
/** @type {Map<string, Lock<string>>} */
const checkoutLocks = new Map();
/** @type {Map<string, Lock<Operation>>} */
const stashLocks = new Map();

/** @template T */
class GitLocks {
  /** @param {Map<string, Lock<T>>} locks @param {Owner} owner */
  constructor(locks, owner) {
    this.locks = locks;
    this.owner = owner;
  }

  /** @param {string} key */
  get(key) {
    const lock = this.locks.get(key);
    if (lock && lock.owner.expires <= Date.now()) {
      this.locks.delete(key);
      return;
    }
    return lock?.value;
  }

  /** @param {string} key */
  has(key) {
    return this.get(key) !== undefined;
  }

  get size() {
    for (const key of this.locks.keys()) this.get(key);
    return this.locks.size;
  }

  /** @param {string} key @param {T} value */
  set(key, value) {
    if (this.owner.expires === Infinity) this.locks.set(key, { owner: this.owner, value });
  }

  /** @param {string} key */
  delete(key) {
    if (this.locks.get(key)?.owner === this.owner) this.locks.delete(key);
  }
}

export class GitEngine {
  // `sidebar` builds the sidebar's model from spaces(), for the label and the
  // agents of a checkout and for the shown one; `done(path, cx)` runs after
  // each operation in the checkout `path`; `openStart(props)` opens the
  // repo-start popup as the sidebar does, for a worktree's actions; and
  // `showOverlay(spec)` opens its dialogs as the sidebar opens every overlay.
  /**
   * @param {(spaces: SpaceInfo[]) => Sidebar} sidebar
   * @param {(path: string, cx: Context) => void} done
   * @param {(props: StartProps) => void} openStart
   * @param {(spec: OverlaySpec) => void} showOverlay
   */
  constructor(sidebar, done, openStart, showOverlay) {
    this.sidebar = sidebar;
    this.done = done;
    this.openStart = openStart;
    this.showOverlay = showOverlay;
    /** @type {Set<string>} */
    this.shown = new Set();
    /** @type {import("gpui-kit").Task} */
    this.refreshTimer = null;
    /** @type {Map<string, Git>} */
    this.git = new Map(); // each local place's path to its gitState with `common`, its repo's git folder; null for no repo
    this.reads = new GitReads(async (path, scan, kind, cx) => {
      const before = this.rowState(path);
      await this.readGit(path, scan, kind, cx);
      return before !== this.rowState(path);
    });
    /** @type {PrCache} */
    this.prs = new Map(); // GitHub repo to its latest list of open PRs
    /** @type {Map<string, FolderWatch>} */
    this.watching = new Map(); // each watched repo's git folder to its pending watch
    this.owner = { expires: Infinity };
    this.net = new GitLocks(networkLocks, this.owner);
    this.busy = new GitLocks(checkoutLocks, this.owner);
    this.stashing = new GitLocks(stashLocks, this.owner); // linked checkouts share refs/stash
    /** @type {Set<{timeout: number}>} */
    this.running = new Set();
    /** @type {typeof exec} */
    this.execWrite = async (cmd, args, options) => {
      if (this.owner.expires !== Infinity) throw new Error("The sidebar closed.");
      const command = { timeout: options?.timeout ?? 30_000 };
      this.running.add(command);
      try {
        return await exec(cmd, args, options);
      } finally {
        this.running.delete(command);
      }
    };
    /** @type {Map<string, {started?: number, ended?: number, error: string, okAt: number}>} */
    this.fetched = new Map(); // each repo's git folder to its last fetch: { started, ended, error, okAt }
    /** @type {Map<string, Failure>} */
    this.failed = new Map(); // each checkout's path to its last failed operation: failureAfterRead's { op, error, at, stamp }
    /** @type {{path: string, repo: string, at: number}} */
    this.lastFailed = null; // the last failure: { path, repo, at }, for repo-spaces.git-output
    /** @type {Map<string, {at: number, pending: Promise<Config>}>} */
    this.config = new Map(); // each checkout path to its last read of git config: { at, pending }
    /** @type {Map<string, Config>} */
    this.configKnown = new Map(); // each checkout path to its loaded repoConfig
    this.configStamp = shared("repo-git.changed");
    this.logging = Promise.resolve(); // the last log write, which the next one waits for
    /** @type {Confirmation | Review} */
    this.pending = null; // the operation and target of the most recent confirmation
    this.confirmId = 0;
    /** @type {Set<string>} */
    this.confirmations = new Set(); // unanswered commands, including recent ones replaced by another prompt
    /** @type {Map<string, {expires: number, target: StartProps | Receipt}>} */
    this.notifications = new Map(); // a toast opens its own worktree, PR or output once
    // Every shown copy of the sidebar gets each answer, so a confirm's command
    // names the copy that opened it.
    this.copyId = Math.random().toString(36).slice(2, 8);
  }

  // Herdr can cancel our tasks while their commands keep running. Only a
  // closed copy's locks expire, after even its longest command must be done.
  close() {
    this.owner.expires = Date.now() + Math.max(GIT_TIMEOUT, ...[...this.running].map((cmd) => cmd.timeout));
    this.pending = null;
    this.confirmations.clear();
    this.notifications.clear();
    this.refreshTimer?.cancel();
    this.reads.close();
    this.prs.clear();
    this.config.clear();
    for (const watch of this.watching.values()) watch.cancel();
    this.watching.clear();
  }

  // Invalidate closed paths immediately. cx.spawn runs up to the first await
  // inline, so even the initial batch must start after the frame.
  /** @param {string[]} paths @param {Context} cx */
  show(paths, cx) {
    if (checking() || this.reads.closed) return;
    const shown = new Set(paths);
    if (shown.size === this.shown.size && paths.every((path) => this.shown.has(path))) return;
    this.shown = shown;
    this.reads.retain(shown);
    for (const path of this.git.keys()) if (!shown.has(path)) this.git.delete(path);
    for (const path of this.config.keys()) if (!shown.has(path)) this.config.delete(path);
    for (const path of this.configKnown.keys()) if (!shown.has(path)) this.configKnown.delete(path);
    for (const path of this.failed.keys()) if (!shown.has(path)) this.failed.delete(path);
    this.refreshTimer ??= cx.timer.after(0, (cx) => {
      this.refreshTimer = null;
      this.refreshDue(cx);
    });
  }

  /** @param {Context} cx */
  refreshDue(cx) {
    this.refreshTimer?.cancel();
    this.refreshTimer = null;
    if (this.reads.closed || checking()) return;
    const repos = new Set([...this.git.values()].filter(Boolean).map((g) => g.common));
    for (const [common, pending] of this.watching) if (!repos.has(common)) {
      this.watching.delete(common);
      pending.cancel();
    }
    for (const common of this.fetched.keys()) if (!repos.has(common)) this.fetched.delete(common);
    const { active, visible } = window();
    if (!visible) return;
    // A busy queue may never empty. Publish completed rows on the next tick.
    this.reads.flush(cx);
    const reads = this.reads.due(this.shown, active), prs = duePrs(this.prs, this.git, active);
    if (!reads.length && !this.reads.waiting() && !prs.length && !this.configChanged()) return;
    // A hidden column keeps its timers but no longer renders fresh paths.
    // layout() copies the whole tree, so ask only before work would start.
    if (this.shown.size && findNode(layout(), "sidebar")?.hidden) return;
    this.reads.queue(reads, "scan", cx); // Also resume pending reads when visible again.
    refreshPrs(this.prs, this.git, prs, cx);
    this.followConfigChange(cx);
  }

  configChanged() {
    return JSON.stringify(shared("repo-git.changed")) !== JSON.stringify(this.configStamp);
  }

  // Only a consecutive repo stamp can narrow a refresh. A global write,
  // missed render or older dialog may have changed every checkout's config.
  /** @param {Context} cx */
  followConfigChange(cx) {
    if (checking() || !this.configChanged()) return;
    const stamp = shared("repo-git.changed"), last = this.configStamp;
    this.configStamp = stamp;
    const previous = last && typeof last === "object" && "at" in last ? last.at : last ?? null;
    const common = stamp && typeof stamp === "object" && "scope" in stamp && stamp.scope === "repo"
      && "previous" in stamp && stamp.previous === previous && "at" in stamp && Number.isSafeInteger(stamp.at)
      && "commonDir" in stamp && typeof stamp.commonDir === "string" && stamp.commonDir.startsWith("/") ? stamp.commonDir : null;
    const paths = [];
    for (const path of this.reads.scans.keys()) {
      const git = this.git.get(path);
      if (git && common && git.common !== common) continue;
      if (!git && !this.config.has(path)) continue;
      this.config.delete(path);
      this.configKnown.delete(path);
      paths.push(path);
    }
    this.reads.queue(paths, "config", cx);
  }

  /** @param {string[]} paths @param {Context} cx */
  refreshGit(paths, cx) {
    this.reads.queue(paths, "explicit", cx);
  }

  // Compare the row and menu data, excluding timestamps used for scheduling.
  /** @param {string} path */
  rowState(path) {
    return JSON.stringify({ git: this.git.get(path), config: this.configKnown.get(path), failure: this.failed.get(path) });
  }

  // One place's branch, upstream and counts, from local refs only, with
  // `dirty`, whether its tracked files changed (null when that read failed),
  // then a watch on its repo's git folder. A place that went or was read again
  // meanwhile drops this result. On undefined, git did not answer: the place
  // keeps what it showed and is read again later.
  /** @param {string} path @param {Scan} scan @param {ReadKind} kind @param {Context} cx */
  async readGit(path, scan, kind, cx) {
    if (kind === "config") {
      if (this.git.get(path)) await this.configOf(path);
      return;
    }
    const at = Date.now();
    /** @type {Git} */
    let git;
    try {
      const [state, dirty] = await settled([gitOf(path), readStatus(path, scan, this.git.get(path)?.dirty, kind === "explicit")]);
      git = state && { ...state, dirty };
    } catch {
      // git could not start, as in a deleted folder.
    }
    if (this.reads.scans.get(path) !== scan) return;
    if (git === undefined) {
      const previous = this.git.get(path);
      if (previous) previous.prTarget = null;
      return;
    }
    // Publish the refs and their configured remote together. A render between
    // those reads must not drop the repo's PR list and start another gh.
    if (git) {
      const [target] = await Promise.all([prTarget(git, path), this.configOf(path, at)]);
      git.prTarget = target;
      if (this.reads.scans.get(path) !== scan) return;
    }
    this.git.set(path, git);
    const failed = failureAfterRead(this.failed.get(path), git, at);
    if (failed) this.failed.set(path, failed);
    else this.failed.delete(path);
    if (git) this.watch(git.common, cx);
    else scan.next = Infinity; // Only Git's definite "not a repo" stops polling.
  }

  // Fetches, commits and branch switches in any checkout of a repo change its
  // git folder, so a change there reads its checkouts again. As in the shipped
  // spaces mod, a watch that fails is dropped: the next read starts it again.
  // The cookies that the sidebar's own git status writes there change nothing.
  /** @param {string} common @param {Context} cx */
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
            this.reads.watch(paths, cx);
          }
          current = watchFolder(common);
          this.watching.set(common, current);
        }
      } catch {}
      if (this.watching.get(common) === current) this.watching.delete(common);
    });
  }

  // The shown local places in the repo with the git folder `common`.
  /** @param {string} common */
  checkoutsOf(common) {
    return [...this.git].filter(([, g]) => g?.common === common).map(([path]) => path);
  }

  // An operation can finish before the first scan publishes its repo.
  // Include paths the operation knows, as long as the sidebar still shows them.
  /** @param {string} common @param {Context} cx @param {...string} known */
  refreshRepo(common, cx, ...known) {
    const paths = this.checkoutsOf(common);
    for (const path of known) if (this.reads.scans.has(path)) paths.push(path);
    this.refreshGit(paths, cx);
  }

  // Effective config can differ between worktrees. Reuse a read for this
  // path only if it started at `since` or later.
  /** @param {string} path @param {number} since */
  async configOf(path, since = 0) {
    if (configDue(this.config.get(path), since)) {
      // --get-regexp exits 1 when none of the keys is set.
      this.config.set(path, { at: Date.now(), pending: runGit(path, CONFIG_ARGS).then((r) => (r.code === 0 || r.code === 1 ? repoConfig(r.stdout) : null), /** @returns {null} */ () => null) });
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
  /** @param {Context} cx */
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
  /** @param {string} common @param {string} path @param {Context} cx @param {boolean} auto */
  async fetchRepo(common, path, cx, auto = false) {
    if (this.net.has(common)) return;
    const started = Date.now();
    const last = this.fetched.get(common);
    let r;
    this.net.set(common, { op: "fetch", path });
    try {
      cx.notify();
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
    // Only a user action should bypass the scan limit and slow-status delay.
    if (auto) this.reads.queue(this.checkoutsOf(common), "scan", cx);
    else this.refreshRepo(common, cx, path);
    cx.notify();
  }

  // Runs `env` with `argv` (gitArgv's or wtArgv's) in the checkout `path` of
  // the repo `common` with `timeout`, logs the run and gives exec's result; a
  // program that cannot start gives code -1 with the reason.
  /** @param {string} path @param {string} common @param {string[]} argv @param {number} timeout @param {Context} cx */
  async runLogged(path, common, argv, timeout, cx) {
    const started = Date.now();
    let r;
    try {
      r = await this.execWrite("env", argv, { cwd: path, timeout });
    } catch (e) {
      r = failedCommand(e);
    }
    this.log({ at: new Date(started).toISOString(), repo: repoLabel(path, common, home()), path, argv: ["env", ...argv], code: r.code, ms: Date.now() - started, stdout: r.stdout, stderr: r.stderr }, cx);
    return r;
  }

  // Remembers a failure in the checkout `path` of the repo `common` now, for
  // repo-spaces.git-output.
  /** @param {string} path @param {string} common */
  noteFailure(path, common) {
    this.lastFailed = { path, repo: repoLabel(path, common, home()), at: Date.now() };
  }

  // The error toast of `op` in `label`; a click on it shows the git output.
  /** @param {string} op @param {string} label @param {string} error */
  toastFailure(op, label, error) {
    notify({ title: `${capital(op)} failed in ${label}`, body: error, level: "error", action: { name: "repo-spaces.git-output" } });
  }

  // gitActions for the checkout `path` with `git` (its gitState), from what
  // the sidebar knows now: its repo's config, network operation and last
  // fetch, its own running operation, and `facts` for Stash and Pop.
  /** @param {string} path @param {Git} git @param {Facts} facts @param {Config} config */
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

  /** @param {string} path */
  prOf(path) {
    return openPr(this.prs, this.git.get(path)?.prTarget);
  }

  // Open exactly what the menu showed, even if gh defaults to another repo.
  /** @param {string} path @param {ReturnType<typeof openPr>} selected */
  async viewPr(path, selected) {
    try {
      const target = await prTarget(await gitOf(path), path);
      if (!selected || target?.repo !== selected.repo || target?.head !== selected.head || this.prOf(path)?.number !== selected.number) {
        return warnToast("The checkout or PR changed. Open the menu again.");
      }
      await this.browsePr(path, selected);
    } catch (e) {
      notify({ title: "Couldn't check PR on GitHub", body: errorText(e), level: "error" });
    }
  }

  /** @param {string} path @param {{number: number | string, repo: string}} selected */
  async browsePr(path, selected) {
    try {
      const r = await exec("gh", ["pr", "view", String(selected.number), "--web", "--repo", `github.com/${selected.repo}`], { cwd: path, timeout: GH_TIMEOUT });
      if (r.code !== 0) throw new Error(r.stderr.trim() || `gh exited with ${r.code}`);
    } catch (e) {
      notify({ title: "Couldn't open PR on GitHub", body: errorText(e), level: "error" });
    }
  }

  /** @param {string} path */
  async openInCode(path) {
    try {
      const r = await exec("/usr/bin/open", ["-a", "Visual Studio Code", await worktreeRoot(path)], { timeout: GIT_TIMEOUT });
      if (r.code !== 0) throw new Error(r.stderr.trim() || `open exited with ${r.code}`);
    } catch (e) {
      notify({ title: "Couldn't open in VS Code", body: errorText(e), level: "error" });
    }
  }

  // The tab sends the branch it displayed and the worktree root. A
  // palette command has no arguments and must never reuse a tab request.
  /** @param {string} command @param {Context} cx */
  finishCommand(command, cx) {
    const pane = finishPane();
    /** @type {string} */
    let root;
    if (command === "finish") {
      const key = "repo-notes.finish";
      const req = /** @type {{at: number, path: string, branch: string}} */ (shared(key));
      if (!req) return;
      setShared(key, null);
      const age = Date.now() - req.at;
      if (!Number.isFinite(req.at) || age < 0 || age > TAB_TTL || typeof req.path !== "string" || !req.path.startsWith("/") || req.branch !== pane?.branch) {
        return warnToast("The branch selection expired. Select it again.");
      }
      root = req.path;
    }
    if (!pane?.branch) return warnToast("Select a local checkout on a branch.");
    cx.spawn(() => this.openFinish({ folder: pane.cwd, branch: pane.branch, root, active: true }));
  }

  /** @param {Snapshot} source */
  checkFinishLocks({ common, gitDir }) {
    if (this.net.has(common) || this.busy.has(gitDir) || this.stashing.has(common)) {
      throw new Error("Another Git operation is running in this repository.");
    }
  }

  /** @param {Selection} selected */
  async openFinish(selected) {
    if (this.openingFinish) return;
    const { folder, branch, active, git } = selected;
    if (!folder?.startsWith("/") || !branch || (!active && !git?.gitDir)) return warnToast("Select a local checkout on a branch.");
    this.openingFinish = true;
    try {
      const source = await reviewFinish(exec, folder);
      await this.refuseWorking(source.path, source.gitDir);
      checkFinishTarget(selected, source);
      this.checkFinishLocks(source);
      const command = this.confirmation("finish");
      const expires = Date.now() + REVIEW_TTL;
      this.pending = { op: "finish", command, expires, source, selected };
      // Do not send the effective remote URL, blob IDs or index to the dialog.
      const { entries, files, staged, untracked, partial, ahead, remote, target, pushBlock, prBlock } = source;
      this.showOverlay({ mod: "repo-finish", kind: "dialog", width: 560, height: 600, props: {
        command: { name: "repo-spaces." + command }, expires, path: tilde(source.path), branch,
        entries, files, staged, untracked, partial, all: Boolean(source.all), ahead, upstream: source.upstream, remote, target, pushBlock, prBlock,
      } });
    } catch (e) {
      warnToast("Cannot review changes", e instanceof Refusal ? `${capital(e.message)}.\n${e.body}` : errorText(e));
    } finally {
      this.openingFinish = false;
    }
  }

  /** @param {Pick<Review, "source" | "selected" | "command">} review @param {FinishRequest} request @param {Context} cx */
  async performFinish({ source, selected, command }, request, cx) {
    const { path, common, gitDir } = source;
    try {
      if (selected.folder !== path && await worktreeRoot(selected.folder) !== path) throw new Error("The checkout changed. Review the branch again.");
      checkFinishTarget(selected, source);
      this.checkFinishLocks(source);
    } catch (e) {
      return warnToast("Cannot commit changes", errorText(e));
    }
    const lock = { op: "finish", path, gitDir, progress: "" };
    const started = Date.now();
    const repo = repoLabel(path, common, home());
    const receipt = "git-receipt-" + command.split("-")[1];
    const action = { name: "repo-spaces." + receipt };
    /** @type {string} */
    let toast;
    /** @param {string} title */
    const progress = (title) => {
      lock.progress = title;
      if (toast) closeOverlay(toast);
      toast = notify({ title, level: "info" });
      cx.notify();
    };
    // Log only the operation and result. Git output, hook output and
    // arguments can contain the commit message or credentials in URLs.
    /** @param {number} code @param {string} text */
    const log = (code, text) => this.log({
      at: new Date(started).toISOString(), path, repo, code, ms: Date.now() - started,
      argv: ["repo-spaces.finish", request.action], [code ? "stderr" : "stdout"]: text,
    }, cx);
    this.net.set(common, lock);
    this.busy.set(gitDir, lock.op);
    this.stashing.set(common, lock);
    try {
      progress("Checking changes on " + source.branch + "…");
      const result = await runFinish(this.execWrite, source, request, { guard: (path, dir) => this.refuseWorking(path, dir), progress });
      if (result.url) this.prs.delete(source.repo);
      const { title, body } = finishReceipt(source, request.action, result);
      this.failed.delete(selected.folder);
      log(0, title + "\n" + body);
      const pr = result.url ? { repo: source.repo, number: result.url.split("/").pop() } : null;
      this.rememberAction(receipt, { path, repo, pr });
      notify({ title, body, level: "success", timeout: 10_000, action });
    } catch (e) {
      const title = `Stopped on ${source.branch}`;
      const body = errorText(e).replace(/(?:https?|ssh|git):\/\/\S+/gi, "[remote]");
      this.noteFailure(path, common);
      log(1, [lock.progress, e instanceof Error && "recovery" in e && e.recovery].filter(Boolean).join("\n"));
      this.rememberAction(receipt, { path, repo });
      notify({ title, body, level: "error", timeout: 15_000, action });
    } finally {
      this.net.delete(common);
      this.busy.delete(gitDir);
      this.stashing.delete(common);
      if (toast) closeOverlay(toast);
      this.done(selected.folder, cx);
      this.refreshRepo(common, cx, path, selected.folder);
      cx.notify();
    }
  }

  /** @param {string} path @param {boolean} nameOnly @param {Context} cx */
  copyWorktree(path, nameOnly, cx) {
    return copyFrom(nameOnly ? "name" : "path", async () => {
      const root = await worktreeRoot(path);
      return nameOnly ? root.split("/").pop() || root : root;
    }, cx);
  }

  // The repo of the checkout `path` is its main worktree, the primary clone,
  // which git worktree lists first, also when `path` is a linked worktree.
  /** @param {string} path @param {Context} cx */
  copyRepoPath(path, cx) {
    return copyFrom("repo path", async () => {
      const r = await runGit(path, MAIN_WORKTREE_ARGS);
      if (r.code !== 0) throw new Error(gitError(r, "worktree list"));
      return absolute(mainWorktree(r.stdout));
    }, cx);
  }

  // The palette still works in the rail, where no sidebar Git reads run.
  /** @param {string} path */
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
  /** @param {Item[]} items @param {string} path @param {string} gitDir @param {boolean} below */
  async agentsIn(items, path, gitDir, below = false) {
    const agents = [], matches = new Map([[path, true]]);
    /** @param {string} dir */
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
  /** @param {string} name @param {string} path @param {Context} cx @param {{git?: Git, stashSha?: string, command?: string}} [selected] */
  async request(name, path, cx, selected = {}) {
    /** @type {Git} */
    let git;
    try {
      git = await gitOf(path);
    } catch {
      // git could not start, as in a deleted folder.
    }
    /** @param {string} body */
    const warn = (body) => warnToast(cantTitle(name, this.labelOf(path), "", git?.conflict?.op), body);
    if (!git) return warn(git === null ? "This folder is not in a git repo." : "Git did not answer.");
    if (name === "abort" && selected.git && selected.git.conflict?.op !== git.conflict?.op) return warn("The stopped operation changed. Open the git menu again.");
    if (selected.git && !sameTarget(selected.git, git)) return warn("The checkout, branch or upstream changed. Try again.");
    const config = await this.configOf(path, Infinity);
    /** @type {Facts} */
    let facts = null;
    /** @type {LiveAgent[]} */
    let agents = [];
    try {
      if (name === "stash" || name === "pop") facts = await factsOf(path);
      const items = this.sidebar(spaces()).items;
      if (ASKS.has(name) && !selected.command) agents = await this.agentsIn(items, path, git.gitDir);
    } catch (e) {
      return warn(errorText(e));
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
      const command = this.confirmation(name);
      this.pending = { op: name, path, command, expires: Date.now() + CONFIRM_TTL, git, stashSha: facts?.stashSha };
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
  /** @param {string} op @param {string} path @param {Git} git @param {Config} config @param {Facts} facts @param {string} label @param {Context} cx */
  async perform(op, path, git, config, facts, label, cx) {
    const scan = this.reads.scans.get(path);
    const common = git.common;
    const network = op === "pull" || op === "push" || op === "sync";
    const stashes = op === "stash" || op === "pop";
    const net = this.net.get(common);
    if (this.busy.has(git.gitDir) || (net && (network || net.gitDir === git.gitDir)) || (stashes && this.stashing.has(common))) return;
    if (network) this.net.set(common, { op, path, gitDir: git.gitDir });
    else this.busy.set(git.gitDir, op);
    if (stashes) this.stashing.set(common, { op, path });
    let r, step = op, pulled = 0, pushed = 0;
    try {
      cx.notify();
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
      r = failedCommand(e);
    } finally {
      if (network) this.net.delete(common);
      else this.busy.delete(git.gitDir);
      if (stashes) this.stashing.delete(common);
    }
    if (r.code === 0) {
      if (this.reads.scans.get(path) === scan) this.failed.delete(path);
      const text = doneToast(op, label, { pulled, pushed });
      if (text) notify({ title: text, level: "success" });
    } else {
      const error = gitError(r, step);
      // A read of the checkout after this one drops it once the checkout changed.
      if (this.shown.has(path) && this.reads.scans.get(path) === scan) this.failed.set(path, { op: step, error, at: Date.now() });
      this.noteFailure(path, common);
      this.toastFailure(step.startsWith("abort") ? "abort" : step, label, error);
    }
    this.done(path, cx);
    this.refreshRepo(common, cx, path);
    cx.notify();
  }

  // Remember only issued, unanswered IDs. Forgetting one cannot let it run again.
  /** @param {string} name */
  confirmation(name) {
    const command = `${name}-${this.copyId}${++this.confirmId}-confirmed`;
    this.confirmations.add(command);
    if (this.confirmations.size > MAX_COMMANDS) this.confirmations.delete(this.confirmations.keys().next().value);
    return command;
  }

  /** @param {string} command @param {StartProps | Receipt} target */
  rememberAction(command, target) {
    this.notifications.set(command, { target, expires: Date.now() + CONFIRM_TTL });
    if (this.notifications.size > MAX_COMMANDS) this.notifications.delete(this.notifications.keys().next().value);
  }

  /** @param {string} command */
  takeAction(command) {
    const item = this.notifications.get(command);
    this.notifications.delete(command);
    return item && Date.now() < item.expires ? item.target : null;
  }

  // Drop the private review snapshot even if the dialog closed without an answer.
  expireCommands() {
    const now = Date.now();
    if (this.pending && now >= this.pending.expires) this.pending = null;
    for (const [key, item] of this.notifications) if (now >= item.expires) this.notifications.delete(key);
  }

  // A palette command or a confirm's answer: git-<action> acts on the shown
  // session's checkout, git-output on the last failed one for a while after
  // its toast. A confirm's answer applies only to the latest prompt, once, and
  // before it expires. A replaced or expired prompt warns once.
  /** @param {string} command @param {Context} cx */
  gitCommand(command, cx) {
    if (command.startsWith("git-receipt-")) {
      const item = this.takeAction(command);
      if (!item || "step" in item) return;
      if (item.pr) cx.spawn(() => this.browsePr(item.path, item.pr));
      else this.openGit("output", item.repo, item.path);
      return;
    }
    if (command.endsWith("-confirmed")) {
      // The owning copy must clear the private message even after ID eviction.
      const finish = command.startsWith(`finish-${this.copyId}`) ? /** @type {FinishRequest & {command: string}} */ (shared(FINISH_KEY)) : null;
      if (finish?.command === command) setShared(FINISH_KEY, null);
      if (!this.confirmations.delete(command)) return;
      const p = this.pending;
      // A newer confirm replaced that prompt.
      if (command !== p?.command) return warnToast(EXPIRED);
      this.pending = null;
      if (Date.now() >= p.expires) warnToast(EXPIRED);
      else if ("source" in p) {
        if (finish?.command !== command || !["staged", "push", "pr"].includes(finish.action)) return warnToast(EXPIRED);
        const { source, selected } = p;
        cx.spawn((cx) => this.performFinish({ command, source, selected }, finish, cx));
      } else cx.spawn((cx) => this.request(p.op, p.path, cx, p));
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

  // Each popup stores its request under the full command name so another
  // sidebar cannot overwrite it. The named copy takes it once,
  // and not after CONFIRM_TTL. `worktree-remove` and `worktree-cleanup`, from
  // the palette, open the shown checkout's worktree actions and its repo's
  // clean up; `worktree-actions-<copyId><n>`, a toast's action (see
  // actionsCommand), opens the actions that it names.
  /** @param {string} command @param {Context} cx */
  worktreeCommand(command, cx) {
    if (command === "worktree-remove") return this.openShownActions(cx);
    if (command === "worktree-cleanup") return this.openShownCleanup(cx);
    if (command.startsWith("worktree-actions-")) {
      const props = this.takeAction(command);
      if (props && "step" in props) this.openStart(props);
      return;
    }
    if (command !== `worktree-${this.copyId}`) return;
    const key = `repo-spaces.${command}`;
    const req = /** @type {Request} */ (shared(key));
    if (!req) return;
    setShared(key, null);
    const age = Date.now() - req.at;
    if (!Number.isFinite(req.at) || age < 0 || age > CONFIRM_TTL) return warnToast(EXPIRED);
    cx.spawn((cx) => this.runWorktreeRequest(req, cx));
  }

  // The label of the local place at `path` now, else its folder's name.
  /** @param {string} path */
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
  /** @param {Context} cx */
  openShownActions(cx) {
    const x = this.shownForWorktree();
    if (x) cx.spawn(() => this.openActions(x.path));
  }

  // The popup props at the actions of the worktree or branch of the request
  // `req` in the repo with the primary checkout `primary`.
  /** @param {WorktreeRequest} req @param {string} primary */
  actionsProps(req, primary) {
    return { step: "actions", repo: srcRepo(primary, home()), path: primary, worktree: req.path, branch: req.branch };
  }

  // A command for a toast's action that opens the popup at the actions of
  // `req` (see actionsProps) when this copy gets it.
  /** @param {WorktreeRequest} req @param {string} primary */
  actionsCommand(req, primary) {
    const command = `worktree-actions-${this.copyId}${++this.confirmId}`;
    this.rememberAction(command, this.actionsProps(req, primary));
    return command;
  }

  // The popup at the clean up of the shown session's repo.
  /** @param {Context} cx */
  openShownCleanup(cx) {
    const x = this.shownForWorktree();
    if (x) cx.spawn(() => this.openCleanup(x.path));
  }

  // The popup at the clean up of the repo that holds `path`, with its primary
  // checkout, or a warning when it is outside git.
  /** @param {string} path */
  async openCleanup(path) {
    let listed;
    try {
      listed = await runGit(path, MAIN_WORKTREE_ARGS);
    } catch (e) {
      listed = failedCommand(e);
    }
    const primary = listed.code === 0 ? worktreeList(listed.stdout)[0]?.path : null;
    if (primary) return this.openStart({ step: "cleanup", repo: srcRepo(primary, home()), path: primary });
    const reason = /not a git repository/i.test(listed.stderr) ? "this folder is not in a git repo" : gitError(listed, "worktree list");
    warnToast(`Can't clean up merged in ${this.labelOf(path)}: ${reason}`);
  }

  // The popup at the actions of the worktree that holds `path`, or a warning
  // when it is the primary checkout or outside git.
  /** @param {string} path */
  async openActions(path) {
    /** @param {string} reason */
    const refuse = (reason) => warnToast(`Can't remove ${this.labelOf(path)}: ${reason}`);
    let top, dir, common, listed;
    try {
      [top, dir, common, listed] = await settled([["rev-parse", "--show-toplevel"], GIT_DIR_ARGS, GIT_READS.common, MAIN_WORKTREE_ARGS].map((args) => runGit(path, args)));
    } catch (e) {
      return refuse(errorText(e));
    }
    if (top.code !== 0) return refuse(/not a git repository/i.test(top.stderr) ? "this folder is not in a git repo" : gitError(top, "rev-parse"));
    const primary = worktreeList(listed.stdout)[0]?.path;
    if (!primary || dir.stdout === common.stdout) return refuse("it is the primary checkout");
    this.openStart({ step: "actions", repo: srcRepo(primary, home()), path: primary, worktree: top.stdout.replace(/\n$/, "") });
  }

  // Hold the repo once. A cleanup reserves each checkout in turn, while a
  // single request reserves its checkout before the sidebar shows it as busy.
  /**
   * @param {string} op
   * @param {Plan | Pick<Plan, "primary" | "common">} plan
   * @param {Context} cx
   * @param {(reserve: ReserveCheckout) => Promise<void>} run
   */
  async withWorktreeLock(op, plan, cx, run) {
    const { common, primary } = plan;
    const paths = [primary];
    const busy = "another git operation runs in this repo";
    if (this.net.has(common) || this.stashing.has(common)) throw new Refusal(busy);
    /** @type {Operation} */
    const lock = { op, path: primary };
    /** @type {ReserveCheckout} */
    const reserve = (checkout) => {
      if (checkout.common !== common) throw new Refusal("the repository changed");
      if (checkout.gitDir && this.busy.has(checkout.gitDir)) throw new Refusal(busy);
      if (op === "cleanup" && checkout.closing.length) throw new Refusal("a session is open there");
      if (checkout.target) paths.push(checkout.target.path);
      lock.gitDir = checkout.gitDir ?? undefined;
    };
    if ("gitDir" in plan) reserve(plan);
    this.net.set(common, lock);
    try {
      cx.notify();
      await run(reserve);
    } finally {
      this.net.delete(common);
      this.refreshRepo(common, cx, ...paths);
      cx.notify();
    }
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
  /** @param {Request} req @param {Context} cx */
  async runWorktreeRequest(req, cx) {
    if (req?.action === "cleanup") return cleanup(this, req, cx);
    const invalid = worktreeRequestError(req);
    const label = invalid ? "worktree" : worktreeLabel(req);
    // A remote branch or a branch with no worktree is deleted; a worktree removed.
    const verb = req?.action === "delete-remote" || (req && !req.path) ? "delete" : "remove";
    try {
      if (invalid) throw new Refusal(invalid);
      const plan = await worktreePlan(this, req);
      await this.withWorktreeLock(req.action, plan, cx, async () => {
        const now = await checkApproval(this, req, plan, label);
        if (!now) return;
        if (req.action === "delete-remote") await deleteRemote(this, req, plan, label, cx);
        else await removeWorktree(this, req, plan, now, label, cx);
      });
    } catch (e) {
      if (e instanceof Refusal) warnToast(`Can't ${verb} ${label}: ${e.message}`, e.body, e.action);
      else warnToast(`Can't ${verb} ${label}`, errorText(e));
    }
  }

  // Refuses while an agent works or waits in the worktree `path` with the git
  // folder `gitDir` or in a folder under it, whose spaces a remove closes too.
  /** @param {string} path @param {string} gitDir */
  async refuseWorking(path, gitDir) {
    const agents = await this.agentsIn(this.sidebar(spaces()).items, path, gitDir, true);
    // A live terminal can have neither a pane nor a parent in a shown space.
    if (!agents.length) {
      for (const t of terminalList()) {
        if (t.machine || t.state !== "live" || (t.status !== "working" && t.status !== "blocked")) continue;
        if (t.cwd === path || t.cwd?.startsWith(path + "/")) {
          agents.push({ path, cwd: t.cwd, status: t.status, title: t.title || t.address });
        }
      }
    }
    if (agents.length) throw new Refusal(agents.length === 1 ? "an agent works there" : `${agents.length} agents work there`, agentLines(agents).join("\n"));
  }

  // The repo-git dialog at `tab` for the checkout `path`.
  /** @param {string} tab @param {string} path */
  openGitFor(tab, path) {
    const common = this.git.get(path)?.common;
    this.openGit(tab, common ? repoLabel(path, common, home()) : null, path);
  }

  // The repo-git dialog at its `tab` ("settings" or "output") for the checkout
  // `path` of `repo` (owner/repo, or null for the dialog to name it).
  /** @param {string} tab @param {string} repo @param {string} path */
  openGit(tab, repo, path) {
    this.showOverlay({ mod: "repo-git", kind: "dialog", width: 560, height: 600, props: { tab, repo, path } });
  }

  // How long ago the repo `common` last fetched or pulled here, or null.
  /** @param {string} common */
  fetchedAgo(common) {
    const okAt = this.fetched.get(common)?.okAt;
    return okAt ? ago(okAt, Date.now()) : null;
  }

  // Appends the operation `entry` to the log after this sidebar's last write.
  // The task reports a write that failed; the next write goes on regardless.
  /** @param {LogEntry} entry @param {Context} cx */
  log(entry, cx) {
    const line = logLine(entry);
    this.logging = this.logging.catch(() => {}).then(() => writeLog(logPath(home()), line));
    cx.spawn(() => this.logging);
  }
}

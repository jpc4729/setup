// The sidebar's git engine: what it knows of each shown local checkout's git
// and what it runs there. It reads each checkout's branch, upstream, counts
// and stopped pull from local refs, watches each repo's git folder, fetches
// on a click and on auto-fetch, and runs pull, push, sync, stash, pop and
// abort, one network operation per repo and one local operation per checkout
// at a time. Each fetch and git write goes to the log that the repo-git
// dialog reads, and pull, push, sync and failures show a toast. main.js draws
// the rows and the menu from its state and calls it; the data is in model.js.

import { spaces, exec, openOverlay, notify, home, checking, window, shared, watchFolder, readTextFile, writeTextFile } from "herdr";
import { gitArgv, GIT_READS, trackArgs, gitState, fetchArgs, CONFIG_ARGS, repoConfig, autoFetchDue, logPath, logLine, appendLog, repoLabel, gitError, opArgs, GIT_DIR_ARGS, CONFLICT_ARGS, STATUS_ARGS, STASH_ARGS, ago, gitActions, liveAgents, confirmText, doneToast, placeAt, shownPlace, configDue, newestStash, stashMoved, incomingArgs, failureAfterRead } from "./model.js";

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
// `conflict`, what a pull that stopped left; null when it is not in a repo;
// undefined when git did not answer. Rejects when git cannot start, as in a
// deleted folder.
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
// commit ("" for none). The status read takes no lock and writes no index.
export async function factsOf(path) {
  const [status, stash] = await settled([
    exec("env", ["GIT_OPTIONAL_LOCKS=0", ...gitArgv(STATUS_ARGS)], { cwd: path, timeout: GIT_TIMEOUT }),
    runGit(path, STASH_ARGS),
  ]);
  if (status.code !== 0 || stash.code !== 0) throw new Error(`git ${status.code !== 0 ? "status" : "stash list"} exited with ${status.code || stash.code}`);
  const newest = newestStash(stash.stdout);
  return { dirty: status.stdout.trim() !== "", stash: newest.subject, stashSha: newest.sha };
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

// The repo-git dialog at its `tab` ("settings" or "output") for the checkout
// `path` of `repo` (owner/repo, or null for the dialog to name it).
const openGit = (tab, repo, path) => openOverlay({ mod: "repo-git", kind: "dialog", width: 560, props: { tab, repo, path } });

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
// A confirm answered later than this after it opened runs nothing.
const CONFIRM_TTL = 60_000;
// For this long after a failure, repo-spaces.git-output (its toast's action)
// shows the failed checkout's output rather than the shown checkout's.
const FAILED_RECENT = 120_000;
// The operations that ask first while an agent works or waits in the checkout.
const ASKS = new Set(["pull", "sync", "stash", "pop"]);
export const capital = (s) => s[0].toUpperCase() + s.slice(1);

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

export class GitEngine {
  // `sidebar` builds the sidebar's model from spaces(), for the label and the
  // agents of a checkout and for the shown one; `done(path, cx)` runs after
  // each operation in the checkout `path`.
  constructor(sidebar, done) {
    this.sidebar = sidebar;
    this.done = done;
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

  // One place's branch, upstream and counts, from local refs only, then a
  // watch on its repo's git folder. A place that went or was read again
  // meanwhile drops this result. On undefined, git did not answer: the place
  // keeps what it showed and is read again later.
  async readGit(path, cx) {
    const at = Date.now();
    this.gitAt.set(path, at);
    let git;
    try {
      git = await gitOf(path);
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
  watch(common, cx) {
    if (this.watching.has(common)) return;
    const pending = watchFolder(common);
    this.watching.set(common, pending);
    cx.spawn(async (cx) => {
      let current = pending;
      try {
        for (;;) {
          await current;
          if (this.watching.get(common) !== current) return;
          const paths = this.checkoutsOf(common);
          if (!paths.length) break;
          this.refreshGit(paths, cx);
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
  // which an `auto` fetch gives only for the first of a run of failures.
  async fetchRepo(common, path, cx, auto = false) {
    if (this.net.has(common)) return;
    this.net.set(common, { op: "fetch", path });
    cx.notify();
    const started = Date.now();
    const last = this.fetched.get(common);
    let r;
    try {
      r = await this.runLogged(path, common, fetchArgs((await this.configOf(path)).ssh), FETCH_TIMEOUT, cx);
    } finally {
      this.net.delete(common);
    }
    const ended = Date.now();
    const error = r.code === 0 ? null : gitError(r, "fetch");
    this.fetched.set(common, { started, ended, error, okAt: error ? last?.okAt : ended });
    if (error) {
      this.lastFailed = { path, repo: repoLabel(path, common, home()), at: ended };
      if (!auto || !last?.error) this.toastFailure("fetch", repoLabel(path, common, home()), error);
    }
    this.refreshGit(this.checkoutsOf(common), cx);
    cx.notify();
  }

  // Runs git `args` in the checkout `path` of the repo `common` with
  // `timeout`, logs the run and gives exec's result; a git that cannot start
  // gives code -1 with the reason.
  async runLogged(path, common, args, timeout, cx) {
    const argv = gitArgv(args);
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
  async copyWorktree(path, nameOnly, cx) {
    try {
      const r = await runGit(path, ["rev-parse", "--show-toplevel"]);
      if (r.code !== 0) throw new Error(gitError(r, "rev-parse"));
      const root = r.stdout.replace(/\n$/, "");
      if (!root.startsWith("/")) throw new Error("Git did not return an absolute worktree path.");
      cx.write_to_clipboard(nameOnly ? root.split("/").pop() || root : root);
    } catch (e) {
      notify({ title: `Could not copy worktree ${nameOnly ? "name" : "path"}`, body: String(e?.message ?? e), level: "error" });
    }
  }

  // The palette still works in the rail, where no sidebar Git reads run.
  async checkoutDir(path) {
    if (this.git.has(path)) return this.git.get(path)?.gitDir;
    const read = await runGit(path, GIT_DIR_ARGS);
    if (read.code === 0) return read.stdout.replace(/\n$/, "");
    if (/not a git repository/i.test(read.stderr)) return null;
    throw new Error(`Could not check the agents in ${path}.`);
  }

  // Named spaces can put folders of one checkout on different rows.
  async agentsIn(items, path, gitDir) {
    const agents = [], matches = new Map([[path, true]]);
    for (const row of items.flatMap(({ group, place }) => group?.places ?? [place])) {
      for (const agent of liveAgents(row)) {
        if (!matches.has(agent.path)) matches.set(agent.path, await this.checkoutDir(agent.path) === gitDir);
        if (matches.get(agent.path)) agents.push(agent);
      }
    }
    return agents;
  }

  // Runs the action `name` (pull, push, fetch, sync, stash, pop or abort) in
  // the local checkout at `path`, from a button, the menu or the palette. It
  // reads the checkout's state again first, and says why when the action is
  // off. Pull, Sync, Stash and Pop ask first while a session or sub-agent
  // works or waits there, unless this answers the matching confirmation.
  async request(name, path, cx, selected = {}) {
    let git;
    try {
      git = await gitOf(path);
    } catch {
      // git could not start, as in a deleted folder.
    }
    const labelOf = (items) => placeAt(items, path)?.label ?? path.split("/").pop();
    const warn = (body) => notify({ title: `Can't ${name} in ${labelOf(this.sidebar(spaces()).items)}`, body, level: "warning" });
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
    const label = labelOf(items);
    const action = this.actionsOf(path, git, facts, config)[name];
    if (!action?.enabled) {
      if (!action?.busy) warn(action?.tip ?? (name === "abort" ? "No merge or rebase stopped here." : `No git action ${name}.`));
      return;
    }
    if (agents.length) {
      const command = `${name}-${++this.confirmId}-confirmed`;
      this.pending = { op: name, path, command, at: Date.now(), git, stashSha: facts?.stashSha };
      const { title, detail } = confirmText(name, { label, shownPath: tilde(path), git, config, agents });
      openOverlay({ mod: "confirm", kind: "dialog", width: 460, height: 230, props: { title, detail, command: { name: `repo-spaces.${command}` } } });
      return;
    }
    if (name === "fetch") await this.fetchRepo(git.common, path, cx);
    else await this.perform(name === "abort" ? `abort-${git.conflict.op}` : name, path, git, config, facts, label, cx);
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
        r = await this.runLogged(path, common, opArgs("pull", config.ssh), NET_TIMEOUT, cx);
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
        r = await this.runLogged(path, common, opArgs("push", config.ssh, toPush.pushTarget), NET_TIMEOUT, cx);
        if (r.code === 0) pushed = toPush.ahead;
      }
      if (op === "pop") await checkStash(path, facts.stashSha);
      if (!network) r = await this.runLogged(path, common, opArgs(op, config.ssh), LOCAL_TIMEOUT, cx);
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
      this.lastFailed = { path, repo: repoLabel(path, common, home()), at: Date.now() };
      this.toastFailure(step.startsWith("abort") ? "abort" : step, label, error);
    }
    this.done(path, cx);
    this.refreshGit([path, ...this.checkoutsOf(common)], cx);
    cx.notify();
  }

  // A palette command or a confirm's answer: git-<action> acts on the shown
  // session's checkout, git-output on the last failed one for a while after
  // its toast. A confirm's answer applies only to that prompt, once.
  gitCommand(command, cx) {
    if (command.endsWith("-confirmed")) {
      const p = this.pending;
      if (command !== p?.command) return;
      this.pending = null;
      if (Date.now() - p.at <= CONFIRM_TTL) cx.spawn((cx) => this.request(p.op, p.path, cx, p));
      return;
    }
    const recent = this.lastFailed && Date.now() - this.lastFailed.at <= FAILED_RECENT ? this.lastFailed : null;
    if (command === "git-output" && recent) {
      openGit("output", recent.repo, recent.path);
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

  // The repo-git dialog at `tab` for the checkout `path`.
  openGitFor(tab, path) {
    const common = this.git.get(path)?.common;
    openGit(tab, common ? repoLabel(path, common, home()) : null, path);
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

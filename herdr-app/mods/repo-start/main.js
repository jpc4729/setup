// A popup that starts an agent session in a new space. Enter a folder or
// pick a repo and one of its checkouts, a remote branch or a new branch.
// Then pick a workbench profile or, for an existing folder, a terminal or its saved
// sessions. repo-spaces opens it: the sidebar header's "+" at the repos, with
// props { open }, a repo row's "+" at that repo's checkouts, with props
// { repo, path, open }, a repo row's branch button at the branch name, with
// step: "branch" as well, and a checkout row at its profiles, with props
// { folder, label, repo?, profileTsv?, agents? }. A saved Claude session opens it at the other
// Claude profiles to continue it in, with props { step: "continue", folder,
// session: { target, title, profile } }. A worktree's "Remove worktree…"
// opens it at that worktree's actions, with props { step: "actions", repo,
// path, worktree, branch? }: `path` is the primary checkout, `worktree` the
// folder to act on, else null for the local `branch`. A repo's "Clean up
// merged…" opens it at that repo's merged worktrees and branches, with props
// { step: "cleanup", repo, path }. `repo` is owner/repo (null for an actions
// or cleanup step outside ~/.local/src), `path` any checkout of
// it, `open` the local folders where sessions run, `sessions` the live
// sessions there as { path, title, status, pane, space }, `busy` the working
// and blocked agents as { path, title, status }, `engine` the copyId of the
// repo-spaces engine that runs removals, and `label` the folder's branch or
// name. ↑/↓ move, Enter picks, typing filters the repos and branches, Ctrl-S
// pins or unpins a repo, ⌘K, a right-click or a row's "…" opens the actions
// of a worktree or local branch, Esc goes back or closes. The branch list
// shows each row's state from git, wt and gh, read after the list shows and
// kept per repo in localStorage. A removal that loses work asks first in a
// second step. The branch list's pinned "Clean up N merged…" and the cleanup
// step list wt's prune preview, checked unless skipped; Space unchecks, ⌘↵
// sends one request for the checked ones. The data is in model.js.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, ScrollHandle, v_virtual_list, VirtualListScrollHandle, Scrollbar } from "gpui-base";
import { exec, run, props, closeOverlay, theme, home, knownAgents, checking, notify, setShared, settings } from "herdr";
import { firstStep, enterAt, checkouts, remoteBranches, localBranches, prunableBranches, upstreams, worktreeFacts, pullRequests, stateHint, sessionsAt, sessionsIn, busyIn, hasActions, lineAt, branchFacts, actionHints, gitLine, sessionsLine, submoduleText, submoduleNames, tildePath, lossOf, lossText, worktreeRequest, pruneCandidates, mergedWithChanges, mergedCount, cleanupRequest, RUN_KEY, listLines, startAt, keyHints, ACTIONS_KEY, profiles, otherClaudeProfiles, claudeHome, repos, withPins, expandHome, choices, branchError, worktreeFolder, newWorktreeArgs, stalePaths, loadingText, failedText } from "./model.js";

// Why the command `name` failed with the result `r`: the last line of its
// stderr, else its exit code.
const failure = (r, name) => r.stderr.trim().split("\n").pop() || `${name} exited with ${r.code}`;

// Use the same installed executable for the lists and the sessions it starts.
const workbenchPath = () => `${home()}/.local/bin/workbench`;
async function workbenchList(kind, cwd) {
  const r = await exec(workbenchPath(), ["--list", kind], { cwd });
  if (r.code !== 0) throw new Error(failure(r, "workbench"));
  return r.stdout;
}

async function git(path, ...args) {
  const r = await exec("git", ["-C", path, ...args]);
  if (r.code !== 0) throw new Error(failure(r, "git"));
  return r.stdout;
}

// A ref that is not there gives "", any other failure throws.
async function commitOf(path, ref) {
  const r = await exec("git", ["-C", path, "rev-parse", "-q", "--verify", ref]);
  if (r.code === 1) return "";
  if (r.code !== 0) throw new Error(failure(r, "git"));
  return r.stdout.trim();
}

// Whether `commit` is in any of `refs` in the repo of `path`, as the engine's
// remote delete checks it.
async function inAny(path, commit, refs) {
  for (const ref of refs) if ((await exec("git", ["-C", path, "merge-base", "--is-ancestor", commit, ref])).code === 0) return true;
  return false;
}

// Runs git on the repo in the git folder `dir`, as the engine reads submodules.
const gitIn = (dir, ...args) => exec("git", ["--git-dir", dir, ...args]);

// The submodule repos of the checkout with the git folder `gitDir` that were
// ever checked out, nested ones too, as { name, dir }: the engine's
// submoduleRepos, in its order, so that the popup sends the names it reads.
// `config` are the arguments of git config that read the parent's .gitmodules.
async function submoduleRepos(gitDir, config, out = [], parent = "") {
  const keys = await gitIn(gitDir, "config", ...config, "-z", "--get-regexp", "^submodule\\..*\\.path$");
  if (keys.code !== 0) return out; // no .gitmodules, or no submodule in it
  for (const name of submoduleNames(keys.stdout)) {
    const dir = `${gitDir}/modules/${name}`;
    if ((await gitIn(dir, "rev-parse", "--git-dir")).code !== 0) continue; // never checked out
    out.push({ name: parent + name, dir });
    if ((await gitIn(dir, "cat-file", "-e", "HEAD:.gitmodules")).code === 0) await submoduleRepos(dir, ["--blob", "HEAD:.gitmodules"], out, `${parent + name}/`);
  }
  return out;
}

// The submodules of the worktree `path` with commits on no remote, which a
// remove deletes, as { name, commits }: the engine's unpushedSubmodules.
async function unpushedSubmodules(path) {
  const gitDir = (await git(path, "rev-parse", "--absolute-git-dir")).replace(/\n$/, "");
  const out = [];
  for (const m of await submoduleRepos(gitDir, ["--file", `${path}/.gitmodules`])) {
    const r = await gitIn(m.dir, "rev-list", "--count", "--all", "--not", "--remotes");
    if (r.code !== 0) throw new Error(`couldn't check submodule ${m.name}: ${failure(r, "git")}`);
    const commits = Number(r.stdout.trim());
    if (commits) out.push({ name: m.name, commits });
  }
  return out;
}

// Reads together, as the engine reads checkouts: a few hundred at once would
// run out of the app's open files.
const GIT_AT_ONCE = 6;

// `read` of each of `items`, GIT_AT_ONCE at a time, in their order.
async function eachAtOnce(items, read) {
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
async function defaultBranch(primary) {
  const r = await exec("wt", ["-C", primary, "config", "state", "default-branch", "get"], { cwd: primary, timeout: HINT_TIMEOUT }).catch(() => null);
  return r?.code === 0 ? r.stdout.trim() : "";
}

// The local branches whose only worktree is prunable (see prunableBranches),
// each as { merged }: in the default branch by the ancestry check of the
// engine's remote delete, as wt gives such a branch no integration.
async function goneBranches(primary, porcelain) {
  const names = prunableBranches(porcelain);
  const gone = new Map();
  if (!names.length) return gone;
  const main = await defaultBranch(primary);
  for (const name of names) gone.set(name, { merged: Boolean(main) && name !== main && await inAny(primary, `refs/heads/${name}`, [`refs/heads/${main}`]) });
  return gone;
}

const repoDir = (key, root = home()) => `${root}/.local/src/${key}`;
const repoName = (key) => key.split("/").pop();
const crumbs = (...parts) => parts.join(" › ");
const ROW_HEIGHT = 31;
const SECTION_HEIGHT = 24;
const HINT_TIMEOUT = 15000;
// The width of a branch row's actions lane and the row's padding after it.
const ACTIONS_LANE = 20;
const ROW_PAD = 8;
// Window px of an event position or bounds in the px a script writes, as
// sizes and scroll offsets are.
const scriptPx = (px) => px / (Number(settings().zoom) || 1);
// for-each-ref's columns for upstreams, then the commit, as branchFacts reads them.
const BRANCH_REF_FORMAT = "--format=%(refname)%09%(symref)%09%(upstream)%09%(upstream:track)%09%(objectname)";

// The state hints of the branch list, read in the repo's primary clone. A
// missing, signed-out or failing tool gives null: no hints and no message.
// Never pass wt --full: the user's config would start a Claude call per branch.
const HINT_READS = {
  wt: (primary) => quietly(exec("wt", ["-C", primary, "list", "--format=json", "--branches"], { timeout: HINT_TIMEOUT }), worktreeFacts),
  prs: (primary) => quietly(exec("gh", ["pr", "list", "--state", "all", "--json", "number,state,headRefName,headRefOid,isDraft,url", "--limit", "200"],
    { cwd: primary, timeout: HINT_TIMEOUT }), pullRequests),
};

async function quietly(pending, parse) {
  try {
    const r = await pending;
    return r.code === 0 ? parse(r.stdout) : null;
  } catch { return null; }
}

// The last hints of `source` read for the repo `key`, as a Map, else null.
const hintsKey = (source, key) => `hints.${source}.${key}`;
function cachedHints(source, key) {
  try {
    const kept = localStorage.getItem(hintsKey(source, key));
    return kept ? new Map(JSON.parse(kept)) : null;
  } catch { return null; }
}

function keepHints(source, key, facts) {
  if (facts) localStorage.setItem(hintsKey(source, key), JSON.stringify([...facts]));
  else localStorage.removeItem(hintsKey(source, key));
}
const iconAt = (path) => svg(path).size(14).flex_none();
const icon = (name) => iconAt(`mods/workspace-chrome/${name}.svg`);

// The tool's logo, as repo-spaces draws it: a one-color glyph or a picture.
function logo(agent, t) {
  if (!agent?.icon) return div().w(14).flex_none();
  return agent.tint ? svg(agent.icon).size(14).flex_none().text_color(t.muted) : image(agent.icon).w(14).h(14).flex_none();
}

// A usage column: the percent, in the blocked color from 90%.
const usage = (n, t) => div().w(44).flex_none().text_right().text_size(11.5)
  .text_color(n == null ? t.dim : n >= 90 ? t.blocked : t.muted).child(n == null ? "-" : `${n}%`);
const resets = (s, t) => div().w(52).flex_none().text_right().text_size(11.5).text_color(t.dim).child(s ?? "-");
const hint = (text, t) => div().flex_none().text_size(11).text_color(t.dim).child(text);
const percent = (n) => (n == null ? "unknown" : `${n}%`);
const dot = (color) => div().size(6).flex_none().rounded(3).bg(color);
// A line of the facts above the actions and cleanup rows, which the cursor skips.
const fact = (text, color) => div().h(22).flex_none().truncate().text_size(11.5).text_color(color).child(text);
// The facts line of `step` while its read is not in: why it `failed`, else a spinner.
const unreadFact = (step, failed, t) => (failed ? fact(failedText(step, failed), t.blocked)
  : h_flex().h(22).gap(6).items_center().text_size(11.5).text_color(t.dim).child(icon("spinner").spin(900)).child(loadingText(step)));
// A cleanup row's box, with the check while `checked`.
const checkBox = (checked, t) => h_flex().size(14).flex_none().items_center().justify_center().rounded(3).border_1()
  .border_color(checked ? t.accent : t.muted)
  .when(checked, (el) => el.bg(t.accent).child(svg("mods/workspace-chrome/check.svg").size(10).text_color(t.background)));
const CLEANUP_DETAIL = "Removes each worktree and deletes its merged branch. Worktrunk checks each one again before it runs. Branches merged less than 1 day ago wait.";
const sectionHeader = (id, name, t) => div().id(id).h(SECTION_HEIGHT).flex_none().pt(6).px(8)
  .text_size(11).font_medium().text_color(t.dim).child(name);

// A row's identity in a list, by its kind.
function rowKey(r) {
  if (r.checkout) return `w:${r.checkout.path}`;
  if (r.branch) return `b:${r.branch.branch}`;
  if (r.remote) return `r:${r.remote.base}`;
  if (r.session) return `s:${r.session.pane ?? r.session.space}`;
  if (r.prune) return `p:${r.prune.branch}`;
  return r.act ? `x:${r.act}:${r.deleteBranch ?? ""}` : `a:${r.action}`;
}

const ACT_ICONS = { pr: "git-compare", "create-pr": "git-compare", back: "chevron-left" };

export default class RepoStart extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.open = p.open ?? [];
    this.sessions = p.sessions ?? [];
    this.busy = p.busy ?? [];
    this.engine = p.engine ?? null;
    this.step = firstStep(p);
    // A repo outside ~/.local/src has no owner/repo: its primary's path keys
    // its hints and names it.
    const key = p.repo ?? (this.step === "actions" || this.step === "cleanup" ? p.path : null);
    this.repo = key ? { key, path: p.path } : null;
    // What the actions step acts on, { path, branch }, and the loss step's
    // choice, { row, loss, text }.
    this.subject = this.step === "actions" ? { path: p.worktree ?? null, branch: p.branch ?? null } : null;
    this.pendingLoss = null;
    this.unchecked = new Set(); // the branches the cleanup step leaves alone
    this.actionMessage = null;
    this.acted = false; // whether the popup started a space or sent a request, which it does once
    this.hovered = null; // the branch row under the pointer, for its "…"
    this.laneHit = false; // the last press in the branch list was on a row's "…"
    // Use one snapshot for the first paint and Enter. Never replace a list
    // after the user has started choosing a profile.
    const initial = this.step === "profiles" && p.profileTsv ? profiles(p.profileTsv) : null;
    this.at = initial?.picked ?? 0;
    this.moved = false; // the arrows moved the cursor since the step or filter changed
    this.trail = []; // steps and cursor positions for Esc
    this.lists = { repos: null, checkouts: null, profiles: initial, continue: null, actions: null, cleanup: null };
    this.failures = {};
    this.hints = { key: null };
    this.pendingPins = new Set();
    this.loads = 0;
    this.agents = p.agents ?? [];
    this.target = p.folder ? { folder: p.folder, label: p.label, sessions: sessionsAt(this.sessions, p.folder) } : null;
    this.session = p.session ?? null;
    this.filters = {
      repos: InputState.new({ placeholder: "Filter repos or enter a folder (~/… or /…)" }),
      checkouts: InputState.new({ placeholder: "Filter worktrees and branches" }),
    };
    this.updateChoices();
    this.scroll = ScrollHandle.new();
    this.branchScroll = VirtualListScrollHandle.new();
    this.handle = cx.focus_handle();
    for (const input of Object.values(this.filters)) {
      input.on("change", (_e, cx) => {
        if (input !== this.filterInput) return;
        this.syncFilter();
        cx.notify();
      });
      input.on("submit", (_e, cx) => { if (input === this.filterInput) this.enter(cx); });
    }
    this.branchInput = InputState.new({ placeholder: "feat/short-slug" });
    this.branchInput.on("change", (_e, cx) => {
      if (this.branchInput.value() !== this.branchChecked) this.branchMessage = null;
      cx.notify();
    });
    this.branchInput.on("submit", (_e, cx) => this.submitBranch(cx));
    // An input's border takes the accent only while it holds the keyboard.
    this.focusedInput = null;
    for (const input of [...Object.values(this.filters), this.branchInput]) {
      input.on("focus", (_e, cx) => { this.focusedInput = input; cx.notify(); });
      input.on("blur", (_e, cx) => {
        if (this.focusedInput === input) this.focusedInput = null;
        cx.notify();
      });
    }
    this.focus();
    if (checking()) return;
    // The popup takes the keyboard after it opens, as in the shipped picker.
    cx.timer.after(600, () => this.focus());
    if (!this.agents.length) cx.spawn(async (cx) => {
      try { this.agents = await knownAgents(); } catch { this.agents = []; }
      cx.notify();
    });
    this.loadStep(p, initial, cx);
  }

  // Loads what the first step lists, from the popup's props `p`; the
  // profiles step only without `initial`, the profiles that the props gave.
  loadStep(p, initial, cx) {
    if (this.step === "repos") this.load("repos", () => workbenchList("repos").then(repos), cx);
    if (this.step === "checkouts") {
      this.load("checkouts", () => this.branchesOf(this.repo), cx);
      this.readHints(this.repo, cx);
    }
    if (this.step === "actions") {
      this.load("actions", () => this.actionFacts(this.subject), cx);
      this.readHints(this.repo, cx);
    }
    if (this.step === "cleanup") {
      this.load("cleanup", () => this.cleanupFacts(), cx);
      this.readHints(this.repo, cx);
    }
    if (this.step === "profiles" && !initial) this.load("profiles", () => this.profilesOf(p.folder), cx);
    if (this.step === "continue") {
      this.load("continue", () => this.profilesOf(p.folder).then((list) => otherClaudeProfiles(list, this.session.profile)), cx);
    }
  }

  get filterInput() {
    return this.filters[this.step];
  }

  get query() {
    return this.filterInput?.value() ?? "";
  }

  checkoutsOf(path) {
    return git(path, "worktree", "list", "--porcelain").then((out) => checkouts(out, this.open));
  }

  async branchesOf({ key, path }) {
    const [porcelain, refs, names, ignoreCase] = await Promise.allSettled([
      git(path, "worktree", "list", "--porcelain"),
      git(path, "for-each-ref", "--format=%(refname)%09%(symref)%09%(upstream)%09%(upstream:track)", "refs/heads", "refs/remotes", "refs/tags"),
      git(path, "remote"),
      git(path, "config", "--bool", "--default", "false", "--get", "core.ignorecase"),
    ]);
    if (porcelain.status === "rejected") throw porcelain.reason;
    const local = checkouts(porcelain.value, this.open);
    const failed = [refs, names, ignoreCase].find((r) => r.status === "rejected");
    if (failed) return { local, branches: [], remote: [], upstreams: null, warning: String(failed.reason?.message ?? failed.reason) };
    const folders = repoDir(key);
    const caseless = ignoreCase.value.trim() === "true";
    const gone = await goneBranches(local.find((c) => c.primary)?.path ?? path, porcelain.value);
    return {
      local,
      branches: localBranches(local, refs.value, folders, caseless).map((b) => (gone.has(b.branch) ? { ...b, gone: gone.get(b.branch) } : b)),
      remote: remoteBranches(local, refs.value, names.value, folders, caseless),
      upstreams: upstreams(refs.value, names.value),
    };
  }

  // Shows the repo's last hints at once, then reads them again. Enter never
  // waits for them, and each source shows when it is read.
  readHints(repo, cx) {
    const key = repo.key;
    this.hints = { key, wt: cachedHints("wt", key), prs: cachedHints("prs", key), done: new Set() };
    if (checking()) return;
    const primary = this.primary().catch(() => repo.path);
    for (const [source, read] of Object.entries(HINT_READS)) {
      cx.spawn(async (cx) => {
        const facts = await read(await primary);
        keepHints(source, key, facts);
        if (this.hints.key !== key) return;
        this.hints[source] = facts;
        this.hints.done.add(source);
        this.refreshRows();
        cx.notify();
      });
    }
  }

  profilesOf(folder) {
    return workbenchList("profiles", folder).then(profiles);
  }

  // What the actions step shows and the engine checks again, from git's
  // fresh reads: the worktree at `path` and its branch, else the local
  // `branch`, as actionRows takes `facts`. `status` is plain git status
  // --porcelain, as the engine reads it.
  async actionFacts({ path, branch }) {
    const porcelain = await git(this.repo.path, "worktree", "list", "--porcelain");
    const listed = checkouts(porcelain, this.open);
    const primary = listed.find((c) => c.primary)?.path ?? this.repo.path;
    const at = path ? listed.find((c) => c.path === path) : null;
    if (path && !at) throw new Error("it is not a worktree of this repo");
    const name = at ? at.branch : branch;
    const base = { primary, path: path ?? null, branch: name, isPrimary: Boolean(at?.primary), detached: !name };
    if (!name) return base;
    const [refs, names, status, main, submodules, gone] = await Promise.all([
      git(primary, "for-each-ref", BRANCH_REF_FORMAT, `refs/heads/${name}`),
      git(primary, "remote"),
      path ? git(path, "status", "--porcelain") : null,
      defaultBranch(primary),
      path ? unpushedSubmodules(path) : [],
      path ? null : goneBranches(primary, porcelain).then((all) => all.get(name) ?? null),
    ]);
    const ref = branchFacts(refs, names, name);
    if (!ref) throw new Error(`${name} is not a local branch`);
    const remote = ref.upstream?.remote;
    const [notInMain, remoteHead] = await Promise.all([
      main ? git(primary, "rev-list", "--count", `refs/heads/${main}..refs/heads/${name}`).then(Number, () => null) : null,
      remote ? commitOf(primary, `refs/remotes/${remote}/${name}`) : "",
    ]);
    const remoteInMain = Boolean(remoteHead && main) && await inAny(primary, remoteHead, [`refs/remotes/${remote}/${main}`, `refs/heads/${main}`]);
    return { ...base, head: ref.head, status, main, notInMain, upstream: ref.upstream, remoteHead, remoteInMain, submodules, gone };
  }

  // The input of actionRows for the actions step, as the reads are now.
  actionInput() {
    const facts = this.lists.actions;
    const path = facts ? facts.path : this.subject.path;
    const branch = facts ? facts.branch : this.subject.branch;
    return {
      subject: this.subject, facts, failed: this.failures.actions,
      sessions: path ? sessionsIn(this.sessions, path) : [],
      busy: path ? busyIn(this.busy, path) : [],
      ...actionHints(this.hints, branch, facts?.gone),
    };
  }

  // What the cleanup step shows and the engine checks again: wt's prune
  // preview in the primary clone, each branch with its commit and, in a
  // worktree, plain git status --porcelain and the submodules with commits on
  // no remote, as the engine reads them; the
  // default branch; and the merged worktrees with changes that prune leaves
  // out, from wt list.
  async cleanupFacts() {
    const listed = await this.checkoutsOf(this.repo.path);
    const primary = listed.find((c) => c.primary)?.path ?? this.repo.path;
    const [pruned, wt, main] = await Promise.all([
      exec("wt", ["-C", primary, "step", "prune", "--dry-run", "--format", "json"], { cwd: primary, timeout: HINT_TIMEOUT }),
      HINT_READS.wt(primary),
      defaultBranch(primary),
    ]);
    if (pruned.code !== 0) throw new Error(failure(pruned, "wt"));
    const candidates = await eachAtOnce(pruneCandidates(pruned.stdout), async (c) => ({
      ...c,
      head: await commitOf(primary, `refs/heads/${c.branch}`),
      status: c.path ? await git(c.path, "status", "--porcelain") : null,
      submodules: c.path ? await unpushedSubmodules(c.path) : [],
    }));
    return { primary, main, candidates, changed: mergedWithChanges(listed, wt, candidates) };
  }

  // The input of cleanupRows for the cleanup step, as the reads are now.
  cleanupInput() {
    return { facts: this.lists.cleanup, sessions: this.sessions, busy: this.busy, prs: this.hints.prs, unchecked: this.unchecked };
  }

  // Builds the rows again after a hint lands: the actions step's as
  // refreshActions does, the cleanup's PRs, and the branch list's Clean up row.
  refreshRows() {
    if (this.step === "actions") this.refreshActions();
    else if (this.step === "checkouts" || this.step === "cleanup") this.updateChoices();
  }

  // Builds the actions step's rows again after a read lands. The cursor
  // keeps its row once the arrows moved it, else goes to the safest one.
  refreshActions() {
    if (this.step !== "actions") return;
    const key = this.rows[this.at] ? rowKey(this.rows[this.at]) : null;
    this.updateChoices();
    this.at = this.moved ? Math.max(0, this.rows.findIndex((r) => rowKey(r) === key)) : startAt(this.rows);
  }

  // The repo's primary clone, where wt makes worktrees: the first checkout git
  // lists, else (a bare repo) the checkout the popup came with.
  async primary() {
    const list = this.lists.checkouts?.local ?? await this.checkoutsOf(this.repo.path);
    return list.find((c) => c.primary)?.path ?? this.repo.path;
  }

  // The submitted value can be newer than the last change event.
  syncFilter() {
    if (this.query === this.rowsQuery) return;
    this.checkingFolder = null;
    this.folderError = null;
    this.shown = null;
    this.hovered = null;
    this.moved = false;
    this.updateChoices();
    this.at = startAt(this.rows);
  }

  updateChoices(repoKey) {
    this.rowsQuery = this.query;
    const list = this.step === "actions" ? this.actionInput() : this.step === "cleanup" ? this.cleanupInput()
      : this.step === "loss" ? this.pendingLoss.text : this.lists[this.step];
    const merged = this.step === "checkouts" ? mergedCount(this.lists.checkouts, this.hints.wt) : 0;
    this.rows = choices(this.step, list, this.rowsQuery, this.target, merged);
    if (repoKey) this.at = Math.max(0, this.rows.findIndex((r) => r.repo?.key === repoKey));
  }

  // A typed folder can reach profiles before discovery finishes. Keep the
  // repo result for Esc without changing the current step or its cursor.
  load(step, fetch, cx) {
    const id = ++this.loads;
    this.lists[step] = null;
    this.failures[step] = null;
    this.updateChoices();
    cx.spawn(async (cx) => {
      let list = null, failed = null;
      try { list = await fetch(); } catch (e) { failed = String(e?.message ?? e); }
      if (step === "repos") this.repoOrder = list;
      else if (id !== this.loads) return;
      this.lists[step] = list;
      this.failures[step] = failed;
      if (step !== this.step || this.rows[0]?.folder) return;
      if (step === "actions") {
        this.refreshActions();
        cx.notify();
        return;
      }
      this.updateChoices();
      // A profile list starts the cursor on workbench's preselected row.
      if ((step === "profiles" || step === "continue") && list) this.at = list.picked;
      else if ((step === "checkouts" || step === "cleanup") && !this.moved) this.at = startAt(this.rows);
      cx.notify();
    });
  }

  focus() {
    const input = this.filterInput ?? (this.step === "branch" ? this.branchInput : null);
    this.focusedInput = input;
    if (input) input.focus();
    else {
      for (const input of Object.values(this.filters)) input.blur();
      this.branchInput.blur();
      this.handle.focus();
    }
  }

  close() {
    closeOverlay(props().overlay);
  }

  // True the first time the popup starts a space or sends a request, false
  // after: a second Enter or click before it closes does nothing.
  firstAct() {
    if (this.acted) return false;
    this.acted = true;
    return true;
  }

  // Opens a new space on this computer, where the lists come from, in `folder`
  // running `argv`, else a shell, and closes the popup.
  start(folder, argv = null) {
    if (!this.firstAct()) return;
    this.close();
    run("space.new", argv ? { folder, machine: "", argv } : { folder, machine: "" });
  }

  // The tool's entry among the agents the app knows: claude and codex by key,
  // agy by the command that starts it.
  agent(tool) {
    return this.agents.find((a) => a.key === tool || a.run?.[0] === tool);
  }

  title() {
    if (this.step === "repos") return "Start in a repo or folder";
    if (this.step === "checkouts") return this.repo.key;
    if (this.step === "branch") return crumbs(repoName(this.repo.key), "New worktree");
    if (this.step === "continue") return `Continue “${this.session.title}”`;
    if (this.step === "actions") return crumbs(repoName(this.repo.key), this.subjectLabel());
    if (this.step === "cleanup") return crumbs(repoName(this.repo.key), "Clean up merged");
    if (this.step === "loss") return crumbs(repoName(this.repo.key), this.subjectLabel(), this.lists.actions.path ? "Remove" : "Delete");
    const { base, branch, existing, label } = this.target;
    const shown = base ?? (branch ? (existing ? branch : `new ${branch}`) : label);
    return this.repo ? crumbs(repoName(this.repo.key), shown) : shown;
  }

  // The branch of the actions step's subject, else its folder's name.
  subjectLabel() {
    const { path, branch } = this.lists.actions ?? this.subject;
    return branch ?? path.split("/").pop();
  }

  // An optional first line above the rows the cursor can pick.
  note(t) {
    if (this.step === "branch") return this.branchField(t);
    if (this.step === "actions") return this.actionsNote(t);
    if (this.step === "loss") return this.lossNote(t);
    if (this.step === "cleanup") return this.cleanupNote(t);
    const list = this.lists[this.step];
    const line = h_flex().h(ROW_HEIGHT).px(8).gap(9).items_center();
    if (this.rows[0]?.folder) return this.folderError ? line.text_color(t.blocked).child(this.folderError) : null;
    if (list?.warning) {
      return line.id("rs-warning").text_color(t.blocked).tooltip(list.warning)
        .child(div().flex_1().min_w(0).truncate().child(`Couldn't read remote branches: ${list.warning}`));
    }
    if (this.step === "checkouts" && list && !listLines(this.rows).length) return line.text_color(t.dim).child("No matching branches");
    if (this.step === "profiles" && list && !this.rows.length) {
      return line.text_color(t.dim).child(icon("x")).child("No profiles available. Press Esc to go back.");
    }
    if (list) return this.step === "continue" && !list.rows.length ? line.text_color(t.dim).child(icon("x")).child("No other Claude profile") : null;
    const failed = this.failures[this.step];
    if (failed) return line.text_color(t.blocked).child(icon("x")).child(div().flex_1().min_w(0).child(failedText(this.step, failed)));
    return line.text_color(t.dim).child(icon("spinner").spin(900)).child(loadingText(this.step));
  }

  // The facts above the actions, which the cursor skips: the folder, one git
  // line, submodule commits on no remote, the sessions there, why nothing
  // remote shows, and a run's message.
  actionsNote(t) {
    const facts = this.lists.actions;
    const input = this.actionInput();
    const path = facts ? facts.path : this.subject.path;
    const git = facts ? fact(gitLine(facts, input), t.muted) : unreadFact("actions", this.failures.actions, t);
    return v_flex().flex_none().px(8).pb(4)
      .child(fact(path ? tildePath(path, home()) : "A local branch with no worktree", t.dim))
      .child(git)
      .when(Boolean(facts?.submodules?.length), (el) => el.child(fact(submoduleText(facts.submodules), t.muted)))
      .when(input.sessions.length > 0, (el) => el.child(fact(sessionsLine(input.sessions), t.dim)))
      .when(input.gh === "missing", (el) => el.child(fact("gh is missing or signed out: no PR or remote actions", t.dim)))
      .when(Boolean(this.actionMessage), (el) => el.child(fact(this.actionMessage, t.blocked)));
  }

  // The words above the cleanup's rows, which the cursor skips: what it does,
  // then a loading, failure or empty line, and a run's message.
  cleanupNote(t) {
    const status = this.lists.cleanup ? (this.rows.length ? null : fact("No merged worktrees or branches", t.dim))
      : unreadFact("cleanup", this.failures.cleanup, t);
    return v_flex().flex_none().px(8).pb(4).gap(2)
      .child(div().text_size(11.5).text_color(t.muted).child(CLEANUP_DETAIL))
      .when(Boolean(status), (el) => el.child(status))
      .when(Boolean(this.actionMessage), (el) => el.child(fact(this.actionMessage, t.blocked)));
  }

  // The question of the loss step: what is lost, what is saved and where,
  // and the changed files.
  lossNote(t) {
    const { title, detail, files } = this.pendingLoss.text;
    return v_flex().flex_none().px(8).pb(6).gap(4)
      .child(div().text_size(13.5).font_medium().text_color(t.foreground).child(title))
      .child(div().text_size(11.5).text_color(t.muted).child(detail))
      .children(files.map((f) => div().h(18).truncate().text_size(11.5).text_color(t.dim).child(f)))
      .when(Boolean(this.actionMessage), (el) => el.child(div().text_size(11.5).text_color(t.blocked).child(this.actionMessage)));
  }

  // The actions of the branch list's row `i`: a linked worktree's, or a
  // local branch's with no worktree.
  openActions(i, cx) {
    const r = this.rows[i];
    if (!hasActions(r)) return;
    this.at = i;
    this.subject = r.checkout ? { path: r.checkout.path, branch: r.checkout.branch } : { path: null, branch: r.branch.branch };
    this.actionMessage = null;
    this.go("actions", () => this.actionFacts(this.subject), cx);
    cx.notify();
  }

  // Runs the actions row `row`: a PR in the browser, else a removal, which
  // first asks in the loss step when it would lose work. Each needs git's
  // read, as its row's `off` says.
  runAction(row, cx) {
    const facts = this.lists.actions;
    if (!facts) return;
    if (row.act === "pr") return this.browsePr(["pr", "view", String(row.pr.number), "--web"], `open PR #${row.pr.number}`, facts.primary, cx);
    if (row.act === "create-pr") return this.browsePr(["pr", "create", "--web", "--head", facts.branch], "create a PR", facts.primary, cx);
    const loss = lossOf(row, facts);
    if (!loss) return this.send(worktreeRequest(row, facts, null, Date.now()));
    this.pendingLoss = { row, loss, text: lossText(row, loss, facts) };
    this.go("loss", null, cx);
  }

  // The cleanup step of the repo, from the branch list's pinned row.
  openCleanup(cx) {
    this.unchecked = new Set();
    this.actionMessage = null;
    this.go("cleanup", () => this.cleanupFacts(), cx);
  }

  // Checks or unchecks the cleanup's row `row`; the cursor stays on it.
  toggle(row) {
    const { branch } = row.prune;
    if (this.unchecked.has(branch)) this.unchecked.delete(branch);
    else this.unchecked.add(branch);
    this.updateChoices();
  }

  // Sends the cleanup of the checked rows while its run row is on.
  runCleanup() {
    const runRow = this.rows.find((r) => r.act === "cleanup");
    if (runRow && !runRow.off) this.send(cleanupRequest(this.lists.cleanup, this.rows, Date.now()));
  }

  // Runs gh with `args` in `cwd`, closes the popup, and says when gh
  // couldn't `what`. The run outlives the popup, as a pin's write does.
  browsePr(args, what, cwd, cx) {
    if (!this.firstAct()) return;
    const opening = exec("gh", args, { cwd, timeout: HINT_TIMEOUT });
    cx.spawn(async () => {
      try {
        const r = await opening;
        if (r.code !== 0) throw new Error(failure(r, "gh"));
      } catch (e) {
        notify({ title: `Couldn't ${what}`, body: String(e?.message ?? e), level: "error" });
      }
    }, { owner: null });
    this.close();
  }

  // Hands `request` to the engine of the sidebar copy that opened the popup
  // and closes it; the engine's toast reports.
  send(request) {
    if (!this.engine) {
      this.actionMessage = "Show the Spaces sidebar: it runs removals. Nothing was sent.";
      return;
    }
    if (!this.firstAct()) return;
    setShared("repo-spaces.worktree", request);
    run(`repo-spaces.worktree-${this.engine}`);
    this.close();
  }

  // Start every write before the popup can close. workbench serializes them on disk.
  togglePin({ key, pinned }, cx) {
    if (this.pendingPins.has(key)) return;
    const action = pinned ? "unpin" : "pin";
    this.pendingPins.add(key);
    this.focus();
    cx.notify();
    const write = exec("zsh", ["-f", `${home()}/.local/bin/cs-data.zsh`, action, key]);
    // The write can finish after Esc. Only the list update belongs to this popup.
    cx.spawn(async () => {
      try {
        const r = await write;
        if (r.code !== 0) throw new Error(r.stderr.trim() || `workbench exited with ${r.code}`);
        setShared("repo-start.pinsChanged", Date.now());
      } catch (e) {
        notify({ title: `Couldn't ${action} ${key}`, body: String(e?.message ?? e), level: "error" });
      }
    }, { owner: null });
    cx.spawn(async (cx) => {
      const r = await write.catch(() => null);
      // A later snapshot may already include this change.
      if (r?.code === 0 && this.lists.repos.find((repo) => repo.key === key)?.pinned === pinned) {
        this.lists.repos = withPins(this.repoOrder, r.stdout);
        if (this.step === "repos" && !this.rows[0]?.folder) this.updateChoices(this.rows[this.at]?.repo?.key);
      }
      this.pendingPins.delete(key);
      cx.notify();
    });
  }

  pickFolder(row, cx) {
    if (this.checkingFolder) return;
    const path = expandHome(row.folder, home());
    const target = { path, folder: row.folder };
    this.checkingFolder = target;
    this.folderError = null;
    cx.spawn(async (cx) => {
      let failed = "Enter an existing folder you can access.";
      try {
        const r = await exec("/bin/test", ["-d", path, "-a", "-r", path, "-a", "-x", path]);
        if (r.code === 0) failed = null;
      } catch (e) { failed = e?.message || failed; }
      if (this.checkingFolder !== target) return;
      this.checkingFolder = null;
      if (this.query !== row.folder) this.syncFilter();
      else if (failed) this.folderError = failed;
      else {
        this.repo = null;
        this.pickCheckout(target, cx);
      }
      cx.notify();
    });
  }

  pickRepo(r, cx) {
    this.repo = { key: r.key, path: expandHome(r.path, home()) };
    this.filters.checkouts.set_value("");
    this.go("checkouts", () => this.branchesOf(this.repo), cx);
    this.readHints(this.repo, cx);
  }

  pickCheckout(c, cx) {
    this.target = { folder: c.path, label: c.branch ?? c.folder, sessions: sessionsAt(this.sessions, c.path) };
    this.go("profiles", () => this.profilesOf(c.path), cx);
  }

  // The new worktree's branch: by the rule, it goes to the profiles, which workbench
  // lists from the primary clone, where wt makes the worktree.
  submitBranch(cx) {
    const branch = this.branchInput.value().trim();
    this.checkBranch(branch);
    if (this.branchMessage) { cx.notify(); return; }
    this.newWorktree({ branch }, cx);
    cx.notify();
  }

  // The rule's message for `name`, kept until the field changes from it.
  checkBranch(name) {
    this.branchMessage = branchError(name);
    this.branchChecked = this.branchInput.value();
  }

  // The branch step with the filter's text filled in and checked.
  createWorktree(name) {
    this.go("branch");
    this.branchInput.set_value(name);
    this.checkBranch(name);
  }

  // Shows a live session: its pane, else its space.
  goToSession({ pane, space }) {
    this.close();
    if (pane) run("pane.focus", { pane });
    else run("space.select", { id: space });
  }

  newWorktree(choice, cx) {
    const target = { ...choice, primary: null };
    this.target = target;
    this.go("profiles", async () => {
      target.primary = await this.primary();
      return this.profilesOf(target.primary);
    }, cx);
  }

  pickProfile(r, cx) {
    const target = this.target;
    if (!target.branch) return this.start(target.folder, [workbenchPath(), "--here", "--start", r.id]);
    const argv = newWorktreeArgs(target, r.id);
    if (!target.gone) return this.start(target.primary, argv);
    if (!this.firstAct()) return;
    // wt switch calls a branch whose worktree folder is gone stale, so its
    // record goes first, and only its own (see stalePaths). The run outlives
    // the popup, as a pin's write does.
    const dropping = (async () => {
      const list = await exec("git", ["-C", target.primary, "worktree", "list", "--porcelain"]);
      if (list.code !== 0) throw new Error(failure(list, "git"));
      for (const path of stalePaths(list.stdout, target.branch)) {
        const r = await exec("git", ["-C", target.primary, "worktree", "remove", "--", path]);
        if (r.code !== 0) throw new Error(failure(r, "git"));
      }
    })();
    dropping.catch(() => {});
    cx.spawn(async () => {
      try {
        await dropping;
        run("space.new", { folder: target.primary, machine: "", argv });
      } catch (e) {
        notify({ title: `Couldn't open ${target.branch}`, body: String(e?.message ?? e), level: "error" });
      }
    }, { owner: null });
    this.close();
  }

  // Continues the saved session in the profile `r`, which workbench copies it into.
  // --config, since a profile named like one of workbench's flags has no --<name>.
  continueIn(r) {
    const argv = [workbenchPath(), "--here", "--session", this.session.target, "--config", claudeHome(r.id, home())];
    this.start(this.target.folder, argv);
  }

  // Moves to `step` and loads its list with `fetch`, if it has one; Esc comes
  // back to this step's row.
  go(step, fetch = null, cx = null) {
    this.trail.push({ step: this.step, at: this.at, repoKey: this.rows[this.at]?.repo?.key });
    this.step = step;
    this.at = 0;
    this.moved = false;
    this.branchMessage = null;
    this.focus();
    if (fetch) this.load(step, fetch, cx);
    else this.updateChoices();
  }

  // A click on the row `i` the cursor can pick.
  choose(i, cx) {
    const row = this.rows[i];
    if (!row) return;
    this.at = i;
    if (row.act === "back") return this.escape(cx);
    if (row.off) return cx.notify();
    if (row.act === "loss") this.send(worktreeRequest(this.pendingLoss.row, this.lists.actions, this.pendingLoss.loss, Date.now()));
    else if (row.act === "cleanup") this.runCleanup();
    else if (row.prune) this.toggle(row);
    else if (row.act) this.runAction(row, cx);
    else if (row.repo) this.pickRepo(row.repo, cx);
    else if (row.folder) this.pickFolder(row, cx);
    else if (row.checkout) this.pickCheckout(row.checkout, cx);
    else if (row.branch) this.newWorktree(row.branch, cx);
    else if (row.remote) this.newWorktree(row.remote, cx);
    else if (row.session) this.goToSession(row.session);
    else if (row.profile && this.step === "continue") this.continueIn(row.profile);
    else if (row.profile) this.pickProfile(row.profile, cx);
    else if (row.action === "empty") { if (this.firstAct()) { this.close(); run("space.new"); } }
    else if (row.action === "branch") this.go("branch");
    else if (row.action === "create") this.createWorktree(row.name);
    else if (row.action === "cleanup") this.openCleanup(cx);
    else if (row.action === "terminal") this.start(this.target.folder);
    else if (row.action === "saved") this.start(this.target.folder, [workbenchPath(), "--here"]);
    cx.notify();
  }

  // Enter: the cursor's row, as enterAt allows it. The actions step's rows
  // say themselves when they wait for a read.
  enter(cx, held = false) {
    this.syncFilter();
    const count = this.rows.length;
    const list = this.lists[this.step];
    const waits = this.step !== "actions" && this.step !== "loss";
    const at = enterAt({
      at: this.at,
      count,
      loading: waits && list === null && !this.failures[this.step] && !this.rows[0]?.folder,
      unmatched: this.step === "repos" && this.query.trim() !== "" && this.rows[0]?.action === "empty",
      moved: this.moved,
      held,
      step: this.step,
    });
    if (at !== null) this.choose(at, cx);
  }

  // Esc: back to the step before, with its list and row, else closes.
  escape(cx) {
    if (this.checkingFolder) { this.checkingFolder = null; return; }
    const back = this.trail.pop();
    if (!back) { this.close(); return; }
    this.step = back.step;
    this.at = back.at;
    this.moved = false;
    this.branchMessage = null;
    // A load still running for the step left is dropped.
    this.loads++;
    this.updateChoices(back.repoKey);
    this.focus();
    cx.notify();
  }

  onKey(e, cx) {
    this.syncFilter();
    const count = this.rows.length;
    if (e.key === "escape") this.escape(cx);
    else if (this.step === "branch") return;
    else if (e.keystroke === "ctrl-s" && this.rows[this.at]?.repo) {
      if (!e.is_held) this.togglePin(this.rows[this.at].repo, cx);
    }
    else if (e.keystroke === ACTIONS_KEY.keystroke && this.step === "checkouts" && hasActions(this.rows[this.at])) {
      if (!e.is_held) this.openActions(this.at, cx);
    }
    else if (this.step === "cleanup" && e.keystroke === RUN_KEY.keystroke) {
      if (!e.is_held) this.runCleanup();
    }
    else if (this.step === "cleanup" && e.keystroke === "space") {
      const row = this.rows[this.at];
      if (!e.is_held && row?.prune && !row.off) this.toggle(row);
    }
    else if (e.key === "down" && count) [this.at, this.moved] = [(this.at + 1) % count, true];
    else if (e.key === "up" && count) [this.at, this.moved] = [(this.at + count - 1) % count, true];
    else if (e.key === "enter" && !this.filterInput) this.enter(cx, Boolean(e.is_held));
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  // A row's icon, label (dim for a branch with no checkout or an action that
  // is off), the label's `tone`, the cells after the label, its dim hint, and
  // the words a screen reader says for those cells.
  draw({ repo, folder, checkout, branch, remote, session, profile, action, name, count, act, label, meta, off, prune, checked }, t) {
    if (act) {
      const tone = act === "loss" ? t.blocked : null;
      const lead = (ACT_ICONS[act] ? icon(ACT_ICONS[act]) : iconAt("mods/repo-spaces/trash-2.svg")).text_color(tone ?? t.muted);
      return { lead, label, dim: Boolean(off), tone, hint: off ?? meta, said: [off && "unavailable"] };
    }
    if (prune) {
      const lead = off ? icon("minus").text_color(t.dim) : checkBox(checked, t);
      return { lead, label: prune.branch, dim: Boolean(off), hint: off ?? meta, said: [off ? "skipped" : checked ? "checked" : "not checked"] };
    }
    if (repo) return { lead: icon("folder").text_color(t.muted), label: repo.label, hint: repo.key.split("/")[0], said: [repo.pinned && "pinned"] };
    if (folder) return { lead: icon("folder").text_color(t.muted), label: folder, hint: this.checkingFolder ? "Checking…" : "Open folder" };
    if (checkout) return { lead: icon("git-branch").text_color(t.muted), label: checkout.branch ?? checkout.folder };
    if (branch) return { lead: icon("git-branch").text_color(t.muted), label: branch.branch, dim: true };
    if (remote) return { lead: icon("git-branch").text_color(t.muted), label: remote.branch, dim: true };
    if (session) return { lead: h_flex().w(14).flex_none().justify_center().child(dot(t[session.status] ?? t.muted)), label: `Go to “${session.title}”`, hint: session.status };
    if (profile) return {
      lead: logo(this.agent(profile.tool), t), label: profile.label,
      rest: [usage(profile.fiveHour, t), usage(profile.week, t), resets(profile.resets, t)],
      said: [`5-hour ${percent(profile.fiveHour)}`, `week ${percent(profile.week)}`, profile.resets && `resets ${profile.resets}`],
    };
    if (action === "terminal") return { lead: icon("terminal").text_color(t.muted), label: "Terminal", hint: "shell" };
    if (action === "saved") return { lead: iconAt("mods/repo-spaces/history.svg").text_color(t.muted), label: "Saved sessions", hint: "workbench --here" };
    if (action === "create") return { lead: iconAt("mods/repo-spaces/git-branch-plus.svg").text_color(t.muted), label: `Create worktree “${name}”…` };
    if (action === "cleanup") return { lead: iconAt("mods/repo-spaces/trash-2.svg").text_color(t.muted), label: `Clean up ${count} merged…` };
    return { lead: icon("plus").text_color(t.muted), label: action === "branch" ? "New worktree…" : "Empty space" };
  }

  // The lanes after a branch row's label: the sessions there, one state hint,
  // and room for the row's actions, with the words a screen reader says.
  lanes(i, r, t) {
    const c = r.checkout;
    const count = c ? sessionsAt(this.sessions, c.path).length : 0;
    const state = stateHint(r, { upstreams: this.lists.checkouts?.upstreams, wt: this.hints.wt, prs: this.hints.prs });
    const actions = hasActions(r);
    return {
      cells: [
        h_flex().w(22).flex_none().gap(3).items_center().text_size(11).text_color(t.muted)
          .when(count > 0 || Boolean(c?.open), (el) => el.child(dot(t.muted)))
          .when(count > 0, (el) => el.child(String(count))),
        div().w(84).flex_none().text_right().truncate().text_size(11).text_color(t[state?.tone] ?? t.dim).child(state?.text ?? ""),
        actions && (i === this.at || i === this.hovered) ? this.actionsButton(r, t) : div().w(ACTIONS_LANE).flex_none(),
      ],
      said: [state?.text, count > 0 && `${count} ${count === 1 ? "session" : "sessions"}`, actions && `actions ${ACTIONS_KEY.label}`],
    };
  }

  // The "…" of a branch row's actions lane, as pinButton is drawn. A row of
  // the virtual list can't take its own click: the list's press and click
  // handlers open the actions (see branchList).
  actionsButton(r, t) {
    const tip = `Worktree actions (${ACTIONS_KEY.label})`;
    return div().id(`actions-${rowKey(r)}`).size(ACTIONS_LANE).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer()
      .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .role("button").tooltip(tip).accessibility_label(tip)
      .child(iconAt("mods/repo-spaces/ellipsis.svg"));
  }

  pinButton(i, row, t) {
    const { key, pinned } = row.repo;
    const tip = pinned ? "Unpin from the picker and Spaces (Ctrl-S)" : "Pin to the top and keep in Spaces (Ctrl-S)";
    return div().id(`pin-${key}`).size(22).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer()
      .text_color(pinned ? t.accent : t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .role("button").tooltip(tip).accessibility_label(tip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (this.rows[i] !== row) return;
        this.at = i;
        this.togglePin(row.repo, cx);
      })
      .child(this.pendingPins.has(key) ? icon("spinner").spin(900) : icon(pinned ? "pin-off" : "pin"));
  }

  // An option of the list, as Accounts draws its rows: the cursor's row is
  // the selected and active one.
  row(id, i, r, t) {
    const { lead, label, dim = false, tone = null, rest = [], hint: note, said = [] } = this.draw(r, t);
    const c = r.checkout;
    const lanes = c || r.branch || r.remote ? this.lanes(i, r, t) : { cells: [], said: [] };
    const here = c && (c.open || sessionsAt(this.sessions, c.path).length > 0);
    return h_flex().id(id).h(ROW_HEIGHT).flex_none().px(8).gap(9).rounded(7).items_center().cursor_pointer()
      .text_color(t.foreground)
      .role("list_box_option").aria_selected(i === this.at)
      .accessibility_label([label, note, ...said, ...lanes.said].filter(Boolean).join(", "))
      .when(i === this.at, (el) => el.bg(t.selected).aria_active_descendant())
      .hover((s) => s.bg(t.hover))
      .when(Boolean(c), (el) => el.tooltip(here ? `${c.path}: sessions run here` : c.path))
      .when(Boolean(r.remote), (el) => el.tooltip(r.remote.base))
      .when(Boolean(r.prune?.path), (el) => el.tooltip(r.prune.path))
      .child(lead)
      .child(div().flex_1().min_w(0).truncate().when(dim, (el) => el.text_color(t.muted)).when(Boolean(tone), (el) => el.text_color(tone)).child(label))
      .children(rest)
      .children(lanes.cells)
      .when(note != null, (el) => el.child(hint(note, t)))
      .when(Boolean(r.repo), (el) => el.child(this.pinButton(i, r, t)));
  }

  // A second pool of the profile above, as agy has: a line the cursor skips.
  pool(p, t) {
    return h_flex().h(22).flex_none().pl(31).pr(8).gap(9).items_center().text_color(t.dim)
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).child(p.label))
      .child(usage(p.fiveHour, t)).child(usage(p.week, t)).child(resets(p.resets, t));
  }

  // The branch name of a new worktree, with the rule's message, else where
  // the worktree goes.
  branchField(t) {
    const branch = this.branchInput.value().trim();
    const help = this.branchMessage
      ?? (branch ? `In ${worktreeFolder(repoDir(this.repo.key, "~"), branch)}` : "<type>/<slug>, then Enter for a profile");
    return v_flex().flex_none().gap(4).px(3).py(2)
      .child(h_flex().h(36).px(8).gap(9).items_center().rounded(9).border_1()
        .border_color(this.branchMessage ? t.blocked : this.focusedInput === this.branchInput ? t.accent : t.input).bg(t.background)
        .child(iconAt("mods/repo-spaces/git-branch-plus.svg").text_color(t.muted))
        .child(Input.new(this.branchInput).flex_1().h_full().text_size(12.8).text_color(t.foreground)))
      .child(div().px(8).text_size(11.5).text_color(this.branchMessage ? t.blocked : t.dim).truncate().child(help));
  }

  // Repos can have thousands of remote branches. Only build the visible
  // lines of the list. Its actions stay pinned below it.
  branchList(t, note, lines) {
    const rows = this.rows;
    const sizes = lines.map((l) => (l.header ? SECTION_HEIGHT : ROW_HEIGHT));
    // A popup sizes to its content. The virtual list needs a definite height.
    const height = Math.min(11 * ROW_HEIGHT, sizes.reduce((sum, size) => sum + size, 0)) + (note ? ROW_HEIGHT : 0);
    const key = (l) => (l.header ? `h:${l.header}` : rowKey(rows[l.at]));
    const at = (id) => (this.rows === rows ? rows.findIndex((r) => rowKey(r) === id) : -1);
    const list = v_virtual_list("rs-branches", lines.length, sizes, (i) => key(lines[i]),
      ({ start, end }) => lines.slice(start, end).map((l) => (l.header ? sectionHeader(key(l), l.header, t) : this.row(key(l), l.at, rows[l.at], t))))
      .size_full().track_scroll(this.branchScroll)
      .on_item_click((id, cx) => {
        const i = at(id);
        if (i < 0) return;
        if (this.laneHit && hasActions(rows[i])) this.openActions(i, cx);
        else this.choose(i, cx);
      })
      .on_item_secondary_click((id, _e, cx) => {
        const i = at(id);
        if (i >= 0) this.openActions(i, cx);
      });
    const actions = rows.flatMap((r, i) => (r.action ? [this.row(`rs-${rowKey(r)}`, i, r, t)
      .on_click((_e, cx) => { if (this.rows[i] === r) this.choose(i, cx); })] : []));
    return v_flex().flex_none()
      .child(v_flex().h(height).min_h(0)
        .when(Boolean(note), (el) => el.child(note))
        .child(div().id("rs-branch-area").relative().flex_1().min_h(0).role("list_box").accessibility_label(this.title())
          .on_mouse_move((e, cx) => this.trackHover(e, sizes, lines, cx))
          .on_hover((inside, cx) => { if (!inside) this.trackHover(null, sizes, lines, cx); })
          .on_mouse_down("left", (e) => { this.laneHit = this.onActionsLane(e); })
          .child(list).child(Scrollbar.vertical("rs-branches").absolute().inset_0())))
      .child(v_flex().flex_none().mt(4).pt(4).border_t_1().border_color(t.border)
        .role("list_box").accessibility_label("Actions").children(actions));
  }

  // Whether the press `e` in the branch list is on a row's actions lane.
  onActionsLane(e) {
    return e.local_position != null && e.bounds != null && scriptPx(e.local_position.x) >= scriptPx(e.bounds.width) - ROW_PAD - ACTIONS_LANE;
  }

  // Keeps the branch row under the pointer `e` (null when it left the list),
  // whose "…" shows, from the list's `lines` of `sizes` and its scroll.
  trackHover(e, sizes, lines, cx) {
    const line = e?.local_position ? lines[lineAt(sizes, scriptPx(e.local_position.y) + this.branchScroll.offset().y)] : null;
    const row = line?.at ?? null;
    if (row === this.hovered) return;
    this.hovered = row;
    cx.notify();
  }

  list(t) {
    const note = this.note(t);
    const count = this.rows.length;
    this.at = Math.max(0, Math.min(this.at, count - 1));
    const virtual = this.step === "checkouts" && count > 0;
    const lines = virtual ? listLines(this.rows) : null;
    // Bring the cursor's row into view when it moves. A pinned action is in view.
    const at = !count ? -1 : virtual ? lines.findIndex((l) => l.at === this.at) : this.at + (note ? 1 : 0);
    const shown = `${this.step}:${at}`;
    if (shown !== this.shown) {
      this.shown = shown;
      if (at >= 0 && virtual) this.branchScroll.scroll_to_item(at, "center");
      else if (at >= 0) this.scroll.scroll_to_item(at);
    }
    if (virtual) return this.branchList(t, note, lines);
    const children = note ? [note] : [];
    for (let i = 0; i < count; i++) {
      const r = this.rows[i];
      const line = this.row(`rs-${this.step}-${i}`, i, r, t)
        .on_click((_e, cx) => { if (this.rows[i] === r) this.choose(i, cx); });
      const pools = r.profile?.pools;
      if (r.sep) children.push(v_flex().flex_none().child(div().h(1).mx(8).my(4).bg(t.border)).child(line));
      else if (r.header) children.push(v_flex().flex_none().child(sectionHeader(`rs-${this.step}-h${i}`, r.header, t)).child(line));
      else children.push(pools?.length ? v_flex().flex_none().child(line).children(pools.map((p) => this.pool(p, t))) : line);
    }
    return v_flex().id("rs-list").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll)
      .role("list_box").accessibility_label(this.title()).children(children);
  }

  render() {
    const t = theme();
    return v_flex().id("repo-start").track_focus(this.handle).size_full().min_h(0).p(5).bg(t.popover).text_size(12.8)
      .on_key_down((e, cx) => this.onKey(e, cx))
      .child(h_flex().h(26).flex_none().px(8).gap(9).items_center().text_size(11.5).text_color(t.dim)
        .child(div().flex_1().min_w(0).truncate().child(this.title()))
        .when(this.step === "profiles" || this.step === "continue", (el) => el.child(div().w(44).text_right().child("5h")).child(div().w(44).text_right().child("week")).child(div().w(52).text_right().child("resets"))))
      .when(Boolean(this.filterInput), (el) => el.child(h_flex().h(36).flex_none().mx(3).mb(4).px(8).gap(9).items_center().rounded(9).border_1()
        .border_color(this.focusedInput === this.filterInput ? t.accent : t.input).bg(t.background)
        .child(icon("search").text_color(t.dim))
        .child(Input.new(this.filterInput).flex_1().h_full().text_size(12.8).text_color(t.foreground))))
      .child(this.list(t))
      .child(this.footer(t));
  }

  // The keys of this step, right-aligned below the list.
  footer(t) {
    return h_flex().h(SECTION_HEIGHT).flex_none().mt(4).px(6).gap(14).items_center().justify_end()
      .border_t_1().border_color(t.border).text_size(11).text_color(t.dim)
      .children(keyHints(this.step, this.trail.length > 0).map((k) => div().child(k)));
  }
}

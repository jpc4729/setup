// Worktree actions, loss confirmation and cleanup. Requests must match the
// checks of the repo-spaces engine, including the submodule commit IDs.

/** @import { Status } from "herdr" */
/** @import { Subject, Upstream, Gone, PullRequest } from "./branches.js" */
/** @typedef {{path: string, title: string, status: Status}} Agent */
/** @typedef {Agent & {pane: string, space: string}} Session */
/** @typedef {{name: string, ids: string[]}} Submodule */
/** @typedef {Subject & {head?: string, status?: string, submodules?: Submodule[]}} Candidate */
/**
 * @typedef {Candidate & {
 *   primary: string, isPrimary: boolean, detached: boolean, main?: string, notInMain?: number,
 *   upstream?: Upstream, remoteHead?: string, remoteInMain?: boolean, gone?: Gone,
 *   repo?: string, prs?: Map<string, PullRequest>
 * }} ActionFacts
 */
/** @typedef {ReturnType<typeof import("./branches.js").actionHints>} ActionHints */
/** @typedef {ActionHints & {subject: Subject, facts: ActionFacts, failed?: string, sessions?: Session[], busy?: Agent[]}} ActionInput */
/** @typedef {{primary: string, main: string, candidates: Candidate[], changed: Subject[]}} CleanupFacts */
/** @typedef {{facts: CleanupFacts, sessions?: Session[], busy?: Agent[], prs?: Map<string, PullRequest>, unchecked?: Set<string>}} CleanupInput */
/**
 * @typedef {{
 *   act?: "pr" | "create-pr" | "remove" | "delete-remote" | "back" | "loss" | "cleanup",
 *   session?: Session, pr?: PullRequest, prune?: Candidate, checked?: boolean, header?: string,
 *   deleteBranch?: boolean, unmerged?: boolean, remoteName?: string,
 *   label?: string, meta?: string, off?: string, sep?: boolean
 * }} ActionRow
 */
/** @typedef {ReturnType<typeof lossOf>} Loss */
/** @typedef {{row: ActionRow, loss: Loss, text: ReturnType<typeof lossText>}} PendingLoss */

// The rows of `list` ({ path } each) in the folder `folder`: with `within`,
// also those in a folder inside it, as a remove of it reaches them, by the
// engine's rule for the spaces it closes and the agents it refuses for; else
// only those there, as a folder's own sessions, so that a primary checkout
// never counts those of a worktree inside it.
/** @template {{path: string}} T @param {T[]} list @param {string} folder @param {boolean} within */
const rowsIn = (list, folder, within) => (list ?? []).filter((r) => r.path === folder || (within && Boolean(r.path?.startsWith(`${folder}/`))));

// The live sessions of `sessions` (the sidebar's { path, title, status, pane,
// space } rows) that run in `path`, and those that run in it or a folder
// inside it (see rowsIn).
/** @param {Session[]} sessions @param {string} path */
export const sessionsAt = (sessions, path) => rowsIn(sessions, path, false);
/** @param {Session[]} sessions @param {string} path */
export const sessionsIn = (sessions, path) => rowsIn(sessions, path, true);

// The working and blocked agents of `busy` (the sidebar's { path, title,
// status }) in the folder `path` or a folder inside it.
/** @param {Agent[]} busy @param {string} path */
export const busyIn = (busy, path) => rowsIn(busy, path, true);

/** @param {number} n @param {string} one */
const plural = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;
/** @param {string} s */
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);
// "a", "a and b", "a, b and c".
/** @param {string[]} parts */
const listed = (parts) => parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;

// `path` with the home folder `homeDir` as ~.
/** @param {string} path @param {string} homeDir */
export const tildePath = (path, homeDir) => (path === homeDir || path.startsWith(`${homeDir}/`) ? `~${path.slice(homeDir.length)}` : path);

// The lines of `git status --porcelain`, one per changed file.
/** @param {string} status */
const changedFiles = (status) => (status ?? "").split("\n").filter(Boolean);

// The one git line of the actions step from `facts` (see actionRows) and
// actionHints: its changes, its upstream, its commits not in the default
// branch, and its PR once gh is read.
/** @param {ActionFacts} facts @param {ActionHints} hints */
export function gitLine(facts, { merged, pr, gh }) {
  if (facts.detached) return "Detached HEAD";
  const parts = [];
  if (facts.path) {
    const n = changedFiles(facts.status).length;
    parts.push(n ? plural(n, "changed file") : "Clean");
  }
  const u = facts.upstream;
  parts.push(!u ? "local only" : u.gone ? `${u.remote} branch gone` : u.ahead ? `↑${u.ahead} not pushed to ${u.remote}` : `pushed to ${u.remote}`);
  if (merged) parts.push(`merged into ${facts.main}`);
  else if (facts.notInMain) parts.push(`${plural(facts.notInMain, "commit")} not in ${facts.main}`);
  if (gh === "ok") parts.push(pr?.fork ? "open PR from a fork" : pr ? `PR #${pr.number} ${pr.state.toLowerCase()}` : "no PR");
  return capital(parts.join(" · "));
}

// Keep the state glyphs in sync with ICON in repo-spaces/menus.js.
/** @type {Partial<Record<Status, string>>} */
const STATUS_ICON = { working: "◐", blocked: "×", done: "✓" };

// The sessions line of the actions step, such as "Sessions here: ○ Fix (idle)".
/** @param {Session[]} sessions */
export const sessionsLine = (sessions) => `Sessions here: ${sessions.map((s) => `${STATUS_ICON[s.status] ?? "○"} ${s.title} (${s.status})`).join(", ")}`;

// Why a row of the actions step that needs git is off, or undefined: until
// git is read, or for good once the read `failed`.
/** @param {ActionFacts} facts @param {string} failed */
const gitBlock = (facts, failed) => (facts ? undefined : failed ? "couldn't read git" : "checking");

// Why the removal rows of the actions step are off, or undefined: without
// git's read (see gitBlock), for the primary checkout, a detached HEAD or the
// default branch, when wt can't name that branch, and while an agent works or
// waits there.
/** @param {ActionFacts} facts @param {string} failed @param {Agent[]} busy */
function removalBlock(facts, failed, busy) {
  const unread = gitBlock(facts, failed);
  if (unread) return unread;
  if (facts.isPrimary) return "primary checkout";
  if (facts.detached) return "detached HEAD";
  if (!facts.main) return "no default branch";
  if (facts.branch === facts.main) return "default branch";
  if (busy.length) return busy.some((a) => a.status === "blocked") ? "agent blocked" : "agent working";
  return undefined;
}

// Why the remote branch can't be deleted, or undefined, by the engine's
// rule: never while a PR is open, else only when its commit is in the
// default branch (`facts.remoteInMain`) or a merged or closed PR ended there.
/** @param {ActionFacts} facts @param {PullRequest} pr @param {string} gh */
function remoteBlock(facts, pr, gh) {
  if (gh === "checking") return "checking";
  if (pr?.state === "OPEN") return "PR is open";
  if (facts.remoteInMain || pr?.endedAt?.includes(facts.remoteHead)) return undefined;
  return "not merged";
}

// The submodules of `submodules` ({ name, ids }) and their commits on no
// remote as a sentence, such as "Submodule lib has 2 commits on no remote".
/** @param {Submodule[]} submodules */
export function submoduleText(submodules) {
  if (submodules.length === 1) return `Submodule ${submodules[0].name} has ${plural(submodules[0].ids.length, "commit")} on no remote`;
  const commits = submoduleCommits(submodules);
  return `Submodules ${listed(submodules.map((s) => s.name))} have ${plural(commits, "commit")} on no remote`;
}

/** @param {Submodule[]} submodules */
const submoduleCommits = (submodules) => submodules.reduce((count, s) => count + s.ids.length, 0);

// The rows of a worktree's or branch's actions step, the cursor can reach
// each: Go to each session there, the PR in the browser (or Create PR for a
// pushed branch), then the removal rows, the first with `sep`. `subject` is
// { path, branch } as the popup was asked, `facts` what git said once read
// ({ primary, path, branch, isPrimary, detached, head, status, main,
// notInMain, upstream, remoteHead, remoteInMain, submodules }, see
// submoduleText) or null while it reads, `failed` why it
// couldn't, `sessions` and `busy` those there, and `merged`, `pr` and `gh`
// from actionHints. A row that can't run has `off`, its reason; one that would
// lose work ends in "…" and asks first (see lossOf).
/** @param {ActionInput} input @returns {ActionRow[]} */
export function actionRows({ subject, facts, failed = null, sessions = [], busy = [], merged = null, pr = null, gh = "checking" }) {
  /** @type {ActionRow[]} */
  const rows = sessions.map((session) => ({ session }));
  const branch = facts ? facts.branch : subject.branch;
  if (gh === "ok" && branch) {
    if (pr && !pr.fork) rows.push({ act: "pr", pr, label: `Open PR #${pr.number} in browser`, off: gitBlock(facts, failed) });
    else if (facts?.remoteHead) rows.push({ act: "create-pr", label: "Create PR" });
  }
  const block = removalBlock(facts, failed, busy);
  const path = facts ? facts.path : subject.path;
  // A remove loses the worktree's changes and its submodules' commits on no remote.
  const loses = Boolean(facts && path && (changedFiles(facts.status).length || facts.submodules?.length));
  const spaces = new Set(sessions.map((s) => s.space)).size;
  const closes = spaces ? `closes ${plural(spaces, "space")}` : undefined;
  /** @param {string} label @param {boolean} loses */
  const asks = (label, loses) => (loses ? `${label}…` : label);
  const unmerged = merged === false;
  const notIn = unmerged && facts?.notInMain ? `${facts.notInMain} not in ${facts.main}` : undefined;
  const deleteOff = block ?? (merged === null ? "checking" : undefined);
  /** @type {ActionRow[]} */
  const removals = [];
  if (facts?.detached) removals.push({ act: "remove", deleteBranch: false, label: "Remove worktree", off: block });
  else if (path) {
    removals.push({ act: "remove", deleteBranch: false, label: asks("Remove worktree, keep branch", loses), meta: closes, off: block });
    removals.push({
      act: "remove", deleteBranch: true, unmerged,
      label: unmerged ? "Remove and delete unmerged branch…" : asks("Remove and delete branch", loses),
      meta: notIn ?? closes, off: deleteOff,
    });
  } else {
    removals.push({ act: "remove", deleteBranch: true, unmerged, label: unmerged ? "Delete unmerged branch…" : "Delete branch", meta: notIn, off: deleteOff });
  }
  const remote = facts?.upstream?.remote;
  if (gh !== "missing" && facts?.remoteHead && remote) {
    removals.push({ act: "delete-remote", remoteName: remote, label: `Delete ${remote}/${branch}`, off: block ?? remoteBlock(facts, pr, gh) });
  }
  if (rows.length) removals[0].sep = true;
  return [...rows, ...removals];
}

// What running the actions row `row` with `facts` loses, or null for
// nothing: { files, unmerged, commits, submodules }, the changed files that a
// remove discards (wt -f), for a delete of an unmerged branch (wt -D) the
// commits not in the default branch, and the submodules whose commits on no
// remote a remove deletes with the worktree's git folder.
/** @param {ActionRow} row @param {ActionFacts} facts */
export function lossOf(row, facts) {
  if (row.act !== "remove") return null;
  const files = facts.path ? changedFiles(facts.status) : [];
  const submodules = facts.path ? facts.submodules ?? [] : [];
  const unmerged = row.deleteBranch === true && row.unmerged === true;
  return files.length || unmerged || submodules.length ? { files, unmerged, commits: unmerged ? facts.notInMain ?? 0 : 0, submodules } : null;
}

const FILES_SHOWN = 8;

// The loss step's words for running `row` with the loss `loss` (see lossOf):
// `title` asks, `detail` says what Worktrunk saves and where, or that the
// commits are on no remote, and the submodule commits it loses, `files` names the changed files in 8 lines at
// most, and `label` names the loss on the one row that runs it.
/** @param {ActionRow} row @param {Loss} loss @param {ActionFacts} facts */
export function lossText(row, loss, facts) {
  const { branch, path, main, upstream: u } = facts;
  const n = loss.files.length;
  const discard = n ? `discard ${plural(n, "changed file")}` : null;
  const drop = loss.unmerged ? (loss.commits ? `delete ${plural(loss.commits, "commit")} not in ${main}` : `delete unmerged branch ${branch}`) : null;
  const subs = loss.submodules ?? [];
  const subCommits = submoduleCommits(subs);
  const lose = subs.length ? `lose ${plural(subCommits, "commit")} in ${subs.length === 1 ? `submodule ${subs[0].name}` : `${subs.length} submodules`}` : null;
  const losses = [discard, drop, lose].filter(Boolean);
  const deletes = row.deleteBranch === true;
  const saved = n ? `Worktrunk saves ${loss.unmerged ? "the changes" : "them"} to refs/wt-backup/${branch}, then removes the folder` : path ? "Worktrunk removes the folder" : "Worktrunk";
  const what = !deletes ? `${saved}. The branch stays.` : `${saved}${path ? " and" : ""} deletes ${branch}.`;
  const where = !loss.unmerged ? "" : !u || u.gone ? " Its commits are on no remote." : u.ahead ? ` ${u.ahead === 1 ? "1 of its commits is" : `${u.ahead} of its commits are`} on no remote.` : ` ${u.remote}/${branch} keeps its commits.`;
  const lines = loss.files.map((l) => `${l.slice(0, 2).trim()} ${l.slice(3)}`);
  return {
    title: `${capital(listed(losses))}?`,
    detail: `${what}${where}${subs.length ? ` ${submoduleText(subs)}, which the remove deletes.` : ""}`,
    files: lines.length > FILES_SHOWN ? [...lines.slice(0, FILES_SHOWN - 1), `and ${lines.length - FILES_SHOWN + 1} more`] : lines,
    label: capital(listed(path ? [...losses, "remove"] : losses)),
  };
}

// The request that runs the actions row `row` in the repo-spaces engine
// (see worktreeRequestError in repo-spaces/worktree.js): `seen`
// is what `facts` showed and `accept` the loss (see lossOf) that the loss
// step confirmed. `at` is when it is sent.
/** @param {ActionRow} row @param {ActionFacts} facts @param {Loss | null} loss @param {number} at */
export function worktreeRequest(row, facts, loss, at) {
  const remote = row.act === "delete-remote";
  return {
    at, primary: facts.primary, branch: facts.branch, path: facts.path ?? null,
    action: remote ? "delete-remote" : "remove",
    deleteBranch: !remote && row.deleteBranch === true,
    remote: remote ? row.remoteName : null,
    accept: { changes: Boolean(loss?.files.length), unmerged: Boolean(loss?.unmerged), submodules: Boolean(loss?.submodules.length) },
    seen: {
      head: facts.head, status: facts.path ? facts.status : null, remoteHead: remote ? facts.remoteHead : null,
      ...(remote && { repo: facts.repo }),
      submodules: facts.path ? facts.submodules ?? [] : [],
    },
  };
}

// Why the cleanup skips a worktree whose `submodules` ({ name }) hold commits
// on no remote, in the words of the engine's submoduleLoss.
/** @param {Submodule[]} submodules */
const submoduleSkip = (submodules) => {
  const one = submodules.length === 1;
  return `${one ? "submodule" : "submodules"} ${listed(submodules.map((s) => s.name))} ${one ? "has" : "have"} commits on no remote`;
};

// Why the cleanup skips the merged `c` ({ branch, path, head, status,
// submodules }, see submoduleText) with `facts` ({ primary, main }), or
// undefined: never the primary checkout or the default branch, and not a
// worktree with an agent, a session, submodule commits on no remote or
// changes, as the engine closes no session in a cleanup, accepts no loss and
// passes no -f.
/** @param {Candidate} c @param {CleanupFacts} facts @param {Session[]} sessions @param {Agent[]} busy */
function skipReason(c, { primary, main }, sessions, busy) {
  if (c.path === primary) return "primary";
  if (!main) return "no default branch";
  if (c.branch === main) return "default branch";
  if (!c.head) return "branch gone";
  if (!c.path) return undefined;
  const agents = busyIn(busy, c.path);
  if (agents.length) return agents.some((a) => a.status === "blocked") ? "agent blocked" : "agent working";
  if (sessionsIn(sessions, c.path).length) return "session open";
  if (c.submodules?.length) return submoduleSkip(c.submodules);
  return changedFiles(c.status).length ? "changes" : undefined;
}

// The run row's words for the checked candidates `chosen`.
/** @param {Candidate[]} chosen */
function cleanupLabel(chosen) {
  const worktrees = chosen.filter((c) => c.path).length;
  const branches = chosen.length === 1 ? "1 branch" : `${chosen.length} branches`;
  if (!chosen.length) return "Remove merged worktrees and branches";
  if (!worktrees) return `Delete ${branches}`;
  if (worktrees === chosen.length) return worktrees === 1 ? "Remove 1 worktree and its branch" : `Remove ${worktrees} worktrees and branches`;
  return `Remove ${plural(worktrees, "worktree")} and ${branches}`;
}

// The rows of the cleanup step, the cursor can reach each: each merged
// candidate of `facts` (the popup's read: { primary, main, candidates,
// changed }) that can go, checked unless `unchecked` (a Set of branches) holds
// it, with "merged · PR #n" from gh's `prs` when that PR merged; then the
// skipped ones, the first with the `header` Skipped, off with their reason;
// then, with a candidate that can go, the run row, which names what it
// removes and is off with nothing checked.
/** @param {CleanupInput} input @returns {ActionRow[]} */
export function cleanupRows({ facts, sessions = [], busy = [], prs = null, unchecked = new Set() }) {
  if (!facts) return [];
  /** @type {ActionRow[]} */
  const ready = [];
  /** @type {ActionRow[]} */
  const skipped = [];
  for (const c of facts.candidates) {
    const off = skipReason(c, facts, sessions, busy);
    const pr = prs?.get(c.branch);
    if (off) skipped.push({ prune: c, off });
    else ready.push({ prune: c, checked: !unchecked.has(c.branch), meta: pr?.state === "MERGED" ? `merged · PR #${pr.number}` : "merged" });
  }
  skipped.push(...facts.changed.map((c) => ({ prune: c, off: "changes" })));
  if (skipped.length) skipped[0].header = "Skipped";
  if (!ready.length) return skipped;
  const chosen = ready.filter((r) => r.checked).map((r) => r.prune);
  return [...ready, ...skipped, { act: "cleanup", label: cleanupLabel(chosen), off: chosen.length ? undefined : "nothing checked", sep: true }];
}

// The one `cleanup` request of the checked rows of `rows` (see cleanupRows)
// for the repo-spaces engine, which runs each as a remove request (see its
// cleanupRemovals): each branch with its worktree and what the popup saw,
// its commit and plain git status --porcelain. `at` is when it is sent.
/** @param {CleanupFacts} facts @param {ActionRow[]} rows @param {number} at */
export function cleanupRequest(facts, rows, at) {
  return {
    at, primary: facts.primary, action: "cleanup",
    branches: rows.filter((r) => r.prune && r.checked).map(({ prune: c }) => ({ branch: c.branch, path: c.path, seen: { head: c.head, status: c.path ? c.status : null } })),
  };
}

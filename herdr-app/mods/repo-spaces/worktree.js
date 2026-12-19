// The worktree requests of the repo-start popup that the sidebar's git
// engine runs: their checks, their wt and git arguments and their toasts,
// with no UI and no herdr import, so that node can test it.

import { gitError, sshArgs } from "./model.js";

// The worktrees in the output of MAIN_WORKTREE_ARGS, the primary one first:
// { path, branch, detached, locked, prunable } each, `branch` null when
// detached or bare, `locked` the lock's reason ("" for none given), else
// null, and `prunable` whether git would prune it, as when its folder was
// deleted by hand.
export function worktreeList(stdout) {
  const list = [];
  for (const field of stdout.split("\0")) {
    if (field.startsWith("worktree ")) list.push({ path: field.slice("worktree ".length), branch: null, detached: false, locked: null, prunable: false });
    else if (field.startsWith("branch ") && list.length) list.at(-1).branch = field.slice("branch ".length).replace(/^refs\/heads\//, "");
    else if (field === "detached" && list.length) list.at(-1).detached = true;
    else if ((field === "locked" || field.startsWith("locked ")) && list.length) list.at(-1).locked = field.slice("locked ".length);
    else if ((field === "prunable" || field.startsWith("prunable ")) && list.length) list.at(-1).prunable = true;
  }
  return list;
}

// The submodule names in the records of `git config -z --get-regexp
// '^submodule\..*\.path$'` ("key\nvalue", each ended by NUL), so names and
// paths may hold spaces. repo-start's model has a copy: keep them in step.
export const submoduleNames = (stdout) => stdout.split("\0").filter(Boolean)
  .map((record) => record.slice("submodule.".length, record.indexOf("\n") - ".path".length));

// A branch or remote name that git could hold and no command reads as an
// option, as `git check-ref-format` allows it.
const refName = (name) => typeof name === "string" && name !== "" && !name.startsWith("-") && !name.startsWith("/") && !name.endsWith("/")
  && !name.endsWith(".") && !name.endsWith(".lock") && !/[\s~^:?*[\\\x00-\x1f\x7f]|\.\.|@\{|\/\/|\/\./.test(name);
const absolutePath = (path) => typeof path === "string" && path.startsWith("/") && !path.split("/").includes("..");

// Why the worktree request `req` from the repo-start popup is malformed, or
// null. It is { at, primary, branch, path, action, deleteBranch, remote,
// accept: { changes, unmerged, submodules }, seen: { head, status,
// submodules, remoteHead } }:
// `remove` takes the worktree at `path` (null for a branch with none), and
// its branch with `deleteBranch`; `delete-remote` deletes `branch` on
// `remote`. `seen` is what the popup showed, with `submodules` the names of
// the worktree's submodules that hold commits on no remote (none when
// absent), and `accept` the loss the user confirmed. A `cleanup` has only `primary` and `branches`, and each of its
// remove requests (see cleanupRemovals) must hold.
export function worktreeRequestError(req) {
  if (!req || typeof req !== "object") return "no request";
  if (req.action !== "remove" && req.action !== "delete-remote" && req.action !== "cleanup") return "unknown action";
  if (!absolutePath(req.primary)) return "no primary checkout";
  if (req.action === "cleanup") {
    if (!Array.isArray(req.branches) || !req.branches.length) return "no branches";
    for (const removal of cleanupRemovals(req)) {
      const why = worktreeRequestError(removal);
      if (why) return why;
    }
    return null;
  }
  if (!refName(req.branch)) return "not a branch name";
  if (req.path !== null && !absolutePath(req.path)) return "not a folder";
  const seen = req.seen ?? {};
  if (req.action === "delete-remote") {
    if (!refName(req.remote)) return "not a remote name";
    return typeof seen.remoteHead === "string" && seen.remoteHead ? null : "no remote commit seen";
  }
  if (!req.path && req.deleteBranch !== true) return "nothing to remove";
  if (typeof seen.head !== "string" || !seen.head) return "no commit seen";
  if (seen.submodules !== undefined && !(Array.isArray(seen.submodules) && seen.submodules.every((name) => typeof name === "string"))) return "no submodules seen";
  return req.path && typeof seen.status !== "string" ? "no status seen" : null;
}

// The remove requests of the cleanup request `req`, one per item of its
// `branches` ({ branch, path, seen: { head, status } }, `path` null for a
// branch with no worktree): each deletes its branch and accepts no loss, so
// wt never gets -f or -D, whatever an item holds besides.
export const cleanupRemovals = (req) => req.branches.map((b) => ({
  at: req.at, primary: req.primary, branch: b?.branch, path: b?.path ?? null, action: "remove", deleteBranch: true, remote: null,
  accept: { changes: false, unmerged: false }, seen: { head: b?.seen?.head, status: b?.seen?.status },
}));

// The request's object in toasts: the remote branch, the worktree's folder
// name, or the branch with no worktree.
export function worktreeLabel(req) {
  if (req.action === "delete-remote") return `${req.remote}/${req.branch}`;
  return req.path ? req.path.split("/").pop() : req.branch;
}

const lastNewlines = (s) => (s ?? "").replace(/\n+$/, "");

// Whether the engine's fresh read `now` ({ head, status, submodules } for a
// remove, { remoteHead } for a remote delete) differs from what the popup
// showed, or finds changes in the worktree that `accept.changes` does not
// name, or submodule commits on no remote that `accept.submodules` does not.
export function seenChanged(req, now) {
  if (req.action === "delete-remote") return !now.remoteHead || now.remoteHead !== req.seen.remoteHead;
  if (!now.head || now.head !== req.seen.head) return true;
  if (!req.path) return false;
  const status = lastNewlines(now.status);
  if (status !== lastNewlines(req.seen.status) || (status !== "" && req.accept?.changes !== true)) return true;
  const submodules = now.submodules ?? [];
  return submodules.join("\n") !== (req.seen.submodules ?? []).join("\n") || (submodules.length > 0 && req.accept?.submodules !== true);
}

// Why a remove loses the submodules of `names`, which hold commits on no remote.
export const submoduleLoss = (names) => `${names.length === 1 ? "submodule" : "submodules"} ${listed(names)} ${names.length === 1 ? "has" : "have"} commits on no remote`;

// The arguments of wt that run the remove request `req` in the repo whose
// primary checkout is `primary`, in the foreground with a JSON result. `-f`
// only for a worktree with changes (`dirty`) that `accept.changes` names,
// which wt saves to refs/wt-backup/<branch> first, and `-D` only for a
// branch delete that `accept.unmerged` names. Never --yes or --no-hooks: a
// hook that needs approval fails here.
export function removeArgs(primary, req, dirty) {
  return [
    "-C", primary, "remove", req.deleteBranch === true ? "--delete-branch" : "--no-delete-branch",
    ...(dirty && req.accept?.changes === true ? ["-f"] : []),
    ...(req.deleteBranch === true && req.accept?.unmerged === true ? ["-D"] : []),
    "--foreground", "--format", "json", "--", req.path ?? req.branch,
  ];
}

// The arguments of `env` for a wt run, as gitArgv's for git.
export const wtArgv = (args) => ["GIT_TERMINAL_PROMPT=0", "wt", ...args];

// The arguments of git that delete `branch` on `remote` only while it is
// still at `lease`, the commit the popup showed, with sshArgs as for a fetch.
export const deleteRemoteArgs = (sshSet, remote, branch, lease) =>
  [...sshArgs(sshSet), "push", `--force-with-lease=refs/heads/${branch}:${lease}`, "--", remote, `:refs/heads/${branch}`];

// The arguments of gh that list the pull requests from `branch`.
export const prArgs = (branch) => ["pr", "list", "--head", branch, "--state", "all", "--json", "number,state,headRefOid", "--limit", "100"];

// Why a remote branch at the commit `head` can't be deleted, from `prs`
// (gh's [{ number, state, headRefOid }] for it) and `merged` (whether `head`
// is in the default branch), or null: never while a PR is open, else only
// when merged or a PR that was merged or closed ended at `head`, as a branch
// name can be used again after its PR.
export function remoteDeleteBlock(prs, merged, head) {
  const open = prs.find((p) => p.state === "OPEN");
  if (open) return `PR #${open.number} is open`;
  if (merged || prs.some((p) => (p.state === "MERGED" || p.state === "CLOSED") && p.headRefOid === head)) return null;
  return "it is not merged and has no closed PR at its commit";
}

// The `branch_outcome` in the JSON that `wt remove --format json` prints, or null.
export function removeOutcome(stdout) {
  try {
    return JSON.parse(stdout)[0]?.branch_outcome ?? null;
  } catch {
    return null;
  }
}

// The toast after the remove request `req` worked with wt's `outcome` (see
// removeOutcome), as notify takes it: a branch that wt kept although asked
// to delete it (a `retained_*` outcome) is a warning.
export function removedToast(req, outcome) {
  const label = worktreeLabel(req);
  const kept = req.deleteBranch === true && typeof outcome === "string" && outcome.startsWith("retained_");
  const why = kept ? `Worktrunk kept ${req.branch}: ${outcome.slice("retained_".length).replaceAll("_", " ")}.` : undefined;
  if (!req.path) return kept ? { title: `Kept branch ${req.branch}`, body: why, level: "warning" } : { title: `Deleted branch ${req.branch}`, level: "success" };
  if (kept) return { title: `Removed ${label} · branch kept`, body: why, level: "warning" };
  return { title: req.deleteBranch === true ? `Removed ${req.branch} and its branch` : `Removed ${label} · branch kept`, level: "success" };
}

const counted = (n, one, many) => `${n} ${n === 1 ? one : many}`;
// "a", "a and b", "a, b and c".
const listed = (parts) => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`);

// The one toast of a cleanup from its `results`, one per branch: { branch,
// path, outcome } when wt ran (see removeOutcome), else { branch, path,
// reason }. It counts the worktrees removed and the branches deleted with
// none, and names each branch kept with why: a refusal, or a branch that wt
// kept (a `retained_*` outcome), which makes it a warning.
export function cleanupToast(results) {
  const retained = (r) => typeof r.outcome === "string" && r.outcome.startsWith("retained_");
  const gone = results.filter((r) => !r.reason && !retained(r));
  const worktrees = results.filter((r) => !r.reason && r.path).length;
  const branches = gone.filter((r) => !r.path).length;
  const kept = results.filter((r) => r.reason || retained(r)).map((r) =>
    `Kept ${r.branch}: ${r.reason ?? `its worktree is removed, Worktrunk says ${r.outcome.slice("retained_".length).replaceAll("_", " ")}`}`);
  const what = listed([worktrees && counted(worktrees, "worktree", "worktrees"), branches && counted(branches, "branch", "branches")].filter(Boolean));
  const title = `Removed ${what || "nothing"}${kept.length ? `, kept ${kept.length}` : ""}`;
  const body = [gone.length ? `Removed ${listed(gone.map((r) => r.branch))}` : null, ...kept].filter(Boolean).join("\n");
  return { title, body, level: kept.length ? "warning" : "success" };
}

// What a failed wt run `r` shows in one line: its "✗" line, else as gitError.
export function wtError(r) {
  const line = `${r.stderr ?? ""}\n${r.stdout ?? ""}`.split("\n").find((l) => l.startsWith("✗ "));
  return line ? line.slice(2).trim() : gitError(r, "remove");
}

// Whether wt stopped because a hook needs approval and it had no terminal to ask in.
export const needsApproval = (r) => /Cannot prompt for approval/.test(r.stderr ?? "");

// The arguments of wt that list the hooks of the repo whose primary checkout
// is `primary`, which a remove there runs, with whether each needs approval.
export const HOOKS_ARGS = (primary) => ["-C", primary, "hook", "show", "--format", "json"];

// Whether the output of HOOKS_ARGS names a remove hook that needs approval,
// as wt asks for it before it removes; null when it is not such a list.
export function removeNeedsApproval(stdout) {
  let hooks;
  try {
    hooks = JSON.parse(stdout);
  } catch {
    return null;
  }
  if (!Array.isArray(hooks)) return null;
  return hooks.some((h) => (h?.type === "pre-remove" || h?.type === "post-remove") && h.needs_approval !== false);
}

// The arguments of wt, in a terminal, that ask to approve the project
// commands of the repo whose primary checkout is `primary`.
export const approveArgs = (primary) => ["-C", primary, "config", "approvals", "add"];

// The local spaces that a remove of the worktree `folder` closes, among
// `sp` (spaces()) with their terminal panes in `ps` (panes()): each one with
// a terminal there, { id, terminals }. `blocker` names the first of them
// that also has a terminal elsewhere, { space, cwd }, as closing it would
// end that one too; then nothing closes.
export function spacesIn(sp, ps, folder) {
  const inside = (cwd) => cwd === folder || Boolean(cwd?.startsWith(`${folder}/`));
  const close = [];
  for (const s of sp) {
    if (s.machine) continue;
    const tabs = new Set(s.tabs.map((tab) => tab.id));
    const own = ps.filter((p) => p.terminal && tabs.has(p.tab));
    if (!own.some((p) => inside(p.cwd))) continue;
    const other = own.find((p) => !inside(p.cwd));
    if (other) return { close: [], blocker: { space: s.name, cwd: other.cwd } };
    close.push({ id: s.id, terminals: own.map((p) => p.terminal) });
  }
  return { close, blocker: null };
}

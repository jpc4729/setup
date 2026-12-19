// The data of the repo-start popup, with no UI and no herdr import, so that
// node can test it. The popup goes from repos to the checkouts of one repo to
// the workbench profiles, or takes a folder path straight to profiles, or opens at the other
// Claude profiles to continue a saved session in. Git and workbench give the lists.

// The step the popup opens at, from its props: with a `folder`, its profiles,
// or the Claude profiles to continue a session in for `step: "continue"`;
// the actions of a worktree or branch for `step: "actions"`, or the merged
// worktrees and branches for `step: "cleanup"`, with the repo's primary
// checkout as `path` (`repo` is null outside ~/.local/src); else the
// repos with no `repo`, the branch name of a new worktree for `step:
// "branch"`, else the checkouts.
export function firstStep(p) {
  if (p?.folder) return p.step === "continue" ? "continue" : "profiles";
  if ((p?.step === "actions" || p?.step === "cleanup") && p.path) return p.step;
  if (!p?.repo) return "repos";
  return p.step === "branch" ? "branch" : "checkouts";
}

// The checkouts of a repo from `git worktree list --porcelain`, in git's order,
// which puts the primary clone first. Each row is { path, branch, folder,
// primary, open }: `branch` is null for a detached HEAD, so the row shows its
// folder; `open` is true when `openPaths` (a Set or array) holds its path, as a
// live session runs there. A bare entry has no files, and a prunable one's
// folder is gone, so neither can start a session.
export function checkouts(porcelain, openPaths = []) {
  const open = new Set(openPaths);
  const entries = worktreeEntries(porcelain);
  return entries.flatMap((e, i) => (e.bare || e.prunable ? [] : [{
    path: e.path,
    branch: e.branch?.replace(/^refs\/heads\//, "") ?? null,
    folder: e.path.split("/").pop(),
    primary: i === 0,
    open: open.has(e.path),
  }]));
}

// The entries of `git worktree list --porcelain`: { path, branch, bare,
// prunable }, `branch` as its full ref.
const worktreeEntries = (porcelain) => (porcelain ?? "").split(/\n\s*\n/).map((block) => {
  const lines = block.split("\n");
  const field = (name) => lines.find((l) => l === name || l.startsWith(`${name} `))?.slice(name.length + 1);
  return { path: field("worktree"), branch: field("branch"), bare: field("bare") != null, prunable: field("prunable") != null };
}).filter((e) => e.path);

// The local branches whose only worktree in `git worktree list --porcelain`
// is prunable, its folder gone, so that checkouts leaves it out and the
// branch shows under Local branches.
export function prunableBranches(porcelain) {
  const entries = worktreeEntries(porcelain);
  const live = new Set(entries.filter((e) => !e.prunable).map((e) => e.branch));
  const gone = entries.filter((e) => e.prunable && e.branch && !live.has(e.branch)).map((e) => e.branch.replace(/^refs\/heads\//, ""));
  return [...new Set(gone)];
}

// The rows of a tab-separated list, with blank lines dropped.
const lines = (tsv) => (tsv ?? "").split("\n").filter((l) => l.trim()).map((l) => l.split("\t"));

// The folders of `branch`'s prunable worktrees in `git worktree list
// --porcelain`, whose records opening that branch drops one by one: a bare
// prune would also drop a worktree that was moved by hand, which repair can
// bring back only while its record is there.
export function stalePaths(porcelain, branch) {
  return worktreeEntries(porcelain).filter((e) => e.prunable && e.branch === `refs/heads/${branch}`).map((e) => e.path);
}

// Git cannot store both "release" and "release/v2" as local branches.
function branchPrefixes(branch) {
  const prefixes = [];
  for (let i = branch.indexOf("/"); i >= 0; i = branch.indexOf("/", i + 1)) {
    prefixes.push(branch.slice(0, i));
  }
  return prefixes;
}

// The configured remotes, longest first: a remote name can contain slashes,
// so a ref matches the longest prefix.
const remoteNames = (names) => names.split("\n").filter(Boolean).sort((a, b) => b.length - a.length);
const remoteOf = (remotes, base) => remotes.find((r) => base.startsWith(`${r}/`)) ?? null;

// Git allows names that wt interprets as options, shortcuts or templates.
const wtUnsafe = (name) => name === "HEAD" || name === "@" || /^-|[{}:]/.test(name);

// Loose refs and worktree folders can collide on a case-insensitive volume.
function taken(local, ignoreCase) {
  const pathKey = (path) => ignoreCase ? path?.toLowerCase() : path;
  return {
    pathKey,
    checkedOut: new Set(local.map((c) => pathKey(c.branch))),
    occupied: new Set(local.map((c) => pathKey(c.path))),
  };
}

// The local branches with no checkout that wt can make one for, in git's
// order, as { branch, existing: true }: also one that tracks nothing, and one
// that tracks a remote, which then shows here and not under remote branches.
// `refs` is for-each-ref's refname, symref, upstream and upstream:track.
export function localBranches(local, refs, repoDir, ignoreCase = false) {
  const { pathKey, checkedOut, occupied } = taken(local, ignoreCase);
  return lines(refs).flatMap(([ref]) => {
    if (!ref.startsWith("refs/heads/")) return [];
    const branch = ref.slice("refs/heads/".length);
    if (checkedOut.has(pathKey(branch)) || wtUnsafe(branch)) return [];
    if (occupied.has(pathKey(worktreeFolder(repoDir, branch)))) return [];
    return [{ branch, existing: true }];
  });
}

// What git knows of each local branch's upstream on a remote, by branch:
// { remote, gone, ahead }, with `ahead` the commits not pushed there. A
// branch that tracks nothing, or a local branch, is not in the map.
export function upstreams(refs, names) {
  const remotes = remoteNames(names);
  const facts = new Map();
  for (const [ref, , upstream = "", track = ""] of lines(refs)) {
    if (!ref.startsWith("refs/heads/") || !upstream.startsWith("refs/remotes/")) continue;
    facts.set(ref.slice("refs/heads/".length), {
      remote: remoteOf(remotes, upstream.slice("refs/remotes/".length)),
      gone: track === "[gone]",
      ahead: Number(/ahead (\d+)/.exec(track)?.[1] ?? 0),
    });
  }
  return facts;
}

// Remote branches that wt can make a new local branch and checkout for, as
// { branch, base, remote }. A local branch of the same name shows under local
// branches instead. A local branch or tag named like the qualified base would
// make --base ambiguous.
export function remoteBranches(local, refs, names, repoDir, ignoreCase = false) {
  const remotes = remoteNames(names);
  const { pathKey, checkedOut, occupied } = taken(local, ignoreCase);
  const heads = new Set();
  const localPrefixes = new Set();
  const unavailable = new Set();
  const rows = lines(refs);
  for (const [ref, , upstream] of rows) {
    if (ref.startsWith("refs/heads/")) {
      const branch = ref.slice("refs/heads/".length);
      const key = pathKey(branch);
      heads.add(key);
      for (const prefix of branchPrefixes(key)) localPrefixes.add(prefix);
      if (checkedOut.has(key)) unavailable.add(pathKey(upstream));
    }
    if (ref.startsWith("refs/tags/")) unavailable.add(pathKey(`refs/remotes/${ref.slice("refs/tags/".length)}`));
  }
  const result = [];
  for (const [ref, symref] of rows) {
    if (!ref.startsWith("refs/remotes/") || symref || unavailable.has(pathKey(ref))) continue;
    const base = ref.slice("refs/remotes/".length);
    const remote = remoteOf(remotes, base);
    if (!remote || heads.has(pathKey(base))) continue;
    const branch = base.slice(remote.length + 1);
    const key = pathKey(branch);
    if (!branch || checkedOut.has(key) || heads.has(key) || wtUnsafe(branch) || wtUnsafe(base)) continue;
    if (occupied.has(pathKey(worktreeFolder(repoDir, branch)))) continue;
    if (localPrefixes.has(key) || branchPrefixes(key).some((prefix) => heads.has(prefix))) continue;
    result.push({ branch, base, remote });
  }
  return result;
}

// The change flags of wt's `worktree.changes`.
const CHANGES = ["staged", "modified", "untracked", "renamed", "deleted", "conflicted"];

// What `wt list --format=json --branches` says of each local branch, or of a
// detached worktree by its path: { merged, changes }. wt calls a branch
// integrated or empty when it is safe to delete, and gives its integration
// reason also when `display.state` shows a state of higher priority, such as
// `behind` for a merged worktree with changes. Throws on output that is not
// JSON.
export function worktreeFacts(json) {
  const facts = new Map();
  for (const item of JSON.parse(json)?.items ?? []) {
    const key = item.branch ?? item.worktree?.path;
    if (item.remote || !key) continue;
    const changes = item.worktree?.changes;
    facts.set(key, {
      merged: ["integrated", "empty"].includes(item.display?.state) || Boolean(item.default_branch?.integration?.reason),
      changes: Boolean(changes && CHANGES.some((flag) => changes[flag])),
    });
  }
  return facts;
}

// One pull request per head branch from `gh pr list --json
// number,state,headRefName,headRefOid,isDraft,url`: an open one, else the
// newest, as { number, state, draft, url, endedAt }, with `state` OPEN,
// CLOSED or MERGED and `endedAt` the head commits of all the branch's merged
// or closed PRs, as the engine's remote delete checks them.
export function pullRequests(json) {
  const byBranch = new Map();
  const ended = new Map();
  const wins = (pr, kept) => !kept || (pr.state === "OPEN") > (kept.state === "OPEN")
    || ((pr.state === "OPEN") === (kept.state === "OPEN") && pr.number > kept.number);
  for (const pr of JSON.parse(json)) {
    if (!pr?.headRefName || !Number.isInteger(pr.number)) continue;
    if (wins(pr, byBranch.get(pr.headRefName))) {
      byBranch.set(pr.headRefName, { number: pr.number, state: pr.state, draft: Boolean(pr.isDraft), url: pr.url });
    }
    if ((pr.state === "MERGED" || pr.state === "CLOSED") && pr.headRefOid) ended.set(pr.headRefName, [...(ended.get(pr.headRefName) ?? []), pr.headRefOid]);
  }
  for (const [branch, pr] of byBranch) pr.endedAt = ended.get(branch) ?? [];
  return byBranch;
}

// The one state hint of a branch row, { text, tone }, by priority, else null:
// primary, merged, folder gone, upstream gone, changes, unpushed, local only,
// the PR, else the remote. A local branch's `gone` ({ merged }) says that its
// only worktree's folder is gone, which wt gives no integration, so git's
// ancestry decides merged. `tone` names a theme color. `facts` holds the maps that git's `upstreams`,
// wt's `worktreeFacts` and gh's `pullRequests` give, each absent until it
// loads or when its tool fails, so the row shows only what is known.
export function stateHint({ checkout, branch, remote }, { upstreams, wt, prs } = {}) {
  if (checkout?.primary) return { text: "primary", tone: "dim" };
  const name = checkout ? checkout.branch : branch?.branch ?? remote?.branch;
  const local = !remote && name != null;
  const upstream = local ? upstreams?.get(name) : null;
  const facts = remote ? null : wt?.get(checkout ? checkout.branch ?? checkout.path : name);
  const pr = name == null ? null : prs?.get(name);
  if (facts?.merged || branch?.gone?.merged || pr?.state === "MERGED") return { text: "merged", tone: "done" };
  if (branch?.gone) return { text: "folder gone", tone: "muted" };
  if (upstream?.gone) return { text: "upstream gone", tone: "muted" };
  if (facts?.changes) return { text: "changes", tone: "working" };
  if (upstream?.ahead) return { text: `↑${upstream.ahead} unpushed`, tone: "working" };
  if (local && upstreams && !upstream) return { text: "local only", tone: "muted" };
  if (pr?.state === "OPEN") return { text: `PR #${pr.number}`, tone: "muted" };
  if (pr?.state === "CLOSED") return { text: "PR closed", tone: "muted" };
  const on = remote?.remote ?? upstream?.remote;
  if (on) return { text: on, tone: "muted" };
  return checkout && !checkout.branch ? { text: "detached", tone: "muted" } : null;
}

// The rows of `list` ({ path } each) in the folder `folder`: with `within`,
// also those in a folder inside it, as a remove of it reaches them, by the
// engine's rule for the spaces it closes and the agents it refuses for; else
// only those there, as a folder's own sessions, so that a primary checkout
// never counts those of a worktree inside it.
const rowsIn = (list, folder, within) => (list ?? []).filter((r) => r.path === folder || (within && Boolean(r.path?.startsWith(`${folder}/`))));

// The live sessions of `sessions` (the sidebar's { path, title, status, pane,
// space } rows) that run in `path`, and those that run in it or a folder
// inside it (see rowsIn).
export const sessionsAt = (sessions, path) => rowsIn(sessions, path, false);
export const sessionsIn = (sessions, path) => rowsIn(sessions, path, true);

// The working and blocked agents of `busy` (the sidebar's { path, title,
// status }) in the folder `path` or a folder inside it.
export const busyIn = (busy, path) => rowsIn(busy, path, true);

// Whether the branch list's row `r` has worktree actions: a linked worktree
// or a local branch with none. The primary checkout and remote branches have none.
export const hasActions = (r) => Boolean((r?.checkout && !r.checkout.primary) || r?.branch);

// The index of the line at height `y` of a list whose lines have `sizes`, or -1.
export function lineAt(sizes, y) {
  if (y < 0) return -1;
  let top = 0;
  for (let i = 0; i < sizes.length; i++) {
    top += sizes[i];
    if (y < top) return i;
  }
  return -1;
}

// The commit and upstream of `branch` from for-each-ref's refname, symref,
// upstream, upstream:track and objectname, with `names` from `git remote`:
// { head, upstream } (see upstreams), or null when the branch is not there.
export function branchFacts(refs, names, branch) {
  const line = lines(refs).find(([ref]) => ref === `refs/heads/${branch}`);
  if (!line) return null;
  return { head: line[4] ?? "", upstream: upstreams(refs, names).get(branch) ?? null };
}

// What the branch hints say of `branch` for its actions, from the popup's
// `hints` ({ wt, prs, done }, see worktreeFacts and pullRequests, `done` the
// sources read this time): `merged`, null until wt is read and false when wt
// failed, so that a delete asks first, or `gone.merged` for a branch whose
// worktree folder is gone (see stateHint); its `pr`; and `gh`, "checking",
// "ok" or "missing" for a gh that is missing, signed out or failed.
export function actionHints({ wt, prs, done }, branch, gone = null) {
  return {
    merged: gone ? gone.merged : wt ? Boolean(wt.get(branch)?.merged) : done?.has("wt") ? false : null,
    pr: prs?.get(branch) ?? null,
    gh: prs ? "ok" : done?.has("prs") ? "missing" : "checking",
  };
}

const plural = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);
// "a", "a and b", "a, b and c".
const listed = (parts) => parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;

// `path` with the home folder `homeDir` as ~.
export const tildePath = (path, homeDir) => (path === homeDir || path.startsWith(`${homeDir}/`) ? `~${path.slice(homeDir.length)}` : path);

// The lines of `git status --porcelain`, one per changed file.
const changedFiles = (status) => (status ?? "").split("\n").filter(Boolean);

// The one git line of the actions step from `facts` (see actionRows) and
// actionHints: its changes, its upstream, its commits not in the default
// branch, and its PR once gh is read.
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
  if (gh === "ok") parts.push(pr ? `PR #${pr.number} ${pr.state.toLowerCase()}` : "no PR");
  return capital(parts.join(" · "));
}

// repo-spaces' state glyphs (ICON in its model.js): keep them in step.
const STATUS_ICON = { working: "◐", blocked: "×", done: "✓" };

// The sessions line of the actions step, such as "Sessions here: ○ Fix (idle)".
export const sessionsLine = (sessions) => `Sessions here: ${sessions.map((s) => `${STATUS_ICON[s.status] ?? "○"} ${s.title} (${s.status})`).join(", ")}`;

// Why a row of the actions step that needs git is off, or undefined: until
// git is read, or for good once the read `failed`.
const gitBlock = (facts, failed) => (facts ? undefined : failed ? "couldn't read git" : "checking");

// Why the removal rows of the actions step are off, or undefined: without
// git's read (see gitBlock), for the primary checkout, a detached HEAD or the
// default branch, when wt can't name that branch, and while an agent works or
// waits there.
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
function remoteBlock(facts, pr, gh) {
  if (gh === "checking") return "checking";
  if (pr?.state === "OPEN") return "PR is open";
  if (facts.remoteInMain || pr?.endedAt?.includes(facts.remoteHead)) return undefined;
  return "not merged";
}

// The submodules of `submodules` ({ name, commits }) and their commits on no
// remote as a sentence, such as "Submodule lib has 2 commits on no remote".
export function submoduleText(submodules) {
  if (submodules.length === 1) return `Submodule ${submodules[0].name} has ${plural(submodules[0].commits, "commit")} on no remote`;
  const commits = submodules.reduce((n, s) => n + s.commits, 0);
  return `Submodules ${listed(submodules.map((s) => s.name))} have ${plural(commits, "commit")} on no remote`;
}

// The submodule names in the records of `git config -z --get-regexp
// '^submodule\..*\.path$'` ("key\nvalue", each ended by NUL), as the engine
// reads them, so names and paths may hold spaces.
export const submoduleNames = (stdout) => stdout.split("\0").filter(Boolean)
  .map((record) => record.slice("submodule.".length, record.indexOf("\n") - ".path".length));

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
export function actionRows({ subject, facts, failed = null, sessions = [], busy = [], merged = null, pr = null, gh = "checking" }) {
  const rows = sessions.map((session) => ({ session }));
  const branch = facts ? facts.branch : subject.branch;
  if (gh === "ok" && branch) {
    if (pr) rows.push({ act: "pr", pr, label: `Open PR #${pr.number} in browser`, off: gitBlock(facts, failed) });
    else if (facts?.remoteHead) rows.push({ act: "create-pr", label: "Create PR" });
  }
  const block = removalBlock(facts, failed, busy);
  const path = facts ? facts.path : subject.path;
  // A remove loses the worktree's changes and its submodules' commits on no remote.
  const loses = Boolean(facts && path && (changedFiles(facts.status).length || facts.submodules?.length));
  const spaces = new Set(sessions.map((s) => s.space)).size;
  const closes = spaces ? `closes ${plural(spaces, "space")}` : undefined;
  const asks = (label, loses) => (loses ? `${label}…` : label);
  const unmerged = merged === false;
  const notIn = unmerged && facts?.notInMain ? `${facts.notInMain} not in ${facts.main}` : undefined;
  const deleteOff = block ?? (merged === null ? "checking" : undefined);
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
export function lossText(row, loss, facts) {
  const { branch, path, main, upstream: u } = facts;
  const n = loss.files.length;
  const discard = n ? `discard ${plural(n, "changed file")}` : null;
  const drop = loss.unmerged ? (loss.commits ? `delete ${plural(loss.commits, "commit")} not in ${main}` : `delete unmerged branch ${branch}`) : null;
  const subs = loss.submodules ?? [];
  const subCommits = subs.reduce((c, s) => c + s.commits, 0);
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
// (setShared("repo-spaces.worktree"), see its worktreeRequestError): `seen`
// is what `facts` showed and `accept` the loss (see lossOf) that the loss
// step confirmed. `at` is when it is sent.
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
      submodules: facts.path ? (facts.submodules ?? []).map((s) => s.name) : [],
    },
  };
}

// The candidates of `wt step prune --dry-run --format json`, the merged
// worktrees and branches that wt would remove, as { branch, path }, `path`
// null for a branch with no worktree. A `branch_only` one can keep the path
// of a worktree whose folder is gone, which git lists as prunable. Throws on
// output that is not a JSON array.
export function pruneCandidates(json) {
  const list = JSON.parse(json);
  if (!Array.isArray(list)) throw new Error("wt step prune printed no list");
  return list.filter((c) => typeof c?.branch === "string" && c.branch)
    .map((c) => ({ branch: c.branch, path: c.kind === "worktree" && typeof c.path === "string" ? c.path : null }));
}

// The linked worktrees of `listed` (see checkouts) that wt's `wt` (see
// worktreeFacts) calls merged but that have changes, which prune leaves
// out: { branch, path } each, for the cleanup's Skipped section. Those among
// `candidates` already show.
export function mergedWithChanges(listed, wt, candidates) {
  const shown = new Set(candidates.map((c) => c.branch));
  return listed.filter((c) => !c.primary && c.branch && !shown.has(c.branch) && wt?.get(c.branch)?.merged && wt.get(c.branch).changes)
    .map((c) => ({ branch: c.branch, path: c.path }));
}

// How many worktrees, not the primary, and local branches of the branch
// list `list` wt's `wt` calls merged, or git for a branch whose worktree
// folder is gone (see stateHint), for its pinned Clean up row.
export function mergedCount(list, wt) {
  if (!list || !wt) return 0;
  const worktrees = list.local.filter((c) => !c.primary && c.branch && wt.get(c.branch)?.merged).length;
  return worktrees + (list.branches ?? []).filter((b) => (b.gone ? b.gone.merged : wt.get(b.branch)?.merged)).length;
}

// Why the cleanup skips a worktree whose `submodules` ({ name }) hold commits
// on no remote, in the words of the engine's submoduleLoss.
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
export function cleanupRows({ facts, sessions = [], busy = [], prs = null, unchecked = new Set() }) {
  if (!facts) return [];
  const ready = [], skipped = [];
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
export function cleanupRequest(facts, rows, at) {
  return {
    at, primary: facts.primary, action: "cleanup",
    branches: rows.filter((r) => r.prune && r.checked).map(({ prune: c }) => ({ branch: c.branch, path: c.path, seen: { head: c.head, status: c.path ? c.status : null } })),
  };
}

// A usage percent, null when the column is empty or not a number.
const percent = (s) => (s && Number.isFinite(parseFloat(s)) ? parseFloat(s) : null);

// The profiles of `workbench --list profiles`, whose columns are id, label, tool, the
// 5-hour and weekly percents used, the reset time, and picked ("1" for the one
// workbench would preselect). A row with no id is a second pool of the profile above,
// as agy has Gemini and Claude/GPT: it goes in that profile's `pools`, since
// it cannot start a session of its own. Gives { rows, picked }, with `picked`
// the index of the preselected row, else 0. This is the only reader of that
// format.
export function profiles(tsv) {
  const rows = [];
  let picked = 0;
  for (const [id, label = "", tool = "", fiveHour, week, resets = "", pick] of lines(tsv)) {
    const usage = { label, tool, fiveHour: percent(fiveHour), week: percent(week), resets: resets || null };
    if (!id) {
      rows.at(-1)?.pools.push(usage);
      continue;
    }
    if (pick === "1") picked = rows.length;
    rows.push({ id, ...usage, pools: [] });
  }
  return { rows, picked };
}

// The profiles of `list` that can continue a Claude session of profile
// `current`: the other Claude ones, as { rows, picked }, with `picked` on workbench's
// preselected row when it is among them, else on the first.
export function otherClaudeProfiles(list, current) {
  const preselected = list.rows[list.picked];
  const rows = list.rows.filter((r) => r.tool === "claude" && r.id !== current);
  return { rows, picked: Math.max(0, rows.indexOf(preselected)) };
}

// The Claude home of the profile `id`, as workbench names them: an absolute path as
// is, default for ~/.claude, else ~/.claude-<id>. `homeDir` is the user's home.
export function claudeHome(id, homeDir) {
  if (id.startsWith("/")) return id;
  return id === "default" ? `${homeDir}/.claude` : `${homeDir}/.claude-${id}`;
}

// The repos of `workbench --list repos`, in its order: { key, label, path, pinned },
// with `key` as owner/repo and pinned "1" for a repo pinned in workbench.
export const repos = (tsv) => lines(tsv)
  .filter(([key]) => key)
  .map(([key, label = key, path = "", pinned]) => ({ key, label, path, pinned: pinned === "1" }));

// workbench returns all the pins in order. Keep discovery order for the rest.
export function withPins(rows, pins) {
  const order = new Map(pins.split("\n").map((key, i) => [key, i]));
  return rows.map((r) => ({ ...r, pinned: order.has(r.key) }))
    .sort((a, b) => (order.get(a.key) ?? order.size) - (order.get(b.key) ?? order.size));
}

export function expandHome(path, homeDir) {
  if (path === "~" || path === "~/" || path === "~/.") return homeDir;
  return path.startsWith("~/") ? homeDir + path.slice(1) : path;
}

// True when the letters of `term` appear in `text` in order, as in fzf.
function subsequence(term, text) {
  let at = 0;
  for (const c of term) {
    at = text.indexOf(c, at);
    if (at < 0) return false;
    at += c.length;
  }
  return true;
}

// Match each term against the repo label or key, or the branch (including
// the remote) or detached folder. Keep the original order.
export function filter(rows, query) {
  const terms = (query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return rows;
  return rows.filter((r) => {
    const label = (r.label ?? "").toLowerCase();
    const key = (r.key ?? r.base ?? r.branch ?? r.folder ?? "").toLowerCase();
    return terms.every((term) => subsequence(term, label) || subsequence(term, key));
  });
}

// True when `name` is exactly a branch of the list, local or remote.
const namesBranch = ({ local, branches = [], remote }, name) =>
  local.some((c) => c.branch === name) || branches.some((b) => b.branch === name)
  || remote.some((r) => r.branch === name || r.base === name);

// Only rows the cursor can pick, in display order. Loading messages, section
// headers and extra usage pools never take a cursor position. The branch
// list's actions come last, pinned below it: New worktree, Create for typed
// text that names no branch exactly, and with no typed text Clean up for the
// `merged` count (see mergedCount) above 0. The actions step takes
// actionRows' input as `list`, the cleanup step cleanupRows', and the loss
// step lossText's words.
export function choices(step, list, query, target, merged = 0) {
  if (step === "repos") {
    if (query === "~" || query?.startsWith("~/") || query?.startsWith("/")) return [{ folder: query }];
    const rows = filter(list ?? [], query).map((repo) => ({ repo }));
    rows.push({ action: "empty" });
    return rows;
  }
  if (step === "checkouts" && list) {
    const rows = [
      ...filter(list.local, query).map((checkout) => ({ checkout })),
      ...filter(list.branches ?? [], query).map((branch) => ({ branch })),
      ...filter(list.remote, query).map((remote) => ({ remote })),
      { action: "branch" },
    ];
    const name = query?.trim();
    if (name && !namesBranch(list, name)) rows.push({ action: "create", name });
    if (!name && merged > 0) rows.push({ action: "cleanup", count: merged });
    return rows;
  }
  if (step === "actions") return actionRows(list);
  if (step === "cleanup") return cleanupRows(list);
  if (step === "loss") return [{ act: "back", label: "Back, keep everything" }, { act: "loss", label: list.label }];
  if (step === "profiles" || step === "continue") {
    const rows = (list?.rows ?? []).map((profile) => ({ profile }));
    if (step === "profiles" && !target.branch) {
      rows.push(...(target.sessions ?? []).map((session) => ({ session })), { action: "terminal" }, { action: "saved" });
    }
    return rows;
  }
  return [];
}

// The cursor's first row of `rows`: Create when it is all the filter left;
// among worktree actions, the safest removal that can run, which keeps the
// branch unless it is merged; else the first.
export function startAt(rows) {
  const create = rows.findIndex((r) => r.action === "create");
  if (create >= 0 && rows.every((r) => r.action)) return create;
  const runs = (r) => r.act === "remove" && !r.off;
  const merged = rows.findIndex((r) => runs(r) && r.deleteBranch && !r.unmerged);
  return Math.max(0, merged >= 0 ? merged : rows.findIndex((r) => runs(r) && !r.deleteBranch));
}

const SECTIONS = { checkout: "Worktrees", branch: "Local branches", remote: "Remote branches" };

// The lines of the branch list: a header before each section that has rows,
// and each row as { at }, its index in `rows`. Actions are not in the list.
export function listLines(rows) {
  const out = [];
  let section = null;
  rows.forEach((row, at) => {
    const kind = Object.keys(SECTIONS).find((k) => row[k]);
    if (!kind) return;
    if (kind !== section) out.push({ header: SECTIONS[kind] });
    section = kind;
    out.push({ at });
  });
  return out;
}

// The chord that opens the cursor's worktree actions, and its footer label.
export const ACTIONS_KEY = { keystroke: "cmd-k", label: "⌘K" };

// The chord that runs the cleanup from any of its rows, and its footer label.
export const RUN_KEY = { keystroke: "cmd-enter", label: "⌘↵" };

const STEP_KEYS = {
  repos: ["↵ open", "⌃S pin"], checkouts: ["↵ open", `${ACTIONS_KEY.label} actions`], actions: ["↵ run"], loss: ["↵ choose"],
  cleanup: ["space toggle", `${RUN_KEY.label} run`],
};

// The key hints of a step's footer. Esc goes `back` to a step before, else
// closes the popup.
export const keyHints = (step, back) => [...(STEP_KEYS[step] ?? ["↵ open"]), back ? "esc back" : "esc close"];

// What each step lists, for its loading and failure lines.
const OBJECTS = { repos: "repos", checkouts: "branches", profiles: "profiles", continue: "profiles", actions: "git state", cleanup: "merged branches" };

export const loadingText = (step) => `Loading ${OBJECTS[step]}…`;

export const failedText = (step, reason) => `Couldn't load ${OBJECTS[step]}: ${reason}`;

const TYPES = ["feat", "fix", "refactor", "perf", "docs", "test", "build", "ci", "chore", "exp"];

// Null for a branch name that follows ~/.local/src/AGENTS.md, else why not:
// <type>/<slug> with one "/", a known type, and a slug of 2 to 5 lowercase
// kebab-case words in at most 40 characters. A ticket key first, as in
// fix/eng-142-token-refresh, counts as words.
export function branchError(name) {
  const parts = (name ?? "").split("/");
  if (parts.length !== 2) return "Use <type>/<slug> with one /";
  const [type, slug] = parts;
  if (!TYPES.includes(type)) return `Type is one of ${TYPES.join(", ")}`;
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return "Slug is lowercase kebab-case";
  const words = slug.split("-").length;
  if (words < 2 || words > 5) return "Slug has 2 to 5 words";
  if (slug.length > 40) return "Slug has at most 40 characters";
  return null;
}

// Worktrunk maps feat/login and feat-login to the same checkout folder.
export const worktreeFolder = (repoDir, branch) => `${repoDir}/${branch.replaceAll("/", "-")}`;

// wt asks for hook approval in the primary clone, then -x runs zsh in the new
// worktree. wt expands templates in each argument after --. Keep the profile
// id in the environment until zsh can pass it to workbench as data.
export function newWorktreeArgs({ branch, base, existing }, id) {
  const args = existing ? [branch] : ["-c", branch];
  if (base && !existing) args.push("--base", base);
  return [
    "env", `HERDR_CS_PROFILE=${id}`, "wt", "switch", ...args,
    "--no-cd", "-x", "zsh", "--", "-c",
    'set -- "$HERDR_CS_PROFILE"; unset HERDR_CS_PROFILE; "$HOME/.local/bin/workbench" --here --start "$1"; exec zsh -i',
  ];
}

// The row that Enter picks: the cursor's, `at` of `count`, or null for none.
// None while the step's list is `loading`, so Enter never takes a row that is
// there before the list (Empty space, Terminal) for one still to come;
// none either when the repo filter has text that matches no repo
// (`unmatched`), unless the arrows `moved` the cursor onto the row left;
// and none for a `held` Enter at the `step` that runs, confirms or checks an
// action.
export function enterAt({ at, count, loading = false, unmatched = false, moved = false, held = false, step = null }) {
  if (loading || at < 0 || at >= count) return null;
  if (held && (step === "actions" || step === "loss" || step === "cleanup")) return null;
  if (unmatched && !moved) return null;
  return at;
}

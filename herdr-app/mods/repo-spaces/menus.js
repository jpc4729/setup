// Row layout, menu choices, Git action availability and confirmation text.
import { stashBranch } from "./git-state.js";

/** @import { Config, Facts, Git, Operation } from "./git-state.js" */
/** @import { LiveAgent, Place } from "./model.js" */
/** @typedef {Record<string, import("gpui-kit").Color>} Palette */
/** @typedef {Parameters<typeof import("herdr").notify>[0]} Toast */
/** @typedef {{enabled: boolean, busy: boolean, tip: string, hint: string, checked?: boolean}} Action */
/** @typedef {Record<string, Action>} Actions */
/** @typedef {[key: string, label: string, icon: string]} MenuOption */
/** @typedef {[...MenuOption, Action]} MenuItem */
/** @typedef {MenuItem | string | null} MenuLine */
/** @typedef {"repo" | "pinned" | "checkout" | "folder" | "remote" | "space" | "session" | "kid" | "saved"} RowKind */

// sheet-side owns search in full screen and on other platforms.
// null omits the control. An empty hint leaves room for its label.
/** @param {ReturnType<typeof import("herdr").window>} win @param {number} width @param {string} key */
export function paletteHint(win, width, key) {
  if (win?.platform !== "macos" || win.fullscreen || width < 160) return null;
  if (!key || width < 210) return "";
  if (/(^|-)[A-Z]$/.test(key) && !key.includes("shift-")) key = key.slice(0, -1) + "shift-" + key.slice(-1);
  return key.replace(/cmd-|secondary-/g, "⌘").replace(/shift-/g, "⇧").replace(/alt-/g, "⌥").replace(/ctrl-/g, "⌃").toUpperCase();
}

// The same symbols as the herdr TUI: they differ by shape, not only by color.
/** @type {Record<string, string>} */
const ICON = { blocked: "×", working: "◐", done: "✓", idle: "○" };
/** @param {string} s */
export const icon = (s) => ICON[s] ?? "·";

// The count chip's parts, outgoing then incoming, such as ["↑1", "↓3"]; none
// for no upstream, a deleted one, a detached HEAD or a folder that is not a repo.
/** @param {Git} git */
export function countParts(git) {
  if (!git?.upstream || git.gone) return [];
  return [...(git.ahead ? [`↑${git.ahead}`] : []), ...(git.behind ? [`↓${git.behind}`] : [])];
}

// Below RAIL_BELOW the sidebar is the rail, as the vitals line is. Below
// INLINE_FROM a row shows no inline actions on hover: its "…" and a
// right-click reach the same items, and the label keeps the width.
const RAIL_BELOW = 200;
const INLINE_FROM = 300;

// The sidebar's look at `width` px: `rail`, numbered spaces, and `inline`,
// whether a hovered row shows its inline actions.
/** @param {number} width */
export const sidebarLayout = (width) => ({ rail: width < RAIL_BELOW, inline: width >= INLINE_FROM });

// A row's lanes, left to right: indent, disclosure, icon, label,
// secondary, Git, inline actions, summary, dot and "…". The inline actions of each row
// kind, at most 2. A place without a folder ("space") has nothing to start.
/** @type {Record<RowKind, string[]>} */
const INLINE = {
  repo: ["worktree", "new"], pinned: ["worktree", "new"], checkout: ["terminal", "new"], folder: ["terminal", "new"],
  remote: ["new"], space: [], session: [], kid: [], saved: [],
};
// These always show "…"; a session, sub-agent or saved session shows it on hover.
const CONTAINERS = new Set(["repo", "pinned", "checkout", "folder", "remote"]);
// The status lane's parts in order: the ▲ alert, the ↑n ↓m counts, the
// edits pencil and a session's sub-agent chip.
const STATUS = ["alert", "counts", "changes", "herd"];

// What a row of `kind` shows: `status`, the parts of its status lane among
// `parts` (the ones it has), in order; `actions`, its inline actions; and
// `more`, whether it shows "…". At rest a row shows its status. On hover,
// when the sidebar is `inline`, its inline actions replace the Git counts
// and pencil. "…" also shows while the row has the keyboard
// (`focused`), as on hover, and while its menu is open, as the menu draws from it.
/** @param {RowKind} kind @param {{inline?: boolean, hovered?: boolean, focused?: boolean, menuOpen?: boolean, parts?: string[]}} options */
export function rowLanes(kind, { inline = false, hovered = false, focused = false, menuOpen = false, parts = [] }) {
  const actions = hovered && inline ? INLINE[kind] : [];
  const has = new Set(parts);
  return {
    status: STATUS.filter((part) => has.has(part) && (!actions.length || (part !== "counts" && part !== "changes"))),
    actions,
    more: CONTAINERS.has(kind) || ((hovered || focused || menuOpen) && kind !== "space"),
  };
}

// The kind of the place row `x` with `git`, its gitState (null for no repo,
// undefined before the read).
/** @param {Place} x @param {Git} git */
export function placeKind(x, git) {
  if (!x.path) return "space";
  if (x.machine) return "remote";
  return git ? "checkout" : "folder";
}

// The checkout whose Stash and Pop facts the menu of the place row `x` with
// `git` (as placeKind takes it) loads: a checkout not read yet loads them
// too, for when its read lands; a folder outside git loads none.
/** @param {Place} x @param {Git} git */
export const factsPath = (x, git) => (git === null ? null : x.path);

// Compact row menus have no Git caption or status hints.
export const MENU_WIDTH = 260;

// The header's rightmost button centers on the rows' "…" column, which every
// container row shows: the list's and a row's 8 px padding and half of the
// 20 px "…" put that center 26 px from the right edge, so the 26 px header
// button has 13 px after it.
export const HEADER_RIGHT = 13;

/** @param {string} name */
export const chromeIcon = (name) => `mods/workspace-chrome/${name}.svg`;
/** @param {string} name */
export const spacesIcon = (name) => `mods/repo-spaces/icons/${name}.svg`;
export const HISTORY_ICON = spacesIcon("history");

// The menus of the rows, by kind: [id, label, icon] each, null for a
// separator. The sidebar adds each item's action.
/** @param {{pinned: boolean}} options @returns {MenuOption[]} */
export const repoMenu = ({ pinned }) => [
  ["new", "New session in a checkout…", chromeIcon("plus")],
  ["worktree", "New worktree…", spacesIcon("git-branch-plus")],
  ["cleanup", "Clean up merged…", spacesIcon("trash-2")],
  null,
  ["fetch", "Fetch all remotes", spacesIcon("refresh-cw")],
  null,
  ["copy-path", "Copy repo path", spacesIcon("copy")],
  null,
  ["pin", pinned ? "Unpin repo" : "Pin repo", chromeIcon(pinned ? "pin-off" : "pin")],
  null,
  ["settings", "Open git settings…", chromeIcon("settings")],
];

/** @param {{machine: string}} options @returns {MenuOption[]} */
export const remoteMenu = ({ machine }) => [
  ["new", "New or saved session…", chromeIcon("plus")],
  ["terminal", `Terminal on ${machine}`, chromeIcon("terminal")],
  null,
  ["copy-path", "Copy path", spacesIcon("copy")],
];

/** @param {string} key @param {string} label @param {string} icon @returns {MenuOption} */
const option = (key, label, icon) => [key, label, icon];

// `kids`, how many sub-agents the session has; `herdOpen`, whether they show.
/** @param {{kids: number, herdOpen: boolean}} options @returns {MenuOption[]} */
export const sessionMenu = ({ kids, herdOpen }) => [
  ["show", "Show", chromeIcon("square")],
  ["rename", "Rename space…", chromeIcon("square-pen")],
  ...(kids ? [option("herd", herdOpen ? "Hide sub-agents" : "Show sub-agents", chromeIcon("layers"))] : []),
  null,
  ["close", "Close space", chromeIcon("x")],
];

// A `kept` sub-agent has a pane, which "Send back" removes, as in the shipped menu mod.
/** @param {{kept: boolean}} options @returns {MenuOption[]} */
export const kidMenu = ({ kept }) => [
  ["show", "Show", chromeIcon("square")],
  ["peek", "Peek", spacesIcon("eye")],
  ...(kept ? [option("park", "Send back to parent", spacesIcon("undo-2"))] : []),
];

// Only Claude sessions continue in another profile.
/** @param {{claude: boolean}} options @returns {MenuOption[]} */
export const savedMenu = ({ claude }) => [
  ["resume", "Resume in a new space", HISTORY_ICON],
  ...(claude ? [option("continue", "Continue in another profile…", spacesIcon("users"))] : []),
  null,
  ["copy-id", "Copy session ID", spacesIcon("copy")],
];

// The git actions' labels, one per action: the checkout menu shows them, the
// palette's "Git: …" entries in mod.json use the same words after their area,
// and a warning names the action by them.
/** @type {Record<string, string>} */
const GIT_LABEL = { fetch: "Fetch all remotes", pull: "Pull", push: "Push", sync: "Sync", stash: "Stash changes", pop: "Pop stash" };

// Whether the checkout with `git` (gitState with `gitDir` and `common`) is a
// linked worktree: the primary one's git folder is its repo's.
/** @param {Git} git */
export const linkedWorktree = (git) => Boolean(git?.gitDir && git.common && git.gitDir !== git.common);

// A checkout's or folder's menu: what starts there, then with `git` (its
// gitState with `conflict`) the git items, then the clipboard, then the git
// output and settings, and on a linked worktree Remove worktree… last. A
// folder outside git has only the start and clipboard groups.
/** @param {Git} git @param {{number: number}} [pr] @returns {MenuOption[]} */
export function checkoutMenu(git, pr) {
  /** @type {MenuOption[]} */
  const start = [
    ["new", "New session…", chromeIcon("plus")],
    ["terminal", "Terminal here", chromeIcon("terminal")],
    ["saved", "Saved sessions", HISTORY_ICON],
  ];
  /** @type {MenuOption[]} */
  const clipboard = [
    ["copy-path", "Copy path", spacesIcon("copy")],
    ["copy-name", "Copy name", spacesIcon("copy")],
  ];
  if (!git) return [...start, null, ...clipboard];
  return [
    ...start,
    null,
    ["finish", "Commit changes…", chromeIcon("git-branch")],
    ["code", "Open in VS Code", chromeIcon("folder")],
    ...(pr ? [option("pr", "View PR on GitHub", chromeIcon("git-compare"))] : []),
    ["fetch", GIT_LABEL.fetch, spacesIcon("refresh-cw")],
    ["pull", GIT_LABEL.pull, spacesIcon("circle-arrow-down")],
    ["push", GIT_LABEL.push, spacesIcon("circle-arrow-up")],
    ["sync", GIT_LABEL.sync, spacesIcon("arrow-down-up")],
    null,
    ["stash", GIT_LABEL.stash, chromeIcon("archive")],
    ["pop", GIT_LABEL.pop, spacesIcon("archive-restore")],
    ...(git.conflict ? [option("abort", `Abort ${git.conflict.op}`, spacesIcon("undo-2"))] : []),
    null,
    ...clipboard,
    null,
    ["output", "Show git output", chromeIcon("file-text")],
    ["settings", "Open git settings…", chromeIcon("settings")],
    ...(linkedWorktree(git) ? [null, option("remove", "Remove worktree…", spacesIcon("trash-2"))] : []),
  ];
}

// A menu item's action when it is always on.
const ALWAYS = { enabled: true, busy: false, tip: "", hint: "" };
/** @param {MenuOption[]} items @returns {MenuItem[]} */
export const withActions = (items) => items.map(/** @returns {MenuItem} */ (item) => item && [...item, ALWAYS]);

// checkoutMenu's items with their actions: a git item takes `acts`, its
// gitActions, so one that is off keeps its reason; Saved sessions shows ✓
// while `savedShown`; the others are always on.
/** @param {Git} git @param {Actions} acts @param {boolean} savedShown @param {{number: number}} [pr] @returns {MenuItem[]} */
export function checkoutItems(git, acts, savedShown, pr) {
  /** @type {Actions} */
  const actions = {
    ...acts,
    saved: { ...ALWAYS, hint: savedShown ? "✓" : "", checked: savedShown },
    pr: pr && { ...ALWAYS, hint: `#${pr.number}` },
  };
  return checkoutMenu(git, pr).map(/** @returns {MenuItem} */ (item) => item && [...item, actions[item[0]] ?? ALWAYS]);
}

// An open menu's rows from its `items` ([id, label, icon, action] each, null
// for a separator, a string for a group's header): null for a separator, {
// header } for a header, else { key, label, icon, action, said, stop }. ↑
// and ↓ move through every item, also one that is off, at its `stop`;
// `said`, what a screen reader announces, adds ", on" to a checked item and
// the reason, the action's `hint`, to one that is off, which also shows that
// reason at its right.
/** @param {MenuLine[]} items */
export function menuRows(items) {
  let stop = 0;
  return items.map((item) => {
    if (!item) return null;
    if (typeof item === "string") return { header: item };
    const [key, label, icon, action] = item;
    const said = action.checked ? `${label}, on` : !action.enabled || key === "pr" ? `${label}, ${action.hint}` : label;
    return { key, label, icon, action, said, stop: stop++ };
  });
}

// Show the warning beside the counts and the pencil for tracked changes.
/** @param {Git} git @param {boolean} alert */
export const checkoutParts = (git, alert) =>
  [...(alert ? ["alert"] : []), ...(countParts(git).length ? ["counts"] : []), ...(git.dirty ? ["changes"] : [])];

/** @param {unknown} error */
export function errorText(error) {
  const message = error && typeof error === "object" && "message" in error ? error.message : null;
  return String(message ?? error);
}

/** @param {string} s */
export const capital = (s) => s[0].toUpperCase() + s.slice(1);

// Herdr draws a warning toast with the gray working dot: this icon marks it.
const WARNING_ICON = spacesIcon("toast-warning");

// The toast `n`, as notify takes it, with the warning icon when it is a warning.
/** @param {Toast} n */
export const withWarningIcon = (n) => (n.level === "warning" ? { ...n, icon: WARNING_ICON } : n);

// The toast after a copy of `what`, such as "path", gave `text`.
/** @param {string} what @param {string} text @returns {Toast} */
export const copiedToast = (what, text) => ({ title: `Copied ${what}`, body: text, level: "success" });

/** @param {number} n */
const commits = (n) => `${n} ${n === 1 ? "commit" : "commits"}`;

// The count chip's tooltip, such as "1 commit to push to origin/main, 3
// commits to pull, as of the last fetch".
/** @param {Git} git */
export function countTip(git) {
  const push = git.ahead ? [`${commits(git.ahead)} to push to ${git.upstream}`] : [];
  const pull = git.behind ? [`${commits(git.behind)} to pull${git.ahead ? "" : ` from ${git.upstream}`}`] : [];
  return `${[...push, ...pull].join(", ")}, as of the last fetch`;
}

// The tooltip of the place row `x`: its folder, else its label. A `local`
// one, on this computer, also names its branch when that differs from its
// label and says that a held press copies its path.

/** @param {Place} x @param {boolean} local @param {{number: number}} [pr] */
export function placeTip(x, local, pr) {
  const where = x.path ?? x.label;
  if (!local) return x.machine ? [`${x.machine} · ${x.label}`, x.path].filter(Boolean).join("\n") : where;
  return [...(x.branch && x.branch !== x.label ? [x.branch] : []), where, ...(pr ? [`PR #${pr.number}`] : []), "Hold to copy path"].join("\n");
}

// What a screen reader announces for a local checkout or folder row: its
// label, its branch when that differs and its git summary, such as "main, 1
// to push, 3 to pull, uncommitted changes". Enter folds it, as a click does.

/** @param {string} label @param {string} branch @param {Git} git @param {{number: number}} [pr] */
export function placeLabel(label, branch, git, pr) {
  const parts = [label];
  if (branch && branch !== label) parts.push(branch);
  if (git?.detached) parts.push("detached HEAD");
  else if (git && !git.upstream) parts.push("no upstream branch");
  else if (git?.gone) parts.push("upstream branch deleted");
  else if (git) {
    if (git.ahead) parts.push(`${git.ahead} to push`);
    if (git.behind) parts.push(`${git.behind} to pull`);
  }
  if (pr) parts.push(`PR #${pr.number}`);
  if (git?.dirty) parts.push("uncommitted changes");
  return parts.join(", ");
}

/** @type {Record<string, string>} */
const VERBS = { finish: "commit", fetch: "fetch", pull: "pull", push: "push", sync: "sync", stash: "stash", pop: "pop", remove: "worktree removal", "delete-remote": "remote branch deletion" };
/** @type {Record<string, string>} */
const ING = { finish: "Committing", fetch: "Fetching", pull: "Pulling", push: "Pushing", sync: "Syncing", stash: "Stashing", pop: "Popping the stash", "abort-merge": "Aborting the merge", "abort-rebase": "Aborting the rebase" };

// Why the checkout `git` (with `conflict`) cannot pull or push: its pull
// tooltip and a short hint, or null when it can.
/** @param {Git} git */
function upstreamProblem(git) {
  if (git.conflict) return { tip: `Pull stopped with conflicts in ${git.conflict.files} ${git.conflict.files === 1 ? "file" : "files"}`, hint: "conflicts" };
  if (git.detached) return { tip: "Detached HEAD: not on a branch", hint: "detached HEAD" };
  if (!git.upstream) return { tip: `${git.branch} has no upstream branch`, hint: "no upstream" };
  if (git.gone) return { tip: `${git.upstream} was deleted upstream`, hint: "upstream deleted" };
  return null;
}

// What each git action of a checkout can do now. `s` holds `git`, its
// gitState with `conflict` ({ op, files } or null); `config`, its repo's
// repoConfig; `net`, its repo's network operation { op, path } or null;
// `busy`, the local operation running in the checkout or null; `stashing`, its
// repo's running stash or pop { op, path } or null, as refs/stash is shared by
// the repo's checkouts; `path`, the checkout; `repo`, its repo's name;
// `facts`, { dirty, stash } or null before they load; and `fetchedAgo`, when
// its repo last fetched, or null. Each action is { enabled, busy, tip, hint }:
// `busy` while it runs, `tip` its tooltip and screen reader label, `hint` the
// menu's right-hand text.
/** @param {{git: Git, config: Config, net: Operation, busy: string, stashing?: Operation, path: string, repo: string, facts: Facts, fetchedAgo: string}} state @returns {Actions} */
export function gitActions({ git, config, net, busy, stashing = null, path, repo, facts, fetchedAgo }) {
  const problem = upstreamProblem(git);
  const up = git.upstream;
  const mine = net && (net.gitDir ? net.gitDir === git.gitDir : net.path === path);
  const waiting = net ? `Waiting for ${VERBS[net.op] ?? net.op}` : busy ? `${ING[busy]}…` : null;
  /** @param {string} tip @param {string} hint */
  const off = (tip, hint = tip) => ({ enabled: false, busy: false, tip, hint });
  /** @param {string} tip @param {string} hint */
  const on = (tip, hint = "") => ({ enabled: true, busy: false, tip, hint });
  /** @param {string} op */
  const running = (op) => ({ enabled: false, busy: true, tip: `${ING[op]}${op === "fetch" ? ` ${repo}` : up ? ` ${op === "push" ? "to" : "from"} ${up}` : ""}`, hint: "running" });

  let pull;
  if (mine && (net.op === "pull" || net.op === "sync")) pull = running(net.op);
  else if (problem) pull = off(problem.tip, problem.hint);
  else if (waiting) pull = off(waiting, "busy");
  else if (git.behind && git.ahead && config.ffOnly) {
    const n = git.ahead === 1 ? "1 local commit isn't" : `${git.ahead} local commits aren't`;
    pull = off(`Can't fast-forward: ${n} on ${up}. Change the pull strategy in the Git dialog.`, "can't fast-forward");
  } else if (git.behind) pull = on(`Pull ${commits(git.behind)} from ${up}`, `↓${git.behind}`);
  else if (git.ahead) pull = on(`Nothing to pull as of last fetch · ${git.ahead} to push`);
  else pull = on(`Up to date with ${up} as of last fetch${fetchedAgo ? `, ${fetchedAgo}` : ""}`);

  const noTarget = off("The upstream is not a remote branch.", "no remote branch");
  let push;
  if (mine && net.op === "push") push = running("push");
  else if (problem) push = off(problem.tip, problem.hint);
  else if (waiting) push = off(waiting, "busy");
  else if (!git.pushTarget) push = noTarget;
  else if (!git.ahead) push = off("Nothing to push", "nothing to push");
  else if (git.behind) push = off(`Pull first: ${up} has ${commits(git.behind)} this branch lacks`, "pull first");
  else push = on(`Push ${commits(git.ahead)} to ${up}`, `↑${git.ahead}`);

  let fetch;
  if (net?.op === "fetch") fetch = running("fetch");
  else if (git.conflict) fetch = off(problem.tip, problem.hint);
  else if (net) fetch = off(waiting, "busy");
  else fetch = on(`Fetch ${repo}`);

  const sync = pull.busy && net.op === "sync" ? pull
    : pull.enabled && !git.pushTarget ? noTarget
    : pull.enabled ? on(`Pull from ${up}, then push if the pull works`, [git.ahead && `↑${git.ahead}`, git.behind && `↓${git.behind}`].filter(Boolean).join(" "))
    : off(pull.tip, pull.hint);

  /** @param {string} op */
  const local = (op) => (busy === op ? { ...running(op), tip: `${ING[op]}…` } : null);
  const sibling = stashing && stashing.path !== path ? `${ING[stashing.op]} in another checkout of ${repo}…` : null;
  let stash = local("stash");
  if (!stash) {
    if (git.conflict) stash = off(problem.tip, problem.hint);
    else if (mine || busy) stash = off(waiting, "busy");
    else if (sibling) stash = off(sibling, "busy");
    else if (!facts) stash = off("Checking for changes…", "checking");
    else if (!facts.dirty) stash = off("No changes to stash", "clean");
    else stash = on("Stash the changes to tracked files");
  }
  let pop = local("pop");
  if (!pop) {
    const from = stashBranch(facts?.stash);
    if (git.conflict) pop = off(problem.tip, problem.hint);
    else if (mine || busy) pop = off(waiting, "busy");
    else if (sibling) pop = off(sibling, "busy");
    else if (!facts) pop = off("Checking the stash…", "checking");
    else if (!facts.stash) pop = off("No stash", "no stash");
    else if (git.detached || from !== git.branch) pop = off(`The newest stash is from ${from ?? "another checkout"}`, `newest stash is from ${from ?? "elsewhere"}`);
    else pop = on(`Pop the newest stash: ${facts.stash}`);
  }
  const abortOp = git.conflict ? `abort-${git.conflict.op}` : null;
  const abort = !abortOp ? null : local(abortOp) ?? (mine || busy ? off(waiting, "busy") : on(`Abort the ${git.conflict.op} and go back to before the pull`));
  const finish = busy === "finish" ? { ...running("finish"), tip: net?.progress ?? "Committing…" }
    : net || busy || stashing ? off(waiting ?? sibling ?? "Waiting for Git", "busy")
    : git.conflict || git.detached ? off(problem.tip, problem.hint)
    : on("Review changes to commit");
  return { finish, pull, push, fetch, sync, stash, pop, abort };
}

// The menu's header line, such as "main → origin/main · ↑1 ↓3 · fetched 12 min ago".
/** @param {Git} git @param {string} fetchedAgo */
export function menuHeader(git, fetchedAgo) {
  if (git.detached) return "Detached HEAD";
  const parts = [git.upstream && !git.gone ? `${git.branch} → ${git.upstream}` : `${git.branch} · ${git.upstream ? "upstream deleted" : "no upstream"}`];
  const chip = countParts(git).join(" ");
  if (chip) parts.push(chip);
  if (fetchedAgo) parts.push(`fetched ${fetchedAgo}`);
  return parts.join(" · ");
}

// One line per agent of liveAgents, such as "◐ Fix".
/** @param {LiveAgent[]} agents */
export const agentLines = (agents) => agents.map((a) => `${icon(a.status)} ${a.title}`);

// The primary button of the confirm before each op.
/** @type {Record<string, string>} */
const CONFIRM_VERB = { pull: "Pull anyway", sync: "Sync anyway", stash: "Stash anyway", pop: "Pop stash anyway", "abort-merge": "Abort merge", "abort-rebase": "Abort rebase" };

// The repo-confirm dialog's props, but its command, before `op` (pull, sync,
// stash, pop, abort-merge or abort-rebase) in the checkout `label` at
// `shownPath` while `agents` (liveAgents', maybe none) work there: the title
// asks, the detail says what runs in one sentence, a line names each agent,
// and the verb names the primary button, in the blocked color for an abort,
// which drops the conflict fixes. `git` is its gitState and `config` its
// repo's repoConfig.
/** @param {string} op @param {{label: string, shownPath: string, git: Git, config: Config, agents: LiveAgent[]}} context */
export function confirmText(op, { label, shownPath, git, config, agents }) {
  const n = agents.length === 1 ? "1 agent works" : `${agents.length} agents work`;
  const stopped = op.startsWith("abort-") ? op.slice("abort-".length) : null;
  /** @type {Record<string, string>} */
  const titles = {
    pull: `Pull into ${label}`,
    sync: `Sync ${label}`,
    stash: `Stash the changes in ${label}`,
    pop: `Pop the stash into ${label}`,
  };
  const what = stopped ? `Abort the ${stopped} in ${label}` : titles[op];
  const incoming = git.behind ? commits(git.behind) : "new commits";
  /** @type {Record<string, string>} */
  const details = {
    pull: `${config.rebase ? "Rebases onto" : "Merges"} ${incoming} from ${git.upstream} into ${shownPath}.`,
    sync: `${config.rebase ? "Rebases onto" : "Merges"} ${incoming} from ${git.upstream} into ${shownPath}, then pushes.`,
    stash: `Takes the changes to tracked files out of ${shownPath}.`,
    pop: `Puts the newest stash back into ${shownPath}.`,
  };
  const does = stopped ? `Puts ${shownPath} back as it was before the ${stopped} and drops the conflict fixes made so far.` : details[op];
  return {
    title: agents.length ? `${what} while ${n} there?` : `${what}?`,
    detail: does,
    lines: agentLines(agents),
    verb: CONFIRM_VERB[op],
    destructive: Boolean(stopped),
  };
}

// A warning's title when the git action `name` can't run in the checkout
// `label`, such as "Can't pop stash in main: no stash", with `reason`, a short
// one, when there is one. An abort names what stopped, `stopped`.
/** @param {string} name @param {string} label @param {string} reason @param {string} stopped */
export function cantTitle(name, label, reason = "", stopped = null) {
  const verb = name === "abort" ? ["abort", stopped].filter(Boolean).join(" ") : GIT_LABEL[name]?.toLowerCase() ?? name;
  return `Can't ${verb} in ${label}${reason ? `: ${reason}` : ""}`;
}

// The warning when the action `name` is off in `label`, by its gitActions'
// `tip` and `hint`: the hint ends the title, and the tip is the body unless it
// only repeats the hint.
/** @param {string} name @param {string} label @param {Action} reason @param {string} [stopped] */
export const offWarning = (name, label, { tip, hint }, stopped = null) =>
  ({ title: cantTitle(name, label, hint, stopped), body: tip.toLowerCase() === hint.toLowerCase() ? undefined : tip });

// The toast after `op` worked in `label`, or null for none: `pulled` and
// `pushed` count the commits that came in and went out.
/** @param {string} op @param {string} label @param {{pulled?: number, pushed?: number}} [counts] */
export function doneToast(op, label, { pulled = 0, pushed = 0 } = {}) {
  if (op === "fetch") return `Fetched ${label}`;
  const into = pulled ? `Pulled ${commits(pulled)} into ${label}` : `${label} was already up to date`;
  if (op === "pull") return into;
  if (op === "push") return `Pushed ${commits(pushed)} from ${label}`;
  if (op === "sync") return pushed ? `Synced ${label}: ${pulled ? `pulled ${commits(pulled)}, ` : ""}pushed ${commits(pushed)}` : into;
  return null;
}

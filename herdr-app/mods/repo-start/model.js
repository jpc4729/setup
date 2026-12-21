// The data of the repo-start popup, with no UI and no herdr import, so that
// node can test it. The popup goes from repos to the checkouts of one repo to
// the workbench profiles, or takes a folder path straight to profiles, or opens at the other
// Claude profiles to continue a saved session in. Git and workbench give the lists.

import { lines } from "./branches.js";
import { actionRows, cleanupRows } from "./actions.js";

/** @import { Branches, BranchRow, WorktreeChoice } from "./branches.js" */
/** @import { Agent, Session, ActionFacts, CleanupFacts, ActionInput, CleanupInput, ActionRow, PendingLoss } from "./actions.js" */
/** @typedef {Awaited<ReturnType<typeof import("herdr").knownAgents>>[number]} KnownAgent */
/**
 * @typedef {{
 *   step?: Step, repo?: string, path?: string, folder?: string, label?: string, worktree?: string, branch?: string,
 *   open?: string[], sessions?: Session[], busy?: Agent[], engine?: string, profileTsv?: string, agents?: KnownAgent[],
 *   session?: {target: string, title: string, profile: string}
 * }} StartProps
 */
/** @typedef {{label: string, tool: string, fiveHour: number | null, week: number | null, resets: string | null}} Usage */
/** @typedef {Usage & {id: string, pools: Usage[]}} Profile */
/** @typedef {ReturnType<typeof profiles>} Profiles */
/** @typedef {ReturnType<typeof repos>[number]} Repo */
/** @typedef {Omit<CleanupFacts, "changed"> & {local: Branches["local"]}} CleanupPreview */
/** @typedef {{repos: Repo[], checkouts: Branches, profiles: Profiles, continue: Profiles, actions: ActionFacts, cleanup: CleanupPreview}} Lists */
/** @typedef {keyof Lists | "branch" | "loss"} Step */
/** @typedef {WorktreeChoice & {primary: string, folder?: never}} BranchTarget */
/** @typedef {{folder: string, label: string, sessions: Session[]} | BranchTarget} Target */
/**
 * @typedef {BranchRow & ActionRow & {
 *   repo?: Repo, folder?: string, profile?: Profile, name?: string, count?: number,
 *   action?: "empty" | "branch" | "create" | "cleanup" | "terminal" | "saved"
 * }} Row
 */
/** @typedef {{header?: string, at?: number, warning?: boolean}} ListLine */
/**
 * @typedef {["repos", Repo[], string?] | ["checkouts", Branches, string?, Target?, number?] |
 *   ["actions", ActionInput] | ["cleanup", CleanupInput] | ["loss", PendingLoss["text"]] |
 *   ["profiles" | "continue", Profiles, string, Target] | ["branch"]} ChoiceArgs
 */

// The step the popup opens at, from its props: with a `folder`, its profiles,
// or the Claude profiles to continue a session in for `step: "continue"`;
// the actions of a worktree or branch for `step: "actions"`, or the merged
// worktrees and branches for `step: "cleanup"`, with the repo's primary
// checkout as `path` (`repo` is null outside ~/.local/src); else the
// repos with no `repo`, the branch name of a new worktree for `step:
// "branch"`, else the checkouts.
/** @param {StartProps} p @returns {Step} */
export function firstStep(p) {
  if (p?.folder) return p.step === "continue" ? "continue" : "profiles";
  if ((p?.step === "actions" || p?.step === "cleanup") && p.path) return p.step;
  if (!p?.repo) return "repos";
  return p.step === "branch" ? "branch" : "checkouts";
}

// Whether the branch list's row `r` has worktree actions: a linked worktree
// or a local branch with none. The primary checkout and remote branches have none.
/** @param {Row} r */
export const hasActions = (r) => Boolean((r?.checkout && !r.checkout.primary) || r?.branch);

/** @param {Target} target @returns {target is BranchTarget} */
export const targetsBranch = (target) => "branch" in target && Boolean(target.branch);

// The index of the line at height `y` of a list whose lines have `sizes`, or -1.
/** @param {number[]} sizes @param {number} y */
export function lineAt(sizes, y) {
  if (y < 0) return -1;
  let top = 0;
  for (let i = 0; i < sizes.length; i++) {
    top += sizes[i];
    if (y < top) return i;
  }
  return -1;
}

// A usage percent, null when the column is empty or not a number.
/** @param {string} s */
const percent = (s) => (s && Number.isFinite(parseFloat(s)) ? parseFloat(s) : null);

// The profiles of `workbench --list profiles`, whose columns are id, label, tool, the
// 5-hour and weekly percents used, the reset time, and picked ("1" for the one
// workbench would preselect). A row with no id is a second pool of the profile above,
// as agy has Gemini and Claude/GPT: it goes in that profile's `pools`, since
// it cannot start a session of its own. Gives { rows, picked }, with `picked`
// the index of the preselected row, else 0. This is the only reader of that
// format.
/** @param {string} tsv */
export function profiles(tsv) {
  /** @type {Profile[]} */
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
/** @param {Profiles} list @param {string} current */
export function otherClaudeProfiles(list, current) {
  const preselected = list.rows[list.picked];
  const rows = list.rows.filter((r) => r.tool === "claude" && r.id !== current);
  return { rows, picked: Math.max(0, rows.indexOf(preselected)) };
}

// The Claude home of the profile `id`, as workbench names them: an absolute path as
// is, default for ~/.claude, else ~/.claude-<id>. `homeDir` is the user's home.
/** @param {string} id @param {string} homeDir */
export function claudeHome(id, homeDir) {
  if (id.startsWith("/")) return id;
  return id === "default" ? `${homeDir}/.claude` : `${homeDir}/.claude-${id}`;
}

// The repos of `workbench --list repos`, in its order: { key, label, path, pinned },
// with `key` as owner/repo and pinned "1" for a repo pinned in workbench.
/** @param {string} tsv */
export const repos = (tsv) => lines(tsv)
  .filter(([key]) => key)
  .map(([key, label = key, path = "", pinned]) => ({ key, label, path, pinned: pinned === "1" }));

// workbench returns all the pins in order. Keep discovery order for the rest.
/** @param {Repo[]} rows @param {string} pins */
export function withPins(rows, pins) {
  const order = new Map(pins.split("\n").map((key, i) => [key, i]));
  return rows.map((r) => ({ ...r, pinned: order.has(r.key) }))
    .sort((a, b) => (order.get(a.key) ?? order.size) - (order.get(b.key) ?? order.size));
}

/** @param {string} path @param {string} homeDir */
export function expandHome(path, homeDir) {
  if (path === "~" || path === "~/" || path === "~/.") return homeDir;
  return path.startsWith("~/") ? homeDir + path.slice(1) : path;
}

// True when the letters of `term` appear in `text` in order, as in fzf.
/** @param {string} term @param {string} text */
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
/** @template {{label?: string, key?: string, base?: string, branch?: string, folder?: string}} T @param {T[]} rows @param {string} query */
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
/** @param {Branches} list @param {string} name */
const namesBranch = ({ local, branches = [], remote }, name) =>
  local.some((c) => c.branch === name) || branches.some((b) => b.branch === name)
  || remote.some((r) => r.branch === name || r.base === name);

// Only rows the cursor can pick, in display order. Loading messages, section
// headers and extra usage pools never take a cursor position. The branch
// list's actions come last, pinned below it when space permits: New worktree, Create for typed
// text that names no branch exactly, and with no typed text Clean up for the
// `merged` count (see mergedCount) above 0. The actions step takes
// actionRows' input as `list`, the cleanup step cleanupRows', and the loss
// step lossText's words.
/** @param {ChoiceArgs} args @returns {Row[]} */
export function choices(...args) {
  const [step, list, query, target, merged] = args;
  if (step === "repos") {
    if (query === "~" || query?.startsWith("~/") || query?.startsWith("/")) return [{ folder: query }];
    /** @type {Row[]} */
    const rows = filter(list ?? [], query).map((repo) => ({ repo }));
    rows.push({ action: "empty" });
    return rows;
  }
  if (step === "checkouts" && list) {
    /** @type {Row[]} */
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
    /** @type {Row[]} */
    const rows = (list?.rows ?? []).map((profile) => ({ profile }));
    if (step === "profiles" && !targetsBranch(target)) {
      rows.push(...(target.sessions ?? []).map((session) => ({ session })), { action: "terminal" }, { action: "saved" });
    }
    return rows;
  }
  return [];
}

// The cursor's first row of `rows`: Create when it is all the filter left;
// among worktree actions, the safest removal that can run, which keeps the
// branch unless it is merged; else the first.
/** @param {Row[]} rows */
export function startAt(rows) {
  const create = rows.findIndex((r) => r.action === "create");
  if (create >= 0 && rows.every((r) => r.action)) return create;
  /** @param {Row} r */
  const runs = (r) => r.act === "remove" && !r.off;
  const merged = rows.findIndex((r) => runs(r) && r.deleteBranch && !r.unmerged);
  return Math.max(0, merged >= 0 ? merged : rows.findIndex((r) => runs(r) && !r.deleteBranch));
}

const SECTIONS = { checkout: "Worktrees", branch: "Local branches", remote: "Remote branches" };

// The lines of the branch list: a header before each section that has rows,
// and each row as { at }, its index in `rows`. Actions are not in the list.
/** @param {Row[]} rows */
export function listLines(rows) {
  /** @type {ListLine[]} */
  const out = [];
  /** @type {keyof typeof SECTIONS | null} */
  let section = null;
  rows.forEach((row, at) => {
    const kind = row.checkout ? "checkout" : row.branch ? "branch" : row.remote ? "remote" : null;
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

/** @type {Partial<Record<Step, string[]>>} */
const STEP_KEYS = {
  repos: ["↵ open", "⌃S pin"], checkouts: ["↵ open", `${ACTIONS_KEY.label} actions`], actions: ["↵ run"], loss: ["↵ choose"],
  cleanup: ["space toggle", `${RUN_KEY.label} run`],
};

// The key hints of a step's footer. Esc goes `back` to a step before, else
// closes the popup.
/** @param {Step} step @param {boolean} back */
export const keyHints = (step, back) => [...(STEP_KEYS[step] ?? ["↵ open"]), back ? "esc back" : "esc close"];

// What each step lists, for its loading and failure lines.
const OBJECTS = { repos: "repos", checkouts: "branches", profiles: "profiles", continue: "profiles", actions: "git state", cleanup: "merged branches" };

/** @param {keyof Lists} step */
export const loadingText = (step) => `Loading ${OBJECTS[step]}…`;

/** @param {keyof Lists} step @param {string} reason */
export const failedText = (step, reason) => `Couldn't load ${OBJECTS[step]}: ${reason}`;


// The row that Enter picks: the cursor's, `at` of `count`, or null for none.
// None while the step's list is `loading`, so Enter never takes a row that is
// there before the list (Empty space, Terminal) for one still to come;
// none either when the repo filter has text that matches no repo
// (`unmatched`), unless the arrows `moved` the cursor onto the row left;
// and none for a `held` Enter at the `step` that runs, confirms or checks an
// action.
/** @param {{at: number, count: number, loading?: boolean, unmatched?: boolean, moved?: boolean, held?: boolean, step?: Step}} input */
export function enterAt({ at, count, loading = false, unmatched = false, moved = false, held = false, step = null }) {
  if (loading || at < 0 || at >= count) return null;
  if (held && (step === "actions" || step === "loss" || step === "cleanup")) return null;
  if (unmatched && !moved) return null;
  return at;
}

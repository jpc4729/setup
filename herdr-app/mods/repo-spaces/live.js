/** @import { AgentInfo, PaneInfo, Program, SpaceInfo, Status, TerminalSelectionState } from "herdr" */
/** @typedef {TerminalSelectionState & {address: string, parent?: string, keep?: boolean, state: string, status?: string, labels?: Record<string, string>, name?: string, title?: string, template?: string, cwd?: string, machine?: string, program?: Program, foreground?: {pid?: number, argv?: string[], name?: string}, report?: {state?: string, app?: string, kind?: string}}} Terminal */
/** @typedef {{terminal: Terminal, pane: PaneInfo | null, title: string, workbench: string | null, status: Status | null, lines: string[]}} Helper */

const STATE = { blocked: "Needs you", done: "Done", working: "Working", idle: "Idle" };
/** @param {Status | null} status */
export const stateWords = (status) => STATE[status] ?? "Unreported";

/** @param {Status | null} status @param {string} [age] @param {string} [reason] */
export function stateDetail(status, age, reason) {
  const words = status === "done" ? "Done, unread" : stateWords(status);
  return [age ? `${words} for ${age}` : words, reason].filter(Boolean).join(" · ");
}

/** @param {number} since @param {number} now */
function age(since, now) {
  if (!Number.isFinite(since) || since > now) return null;
  const minutes = Math.floor((now - since) / 60000);
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

// Only hc's structured blocked kinds carry a reason. A kept pane overrides
// the raw terminal even when the pane has no report.
const REASONS = new Map([["permission", "Permission needed"], ["question", "Question"], ["auth", "Sign-in required"]]);
/** @param {AgentInfo[]} list @param {Terminal[]} terminals */
export function reports(list, terminals) {
  const agents = new Map(list.map((a) => [a.address, a]));
  const raw = new Map(terminals.map((k) => [k.address, k]));
  const now = Date.now();
  /** @param {string} address @param {Status | null} status @param {boolean} [noPane] */
  return (address, status, noPane = false) => {
    const a = agents.get(address);
    const k = raw.get(address);
    const report = k?.report;
    const app = a?.program?.name || a?.app || k?.program?.name || report?.app;
    const ageText = status && status === a?.status ? age(a.since, now) : null;
    const reason = status !== "blocked" ? null : noPane && k?.status === "error" ? "Error"
      : report?.state === "blocked" ? REASONS.get(report.kind) : null;
    return { app, ageText, reason, terminal: k, since: a?.since ?? null };
  };
}

// A disconnected machine may still have panes, agents and live child
// terminals in the window's last snapshot. Filter them before building trees.
/** @typedef {ReturnType<typeof import("herdr").machines>[number]} Machine */
/** @param {Machine[]} machines @param {SpaceInfo[]} spaces @param {PaneInfo[]} panes @param {Terminal[]} terminals @param {AgentInfo[]} agents */
export function readyRows(machines, spaces, panes, terminals, agents) {
  const offline = machines.filter((m) => m.name && m.layout !== "ready");
  if (!offline.length) return { offline, spaces, panes, terminals, agents };
  const names = new Set(offline.map((m) => m.name));
  const stale = spaces.filter((s) => names.has(s.machine));
  const ids = new Set(stale.map((s) => s.id));
  const tabs = new Set(stale.flatMap((s) => s.tabs.map((tab) => tab.id)));
  const hidden = new Set(panes.filter((p) => tabs.has(p.tab)).map((p) => p.terminal));
  /** @param {string} address */
  const available = (address) => !hidden.has(address) && !(address?.includes("/") && names.has(address.split("/")[0]));
  return {
    offline,
    spaces: spaces.filter((s) => !ids.has(s.id)),
    panes: panes.filter((p) => !tabs.has(p.tab) && available(p.terminal)),
    terminals: terminals.filter((k) => !names.has(k.machine) && available(k.address)),
    agents: agents.filter((a) => !ids.has(a.space) && available(a.address)),
  };
}

/** @type {(Status | null)[]} */
export const statusOrder = ["blocked", "done", "working", "idle", null];
const priority = [...statusOrder].reverse();
/** @param {Status | null} status */
export const urgency = (status) => priority.indexOf(status);

/** @param {Status | null} a @param {Status | null} b */
const urgent = (a, b) => urgency(b) > urgency(a) ? b : a;

/** @param {{status: Status | null}[]} kids @param {Status | null} [own] */
export const topStatus = (kids, own = null) => kids.reduce((top, k) => urgent(top, k.status), own);

/** @typedef {{count: number, subagents: number, status: Status | null, totals: Record<Status | "unreported", number>}} Summary */
/** @returns {Summary} */
export const emptySummary = () => ({
  count: 0, subagents: 0, status: null, totals: { blocked: 0, done: 0, working: 0, idle: 0, unreported: 0 },
});

// Count all reports in the breakdown, but only roots in the folded number.
/** @param {Summary} summary @param {Status | null} status @param {boolean} child */
export function tally(summary, status, child) {
  if (child) summary.subagents++;
  else summary.count++;
  summary.status = urgent(summary.status, status);
  summary.totals[status ?? "unreported"]++;
}

// A pane's report, including its absence, wins. Without a pane the result
// goes to the parent, so a raw "done" is not an unread result for the user.
/** @param {Terminal} k @param {PaneInfo | null} pane */
function kidStatus(k, pane) {
  if (pane) return pane.status ?? null;
  if (k.status === "error") return "blocked";
  if (k.status === "done") return "idle";
  return k.status === "blocked" || k.status === "working" || k.status === "idle" ? k.status : null;
}

// herd.py labels each Workbench worker's terminal with its run folder (`herd`),
// task name and settings. Other terminals keep their own names.
/** @param {Record<string, string> | undefined} labels */
const workbenchLabels = (labels) => labels?.herd ? labels : null;

// One tooltip part, such as "reviewer · claude · opus · high · depth 2 · attempt 2".
/** @param {Record<string, string>} labels */
function workbenchSettings({ role, tool, model, effort, depth, attempt }) {
  const parts = [role, tool, model, effort, depth && `depth ${depth}`, attempt && `attempt ${attempt}`];
  return parts.filter(Boolean).join(" · ") || null;
}

// Only hide a kept terminal if a visible session reaches it through live children.
/** @param {string[]} addresses @param {Terminal[]} terminals @param {Map<string, PaneInfo>} paneOf */
export function liveTree(addresses, terminals, paneOf) {
  /** @type {Map<string, Terminal[]>} */
  const children = new Map();
  const seen = new Set();
  for (const t of terminals) {
    if (!t.parent || t.state !== "live" || seen.has(t.address)) continue;
    seen.add(t.address);
    if (!children.has(t.parent)) children.set(t.parent, []);
    children.get(t.parent).push(t);
  }

  /** @type {Set<string>} */
  const nested = new Set();
  /** @param {string} address */
  const addKids = (address) => {
    const kids = children.get(address);
    if (kids) for (const k of kids) nested.add(k.address);
  };
  for (const address of addresses) addKids(address);
  // Set iteration visits new descendants even when a child precedes its parent.
  for (const address of nested) addKids(address);

  // Depth first, pushing siblings in reverse so the first comes off the stack
  // first. A vertical line marks each ancestor that has a later sibling.
  /** @param {string} address */
  function kidsOf(address) {
    /** @type {Helper[]} */
    const rows = [];
    if (!children.has(address)) return rows;
    /** @type {{ k: Terminal, lead: string[], last: boolean }[]} */
    const stack = [];
    /** @param {string} parent @param {string[]} lead */
    const pushKids = (parent, lead) => {
      const kids = children.get(parent);
      if (!kids) return;
      for (let i = kids.length - 1; i >= 0; i--) stack.push({ k: kids[i], lead, last: i === kids.length - 1 });
    };
    pushKids(address, []);
    while (stack.length) {
      const { k, lead, last } = stack.pop();
      const pane = paneOf.get(k.address);
      const wb = workbenchLabels(k.labels);
      const title = wb?.name || k.name || k.title || pane?.name || pane?.title || k.template || k.program?.name || k.address;
      const workbench = wb ? workbenchSettings(wb) : null;
      rows.push({ terminal: k, pane, title, workbench, status: kidStatus(k, pane), lines: [...lead, last ? "└" : "├"] });
      pushKids(k.address, [...lead, last ? "" : "│"]);
    }
    return rows;
  }
  /** @param {string} address */
  const hasKids = (address) => children.has(address);
  return { nested, kidsOf, hasKids };
}

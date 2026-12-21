// Group agents by checkout and format their rows.

import { emptySummary, liveTree, stateDetail, stateWords, tally, topStatus } from "./live.js";
import { addSpaceRoot, folderLabel, placeOf, withoutPlace } from "./place.js";
export { stateWords, withoutPlace };

/** @import { AgentInfo, PaneInfo, SpaceInfo, Status } from "herdr" */
/** @import { Helper, Terminal } from "./live.js" */
/** @typedef {Record<string, import("gpui-kit").Color>} Palette */
/** @typedef {{ key: string, label: string, names: (string | null)[], isCheckout: boolean }} Checkout */
/** @typedef {import("./place.js").Space} AgentSpace */
/** @typedef {{ agent: AgentInfo, state: Status | null, kids: Helper[] }} Item */
/** @typedef {{ id: string, label: string, members: Item[], state?: Status | null, isCheckout?: boolean }} Group */

// Below this width the sidebar is the rail, as in repo-spaces (RAIL_BELOW) and vitals (form).
const RAIL_BELOW = 200;
/** @param {number} width */
export const railed = (width) => width < RAIL_BELOW;

// Keep the header button aligned with HEADER_RIGHT in repo-spaces/menus.js.
export const HEADER_RIGHT = 13;

// Each space's first terminal pane, by the order of `ps`.
/** @param {SpaceInfo[]} sp @param {PaneInfo[]} ps */
function firstTerminals(sp, ps) {
  const spaceOfTab = new Map(sp.flatMap((s) => (s.tabs ?? []).map((tab) => [tab.id, s.id])));
  /** @type {Map<string, PaneInfo>} */
  const first = new Map();
  for (const p of ps) {
    const space = spaceOfTab.get(p.tab);
    if (p.terminal && space !== undefined && !first.has(space)) first.set(space, p);
  }
  return first;
}

// Agents shows the repo and branch together in one checkout header.
/** @param {ReturnType<typeof placeOf>} place @param {string | null} branch @returns {Checkout} */
function checkoutOf(place, branch) {
  const folder = folderLabel(place);
  const names = folder ? [branch, folder] : [branch];
  let label = place.label;
  if (place.repo) label = `${place.name} › ${branch || folder}`;
  else if (folder && branch) label = `${folder} ${branch}`;
  return { key: place.key, label, names, isCheckout: Boolean(place.repo || branch) };
}

// Each agent's checkout or folder by its address.
// `sp` and `ps` are the app's spaces and panes; `home` has no trailing slash.
/** @param {AgentInfo[]} list @param {SpaceInfo[]} sp @param {PaneInfo[]} ps @param {string} home */
export function checkoutsOf(list, sp, ps, home) {
  const src = `${home}/.local/src/`;
  const spaceOf = new Map(sp.map((s) => [s.id, s]));
  const paneOf = new Map(ps.map((p) => [p.pane, p]));
  const first = firstTerminals(sp, ps);
  /** @type {Set<string>} */
  const roots = new Set();
  /** @type {Map<string, string | null>} */
  const rootOfSpace = new Map();
  for (const s of sp) rootOfSpace.set(s.id, addSpaceRoot(s, first.get(s.id) ?? null, roots, home));
  /** @type {Map<string, Checkout>} */
  const at = new Map();
  for (const agent of list) {
    /** @type {AgentSpace} */
    const space = spaceOf.get(agent.space) ?? { id: agent.space, name: agent.space_name };
    const pane = paneOf.get(agent.pane) ?? null;
    const e = {
      cwd: pane?.cwd || space.folder || null,
      branch: pane ? pane.branch ?? null : space.branch ?? null,
      root: pane === (first.get(space.id) ?? null) ? rootOfSpace.get(space.id) ?? null : null,
    };
    const place = placeOf(e, space, { src, home, roots });
    at.set(agent.address, checkoutOf(place, e.branch));
  }
  return at;
}

// The Agents section's groups for `items` ({ agent, state }, in list order): one
// per checkout of `checkouts` (checkoutsOf), merged across spaces, in the order
// of each one's first agent.
/** @param {Item[]} items @param {Map<string, Checkout>} checkouts */
export function checkoutGroups(items, checkouts) {
  /** @type {Map<string, Group>} */
  const groups = new Map();
  for (const item of items) {
    const at = checkouts.get(item.agent.address);
    const id = `checkout-${at.key}`;
    const group = groups.get(id);
    if (group) group.members.push(item);
    else groups.set(id, { id, label: at.label, members: [item], state: null, isCheckout: at.isCheckout });
  }
  return [...groups.values()];
}

// The rail links to each agent pane. Only roots contribute sessions to the
// totals, even when a pinned child also has a pane.
/** @param {AgentInfo[]} list @param {PaneInfo[]} ps @param {Terminal[]} ts @param {boolean} rail */
export function agentTree(list, ps, ts, rail) {
  const paneOf = new Map(ps.map((p) => [p.terminal, p]));
  const { nested, kidsOf } = liveTree(list.map((a) => a.address), ts, paneOf);
  const summary = emptySummary();
  const items = [];
  for (const agent of list) {
    const child = nested.has(agent.address);
    if (child && !rail) continue;
    const kids = kidsOf(agent.address);
    items.push({ agent, kids, state: topStatus(kids, agent.status) });
    if (child) continue;
    tally(summary, agent.status, false);
    for (const k of kids) tally(summary, k.status, true);
  }
  return { items, summary };
}

// What an agent's row says: `title`, its label without its checkout's branch
// or folder, or the program's name for a bare number; `secondary`, the checkout
// at its right, null for a row under its checkout's header (`grouped`); `tip`,
// the full name, app, checkout and report.
/** @param {{ label: string, programName?: string, status: Status, ageText: string, reason?: string, place: Checkout, grouped: boolean, pinned?: boolean }} row */
export function rowText({ label, programName, status, ageText, reason, place, grouped, pinned = false }) {
  const short = withoutPlace(label, place.names);
  const title = /^\d+$/.test(short) ? programName || short : short;
  const tip = [label, programName !== label && programName, place.label, stateDetail(status, ageText, reason), pinned && "pinned"].filter(Boolean).join(" · ");
  return {
    title,
    secondary: grouped ? null : place.label,
    tip,
  };
}

// One record per direct child of the scroll area. Folding, saved-session
// refreshes and reveal indices are independent of what fits on screen.
import { herdOpen } from "./model.js";
import { urgency } from "./live.js";

/** @import { SpaceInfo } from "herdr" */
/** @import { Entry, Group, Item, Kid, Place, Row, Saved, SavedState, SessionItem } from "./model.js" */
/** @import { Hit, SessionSearch } from "./search.js" */
/** @typedef {{kind: "repo", group: Group} | {kind: "place", place: Place, repo: string} | {kind: "session", entry: Entry, place: Place, open: boolean} | {kind: "kid", kid: Kid} | {kind: "note", text: string} | {kind: "saved", saved: Saved, place: Place, state: SavedState}} Content */
/** @typedef {Content & {id: string, depth: number, last?: number}} Line */
/** @typedef {{kind: "rail", id: string, space: SpaceInfo, number: number, entries: Row[], top: Row}} Rail */
/** @typedef {{kind: "result", id: string, item: SessionItem}} LiveResult */
/** @typedef {LiveResult | {kind: "hit", id: string, hit: Hit}} Result */

/** @param {SessionItem} item */
export const resultId = (item) => `result-${item.key}`;

/** @param {SessionItem[]} choices @param {string} target */
export function sessionRows(choices, target) {
  /** @type {Result[]} */
  const out = choices.map((item) => ({ kind: "result", id: resultId(item), item }));
  const peek = target ? choices.findIndex(({ row }) => row.terminal === target) : -1;
  return { out, activeAt: peek < 0 ? choices.findIndex(({ row }) => row.selected) : peek };
}

/** @param {SessionSearch} search */
export function searchRows(search) {
  /** @type {Result[]} */
  const out = search.rows.map((hit) => ({ kind: "hit", id: `hit-${hit.key}`, hit }));
  return { out, activeAt: search.rows.findIndex((hit) => hit.key === search.selected) };
}

/**
 * @param {Item[]} items
 * @param {{folded: Set<string>, herds: Set<string>, eyes: Set<string>, keepShut: string}} state
 * @param {string} target
 * @param {(place: Place) => SavedState} loadSaved
 */
export function orderedRows(items, { folded, herds, eyes, keepShut }, target, loadSaved) {
  /** @type {Line[]} */
  const out = [];
  let activeAt = -1, peekAt = -1;
  /** @param {Place} place @param {string} [repo] */
  const addPlace = (place, repo = null) => {
    const depth = repo ? 1 : 0;
    if (place.selected) activeAt = out.length;
    const start = out.length;
    out.push({ kind: "place", id: place.id, place, depth, repo });
    if (folded.has(place.key)) return;
    for (const e of place.entries) {
      const open = herdOpen(e, herds, target, keepShut);
      // A collapsed session is marked when it hides the shown sub-agent.
      const entry = !open && e.kids.some((k) => k.selected) ? { ...e, selected: true } : e;
      if (entry.selected) activeAt = out.length;
      const at = out.length;
      out.push({ kind: "session", id: e.id, entry, place, depth: depth + 1, open });
      if (!open) continue;
      for (const kid of e.kids) {
        if (kid.selected) activeAt = out.length;
        if (kid.terminal === target) peekAt = out.length;
        out.push({ kind: "kid", id: `sub-${kid.terminal}`, kid, depth: depth + 1 });
      }
      out[at].last = out.length - 1;
    }
    if (place.path && !place.machine && eyes.has(place.key)) {
      const state = loadSaved(place);
      const id = `saved-${place.key}`;
      if (state?.error || !state?.list?.length) {
        const text = state?.error || (state?.list ? "No saved sessions" : "Loading saved sessions…");
        out.push({ kind: "note", id, text, depth: depth + 1 });
      } else {
        for (const saved of state.list) {
          out.push({ kind: "saved", id: `${id}-${saved.profile}-${saved.target}`, saved, place, state, depth: depth + 1 });
        }
      }
    }
    out[start].last = out.length - 1;
  };
  for (const { group, place } of items) {
    if (!group) { addPlace(place); continue; }
    if (group.selected) activeAt = out.length;
    const start = out.length;
    out.push({ kind: "repo", id: group.id, group, depth: 0 });
    if (!folded.has(group.key)) for (const x of group.places) addPlace(x, group.key);
    out[start].last = out.length - 1;
  }
  return { out, activeAt: peekAt < 0 ? activeAt : peekAt };
}

// A kept child contributes to both its own space and its parent's. Space
// numbers include offline spaces, while scroll positions count only rows.
/** @param {string[]} order @param {Map<string,SpaceInfo>} byId @param {Row[]} rows @param {string} target */
export function railRows(order, byId, rows, target) {
  /** @type {Map<string, Row[]>} */
  const members = new Map();
  for (const id of order) members.set(id, []);
  /** @type {string[]} */
  const path = [];
  let peek;
  for (const row of rows) {
    path.length = "depth" in row ? row.depth + 1 : 0;
    path.push(row.space);
    if (target && row.terminal === target) peek = row.space ?? path[0];
    for (const id of new Set(path)) if (id) members.get(id)?.push(row);
  }
  /** @type {Rail[]} */
  const out = [];
  let activeAt = -1;
  for (const [n, id] of order.entries()) {
    const space = byId.get(id);
    if (!space) continue;
    if (peek ? id === peek : space.active) activeAt = out.length;
    const entries = members.get(id);
    const top = entries.reduce((a, b) => !a || urgency(b.status) > urgency(a.status) ? b : a, null);
    out.push({ kind: "rail", id: `space-${space.id}`, space, number: n + 1, entries, top });
  }
  return { out, activeAt };
}

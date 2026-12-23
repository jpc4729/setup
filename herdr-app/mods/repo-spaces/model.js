// Discover the sidebar's repositories, places, sessions and child terminals.

import { emptySummary, liveTree, reports, stateDetail, tally, topStatus, urgency } from "./live.js";
import { addSpaceRoot, clean, folderLabel, placeOf, terminalTitle, withoutPlace } from "./place.js";
export { clean };

/** @import { PaneInfo, Program, SpaceInfo, Status } from "herdr" */
/** @import { Helper, Summary } from "./live.js" */
/** @typedef {import("./live.js").Terminal & {created_ms?: number}} Terminal */
/** @typedef {{path: string, machine: string}} Location */
/** @typedef {{state: "blocked" | "running" | "completed", checkout: string, tool: string, since: number | null, ageText: string | null, reason: string | null}} SessionReport */
/** @typedef {{terminal: string, pane: string, tab: string, space: string, title: string, cwd: string, program: Program, status: Status | null, selected: boolean, detail?: string, session?: SessionReport}} LiveRow */
/** @typedef {LiveRow & {key: string, branch: string, root: string}} Session */
/** @typedef {Session & {id: string, kids: Kid[], kidStatus: Status | null, place?: never}} Entry */
/** @typedef {LiveRow & {depth: number, lines: string[], machine: string, workbench: string | null, place?: Location, key?: never, id?: never, kids?: never}} Kid */
/** @typedef {Entry | Kid} Row */
/** @typedef {Summary & {id: string, key: string, label: string, path: string, selected: boolean}} Container */
/** @typedef {Container & {name: string, places: Place[]}} Group */
/** @typedef {Container & {machine: string, branch: string, entries: Entry[]}} Place */
/** @typedef {{group: Group, place?: never} | {place: Place, group?: never}} Item */
/** @typedef {{key: string, path: string}} Pin */
/** @typedef {{shown: string, row: string}} Jump */
/** @typedef {{key: string, row: Row, place: Place, path: string}} WaitingItem */
/** @typedef {WaitingItem & SessionReport} SessionItem */
/** @typedef {ReturnType<typeof build>} Sidebar */
/** @typedef {ReturnType<typeof liveAgents>[number]} LiveAgent */

/** @param {PaneInfo} p */
export function sessionTitle(p) {
  return terminalTitle(p.title, p.terminal) || p.program?.name || "agent";
}

// Only shorten the displayed title.
/** @param {string} title @param {Place} place */
export function sessionLabel(title, place) {
  return withoutPlace(title, [place.branch, folderLabel(place)]);
}

/** @param {Record<string, number>} totals */
const nonzero = (totals) => Object.entries(totals).filter(([, n]) => n > 0);

// Each sub-agent state's count, most urgent first, with no empty states:
// [["done", 1], ["working", 2]] for one done and two working.
/** @param {Kid[]} kids */
export function counts(kids) {
  if (!kids.length) return [];
  /** @type {Record<string, number>} */
  const totals = { blocked: 0, done: 0, working: 0, idle: 0 };
  for (const k of kids) if (Object.hasOwn(totals, k.status)) totals[k.status]++;
  return nonzero(totals);
}

/** @param {Helper} child @param {Map<string, string>} spaceOf @returns {Kid} */
function kidRow({ terminal: k, pane, title, workbench, status, lines }, spaceOf) {
  return {
    terminal: k.address, pane: pane?.pane ?? null, tab: pane?.tab ?? null, space: pane ? spaceOf.get(pane.tab) ?? null : null,
    cwd: pane?.cwd || k.cwd, machine: k.machine,
    title, workbench, status, program: pane?.program ?? k.program ?? null, depth: lines.length - 1, selected: false, lines,
  };
}

/** @param {{program: Program, status: string}} p */
const isAgent = (p) => p.program?.agent || Boolean(p.status);

// A visible "done" marks an unread result, even for a raw "idle" report.
// Reading a real completion changes the pane to "idle" but leaves the raw report.
/** @param {Row} row @param {Terminal} terminal @returns {SessionReport["state"] | null} */
function sessionState(row, terminal) {
  if (!row.status || row.program?.shell || terminal?.program?.shell || (terminal && terminal.state !== "live")) return null;
  if (row.status === "blocked") return "blocked";
  if (row.status === "working") return "running";
  return terminal?.status === "done" ? "completed" : null;
}

/** @param {ReturnType<typeof placeOf>} at @param {string} branch @param {string} repo */
function sessionCheckout(at, branch, repo) {
  if (at.machine) return `${at.machine} › ${at.path || at.label}`;
  if (at.repo) return `${repo ?? at.name} › ${branch || at.label}`;
  return branch ? `${at.label} › ${branch}` : at.label;
}

// Keep shells with live children so another agent in the same space cannot hide them.
// With neither, use the first terminal or the space itself as the click target.
/** @param {SpaceInfo} s @param {PaneInfo[]} own @param {Set<string>} roots @param {string} home
 * @param {(address: string) => boolean} hasKids @returns {Session[]} */
function entriesOf(s, own, roots, home, hasKids) {
  const sessions = own.filter((p) => p.terminal && (isAgent(p) || hasKids(p.terminal)));
  const first = own.find((p) => p.terminal) ?? null;
  const root = addSpaceRoot(s, first, roots, home);
  return (sessions.length ? sessions : [first]).map((p) => ({
    key: p?.pane ?? s.id,
    space: s.id,
    tab: p?.tab ?? null,
    pane: p?.pane ?? null,
    terminal: p?.terminal ?? null,
    title: p ? sessionTitle(p) : s.name,
    status: p?.status ?? null,
    program: p?.program ?? null,
    root: p === first ? root : null,
    selected: false,
    cwd: p?.cwd || s.folder || null,
    branch: p ? p.branch ?? null : s.branch ?? null,
  }));
}

// The pins helper emits the same fields as workbench --list repos.
// Accept only its local checkout layout and the separate ~/.dotfiles clone.
/** @param {string} tsv @param {string} home */
export function pinnedRepos(tsv, home) {
  const pins = [];
  /** @type {Set<string>} */
  const paths = new Set();
  /** @param {string} s */
  const part = (s) => s && s !== "." && s !== ".." && !s.includes("/");
  for (const line of tsv.split("\n")) {
    const [key, name, path, pinned, extra] = line.split("\t");
    if (pinned !== "1" || extra != null || !name || paths.has(path)) continue;
    const parts = key.split("/");
    if (parts.length !== 2 || !parts.every(part)) continue;
    const root = `${home}/.local/src/${key}/`;
    if (path !== `${home}/.dotfiles` && !(path.startsWith(root) && part(path.slice(root.length)))) continue;
    paths.add(path);
    pins.push({ key, path });
  }
  return pins;
}

// The sidebar's items in list order: { group } for a repo, { place } for any other
// place. `sp`, `ps` and `ts` are the app's spaces, panes and terminals; `home`
// is the local home folder, with no trailing slash. Each agent session goes by
// its own live folder, not by its space. A place has `entries`, its rows, each
// with `kids`, its sub-agents; `status`, the most urgent of theirs; `key`,
// unique to the place, which the UI folds it by; `path`, where its new sessions
// start on `machine` ("" for this computer), null for none; and `selected` when
// the shown session is in it. A group's `path` is its main or master checkout,
// else its first. A pinned repo without sessions uses workbench's path and
// has no places, so it contributes no open checkout or session.
/** @param {SpaceInfo[]} sp @param {PaneInfo[]} ps @param {Terminal[]} ts @param {string} home @param {Iterable<string>} [saved] @param {Pin[]} [pins] @param {import("herdr").AgentInfo[]} [agents] */
export function build(sp, ps, ts, home, saved = [], pins = [], agents = []) {
  const src = `${home}/.local/src/`;
  /** @type {Map<string, string>} */
  const spaceOf = new Map();
  /** @type {Map<string, SpaceInfo>} */
  const byId = new Map();
  /** @type {Map<string, PaneInfo[]>} */
  const mine = new Map();
  /** @type {Map<string, PaneInfo>} */
  const paneOf = new Map();
  for (const s of sp) {
    byId.set(s.id, s);
    mine.set(s.id, []);
    for (const tab of s.tabs ?? []) spaceOf.set(tab.id, s.id);
  }
  for (const p of ps) {
    mine.get(spaceOf.get(p.tab))?.push(p);
    if (p.terminal) paneOf.set(p.terminal, p);
  }
  /** @type {Set<string>} */
  const roots = new Set();
  const folders = { src, home, roots };
  const { nested, kidsOf, hasKids } = liveTree([...paneOf.keys()], ts, paneOf);
  const entries = sp.flatMap((s) => entriesOf(s, mine.get(s.id), roots, home, hasKids));
  const report = reports(agents, ts);
  // A child can be the only session in its repository. Count each owner once.
  /** @type {Map<string, Set<string>>} */
  const reposByName = new Map();
  /** @param {string} key @param {string} name */
  const noteRepo = (key, name) => {
    if (!reposByName.has(name)) reposByName.set(name, new Set());
    reposByName.get(name).add(key);
  };
  /** @param {string} key @param {string} name */
  const repoLabel = (key, name) => reposByName.get(name)?.size > 1 ? key : name;
  /** @param {Row} row @param {Session} parent @param {ReturnType<typeof placeOf>} at */
  const describe = (row, parent, at) => {
    const space = byId.get(row.space) ?? byId.get(parent.space);
    const pane = paneOf.get(row.terminal);
    const { app, ageText, reason, terminal, since } = report(row.terminal, row.status, !row.pane);
    const branch = "branch" in row ? row.branch : pane?.branch;
    const where = [row.place?.machine ?? space.machine, row.cwd || (row.place ? row.place.path : parent.cwd || space.name), branch];
    const tool = row.program?.name || pane?.app || app;
    const workbench = "workbench" in row ? row.workbench : null;
    row.detail = [row.title, workbench, tool, ...where, stateDetail(row.status, ageText, reason)].filter(Boolean).join(" · ");
    const state = sessionState(row, terminal);
    if (!state) return;
    if (row.place?.path && at.repo) noteRepo(at.repo, at.name);
    row.session = {
      state, tool, since, ageText, reason: reason ?? null,
      get checkout() {
        if (row.place && !row.place.path) return row.place.machine || "Local";
        return sessionCheckout(at, branch, repoLabel(at.repo, at.name));
      },
    };
  };
  // A kept child can have a pane without an agent status or a session row.
  const active = sp.find((s) => s.active);
  const tab = active?.tabs?.find((x) => x.active)?.id;
  /** @type {Row} */
  let first = null;
  /** @type {Row} */
  let focused = null;
  /** @param {Row} row */
  const consider = (row) => {
    if (row.space !== active?.id || focused) return;
    const pane = paneOf.get(row.terminal);
    if (row.pane && pane?.tab !== tab) return;
    first ??= row;
    if (pane?.focused) focused = row;
  };
  /** @type {Map<string, Item[]>} */
  const machines = new Map();
  /** @type {Map<string, Group>} */
  const groups = new Map();
  /** @type {Map<string, Place>} */
  const places = new Map();
  /** @param {string} machine */
  const itemsOf = (machine) => {
    if (!machines.has(machine)) machines.set(machine, []);
    return machines.get(machine);
  };
  /** @param {string} key @param {string} name @param {string} [path] */
  const addGroup = (key, name, path) => {
    /** @type {Group} */
    const group = { id: `repo-${key}`, key, name, label: name, path, places: [], ...emptySummary(), selected: false };
    groups.set(key, group);
    itemsOf("").push({ group });
    noteRepo(key, name);
    return group;
  };
  for (const entry of entries) {
    if (nested.has(entry.terminal)) continue;
    const kids = kidsOf(entry.terminal).map((k) => kidRow(k, spaceOf));
    const e = { ...entry, id: `session-${entry.key}`, kids, kidStatus: topStatus(kids) };
    const at = placeOf(e, byId.get(e.space), folders);
    describe(e, e, at);
    consider(e);
    for (const k of e.kids) {
      consider(k);
      // A kept worker can run in another checkout or on another machine.
      const space = byId.get(k.space);
      let checkout = at;
      if (space) {
        checkout = placeOf({ cwd: k.cwd || space.folder }, space, folders);
        k.place = checkout;
      } else {
        const machine = k.machine === undefined ? at.machine : k.machine ?? "";
        if (k.cwd || machine !== at.machine) k.place = { path: k.cwd ?? null, machine };
        if (k.cwd) checkout = placeOf(k, { id: k.terminal, name: k.cwd, machine }, folders);
      }
      describe(k, e, checkout);
    }
    let place = places.get(at.key);
    if (!place) {
      place = {
        id: `place-${at.key}`, key: at.key, label: at.label, branch: null, path: at.path, machine: at.machine,
        entries: [], ...emptySummary(), selected: false,
      };
      places.set(at.key, place);
      if (at.repo) (groups.get(at.repo) ?? addGroup(at.repo, at.name)).places.push(place);
      else itemsOf(at.machine).push({ place });
    }
    place.branch ??= e.branch;
    place.entries.push(e);
  }
  const rank = new Map(Array.from(saved, (id, i) => [id, i]));
  for (const { key, path } of pins) {
    if (groups.has(key)) continue;
    // A live ~/.dotfiles row keeps its folder controls and fold key, but
    // shares a drag ID with the idle pin. Honor an earlier folder drag too.
    const primary = !path.startsWith(src) && itemsOf("").find(({ place }) => place?.path === path)?.place;
    if (primary) {
      const id = `repo-${key}`;
      if (!rank.has(id) && rank.has(primary.id)) rank.set(id, rank.get(primary.id));
      primary.id = id;
      continue;
    }
    addGroup(key, key.split("/")[1], path);
  }
  const shown = focused ?? first;
  if (shown) shown.selected = true;
  // Each sibling list stays together in the map. New rows follow in first-seen order.
  /** @type {Map<string, string[]>} */
  const siblings = new Map();
  /** @template T @param {T[]} list @param {(x: T) => {id: string}} row */
  const arrange = (list, row) => {
    /** @param {T} x */
    const index = (x) => rank.get(row(x).id) ?? rank.size;
    if (rank.size) list.sort((a, b) => index(a) - index(b));
    const ids = list.map((x) => row(x).id);
    for (const id of ids) siblings.set(id, ids);
  };
  for (const list of machines.values()) arrange(list, (x) => x.group ?? x.place);
  for (const x of places.values()) arrange(x.entries, (e) => e);
  for (const g of groups.values()) {
    arrange(g.places, (x) => x);
    g.label = repoLabel(g.key, g.name);
    if (g.places.length) g.path = (g.places.find((x) => x.label === "main" || x.label === "master") ?? g.places[0]).path;
  }
  const items = [...machines.values()].flat();
  return { items, siblings, shown, active: active?.id, byId, ...summarize(items, byId) };
}

// Save all sibling lists on a drop. One space can span folders, so following
// the new space order must not change which folder or checkout comes first.
/** @param {Map<string, string[]>} siblings @param {string} from @param {string} to @param {Iterable<string>} [keep] */
export function reorder(siblings, from, to, keep = []) {
  if (from === to || !siblings.has(from) || siblings.get(from) !== siblings.get(to)) return null;
  const ids = [...siblings.keys()];
  const at = ids.indexOf(to);
  ids.splice(at, 0, ids.splice(ids.indexOf(from), 1)[0]);
  for (const id of keep) if (!siblings.has(id)) ids.push(id);
  return ids;
}

// One pass in display order gives the folded summaries, the popup's open
// folders, space order and waiting rows. Only sessions count towards a fold.
/** @param {Item[]} items @param {Map<string, SpaceInfo>} byId */
function summarize(items, byId) {
  /** @type {Set<string>} */
  const visible = new Set();
  /** @type {Row[]} */
  const rows = [];
  /** @type {string[]} */
  const open = [];
  /** @type {Record<string, number>} */
  const waiting = { blocked: 0, done: 0 };
  /** @param {Row} row @param {Place} place @param {Group} group */
  const visit = (row, place, group) => {
    rows.push(row);
    if (row.space != null && (byId.get(row.space).machine ?? "") === place.machine) visible.add(row.space);
    if (Object.hasOwn(waiting, row.status)) waiting[row.status]++;
    tally(place, row.status, !row.kids);
    if (group) tally(group, row.status, !row.kids);
    place.selected ||= row.selected;
  };
  for (const { group, place } of items) {
    for (const x of group?.places ?? [place]) {
      if (x.path && !x.machine) open.push(x.path);
      for (const e of x.entries) {
        visit(e, x, group);
        for (const k of e.kids) visit(k, x, group);
      }
      if (group) group.selected ||= x.selected;
    }
  }
  // A worker under a parent on another machine keeps its native space position.
  const ordered = visible.values();
  const order = Array.from(byId.keys(), (id) => visible.has(id) ? ordered.next().value : id);
  return { rows, open, order, waiting: nonzero(waiting) };
}

// A session or sub-agent row's id: its terminal, else its key (a space with no terminal).
/** @param {Row} x */
const idOf = (x) => x.terminal ?? x.key;
// Whether the shown row is still the one it was when the waiting `jump` happened.
/** @param {Jump} jump @param {Row} shown */
const stillShown = (jump, shown) => Boolean(jump) && jump.shown === (shown && idOf(shown));

/** @param {Place} place */
export const placeName = (place) => place.path && !place.machine && place.branch?.replaceAll("/", "-") === place.label ? place.branch : place.label;

// The live tree already gives depth-first display order, including kept
// children. A move or a replacement in the same pane invalidates the key.
/** @param {Group | Place} scope @param {(row: Row) => boolean} include */
function choicesIn(scope, include) {
  /** @type {WaitingItem[]} */
  const items = [];
  for (const place of "places" in scope ? scope.places : [scope]) {
    /** @type {Row[]} */
    const parents = [];
    for (const entry of place.entries) {
      for (const row of [entry, ...entry.kids]) {
        parents.length = "depth" in row ? row.depth + 1 : 0;
        if (include(row)) {
          const route = [...parents, row].map((x) => [x.terminal, x.pane, x.tab, x.space, x.cwd, x.place?.machine ?? ("machine" in x && x.machine)]);
          const key = JSON.stringify([place.key, place.machine, entry.branch, route]);
          const location = row.place && row.place.path !== place.path ? row.place.path : placeName(place);
          const path = [location, ...parents.map((x) => x.title)].filter(Boolean).join(" / ");
          items.push({ key, row, place, path });
        }
        parents.push(row);
      }
    }
  }
  return items;
}

/** @param {Group | Place} scope */
export function waitingIn(scope) {
  return choicesIn(scope, (row) => row.status === "blocked" || row.status === "done")
    .sort((a, b) => urgency(b.row.status) - urgency(a.row.status));
}

/** @param {Item[]} items @returns {SessionItem[]} */
export function sessionsIn(items) {
  return items.flatMap(({ group, place }) => choicesIn(group ?? place, (row) => Boolean(row.session)))
    .map((item) => ({ ...item, ...item.row.session }));
}

/** @param {SessionItem[]} choices */
export function sessionCounts(choices) {
  const totals = { all: choices.length, blocked: 0, running: 0, completed: 0 };
  for (const { state } of choices) totals[state]++;
  return totals;
}

// Focusing a pane changes the shown row. A preview leaves it where it was.
/** @param {Row} row @param {Row} shown @returns {Jump} */
export const waitingJump = (row, shown) => ({ shown: row.pane ? idOf(row) : shown && idOf(shown), row: idOf(row) });

// The session or sub-agent `row` to show next: the first blocked one after the
// shown one in list order, wrapping, else the first done one. Never the shown
// one itself; null when no other row waits. Pass the returned `jump` to the
// next call: terminal.peek shows a sub-agent with no pane but leaves the shown
// session as it was, so while that session is still the shown one, the next
// call starts after the row that the jump went to.
/** @param {{rows: Row[], shown: Row}} view @param {Jump} [jump] */
export function nextWaiting({ rows, shown }, jump = null) {
  const last = stillShown(jump, shown) ? rows.findIndex((x) => idOf(x) === jump.row) : -1;
  const at = last >= 0 ? last : rows.indexOf(shown);
  const count = at < 0 ? rows.length : rows.length - 1;
  let row = null;
  for (let offset = 1; offset <= count; offset++) {
    const x = rows[(at + offset) % rows.length];
    if (x === shown) continue;
    if (x.status === "blocked") { row = x; break; }
    if (x.status === "done") row ??= x;
  }
  return { row, jump: row && waitingJump(row, shown) };
}

// A waiting jump can peek at a second child even while a kept child stays shown.
/** @param {Row} shown @param {Jump} jump @param {Row[]} rows */
export function revealTarget(shown, jump, rows) {
  if (stillShown(jump, shown) && rows.some((row) => idOf(row) === jump.row)) return jump.row;
  return shown && !shown.kids ? shown.terminal : null;
}

// Whether the session `e` has the sub-agent with the terminal `target`.
/** @param {Entry} e @param {string} target */
export const hasKid = (e, target) => target != null && e.kids.some((k) => k.terminal === target);

// Whether the session `e` shows its sub-agents. `shut` holds the ids of the
// collapsed sessions. A collapsed session shows them while `target` is one of
// them, unless its chip shut it again on that target (`keepShut`).
/** @param {Entry} e @param {Set<string>} shut @param {string} target @param {string} keepShut */
export const herdOpen = (e, shut, target, keepShut) =>
  !shut.has(e.id) || (hasKid(e, target) && target !== keepShut);

// The `keepShut` that still holds once the reveal target is `target`: a chip
// click keeps its session shut only while the reveal it was made in lasts.
/** @param {string} keepShut @param {string} target */
export const keepShutAfter = (keepShut, target) => (keepShut === target ? keepShut : null);

// The stored list keeps at most this many collapsed sessions, the last ones.
const HERDS_MAX = 100;

// The ids of the collapsed sessions after a click on the chip of the session
// `id`: with `collapse` it joins `ids`, else it leaves. When `ready`, every
// machine's layout is known, so `rows` (from build) has every live session row
// and the ids of the other sessions go. The ids keep their insertion order.
/** @param {Set<string>} ids @param {string} id @param {boolean} collapse @param {Row[]} rows @param {boolean} ready */
export function toggleHerds(ids, id, collapse, rows, ready) {
  const next = new Set(ids);
  if (collapse) next.add(id);
  else next.delete(id);
  const live = new Set(rows.filter((r) => r.kids).map((r) => r.id));
  const kept = ready ? [...next].filter((x) => live.has(x)) : [...next];
  return kept.slice(-HERDS_MAX);
}

/** @typedef {ReturnType<typeof savedSessions>[number]} Saved */
/** @typedef {Pick<Saved, "kind" | "target" | "profile">} Resume */
/** @typedef {{list: Saved[], error: string, live: string, loading: boolean, at: number}} SavedState */

// Usage and workbench's suggested profile can change while the sidebar stays open.
/** @param {{tsv: string, at: number}} cache @param {number} now */
export function freshProfiles(cache, now) {
  return cache && now >= cache.at && now - cache.at < 30_000 ? cache.tsv : null;
}

// A place shows at most this many saved sessions, the newest.
export const SAVED_MAX = 10;
// A shown list of saved sessions loads again this long after its last load.
const SAVED_EVERY = 30_000;

// The saved sessions of a folder from `workbench --list sessions`, newest first as workbench
// lists them, at most `max`. Each line is kind, target, tool, profile, age,
// folder and title, split by tabs; a blank or short line is skipped.
/** @param {string} out @param {number} max */
export function savedSessions(out, max = SAVED_MAX) {
  const list = [];
  for (const line of out.split("\n")) {
    const [kind, target, tool, profile, age, folder, title] = line.split("\t");
    if (title === undefined || !target) continue;
    list.push({ kind, target, tool, profile, age, folder, title });
    if (list.length === max) break;
  }
  return list;
}

// Several Codex homes can hold the same thread ID. Resume in the home
// that owns the selected row.
/** @param {Resume} s @param {string} workbench */
export const resumeArgs = (s, workbench = "workbench") => [workbench, "--here", "--session", s.target, ...(s.kind === "x" ? [`--${s.profile}`] : [])];

// The owner that a saved row shows: none for the default Claude home, primary
// Codex and agy, else the profile, or the last folder of a home's path. One
// session continued in another profile is listed once for each owner.
/** @param {string} profile @param {string} tool */
export const ownerHint = (profile, tool) => profile === (tool === "claude" ? "default" : tool) ? "" : profile.split("/").pop();

// A resume can change the title in the same pane. Reordering panes changes nothing.
/** @param {Entry[]} entries */
export function liveSessionKey(entries) {
  return entries.map((e) => JSON.stringify([
    e.key, e.terminal, e.program?.key, isAgent(e) ? e.title : null,
  ])).sort().join("\n");
}

/** @param {SavedState} state */
export const savedDeadline = (state) => state.loading ? Infinity : state.at + SAVED_EVERY;

// Whether a place's saved sessions load now. `state` is the place's last load,
// { live, loading, at }, null before the first: `live` the key of its live
// session rows then, `loading` true while that load is in flight, and `at`
// when the last load ended. Completion redraws the list, so any changes
// during the scan trigger one follow-up with the latest session key.
/** @param {SavedState} state @param {string} live @param {number} now */
export function savedDue(state, live, now) {
  if (state?.loading) return false;
  return !state || state.live !== live || now >= savedDeadline(state);
}

// A saved session's ID: a Claude transcript's file name without .jsonl, else
// its target, the Codex thread or agy ID.
/** @param {Resume} s */
export const sessionId = (s) => (s.kind === "r" ? s.target.split("/").pop().replace(/\.jsonl$/, "") : s.target);

// What the repo-start popup gets of the sidebar's `items` (see build):
// `sessions`, one { path, title, status, pane, space } per session row in a
// local folder, and `busy`, the working and blocked agents in local folders,
// as liveAgents gives them.
/** @param {Item[]} items */
export function startContext(items) {
  const places = items.flatMap(({ group, place }) => group?.places ?? [place]);
  const sessions = places.filter((x) => x.path && !x.machine).flatMap((x) =>
    x.entries.map((e) => ({ path: x.path, title: e.title, status: e.status, pane: e.pane, space: e.space })));
  return { sessions, busy: places.flatMap(liveAgents) };
}

// Local agents in this row, with the folder where each one is working.
/** @param {Place} x */
export function liveAgents(x) {
  /** @param {Row} r */
  const live = (r) => r.status === "working" || r.status === "blocked";
  return x.entries.flatMap((e) => [e, ...e.kids]).filter(live).flatMap((r) => {
    const { path, machine } = r.place ?? x;
    return path && !machine ? [{ path, cwd: r.cwd ?? null, status: r.status, title: r.title }] : [];
  });
}

// The local place at `path` among build's `items`, or null.
/** @param {Item[]} items @param {string} path */
export function placeAt(items, path) {
  for (const { group, place } of items) {
    for (const x of group?.places ?? [place]) if (x.path === path && !x.machine) return x;
  }
  return null;
}

// The local place that holds the shown session or sub-agent `shown`, or null.
/** @param {Item[]} items @param {Row} shown */
export function shownPlace(items, shown) {
  if (!shown) return null;
  for (const { group, place } of items) {
    for (const x of group?.places ?? [place]) {
      if (x.entries.some((e) => e === shown || e.kids.some((k) => k === shown))) {
        const target = shown.place ?? x;
        return target.path && !target.machine ? target : null;
      }
    }
  }
  return null;
}

// The space.move calls, in order, that turn `order` into `target`: each one
// moves an id to its 1-based place, as the app does it.
/** @param {string[]} order @param {string[]} target */
export function moves(order, target) {
  // A downward drag shifts its neighbours up by one. Move the dragged
  // space once instead of sending a command for each neighbour.
  const first = order.findIndex((id, i) => id !== target[i]);
  if (first < 0) return [];
  let last = order.length - 1;
  while (last > first && order[last] === target[last]) last--;
  if (last > first + 1 && order[first] === target[last] &&
      order.slice(first + 1, last + 1).every((id, i) => id === target[first + i])) {
    return [{ id: order[first], index: last + 1 }];
  }
  const now = [...order], out = [];
  for (let i = first; i < target.length; i++) {
    if (now[i] === target[i]) continue;
    const from = now.indexOf(target[i]);
    if (from < 0) continue;
    out.push({ id: target[i], index: i + 1 });
    now.splice(i, 0, now.splice(from, 1)[0]);
  }
  return out;
}

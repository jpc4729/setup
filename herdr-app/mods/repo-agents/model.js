// The data of the Agents section, without the app, so Node can test it: each
// agent's checkout, the "Grouped by checkout" groups and the words of a row. A
// mod cannot import another mod's code, so rootOf and knownRoot, the space
// roots in checkoutsOf, the place rule in checkoutOf and withoutPlace are copies
// from dot_config/herdr-app/mods/repo-spaces/model.js (rootOf, knownRoot,
// entriesOf, placeOf and sessionLabel there). Keep ICON, icon, tone and
// HEADER_RIGHT in sync with repo-spaces/menus.js.

/** @import { AgentInfo, PaneInfo, SpaceInfo, Status } from "herdr" */
/** @typedef {Record<string, import("gpui-kit").Color>} Palette */
/** @typedef {{ key: string, label: string, names: (string | null)[] }} Checkout */
/** @typedef {Pick<SpaceInfo, "id" | "name"> & Partial<SpaceInfo>} AgentSpace */
/** @typedef {{ agent: AgentInfo, state: Status | null }} Item */
/** @typedef {{ id: string, label: string, members: Item[], state?: Status | null }} Group */

// Below this width the sidebar is the rail, as in repo-spaces (RAIL_BELOW) and vitals (form).
const RAIL_BELOW = 200;
/** @param {number} width */
export const railed = (width) => width < RAIL_BELOW;

// The same symbols as the herdr TUI: they differ by shape, not only by color.
const ICON = { blocked: "×", working: "◐", done: "✓", idle: "○" };
/** @param {Status | null} s */
export const icon = (s) => ICON[s] ?? "·";
/** @param {Palette} t @param {Status | null} s */
export const tone = (t, s) => t[s] ?? t.unknown;

// The header button centers 26 px from the right edge, on the rows' last column.
export const HEADER_RIGHT = 13;

// The folder that the first terminal of an unnamed space reads as: the app names
// the space after that terminal's repo or folder, so it is the first folder of
// `cwd` below `home` with that name (a repo such as atlas/atlas/models keeps its
// root), else `cwd` itself (null with none).
/** @param {string | null} cwd @param {string} name @param {string} home */
function rootOf(cwd, name, home) {
  if (!cwd) return null;
  const parts = cwd.split("/");
  const at = parts.indexOf(name, cwd.startsWith(`${home}/`) ? home.split("/").length : 1);
  return at > 0 ? parts.slice(0, at + 1).join("/") : cwd;
}

// Check the nearest ancestor first, without scanning the other spaces' roots.
/** @param {string} cwd @param {Set<string>} roots */
function knownRoot(cwd, roots) {
  let dir = cwd;
  while (!roots.has(dir)) {
    const slash = dir.lastIndexOf("/");
    if (slash <= 0) return cwd;
    dir = dir.slice(0, slash);
  }
  return dir;
}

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

// The checkout an agent goes under, by its own live folder (`e.cwd`), as
// repo-spaces places a session: a checkout in ~/.local/src/<owner>/<repo>/<folder>
// heads as `<repo> › <branch or folder>`; a remote space, or one with no live
// folder, keeps a group of its own under its name; any other folder heads as its
// root and branch, like repo-spaces' unnamed spaces. Only unnamed spaces infer a
// root: the space's first terminal has `e.root`, a later one takes a known root
// that holds it, else its own folder. `names` are the branch and folder that a
// title may end in, as repo-spaces' sessionLabel takes them from the place.
/**
 * @param {{ cwd: string | null, branch: string | null, root: string | null }} e
 * @param {AgentSpace} s
 * @param {{ src: string, home: string, roots: Set<string> }} context
 * @returns {Checkout}
 */
function checkoutOf(e, s, { src, home, roots }) {
  if (s.machine || !e.cwd) return { key: `id:${s.id}`, label: s.name, names: [e.branch] };
  const parts = e.cwd.startsWith(src) ? e.cwd.slice(src.length).split("/") : [];
  if (parts[0] && parts[1] && parts[2]) return { key: `repo:${parts[0]}/${parts[1]}/${parts[2]}`, label: `${parts[1]} › ${e.branch || parts[2]}`, names: [e.branch, parts[2]] };
  const root = s.named ? e.cwd : e.root ?? knownRoot(e.cwd, roots);
  const name = root === home ? "~" : root.split("/").pop() || root;
  return { key: `dir:${root}:${e.branch ?? ""}`, label: e.branch ? `${name} ${e.branch}` : name, names: [e.branch, name] };
}

// Each agent's checkout ({ key, label, names }, see checkoutOf) by its address.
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
  for (const s of sp) {
    const root = s.machine || s.named ? null : rootOf(first.get(s.id)?.cwd || s.folder, s.name, home);
    if (root && root !== home) roots.add(root);
    rootOfSpace.set(s.id, root);
  }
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
    at.set(agent.address, checkoutOf(e, space, { src, home, roots }));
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
    else groups.set(id, { id, label: at.label, members: [item], state: null });
  }
  return [...groups.values()];
}

// A title without a final ` | <name>` for the first of `names` (falsy ones
// skipped) that it ends in; a title that would be empty stays whole.
/** @param {string} title @param {Checkout["names"]} names */
export function withoutPlace(title, names) {
  for (const name of names) {
    if (!name) continue;
    const suffix = ` | ${name}`;
    if (title.endsWith(suffix)) return title.slice(0, -suffix.length).trimEnd() || title;
  }
  return title;
}

const STATE = { blocked: "Needs you", done: "Done", working: "Working", idle: "Idle" };
/** @param {Status | null} status */
export const stateWords = (status) => STATE[status] ?? "Idle";

// When an agent entered its state: the app's `since`, else when the list saw it change.
/** @param {number | null} since @param {number} seen */
export const enteredAt = (since, seen) => since ?? seen;

// What an agent's row says: `title`, its label without its checkout's branch
// or folder, or the program's name for a bare number; `secondary`, the checkout
// at its right, null for a row under its checkout's header (`grouped`); `tip`,
// the full label, checkout and time in its state; and `said`, the screen
// reader's label, such as "Fix, atlas › main, needs you for 36m, pinned".
/** @param {{ label: string, programName?: string, status: Status, ageText: string, place: Checkout, grouped: boolean, pinned?: boolean }} row */
export function rowText({ label, programName, status, ageText, place, grouped, pinned = false }) {
  const short = withoutPlace(label, place.names);
  const title = /^\d+$/.test(short) ? programName || short : short;
  const state = `${stateWords(status)} for ${ageText}`;
  return {
    title,
    secondary: grouped ? null : place.label,
    tip: [title === short ? label : title, place.label, state].filter(Boolean).join(" · "),
    said: [title, place.label, state.toLowerCase(), pinned && "pinned"].filter(Boolean).join(", "),
  };
}

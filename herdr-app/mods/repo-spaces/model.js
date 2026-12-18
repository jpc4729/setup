// The data of the repo-spaces sidebar, with no UI and no herdr import, so that
// node can test it.

// sheet-side owns search in full screen and on other platforms.
// null omits the control. An empty hint leaves room for its label.
export function paletteHint(win, width, key) {
  if (win?.platform !== "macos" || win.fullscreen || width < 160) return null;
  if (!key || width < 210) return "";
  if (/(^|-)[A-Z]$/.test(key) && !key.includes("shift-")) key = key.slice(0, -1) + "shift-" + key.slice(-1);
  return key.replace(/cmd-|secondary-/g, "⌘").replace(/shift-/g, "⇧").replace(/alt-/g, "⌥").replace(/ctrl-/g, "⌃").toUpperCase();
}

// The shipped agents mod's rule: drops a status glyph or spinner and the
// separator before a title ("✳ Fix login" is "Fix login").
export const clean = (s) => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

// A session's title: the agent's terminal title, else its program's name. As in
// the shipped agents mod, a title that only names the place (a path, user@host)
// or the terminal does not count.
export function sessionTitle(p) {
  const live = clean(p.title);
  const path = /^[~/]|^[A-Za-z]:\\/.test((p.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && !path && !live.includes("@") && live !== p.terminal;
  return telling ? live : p.program?.name || "agent";
}

// The states, most urgent first.
const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
const urgent = (a, s) => (RANK[s] ?? 0) > (RANK[a] ?? 0) ? s : a;
const nonzero = (totals) => Object.entries(totals).filter(([, n]) => n > 0);

// Each sub-agent state's count, most urgent first, with no empty states:
// [["done", 1], ["working", 2]] for one done and two working.
export function counts(kids) {
  if (!kids.length) return [];
  const totals = { blocked: 0, done: 0, working: 0, idle: 0 };
  for (const k of kids) if (Object.hasOwn(totals, k.status)) totals[k.status]++;
  return nonzero(totals);
}

// The folder that the first terminal of an unnamed space reads as: the app names
// the space after that terminal's repo or folder, so it is the first folder of
// `cwd` below `home` with that name (a repo such as atlas/atlas/models keeps its
// root), else `cwd` itself (null with none).
function rootOf(cwd, name, home) {
  if (!cwd) return null;
  const parts = cwd.split("/");
  const at = parts.indexOf(name, cwd.startsWith(`${home}/`) ? home.split("/").length : 1);
  return at > 0 ? parts.slice(0, at + 1).join("/") : cwd;
}

// Check the nearest ancestor first, without scanning the other spaces' roots.
function knownRoot(cwd, roots) {
  let dir = cwd;
  while (!roots.has(dir)) {
    const slash = dir.lastIndexOf("/");
    if (slash <= 0) return cwd;
    dir = dir.slice(0, slash);
  }
  return dir;
}

// A sub-agent's state, as in the shipped agents mod: its pane's when it has one;
// else its own word, with an error as blocked and done as idle, as it reports to
// its parent and the parent's done is the news.
function kidStatus(k, pane) {
  if (pane) return pane.status;
  return k.status === "error" ? "blocked" : k.status === "done" ? "idle" : k.status ?? null;
}

// Only hide a kept pane if a visible session reaches it through live children.
// Set iteration visits new descendants too, even when a child precedes its parent.
function nestedTerminals(entries, children) {
  const nested = new Set();
  const addKids = (address) => {
    const kids = children.get(address);
    if (kids) for (const k of kids) nested.add(k.address);
  };
  for (const e of entries) addKids(e.terminal);
  for (const address of nested) addKids(address);
  return nested;
}

// Walk each session's live hc terminals depth first, pushing siblings in
// reverse order so the first one comes off the stack first.
function kidsOf(address, children, paneOf, spaceOf) {
  const rows = [];
  if (!children.has(address)) return rows;
  const stack = [];
  const pushKids = (parent, depth) => {
    const kids = children.get(parent);
    if (!kids) return;
    for (let i = kids.length - 1; i >= 0; i--) stack.push({ k: kids[i], depth });
  };
  pushKids(address, 0);
  while (stack.length) {
    const { k, depth } = stack.pop();
    const pane = paneOf.get(k.address);
    rows.push({
      terminal: k.address, pane: pane?.pane ?? null, space: pane ? spaceOf.get(pane.tab) ?? null : null,
      title: k.name || k.template || k.program?.name || k.address,
      status: kidStatus(k, pane), program: k.program ?? null, depth, selected: false,
    });
    pushKids(k.address, depth + 1);
  }
  return rows;
}

const isAgent = (p) => p.program?.agent || Boolean(p.status);

// The rows of a space: one per agent, or with no agent its first terminal, or
// with no terminal the space itself, so a click always reaches it. A shell
// beside an agent gets no row.
function entriesOf(s, own, roots, home) {
  const agents = own.filter((p) => p.terminal && isAgent(p));
  const first = own.find((p) => p.terminal) ?? null;
  const root = s.machine || s.named ? null : rootOf(first?.cwd || s.folder, s.name, home);
  if (root && root !== home) roots.add(root);
  return (agents.length ? agents : [first]).map((p) => ({
    key: p?.pane ?? s.id,
    space: s.id,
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

// Where a row goes. A checkout in `src` (<owner>/<repo>/<folder>) goes under its
// repo; a remote space or one with no folder keeps a place of its own; any other
// folder uses its branch and root. Only unnamed spaces infer a root from the
// first terminal's space name or a known root that holds a later terminal.
function placeOf(e, s, { src, home, roots }) {
  if (s.machine || !e.cwd) return { key: `id:${s.id}`, label: s.name, path: s.machine ? e.cwd : null, machine: s.machine ?? "" };
  const parts = e.cwd.startsWith(src) ? e.cwd.slice(src.length).split("/") : [];
  if (parts[0] && parts[1] && parts[2]) {
    const repo = `${parts[0]}/${parts[1]}`;
    return { repo, name: parts[1], key: `repo:${repo}/${parts[2]}`, label: parts[2], path: `${src}${repo}/${parts[2]}`, machine: "" };
  }
  const root = s.named ? e.cwd : e.root ?? knownRoot(e.cwd, roots);
  return { key: `dir:${root}:${e.branch ?? ""}`, label: root === home ? "~" : root.split("/").pop() || root, path: root, machine: "" };
}

// The sidebar's items in list order: { group } for a repo, { place } for any other
// place. `sp`, `ps` and `ts` are the app's spaces, panes and terminals; `home`
// is the local home folder, with no trailing slash. Each agent session goes by
// its own live folder, not by its space. A place has `entries`, its rows, each
// with `kids`, its sub-agents; `status`, the most urgent of theirs; `key`,
// unique to the place, which the UI folds it by; `path`, where its new sessions
// start on `machine` ("" for this computer), null for none; and `selected` when
// the shown session is in it. A group's `path` is its main or master checkout,
// else its first; its "+" lists the repo's checkouts from there.
export function build(sp, ps, ts, home, saved = []) {
  const src = `${home}/.local/src/`;
  const spaceOf = new Map(), byId = new Map(), mine = new Map(), paneOf = new Map();
  for (const s of sp) {
    byId.set(s.id, s);
    mine.set(s.id, []);
    for (const tab of s.tabs ?? []) spaceOf.set(tab.id, s.id);
  }
  for (const p of ps) {
    mine.get(spaceOf.get(p.tab))?.push(p);
    if (p.terminal) paneOf.set(p.terminal, p);
  }
  const children = new Map();
  for (const t of ts) {
    if (!t.parent || t.state !== "live") continue;
    if (!children.has(t.parent)) children.set(t.parent, []);
    children.get(t.parent).push(t);
  }
  const roots = new Set();
  const entries = sp.flatMap((s) => entriesOf(s, mine.get(s.id), roots, home));
  const nested = nestedTerminals(entries, children);
  // A kept child can have a pane without an agent status or a session row.
  const active = sp.find((s) => s.active);
  const tab = active?.tabs?.find((x) => x.active)?.id;
  let first = null, focused = null;
  const consider = (row) => {
    if (row.space !== active?.id || focused) return;
    const pane = paneOf.get(row.terminal);
    if (row.pane && pane?.tab !== tab) return;
    first ??= row;
    if (pane?.focused) focused = row;
  };
  const machines = new Map(), groups = new Map(), places = new Map(), names = new Map();
  for (const e of entries) {
    if (nested.has(e.terminal)) continue;
    e.id = `session-${e.key}`;
    e.kids = kidsOf(e.terminal, children, paneOf, spaceOf);
    consider(e);
    for (const k of e.kids) consider(k);
    const at = placeOf(e, byId.get(e.space), { src, home, roots });
    let place = places.get(at.key);
    if (!place) {
      if (!machines.has(at.machine)) machines.set(at.machine, []);
      const items = machines.get(at.machine);
      place = { id: `place-${at.key}`, key: at.key, label: at.label, branch: null, path: at.path, machine: at.machine, entries: [] };
      places.set(at.key, place);
      let group = at.repo && groups.get(at.repo);
      if (at.repo && !group) {
        group = { id: `repo-${at.repo}`, key: at.repo, name: at.name, places: [], count: 0, status: null, selected: false };
        groups.set(at.repo, group);
        items.push({ group });
        names.set(at.name, (names.get(at.name) ?? 0) + 1);
      }
      if (group) group.places.push(place);
      else items.push({ place });
    }
    place.branch ??= e.branch;
    place.entries.push(e);
  }
  const shown = focused ?? first;
  if (shown) shown.selected = true;
  // Each sibling list stays together in the map. New rows follow in first-seen order.
  const rank = new Map(Array.from(saved, (id, i) => [id, i]));
  const siblings = new Map();
  const arrange = (list, row = (x) => x) => {
    const index = (x) => rank.get(row(x).id) ?? rank.size;
    if (rank.size) list.sort((a, b) => index(a) - index(b));
    const ids = list.map((x) => row(x).id);
    for (const id of ids) siblings.set(id, ids);
  };
  for (const list of machines.values()) arrange(list, (x) => x.group ?? x.place);
  for (const x of places.values()) arrange(x.entries);
  for (const g of groups.values()) {
    arrange(g.places);
    // Two owners with the same repo name show as owner/repo.
    g.label = names.get(g.name) > 1 ? g.key : g.name;
    g.path = (g.places.find((x) => x.label === "main" || x.label === "master") ?? g.places[0]).path;
  }
  const items = [...machines.values()].flat();
  return { items, siblings, shown, active: active?.id, byId, ...summarize(items, byId) };
}

// Save all sibling lists on a drop. One space can span folders, so following
// the new space order must not change which folder or checkout comes first.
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
function summarize(items, byId) {
  const visible = new Set(), open = [], rows = [];
  const waiting = { blocked: 0, done: 0 };
  const visit = (row, place) => {
    rows.push(row);
    if (row.space != null && (byId.get(row.space).machine ?? "") === place.machine) visible.add(row.space);
    if (Object.hasOwn(waiting, row.status)) waiting[row.status]++;
    place.status = urgent(place.status, row.status);
    place.selected ||= row.selected;
  };
  for (const { group, place } of items) {
    for (const x of group?.places ?? [place]) {
      if (x.path && !x.machine) open.push(x.path);
      x.status = null;
      x.selected = false;
      x.count = x.entries.length;
      for (const e of x.entries) {
        visit(e, x);
        for (const k of e.kids) visit(k, x);
      }
      if (group) {
        group.status = urgent(group.status, x.status);
        group.selected ||= x.selected;
        group.count += x.count;
      }
    }
  }
  // A worker under a parent on another machine keeps its native space position.
  const ordered = visible.values();
  const order = Array.from(byId.keys(), (id) => visible.has(id) ? ordered.next().value : id);
  return { rows, open, order, waiting: nonzero(waiting) };
}

// A session or sub-agent row's id: its terminal, else its key (a space with no terminal).
const idOf = (x) => x.terminal ?? x.key;

// The session or sub-agent `row` to show next: the first blocked one after the
// shown one in list order, wrapping, else the first done one. Never the shown
// one itself; null when no other row waits. Pass the returned `jump` to the
// next call: terminal.peek shows a sub-agent with no pane but leaves the shown
// session as it was, so while that session is still the shown one, the next
// call starts after the row that the jump went to.
export function nextWaiting({ rows, shown }, jump = null) {
  const shownId = shown && idOf(shown);
  const last = jump && jump.shown === shownId ? rows.findIndex((x) => idOf(x) === jump.row) : -1;
  const at = last >= 0 ? last : rows.indexOf(shown);
  const count = at < 0 ? rows.length : rows.length - 1;
  let row = null;
  for (let offset = 1; offset <= count; offset++) {
    const x = rows[(at + offset) % rows.length];
    if (x === shown) continue;
    if (x.status === "blocked") { row = x; break; }
    if (x.status === "done") row ??= x;
  }
  // pane.focus makes a row with a pane the shown one.
  return { row, jump: row && { shown: row.pane ? idOf(row) : shownId, row: idOf(row) } };
}

// Usage and cs's suggested profile can change while the sidebar stays open.
export function freshProfiles(cache, now) {
  return cache && now >= cache.at && now - cache.at < 30_000 ? cache.tsv : null;
}

// A place shows at most this many saved sessions, the newest.
const SAVED_MAX = 10;
// A shown list of saved sessions loads again this long after its last load.
const SAVED_EVERY = 30_000;

// The saved sessions of a folder from `cs --list sessions`, newest first as cs
// lists them, at most SAVED_MAX. Each line is kind, target, tool, profile, age,
// folder and title, split by tabs; a blank or short line is skipped.
export function savedSessions(out) {
  const list = [];
  for (const line of out.split("\n")) {
    const [kind, target, tool, profile, age, folder, title] = line.split("\t");
    if (title === undefined || !target) continue;
    list.push({ kind, target, tool, profile, age, folder, title });
    if (list.length === SAVED_MAX) break;
  }
  return list;
}

// The argv that resumes the saved session `s` in its folder. Both Codex
// accounts can own one thread ID, so a Codex session names its account.
export const resumeArgs = (s, cs = "cs") => [cs, "--here", "--session", s.target, ...(s.kind === "x" ? [`--${s.profile}`] : [])];

// The owner that a saved row shows: none for the default Claude home, primary
// Codex and agy, else the profile, or the last folder of a home's path. One
// session continued in another profile is listed once for each owner.
export const ownerHint = (profile, tool) => profile === (tool === "claude" ? "default" : tool) ? "" : profile.split("/").pop();

// A resume can change the title in the same pane. Reordering panes changes nothing.
export function liveSessionKey(entries) {
  return entries.map((e) => JSON.stringify([
    e.key, e.terminal, e.program?.key, isAgent(e) ? e.title : null,
  ])).sort().join("\n");
}

export const savedDeadline = (state) => state.loading ? Infinity : state.at + SAVED_EVERY;

// Whether a place's saved sessions load now. `state` is the place's last load,
// { live, loading, at }, null before the first: `live` the key of its live
// session rows then, `loading` true while that load is in flight, and `at`
// when the last load ended. Completion redraws the list, so any changes
// during the scan trigger one follow-up with the latest session key.
export function savedDue(state, live, now) {
  if (state?.loading) return false;
  return !state || state.live !== live || now >= savedDeadline(state);
}

// The space.move calls, in order, that turn `order` into `target`: each one
// moves an id to its 1-based place, as the app does it.
export function moves(order, target) {
  const now = [...order], out = [];
  for (let i = 0; i < target.length; i++) {
    const from = now.indexOf(target[i]);
    if (from === i || from < 0) continue;
    out.push({ id: target[i], index: i + 1 });
    now.splice(i, 0, now.splice(from, 1)[0]);
  }
  return out;
}

// The data of the repo-spaces sidebar, with no UI and no herdr import, so that
// node can test it. closed.js holds the recently closed sessions and
// worktree.js the worktree requests.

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

// Only shorten the displayed title. Remote rows use a space name instead of a folder.
export function sessionLabel(title, place) {
  for (const name of [place.branch, place.path && !place.machine && place.label]) {
    if (!name) continue;
    const suffix = ` | ${name}`;
    if (title.endsWith(suffix)) return title.slice(0, -suffix.length).trimEnd() || title;
  }
  return title;
}

// The same symbols as the herdr TUI: they differ by shape, not only by color.
const ICON = { blocked: "×", working: "◐", done: "✓", idle: "○" };
export const icon = (s) => ICON[s] ?? "·";
export const tone = (t, s) => t[s] ?? t.unknown;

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
// reverse order so the first one comes off the stack first. Each row's `lines`
// are the shipped agents mod's tree lines in front of it: one per level, "├"
// or "└" for its own (└ for the last sibling), and for each level above, "│"
// while that ancestor has a later sibling, else "".
function kidsOf(address, children, paneOf, spaceOf) {
  const rows = [];
  if (!children.has(address)) return rows;
  const stack = [];
  const pushKids = (parent, lead) => {
    const kids = children.get(parent);
    if (!kids) return;
    for (let i = kids.length - 1; i >= 0; i--) stack.push({ k: kids[i], lead, last: i === kids.length - 1 });
  };
  pushKids(address, []);
  while (stack.length) {
    const { k, lead, last } = stack.pop();
    const pane = paneOf.get(k.address);
    rows.push({
      terminal: k.address, pane: pane?.pane ?? null, space: pane ? spaceOf.get(pane.tab) ?? null : null,
      cwd: pane?.cwd || k.cwd, machine: k.machine,
      title: k.name || k.template || k.program?.name || k.address,
      status: kidStatus(k, pane), program: k.program ?? null, depth: lead.length, selected: false,
      lines: [...lead, last ? "└" : "├"],
    });
    pushKids(k.address, [...lead, last ? "" : "│"]);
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

// The pins helper emits the same fields as workbench --list repos.
// Accept only its local checkout layout and the separate ~/.dotfiles clone.
export function pinnedRepos(tsv, home) {
  const pins = [], paths = new Set();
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
export function build(sp, ps, ts, home, saved = [], pins = []) {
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
  const itemsOf = (machine) => {
    if (!machines.has(machine)) machines.set(machine, []);
    return machines.get(machine);
  };
  const addGroup = (key, name, path) => {
    const group = { id: `repo-${key}`, key, name, path, places: [], count: 0, status: null, selected: false };
    groups.set(key, group);
    itemsOf("").push({ group });
    names.set(name, (names.get(name) ?? 0) + 1);
    return group;
  };
  for (const e of entries) {
    if (nested.has(e.terminal)) continue;
    e.id = `session-${e.key}`;
    e.kids = kidsOf(e.terminal, children, paneOf, spaceOf);
    consider(e);
    for (const k of e.kids) {
      consider(k);
      // A kept worker can run in another checkout or on another machine.
      const space = byId.get(k.space);
      if (space) k.place = placeOf({ cwd: k.cwd || space.folder }, space, { src, home, roots });
      else if (k.cwd) k.place = { path: k.cwd, machine: k.machine ?? byId.get(e.space).machine };
    }
    const at = placeOf(e, byId.get(e.space), { src, home, roots });
    let place = places.get(at.key);
    if (!place) {
      place = { id: `place-${at.key}`, key: at.key, label: at.label, branch: null, path: at.path, machine: at.machine, entries: [] };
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
    if (g.places.length) g.path = (g.places.find((x) => x.label === "main" || x.label === "master") ?? g.places[0]).path;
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
// Whether the shown row is still the one it was when the waiting `jump` happened.
const stillShown = (jump, shown) => Boolean(jump) && jump.shown === (shown && idOf(shown));

// The session or sub-agent `row` to show next: the first blocked one after the
// shown one in list order, wrapping, else the first done one. Never the shown
// one itself; null when no other row waits. Pass the returned `jump` to the
// next call: terminal.peek shows a sub-agent with no pane but leaves the shown
// session as it was, so while that session is still the shown one, the next
// call starts after the row that the jump went to.
export function nextWaiting({ rows, shown }, jump = null) {
  const shownId = shown && idOf(shown);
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
  // pane.focus makes a row with a pane the shown one.
  return { row, jump: row && { shown: row.pane ? idOf(row) : shownId, row: idOf(row) } };
}

// The terminal of the sub-agent that a collapsed session reveals: the shown
// sub-agent, else the one that the last waiting `jump` peeked at while the
// shown row stays the same. null for none.
export function revealTarget(shown, jump) {
  if (shown && !shown.kids) return shown.terminal;
  return stillShown(jump, shown) ? jump.row : null;
}

// Whether the session `e` has the sub-agent with the terminal `target`.
export const hasKid = (e, target) => target != null && e.kids.some((k) => k.terminal === target);

// Whether the session `e` shows its sub-agents. `shut` holds the ids of the
// collapsed sessions. A collapsed session shows them while `target` is one of
// them, unless its chip shut it again on that target (`keepShut`).
export const herdOpen = (e, shut, target, keepShut) =>
  !shut.has(e.id) || (hasKid(e, target) && target !== keepShut);

// The `keepShut` that still holds once the reveal target is `target`: a chip
// click keeps its session shut only while the reveal it was made in lasts.
export const keepShutAfter = (keepShut, target) => (keepShut === target ? keepShut : null);

// The stored list keeps at most this many collapsed sessions, the last ones.
const HERDS_MAX = 100;

// The ids of the collapsed sessions after a click on the chip of the session
// `id`: with `collapse` it joins `ids`, else it leaves. When `ready`, every
// machine's layout is known, so `rows` (from build) has every live session row
// and the ids of the other sessions go. The ids keep their insertion order.
export function toggleHerds(ids, id, collapse, rows, ready) {
  const next = new Set(ids);
  if (collapse) next.add(id);
  else next.delete(id);
  const live = new Set(rows.filter((r) => r.kids).map((r) => r.id));
  const kept = ready ? [...next].filter((x) => live.has(x)) : [...next];
  return kept.slice(-HERDS_MAX);
}

// Usage and workbench's suggested profile can change while the sidebar stays open.
export function freshProfiles(cache, now) {
  return cache && now >= cache.at && now - cache.at < 30_000 ? cache.tsv : null;
}

// A place shows at most this many saved sessions, the newest.
const SAVED_MAX = 10;
// A shown list of saved sessions loads again this long after its last load.
const SAVED_EVERY = 30_000;

// The saved sessions of a folder from `workbench --list sessions`, newest first as workbench
// lists them, at most `max`. Each line is kind, target, tool, profile, age,
// folder and title, split by tabs; a blank or short line is skipped.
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
export const resumeArgs = (s, workbench = "workbench") => [workbench, "--here", "--session", s.target, ...(s.kind === "x" ? [`--${s.profile}`] : [])];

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

// The arguments of `env` for a git run that cannot wait on a password prompt.
export const gitArgv = (args) => ["GIT_TERMINAL_PROMPT=0", "git", ...args];

// A checkout's counts come from these local ref reads, with no network: its
// repo's common git folder (which the sidebar watches), its branch (empty when
// detached), and then trackArgs on that branch.
export const GIT_READS = {
  common: ["rev-parse", "--path-format=absolute", "--git-common-dir"],
  head: ["symbolic-ref", "-q", "HEAD"],
};

// Read the upstream, counts, and exact source and destination for Push in
// one pass. A short upstream name need not split into remote and branch.
export const trackArgs = (ref) =>
  ["for-each-ref", "--format=%(upstream:short)%09%(upstream:track,nobracket)%09%(upstream:remotename)%09%(upstream:remoteref)%09%(objectname)", ref];

// A checkout's git state from the output of GIT_READS.head (`head`) and of
// trackArgs (`track`): `upstream` null for none, `gone` when its remote branch
// was deleted, `behind` and `ahead` its commit counts.
export function gitState(head, track) {
  const branch = head.trim().replace(/^refs\/heads\//, "") || null;
  const [upstream = "", state = "", remote, remoteRef, commit] = branch ? track.split("\n")[0].split("\t") : [];
  const pushTarget = remote && remote !== "." && remoteRef?.startsWith("refs/heads/") && commit ? { remote, remoteRef, commit } : null;
  const count = (word) => Number(state.match(new RegExp(`\\b${word} (\\d+)`))?.[1] ?? 0);
  return { branch, detached: !branch, upstream: upstream || null, gone: state === "gone", behind: count("behind"), ahead: count("ahead"), pushTarget };
}

// The count chip's parts, outgoing then incoming, such as ["↑1", "↓3"]; none
// for no upstream, a deleted one, a detached HEAD or a folder that is not a repo.
export function countParts(git) {
  if (!git?.upstream || git.gone) return [];
  return [...(git.ahead ? [`↑${git.ahead}`] : []), ...(git.behind ? [`↓${git.behind}`] : [])];
}

// Below RAIL_BELOW the sidebar is the rail, as the vitals line is. Below
// INLINE_FROM a row shows no inline actions on hover: its "…" and a
// right-click reach the same items, and the label keeps the width.
const RAIL_BELOW = 200;
const INLINE_FROM = 300;

// The sidebar's look at `width` px: `rail`, numbers only, and `inline`,
// whether a hovered row shows its inline actions.
export const sidebarLayout = (width) => ({ rail: width < RAIL_BELOW, inline: width >= INLINE_FROM });

// A row's lanes, left to right: indent, disclosure, state, logo, label,
// secondary, status, inline actions and "…". The inline actions of each row
// kind, at most 2. A place without a folder ("space") has nothing to start.
const INLINE = {
  repo: ["worktree", "new"], pinned: ["worktree", "new"], checkout: ["terminal", "new"], folder: ["terminal", "new"],
  remote: ["new"], space: [], session: [], kid: [], saved: [],
};
// These always show "…"; a session, sub-agent or saved session shows it on hover.
const CONTAINERS = new Set(["repo", "pinned", "checkout", "folder", "remote"]);
// The status lane's parts in order: the ▲ alert, the ↑n ↓m counts, the
// changes dot, a folded row's summary and a session's sub-agent chip.
const STATUS = ["alert", "counts", "changes", "summary", "herd"];

// What a row of `kind` shows: `status`, the parts of its status lane among
// `parts` (the ones it has), in order; `actions`, its inline actions; and
// `more`, whether it shows "…". At rest a row shows its status. On hover,
// when the sidebar is `inline`, its inline actions take the status lane's
// place, except for the alert. "…" also shows while the row has the keyboard
// (`focused`), as on hover, and while its menu is open, as the menu draws from it.
export function rowLanes(kind, { inline = false, hovered = false, focused = false, menuOpen = false, parts = [] }) {
  const actions = hovered && inline ? INLINE[kind] : [];
  const has = new Set(parts);
  return {
    status: STATUS.filter((part) => has.has(part) && (part === "alert" || !actions.length)),
    actions,
    more: CONTAINERS.has(kind) || ((hovered || focused || menuOpen) && kind !== "space"),
  };
}

// The kind of the place row `x` with `git`, its gitState (null for no repo,
// undefined before the read).
export function placeKind(x, git) {
  if (!x.path) return "space";
  if (x.machine) return "remote";
  return git ? "checkout" : "folder";
}

// The checkout whose Stash and Pop facts the menu of the place row `x` with
// `git` (as placeKind takes it) loads: a checkout not read yet loads them
// too, for when its read lands; a folder outside git loads none.
export const factsPath = (x, git) => (git === null ? null : x.path);

// What the repo-start popup gets of the sidebar's `items` (see build):
// `sessions`, one { path, title, status, pane, space } per session row in a
// local folder, and `busy`, the working and blocked agents in local folders,
// as liveAgents gives them.
export function startContext(items) {
  const places = items.flatMap(({ group, place }) => group?.places ?? [place]);
  const sessions = places.filter((x) => x.path && !x.machine).flatMap((x) =>
    x.entries.map((e) => ({ path: x.path, title: e.title, status: e.status, pane: e.pane, space: e.space })));
  return { sessions, busy: places.flatMap(liveAgents) };
}

// Every row's menu draws from its "…" at this width.
export const MENU_WIDTH = 260;

// The header's rightmost button centers on the rows' "…" column, which every
// container row shows: the list's and a row's 8 px padding and half of the
// 20 px "…" put that center 26 px from the right edge, so the 26 px header
// button has 13 px after it.
export const HEADER_RIGHT = 13;

const chrome = (name) => `mods/workspace-chrome/${name}.svg`;
const own = (name) => `mods/repo-spaces/${name}.svg`;
export const HISTORY_ICON = own("history");

// The menus of the rows, by kind: [id, label, icon] each, null for a
// separator. The sidebar adds each item's action.
export const repoMenu = ({ pinned }) => [
  ["new", "New session in a checkout…", chrome("plus")],
  ["worktree", "New worktree…", own("git-branch-plus")],
  ["cleanup", "Clean up merged…", own("trash-2")],
  null,
  ["fetch", "Fetch all remotes", own("refresh-cw")],
  null,
  ["copy-path", "Copy repo path", own("copy")],
  null,
  ["pin", pinned ? "Unpin repo" : "Pin repo", chrome(pinned ? "pin-off" : "pin")],
  null,
  ["settings", "Open git settings…", chrome("settings")],
];

export const remoteMenu = ({ machine }) => [
  ["new", "New or saved session…", chrome("plus")],
  ["terminal", `Terminal on ${machine}`, chrome("terminal")],
  null,
  ["copy-path", "Copy path", own("copy")],
];

// `kids`, how many sub-agents the session has; `herdOpen`, whether they show.
export const sessionMenu = ({ kids, herdOpen }) => [
  ["show", "Show", chrome("square")],
  ["rename", "Rename space…", chrome("square-pen")],
  ...(kids ? [["herd", herdOpen ? "Hide sub-agents" : "Show sub-agents", chrome("layers")]] : []),
  null,
  ["close", "Close space", chrome("x")],
];

// A `kept` sub-agent has a pane, which "Send back" removes, as in the shipped menu mod.
export const kidMenu = ({ kept }) => [
  ["show", "Show", chrome("square")],
  ["peek", "Peek", own("eye")],
  ...(kept ? [["park", "Send back to parent", own("undo-2")]] : []),
];

// Only Claude sessions continue in another profile.
export const savedMenu = ({ claude }) => [
  ["resume", "Resume in a new space", HISTORY_ICON],
  ...(claude ? [["continue", "Continue in another profile…", own("users")]] : []),
  null,
  ["copy-id", "Copy session ID", own("copy")],
];

// The git actions' labels, one per action: the checkout menu shows them, the
// palette's "Git: …" entries in mod.json use the same words after their area,
// and a warning names the action by them.
const GIT_LABEL = { fetch: "Fetch all remotes", pull: "Pull", push: "Push", sync: "Sync", stash: "Stash changes", pop: "Pop stash" };

// Whether the checkout with `git` (gitState with `gitDir` and `common`) is a
// linked worktree: the primary one's git folder is its repo's.
export const linkedWorktree = (git) => Boolean(git?.gitDir && git.common && git.gitDir !== git.common);

// A checkout's or folder's menu: what starts there, then with `git` (its
// gitState with `conflict`) the git items, then the clipboard, then the git
// output and settings, and on a linked worktree Remove worktree… last. A
// folder outside git has only the start and clipboard groups.
export function checkoutMenu(git) {
  const start = [
    ["new", "New session…", chrome("plus")],
    ["terminal", "Terminal here", chrome("terminal")],
    ["saved", "Saved sessions", HISTORY_ICON],
  ];
  const clipboard = [
    ["copy-path", "Copy path", own("copy")],
    ["copy-name", "Copy name", own("copy")],
  ];
  if (!git) return [...start, null, ...clipboard];
  return [
    ...start,
    null,
    ["fetch", GIT_LABEL.fetch, own("refresh-cw")],
    ["pull", GIT_LABEL.pull, own("circle-arrow-down")],
    ["push", GIT_LABEL.push, own("circle-arrow-up")],
    ["sync", GIT_LABEL.sync, own("arrow-down-up")],
    null,
    ["stash", GIT_LABEL.stash, chrome("archive")],
    ["pop", GIT_LABEL.pop, own("archive-restore")],
    ...(git.conflict ? [["abort", `Abort ${git.conflict.op}`, own("undo-2")]] : []),
    null,
    ...clipboard,
    null,
    ["output", "Show git output", chrome("file-text")],
    ["settings", "Open git settings…", chrome("settings")],
    ...(linkedWorktree(git) ? [null, ["remove", "Remove worktree…", own("trash-2")]] : []),
  ];
}

// A menu item's action when it is always on.
const ALWAYS = { enabled: true, busy: false, tip: "", hint: "" };
export const withActions = (items) => items.map((item) => item && [...item, ALWAYS]);

// checkoutMenu's items with their actions: a git item takes `acts`, its
// gitActions, so one that is off keeps its reason; Saved sessions shows ✓
// while `savedShown`; the others are always on.
export function checkoutItems(git, acts, savedShown) {
  const saved = { ...ALWAYS, hint: savedShown ? "✓" : "", checked: savedShown };
  return checkoutMenu(git).map((item) => item && [...item, item[0] === "saved" ? saved : acts?.[item[0]] ?? ALWAYS]);
}

// An open menu's rows from its `items` ([id, label, icon, action] each, null
// for a separator, a string for a group's header): null for a separator, {
// header } for a header, else { key, label, icon, action, said, stop }. ↑
// and ↓ move through every item, also one that is off, at its `stop`;
// `said`, what a screen reader announces, adds ", on" to a checked item and
// the reason, the action's `hint`, to one that is off, which also shows that
// reason at its right.
export function menuRows(items) {
  let stop = 0;
  return items.map((item) => {
    if (!item) return null;
    if (typeof item === "string") return { header: item };
    const [key, label, icon, action] = item;
    const said = action.checked ? `${label}, on` : action.enabled ? label : `${label}, ${action.hint}`;
    return { key, label, icon, action, said, stop: stop++ };
  });
}

// The status parts of a local checkout with `git`, its gitState with
// `dirty`: the alert when `alert`, else the counts when it has any, then the
// changes dot while its tracked files have changes.
export const checkoutParts = (git, alert) =>
  [...(alert ? ["alert"] : countParts(git).length ? ["counts"] : []), ...(git.dirty ? ["changes"] : [])];

// Herdr draws a warning toast with the gray working dot: this icon marks it.
const WARNING_ICON = own("toast-warning");

// The toast `n`, as notify takes it, with the warning icon when it is a warning.
export const withWarningIcon = (n) => (n.level === "warning" ? { ...n, icon: WARNING_ICON } : n);

// The toast after a copy of `what`, such as "path", gave `text`.
export const copiedToast = (what, text) => ({ title: `Copied ${what}`, body: text, level: "success" });

// A saved session's ID: a Claude transcript's file name without .jsonl, else
// its target, the Codex thread or agy ID.
export const sessionId = (s) => (s.kind === "r" ? s.target.split("/").pop().replace(/\.jsonl$/, "") : s.target);

const commits = (n) => `${n} ${n === 1 ? "commit" : "commits"}`;

// The count chip's tooltip, such as "1 commit to push to origin/main, 3
// commits to pull, as of the last fetch".
export function countTip(git) {
  const push = git.ahead ? [`${commits(git.ahead)} to push to ${git.upstream}`] : [];
  const pull = git.behind ? [`${commits(git.behind)} to pull${git.ahead ? "" : ` from ${git.upstream}`}`] : [];
  return `${[...push, ...pull].join(", ")}, as of the last fetch`;
}

// The tooltip of the place row `x`: its folder, else its label. A `local`
// one, on this computer, also names its branch when that differs from its
// label and says that a held press copies its path.
export function placeTip(x, local) {
  const where = x.path ?? x.label;
  if (!local) return where;
  return [...(x.branch && x.branch !== x.label ? [x.branch] : []), where, "Hold to copy path"].join("\n");
}

// What a screen reader announces for a local checkout or folder row: its
// label, its branch when that differs and its git summary, such as "main, 1
// to push, 3 to pull, uncommitted changes". Enter folds it, as a click does.
export function placeLabel(label, branch, git) {
  const parts = [label];
  if (branch && branch !== label) parts.push(branch);
  if (git?.detached) parts.push("detached HEAD");
  else if (git && !git.upstream) parts.push("no upstream branch");
  else if (git?.gone) parts.push("upstream branch deleted");
  else if (git) {
    if (git.ahead) parts.push(`${git.ahead} to push`);
    if (git.behind) parts.push(`${git.behind} to pull`);
  }
  if (git?.dirty) parts.push("uncommitted changes");
  return parts.join(", ");
}

// The arguments of git that fetch every remote of a repo. Unless the user set
// core.sshCommand (`sshSet`), ssh fails rather than asking for a passphrase.
export const fetchArgs = (sshSet) => [...sshArgs(sshSet), "fetch", "--all"];

// The ssh prefix of a network run, as in fetchArgs.
export const sshArgs = (sshSet) => (sshSet ? [] : ["-c", "core.sshCommand=ssh -o BatchMode=yes"]);

// The arguments of git for each operation on a checkout: the network ones
// take sshArgs as fetchArgs does.
export function opArgs(op, sshSet, pushTarget) {
  if (op === "pull") return [...sshArgs(sshSet), op];
  if (op === "push") {
    if (!pushTarget) throw new Error("The upstream is not a remote branch.");
    const { remote, remoteRef, commit } = pushTarget;
    return [...sshArgs(sshSet), "push", "--no-follow-tags", "--", remote, `${commit}:${remoteRef}`];
  }
  if (op === "stash") return ["stash", "push"];
  if (op === "pop") return ["stash", "pop"];
  if (op === "abort-merge") return ["merge", "--abort"];
  if (op === "abort-rebase") return ["rebase", "--abort"];
  throw new Error(`no git operation ${op}`);
}

// The arguments of git that print a repo's ssh command, auto-fetch and pull
// keys, each "name\nvalue\0" (git lowers the names), or "name\0" for a bare
// boolean. It exits 1 when none is set.
export const CONFIG_ARGS = ["config", "-z", "--get-regexp", "^(core\\.sshcommand|herdr\\.autofetch|herdr\\.autofetchminutes|pull\\.rebase|pull\\.ff)$"];

const AUTOFETCH_MINUTES = 10;

// A git boolean: a bare key is true; a word that is no boolean is false.
const gitTrue = (value) => value === null || ["true", "yes", "on", "1"].includes(value.trim().toLowerCase());
const gitFalse = (value) => value != null && ["false", "no", "off", "0", ""].includes(value.trim().toLowerCase());

// The output of CONFIG_ARGS: `ssh` whether core.sshCommand is set, `autofetch`
// from herdr.autofetch (default false), `minutes` from herdr.autofetchMinutes
// (default 10, as for a value that is no whole number above 0), `rebase`
// whether pull rebases (pull.rebase set to anything but false), and `ffOnly`
// whether pull only fast-forwards (pull.ff=only without rebase). The last value
// of a key wins, as in git.
export function repoConfig(out) {
  const values = {};
  for (const item of (out ?? "").split("\0")) {
    if (!item) continue;
    const nl = item.indexOf("\n");
    values[nl < 0 ? item : item.slice(0, nl)] = nl < 0 ? null : item.slice(nl + 1);
  }
  const minutes = Number(values["herdr.autofetchminutes"]);
  const rebase = "pull.rebase" in values && !gitFalse(values["pull.rebase"]);
  return {
    ssh: "core.sshcommand" in values,
    autofetch: "herdr.autofetch" in values && gitTrue(values["herdr.autofetch"]),
    minutes: Number.isInteger(minutes) && minutes > 0 ? minutes : AUTOFETCH_MINUTES,
    rebase,
    ffOnly: !rebase && values["pull.ff"]?.trim().toLowerCase() === "only",
  };
}

// Whether a git read that started at `since` reads its checkout's config again:
// `entry` is the checkout's last config read, { at } when it started, or null.
export const configDue = (entry, since) => !entry || entry.at < since;

// Whether a repo with `config` (repoConfig's) fetches on its own at `now`,
// its last fetch having started at `last`.
export const autoFetchDue = (config, last, now) => config.autofetch && now - last >= config.minutes * 60_000;

// The repo-git dialog reads this log of Git operations in its Output tab.
export const logPath = (homeDir) => `${homeDir}/.local/state/herdr-app/repo-git.log`;

const LOG_OUTPUT = 8192;
const LOG_LINES = 500;
// readTextFile reads at most 1 MiB, and a character is at most 4 bytes.
const LOG_CHARS = 250_000;

// One operation's log line, the JSON object the Output tab reads: `at`, when it
// started (ISO), `repo`, `path`, the checkout it ran in, `argv`, `code`, `ms`,
// and `stdout` and `stderr` cut to their first 8 KB.
export function logLine({ at, repo, path, argv, code, ms, stdout, stderr }) {
  const cut = (s) => (s ?? "").slice(0, LOG_OUTPUT);
  return JSON.stringify({ at, repo, path, argv, code, ms, stdout: cut(stdout), stderr: cut(stderr) });
}

// The log's text, `text` (null for none), with `line` after it, keeping the
// newest LOG_LINES lines within LOG_CHARS.
export function appendLog(text, line) {
  const lines = [...(text ?? "").split("\n").filter(Boolean), line].slice(-LOG_LINES);
  let size = lines.reduce((n, l) => n + l.length + 1, 0);
  while (lines.length > 1 && size > LOG_CHARS) size -= lines.shift().length + 1;
  return `${lines.join("\n")}\n`;
}

// The owner/repo of a checkout `path` in ~/.local/src/<owner>/<repo>/<folder>,
// the key of its repo row, else null.
export function srcRepo(path, homeDir) {
  const src = `${homeDir}/.local/src/`;
  const parts = path.startsWith(src) ? path.slice(src.length).split("/") : [];
  return parts[0] && parts[1] ? `${parts[0]}/${parts[1]}` : null;
}

// A repo's name in the log and the fetch tooltip: owner/repo for a checkout in
// ~/.local/src/<owner>/<repo>/<folder>, else the folder of its git common dir
// `common`, as in the repo-git dialog.
export function repoLabel(path, common, homeDir) {
  const key = srcRepo(path, homeDir);
  if (key) return key;
  const dirs = common.replace(/\/+$/, "").split("/");
  const last = dirs.pop();
  return last === ".git" ? dirs.pop() : last.replace(/\.git$/, "");
}

// The lines that say why git failed, best first: a conflict, a fatal error, a
// rejected push, any error. "Rebasing (1/1)error: …" keeps only its error.
const WHY = [/CONFLICT \(/, /fatal: /, /! \[rejected\]/, /error: /];
// Lines that say what git did or what to try, not what went wrong.
const CHATTER = /^(hint:|From |To |\s)/;

// What a failed git run `r` (exec's result) of the operation `op` shows in one
// line: the best of WHY in its output, else its first line that is not
// CHATTER, else its exit code.
export function gitError(r, op) {
  const lines = `${r.stderr ?? ""}\n${r.stdout ?? ""}`.split("\n");
  for (const why of WHY) {
    const line = lines.find((l) => why.test(l));
    if (line) return line.slice(line.search(why)).replace(/^! /, "").trim();
  }
  return lines.find((l) => l.trim() && !CHATTER.test(l))?.trim() ?? `git ${op} exited with ${r.code}`;
}

// A checkout's git folder, which holds what a pull that stopped left behind.
// GIT_READS.common is its repo's.
export const GIT_DIR_ARGS = ["rev-parse", "--absolute-git-dir"];
// The repo's worktrees, the main one first, each line followed by "\0".
export const MAIN_WORKTREE_ARGS = ["worktree", "list", "--porcelain", "-z"];
// The main worktree's path in the output of MAIN_WORKTREE_ARGS, "" for none.
export function mainWorktree(stdout) {
  const first = stdout.split("\0")[0];
  return first.startsWith("worktree ") ? first.slice("worktree ".length) : "";
}
// Whether the changed paths of a git folder watch are only the cookies that
// git status writes with core.fsmonitor, which change no ref.
export const fsmonitorOnly = (paths) => paths.length > 0 && paths.every((p) => p.includes("/fsmonitor--daemon/"));
// The files with conflicts, each followed by "\0".
export const CONFLICT_ARGS = ["diff", "--name-only", "--diff-filter=U", "-z"];
// A checkout's changes to tracked files, which Stash takes; run with
// GIT_OPTIONAL_LOCKS=0 so that it writes nothing.
export const STATUS_ARGS = ["status", "--porcelain", "--untracked-files=no"];
// The repo's newest stash: its commit and subject, such as "WIP on main:
// 413ad5d 1", split by a tab.
export const STASH_ARGS = ["stash", "list", "-1", "--format=%H%x09%gs"];

// The newest stash from the output of STASH_ARGS: { sha, subject }, both ""
// for none.
export function newestStash(out) {
  const line = (out ?? "").split("\n")[0];
  const tab = line.indexOf("\t");
  return tab < 0 ? { sha: "", subject: "" } : { sha: line.slice(0, tab), subject: line.slice(tab + 1) };
}

// `git stash pop` takes only stash@{n}, not a commit. Another checkout
// can replace the newest stash while the menu or confirmation is open.
export const stashMoved = (selected, newest) =>
  selected === newest ? null : "The newest stash changed since it was checked. Open the git menu again.";

// The commits that a pull brought in, counted after it: those of the
// upstream that HEAD before the pull, `before` (null on an unborn branch),
// lacked. A merge commit or rebased local commits do not count.
export const incomingArgs = (before) => ["rev-list", "--count", before ? `${before}..@{upstream}` : "@{upstream}"];

// What a read of a checkout's git must change for an action's failure there
// to go: its branch, upstream, counts and stopped pull.
export const gitStamp = (git) => JSON.stringify(git && [git.branch, git.upstream, git.gone, git.behind, git.ahead, git.conflict]);

// A checkout's failed action { op, error, at, stamp } after a read of its git
// `git` that started at `readAt`: the first read after the failure takes its
// gitStamp, and a later read with another one drops it (null), as when the
// user fixed it in a terminal. A read from before the failure changes nothing.
export function failureAfterRead(failed, git, readAt) {
  if (!failed || readAt < failed.at) return failed;
  const stamp = gitStamp(git);
  if (failed.stamp === undefined) return { ...failed, stamp };
  return failed.stamp === stamp ? failed : null;
}

// The branch a stash subject names, from "WIP on <branch>: …" (git stash) or
// "On <branch>: …" (git stash -m); null for none.
export const stashBranch = (subject) => /^(?:WIP on|On) (.+?): /.exec(subject ?? "")?.[1] ?? null;

// How long ago `at` (ms) was at `now`: "just now", "12 min ago", "3 h ago" or "2 d ago".
export function ago(at, now) {
  const min = Math.floor((now - at) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  return h < 24 ? `${h} h ago` : `${Math.floor(h / 24)} d ago`;
}

const VERBS = { fetch: "fetch", pull: "pull", push: "push", sync: "sync", stash: "stash", pop: "pop", remove: "worktree removal", "delete-remote": "remote branch deletion" };
const ING = { fetch: "Fetching", pull: "Pulling", push: "Pushing", sync: "Syncing", stash: "Stashing", pop: "Popping the stash", "abort-merge": "Aborting the merge", "abort-rebase": "Aborting the rebase" };

// Why the checkout `git` (with `conflict`) cannot pull or push: its pull
// tooltip and a short hint, or null when it can.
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
export function gitActions({ git, config, net, busy, stashing = null, path, repo, facts, fetchedAgo }) {
  const problem = upstreamProblem(git);
  const up = git.upstream;
  const mine = net && (net.gitDir ? net.gitDir === git.gitDir : net.path === path);
  const waiting = net ? `Waiting for ${VERBS[net.op] ?? net.op}` : busy ? `${ING[busy]}…` : null;
  const off = (tip, hint = tip) => ({ enabled: false, busy: false, tip, hint });
  const on = (tip, hint = "") => ({ enabled: true, busy: false, tip, hint });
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
  return { pull, push, fetch, sync, stash, pop, abort };
}

// The menu's header line, such as "main → origin/main · ↑1 ↓3 · fetched 12 min ago".
export function menuHeader(git, fetchedAgo) {
  if (git.detached) return "Detached HEAD";
  const parts = [git.upstream && !git.gone ? `${git.branch} → ${git.upstream}` : `${git.branch} · ${git.upstream ? "upstream deleted" : "no upstream"}`];
  const chip = countParts(git).join(" ");
  if (chip) parts.push(chip);
  if (fetchedAgo) parts.push(`fetched ${fetchedAgo}`);
  return parts.join(" · ");
}

// Local agents in this row, with the folder where each one is working.
export function liveAgents(x) {
  const live = (r) => r.status === "working" || r.status === "blocked";
  return x.entries.flatMap((e) => [e, ...e.kids]).filter(live).flatMap((r) => {
    const { path, machine } = r.place ?? x;
    return path && !machine ? [{ path, cwd: r.cwd ?? null, status: r.status, title: r.title }] : [];
  });
}

// One line per agent of liveAgents, such as "◐ Fix".
export const agentLines = (agents) => agents.map((a) => `${icon(a.status)} ${a.title}`);

// The primary button of the confirm before each op.
const CONFIRM_VERB = { pull: "Pull anyway", sync: "Sync anyway", stash: "Stash anyway", pop: "Pop stash anyway", "abort-merge": "Abort merge", "abort-rebase": "Abort rebase" };

// The repo-confirm dialog's props, but its command, before `op` (pull, sync,
// stash, pop, abort-merge or abort-rebase) in the checkout `label` at
// `shownPath` while `agents` (liveAgents', maybe none) work there: the title
// asks, the detail says what runs in one sentence, a line names each agent,
// and the verb names the primary button, in the blocked color for an abort,
// which drops the conflict fixes. `git` is its gitState and `config` its
// repo's repoConfig.
export function confirmText(op, { label, shownPath, git, config, agents }) {
  const n = agents.length === 1 ? "1 agent works" : `${agents.length} agents work`;
  const stopped = op.startsWith("abort-") ? op.slice("abort-".length) : null;
  const what = stopped ? `Abort the ${stopped} in ${label}` : {
    pull: `Pull into ${label}`,
    sync: `Sync ${label}`,
    stash: `Stash the changes in ${label}`,
    pop: `Pop the stash into ${label}`,
  }[op];
  const incoming = git.behind ? commits(git.behind) : "new commits";
  const does = stopped ? `Puts ${shownPath} back as it was before the ${stopped} and drops the conflict fixes made so far.` : {
    pull: `${config.rebase ? "Rebases onto" : "Merges"} ${incoming} from ${git.upstream} into ${shownPath}.`,
    sync: `${config.rebase ? "Rebases onto" : "Merges"} ${incoming} from ${git.upstream} into ${shownPath}, then pushes.`,
    stash: `Takes the changes to tracked files out of ${shownPath}.`,
    pop: `Puts the newest stash back into ${shownPath}.`,
  }[op];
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
export function cantTitle(name, label, reason = "", stopped = null) {
  const verb = name === "abort" ? ["abort", stopped].filter(Boolean).join(" ") : GIT_LABEL[name]?.toLowerCase() ?? name;
  return `Can't ${verb} in ${label}${reason ? `: ${reason}` : ""}`;
}

// The warning when the action `name` is off in `label`, by its gitActions'
// `tip` and `hint`: the hint ends the title, and the tip is the body unless it
// only repeats the hint.
export const offWarning = (name, label, { tip, hint }, stopped = null) =>
  ({ title: cantTitle(name, label, hint, stopped), body: tip.toLowerCase() === hint.toLowerCase() ? undefined : tip });

// The toast after `op` worked in `label`, or null for none: `pulled` and
// `pushed` count the commits that came in and went out.
export function doneToast(op, label, { pulled = 0, pushed = 0 } = {}) {
  if (op === "fetch") return `Fetched ${label}`;
  const into = pulled ? `Pulled ${commits(pulled)} into ${label}` : `${label} was already up to date`;
  if (op === "pull") return into;
  if (op === "push") return `Pushed ${commits(pushed)} from ${label}`;
  if (op === "sync") return pushed ? `Synced ${label}: ${pulled ? `pulled ${commits(pulled)}, ` : ""}pushed ${commits(pushed)}` : into;
  return null;
}

// The local place at `path` among build's `items`, or null.
export function placeAt(items, path) {
  for (const { group, place } of items) {
    for (const x of group?.places ?? [place]) if (x.path === path && !x.machine) return x;
  }
  return null;
}

// The local place that holds the shown session or sub-agent `shown`, or null.
export function shownPlace(items, shown) {
  if (!shown) return null;
  for (const { group, place } of items) {
    for (const x of group?.places ?? [place]) {
      if (x.entries.some((e) => e === shown || e.kids.includes(shown))) {
        const target = shown.place ?? x;
        return target.path && !target.machine ? target : null;
      }
    }
  }
  return null;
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

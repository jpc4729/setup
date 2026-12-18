// The data of the repo-spaces sidebar, with no UI and no herdr import, so that
// node can test it.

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
// The most urgent state: blocked > done > working > idle, null for none.
export const urgent = (states) => states.reduce((a, s) => ((RANK[s] ?? 0) > (RANK[a] ?? 0) ? s : a), null);

// Each state's count, most urgent first, with no state that is not there:
// [["done", 1], ["working", 2]] for one done and two working.
export const counts = (states) => Object.keys(RANK)
  .map((s) => [s, states.filter((x) => x === s).length])
  .filter(([, n]) => n > 0);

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

// A sub-agent's state, as in the shipped agents mod: its pane's when it has one;
// else its own word, with an error as blocked and done as idle, as it reports to
// its parent and the parent's done is the news.
function kidStatus(k, pane) {
  if (pane) return pane.status;
  return k.status === "error" ? "blocked" : k.status === "done" ? "idle" : k.status ?? null;
}

// The live sub-agents of `address`, depth first: the hc terminals it started,
// such as the workers of the herd skill. `depth` is 0 for its own children; a
// kept one has the `pane` and `space` that show it.
function kidsOf(children, address, paneOf, spaceOf, depth = 0) {
  return (children.get(address) ?? []).flatMap((k) => {
    const pane = paneOf.get(k.address);
    return [
      { terminal: k.address, pane: pane?.pane ?? null, space: pane ? spaceOf.get(pane.tab) ?? null : null, title: k.name || k.template || k.program?.name || k.address, status: kidStatus(k, pane), program: k.program ?? null, depth, selected: false },
      ...kidsOf(children, k.address, paneOf, spaceOf, depth + 1),
    ];
  });
}

// The rows of a space: one per agent, or with no agent its first terminal, or
// with no terminal the space itself, so a click always reaches it. A shell
// beside an agent gets no row.
function entriesOf(s, own) {
  const agents = own.filter((p) => p.terminal && (p.program?.agent || p.status));
  const first = own.find((p) => p.terminal) ?? null;
  return (agents.length ? agents : [first]).map((p) => ({
    key: p?.pane ?? s.id,
    space: s.id,
    pane: p?.pane ?? null,
    terminal: p?.terminal ?? null,
    title: p ? sessionTitle(p) : s.name,
    status: p?.status ?? null,
    program: p?.program ?? null,
    first: p === first,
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
  const holds = (r) => e.cwd === r || e.cwd.startsWith(`${r}/`);
  let root = e.cwd;
  if (!s.named) root = e.first ? rootOf(e.cwd, s.name, home) : roots.find(holds) ?? e.cwd;
  return { key: `dir:${root}:${e.branch ?? ""}`, label: root === home ? "~" : root.split("/").pop() || root, path: root, machine: "" };
}

// Top-level items in list order: { group } for a repo, { place } for any other
// place. `sp`, `ps` and `ts` are the app's spaces, panes and terminals; `home`
// is the local home folder, with no trailing slash. Each agent session goes by
// its own live folder, not by its space. A place has `entries`, its rows, each
// with `kids`, its sub-agents; `status`, the most urgent of theirs; `key`,
// unique to the place, which the UI folds it by; `path`, where its new sessions
// start on `machine` ("" for this computer), null for none; and `selected` when
// the shown session is in it. A group's `path` is its main or master checkout,
// else its first; its "+" lists the repo's checkouts from there.
export function build(sp, ps, ts, home) {
  const src = `${home}/.local/src/`;
  const spaceOf = new Map();
  for (const s of sp) for (const tab of s.tabs ?? []) spaceOf.set(tab.id, s.id);
  const mine = new Map(sp.map((s) => [s.id, []]));
  for (const p of ps) mine.get(spaceOf.get(p.tab))?.push(p);
  const paneOf = new Map(ps.filter((p) => p.terminal).map((p) => [p.terminal, p]));
  const children = new Map();
  for (const t of ts) {
    if (!t.parent || t.state !== "live") continue;
    if (!children.has(t.parent)) children.set(t.parent, []);
    children.get(t.parent).push(t);
  }
  const all = sp.flatMap((s) => entriesOf(s, mine.get(s.id)));
  for (const e of all) e.kids = kidsOf(children, e.terminal, paneOf, spaceOf);
  // A sub-agent with a pane shows under its parent, not on a row of its own.
  const nested = new Set(all.flatMap((e) => e.kids.map((k) => k.terminal)));
  const entries = all.filter((e) => !nested.has(e.terminal));
  // A kept child can have a pane without an agent status or a session row.
  const active = sp.find((s) => s.active);
  const tab = active?.tabs?.find((x) => x.active)?.id;
  const shown = entries.flatMap((e) => [e, ...e.kids])
    .filter((e) => e.space === active?.id && (!e.pane || paneOf.get(e.terminal)?.tab === tab));
  const selected = shown.find((e) => paneOf.get(e.terminal)?.focused) ?? shown[0];
  if (selected) selected.selected = true;
  // The root folders of unnamed local spaces, home aside: a later terminal in one goes under it.
  const roots = sp.filter((s) => !s.named && !s.machine)
    .map((s) => rootOf(mine.get(s.id).find((p) => p.terminal)?.cwd || s.folder || null, s.name, home))
    .filter((r) => r && r !== home)
    .sort((a, b) => b.length - a.length);
  const byId = new Map(sp.map((s) => [s.id, s]));
  const items = [], groups = new Map(), places = new Map(), names = new Map();
  for (const e of entries) {
    const at = placeOf(e, byId.get(e.space), { src, home, roots });
    let place = places.get(at.key);
    if (!place) {
      place = { key: at.key, label: at.label, branch: null, path: at.path, machine: at.machine, entries: [] };
      places.set(at.key, place);
      let group = at.repo && groups.get(at.repo);
      if (at.repo && !group) {
        group = { key: at.repo, name: at.name, places: [] };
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
  for (const x of places.values()) {
    x.status = urgent(x.entries.flatMap((e) => [e.status, ...e.kids.map((k) => k.status)]));
    x.selected = x.entries.some((e) => e.selected || e.kids.some((k) => k.selected));
  }
  for (const g of groups.values()) {
    // Two owners with the same repo name show as owner/repo.
    g.label = names.get(g.name) > 1 ? g.key : g.name;
    g.path = (g.places.find((x) => x.label === "main" || x.label === "master") ?? g.places[0]).path;
    g.selected = g.places.some((x) => x.selected);
  }
  return items;
}

// The places of build's `items` in list order.
const placesOf = (items) => items.flatMap((i) => (i.group ? i.group.places : [i.place]));

// The local folders where sessions run, for the popup's open marks: a repo
// checkout or another folder, such as ~/.dotfiles, a primary clone outside src.
export const openFolders = (items) => placesOf(items).filter((x) => x.path && !x.machine).map((x) => x.path);
// The session and sub-agent rows in list order, each sub-agent after its parent.
const leavesOf = (items) => placesOf(items).flatMap((x) => x.entries.flatMap((e) => [e, ...e.kids]));

// The states that wait for the person, in the order nextWaiting prefers them.
const WAITING = ["blocked", "done"];

// How many sessions and sub-agents wait, by state, as counts gives them:
// [["blocked", 1], ["done", 3]], or [] for none.
export const waiting = (items) => counts(leavesOf(items).map((x) => x.status)).filter(([s]) => WAITING.includes(s));

// A session or sub-agent row's id: its terminal, else its key (a space with no terminal).
const idOf = (x) => x.terminal ?? x.key;

// The session or sub-agent `row` to show next: the first blocked one after the
// shown one in list order, wrapping, else the first done one. Never the shown
// one itself; null when no other row waits. Pass the returned `jump` to the
// next call: terminal.peek shows a sub-agent with no pane but leaves the shown
// session as it was, so while that session is still the shown one, the next
// call starts after the row that the jump went to.
export function nextWaiting(items, jump = null) {
  const leaves = leavesOf(items);
  const shown = leaves.find((x) => x.selected) ?? null;
  const shownId = shown && idOf(shown);
  const last = jump && jump.shown === shownId ? leaves.findIndex((x) => idOf(x) === jump.row) : -1;
  const at = last >= 0 ? last : leaves.indexOf(shown);
  const after = [...leaves.slice(at + 1), ...leaves.slice(0, Math.max(at, 0))].filter((x) => x !== shown);
  const row = WAITING.map((s) => after.find((x) => x.status === s)).find(Boolean) ?? null;
  // pane.focus makes a row with a pane the shown one.
  return { row, jump: row && { shown: row.pane ? idOf(row) : shownId, row: idOf(row) } };
}

// The space ids in list order, a kept sub-agent's after its parent's, then any
// other space in the app's order.
export const listOrder = (items, sp) => [...new Set([
  ...placesOf(items).flatMap((x) => x.entries.flatMap((e) => [e.space, ...e.kids.map((k) => k.space).filter(Boolean)])),
  ...sp.map((s) => s.id),
])];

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

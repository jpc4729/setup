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

const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
// The most urgent state: blocked > done > working > idle, null for none.
export const urgent = (states) => states.reduce((a, s) => ((RANK[s] ?? 0) > (RANK[a] ?? 0) ? s : a), null);

// The folder an unnamed space reads as: the app names it after the repo or
// folder of its first terminal, so it is the first folder of `cwd` below `home`
// with that name (a repo such as atlas/atlas/models keeps its root), else `cwd`
// itself (null with none).
function rootOf(cwd, name, home) {
  if (!cwd) return null;
  const parts = cwd.split("/");
  const at = parts.indexOf(name, cwd.startsWith(`${home}/`) ? home.split("/").length : 1);
  return at > 0 ? parts.slice(0, at + 1).join("/") : cwd;
}

// Top-level items in list order: { group } for a repo, { space } for any other
// space. `home` is the local home folder, with no trailing slash. A space
// belongs to the repo of its first terminal's live folder, as the shipped mods
// take it, and only a space on this computer has one. A row is one space, or
// all the unnamed local spaces that each have a session and read the same:
// `members` are its spaces, `s` the one it stands for (the active one, else
// the first), `status` the most urgent of theirs, `key` unique to the row and
// `path` the folder its first space reads as (null when it has none). A
// group's `path` is where its new sessions start, in the space of its row `home`.
export function build(sp, ps, home) {
  const src = `${home}/.local/src/`;
  const spaceOf = new Map();
  for (const s of sp) for (const tab of s.tabs ?? []) spaceOf.set(tab.id, s.id);
  const mine = new Map(sp.map((s) => [s.id, []]));
  for (const p of ps) mine.get(spaceOf.get(p.tab))?.push(p);
  const items = [], groups = new Map(), names = new Map(), rows = [], byKey = new Map();
  for (const s of sp) {
    const own = mine.get(s.id);
    const cwd = own.find((p) => p.terminal && p.cwd)?.cwd || s.folder;
    const parts = !s.machine && cwd?.startsWith(src) ? cwd.slice(src.length).split("/") : [];
    const repo = parts[0] && parts[1] && parts[2] ? `${parts[0]}/${parts[1]}` : null;
    const sessions = own.filter((p) => p.terminal && (p.program?.agent || p.status)).map((p) => ({
      pane: p.pane,
      status: p.status,
      focused: p.focused,
      active: Boolean(s.active),
      title: sessionTitle(p),
    }));
    const space = { s, members: [s], sessions, folder: repo ? parts[2] : null, path: s.named ? cwd || null : rootOf(cwd, s.name, home), branch: own.find((p) => p.terminal && p.branch)?.branch ?? s.branch };
    // Unnamed local spaces that read the same share a row. A space with no
    // session keeps its own row: on a shared row, a click could not reach it.
    const merges = !s.named && sessions.length > 0 && !s.machine;
    // The key: what a row that can merge reads as, its checkout in a repo, else
    // its root folder and branch; any other row's own space. The UI folds a row by it.
    space.key = !merges ? `id:${s.id}` : repo ? `repo:${repo}/${space.folder}` : `dir:${space.path}\0${space.branch ?? ""}`;
    const shared = merges && byKey.get(space.key);
    if (shared) {
      shared.members.push(s);
      shared.sessions.push(...sessions);
      continue;
    }
    if (merges) byKey.set(space.key, space);
    rows.push(space);
    if (!repo) { items.push({ space }); continue; }
    let group = groups.get(repo);
    if (!group) {
      group = { key: repo, name: parts[1], spaces: [] };
      groups.set(repo, group);
      items.push({ group });
      names.set(parts[1], (names.get(parts[1]) ?? 0) + 1);
    }
    group.spaces.push(space);
  }
  for (const x of rows) {
    x.s = x.members.find((m) => m.active) ?? x.members[0];
    x.status = urgent(x.members.map((m) => m.status));
  }
  for (const g of groups.values()) {
    // Two owners with the same repo name show as owner/repo.
    g.label = names.get(g.name) > 1 ? g.key : g.name;
    // New sessions start in the primary clone, named after the default branch, else in the first checkout.
    g.home = g.spaces.find((x) => x.folder === "main" || x.folder === "master") ?? g.spaces[0];
    g.path = `${src}${g.key}/${g.home.folder}`;
  }
  return items;
}

// The space ids in list order.
export const listOrder = (items) => items.flatMap((i) => (i.group ? i.group.spaces : [i.space]).flatMap((x) => x.members.map((m) => m.id)));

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

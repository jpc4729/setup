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

// Top-level items in list order: { group } for a repo, { space } for any other
// space. `src` is the local "~/.local/src/" with its trailing slash. A space
// belongs to the repo of its first terminal's live folder, as the shipped mods
// take it, and only a space on this computer has one.
export function build(sp, ps, src) {
  const spaceOf = new Map();
  for (const s of sp) for (const tab of s.tabs ?? []) spaceOf.set(tab.id, s.id);
  const mine = new Map(sp.map((s) => [s.id, []]));
  for (const p of ps) mine.get(spaceOf.get(p.tab))?.push(p);
  const items = [], groups = new Map(), names = new Map();
  for (const s of sp) {
    const own = mine.get(s.id);
    const cwd = own.find((p) => p.terminal && p.cwd)?.cwd || s.folder;
    const parts = !s.machine && cwd?.startsWith(src) ? cwd.slice(src.length).split("/") : [];
    const repo = parts[0] && parts[1] && parts[2] ? `${parts[0]}/${parts[1]}` : null;
    const sessions = own.filter((p) => p.terminal && (p.program?.agent || p.status)).map((p) => ({
      pane: p.pane,
      status: p.status,
      focused: p.focused,
      title: sessionTitle(p),
    }));
    const space = { s, sessions, folder: repo ? parts[2] : null, branch: own.find((p) => p.terminal && p.branch)?.branch ?? s.branch };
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
  // Two owners with the same repo name show as owner/repo.
  for (const g of groups.values()) g.label = names.get(g.name) > 1 ? g.key : g.name;
  return items;
}

// The space ids in list order.
export const listOrder = (items) => items.flatMap((i) => (i.group ? i.group.spaces.map((x) => x.s.id) : [i.space.s.id]));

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

// The recently closed sessions of the repo-spaces sidebar, with no UI and no
// herdr import, so that node can test it.

import { sessionId, ownerHint } from "./model.js";
import { HISTORY_ICON } from "./menus.js";

/** @import { Item, Saved, Terminal } from "./model.js" */
/** @import { MenuItem, MenuLine } from "./menus.js" */
/** @typedef {{terminal: string, tool: string, title: string, cwd: string, path: string, repo: string, checkout: string, activeAt: number}} Live */
/** @typedef {{id: string, folder: string, home: string}} Identity */
/** @typedef {Live & Identity & {profile: string, verification: "unknown" | "verified" | "withdrawn", pid: number, created: number, tried: boolean, idAt: number, generation: symbol}} Tracked */
/** @typedef {ReturnType<typeof closedRecord> & {reopened?: {by: string, at: number}}} Closed */

// Recently closed sessions: Claude, Codex and agy ones that resume as a saved
// session does. A live Claude names its session ID in <config
// home>/sessions/<pid>.json; a live Codex or agy names one only when it was
// resumed, in its arguments, so a closed one is matched by its last activity.
const CLOSED_PER_REPO = 30;
const CLOSED_FOR = 7 * 24 * 60 * 60_000;
const CLOSED_SHOWN = 5;
// How far, in ms, a saved session's activity may lie outside the minute that
// its age names and still be the closed session's own last state change.
const ACTIVITY_SLACK = 60_000;
export const CLOSED_HEADER = "Recently closed";
// The tool of workbench --list sessions that each followed program runs, by its key in Herdr's program table.
/** @type {Record<string, string>} */
const TOOLS = { claude: "claude", codex: "codex", antigravity: "agy" };

// The live Claude, Codex and agy sessions in local places of the sidebar's
// `items` (see build), by terminal: { terminal, tool, title, cwd, path, repo,
// checkout, activeAt }, with `cwd` its live folder, `path` its place's folder,
// `repo` its repo group's key, null outside one, `checkout` its label, and
// `activeAt` when its state last changed, from `since` (each agent terminal's
// AgentInfo.since), else null.
/** @param {Item[]} items @param {Map<string, number>} [since] */
export function liveSessions(items, since = new Map()) {
  /** @type {Map<string, Live>} */
  const live = new Map();
  for (const { group, place } of items) {
    for (const x of group?.places ?? [place]) {
      if (!x.path || x.machine) continue;
      for (const e of x.entries) {
        const tool = TOOLS[e.program?.key];
        if (!e.terminal || !tool) continue;
        live.set(e.terminal, { terminal: e.terminal, tool, title: e.title, cwd: e.cwd, path: x.path, repo: group?.key ?? null, checkout: x.label, activeAt: since.get(e.terminal) ?? null });
      }
    }
  }
  return live;
}

// The tracked sessions after a render that found `live` (see liveSessions):
// `gone`, those of `before` whose terminal runs no such session in any space
// now, as when their space closed or their agent exited, and `tracked`, the
// live ones, each with the session ID, config home, launch folder, lookup
// state (see sessionIds) and `idAt`, when that lookup started, that `before`
// had for its terminal. A Claude whose state changed, as on a /clear, which
// starts another session, is looked up again (`tried` false). A session that
// moves to another space keeps its terminal, so it stays. `before` is null on
// the first render, which closes none.
/** @param {Map<string, Tracked>} before @param {Map<string, Live>} live @param {Map<string, Terminal>} [raw] */
export function trackSessions(before, live, raw = new Map()) {
  const gone = before ? [...before.values()].filter((s) => !live.has(s.terminal)) : [];
  /** @type {Map<string, Tracked>} */
  const tracked = new Map();
  for (const [terminal, s] of live) {
    const last = before?.get(terminal);
    const t = raw.get(terminal);
    const pid = t?.foreground?.pid ?? null, created = t?.created_ms ?? null;
    const was = last?.tool === s.tool && last.pid === pid && last.created === created ? last : null;
    // A lookup may finish after the terminal changed tool, changed state
    // or disappeared and came back with the same address and no timestamp.
    const generation = was && was.activeAt === s.activeAt ? was.generation : Symbol();
    // A status change alone cannot move a Codex process to another account.
    // Claude can start a new conversation with /clear at the same PID.
    const prior = s.tool === "claude" && was?.verification === "verified" && was.generation !== generation ? null : was;
    const { id = null, home = null, folder = null, profile = null, verification = "unknown", tried = false, idAt = null } = prior ?? {};
    tracked.set(terminal, { ...s, id, home, folder, profile, verification, pid, created, idAt, generation, tried: tried && (s.tool !== "claude" || was.activeAt === s.activeAt) });
  }
  return { tracked, gone };
}

// Match the profile names of workbench --list sessions. An argv alone
// cannot distinguish a resumed Codex thread in two different homes.
/** @param {string} tool @param {string} home */
export function lookupProfile(tool, home) {
  if (tool === "agy") return "agy";
  if (tool !== "claude" || !home) return null;
  const name = home.split("/").pop();
  if (name === ".claude") return "default";
  return name === ".claude-default" ? home : name.replace(/^\.claude-/, "");
}

/** @param {{tool: string, profile: string, id: string}} s */
export const sessionKey = (s) => `${s.tool}:${s.profile}:${s.id}`;

// The ID a resumed Codex (`codex … resume <id>`) or agy (`agy …
// --conversation <id>`) runs, from its arguments `argv`, else null.
/** @param {string[]} argv */
function resumedId(argv) {
  const program = argv[0]?.split("/").pop();
  const flag = program === "codex" ? "resume" : program === "agy" ? "--conversation" : null;
  const at = flag ? argv.indexOf(flag) : -1;
  const id = at < 0 ? null : argv[at + 1];
  return id && !id.startsWith("-") ? id : null;
}

// Resolve resume arguments here so prompts and other private arguments never
// enter a command line. Claude's ID can change with /clear at the same PID.
/** @param {Tracked[]} asked @param {Terminal[]} ts */
export function sessionLookups(asked, ts) {
  const raw = new Map(ts.map((t) => [t.address, t]));
  /** @type {Map<string, Identity>} */
  const ids = new Map();
  const args = [];
  for (const { terminal, tool } of asked) {
    const t = raw.get(terminal);
    const { pid, argv, name } = t?.foreground ?? {};
    if (t?.state !== "live" || t.machine || (t.program?.key && TOOLS[t.program.key] !== tool)
      || !Number.isSafeInteger(pid) || pid < 1 || (name && name !== tool)
      || !Array.isArray(argv) || !argv.every((a) => typeof a === "string") || argv[0]?.split("/").pop() !== tool) {
      args.push(terminal, "");
    } else if (tool === "claude") {
      args.push(terminal, String(pid));
    } else {
      const id = resumedId(argv);
      if (id) ids.set(terminal, { id, home: null, folder: null });
    }
  }
  return { ids, args };
}

// Every live terminal on this computer that runs Claude, Codex or agy, among
// `ts` (terminals()), sub-agents' child terminals and those of no shown space
// too: { terminal, tool, cwd, id }, with `id` the session ID that `tracked`
// (see trackSessions) knows for it, else null.
/** @param {Terminal[]} ts @param {Map<string, Tracked>} tracked */
export function toolTerminals(ts, tracked) {
  return ts.filter((t) => t.state === "live" && !t.machine && TOOLS[t.program?.key]).map((t) => ({
    ...(t.parent ? { child: true } : {}),
    terminal: t.address, tool: TOOLS[t.program.key], cwd: t.cwd ?? null, id: tracked.get(t.address)?.id ?? null,
  }));
}

// What SESSION_IDS's lines name of each live session, by terminal: { id,
// home, folder } for a Claude, from its "claude" line (terminal, "claude",
// config home, session ID and launch folder), else { id } for a resumed Codex
// or agy, from its "argv" line (terminal, "argv" and its foreground arguments).
/** @param {string} out */
export function sessionIds(out) {
  /** @type {Map<string, Identity>} */
  const ids = new Map();
  const ambiguous = new Set();
  for (const line of out.split("\n")) {
    const [terminal, kind, ...rest] = line.split("\t");
    if (!terminal) continue;
    if (kind === "argv") {
      const id = resumedId(rest);
      if (id && !ids.has(terminal)) ids.set(terminal, { id, home: null, folder: null });
      continue;
    }
    const [home, id, cwd, extra] = rest;
    if (kind !== "claude" || extra !== undefined || !id || !home?.startsWith("/") || !cwd?.startsWith("/")) continue;
    if (ids.has(terminal)) ambiguous.add(terminal);
    ids.set(terminal, { id, home, folder: cwd });
  }
  for (const terminal of ambiguous) ids.delete(terminal);
  return ids;
}

// One batch of terminal/PID pairs. Ask hc only when the PID is empty.
export const SESSION_IDS = `while (( $# >= 2 )); do
  t=$1 pid=$2
  shift 2
  if [[ -z $pid ]]; then
    j=$(hc get "$t" --json 2>/dev/null) || continue
    jq -r --arg t "$t" '[$t, "argv"] + (.foreground.argv // []) | @tsv' <<< "$j" 2>/dev/null
    pid=$(jq -r '.foreground.pid // empty' <<< "$j" 2>/dev/null)
  fi
  [[ $pid == <1-> ]] || continue
  for f in $HOME/.claude(|-*)/sessions/$pid.json(N); do
    jq -r --arg t "$t" --arg h "\${f:h:h}" '[$t, "claude", $h, .sessionId, .cwd] | @tsv' "$f" 2>/dev/null
  done
done`;

// The age of a saved session in minutes, as workbench gives it below an hour ("2m"), else null.
/** @param {string} age */
const ageMinutes = (age) => {
  const m = /^(\d+)m$/.exec(age ?? "");
  return m ? Number(m[1]) : null;
};

// Whether the folder `cwd` is `folder` or below it; an unknown one could be.
/** @param {string} cwd @param {string} folder */
const within = (cwd, folder) => !cwd || cwd === folder || cwd.startsWith(`${folder}/`);

// Whether the saved session `s`, listed at `now`, was last active at `at`,
// within a minute, while workbench gives its age in minutes.
/** @param {Saved} s @param {number} now @param {number} at */
function activeAt(s, now, at) {
  const m = ageMinutes(s.age);
  return m !== null && at >= now - (m + 1) * 60_000 - ACTIVITY_SLACK && at <= now - m * 60_000 + ACTIVITY_SLACK;
}

// A Claude ID is only valid after its last state change because /clear
// starts a new conversation. A fresh Codex or agy can match by activity,
// but time cannot disambiguate two accounts holding the same thread.
/** @param {Saved[]} list @param {Tracked} snap @param {Set<string>} [known] @param {ReturnType<typeof toolTerminals>} [others] @param {number} [now] */
export function closedRow(list, snap, known = new Set(), others = [], now = Date.now()) {
  if (snap.verification === "withdrawn") return null;
  // Another home can own the only visible copy while the resumed one is
  // still locked or outside its account’s listing limit.
  if (snap.tool === "codex" && snap.id && !snap.profile) return null;
  const rows = list.filter((s) => s.tool === snap.tool && (!snap.profile || s.profile === snap.profile) && (snap.tool !== "claude" || s.kind === "r"));
  /** @type {Saved[]} */
  let found;
  if (snap.id) {
    if (snap.tool === "claude" && Number.isFinite(snap.activeAt) && !(snap.idAt >= snap.activeAt)) return null;
    found = rows.filter((s) => sessionId(s) === snap.id && (!snap.home || s.target.startsWith(`${snap.home}/`)));
  } else {
    if (snap.tool === "claude" || !Number.isFinite(snap.activeAt)) return null;
    found = rows.filter((s) => activeAt(s, now, snap.activeAt) && !known.has(sessionKey({ ...s, id: sessionId(s) })));
    if (found.length === 1 && rows.some((s) => s !== found[0] && sessionId(s) === sessionId(found[0]))) return null;
  }
  if (found.length !== 1) return null;
  // Workbench can also list a running Codex or agy. A terminal still
  // resolving its ID could be the session that has just reopened.
  // Claude lists only inactive transcripts. An untracked child cannot
  // displace a verified transcript in its parent's folder.
  const exactClaude = snap.tool === "claude" && snap.verification === "verified";
  if (others.some((s) => s.tool === snap.tool && !s.id && !(exactClaude && s.child) && within(s.cwd, snap.cwd))) return null;
  return found[0];
}

// What the sidebar keeps of the closed session `snap` with its saved session
// `row`: what resumeArgs needs, its title, where it resumes, its place and when it closed.
/** @param {Saved} row @param {Tracked} snap @param {number} now */
export function closedRecord(row, snap, now) {
  return {
    id: snap.id ?? sessionId(row), kind: row.kind, target: row.target, tool: row.tool, profile: row.profile,
    title: row.title || snap.title, folder: row.folder || snap.folder || snap.cwd,
    path: snap.path, repo: snap.repo, checkout: snap.checkout, at: now,
  };
}

// The stored records of `list` that are well formed and closed in the last
// 7 days at `now`, newest first.
/** @param {unknown} list @param {number} now @returns {Closed[]} */
export function keptClosed(list, now) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((r) => typeof r?.id === "string" && typeof r.tool === "string" && typeof r.profile === "string" && typeof r.target === "string" && typeof r.folder === "string" && typeof r.path === "string" && Number.isFinite(r.at) && now - r.at < CLOSED_FOR)
    .sort((a, b) => b.at - a.at);
}

// `list` with `record` first, in place of any record of its session, at most
// CLOSED_PER_REPO per repo, or per folder outside a repo.
/** @param {Closed[]} list @param {Closed} record @param {number} now */
export function addClosed(list, record, now) {
  /** @type {Map<string, number>} */
  const count = new Map();
  const key = sessionKey(record);
  return keptClosed([record, ...keptClosed(list, now).filter((r) => sessionKey(r) !== key)], now).filter((r) => {
    const bucket = r.repo ?? r.path;
    count.set(bucket, (count.get(bucket) ?? 0) + 1);
    return count.get(bucket) <= CLOSED_PER_REPO;
  });
}

// `list` without the records of the sessions in `keys`, which are live again.
/** @param {Closed[]} list @param {Set<string>} keys */
export const dropLive = (list, keys) => list.filter((r) => !keys.has(sessionKey(r)));

// The newest records of `list` that a menu shows: those of the folder `path`, or of the repo `repo`.
/** @param {Closed[]} list @param {{path?: string, repo?: string}} scope */
export function closedIn(list, { path = null, repo = null }) {
  const records = [];
  for (const r of list) {
    if (path ? r.path !== path : r.repo !== repo) continue;
    records.push(r);
    if (records.length === CLOSED_SHOWN) break;
  }
  return records;
}

// How long ago `at` (ms) was at `now`, as workbench gives a saved session's age: "now", "12m", "3h" or "2d".
/** @param {number} at @param {number} now */
function shortAgo(at, now) {
  const min = Math.floor((now - at) / 60_000);
  if (min < 1) return "now";
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

// The menu items of the closed sessions `records`: each resumes its session,
// with its age as its meta, after its checkout's label on a `repo` row's
// menu. One whose folder is in `missing` is off with the reason "folder removed".
/** @param {Closed[]} records @param {{now: number, missing?: Set<string>, repo?: boolean}} options @returns {MenuItem[]} */
export function closedItems(records, { now, missing = new Set(), repo = false }) {
  return records.map(/** @returns {MenuItem} */ (r) => {
    const age = shortAgo(r.at, now);
    const owner = ownerHint(r.profile, r.tool);
    const removed = missing.has(r.folder);
    const tip = removed ? `${r.folder} was removed` : `Resume “${r.title}”${owner ? ` in ${owner}` : ""} in a new space`;
    return [`closed:${sessionKey(r)}`, r.title, HISTORY_ICON, { enabled: !removed, busy: false, tip, hint: removed ? "folder removed" : repo ? `${r.checkout} · ${age}` : age }];
  });
}

// A menu's `items` with the group of `closed` (see closedItems) under its
// header after their first group, the starts; none when `closed` is empty.
/** @param {MenuItem[]} items @param {MenuItem[]} closed @returns {MenuLine[]} */
export function withClosed(items, closed) {
  if (!closed.length) return items;
  const at = items.includes(null) ? items.indexOf(null) : items.length;
  return [...items.slice(0, at), null, CLOSED_HEADER, ...closed, ...items.slice(at)];
}

// Follow live sessions, resolve their IDs and resume saved or recently closed sessions.
import { agents, appHome, checking, exec, home, machines, notify, run, terminals } from "herdr";
import { liveSessionKey, resumeArgs, savedDeadline, savedDue, savedSessions, SAVED_MAX } from "./model.js";
import {
  liveSessions, trackSessions, toolTerminals, sessionLookups, sessionIds, SESSION_IDS, closedRow, closedRecord, keptClosed,
  addClosed, dropLive, closedIn, lookupProfile, sessionKey,
} from "./closed.js";
import { errorText, withWarningIcon } from "./menus.js";

/** @import { Context } from "gpui-kit" */
/** @import { Closed, Tracked } from "./closed.js" */
/** @import { Item, Place, Resume, Saved, SavedState, Terminal } from "./model.js" */
/** @typedef {Parameters<typeof closedIn>[1]} HistoryScope */
/** @typedef {{tool: string, profile: string, id: string, pid: number, created_ms: number}} Verification */

// Herdr exposes core terminal records without declaring their hc fields.
export const terminalList = () => /** @type {Terminal[]} */ (terminals());

// The private batch uses the same rows as workbench --list sessions, in
// newest-first order within each exact folder. A folder can have no rows.
/** @param {Set<string>} paths */
async function listSessions(paths) {
  const r = await exec("zsh", ["-f", `${home()}/.local/bin/workbench-data.zsh`, "sessions-batch", ...paths]);
  if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || `workbench exited with ${r.code}`);
  /** @type {Map<string, Saved[]>} */
  const lists = new Map();
  for (const row of savedSessions(r.stdout, Infinity)) {
    if (!lists.has(row.folder)) lists.set(row.folder, []);
    lists.get(row.folder).push(row);
  }
  return lists;
}

// Resumes the saved session `s`, a row of workbench --list sessions or a
// recently closed record, in `folder` in a new space.
/** @param {string} folder @param {Resume} s */
export const resumeSaved = (folder, s) => run("space.new", { folder, machine: "", argv: resumeArgs(s, `${home()}/.local/bin/workbench`) });

// The recently closed sessions, as keptClosed and addClosed keep them.
// Other windows share storage, so each change starts from what it holds now.
const CLOSED_KEY = "repos.closed";
/** @returns {Closed[]} */
function closedStore() {
  try { return JSON.parse(localStorage.getItem(CLOSED_KEY) ?? "[]"); } catch { return []; }
}
/** @param {Closed[]} list */
const saveClosed = (list) => localStorage.setItem(CLOSED_KEY, JSON.stringify(list));

// Marks the stored `record` as resumed by the copy `by`
// at `at`, or drops the mark when `at` is null. A new close of the session
// writes a new record, with no mark.
/** @param {Closed} record @param {string} by @param {number} at */
function markReopened(record, by, at) {
  const key = sessionKey(record);
  saveClosed(closedStore().map((r) => {
    if (r?.at !== record.at || sessionKey(r) !== key) return r;
    const { reopened: _, ...rest } = r;
    return at === null ? rest : { ...rest, reopened: { by, at } };
  }));
}

// Every shown copy gets the palette's command: the copy that claimed a run
// in REOPEN_KEY this recently (ms) answers it, and the others do nothing.
const REOPEN_KEY = "repos.reopen";
const REOPEN_CLAIM = 2_000;
// A resumed session's record leaves once it is live again. One whose resume
// never went live this long (ms) after its mark is offered again: several
// IDS_EVERY looks, so a live one whose ID came late is not offered twice.
const REOPEN_HIDE = 300_000;
/** @param {Closed} r @param {number} now */
const reopening = (r, now) => Boolean(r.reopened) && now - r.reopened.at < REOPEN_HIDE;

// A closed session is kept once workbench lists it, which it does only after
// its Claude process ended: these waits, in ms, before each look.
const CLOSE_LOOKS = [2_000, 5_000, 10_000];
// Live sessions look up their session ID again this often, besides a Claude's after each change of its state.
export const IDS_EVERY = 60_000;
const localReady = () => !checking() && machines().some((m) => m.name == null && m.layout === "ready");

// Older terminal records can lack a PID or creation time. When available,
// both must still match the process the helper identified.
/** @param {Tracked} s @param {Verification} v */
function verifiedFor(s, v) {
  return v?.tool === s.tool && typeof v.profile === "string" && v.profile && typeof v.id === "string" && v.id
    && Number.isSafeInteger(v.pid) && v.pid > 0 && (!s.pid || s.pid === v.pid)
    && Number.isSafeInteger(v.created_ms) && v.created_ms > 0 && (!s.created || s.created === v.created_ms);
}

// The folders among `folders` that are gone.
/** @param {string[]} folders */
async function missingOf(folders) {
  const r = await exec("zsh", ["-fc", 'for d; do [[ -d $d ]] || print -r -- "$d"; done', "zsh", ...folders]);
  return new Set(r.stdout.split("\n").filter(Boolean));
}

export class SessionHistory {
  /** @param {string} copyId */
  constructor(copyId) {
    this.copyId = copyId;
    /** @type {Map<string, SavedState>} */
    this.saved = new Map(); // each place key with Saved sessions on to its last load: savedDue's state, with `list` and `error`
    /** @type {{paths: Set<string>, result: Promise<Map<string, Saved[]>>}} */
    this.listing = null;
    this.staleAt = Infinity; // when a shown list of saved sessions is due again
    /** @type {Map<string, Tracked>} */
    this.tracked = null; // the live sessions by terminal, as trackSessions gives them, null before the first render
    this.resolving = false; // whether a lookup of their session IDs runs
    /** @type {Map<string, symbol>} */
    this.recoverable = new Map(); // last observed local root agents, even before they have an ID
    /** @type {Map<string, Tracked | null>} */
    this.pending = new Map(); // latest recovery request per terminal, null for a close
    this.saving = false;
    this.retried = false;
    this.warned = false;
    /** @type {{scope: HistoryScope, records: Closed[]}} */
    this.history = null; // only a repo or checkout menu shows recently closed sessions
    /** @type {Set<string>} */
    this.missing = new Set(); // the folders of the open menu's closed sessions that are gone
  }

  /** @param {Item[]} items @param {Context} cx @param {Terminal[]} [ts] @param {import("herdr").AgentInfo[]} [reports] */
  refresh(items, cx, ts, reports) {
    this.followClosed(items, cx, ts, reports);
    if (this.history) this.showHistory(this.history.scope, cx);
    this.staleAt = Infinity;
  }

  // A resume argument can omit the account. Hide possible
  // matches while it runs. Only a known owner can retire a stored record.
  /** @param {number} now */
  availableClosed(now) {
    const unknown = new Set();
    for (const s of this.tracked?.values() ?? []) {
      if (s.id && !s.profile) unknown.add(`${s.tool}:${s.id}`);
    }
    return keptClosed(closedStore(), now).filter((r) => !reopening(r, now) && !unknown.has(`${r.tool}:${r.id}`));
  }

  // Replace the records on each open or redraw so a click keeps the snapshot
  // its row showed. Reuse the folder check while the menu and folders match.
  /** @param {HistoryScope | null} scope @param {Context | null} cx */
  showHistory(scope, cx) {
    if (!scope) {
      this.history = null;
      return;
    }
    const now = Date.now();
    const records = closedIn(this.availableClosed(now), scope);
    const last = this.history;
    if (last?.scope === scope && last.records.length === records.length && records.every((r, i) => r.folder === last.records[i].folder)) {
      last.records = records;
      return;
    }
    const history = { scope, records };
    this.history = history;
    this.missing = new Set();
    if (!records.length) return;
    cx.spawn(async (cx) => {
      // If the check fails, leave the items on. Resume reports the error.
      let missing;
      try { missing = await missingOf(records.map((r) => r.folder)); } catch { return; }
      if (this.history !== history) return;
      this.missing = missing;
      cx.notify();
    });
  }

  // Collect one render's saved lists and any close checks due on this tick.
  // Detach the batch before I/O so later requests see a fresh listing.
  /** @param {string} path @param {Context} cx */
  async sessionsOf(path, cx) {
    if (!this.listing) {
      const paths = new Set();
      const result = cx.sleep(0).then(() => {
        this.listing = null;
        return listSessions(paths);
      });
      this.listing = { paths, result };
    }
    this.listing.paths.add(path);
    return (await this.listing.result).get(path) ?? [];
  }

  // Starts a load of the saved sessions of the place `x` when savedDue says so,
  // never in `herdr-app check`; a later load of the place wins over this one.
  /** @param {Place} x @param {Context} cx */
  loadSaved(x, cx) {
    const live = liveSessionKey(x.entries);
    const last = this.saved.get(x.key) ?? null;
    if (!checking() && savedDue(last, live, Date.now())) {
      const state = { list: last?.list ?? null, error: last?.error ?? null, at: last?.at ?? 0, live, loading: true };
      this.saved.set(x.key, state);
      cx.spawn(async (cx) => {
        let list = null, error = null;
        try { list = (await this.sessionsOf(x.path, cx)).slice(0, SAVED_MAX); } catch (e) { error = errorText(e); }
        if (this.saved.get(x.key) !== state) return;
        Object.assign(state, { list, error, loading: false, at: Date.now() });
        cx.notify();
      });
    }
    const state = this.saved.get(x.key);
    if (state) this.staleAt = Math.min(this.staleAt, savedDeadline(state));
    return state;
  }

  // Follows the live Claude, Codex and agy sessions of the sidebar's `items`
  // and starts to keep each one whose terminal no longer runs it in any
  // space; a Claude only with its session ID. Only once this computer's
  // layout is ready: before, its spaces look empty.
  /** @param {Item[]} items @param {Context} cx @param {Terminal[]} [ts] @param {import("herdr").AgentInfo[]} [reports] */
  followClosed(items, cx, ts, reports) {
    if (!localReady()) return;
    if (this.saved.size) {
      const open = new Set(items.flatMap(({ group, place }) => group?.places ?? [place]).map((x) => x.key));
      for (const key of this.saved.keys()) if (!open.has(key)) this.saved.delete(key);
    }
    const since = new Map((reports ?? agents()).map((a) => [a.address, a.since]));
    ts ??= terminalList();
    const raw = new Map(ts.map((t) => [t.address, t]));
    const { tracked, gone } = trackSessions(this.tracked, liveSessions(items, since), raw);
    this.tracked = tracked;
    this.snapshot(cx, raw);
    for (const snap of gone) if (snap.id || snap.tool !== "claude") this.confirmClosed(snap, cx);
    if ([...tracked.values()].some((s) => !s.tried)) this.resolveIds(cx, false, ts);
  }

  // The helper checks keep and the foreground again with hc. Pass only
  // terminal and tool, never a guessed ID from Recently closed. A pane may
  // briefly disappear while moving, even though its agent is still live.
  /** @param {Context} cx @param {Map<string, Terminal>} raw @param {boolean} [all] */
  snapshot(cx, raw, all = false) {
    if (!this.tracked || (!this.tracked.size && !this.recoverable.size && !this.pending.size)) return;
    if (appHome() !== `${home()}/.config/herdr-app`) return;
    // Give failed addresses one dedicated retry. A persistent failure must
    // leave the following timer free to check the other terminals again.
    const retry = all && this.pending.size > 0 && !this.retried;
    if (all) this.retried = retry;
    let changed = false;
    for (const [terminal, s] of this.tracked) {
      const t = raw.get(terminal);
      if (!t || t.machine || t.parent || t.keep === false || t.state !== "live") continue;
      if ((!all || retry) && this.recoverable.get(terminal) === s.generation) continue;
      this.recoverable.set(terminal, s.generation);
      this.pending.set(terminal, s);
      changed = true;
    }
    for (const terminal of this.recoverable.keys()) {
      const t = raw.get(terminal);
      if (this.tracked.has(terminal) || (t?.state === "live" && !t.program?.shell)) continue;
      this.recoverable.delete(terminal);
      this.pending.set(terminal, null);
      changed = true;
    }
    if (this.saving || !this.pending.size || (!changed && !all)) return;
    this.saving = true;
    cx.spawn(async (cx) => {
      try { await this.saveSnapshots(cx); } finally { this.saving = false; }
    });
  }

  // Serialize batches. A change while one runs replaces any queued
  // request for that terminal. Coalesce bursts of agent state reports.
  /** @param {Context} cx */
  async saveSnapshots(cx) {
    while (this.pending.size && localReady()) {
      const batch = this.pending;
      this.pending = new Map();
      const args = [...batch].map(([terminal, s]) => `${terminal}:${s?.tool ?? "none"}`);
      let failed = new Set(batch.keys());
      try {
        const r = await exec("python3", ["-I", `${home()}/.local/bin/workbench-recovery.py`, "snapshot", "--report", ...args]);
        /** @type {{failed: string[], verified: Record<string, Verification>}} */
        const report = JSON.parse(r.stdout || "{}");
        if (r.code === 0) failed.clear();
        else if (Array.isArray(report?.failed) && report.failed.length && report.failed.every((t) => batch.has(t))) failed = new Set(report.failed);
        if (report?.verified && localReady()) this.acceptVerified(batch, failed, report.verified, cx);
        if (r.code !== 0) throw new Error(r.stderr.trim() || `Recovery exited with ${r.code}`);
        this.warned = false;
        this.retried = false;
      } catch (e) {
        // Retry with any newer changes, or on the ID timer if none.
        const queued = this.pending.size;
        for (const t of failed) if (!this.pending.has(t)) this.pending.set(t, batch.get(t));
        if (!this.warned) notify(withWarningIcon({ title: "Couldn't save sessions for recovery", body: errorText(e), level: "warning" }));
        this.warned = true;
        if (!queued) return;
      }
      await cx.sleep(2_000);
    }
  }

  /** @param {Map<string, Tracked | null>} batch @param {Set<string>} failed @param {Record<string, Verification>} verified @param {Context} cx */
  acceptVerified(batch, failed, verified, cx) {
    const idAt = Date.now();
    let changed = false;
    for (const [terminal, request] of batch) {
      const s = this.tracked.get(terminal);
      if (!request || s?.generation !== request.generation || this.pending.has(terminal) || failed.has(terminal)) continue;
      const v = verified[terminal];
      if (!verifiedFor(s, v)) {
        // A successful probe can withdraw an earlier identity at the same PID.
        // Do not infer a replacement from the old argv or from the listing age.
        if (s.verification === "verified") {
          Object.assign(s, { verification: "withdrawn", id: null, profile: null, home: null, folder: null, idAt: null });
        }
        continue;
      }
      if (s.id !== v.id || s.profile !== v.profile) Object.assign(s, { folder: null, home: null });
      Object.assign(s, { verification: "verified", id: v.id, profile: v.profile, idAt });
      changed = true;
    }
    if (changed) this.removeLive(cx);
  }

  /** @param {Context} cx */
  removeLive(cx) {
    const now = Date.now();
    const list = keptClosed(closedStore(), now);
    const keys = new Set();
    for (const s of this.tracked.values()) {
      if (s.id && s.profile) keys.add(sessionKey(s));
    }
    const kept = dropLive(list, keys);
    if (kept.length !== list.length) saveClosed(kept);
    if (!this.history) return;
    const { scope, records } = this.history;
    const next = closedIn(this.availableClosed(now), scope);
    if (records.length !== next.length || next.some((r, i) => sessionKey(r) !== sessionKey(records[i]))) cx.notify();
  }

  // Looks up the session ID of each tracked session not yet looked up since
  // its last change, or of every one when `all`, then drops the closed
  // records of the sessions that are live again. A session whose state
  // changed during the lookup is looked up again.
  /** @param {Context} cx @param {boolean} all @param {Terminal[]} [ts] @returns {void} */
  resolveIds(cx, all = false, ts) {
    if (!localReady()) return;
    if (all) {
      ts ??= terminalList();
      this.snapshot(cx, new Map(ts.map((t) => [t.address, t])), true);
    }
    if (this.resolving || !this.tracked?.size) return;
    const asked = [...this.tracked.values()].filter((s) => all || !s.tried);
    if (!asked.length) return;
    const { ids, args } = sessionLookups(asked, ts ?? terminalList());
    this.resolving = true;
    cx.spawn(async (cx) => {
      const idAt = Date.now();
      if (args.length) {
        let out;
        // A failed helper leaves the IDs found in the terminal records intact.
        try { out = (await exec("zsh", ["-c", SESSION_IDS, "zsh", ...args])).stdout; } catch { out = ""; }
        for (const [terminal, id] of sessionIds(out)) ids.set(terminal, id);
      }
      this.resolving = false;
      for (const { terminal, generation } of asked) {
        const s = this.tracked.get(terminal);
        if (s?.generation !== generation) continue;
        s.tried = true;
        const match = ids.get(terminal);
        const profile = lookupProfile(s.tool, match?.home);
        if (s.verification === "withdrawn" || (s.verification === "verified" && (s.id !== match?.id || s.profile !== profile))) continue;
        Object.assign(s, { id: null, home: null, folder: null, profile, idAt }, match);
      }
      if (localReady()) this.removeLive(cx);
      if ([...this.tracked.values()].some((s) => !s.tried)) this.resolveIds(cx);
    });
  }

  // Keeps the closed session `snap` once workbench lists it as a saved
  // session of its folder (see closedRow), which for a Claude is once it
  // ended, unless it is live again here by then. One never listed, such as
  // one with no prompt, or never told apart from another, is not kept; nor
  // one without an ID while another terminal runs its tool there.
  /** @param {Tracked} snap @param {Context} cx */
  confirmClosed(snap, cx) {
    // A later close can finish its listing first. Order by the close event.
    const closedAt = Date.now();
    cx.spawn(async (cx) => {
      for (const wait of CLOSE_LOOKS) {
        await cx.sleep(wait);
        if (!localReady()) continue;
        let rows;
        try { rows = await this.sessionsOf(snap.folder ?? snap.cwd, cx); } catch { continue; }
        if (!localReady() || !rows.length) continue;
        // The listing can outlive a resume, its ID lookup or the local layout.
        const now = Date.now();
        const live = [...this.tracked.values()];
        const list = keptClosed(closedStore(), now);
        const known = new Set([...list, ...live].filter((s) => s.id && s.profile).map(sessionKey));
        const row = closedRow(rows, snap, known, [...live, ...toolTerminals(terminalList(), this.tracked)], now);
        if (!row) continue;
        const record = closedRecord(row, snap, closedAt);
        if (live.some((s) => s.tool === record.tool && s.id === record.id && (!s.profile || s.profile === record.profile))) return;
        if (list.some((r) => sessionKey(r) === sessionKey(record) && (r.at >= closedAt || reopening(r, now)))) return;
        saveClosed(addClosed(list, record, now));
        return cx.notify();
      }
    });
  }

  // Resumes the closed session `r` as a click on a saved session does. Its
  // record stays, marked and offered by no copy, until the session is live
  // again or closes again.
  /** @param {Closed} r @param {Context} cx */
  reopen(r, cx) {
    markReopened(r, this.copyId, Date.now());
    resumeSaved(r.folder, r);
    cx.notify();
  }

  // The palette's "Agents: Reopen last closed session": resumes the newest
  // closed session, unless its folder is gone. It marks the record before
  // the folder check, so that a second run skips it, and drops the mark when
  // the folder is gone or the check fails.
  /** @param {Context} cx */
  reopenLast(cx) {
    const now = Date.now(), by = this.copyId;
    /** @type {{by: string, at: number}} */
    let claim = null;
    try { claim = JSON.parse(localStorage.getItem(REOPEN_KEY) ?? "null"); } catch {}
    if (claim && claim.by !== by && now - claim.at < REOPEN_CLAIM) return;
    localStorage.setItem(REOPEN_KEY, JSON.stringify({ by, at: now }));
    const r = this.availableClosed(now)[0];
    if (!r) return notify({ title: "No recently closed session", body: "Claude, Codex and agy sessions you closed in the last 7 days show here.", level: "info" });
    markReopened(r, this.copyId, now);
    cx.spawn(async (cx) => {
      let gone = true;
      try {
        gone = (await missingOf([r.folder])).size > 0;
      } catch (e) {
        return notify({ title: `Couldn't reopen “${r.title}”`, body: errorText(e), level: "error" });
      } finally {
        if (gone) markReopened(r, null, null);
      }
      if (gone) return notify(withWarningIcon({ title: `Can't reopen “${r.title}”: folder removed`, body: r.folder, level: "warning" }));
      this.reopen(r, cx);
    });
  }

  // Resumes the closed session of the menu item `id` among `closed`, if it
  // is one; returns whether it was.
  /** @param {string} id @param {Closed[]} closed @param {Context} cx */
  chooseClosed(id, closed, cx) {
    const r = closed.find((x) => `closed:${sessionKey(x)}` === id);
    if (r) this.reopen(r, cx);
    return Boolean(r);
  }
}

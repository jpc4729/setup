import { checking, machines } from "herdr";
import { canAnalyze, request } from "./search.js";

/** @import { Context } from "gpui-kit" */
/** @import { Hit } from "./search.js" */
/** @typedef {"overview" | "sessions" | "prompts" | "patterns" | "recommendations"} View */
/** @typedef {{machine: string, tool: string, project: string, q: string, days: number}} Scope */
/** @typedef {{machine: string, sourceKey: string, key: string, tool: string, profile: string, id: string, cwd: string, name: string, time: number, sessionRevision: string, role?: "user" | "assistant", turn?: string, at?: number, anchor?: string, byte?: number}} Selection */
/** @typedef {Selection & {prompts: number, messages: number, matched: number, stale: boolean, ordered: boolean, origin?: string, excerpt?: string, excerptAt?: number, score?: number, model?: string, rubric?: string}} Row */
/** @typedef {"" | "dismissed" | "useful"} Feedback */
/** @typedef {{key: string, sourceKey: string, machine: string, version: string, revision: string, name: string, occurrences: number, sessions: number, independent: number, rule: string, reason: string, feedback: Feedback}} Pattern */
/** @typedef {{prompts: number, sessions: number}} Totals */
/** @typedef {{stale: number, unordered: number, withoutReplies: number, titleOnly: number}} Coverage */
/** @typedef {{model: string, rubric: string, rated: number, median: number}} Rating */
/** @typedef {{counts: Totals & {projects: number, patterns?: number}, tools: Record<string, Totals>, coverage: Coverage, ratings?: Rating[]}} Summary */
/** @typedef {{machine: string, layout: string, refreshing?: boolean, warnings: string[], summary?: Summary, error?: string, first?: ReturnType<typeof begin>}} Host */
/** @typedef {{revision: string, scope: string, offset: number}} Cursor */
/** @typedef {{rows: (Row | Pattern)[], next?: Cursor}} Continuation */
/** @typedef {{machine: string, cursor?: Cursor, skip: number, revision?: string, rows?: (Row | Pattern)[], next?: Cursor, pages?: Map<number, Continuation>}} Stream */
/** @typedef {{op: string, view: View | "examples", limit: number} & Record<string, unknown>} Query */

export const PAGE_SIZE = 30;
const BOOKMARKS = 16;
const CACHED_CONTINUATIONS = 8;
const defaults = () => ({ machine: "*", tool: "", project: "", q: "", days: 30 });
/** @returns {Summary} */
const empty = () => ({
  counts: { prompts: 0, sessions: 0, projects: 0 }, tools: Object.create(null),
  coverage: { stale: 0, unordered: 0, withoutReplies: 0, titleOnly: 0 },
});

/** @param {unknown} error */
const code = (error) => error && typeof error === "object" && "code" in error ? error.code : "";
/** @param {unknown} error */
function problem(error) {
  switch (code(error)) {
    case "changed": return "Saved history changed. Retry.";
    case "upgrade": return "History index upgrade required. Refresh saved history.";
    case "oversized": return "This item is too large to display.";
    case "invalid": return "Invalid history request. Retry.";
    default: return "Saved history unavailable. Check the cache or upgrade workbench-search.";
  }
}

/** @param {number} n */
const count = (n) => Number.isSafeInteger(n) && n >= 0;
/** @param {Totals} item */
const valid = (item) => item && count(item.prompts) && count(item.sessions);
/** @param {string} view */
export const grouped = (view) => view === "patterns" || view === "recommendations";
/** @param {string} machine @param {string} source @param {string} revision @param {string} view @param {number} at */
const rowKey = (machine, source, revision, view, at) => JSON.stringify([machine, source, revision, view === "prompts" || view === "examples" ? at : null]);

/** @param {Pattern} row @param {string} machine @param {string} revision */
function patternRow(row, machine, revision) {
  if (!row?.key || !row.version || !row.name || !count(row.occurrences) || !count(row.sessions)
    || !count(row.independent) || row.sessions < 3 || row.sessions > row.occurrences || row.independent > row.sessions
    || typeof row.rule !== "string" || row.rule && row.independent < 3
    || !["", "useful", "dismissed"].includes(row.feedback)) throw { code: "invalid" };
  const key = JSON.stringify([machine, row.key, row.version]);
  return { ...row, machine, key, sourceKey: row.key, revision };
}

/** @param {Stream} stream @param {Query} query @returns {Promise<Summary>} */
async function read(stream, query) {
  const { machine, cursor, revision, skip } = stream;
  const ratings = !machine && (query.view === "prompts" || query.view === "overview");
  const data = await request(machine, { ...query, cursor, revision, ratings: ratings || undefined });
  if (revision && revision !== data.revision) throw { code: "changed" };
  const { counts, coverage, tools, rows, next } = data;
  if (!valid(counts) || !count(counts.projects) || !tools || typeof tools !== "object" || !Object.values(tools).every(valid)
    || !coverage || !Object.keys(empty().coverage).every((k) => count(coverage[k]))
    || typeof data.revision !== "string" || !data.revision || !Array.isArray(rows) || rows.length > query.limit
    || (skip && skip >= rows.length)) throw { code: "invalid" };
  const end = (cursor?.offset ?? 0) + rows.length;
  const prompts = query.view === "prompts" || query.view === "examples";
  const total = grouped(query.view) ? counts.patterns : prompts ? counts.prompts : counts.sessions;
  if (!count(total) || query.view !== "overview" && (end > total || !!next !== (end < total))) throw { code: "invalid" };
  if (next && (!rows.length || next.offset !== end || next.revision !== data.revision
    || typeof next.scope !== "string")) throw { code: "invalid" };
  stream.rows = grouped(query.view) ? rows.map((row) => patternRow(row, machine, data.revision)) : rows.map(/** @param {Row} row */ (row) => {
    if (!row?.key || !row.sessionRevision || !Number.isSafeInteger(row.time)
      || prompts && (row.role !== "user" || !row.turn || !count(row.at))) throw { code: "invalid" };
    const key = rowKey(machine, row.key, row.sessionRevision, query.view, row.at);
    return { ...row, machine, key, sourceKey: row.key, score: ratings ? row.score : undefined };
  });
  stream.revision = data.revision;
  stream.next = next;
  return { counts, tools, coverage, ratings: ratings && Array.isArray(data.ratings) ? data.ratings : [] };
}

/** @param {Host} host @param {Query} query */
async function begin(host, query) {
  /** @type {Stream} */
  const stream = { machine: host.machine, skip: 0, pages: new Map() };
  try {
    const summary = await read(stream, query);
    return { host, stream, summary, error: "" };
  } catch (error) {
    if (code(error) === "changed") throw error;
    return { host, stream, summary: undefined, error: problem(error) };
  }
}

// A host is already ordered by its stable keys. Compare only its head
// against the other hosts, including when a reply hit the byte cap early.
/** @param {Stream} stream */
function priority(stream) {
  const row = stream.rows[stream.skip];
  return "independent" in row ? row.independent : row.time || -Infinity;
}

/** @param {Stream} a @param {Stream} b */
function first(a, b) {
  const left = priority(a), right = priority(b);
  return (left === right ? a.machine < b.machine : left > right) ? a : b;
}

// Each first page owns a bounded prefix of its revision. Reuse it on a
// background replay, but keep explicit page turns and retries on fresh reads.
/** @param {Stream} stream @param {Query} query @param {boolean} replay */
async function resumeStream(stream, query, replay) {
  const { cursor, pages } = stream;
  const saved = replay && cursor && pages?.get(cursor.offset);
  if (saved) {
    stream.rows = saved.rows;
    stream.next = saved.next;
    return;
  }
  await read(stream, query);
  if (!stream.rows.length) throw { code: "invalid" };
  if (cursor && pages && pages.size < CACHED_CONTINUATIONS) {
    pages.set(cursor.offset, { rows: stream.rows, next: stream.next });
  }
}

/** @param {Stream[]} streams @param {Query} query @param {() => boolean} current @param {boolean} replay */
async function merge(streams, query, current, replay) {
  const rows = [];
  let blocked = "";
  while (streams.length && rows.length < query.limit) {
    const missing = streams.filter((s) => !s.rows);
    if (missing.length) {
      await Promise.all(missing.map(async (s) => {
        try {
          await resumeStream(s, query, replay);
        } catch (error) {
          if (rows.length && code(error) === "oversized") {
            blocked = `${s.machine || "Local"} · ${problem(error)}`;
            return;
          }
          throw { machine: s.machine, code: code(error) };
        }
      }));
      if (!current() || blocked) break;
    }
    const stream = streams.reduce(first);
    rows.push(stream.rows[stream.skip++]);
    if (stream.skip < stream.rows.length) continue;
    if (!stream.next) streams.splice(streams.indexOf(stream), 1);
    else {
      stream.cursor = stream.next;
      stream.skip = 0;
      stream.rows = undefined;
    }
  }
  return { rows, blocked };
}

export class Insights {
  active = false;
  /** @type {View} */
  view = "overview";
  scope = defaults();
  until = 0;
  /** @type {Selection | null} */
  selected = null;
  unavailable = false;
  /** @type {Map<string, Host>} */
  hosts = new Map();
  /** @type {(cx: Context, machine: string) => void} */
  onHistoryChange;
  generation = 0;
  pageIndex = 0;
  target = 0;
  retryStep = false;
  /** @type {Pattern | null} */
  pattern = null;
  evidenceGeneration = 0;
  exampleUntil = 0;
  examplePage = 0;
  exampleTarget = 0;
  reloadingExamples = false;

  constructor() {
    this.clear();
  }

  clear(keepPattern = false) {
    this.generation++;
    if (!keepPattern) this.resetPattern();
    /** @type {Pattern[]} */
    this.patterns = [];
    this.loading = this.more = false;
    this.pageIndex = this.target = 0;
    this.pageError = "";
    /** @type {Row[]} */
    this.rows = [];
    /** @type {Stream[]} */
    this.streams = [];
    /** @type {Stream[][]} */
    this.bookmarks = [];
    for (const host of this.hosts.values()) {
      host.first = undefined;
      host.summary = undefined;
      host.error = "";
    }
    this.sum();
  }

  /** @param {Context} cx @param {Omit<Hit, "excerpt"> | null} [hit] */
  init(cx, hit) {
    this.close();
    if (checking()) return;
    this.view = "overview";
    this.scope = defaults();
    this.until = Date.now();
    if (hit !== undefined) {
      if (!canAnalyze(hit)) return;
      const { machine, sourceKey, sessionRevision, tool, profile, id, name, cwd, role, turn, at, anchor, byte } = hit;
      this.view = role === "user" ? "prompts" : "sessions";
      // A search result can lie outside every page in the current scope.
      // Bind only its saved identity, never the terminal or live timestamp.
      this.selected = {
        key: rowKey(machine, sourceKey, sessionRevision, this.view, at),
        machine, sourceKey, sessionRevision, tool, profile, id, name, cwd, time: hit.savedTime ?? hit.time,
        ...(role === "name" ? {} : { role, turn, at, anchor, byte }),
      };
    }
    this.active = true;
    this.sync(cx);
  }

  get dates() {
    const { days } = this.scope;
    return days ? { from: this.until - days * 86400000, to: this.until } : {};
  }

  get criteria() {
    const { tool, q, project } = this.scope;
    return { tool, q, project, ...this.dates };
  }

  resetPattern() {
    this.evidenceGeneration++;
    this.pattern = null;
    if (!this.selected) this.unavailable = false;
    this.evidenceLoading = this.moreExamples = false;
    this.patternError = "";
    this.examplePage = 0;
    this.exampleTarget = 0;
    this.reloadingExamples = false;
    /** @type {Row[]} */
    this.examples = [];
    /** @type {Map<number, Cursor>} */
    this.exampleCursors = new Map();
  }

  /** @param {Context} cx @param {Pattern[]} rows */
  updatePatterns(cx, rows) {
    this.patterns = rows;
    const old = this.pattern;
    if (!old || this.unavailable) return;
    const next = rows.find((row) => row.key === old.key);
    if (!next) {
      // Never silently replace a selected rule with another version.
      this.evidenceGeneration++;
      this.evidenceLoading = false;
      this.examples = [];
      this.patternError = "The evidence changed. Go back and select a pattern again.";
    } else if (old.revision !== next.revision || this.scope.days && this.exampleUntil !== this.until) {
      this.pattern = next;
      this.exampleCursors.clear();
      this.evidenceLoading = false;
      this.pageExamples(cx, 0);
    }
  }

  /** @param {Context} cx @param {Pattern | null} pattern */
  choosePattern(cx, pattern) {
    if (pattern && (!this.patterns.includes(pattern) || this.unavailable)) return;
    this.resetPattern();
    this.pattern = pattern;
    if (pattern) this.pageExamples(cx, 0);
  }

  /** @param {Context} cx @param {number} delta */
  pageExamples(cx, delta) {
    const p = this.pattern, target = delta ? this.examplePage + delta : this.exampleTarget;
    if (!p || this.unavailable || this.evidenceLoading || Math.abs(delta) > 1 || target < 0 || delta > 0 && !this.moreExamples) return;
    const generation = ++this.evidenceGeneration;
    this.exampleTarget = target;
    this.exampleUntil = this.until;
    this.evidenceLoading = true;
    this.patternError = "";
    /** @type {Query} */
    const query = { op: "insights", view: "examples", sort: "recent", pattern: p.sourceKey, limit: PAGE_SIZE, ...this.criteria };
    cx.spawn(async (cx) => {
      // Keep bounded bookmarks here too. A very old page can be replayed.
      const cursors = new Map(this.exampleCursors);
      try {
        for (let i = cursors.has(target) ? target : 0; i <= target; i++) {
          if (generation !== this.evidenceGeneration) return;
          /** @type {Stream} */
          const stream = { machine: p.machine, cursor: cursors.get(i), revision: p.revision, skip: 0 };
          await read(stream, query);
          if (generation !== this.evidenceGeneration) return;
          if (!stream.rows.length || i < target && !stream.next) throw { code: "changed" };
          if (stream.next) cursors.set(i + 1, stream.next);
          if (cursors.size > BOOKMARKS) cursors.delete(cursors.keys().next().value);
          if (i === target) {
            this.exampleCursors = cursors;
            this.examplePage = target;
            this.reloadingExamples = false;
            this.examples = /** @type {Row[]} */ (stream.rows);
            this.moreExamples = !!stream.next;
          }
        }
      } catch (error) {
        if (generation !== this.evidenceGeneration) return;
        this.patternError = problem(error);
        if (code(error) === "changed" && !this.reloadingExamples) {
          this.reloadingExamples = true;
          this.load(cx);
        } else this.reloadingExamples = false;
      }
      this.evidenceLoading = false;
      cx.notify();
    });
  }

  /** @param {Context} cx @param {Feedback} feedback */
  feedback(cx, feedback) {
    const p = this.pattern;
    if (!p?.rule || this.unavailable || this.loading || this.evidenceLoading || this.patternError || !this.examples.length) return;
    const generation = ++this.evidenceGeneration;
    this.evidenceLoading = true;
    const input = { op: "insight-feedback", key: p.sourceKey, version: p.version, revision: p.revision, feedback,
      view: this.view, ...this.criteria };
    cx.spawn(async (cx) => {
      if (generation !== this.evidenceGeneration) return;
      try {
        const data = await request(p.machine, input);
        if (generation !== this.evidenceGeneration) return;
        if (data.feedback !== feedback || !data.revision) throw { code: "invalid" };
        this.load(cx);
      } catch (error) {
        if (generation !== this.evidenceGeneration) return;
        this.patternError = problem(error);
      }
      this.evidenceLoading = false;
      cx.notify();
    });
  }

  /** @param {Selection} row */
  outsideScope(row) {
    const { machine, tool, project, days } = this.scope;
    if (days && !row.time) return "undated";
    const { from, to } = this.dates;
    if (days && (row.time < from || row.time >= to)) return "dates";
    if (machine !== "*" && machine !== row.machine || tool && tool !== row.tool || project && project !== row.cwd) return "filters";
    return "";
  }

  close() {
    this.active = false;
    this.select(null);
    this.hosts.clear();
    this.clear();
  }

  /** @param {Row | null} row */
  select(row) {
    this.selected = row;
    this.unavailable = !!row && this.hosts.get(row.machine)?.layout !== "ready";
  }

  /** @param {Context} cx @param {View} view */
  setView(cx, view) {
    if (!this.active || this.view === view) return;
    this.view = view;
    this.select(null);
    this.clear();
    this.load(cx);
  }

  /** @param {Context} cx @param {Partial<Scope>} patch */
  filter(cx, patch) {
    if (!this.active) return;
    const scope = { ...this.scope, ...patch };
    if (scope.machine === "*" || (scope.machine !== this.scope.machine && patch.project === undefined)) scope.project = "";
    if (JSON.stringify(scope) === JSON.stringify(this.scope)) return;
    if (scope.days !== this.scope.days) this.until = Date.now();
    this.scope = scope;
    this.select(null);
    this.clear();
    if (!this.sync(cx)) this.load(cx);
  }

  /** @param {Context} cx */
  sync(cx) {
    if (!this.active) return false;
    const { machine } = this.scope;
    const layouts = new Map(machines().map((m) => [m.name ?? "", m.layout]));
    if (this.pattern && !this.unavailable && layouts.get(this.pattern.machine) !== "ready") {
      this.unavailable = true;
      this.evidenceGeneration++;
      this.examples = [];
      this.evidenceLoading = false;
    }
    if (this.selected && layouts.get(this.selected.machine) !== "ready") this.unavailable = true;
    const names = machine === "*" ? new Set([...layouts.keys(), ...this.hosts.keys()]) : new Set([machine]);
    let changed = false;
    for (const name of this.hosts.keys()) if (!names.has(name)) changed = this.hosts.delete(name);
    for (const name of names) {
      const layout = layouts.get(name) ?? "unavailable";
      if (this.hosts.get(name)?.layout === layout) continue;
      /** @type {Host} */
      const host = { machine: name, layout, warnings: [] };
      this.hosts.set(name, host);
      changed = true;
      if (layout === "ready") this.refresh(cx, host);
    }
    if (changed) {
      this.rows = this.rows.filter((r) => this.hosts.get(r.machine)?.layout === "ready");
      this.patterns = this.patterns.filter((r) => this.hosts.get(r.machine)?.layout === "ready");
      this.streams = [];
      this.bookmarks = [];
      this.more = false;
      this.sum();
      this.load(cx);
    }
    return changed;
  }

  get refreshing() {
    return [...this.hosts.values()].some((h) => h.refreshing || h.layout === "loading");
  }

  get warnings() {
    const notes = [];
    for (const h of this.hosts.values()) {
      const items = [...h.warnings, h.error];
      if (h.layout === "unavailable") items.push("Machine offline.");
      if (h.summary?.coverage.stale) items.push("Some saved history is stale.");
      for (const note of new Set(items)) if (note) notes.push(`${h.machine || "Local"} · ${note}`);
    }
    if (this.pageError) notes.push(this.pageError);
    return notes;
  }

  sum() {
    const { counts, coverage, tools } = empty();
    if (grouped(this.view)) counts.patterns = 0;
    this.known = false;
    for (const { summary } of this.hosts.values()) {
      if (!summary) continue;
      this.known = true;
      counts.prompts += summary.counts.prompts;
      counts.sessions += summary.counts.sessions;
      counts.projects += summary.counts.projects;
      if (grouped(this.view)) counts.patterns += summary.counts.patterns;
      coverage.stale += summary.coverage.stale;
      coverage.unordered += summary.coverage.unordered;
      coverage.titleOnly += summary.coverage.titleOnly;
      coverage.withoutReplies += summary.coverage.withoutReplies;
      for (const [tool, item] of Object.entries(summary.tools)) {
        const total = tools[tool] ??= { prompts: 0, sessions: 0 };
        total.prompts += item.prompts;
        total.sessions += item.sessions;
      }
    }
    this.counts = counts;
    this.coverage = coverage;
    this.tools = tools;
  }

  /** @param {Context} cx @param {Host} host */
  refresh(cx, host) {
    if (host.refreshing) return;
    host.refreshing = true;
    host.warnings = [];
    cx.spawn(async (cx) => {
      const current = () => this.hosts.get(host.machine) === host;
      for (const stage of ["main", "exports"]) {
        if (!current()) return;
        try {
          const data = await request(host.machine, { op: "refresh", stage });
          if (!current()) return;
          host.warnings.push(...(data.warnings ?? []));
          // Another search may already have committed a change after the first read.
          this.onHistoryChange?.(cx, host.machine);
          host.first = undefined;
          this.mergePages(cx);
          if (!data.more) break;
          cx.notify();
        } catch {
          if (!current()) return;
          host.warnings.push("Refresh failed. Saved history may be stale.");
          break;
        }
      }
      host.refreshing = false;
      cx.notify();
    });
  }

  /** @param {Context} cx @param {number} delta */
  page(cx, delta) {
    if (!this.active || this.loading || Math.abs(delta) !== 1 || (delta < 0 ? !this.pageIndex : !this.more)) return;
    this.resetPattern();
    this.load(cx, this.pageIndex + delta, true);
  }

  /** @param {Context} cx */
  retry(cx) {
    if (!this.active || this.loading) return;
    if (!this.pageError) return this.refreshAll(cx);
    if (this.selected && !this.unavailable) this.onHistoryChange?.(cx, this.selected.machine);
    this.load(cx, this.target, this.retryStep);
  }

  /** @param {Context} cx */
  refreshAll(cx) {
    if (!this.active || this.loading) return;
    this.until = Date.now();
    for (const host of this.hosts.values()) if (host.layout === "ready") this.refresh(cx, host);
    this.load(cx);
  }

  /** @param {Context} cx @param {number} [target] @param {boolean} [step] @param {boolean} [restarted] */
  load(cx, target = this.target, step = false, restarted = false) {
    const start = step && (target > this.pageIndex ? this.streams : this.bookmarks.at(-2));
    if (!start) for (const host of this.hosts.values()) host.first = undefined;
    this.mergePages(cx, target, start, restarted);
  }

  // A page is speculative until the merge succeeds. Bookmarks contain
  // only positions, so going back beyond the buffer replays the merge.
  /** @param {Context} cx @param {number} [target] @param {Stream[] | false} [start] @param {boolean} [restarted] */
  mergePages(cx, target = this.target, start, restarted = false) {
    const generation = ++this.generation;
    const current = () => this.generation === generation;
    const sort = grouped(this.view) ? "independent" : "recent";
    const query = { op: "insights", view: this.view, sort, limit: this.view === "overview" ? 4 : PAGE_SIZE, ...this.criteria };
    const hosts = [...this.hosts.values()].filter((h) => h.layout === "ready");
    if (!hosts.length) return this.clear(true);
    this.target = target;
    this.loading = true;
    this.pageError = "";
    cx.spawn(async (cx) => {
      if (!current()) return;
      const forward = target > this.pageIndex;
      const bookmarks = start ? this.bookmarks.slice(0, forward ? undefined : -2) : [];
      const streams = start ? start.map((s) => ({ ...s })) : [];
      let index = start ? target : 0;
      try {
        // Share both pending and completed first pages across refresh stages.
        // The merge advances each stream, so give it a private cursor and skip.
        const results = start ? [] : await Promise.all(hosts.map((host) => host.first ??= begin(host, query)));
        if (!current()) return;
        for (const { stream, summary } of results) if (summary && stream.rows.length) streams.push({ ...stream });
        for (;;) {
          bookmarks.push(streams.map(({ machine, cursor, revision, skip }) => ({ machine, cursor, revision, skip })));
          if (bookmarks.length > BOOKMARKS) bookmarks.shift();
          const { rows, blocked } = await merge(streams, query, current, !start);
          if (!current()) return;
          if (!blocked && index < target && streams.length) {
            index++;
            continue;
          }
          for (const { host, summary, error } of results) {
            host.summary = summary;
            host.error = error;
          }
          this.sum();
          if (grouped(this.view)) this.updatePatterns(cx, /** @type {Pattern[]} */ (rows));
          else this.rows = /** @type {Row[]} */ (rows);
          this.bookmarks = bookmarks;
          this.streams = streams;
          this.target = this.pageIndex = index;
          this.pageError = blocked;
          this.retryStep = false;
          this.more = !blocked && this.view !== "overview" && !!streams.length;
          break;
        }
      } catch (error) {
        if (!current()) return;
        if (code(error) === "changed") {
          this.clear();
          if (!restarted) return this.load(cx, target, false, true);
          this.target = target;
        }
        const name = error && typeof error === "object" && "machine" in error ? `${error.machine || "Local"} · ` : "";
        this.pageError = name + problem(error);
        this.retryStep = !!start && code(error) !== "changed";
      }
      this.loading = false;
      cx.notify();
    });
  }
}

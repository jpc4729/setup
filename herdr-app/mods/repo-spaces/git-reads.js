// Schedule sidebar reads only. Operation checks never wait behind this queue.
import { window } from "herdr";
import { dirtyOf } from "./git-io.js";

/** @import { Context } from "gpui-kit" */
/** @typedef {"scan" | "explicit" | "config"} ReadKind */
/** @typedef {{next: number, statusAfter: number}} Scan */

const BACKGROUND = 2; // Each checkout starts up to three commands together.
const AT_ONCE = 6; // Leave room for explicit reads after operations.
const FALLBACK = 60_000; // Recheck refs even if the folder watch missed a change.
const WATCH_DELAY = 200;
const SLOW_STATUS = 1_000;
const STATUS_BACKOFF = 120_000;

// Only the tracked-files scan backs off. Ref counts and operation checks
// stay live, and a refresh after an operation always checks the pencil.
/** @param {string} path @param {Scan} scan @param {boolean} previous @param {boolean} explicit */
export async function readStatus(path, scan, previous, explicit) {
  const start = Date.now();
  if (!explicit && start < scan.statusAfter) {
    scan.next = Math.min(scan.next, scan.statusAfter);
    return previous;
  }
  const dirty = await dirtyOf(path).catch(/** @returns {null} */ () => null);
  const end = Date.now();
  scan.statusAfter = end - start >= SLOW_STATUS ? end + STATUS_BACKOFF : 0;
  return dirty;
}

export class GitReads {
  /** @param {(path: string, scan: Scan, kind: ReadKind, cx: Context) => Promise<boolean>} read */
  constructor(read) {
    this.read = read;
    /** @type {Map<string, Scan>} */
    this.scans = new Map();
    /** @type {Map<string, ReadKind>} */
    this.pending = new Map();
    /** @type {Set<string>} */
    this.active = new Set();
    /** @type {Set<string>} */
    this.changed = new Set();
    this.redraw = false;
    this.closed = false;
  }

  close() {
    this.closed = true;
    this.scans.clear();
    this.pending.clear();
    this.changed.clear();
  }

  // A new entry also distinguishes a reopened checkout from an old read
  // that finished after the row was closed, even in the same millisecond.
  /** @param {Set<string>} shown */
  retain(shown) {
    for (const path of this.scans.keys()) if (!shown.has(path)) {
      this.scans.delete(path);
      this.pending.delete(path);
      this.changed.delete(path);
    }
  }

  // The shown paths to queue now. One already pending a full read is not due.
  /** @param {Set<string>} shown @param {boolean} front */
  due(shown, front) {
    const now = Date.now();
    const due = [];
    for (const path of shown) {
      const scan = this.scans.get(path), pending = this.pending.get(path);
      if (pending && pending !== "config") continue;
      if (!scan || (front && !this.active.has(path) && scan.next <= now)) due.push(path);
    }
    return due;
  }

  // Whether a pending read could start now, as when the window shows again.
  waiting() {
    const visible = window()?.visible;
    return [...this.pending].some(([path, kind]) => this.startable(path, kind, visible));
  }

  /** @param {string} path @param {ReadKind} kind @param {boolean} visible */
  startable(path, kind, visible) {
    if (this.active.has(path) || this.active.size >= AT_ONCE) return false;
    return kind === "explicit" || (visible && this.active.size < BACKGROUND);
  }

  /** @param {Context} cx */
  flush(cx) {
    if (!this.redraw || this.closed) return;
    this.redraw = false;
    cx.notify();
  }

  // One short window combines changes across watches. A full read that
  // starts in the meantime consumes that path's changes as well.
  /** @param {string[]} paths @param {Context} cx */
  watch(paths, cx) {
    const waiting = this.changed.size;
    for (const path of paths) this.changed.add(path);
    if (waiting) return;
    cx.spawn(async (cx) => {
      await cx.sleep(WATCH_DELAY);
      this.queue([...this.changed], "scan", cx);
      this.changed.clear();
    });
  }

  /** @param {string[]} paths @param {ReadKind} kind @param {Context} cx */
  queue(paths, kind, cx) {
    if (this.closed) return;
    // Put an operation's refresh ahead of pending background scans.
    const waiting = this.pending;
    if (kind === "explicit") this.pending = new Map();
    for (const path of paths) {
      if (!this.scans.has(path)) this.scans.set(path, { next: 0, statusAfter: 0 });
      const pending = this.pending.get(path);
      if (!pending || pending === "config") this.pending.set(path, kind);
    }
    if (waiting !== this.pending) for (const [path, reason] of waiting) {
      if (!this.pending.has(path)) this.pending.set(path, reason);
    }
    this.start(cx);
  }

  // Keep each path pending until its task actually starts. Once active, a
  // new request reserves just one trailing read. Each slot refills on its own.
  /** @param {Context} cx */
  start(cx) {
    if (!this.pending.size) return;
    const visible = window()?.visible;
    for (const [path, kind] of this.pending) {
      if (!this.startable(path, kind, visible)) continue;
      this.active.add(path);
      cx.spawn(async (cx) => {
        try {
          const kind = this.pending.get(path);
          if (!kind || (kind !== "explicit" && !window()?.visible)) return;
          this.pending.delete(path);
          const scan = this.scans.get(path);
          if (kind !== "config") {
            this.changed.delete(path);
            scan.next = Date.now() + FALLBACK;
          }
          const changed = await this.read(path, scan, kind, cx);
          if (changed && this.scans.get(path) === scan) this.redraw = true;
        } finally {
          this.active.delete(path);
          this.start(cx);
          if (!this.active.size) this.flush(cx);
        }
      });
    }
  }
}

// The Files panel: a lazy file tree of the focused pane's folder that looks
// like VS Code's explorer. A clone of Herdr 0.1.21's files mod, under the
// Apache License 2.0 in LICENSE. Its preview is gone: a file opens in its own tab.
import { View, div, svg } from "gpui-kit";
import { Scrollbar, VirtualListScrollHandle, h_flex, v_flex, v_virtual_list } from "gpui-base";
import { checking, exec, nextCommand, panes, props, settings, spaces, theme, watchFolder, window } from "herdr";
import { RING, giveKeyboardBack } from "./focus.js";
import { fileIcon } from "./icons.js";
import { location } from "./last-terminal.js";
import { EDITOR, errorMessage, fileKey, keyPath, openFile } from "./open.js";
import { compareEntries, sortKey, treeState } from "./tree.js";

/** @import { Color, Context, FocusHandle, KeyEvent } from "gpui-kit" */
/** @import { Letter } from "./tree.js" */
/** What a folder has on disk. `target`: the real path of a link to a file. @typedef {{ name: string, key: string, dir: boolean, repo?: boolean, target?: string }} Entry */
/** One row, ready to draw. `real`: its file's real path. @typedef {{ depth: number, dir: boolean, gone: boolean, path: string, real: string, label: string, state: State | "" }} Row */
/** A Git letter, or I for a name that Git ignores. @typedef {Letter | "I"} State */
/** @typedef {{ root: string, pending?: import("herdr").FolderWatch }} Watch */
/** @typedef {{ key: string, cwd: string, on: string | null, space?: string, dirtyAt: number, watchAt?: number, pollAt?: number, lastStatus?: number, catchUp?: boolean, changed?: Set<string>, watch?: Watch | null }} Visit */

// The panels share data in one VM, but their host tasks belong to separate copies.
/** @typedef {{ task?: import("gpui-kit").Task, started?: number, status?: import("herdr").ExecResult, error?: unknown, watchAt?: number, pollAt?: number }} Scan */
/** @type {Map<string, Scan>} */
const scans = (/** @type {any} */ (globalThis))[Symbol.for("herdr.repoStatus.v2")] ??= new Map();

/**
 * @param {string} root @param {string | null} on
 * @param {{ after: number, visiting: boolean, urgent: boolean, allowInactive: boolean }} request
 * @param {Context} cx @param {() => boolean} current @returns {Promise<Scan | null>}
 */
async function repoStatus(root, on, { after, visiting, urgent, allowInactive }, cx, current) {
  const repo = JSON.stringify([on, root]), now = Date.now();
  for (const [key, scan] of scans) {
    if (scan.pollAt <= now || (!scan.pollAt && scan.task.is_done())) scans.delete(key);
  }
  while (current()) {
    let scan = scans.get(repo);
    const pending = scan && !scan.pollAt && !scan.task.is_done();
    const reusable = scan?.status?.code === 0 && Date.now() < scan.pollAt
      && (scan.started >= after || (!urgent && Date.now() < scan.watchAt));
    if (!reusable && (!pending || (visiting && scan.started !== undefined && scan.started < after))) {
      if (!allowInactive && window()?.active === false) return null;
      /** @type {Scan} */
      const next = {};
      next.task = cx.spawn(async cx => {
        await cx.sleep(25); // Let both listeners for a watch batch join before starting Git.
        if (!allowInactive && window()?.active === false) return;
        next.started = Date.now();
        try {
          next.status = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], { cwd: root, on });
        } catch (error) {
          next.error = error;
        } finally {
          const finished = Date.now(), duration = finished - next.started;
          const delay = duration < 500 ? 0 : Math.min(60000, 5 * duration);
          next.watchAt = finished + delay;
          next.pollAt = finished + Math.max(10000, delay);
          if (next.status?.code !== 0 && scans.get(repo) === next) scans.delete(repo);
        }
      });
      scans.set(repo, next);
      scan = next;
    }
    // Resume through our own host task, so another copy's close cannot cancel our follow-up work.
    while (current() && !scan.pollAt && !scan.task.is_done()) await cx.sleep(50);
    if (!current()) return null;
    if (!scan.pollAt) continue; // The scanning copy closed or reloaded.
    return scan;
  }
  return null;
}

/** @param {string} root @param {string} path */
const within = (root, path) => path === root || path.startsWith(under(root, ""));
/** @param {string} root @param {string} path */
const under = (root, path) => `${root.endsWith("/") ? root : root + "/"}${path}`;
const PER_FOLDER = 500, TOTAL = 5000, REPOS = 20, SCANS = 4;
const ROW = 22, INDENT = 8, BOX = 16, GAP = 6;
const INSET = 4; // from the panel's edge to a row

// VS Code's Dark 2026 and Light 2026 themes.
/** @typedef {{ text: Color, hover: Color, selected: Color, selectedText: Color, guide: Color } & Record<State, Color>} Look */
/** @type {Look} */
const DARK = { text: "#bfbfbf", hover: "#FFFFFF14", selected: "#2C2D2E", selectedText: "#ededed", guide: "#58585866", M: "#e5ba7d", A: "#73c991", U: "#73c991", D: "#f48771", "!": "#f48771", I: "#8C8C8C" };
/** @type {Look} */
const LIGHT = { text: "#202020", hover: "#00000014", selected: "#DADADA99", selectedText: "#202020", guide: "#a9a9a966", M: "#667309", A: "#587c0c", U: "#587c0c", D: "#ad0707", "!": "#ad0707", I: "#8E8E90" };

/** @type {Record<State, string>} */
const FILE_STATE = { M: "Modified", A: "Added", U: "Untracked", D: "Deleted", "!": "Conflicted", I: "Ignored by Git" };
/** @type {Record<State, string>} */
const FOLDER_STATE = { ...FILE_STATE, M: "Contains modified files", A: "Contains added files", U: "Contains untracked files", "!": "Contains conflicts" };

// Prints the folder's real path, then a kind and a name for each entry: r is a
// folder with a repository and l a link to a file. The links' targets come last.
// macOS asks the person before a look inside the folders that `private` names.
const LIST = String.raw`
(cd "$1" 2>/dev/null && pwd -P)
printf "\0"
n=0
for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do
  [ -e "$p" ] || [ -L "$p" ] || continue
  name=${"${p##*/}"}
  [ "$name" = .git ] && continue
  case $p in "$HOME"/Desktop | "$HOME"/Documents | "$HOME"/Downloads | /Volumes/*) private=1 ;; *) private= ;; esac
  if [ -d "$p" ]; then
    kind=d
    [ ! "$private" ] && [ ! -L "$p" ] && [ -e "$p/.git" ] && kind=r
  elif [ -L "$p" ] && [ -f "$p" ]; then
    kind=l
    set -- "$@" "$p"
  else kind=f; fi
  printf "%s\0%s\0" "$kind" "$name"
  n=$((n + 1))
  [ "$n" -gt 500 ] && break
done
test -d "$1" || exit 1
shift
[ $# = 0 ] || { printf "\0"; realpath "$@" 2>/dev/null; }
exit 0`;

/**
 * `missing` says why the folder has no listing.
 * @param {string} path @param {string | null} on
 * @returns {Promise<{ entries: Entry[], real?: string, missing?: string }>}
 */
async function directory(path, on) {
  const windowsDirectory = async () => {
    // Windows PowerShell otherwise uses the console code page; exec decodes UTF-8.
    // Links keep directory attributes even when dangling; check their target.
    // Other reparse points (OneDrive's folders) have no LinkType and are folders.
    // PowerShell reads curly single quotes as quotes too, so they're doubled like '.
    const r = await exec("powershell", ["-NoProfile", "-Command", "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); & { param($p) @(Get-ChildItem -LiteralPath $p -Force -ErrorAction Stop | Where-Object Name -ne '.git' | Select-Object -First 501 | ForEach-Object { @{ name=$_.Name; dir=($_.PSIsContainer -and (-not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -or -not $_.LinkType -or ($_.Target -and [IO.Directory]::Exists(([IO.Path]::Combine([IO.Path]::GetDirectoryName($_.FullName), $_.Target[0])))))) } }) | ConvertTo-Json -Compress } '" + path.replace(/['‘’‚‛]/g, "$&$&") + "'"], { on });
    if (r.code !== 0) return { entries: /** @type {Entry[]} */ ([]), missing: r.stderr || "Cannot list this folder" };
    /** @type {{ name: string, dir: boolean }[]} */
    const entries = [JSON.parse(r.stdout || "[]")].flat();
    return { entries: entries.map((entry) => ({ ...entry, key: sortKey(entry.name) })) };
  };
  if (!on && window()?.platform === "windows" && !settings()?.wsl) return windowsDirectory();
  /** @type {import("herdr").ExecResult} */
  let r;
  try { r = await exec("sh", ["-c", LIST, "files", path], { on }); }
  catch (e) {
    if (on && String(e).includes("cannot start sh: program not found")) return windowsDirectory();
    throw e;
  }
  if (r.code !== 0) return { entries: /** @type {Entry[]} */ ([]), missing: r.stderr || "Cannot list this folder" };
  const fields = r.stdout.split("\0");
  /** @type {Entry[]} */
  const entries = [], links = [];
  let i = 1;
  for (; fields[i]; i += 2) {
    const kind = fields[i], name = fields[i + 1];
    entries.push({ name, key: sortKey(name), dir: kind === "d" || kind === "r", repo: kind === "r" });
    if (kind === "l") links.push(entries.at(-1));
  }
  const targets = (fields[i + 1] ?? "").split("\n");
  // A line break in a target makes the lines ambiguous.
  if (targets.length === links.length + 1) links.forEach((link, i) => { link.target = targets[i]; });
  return { entries, real: fields[0].replace(/\n$/, "") };
}

export default class RepoFiles extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    /** The open folders of each place. @type {Map<string, Set<string>>} */
    this.saved = new Map();
    /** @type {Visit | null} */
    this.context = null;
    this.scroll = VirtualListScrollHandle.new();
    /** The rows of the last render. @type {Row[]} */
    this.rows = [];
    /** The path of the row that the keyboard is on. */
    this.cursor = "";
    this.keyboard = false; // the keyboard moved last, not the pointer: only then its row has a ring
    /** @type {FocusHandle | null} */
    this.focus = null;
    this.clear();
    if (checking()) return;
    this.focus = cx.focus_handle();
    this.refresh(cx);
    cx.spawn(async cx => {
      for (;;) {
        if (await nextCommand() === "focus") this.takeKeyboard(cx);
      }
    });
    cx.timer.every(500, cx => this.refreshIfDue(cx));
  }

  clear() {
    /** @type {Map<string, Entry[]>} */
    this.entries = new Map();
    /** Real paths of the listed folders. @type {Map<string, string>} */
    this.reals = new Map();
    /** Folders with more entries than listed. @type {Set<string>} */
    this.cut = new Set();
    /** @type {Set<string>} */
    this.folders = new Set();
    /** @type {Set<string>} */
    this.pending = new Set();
    this.git = treeState([], "");
    /** The scanned repositories. @type {string[]} */
    this.roots = [];
    /** Real paths of the listed names that Git ignores. @type {Set<string>} */
    this.ignored = new Set();
    /** The rows of each folder, kept until its listing or Git changes. @type {Map<string, Row[]>} */
    this.children = new Map();
  }

  key() {
    const { cwd, on, space } = location();
    return JSON.stringify({ cwd, on, space });
  }

  /** @param {Context} cx */
  refreshIfDue(cx) {
    const active = window()?.active !== false, context = this.context;
    const refocused = active && this.windowActive === false;
    this.windowActive = active;
    if (!context) return;
    if (refocused && (context.dirtyAt || !context.watch)) context.catchUp = true;
    if (!active || this.loading) return;
    const now = Date.now();
    if (context.catchUp || (context.dirtyAt && now >= context.watchAt) || now >= context.pollAt) this.refresh(cx);
  }

  /** @param {string} root @param {Visit} context @param {Context} cx */
  watch(root, context, cx) {
    if (context.on || context.watch?.root === root) return;
    context.watch?.pending?.cancel();
    /** @type {Watch} */
    const watch = { root };
    context.watch = watch;
    cx.spawn(async cx => {
      try {
        while (this.context === context && context.watch === watch) {
          watch.pending = watchFolder(root);
          const paths = await watch.pending;
          if (paths.length && context.watch === watch && this.current(context)) {
            context.dirtyAt = Date.now() + 1;
            // Keep the repositories, not the paths: an inactive window can miss thousands.
            const changed = this.roots.filter(root => paths.some(path => within(root, path) || within(path, root)));
            context.changed = new Set([...context.changed ?? [], ...changed]);
            this.refreshIfDue(cx);
          }
        }
      } catch {
        if (context.watch === watch) context.watch = null;
      }
    });
  }

  /** @param {Visit} context */
  current(context) {
    return this.context === context && this.key() === context.key;
  }

  /** @param {string} path @param {Visit} context */
  async loadFolder(path, context) {
    const { on, cwd: root } = context;
    const { entries, real, missing } = await directory(path ? under(root, path) : root, on);
    if (!this.current(context) || (path && !this.folders.has(path))) return;
    this.children.delete(path);
    if (missing) {
      if (!path) throw new Error(missing);
      // An open folder that is gone stays open: Git can still name its deleted files.
      this.entries.delete(path); this.reals.delete(path); this.cut.delete(path);
      return;
    }
    const used = [...this.entries.entries()].filter(([p]) => p !== path).reduce((n, [, e]) => n + e.length, 0);
    this.entries.set(path, entries.slice(0, Math.max(0, Math.min(PER_FOLDER, TOTAL - used))).sort(compareEntries));
    if (real) this.reals.set(path, real);
    else this.reals.delete(path);
    const cut = entries.length > PER_FOLDER || used + entries.length > TOTAL;
    if (cut) this.limited = true;
    this.cut[cut ? "add" : "delete"](path);
  }

  /**
   * The real paths of the names in `folders` that Git ignores.
   * @param {string[]} roots @param {string[]} folders @param {string | null} on
   */
  async findIgnored(roots, folders, on) {
    const listed = folders.flatMap(folder => {
      const real = this.reals.get(folder);
      return real ? [{ real, entries: this.entries.get(folder) ?? [] }] : [];
    });
    // Git refuses a path inside another repository.
    const inner = [...this.reals].flatMap(([folder, real]) => (this.entries.get(folder) ?? []).filter(entry => entry.repo).map(entry => under(real, entry.name)));
    const found = await Promise.all(roots.map(async root => {
      const others = inner.filter(repo => repo !== root && within(root, repo));
      // Relative and with composed accents, as Git compares them with the root and the rules.
      const top = root === "/" ? "" : root;
      const names = listed.filter(({ real }) => within(root, real) && !others.some(repo => within(repo, real)))
        .flatMap(({ real, entries }) => entries.map(entry => `.${under(real, entry.name).slice(top.length)}`.normalize("NFC")));
      if (!names.length) return [];
      const r = await exec("sh", ["-c", `printf '%s\\0' "$@" | git -c core.fsmonitor=false check-ignore -z --stdin`, "files", ...names], { cwd: root, on }).catch(/** @returns {null} */ () => null);
      return r?.stdout.split("\0").filter(Boolean).map(name => top.normalize("NFC") + name.slice(1)) ?? [];
    }));
    return found.flat();
  }

  // Above the repositories: the ones in the loaded folders, open ones first.
  nestedRepos() {
    /** @type {string[]} */
    const open = [];
    /** @type {string[]} */
    const closed = [];
    for (const [folder, entries] of this.entries) for (const entry of entries) if (entry.repo) {
      const path = folder ? `${folder}/${entry.name}` : entry.name;
      (this.folders.has(path) ? open : closed).push(under(this.reals.get(folder) ?? under(this.context.cwd, folder), entry.name));
    }
    return [...open, ...closed].slice(0, REPOS);
  }

  /** @param {Context} cx */
  refresh(cx) {
    const { cwd, on, space } = location(), next = this.key();
    const visiting = next !== this.context?.key;
    if (visiting) {
      if (this.context) {
        this.saved.set(this.context.key, this.folders);
        this.context.watch?.pending?.cancel();
      }
      this.context = { key: next, cwd, on, space, dirtyAt: 0 }; this.clear();
      this.folders = new Set(this.saved.get(next));
      this.error = null; this.limited = false;
      this.loading = false;
    }
    const context = this.context;
    const now = Date.now();
    if (!cwd) {
      context.catchUp = false;
      context.dirtyAt = 0;
      context.pollAt = now + 10000;
      return;
    }
    if (this.loading) return;
    if (context.catchUp && !context.dirtyAt) context.dirtyAt = now + 1;
    const request = {
      after: visiting ? now + 1 : context.dirtyAt || (context.lastStatus ?? -1) + 1,
      visiting,
      urgent: visiting || context.catchUp,
      allowInactive: visiting,
    };
    context.catchUp = false;
    context.pollAt = context.watchAt = now + 10000;
    this.loading = true;
    this.limited = false;
    cx.spawn(async cx => {
      try {
        this.watch(cwd, context, cx);
        const dirtyAtListing = context.dirtyAt, { changed } = context;
        context.changed = undefined;
        for (const path of ["", ...this.folders]) {
          if (!this.current(context)) return;
          await this.loadFolder(path, context);
        }
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }).catch(/** @returns {null} */ () => null);
        if (!this.current(context)) return;
        const inside = top?.code === 0;
        const roots = inside ? [top.stdout.replace(/\r?\n$/, "")] : this.nestedRepos();
        this.roots = roots; // a change during the scans counts too
        // Many repositories can take long: show the names first.
        if (visiting && !inside) cx.notify();
        // Nested repositories take any scan of the last 10 seconds, unless a file in them changed.
        /** @type {(Scan | null)[]} */
        const results = [];
        const queue = roots.entries();
        const workers = Array.from({ length: SCANS }, async () => {
          for (const [i, root] of queue) {
            const after = inside || changed?.has(root) ? request.after : 0;
            results[i] = await repoStatus(root, on, { ...request, after }, cx, () => this.context === context);
          }
        });
        const [ignored] = await Promise.all([this.findIgnored(roots, ["", ...this.folders], on), ...workers]);
        if (results.includes(null) || !this.current(context)) return;
        this.ignored = new Set(ignored);
        let covered = dirtyAtListing;
        if (inside) {
          const [{ started, pollAt, watchAt }] = results;
          context.lastStatus = started;
          context.pollAt = pollAt;
          context.watchAt = watchAt;
          covered = Math.min(dirtyAtListing, started);
          if (request.urgent && request.after > started) context.catchUp = true;
        } else {
          context.watchAt = Date.now();
          context.pollAt = Math.max(context.pollAt, ...results.map(scan => scan.pollAt));
        }
        if (context.dirtyAt <= covered) context.dirtyAt = 0;
        this.git = treeState(roots.map((root, i) => ({ root, status: results[i].status?.code === 0 ? results[i].status.stdout : "" })), this.reals.get("") ?? cwd);
        this.children.clear();
        this.error = null;
      } catch (e) { if (this.current(context)) this.error = errorMessage(e); }
      finally {
        if (this.context === context) this.loading = false;
        cx.notify();
      }
    });
  }

  /** @param {string} path @param {Context} cx */
  toggle(path, cx) {
    if (this.folders.has(path)) {
      for (const folder of [...this.folders]) if (folder === path || folder.startsWith(path + "/")) {
        this.folders.delete(folder);
        this.entries.delete(folder);
        this.reals.delete(folder);
        this.children.delete(folder);
      }
    } else {
      this.folders.add(path);
      if (!this.entries.has(path) && !this.pending.has(path)) {
        const context = this.context;
        this.pending.add(path);
        cx.spawn(async cx => {
          try {
            await this.loadFolder(path, context);
            cx.notify();
            for (const real of await this.findIgnored(this.roots, [path], context.on)) this.ignored.add(real);
            this.children.delete(path);
            // Color the repositories in it now, not at the next poll. A refresh that runs now can miss this folder.
            if (this.loading || this.entries.get(path)?.some(entry => entry.repo)) context.catchUp = true;
          } catch (e) { if (this.current(context)) this.error = errorMessage(e); }
          finally { if (this.context === context) this.pending.delete(path); cx.notify(); }
        });
      }
    }
    cx.notify();
  }

  /** The rows in one folder: what is on disk and what Git says was deleted. @param {string} path @param {string} real @param {boolean} gone @returns {Row[]} */
  rowsIn(path, real, gone) {
    const kept = this.children.get(path);
    if (kept) return kept;
    const entries = this.entries.get(path);
    if (!entries && !gone) return []; // still loading
    // Git's names have composed accents. The disk can have others.
    const place = real.normalize("NFC"), names = new Set(entries?.map(entry => entry.name.normalize("NFC")));
    // In a cut listing, a name that is not listed can still exist.
    const deleted = this.cut.has(path) ? [] : [...this.git.gone.get(place) ?? []].filter(([name]) => !names.has(name));
    /** @type {(Entry & { gone: boolean })[]} */
    const all = [...(entries ?? []).map(entry => ({ ...entry, gone: false })), ...deleted.map(([name, dir]) => ({ name, key: sortKey(name), dir, gone: true }))];
    const depth = path ? path.split("/").length : 0;
    if (deleted.length) all.sort(compareEntries);
    const rows = all.map(/** @returns {Row} */ ({ name, dir, gone, target }) => ({
      depth, dir, gone,
      path: path ? `${path}/${name}` : name,
      real: target ?? under(real, name),
      label: name.replace(/[\r\n\t]/g, " "),
      state: this.git.letters.get(under(place, name.normalize("NFC"))) ?? (gone ? "D" : this.ignored.has(under(place, name.normalize("NFC"))) ? "I" : ""),
    }));
    this.children.set(path, rows);
    return rows;
  }

  // The real path of the file in the active tab, if it is on this panel's machine.
  shownFile() {
    const tab = spaces().find(s => s.active)?.tabs.find(t => t.active);
    const editors = panes().filter(p => p.mod === EDITOR && p.name && p.tab === tab?.id);
    const name = (editors.find(p => p.focused) ?? editors[0])?.name;
    if (!name) return null;
    const path = keyPath(name);
    return name === fileKey(path, this.context.on) ? path : null;
  }

  /** The place of a file in the active tab, or -1. @param {string | null} [shown] */
  shownRow(shown = this.shownFile()) {
    return shown ? this.rows.findIndex(row => !row.dir && row.real === shown) : -1;
  }

  // The place of the row that the keyboard is on. If that row is gone, the
  // folder that held it, else the shown file, else the first row.
  cursorRow() {
    for (let path = this.cursor; path; path = path.slice(0, Math.max(0, path.lastIndexOf("/")))) {
      const at = this.rows.findIndex(row => row.path === path);
      if (at >= 0) return at;
    }
    return Math.max(0, this.shownRow());
  }

  /** @param {number} at @param {Context} cx */
  moveTo(at, cx) {
    this.keyboard = true;
    if (this.rows[at]) {
      this.cursor = this.rows[at].path;
      this.scroll.scroll_to_item(at); // only as far as needed
    }
    cx.notify();
  }

  // Pane navigation gave this panel the keyboard.
  /** @param {Context} cx */
  takeKeyboard(cx) {
    const shown = this.shownRow();
    this.focus.focus();
    this.moveTo(shown >= 0 ? shown : this.cursorRow(), cx);
  }

  // As in VS Code: ← folds or goes to the folder above, → unfolds or goes in.
  /** @param {KeyEvent} e @param {Context} cx */
  keyPressed(e, cx) {
    const { rows } = this, at = this.cursorRow(), row = rows[at];
    if (!row) return;
    const open = row.dir && this.folders.has(row.path);
    const page = Math.max(1, Math.floor(this.scroll.viewport_size().height / ROW) - 1);
    let next = at;
    switch (e.keystroke) {
      case "up": next = Math.max(0, at - 1); break;
      case "down": next = Math.min(rows.length - 1, at + 1); break;
      case "pageup": next = Math.max(0, at - page); break;
      case "pagedown": next = Math.min(rows.length - 1, at + page); break;
      case "home": next = 0; break;
      case "end": next = rows.length - 1; break;
      case "left":
        if (open) this.toggle(row.path, cx);
        else if (row.depth) next = rows.findIndex(({ path }) => path === row.path.slice(0, row.path.lastIndexOf("/")));
        break;
      case "right":
        if (row.dir && !open) this.toggle(row.path, cx);
        else if (rows[at + 1]?.depth > row.depth) next++;
        break;
      case "enter": if (!e.is_held) this.activate(row, cx); break;
      default: return;
    }
    cx.stop_propagation(); // else the list scrolls too
    this.moveTo(next, cx);
  }

  // A click leaves the keyboard in the terminal, as in Spaces. GPUI moves it
  // to the panel, so give it back once the press is over.
  /** @param {Context} cx */
  pointerPressed(cx) {
    this.keyboard = false;
    cx.timer.after(0, () => { if (this.focus?.is_focused()) giveKeyboardBack(); });
  }

  // Herdr does not say when the keyboard leaves, and then the ring must go.
  /** @param {Context} cx */
  watchRing(cx) {
    if (this.watching) return;
    this.watching = true;
    cx.timer.after(80, cx => {
      this.watching = false;
      if (this.keyboard && this.focus.is_focused()) this.watchRing(cx);
      else cx.notify();
    });
  }

  /** @param {Row} row @param {Context} cx */
  activate({ dir, gone, path }, cx) {
    const { cwd, on, space } = this.context;
    if (dir) this.toggle(path, cx);
    else if (!gone) cx.spawn(cx => openFile({ path: under(cwd, path), on, space }, cx));
  }

  // The list draws only the rows on screen, and takes the clicks for them.
  /** @param {Row} row @param {Look} look @param {boolean} selected @param {boolean} current @param {Color | null} ring */
  row({ depth, dir, gone, path, label, state }, look, selected, current, ring) {
    const text = selected ? look.selectedText : look.text, color = state ? look[state] : text;
    const open = this.folders.has(path), icon = dir ? null : fileIcon(path.slice(path.lastIndexOf("/") + 1), look === DARK);
    const about = [path.replace(/[\r\n\t]/g, " "), state && (dir ? FOLDER_STATE : FILE_STATE)[state]].filter(Boolean).join(" · ");
    return div().relative().w_full().h(ROW).px(INSET)
      .child(h_flex().id(`file-${path}`).role("tree_item").aria_level(depth + 1).aria_selected(selected).accessibility_label(dir ? `${about}, ${open ? "open" : "closed"}` : about).tooltip(about)
        .when(current, el => el.aria_active_descendant())
        .size_full().rounded(4).border_1().border_color((current && ring) || "#00000000").pl(INDENT + depth * INDENT - RING).pr(8 - RING).items_center()
        .when(selected, el => el.bg(look.selected))
        .when(!selected, el => el.hover(s => s.bg(look.hover)))
        .when(dir || !gone, el => el.cursor_pointer())
        .child(dir
          ? svg(`mods/files/chevron-${open ? "down" : "right"}.svg`).size(BOX).ml(3).mr(-3).flex_none().text_color(text)
          // The glyph is 1.5 times the text and hangs 1 px over each side of its box.
          : svg(icon.path).size(BOX + 2).mx(-1).flex_none().text_color(icon.color))
        .child(div().flex_1().min_w(0).ml(GAP).truncate().text_color(color).when(gone, el => el.line_through()).child(label))
        .when(Boolean(state) && state !== "I", el => el.child(dir
          ? div().size(6).ml(GAP).flex_none().rounded(3).opacity(0.4).bg(color)
          : div().ml(GAP).flex_none().text_size(11).font_semibold().text_color(color).child(state))))
      // One guide line for each open folder above.
      .children(Array.from({ length: depth }, (_, i) => div().absolute().left(INSET + BOX + i * INDENT).top(0).w(1).h(ROW).bg(look.guide)));
  }

  /** Adds the rows of a folder and of the open folders in it. @param {string} prefix @param {string} real @param {boolean} gone @param {Row[]} out */
  tree(prefix, real, gone, out) {
    for (const row of this.rowsIn(prefix, real, gone)) {
      if (out.length >= TOTAL) break;
      out.push(row);
      if (row.dir && row.depth < 40 && this.folders.has(row.path)) this.tree(row.path, this.reals.get(row.path) ?? row.real, row.gone, out);
    }
    return out;
  }

  /** @param {Context} cx */
  render(cx) {
    if (this.key() !== this.context?.key) this.refresh(cx);
    else this.refreshIfDue(cx);
    const t = /** @type {Record<string, Color>} */ (theme());
    const bare = props()?.bare === true, root = this.context.cwd;
    const rows = this.rows = this.tree("", this.reals.get("") ?? root, false, []);
    const look = settings().dark ? DARK : LIGHT, shown = this.shownFile(), current = this.cursorRow();
    const ring = this.keyboard && this.focus?.is_focused() ? t.accent : null;
    if (ring) this.watchRing(cx);
    return v_flex().id("files").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(12)
      .when(!bare, el => el.rounded(10).bg(t.background).border_1().border_color(t.border))
      .child(h_flex().h(bare ? 32 : 42).flex_none().px(14).gap(8).items_center()
        .when(bare, el => el.text_size(12.5))
        .when(!bare, el => el.border_b(1).border_color(t.border))
        .child((bare ? div().font_medium() : div().font_semibold()).child("Files"))
        .child(div().flex_1().min_w(0).truncate().text_right().text_size(bare ? 12.5 : 12).text_color(t.dim).child(root?.split(/[\\/]/).pop() ?? "")))
      .when(rows.length > 0, el => el.child(div().id("files-tree").role("tree").accessibility_label("Files").relative().flex_1().min_h(0)
        .when(Boolean(this.focus), el => el.track_focus(this.focus)).tab_index(0)
        .on_key_down((e, cx) => this.keyPressed(e, cx))
        // The key down for Tab into this panel went to the previous view.
        .on_key_up((e, cx) => { if (e.keystroke === "tab" || e.keystroke === "shift-tab") this.moveTo(this.cursorRow(), cx); })
        .on_mouse_down("left", (_e, cx) => this.pointerPressed(cx))
        .on_mouse_down("right", (_e, cx) => this.pointerPressed(cx))
        .child(v_virtual_list("files-rows", rows.length, ROW, i => rows[i].path, ({ start, end }) =>
          rows.slice(start, end).map((row, i) => this.row(row, look, !row.dir && row.real === shown, start + i === current, ring)))
          .size_full().track_scroll(this.scroll)
          .on_item_click((path, cx) => {
            const row = this.rows.find(row => row.path === path);
            if (!row) return;
            this.cursor = path;
            this.activate(row, cx);
          }))
        .child(Scrollbar.vertical("files-rows").viewport_from_layout().absolute().inset_0())))
      .when(Boolean(this.error) || !rows.length, el => el.child(div().p(8).text_size(12).text_color(t.dim).child(this.error || (this.loading ? "Loading files…" : root ? "No files" : "No folder"))))
      .when(this.limited || rows.length >= TOTAL, el => el.child(div().flex_none().p(8).text_size(11).text_color(t.dim).child("File list limited to 500 entries per folder and 5,000 total")));
  }
}

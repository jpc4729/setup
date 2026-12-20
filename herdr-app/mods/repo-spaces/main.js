// The Spaces section of the workbench sidebar: agent sessions by repo and
// checkout for checkouts in ~/.local/src/<owner>/<repo>/<folder>, by root
// folder and branch elsewhere, and a row for each remote space. What each row
// shows and does, its menus, the palette entries and the git and worktree
// actions are in AGENTS.local.md in the app's folder (~/.config/herdr-app).
// The view coordinates row focus, menu actions, dragging and space order.
// The model discovers repositories and live sessions. SessionHistory tracks
// saved and recently closed sessions. GitEngine owns Git operations.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Popup, ScrollHandle } from "gpui-base";
import {
  spaces, machines, panes, run, exec, openOverlay, theme, layout, home, checking, nextCommand, keys, window, shared,
  setShared, knownAgents, notify,
} from "herdr";
import {
  build, reorder, moves, nextWaiting, freshProfiles, pinnedRepos, sessionLabel, ownerHint, revealTarget, hasKid,
  herdOpen, toggleHerds, keepShutAfter, startContext, sessionId,
} from "./model.js";
import {
  capital, errorText, paletteHint, countParts, placeLabel, menuHeader, sidebarLayout, rowLanes, placeKind, factsPath,
  repoMenu, remoteMenu, sessionMenu, kidMenu, savedMenu, checkoutItems, withActions, menuRows, checkoutParts,
  copiedToast, placeTip, MENU_WIDTH, HEADER_RIGHT, icon, tone,
} from "./menus.js";
import { closedIn, closedItems, withClosed } from "./closed.js";
import { IDS_EVERY, SessionHistory, resumeSaved, terminalList } from "./sessions.js";
import { GitEngine, AUTOFETCH_TICK } from "./git.js";
import { factsOf } from "./git-io.js";
import { RowFocus, RING } from "./focus.js";
import {
  search, ROW_HEIGHT, pad, logo, chromeIcon, rowButton, foldButton, changesDot, countChip, alertButton, menuLine,
  savedNote, summary, herd, herdLabel, treeLines, waitingLine, compact,
} from "./rows.js";

/** @import { ClickEvent, Context, Element, MouseMoveEvent, MouseButtonEvent, Point, Task } from "gpui-kit" */
/** @import { OverlaySpec, SpaceInfo } from "herdr" */
/** @import { Container, Entry, Group, Item, Jump, Kid, Pin, Place, Row, Saved, SavedState } from "./model.js" */
/** @import { Actions, MenuLine, Palette, RowKind } from "./menus.js" */
/** @import { Facts, Git } from "./git-state.js" */
/** @import { RowAction, RowButton } from "./rows.js" */
/** @typedef {Awaited<ReturnType<typeof knownAgents>>} KnownAgents */
/** @typedef {ReturnType<GitEngine["prOf"]>} Pr */
/** @typedef {{step?: string, repo?: string, path?: string, worktree?: string, branch?: string, folder?: string, label?: string, agents?: KnownAgents, profileTsv?: string, session?: Pick<Saved, "target" | "title" | "profile">}} Start */
/** @typedef {{id: string, path: string, scroll: ScrollHandle, read?: Promise<Facts>}} OpenMenu */
/** @typedef {{tip: string, label: string, caption?: () => string, items: () => MenuLine[], choose: (key: string, cx: Context) => void, folders?: string[], facts?: string, spin?: boolean}} Menu */
/** @typedef {Record<string, RowButton>} Buttons */
/** @typedef {Record<string, Element | Element[]>} Parts */
/** @typedef {{kind: RowKind, tip: string, depth: number, inline: boolean, label?: string, pr?: Pr, status?: Parts, actions?: Buttons, menu?: Menu, start?: RowAction, hold?: RowAction, a11y?: string}} FoldOptions */
/** @typedef {{kind: RowKind, left: number, lines?: string[], onClick: (e: ClickEvent, cx: Context) => void, menu: Menu, status?: Parts, label?: string}} LeafOptions */

/** @param {unknown} node @param {string} id @returns {{id: unknown, size?: {px?: number}}} */
function find(node, id) {
  if (!node || typeof node !== "object") return null;
  if ("id" in node && node.id === id) return node;
  if (!("children" in node) || !Array.isArray(node.children)) return null;
  for (const child of node.children) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, as in the shipped mods.
const sidebarWidth = () => find(layout(), "sidebar")?.size?.px ?? Infinity;

// A press held this long without moving HOLD_SLOP px is a hold, not a click
// (see holdable): macOS's long-press delay.
const HOLD_MS = 500;
const HOLD_SLOP = 4;

// Each of these opens in a new space, so the tab bar shows only the new
// session; the session shows under the row that its folder gives, whatever its
// space. A remote row's "+": `workbench --here` in `path` on `machine`, which asks for
// the profile or tool to start there, or a saved session of that folder to resume.
/** @param {string} path @param {string} machine */
const startHere = (path, machine) => run("space.new", { folder: path, machine, argv: ["workbench", "--here"] });
// A row's terminal: a shell in `path` on `machine` ("" for this computer).
/** @param {string} path @param {string} machine */
const terminalIn = (path, machine = "") => run("space.new", { folder: path, machine });

/** @param {...string} args */
const pinData = (...args) => exec("zsh", ["-f", `${home()}/.local/bin/workbench-data.zsh`, ...args]);

// Copies `text` and says so, by `what` it is, such as "path".
/** @param {Context} cx @param {string} what @param {string} text */
function copy(cx, what, text) {
  cx.write_to_clipboard(text);
  notify(copiedToast(what, text));
}

// Shows a session or sub-agent row (a session row has `kids`). pane.focus also
// shows the pane's space and tab; a session with no pane shows its space, and a
// sub-agent with none shows over the tab, as in the shipped agents mod.
/** @param {Row} x */
function show(x) {
  if (x.pane) return run("pane.focus", { pane: x.pane });
  return x.kids ? run("space.select", { id: x.space }) : run("terminal.peek", { terminal: x.terminal });
}

// After a batch of moves, the next one waits this long for the app to settle.
const SETTLE = 1000;
const TRIES = 3;

// A set of keys that localStorage keeps as a JSON array under `name`.
/** @param {string} name @returns {Set<string>} */
function stored(name) {
  try { return new Set(JSON.parse(localStorage.getItem(name) ?? "[]")); } catch { return new Set(); }
}

// Other windows share storage. Change only the key the user clicked.
/** @param {string} name @param {string} key @param {boolean} wasSet */
function toggleStored(name, key, wasSet) {
  const current = stored(name);
  if (wasSet) current.delete(key);
  else current.add(key);
  localStorage.setItem(name, JSON.stringify([...current]));
  return current;
}

/** @param {SpaceInfo[]} sp @param {Pin[]} [pins] */
const sidebar = (sp, pins) => build(sp, panes(), terminalList(), home(), stored("repos.order"), pins);

export default class RepoSpaces extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    /** @type {Set<string>} */
    this.folded = stored("repos.folded");
    /** @type {Set<string>} */
    this.eyes = stored("repos.saved"); // the keys of the places that show their saved sessions
    this.herds = stored("repos.herds"); // the ids of the sessions with collapsed sub-agents
    /** @type {string} */
    this.pressed = null;
    /** @type {string} */
    this.over = null;
    /** @type {string} */
    this.revealed = null;
    /** @type {string} */
    this.keepShut = null; // the reveal target on which the user shut its collapsed session again, until the reveal moves on
    // The git reads and operations of the local places; an operation's end
    // loads the open menu's Stash and Pop state again.
    this.engine = new GitEngine(sidebar, (path, cx) => { if (this.menu?.path === path) this.loadFacts(path, cx); }, (props) => this.openStart(props), (spec) => this.showOverlay(spec));
    /** @type {OpenMenu} */
    this.menu = null; // the open menu: { id } of its row, with `path`, the checkout whose facts it shows, or null
    /** @type {string} */
    this.menuRow = null; // the row that gets the keyboard back when its menu closes
    /** @type {string} */
    this.menuKey = null; // keep the same action highlighted when a PR appears or goes away
    /** @type {Facts} */
    this.facts = null; // the open menu's checkout's factsOf, null while they load
    /** @type {string} */
    this.hovered = null; // the id of the row under the pointer
    /** @type {{at: Point, task: Task}} */
    this.holding = null; // the left press that holdable times: { at: its window position, task }, null with none
    /** @type {string} */
    this.held = null; // the id of the row whose hold ran, whose next click does nothing
    this.focus = new RowFocus(cx.focus_handle()); // the rows' keyboard focus, with their menu's
    /** @type {KnownAgents} */
    this.agents = [];
    this.scroll = ScrollHandle.new();
    /** @type {{key: string, at: number, tries: number}} */
    this.asked = null; // the last batch of moves: { key, at, tries }
    /** @type {Jump} */
    this.jump = null; // the last jump to a waiting row, as nextWaiting gives it
    this.sessions = new SessionHistory(this.engine.copyId);
    if (checking()) return;
    this.preloadProfiles(cx);
    cx.timer.every(IDS_EVERY, (cx) => this.sessions.resolveIds(cx, true));
    // A batch that lost a sync race is tried again once the app settles.
    cx.timer.every(SETTLE, (cx) => { if (this.asked && this.asked.tries < TRIES && Date.now() - this.asked.at >= SETTLE) cx.notify(); });
    // A render loads the shown lists of saved sessions and the git reads that are due.
    cx.timer.every(SETTLE, (cx) => { if (Date.now() >= Math.min(this.sessions.staleAt, this.engine.staleAt)) cx.notify(); });
    cx.timer.every(AUTOFETCH_TICK, (cx) => this.engine.autoFetch(cx));
    cx.spawn(async (cx) => {
      try { this.agents = await knownAgents(); } catch { this.agents = []; }
      cx.notify();
    });
    // The mod's commands, such as a key bound to repo-spaces.next-waiting.
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "next-waiting") this.showNextWaiting();
        if (command === "accounts") this.openAccounts();
        if (command === "reopen-closed") this.sessions.reopenLast(cx);
        if (command === "show-panels") {
          const enabled = shared("workspace.panels");
          setShared("workspace.panels", [...new Set([...(Array.isArray(enabled) ? enabled : []), "files", "changes"])]);
        }
        if (command === "focus") this.focusCommand();
        if (command === "finish" || command === "finish-current") this.engine.finishCommand(command, cx);
        if (command.startsWith("git-") || command.endsWith("-confirmed")) this.engine.gitCommand(command, cx);
        if (command.startsWith("worktree-")) this.engine.worktreeCommand(command, cx);
        cx.notify();
      }
    });
  }

  close() {
    this.engine.close();
  }

  // Check on first render and after a popup write. A hover also picks up
  // shell changes, at most once per 30 seconds, even after a failed scan.
  /** @param {Context} cx @param {boolean} hover @returns {void} */
  refreshPins(cx, hover = false) {
    if (checking() || this.loadingPins) return;
    const stamp = shared("repo-start.pinsChanged");
    if (this.pinsAt && this.pinStamp === stamp && (!hover || Date.now() - this.pinsAt < 30_000)) return;
    this.loadingPins = true;
    cx.spawn(async (cx) => {
      const read = () => pinData("pins").catch(/** @returns {null} */ () => null);
      let r = await read();
      // During installation the sidebar can reload before the new helper is installed.
      if (!this.pinsAt && r?.code !== 0) {
        await cx.sleep(2_000);
        r = await read();
      }
      this.loadingPins = false;
      // A write during discovery invalidates the result. Read again once.
      if (stamp !== shared("repo-start.pinsChanged")) return this.refreshPins(cx);
      this.pinStamp = stamp;
      this.pinsAt = Date.now();
      if (r?.code !== 0) return;
      this.pins = pinnedRepos(r.stdout, home());
      cx.notify();
    });
  }

  // Profiles are the same in every local folder. Only the popup parses them.
  // On a failed preload the popup retries and shows any error there.
  /** @param {Context} cx */
  preloadProfiles(cx) {
    if (this.loadingProfiles || freshProfiles(this.profileCache, Date.now())) return;
    this.loadingProfiles = true;
    cx.spawn(async () => {
      try {
        const r = await exec(`${home()}/.local/bin/workbench`, ["--list", "profiles"]);
        if (r.code === 0 && r.stdout.trim()) this.profileCache = { tsv: r.stdout, at: Date.now() };
      } catch {
        this.profileCache = null;
      } finally {
        this.loadingProfiles = false;
      }
    });
  }

  // Moves the spaces of each repo next to each other in the app's order. The list
  // already shows them that way; this makes space.next and space.prev agree.
  // Each move stays inside its machine's block. A move can lose a sync race:
  // the timer in init tries again after SETTLE, at most TRIES times for the same order.
  /** @param {string[]} order @param {string[]} target */
  follow(order, target) {
    if (order.every((id, i) => id === target[i])) { this.asked = null; return; }
    const key = JSON.stringify([order, target]);
    const last = this.asked;
    if (last && (Date.now() - last.at < SETTLE || (last.key === key && last.tries >= TRIES))) return;
    this.asked = { key, at: Date.now(), tries: last?.key === key ? last.tries + 1 : 1 };
    for (const move of moves(order, target)) run("space.move", move);
  }

  // Shows the next waiting session or sub-agent, from the app's state now. A
  // jump is a new reveal, so a chip click from an earlier one no longer holds.
  showNextWaiting() {
    const next = nextWaiting(sidebar(spaces()), this.jump);
    this.jump = next.jump;
    if (!next.row) return;
    this.keepShut = null;
    show(next.row);
  }

  /** @param {string} key @param {Context} cx */
  fold(key, cx) {
    this.folded = toggleStored("repos.folded", key, this.folded.has(key));
    cx.notify();
  }

  // Folds the row `key`, or unfolds it when `folded` is false, unless it already is.
  /** @param {string} key @param {boolean} folded @param {Context} cx */
  setFolded(key, folded, cx) {
    if (this.folded.has(key) !== folded) this.fold(key, cx);
  }

  // The chip of the session `e`: an `open` one collapses, also while it only
  // shows to reveal `target`, which then stays hidden. Other windows share
  // storage, so start from what it holds now. A machine whose layout is not
  // ready can hold live sessions that build does not see, so keep their ids.
  /** @param {Entry} e @param {boolean} open @param {string} target @param {Context} cx */
  toggleHerd(e, open, target, cx) {
    if (!open) this.keepShut = null;
    else if (hasKid(e, target)) this.keepShut = target;
    const ready = machines().every((m) => m.layout === "ready");
    const ids = toggleHerds(stored("repos.herds"), e.id, open, sidebar(spaces()).rows, ready);
    localStorage.setItem("repos.herds", JSON.stringify(ids));
    this.herds = new Set(ids);
    cx.notify();
  }

  // Turns Saved sessions of the place `key` on or off: turned on, its list loads anew.
  /** @param {string} key @param {Context} cx */
  toggleSaved(key, cx) {
    this.eyes = toggleStored("repos.saved", key, this.eyes.has(key));
    this.sessions.saved.delete(key);
    cx.notify();
  }

  // The tool's entry among the agents the app knows, as in repo-start: claude
  // and codex by key, agy by the command that starts it.
  /** @param {string} tool */
  agent(tool) {
    return this.agents.find((a) => a.key === tool || a.run?.[0] === tool);
  }

  // Loads what Stash and Pop need for the open menu of `path`. Until it loads,
  // and after a read that failed, both stay off as "checking"; the palette's
  // Stash and Pop read again and say what failed.
  /** @param {string} path @param {Context} cx */
  loadFacts(path, cx) {
    this.facts = null;
    const read = factsOf(path).catch(/** @returns {null} */ () => null);
    this.menu.read = read;
    cx.spawn(async (cx) => {
      const facts = await read;
      if (this.menu?.read !== read) return;
      this.facts = facts;
      cx.notify();
    });
  }

  // Opens the menu of the row `id`, with the keyboard in it. `factsPath` is
  // the checkout whose Stash and Pop facts the menu loads, if any; no menu
  // keeps the facts of the last one. `folders`, those of the menu's closed
  // sessions, are checked for any that is gone.
  /** @param {string} id @param {Context} cx @param {string} factsPath @param {string[]} folders */
  openMenu(id, cx, factsPath = null, folders = []) {
    this.focus.menuOpening();
    this.menu = { id, path: factsPath, scroll: ScrollHandle.new() };
    this.menuRow = id;
    this.menuKey = null;
    this.facts = null;
    if (factsPath) this.loadFacts(factsPath, cx);
    if (folders.length) this.sessions.checkFolders(folders, cx);
    cx.notify();
  }

  // Closes the open menu; `refocus` gives the keyboard back (see menuClosed).
  /** @param {Context} cx @param {boolean} refocus */
  closeMenu(cx, refocus = true) {
    if (!this.menu) return;
    this.menu = null;
    this.focus.menuClosed(this.menuRow, refocus);
    cx.notify();
  }

  // The repo-start popup, with `props` as its header comment gives them: {}
  // at the repos; { repo, path, step? } at the checkouts of `repo`
  // (owner/repo), which git lists from `path`, any checkout of it, or at a new
  // worktree's branch name with `step` "branch"; { repo?, folder, label, profileTsv, agents }
  // at the profiles of `folder`; { step: "continue", folder, session } at the
  // Claude profiles to continue a saved session in; { step: "actions", repo,
  // path, worktree, branch? } at a worktree's actions; and { step: "cleanup",
  // repo, path } at the merged worktrees and branches of the repo whose
  // primary checkout or any checkout is `path`. Each also gets, as the app
  // is now, `open`, the folders with sessions, which it marks; `sessions` and
  // `busy` (see startContext); and `engine`, the copyId of this sidebar copy's
  // engine, the one that takes the popup's worktree requests.
  /** @param {Start} props */
  openStart(props) {
    const { items, open } = sidebar(spaces(), this.pins);
    const { sessions, busy } = startContext(items);
    this.showOverlay({ mod: "repo-start", kind: "popup", width: 420, height: 440, props: { ...props, open, sessions, busy, engine: this.engine.copyId } });
  }

  // The Accounts dialog: each tool's accounts, their usage and limits.
  openAccounts() {
    this.showOverlay({ mod: "accounts", kind: "dialog", width: 560, height: 600 });
  }

  // Opens the overlay `spec`, a popup or dialog, after noting whether the
  // sidebar had the keyboard: the "focus" after it closes gives it back only then.
  /** @param {OverlaySpec} spec */
  showOverlay(spec) {
    this.focus.overlayOpening();
    openOverlay(spec);
  }

  // Runs `command` on the space `id`, which opens Herdr's own prompt: the
  // "focus" after it closes follows the rule of showOverlay.
  /** @param {string} command @param {string} id */
  spacePrompt(command, id) {
    this.focus.overlayOpening();
    run(command, { id });
  }

  // The "focus" command: the shown session's row takes the keyboard, else
  // the first row (see focusCommand in focus.js).
  focusCommand() {
    const { shown } = sidebar(spaces(), this.pins);
    this.focus.focusCommand(shown && (shown.kids ? shown.id : `sub-${shown.terminal}`));
  }

  // Whether the row `id` has the keyboard.
  /** @param {string} id */
  isFocused(id) {
    return Boolean(this.focus.handles.get(id)?.is_focused());
  }

  // The row under the pointer: `on` when the pointer enters the row `id`.
  /** @param {string} id @param {boolean} on @param {Context} cx */
  hover(id, on, cx) {
    const next = on ? id : this.hovered === id ? null : this.hovered;
    if (next === this.hovered) return;
    this.hovered = next;
    cx.notify();
  }

  // The menu of the checkout or folder `x` with `git` (null for no repo):
  // [id, label, icon, action] each, null for a separator.
  /** @param {Place} x @param {Git} git @param {Pr} pr */
  menuItems(x, git, pr = git && this.engine.prOf(x.path)) {
    return checkoutItems(git, git ? this.engine.actionsOf(x.path, git, this.facts) : null, this.eyes.has(x.key), pr);
  }

  // Runs the git item `id` of the checkout `path`, after closing the menu.
  /** @param {string} id @param {string} path @param {Context} cx */
  chooseItem(id, path, cx) {
    this.closeMenu(cx);
    if (id === "remove") return cx.spawn(() => this.engine.openActions(path));
    if (id === "output" || id === "settings") return this.engine.openGitFor(id, path);
    const selected = { git: this.engine.git.get(path), stashSha: this.facts?.stashSha };
    cx.spawn((cx) => this.engine.request(id, path, cx, selected));
  }

  // Runs the item `id` of the checkout or folder menu of `x`, whose starts
  // are `starts` (see placeActions). A folder outside git copies its own
  // path and name; a checkout copies its worktree's.

  /** @param {string} id @param {Place} x @param {Buttons} starts @param {Context} cx @param {Pr} pr @param {Git} git */
  choosePlace(id, x, starts, cx, pr, git) {
    if (id === "new" || id === "terminal") return starts[id].start(cx);
    if (id === "saved") return this.toggleSaved(x.key, cx);
    if (id === "copy-path") return this.copyPath(x, cx);
    if (id === "copy-name") return this.copyName(x, cx);
    if (id === "finish") return cx.spawn(() => this.engine.openFinish({ folder: x.path, branch: x.branch ?? git?.branch, git }));
    if (id === "code") return cx.spawn(() => this.engine.openInCode(x.path));
    if (id === "pr") return cx.spawn(() => this.engine.viewPr(x.path, pr));
    this.chooseItem(id, x.path, cx);
  }

  // Copies the path of the checkout or folder `x`, as a held press on its
  // row does: a checkout's worktree root, a folder outside git its own.
  /** @param {Place} x @param {Context} cx */
  copyPath(x, cx) {
    if (!this.engine.git.get(x.path)) return copy(cx, "path", x.path);
    return cx.spawn((cx) => this.engine.copyWorktree(x.path, false, cx));
  }

  // Copies the name of the checkout or folder `x`: a checkout's worktree
  // folder, a folder outside git its own.
  /** @param {Place} x @param {Context} cx */
  copyName(x, cx) {
    if (!this.engine.git.get(x.path)) return copy(cx, "name", x.path.split("/").pop() || x.path);
    return cx.spawn((cx) => this.engine.copyWorktree(x.path, true, cx));
  }

  // The menu of the row `id`, styled like the shipped menu mod, for every
  // row kind. `menu` has `label`, what a screen reader calls it; `caption()`,
  // an optional header line; `items()`, [id, label, icon, action] each, null
  // for a separator, a string for a group's header; `folders`, those of its
  // closed sessions, if any; and `choose(id, cx)`, which runs an item after the menu
  // closes. ↑ and ↓ move through all items (see menuRows), Enter runs one
  // that is on, Esc closes and a press outside closes it. An item that is off
  // keeps its reason at its right and a dim label.
  /** @param {string} id @param {Menu} menu @param {Palette} t */
  rowMenu(id, menu, t) {
    const rows = menuRows(menu.items());
    const caption = menu.caption?.() ?? null;
    const live = rows.filter((row) => row?.action);
    const scroll = this.menu?.scroll;
    let at = Math.max(0, live.findIndex((row) => row.key === this.menuKey));
    /** @param {typeof rows[number]} item @param {Context} cx */
    const pick = ({ key, action }, cx) => {
      if (!action.enabled) return;
      this.closeMenu(cx);
      menu.choose(key, cx);
    };
    return v_flex().id(`menu-${id}`).track_focus(this.focus.menuFocus).w(MENU_WIDTH).p(5).rounded(8).bg(t.popover).border_1().border_color(t.border).text_size(12.8)
      .when(Boolean(scroll), (el) => el.max_h(440).min_h(0).overflow_y_scrollbar().mode("hover").track_scroll(scroll))
      .role("menu").accessibility_label(menu.label)
      .on_mouse_down_out((_e, cx) => this.closeMenu(cx, false))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_key_down((e, cx) => {
        if (e.key === "down") at = (at + 1) % live.length;
        else if (e.key === "up") at = (at + live.length - 1) % live.length;
        else if (e.key === "enter") pick(live[at], cx);
        else if (e.key === "escape") this.closeMenu(cx);
        else return;
        this.menuKey = live[at].key;
        scroll?.scroll_to_item(rows.indexOf(live[at]) + (caption ? 1 : 0));
        cx.stop_propagation();
        cx.notify();
      })
      .when(Boolean(caption), (el) => el.child(div().h(26).flex_none().px(8).flex().items_center().text_size(11.5).text_color(t.dim).child(div().truncate().child(caption))))
      .children(rows.map((row) => {
        if (!row) return menuLine(t);
        if (row.header) return div().h(24).flex_none().px(8).flex().items_center().text_size(11.5).text_color(t.dim).child(div().truncate().child(row.header));
        const { key, label, icon, action, said, stop } = row;
        return h_flex().id(`menu-${key}-${id}`).h(31).flex_none().px(8).gap(9).rounded(7).items_center()
          .role("menu_item").accessibility_label(said)
          .text_color(action.enabled ? t.foreground : t.dim)
          .when(stop === at, (el) => el.bg(t.selected).aria_active_descendant())
          .when(Boolean(action.tip), (el) => el.tooltip(action.tip))
          .when(action.enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover))
            .on_click((_e, cx) => { cx.stop_propagation(); pick(row, cx); }))
          .child(action.busy ? svg(chromeIcon("spinner")).size(14).flex_none().text_color(t.muted).spin(900) : svg(icon).size(14).flex_none().text_color(action.enabled ? t.muted : t.dim))
          .child(div().flex_1().truncate().child(label))
          .child(div().flex_none().text_size(11).text_color(t.dim).child(action.hint));
      }));
  }

  // A row's "…", which opens `menu` (see rowMenu) anchored to it; `menu.facts`
  // is the checkout whose facts it loads, and a `menu.spin` one spins while
  // a git action runs there.
  /** @param {string} id @param {Menu} menu @param {Palette} t */
  more(id, menu, t) {
    const open = this.menu?.id === id;
    const dots = rowButton(`more-${id}`, {
      icon: "mods/repo-spaces/ellipsis.svg", size: 14, spin: Boolean(menu.spin), on: open, tip: menu.tip,
      start: (cx) => (open ? this.closeMenu(cx) : this.openMenu(id, cx, menu.facts ?? null, menu.folders)),
    }, t);
    return Popup.new(`menu-popup-${id}`, dots).anchor("top_right")
      .when(open, (el) => el.content(this.rowMenu(id, menu, t)));
  }

  // The right of the row `id` by its `lanes` (see rowLanes): the inline
  // actions it shows among `actions`, by name, then its "…" with `menu`.
  /** @param {string} id @param {ReturnType<typeof rowLanes>} lanes @param {Buttons} actions @param {Menu} menu @param {Palette} t */
  trailing(id, lanes, actions, menu, t) {
    const buttons = lanes.actions.filter((name) => actions[name]).map((name) => rowButton(`${name}-${id}`, actions[name], t));
    const items = [...buttons, ...(lanes.more && menu ? [this.more(id, menu, t)] : [])];
    return items.length ? [h_flex().flex_none().gap(2).items_center().children(items)] : [];
  }

  // The saved sessions of the place `x` with Saved sessions on, after its live ones at
  // their `depth`, else a line that says they load, failed or are none.
  /** @param {Place} x @param {number} depth @param {Context} cx @param {Palette} t */
  savedRows(x, depth, cx, t) {
    const state = this.sessions.loadSaved(x, cx);
    const id = `saved-${x.key}`;
    if (state?.error) return [savedNote(id, state.error, depth, t)];
    if (!state?.list) return [savedNote(id, "Loading saved sessions…", depth, t)];
    if (!state.list.length) return [savedNote(id, "No saved sessions", depth, t)];
    return state.list.map((s) => this.savedRow(`${id}-${s.profile}-${s.target}`, s, x, depth, t, state));
  }

  // A saved session: an empty state cell, its tool's logo, its title and its
  // owner and age, all dim. A click resumes it; its menu also continues a
  // Claude one in another Claude profile and copies its ID.
  /** @param {string} id @param {Saved} s @param {Place} place @param {number} depth @param {Palette} t @param {SavedState} state */
  savedRow(id, s, place, depth, t, state) {
    const { path } = place;
    const owner = ownerHint(s.profile, s.tool);
    const tip = `Resume “${s.title}”${owner ? ` in ${owner}` : ""}`;
    /** @param {Context} cx */
    const resume = (cx) => {
      resumeSaved(path, s);
      // Hide only this result. A refresh or turning Saved sessions on again allows a retry.
      if (state.list) state.list = state.list.filter((row) => row !== s);
      cx.notify();
    };
    /** @type {Menu} */
    const menu = {
      tip: `Actions for ${s.title}`, label: s.title,
      items: () => withActions(savedMenu({ claude: s.tool === "claude" })),
      choose: (key, cx) => {
        if (key === "resume") return resume(cx);
        if (key === "continue") return this.openStart({ step: "continue", folder: path, session: { target: s.target, title: s.title, profile: s.profile } });
        if (key === "copy-id") return copy(cx, "session ID", sessionId(s));
      },
    };
    const lanes = rowLanes("saved", { hovered: this.hovered === id, focused: this.isFocused(id), menuOpen: this.menu?.id === id });
    const row = h_flex().id(id).h(ROW_HEIGHT).flex_none().pl(pad(depth) - RING).pr(8 - RING).gap(6).items_center().rounded(6).text_size(12)
      .tooltip(tip).accessibility_label(tip)
      .hover((st) => st.bg(t.hover))
      .on_hover((on, cx) => this.hover(id, on, cx))
      .on_click((_e, cx) => resume(cx))
      .on_mouse_down("right", (_e, cx) => this.openMenu(id, cx))
      .child(div().flex_none().w(12))
      .child(logo(this.agent(s.tool), t))
      .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(sessionLabel(s.title, place)))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(owner ? `${owner} · ${s.age}` : s.age))
      .children(this.trailing(id, lanes, {}, menu, t));
    return this.focus.focusable(row, id, { activate: resume, menu: (cx) => this.openMenu(id, cx) }, t);
  }

  // A repo, pinned repo, checkout, folder or remote row of `kind` at `depth`
  // (see rowLanes). A click, Enter and its chevron fold or unfold it, and ←
  // and → fold and unfold it, except on an idle pin, which has no chevron and
  // where `start` runs on a click and Enter to open the picker. A steady
  // press runs `hold(cx)`, if any (see holdable). `status` holds its status
  // parts by name, `actions` its inline actions by name and `menu` what its
  // "…" and a right-click open (see rowMenu). `inline` says whether a hover
  // shows the inline actions. `a11y` is a place's screen reader label.
  /** @param {Container & {branch?: string}} row @param {FoldOptions} options @param {Palette} t */
  foldRow(row, { kind, tip, depth, inline, label = row.label, pr = null, status = {}, actions = {}, menu = null, start = null, hold = null, a11y = null }, t) {
    const id = row.id;
    const folded = !start && this.folded.has(row.key);
    const selected = row.selected;
    const parts = folded ? { ...status, summary: summary(row, t) } : status;
    const lanes = rowLanes(kind, { inline, hovered: this.hovered === id, menuOpen: this.menu?.id === id, parts: Object.keys(parts) });
    /** @param {Context} cx */
    const fold = (cx) => this.fold(row.key, cx);
    const activate = start ?? fold;
    /** @type {RowAction} */
    const openMenu = menu && ((cx) => this.openMenu(id, cx, menu.facts ?? null, menu.folders));
    const element = h_flex().id(id).h(ROW_HEIGHT).flex_none().pl(pad(depth) - RING).pr(8 - RING).gap(7).items_center().rounded(8).cursor_pointer()
      .tooltip(tip)
      .when(Boolean(start), (el) => el.role("button").accessibility_label(tip))
      .when(Boolean(a11y), (el) => el.role("group").accessibility_label(a11y))
      .when(Boolean(menu), (el) => el.on_mouse_down("right", (_e, cx) => openMenu(cx)))
      .when(folded && selected, (el) => el.bg(t.selected))
      .when(!(folded && selected), (el) => el.hover((s) => s.bg(t.hover)))
      .on_click((_e, cx) => { if (this.held === id) this.held = null; else activate(cx); })
      .child(start ? svg(chromeIcon("pin")).size(11).flex_none().text_color(t.dim) : foldButton(id, folded, fold, t))
      .child(div().flex_initial().min_w(0).truncate()
        .when(depth === 0, (el) => el.font_semibold())
        .text_color(depth === 0 || selected ? t.foreground : t.muted).child(label))
      .when(Boolean(pr), (el) => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(`#${pr.number}`)))
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(row.branch && row.branch !== label ? row.branch : ""))
      .children(lanes.status.flatMap((part) => parts[part]))
      .children(this.trailing(id, lanes, actions, menu, t));
    /** @type {(folded: boolean, cx: Context) => void} */
    const setFolded = start ? null : (folded, cx) => this.setFolded(row.key, folded, cx);
    return this.focus.focusable(this.holdable(element, id, hold), id, { activate, menu: openMenu, fold: setFolded }, t);
  }

  // A repo row, or a pinned repo's without sessions. Its inline actions open
  // the popup at a new worktree's branch name and at the repo's checkouts,
  // which an idle pin's click opens too; repo groups are local only.
  /** @param {Group} g @param {boolean} inline @param {Palette} t */
  repoRow(g, inline, t) {
    const newSession = () => this.openStart({ repo: g.key, path: g.path });
    /** @type {Buttons} */
    const actions = {
      worktree: { icon: "mods/repo-spaces/git-branch-plus.svg", tip: "New worktree…", start: () => this.openStart({ repo: g.key, path: g.path, step: "branch" }) },
      new: { icon: chromeIcon("plus"), tip: "New session in a checkout…", start: newSession },
    };
    const pinned = Boolean(this.pins?.some((p) => p.key === g.key));
    const closed = closedIn(this.sessions.closed, { repo: g.key });
    /** @type {Menu} */
    const menu = {
      tip: `Actions for ${g.label}`, label: g.label,
      items: () => withClosed(withActions(repoMenu({ pinned })), closedItems(closed, { now: Date.now(), missing: this.sessions.missing, repo: true })),
      choose: (id, cx) => this.sessions.chooseClosed(id, closed, cx) || this.chooseRepo(id, g, actions, pinned, cx),
      folders: closed.map((r) => r.folder),
    };
    const idle = !g.places.length;
    return this.foldRow(g, {
      kind: idle ? "pinned" : "repo", tip: idle ? `Choose a checkout of ${g.key}` : g.key, depth: 0, inline, actions, menu,
      start: idle ? newSession : null,
    }, t);
  }

  // Runs the item `id` of the menu of the repo group `g`, whose inline
  // actions are `actions` and which is `pinned` or not.
  /** @param {string} id @param {Group} g @param {Buttons} actions @param {boolean} pinned @param {Context} cx */
  chooseRepo(id, g, actions, pinned, cx) {
    if (actions[id]) return actions[id].start(cx);
    if (id === "cleanup") return this.openStart({ step: "cleanup", repo: g.key, path: g.path });
    if (id === "fetch") return cx.spawn((cx) => this.engine.request("fetch", g.path, cx));
    if (id === "copy-path") return cx.spawn((cx) => this.engine.copyRepoPath(g.path, cx));
    if (id === "pin") return this.togglePin(g.key, pinned, cx);
    if (id === "settings") return this.engine.openGitFor("settings", g.path);
  }

  // Pins or unpins the repo `key` as the repo-start popup does; the sidebar
  // reads the pins again once the write lands.
  /** @param {string} key @param {boolean} pinned @param {Context} cx */
  togglePin(key, pinned, cx) {
    const action = pinned ? "unpin" : "pin";
    cx.spawn(async (cx) => {
      try {
        const r = await pinData(action, key);
        if (r.code !== 0) throw new Error(r.stderr.trim() || `workbench exited with ${r.code}`);
        setShared("repo-start.pinsChanged", Date.now());
        this.refreshPins(cx);
      } catch (e) {
        notify({ title: `Couldn't ${action} ${key}`, body: errorText(e), level: "error" });
      }
    });
  }

  // A checkout, folder or remote row under `repo`, the key of its repo group
  // if any. A local one in a git repo has its count chip as its status, or
  // in its place an alert: a stopped pull, the checkout's last failure or its
  // repo's last fetch error, which opens the git output. Its "…" spins while
  // a git action runs there, and its menu's caption names its branch. A
  // steady press on a local one copies its path.
  /** @param {Place} x @param {number} depth @param {string} repo @param {boolean} inline @param {Palette} t */
  placeRow(x, depth, repo, inline, t) {
    const local = Boolean(x.path && !x.machine);
    const git = local ? this.engine.git.get(x.path) : null;
    const pr = git && (!x.branch || git.branch === x.branch) ? this.engine.prOf(x.path) : null;
    const kind = placeKind(x, git);
    const label = local && x.branch?.replaceAll("/", "-") === x.label ? x.branch : x.label;
    const actions = this.placeActions(x, repo);
    const acts = git ? this.engine.actionsOf(x.path, git, null) : null;
    /** @type {Menu} */
    let menu = null;
    if (kind === "remote") {
      menu = {
        tip: `Actions for ${label}`, label,
        items: () => withActions(remoteMenu({ machine: x.machine })),
        choose: (id, cx) => (id === "copy-path" ? copy(cx, "path", x.path) : actions[id].start(cx)),
      };
    } else if (kind !== "space") {
      const closed = closedIn(this.sessions.closed, { path: x.path });
      menu = {
        tip: `Actions for ${label}`, label,
        caption: git ? () => menuHeader(git, this.engine.fetchedAgo(git.common)) : null,
        items: () => withClosed(this.menuItems(x, git ?? null, pr), closedItems(closed, { now: Date.now(), missing: this.sessions.missing })),
        choose: (id, cx) => this.sessions.chooseClosed(id, closed, cx) || this.choosePlace(id, x, actions, cx, pr, git),
        folders: closed.map((r) => r.folder),
        facts: factsPath(x, git),
        spin: Boolean(acts) && (["pull", "push", "fetch", "sync"].some((op) => acts[op].busy) || this.engine.busy.has(git.gitDir)),
      };
    }
    return this.foldRow(x, {
      kind, tip: placeTip(x, local, pr), depth, inline, label, pr, actions, menu,
      hold: local ? (cx) => this.copyPath(x, cx) : null,
      status: git ? this.gitStatus(x, git, acts, t) : {},
      a11y: local ? placeLabel(x.label, x.branch, git ?? null, pr) : null,
    }, t);
  }

  // The status parts of the local checkout `row` with `git` and `acts`, its
  // gitActions, by name (see checkoutParts): the alert, else the counts, and
  // the changes dot.
  /** @param {Place} row @param {Git} git @param {Actions} acts @param {Palette} t */
  gitStatus(row, git, acts, t) {
    const alertTip = this.alertTip(row.path, git, acts);
    const showOutput = () => this.engine.openGitFor("output", row.path);
    /** @type {Record<string, () => Element>} */
    const draw = {
      alert: () => alertButton(`git-alert-${row.id}`, `${alertTip}. Click for git output.`, showOutput, t),
      counts: () => countChip(row.id, git, countParts(git), t),
      changes: () => changesDot(row.id, t),
    };
    return Object.fromEntries(checkoutParts(git, Boolean(alertTip)).map((part) => [part, draw[part]()]));
  }

  // What the alert of the checkout `path` with `git` and `acts` says, or
  // null for none: a stopped pull, its last failure or its repo's last fetch error.
  /** @param {string} path @param {Git} git @param {Actions} acts */
  alertTip(path, git, acts) {
    const failed = this.engine.failed.get(path);
    const last = this.engine.fetched.get(git.common);
    if (git.conflict) return acts.pull.tip;
    if (failed) return `${capital(failed.op.startsWith("abort") ? "abort" : failed.op)} failed: ${failed.error}`;
    if (last?.error) return `Fetch failed: ${last.error}`;
    return null;
  }

  // A session or sub-agent row of `kind`: its state, its tool's logo and its
  // `label`, with `left` px before them, then its status parts by name in
  // `status`, and "…" with `menu` on hover. `x` has `status`, `program`,
  // `title` and `selected`. A sub-agent row has smaller text and `lines`, its
  // tree lines, before its state.
  /** @param {string} id @param {Row} x @param {LeafOptions} options @param {Palette} t */
  leafRow(id, x, { kind, left, lines = null, onClick, menu, status = {}, label = x.title }, t) {
    const small = Boolean(lines);
    const lanes = rowLanes(kind, { hovered: this.hovered === id, focused: this.isFocused(id), menuOpen: this.menu?.id === id, parts: Object.keys(status) });
    const row = h_flex().id(id).h(ROW_HEIGHT).flex_none().pl(left - RING).pr(8 - RING).gap(6).items_center().rounded(6)
      .text_size(small ? 11.5 : 12)
      .tooltip(x.title).accessibility_label(x.title)
      .when(x.selected, (el) => el.bg(t.selected))
      .when(!x.selected, (el) => el.hover((st) => st.bg(t.hover)))
      .on_click(onClick)
      .on_mouse_down("right", (_e, cx) => this.openMenu(id, cx))
      .children(small ? treeLines(lines, t) : [])
      .child(div().flex_none().w(12).text_color(tone(t, x.status)).child(icon(x.status)))
      .child(logo(x.program, t))
      .child(div().flex_1().min_w(0).truncate().text_color(x.selected ? t.foreground : t.muted).child(label))
      .children(lanes.status.flatMap((part) => status[part]))
      .children(this.trailing(id, lanes, {}, menu, t));
    return this.focus.focusable(row, id, { activate: (cx) => onClick(null, cx), menu: (cx) => this.openMenu(id, cx) }, t);
  }

  // A session row. Its menu shows it, renames or closes its space, and hides
  // or shows its sub-agents. With sub-agents, its chip shows their counts and
  // hides or shows them.
  /** @param {Entry} e @param {Place} place @param {number} depth @param {boolean} open @param {string} target @param {Palette} t */
  sessionRow(e, place, depth, open, target, t) {
    /** @type {Menu} */
    const menu = {
      tip: `Actions for ${e.title}`, label: e.title,
      items: () => withActions(sessionMenu({ kids: e.kids.length, herdOpen: open })),
      choose: (id, cx) => {
        if (id === "show") return show(e);
        if (id === "rename") return this.spacePrompt("space.rename", e.space);
        if (id === "herd") return this.toggleHerd(e, open, target, cx);
        if (id === "close") return this.spacePrompt("space.close", e.space);
      },
    };
    const status = e.kids.length ? { herd: this.herdChip(e, open, target, t) } : {};
    return this.leafRow(e.id, e, { kind: "session", left: pad(depth), onClick: () => show(e), menu, status, label: sessionLabel(e.title, place) }, t);
  }

  // A session's sub-agent chip; a press on it neither shows the session nor starts a drag.
  /** @param {Entry} e @param {boolean} open @param {string} target @param {Palette} t */
  herdChip(e, open, target, t) {
    return h_flex().id(`herd-${e.id}`).h(20).min_w(20).flex_none().px(4).gap(4).items_center().rounded(6).cursor_pointer()
      .text_color(t.dim).hover((st) => st.bg(e.selected ? t.hover : t.selected).text_color(t.foreground))
      .tooltip(open ? "Hide sub-agents" : "Show sub-agents")
      .role("button").accessibility_label(herdLabel(e.kids, open))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); this.toggleHerd(e, open, target, cx); })
      .children(herd(e.kids, t))
      .child(svg(chromeIcon(`chevron-${open ? "down" : "right"}`)).size(11));
  }

  // A sub-agent row, its first tree line under the state of its session at
  // `depth`, so its state is where one level of indent puts it. The reveal
  // target that a waiting jump only peeked at has a light mark. Its menu
  // shows it, peeks at it, and sends a kept one back to its parent.
  /** @param {Kid} k @param {number} depth @param {boolean} peeked @param {Palette} t */
  kidRow(k, depth, peeked, t) {
    const id = `sub-${k.terminal}`;
    /** @type {Menu} */
    const menu = {
      tip: `Actions for ${k.title}`, label: k.title,
      items: () => withActions(kidMenu({ kept: Boolean(k.pane) })),
      choose: (key) => {
        if (key === "show") return show(k);
        if (key === "peek") return run("terminal.peek", { terminal: k.terminal });
        if (key === "park") return run("terminal.park", { terminal: k.terminal });
      },
    };
    return this.leafRow(id, k, { kind: "kid", left: pad(depth) + 3, lines: k.lines, onClick: () => show(k), menu }, t)
      .on_hover((on, cx) => this.hover(id, on, cx))
      .when(peeked && !k.selected, (el) => el.bg(t.hover));
  }

  // What a checkout, folder or remote row starts, by name, for its inline
  // actions and its menu: "new" and "terminal". The popup comes from this
  // computer, so a remote row's "new" runs workbench on its machine; `repo` is
  // the key of the place's repo group, if any.
  /** @param {Place} x @param {string} repo @returns {Buttons} */
  placeActions(x, repo) {
    if (!x.path) return {};
    const label = x.branch || x.label;
    const plus = chromeIcon("plus"), terminal = chromeIcon("terminal");
    if (x.machine) {
      return {
        new: { icon: plus, tip: "New or saved session…", start: () => startHere(x.path, x.machine) },
        terminal: { icon: terminal, tip: `Terminal on ${x.machine}`, start: () => terminalIn(x.path, x.machine) },
      };
    }
    return {
      terminal: { icon: terminal, tip: "Terminal here", start: () => terminalIn(x.path) },
      new: { icon: plus, tip: "New session…", start: () => this.openStart({
        repo, folder: x.path, label, agents: this.agents, profileTsv: freshProfiles(this.profileCache, Date.now()),
      }) },
    };
  }

  // Makes a steady left press of HOLD_MS on the row `id` run `hold(cx)`, if any, in
  // place of its click. Moving the pointer HOLD_SLOP px or releasing it
  // anywhere first cancels it (see windowMouseMove and windowMouseUp);
  // `held` swallows the click that ends a hold.
  /** @param {Element} row @param {string} id @param {RowAction} hold */
  holdable(row, id, hold) {
    if (!hold) return row;
    return row.on_mouse_down("left", (e, cx) => {
      this.cancelHold();
      this.held = null;
      const task = cx.timer.after(HOLD_MS, (cx) => {
        this.holding = null;
        this.held = id;
        hold(cx);
      });
      this.holding = { at: e.position, task };
    });
  }

  cancelHold() {
    this.holding?.task.cancel();
    this.holding = null;
  }

  // A pointer move anywhere in the window.
  /** @param {MouseMoveEvent} e @param {Context} cx */
  windowMouseMove(e, cx) {
    const at = this.holding?.at;
    if (at && Math.hypot(e.position.x - at.x, e.position.y - at.y) > HOLD_SLOP) this.cancelHold();
    if (e.pressed_button !== "left") this.cancelDrag(cx);
  }

  // A left release anywhere in the window.
  /** @param {MouseButtonEvent} event @param {Context} cx */
  windowMouseUp({ local_position: p, bounds: b }, cx) {
    this.cancelHold();
    // A press on a row's "…" or menu, which keep it from the row, also ends keyboard focus.
    this.focus.pointerUsed(cx);
    if (!p || !b || p.x < 0 || p.y < 0 || p.x >= b.width || p.y >= b.height) this.cancelDrag(cx);
  }

  /** @param {Context} cx */
  cancelDrag(cx) {
    if (!this.pressed) return;
    this.pressed = this.over = null;
    cx.notify();
  }

  /** @param {Element} row @param {string} id @param {string[]} peers */
  draggable(row, id, peers) {
    return row
      .when(this.pressed === id && !!this.over, (el) => el.opacity(0.5))
      .on_mouse_down("left", () => { this.pressed = id; })
      .on_mouse_move((e, cx) => {
        if (!this.pressed || e.pressed_button !== "left") return;
        const over = this.pressed !== id && peers.includes(this.pressed) ? id : null;
        if (this.over !== over) { this.over = over; cx.notify(); }
      })
      .on_hover((hovered, cx) => {
        this.hover(id, hovered, cx);
        if (!hovered && this.over === id) { this.over = null; cx.notify(); }
      })
      .on_mouse_up("left", (_e, cx) => {
        if (this.over !== id) return;
        // Another window can reorder or close a row during the drag.
        // Missing rows can be pins still loading or belong to an offline machine.
        /** @type {Iterable<string>} */
        const keep = !this.pins || machines().some((m) => m.layout !== "ready") ? stored("repos.order") : [];
        const order = reorder(sidebar(spaces(), this.pins).siblings, this.pressed, id, keep);
        if (order) {
          localStorage.setItem("repos.order", JSON.stringify(order));
          this.asked = null;
        }
        this.cancelDrag(cx);
      });
  }

  // The rows, and where the shown session's row, or the folded row over it, is
  // among them (the list scrolls by its children). `target` is the sub-agent
  // that a collapsed session reveals. With `inline`, a hovered row shows its inline actions.
  /** @param {Item[]} items @param {Map<string, string[]>} siblings @param {string} target @param {boolean} inline @param {Context} cx @param {Palette} t */
  rows(items, siblings, target, inline, cx, t) {
    /** @type {Element[]} */
    const out = [];
    let activeAt = -1;
    /** @param {{id: string, selected: boolean}} item @param {Element} row @param {() => void} children */
    const add = ({ id, selected }, row, children) => {
      const start = out.length;
      if (selected) activeAt = start;
      const peers = siblings.get(id);
      out.push(this.draggable(row, id, peers));
      children();
      // A downward drop lands below the whole subtree, even when expanded.
      if (this.over !== id || !peers.includes(this.pressed)) return;
      const after = peers.indexOf(this.pressed) < peers.indexOf(id);
      const at = after ? out.length - 1 : start;
      const line = div().absolute().left(0).right(0).h(2).bg(t.accent);
      out[at] = out[at].relative().child(after ? line.bottom(0) : line.top(0));
    };
    /** @param {Place} x @param {number} depth @param {string} repo */
    const addPlace = (x, depth, repo = null) => {
      add(x, this.placeRow(x, depth, repo, inline, t), () => {
        if (this.folded.has(x.key)) return;
        for (const e of x.entries) {
          const shows = herdOpen(e, this.herds, target, this.keepShut);
          // A collapsed session is marked when it hides the shown sub-agent.
          const row = shows ? e : { ...e, selected: e.selected || e.kids.some((k) => k.selected) };
          add(row, this.sessionRow(row, x, depth + 1, shows, target, t), () => {
            if (!shows) return;
            for (const k of e.kids) {
              if (k.selected) activeAt = out.length;
              out.push(this.kidRow(k, depth + 1, k.terminal === target, t));
            }
          });
        }
        if (x.path && !x.machine && this.eyes.has(x.key)) out.push(...this.savedRows(x, depth + 1, cx, t));
      });
    };
    for (const item of items) {
      if (!item.group) { addPlace(item.place, 0); continue; }
      const g = item.group;
      add(g, this.repoRow(g, inline, t), () => {
        if (!this.folded.has(g.key)) for (const x of g.places) addPlace(x, 1, g.key);
      });
    }
    return { out, activeAt };
  }

  /** @param {Context} cx */
  render(cx) {
    const t = /** @type {Palette} */ (theme());
    const width = sidebarWidth();
    // sidebarLayout says from which width a hovered row has room for its
    // inline actions beside its label. The rail has no git.
    const { rail: collapsed, inline } = sidebarLayout(width);
    const key = checking() ? null : keys().find((k) => k.section === "global" && k.action === "app.palette");
    const hint = paletteHint(window(), width, key?.keys);
    const sp = spaces();
    this.refreshPins(cx);
    const { items, siblings, order, open, active, shown, waiting, byId } = sidebar(sp, this.pins);
    this.follow(sp.map((s) => s.id), order);
    this.sessions.refresh(items, cx);
    this.engine.refreshDue(collapsed ? [] : open, cx);
    this.engine.followConfigChange(cx);
    if (collapsed && this.menu) {
      this.menu = null;
      this.focus.menuClosed(this.menuRow, false);
    }
    const target = revealTarget(shown, this.jump);
    this.keepShut = keepShutAfter(this.keepShut, target);
    const { out, activeAt } = collapsed ? { out: compact(order, byId, t), activeAt: -1 } : this.rows(items, siblings, target, inline, cx, t);
    // Loading saved rows above the active pane must not steal the user's scroll.
    this.focus.sync(cx);
    const selected = activeAt < 0 ? null : shown?.terminal ?? active;
    if (selected != null && selected !== this.revealed) this.scroll.scroll_to_item(activeAt);
    this.revealed = selected;
    return v_flex().id("repo-spaces").size_full().min_h(0).bg(t.chrome).text_size(13)
      .on_hover((over, cx) => {
        if (!over || collapsed) return;
        this.preloadProfiles(cx);
        this.refreshPins(cx, true);
      })
      .on_window_mouse_move((e, cx) => this.windowMouseMove(e, cx))
      .on_window_mouse_up("left", (e, cx) => this.windowMouseUp(e, cx))
      .on_key_down((e, cx) => this.focus.keyMoved(e, cx))
      .on_mouse_up("left", (_e, cx) => this.cancelDrag(cx))
      .when(hint !== null, (el) => el.child(search(t, hint)))
      .child(h_flex().h(31).pl(16).pr(HEADER_RIGHT).items_center().justify_between().text_size(11.5).text_color(t.dim)
        .when(collapsed, (el) => el.pl(0).pr(0).justify_center())
        .when(!collapsed, (el) => el.child("Spaces"))
        .child(h_flex().gap(2)
          .when(!collapsed, (el) => el.child(div().id("space-accounts").size(26).flex_none().flex().items_center().justify_center().rounded(6).hover((s) => s.bg(t.hover).text_color(t.foreground))
            .role("button").accessibility_label("Show usage…").tooltip("Show usage…")
            .on_click(() => this.openAccounts()).child(svg("mods/repo-spaces/users.svg").size(14))))
          .child(div().id("space-new").size(26).flex_none().flex().items_center().justify_center().rounded(6).hover((s) => s.bg(t.hover).text_color(t.foreground))
            .role("button").accessibility_label("Start a session in a repo, or an empty space").tooltip("Start a session in a repo, or an empty space")
            .on_click(() => this.openStart({})).child(svg("mods/workspace-chrome/plus.svg").size(14)))))
      .children(waitingLine(waiting, collapsed, t, () => this.showNextWaiting()))
      .child(v_flex().flex_1().min_h(0).px(collapsed ? 0 : 8).pb(14).overflow_y_scrollbar().mode("always").track_scroll(this.scroll)
        .children(out));
  }
}

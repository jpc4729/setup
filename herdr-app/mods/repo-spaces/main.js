// The Spaces section of the workbench sidebar: agent sessions by repo and
// checkout for checkouts in ~/.local/src/<owner>/<repo>/<folder>, by root
// folder and branch elsewhere, and a row for each remote space.
// See the Workbench guides in herdr-app/README.md.
// The view coordinates row focus, menu actions, dragging and space order.
// The model discovers repositories and live sessions. SessionHistory tracks
// saved and recently closed sessions. GitEngine owns Git operations.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Popup, ScrollHandle } from "gpui-base";
import {
  spaces, machines, panes, run, exec, openOverlay, theme, layout, home, checking, nextCommand, window, shared,
  setShared, knownAgents, notify, agents, settings, props,
} from "herdr";
import {
  build, reorder, moves, nextWaiting, freshProfiles, pinnedRepos, sessionLabel, ownerHint, revealTarget, hasKid,
  toggleHerds, keepShutAfter, startContext, sessionId, placeName, waitingIn, waitingJump, sessionsIn, sessionCounts,
} from "./model.js";
import { ROW_HEIGHT, SESSION_HEIGHT, HIT_HEIGHT, SidebarWidth } from "./layout.js";
import { orderedRows, railRows, resultId, searchRows, sessionRows } from "./outline.js";
import { SessionSearch } from "./search.js";
import { RowViewport } from "./viewport.js";
import {
  capital, errorText, countParts, placeLabel, menuHeader, sidebarLayout, rowLanes, placeKind, factsPath,
  repoMenu, remoteMenu, sessionMenu, kidMenu, savedMenu, checkoutItems, withActions, menuRows, checkoutParts,
  copiedToast, placeTip, chromeIcon, spacesIcon, MENU_WIDTH, HEADER_RIGHT,
} from "./menus.js";
import { closedItems, withClosed } from "./closed.js";
import { IDS_EVERY, SessionHistory, resumeSaved, terminalList } from "./sessions.js";
import { GitEngine, AUTOFETCH_TICK } from "./git.js";
import { factsOf } from "./git-io.js";
import { RowFocus, RING } from "./focus.js";
import { popupSize, START_SIZE } from "./popup.js";
import { readyRows, stateDetail } from "./live.js";
import { machineRows, symbol, dot, logo, number, stateIcon, total } from "./status.js";
import {
  SEARCH_WIDTH, sidebarTop, search, viewSwitch, sessionResult, filterTabs, filterPicker, emptySessions, resumedSession,
  searchField, searchResult, searchStatus, moreResults,
  pad, rowButton, foldButton, pencil, countChip, alertButton, menuLine, menuList,
  savedNote, summary, summaryDetail, unreported, herdLabel, treeLines, waitingList, waitingLine, compact, offscreen,
} from "./rows.js";

/** @import { ClickEvent, Context, Element, KeyEvent, MouseMoveEvent, MouseButtonEvent, Point, Task } from "gpui-kit" */
/** @import { Hit } from "./search.js" */
/** @import { OverlaySpec, SpaceInfo } from "herdr" */
/** @import { Entry, Group, Jump, Kid, Pin, Place, Row, Saved, SavedState, SessionItem } from "./model.js" */
/** @import { Line, Rail, Result } from "./outline.js" */
/** @import { Actions, MenuLine, Palette, RowKind } from "./menus.js" */
/** @import { Facts, Git } from "./git-state.js" */
/** @import { HistoryScope } from "./sessions.js" */
/** @import { RowAction, RowButton, SessionFilter } from "./rows.js" */
/** @typedef {Awaited<ReturnType<typeof knownAgents>>} KnownAgents */
/** @typedef {ReturnType<GitEngine["prOf"]>} Pr */
/** @typedef {{step?: string, repo?: string, path?: string, worktree?: string, branch?: string, folder?: string, label?: string, agents?: KnownAgents, profileTsv?: string, session?: Pick<Saved, "target" | "title" | "profile">}} Start */
/** @typedef {{id: string, path: string, read?: Promise<Facts>, scope?: string, selectedIndex?: number}} OpenMenu */
/** @typedef {{tip: string, label: string, caption?: () => string, items: () => MenuLine[], choose: (key: string, cx: Context) => void, history?: HistoryScope, facts?: string, spin?: boolean}} Menu */
/** @typedef {Record<string, RowButton>} Buttons */
/** @typedef {Record<string, Element | Element[]>} Parts */
/** @typedef {{kind: RowKind, tip: string, depth: number, inline: boolean, label?: string, pr?: Pr, status?: Parts, actions?: Buttons, menu?: Menu, start?: RowAction, hold?: RowAction, a11y?: string}} FoldOptions */
/** @typedef {{kind: RowKind, left: number, lines?: string[], onClick: (e: ClickEvent, cx: Context) => void, menu: Menu, status?: Parts, label?: string}} LeafOptions */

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

// Git checks use every terminal, including those temporarily hidden from the sidebar.
/** @param {SpaceInfo[]} sp @param {Pin[]} [pins] */
const allRows = (sp, pins) => build(sp, panes(), terminalList(), home(), stored("repos.order"), pins);

/** @param {SpaceInfo[]} sp @param {Pin[]} [pins] */
function sidebar(sp, pins) {
  const ready = readyRows(machines(), sp, panes(), terminalList(), agents());
  const view = build(ready.spaces, ready.panes, ready.terminals, home(), stored("repos.order"), pins, ready.agents);
  // Herdr still counts offline spaces in space.move and Ctrl-number shortcuts.
  if (sp.length !== view.order.length) {
    const visible = view.order.values();
    view.order = sp.map((s) => view.byId.has(s.id) ? visible.next().value : s.id);
  }
  return { ...view, offline: ready.offline, terminals: ready.terminals, reports: ready.agents };
}

export default class RepoSpaces extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.top = props()?.part === "top";
    if (this.top) return;
    this.sidebar = new SidebarWidth(layout, settings);
    this.menuScroll = ScrollHandle.new();
    this.scroll = ScrollHandle.new();
    this.viewport = new RowViewport();
    this.rail = false;
    /** @type {boolean} */
    this.sessionsView = false;
    /** @type {SessionFilter} */
    this.sessionFilter = "all";
    /** @type {{at: number} | null} */
    this.picker = null;
    /** @type {string | null} */
    this.resumedId = null;
    this.sessionScroll = ScrollHandle.new();
    this.sessionViewport = new RowViewport(SESSION_HEIGHT);
    this.results = new SessionSearch();
    this.searchScroll = ScrollHandle.new();
    this.searchViewport = new RowViewport(HIT_HEIGHT);
    this.queryFocused = false;
    this.query = this.searchInput();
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
    this.keepShut = null; // the reveal target on which the user shut its collapsed session again, until the reveal moves on
    // The git reads and operations of the local places; an operation's end
    // loads the open menu's Stash and Pop state again.
    this.engine = new GitEngine(allRows, (path, cx) => { if (this.menu?.path === path) this.loadFacts(path, cx); }, (props) => this.openStart(props), (spec) => this.showOverlay(spec));
    /** @type {OpenMenu} */
    this.menu = null; // the open menu: { id } of its row, with `path`, the checkout whose facts it shows, or null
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
    this.viewFocus = cx.focus_handle();
    this.filterFocus = cx.focus_handle();
    /** @type {KnownAgents} */
    this.agents = [];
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
    // Git refreshes run on the timer even when no result needs a redraw.
    cx.timer.every(SETTLE, (cx) => {
      this.engine.refreshDue(cx);
      if (Date.now() >= this.sessions.staleAt) cx.notify();
    });
    cx.timer.every(AUTOFETCH_TICK, (cx) => {
      this.engine.expireCommands();
      this.engine.autoFetch(cx);
    });
    cx.timer.every(30000, (cx) => { if (window()?.visible && (this.sessionsView || this.hovered || this.focus.hasKeyboard())) cx.notify(); });
    cx.spawn(async (cx) => {
      try { this.agents = await knownAgents(); } catch { this.agents = []; }
      cx.notify();
    });
    // The mod's commands, such as a key bound to repo-spaces.next-waiting.
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "next-waiting") this.showNextWaiting(cx);
        if (command === "accounts") this.openAccounts();
        if (command === "reopen-closed") this.sessions.reopenLast(cx);
        if (command === "show-panels") {
          const enabled = shared("workspace.panels");
          setShared("workspace.panels", [...new Set([...(Array.isArray(enabled) ? enabled : []), "files", "changes"])]);
        }
        if (command === "focus") this.focusCommand();
        if (command === "remember-search") this.rememberSearch();
        if (command === "return-search") this.returnSearch(cx);
        if (command === "finish" || command === "finish-current") this.engine.finishCommand(command, cx);
        if (command.startsWith("git-") || command.endsWith("-confirmed")) this.engine.gitCommand(command, cx);
        if (command.startsWith("worktree-")) this.engine.worktreeCommand(command, cx);
        cx.notify();
      }
    });
  }

  close() {
    if (this.top) return;
    this.results.close();
    this.query.release();
    this.searchViewport.pause();
    this.searchScroll.release();
    this.viewport.pause();
    this.sessionViewport.pause();
    this.scroll.release();
    this.sessionScroll.release();
    this.viewFocus.release();
    this.filterFocus.release();
    this.menuScroll.release();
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
  /** @param {Context} cx */
  showNextWaiting(cx) {
    const next = nextWaiting(sidebar(spaces()), this.jump);
    this.jump = next.jump;
    if (!next.row) return;
    if (this.sessionsView && this.results.active) this.clearSearch(cx, false);
    if (this.sessionsView && !this.matchesFilter(next.row.session)) this.chooseFilter("all", cx);
    this.keepShut = null;
    show(next.row);
  }

  // Use the same focus handoff as a row menu, with the count as its own tab stop.
  /** @param {Group | Place} row @param {Context} cx */
  openWaiting(row, cx) {
    this.openMenu(`summary-${row.id}`, cx);
    this.menu.scope = row.key;
    this.menuKey = waitingIn(row)[0]?.key ?? null;
  }

  // The app can change between paint and click. Look up the exact route again
  // before unfolding anything, even if another item now has the same title.
  /** @param {OpenMenu} menu @param {string} key @param {Context} cx */
  pickWaiting(menu, key, cx) {
    if (this.menu !== menu || !key) return;
    const { items, shown } = sidebar(spaces(), this.pins);
    const scope = items.flatMap(({ group, place }) => group ? [group, ...group.places] : [place])
      .find((row) => row.key === menu.scope && `summary-${row.id}` === menu.id);
    const item = scope && waitingIn(scope).find((item) => item.key === key);
    if (!item) {
      this.menuKey = null;
      cx.notify();
      return;
    }
    this.closeMenu(cx, false);
    this.setFolded(scope.key, false, cx);
    this.setFolded(item.place.key, false, cx);
    this.keepShut = this.viewport.revealed = null;
    this.jump = waitingJump(item.row, shown);
    show(item.row);
  }

  /** @param {Group | Place} row */
  waitingMenu(row) {
    const menu = this.menu;
    const items = waitingIn(row);
    // Losing the selection requires a new arrow press or an explicit click.
    const selected = items.findIndex((item) => item.key === this.menuKey);
    if (selected < 0) this.menuKey = null;
    else if (selected !== menu.selectedIndex) this.menuScroll.scroll_to_item(selected);
    menu.selectedIndex = selected;
    const list = waitingList(row, items, this.menuKey, this.menuScroll, (key, cx) => this.pickWaiting(menu, key, cx), (cx) => this.closeMenu(cx))
      .on_mouse_down_out((_e, cx) => this.closeMenu(cx, false))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => cx.stop_propagation());
    // Popup content paints outside the sidebar's focus tree. Its anchor can
    // hold the keyboard while the popup handles pointer events.
    return div().id("waiting-anchor").absolute().right(-6).top(8).track_focus(this.focus.menuFocus)
      .child(Popup.new("waiting-popup", div().size(1)).anchor("top_left").content(list))
      .on_key_down((e, cx) => {
        if (this.menu !== menu) return;
        if (e.key === "escape") this.closeMenu(cx);
        else if (e.key === "enter" && !e.is_held) this.pickWaiting(menu, this.menuKey, cx);
        else if (e.key === "down" || e.key === "up") {
          const at = items.findIndex((item) => item.key === this.menuKey);
          if (items.length) {
            const next = (e.key === "down" ? at + 1 : (at <= 0 ? items.length : at) - 1) % items.length;
            this.menuKey = items[next].key;
            cx.notify();
          }
        } else return;
        cx.stop_propagation();
      });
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
  // keeps the facts of the last one. `history` selects the closed sessions.
  /** @param {string} id @param {Context} cx @param {string} factsPath @param {HistoryScope} history */
  openMenu(id, cx, factsPath = null, history = null) {
    this.focus.menuOpening();
    this.menuScroll.scroll_to_item(0);
    this.menu = { id, path: factsPath };
    this.menuKey = null;
    this.facts = null;
    if (factsPath) this.loadFacts(factsPath, cx);
    this.sessions.showHistory(history, cx);
    cx.notify();
  }

  // Closing during render needs no second redraw.
  /** @param {Context | null} cx @param {boolean} refocus */
  closeMenu(cx, refocus = true) {
    if (!this.menu) return;
    const { id } = this.menu;
    this.menu = null;
    this.sessions.showHistory(null, cx);
    this.focus.menuClosed(id, refocus);
    cx?.notify();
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
    this.showOverlay({ mod: "repo-start", kind: "popup", ...START_SIZE, props: { ...props, open, sessions, busy, engine: this.engine.copyId } });
  }

  /** @param {Hit} [hit] */
  openSearch(hit) {
    const props = hit ? { step: "search", hit } : { step: "search" };
    this.showOverlay({ mod: "repo-start", kind: "popup", ...START_SIZE, props });
    if (hit || this.queryFocused) this.focus.overlayKeys = true;
  }

  // The Accounts dialog: each tool's accounts, their usage and limits.
  openAccounts() {
    this.showOverlay({ mod: "accounts", kind: "dialog", width: 560, height: 600 });
  }

  // Opens the overlay `spec`, a popup or dialog, after noting whether the
  // sidebar had the keyboard: the "focus" after it closes gives it back only then.
  /** @param {OverlaySpec} spec */
  showOverlay(spec) {
    if (!this.top) this.focus.overlayOpening();
    openOverlay({ ...spec, ...popupSize(spec.width, spec.height) });
  }

  // Runs `command` on the space `id`, which opens Herdr's own prompt: the
  // "focus" after it closes follows the rule of showOverlay.
  /** @param {string} command @param {string} id */
  spacePrompt(command, id) {
    this.focus.overlayOpening();
    run(command, { id });
  }

  /** @param {boolean} sessions @param {Context} cx */
  switchView(sessions, cx) {
    if (this.sessionsView === sessions) return;
    this.closeMenu(null, false);
    this.hovered = null;
    this.resumedId = null;
    this.sessionsView = sessions;
    cx.notify();
  }

  // Keep the live list's filter and scroll untouched until the query clears.
  searchInput() {
    const input = InputState.new({ placeholder: "Search sessions" });
    input.on("focus", (_e, cx) => { this.queryFocused = true; cx.notify(); });
    input.on("blur", (_e, cx) => { this.queryFocused = false; cx.notify(); });
    input.on("change", (_e, cx) => {
      const query = input.value().trim();
      if (!query) this.results.close();
      else {
        if (!this.results.active || this.results.query !== query) this.searchViewport.revealed = null;
        this.results.update(cx, query, this.currentFilter());
      }
      cx.notify();
    });
    input.on("submit", (_e, cx) => {
      const hit = this.results.rows.find((hit) => hit.key === this.results.selected);
      if (hit) this.readHit(hit, cx);
    });
    return input;
  }

  /** @param {Context} cx @param {boolean} [refocus] */
  clearSearch = (cx, refocus = true) => {
    this.results.close();
    this.query.set_value("");
    if (refocus) this.query.focus();
    cx.notify();
  };

  /** @param {Hit} hit @param {Context} cx */
  readHit(hit, cx) {
    if (!this.sessionsView || sidebarLayout(this.sidebar.read()).rail || this.query.value().trim() !== this.results.query ||
      !this.results.rows.includes(hit)) return;
    this.results.selected = hit.key;
    const { sort, status, limit, selected } = this.results;
    const y = this.searchScroll.offset().y;
    const first = this.results.rows[Math.floor(y / HIT_HEIGHT)]?.key;
    this.readerSearch = { query: this.query.value(), sort, status, limit, selected, first, y };
    this.openSearch(hit);
    cx.notify();
  }

  // Opening another reader beside Insights must not replace its return point.
  rememberSearch() {
    this.insightsSearch = this.readerSearch;
    this.readerSearch = null;
  }

  /** @param {Context} cx */
  returnSearch(cx) {
    const saved = this.insightsSearch;
    if (!saved) return;
    this.insightsSearch = null;
    this.switchView(true, cx);
    this.picker = null;
    this.results.open(cx, saved.query.trim(), saved.status, saved.sort, saved);
    this.restoreScroll = { ...saved, current: this.searchScroll.offset().y, height: this.searchScroll.viewport_size().height };
    this.query.set_value(saved.query);
    this.query.focus();
  }

  // A plain scroll handle only reveals a child. Keep its position if the
  // list stayed put. Otherwise reveal the far edge of the saved viewport.
  /** @param {number} activeAt */
  restoreSearchRow(activeAt) {
    const { first, y, height, current } = this.restoreScroll;
    this.restoreScroll = null;
    const rows = this.results.rows;
    const top = rows.findIndex((hit) => hit.key === first);
    if (top < 0) return activeAt;
    if (current === y && top === Math.floor(y / HIT_HEIGHT)) return -1;
    if (current > top * HIT_HEIGHT) return top;
    return Math.min(top + Math.max(0, Math.ceil(height / HIT_HEIGHT) - 1), rows.length - 1);
  }

  /** @param {Context} cx */
  moreHits = (cx) => {
    this.results.next(cx);
    cx.notify();
  };

  /** @param {KeyEvent} e @param {Context} cx */
  searchKey = (e, cx) => {
    const key = e.keystroke;
    if (key === "escape" && this.query.value()) this.clearSearch(cx);
    else if ((key === "down" || key === "up") && this.results.rows.length) {
      const { rows, selected } = this.results;
      const next = rows.findIndex((hit) => hit.key === selected) + (key === "down" ? 1 : -1);
      if (next === rows.length && this.results.more) this.results.next(cx);
      else this.results.selected = rows[Math.max(0, Math.min(next, rows.length - 1))].key;
      cx.notify();
    } else return;
    cx.stop_propagation();
  };

  currentFilter = () => this.results.active ? this.results.status : this.sessionFilter;

  /** @param {SessionFilter} filter @param {Context} cx */
  chooseFilter = (filter, cx) => {
    this.picker = null;
    this.resumedId = null;
    if (this.results.active) {
      if (filter !== this.results.status) this.searchViewport.revealed = null;
      this.results.update(cx, this.results.query, filter);
    } else if (this.sessionFilter !== filter) {
      if (this.focus.hasKeyboard()) this.filterFocus.focus();
      this.sessionFilter = filter;
      this.sessionViewport.lastFocus = this.sessionViewport.revealed = null;
      this.sessionScroll.scroll_to_item(0);
      this.sessionViewport.count = -1; // Remeasure even if both filters have the same count.
    }
    cx.notify();
  };

  /** @param {Row["session"]} item */
  matchesFilter = (item) => this.sessionFilter === "all" || item?.state === this.sessionFilter;

  // A terminal can move, exit or start a new turn before this row receives
  // its click or Enter. Never act on an old row or its replacement by index.
  /** @param {SessionItem} item @param {Context} cx */
  pickSession(item, cx) {
    if (!this.sessionsView || this.results.active || sidebarLayout(this.sidebar.read()).rail) return;
    const { items, shown } = sidebar(spaces(), this.pins);
    const fresh = sessionsIn(items).find((choice) => choice.key === item.key);
    if (!fresh || !this.matchesFilter(fresh) || fresh.state !== item.state || fresh.row.status !== item.row.status ||
      fresh.checkout !== item.checkout || fresh.tool !== item.tool || fresh.since !== item.since) {
      cx.notify();
      return;
    }
    this.jump = waitingJump(fresh.row, shown);
    show(fresh.row);
  }

  // Each view keeps its keyboard row until the active pane changes.
  focusCommand() {
    const { shown, items } = sidebar(spaces(), this.pins);
    if (sidebarLayout(this.sidebar.read()).rail) return this.focus.focusCommand(shown?.space && `space-${shown.space}`);
    if (this.sessionsView && this.results.active) {
      if (this.focus.overlayKeys !== false) this.query.focus();
      this.focus.overlayKeys = null;
      return;
    }
    const { lastFocus } = this.sessionsView ? this.sessionViewport : this.viewport;
    if (lastFocus && this.focus.listed.includes(lastFocus)) return this.focus.focusCommand(lastFocus);
    if (this.sessionsView) {
      const item = sessionsIn(items).find((item) => item.row === shown && this.matchesFilter(item));
      return this.focus.focusCommand(item && resultId(item), this.filterFocus);
    }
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
  /** @param {string} id @param {string} path @param {Context} cx @param {{git: Git, stashSha?: string}} selected */
  chooseItem(id, path, cx, selected) {
    this.closeMenu(cx);
    if (id === "remove") return cx.spawn(() => this.engine.openActions(path));
    if (id === "output" || id === "settings") return this.engine.openGitFor(id, path);
    cx.spawn((cx) => this.engine.request(id, path, cx, selected));
  }

  // Runs the item `id` of the checkout or folder menu of `x`, whose starts
  // are `starts` (see placeActions). A folder outside git copies its own
  // path and name; a checkout copies its worktree's.

  /** @param {string} id @param {Place} x @param {Buttons} starts @param {Context} cx @param {Pr} pr @param {Git} git @param {string} [stashSha] */
  choosePlace(id, x, starts, cx, pr, git, stashSha) {
    if (id === "new" || id === "terminal") return starts[id].start(cx);
    if (id === "saved") return this.toggleSaved(x.key, cx);
    if (id === "copy-path") return this.copyPath(x, cx);
    if (id === "copy-name") return this.copyName(x, cx);
    if (id === "finish") return cx.spawn(() => this.engine.openFinish({ folder: x.path, branch: x.branch ?? git?.branch, git }));
    if (id === "code") return cx.spawn(() => this.engine.openInCode(x.path));
    if (id === "pr") return cx.spawn(() => this.engine.viewPr(x.path, pr));
    this.chooseItem(id, x.path, cx, { git, stashSha });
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
  // for a separator, a string for a group's header; `history`, the repo or path
  // of its closed sessions; and `choose(id, cx)`, which runs an item after the menu
  // closes. ↑ and ↓ move through all items (see menuRows), Enter runs one
  // that is on, Esc closes and a press outside closes it. An item that is off
  // keeps its reason at its right and a dim label.
  /** @param {string} id @param {Menu} menu @param {Palette} t */
  rowMenu(id, menu, t) {
    const rows = menuRows(menu.items());
    const caption = menu.caption?.() ?? null;
    const live = rows.filter((row) => row?.action);
    const hasHint = live.some(({ action }) => action.hint && !action.checked);
    const { width, height } = popupSize(caption || hasHint ? 320 : MENU_WIDTH);
    const scroll = this.menuScroll;
    let at = Math.max(0, live.findIndex((row) => row.key === this.menuKey));
    /** @param {typeof rows[number]} item @param {Context} cx */
    const pick = ({ key, action }, cx) => {
      if (!action.enabled) return;
      this.closeMenu(cx);
      menu.choose(key, cx);
    };
    const frame = v_flex().id(`menu-${id}`).track_focus(this.focus.menuFocus).w(width).p(5).rounded(8).bg(t.popover).border_1().border_color(t.border).text_size(12.8)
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
        scroll.scroll_to_item(rows.indexOf(live[at]) + (caption ? 1 : 0));
        cx.stop_propagation();
        cx.notify();
      });
    const body = rows.map((row) => {
      if (!row) return menuLine(t);
      if (row.header) return div().h(24).flex_none().px(8).flex().items_center().text_size(11.5).text_color(t.dim).child(div().truncate().child(row.header));
      const { key, label, icon, action, said, stop } = row;
      // A session title can fill the row. Keep its checkout and age visible.
      const recent = key.startsWith("closed:");
      const title = recent ? div().flex_1() : div().flex_initial();
      const hint = recent ? div().flex_initial().max_w(width / 2) : div().flex_1();
      return h_flex().id(`menu-${key}-${id}`).h(31).flex_none().px(8).gap(9).rounded(7).items_center()
        .role("menu_item").accessibility_label(said)
        .text_color(action.enabled ? t.foreground : t.dim)
        .when(stop === at, (el) => el.bg(t.selected).aria_active_descendant())
        .when(Boolean(action.tip), (el) => el.tooltip(action.tip))
        .when(action.enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => { cx.stop_propagation(); pick(row, cx); }))
        .child(action.busy ? svg(chromeIcon("spinner")).size(14).flex_none().text_color(t.muted).spin(900) : svg(icon).size(14).flex_none().text_color(action.enabled ? t.muted : t.dim))
        .child(title.min_w(0).truncate().child(label))
        .child(hint.min_w(0).text_right().truncate().when(recent, (el) => el.text_ellipsis_middle()).text_size(11).text_color(t.dim).child(action.hint));
    });
    if (caption) body.unshift(div().h(26).flex_none().px(8).flex().items_center().text_size(11.5).text_color(t.dim).child(div().truncate().child(caption)));
    return frame.child(menuList(`actions-${id}`, height - 12, scroll, body));
  }

  // A row's "…", which opens `menu` (see rowMenu) anchored to it; `menu.facts`
  // is the checkout whose facts it loads, and a `menu.spin` one spins while
  // a git action runs there.
  /** @param {string} id @param {Menu} menu @param {Palette} t */
  more(id, menu, t) {
    const open = this.menu?.id === id;
    const dots = rowButton(`more-${id}`, {
      icon: spacesIcon("ellipsis"), size: 14, spin: Boolean(menu.spin), on: open, tip: menu.tip,
      start: (cx) => (open ? this.closeMenu(cx) : this.openMenu(id, cx, menu.facts ?? null, menu.history)),
    }, t);
    return Popup.new(`menu-popup-${id}`, dots).anchor("top_right")
      .when(open, (el) => el.content(this.rowMenu(id, menu, t)));
  }

  // Actions come before the badge. Reserve the menu slot even when hidden
  // so the trailing dot never moves when the pointer or keyboard arrives.
  /** @param {string} id @param {ReturnType<typeof rowLanes>} lanes @param {Buttons} actions @param {Menu} menu @param {Palette} t @param {Element} [badge] */
  trailing(id, lanes, actions, menu, t, badge) {
    const buttons = lanes.actions.filter((name) => actions[name]).map((name) => rowButton(`${name}-${id}`, actions[name], t));
    const more = lanes.more && menu ? this.more(id, menu, t) : div().w(20).flex_none();
    return [...buttons, ...(badge ? [badge] : []), more];
  }

  // A saved session: an empty state cell, its tool's logo, its title and its
  // owner and age, all dim. A click resumes it; its menu also continues a
  // Claude one in another Claude profile and copies its ID.
  /** @param {string} id @param {Saved} s @param {Place} place @param {number} depth @param {Palette} t @param {SavedState} state */
  savedRow(id, s, place, depth, t, state, visible = true) {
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
    /** @type {import("./focus.js").RowKeys} */
    const keys = { activate: resume, menu: (cx) => this.openMenu(id, cx) };
    if (!visible) return offscreen(this.focus, id, tip, keys);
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
      .child(logo(this.agent(s.tool), t.muted))
      .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(sessionLabel(s.title, place)))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(owner ? `${owner} · ${s.age}` : s.age))
      .children(this.trailing(id, lanes, {}, menu, t));
    return this.focus.focusable(row, id, keys, t);
  }

  // A repo, pinned repo, checkout, folder or remote row of `kind` at `depth`
  // (see rowLanes). A click, Enter and its chevron fold or unfold it, and ←
  // and → fold and unfold it, except on an idle pin, which has no chevron and
  // where `start` runs on a click and Enter to open the picker. A steady
  // press runs `hold(cx)`, if any (see holdable). `status` holds its status
  // parts by name, `actions` its inline actions by name and `menu` what its
  // "…" and a right-click open (see rowMenu). `inline` says whether a hover
  // shows the inline actions. `a11y` is a place's screen reader label.
  /** @param {Group | Place} row @param {FoldOptions} options @param {Palette} t */
  foldRow(row, { kind, tip, depth, inline, label = row.label, pr = null, status = {}, actions = {}, menu = null, start = null, hold = null, a11y = null }, t, visible = true) {
    const id = row.id;
    const folded = !start && this.folded.has(row.key);
    const selected = row.selected;
    const branch = "branch" in row ? row.branch : null;
    const badge = folded && row.count ? summaryDetail(row) : null;
    const detail = badge ? `${badge}\n${tip}` : tip;
    const description = [a11y, detail].filter(Boolean).join("\n");
    /** @param {Context} cx */
    const fold = (cx) => this.fold(row.key, cx);
    const activate = start ?? fold;
    /** @type {RowAction} */
    const openMenu = menu && ((cx) => this.openMenu(id, cx, menu.facts ?? null, menu.history));
    /** @type {(folded: boolean, cx: Context) => void} */
    const setFolded = start ? null : (folded, cx) => this.setFolded(row.key, folded, cx);
    const keys = { activate, menu: openMenu, fold: setFolded };
    const count = () => badge && summary(row, badge, (cx) => this.openWaiting(row, cx), this.focus, t, visible);
    if (!visible) {
      const parent = offscreen(this.focus, id, description, keys);
      return badge ? parent.child(count()) : parent;
    }
    const lanes = rowLanes(kind, { inline, hovered: this.hovered === id, menuOpen: this.menu?.id === id, parts: Object.keys(status) });
    const element = h_flex().id(id).h(ROW_HEIGHT).flex_none().pl((this.tight ? 4 + 12 * depth : pad(depth)) - RING).pr(2 - RING)
      .gap(this.tight ? 3 : 5).items_center().rounded(7).cursor_pointer().text_size(12)
      .tooltip(detail).role("button").accessibility_label(description)
      .when(Boolean(menu), (el) => el.on_mouse_down("right", (_e, cx) => openMenu(cx)))
      .when(folded && selected, (el) => el.bg(t.selected))
      .when(!(folded && selected), (el) => el.hover((s) => s.bg(t.hover)))
      .on_click((_e, cx) => { if (this.held === id) this.held = null; else activate(cx); })
      .child(start ? svg(chromeIcon("pin")).size(11).flex_none().text_color(t.dim) : foldButton(id, folded, fold, t))
      .child(symbol(kind === "checkout" || branch || depth ? "git-branch" : "folder").text_color(depth || branch ? "#A3A5A7" : t.foreground))
      .child(h_flex().flex_1().min_w(this.tight ? 16 : 30).overflow_hidden().items_center().gap(4)
        .child(div().flex_initial().min_w(0).truncate().when(depth === 0, (el) => el.font_semibold()).text_color(t.foreground).child(label))
        .when(Boolean(pr), (el) => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(`#${pr.number}`)))
        .when(Boolean(branch && branch !== label), (el) => el.child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(branch))))
      .children(lanes.status.flatMap((part) => status[part]));
    const parent = this.focus.focusable(this.holdable(element, id, hold), id, keys, t, detail);
    return parent.children(this.trailing(id, lanes, actions, menu, t, count()))
      .when(Boolean(badge && this.menu?.scope === row.key), (el) => el.relative().child(this.waitingMenu(row)));
  }

  // A repo row, or a pinned repo's without sessions. Its inline actions open
  // the popup at a new worktree's branch name and at the repo's checkouts,
  // which an idle pin's click opens too; repo groups are local only.
  /** @param {Group} g @param {boolean} inline @param {Palette} t */
  repoRow(g, inline, t, visible = true) {
    const newSession = () => this.openStart({ repo: g.key, path: g.path });
    /** @type {Buttons} */
    const actions = {
      worktree: { icon: spacesIcon("git-branch-plus"), tip: "New worktree…", start: () => this.openStart({ repo: g.key, path: g.path, step: "branch" }) },
      new: { icon: chromeIcon("plus"), tip: "New session in a checkout…", start: newSession },
    };
    const pinned = visible && Boolean(this.pins?.some((p) => p.key === g.key));
    const closed = this.sessions.history?.records ?? [];
    /** @type {Menu} */
    const menu = {
      tip: `Actions for ${g.label}`, label: g.label,
      items: () => withClosed(withActions(repoMenu({ pinned })), closedItems(closed, { now: Date.now(), missing: this.sessions.missing, repo: true })),
      choose: (id, cx) => this.sessions.chooseClosed(id, closed, cx) || this.chooseRepo(id, g, actions, pinned, cx),
      history: { repo: g.key },
    };
    const idle = !g.places.length;
    return this.foldRow(g, {
      kind: idle ? "pinned" : "repo", tip: idle ? `Choose a checkout of ${g.key}` : g.key, depth: 0, inline, actions, menu,
      start: idle ? newSession : null,
    }, t, visible);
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
  // an alert beside it: a stopped pull, the checkout's last failure or its
  // repo's last fetch error, which opens the git output. Its "…" spins while
  // a git action runs there, and its menu's caption names its branch. A
  // steady press on a local one copies its path.
  /** @param {Place} x @param {number} depth @param {string} repo @param {boolean} inline @param {Palette} t */
  placeRow(x, depth, repo, inline, t, visible = true) {
    const local = Boolean(x.path && !x.machine);
    const git = local ? this.engine.git.get(x.path) : null;
    const pr = git && (!x.branch || git.branch === x.branch) ? this.engine.prOf(x.path) : null;
    const kind = placeKind(x, git);
    const label = placeName(x);
    const actions = visible ? this.placeActions(x, repo) : {};
    // Only a conflict tip or an active network operation needs menu details.
    const acts = visible && git && (git.conflict || this.engine.net.has(git.common))
      ? this.engine.actionsOf(x.path, git, null) : null;
    /** @type {Menu} */
    let menu = null;
    if (kind === "remote") {
      menu = {
        tip: `Actions for ${label}`, label,
        items: () => withActions(remoteMenu({ machine: x.machine })),
        choose: (id, cx) => (id === "copy-path" ? copy(cx, "path", x.path) : actions[id].start(cx)),
      };
    } else if (kind !== "space") {
      const closed = this.sessions.history?.records ?? [];
      // Both Git and the stash can refresh between drawing the menu and a click.
      const stashSha = this.facts?.stashSha;
      menu = {
        tip: `Actions for ${label}`, label,
        caption: git ? () => menuHeader(git, this.engine.fetchedAgo(git.common)) : null,
        items: () => withClosed(this.menuItems(x, git ?? null, pr), closedItems(closed, { now: Date.now(), missing: this.sessions.missing })),
        choose: (id, cx) => this.sessions.chooseClosed(id, closed, cx) || this.choosePlace(id, x, actions, cx, pr, git, stashSha),
        history: { path: x.path },
        facts: factsPath(x, git),
        spin: Boolean(visible && git && (this.engine.busy.has(git.gitDir) || (acts && ["pull", "push", "fetch", "sync"].some((op) => acts[op].busy)))),
      };
    }
    return this.foldRow(x, {
      kind, tip: placeTip(x, local, pr), depth, inline, label, pr, actions, menu,
      hold: local ? (cx) => this.copyPath(x, cx) : null,
      status: visible && git ? this.gitStatus(x, git, acts, t) : {},
      a11y: local ? placeLabel(x.label, x.branch, git ?? null, pr) : null,
    }, t, visible);
  }

  // The status parts of the local checkout `row` with `git` and `acts`, its
  // gitActions, by name (see checkoutParts): alert, counts and edits pencil.
  /** @param {Place} row @param {Git} git @param {Actions} acts @param {Palette} t */
  gitStatus(row, git, acts, t) {
    const alertTip = this.alertTip(row.path, git, acts);
    const showOutput = () => this.engine.openGitFor("output", row.path);
    /** @type {Record<string, () => Element>} */
    const draw = {
      alert: () => alertButton(`git-alert-${row.id}`, `${alertTip}. Click for git output.`, showOutput, t),
      counts: () => countChip(row.id, git, countParts(git), t),
      changes: () => pencil(row.id, t),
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

  // A session or sub-agent row of `kind`: its state icon, tool logo and
  // `label`, with `left` px before them, then its status parts by name in
  // `status`, and "…" with `menu` on hover. `x` has `status`, `program`,
  // `title` and `selected`. A sub-agent row has smaller text and `lines`, its
  // tree lines, before its state.
  /** @param {string} id @param {Row} x @param {LeafOptions} options @param {Palette} t */
  leafRow(id, x, { kind, left, lines = null, onClick, menu, status = {}, label = x.title }, t, visible = true) {
    const children = "kidStatus" in x && x.kids.length ? `${total(x.kids.length, "sub-agent")} · ${stateDetail(x.kidStatus)}` : null;
    const tip = [x.detail ?? x.title, children].filter(Boolean).join("\n");
    /** @type {import("./focus.js").RowKeys} */
    const keys = { activate: (cx) => onClick(null, cx), menu: (cx) => this.openMenu(id, cx) };
    if (!visible) return offscreen(this.focus, id, tip, keys);
    const small = Boolean(lines);
    const lanes = rowLanes(kind, { hovered: this.hovered === id, focused: this.isFocused(id), menuOpen: this.menu?.id === id, parts: Object.keys(status) });
    const row = h_flex().id(id).h(ROW_HEIGHT).flex_none().pl((this.tight ? Math.min(left, 28) : left) - RING).pr(2 - RING).gap(this.tight ? 3 : 5).items_center().rounded(7)
      .text_size(small ? 11.5 : 12)
      .role("button").tooltip(tip).accessibility_label(tip)
      .when(x.selected, (el) => el.bg(t.selected))
      .when(!x.selected, (el) => el.hover((st) => st.bg(t.hover)))
      .on_click(onClick)
      .on_mouse_down("right", (_e, cx) => this.openMenu(id, cx))
      .children(small ? treeLines(lines, t) : [])
      .child(stateIcon(x.status, unreported(x)))
      .child(logo(x.program, t.muted))
      .child(div().flex_1().min_w(0).truncate().text_color(x.selected ? t.foreground : t.muted).child(label))
      .children(lanes.status.flatMap((part) => status[part]))
      .children(this.trailing(id, lanes, {}, menu, t, dot(x.status)));
    return this.focus.focusable(row, id, keys, t, tip);
  }

  // A session row. Its menu shows it, renames or closes its space, and hides
  // or shows its sub-agents. With sub-agents, its chip shows their counts and
  // hides or shows them.
  /** @param {Entry} e @param {Place} place @param {number} depth @param {boolean} open @param {string} target @param {Palette} t */
  sessionRow(e, place, depth, open, target, t, visible = true) {
    /** @type {Menu} */
    const menu = visible ? {
      tip: `Actions for ${e.title}`, label: e.title,
      items: () => withActions(sessionMenu({ kids: e.kids.length, herdOpen: open })),
      choose: (id, cx) => {
        if (id === "show") return show(e);
        if (id === "rename") return this.spacePrompt("space.rename", e.space);
        if (id === "herd") return this.toggleHerd(e, open, target, cx);
        if (id === "close") return this.spacePrompt("space.close", e.space);
      },
    } : null;
    const status = visible && e.kids.length ? { herd: this.herdChip(e, open, target, t) } : {};
    return this.leafRow(e.id, e, { kind: "session", left: pad(depth), onClick: () => show(e), menu, status, label: visible ? sessionLabel(e.title, place) : e.title }, t, visible);
  }

  // A session's sub-agent chip; a press on it neither shows the session nor starts a drag.
  /** @param {Entry} e @param {boolean} open @param {string} target @param {Palette} t */
  herdChip(e, open, target, t) {
    return h_flex().id(`herd-${e.id}`).h(19).flex_none().px(4).gap(3).items_center().bg("#FFFFFF0D").rounded(5).cursor_pointer()
      .text_color(t.dim).hover((st) => st.bg(e.selected ? t.hover : t.selected).text_color(t.foreground))
      .tooltip(herdLabel(e.kids, open))
      .role("button").accessibility_label(herdLabel(e.kids, open))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); this.toggleHerd(e, open, target, cx); })
      .child(stateIcon(e.kidStatus)).child(number(e.kids.length))
      .child(svg(chromeIcon(`chevron-${open ? "down" : "right"}`)).size(11));
  }

  // A sub-agent row, its first tree line under the state of its session at
  // `depth`, so its state is where one level of indent puts it. The reveal
  // target that a waiting jump only peeked at has a light mark. Its menu
  // shows it, peeks at it, and sends a kept one back to its parent.
  /** @param {Kid} k @param {number} depth @param {boolean} peeked @param {Palette} t */
  kidRow(k, depth, peeked, t, visible = true) {
    const id = `sub-${k.terminal}`;
    /** @type {Menu} */
    const menu = visible ? {
      tip: `Actions for ${k.title}`, label: k.title,
      items: () => withActions(kidMenu({ kept: Boolean(k.pane) })),
      choose: (key) => {
        if (key === "show") return show(k);
        if (key === "peek") return run("terminal.peek", { terminal: k.terminal });
        if (key === "park") return run("terminal.park", { terminal: k.terminal });
      },
    } : null;
    const row = this.leafRow(id, k, { kind: "kid", left: pad(depth) + 3, lines: k.lines, onClick: () => show(k), menu }, t, visible);
    if (!visible) return row;
    return row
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

  /** @param {Line | Rail | Result} row @param {boolean} visible @param {string} target @param {boolean} inline @param {Palette} t */
  drawRow(row, visible, target, inline, t) {
    switch (row.kind) {
      case "rail": return compact(row, this.focus, t, visible);
      case "result": return sessionResult(row, this.focus, t, visible, this.compactSessions, row.item.row.terminal === target,
        (cx) => this.pickSession(row.item, cx));
      case "hit": return searchResult(row.id, row.hit, row.hit.key === this.results.selected, visible, t, (cx) => this.readHit(row.hit, cx));
      case "repo": return this.repoRow(row.group, inline, t, visible);
      case "place": return this.placeRow(row.place, row.depth, row.repo, inline, t, visible);
      case "session": return this.sessionRow(row.entry, row.place, row.depth, row.open, target, t, visible);
      case "kid": return this.kidRow(row.kid, row.depth, row.kid.terminal === target, t, visible);
      case "saved": return this.savedRow(row.id, row.saved, row.place, row.depth, t, row.state, visible);
      case "note": return visible ? savedNote(row.id, row.text, row.depth, t)
        : div().id(row.id).h(ROW_HEIGHT).flex_none().accessibility_label(row.text);
    }
  }

  // The count has its own Tab stop but scrolls with its parent. Keep menu
  // anchors and a drag's endpoints mounted until the interaction finishes.
  /** @param {(Line | Rail | Result)[]} lines @param {Map<string, string[]>} siblings @param {string} target @param {boolean} inline
   * @param {RowViewport} viewport @param {number} reveal @param {Palette} t */
  rows(lines, siblings, target, inline, viewport, reveal, t) {
    const out = lines.map((line, index) => {
      const id = line.id;
      const visible = viewport.includes(index) || index === reveal || id === viewport.focusedRow ||
        id === this.menu?.id || this.menu?.id === `summary-${id}` || this.pressed === id || this.over === id;
      const row = this.drawRow(line, visible, target, inline, t);
      return visible && siblings.has(id) ? this.draggable(row, id, siblings.get(id)) : row;
    });
    // A downward drop lands below the whole subtree, even if it ends offscreen.
    const peers = siblings.get(this.over);
    if (peers?.includes(this.pressed)) {
      const start = lines.findIndex((line) => line.id === this.over);
      const row = lines[start];
      if (row && row.kind !== "rail" && row.kind !== "result" && row.kind !== "hit") {
        const after = peers.indexOf(this.pressed) < peers.indexOf(this.over);
        const at = after ? row.last ?? start : start;
        const line = div().absolute().left(0).right(0).h(2).bg(t.accent);
        out[at] = out[at].relative().child(after ? line.bottom(0) : line.top(0));
      }
    }
    return out;
  }

  /** @param {Context} cx */
  render(cx) {
    const t = /** @type {Palette} */ (theme());
    const win = window();
    const hasLights = win?.platform === "macos" && !win.fullscreen;
    if (this.top) return sidebarTop(t, hasLights, win?.titlebar === "none", () => this.openSearch());
    const width = this.sidebar.read();
    // sidebarLayout says from which width a hovered row has room for its
    // inline actions beside its label. The rail has no git.
    const { rail: collapsed, inline } = sidebarLayout(width);
    this.tight = width < 250;
    this.compactSessions = width < 320;
    const flat = !collapsed && this.sessionsView;
    const finding = flat && this.results.active;
    const live = flat && !finding;
    if (!flat || !this.compactSessions) this.picker = null;
    const viewport = finding ? this.searchViewport : live ? this.sessionViewport : this.viewport;
    const scroll = finding ? this.searchScroll : live ? this.sessionScroll : this.scroll;
    for (const other of [this.viewport, this.sessionViewport, this.searchViewport]) if (other !== viewport) other.pause();
    const sp = spaces();
    this.refreshPins(cx);
    const { items, siblings, order, open, active, shown, waiting, byId, rows, offline, terminals, reports } = sidebar(sp, this.pins);
    this.follow(sp.map((s) => s.id), order);
    this.sessions.refresh(items, cx, terminals, reports);
    this.engine.show(collapsed ? [] : open, cx);
    if (collapsed) this.closeMenu(null, false);
    const target = revealTarget(shown, this.jump, rows);
    this.keepShut = keepShutAfter(this.keepShut, target);
    if (finding) this.results.sync(cx);
    const choices = live ? sessionsIn(items) : null;
    const totals = finding ? this.results.counts : live ? sessionCounts(choices) : null;
    const { out: lines, activeAt } = finding ? searchRows(this.results)
      : live ? sessionRows(choices.filter(this.matchesFilter), target)
      : collapsed ? railRows(order, byId, rows, target)
      : orderedRows(items, this, target, (x) => this.sessions.loadSaved(x, cx));
    // Loading saved rows above the active pane must not steal the user's scroll.
    const activeId = finding ? `${activeAt}:${this.results.selected}` : target ?? shown?.terminal ?? active;
    const selected = activeAt < 0 ? null : activeId;
    const changed = selected !== viewport.revealed || (!flat && collapsed !== this.rail);
    let reveal = changed ? activeAt : -1;
    const restore = this.restoreScroll;
    if (restore && (!this.results.active || this.results.query !== restore.query.trim() || this.results.selected !== restore.selected
      || this.results.sort !== restore.sort || this.results.status !== restore.status)) this.restoreScroll = null;
    if (finding && this.restoreScroll && !this.results.loading) reveal = this.restoreSearchRow(activeAt);
    // The active pane can enter or leave a filter without changing the keyboard row.
    if (activeId !== viewport.activeId) viewport.lastFocus = null;
    viewport.activeId = activeId;
    viewport.revealed = selected;
    if (!flat) this.rail = collapsed;
    const focused = this.focus.keyboard && this.focus.listed.find((id) => this.isFocused(id));
    const id = focused ? focused.replace(/^summary-/, "") : null;
    // GPUI drops focus when a result unmounts. Return it to the filter
    // unless the user moved to another view or control in the meantime.
    if (live && id?.startsWith("result-") && !lines.some((line) => line.id === id)) {
      viewport.lastFocus = null;
      this.resumedId = id;
      cx.timer.after(0, () => {
        if (!this.sessionsView || this.results.active || sidebarLayout(this.sidebar.read()).rail || !this.focus.keyboard) return;
        if (this.viewFocus.is_focused() || this.focus.listed.some((key) => this.isFocused(key))) return;
        this.filterFocus.focus();
      });
    }
    const resumed = live && this.resumedId && choices.find((item) => item.state === "running" && resultId(item) === this.resumedId);
    if (flat && !resumed) this.resumedId = null;
    if (id && id !== viewport.focusedRow) {
      const at = lines.findIndex((line) => line.id === id);
      if (at >= 0) {
        reveal = at;
        viewport.lastFocus = focused;
      }
    }
    viewport.focusedRow = id;
    if (reveal >= 0) scroll.scroll_to_item(reveal);
    const count = lines.length + (flat ? 0 : offline.length);
    if (reveal >= 0 || count !== viewport.count) viewport.watch(scroll, cx);
    viewport.count = count;
    const out = this.rows(lines, siblings, target, inline, viewport, reveal, t);
    this.focus.sync(cx);
    const menu = this.menu;
    if (menu?.scope && !this.focus.listed.includes(menu.id)) {
      // The last session left its group. The missing count cannot take focus.
      cx.timer.after(0, (cx) => {
        if (this.menu !== menu) return;
        this.focus.menuKeys = false;
        this.closeMenu(cx);
      });
    }
    const wideSessions = flat && !this.compactSessions;
    const next = waitingLine(waiting, collapsed, t, (cx) => this.showNextWaiting(cx), !flat ? null : wideSessions || this.tight ? "icon" : "label");
    const picker = this.picker;
    const searchNotice = finding && (this.results.loading || this.results.refreshing || this.results.warnings.length > 0);
    const disconnected = machineRows(offline, collapsed, t, flat ? undefined : (i) => viewport.includes(out.length + i));
    return v_flex().id("repo-spaces").size_full().min_h(0).bg(t.chrome).text_size(13)
      .on_size_change(this.sidebar.measure)
      .on_hover((over, cx) => {
        if (!over || collapsed) return;
        this.preloadProfiles(cx);
        this.refreshPins(cx, true);
      })
      .on_window_mouse_move((e, cx) => {
        this.windowMouseMove(e, cx);
        if (e.pressed_button === "left") viewport.watch(scroll, cx);
      })
      .on_window_mouse_up("left", (e, cx) => {
        this.windowMouseUp(e, cx);
        viewport.watch(scroll, cx);
      })
      .on_key_down((e, cx) => this.focus.keyMoved(e, cx))
      .on_key_up((e, cx) => {
        // The key down for Tab into this sidebar went to the previous view.
        if (e.keystroke === "tab" || e.keystroke === "shift-tab") this.focus.keyMoved(e, cx);
      })
      .on_mouse_up("left", (_e, cx) => this.cancelDrag(cx))
      .when(hasLights && width >= SEARCH_WIDTH, (el) => el.child(h_flex().flex_none().px(8).child(search(t, () => this.openSearch()))))
      .child(h_flex().h(collapsed ? 26 : 38).flex_none().pl(7).pr(HEADER_RIGHT).items_center().justify_between().text_color(t.muted)
        .when(collapsed, (el) => el.pl(0).pr(0).justify_center())
        .when(!collapsed, (el) => el.child(viewSwitch(() => this.sessionsView, inline, this.viewFocus, t, (sessions, cx) => this.switchView(sessions, cx))))
        .child(h_flex().gap(2).flex_none()
          .when(wideSessions, (el) => el.children(next))
          .when(!collapsed, (el) => el.child(div().id("space-accounts").size(26).flex_none().flex().items_center().justify_center().rounded(6).hover((s) => s.bg(t.hover).text_color(t.foreground))
            .role("button").accessibility_label("Show usage…").tooltip("Show usage…")
            .on_click(() => this.openAccounts()).child(svg(spacesIcon("users")).size(14))))
          .child(div().id("space-new").size(26).flex_none().flex().items_center().justify_center().rounded(6).hover((s) => s.bg(t.hover).text_color(t.foreground))
            .role("button").accessibility_label("Start a session in a repo, or an empty space").tooltip("Start a session in a repo, or an empty space")
            .on_click(() => this.openStart({})).child(svg(chromeIcon("plus")).size(14)))))
      .when(!flat, (el) => el.children(next))
      .when(wideSessions, (el) => el.child(filterTabs(this.currentFilter, totals, this.filterFocus, t, this.chooseFilter)))
      .when(flat && this.compactSessions, (el) => el.child(h_flex().flex_none().h(35).mx(8).mb(6).pb(6).items_center().justify_between()
        .border_b(1).border_color(t.border)
        .child(filterPicker(this.currentFilter(), totals, this.filterFocus, t, picker, (option, cx, selected) => {
          if (picker !== this.picker) return;
          if (picker && option) picker.at = option.at;
          else this.picker = option;
          if (selected) this.chooseFilter(selected, cx);
          else cx.notify();
        })).children(next)))
      .when(flat, (el) => el.child(searchField(this.results, this.query, this.queryFocused, this.compactSessions, t, this.searchKey, this.clearSearch)))
      .when(searchNotice, (el) => el.child(searchStatus(this.results, t)))
      .child(v_flex().id(flat ? "sessions-list" : "spaces-list").flex_1().min_h(0).px(collapsed ? 0 : 8).pb(14)
        .when(finding, (el) => el.role("list_box").accessibility_label("Session search results"))
        .overflow_y_scrollbar().mode("always").track_scroll(scroll)
        .on_size_change((_size, cx) => viewport.watch(scroll, cx))
        .on_scroll_wheel((_e, cx) => viewport.watch(scroll, cx))
        .on_hover((over, cx) => {
          viewport.hovered = over;
          if (over) viewport.watch(scroll, cx);
        })
        .children(out).when(!flat, (el) => el.children(disconnected))
        .when(finding && Boolean(this.restoreScroll) && !out.length, (el) =>
          el.child(div().flex_none().h(restore.y + restore.height)))
        .when(live && !out.length, (el) => el.child(emptySessions(this.sessionFilter, totals, t, this.chooseFilter)))
        .when(finding && !out.length && !searchNotice, (el) => el.child(div().p(10).text_color(t.muted).child("No matches"))))
      .when(finding && this.results.more && !this.results.loading, (el) => el.child(moreResults(t, this.moreHits)))
      .when(Boolean(resumed), (el) => el.child(resumedSession(resumed, t, this.chooseFilter)))
      .when(flat && offline.length > 0, (el) => el.child(v_flex().id("sessions-offline").mx(8).max_h(3 * ROW_HEIGHT)
        .border_t(1).border_color(t.border).overflow_y_scrollbar().children(disconnected)));
  }
}

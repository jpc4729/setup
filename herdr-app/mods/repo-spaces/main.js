// The Spaces section of the workbench sidebar: agent sessions by repo and
// checkout for checkouts in ~/.local/src/<owner>/<repo>/<folder>, by root
// folder and branch elsewhere, and a row for each remote space. What each row
// shows and does, its menus, the palette entries and the git and worktree
// actions are in AGENTS.local.md in the app's folder (~/.config/herdr-app).
//
// This file draws the rows, their lanes and their menus and handles their
// clicks, held presses, keys and drags; runs the mod's commands; follows the
// live sessions to keep the recently closed ones; and moves the app's spaces
// into the list's order, so space.next and space.prev go the same way. Based
// on the shipped `spaces` and `agents` mods; the data is in model.js, the
// recently closed sessions in closed.js, the git engine in git.js, which
// runs the worktree requests of worktree.js, and the row focus in focus.js.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, Button, Popup, ScrollHandle } from "gpui-base";
import { spaces, machines, panes, terminals, agents, run, exec, openOverlay, theme, layout, home, checking, nextCommand, keys, window, shared, setShared, knownAgents, notify } from "herdr";
import { build, reorder, moves, counts, nextWaiting, paletteHint, freshProfiles, pinnedRepos, sessionLabel, savedSessions, liveSessionKey, savedDue, savedDeadline, resumeArgs, ownerHint, revealTarget, hasKid, herdOpen, toggleHerds, countParts, countTip, placeLabel, menuHeader, keepShutAfter, sidebarLayout, rowLanes, placeKind, factsPath, startContext, repoMenu, remoteMenu, sessionMenu, kidMenu, savedMenu, checkoutItems, withActions, menuRows, checkoutParts, copiedToast, sessionId, placeTip, MENU_WIDTH, HEADER_RIGHT, withWarningIcon, icon, tone } from "./model.js";
import { liveSessions, trackSessions, toolTerminals, sessionIds, SESSION_IDS, closedRow, closedRecord, keptClosed, addClosed, dropLive, closedIn, closedItems, withClosed } from "./closed.js";
import { GitEngine, factsOf, capital, AUTOFETCH_TICK } from "./git.js";
import { RowFocus, RING } from "./focus.js";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, as in the shipped mods.
const sidebarWidth = () => find(layout(), "sidebar")?.size?.px ?? Infinity;

function search(t, hint) {
  return h_flex().flex_none().px(8).child(h_flex().id("repo-search").h(28).flex_1().min_w(0).items_center().px(9).gap(8).rounded(7)
    .role("button").accessibility_label("Search or run").cursor_pointer()
    .bg(t.hover).text_color(t.dim).hover((s) => s.bg(t.selected).text_color(t.foreground))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => run("app.palette"))
    .child(image("frame/welcome/herdr.png").size(16).rounded(4).flex_none())
    .child(div().flex_1().min_w(0).truncate().text_size(12.5).child("Search or run"))
    .when(Boolean(hint), (el) => el.child(div().flex_none().text_size(11).child(hint))));
}

// A level's indent is a chevron and its gap, so a row's label starts under its parent's.
// Every row of the list has one height.
const ROW_HEIGHT = 26;
// A press held this long without moving HOLD_SLOP px is a hold, not a click
// (see holdable): macOS's long-press delay.
const HOLD_MS = 500;
const HOLD_SLOP = 4;
const pad = (depth) => 8 + 18 * depth;

// The tool's logo from the app's program table, as in the shipped agents mod: a
// one-color glyph or a picture. With none, a blank of its width keeps titles in line.
function logo(program, t) {
  if (!program?.icon) return div().w(13).flex_none();
  return program.tint ? svg(program.icon).size(13).flex_none().text_color(t.muted) : image(program.icon).w(13).h(13).flex_none();
}

// The output of workbench --list sessions in `path`.
// cd keeps the logical path in $PWD, which workbench matches the
// sessions against: exec's cwd would give the physical one.
async function sessionsOf(path) {
  const r = await exec("zsh", ["-c", 'cd -- "$1" && "$HOME/.local/bin/workbench" --list sessions', "zsh", path]);
  if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || `workbench exited with ${r.code}`);
  return r.stdout;
}

// The saved sessions of `path` that its Saved sessions shows.
const savedOf = async (path) => savedSessions(await sessionsOf(path));

// Resumes the saved session `s`, a row of workbench --list sessions or a
// recently closed record, in `folder` in a new space.
const resumeSaved = (folder, s) => run("space.new", { folder, machine: "", argv: resumeArgs(s, `${home()}/.local/bin/workbench`) });

// The recently closed sessions, as keptClosed and addClosed keep them.
// Other windows share storage, so each change starts from what it holds now.
const CLOSED_KEY = "repos.closed";
function closedStore() {
  try { return JSON.parse(localStorage.getItem(CLOSED_KEY) ?? "[]"); } catch { return []; }
}
const saveClosed = (list) => localStorage.setItem(CLOSED_KEY, JSON.stringify(list));

// Marks the stored record of the session `id` as resumed by the copy `by`
// at `at`, or drops the mark when `at` is null. A new close of the session
// writes a new record, with no mark.
function markReopened(id, by, at) {
  saveClosed(closedStore().map((r) => {
    if (r?.id !== id) return r;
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
const reopening = (r, now) => Boolean(r.reopened) && now - r.reopened.at < REOPEN_HIDE;

// A closed session is kept once workbench lists it, which it does only after
// its Claude process ended: these waits, in ms, before each look.
const CLOSE_LOOKS = [2_000, 5_000, 10_000];
// Live sessions look up their session ID again this often, besides a Claude's after each change of its state.
const IDS_EVERY = 60_000;

// The folders among `folders` that are gone.
async function missingOf(folders) {
  const r = await exec("zsh", ["-fc", 'for d; do [[ -d $d ]] || print -r -- "$d"; done', "zsh", ...folders]);
  return new Set(r.stdout.split("\n").filter(Boolean));
}

// Each of these opens in a new space, so the tab bar shows only the new
// session; the session shows under the row that its folder gives, whatever its
// space. A remote row's "+": `workbench --here` in `path` on `machine`, which asks for
// the profile or tool to start there, or a saved session of that folder to resume.
const startHere = (path, machine) => run("space.new", { folder: path, machine, argv: ["workbench", "--here"] });
// A row's terminal: a shell in `path` on `machine` ("" for this computer).
const terminalIn = (path, machine = "") => run("space.new", { folder: path, machine });

const chromeIcon = (name) => `mods/workspace-chrome/${name}.svg`;

// A button at the right of a row, with the svg `icon` at `size` px, that runs
// `start(cx)` on a click and leaves the row folded or not. `on` marks it
// while what it opens is open. `tip` is both its tooltip and what a screen
// reader announces. A `spin` one spins in place of its icon and still works.
function rowButton(id, { icon, tip, start, on = false, spin = false, size = 12 }, t) {
  return Button.new(id).size(20).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer()
    .text_color(on ? t.foreground : spin ? t.muted : t.dim)
    .hover((st) => st.bg(t.hover).text_color(t.foreground))
    .focus((st) => st.bg(t.hover).text_color(t.foreground))
    .when(on, (el) => el.bg(t.hover))
    .tooltip(tip).accessibility_label(tip)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => { cx.stop_propagation(); start(cx); })
    .child(spin ? svg(chromeIcon("spinner")).size(12).spin(900) : svg(icon).size(size));
}

// A row's chevron, a button that folds or unfolds it with `fold(cx)`. Its
// 19 px target takes 4 px of the row's padding and gap on each side of the
// 11 px icon, so the label stays where it was.
const foldButton = (id, folded, fold, t) => {
  const tip = folded ? "Unfold" : "Fold";
  return div().id(`fold-${id}`).w(19).h(20).mx(-4).flex_none().flex().items_center().justify_center().rounded(4).cursor_pointer()
    .text_color(t.dim).hover((st) => st.text_color(t.foreground))
    .role("button").tooltip(tip).accessibility_label(tip)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => { cx.stop_propagation(); fold(cx); })
    .child(svg(chromeIcon(`chevron-${folded ? "right" : "down"}`)).size(11));
};

// Copies `text` and says so, by `what` it is, such as "path".
function copy(cx, what, text) {
  cx.write_to_clipboard(text);
  notify(copiedToast(what, text));
}

// A checkout row's changes dot, muted like its count chip, while its tracked files have changes.
const changesDot = (id, t) =>
  div().id(`changes-${id}`).flex_none().px(2).text_size(10).text_color(t.muted)
    .tooltip("Uncommitted changes to tracked files").child("●");

// A checkout row's count chip, muted like the other row chips. Not clickable.
const countChip = (id, git, parts, t) =>
  h_flex().id(`git-${id}`).h(20).flex_none().px(4).gap(4).items_center().rounded(6).text_size(11)
    .tooltip(countTip(git))
    .text_color(t.muted).children(parts.map((part) => div().child(part)));

// In place of the chip, a failure or a pull that stopped: `tip` says which,
// and a click opens the git output.
const alertButton = (id, tip, open, t) =>
  Button.new(id).size(20).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer()
    .text_color(t.blocked).hover((st) => st.bg(t.hover)).focus((st) => st.bg(t.hover))
    .tooltip(tip).accessibility_label(tip)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => { cx.stop_propagation(); open(); })
    .child(svg("mods/repo-spaces/triangle-alert.svg").size(12));

// A separator line between a menu's groups.
const menuLine = (t) => div().mx(7).my(4).h(1).bg(t.border);

// A dim one-line row under a place's live sessions, about its saved sessions.
const savedNote = (id, text, depth, t) =>
  div().id(id).h(ROW_HEIGHT).flex_none().pl(pad(depth)).pr(8).flex().items_center().text_size(12).text_color(t.dim)
    .child(div().flex_1().min_w(0).truncate().child(text));

// What a folded row shows of its sessions: the most urgent state, sub-agents
// included, and the count.
function summary({ status, count }, t) {
  return [
    div().flex_none().text_color(tone(t, status)).child(icon(status)),
    div().flex_none().text_size(11.5).text_color(t.dim).child(String(count)),
  ];
}

// A session's herd: how many of its sub-agents, at all depths, are in each
// state, most urgent first.
const herd = (kids, t) => counts(kids)
  .map(([s, n]) => div().flex_none().text_size(11).text_color(tone(t, s)).child(`${icon(s)}${n}`));

// What a screen reader announces for a herd's chip, such as
// "Hide 3 sub-agents: 1 blocked, 2 working".
function herdLabel(kids, open) {
  const states = counts(kids).map(([s, n]) => `${n} ${s}`).join(", ");
  const noun = kids.length === 1 ? "sub-agent" : "sub-agents";
  return `${open ? "Hide" : "Show"} ${kids.length} ${noun}${states ? `: ${states}` : ""}`;
}

// A sub-agent's tree lines, as the shipped agents mod draws them: one cell per
// level, a "│" as a left border, and a "├" or "└" as a left and bottom border with
// a round corner. A cell starts 4 px above its row and ends at the row's middle.
// With the row's 6 px gap, each level is 18 px wide, the same as a level's indent.
const treeLines = (lines, t) => lines.map((l, i) =>
  div().self_start().mt(-4).w(9).h(4 + ROW_HEIGHT / 2).flex_none()
    .when(i < lines.length - 1, (el) => el.mr(3))
    .when(Boolean(l), (el) => el.border_l(1.5).border_color(t.input))
    .when(l === "└" || l === "├", (el) => el.border_b(1.5).rounded_bl(6)));

// Shows a session or sub-agent row (a session row has `kids`). pane.focus also
// shows the pane's space and tab; a session with no pane shows its space, and a
// sub-agent with none shows over the tab, as in the shipped agents mod.
function show(x) {
  if (x.pane) return run("pane.focus", { pane: x.pane });
  return x.kids ? run("space.select", { id: x.space }) : run("terminal.peek", { terminal: x.terminal });
}

// After a batch of moves, the next one waits this long for the app to settle.
const SETTLE = 1000;
const TRIES = 3;

// A set of keys that localStorage keeps as a JSON array under `name`.
function stored(name) {
  try { return new Set(JSON.parse(localStorage.getItem(name) ?? "[]")); } catch { return new Set(); }
}

// Other windows share storage. Change only the key the user clicked.
function toggleStored(name, key, wasSet) {
  const current = stored(name);
  if (wasSet) current.delete(key);
  else current.add(key);
  localStorage.setItem(name, JSON.stringify([...current]));
  return current;
}

const sidebar = (sp, pins) => build(sp, panes(), terminals(), home(), stored("repos.order"), pins);

export default class RepoSpaces extends View {
  init(_props, cx) {
    this.folded = stored("repos.folded");
    this.eyes = stored("repos.saved"); // the keys of the places that show their saved sessions
    this.herds = stored("repos.herds"); // the ids of the sessions with collapsed sub-agents
    this.keepShut = null; // the reveal target on which the user shut its collapsed session again, until the reveal moves on
    this.saved = new Map(); // each place key with Saved sessions on to its last load: savedDue's state, with `list` and `error`
    this.staleAt = Infinity; // when a shown list of saved sessions is due again
    // The git reads and operations of the local places; an operation's end
    // loads the open menu's Stash and Pop state again.
    this.engine = new GitEngine(sidebar, (path, cx) => { if (this.menu?.path === path) this.loadFacts(path, cx); }, (props) => this.openStart(props), (spec) => this.showOverlay(spec));
    this.menu = null; // the open menu: { id } of its row, with `path`, the checkout whose facts it shows, or null
    this.menuRow = null; // the row that gets the keyboard back when its menu closes
    this.menuAt = 0; // the open menu's highlighted item
    this.facts = null; // the open menu's checkout's factsOf, null while they load
    this.hovered = null; // the id of the row under the pointer
    this.holding = null; // the left press that holdable times: { at: its window position, task }, null with none
    this.held = null; // the id of the row whose hold ran, whose next click does nothing
    this.focus = new RowFocus(cx.focus_handle()); // the rows' keyboard focus, with their menu's
    this.agents = [];
    this.scroll = ScrollHandle.new();
    this.asked = null; // the last batch of moves: { key, at, tries }
    this.jump = null; // the last jump to a waiting row, as nextWaiting gives it
    this.tracked = null; // the live Claude sessions by terminal, as trackSessions gives them, null before the first render
    this.resolving = false; // whether a lookup of their session IDs runs
    this.closed = []; // the recently closed sessions not marked as resumed, as keptClosed gives them at the last render
    this.missing = new Set(); // the folders of the open menu's closed sessions that are gone
    if (checking()) return;
    this.preloadProfiles(cx);
    cx.timer.every(IDS_EVERY, (cx) => this.resolveIds(cx, true));
    // A batch that lost a sync race is tried again once the app settles.
    cx.timer.every(SETTLE, (cx) => { if (this.asked && this.asked.tries < TRIES && Date.now() - this.asked.at >= SETTLE) cx.notify(); });
    // A render loads the shown lists of saved sessions and the git reads that are due.
    cx.timer.every(SETTLE, (cx) => { if (Date.now() >= Math.min(this.staleAt, this.engine.staleAt)) cx.notify(); });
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
        if (command === "reopen-closed") this.reopenLast(cx);
        if (command === "show-panels") {
          const enabled = shared("workspace.panels") ?? [];
          setShared("workspace.panels", [...new Set([...enabled, "files", "changes"])]);
        }
        if (command === "focus") this.focusCommand();
        if (command.startsWith("git-") || command.endsWith("-confirmed")) this.engine.gitCommand(command, cx);
        if (command.startsWith("worktree-")) this.engine.worktreeCommand(command, cx);
        cx.notify();
      }
    });
  }

  // Check on first render and after a popup write. A hover also picks up
  // shell changes, at most once per 30 seconds, even after a failed scan.
  refreshPins(cx, hover = false) {
    if (checking() || this.loadingPins) return;
    const stamp = shared("repo-start.pinsChanged");
    if (this.pinsAt && this.pinStamp === stamp && (!hover || Date.now() - this.pinsAt < 30_000)) return;
    this.loadingPins = true;
    cx.spawn(async (cx) => {
      const read = () => exec("zsh", ["-f", `${home()}/.local/bin/cs-data.zsh`, "pins"]).catch(() => null);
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

  fold(key, cx) {
    this.folded = toggleStored("repos.folded", key, this.folded.has(key));
    cx.notify();
  }

  // Folds the row `key`, or unfolds it when `folded` is false, unless it already is.
  setFolded(key, folded, cx) {
    if (this.folded.has(key) !== folded) this.fold(key, cx);
  }

  // The chip of the session `e`: an `open` one collapses, also while it only
  // shows to reveal `target`, which then stays hidden. Other windows share
  // storage, so start from what it holds now. A machine whose layout is not
  // ready can hold live sessions that build does not see, so keep their ids.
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
  toggleSaved(key, cx) {
    this.eyes = toggleStored("repos.saved", key, this.eyes.has(key));
    this.saved.delete(key);
    cx.notify();
  }

  // The tool's entry among the agents the app knows, as in repo-start: claude
  // and codex by key, agy by the command that starts it.
  agent(tool) {
    return this.agents.find((a) => a.key === tool || a.run?.[0] === tool);
  }

  // Starts a load of the saved sessions of the place `x` when savedDue says so,
  // never in `herdr-app check`; a later load of the place wins over this one.
  loadSaved(x, cx) {
    const live = liveSessionKey(x.entries);
    const last = this.saved.get(x.key) ?? null;
    if (!checking() && savedDue(last, live, Date.now())) {
      const state = { list: last?.list ?? null, error: last?.error ?? null, at: last?.at ?? 0, live, loading: true };
      this.saved.set(x.key, state);
      cx.spawn(async (cx) => {
        let list = null, error = null;
        try { list = await savedOf(x.path); } catch (e) { error = String(e?.message ?? e); }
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
  followClosed(items, cx) {
    if (checking() || machines().some((m) => m.name == null && m.layout !== "ready")) return;
    const since = new Map(agents().map((a) => [a.address, a.since]));
    const { tracked, gone } = trackSessions(this.tracked, liveSessions(items, since));
    this.tracked = tracked;
    for (const snap of gone) if (snap.id || snap.tool !== "claude") this.confirmClosed(snap, cx);
    if ([...tracked.values()].some((s) => !s.tried)) this.resolveIds(cx);
  }

  // Looks up the session ID of each tracked session not yet looked up since
  // its last change, or of every one when `all`, then drops the closed
  // records of the sessions that are live again. A session whose state
  // changed during the lookup is looked up again.
  resolveIds(cx, all = false) {
    if (this.resolving || !this.tracked?.size) return;
    const asked = [...this.tracked.values()].filter((s) => all || !s.tried).map((s) => ({ terminal: s.terminal, activeAt: s.activeAt }));
    if (!asked.length) return;
    this.resolving = true;
    cx.spawn(async (cx) => {
      const idAt = Date.now();
      let out = "";
      // A lookup that cannot run finds no ID, so these sessions are not kept when they close.
      try { out = (await exec("zsh", ["-c", SESSION_IDS, "zsh", ...asked.map((a) => a.terminal)])).stdout; } catch { out = ""; }
      this.resolving = false;
      const ids = sessionIds(out);
      for (const { terminal, activeAt } of asked) {
        const s = this.tracked.get(terminal);
        if (s) Object.assign(s, { id: null, home: null, folder: null }, ids.get(terminal) ?? {}, { idAt, tried: s.tried || s.activeAt === activeAt });
      }
      const live = new Set([...this.tracked.values()].map((s) => s.id).filter(Boolean));
      const list = keptClosed(closedStore(), Date.now());
      const kept = dropLive(list, live);
      if (kept.length !== list.length) saveClosed(kept);
      if ([...this.tracked.values()].some((s) => !s.tried)) this.resolveIds(cx);
      cx.notify();
    });
  }

  // Keeps the closed session `snap` once workbench lists it as a saved
  // session of its folder (see closedRow), which for a Claude is once it
  // ended, unless it is live again here by then. One never listed, such as
  // one with no prompt, or never told apart from another, is not kept; nor
  // one without an ID while another terminal runs its tool there.
  confirmClosed(snap, cx) {
    cx.spawn(async (cx) => {
      for (const wait of CLOSE_LOOKS) {
        await cx.sleep(wait);
        const live = [...this.tracked.values()];
        if (snap.id && live.some((s) => s.id === snap.id)) return;
        const known = new Set([...keptClosed(closedStore(), Date.now()), ...live].map((s) => s.id).filter(Boolean));
        let row = null;
        try { row = closedRow(await sessionsOf(snap.folder ?? snap.cwd), snap, known, [...live, ...toolTerminals(terminals(), this.tracked)], Date.now()); } catch { continue; }
        if (!row) continue;
        const now = Date.now();
        saveClosed(addClosed(closedStore(), closedRecord(row, snap, now), now));
        return cx.notify();
      }
    });
  }

  // Finds which of `folders`, those of the closed sessions in a menu, are
  // gone. A check that cannot run leaves them on: their resume says what failed.
  checkFolders(folders, cx) {
    this.missing = new Set();
    cx.spawn(async (cx) => {
      try { this.missing = await missingOf(folders); } catch { return; }
      cx.notify();
    });
  }

  // Resumes the closed session `r` as a click on a saved session does. Its
  // record stays, marked and offered by no copy, until the session is live
  // again or closes again.
  reopen(r, cx) {
    markReopened(r.id, this.engine.copyId, Date.now());
    resumeSaved(r.folder, r);
    cx.notify();
  }

  // The palette's "Agents: Reopen last closed session": resumes the newest
  // closed session, unless its folder is gone. It marks the record before
  // the folder check, so that a second run skips it, and drops the mark when
  // the folder is gone or the check fails.
  reopenLast(cx) {
    const now = Date.now(), by = this.engine.copyId;
    let claim = null;
    try { claim = JSON.parse(localStorage.getItem(REOPEN_KEY) ?? "null"); } catch {}
    if (claim && claim.by !== by && now - claim.at < REOPEN_CLAIM) return;
    localStorage.setItem(REOPEN_KEY, JSON.stringify({ by, at: now }));
    const r = keptClosed(closedStore(), now).find((x) => !reopening(x, now));
    if (!r) return notify({ title: "No recently closed session", body: "Claude, Codex and agy sessions you closed in the last 7 days show here.", level: "info" });
    markReopened(r.id, this.engine.copyId, now);
    cx.spawn(async (cx) => {
      let gone = true;
      try {
        gone = (await missingOf([r.folder])).size > 0;
      } catch (e) {
        return notify({ title: `Couldn't reopen “${r.title}”`, body: String(e?.message ?? e), level: "error" });
      } finally {
        if (gone) markReopened(r.id, null, null);
      }
      if (gone) return notify(withWarningIcon({ title: `Can't reopen “${r.title}”: folder removed`, body: r.folder, level: "warning" }));
      this.reopen(r, cx);
    });
  }

  // Loads what Stash and Pop need for the open menu of `path`. Until it loads,
  // and after a read that failed, both stay off as "checking"; the palette's
  // Stash and Pop read again and say what failed.
  loadFacts(path, cx) {
    this.facts = null;
    const read = factsOf(path).catch(() => null);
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
  openMenu(id, cx, factsPath = null, folders = []) {
    this.focus.menuOpening();
    this.menu = { id, path: factsPath };
    this.menuRow = id;
    this.menuAt = 0;
    this.facts = null;
    if (factsPath) this.loadFacts(factsPath, cx);
    if (folders.length) this.checkFolders(folders, cx);
    cx.notify();
  }

  // Closes the open menu; `refocus` gives the keyboard back (see menuClosed).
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
  showOverlay(spec) {
    this.focus.overlayOpening();
    openOverlay(spec);
  }

  // Runs `command` on the space `id`, which opens Herdr's own prompt: the
  // "focus" after it closes follows the rule of showOverlay.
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
  isFocused(id) {
    return Boolean(this.focus.handles.get(id)?.is_focused());
  }

  // The row under the pointer: `on` when the pointer enters the row `id`.
  hover(id, on, cx) {
    const next = on ? id : this.hovered === id ? null : this.hovered;
    if (next === this.hovered) return;
    this.hovered = next;
    cx.notify();
  }

  // The menu of the checkout or folder `x` with `git` (null for no repo):
  // [id, label, icon, action] each, null for a separator.
  menuItems(x, git) {
    return checkoutItems(git, git ? this.engine.actionsOf(x.path, git, this.facts) : null, this.eyes.has(x.key));
  }

  // Runs the git item `id` of the checkout `path`, after closing the menu.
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
  choosePlace(id, x, starts, cx) {
    if (id === "new" || id === "terminal") return starts[id].start(cx);
    if (id === "saved") return this.toggleSaved(x.key, cx);
    if (id === "copy-path") return this.copyPath(x, cx);
    if (id === "copy-name") return this.copyName(x, cx);
    this.chooseItem(id, x.path, cx);
  }

  // Copies the path of the checkout or folder `x`, as a held press on its
  // row does: a checkout's worktree root, a folder outside git its own.
  copyPath(x, cx) {
    if (!this.engine.git.get(x.path)) return copy(cx, "path", x.path);
    return cx.spawn((cx) => this.engine.copyWorktree(x.path, false, cx));
  }

  // Copies the name of the checkout or folder `x`: a checkout's worktree
  // folder, a folder outside git its own.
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
  rowMenu(id, menu, t) {
    const rows = menuRows(menu.items());
    const caption = menu.caption?.() ?? null;
    const live = rows.filter((row) => row?.action);
    this.menuAt = Math.min(this.menuAt, live.length - 1);
    const pick = ({ key, action }, cx) => {
      if (!action.enabled) return;
      this.closeMenu(cx);
      menu.choose(key, cx);
    };
    return v_flex().id(`menu-${id}`).track_focus(this.focus.menuFocus).w(MENU_WIDTH).p(5).rounded(8).bg(t.popover).border_1().border_color(t.border).text_size(12.8)
      .role("menu").accessibility_label(menu.label)
      .on_mouse_down_out((_e, cx) => this.closeMenu(cx, false))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_key_down((e, cx) => {
        if (e.key === "down") this.menuAt = (this.menuAt + 1) % live.length;
        else if (e.key === "up") this.menuAt = (this.menuAt + live.length - 1) % live.length;
        else if (e.key === "enter") pick(live[this.menuAt], cx);
        else if (e.key === "escape") this.closeMenu(cx);
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .when(Boolean(caption), (el) => el.child(div().h(26).px(8).flex().items_center().text_size(11.5).text_color(t.dim).child(div().truncate().child(caption))))
      .children(rows.map((row) => {
        if (!row) return menuLine(t);
        if (row.header) return div().h(24).px(8).flex().items_center().text_size(11.5).text_color(t.dim).child(div().truncate().child(row.header));
        const { key, label, icon, action, said, stop } = row;
        return h_flex().id(`menu-${key}-${id}`).h(31).px(8).gap(9).rounded(7).items_center()
          .role("menu_item").accessibility_label(said)
          .text_color(action.enabled ? t.foreground : t.dim)
          .when(stop === this.menuAt, (el) => el.bg(t.selected).aria_active_descendant())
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
  trailing(id, lanes, actions, menu, t) {
    const buttons = lanes.actions.filter((name) => actions[name]).map((name) => rowButton(`${name}-${id}`, actions[name], t));
    const items = [...buttons, ...(lanes.more && menu ? [this.more(id, menu, t)] : [])];
    return items.length ? [h_flex().flex_none().gap(2).items_center().children(items)] : [];
  }

  // The saved sessions of the place `x` with Saved sessions on, after its live ones at
  // their `depth`, else a line that says they load, failed or are none.
  savedRows(x, depth, cx, t) {
    const state = this.loadSaved(x, cx);
    const id = `saved-${x.key}`;
    if (state?.error) return [savedNote(id, state.error, depth, t)];
    if (!state?.list) return [savedNote(id, "Loading saved sessions…", depth, t)];
    if (!state.list.length) return [savedNote(id, "No saved sessions", depth, t)];
    return state.list.map((s) => this.savedRow(`${id}-${s.profile}-${s.target}`, s, x, depth, t, state));
  }

  // A saved session: an empty state cell, its tool's logo, its title and its
  // owner and age, all dim. A click resumes it; its menu also continues a
  // Claude one in another Claude profile and copies its ID.
  savedRow(id, s, place, depth, t, state) {
    const { path } = place;
    const owner = ownerHint(s.profile, s.tool);
    const tip = `Resume “${s.title}”${owner ? ` in ${owner}` : ""}`;
    const resume = (cx) => {
      resumeSaved(path, s);
      // Hide only this result. A refresh or turning Saved sessions on again allows a retry.
      if (state.list) state.list = state.list.filter((row) => row !== s);
      cx.notify();
    };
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
  foldRow(row, { kind, tip, depth, inline, label = row.label, status = {}, actions = {}, menu = null, start = null, hold = null, a11y = null }, t) {
    const id = row.id;
    const folded = !start && this.folded.has(row.key);
    const selected = row.selected;
    const parts = folded ? { ...status, summary: summary(row, t) } : status;
    const lanes = rowLanes(kind, { inline, hovered: this.hovered === id, menuOpen: this.menu?.id === id, parts: Object.keys(parts) });
    const fold = (cx) => this.fold(row.key, cx);
    const activate = start ?? fold;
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
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(row.branch && row.branch !== label ? row.branch : ""))
      .children(lanes.status.flatMap((part) => parts[part]))
      .children(this.trailing(id, lanes, actions, menu, t));
    const setFolded = start ? null : (folded, cx) => this.setFolded(row.key, folded, cx);
    return this.focus.focusable(this.holdable(element, id, hold), id, { activate, menu: openMenu, fold: setFolded }, t);
  }

  // A repo row, or a pinned repo's without sessions. Its inline actions open
  // the popup at a new worktree's branch name and at the repo's checkouts,
  // which an idle pin's click opens too; repo groups are local only.
  repoRow(g, inline, t) {
    const newSession = () => this.openStart({ repo: g.key, path: g.path });
    const actions = {
      worktree: { icon: "mods/repo-spaces/git-branch-plus.svg", tip: "New worktree…", start: () => this.openStart({ repo: g.key, path: g.path, step: "branch" }) },
      new: { icon: chromeIcon("plus"), tip: "New session in a checkout…", start: newSession },
    };
    const pinned = Boolean(this.pins?.some((p) => p.key === g.key));
    const closed = closedIn(this.closed, { repo: g.key });
    const menu = {
      tip: `Actions for ${g.label}`, label: g.label,
      items: () => withClosed(withActions(repoMenu({ pinned })), closedItems(closed, { now: Date.now(), missing: this.missing, repo: true })),
      choose: (id, cx) => this.chooseClosed(id, closed, cx) || this.chooseRepo(id, g, actions, pinned, cx),
      folders: closed.map((r) => r.folder),
    };
    const idle = !g.places.length;
    return this.foldRow(g, {
      kind: idle ? "pinned" : "repo", tip: idle ? `Choose a checkout of ${g.key}` : g.key, depth: 0, inline, actions, menu,
      start: idle ? newSession : null,
    }, t);
  }

  // Resumes the closed session of the menu item `id` among `closed`, if it
  // is one; returns whether it was.
  chooseClosed(id, closed, cx) {
    const r = closed.find((x) => `closed:${x.id}` === id);
    if (r) this.reopen(r, cx);
    return Boolean(r);
  }

  // Runs the item `id` of the menu of the repo group `g`, whose inline
  // actions are `actions` and which is `pinned` or not.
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
  togglePin(key, pinned, cx) {
    const action = pinned ? "unpin" : "pin";
    cx.spawn(async (cx) => {
      try {
        const r = await exec("zsh", ["-f", `${home()}/.local/bin/cs-data.zsh`, action, key]);
        if (r.code !== 0) throw new Error(r.stderr.trim() || `workbench exited with ${r.code}`);
        setShared("repo-start.pinsChanged", Date.now());
        this.refreshPins(cx);
      } catch (e) {
        notify({ title: `Couldn't ${action} ${key}`, body: String(e?.message ?? e), level: "error" });
      }
    });
  }

  // A checkout, folder or remote row under `repo`, the key of its repo group
  // if any. A local one in a git repo has its count chip as its status, or
  // in its place an alert: a stopped pull, the checkout's last failure or its
  // repo's last fetch error, which opens the git output. Its "…" spins while
  // a git action runs there, and its menu's caption names its branch. A
  // steady press on a local one copies its path.
  placeRow(x, depth, repo, inline, t) {
    const local = Boolean(x.path && !x.machine);
    const git = local ? this.engine.git.get(x.path) : null;
    const kind = placeKind(x, git);
    const label = local && x.branch?.replaceAll("/", "-") === x.label ? x.branch : x.label;
    const actions = this.placeActions(x, repo);
    const acts = git ? this.engine.actionsOf(x.path, git, null) : null;
    let menu = null;
    if (kind === "remote") {
      menu = {
        tip: `Actions for ${label}`, label,
        items: () => withActions(remoteMenu({ machine: x.machine })),
        choose: (id, cx) => (id === "copy-path" ? copy(cx, "path", x.path) : actions[id].start(cx)),
      };
    } else if (kind !== "space") {
      const closed = closedIn(this.closed, { path: x.path });
      menu = {
        tip: `Actions for ${label}`, label,
        caption: git ? () => menuHeader(git, this.engine.fetchedAgo(git.common)) : null,
        items: () => withClosed(this.menuItems(x, git ?? null), closedItems(closed, { now: Date.now(), missing: this.missing })),
        choose: (id, cx) => this.chooseClosed(id, closed, cx) || this.choosePlace(id, x, actions, cx),
        folders: closed.map((r) => r.folder),
        facts: factsPath(x, git),
        spin: Boolean(acts) && (["pull", "push", "fetch", "sync"].some((op) => acts[op].busy) || this.engine.busy.has(git.gitDir)),
      };
    }
    return this.foldRow(x, {
      kind, tip: placeTip(x, local), depth, inline, label, actions, menu,
      hold: local ? (cx) => this.copyPath(x, cx) : null,
      status: git ? this.gitStatus(x, git, acts, t) : {},
      a11y: local ? placeLabel(x.label, x.branch, git ?? null) : null,
    }, t);
  }

  // The status parts of the local checkout `row` with `git` and `acts`, its
  // gitActions, by name (see checkoutParts): the alert, else the counts, and
  // the changes dot.
  gitStatus(row, git, acts, t) {
    const alertTip = this.alertTip(row.path, git, acts);
    const showOutput = () => this.engine.openGitFor("output", row.path);
    const draw = {
      alert: () => alertButton(`git-alert-${row.id}`, `${alertTip}. Click for git output.`, showOutput, t),
      counts: () => countChip(row.id, git, countParts(git), t),
      changes: () => changesDot(row.id, t),
    };
    return Object.fromEntries(checkoutParts(git, Boolean(alertTip)).map((part) => [part, draw[part]()]));
  }

  // What the alert of the checkout `path` with `git` and `acts` says, or
  // null for none: a stopped pull, its last failure or its repo's last fetch error.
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
  sessionRow(e, place, depth, open, target, t) {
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
  kidRow(k, depth, peeked, t) {
    const id = `sub-${k.terminal}`;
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

  // The waiting line: how many sessions and sub-agents are blocked or done, by
  // state; a click shows the next one. The rail shows the most urgent state and
  // the total. None while nothing waits.
  waitingLine(n, collapsed, t) {
    if (n.length === 0) return [];
    const tip = `Go to next waiting (${n.map(([s, c]) => `${c} ${s}`).join(", ")})`;
    const line = h_flex().id("waiting").h(24).flex_none().items_center().rounded(6).cursor_pointer().text_size(12)
      .tooltip(tip)
      .hover((st) => st.bg(t.hover))
      .on_click(() => this.showNextWaiting());
    if (collapsed) {
      const total = n.reduce((sum, [, c]) => sum + c, 0);
      return [h_flex().flex_none().justify_center().child(line.w(32).justify_center().text_color(tone(t, n[0][0])).child(`${icon(n[0][0])}${total}`))];
    }
    return [line.mx(8).px(8).gap(6)
      .children(n.map(([s, c]) => div().flex_none().text_color(tone(t, s)).child(`${icon(s)} ${c}`)))
      .child(div().text_color(t.dim).child("waiting"))];
  }

  // What a checkout, folder or remote row starts, by name, for its inline
  // actions and its menu: "new" and "terminal". The popup comes from this
  // computer, so a remote row's "new" runs workbench on its machine; `repo` is
  // the key of the place's repo group, if any.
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
  windowMouseMove(e, cx) {
    const at = this.holding?.at;
    if (at && Math.hypot(e.position.x - at.x, e.position.y - at.y) > HOLD_SLOP) this.cancelHold();
    if (e.pressed_button !== "left") this.cancelDrag(cx);
  }

  // A left release anywhere in the window.
  windowMouseUp({ local_position: p, bounds: b }, cx) {
    this.cancelHold();
    // A press on a row's "…" or menu, which keep it from the row, also ends keyboard focus.
    this.focus.pointerUsed(cx);
    if (!p || !b || p.x < 0 || p.y < 0 || p.x >= b.width || p.y >= b.height) this.cancelDrag(cx);
  }

  cancelDrag(cx) {
    if (!this.pressed) return;
    this.pressed = this.over = null;
    cx.notify();
  }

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
  rows(items, siblings, target, inline, cx, t) {
    const out = [];
    let activeAt = -1;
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

  // The rail: one number per space in list order, with its state.
  compact(order, byId, t) {
    return order.map((id, n) => {
      const s = byId.get(id);
      return h_flex().flex_none().justify_center().child(h_flex()
        .id(`space-${s.id}`).relative().w(32).h(26).rounded(6).justify_center().items_center()
        .tooltip(s.name)
        .when(s.active, (el) => el.bg(t.selected))
        .when(!s.active, (el) => el.hover((st) => st.bg(t.hover)))
        .on_click(() => run("space.select", { id: s.id }))
        .child(div().text_color(s.active ? t.foreground : t.muted).child(String(n + 1)))
        .child(div().absolute().right(5).text_color(tone(t, s.status)).child(s.status === "blocked" || s.status === "done" ? "●" : "·")));
    });
  }

  render(cx) {
    const t = theme();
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
    this.followClosed(items, cx);
    const now = Date.now();
    this.closed = keptClosed(closedStore(), now).filter((r) => !reopening(r, now));
    this.staleAt = Infinity;
    this.engine.refreshDue(collapsed ? [] : open, cx);
    this.engine.followConfigChange(cx);
    if (collapsed && this.menu) {
      this.menu = null;
      this.focus.menuClosed(this.menuRow, false);
    }
    const target = revealTarget(shown, this.jump);
    this.keepShut = keepShutAfter(this.keepShut, target);
    const { out, activeAt } = collapsed ? { out: this.compact(order, byId, t), activeAt: -1 } : this.rows(items, siblings, target, inline, cx, t);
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
      .children(this.waitingLine(waiting, collapsed, t))
      .child(v_flex().flex_1().min_h(0).px(collapsed ? 0 : 8).pb(14).overflow_y_scrollbar().mode("always").track_scroll(this.scroll)
        .children(out));
  }
}

// Agent sessions by repo and checkout, for checkouts in
// ~/.local/src/<owner>/<repo>/<folder>: each repo is a row, each checkout a row
// under it with its branch, each agent session a row under its checkout with its
// state, its tool's logo and its session title (the terminal title the agent
// sets), and each sub-agent that the session started in hc, such as a herd
// worker, a row under the session with the shipped agents mod's tree lines, its
// state and logo; a session with sub-agents shows at its right a chip with how
// many of them, at all depths, are in each state, such as `✓1 ◐2`, and a
// chevron. A click on the chip hides or shows them; all show at first, and
// localStorage keeps the hidden ones. Hidden sub-agents show again while one of
// them is the shown one or the one the last waiting jump peeked at, until a
// click on the chip hides them. A line under the header counts the blocked and done
// sessions and sub-agents, such as `× 1 ✓ 3 waiting`; a click on it, or the mod
// command `repo-spaces.next-waiting` (bind it in keys.json), shows the next
// blocked one after the shown one, else the next done one. A session goes by its
// own live folder, not by its space. Sessions elsewhere go under a top-level row
// for their root folder and branch; a remote space keeps a row of its own. A space
// with no agent shows its first terminal, so a click still reaches it. Click a
// repo, checkout or folder row to fold it: folded, it shows its most urgent state
// and its session count. A pin without sessions opens the checkout picker
// instead. Click a session or sub-agent to show it; right-click a
// session for its space's menu. A local checkout or folder row has three
// buttons: its "+" opens the repo-start popup at that folder's profiles, its
// terminal button a shell there, and its eye shows or hides that folder's saved
// sessions from `workbench --list sessions`, the 10 newest, under its live sessions
// at their level, with their logo, title and age. A click on a saved session
// resumes it with `workbench --here --session`, and a right-click on a Claude one opens
// the popup to continue it in another Claude profile. Each of these opens in a
// new space of its own: the tab bar then shows only that session. Before its
// buttons, a local checkout or folder in a git repo shows a chip with the
// commits its branch has to pull and to push, such as
// `↓3 ↑1`, read from local refs as of the last fetch, never from the network,
// and read again when its repo's git folder changes; the row's screen reader
// label carries the same summary. Its Fetch button runs one
// `git fetch --all` for the whole repo, spins on each of its checkouts, logs
// the run in ~/.local/state/herdr-app/repo-git.log for the repo-git dialog and
// shows a failure in place of the chip. A repo with herdr.autofetch set in its
// git config also fetches on its own every herdr.autofetchMinutes while the
// window shows. Pull sits beside Fetch, and "…" (from 300 px; below, while
// its menu is open), or a right-click on the row, opens the git menu: Pull, Push, Fetch, Sync, Stash, Pop, Abort after a pull
// that stopped, and the repo-git dialog's output and settings; the palette's
// "Git: …" entries act on the shown session's checkout. Each runs one git
// command, says why when it is off, toasts what pull, push and sync moved and
// any failure, and shows a failure or a stopped pull in place of the chip.
// Pull, Sync, Stash and Pop ask first while a session or sub-agent works or
// waits in that checkout. A remote row's "+" opens `workbench --here` on its
// machine. A repo row's "+" opens the popup at the repo's checkouts, its
// branch button at a new worktree's branch name, and the header's "+" at the
// repos, with a row for an empty space. Left of the header's "+", outside the
// rail, the Accounts button opens the accounts dialog, as does the palette's
// "Accounts and usage" (repo-spaces.accounts). The app's own space order
// follows this list, so space.next and space.prev go the same way. Based on the
// shipped `spaces` and `agents` mods; the data is in model.js, and the git
// reads, fetches, operations, locks, log and toasts are in git.js, which this
// file draws and calls.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, Button, Popup, ScrollHandle } from "gpui-base";
import { spaces, machines, panes, terminals, run, exec, openOverlay, theme, layout, home, checking, nextCommand, keys, window, shared, setShared, knownAgents } from "herdr";
import { build, reorder, moves, counts, nextWaiting, paletteHint, freshProfiles, pinnedRepos, sessionLabel, savedSessions, liveSessionKey, savedDue, savedDeadline, resumeArgs, ownerHint, revealTarget, hasKid, herdOpen, toggleHerds, countParts, countTip, placeLabel, menuHeader, keepShutAfter, sidebarLayout } from "./model.js";
import { GitEngine, factsOf, capital, AUTOFETCH_TICK } from "./git.js";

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

// The same symbols as the herdr TUI: they differ by shape, not only by color.
const ICON = { blocked: "×", working: "◐", done: "✓", idle: "○" };
const icon = (s) => ICON[s] ?? "·";
const tone = (t, s) => t[s] ?? t.unknown;
const chevron = (folded, t) => svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none().text_color(t.dim);
// A level's indent is a chevron and its gap, so a row's label starts under its parent's.
const pad = (depth) => 8 + 18 * depth;

// The tool's logo from the app's program table, as in the shipped agents mod: a
// one-color glyph or a picture. With none, a blank of its width keeps titles in line.
function logo(program, t) {
  if (!program?.icon) return div().w(13).flex_none();
  return program.tint ? svg(program.icon).size(13).flex_none().text_color(t.muted) : image(program.icon).w(13).h(13).flex_none();
}

// The saved sessions of `path`, from workbench --list sessions.
// cd keeps the logical path in $PWD, which workbench matches the
// sessions against: exec's cwd would give the physical one.
async function savedOf(path) {
  const r = await exec("zsh", ["-c", 'cd -- "$1" && "$HOME/.local/bin/workbench" --list sessions', "zsh", path]);
  if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || `workbench exited with ${r.code}`);
  return savedSessions(r.stdout);
}

// Each of these opens in a new space, so the tab bar shows only the new
// session; the session shows under the row that its folder gives, whatever its
// space. A remote row's "+": `workbench --here` in `path` on `machine`, which asks for
// the profile or tool to start there, or a saved session of that folder to resume.
const startHere = (path, machine) => run("space.new", { folder: path, machine, argv: ["workbench", "--here"] });
// A local row's terminal button: a shell in `path`.
const terminalIn = (path) => run("space.new", { folder: path, machine: "" });

// The repo-start popup, with `props` as its header comment gives them: { open }
// at the repos; { open, repo, path, step? } at the checkouts of `repo`
// (owner/repo), which git lists from `path`, any checkout of it, or at a new
// worktree's branch name with `step` "branch"; { repo?, folder, label, profileTsv, agents }
// at the profiles of `folder`; and { step: "continue", folder, session } at the
// Claude profiles to continue a saved session in. `open` is the folders with
// sessions, which it marks.
const openStart = (props) => openOverlay({ mod: "repo-start", kind: "popup", width: 420, height: 440, props });

const chromeIcon = (name) => `mods/workspace-chrome/${name}.svg`;

// A button at the right of a row, with the svg `icon`, that runs `start(cx)` on
// a click and leaves the row folded or not. `on` marks a toggle that is on.
// `tip` is both its tooltip and what a screen reader announces. A `busy` one
// spins in place of its icon and a `disabled` one is dim; neither does
// anything. `focus` is a FocusHandle that it tracks. A `spin` one spins in
// place of its icon and still works.
function rowButton(id, { icon, tip, start, on = false, busy = false, disabled = false, focus = null, spin = false }, t) {
  const off = busy || disabled;
  return Button.new(id).size(20).flex_none().flex().items_center().justify_center().rounded(6)
    .when(Boolean(focus), (el) => el.track_focus(focus))
    .text_color(on ? t.foreground : busy || spin ? t.muted : t.dim)
    .disabled(off)
    .when(off, (el) => el.cursor_default())
    .when(!off, (el) => el.cursor_pointer().hover((st) => st.bg(t.hover).text_color(t.foreground)))
    .when(disabled, (el) => el.opacity(0.4))
    .focus((st) => st.bg(t.hover).text_color(t.foreground))
    .when(on, (el) => el.bg(t.hover))
    .tooltip(tip).accessibility_label(tip)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => { cx.stop_propagation(); if (!off) start(cx); })
    .child(busy || spin ? svg(chromeIcon("spinner")).size(12).spin(900) : svg(icon).size(12));
}

// The Accounts dialog: each tool's accounts, their usage and limits.
const openAccounts = () => openOverlay({ mod: "accounts", kind: "dialog", width: 560, height: 600 });

// How long Fetch shows a check after a fetch that worked.
const FETCH_FLASH = 1_500;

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

// A separator line between the git menu's groups.
const menuLine = (t) => div().mx(7).my(4).h(1).bg(t.border);

// A dim one-line row under a place's live sessions, about its saved sessions.
const savedNote = (id, text, depth, t) =>
  div().id(id).h(24).flex_none().pl(pad(depth)).pr(8).flex().items_center().text_size(12).text_color(t.dim)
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
  div().self_start().mt(-4).w(9).h(15).flex_none()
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
    this.saved = new Map(); // each eye's place key to its last load: savedDue's state, with `list` and `error`
    this.staleAt = Infinity; // when a shown list of saved sessions or Fetch's check is due again
    // The git reads and operations of the local places; an operation's end
    // loads the open menu's Stash and Pop state again.
    this.engine = new GitEngine(sidebar, (path, cx) => { if (this.menu?.path === path) this.loadFacts(path, cx); });
    this.menu = null; // the open git menu: { id, path } of its row
    this.menuRow = null; // the row whose "…" gets the keyboard back when its menu closes
    this.menuAt = 0; // the git menu's highlighted item
    this.facts = null; // the open menu's checkout's factsOf, null while they load
    this.menuFocus = cx.focus_handle();
    this.moreFocus = cx.focus_handle();
    this.agents = [];
    this.scroll = ScrollHandle.new();
    this.asked = null; // the last batch of moves: { key, at, tries }
    this.jump = null; // the last jump to a waiting row, as nextWaiting gives it
    if (checking()) return;
    this.preloadProfiles(cx);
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
        if (command === "accounts") openAccounts();
        if (command === "show-panels") {
          const enabled = shared("workspace.panels") ?? [];
          setShared("workspace.panels", [...new Set([...enabled, "files", "changes"])]);
        }
        if (command.startsWith("git-") || command.endsWith("-confirmed")) this.engine.gitCommand(command, cx);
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

  // The eye of the place `key`: turned on, its list loads anew.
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

  // Opens the git menu of the checkout row `row`, with the keyboard in it.
  openMenu(row, cx) {
    this.menu = { id: row.id, path: row.path };
    this.menuRow = row.id;
    this.menuAt = 0;
    this.loadFacts(row.path, cx);
    this.menuFocus.focus();
    cx.notify();
  }

  // Closes the git menu; `refocus` gives the keyboard back to its "…".
  closeMenu(cx, refocus = true) {
    if (!this.menu) return;
    this.menu = null;
    if (refocus) this.moreFocus.focus();
    cx.notify();
  }

  // The git menu's items for the checkout `path` with `git`: [id, label, icon,
  // action] each, null for a separator.
  menuItems(path, git) {
    const acts = this.engine.actionsOf(path, git, this.facts);
    const always = { enabled: true, busy: false, tip: "", hint: "" };
    return [
      ["pull", "Pull", "mods/repo-spaces/circle-arrow-down.svg", acts.pull],
      ["push", "Push", "mods/repo-spaces/circle-arrow-up.svg", acts.push],
      ["fetch", "Fetch", "mods/repo-spaces/refresh-cw.svg", acts.fetch],
      ["sync", "Sync", "mods/repo-spaces/arrow-down-up.svg", acts.sync],
      null,
      ["stash", "Stash changes", chromeIcon("archive"), acts.stash],
      ["pop", "Pop stash", "mods/repo-spaces/archive-restore.svg", acts.pop],
      ...(acts.abort ? [["abort", `Abort ${git.conflict.op}`, chromeIcon("x"), acts.abort]] : []),
      null,
      ["copy-path", "Copy worktree path", chromeIcon("folder"), always],
      ["copy-name", "Copy worktree name", chromeIcon("files"), always],
      null,
      ["output", "Show git output", chromeIcon("file-text"), always],
      ["settings", "Git settings…", chromeIcon("settings"), always],
    ];
  }

  // Runs the menu item `id` of the checkout `path`, after closing the menu.
  chooseItem(id, path, cx) {
    this.closeMenu(cx);
    if (id === "copy-path" || id === "copy-name") return cx.spawn((cx) => this.engine.copyWorktree(path, id === "copy-name", cx));
    if (id === "output" || id === "settings") return this.engine.openGitFor(id, path);
    const selected = { git: this.engine.git.get(path), stashSha: this.facts?.stashSha };
    cx.spawn((cx) => this.engine.request(id, path, cx, selected));
  }

  // The git menu of the row `row` with `git`, styled like the shipped menu
  // mod: its header line, then its items. ↑ and ↓ move through all items,
  // Enter runs one that is on, Esc closes and a press outside closes it.
  gitMenu(row, git, t) {
    const items = this.menuItems(row.path, git);
    const live = items.filter(Boolean);
    this.menuAt = Math.min(this.menuAt, live.length - 1);
    let at = -1;
    return v_flex().id(`git-menu-${row.id}`).track_focus(this.menuFocus).w(270).p(5).rounded(8).bg(t.popover).border_1().border_color(t.border).text_size(12.8)
      .role("menu").accessibility_label(`Git: ${git.branch ?? "detached HEAD"}`)
      .on_mouse_down_out((_e, cx) => this.closeMenu(cx, false))
      .on_key_down((e, cx) => {
        if (e.key === "down") this.menuAt = (this.menuAt + 1) % live.length;
        else if (e.key === "up") this.menuAt = (this.menuAt + live.length - 1) % live.length;
        else if (e.key === "enter") {
          const [id, , , action] = live[this.menuAt];
          if (action.enabled) this.chooseItem(id, row.path, cx);
        } else if (e.key === "escape") this.closeMenu(cx);
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .child(div().h(26).px(8).flex().items_center().text_size(11.5).text_color(t.dim).child(div().truncate().child(menuHeader(git, this.engine.fetchedAgo(git.common)))))
      .children(items.map((item) => {
        if (!item) return menuLine(t);
        at++;
        const [id, label, icon, action] = item;
        const index = at;
        return h_flex().id(`git-menu-${id}-${row.id}`).h(31).px(8).gap(9).rounded(7).items_center()
          .role("menu_item").accessibility_label(action.enabled ? label : `${label}, ${action.hint}`)
          .text_color(action.enabled ? t.foreground : t.dim)
          .when(index === this.menuAt, (el) => el.bg(t.selected))
          .when(Boolean(action.tip), (el) => el.tooltip(action.tip))
          .when(action.enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover))
            .on_click((_e, cx) => this.chooseItem(id, row.path, cx)))
          .child(action.busy ? svg(chromeIcon("spinner")).size(14).flex_none().text_color(t.muted).spin(900) : svg(icon).size(14).flex_none().text_color(t.muted))
          .child(div().flex_1().truncate().child(label))
          .child(div().flex_none().text_size(11).text_color(t.dim).child(action.hint));
      }));
  }

  // The saved sessions of the place `x` with its eye on, after its live ones at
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
  // age, all dim. A click resumes it, and a right-click on a Claude one opens
  // the popup to continue it in another Claude profile.
  savedRow(id, s, place, depth, t, state) {
    const { path } = place;
    const claude = s.tool === "claude";
    const owner = ownerHint(s.profile, s.tool);
    const tip = `Resume “${s.title}”${owner ? ` in ${owner}` : ""}${claude ? "\nRight-click to continue with another profile" : ""}`;
    return h_flex().id(id).h(24).flex_none().pl(pad(depth)).pr(8).gap(6).items_center().rounded(6).text_size(12)
      .tooltip(tip).accessibility_label(tip)
      .hover((st) => st.bg(t.hover))
      .on_click((_e, cx) => {
        run("space.new", { folder: path, machine: "", argv: resumeArgs(s, `${home()}/.local/bin/workbench`) });
        // Hide only this result. A refresh or reopening the eye allows a retry.
        if (state.list) state.list = state.list.filter((row) => row !== s);
        cx.notify();
      })
      .when(claude, (el) => el.on_mouse_down("right", () =>
        openStart({ step: "continue", folder: path, session: { target: s.target, title: s.title, profile: s.profile } })))
      .child(div().flex_none().w(12))
      .child(logo(this.agent(s.tool), t))
      .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(sessionLabel(s.title, place)))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(owner ? `${owner} · ${s.age}` : s.age));
  }

  // A click folds this row, except on an idle pin where it opens the picker.
  // A local checkout or folder shows its git, with "…" always when `more`.
  foldRow(row, tip, buttons, depth, t, { local = false, more = false, start = null } = {}) {
    const id = row.id;
    const folded = !start && this.folded.has(row.key);
    const selected = row.selected;
    const git = local ? this.engine.git.get(row.path) ?? null : null;
    const label = local && row.branch?.replaceAll("/", "-") === row.label ? row.branch : row.label;
    return h_flex().id(id).h(depth === 0 ? 28 : 26).flex_none().pl(pad(depth)).pr(8).gap(7).items_center().rounded(8).cursor_pointer()
      .tooltip(local && row.branch && row.branch !== row.label ? `${row.branch}\n${tip}` : tip)
      .when(Boolean(start), (el) => el.role("button").accessibility_label(tip))
      .when(local, (el) => el.role("group").accessibility_label(placeLabel(row.label, row.branch, git)))
      .when(Boolean(git), (el) => el.on_mouse_down("right", (_e, cx) => this.openMenu(row, cx)))
      .when(folded && selected, (el) => el.bg(t.selected))
      .when(!(folded && selected), (el) => el.hover((s) => s.bg(t.hover)))
      .on_click((_e, cx) => start ? start() : this.fold(row.key, cx))
      .child(start ? svg(chromeIcon("pin")).size(11).flex_none().text_color(t.dim) : chevron(folded, t))
      .child(div().flex_initial().min_w(0).truncate()
        .when(depth === 0, (el) => el.font_semibold())
        .text_color(depth === 0 || selected ? t.foreground : t.muted).child(label))
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(row.branch && row.branch !== label ? row.branch : ""))
      .when(folded, (el) => el.children(summary(row, t)))
      .children(git ? this.gitGroup(row, git, more, t) : [])
      .children(buttons.map((b) => rowButton(`${b.name}-${id}`, b, t)));
  }

  // A local git row's group, 7 px from its neighbours: its count chip, or in
  // its place a stopped pull, the checkout's last failure or its repo's last
  // fetch error, which opens the git output; then Fetch, Pull and "…" with the
  // git menu. "…" shows only when `more`, while its menu is
  // open or while it spins.
  gitGroup(row, git, more, t) {
    const acts = this.engine.actionsOf(row.path, git, this.menu?.path === row.path ? this.facts : null);
    const last = this.engine.fetched.get(git.common);
    const flashUntil = last?.ended && !last.error ? last.ended + FETCH_FLASH : 0;
    const flash = Date.now() < flashUntil;
    if (flash) this.staleAt = Math.min(this.staleAt, flashUntil);
    const menuOpen = this.menu?.id === row.id;
    const failed = this.engine.failed.get(row.path);
    const showOutput = () => this.engine.openGitFor("output", row.path);
    const items = [];
    const alert = (tip) => items.push(alertButton(`git-alert-${row.id}`, `${tip}. Click for git output.`, showOutput, t));
    if (git.conflict) alert(acts.pull.tip);
    else if (failed) alert(`${capital(failed.op.startsWith("abort") ? "abort" : failed.op)} failed: ${failed.error}`);
    else if (last?.error) alert(`Fetch failed: ${last.error}`);
    else if (countParts(git).length) items.push(countChip(row.id, git, countParts(git), t));
    const button = (name, icon, action) => rowButton(`${name}-${row.id}`, {
      icon, tip: action.tip, busy: action.busy, disabled: !action.enabled && !action.busy,
      start: (cx) => cx.spawn((cx) => this.engine.request(name, row.path, cx, { git })),
    }, t);
    items.push(button("fetch", flash ? chromeIcon("check") : "mods/repo-spaces/refresh-cw.svg", acts.fetch));
    items.push(button("pull", "mods/repo-spaces/circle-arrow-down.svg", acts.pull));
    // A push, stash, pop or abort has no button of its own: "…" spins for it.
    // The menu draws from "…", so a narrow row shows it while the menu is open.
    const working = acts.push.busy || this.engine.busy.has(git.gitDir);
    if (more || menuOpen || working) {
      const dots = rowButton(`more-${row.id}`, {
        icon: "mods/repo-spaces/ellipsis.svg", spin: working,
        tip: `Git actions for ${git.branch ?? row.label}`,
        focus: this.menuRow === row.id ? this.moreFocus : null,
        start: (cx) => (menuOpen ? this.closeMenu(cx) : this.openMenu(row, cx)),
      }, t);
      items.push(Popup.new(`git-popup-${row.id}`, dots).anchor("top_right")
        .when(menuOpen, (el) => el.content(this.gitMenu(row, git, t))));
    }
    return [h_flex().flex_none().gap(2).items_center().role("toolbar").accessibility_label("Git").children(items)];
  }

  // A session or sub-agent row: its state, its tool's logo and its title, with
  // `left` px before them. `x` has `status`, `program`, `title` and `selected`.
  // A sub-agent row is smaller and has `lines`, its tree lines, before its state.
  leafRow(id, x, left, lines, onClick, t, label = x.title) {
    const small = Boolean(lines);
    return h_flex().id(id).h(small ? 22 : 24).flex_none().pl(left).pr(8).gap(6).items_center().rounded(6)
      .text_size(small ? 11.5 : 12)
      .tooltip(x.title).accessibility_label(x.title)
      .when(x.selected, (el) => el.bg(t.selected))
      .when(!x.selected, (el) => el.hover((st) => st.bg(t.hover)))
      .on_click(onClick)
      .children(small ? treeLines(lines, t) : [])
      .child(div().flex_none().w(12).text_color(tone(t, x.status)).child(icon(x.status)))
      .child(logo(x.program, t))
      .child(div().flex_1().min_w(0).truncate().text_color(x.selected ? t.foreground : t.muted).child(label));
  }

  // A session row. With sub-agents, its chip shows their counts and hides or
  // shows them; a press on it neither shows the session nor starts a drag.
  sessionRow(e, place, depth, open, target, t) {
    const row = this.leafRow(e.id, e, pad(depth), null, () => show(e), t, sessionLabel(e.title, place))
      .on_mouse_down("right", () => openOverlay({ mod: "menu", kind: "popup", width: 200, height: 260, props: { tab: "space", target: { id: e.space } } }));
    if (!e.kids.length) return row;
    return row.child(h_flex().id(`herd-${e.id}`).h(20).min_w(20).flex_none().px(4).gap(4).items_center().rounded(6).cursor_pointer()
      .text_color(t.dim).hover((st) => st.bg(e.selected ? t.hover : t.selected).text_color(t.foreground))
      .tooltip(open ? "Hide sub-agents" : "Show sub-agents")
      .role("button").accessibility_label(herdLabel(e.kids, open))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); this.toggleHerd(e, open, target, cx); })
      .children(herd(e.kids, t))
      .child(svg(chromeIcon(`chevron-${open ? "down" : "right"}`)).size(10)));
  }

  // A sub-agent row, its first tree line under the state of its session at
  // `depth`, so its state is where one level of indent puts it. The reveal
  // target that a waiting jump only peeked at has a light mark.
  kidRow(k, depth, peeked, t) {
    return this.leafRow(`sub-${k.terminal}`, k, pad(depth) + 3, k.lines, () => show(k), t)
      .when(peeked && !k.selected, (el) => el.bg(t.hover));
  }

  // The waiting line: how many sessions and sub-agents are blocked or done, by
  // state; a click shows the next one. The rail shows the most urgent state and
  // the total. None while nothing waits.
  waitingLine(n, collapsed, t) {
    if (n.length === 0) return [];
    const tip = `${n.map(([s, c]) => `${c} ${s}`).join(", ")} waiting: show the next one`;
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

  // A checkout or folder row's buttons, left to right. The popup and the saved
  // sessions come from this computer, so a remote row keeps only its "+";
  // `repo` is the key of the place's repo group, if any.
  placeButtons(x, repo) {
    if (!x.path) return [];
    const label = x.branch || x.label;
    if (x.machine) return [{ name: "new", icon: chromeIcon("plus"), tip: `New or saved session in ${label}`, start: () => startHere(x.path, x.machine) }];
    const on = this.eyes.has(x.key);
    return [
      { name: "saved", icon: "mods/repo-spaces/eye.svg", on, tip: on ? "Hide saved sessions" : "Show saved sessions", start: (cx) => this.toggleSaved(x.key, cx) },
      { name: "terminal", icon: chromeIcon("terminal"), tip: `Terminal in ${label}`, start: () => terminalIn(x.path) },
      { name: "new", icon: chromeIcon("plus"), tip: `Start a session in ${label}`, start: () => openStart({
        repo, folder: x.path, label, agents: this.agents, profileTsv: freshProfiles(this.profileCache, Date.now()),
      }) },
    ];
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
  // that a collapsed session reveals. With `more`, git rows always show "…".
  rows(items, siblings, open, target, more, cx, t) {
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
      const local = Boolean(x.path && !x.machine);
      add(x, this.foldRow(x, x.path ?? x.label, this.placeButtons(x, repo), depth, t, { local, more }), () => {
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
      // Repo groups are local only, so a remote row never gets these.
      const start = () => openStart({ open, repo: g.key, path: g.path });
      const buttons = [
        { name: "worktree", icon: chromeIcon("branch"), tip: `New worktree in ${g.key}`, start: () => openStart({ open, repo: g.key, path: g.path, step: "branch" }) },
        { name: "new", icon: chromeIcon("plus"), tip: "Start a session in a checkout of this repo", start },
      ];
      const tip = g.places.length ? g.key : `Choose a checkout of ${g.key}`;
      add(g, this.foldRow(g, tip, buttons, 0, t, { start: g.places.length ? null : start }), () => {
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
    // The checkout label shares its row with the git group and three
    // fixed-width buttons; sidebarLayout says from which width they fit. The
    // rail has no git.
    const { rail: collapsed, more } = sidebarLayout(width);
    const key = checking() ? null : keys().find((k) => k.section === "global" && k.action === "app.palette");
    const hint = paletteHint(window(), width, key?.keys);
    const sp = spaces();
    this.refreshPins(cx);
    const { items, siblings, order, open, active, shown, waiting, byId } = sidebar(sp, this.pins);
    this.follow(sp.map((s) => s.id), order);
    this.staleAt = Infinity;
    this.engine.refreshDue(collapsed ? [] : open, cx);
    this.engine.followConfigChange(cx);
    if (collapsed) this.menu = null;
    const target = revealTarget(shown, this.jump);
    this.keepShut = keepShutAfter(this.keepShut, target);
    const { out, activeAt } = collapsed ? { out: this.compact(order, byId, t), activeAt: -1 } : this.rows(items, siblings, open, target, more, cx, t);
    // Loading saved rows above the active pane must not steal the user's scroll.
    const selected = activeAt < 0 ? null : shown?.terminal ?? active;
    if (selected != null && selected !== this.revealed) this.scroll.scroll_to_item(activeAt);
    this.revealed = selected;
    return v_flex().id("repo-spaces").size_full().min_h(0).bg(t.chrome).text_size(13)
      .on_hover((over, cx) => {
        if (!over || collapsed) return;
        this.preloadProfiles(cx);
        this.refreshPins(cx, true);
      })
      .on_window_mouse_move((e, cx) => { if (e.pressed_button !== "left") this.cancelDrag(cx); })
      .on_window_mouse_up("left", ({ local_position: p, bounds: b }, cx) => {
        if (!p || !b || p.x < 0 || p.y < 0 || p.x >= b.width || p.y >= b.height) this.cancelDrag(cx);
      })
      .on_mouse_up("left", (_e, cx) => this.cancelDrag(cx))
      .when(hint !== null, (el) => el.child(search(t, hint)))
      .child(h_flex().h(31).pl(16).pr(10).items_center().justify_between().text_size(11.5).text_color(t.dim)
        .when(collapsed, (el) => el.pl(0).pr(0).justify_center())
        .when(!collapsed, (el) => el.child("Spaces"))
        .child(h_flex().gap(2)
          .when(!collapsed, (el) => el.child(div().id("space-accounts").size(26).flex_none().flex().items_center().justify_center().rounded(6).hover((s) => s.bg(t.hover).text_color(t.foreground))
            .role("button").accessibility_label("Accounts and usage limits").tooltip("Accounts and usage limits")
            .on_click(() => openAccounts()).child(svg("mods/repo-spaces/users.svg").size(14))))
          .child(div().id("space-new").size(26).flex_none().flex().items_center().justify_center().rounded(6).hover((s) => s.bg(t.hover).text_color(t.foreground))
            .tooltip("Start a session in a repo, or an empty space")
            .on_click(() => openStart({ open })).child(svg("mods/workspace-chrome/plus.svg").size(14)))))
      .children(this.waitingLine(waiting, collapsed, t))
      .child(v_flex().flex_1().min_h(0).px(collapsed ? 0 : 8).pb(14).overflow_y_scrollbar().mode("always").track_scroll(this.scroll)
        .children(out));
  }
}

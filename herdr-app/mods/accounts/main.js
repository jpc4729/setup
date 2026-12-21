// The Accounts dialog: one section per installed tool, Claude Code, Codex,
// Antigravity and Grok, with a row per account from `workbench --list accounts`: its
// home, email and plan, the 5-hour and weekly usage that workbench saved, of any age,
// with their resets, and how old that usage is: a clock past 15 minutes. agy's
// two pools show as lines under its account. repo-spaces opens it from the
// sidebar header's Accounts button and from the palette's "Accounts: Show usage…".
// When it opens, and on Refresh or Ctrl-R, `workbench --list accounts --refresh`
// probes the accounts that workbench has not saved or tried in 5 minutes, on workbench's
// own stamps, so neither workbench nor the dialog fetches twice: their age cells spin
// meanwhile, and show an x when the try saved nothing. After such a try the
// dialog asks the tool whether the account is logged in, and only a plain no
// shows "Login expired." A row that is not logged in offers Log in, an expired
// one Log in again: either, or Enter on its row, closes the dialog and opens a
// space "Log in · <id>" that runs login.sh, which reopens Accounts after it
// logs in. localStorage keeps that account for 30 minutes as
// accounts.connecting, so the reopened dialog shows it as Connected once its
// tool says it is logged in. The Claude Code and Codex sections end with a
// connect row, which opens a name step: a valid name that no home has yet
// logs in the same way, and login.sh makes the home first. ↑/↓ move between
// accounts and connect rows, Esc goes back from the name step, else closes.
// The data is in model.js.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, Button, ScrollHandle, InputState, Input } from "gpui-base";
import { exec, run, props, closeOverlay, theme, home, appHome, knownAgents, checking } from "herdr";
import { overlaySize } from "./popup.js";
import {
  TOOLS, accounts, installedTools, sections, cursorRows, firstCursor, nearLimit, percentText, resetText, ageText, detailLine, shareNote,
  emptyNote, missingTip, rowLabel, keyOf, due, ageState, failTip, refreshTip, actionOf, actionLabel, statusArgv, loginStatus, loginSpace,
  connecting, newAccount, nameError, listedRow, existsNote,
} from "./model.js";

/** @import { Color, Context, KeyEvent } from "gpui-kit" */
/** @import { Account, CursorRow, KnownAgent, LoginStatus, LoginTarget, Section, Usage } from "./model.js" */
/** @typedef {Record<string, Color>} Theme */
/** @typedef {{tried: number | null, status: LoginStatus}} LoginCheck */

const CONNECTING = "accounts.connecting";

/** @param {unknown} error */
function errorMessage(error) {
  const message = error && typeof error === "object" && "message" in error ? error.message : null;
  return String(message ?? error);
}

// The script that logs an account in, or asks its tool whether it is logged in.
const loginScript = () => `${appHome()}/mods/accounts/login.sh`;

// workbench waits up to 22 seconds for its probes.
const REFRESH_TIMEOUT = 60_000;

// The accounts from workbench, after it probes the due ones with `refresh`.
async function listAccounts(refresh = false) {
  const args = ["--list", "accounts"];
  if (refresh) args.push("--refresh");
  const r = await exec(`${home()}/.local/bin/workbench`, args, { timeout: refresh ? REFRESH_TIMEOUT : undefined });
  if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || `workbench exited with ${r.code}`);
  return accounts(r.stdout);
}

// The widths of the usage columns, which the headings share.
const FIVE_HOUR = 52;
const WEEK = 64;
const UPDATED = 44;

/** @param {string} name */
const icon = (name) => svg(`mods/workspace-chrome/${name}.svg`).flex_none();
/** @param {string} path */
const tilde = (path) => (path.startsWith(`${home()}/`) ? `~${path.slice(home().length)}` : path);
// A second line that is empty keeps its height, so both lines of every cell stay in line.
/** @param {string} text */
const line2 = (text) => text || "\u00a0";

// The tool's logo, as repo-start draws it: a one-color glyph or a picture.
/** @param {KnownAgent | undefined} agent @param {Theme} t */
function logo(agent, t) {
  if (!agent?.icon) return div().w(14).flex_none();
  return agent.tint ? svg(agent.icon).size(14).flex_none().text_color(t.muted) : image(agent.icon).w(14).h(14).flex_none();
}

export default class Accounts extends View {
  /** @type {ReturnType<typeof overlaySize> | undefined} */
  openingSize;
  /** @type {number | null} */
  shown;

  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.list = null; // the accounts, once workbench gives them
    this.failed = null;
    this.installed = null; // the tools knownAgents reports installed, once it answers
    /** @type {KnownAgent[]} */
    this.agents = [];
    /** @type {number} */
    this.at = 0;
    this.refreshing = null; // the keys of the accounts that a refresh probes
    /** @type {Set<string>} */
    this.refreshed = new Set(); // the keys of the accounts that an ended refresh probed
    this.refreshError = null; // { keys, reason } of a refresh that workbench failed
    /** @type {Map<string, LoginCheck>} */
    this.logins = new Map(); // key -> { tried, status } for the last probe
    this.connectingKey = null; // the account of a login started from the dialog
    this.connected = null; // its key, once its tool says it is logged in
    this.moved = false; // the user moved the cursor
    this.connectTool = null; // the tool of the name step, while it shows
    this.nameMessage = null; // why the typed name cannot connect
    this.existing = null; // the account whose row the typed name has
    this.nameFocused = true;
    // One input per tool, each with its own placeholder.
    /** @type {Record<string, InputState>} */
    this.names = {};
    for (const { tool, connect } of TOOLS.filter((t) => t.connect)) {
      const input = InputState.new({ placeholder: connect.placeholder });
      input.on("change", (_e, cx) => this.nameChanged(cx));
      input.on("submit", (_e, cx) => this.submitName(cx));
      input.on("focus", (_e, cx) => { this.nameFocused = true; cx.notify(); });
      input.on("blur", (_e, cx) => { this.nameFocused = false; cx.notify(); });
      this.names[tool] = input;
    }
    this.scroll = ScrollHandle.new();
    this.handle = cx.focus_handle();
    this.handle.focus();
    if (checking()) return;
    // The dialog takes the keyboard after it opens, as the shipped dialogs do.
    cx.timer.after(600, () => this.focus());
    // Ages and the Refresh button go by the clock, and a try that fails while
    // the dialog is open gets its login check.
    cx.timer.every(30_000, (cx) => {
      this.checkLogins(cx);
      cx.notify();
    });
    cx.spawn(async (cx) => {
      try {
        this.agents = await knownAgents();
        this.installed = installedTools(this.agents);
      } catch {
        this.agents = [];
      }
      // An installed tool's section can come before the cursor's row.
      if (this.list) this.placeCursor();
      cx.notify();
    });
    cx.spawn(async (cx) => {
      try {
        this.list = await listAccounts();
        this.findConnecting();
        this.placeCursor();
      } catch (e) {
        this.failed = errorMessage(e);
      }
      cx.notify();
      this.checkLogins(cx);
      this.refresh(cx);
    });
  }

  // The account of the saved login, while it is recent; an old entry goes.
  findConnecting() {
    const entry = localStorage.getItem(CONNECTING);
    const a = connecting(entry, this.list, Date.now() / 1000);
    this.connectingKey = a ? keyOf(a) : null;
    if (entry && !a) localStorage.removeItem(CONNECTING);
  }

  /** @param {CursorRow} a */
  loginOf(a) {
    const check = this.logins.get(keyOf(a));
    return check && check.tried === a.tried ? check.status : null;
  }

  // Until the user moves it, the cursor is on the connected account, else on
  // the first that needs action.
  placeCursor() {
    const current = this.moved && this.rows?.[this.at];
    const rows = this.cursorList();
    const selected = current ? keyOf(current) : this.connected;
    const at = rows.findIndex((a) => keyOf(a) === selected);
    this.at = at >= 0 ? at : firstCursor(rows, (a) => this.loginOf(a));
    this.rows = rows;
  }

  // Asks the tool of each account whose last try failed, and of the account of
  // a login started here, whether it is logged in, once each.
  /** @param {Context} cx */
  checkLogins(cx) {
    if (!this.list) return;
    const now = Date.now() / 1000;
    for (const a of this.list) {
      const key = keyOf(a);
      if (a.state === "out" || a.state === "unreadable") continue;
      const previous = this.logins.get(key);
      if (previous && (key === this.connectingKey || previous.tried === a.tried)) continue;
      if (key !== this.connectingKey && this.refreshState(a, now) !== "failed") continue;
      /** @type {LoginCheck} */
      const check = { tried: a.tried, status: null };
      this.logins.set(key, check);
      cx.spawn(async (cx) => {
        const [command, ...args] = statusArgv(a, loginScript());
        /** @type {LoginStatus} */
        let login = null;
        try {
          login = loginStatus((await exec(command, args)).code);
        } catch {
          login = null;
        }
        if (this.logins.get(key) !== check) return;
        check.status = login;
        if (key === this.connectingKey) {
          this.connectingKey = null;
          if (login === "ok") {
            this.connected = key;
            localStorage.removeItem(CONNECTING);
          }
        }
        this.placeCursor();
        cx.notify();
      });
    }
  }

  // Opens a space that logs `a` in with login.sh, and closes the dialog.
  /** @param {LoginTarget} a */
  logIn(a) {
    localStorage.setItem(CONNECTING, JSON.stringify({ tool: a.tool, id: a.id, at: Date.now() / 1000 }));
    this.close();
    run("space.new", loginSpace(a, loginScript(), home()));
  }

  // The rows the cursor moves through, as render shows them.
  cursorList() {
    return cursorRows(sections(this.list, this.installed));
  }

  // The keyboard goes to the name step's input while it shows, else to the list.
  focus() {
    const input = this.names[this.connectTool];
    if (input) {
      input.focus();
      return;
    }
    for (const other of Object.values(this.names)) other.blur();
    this.handle.focus();
  }

  // The name step of a new home of `tool`, from its connect row.
  /** @param {string} tool */
  openConnect(tool) {
    this.connectTool = tool;
    this.moved = true;
    this.names[tool].set_value("");
    this.nameChanged();
    this.focus();
  }

  // Back to the list, on the row the typed name has, else on the connect row.
  back() {
    const rows = this.cursorList();
    const at = this.existing ? rows.findIndex((a) => keyOf(a) === keyOf(this.existing)) : -1;
    this.at = Math.max(0, at >= 0 ? at : rows.findIndex((a) => a.connect && a.tool === this.connectTool));
    this.connectTool = null;
    this.nameChanged();
    this.focus();
  }

  // An edit clears the message.
  /** @param {Context} [cx] */
  nameChanged(cx = null) {
    this.nameMessage = null;
    this.existing = null;
    cx?.notify();
  }

  // Enter in the name step: a valid name that has no row logs in, and login.sh
  // makes its home first, or sets up an empty one.
  /** @param {Context} cx */
  submitName(cx) {
    const tool = this.connectTool;
    const name = this.names[tool]?.value().trim() ?? "";
    if (!name) return;
    this.nameMessage = nameError(tool, name);
    if (!this.nameMessage) {
      const a = newAccount(tool, name, home());
      this.existing = listedRow(a, this.list);
      if (!this.existing) {
        this.logIn(a);
        return;
      }
      this.nameMessage = existsNote(this.existing, home());
    }
    cx.notify();
  }

  // Probes the due accounts, if any and no refresh runs, and keeps the cursor
  // on its account.
  /** @param {Context} cx */
  refresh(cx) {
    if (!this.list || this.refreshing) return;
    const now = Date.now() / 1000;
    const keys = new Set(this.list.filter((a) => due(a, now)).map(keyOf));
    if (!keys.size) return;
    this.refreshing = keys;
    this.refreshError = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        this.list = await listAccounts(true);
      } catch (e) {
        this.refreshError = { keys, reason: errorMessage(e) };
      }
      this.refreshing = null;
      this.refreshed = keys;
      this.placeCursor();
      cx.notify();
      this.checkLogins(cx);
    });
  }

  close() {
    closeOverlay(props().overlay);
  }

  // The tool's entry among the agents the app knows, as in repo-start: claude
  // and codex by key, agy by the command that starts it.
  /** @param {string} tool */
  agent(tool) {
    return this.agents.find((a) => a.key === tool || a.run?.[0] === tool);
  }

  /** @param {KeyEvent} e @param {Context} cx */
  onKey(e, cx) {
    const count = this.rows?.length ?? 0;
    if (e.key === "escape") {
      if (this.connectTool) this.back();
      else this.close();
    }
    // The input takes the keys of the name step, and its Enter submits.
    else if (this.connectTool) return;
    else if (e.keystroke === "ctrl-r") {
      if (!e.is_held) this.refresh(cx);
    }
    else if (e.key === "down" && count) [this.at, this.moved] = [(this.at + 1) % count, true];
    else if (e.key === "up" && count) [this.at, this.moved] = [(this.at + count - 1) % count, true];
    else if (e.key === "enter" && count) {
      const a = this.rows[this.at];
      if (a.connect === true) this.openConnect(a.tool);
      else if (actionOf(a, this.loginOf(a))) this.logIn(a);
    }
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  // A usage cell: the percent used, in the blocked color from 90%, over when
  // the window resets, with `tip` on a pointer.
  /**
   * @param {string} id @param {Usage} w @param {"5h" | "week"} period
   * @param {Theme} t @param {number} now @param {string | null} [tip]
   */
  usageCell(id, w, period, t, now, tip = null) {
    const width = period === "5h" ? FIVE_HOUR : WEEK;
    const label = this.narrow ? `${period} ` : "";
    return v_flex().id(id).w(width).flex_none().items_end().gap(2)
      .when(Boolean(tip), (el) => el.tooltip(tip))
      .child(div().text_size(12).text_color(w.used == null ? t.dim : nearLimit(w.used) ? t.blocked : t.muted).child(label + percentText(w.used)))
      .child(div().text_size(11).text_color(t.dim).child(line2(resetText(w.resets, now))));
  }

  // A cell with nothing in it, as the usage of agy's account, whose pools have it.
  /** @param {number} width */
  blank(width) {
    return div().w(width).flex_none();
  }

  /** @param {Account} a @param {number} i @param {string} name @param {Theme} t @param {number} now */
  row(a, i, name, t, now) {
    const key = keyOf(a);
    const pooled = a.pools.length > 0;
    const account = a.state === "out" || a.state === "unreadable" ? null : a.account || null;
    const identity = h_flex().h(44).flex_none().gap(10).items_center()
      .child(logo(this.agent(a.tool), t))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().id(`acc-name-${key}`).truncate().text_size(13).text_color(t.foreground)
          .when(Boolean(a.home), (el) => el.tooltip(tilde(a.home)))
          .child(a.id))
        .child(div().id(`acc-detail-${key}`).truncate().text_size(11.5).text_color(a.state === "unreadable" ? t.blocked : t.dim)
          .when(Boolean(account), (el) => el.tooltip(account))
          .child(detailLine(a, home(), this.loginResult(a)))));
    const age = v_flex().w(UPDATED).flex_none().items_end().gap(2).child(this.ageCell(a, key, t, now)).child(line2(""));
    const usage = h_flex().flex_none().gap(10)
      .child(pooled ? this.blank(FIVE_HOUR) : this.usageCell(`acc-5h-${key}`, a.fiveHour, "5h", t, now, missingTip(a, a.fiveHour)))
      .child(pooled ? this.blank(WEEK) : this.usageCell(`acc-week-${key}`, a.week, "week", t, now, missingTip(a, a.week)));
    const row = this.narrow
      ? v_flex().child(identity.child(age)).when(!pooled, (el) => el.child(usage.justify_end().pb(6)))
      : h_flex().h(44).gap(10).items_center().child(identity.flex_1().min_w(0)).child(usage).child(age);
    return row.id(`acc-${key}`).flex_none().px(10).rounded(8).cursor_pointer()
      .role("list_box_option").aria_selected(i === this.at).accessibility_label(this.label(a, name, now))
      .when(i === this.at, (el) => el.bg(t.selected).aria_active_descendant())
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => {
        [this.at, this.moved] = [i, true];
        this.handle.focus();
        cx.notify();
      });
  }

  // How old the usage is: a spinner while a refresh probes it, an x when the
  // last try saved nothing, a clock past 15 minutes.
  /** @param {Account} a @param {number} now */
  refreshState(a, now) {
    const key = keyOf(a);
    if (this.refreshing?.has(key)) return "refreshing";
    if (this.refreshError?.keys.has(key)) return "failed";
    return ageState(a, now, this.refreshed.has(key));
  }

  /** @param {Account} a @param {string} key @param {Theme} t @param {number} now */
  ageCell(a, key, t, now) {
    const state = this.refreshState(a, now);
    const cell = h_flex().id(`acc-age-${key}`).gap(3).items_center().text_size(11).text_color(t.dim);
    if (state === "refreshing") return cell.accessibility_label("Refreshing").child(icon("spinner").size(12).text_color(t.working).spin(900));
    const age = ageText(a.saved, now);
    if (state === "failed") {
      return cell.text_color(t.blocked).tooltip(failTip(a, now, this.refreshError?.keys.has(key) ? this.refreshError.reason : undefined))
        .child(icon("x").size(11)).child(age);
    }
    return cell.when(state === "stale", (el) => el.child(icon("clock").size(11))).child(age);
  }

  /** @param {Account} a */
  loginResult(a) {
    return keyOf(a) === this.connected ? "connected" : this.loginOf(a);
  }

  /** @param {Account} a @param {string} name @param {number} now */
  label(a, name, now) {
    return rowLabel(a, name, now, home(), { refresh: this.refreshState(a, now), login: this.loginResult(a) });
  }

  // The line under a row with its action, Log in or Log in again, or the
  // account that a login here has just connected.
  /** @param {Account} a @param {string} name @param {Theme} t */
  actionLine(a, name, t) {
    const line = h_flex().flex_none().px(34).pb(6).gap(10).items_center().text_size(12);
    if (keyOf(a) === this.connected) {
      return line.gap(5).text_color(t.ansi2).child(icon("circle-check").size(13)).child("Connected");
    }
    const action = actionOf(a, this.loginOf(a));
    if (!action) return null;
    const [text, label] = actionLabel(action, a, name);
    return line
      .when(action === "relogin", (el) => el.child(div().text_color(t.blocked).child("Login expired.")))
      .child(Button.new(`acc-login-${keyOf(a)}`).h(26).px(10).flex().items_center().rounded(7).border_1().border_color(t.input).bg(t.raised)
        .text_size(12).font_medium().text_color(t.foreground).cursor_pointer()
        .hover((s) => s.bg(t.hover)).focus((s) => s.border_color(t.accent))
        .accessibility_label(label).on_click(() => this.logIn(a))
        .child(text));
  }

  // One of agy's pools: a line under its account that the cursor skips.
  /** @param {Account["pools"][number]} p @param {string} key @param {Theme} t @param {number} now */
  pool(p, key, t, now) {
    const label = div().min_w(0).truncate().text_size(12).text_color(t.muted).child(p.label);
    const row = h_flex().h(36).flex_none().pr(10).gap(10).items_center()
      .when(!this.narrow, (el) => el.pl(34).child(label.flex_1()))
      .child(this.usageCell(`acc-5h-${key}-${p.label}`, p.fiveHour, "5h", t, now))
      .child(this.usageCell(`acc-week-${key}-${p.label}`, p.week, "week", t, now));
    return this.narrow ? v_flex().flex_none().child(label.pl(10)).child(row.justify_end()) : row.child(this.blank(UPDATED));
  }

  /** @param {Section} s @param {Theme} t */
  heading(s, t) {
    const row = h_flex().flex_none().pt(16).pb(6).px(10).gap(10).items_center().text_size(11.5).font_medium().text_color(t.dim)
      .child(div().flex_1().min_w(0).truncate().child(s.name));
    if (this.narrow) return row.child("updated");
    return row
      .child(div().w(FIVE_HOUR).flex_none().text_right().child("5h"))
      .child(div().w(WEEK).flex_none().text_right().child("week"))
      .child(div().w(UPDATED).flex_none().text_right().child("updated"));
  }

  // The list's children: each section's heading, its accounts with their
  // pools and notes, or what it waits for. Gives the child that the cursor's
  // row is, to scroll to.
  /** @param {Section[]} shown @param {Theme} t @param {number} now */
  body(shown, t, now) {
    /** @param {string} text */
    const note = (text, color = t.dim) => div().flex_none().px(10).py(8).text_size(12.5).text_color(color).child(text);
    /** @param {string} text */
    const message = (text) => div().flex_none().px(34).pb(6).text_size(12).text_color(t.blocked).child(text);
    if (this.failed) return { children: [note(`Couldn't load accounts: ${this.failed}`, t.blocked)], cursorAt: -1 };
    if (!shown.length) return { children: [note(this.list ? "No Claude Code, Codex, Antigravity or Grok is installed." : "Loading accounts…")], cursorAt: -1 };
    const children = [];
    let i = 0, cursorAt = -1;
    for (const s of shown) {
      children.push(this.heading(s, t));
      if (!s.accounts) children.push(note("Loading accounts…"));
      for (const a of s.accounts ?? []) {
        // An account is one list item, so scrolling to the cursor shows its
        // name, its pools and its action line together.
        if (i === this.at) cursorAt = children.length;
        const action = this.actionLine(a, s.name, t);
        // flex_none like every other list child: a shrunk account would make
        // the scroll range too short and cut the last one off.
        children.push(v_flex().flex_none().children([
          this.row(a, i++, s.name, t, now),
          ...a.pools.map((p) => this.pool(p, keyOf(a), t, now)),
          ...(action ? [action] : []),
        ]));
        const shares = shareNote(a);
        if (shares) children.push(message(shares));
      }
      const empty = emptyNote(s);
      if (empty) children.push(note(empty));
      if (s.connect && s.accounts) {
        if (i === this.at) cursorAt = children.length;
        children.push(this.connectRow(s, i++, t));
      }
    }
    return { children, cursorAt };
  }

  // The last row of a section that can connect a new home: Enter or a click
  // opens its name step.
  /** @param {Section} s @param {number} i @param {Theme} t */
  connectRow(s, i, t) {
    const text = `Connect a ${s.name} account…`;
    return h_flex().id(`acc-connect-${s.tool}`).h(31).flex_none().px(10).gap(10).rounded(8).items_center().cursor_pointer()
      .role("list_box_option").aria_selected(i === this.at).accessibility_label(text)
      .when(i === this.at, (el) => el.bg(t.selected).aria_active_descendant())
      .hover((st) => st.bg(t.hover))
      .on_click((_e, cx) => {
        this.at = i;
        this.openConnect(s.tool);
        cx.notify();
      })
      .child(icon("plus").size(14).text_color(t.muted))
      .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(t.foreground).child(text));
  }

  // The name step: the new home's name, where it goes or why it cannot, and
  // Log in.
  /** @param {Theme} t */
  nameStep(t) {
    const tool = TOOLS.find((s) => s.tool === this.connectTool);
    const input = this.names[tool.tool];
    const typed = input.value().trim();
    const failed = Boolean(this.nameMessage);
    const where = tilde(newAccount(tool.tool, typed || tool.connect.placeholder, home()).home);
    // The home can exist with no row: login.sh then sets it up only if it is empty.
    const help = this.nameMessage ?? `Logs in at ${where}, made if it does not exist`;
    return [
      h_flex().items_center()
        .child(div().flex_1().text_size(15).font_semibold().child(`Connect a ${tool.name} account`))
        .child(this.pill("acc-back", "Esc", "Back to the accounts", (cx) => {
          this.back();
          cx.notify();
        }, t)),
      div().pt(12).text_size(12.8).line_height("19px").text_color(t.muted)
        .child(`Herdr makes a new ${tool.name} home and opens a terminal to log in. Your browser opens to sign in.`),
      h_flex().pt(16).gap(8).items_center()
        .child(h_flex().flex_1().min_w(0).h(36).px(10).gap(8).items_center().rounded(9).border_1().bg(t.background)
          .border_color(failed ? t.blocked : this.nameFocused ? t.accent : t.input)
          .child(logo(this.agent(tool.tool), t))
          .child(Input.new(input).flex_1().h_full().text_size(13).text_color(t.foreground)
            .accessibility_label(`Name of the new ${tool.name} home`)))
        .child(Button.new("acc-connect-login").h(36).px(14).flex().items_center().rounded(9).text_size(12.5).font_medium()
          .disabled(!typed)
          .when(Boolean(typed), (el) => el.bg(t.solid).text_color(t.solid_foreground).cursor_pointer())
          .when(!typed, (el) => el.bg(t.hover).text_color(t.dim))
          .accessibility_label(`Log in to a new ${tool.name} home, ${where}`).on_click((_e, cx) => this.submitName(cx))
          .child("Log in")),
      div().pt(6).px(2).text_size(11.5).text_color(failed ? t.blocked : t.dim).truncate().child(help),
    ];
  }

  // A small button of the header, as the shipped dialogs' Esc. A disabled one
  // keeps its dim label on hover.
  /** @param {string} id @param {string} text @param {string} label @param {(cx: Context) => void} onClick @param {Theme} t */
  pill(id, text, label, onClick, t, disabled = false) {
    return Button.new(id).px(6).py(2).rounded(5).text_size(11).text_color(t.dim)
      .when(!disabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)))
      .focus((s) => s.bg(t.hover))
      .accessibility_label(label).on_click((_e, cx) => onClick(cx))
      .child(text);
  }

  // The list of accounts with its header.
  /** @param {Theme} t */
  accountList(t) {
    const now = Date.now() / 1000;
    const shown = sections(this.list, this.installed);
    this.rows = cursorRows(shown);
    this.at = Math.max(0, Math.min(this.at, this.rows.length - 1));
    const { children, cursorAt } = this.body(shown, t, now);
    // Bring the cursor's row into view when it moves.
    if (cursorAt >= 0 && cursorAt !== this.shown) this.scroll.scroll_to_item(cursorAt);
    this.shown = cursorAt;
    const anyDue = Boolean(this.list && !this.refreshing && this.list.some((a) => due(a, now)));
    const refreshLabel = this.refreshing ? "Refreshing…" : refreshTip(this.list ?? [], now);
    return [
      h_flex().items_center()
        .child(div().flex_1().text_size(15).font_semibold().child("Accounts"))
        .child(this.pill("acc-refresh", "Refresh", `Refresh. ${refreshLabel}`, (cx) => this.refresh(cx), t, !anyDue)
          .tooltip(refreshLabel))
        .child(this.pill("acc-esc", "Esc", "Close", () => this.close(), t)),
      ...(this.short ? [] : [div().pt(12).text_size(12.8).line_height("19px").text_color(t.muted)
        .child("Each tool's logged-in accounts and their limits. Usage refreshes when you open this, at most every 5 minutes per account.")]),
      // A scrollbar list scrolls only in a bounded box: the dialog's fixed height.
      v_flex().id("acc-list").flex_1().min_h(0).mt(8).pr(10).overflow_y_scrollbar().mode("always").track_scroll(this.scroll)
        .role("list_box").accessibility_label("Accounts")
        .children(children),
    ];
  }

  render() {
    const t = /** @type {Theme} */ (theme());
    const size = overlaySize(this.openingSize);
    this.openingSize ??= size;
    const narrow = size.width < 390, short = size.height < 260;
    // Reflow can move the selected row even when its index stays the same.
    if (this.connectTool || narrow !== this.narrow || short !== this.short) this.shown = null;
    this.narrow = narrow;
    this.short = short;
    return v_flex().id("accounts").track_focus(this.handle).on_key_down((e, cx) => this.onKey(e, cx))
      .size_full().min_h(0).p(this.short || this.narrow ? 6 : 18).bg(t.popover).text_color(t.foreground)
      .when(Boolean(this.connectTool), (el) => el.overflow_y_scrollbar())
      .children(this.connectTool ? this.nameStep(t) : this.accountList(t));
  }
}

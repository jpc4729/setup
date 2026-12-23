// Herdr 0.1.21's mods/sheet-side/agents.js, changed: "Grouped by checkout"
// (checkoutGroups in model.js) takes the place of "Grouped by space", and the
// agent order and the rail follow its rows. State icons and dots match
// repo-spaces. Each row is a tab stop (focus.js).
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { agents, terminals, panes, focused, spaces, machines, hc, home, run, shared, setAgentOrder, window, layoutOptions } from "herdr";
import { agentTree, checkoutGroups, checkoutsOf, rowText, stateWords } from "./model.js";
import { readyRows, reports, stateDetail, topStatus, urgency } from "./live.js";
import { terminalTitle } from "./place.js";
import { dot, logo, machineRows, number, stateIcon, symbol, total } from "./status.js";
import { RowFocus, RING } from "./focus.js";

/** @import { ClickEvent, Context } from "gpui-kit" */
/** @import { AgentInfo, PaneInfo, SpaceInfo, Status } from "herdr" */
/** @import { Helper, Terminal } from "./live.js" */
/** @import { Group, Item, Palette } from "./model.js" */
/** @typedef {{ pinned: boolean, accepted: boolean, visible: boolean }} PinRequest */
/** @typedef {{ s?: Status, status?: Status, at: number, since?: number }} Change */

export const groupedByCheckout = () => shared("agents.sort") === "grouped";

/** @param {AgentInfo[]} list @param {SpaceInfo[]} sp @param {PaneInfo[]} ps */
function labelsFor(list, sp, ps) {
  /** @type {Map<string, PaneInfo>} */
  const leads = new Map();
  for (const pane of ps) {
    if (!pane.terminal) continue;
    const lead = leads.get(pane.tab);
    if (!lead || (!lead.program?.agent && (pane.program?.agent || (!lead.focused && pane.focused)))) leads.set(pane.tab, pane);
  }
  const tabs = new Map(sp.flatMap(s => s.tabs).map(tab => [tab.id, tab]));
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const a of list) counts.set(a.tab, (counts.get(a.tab) ?? 0) + 1);
  /** @type {Map<string, string>} */
  const labels = new Map();
  for (const a of list) {
    const tab = tabs.get(a.tab);
    const many = counts.get(a.tab) > 1;
    const pane = leads.get(a.tab);
    const lead = many ? a : pane;
    const program = lead?.program?.name;
    const live = terminalTitle(lead?.title, many ? a.address : pane?.terminal);
    const telling = live && live !== program && live.toLowerCase() !== lead?.program?.key;
    const label = tab ? ((tab.name === program || !tab.named || many) && telling ? live : tab.name) : a.title || a.program?.name || "";
    labels.set(a.address, label);
  }
  return labels;
}

/** @param {string} address */
const machine = (address) => address.includes("/") ? address.split("/")[0] : null;

/** @param {string} address @param {string} [parent] */
const rowId = (address, parent) => parent ? `helper-${parent}-${address}` : `agent-${address}`;

/** @param {boolean} open */
const chevron = (open) => svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none();

/** @param {string} key */
function storedObject(key) {
  const raw = localStorage.getItem(key);
  if (!raw) return {};
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}

// Agent address -> helpers folded (true) or shown (false), as the person last chose. Read fresh
// each time: several copies of this mod share the store, and none may write over another's click.
/** @returns {Record<string, boolean>} */
const helperChoices = () => storedObject("helpers.folded");
/** @param {Record<string, boolean>} choices */
const saveHelperChoices = choices => localStorage.setItem("helpers.folded", JSON.stringify(choices));

const CHANGE_PREFIX = "agents.changed.";
const RETENTION = 30 * 86400000;

/** @param {string} address @returns {Change | null} */
function savedChange(address) {
  const entry = storedObject(CHANGE_PREFIX + address);
  return Number.isFinite(entry.at) ? entry : null;
}

// Split the old record once. A restart partway through must keep newer writes.
/** @param {boolean} persist @returns {Map<string, Change>} */
function loadChanges(persist) {
  /** @type {Record<string, Change>} */
  const old = storedObject("agents.changed");
  const entries = Object.entries(old).filter(([, entry]) => Number.isFinite(entry?.at));
  if (!persist) return new Map(entries);
  for (const [address, entry] of entries) {
    if (!savedChange(address)) localStorage.setItem(CHANGE_PREFIX + address, JSON.stringify(entry));
  }
  if (entries.length) localStorage.removeItem("agents.changed");
  return new Map();
}

export class AgentList {
  /** @param {Context} cx @param {boolean} persist */
  constructor(cx, persist) {
    this.persist = persist;
    this.idleOpen = localStorage.getItem("idle.open") === "true";
    /** @type {Set<string>} */
    this.folded = new Set();
    /** @type {Map<string, PinRequest>} */
    this.pendingPins = new Map();
    /** @type {Set<string>} */
    this.writingPins = new Set();
    /** @type {Set<string>} */
    this.restoringPins = new Set();
    this.focus = new RowFocus();
    /** @type {Map<string, string>} */
    this.agentRows = new Map();
    this.changed = loadChanges(persist);
    this.nextExpiry = 0;

    if (persist) cx.timer.every(30000, cx => { if (window()?.visible && agents().length) cx.notify(); });
  }

  /** @param {Terminal[]} all */
  restorePins(all) {
    const stored = localStorage.getItem("agents.pendingPins");
    if (!stored) return;
    /** @type {unknown} */
    let pins;
    try { pins = JSON.parse(stored); } catch { return; }
    if (!Array.isArray(pins) || !pins.length) return;

    const live = new Map(all.filter(terminal => terminal.state === "live").map(terminal => [terminal.address, terminal]));
    // The core's label is the confirmation, even if the write was sent earlier.
    const pending = pins.filter(address => {
      if (typeof address !== "string" || !address) return false;
      const terminal = live.get(address);
      if (!terminal || terminal.labels?.["herdr.pinned"]) {
        this.restoringPins.delete(address);
        return !terminal;
      }
      if (!this.restoringPins.has(address)) {
        this.restoringPins.add(address);
        run("terminal.pin", { terminal: address, pinned: true });
      }
      return true;
    });
    if (pending.length !== pins.length) localStorage.setItem("agents.pendingPins", JSON.stringify(pending));
  }

  /** @param {AgentInfo} agent @param {Context} cx */
  togglePin(agent, cx) {
    const request = this.pendingPins.get(agent.address);
    this.writePin(agent.address, !(request?.visible ? request.pinned : agent.pinned), cx);
  }

  /** @param {string} address @param {boolean} over @param {Context} cx */
  hoverPin(address, over, cx) {
    if (over) this.hovered = address;
    else if (this.hovered === address) this.hovered = null;
    cx.notify();
  }

  /** @param {Palette} t @param {AgentInfo} a */
  pinButton(t, a) {
    return div().id(`pin-${a.address}`).w(18).p(2).rounded(4).flex_none().text_color(t.dim).cursor_pointer()
      .hover(s => s.bg(t.hover).text_color(t.foreground))
      .tooltip(a.pinned ? "Unpin" : "Pin to the top")
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.togglePin(a, cx);
      })
      .child(svg(`mods/workspace-chrome/${a.pinned ? "pin-off" : "pin"}.svg`).size(13));
  }

  /** @param {string} address @param {boolean} pinned @param {Context} cx */
  writePin(address, pinned, cx) {
    const request = { pinned, accepted: false, visible: true };
    this.pendingPins.set(address, request);
    this.hovered = null;
    cx.notify();
    // The feedback can expire while an older request still holds up this one.
    cx.timer.after(4000, cx => {
      if (this.pendingPins.get(address) !== request) return;
      request.visible = false;
      if (request.accepted) this.pendingPins.delete(address);
      cx.notify();
    });

    // Use the same core label as terminal.pin, with a result we can check.
    // Serialize clicks on one row so a slow pin cannot overwrite a newer unpin.
    if (this.writingPins.has(address)) return;
    this.writingPins.add(address);
    cx.spawn(async cx => {
      try {
        for (let next = this.pendingPins.get(address); next; next = this.pendingPins.get(address)) {
          let accepted = false;
          try {
            const result = await hc(["label", address, `herdr.pinned=${next.pinned ? "1" : ""}`]);
            accepted = result.code === 0;
          } catch {}
          if (this.pendingPins.get(address) !== next) continue;
          if (accepted && next.visible) next.accepted = true;
          else this.pendingPins.delete(address);
          cx.notify();
          break;
        }
      } finally {
        this.writingPins.delete(address);
      }
    });
  }

  /** @param {AgentInfo[]} list @param {number} now */
  track(list, now) {
    let dirty = false;
    for (const a of list) {
      const status = a.status === "done" ? "idle" : a.status;
      const previous = this.changed.get(a.address);
      if ((previous?.s ?? previous?.status) === status && previous?.since === a.since) continue;
      // Another window may already have timed this transition, or seen a
      // later report from the same terminal while this window was hidden.
      const current = savedChange(a.address);
      const unchanged = (current?.s ?? current?.status) === status;
      if (current && (current.at > now || (unchanged && (a.since == null || a.since === current.since)) ||
        (a.since != null && current.since != null && a.since < current.since))) {
        this.changed.set(a.address, current);
        continue;
      }
      // Done and idle share priority. Keep the first change time, but
      // remember the newest report so a delayed window cannot undo it.
      const entry = { s: status, at: unchanged ? current.at : now, since: a.since };
      if (this.persist) localStorage.setItem(CHANGE_PREFIX + a.address, JSON.stringify(entry));
      this.changed.set(a.address, entry);
      dirty = true;
    }
    if (!dirty || !this.persist) return;
    const addresses = new Set(list.map(a => a.address));
    for (const [address, entry] of this.changed) {
      if (addresses.has(address)) continue;
      this.changed.delete(address);
      this.nextExpiry = Math.min(this.nextExpiry, entry.at + RETENTION);
    }
    if (now <= this.nextExpiry) return;
    return this.expire(addresses, now);
  }

  // Only scan history when an absent agent could be due. Recheck the shared
  // store before dropping its fold, even if this window has never seen it.
  /** @param {Set<string>} addresses @param {number} now */
  expire(addresses, now) {
    this.nextExpiry = now + RETENTION;
    const expired = [];
    const count = localStorage.length;
    for (let i = 0; i < count; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(CHANGE_PREFIX)) continue;
      const address = key.slice(CHANGE_PREFIX.length);
      if (addresses.has(address)) continue;
      const entry = savedChange(address);
      if (!entry || now > entry.at + RETENTION) expired.push(key);
      else this.nextExpiry = Math.min(this.nextExpiry, entry.at + RETENTION);
    }
    for (const key of expired) localStorage.removeItem(key);
    const choices = helperChoices();
    const stale = Object.keys(choices).filter(a => !addresses.has(a) && !savedChange(a));
    if (stale.length) { for (const a of stale) delete choices[a]; saveHelperChoices(choices); }
    return choices;
  }

  /**
   * @param {Palette} t
   * @param {Item} item
   * @param {string} label
   * @param {boolean} rail
   * @param {boolean} byPriority
   * @param {boolean} folded
   * @param {boolean} forced
   */
  row(t, { agent: a, kids: members, state }, label, rail, byPriority, folded, forced) {
    /** @param {ClickEvent} _e @param {Context} cx */
    const toggle = (_e, cx) => {
      cx.stop_propagation();
      saveHelperChoices({ ...helperChoices(), [a.address]: !folded });
      cx.notify();
    };
    const { app, ageText, reason } = this.report(a.address, a.status);
    const text = rowText({ label, programName: app, status: a.status, ageText, reason, place: this.places.get(a.address), grouped: !byPriority && !a.pinned, pinned: a.pinned });
    const helperStatus = topStatus(members);
    const children = members.length ? `${total(members.length, "sub-agent")} · ${stateDetail(helperStatus)}` : null;
    const tip = [text.tip, machine(a.address), this.paths.get(a.address), children].filter(Boolean).join("\n");
    const id = rowId(a.address);
    const show = () => run("pane.focus", { pane: a.pane });
    const row = h_flex().id(id).h(26).gap(5).rounded(7).flex_none().items_center().text_size(12)
      .role("button").accessibility_label(tip).tooltip(tip)
      .when(a.focused, el => el.bg(t.selected))
      .when(!a.focused, el => el.hover(s => s.bg(t.hover))).cursor_pointer()
      .on_click(show);
    if (rail) {
      row.gap(2).child(stateIcon(state)).child(logo(a.program, t.muted, 12)).child(dot(state));
      return h_flex().flex_none().justify_center().child(this.focus.focusable(row, id, { activate: show }, t, tip));
    }
    row.pl(8 - RING).pr(2 - RING)
      .on_hover((over, cx) => this.hoverPin(a.address, over, cx))
      .child(div().id(`agent-icon-${a.address}`).flex_none().child(stateIcon(a.status))
        .when(members.length > 0 && !forced, el => el.on_click(toggle)))
      .child(logo(a.program, t.muted))
      .child(h_flex().flex_1().min_w(0).items_center().gap(6)
        .child(div().min_w(0).truncate().text_color(a.status === "idle" && !a.focused ? t.muted : t.foreground).child(text.title))
        .when(Boolean(text.secondary), el => el.child(div().min_w(0).max_w(120).truncate().text_color(t.dim).child(text.secondary))))
      .when(members.length > 0, el => el.child(h_flex().id(`helper-fold-${a.address}`).gap(3).flex_none().items_center()
        .text_color(t.foreground).bg("#FFFFFF0D").h(19).px(4).rounded(5)
        .when(!forced, btn => btn.cursor_pointer()
          .hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click(toggle))
        .tooltip(forced ? children : `${folded ? "Show" : "Hide"} ${children}`)
        .child(stateIcon(helperStatus)).child(number(members.length)).child(chevron(!folded))))
      .child(dot(a.status))
      .child(this.hovered === a.address ? this.pinButton(t, a) : div().w(18).flex_none());
    return this.focus.focusable(row, id, { activate: show }, t, tip);
  }

  /**
   * @param {Palette} t
   * @param {string} parent
   * @param {Helper} helper
   * @param {string | null} shown
   * @param {AgentInfo} pinned
   */
  subRow(t, parent, { terminal: k, pane, title: name, workbench, status, lines }, shown, pinned) {
    const id = rowId(k.address, parent);
    const { app, ageText, reason } = this.report(k.address, status, !pane);
    const where = pane?.cwd || k.cwd || this.paths.get(parent) || this.places.get(parent)?.label;
    const tip = [name, workbench, pane?.program?.name || app, machine(k.address), where, pane?.branch, stateDetail(status, ageText, reason)].filter(Boolean).join(" · ");
    const show = () => run(pane ? "pane.focus" : "terminal.peek", { terminal: k.address });
    // As in Spaces, limit the visible tree lines so the state and pin always fit.
    const row = h_flex().id(id).h(26).pl(11 - RING).pr(2 - RING).gap(5).rounded(7).flex_none().items_center().text_size(11.5)
      .role("button").tooltip(tip).accessibility_label(tip)
      .when(k.address === shown, el => el.bg(t.selected)).when(k.address !== shown, el => el.hover(s => s.bg(t.hover))).cursor_pointer()
      .on_click(show)
      .children(lines.slice(-3).map((line, i, visible) => div().self_start().mt(-4).w(9).h(17).flex_none()
        .when(i < visible.length - 1, el => el.mr(3))
        .when(Boolean(line), el => el.border_l(1.5).border_color(t.input))
        .when(line === "└" || line === "├", el => el.border_b(1.5).rounded_bl(6))))
      .child(stateIcon(status))
      .child(logo(pane?.program ?? k.program, t.muted))
      .child(div().flex_1().min_w(0).truncate().text_color(k.address === shown ? t.foreground : t.muted).child(name))
      .child(dot(status))
      .when(Boolean(pinned), el => el.on_hover((over, cx) => this.hoverPin(k.address, over, cx)))
      .child(pinned && this.hovered === k.address ? this.pinButton(t, pinned) : div().w(18).flex_none());
    return this.focus.focusable(row, id, { activate: show }, t, tip);
  }

  /** @param {Palette} t @param {boolean} rail */
  rows(t, rail) {
    const all = /** @type {Terminal[]} */ (terminals());
    const ready = readyRows(machines(), spaces(), panes(), all, agents());
    if (this.persist) this.restorePins(ready.terminals);
    const unavailable = machineRows(ready.offline, rail, t);
    const list = ready.agents.map(agent => {
      const request = this.pendingPins.get(agent.address);
      if (!request?.visible) return agent;
      if (request.accepted && agent.pinned === request.pinned) {
        this.pendingPins.delete(agent.address);
        return agent;
      }
      return { ...agent, pinned: request.pinned };
    });
    const ps = ready.panes;
    this.paths = new Map(ps.map((p) => [p.terminal, p.cwd]));
    this.report = reports(list, ready.terminals);
    const { items: top, summary } = agentTree(list, ps, ready.terminals, rail);
    this.summary = summary;
    const now = Date.now();
    let choices = this.track(list, now);
    const byPriority = !groupedByCheckout();
    if (byPriority) top.sort((a, b) => urgency(b.state) - urgency(a.state)
      || this.changed.get(b.agent.address).at - this.changed.get(a.agent.address).at
      || b.agent.seq - a.agent.seq);
    const pinned = top.filter(item => item.agent.pinned);
    const rest = top.filter(item => !item.agent.pinned);

    // agent.next and agent.prev follow the rows as shown, so take the order after grouping.
    const places = checkoutsOf(list, ready.spaces, ps, home());
    this.places = places;
    const checkouts = byPriority ? [] : checkoutGroups(rest, places);
    const ordered = [...pinned, ...(byPriority ? rest : checkouts.flatMap(({ members }) => members))];
    // Kept agents remain navigation targets under their parent. On the rail
    // each already has a row of its own. Raw children have no agent pane.
    this.agentRows.clear();
    for (const { agent, kids } of ordered) {
      this.agentRows.set(agent.address, rowId(agent.address));
      if (rail) continue;
      for (const { terminal } of kids) {
        if (places.has(terminal.address)) this.agentRows.set(terminal.address, rowId(terminal.address, agent.address));
      }
    }
    setAgentOrder([...this.agentRows.keys()]);
    const titles = labelsFor(list, ready.spaces, ps);
    if (rail) return [...ordered.map(item =>
      this.row(t, item, titles.get(item.agent.address), true, byPriority, true, false)), ...unavailable];
    const shown = focused()?.agent;
    const pinnedByAddress = new Map(list.filter(a => a.pinned).map(a => [a.address, a]));
    /** @type {Group[]} */
    const groups = pinned.length ? [{ id: "pinned", label: "Pinned", members: pinned }] : [];
    if (!byPriority) groups.push(...checkouts);
    else for (const item of rest) {
      const section = item.state ?? "idle";
      const id = `status-${section}`;
      if (groups.at(-1)?.id === id) groups.at(-1).members.push(item);
      else groups.push({ id, label: stateWords(section), members: [item], state: section });
    }
    /** @type {boolean} */
    let foldByDefault;
    const grouped = groups.flatMap(({ id, label, members, state, isCheckout }) => {
      const idle = state === "idle";
      const open = idle ? this.idleOpen : !this.folded.has(id);
      const top = topStatus(members.map(({ state }) => ({ status: state })));
      const count = members.reduce((sum, m) => sum + m.kids.length, 0);
      const tip = [label, total(members.length, "session"), total(count, "sub-agent"), stateDetail(top)].join(" · ");
      const key = `agent-section-${id}`;
      /** @param {Context} cx */
      const toggle = (cx) => {
        if (idle) {
          this.idleOpen = !open;
          if (this.persist) localStorage.setItem("idle.open", String(this.idleOpen));
        } else if (open) this.folded.add(id);
        else this.folded.delete(id);
        cx.notify();
      };
      const selected = !open && members.some(({ agent, kids }) => agent.focused || kids.some((k) => k.terminal.address === shown));
      const header = h_flex().id(key).mt(4).h(26).pl(6 - RING).pr(2 - RING).gap(5).flex_none().items_center().text_size(12)
        .role("button").tooltip(tip).accessibility_label(tip).text_color(t.foreground)
        .rounded(7).when(selected, el => el.bg(t.selected)).when(!selected, el => el.hover(s => s.bg(t.hover))).cursor_pointer()
        .on_click((_e, cx) => toggle(cx))
        .child(chevron(open).text_color(t.muted))
        .when(!state, el => el.child(symbol(isCheckout ? "git-branch" : "folder").text_color("#A3A5A7")))
        .child(div().flex_1().min_w(0).font_medium().truncate().child(label))
        .when(!open, el => el.child(stateIcon(top)).child(number(members.length)).child(dot(top)).child(div().w(18).flex_none()));
      this.focus.focusable(header, key, { activate: toggle, fold: (folded, cx) => { if (folded === open) toggle(cx); } }, t, tip);
      return [header, ...(open ? members.flatMap(item => {
        const { agent: a, kids } = item;
        const forced = kids.some(k => k.status === "blocked");
        // Until the person chooses, the layout's option decides; a helper that needs you always shows.
        let folded = false;
        if (kids.length && !forced) {
          choices ??= helperChoices();
          folded = choices[a.address] ?? (foldByDefault ??= layoutOptions().helpers === "folded");
        }
        return [this.row(t, item, titles.get(a.address), false, byPriority, folded, forced),
          ...(folded ? [] : kids.map(k => this.subRow(t, a.address, k, shown, pinnedByAddress.get(k.terminal.address))))];
      }) : [])];
    });
    return [...grouped, ...unavailable];
  }
}

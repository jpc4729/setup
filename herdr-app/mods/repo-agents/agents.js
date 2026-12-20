// Herdr 0.1.21's mods/sheet-side/agents.js, changed: "Grouped by checkout"
// (checkoutGroups in model.js) takes the place of "Grouped by space", and the
// agent order and the rail follow its rows. A row has repo-spaces' lanes: the
// state glyph (glyph), the logo, the name without its checkout's branch or
// folder, then in Priority and Pinned the checkout, and the time in its state
// (rowText in model.js); each row is a tab stop (focus.js).
import { div, image, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { agents, terminals, panes, focused, spaces, hc, home, run, shared, setAgentOrder, window, layoutOptions } from "herdr";
import { checkoutGroups, checkoutsOf, rowText, enteredAt, stateWords, icon, tone } from "./model.js";
import { RowFocus, RING } from "./focus.js";

/** @import { ClickEvent, Context } from "gpui-kit" */
/** @import { AgentInfo, PaneInfo, Program, Status, TerminalSelectionState } from "herdr" */
/** @import { Checkout, Group, Palette } from "./model.js" */
/** @typedef {TerminalSelectionState & { address: string, parent?: string, state: string, labels?: Record<string, string>, name?: string, template?: string, program?: Program, status: Status | "error" }} Terminal */
/** @typedef {{ terminal: Terminal, status: Status, lines: string[] }} Helper */
/** @typedef {{ label: string, detail: string | null, key: string }} Label */
/** @typedef {{ pinned: boolean, accepted: boolean, visible: boolean }} PinRequest */
/** @typedef {{ s?: Status, status?: Status, at: number }} Change */

const rank = { blocked: 4, done: 3, working: 2, idle: 1 };
/** @param {Status | null} status */
const urgency = status => rank[status] ?? 0;
/** @param {Status[]} statuses @returns {Status | null} */
const mostUrgent = statuses => statuses.reduce((top, next) => urgency(next) > urgency(top) ? next : top, null);
export const groupedByCheckout = () => shared("agents.sort") === "grouped";

// Keep the same title rules as the shipped Agents list.
/** @param {string} s */
const clean = s => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

/** @param {AgentInfo[]} list */
function labelsFor(list) {
  /** @type {Map<string, PaneInfo>} */
  const leads = new Map();
  for (const pane of panes()) {
    if (!pane.terminal) continue;
    const lead = leads.get(pane.tab);
    if (!lead || (!lead.program?.agent && (pane.program?.agent || (!lead.focused && pane.focused)))) leads.set(pane.tab, pane);
  }
  const tabs = new Map(spaces().flatMap(s => s.tabs).map(tab => [tab.id, tab]));
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const a of list) counts.set(a.tab, (counts.get(a.tab) ?? 0) + 1);
  /** @type {Map<string, Label>} */
  const labels = new Map();
  /** @type {Map<string, number>} */
  const seen = new Map();
  for (const a of list) {
    const tab = tabs.get(a.tab);
    const many = counts.get(a.tab) > 1;
    const pane = leads.get(a.tab);
    const lead = many ? a : pane;
    const program = lead?.program?.name;
    const live = clean(lead?.title);
    const path = /^[~/]|^[A-Za-z]:\\/.test((lead?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
    const telling = live && live !== (many ? a.address : pane?.terminal) && live !== program && !path && !live.includes("@") && live.toLowerCase() !== lead?.program?.key;
    const label = tab ? ((tab.name === program || !tab.named || many) && telling ? live : tab.name) : a.title || a.program?.name || "";
    const detail = /^\d+$/.test(label) ? null : label;
    const key = JSON.stringify([a.space_name, detail]);
    seen.set(key, (seen.get(key) ?? 0) + 1);
    labels.set(a.address, { label, detail, key });
  }
  for (const entry of labels.values()) {
    if (entry.detail === null && seen.get(entry.key) > 1) entry.detail = entry.label;
  }
  return labels;
}

/** @param {number} ms */
function age(ms) {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

/** @param {Program} program @param {number} size @param {Palette} t */
function appIcon(program, size, t) {
  if (!program?.icon) return null;
  return program.tint
    ? svg(program.icon).size(size).flex_none().text_color(t.foreground)
    : image(program.icon).size(size).flex_none();
}

// repo-spaces' state glyph in its 12 px lane.
/** @param {Palette} t @param {Status} status */
const glyph = (t, status) => div().flex_none().w(12).text_color(tone(t, status)).child(icon(status));
// A blank of the logo's width keeps titles in line, as in repo-spaces.
/** @param {Program} program @param {Palette} t */
const logo = (program, t) => appIcon(program, 13, t) ?? div().w(13).flex_none();

// Agent address -> helpers folded (true) or shown (false), as the person last chose. Read fresh
// each time: several copies of this mod share the store, and none may write over another's click.
/** @returns {Record<string, boolean>} */
function helperChoices() {
  try {
    const value = JSON.parse(localStorage.getItem("helpers.folded") ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}
/** @param {Record<string, boolean>} choices */
const saveHelperChoices = choices => localStorage.setItem("helpers.folded", JSON.stringify(choices));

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
    try {
      /** @type {Record<string, Change>} */
      this.changed = JSON.parse(localStorage.getItem("agents.changed") ?? "{}");
    }
    catch { this.changed = {}; }
    if (!this.changed || typeof this.changed !== "object" || Array.isArray(this.changed)) this.changed = {};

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
      const previous = this.changed[a.address];
      if ((previous?.s ?? previous?.status) === status) continue;
      this.changed[a.address] = { s: status, at: now };
      dirty = true;
    }
    if (!dirty) return;
    const addresses = new Set(list.map(a => a.address));
    for (const [address, entry] of Object.entries(this.changed)) {
      if (!addresses.has(address) && now - entry.at > 30 * 86400000) {
        delete this.changed[address];
      }
    }
    // A fold outlives its agent only as long as the agent's age record does.
    if (this.persist) {
      const choices = helperChoices();
      const stale = Object.keys(choices).filter(a => !addresses.has(a) && !(a in this.changed));
      if (stale.length) { for (const a of stale) delete choices[a]; saveHelperChoices(choices); }
    }
    if (this.persist) localStorage.setItem("agents.changed", JSON.stringify(this.changed));
  }

  /**
   * @param {Palette} t
   * @param {AgentInfo} a
   * @param {Label} title
   * @param {Helper[]} members
   * @param {number} now
   * @param {boolean} byPriority
   * @param {boolean} folded
   * @param {boolean} forced
   * @param {Checkout} place
   */
  row(t, a, { label }, members, now, byPriority, folded, forced, place) {
    /** @param {ClickEvent} _e @param {Context} cx */
    const toggle = (_e, cx) => {
      cx.stop_propagation();
      saveHelperChoices({ ...helperChoices(), [a.address]: !folded });
      cx.notify();
    };
    const duration = age(now - enteredAt(a.since, this.changed[a.address].at));
    const machine = a.address.includes("/") ? a.address.split("/")[0] : null;
    const text = rowText({ label, programName: a.program?.name, status: a.status, ageText: duration, place, grouped: !byPriority && !a.pinned, pinned: a.pinned });
    const helperStatus = mostUrgent(members.map(kid => kid.status));
    const id = `agent-${a.address}`;
    const show = () => run("pane.focus", { pane: a.pane });
    const row = h_flex().id(id).h(26).px(8 - RING).gap(6).rounded(6).flex_none().items_center().text_size(12)
      .role("button").accessibility_label(text.said)
      .when(a.focused, el => el.bg(t.selected))
      .hover(s => s.bg(t.hover)).cursor_pointer()
      .tooltip(text.tip)
      .on_hover((over, cx) => {
        if (over) this.hovered = a.address;
        else if (this.hovered === a.address) this.hovered = null;
        cx.notify();
      })
      .on_click(show)
      .child(glyph(t, a.status))
      .child(div().id(`agent-icon-${a.address}`).flex_none().child(logo(a.program, t))
        .when(members.length > 0 && !forced, el => el.on_click(toggle)))
      .child(h_flex().flex_1().min_w(0).items_center().gap(6)
        .child(div().min_w(0).truncate().text_color(a.status === "idle" && !a.focused ? t.muted : t.foreground).child(text.title))
        .when(Boolean(text.secondary), el => el.child(div().min_w(0).max_w(120).truncate().text_color(t.dim).child(text.secondary))))
      .when(Boolean(machine), el => el.child(div().text_size(10).text_color(t.dim).child(machine)))
      .when(members.length > 0, el => el.child(h_flex().id(`helper-fold-${a.address}`).gap(2).flex_none().items_center()
        .text_size(11.5).text_color(folded ? t[helperStatus] ?? t.dim : t.dim)
        .when(!forced, btn => btn.h(18).px(3).rounded(4).cursor_pointer()
          .hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click(toggle).tooltip(folded ? "Show helpers" : "Hide helpers"))
        .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11))
        .when(folded, btn => btn.child(String(members.length)))))
      .when(this.hovered === a.address, el => el.child(
        div().id(`pin-${a.address}`).p(2).rounded(4).flex_none().text_color(t.dim).cursor_pointer()
          .hover(s => s.bg(t.hover).text_color(t.foreground))
          .tooltip(a.pinned ? "Unpin" : "Pin to the top")
          .on_click((_e, cx) => {
            cx.stop_propagation();
            this.togglePin(a, cx);
          })
          .child(svg(`mods/workspace-chrome/${a.pinned ? "pin-off" : "pin"}.svg`).size(13))))
      .when(this.hovered !== a.address, el => el.child(div().flex_none().text_size(11.5)
        .text_color(a.status === "blocked" || a.status === "done" ? t[a.status] : t.dim).child(duration)));
    return this.focus.focusable(row, id, { activate: show }, t);
  }

  /**
   * @param {Palette} t
   * @param {string} parent
   * @param {Helper} helper
   * @param {string | null} shown
   * @param {Map<string, Status>} listed
   */
  subRow(t, parent, { terminal: k, status, lines }, shown, listed) {
    const id = `helper-${parent}-${k.address}`;
    const name = k.name || k.template || k.program?.name || k.address;
    const show = () => run(listed.has(k.address) ? "pane.focus" : "terminal.peek", { terminal: k.address });
    // As repo-spaces' kidRow: the first tree line under the parent's glyph, and each level 18 px.
    const row = h_flex().id(id).h(26).pl(11 - RING).pr(8 - RING).gap(6).rounded(6).flex_none().items_center().text_size(11.5)
      .role("button").accessibility_label(`${name}, ${stateWords(status).toLowerCase()}`)
      .when(k.address === shown, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).cursor_pointer()
      .on_click(show)
      .children(lines.map((line, i) => div().self_start().mt(-4).w(9).h(17).flex_none()
        .when(i < lines.length - 1, el => el.mr(3))
        .when(Boolean(line), el => el.border_l(1.5).border_color(t.input))
        .when(line === "└" || line === "├", el => el.border_b(1.5).rounded_bl(6))))
      .child(glyph(t, status))
      .child(logo(k.program, t))
      .child(div().flex_1().min_w(0).truncate().text_color(k.address === shown ? t.foreground : t.muted).child(name));
    return this.focus.focusable(row, id, { activate: show }, t);
  }

  /** @param {Palette} t @param {boolean} rail */
  rows(t, rail) {
    const all = /** @type {Terminal[]} */ (terminals());
    if (this.persist) this.restorePins(all);
    const list = agents().map(agent => {
      const request = this.pendingPins.get(agent.address);
      if (!request?.visible) return agent;
      if (request.accepted && agent.pinned === request.pinned) {
        this.pendingPins.delete(agent.address);
        return agent;
      }
      return { ...agent, pinned: request.pinned };
    });
    const listed = new Map(list.map(a => [a.address, a.status]));
    /** @type {Map<string, Terminal[]>} */
    const families = new Map();
    for (const k of all) {
      if (!k.parent || k.state !== "live") continue;
      if (!families.has(k.parent)) families.set(k.parent, []);
      families.get(k.parent).push(k);
    }
    /** @param {string} parent @param {string[]} lead @returns {Helper[]} */
    const tree = (parent, lead = []) => {
      const members = families.get(parent) ?? [];
      return members.flatMap((k, i) => {
        const last = i === members.length - 1;
        const status = listed.get(k.address) ?? (k.status === "error" ? "blocked" : k.status === "done" ? "idle" : k.status);
        return [{ terminal: k, status, lines: [...lead, last ? "└" : "├"] }, ...tree(k.address, [...lead, last ? "" : "│"])];
      });
    };
    const helpers = new Map(list.map(a => [a.address, tree(a.address)]));
    const nested = new Set([...helpers.values()].flatMap(ks => ks.map(k => k.terminal.address)));
    /** @param {AgentInfo} a */
    const status = a => mostUrgent([a.status, ...helpers.get(a.address).map(k => k.status === "done" ? "idle" : k.status)]);
    const now = Date.now();
    this.track(list, now);
    const top = list.filter(a => rail || a.pinned || !nested.has(a.address)).map(a => ({ agent: a, state: status(a) }));
    const byPriority = !groupedByCheckout();
    if (byPriority) top.sort((a, b) => urgency(b.state) - urgency(a.state)
      || this.changed[b.agent.address].at - this.changed[a.agent.address].at
      || b.agent.seq - a.agent.seq);
    const pinned = top.filter(item => item.agent.pinned);
    const rest = top.filter(item => !item.agent.pinned);

    // agent.next and agent.prev follow the rows as shown, so take the order after grouping.
    const places = checkoutsOf(list, spaces(), panes(), home());
    const checkouts = byPriority ? [] : checkoutGroups(rest, places);
    const ordered = [...pinned, ...(byPriority ? rest : checkouts.flatMap(({ members }) => members))];
    setAgentOrder(ordered.map(({ agent }) => agent.address));
    // A fixed cell centered in the rail: the rail is wider where window buttons sit above it.
    if (rail) return ordered.map(({ agent: a }, i) => h_flex().flex_none().justify_center().child(h_flex().id(`agent-${a.address}`).w(36).h(26).px(1).gap(3)
      .rounded(6).flex_none().items_center().when(a.focused, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
      .tooltip(`${a.space_name} · ${a.tab_name}`).on_click(() => run("pane.focus", { pane: a.pane }))
      .child(h_flex().flex_1().min_w(0).justify_end().child(appIcon(a.program, 15, t) ?? div().text_color(a.focused ? t.foreground : t.muted).child(String(i + 1))))
      .child(glyph(t, a.status))));

    const titles = labelsFor(ordered.map(({ agent }) => agent));
    const shown = focused()?.agent;
    /** @type {Group[]} */
    const groups = pinned.length ? [{ id: "pinned", label: "Pinned", members: pinned }] : [];
    if (!byPriority) groups.push(...checkouts);
    else for (const item of rest) {
      const section = item.state ?? "idle";
      const id = `status-${section}`;
      if (groups.at(-1)?.id === id) groups.at(-1).members.push(item);
      else groups.push({ id, label: stateWords(section), members: [item], state: section });
    }
    return groups.flatMap(({ id, label, members, state }) => {
      const idle = state === "idle";
      const open = idle ? this.idleOpen : !this.folded.has(id);
      const top = mostUrgent(members.map(({ agent }) => agent.status));
      const header = h_flex().id(`agent-section-${id}`).mt(4).h(26).px(8).gap(7).flex_none().items_center().text_size(11.5)
        .text_color(idle ? t.muted : t[state] ?? t.dim).child(div().font_medium().truncate().child(label))
        .when(byPriority || !open, el => el.child(div().text_color(t.dim).child(String(members.length))))
        .rounded(7).hover(s => s.bg(t.hover)).cursor_pointer()
        .on_click((_e, cx) => {
          if (idle) {
            this.idleOpen = !open;
            if (this.persist) localStorage.setItem("idle.open", String(this.idleOpen));
          } else if (open) this.folded.add(id);
          else this.folded.delete(id);
          cx.notify();
        })
        .child(div().flex_1())
        .when(!open && !byPriority && top && top !== "idle", el => el.child(glyph(t, top)))
        .when(!open || idle, el => el.child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(13).text_color(t.dim)));
      const choices = helperChoices();
      return [header, ...(open ? members.flatMap(({ agent: a }) => {
        const kids = helpers.get(a.address);
        const forced = kids.some(k => k.status === "blocked");
        // Until the person chooses, the layout's option decides; a helper that needs you always shows.
        const folded = (choices[a.address] ?? layoutOptions().helpers === "folded") && !forced;
        return [this.row(t, a, titles.get(a.address), kids, now, byPriority, folded, forced, places.get(a.address)),
          ...(folded ? [] : kids.map(k => this.subRow(t, a.address, k, shown, listed)))];
      }) : [])];
    });
  }
}

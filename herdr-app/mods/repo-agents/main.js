// The Agents section of the workbench layout: a fork of Herdr 0.1.21's shipped
// `agents` part of mods/sheet-side (its main.js, agents.js and sidebar.js) and of
// the sort popup in its mods/agents/main.js, under the Apache License 2.0 in
// LICENSE. Changed: "Grouped by checkout" takes the place of "Grouped by space",
// with one group per live folder as repo-spaces places sessions (checkoutGroups
// in model.js), so spaces that share a name, such as `.dotfiles` or `main`, no
// longer repeat their header; this file keeps only the agents part and that
// popup. It keeps the shared `agents.sort` value `grouped`, so the choice holds
// across layouts. Rows follow repo-spaces' lanes (row and subRow in
// agents.js, rowText in model.js) and are tab stops that pane.go reaches, as the
// mod is "focusable" (focus.js); the sort button
// has a 14 px icon, the button role and its mode in its label, and sits where
// repo-spaces' header button does (HEADER_RIGHT); the section turns into the
// rail below 200 px, as Spaces and Vitals do (railed in layout.js). Keep the rest
// as shipped so Herdr updates port by diff.
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, checking, closeOverlay, layout, nextCommand, openOverlay, props, setShared, settings, shared, theme } from "herdr";
import { AgentList, groupedByCheckout } from "./agents.js";
import { railed, HEADER_RIGHT } from "./model.js";
import { number, total } from "./status.js";
import { popupSize } from "./popup.js";
import { toggleSidebar } from "./sidebar.js";
import { SidebarWidth } from "./layout.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { Palette } from "./model.js" */

// From mods/sheet-side/menus.js.
/** @param {string} name @param {number} size */
const icon = (name, size) => svg(`mods/workspace-chrome/${name}.svg`).size(size).flex_none();

// From mods/agents/main.js.
const SORTS = [
  { id: "priority", label: "Priority", icon: "clock" },
  { id: "grouped", label: "Grouped by checkout", icon: "layers" },
];
const sortOf = () => SORTS.find((s) => s.id === shared("agents.sort")) ?? SORTS[0];

export default class RepoAgents extends View {
  sidebar = new SidebarWidth(layout, settings);

  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    if (props()?.sortMenu) return;
    this.agents = new AgentList(cx, !checking());
    if (checking()) return;
    // pane.go moved onto this copy, or its popup closed: the shown agent's row may take the keyboard.
    cx.spawn(async (cx) => {
      for (;;) {
        if (await nextCommand() !== "focus") continue;
        const shown = agents().find(a => a.focused);
        this.agents.focus.focusCommand(shown && this.agents.agentRows.get(shown.address));
        cx.notify();
      }
    });
  }

  /** @param {Palette} t @param {string} id @param {string} glyph @param {string} label @param {() => void} action */
  button(t, id, glyph, label, action) {
    return h_flex().id(id).size(26).flex_none().items_center().justify_center().rounded(7)
      .text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().tooltip(label)
      .role("button").accessibility_label(label)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(action).child(icon(glyph, 14));
  }

  // "Agents 12": the window has no status row to count them. Grouped by checkout, no
  // "Needs you" group says how many need you, so the heading does.
  /** @param {Palette} t */
  agentsTitle(t) {
    const { count, totals } = this.agents.summary;
    const needs = groupedByCheckout() ? totals.blocked : 0;
    return h_flex().gap(6).items_center().child("Agents")
      .when(count > 0, el => el.child(div().id("agent-total").tooltip(total(count, "session")).accessibility_label(total(count, "session")).child(number(count))))
      .when(needs > 0, el => el.child(div().text_color(t.blocked).child(`${needs} ${needs === 1 ? "needs" : "need"} you`)));
  }

  /** @param {Palette} t @param {Element} title */
  heading(t, title) {
    return h_flex().h(30).flex_none().px(8).items_center().justify_between()
      .text_size(11.5).font_medium().text_color(t.dim).child(title);
  }

  /** @param {Palette} t @param {boolean} narrow */
  agentList(t, narrow) {
    const rows = this.agents.rows(t, narrow);
    const grouped = groupedByCheckout();
    const sort = this.button(t, "sheet-agent-sort", grouped ? "layers" : "clock",
      `Sort agents: ${grouped ? "Grouped by checkout" : "Priority"}`,
      () => {
        this.agents.focus.overlayOpening();
        openOverlay({ mod: "repo-agents", kind: "popup", ...popupSize(200, 140), props: { sortMenu: true } });
      });
    return v_flex().size_full().min_h(0).text_size(13)
      .on_key_down((e, cx) => this.agents.focus.keyMoved(e, cx))
      .when(!narrow, el => el.child(this.heading(t, this.agentsTitle(t)).pl(16).pr(HEADER_RIGHT).mt(6).child(sort)))
      .when(!narrow && !this.agents.summary.count, el => el.child(div().px(16).text_size(12).line_height("18px").text_color(t.dim)
        .tooltip("Older versions and agents inside tmux may not report it.")
        .child("Agents show up here once they report their status.")))
      .child(v_flex().id("sheet-agents").flex_1().min_h(0).px(narrow ? 0 : 8)
        .overflow_y_scrollbar().mode("hover").children(rows))
      .when(narrow, el => el.child(h_flex().h(28).flex_none().items_center().justify_center()
        .child(div().id("sheet-agents-expand").text_color(t.dim).hover(s => s.text_color(t.foreground)).tooltip("Expand sidebar")
          .on_click(() => toggleSidebar({ expandOnly: true })).child("»"))));
  }

  // From mods/agents/main.js.
  /** @param {Palette} t */
  sortMenu(t) {
    const on = sortOf().id;
    return v_flex().id("agent-sort-menu")
      .w_full().min_h(0).overflow_y_scrollbar()
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .child(div().px(8).pt(4).pb(6).text_size(11).text_color(t.dim).child("Sort agents"))
      .children(SORTS.map((s) => h_flex()
        .id(`sort-${s.id}`)
        .h(31).flex_none()
        .px(8)
        .gap(9)
        .rounded(7)
        .items_center()
        .text_color(t.foreground)
        .hover((el) => el.bg(t.hover))
        .on_click(() => {
          setShared("agents.sort", s.id);
          closeOverlay(props().overlay);
        })
        .child(svg(`mods/workspace-chrome/${s.icon}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().min_w(0).truncate().child(s.label))
        .when(s.id === on, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(14).flex_none().text_color(t.foreground)))));
  }

  /** @param {Context} cx */
  render(cx) {
    const t = /** @type {Palette} */ (theme());
    if (props()?.sortMenu) return this.sortMenu(t);
    const list = this.agentList(t, railed(this.sidebar.read())).id("repo-agents").on_size_change(this.sidebar.measure);
    this.agents.focus.sync(cx);
    return list;
  }
}

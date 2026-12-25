import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, Input, ScrollHandle } from "gpui-base";
import { checking, closeOverlay, machines, nextCommand, props, settings, spaces } from "herdr";
import { overlaySize } from "./popup.js";
import { returnToSearch } from "./insights.js";
import { Insights, PAGE_SIZE, grouped } from "./model.js";
import { Detail } from "./detail.js";
import { Patterns } from "./patterns.js";
import { Review } from "./review.js";
import { reviewPanel } from "./review-panel.js";
import { UI } from "./ui.js";

/** @import { Context, KeyEvent } from "gpui-kit" */
/** @import { Pattern, Row, Scope, Selection, View as Section } from "./model.js" */
/** @typedef {{label: string, value: string, host?: string}} Choice */

const VIEWS = { overview: "Overview", prompts: "Prompts", sessions: "Sessions", patterns: "Patterns", recommendations: "Recommendations" };
const GROUPS = /** @type {const} */ (["patterns", "recommendations"]);
/** @param {string} value @returns {value is Section} */
const isView = (value) => Object.hasOwn(VIEWS, value);
const TOOLS = new Map([["claude", "Claude Code"], ["codex", "Codex"], ["grok", "Grok"], ["agy", "Antigravity CLI"]]);
const FILTERS = { machine: "Machine", tool: "Tool", project: "Project", days: "Sessions updated" };
const MENUS = { ...FILTERS, views: "View", filters: "Filters", status: "History coverage" };
/** @typedef {keyof typeof MENUS} Menu */
/** @param {string} name */
const host = (name) => name === "*" ? "All machines" : name || "This Mac";
/** @param {number} days */
const dateRange = (days) => days ? "Last " + days + " days" : "All dates";
/** @param {string} path */
const folder = (path) => path.split("/").filter(Boolean).pop() || path;
/** @param {number} n @param {string} unit */
const count = (n, unit) => n + " " + unit + (n === 1 ? "" : "s");
/** @param {number} time */
function updated(time) {
  const d = new Date(time);
  if (!time || !Number.isFinite(d.getTime())) return "Undated";
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
}

/** @param {Row} row @param {number} width */
function preview(row, width) {
  const chars = [...row.excerpt];
  const at = row.excerptAt ?? 0;
  const size = Math.max(10, Math.floor((width - 48) / 8));
  // Start near the match. The row truncates the end at its real width.
  const start = chars.length > size ? Math.max(0, at - 5) : 0;
  return (start ? "…" : "") + chars.slice(start).join("").replace(/\s+/gu, " ").trim();
}

export default class PromptInsights extends View {
  model = new Insights();
  detail = new Detail();
  patterns = new Patterns();
  query = InputState.new({ placeholder: "Search prompts" });
  path = InputState.new({ placeholder: "Enter a full project path" });
  listScroll = ScrollHandle.new();
  menuScroll = ScrollHandle.new();
  overviewScroll = ScrollHandle.new();
  windowScroll = ScrollHandle.new();
  lastFocus = "";
  /** @type {Menu | null} */
  menu = null;
  /** @type {{caller: "popup" | "sidebar", restore: Record<string, unknown>, target: Selection | null} | null} */
  entry = null;
  compact = false;
  closed = false;

  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.opening = { width: 1040, height: 760 };
    this.ui = new UI(cx);
    this.review = new Review(this.detail, this.ui, this.model);
    this.ui.focused = "view-overview";
    if (checking()) return;
    this.ui.handle.focus();
    this.model.onHistoryChange = (cx, machine) => {
      if (machine === this.detail.row?.machine) this.detail.verify(cx);
    };
    const { caller, hit, restore } = props() ?? {};
    if (caller === "popup" || caller === "sidebar") {
      this.model.init(cx, hit ?? null);
      const target = this.model.selected;
      this.entry = { caller, restore, target };
      if (target && !this.model.unavailable) this.detail.open(cx, target, this.model.view);
      this.ui.focused = "back";
    } else this.model.init(cx);
    this.query.on("change", (_e, cx) => {
      // Pattern scans run only on submit, even when a timer from another view is pending.
      if (this.grouped) return cx.notify();
      const q = this.query.value();
      cx.timer.after(180, (cx) => {
        if (!this.closed && !this.grouped && q === this.query.value() && q !== this.model.scope.q) this.search(cx);
      });
    });
    this.query.on("submit", (_e, cx) => this.search(cx));
    this.path.on("change", (_e, cx) => cx.notify());
    this.path.on("submit", (_e, cx) => {
      if (this.menu !== "project") return;
      this.ui.focus("choice-1");
      cx.notify();
    });
    cx.spawn(async (cx) => {
      while (!this.closed) {
        const cmd = await nextCommand();
        if (this.closed) break;
        if (cmd === "back") this.back(cx);
        else if (cmd === "focus") {
          this.ui.keyboard = true;
          this.ui.focus(this.ui.focused);
        } else if (isView(cmd)) this.changeView(cx, cmd);
        cx.notify();
      }
    });
  }

  close() {
    if (this.closed) return this.cleanup;
    this.closed = true;
    this.entry = null;
    this.cleanup = this.review.close();
    this.detail.close();
    this.patterns.close();
    this.model.close();
    return this.cleanup;
  }

  dismiss() {
    if (this.closed) return;
    this.close();
    if (props()?.overlay) closeOverlay(props().overlay);
  }

  get failedHit() {
    return !!this.entry && (!this.entry.target || this.entry.target === this.model.selected && !!this.detail.failed);
  }

  get canBrowse() {
    return !this.model.unavailable && !this.failedHit;
  }

  get grouped() {
    return grouped(this.model.view);
  }

  get pendingSearch() {
    return this.grouped && this.query.value() !== this.model.scope.q;
  }

  get tab() {
    return this.compact ? "views" : "view-" + this.model.view;
  }

  /** @param {Context} cx @param {Section} view */
  changeView(cx, view) {
    this.menu = null;
    this.deselect();
    if (this.model.pattern) this.model.choosePattern(cx, null);
    if (this.pendingSearch) this.query.set_value(this.model.scope.q);
    this.model.setView(cx, view);
    this.ui.focus(this.tab);
    this.listScroll.scroll_to_item(0);
    this.overviewScroll.scroll_to_item(0);
  }

  /** @param {Context} cx */
  search(cx) {
    const q = this.query.value();
    if (q !== this.model.scope.q) {
      this.deselect();
      this.model.filter(cx, { q });
      this.listScroll.scroll_to_item(0);
      this.overviewScroll.scroll_to_item(0);
    }
    cx.notify();
  }

  deselect() {
    if (!this.model.selected) return;
    if (this.review.active) void this.review.close();
    this.detail.close();
    this.model.select(null);
  }

  /** @param {Context} cx @param {Row} row */
  inspect(cx, row) {
    const m = this.model;
    const rows = m.pattern ? m.examples : m.rows;
    if (m.unavailable || !rows.includes(row) || this.query.value() !== m.scope.q) return;
    this.deselect();
    m.select(row);
    this.detail.open(cx, row, m.view === "prompts" || m.pattern ? "prompts" : "sessions");
    this.ui.focus("back");
  }

  /** @param {Pattern} p @param {number} i */
  patternItem(p, i) {
    const m = this.model, ui = this.ui;
    return this.patterns.item(ui, p, m.pattern?.key === p.key, (cx) => {
      if (this.pendingSearch || !m.patterns.includes(p)) return;
      this.deselect();
      this.patterns.open(cx, m, p);
      ui.focus("back");
    }, () => this.listScroll.scroll_to_item(i));
  }

  /** @param {Context} cx */
  back(cx) {
    const m = this.model;
    if (this.review.active) return this.review.back();
    if (this.menu) {
      const current = this.menu;
      this.menu = current in FILTERS && this.compact ? "filters" : null;
      this.ui.focus(current);
      return;
    }
    if (this.pendingSearch && this.canBrowse) {
      this.query.set_value(m.scope.q);
      this.ui.focus("query");
      return;
    }
    if (m.selected && this.canBrowse && this.detail.back(cx, this.ui)) return;
    if (m.pattern && (!m.selected || m.unavailable)) {
      if (!m.unavailable && !m.patternError && this.patterns.alternate) return this.patterns.toggle(this.ui, m);
      const key = m.pattern.key;
      this.deselect();
      m.choosePattern(cx, null);
      this.ui.focus(m.patterns.some((p) => p.key === key) ? "pattern-" + key : this.tab);
      return;
    }
    if (this.entry && (!m.selected || m.selected === this.entry.target)) {
      const { caller, restore } = this.entry;
      this.dismiss();
      returnToSearch(caller, restore);
      return;
    }
    if (!m.selected) {
      if (m.view === "overview") this.dismiss();
      else this.changeView(cx, "overview");
      return;
    }
    const row = m.selected, failed = this.detail.failed;
    this.deselect();
    if (m.pattern && failed) m.pageExamples(cx, 0);
    const rows = m.pattern ? m.examples : m.rows;
    this.ui.focus(rows.some((r) => r.key === row.key) ? "row-" + row.key : this.tab);
  }

  /** @param {KeyEvent} e @param {Context} cx */
  key(e, cx) {
    if (this.closed) return;
    const shown = this.ui.keyboard;
    this.ui.keyboard = true;
    if (e.key === "escape") {
      if (!e.is_held) this.back(cx);
    } else if (!this.ui.key(e, cx)) {
      if (!shown) cx.notify();
      return;
    }
    cx.stop_propagation();
    cx.notify();
  }

  /** @param {Menu} name */
  openMenu(name) {
    this.menu = name;
    this.menuScroll.scroll_to_item(0);
    if (name === "project") this.path.set_value("");
    this.ui.focus(name === "filters" ? "machine" : name === "status" ? "back" : "choice-0");
  }

  /** @param {Menu} menu @returns {Choice[]} */
  choices(menu) {
    const m = this.model, { machine } = m.scope;
    if (menu === "views") return Object.entries(VIEWS).map(([value, label]) => ({ value, label }));
    if (menu === "days") return [7, 30, 90, 0].map((n) => ({ label: dateRange(n), value: String(n) }));
    if (menu === "tool") return [{ label: "All tools", value: "" }, ...[...TOOLS].map(([value, label]) => ({ label, value }))];
    const hosts = machines().map((item) => item.name ?? "");
    if (menu === "machine") return ["*", ...hosts].map((value) => ({ label: host(value), value }));

    // Include projects outside this page without sending the path to any
    // machine until the user has explicitly chosen it.
    const path = this.path.value();
    /** @type {Choice[]} */
    const choices = [{ label: "All projects", value: "" }];
    /** @param {string} name @param {string} cwd */
    function project(name, cwd) {
      if (!cwd || (machine !== "*" && machine !== name)) return;
      if (choices.some((c) => c.value === cwd && c.host === name)) return;
      choices.push({ label: host(name) + "  ·  " + cwd, value: cwd, host: name });
    }
    if (path) {
      for (const name of hosts) project(name, path);
    } else {
      project(machine, m.scope.project);
      for (const row of m.rows) project(row.machine, row.cwd);
      for (const space of spaces()) project(space.machine ?? "", space.folder);
    }
    return choices;
  }

  /** @param {Context} cx @param {Menu} menu @param {Choice} choice */
  choose(cx, menu, { value, host }) {
    if (menu !== this.menu) return;
    if (menu === "views") {
      if (isView(value)) this.changeView(cx, value);
      return;
    }
    const m = this.model;
    /** @type {Partial<Scope>} */
    let patch;
    if (menu === "machine") patch = { machine: value, project: m.scope.machine === value ? m.scope.project : "" };
    else if (menu === "project") patch = { machine: host ?? m.scope.machine, project: value };
    else if (menu === "days") patch = { days: Number(value) };
    else patch = { tool: value };
    this.deselect();
    m.filter(cx, patch);
    this.listScroll.scroll_to_item(0);
    this.overviewScroll.scroll_to_item(0);
    this.back(cx);
  }

  /** @param {number} width */
  header(width) {
    const ui = this.ui, { t } = ui, m = this.model;
    const busy = m.loading || m.refreshing;
    const status = m.loading ? "Loading…" : m.refreshing ? "Updating…" : "";
    return h_flex().h(46).flex_none().items_center().px(width < 350 ? 8 : 16).gap(8).border_b_1().border_color(t.border)
      .child(svg("mods/prompt-insights/chart.svg").size(17).flex_none().text_color(t.accent))
      .child(div().flex_1().min_w(0).truncate().text_size(15).font_medium().child("Prompt Insights"))
      .when(busy, (el) => el.child(div().role("status").text_color(t.muted).child(status)))
      .when(!this.menu && this.canBrowse && !this.review.active, (el) => el.child(ui.button("refresh", "", (cx) => m.refreshAll(cx), {
        tooltip: "Refresh saved history", disabled: busy, icon: "mods/repo-spaces/icons/refresh-cw.svg",
      }).flex_none().w(29).px(0)))
      .child(ui.bind("close", h_flex().size(29).flex_none().rounded(6).items_center().justify_center()
        .child(svg("mods/workspace-chrome/x.svg").size(15)), () => this.dismiss(), { tooltip: "Close Prompt Insights" }));
  }

  /** @param {number} width */
  navigation(width) {
    const ui = this.ui, { t } = ui, m = this.model;
    const row = h_flex().h(44).flex_none().items_center().gap(8).px(this.compact ? 12 : 20).border_b_1().border_color(t.border);
    const back = () => ui.button("back", "Back", (cx) => this.back(cx),
      { tooltip: "Back · Esc", icon: "mods/workspace-chrome/chevron-left.svg" }).flex_none();
    const tabs = !this.menu && this.canBrowse && !this.compact;
    if (!tabs && (this.menu || this.entry || m.view !== "overview" || m.selected)) row.child(back());
    if (this.menu) return row.child(div().font_medium().child(MENUS[this.menu]));
    if (!this.canBrowse) return row;
    if (this.compact) {
      row.child(ui.button("views", VIEWS[m.view], () => this.openMenu("views"), { tooltip: "Change view", menu: true }));
      if (m.selected || m.pattern) return row;
      const range = dateRange(m.scope.days);
      const filtered = m.scope.machine !== "*" || m.scope.tool || m.scope.project;
      return row.child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted)
        .child(width < 380 ? "" : (width > 550 ? "Sessions updated · " : "") + range))
        .child(ui.button("filters", filtered ? "Filters •" : "Filters", () => this.openMenu("filters")).flex_none());
    }
    // Back follows the tabs so that they stay in place when a row opens.
    return row.child(h_flex().flex_1().min_w(0).h_full().gap(8).role("tab_list").accessibility_label("Views")
      .children(Object.entries(VIEWS).map(([key, label]) => {
        const selected = m.view === key;
        const button = h_flex().h(28).items_center().px(7).rounded(5).font_medium().aria_selected(selected)
          .text_color(selected ? t.foreground : t.muted).child(label);
        return h_flex().h_full().items_center().border_b(2).border_color(selected ? t.accent : "#00000000")
          .child(ui.bind("view-" + key, button, (cx) => this.changeView(cx, /** @type {Section} */ (key)), {
            role: "tab", group: "tabs", tooltip: label,
          }));
      }))).when(!!(this.entry || m.selected || m.pattern), (el) => el.child(back()));
  }

  filters() {
    const ui = this.ui, s = this.model.scope;
    const values = { machine: host(s.machine), tool: TOOLS.get(s.tool) ?? "All tools",
      project: s.project || "All projects", days: dateRange(s.days) };
    return (this.compact ? v_flex() : h_flex()).min_w(0).gap(8)
      .children(Object.entries(values).map(([key, value]) => {
        const name = /** @type {keyof typeof FILTERS} */ (key);
        const label = FILTERS[name], text = name === "project" && s.project ? folder(s.project) : value;
        const button = ui.button(name, text, () => this.openMenu(name), { tooltip: label + "\n" + value, menu: true });
        if (this.compact) return v_flex().gap(4).child(div().text_color(ui.t.muted).child(label)).child(button);
        if (name === "days") return h_flex().flex_none().gap(8).items_center()
          .child(div().text_size(12).text_color(ui.t.muted).child(label)).child(button);
        return button.min_w(0).max_w(144);
      }));
  }

  searchBar() {
    const ui = this.ui, { t } = ui;
    const input = h_flex().h(32).min_w(0).flex_1().items_center().px(8).gap(6).bg(t.background).rounded(7)
      .child(svg("mods/workspace-chrome/search.svg").size(14).flex_none().text_color(t.muted))
      .child(Input.new(this.query).id("search-input").flex_1().min_w(0).h_full().accessibility_label("Search saved prompts"));
    return h_flex().flex_none().h(52).px(this.compact ? 12 : 20).items_center().gap(8)
      .when(!this.compact, (el) => el.child(this.filters()))
      .child(ui.bind("query", input, (cx) => this.search(cx), { input: this.query }))
      .when(this.grouped, (el) => el.child(ui.button("search-patterns", "Search", (cx) => this.search(cx),
        { disabled: !this.pendingSearch, tooltip: "Search saved prompts · Enter" }).flex_none()))
      .child(ui.button("clear", "Clear", (cx) => {
        this.query.set_value("");
        ui.focus("query");
        this.search(cx);
      }, { tooltip: "Clear prompt search", disabled: !this.query.value() }).flex_none());
  }

  coverage() {
    const { coverage: c, warnings } = this.model;
    const selected = this.model.selected;
    const outside = selected && selected === this.entry?.target && this.model.outsideScope(selected);
    const note = outside === "undated" ? "Undated · Outside current filters"
      : outside === "dates" ? "Outside the last " + this.model.scope.days + " days · " + updated(selected.time)
      : outside && "Outside current filters";
    // Only these need attention. The rest describe limits of the saved history.
    const problems = [...warnings, c.stale && count(c.stale, "session") + " with stale data"];
    /** @type {{label: string, help?: string, problem?: boolean}[]} */
    const lines = [{ label: note || "" }, ...problems.map((label) => ({ label: label || "", problem: true })),
      { label: c.unordered ? count(c.unordered, "session") + " with uncertain order" : "",
        help: "The order of the messages could not be confirmed. You can read and search them. They cannot support a recommendation." },
      { label: c.withoutReplies ? count(c.withoutReplies, "session") + " without replies" : "",
        help: "Only your prompts were saved. They still count in the totals." },
      { label: c.titleOnly ? count(c.titleOnly, "session") + " with only a title" : "",
        help: "No messages were saved. A title adds one session and no prompts to the totals." }];
    return lines.filter((line) => line.label);
  }

  /** @param {ReturnType<PromptInsights["coverage"]>} lines */
  notice(lines) {
    const ui = this.ui, { t } = ui, m = this.model;
    const note = lines.map((line) => line.label).join(" · ");
    const part = (/** @type {boolean} */ problem) => lines.filter((line) => !!line.problem === problem).map((line) => line.label).join(" · ");
    const problems = part(true), limits = part(false);
    return h_flex().flex_none().h(36).px(this.compact ? 12 : 20).gap(6).items_center()
      .child(h_flex().role("status").min_w(0).flex_1().text_size(12).tooltip(note)
        .when(!!problems, (el) => el.child(div().min_w(0).truncate().text_color(t.blocked).child(problems)))
        // The limits get only the width that the problems leave.
        .when(!!limits, (el) => el.child(div().min_w(0).flex_1().truncate().text_color(t.muted).child((problems && " · ") + limits))))
      .child(ui.button("status", "Details", () => this.openMenu("status")).flex_none())
      .when(Boolean(m.warnings.length), (el) => el.child(ui.button("retry", "Retry", (cx) => m.retry(cx),
        { disabled: m.loading }).flex_none()));
  }

  /** @param {Menu} menu */
  menuPage(menu) {
    const ui = this.ui, { t } = ui, m = this.model;
    const pane = v_flex().id("menu").flex_1().min_h(0).p(16).gap(6).overflow_y_scrollbar().track_scroll(this.menuScroll);
    if (menu === "status") return pane.gap(12).children(this.coverage().map(({ label, help, problem }) =>
      v_flex().flex_none().gap(3).child(div().whitespace_normal().text_color(problem ? t.blocked : t.foreground).child(label))
        .when(!!help, (el) => el.child(div().whitespace_normal().text_size(12).text_color(t.muted).child(help)))));
    if (menu === "filters") return pane.child(this.filters()).child(ui.button("done", "Done", (cx) => this.back(cx)));
    const project = menu === "project";
    if (project) pane.child(ui.bind("path", div().h(34).px(8).flex_none().rounded(6)
      .child(Input.new(this.path).id("project-input").accessibility_label("Full project path").size_full()),
      () => {}, { input: this.path }));
    const current = menu === "views" ? m.view : String(m.scope[menu]);
    return pane.role("list_box").accessibility_label(MENUS[menu])
      .children(this.choices(menu).map((choice, i) => {
        const selected = choice.value === current && (choice.host ?? m.scope.machine) === m.scope.machine;
        const item = h_flex().h(36).flex_none().items_center().gap(8).px(8).rounded(6).aria_selected(selected)
          .when(selected, (el) => el.bg(t.selected))
          .child(div().w(16).flex_none().text_color(t.accent).child(selected ? "✓" : ""))
          .child(div().min_w(0).truncate().child(choice.label));
        return ui.bind("choice-" + i, item, (cx) => this.choose(cx, menu, choice), {
          group: "choices", role: "list_box_option", tooltip: choice.label, reveal: () => this.menuScroll.scroll_to_item(i + Number(project)),
        });
      }));
  }

  /** @param {string} title */
  heading(title) {
    return div().min_w(0).truncate().text_size(14).font_medium().child(title);
  }

  /** @param {number} width */
  totals(width) {
    const m = this.model, ui = this.ui;
    const values = { prompts: "Prompts", sessions: "Sessions", projects: "Projects" };
    return h_flex().gap(8).flex_none().children(Object.entries(values).map(([key, label]) => {
      const field = /** @type {keyof typeof values} */ (key);
      const value = m.known ? String(m.counts[field]) : "—";
      const item = v_flex().min_w(0).flex_1().gap(3).rounded(6).px(8).py(5)
        .child(div().min_w(0).truncate().text_size(13).text_color(ui.t.muted).child(label))
        .child(div().min_w(0).truncate().font_medium().text_size(width < 460 ? 22 : 28).child(value));
      if (field === "projects") return item.tooltip("Distinct paths on each machine").border_1().border_color("#00000000");
      return ui.bind("browse-" + field, item, (cx) => this.changeView(cx, field), {
        tooltip: "Browse " + label.toLowerCase() + " · " + value, reveal: () => this.overviewScroll.scroll_to_item(0),
      });
    }));
  }

  /** @param {number} [inset] Aligns the chart with the text around it. */
  chart(inset = 0) {
    const m = this.model, { t } = this.ui;
    const tools = [...TOOLS].filter(([key]) => !m.scope.tool || key === m.scope.tool);
    const max = Math.max(1, ...tools.map(([key]) => m.tools[key]?.prompts ?? 0));
    return v_flex().min_w(0).gap(12).flex_none().border_t_1().border_color(t.border).px(inset).py(14)
      .child(this.heading("Prompts by tool"))
      .children(tools.map(([key, label]) => {
        const n = m.tools[key]?.prompts ?? 0, value = m.known ? String(n) : "—";
        return h_flex().items_center().gap(10).role("label").accessibility_label(label + ", " + value + " prompts")
          .child(div().w(110).truncate().child(label))
          .child(div().flex_1().min_w(0).rounded(3).bg(t.selected).h(8)
            .child(div().bg(t.accent).h_full().rounded(3).w(`${n * 100 / max}%`)))
          .child(div().w(65).text_right().font_medium().child(value));
      }));
  }

  empty() {
    const ui = this.ui, m = this.model;
    const { machine, tool, project, q, days } = m.scope;
    const filtered = q || machine !== "*" || tool || project;
    const busy = m.loading || m.refreshing;
    const title = busy ? "Loading history…" : !m.known ? "History unavailable"
      : this.grouped && !filtered && m.counts.sessions ? "No " + m.view + " yet"
      : filtered || m.counts.sessions ? "No matches" : days ? "No recent history" : "No saved history";
    return v_flex().flex_1().min_h(0).items_center().justify_center().gap(8).p(12)
      .child(this.heading(title).role("status"))
      .when(!busy, (el) => el.child(h_flex().gap(8).flex_wrap().justify_center()
        .child(ui.button("empty-retry", "Retry", (cx) => m.retry(cx)))
        .when(Boolean(days), (r) => r.child(ui.button("all-dates", "All dates", (cx) => m.filter(cx, { days: 0 }))))));
  }

  /** @param {Row} row @param {number} i @param {number} width */
  result(row, i, width) {
    const ui = this.ui, { t } = ui, m = this.model;
    const selected = row.key === m.selected?.key;
    const recent = m.view === "overview", prompt = m.view === "prompts" || this.grouped, title = row.name || row.id;
    const main = prompt ? preview(row, width) : title;
    const score = Number.isInteger(row.score) ? (row.score / 10).toFixed(1) + " / 10" : "Unrated";
    const summary = this.grouped ? "Open prompt  ›" : prompt ? score : count(row.prompts, "prompt");
    const project = folder(row.cwd), tool = TOOLS.get(row.tool) ?? row.tool;
    const machine = host(row.machine), date = updated(row.time);
    const id = [...row.id].slice(-7).join("");
    const identity = (prompt ? "Turn " + (row.at + 1) + " · " : "") + id + " · " + machine;
    const tip = [title, prompt && row.excerpt, identity, row.id, row.cwd, tool, date, summary,
      Number.isInteger(row.score) && "Model estimate · " + row.model + " · " + row.rubric].filter(Boolean).join("\n");
    const item = v_flex().flex_none().rounded(7).gap(3).px(8).py(7).aria_selected(selected)
      .when(selected, (el) => el.bg(t.selected));
    const line = h_flex().items_center().gap(8).min_w(0)
      .when(selected, (el) => el.child(div().text_color(t.accent).flex_none().child("✓")))
      .child(div().flex_1().min_w(0).truncate().font_medium().child(main));
    if (recent && !this.compact) {
      item.child(line.child(div().w(112).truncate().text_color(t.muted).child(project))
        .child(div().w(120).truncate().child(tool))
        .child(div().w(104).truncate().text_color(t.muted).child(machine))
        .child(div().w(108).truncate().child(summary))
        .child(div().w(88).text_right().text_color(t.muted).child(date)));
    } else {
      item.child(line)
        .child(h_flex().gap(8).items_center().text_size(12).text_color(t.muted)
          .child(div().flex_1().min_w(0).truncate().child(tool + " · " + date + (project ? " · " + project : "")))
          .child(div().flex_none().child(summary)))
        .child(div().truncate().text_size(12).text_color(t.muted).child(identity + (prompt ? " · " + title : "")));
    }
    const scroll = recent ? this.overviewScroll : this.grouped ? this.patterns.scroll : this.listScroll;
    return ui.bind("row-" + row.key, item, (cx) => this.inspect(cx, row), {
      group: this.grouped ? "examples" : "results", role: "list_box_option", tooltip: tip,
      reveal: () => scroll.scroll_to_item(i + (recent ? 4 : 0)),
    });
  }

  /** @param {number} width */
  overview(width) {
    const ui = this.ui, m = this.model;
    const local = m.hosts.get("")?.summary;
    return v_flex().id("overview").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.overviewScroll)
      .px(this.compact ? 10 : 18).pb(12).gap(8)
      .child(this.totals(width))
      .child(h_flex().min_w(0).flex_none().gap(8).children(GROUPS.map((view) =>
        ui.button("browse-" + view, VIEWS[view] + "  ›", (cx) => this.changeView(cx, view),
          { reveal: () => this.overviewScroll.scroll_to_item(1) }).flex_1())))
      .child(v_flex().flex_none().gap(6).child(this.chart(9)).children((local?.ratings ?? [])
        .filter((sample) => sample.rated > 0 && Number.isInteger(sample.median)).map((sample) => {
          const summary = "Local model estimate · " + sample.model + " · rubric " + sample.rubric;
          return v_flex().min_w(0).gap(3).px(9).child(div().truncate().text_color(ui.t.muted).tooltip(summary).child(summary))
            .child(div().whitespace_normal().child("Median " + (sample.median / 10).toFixed(1) + " / 10 · " +
              sample.rated + " of " + local.counts.prompts + " local prompts rated"));
        })))
      .child(h_flex().flex_none().items_center().justify_between().px(9).pt(10).border_t_1().border_color(ui.t.border)
        .child(this.heading("Recent sessions"))
        .child(ui.button("sessions", "All sessions  ›", (cx) => this.changeView(cx, "sessions"), {
          reveal: () => this.overviewScroll.scroll_to_item(3),
        })))
      .children(m.rows.map((row, i) => this.result(row, i, width)))
      .when(!m.rows.length, (el) => el.child(this.empty()));
  }

  /** @param {Context} cx @param {number} delta */
  page(cx, delta) {
    this.deselect();
    this.model.page(cx, delta);
    this.ui.focus(this.tab);
    this.listScroll.scroll_to_item(0);
  }

  /** @param {number} width */
  results(width) {
    const ui = this.ui, { t } = ui, m = this.model;
    const total = this.grouped ? m.counts.patterns : m.view === "prompts" ? m.counts.prompts : m.counts.sessions;
    const title = m.known ? count(total, m.view.slice(0, -1)) : VIEWS[m.view];
    const size = this.grouped ? m.patterns.length : m.rows.length;
    const first = m.pageIndex * PAGE_SIZE + 1;
    const range = first + "–" + (first + size - 1) + " of " + total;
    const note = m.view === "patterns" ? "Exact repeats and short English instructions in at least 3 sessions on one machine."
      : "English instructions from at least 3 independent sessions on one machine.";
    return v_flex().flex_none().w(width).min_h(0).px(10)
      .when(!this.compact, (el) => el.border_r_1().border_color(t.border))
      .child(h_flex().h(36).flex_none().items_center().justify_between().px(9)
        .child(this.heading(title))
        .when(!this.grouped, (el) => el.child(div().text_color(t.muted).text_size(12).child("Recent"))))
      .when(this.grouped, (el) => el.child(div().flex_none().px(9).pb(8).whitespace_normal().text_size(12).text_color(t.muted).child(note)))
      .when(!size, (el) => el.child(this.empty()))
      .when(!!size, (el) => el.child(v_flex().id("results").role("list_box").accessibility_label(title)
        .flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.listScroll).gap(2).pr(4)
        .children(this.grouped ? m.patterns.map((p, i) => this.patternItem(p, i)) : m.rows.map((row, i) => this.result(row, i, width))))
        .child(h_flex().h(44).flex_none().items_center().gap(6).px(4).border_t_1().border_color(t.border)
          .child(ui.button("prev-page", "Previous", (cx) => this.page(cx, -1), { disabled: !m.pageIndex || m.loading }))
          .child(div().flex_1().min_w(0).truncate().text_center().text_color(t.muted).tooltip(range).child(range))
          .child(ui.button("next-page", "Next", (cx) => this.page(cx, 1), { disabled: !m.more || m.loading }))));
  }

  /** @param {number} width @param {number} height */
  browser(width, height) {
    const m = this.model, ui = this.ui;
    if (this.failedHit) return v_flex().flex_1().min_h(0).p(16).gap(10)
      .child(div().role("status").whitespace_normal().child(this.detail.copyStatus || "The saved result changed or could not be verified."))
      .child(h_flex().child(ui.button("search-again", "Search again", (cx) => this.back(cx), { primary: true })));
    if (m.unavailable) {
      const item = m.pattern ?? m.selected, kind = m.pattern ? "Pattern" : "Session";
      return v_flex().flex_1().min_h(0).p(16).gap(10)
        .child(this.heading(kind + " unavailable").role("status"))
        .child(div().whitespace_normal().child(host(item.machine) + " disconnected. Go back and reopen the " + kind.toLowerCase() + "."))
        .when(!!m.selected && m.selected !== this.entry?.target, (el) => el.child(div().truncate().child(m.selected.name || m.selected.id)));
    }
    if (this.pendingSearch) return div().role("status").p(16).whitespace_normal().child("Press Enter or Search to update the results.");
    if (!m.selected && m.view === "overview") return this.overview(width);
    const split = !this.compact && m.view !== "overview";
    const pane = h_flex().items_stretch().flex_1().min_h(0).min_w(0).overflow_hidden();
    const left = split ? 356 : m.selected || m.pattern ? 0 : width;
    if (left) pane.child(this.results(left));
    if (m.selected) {
      pane.child(div().flex_1().min_w(0).min_h(0).p(14)
        .child(this.detail.render(ui, width - left - 28, height - 28, this.review)));
    } else if (this.grouped) {
      if (split || m.pattern) pane.child(this.patterns.render(ui, m, (row, i) => this.result(row, i, width - left - 28)));
    } else if (split) {
      pane.child(v_flex().flex_1().min_w(0).p(22).gap(12)
        .child(this.heading(m.view === "prompts" ? "Select a prompt to read it in context" : "Select a session to read the conversation"))
        .child(div().text_color(ui.t.muted).child("Use ↑ and ↓ in the list, then press Enter."))
        .child(this.chart()));
    }
    return pane;
  }

  /** @param {number} width */
  footer(width) {
    const ui = this.ui, m = this.model;
    const sources = [...m.hosts.values()], available = sources.filter((h) => h.summary).length;
    const scope = available === 1 && sources.length === 1 ? host(sources[0].machine) : available + " of " + count(sources.length, "machine");
    const back = this.menu || this.entry || m.selected || m.view !== "overview";
    const hint = this.menu || m.selected || width < 480 ? "" : m.view === "overview"
      ? "Tab  Move     ↵  Open      " : "↑ ↓  Select     ↵  Inspect      ";
    return h_flex().flex_none().h(32).px(this.compact ? 12 : 20).items_center().gap(10)
      .border_t_1().border_color(ui.t.border).text_size(12).text_color(ui.t.muted)
      .child(div().flex_1().min_w(0).truncate().child(scope))
      .child(div().child(hint + "Esc  " + (back ? "Back" : "Close")));
  }

  /** @param {Context} cx */
  render(cx) {
    const m = this.model, ui = this.ui;
    const previousInput = ui.controls.get(ui.focused)?.input;
    ui.begin();
    m.sync(cx);
    if (m.unavailable && this.detail.row) this.detail.close();
    if (this.review.active && !this.review.eligible) void this.review.close();
    // Refresh can invalidate a pattern or replace the selected turn while its reader is open.
    if (!m.unavailable && this.grouped && m.selected && !m.evidenceLoading
      && (m.patternError || !m.examples.some((r) => r.key === m.selected.key))) this.deselect();
    if (!this.closed && (!m.pattern || m.unavailable || m.patternError || m.pattern.feedback === "dismissed")) this.patterns.clearRule();
    const room = overlaySize(this.opening), zoom = Number(settings().zoom) || 1;
    const width = Math.min(room.width, this.size?.width ?? room.width);
    const height = Math.min(room.height, this.size?.height ?? room.height);
    this.compact = width < 960;
    const coverage = this.coverage();
    const filters = !this.menu && this.canBrowse && (this.pendingSearch || !(this.compact && (m.selected || m.pattern)));
    const notice = !this.menu && this.canBrowse && !!coverage.length;
    const body = Math.max(360, height - 46 - 44 - 32 - (filters ? 52 : 0) - (notice ? 36 : 0));
    const reviewing = this.review.active;
    const fallback = reviewing ? this.review.running ? "stop-review" : "cancel-review"
      : this.menu || m.selected || m.pattern || this.entry ? "back" : this.tab;
    if (m.unavailable && !this.menu && ui.focused !== "close") ui.focused = "back";
    if (ui.focused === "views" || ui.focused.startsWith("view-") && this.compact) ui.focused = this.tab;
    const root = v_flex().id("prompt-insights").role("dialog").accessibility_label("Prompt Insights")
      .w(room.width).h(room.height).min_w(0).min_h(0).overflow_y_scrollbar().track_scroll(this.windowScroll)
      .on_size_change((size, cx) => {
        this.size = { width: size.width / zoom, height: size.height / zoom };
        cx.notify();
      })
      .track_focus(ui.handle).on_key_down((e, cx) => this.key(e, cx))
      .bg(ui.t.background).text_color(ui.t.foreground).text_size(13)
      .child(this.header(width))
      .when(!reviewing, (el) => el.child(this.navigation(width))
        .when(filters, (line) => line.child(this.searchBar()))
        .when(notice, (line) => line.child(this.notice(coverage))));
    const above = ui.controls.has(ui.focused);
    root.child(v_flex().h(reviewing ? Math.max(490, height - 46) : body).flex_none().min_w(0)
      .on_mouse_down("left", (_e, cx) => {
        cx.stop_propagation();
        ui.keyboard = false;
        cx.notify();
      })
      .child(reviewing ? reviewPanel(this.review) : this.menu ? this.menuPage(this.menu) : this.browser(width, body)))
      .when(!reviewing, (el) => el.child(this.footer(width)));
    if (!ui.controls.has(ui.focused)) {
      ui.focused = fallback;
      cx.spawn(async (cx) => { if (!this.closed) cx.notify(); });
    }
    if (previousInput && !ui.controls.get(ui.focused)?.input) {
      cx.spawn(async () => { if (!this.closed && ui.focused === fallback) ui.handle.focus(); });
    }
    // Short windows scroll the whole pane. Keep the focused section in view
    // without undoing manual scrolling on unrelated redraws.
    const position = height + ":" + ui.focused;
    if (height < 570 && this.lastFocus !== position) {
      this.windowScroll.scroll_to_item(above ? 0 : reviewing ? 1 : 2 + Number(filters) + Number(notice));
    }
    this.lastFocus = position;
    return root;
  }
}

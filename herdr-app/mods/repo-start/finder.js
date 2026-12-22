// Search or run retains the list and its scroll position while a result is open.
// A hit from the sidebar skips that list and returns directly to the sidebar.
import { div, svg } from "gpui-kit";
import { Button, h_flex, Input, InputState, Scrollbar, ScrollHandle, v_flex, v_virtual_list, VirtualListScrollHandle } from "gpui-base";
import { checking, run } from "herdr";
import { filter, lineAt } from "./model.js";
import { SessionSearch, SORTS, canAnalyze, nextSort, searchCheckout } from "./search.js";
import { openInsights } from "./insights.js";

/** @import { Color, Context, KeyEvent } from "gpui-kit" */
/** @import { Detail, Hit } from "./search.js" */
/** @typedef {Record<string, Color>} Theme */
/** @typedef {{key: string, label: string, height: number, header?: boolean, command?: string, hit?: Hit}} Line */
/** @typedef {{step: "search", hit?: Hit, restore?: {query: string, prompts: boolean, sort: string, limit: number, selected: string, top: string}}} SearchProps */

// Only actions that open a view or navigate. The system palette owns the rest.
const COMMANDS = [
  { key: "app.palette", label: "Open command palette" },
  { key: "repo-spaces.next-waiting", label: "Go to next waiting agent" },
  { key: "repo-spaces.accounts", label: "Show account usage" },
  { key: "repo-spaces.git-output", label: "Show Git output" },
];
const FILTERS = 'Try "exact words", you:, ai:, tool:, repo:, after:7d, is:running or is:saved';
/** @param {string} role */
const speaker = (role) => role === "user" ? "You" : "Assistant";
/** @param {Hit} hit */
const identity = (hit) => [hit.profile || hit.tool, hit.machine, searchCheckout(hit) || hit.cwd, hit.state || "saved"].filter(Boolean).join(" · ");
/** @param {Detail} d */
const canOpenInsights = (d) => !d.error && !d.loading && !d.acting && canAnalyze(d.hit);

/** @param {Theme} t @param {string} id @param {string} label @param {string} tip
 * @param {(cx: Context) => void} click @param {boolean} [active] */
function button(t, id, label, tip, click, active = false) {
  return Button.new("search-" + id).h(25).min_w(0).px(6).rounded(6).tab_index(0)
    .accessibility_label(tip).tooltip(tip).cursor_pointer().text_size(11.5)
    .border_1().border_color(t.popover).focus((s) => s.border_color(t.accent))
    .text_color(active ? t.accent : t.foreground).bg(active ? t.selected : t.raised).hover((s) => s.bg(t.hover))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => { click(cx); cx.notify(); })
    .child(div().min_w(0).truncate().child(label));
}

/** @param {Line} line @param {boolean} selected @param {Theme} t @param {boolean} compact */
function option({ key, height, label, header, hit }, selected, t, compact) {
  const row = v_flex().id(key).h(height).flex_none().justify_center().pl(8).pr(12);
  if (header) return row.text_size(11).font_medium().text_color(t.dim).child(label);
  const matches = !hit?.count ? "" : hit.count === 1 ? "1 match" : hit.count + " matches";
  const excerpt = hit && hit.role !== "name" ? speaker(hit.role) + " · " + hit.excerpt : "";
  const detail = hit ? identity(hit) : "";
  const description = [label, matches, detail, hit?.cwd, excerpt].filter(Boolean).join("\n");
  return row.role("list_box_option").aria_selected(selected).accessibility_label(description).tooltip(description)
    .rounded(7).cursor_pointer().when(selected, (el) => el.bg(t.selected).aria_active_descendant())
    .hover((s) => s.bg(t.hover))
    .child(h_flex().items_center().gap(6)
      .child(div().flex_1().min_w(0).truncate().child(label))
      .when(Boolean(matches), (el) => el.child(div().flex_none().text_size(11).text_color(t.accent).child(matches)))
      .when(key === "app.palette" && !compact, (el) => el.child(div().text_color(t.dim).text_size(11).child("⌘⇧P"))))
    .when(Boolean(detail), (el) => el.child(div().truncate().text_size(11).text_color(t.muted).child(detail)))
    .when(Boolean(excerpt), (el) => el.child(div().truncate().text_size(12).text_color(t.foreground).child(excerpt)));
}

// scroll_to_item reveals one direct child. Keep the heading and the start
// of its message together. Long replies need several keyboard stops.
/** @param {Detail} detail @param {number} limit */
function messageBlocks({ messages, hit }, limit) {
  const wrap = new RegExp(".{1," + limit + "}(?:\\s|$)|.{1," + limit + "}", "gu");
  return messages.flatMap(({ text, role, at }) => {
    const match = at === hit.at && role === hit.role;
    const label = speaker(role) + " · " + (at + 1) + (match ? " · Match" : "");
    const blocks = text.split(/\r\n|[\r\n\u2028\u2029]/).flatMap((line) => line.match(wrap) ?? [""]);
    return blocks.map((text, i) => ({ text, match, heading: i === 0 ? label : "", last: i === blocks.length - 1 }));
  });
}

export class SearchPopup {
  search = new SessionSearch();
  input = InputState.new({ placeholder: "Search or run" });
  scroll = VirtualListScrollHandle.new();
  transcript = ScrollHandle.new();
  prompts = false;
  focused = false;
  closed = false;
  query = "";
  commands = COMMANDS;
  command = COMMANDS[0].key;
  shown = "";
  /** @type {Set<string>} */
  previous;
  /** @type {Detail["messages"]} */
  page;
  /** @type {Line[]} */
  lines = [];

  /** @param {SearchProps} props @param {Context} cx @param {() => void} dismiss */
  constructor({ hit, restore }, cx, dismiss) {
    this.dismiss = dismiss;
    this.direct = Boolean(hit);
    this.handle = cx.focus_handle();
    if (hit) {
      this.search.read(cx, hit);
      this.handle.focus();
      return;
    }
    if (restore) {
      this.input.set_value(restore.query);
      this.search.open(cx, this.criteria(restore.prompts), "all", restore.sort, restore);
      this.command = "";
      this.restoreTop = restore.top;
    } else this.search.open(cx);
    this.input.on("focus", (_e, cx) => { this.focused = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.focused = false; cx.notify(); });
    this.input.on("change", (_e, cx) => { this.update(cx); cx.notify(); });
    this.input.on("submit", (_e, cx) => {
      if (this.update(cx)) return cx.notify();
      this.pick(this.selected, cx);
    });
    this.input.focus();
    // The host may give the opening overlay focus after its first paint.
    if (!checking()) cx.timer.after(600, () => {
      if (!this.closed && !this.search.detail && this.handle.is_focused()) this.input.focus();
    });
  }

  close() {
    this.closed = true;
    this.search.close();
  }

  get selected() {
    return this.command || this.search.selected;
  }

  /** @param {boolean} prompts */
  criteria(prompts) {
    const query = this.query = this.input.value();
    this.prompts = prompts;
    this.commands = prompts ? [] : filter(COMMANDS, query);
    // Close an open quote, or it takes in the role filter.
    const closed = query.split('"').length % 2 ? query : query + '"';
    return prompts ? closed + " you:" : query;
  }

  /** @param {Context} cx @param {boolean} [prompts] */
  update(cx, prompts = this.prompts) {
    if (this.closed || this.search.detail || (this.input.value() === this.query && prompts === this.prompts)) return false;
    this.restoreTop = "";
    this.search.update(cx, this.criteria(prompts));
    this.command = this.commands[0]?.key ?? "";
    this.lines = []; // Invalidate queued clicks before the next render.
    this.previous = null;
    this.shown = "";
    return true;
  }

  /** @param {Context} cx */
  sort(cx) {
    const s = this.search;
    this.restoreTop = "";
    this.previous = null;
    if (this.command === "more") this.command = "";
    s.update(cx, s.query, s.status, nextSort(s.sort));
    this.input.focus();
  }

  /** @param {Line} line */
  select(line) {
    this.restoreTop = "";
    this.previous = null;
    this.command = line.hit ? "" : line.key;
    if (line.hit) this.search.selected = line.key;
  }

  /** @param {string} key @param {Context} cx */
  pick(key, cx) {
    const s = this.search;
    if (this.closed || s.detail || !key) return;
    const line = this.lines.find((r) => r.key === key);
    if (!line || line.header || this.update(cx)) return;
    if (line.command) {
      this.dismiss();
      run(line.command);
    } else if (line.hit) {
      if (!s.rows.includes(line.hit)) return;
      this.select(line);
      this.shown = this.lines.indexOf(line) + ":" + key;
      this.input.blur();
      this.handle.focus();
      s.read(cx, line.hit, this.prompts);
    } else if (s.more && !s.loading) {
      this.previous = new Set(s.rows.map((r) => r.key));
      s.next(cx);
      this.input.focus();
    }
    cx.notify();
  }

  back() {
    if (this.direct || !this.search.detail) return this.dismiss();
    this.search.back();
    this.input.focus();
  }

  /** @param {Detail} d */
  analyze(d) {
    if (this.closed || this.search.detail !== d || !canOpenInsights(d)) return;
    const { excerpt, ...hit } = d.hit;
    const caller = this.direct ? "sidebar" : "popup";
    let restore = {};
    if (this.direct) run("repo-spaces.remember-search");
    else {
      const { sort, limit } = this.search;
      const first = lineAt(this.lines.map((line) => line.height), this.scroll.offset().y);
      restore = { query: this.query, prompts: this.prompts, sort, limit, selected: hit.key, top: this.lines[first]?.key };
    }
    this.dismiss();
    openInsights({ hit, caller, restore });
  }

  /** @param {KeyEvent} e @param {Context} cx */
  onKey(e, cx) {
    const s = this.search, d = s.detail;
    if (this.closed) return;
    if (e.key === "escape") this.back();
    else if (e.keystroke === "ctrl-r" && !e.is_held && !d?.acting) s.retry(cx);
    else if (d) {
      if (e.keystroke === "cmd-enter" && !e.is_held) s.act(cx, this.dismiss);
      else if (e.keystroke === "ctrl-shift-i" && !e.is_held) this.analyze(d);
      else if (e.key === "left" || e.key === "right") s.page(cx, e.key === "left" ? -1 : 1);
      else if (e.keystroke === "ctrl-p" && !e.is_held) s.prompts(cx, !d.prompts);
      else if ((e.key === "up" || e.key === "down") && d.messages === this.page && this.blocks.length) {
        this.message = Math.max(0, Math.min(this.blocks.length - 1, this.message + (e.key === "up" ? -1 : 1)));
        this.transcript.scroll_to_item(this.message);
      } else return;
    } else if (e.keystroke === "ctrl-s" && !e.is_held) this.sort(cx);
    else if (e.keystroke === "ctrl-p" && !e.is_held) this.update(cx, !this.prompts);
    else if (e.key === "down" || e.key === "up") {
      const choices = this.lines.filter((r) => !r.header);
      const i = choices.findIndex((r) => r.key === this.selected);
      if (choices.length) this.select(choices[(i + choices.length + (e.key === "down" ? 1 : -1)) % choices.length]);
      this.input.focus();
    } else return;
    cx.stop_propagation();
    cx.notify();
  }

  /** @param {Theme} t @param {boolean} compact @param {number} height */
  results(t, compact, height) {
    const s = this.search;
    if (this.previous && !s.loading) {
      const next = s.rows.find((r) => !this.previous.has(r.key));
      if (next) {
        this.command = "";
        s.selected = next.key;
      }
      this.previous = null;
    }
    if (!s.more && this.command === "more") this.command = "";
    /** @type {Line[]} */
    const lines = [];
    if (this.commands.length) {
      lines.push({ key: "commands", label: "Commands", height: 22, header: true });
      for (const { key, label } of this.commands) lines.push({ key, label, height: 28, command: key });
    }
    const title = this.prompts ? "Prompts" : !this.query.trim() && ["best", "recent"].includes(s.sort) ? "Recent sessions" : "Sessions";
    lines.push({ key: "sessions", label: title + " · " + s.counts.all, height: 24, header: true });
    for (const hit of s.rows) lines.push({ key: hit.key, label: hit.name || hit.id, hit, height: hit.role === "name" ? 44 : 62 });
    if (s.more) lines.push({ key: "more", label: s.loading ? "Loading…" : "Load more", height: 30 });
    if (!s.rows.length && !s.loading && !s.refreshing && !s.warnings.length) {
      lines.push({ key: "empty", label: this.prompts ? "No matching prompts" : "No matching sessions", height: 30, header: true });
    }
    this.lines = lines;
    const selected = this.selected;
    const at = lines.findIndex((r) => r.key === selected);
    const shown = at + ":" + selected;
    if (this.restoreTop && !s.loading) {
      const first = lines.findIndex((r) => r.key === this.restoreTop);
      this.restoreTop = "";
      if (first >= 0) {
        this.shown = shown;
        this.scroll.scroll_to_item(first, "top");
      }
    }
    if (shown !== this.shown && !this.restoreTop) {
      this.shown = shown;
      this.scroll.scroll_to_item(at <= 1 ? 0 : at, at <= 1 ? "top" : "center");
    }
    const list = v_virtual_list("search-results", lines.length, lines.map((r) => r.height), (i) => lines[i].key,
      ({ start, end }) => lines.slice(start, end).map((r) => option(r, r.key === selected, t, compact)))
      .size_full().track_scroll(this.scroll)
      .on_item_click((id, cx) => { if (this.lines === lines) this.pick(id, cx); });
    return div().relative().h(height).min_h(0).role("list_box").accessibility_label("Commands and sessions")
      .child(list).child(Scrollbar.vertical("search-results").absolute().inset_0());
  }

  /** @param {Theme} t @param {boolean} compact @param {number} height */
  browser(t, compact, height) {
    const s = this.search;
    const warning = s.warnings.join(" · ");
    const status = warning || (s.loading ? "Searching…" : s.refreshing ? "Updating…" : "");
    const sort = SORTS.get(s.sort);
    const controls = height >= 110, footer = height >= 175;
    return v_flex().size_full().min_h(0)
      .child(h_flex().h(36).flex_none().mx(3).px(8).gap(8).items_center().rounded(9).border_1()
        .border_color(this.focused ? t.accent : t.input).bg(t.background)
        .child(svg("mods/workspace-chrome/search.svg").size(14).flex_none().text_color(t.dim))
        .child(Input.new(this.input).id("search-input").accessibility_label("Search or run").flex_1().min_w(0).h_full()))
      .when(controls, (root) => root.child(h_flex().h(32).flex_none().items_center().px(3).gap(4)
        .child(button(t, "prompts", "Prompts", "Search your prompts · ⌃P", (cx) => {
          this.update(cx, !this.prompts);
          this.input.focus();
        }, this.prompts))
        .child(button(t, "sort", compact ? sort.replace(" match", "").replace("Most recent", "Recent") : sort,
          "Sort by " + sort + " · ⌃S to change", (cx) => this.sort(cx)))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(warning ? t.blocked : t.muted)
          .tooltip(status || FILTERS).child(status || (compact ? "" : "you:   ai:   tool:   repo:   after:   is:")))
        .when(Boolean(warning), (el) => el.child(button(t, "retry", "Retry", "Retry search · ⌃R", (cx) => s.retry(cx))))))
      .child(this.results(t, compact, Math.max(0, height - 36 - (controls ? 32 : 0) - (footer ? 24 : 0))))
      .when(footer, (root) => root.child(div().h(24).pt(5).px(8).flex_none().truncate().border_t_1().border_color(t.border)
        .text_size(11).text_color(t.dim).child(compact ? "↑↓ select   ↵ open   esc close" : "↑↓ select      ↵ open      ⌃P prompts      ⌃S sort      esc close")));
  }

  /** @param {Detail} d @param {Theme} t @param {number} width @param {number} height */
  messages(d, t, width, height) {
    const { messages } = d;
    const limit = Math.max(16, Math.floor((width - 40) / 10) * Math.max(1, Math.min(6, Math.floor((height - 130) / 24))));
    if (messages !== this.page || limit !== this.blockSize) {
      this.page = messages;
      this.blockSize = limit;
      this.blocks = messageBlocks(d, limit);
      this.message = Math.max(0, this.blocks.findIndex((block) => block.match));
      if (messages.length) this.transcript.scroll_to_item(this.message);
    }
    const note = d.loading ? "Loading messages…" : d.prompts ? "No prompts available" : "No saved messages";
    return v_flex().id("search-transcript").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.transcript)
      .when(!messages.length && !d.error, (el) => el.child(div().px(8).py(6).text_color(t.muted).child(note)))
      .children(this.blocks.map(({ text, heading, match, last }) =>
        v_flex().flex_none().px(8).when(match, (el) => el.bg(t.selected)).when(last, (el) => el.pb(8))
          .when(Boolean(heading), (el) => el.child(div().h(24).pt(5).text_size(11.5).font_semibold()
            .text_color(match ? t.accent : t.muted).child(heading)))
          .child(div().whitespace_normal().child(text || " "))));
  }

  /** @param {Detail} d @param {Theme} t @param {number} width @param {number} height */
  reader(d, t, width, height) {
    const s = this.search, hit = d.hit;
    const compact = width < 300;
    const verb = hit.terminal ? "Focus" : "Resume";
    const meta = identity(hit);
    const back = this.direct ? "Close" : "Back";
    return v_flex().size_full().min_h(0)
      .child(h_flex().flex_none().h(32).items_center().gap(6)
        .child(button(t, "back", back, back + " · esc", () => this.back()))
        .child(div().flex_1().min_w(0).truncate().font_semibold().tooltip(hit.name + "\n" + hit.cwd).child(hit.name || hit.id))
        .when(canOpenInsights(d), (el) => el.child(button(t, "insights", "Insights", "Open Prompt Insights · ⌃⇧I", () => this.analyze(d))))
        .when(!d.error && !d.loading && !d.acting, (el) => el.child(button(t, "act", verb, verb + " · ⌘↵", (cx) => {
          if (s.detail === d) s.act(cx, this.dismiss);
        }, true)))
        .when(d.acting, (el) => el.child("Checking…"))
        .when(Boolean(d.error), (el) => el.child(button(t, "retry", "Retry", "Retry · ⌃R", (cx) => s.retry(cx)))))
      .when(height >= 135 || Boolean(d.error), (el) => el.child(div().flex_none().h(22).px(6).truncate()
        .tooltip(d.error || meta + "\n" + hit.cwd).text_size(11).text_color(d.error ? t.blocked : t.muted).child(d.error || meta)))
      .child(this.messages(d, t, width, height))
      .when(height >= 100, (root) => root.child(h_flex().flex_none().h(32).items_center().gap(4).border_t_1().border_color(t.border)
        .child(button(t, "full", "Full", "Show full conversation · ⌃P", (cx) => s.prompts(cx, false), !d.prompts))
        .child(button(t, "you", "You", "Show your prompts only · ⌃P", (cx) => s.prompts(cx, true), d.prompts))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(compact || d.error || d.acting || d.loading ? "" : "⌘↵ " + verb))
        .when(Boolean(d.prev), (el) => el.child(button(t, "earlier", compact ? "←" : "← Earlier", "Earlier messages", (cx) => s.page(cx, -1))))
        .when(Boolean(d.next), (el) => el.child(button(t, "later", compact ? "→" : "Later →", "Later messages", (cx) => s.page(cx, 1))))));
  }

  /** @param {Theme} t @param {number} width @param {number} height @param {Context} cx */
  render(t, width, height, cx) {
    const s = this.search;
    s.sync(cx);
    return v_flex().id("repo-start").track_focus(this.handle).on_key_down((e, cx) => this.onKey(e, cx))
      .size_full().max_w(width - 2).max_h(height - 2).min_h(0).p(5).bg(t.popover).text_size(12.8).text_color(t.foreground)
      .child(s.detail ? this.reader(s.detail, t, width, height - 12) : this.browser(t, width < 300, height - 12));
  }
}

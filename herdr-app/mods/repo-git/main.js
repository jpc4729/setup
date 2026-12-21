// The Git dialog, with a Settings and an Output tab. repo-spaces opens it with props
// { tab: "settings" | "output", repo, path }: `repo` is owner/repo and `path`
// a local checkout of it. Opened with no path (`mod.open repo-git`), it uses the
// focused terminal's folder. Settings writes git config only when you change a
// value, at once: for all repos with `git config --global`,
// and for one repo with `git config --local`. Each
// write sets shared("repo-git.changed"), so repo-spaces reads the auto-fetch
// timing again. Output lists the git commands that repo-spaces logs. ←/→ on
// the tab list switch tabs, which the dialog's fixed height keeps in place, and
// Esc closes. The data is in model.js.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Button, Radio, RadioGroup, Switch, Tabs, Tab, TextView } from "gpui-base";
import { exec, run, props, closeOverlay, theme, home, focused, checking, shared, setShared, readTextFile, window } from "herdr";
import {
  TABS, tabAfter, INTERVALS, gitArgs, readArgs, globalFileArgs, writeArgs, writeFailed, fieldWrites, parseConfig, parseNames, settings, otherStrategy,
  configChange, originLabel, repoLabel, checkoutCount, logPath, logEntries, shownEntries, commandLine, duration, ago, outputMarkdown,
} from "./model.js";
import { overlaySize } from "./popup.js";

/** @import { Color, Context, Element, KeyEvent } from "gpui-kit" */
/** @import { Choices, Field, LogEntry, Scope, Setting, TabId } from "./model.js" */
/** @typedef {Record<string, Color>} Theme */
/** @typedef {ReturnType<typeof settings>} Settings */

const TIMEOUT = 10000;
const LOG_EVERY = 3000;
const SAVED_FOR = 1500;
/** @param {string} name */
const icon = (name) => svg(`mods/workspace-chrome/${name}.svg`).size(12).flex_none();

/** @type {[Choices["strategy"], string, string][]} */
const STRATEGIES = [
  ["merge", "Merge", "Fast-forwards when it can, else makes a merge commit."],
  ["rebase", "Rebase", "Replays your unpushed commits on top. Stops if the checkout has uncommitted changes."],
  ["ff-only", "Fast-forward only", "Pulls only when you have no local commits; otherwise changes nothing."],
];
const NAMES = { strategy: "pull strategy", prune: "pruning", autofetch: "auto-fetch", minutes: "auto-fetch interval" };

/** @param {unknown} error */
function errorMessage(error) {
  const message = error && typeof error === "object" && "message" in error ? error.message : null;
  return String(message ?? error);
}

// Runs git with no prompt. A git that cannot start gives exit code -1.
/** @param {string[]} args */
const git = (args) => exec("env", args, { timeout: TIMEOUT }).catch((e) => ({ code: -1, stdout: "", stderr: errorMessage(e) }));
/** @param {string} text */
const firstLine = (text) => (text ?? "").trim().split("\n")[0];
/** @param {string} path */
const tilde = (path) => (path.startsWith(`${home()}/`) ? `~${path.slice(home().length)}` : path);

export default class RepoGit extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.openingSize = overlaySize();
    /** @type {{tab?: TabId, repo?: string, path?: string}} */
    const p = props() ?? {};
    /** @type {TabId} */
    this.tab = p.tab === "output" ? "output" : "settings";
    this.repo = p.repo ?? null;
    this.checkout = null; // the checkout's path, once git confirms it
    /** @type {Scope} */
    this.scope = "all";
    this.entries = null;
    /** @type {Set<string>} */
    this.globalFile = new Set();
    this.readError = null;
    /** @type {Partial<Record<Field, string>>} */
    this.status = {}; // field -> "saving" | "saved" | an error
    /** @type {Promise<void | string | null>} */
    this.saving = Promise.resolve();
    /** @type {Set<Field>} */
    this.unlocked = new Set(); // inherited fields that Override made editable
    this.log = null;
    /** @type {string | null | undefined} */
    this.logText = undefined;
    this.onlyHere = Boolean(p.path);
    this.handle = cx.focus_handle();
    this.handle.focus();
    if (checking()) return;
    // The dialog takes the keyboard after it opens, as the shipped dialogs do.
    cx.timer.after(600, () => this.handle.focus());
    cx.spawn(async (cx) => {
      await this.locate(p.path ?? focused()?.cwd ?? null, Boolean(p.path));
      await this.reload();
      cx.notify();
    });
    this.readLog(cx);
    cx.timer.every(LOG_EVERY, (cx) => {
      if (this.tab === "output" && window()?.visible !== false) this.readLog(cx);
    });
  }

  // The checkout at `folder`, its repo's git common dir and how many checkouts
  // share it. A path from repo-spaces stays as given, since the log names
  // checkouts by it; a terminal's folder becomes the root of its checkout.
  /** @param {string | null} folder @param {boolean} given */
  async locate(folder, given) {
    if (!folder) return;
    const r = await git(gitArgs("-C", folder, "rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"));
    const [top, common] = r.stdout.trim().split("\n");
    if (r.code !== 0 || !common) return;
    this.checkout = given ? folder : top;
    this.commonDir = common;
    const list = await git(gitArgs("-C", folder, "worktree", "list", "--porcelain"));
    this.checkouts = list.code === 0 ? checkoutCount(list.stdout) : 1;
    this.repo ??= repoLabel(this.checkout, common, home());
  }

  // Reads the values of every scope again: on open and after each write.
  async reload() {
    const [all, own] = await Promise.all([git(readArgs(this.checkout)), git(globalFileArgs())]);
    // Exit 1: none of the keys is set there.
    if (all.code !== 0 && all.code !== 1) {
      this.readError = firstLine(all.stderr) || `git exited with ${all.code}`;
      return;
    }
    this.readError = null;
    this.entries = parseConfig(all.code === 0 ? all.stdout : "");
    this.globalFile = own.code === 0 ? parseNames(own.stdout) : new Set();
  }

  // Writes `choice` for `field` at the shown scope, or removes the field's keys
  // there for null, then reads the values again and tells repo-spaces.
  /**
   * @template {Field} F
   * @param {F} field @param {Choices[F] | null} choice @param {Context} cx
   */
  apply(field, choice, cx) {
    if (this.status[field] === "saving") return;
    const [scope, checkout] = [this.scope, this.checkout];
    this.status[field] = "saving";
    cx.notify();
    // Two controls can write the same file. Finish each write and reload
    // before starting the next, without waiting for the Saved label to fade.
    const saved = this.saving.then(async () => {
      let error = null;
      for (const [key, value] of fieldWrites(field, choice)) {
        const r = await git(writeArgs(scope, checkout, key, value));
        if (writeFailed(r.code, value)) {
          error = firstLine(r.stderr) || `git exited with ${r.code}`;
          break;
        }
      }
      await this.reload();
      setShared("repo-git.changed", configChange(scope, this.commonDir, shared("repo-git.changed"), Date.now()));
      return error;
    });
    this.saving = saved;
    cx.spawn(async (cx) => {
      const error = await saved;
      this.status[field] = error ?? "saved";
      if (choice == null && !error) this.unlocked.delete(field);
      cx.notify();
      if (error) return;
      await cx.sleep(SAVED_FOR);
      if (this.status[field] === "saved") delete this.status[field];
      cx.notify();
    });
  }

  /** @param {Context} cx */
  readLog(cx) {
    if (this.readingLog) return;
    this.readingLog = true;
    cx.spawn(async (cx) => {
      try {
        const text = await readTextFile(logPath(home()));
        this.logError = null;
        if (text === this.logText) return;
        this.logText = text;
        this.log = logEntries(text);
      } catch (e) {
        this.logError = errorMessage(e);
        this.log ??= [];
      } finally {
        this.readingLog = false;
      }
      cx.notify();
    });
  }

  close() {
    closeOverlay(props().overlay);
  }

  /** @param {KeyEvent} e @param {Context} cx */
  onKey(e, cx) {
    if (e.key !== "escape") return;
    this.close();
    cx.stop_propagation();
  }

  // ←/→ on the tab list. The controls below are outside it and keep their own arrows.
  /** @param {KeyEvent} e @param {Context} cx */
  onTabKey(e, cx) {
    const tab = tabAfter(this.tab, e.key);
    if (!tab) return;
    this.showTab(tab, cx);
    cx.stop_propagation();
  }

  /** @param {TabId} tab @param {Context} cx */
  showTab(tab, cx) {
    this.tab = tab;
    if (tab === "output") this.readLog(cx);
    cx.notify();
  }

  // A Tab takes no keyboard, so the list around it holds the dialog's focus
  // handle: the dialog opens on it, a click returns to it, and Tab reaches it.
  /** @param {Theme} t */
  tabList(t) {
    const tabs = Tabs.new("rg-tabs").accessibility_label("Git").flex().flex_row().gap(4)
      .children(TABS.map(([tab, label], i) => {
        const on = this.tab === tab;
        return Tab.new(`rg-tab-${tab}`).selected(on).set_position(i + 1, TABS.length)
          .h(26).px(10).flex().items_center().rounded(6).text_size(12.5).cursor_pointer()
          .text_color(on ? t.foreground : t.muted).when(on, (el) => el.bg(t.selected))
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { this.handle.focus(); this.showTab(tab, cx); })
          .child(label);
      }));
    return h_flex().id("rg-tab-list").track_focus(this.handle).tab_index(0).flex_none().mt(this.short ? 0 : 10).p(2).rounded(8)
      .border_1().border_color(t.popover).focus((s) => s.border_color(t.accent))
      .on_key_down((e, cx) => this.onTabKey(e, cx))
      .child(tabs);
  }

  // Keep the keyboard axis in sync with the direction of the segments.
  /**
   * @template T
   * @param {Theme} t @param {string} id @param {string} label
   * @param {[T, string][]} options @param {T} current @param {(value: T, cx: Context) => void} choose
   */
  segments(t, id, label, options, current, choose, disabled = false) {
    const vertical = this.narrow && options.length > 2;
    return RadioGroup.new(id).axis(vertical ? "vertical" : "horizontal").accessibility_label(label)
      .flex().flex_row().when(vertical, (el) => el.flex_col()).flex_none().p(2).gap(2).rounded(8).border_1().border_color(t.border).bg(t.background)
      .children(options.map(([value, text], i) => {
        const on = value === current;
        return Radio.new(`${id}-${i}`).checked(on).disabled(disabled).set_position(i + 1, options.length).accessibility_label(text)
          .px(12).py(4).rounded(6).text_size(12.5)
          .text_color(disabled ? t.dim : on ? t.foreground : t.muted)
          .when(on, (el) => el.bg(t.raised))
          .when(!disabled, (el) => el.cursor_pointer().hover((s) => s.text_color(t.foreground)))
          .focus((s) => s.bg(t.hover))
          .on_change((_checked, cx) => choose(value, cx))
          .child(text);
      }));
  }

  /** @param {Theme} t @param {string} id @param {string} text @param {string} label @param {(cx: Context) => void} act */
  link(t, id, text, label, act) {
    return Button.new(id).flex_none().px(2).rounded(4).text_size(11.5).text_color(t.accent).cursor_pointer()
      .hover((s) => s.text_color(t.foreground)).focus((s) => s.bg(t.hover))
      .accessibility_label(label).on_click((_e, cx) => act(cx))
      .child(text);
  }

  /** @param {Theme} t @param {Field} field */
  saveState(t, field) {
    const s = this.status[field];
    const line = h_flex().gap(5).items_center().text_size(11.5).text_color(t.muted);
    if (s === "saving") return line.child(icon("spinner").spin(900)).child("Saving");
    if (s === "saved") return line.child(icon("check")).child("Saved");
    return div();
  }

  // One setting: its title and save state, its control, where its value comes
  // from, the link that overrides or resets it at this scope, and a failed write.
  /**
   * @param {Theme} t @param {Settings} view @param {Field} field @param {string} title
   * @param {(disabled: boolean) => Element} control
   */
  field(t, view, field, title, control) {
    const f = view[field];
    const repo = this.scope === "repo";
    const locked = repo && !f.overridden && !this.unlocked.has(field);
    /** @param {Context} cx */
    const reset = (cx) => this.apply(field, null, cx);
    /** @type {[string, string, (cx: Context) => void] | null} */
    let link = null;
    if (locked) link = ["Override", `Override the ${NAMES[field]} for ${this.repo}`, (cx) => { this.unlocked.add(field); cx.notify(); }];
    else if (repo && f.overridden) link = ["Use all-repos value", `Use the all-repos ${NAMES[field]} in ${this.repo}`, reset];
    else if (!repo && f.resettable) link = ["Reset", `Remove the ${NAMES[field]} from your global Git configuration`, reset];
    const origin = originLabel(f.origin, home()) + (f.winner ? ` · ${originLabel(f.winner, home())} wins in this checkout` : "");
    const error = this.status[field] !== "saving" && this.status[field] !== "saved" ? this.status[field] : null;
    return v_flex().flex_none().pt(16).gap(6)
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().text_size(11.5).font_medium().text_color(t.dim).child(title))
        .child(this.saveState(t, field)))
      .child(control(locked || this.status[field] === "saving"))
      .child(h_flex().px(8).gap(8).items_center().text_size(11.5).text_color(t.dim)
        .child(div().flex_1().min_w(0).child(origin))
        .when(Boolean(link), (el) => el.child(this.link(t, `rg-link-${field}`, ...link))))
      .when(Boolean(error), (el) => el.child(div().px(8).text_size(12).text_color(t.blocked).child(`Not saved: ${error}`)));
  }

  /** @param {Theme} t @param {boolean} on @param {boolean} disabled */
  dot(t, on, disabled) {
    const color = disabled ? t.dim : t.accent;
    return div().mt(2).size(14).flex_none().flex().items_center().justify_center().rounded(7).border_1().border_color(on ? color : t.input)
      .when(on, (el) => el.child(div().size(6).rounded(3).bg(color)));
  }

  /** @param {Theme} t @param {Setting} f @param {boolean} disabled */
  strategyControl(t, f, disabled) {
    return v_flex().gap(2)
      .child(RadioGroup.new("rg-strategy").axis("vertical").accessibility_label("Pull strategy").flex().flex_col().gap(2)
        .children(STRATEGIES.map(([value, title, about], i) => {
          const on = f.value === value;
          return Radio.new(`rg-strategy-${value}`).checked(on).disabled(disabled).set_position(i + 1, STRATEGIES.length)
            .accessibility_label(`${title}. ${about}`)
            .flex().flex_row().gap(10).items_start().px(8).py(6).rounded(8)
            .when(!disabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)))
            .focus((s) => s.bg(t.hover))
            .on_change((_checked, cx) => this.apply("strategy", value, cx))
            .child(this.dot(t, on, disabled))
            .child(v_flex().flex_1().min_w(0).gap(2)
              .child(div().text_size(12.8).text_color(disabled ? t.dim : t.foreground).child(title))
              .child(div().text_size(12).text_color(disabled ? t.dim : t.muted).child(about)));
        })))
      .when(f.value === null, (el) => el.child(div().px(8).text_size(12).text_color(t.muted)
        .child(`Other: ${otherStrategy(f.values["pull.rebase"], f.values["pull.ff"])}, set outside this window`)));
  }

  // A Switch takes no state styles, so the row around it shows the hover.
  /**
   * @param {Theme} t @param {"prune" | "autofetch"} field @param {string} label
   * @param {boolean} on @param {boolean} disabled @param {string | null} [note]
   */
  switchControl(t, field, label, on, disabled, note = null) {
    const control = Switch.new(`rg-${field}`).checked(on).disabled(disabled).accessibility_label(label)
      .flex().flex_row().gap(10).items_center().px(8).py(4)
      .when(!disabled, (el) => el.cursor_pointer())
      .on_change((checked, cx) => this.apply(field, checked, cx))
      .child(div().w(32).h(18).p(2).flex_none().flex().rounded(9).bg(on ? (disabled ? t.dim : t.accent) : t.hover).when(on, (el) => el.justify_end())
        .child(div().size(14).rounded(7).bg(on ? t.accent_foreground : t.muted)))
      .child(v_flex().gap(2)
        .child(div().text_size(12.8).text_color(disabled ? t.dim : t.foreground).child(label))
        .when(Boolean(note), (el) => el.child(div().text_size(12).text_color(disabled ? t.dim : t.muted).child(note))));
    return div().id(`rg-${field}-row`).rounded(8).when(!disabled, (el) => el.hover((s) => s.bg(t.hover))).child(control);
  }

  // The interval, off while auto-fetch is off. A value set by hand that is
  // none of the choices shows below them.
  /** @param {Theme} t @param {Settings} view @param {boolean} disabled */
  intervalControl(t, view, disabled) {
    const minutes = Number(view.minutes.value);
    /** @type {[number, string][]} */
    const options = INTERVALS.map((n) => [n, `${n} min`]);
    return v_flex().px(8).gap(4)
      .child(h_flex().child(this.segments(t, "rg-minutes", "Fetch every", options, minutes, (n, cx) => this.apply("minutes", n, cx), disabled || !view.autofetch.value)))
      .when(!INTERVALS.includes(minutes), (el) => el.child(div().text_size(12).text_color(t.muted).child(`Every ${minutes} min, set outside this window`)));
  }

  footer() {
    if (this.scope !== "repo") return "Writes to your global Git configuration.";
    const shared = this.checkouts === 1 ? "its only checkout" : `all ${this.checkouts} checkouts`;
    return `Writes to ${tilde(this.commonDir)}/config, shared by ${shared} of ${this.repo}.`;
  }

  /** @param {Theme} t */
  settingsTab(t) {
    /** @param {string} text */
    const note = (text, color = t.dim) => div().pt(16).text_size(12.5).text_color(color).child(text);
    if (!this.entries) return note(this.readError ? `Couldn't load git config: ${this.readError}` : "Loading git config…", this.readError ? t.blocked : t.dim);
    const view = settings(this.entries, this.scope, this.globalFile);
    /** @type {[Scope, string][]} */
    const scopes = [["all", "All repos"]];
    if (this.checkout) scopes.push(["repo", this.repo]);
    /** @param {Scope} scope @param {Context} cx */
    const chooseScope = (scope, cx) => { this.scope = scope; this.unlocked.clear(); cx.notify(); };
    return v_flex().id("rg-settings").flex_1().min_h(0).overflow_y_scrollbar()
      .child(div().pt(12).text_size(12.8).line_height("19px").text_color(t.muted)
        .child("Herdr's buttons run plain `git pull` and `git fetch`, so these are the settings a terminal uses too."))
      .child((this.narrow ? v_flex() : h_flex().items_center()).flex_none().pt(14).gap(10)
        .child(div().text_size(11.5).font_medium().text_color(t.dim).child("Applies to"))
        .child(this.segments(t, "rg-scope", "Applies to", scopes, this.scope, chooseScope)))
      .when(Boolean(this.readError), (el) => el.child(note(`Couldn't reload git config: ${this.readError}`, t.blocked)))
      .child(this.field(t, view, "strategy", "Pull strategy", (off) => this.strategyControl(t, view.strategy, off)))
      .child(this.field(t, view, "prune", "Fetch", (off) => this.switchControl(t, "prune", "Remove remote branches deleted upstream", view.prune.value === true, off)))
      .child(this.field(t, view, "autofetch", "Auto-fetch", (off) => this.switchControl(t, "autofetch", "Fetch in the background", view.autofetch.value === true, off,
        "Only while Herdr is visible. Updates counts; never changes files.")))
      .child(this.field(t, view, "minutes", "Fetch every", (off) => this.intervalControl(t, view, off)))
      .child(div().pt(18).text_size(12).text_color(t.dim).child(this.footer()));
  }

  /** @param {Theme} t @param {LogEntry} e @param {number} i @param {number} now */
  logEntry(t, e, i, now) {
    const ok = e.code === 0;
    const text = outputMarkdown(e);
    /** @param {string} s */
    const meta = (s, color = t.dim) => div().flex_none().text_size(11.5).text_color(color).child(s);
    return v_flex().flex_none().gap(4).py(8).border_b(1).border_color(t.border)
      .child(h_flex().gap(8).items_center().text_size(12.5)
        .child(icon(ok ? "check" : "x").text_color(ok ? t.muted : t.blocked))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(commandLine(e.argv)))
        .child(meta(`exit ${e.code ?? "?"}`, ok ? t.dim : t.blocked))
        .child(meta(typeof e.ms === "number" ? duration(e.ms) : ""))
        .child(meta(ago(e.at, now))))
      .child(div().pl(20).truncate().text_size(11.5).text_color(t.dim).child(tilde(e.path ?? "")))
      .when(Boolean(text), (el) => el.child(div().pl(20).text_size(12).child(TextView.markdown(`rg-out-${e.at}-${i}`, text).selectable(true))));
  }

  /** @param {Theme} t */
  outputTab(t) {
    const here = this.onlyHere && this.checkout ? this.checkout : null;
    const rows = this.log && shownEntries(this.log, here);
    const now = Date.now();
    /** @param {string} text */
    const line = (text, color = t.dim) => div().py(8).text_size(12.5).text_color(color).child(text);
    let list;
    if (this.logError) list = [line(`Couldn't read ${tilde(logPath(home()))}: ${this.logError}`, t.blocked)];
    else if (!rows) list = [line("Loading git commands…")];
    else if (!rows.length) list = [line(here ? "No git commands in this checkout yet." : "No git commands yet.")];
    else list = rows.map((e, i) => this.logEntry(t, e, i, now));
    const terminal = Button.new("rg-terminal").flex_none().h(26).px(10).flex().items_center().gap(6).rounded(7)
      .border_1().border_color(t.input).bg(t.raised).text_size(12).cursor_pointer()
      .hover((s) => s.bg(t.hover)).focus((s) => s.border_color(t.accent))
      .accessibility_label(`Open a terminal in ${this.checkout}`)
      .on_click(() => { this.close(); run("space.new", { folder: this.checkout, machine: "" }); })
      .child(icon("terminal").text_color(t.muted)).child("Open a terminal here");
    /** @param {boolean} only @param {Context} cx */
    const chooseFilter = (only, cx) => { this.onlyHere = only; cx.notify(); };
    const tools = (this.narrow ? v_flex() : h_flex().items_center()).flex_none().gap(8)
      .child(this.segments(t, "rg-filter", "Show commands from", [[true, "This checkout"], [false, "All"]], Boolean(here), chooseFilter))
      .when(!this.narrow, (el) => el.child(div().flex_1()))
      .child(terminal);
    const log = v_flex().id("rg-log").flex_1().min_h(0).overflow_y_scrollbar();
    // A fixed toolbar can take the entire tab in a small window.
    if (this.short || this.narrow) return log.when(Boolean(this.checkout), (el) => el.child(tools)).children(list);
    return v_flex().flex_1().min_h(0).pt(12).gap(6)
      .when(Boolean(this.checkout), (el) => el.child(tools))
      .child(log.children(list));
  }

  // The dialog's fixed height holds both tabs, so a switch never resizes it.
  render() {
    const t = /** @type {Theme} */ (theme());
    const { width, height } = overlaySize(this.openingSize);
    this.narrow = width < 410;
    this.short = height < 180;
    const panel = this.tab === "settings" ? this.settingsTab(t) : this.outputTab(t);
    return v_flex().id("repo-git").on_key_down((e, cx) => this.onKey(e, cx))
      .size_full().min_h(0).p(this.short || this.narrow ? 4 : 18).bg(t.popover).text_color(t.foreground)
      .when(!this.short, (el) => el.child(h_flex().items_center()
        .child(div().flex_1().text_size(15).font_semibold().child("Git"))
        .child(Button.new("rg-esc").px(6).py(2).rounded(5).text_size(11).text_color(t.dim).cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(t.foreground)).focus((s) => s.bg(t.hover))
          .accessibility_label("Close").on_click(() => this.close())
          .child("Esc"))))
      .child(h_flex().flex_none().child(this.tabList(t)))
      .child(v_flex().id("rg-panel").flex_1().min_h(0).role("tab_panel").accessibility_label(TABS.find(([id]) => id === this.tab)[1])
        .child(panel));
  }
}

// A popup that starts an agent session in a new space: pick a repo, then one of
// its checkouts or a new worktree's branch name, then a cs profile, shown with
// its tool's logo and usage, or the checkout's saved sessions. repo-spaces
// opens it: the sidebar header's "+" at the repos, with props { open }, a repo
// row's "+" at that repo's checkouts, with props { repo, path, open }, and a
// repo row's branch button at the branch name, with step: "branch" as well.
// `repo` is owner/repo, `path` any checkout of it, and `open` the local
// folders where sessions run. ↑/↓ move, Enter picks, typing filters the repos,
// Esc goes back to the step before, else closes. cs gives the lists; the data
// is in model.js.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, ScrollHandle } from "gpui-base";
import { exec, run, props, closeOverlay, theme, home, knownAgents, checking } from "herdr";
import { firstStep, enterAt, checkouts, profiles, repos, filter, branchError, worktreeFolder, newWorktreeArgs } from "./model.js";

// Use the same installed script for the lists and the sessions it starts.
const csPath = () => `${home()}/.local/bin/cs`;
async function csList(kind, cwd) {
  const r = await exec(csPath(), ["--list", kind], { cwd });
  if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || `cs exited with ${r.code}`);
  return r.stdout;
}

async function worktrees(path) {
  const r = await exec("git", ["-C", path, "worktree", "list", "--porcelain"]);
  if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || `git exited with ${r.code}`);
  return r.stdout;
}

const icon = (name) => svg(`mods/workspace-chrome/${name}.svg`).size(14).flex_none();

// The tool's logo, as repo-spaces draws it: a one-color glyph or a picture.
function logo(agent, t) {
  if (!agent?.icon) return div().w(14).flex_none();
  return agent.tint ? svg(agent.icon).size(14).flex_none().text_color(t.muted) : image(agent.icon).w(14).h(14).flex_none();
}

// A usage column: the percent, in the blocked color from 90%.
const usage = (n, t) => div().w(44).flex_none().text_right().text_size(11.5)
  .text_color(n == null ? t.dim : n >= 90 ? t.blocked : t.muted).child(n == null ? "-" : `${n}%`);
const resets = (s, t) => div().w(52).flex_none().text_right().text_size(11.5).text_color(t.dim).child(s ?? "-");
const hint = (text, t) => div().flex_none().text_size(11).text_color(t.dim).child(text);

export default class RepoStart extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.open = p.open ?? [];
    this.step = firstStep(p);
    this.repo = p.repo ? { key: p.repo, path: p.path } : null;
    this.at = 0;
    this.moved = false; // the arrows moved the cursor since the step or filter changed
    this.trail = []; // the steps before this one, each { step, at }, for Esc
    this.lists = { repos: null, checkouts: null, profiles: null };
    this.failed = null;
    this.loads = 0;
    this.agents = [];
    this.target = null;
    this.query = "";
    this.scroll = ScrollHandle.new();
    this.handle = cx.focus_handle();
    this.filterInput = InputState.new({ placeholder: "Filter repos…" });
    this.filterInput.on("change", (_e, cx) => {
      this.query = this.filterInput.value();
      this.at = 0;
      this.moved = false;
      cx.notify();
    });
    this.filterInput.on("submit", (_e, cx) => this.enter(cx));
    this.branchInput = InputState.new({ placeholder: "feat/short-slug" });
    this.branchInput.on("change", (_e, cx) => { this.branchMessage = null; cx.notify(); });
    this.branchInput.on("submit", (_e, cx) => this.submitBranch(cx));
    this.focus();
    if (checking()) return;
    // The popup takes the keyboard after it opens, as in the shipped picker.
    cx.timer.after(600, () => this.focus());
    cx.spawn(async (cx) => {
      try { this.agents = await knownAgents(); } catch { this.agents = []; }
      cx.notify();
    });
    if (this.step === "repos") this.load("repos", () => csList("repos").then(repos), cx);
    if (this.step === "checkouts") this.load("checkouts", () => this.checkoutsOf(this.repo.path), cx);
  }

  checkoutsOf(path) {
    return worktrees(path).then((out) => checkouts(out, this.open));
  }

  // The repo's primary clone, where wt makes worktrees: the first checkout git
  // lists, else (a bare repo) the checkout the popup came with.
  async primary() {
    const list = this.lists.checkouts ?? await this.checkoutsOf(this.repo.path);
    return list.find((c) => c.primary)?.path ?? this.repo.path;
  }

  // Fills the list of `step` from `fetch`; a later load wins over this one.
  load(step, fetch, cx) {
    const id = ++this.loads;
    this.lists[step] = null;
    this.failed = null;
    cx.spawn(async (cx) => {
      let list = null, failed = null;
      try { list = await fetch(); } catch (e) { failed = String(e?.message ?? e); }
      if (id !== this.loads) return;
      this.lists[step] = list;
      this.failed = failed;
      if (step === "profiles" && list) this.at = list.picked;
      cx.notify();
    });
  }

  focus() {
    if (this.step === "repos") this.filterInput.focus();
    else if (this.step === "branch") this.branchInput.focus();
    else {
      this.filterInput.blur();
      this.branchInput.blur();
      this.handle.focus();
    }
  }

  close() {
    closeOverlay(props().overlay);
  }

  // Opens a new space on this computer, where the lists come from, in `folder`
  // running `argv`, and closes the popup.
  start(folder, argv) {
    this.close();
    run("space.new", { folder, machine: "", argv });
  }

  // The tool's entry among the agents the app knows: claude and codex by key,
  // agy by the command that starts it.
  agent(tool) {
    return this.agents.find((a) => a.key === tool || a.run?.[0] === tool);
  }

  // What the step shows: a title and its rows, each one the cursor can pick,
  // { choose, draw, tip?, pools? }, or a { note } that it skips.
  view(t) {
    const note = (failed, loading) => (failed
      ? [{ note: h_flex().h(31).px(8).gap(9).items_center().text_color(t.blocked).child(icon("x")).child(div().flex_1().min_w(0).child(failed)) }]
      : [{ note: h_flex().h(31).px(8).gap(9).items_center().text_color(t.dim).child(icon("spinner").spin(900)).child(loading) }]);
    if (this.step === "branch") return { title: `${this.repo.key} · new worktree`, rows: [{ note: this.branchField(t) }] };
    const list = this.lists[this.step];
    if (this.step === "repos") {
      const rows = list ? filter(list, this.query) : [];
      return {
        title: "Start in a repo",
        rows: [
          ...(list ? [] : note(this.failed, "Loading repos…")),
          ...rows.map((r) => ({ choose: (cx) => this.pickRepo(r, cx), draw: [
            icon("folder").text_color(t.muted), r.label, ...(r.pinned ? [icon("pin").size(11).text_color(t.dim)] : []), hint(r.key.split("/")[0], t),
          ] })),
          { choose: () => { this.close(); run("space.new"); }, draw: [icon("plus").text_color(t.muted), "Empty space"] },
        ],
      };
    }
    if (this.step === "checkouts") {
      return {
        title: this.repo.key,
        rows: [
          ...(list ? [] : note(this.failed, "Loading checkouts…")),
          ...(list ?? []).map((c) => ({ choose: (cx) => this.pickCheckout(c, cx), draw: [
            icon("branch").text_color(t.muted), c.branch ?? c.folder,
            ...(c.open ? [div().flex_none().text_size(11).text_color(t.working).child("●")] : []),
            hint([c.primary && "primary", c.branch ? null : "detached"].filter(Boolean).join(" · "), t),
          ], tip: c.open ? `${c.path}: sessions run here` : c.path })),
          ...(list ? [{ choose: () => this.go("branch"), draw: [icon("plus").text_color(t.muted), "New worktree…"] }] : []),
        ],
      };
    }
    const target = this.target;
    return {
      title: target.branch ? `${this.repo.key} · new ${target.branch}` : `${this.repo.key} · ${target.label}`,
      columns: true,
      rows: [
        ...(list ? [] : note(this.failed, "Loading profiles…")),
        ...(list?.rows ?? []).map((r) => ({ choose: () => this.pickProfile(r), draw: [
          logo(this.agent(r.tool), t), r.label, usage(r.fiveHour, t), usage(r.week, t), resets(r.resets, t),
        ], pools: r.pools })),
        ...(target.branch ? [] : [{ choose: () => this.start(target.folder, [csPath(), "--here"]), draw: [icon("clock").text_color(t.muted), "Saved sessions", hint("cs --here", t)] }]),
      ],
    };
  }

  pickRepo(r, cx) {
    const path = r.path.startsWith("~/") ? `${home()}${r.path.slice(1)}` : r.path;
    this.repo = { key: r.key, path };
    this.go("checkouts", () => this.checkoutsOf(path), cx);
  }

  pickCheckout(c, cx) {
    this.target = { folder: c.path, label: c.branch ?? c.folder };
    this.go("profiles", () => csList("profiles", c.path).then(profiles), cx);
  }

  // The new worktree's branch: by the rule, it goes to the profiles, which cs
  // lists from the primary clone, where wt makes the worktree.
  submitBranch(cx) {
    const branch = this.branchInput.value().trim();
    this.branchMessage = branchError(branch);
    if (this.branchMessage) { cx.notify(); return; }
    const target = { branch, primary: null };
    this.target = target;
    this.go("profiles", async () => {
      target.primary = await this.primary();
      return profiles(await csList("profiles", target.primary));
    }, cx);
    cx.notify();
  }

  pickProfile(r) {
    const target = this.target;
    if (!target.branch) return this.start(target.folder, [csPath(), "--here", "--start", r.id]);
    this.start(target.primary, newWorktreeArgs(target.branch, r.id));
  }

  // Moves to `step` and loads its list with `fetch`, if it has one; Esc comes
  // back to this step's row.
  go(step, fetch = null, cx = null) {
    this.trail.push({ step: this.step, at: this.at });
    this.step = step;
    this.at = 0;
    this.moved = false;
    this.branchMessage = null;
    this.focus();
    if (fetch) this.load(step, fetch, cx);
  }

  // A click on the row `i` the cursor can pick.
  choose(i, cx) {
    const row = this.view(theme()).rows.filter((r) => !r.note)[i];
    if (!row) return;
    row.choose(cx);
    cx.notify();
  }

  // Enter: the cursor's row, as enterAt allows it.
  enter(cx) {
    const count = this.view(theme()).rows.filter((r) => !r.note).length;
    const list = this.lists[this.step];
    const at = enterAt({
      at: this.at,
      count,
      loading: list === null && !this.failed,
      unmatched: this.step === "repos" && Boolean(list) && this.query.trim() !== "" && filter(list, this.query).length === 0,
      moved: this.moved,
    });
    if (at !== null) this.choose(at, cx);
  }

  // Esc: back to the step before, with its list and row, else closes.
  escape(cx) {
    const back = this.trail.pop();
    if (!back) { this.close(); return; }
    this.step = back.step;
    this.at = back.at;
    this.moved = false;
    this.branchMessage = null;
    // A load still running for the step left is dropped.
    this.loads++;
    this.failed = null;
    this.focus();
    cx.notify();
  }

  onKey(e, count, cx) {
    if (e.key === "escape") this.escape(cx);
    else if (this.step === "branch") return;
    else if (e.key === "down" && count) [this.at, this.moved] = [(this.at + 1) % count, true];
    else if (e.key === "up" && count) [this.at, this.moved] = [(this.at + count - 1) % count, true];
    else if (e.key === "enter" && this.step !== "repos") this.enter(cx);
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  row(id, i, r, t) {
    const [lead, label, ...rest] = r.draw;
    return h_flex().id(id).h(31).flex_none().px(8).gap(9).rounded(7).items_center().cursor_pointer()
      .text_color(t.foreground)
      .when(i === this.at, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover))
      .when(Boolean(r.tip), (el) => el.tooltip(r.tip))
      .on_click((_e, cx) => this.choose(i, cx))
      .child(lead)
      .child(div().flex_1().min_w(0).truncate().child(label))
      .children(rest);
  }

  // A second pool of the profile above, as agy has: a line the cursor skips.
  pool(p, t) {
    return h_flex().h(22).flex_none().pl(31).pr(8).gap(9).items_center().text_color(t.dim)
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).child(p.label))
      .child(usage(p.fiveHour, t)).child(usage(p.week, t)).child(resets(p.resets, t));
  }

  // The branch name of a new worktree, with the rule's message, else where
  // the worktree goes.
  branchField(t) {
    const branch = this.branchInput.value().trim();
    const help = this.branchMessage
      ?? (branch ? `In ${worktreeFolder("~/.local/src/", this.repo.key, branch)}` : "<type>/<slug>, then Enter for a profile");
    return v_flex().flex_none().gap(4).px(3).py(2)
      .child(h_flex().h(31).px(8).gap(9).items_center().rounded(7).border_1().border_color(this.branchMessage ? t.blocked : t.accent).bg(t.background)
        .child(icon("branch").text_color(t.muted))
        .child(Input.new(this.branchInput).flex_1().h_full().text_size(12.8).text_color(t.foreground)))
      .child(div().px(8).text_size(11.5).text_color(this.branchMessage ? t.blocked : t.dim).truncate().child(help));
  }

  render() {
    const t = theme();
    const view = this.view(t);
    const count = view.rows.filter((r) => !r.note).length;
    this.at = Math.max(0, Math.min(this.at, count - 1));
    let pick = -1;
    const children = view.rows.map((r) => {
      if (r.note) return r.note;
      const i = ++pick;
      const line = this.row(`rs-${this.step}-${i}`, i, r, t);
      return r.pools?.length ? v_flex().flex_none().child(line).children(r.pools.map((p) => this.pool(p, t))) : line;
    });
    // Bring the cursor's row into view when it moves.
    const at = view.rows.indexOf(view.rows.filter((r) => !r.note)[this.at]);
    const shown = `${this.step}:${at}`;
    if (shown !== this.shown) {
      this.shown = shown;
      if (at >= 0) this.scroll.scroll_to_item(at);
    }
    return v_flex().id("repo-start").track_focus(this.handle).size_full().min_h(0).p(5).bg(t.popover).text_size(12.8)
      .on_key_down((e, cx) => this.onKey(e, count, cx))
      .child(h_flex().h(26).flex_none().px(8).gap(9).items_center().text_size(11.5).text_color(t.dim)
        .child(div().flex_1().min_w(0).truncate().child(view.title))
        .when(Boolean(view.columns), (el) => el.child(div().w(44).text_right().child("5h")).child(div().w(44).text_right().child("week")).child(div().w(52).text_right().child("resets"))))
      .when(this.step === "repos", (el) => el.child(h_flex().h(31).flex_none().mx(3).mb(4).px(8).gap(9).items_center().rounded(7).border_1().border_color(t.accent).bg(t.background)
        .child(icon("search").text_color(t.dim))
        .child(Input.new(this.filterInput).flex_1().h_full().text_size(12.8).text_color(t.foreground))))
      .child(v_flex().id("rs-list").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll).children(children));
  }
}

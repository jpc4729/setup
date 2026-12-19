// A popup that starts an agent session in a new space. Enter a folder or
// pick a repo and one of its checkouts, a remote branch or a new branch.
// Then pick a workbench profile or, for an existing folder, a terminal or its saved
// sessions. repo-spaces opens it: the sidebar header's "+" at the repos, with
// props { open }, a repo row's "+" at that repo's checkouts, with props
// { repo, path, open }, a repo row's branch button at the branch name, with
// step: "branch" as well, and a checkout row at its profiles, with props
// { folder, label, repo?, profileTsv?, agents? }. A saved Claude session opens it at the other
// Claude profiles to continue it in, with props { step: "continue", folder,
// session: { target, title, profile } }. `repo` is owner/repo, `path` any
// checkout of it, `open` the local folders where sessions run, and `label`
// the folder's branch or name. ↑/↓ move, Enter picks, typing filters the
// repos and branches, Ctrl-S pins or unpins a repo, Esc goes back or closes.
// The data is in model.js.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, ScrollHandle, v_virtual_list, VirtualListScrollHandle, Scrollbar } from "gpui-base";
import { exec, run, props, closeOverlay, theme, home, knownAgents, checking, notify, setShared } from "herdr";
import { firstStep, enterAt, checkouts, remoteBranches, profiles, otherClaudeProfiles, claudeHome, repos, withPins, expandHome, choices, branchError, worktreeFolder, newWorktreeArgs } from "./model.js";

// Use the same installed executable for the lists and the sessions it starts.
const workbenchPath = () => `${home()}/.local/bin/workbench`;
async function workbenchList(kind, cwd) {
  const r = await exec(workbenchPath(), ["--list", kind], { cwd });
  if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || `workbench exited with ${r.code}`);
  return r.stdout;
}

async function git(path, ...args) {
  const r = await exec("git", ["-C", path, ...args]);
  if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || `git exited with ${r.code}`);
  return r.stdout;
}

const repoDir = (key, root = home()) => `${root}/.local/src/${key}`;
const ROW_HEIGHT = 31;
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
    // Use one snapshot for the first paint and Enter. Never replace a list
    // after the user has started choosing a profile.
    const initial = this.step === "profiles" && p.profileTsv ? profiles(p.profileTsv) : null;
    this.at = initial?.picked ?? 0;
    this.moved = false; // the arrows moved the cursor since the step or filter changed
    this.trail = []; // steps and cursor positions for Esc
    this.lists = { repos: null, checkouts: null, profiles: initial, continue: null };
    this.failures = {};
    this.pendingPins = new Set();
    this.loads = 0;
    this.agents = p.agents ?? [];
    this.target = p.folder ? { folder: p.folder, label: p.label } : null;
    this.session = p.session ?? null;
    this.filters = {
      repos: InputState.new({ placeholder: "Filter repos or enter a folder (~/… or /…)" }),
      checkouts: InputState.new({ placeholder: "Filter branches or remotes…" }),
    };
    this.updateChoices();
    this.scroll = ScrollHandle.new();
    this.branchScroll = VirtualListScrollHandle.new();
    this.handle = cx.focus_handle();
    for (const input of Object.values(this.filters)) {
      input.on("change", (_e, cx) => {
        if (input !== this.filterInput) return;
        this.syncFilter();
        cx.notify();
      });
      input.on("submit", (_e, cx) => { if (input === this.filterInput) this.enter(cx); });
    }
    this.branchInput = InputState.new({ placeholder: "feat/short-slug" });
    this.branchInput.on("change", (_e, cx) => { this.branchMessage = null; cx.notify(); });
    this.branchInput.on("submit", (_e, cx) => this.submitBranch(cx));
    this.focus();
    if (checking()) return;
    // The popup takes the keyboard after it opens, as in the shipped picker.
    cx.timer.after(600, () => this.focus());
    if (!this.agents.length) cx.spawn(async (cx) => {
      try { this.agents = await knownAgents(); } catch { this.agents = []; }
      cx.notify();
    });
    if (this.step === "repos") this.load("repos", () => workbenchList("repos").then(repos), cx);
    if (this.step === "checkouts") this.load("checkouts", () => this.branchesOf(this.repo), cx);
    if (this.step === "profiles" && !initial) this.load("profiles", () => this.profilesOf(p.folder), cx);
    if (this.step === "continue") {
      this.load("continue", () => this.profilesOf(p.folder).then((list) => otherClaudeProfiles(list, this.session.profile)), cx);
    }
  }

  get filterInput() {
    return this.filters[this.step];
  }

  get query() {
    return this.filterInput?.value() ?? "";
  }

  checkoutsOf(path) {
    return git(path, "worktree", "list", "--porcelain").then((out) => checkouts(out, this.open));
  }

  async branchesOf({ key, path }) {
    const [local, refs, names, ignoreCase] = await Promise.allSettled([
      this.checkoutsOf(path),
      git(path, "for-each-ref", "--format=%(refname)%09%(symref)%09%(upstream)", "refs/heads", "refs/remotes", "refs/tags"),
      git(path, "remote"),
      git(path, "config", "--bool", "--default", "false", "--get", "core.ignorecase"),
    ]);
    if (local.status === "rejected") throw local.reason;
    const failed = [refs, names, ignoreCase].find((r) => r.status === "rejected");
    if (failed) return { local: local.value, remote: [], warning: String(failed.reason) };
    const remote = remoteBranches(local.value, refs.value, names.value, repoDir(key), ignoreCase.value.trim() === "true");
    return { local: local.value, remote };
  }

  profilesOf(folder) {
    return workbenchList("profiles", folder).then(profiles);
  }

  // The repo's primary clone, where wt makes worktrees: the first checkout git
  // lists, else (a bare repo) the checkout the popup came with.
  async primary() {
    const list = this.lists.checkouts?.local ?? await this.checkoutsOf(this.repo.path);
    return list.find((c) => c.primary)?.path ?? this.repo.path;
  }

  // The submitted value can be newer than the last change event.
  syncFilter() {
    if (this.query === this.rowsQuery) return;
    this.checkingFolder = null;
    this.folderError = null;
    this.at = 0;
    this.shown = null;
    this.moved = false;
    this.updateChoices();
  }

  updateChoices(repoKey) {
    this.rowsQuery = this.query;
    this.rows = choices(this.step, this.lists[this.step], this.rowsQuery, this.target);
    if (repoKey) this.at = Math.max(0, this.rows.findIndex((r) => r.repo?.key === repoKey));
  }

  // A typed folder can reach profiles before discovery finishes. Keep the
  // repo result for Esc without changing the current step or its cursor.
  load(step, fetch, cx) {
    const id = ++this.loads;
    this.lists[step] = null;
    this.updateChoices();
    this.failures[step] = null;
    cx.spawn(async (cx) => {
      let list = null, failed = null;
      try { list = await fetch(); } catch (e) { failed = String(e?.message ?? e); }
      if (step === "repos") this.repoOrder = list;
      else if (id !== this.loads) return;
      this.lists[step] = list;
      this.failures[step] = failed;
      if (step !== this.step || this.rows[0]?.folder) return;
      this.updateChoices();
      // A profile list starts the cursor on workbench's preselected row.
      if ((step === "profiles" || step === "continue") && list) this.at = list.picked;
      cx.notify();
    });
  }

  focus() {
    if (this.filterInput) this.filterInput.focus();
    else if (this.step === "branch") this.branchInput.focus();
    else {
      for (const input of Object.values(this.filters)) input.blur();
      this.branchInput.blur();
      this.handle.focus();
    }
  }

  close() {
    closeOverlay(props().overlay);
  }

  // Opens a new space on this computer, where the lists come from, in `folder`
  // running `argv`, else a shell, and closes the popup.
  start(folder, argv = null) {
    this.close();
    run("space.new", argv ? { folder, machine: "", argv } : { folder, machine: "" });
  }

  // The tool's entry among the agents the app knows: claude and codex by key,
  // agy by the command that starts it.
  agent(tool) {
    return this.agents.find((a) => a.key === tool || a.run?.[0] === tool);
  }

  title() {
    if (this.step === "repos") return "Start in a repo or folder";
    if (this.step === "checkouts") return this.repo.key;
    if (this.step === "branch") return `${this.repo.key} · new worktree`;
    if (this.step === "continue") return `Continue “${this.session.title}”`;
    const label = this.target.base ?? (this.target.branch ? `new ${this.target.branch}` : this.target.label);
    return this.repo ? `${this.repo.key} · ${label}` : label;
  }

  // An optional first line above the rows the cursor can pick.
  note(t) {
    if (this.step === "branch") return this.branchField(t);
    const list = this.lists[this.step];
    const line = h_flex().h(ROW_HEIGHT).px(8).gap(9).items_center();
    if (this.rows[0]?.folder) return this.folderError ? line.text_color(t.blocked).child(this.folderError) : null;
    if (list?.warning) return line.id("rs-warning").text_color(t.blocked).tooltip(list.warning).child("Remote branches unavailable");
    if (this.step === "checkouts" && list && !this.rows.length) return line.text_color(t.dim).child("No matching branches");
    if (this.step === "profiles" && list && !this.rows.length) {
      return line.text_color(t.dim).child(icon("x")).child("No profiles available. Press Esc to go back.");
    }
    if (list) return this.step === "continue" && !list.rows.length ? line.text_color(t.dim).child(icon("x")).child("No other Claude profile") : null;
    const failed = this.failures[this.step];
    if (failed) return line.text_color(t.blocked).child(icon("x")).child(div().flex_1().min_w(0).child(failed));
    return line.text_color(t.dim).child(icon("spinner").spin(900)).child(`Loading ${this.step === "continue" ? "profiles" : this.step}…`);
  }

  // Start every write before the popup can close. workbench serializes them on disk.
  togglePin({ key, pinned }, cx) {
    if (this.pendingPins.has(key)) return;
    const action = pinned ? "unpin" : "pin";
    this.pendingPins.add(key);
    this.focus();
    cx.notify();
    const write = exec("zsh", ["-f", `${home()}/.local/bin/cs-data.zsh`, action, key]);
    // The write can finish after Esc. Only the list update belongs to this popup.
    cx.spawn(async () => {
      try {
        const r = await write;
        if (r.code !== 0) throw new Error(r.stderr.trim() || `workbench exited with ${r.code}`);
        setShared("repo-start.pinsChanged", Date.now());
      } catch (e) {
        notify({ title: `Could not ${action} ${key}`, body: String(e?.message ?? e), level: "error" });
      }
    }, { owner: null });
    cx.spawn(async (cx) => {
      const r = await write.catch(() => null);
      // A later snapshot may already include this change.
      if (r?.code === 0 && this.lists.repos.find((repo) => repo.key === key)?.pinned === pinned) {
        this.lists.repos = withPins(this.repoOrder, r.stdout);
        if (this.step === "repos" && !this.rows[0]?.folder) this.updateChoices(this.rows[this.at]?.repo?.key);
      }
      this.pendingPins.delete(key);
      cx.notify();
    });
  }

  pickFolder(row, cx) {
    if (this.checkingFolder) return;
    const path = expandHome(row.folder, home());
    const target = { path, folder: row.folder };
    this.checkingFolder = target;
    this.folderError = null;
    cx.spawn(async (cx) => {
      let failed = "Enter an existing folder you can access.";
      try {
        const r = await exec("/bin/test", ["-d", path, "-a", "-r", path, "-a", "-x", path]);
        if (r.code === 0) failed = null;
      } catch (e) { failed = e?.message || failed; }
      if (this.checkingFolder !== target) return;
      this.checkingFolder = null;
      if (this.query !== row.folder) this.syncFilter();
      else if (failed) this.folderError = failed;
      else {
        this.repo = null;
        this.pickCheckout(target, cx);
      }
      cx.notify();
    });
  }

  pickRepo(r, cx) {
    this.repo = { key: r.key, path: expandHome(r.path, home()) };
    this.filters.checkouts.set_value("");
    this.go("checkouts", () => this.branchesOf(this.repo), cx);
  }

  pickCheckout(c, cx) {
    this.target = { folder: c.path, label: c.branch ?? c.folder };
    this.go("profiles", () => this.profilesOf(c.path), cx);
  }

  // The new worktree's branch: by the rule, it goes to the profiles, which workbench
  // lists from the primary clone, where wt makes the worktree.
  submitBranch(cx) {
    const branch = this.branchInput.value().trim();
    this.branchMessage = branchError(branch);
    if (this.branchMessage) { cx.notify(); return; }
    this.newWorktree({ branch }, cx);
    cx.notify();
  }

  newWorktree(choice, cx) {
    const target = { ...choice, primary: null };
    this.target = target;
    this.go("profiles", async () => {
      target.primary = await this.primary();
      return this.profilesOf(target.primary);
    }, cx);
  }

  pickProfile(r) {
    const target = this.target;
    if (!target.branch) return this.start(target.folder, [workbenchPath(), "--here", "--start", r.id]);
    this.start(target.primary, newWorktreeArgs(target, r.id));
  }

  // Continues the saved session in the profile `r`, which workbench copies it into.
  // --config, since a profile named like one of workbench's flags has no --<name>.
  continueIn(r) {
    const argv = [workbenchPath(), "--here", "--session", this.session.target, "--config", claudeHome(r.id, home())];
    this.start(this.target.folder, argv);
  }

  // Moves to `step` and loads its list with `fetch`, if it has one; Esc comes
  // back to this step's row.
  go(step, fetch = null, cx = null) {
    this.trail.push({ step: this.step, at: this.at, repoKey: this.rows[this.at]?.repo?.key });
    this.step = step;
    this.at = 0;
    this.moved = false;
    this.branchMessage = null;
    this.focus();
    if (fetch) this.load(step, fetch, cx);
    else this.updateChoices();
  }

  // A click on the row `i` the cursor can pick.
  choose(i, cx) {
    const row = this.rows[i];
    if (!row) return;
    this.at = i;
    if (row.repo) this.pickRepo(row.repo, cx);
    else if (row.folder) this.pickFolder(row, cx);
    else if (row.checkout) this.pickCheckout(row.checkout, cx);
    else if (row.remote) this.newWorktree(row.remote, cx);
    else if (row.profile && this.step === "continue") this.continueIn(row.profile);
    else if (row.profile) this.pickProfile(row.profile);
    else if (row.action === "empty") { this.close(); run("space.new"); }
    else if (row.action === "branch") this.go("branch");
    else if (row.action === "terminal") this.start(this.target.folder);
    else if (row.action === "saved") this.start(this.target.folder, [workbenchPath(), "--here"]);
    cx.notify();
  }

  // Enter: the cursor's row, as enterAt allows it.
  enter(cx) {
    this.syncFilter();
    const count = this.rows.length;
    const list = this.lists[this.step];
    const at = enterAt({
      at: this.at,
      count,
      loading: list === null && !this.failures[this.step] && !this.rows[0]?.folder,
      unmatched: this.step === "repos" && this.query.trim() !== "" && this.rows[0]?.action === "empty",
      moved: this.moved,
    });
    if (at !== null) this.choose(at, cx);
  }

  // Esc: back to the step before, with its list and row, else closes.
  escape(cx) {
    if (this.checkingFolder) { this.checkingFolder = null; return; }
    const back = this.trail.pop();
    if (!back) { this.close(); return; }
    this.step = back.step;
    this.at = back.at;
    this.moved = false;
    this.branchMessage = null;
    // A load still running for the step left is dropped.
    this.loads++;
    this.updateChoices(back.repoKey);
    this.focus();
    cx.notify();
  }

  onKey(e, cx) {
    this.syncFilter();
    const count = this.rows.length;
    if (e.key === "escape") this.escape(cx);
    else if (this.step === "branch") return;
    else if (e.keystroke === "ctrl-s" && this.rows[this.at]?.repo) {
      if (!e.is_held) this.togglePin(this.rows[this.at].repo, cx);
    }
    else if (e.key === "down" && count) [this.at, this.moved] = [(this.at + 1) % count, true];
    else if (e.key === "up" && count) [this.at, this.moved] = [(this.at + count - 1) % count, true];
    else if (e.key === "enter" && !this.filterInput) this.enter(cx);
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  draw({ repo, folder, checkout, remote, profile, action }, t) {
    if (repo) return [icon("folder").text_color(t.muted), repo.label, hint(repo.key.split("/")[0], t)];
    if (folder) return [icon("folder").text_color(t.muted), folder, hint(this.checkingFolder ? "Checking…" : "Open folder", t)];
    if (checkout) return [
      icon("branch").text_color(t.muted), checkout.branch ?? checkout.folder,
      ...(checkout.open ? [div().flex_none().text_size(11).text_color(t.working).child("●")] : []),
      hint([checkout.primary && "primary", checkout.branch ? null : "detached"].filter(Boolean).join(" · "), t),
    ];
    if (remote) return [icon("branch").text_color(t.muted), remote.base, hint(remote.existing ? "existing local branch" : "remote", t)];
    if (profile) return [
      logo(this.agent(profile.tool), t), profile.label, usage(profile.fiveHour, t), usage(profile.week, t), resets(profile.resets, t),
    ];
    if (action === "terminal") return [icon("terminal").text_color(t.muted), "Terminal", hint("shell", t)];
    if (action === "saved") return [icon("clock").text_color(t.muted), "Saved sessions", hint("workbench --here", t)];
    return [icon("plus").text_color(t.muted), action === "branch" ? "New worktree…" : "Empty space"];
  }

  pinButton(i, row, t) {
    const { key, pinned } = row.repo;
    const tip = pinned ? "Unpin from the picker and Spaces (Ctrl-S)" : "Pin to the top and keep in Spaces (Ctrl-S)";
    return div().id(`pin-${key}`).size(22).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer()
      .text_color(pinned ? t.accent : t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .role("button").tooltip(tip).accessibility_label(tip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (this.rows[i] !== row) return;
        this.at = i;
        this.togglePin(row.repo, cx);
      })
      .child(this.pendingPins.has(key) ? icon("spinner").spin(900) : icon(pinned ? "pin-off" : "pin"));
  }

  row(id, i, r, t) {
    const [lead, label, ...rest] = this.draw(r, t);
    const c = r.checkout;
    return h_flex().id(id).h(ROW_HEIGHT).flex_none().px(8).gap(9).rounded(7).items_center().cursor_pointer()
      .text_color(t.foreground)
      .when(i === this.at, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover))
      .when(Boolean(c), (el) => el.tooltip(c.open ? `${c.path}: sessions run here` : c.path))
      .when(Boolean(r.remote), (el) => el.tooltip(r.remote.base))
      .child(lead)
      .child(div().flex_1().min_w(0).truncate().child(label))
      .children(rest)
      .when(Boolean(r.repo), (el) => el.child(this.pinButton(i, r, t)));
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
      ?? (branch ? `In ${worktreeFolder(repoDir(this.repo.key, "~"), branch)}` : "<type>/<slug>, then Enter for a profile");
    return v_flex().flex_none().gap(4).px(3).py(2)
      .child(h_flex().h(31).px(8).gap(9).items_center().rounded(7).border_1().border_color(this.branchMessage ? t.blocked : t.accent).bg(t.background)
        .child(icon("branch").text_color(t.muted))
        .child(Input.new(this.branchInput).flex_1().h_full().text_size(12.8).text_color(t.foreground)))
      .child(div().px(8).text_size(11.5).text_color(this.branchMessage ? t.blocked : t.dim).truncate().child(help));
  }

  // Repos can have thousands of remote branches. Only build the visible rows.
  branchList(t, note) {
    const rows = this.rows;
    // A popup sizes to its content. The virtual list needs a definite height.
    const height = ROW_HEIGHT * Math.min(11, rows.length + (note ? 1 : 0));
    const key = (r) => r.checkout?.path ?? r.remote?.base ?? r.action;
    const list = v_virtual_list("rs-branches", rows.length, ROW_HEIGHT, (i) => key(rows[i]),
      ({ start, end }) => rows.slice(start, end).map((r, i) => this.row(key(r), start + i, r, t)))
      .size_full().track_scroll(this.branchScroll)
      .on_item_click((id, cx) => {
        if (this.rows === rows) this.choose(rows.findIndex((r) => key(r) === id), cx);
      });
    return v_flex().h(height).min_h(0)
      .when(Boolean(note), (el) => el.child(note))
      .child(div().relative().flex_1().min_h(0).child(list).child(Scrollbar.vertical("rs-branches").absolute().inset_0()));
  }

  list(t) {
    const note = this.note(t);
    const count = this.rows.length;
    this.at = Math.max(0, Math.min(this.at, count - 1));
    const virtual = this.step === "checkouts" && count > 0;
    // Bring the cursor's row into view when it moves.
    const at = count ? this.at + (note && !virtual ? 1 : 0) : -1;
    const shown = `${this.step}:${at}`;
    if (shown !== this.shown) {
      this.shown = shown;
      if (virtual) this.branchScroll.scroll_to_item(at, "center");
      else if (at >= 0) this.scroll.scroll_to_item(at);
    }
    if (virtual) return this.branchList(t, note);
    const children = note ? [note] : [];
    for (let i = 0; i < count; i++) {
      const r = this.rows[i];
      const line = this.row(`rs-${this.step}-${i}`, i, r, t)
        .on_click((_e, cx) => { if (this.rows[i] === r) this.choose(i, cx); });
      const pools = r.profile?.pools;
      children.push(pools?.length ? v_flex().flex_none().child(line).children(pools.map((p) => this.pool(p, t))) : line);
    }
    return v_flex().id("rs-list").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll).children(children);
  }

  render() {
    const t = theme();
    return v_flex().id("repo-start").track_focus(this.handle).size_full().min_h(0).p(5).bg(t.popover).text_size(12.8)
      .on_key_down((e, cx) => this.onKey(e, cx))
      .child(h_flex().h(26).flex_none().px(8).gap(9).items_center().text_size(11.5).text_color(t.dim)
        .child(div().flex_1().min_w(0).truncate().child(this.title()))
        .when(this.step === "profiles" || this.step === "continue", (el) => el.child(div().w(44).text_right().child("5h")).child(div().w(44).text_right().child("week")).child(div().w(52).text_right().child("resets"))))
      .when(Boolean(this.filterInput), (el) => el.child(h_flex().h(31).flex_none().mx(3).mb(4).px(8).gap(9).items_center().rounded(7).border_1().border_color(t.accent).bg(t.background)
        .child(icon("search").text_color(t.dim))
        .child(Input.new(this.filterInput).flex_1().h_full().text_size(12.8).text_color(t.foreground))))
      .child(this.list(t));
  }
}

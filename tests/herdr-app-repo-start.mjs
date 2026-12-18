#!/usr/bin/env node
// Tests the data of the Herdr app's repo-start popup mod: the step it opens
// at, the row that Enter picks, the checkouts of a
// repo from git's porcelain list, the profiles and repos that cs lists as TSV,
// the Claude profiles a saved session can continue in and their homes,
// the fzf-like filter, the branch name rule, the folder of a new worktree and
// the command that makes it.
// A small stand-in for the app also exercises the popup's click handler.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { firstStep, enterAt, checkouts, profiles, otherClaudeProfiles, claudeHome, repos, filter, choices, branchError, worktreeFolder, newWorktreeArgs } from "../herdr-app/mods/repo-start/model.js";

const src = "/Users/me/.local/src/";
let cases = 0;
function test(name, fn) {
  fn();
  cases++;
  if (process.env.VERBOSE) console.log(`ok ${name}`);
}

test("firstStep: a folder's profiles, or continue for step continue; else repos with no repo, the branch name for step branch, else the checkouts", () => {
  assert.equal(firstStep(undefined), "repos");
  assert.equal(firstStep({ open: [] }), "repos");
  assert.equal(firstStep({ step: "branch", open: [] }), "repos");
  assert.equal(firstStep({ repo: "jpc/atlas", path: `${src}jpc/atlas/main`, open: [] }), "checkouts");
  assert.equal(firstStep({ repo: "jpc/atlas", path: `${src}jpc/atlas/main`, open: [], step: "branch" }), "branch");
  assert.equal(firstStep({ folder: `${src}jpc/atlas/main`, label: "main" }), "profiles");
  assert.equal(firstStep({ folder: `${src}jpc/atlas/main`, label: "main", repo: "jpc/atlas" }), "profiles");
  const session = { target: "abc", title: "Fix login", profile: "work" };
  assert.equal(firstStep({ step: "continue", folder: `${src}jpc/atlas/main`, session }), "continue");
});

test("checkouts: the primary clone first, then git's order, with a detached HEAD as null and open ones marked", () => {
  const porcelain = [
    `worktree ${src}jpc/atlas/main`, "HEAD aaa", "branch refs/heads/main", "",
    `worktree ${src}jpc/atlas/feat-x`, "HEAD bbb", "branch refs/heads/feat/x", "",
    `worktree ${src}jpc/atlas/review`, "HEAD ccc", "detached", "",
    `worktree ${src}jpc/atlas/gone`, "HEAD ddd", "branch refs/heads/fix/gone", "prunable gitdir file points to non-existent location", "",
    `worktree ${src}jpc/atlas/locked`, "HEAD eee", "branch refs/heads/exp/held", "locked", "",
  ].join("\n");
  assert.deepEqual(checkouts(porcelain, new Set([`${src}jpc/atlas/feat-x`])), [
    { path: `${src}jpc/atlas/main`, branch: "main", folder: "main", primary: true, open: false },
    { path: `${src}jpc/atlas/feat-x`, branch: "feat/x", folder: "feat-x", primary: false, open: true },
    { path: `${src}jpc/atlas/review`, branch: null, folder: "review", primary: false, open: false },
    { path: `${src}jpc/atlas/locked`, branch: "exp/held", folder: "locked", primary: false, open: false },
  ]);
});

test("checkouts: open paths can be an array; a bare entry is skipped; no output gives none", () => {
  const porcelain = `worktree /srv/repo.git\nbare\n\nworktree /srv/repo/main\nHEAD aaa\nbranch refs/heads/main\n`;
  assert.deepEqual(checkouts(porcelain, ["/srv/repo/main"]), [
    { path: "/srv/repo/main", branch: "main", folder: "main", primary: false, open: true },
  ]);
  assert.deepEqual(checkouts("", []), []);
  assert.deepEqual(checkouts(undefined), []);
});

test("profiles: agy's second pool joins the row above and is not a row; picked is the preselected index", () => {
  const tsv = [
    ["work", "work", "claude", "12", "40", "2h 10m", ""],
    ["codex", "codex", "codex", "", "", "", ""],
    ["agy", "agy · Gemini", "agy", "5", "20", "3d", "1"],
    ["", "Claude/GPT", "", "70", "90", "4h", ""],
  ].map((r) => r.join("\t")).join("\n") + "\n";
  assert.deepEqual(profiles(tsv), {
    rows: [
      { id: "work", label: "work", tool: "claude", fiveHour: 12, week: 40, resets: "2h 10m", pools: [] },
      { id: "codex", label: "codex", tool: "codex", fiveHour: null, week: null, resets: null, pools: [] },
      { id: "agy", label: "agy · Gemini", tool: "agy", fiveHour: 5, week: 20, resets: "3d", pools: [
        { label: "Claude/GPT", tool: "", fiveHour: 70, week: 90, resets: "4h" },
      ] },
    ],
    picked: 2,
  });
});

test("profiles: none picked gives 0; an empty list gives no rows; a pool with no row above is dropped", () => {
  assert.equal(profiles("a\tA\tclaude\t1\t2\t\t\nb\tB\tclaude\t\t\t\t\n").picked, 0);
  assert.deepEqual(profiles(""), { rows: [], picked: 0 });
  assert.deepEqual(profiles(undefined), { rows: [], picked: 0 });
  assert.deepEqual(profiles("\tClaude/GPT\t\t1\t2\t\t\n"), { rows: [], picked: 0 });
});

test("otherClaudeProfiles: the Claude profiles but the session's, with picked on cs's preselected one, else the first", () => {
  const list = profiles([
    ["work", "work", "claude", "12", "40", "2h", ""],
    ["codex", "codex", "codex", "", "", "", ""],
    ["default", "default", "claude", "5", "20", "3d", "1"],
    ["/Users/me/.claude-default", ".claude-default", "claude", "", "", "", ""],
    ["agy", "agy · Gemini", "agy", "5", "20", "3d", ""],
  ].map((r) => r.join("\t")).join("\n"));
  const [work, , def, path] = list.rows;
  assert.deepEqual(otherClaudeProfiles(list, "work"), { rows: [def, path], picked: 0 });
  assert.deepEqual(otherClaudeProfiles(list, "/Users/me/.claude-default"), { rows: [work, def], picked: 1 });
  // cs preselects the session's own profile, which is not a row: the first.
  assert.deepEqual(otherClaudeProfiles(list, "default"), { rows: [work, path], picked: 0 });
  assert.deepEqual(otherClaudeProfiles(profiles("work\twork\tclaude\t\t\t\t1\n"), "work"), { rows: [], picked: 0 });
  assert.deepEqual(otherClaudeProfiles(profiles(""), "work"), { rows: [], picked: 0 });
});

test("claudeHome: an absolute id as is, default as ~/.claude, else ~/.claude-<id>, reserved words too", () => {
  assert.equal(claudeHome("/Users/me/.claude-default", "/Users/me"), "/Users/me/.claude-default");
  assert.equal(claudeHome("default", "/Users/me"), "/Users/me/.claude");
  assert.equal(claudeHome("work", "/Users/me"), "/Users/me/.claude-work");
  assert.equal(claudeHome("session", "/Users/me"), "/Users/me/.claude-session");
});

test("repos: key, label, path and pinned in cs's order; an empty list gives none", () => {
  const tsv = `jpc/atlas\tatlas\t${src}jpc/atlas/main\t1\njpc/dotfiles\tdotfiles\t/Users/me/.dotfiles\t0\n\n`;
  assert.deepEqual(repos(tsv), [
    { key: "jpc/atlas", label: "atlas", path: `${src}jpc/atlas/main`, pinned: true },
    { key: "jpc/dotfiles", label: "dotfiles", path: "/Users/me/.dotfiles", pinned: false },
  ]);
  assert.deepEqual(repos(""), []);
});

test("filter: a case-insensitive subsequence of label or key, in the input order", () => {
  const rows = [
    { key: "jpc/atlas", label: "atlas" },
    { key: "acme/api", label: "api" },
    { key: "jpc/dotfiles", label: "dotfiles" },
  ];
  assert.equal(filter(rows, ""), rows);
  assert.equal(filter(rows, "  "), rows);
  assert.deepEqual(filter(rows, "AS").map((r) => r.key), ["jpc/atlas"]);
  assert.deepEqual(filter(rows, "a").map((r) => r.key), ["jpc/atlas", "acme/api"]);
  assert.deepEqual(filter(rows, "jpcdf").map((r) => r.key), ["jpc/dotfiles"]);
  assert.deepEqual(filter(rows, "jpc atl").map((r) => r.key), ["jpc/atlas"]);
  assert.deepEqual(filter(rows, "sa"), []);
  const unicode = [{ key: "org/🚀-api", label: "🚀-api" }];
  assert.deepEqual(filter(unicode, "🚀a"), unicode);
  assert.deepEqual(filter([{ id: "work", label: "Work" }], "wk").map((r) => r.id), ["work"]);
});

test("choices: a pending search uses the new list, and clearing it restores the original order", () => {
  const rows = repos("jpc/atlas\tatlas\t/tmp/a\t1\nacme/api\tBackend\t/tmp/b\t0");
  assert.deepEqual(choices("repos", null, "acme end"), [{ action: "empty" }]);
  assert.deepEqual(choices("repos", rows, "acme end"), [{ repo: rows[1] }, { action: "empty" }]);
  assert.deepEqual(choices("repos", rows, "atl"), [{ repo: rows[0] }, { action: "empty" }]);
  assert.deepEqual(choices("repos", rows, ""), [{ repo: rows[0] }, { repo: rows[1] }, { action: "empty" }]);
  assert.deepEqual(choices("repos", [], "atl"), [{ action: "empty" }]);
});

test("choices: the extra actions follow the checkout or profile and never start a terminal or saved session on a new branch", () => {
  const checkout = { path: "/tmp/a", branch: "main" };
  const profile = { id: "work", pools: [{ label: "Gemini" }] };
  assert.deepEqual(choices("checkouts", null), []);
  assert.deepEqual(choices("checkouts", [checkout]), [{ checkout }, { action: "branch" }]);
  assert.deepEqual(choices("branch"), []);
  assert.deepEqual(choices("profiles", null, "", { folder: "/tmp/a" }), [{ action: "terminal" }, { action: "saved" }]);
  assert.deepEqual(choices("profiles", { rows: [profile] }, "", { folder: "/tmp/a" }), [{ profile }, { action: "terminal" }, { action: "saved" }]);
  assert.deepEqual(choices("profiles", { rows: [profile] }, "", { branch: "fix/bug-one" }), [{ profile }]);
});

test("choices: continue has only the profiles to continue in", () => {
  const profile = { id: "work", tool: "claude", pools: [] };
  assert.deepEqual(choices("continue", null, "", { folder: "/tmp/a" }), []);
  assert.deepEqual(choices("continue", { rows: [] }, "", { folder: "/tmp/a" }), []);
  assert.deepEqual(choices("continue", { rows: [profile] }, "", { folder: "/tmp/a" }), [{ profile }]);
});

test("branchError: null for <type>/<slug> by the rule, else why not", () => {
  for (const ok of ["feat/token-refresh", "fix/eng-142-token-refresh", "exp/try-new-popup", "ci/a-b-c-d-e"]) assert.equal(branchError(ok), null, ok);
  assert.equal(branchError("token-refresh"), "Use <type>/<slug> with one /");
  assert.equal(branchError("feat/auth/token-refresh"), "Use <type>/<slug> with one /");
  assert.equal(branchError(""), "Use <type>/<slug> with one /");
  assert.equal(branchError("feature/token-refresh"), "Type is one of feat, fix, refactor, perf, docs, test, build, ci, chore, exp");
  assert.equal(branchError("feat/Token-Refresh"), "Slug is lowercase kebab-case");
  assert.equal(branchError("feat/token_refresh"), "Slug is lowercase kebab-case");
  assert.equal(branchError("feat/token--refresh"), "Slug is lowercase kebab-case");
  assert.equal(branchError("feat/"), "Slug is lowercase kebab-case");
  assert.equal(branchError("feat/refresh"), "Slug has 2 to 5 words");
  assert.equal(branchError("feat/a-b-c-d-e-f"), "Slug has 2 to 5 words");
  assert.equal(branchError("feat/internationalization-localization-support"), "Slug has at most 40 characters");
});

test("worktreeFolder: <src><owner>/<repo>/<branch with each / as ->", () => {
  assert.equal(worktreeFolder(src, "jpc/atlas", "feat/token-refresh"), `${src}jpc/atlas/feat-token-refresh`);
  assert.equal(worktreeFolder(src, "jpc/dotfiles", "main"), `${src}jpc/dotfiles/main`);
});

test("wt starts cs in the new worktree and clears the profile variable before the session", () => {
  // Only env sees the id as an argument. Neither wt's templates nor zsh parse it.
  for (const id of ["/Users/me/.claude-default", "a b", "codex-reserve", "{{ branch }}", "a{%x%}", "o'k", "$(exit 42)", "$HOME", "-x"]) {
    assert.deepEqual(newWorktreeArgs("feat/token-refresh", id), [
      "env", `HERDR_CS_PROFILE=${id}`, "wt", "switch", "-c", "feat/token-refresh", "--no-cd", "-x", "zsh", "--", "-c",
      'set -- "$HERDR_CS_PROFILE"; unset HERDR_CS_PROFILE; "$HOME/.local/bin/cs" --here --start "$1"; exec zsh -i',
    ]);
  }
});

test("enterAt: nothing while the list loads, so Enter never takes Empty space or Terminal for a row still to come", () => {
  // Header "+", `atl` typed while cs lists the repos: only Empty space is there.
  assert.equal(enterAt({ at: 0, count: 1, loading: true }), null);
  // Profiles still loading: only Terminal and Saved sessions are there.
  assert.equal(enterAt({ at: 0, count: 2, loading: true }), null);
  // Profiles loaded: the cursor's row, which starts on the picked one.
  assert.equal(enterAt({ at: 2, count: 4 }), 2);
});

test("enterAt: a filter that matches no repo picks nothing, unless the arrows chose Empty space", () => {
  assert.equal(enterAt({ at: 0, count: 1, unmatched: true }), null);
  assert.equal(enterAt({ at: 0, count: 1, unmatched: true, moved: true }), 0);
  assert.equal(enterAt({ at: 0, count: 1 }), 0);
  assert.equal(enterAt({ at: 0, count: 0 }), null);
  assert.equal(enterAt({ at: 3, count: 3 }), null);
});

// Capture the click handler and space.new calls without opening a window.
const host = `data:text/javascript,${encodeURIComponent(`
  export class View {}
  export const calls = [], run = (...args) => calls.push(args);
  export const props = () => ({}), closeOverlay = () => {};
  export function div() {
    return new Proxy({ on_click(fn) { this.click = fn; return this; } }, {
      get: (node, key) => node[key] ?? function () { return this; },
    });
  }
  export { div as h_flex, div as svg };
  export const home = () => "/Users/me";
  export let image, v_flex, InputState, Input, ScrollHandle, exec, theme, knownAgents, checking;
`)}`;
const hooks = registerHooks({
  resolve(name, context, next) {
    if (["gpui-kit", "gpui-base", "herdr"].includes(name)) return { url: host, shortCircuit: true };
    return next(name, context);
  },
});
const { default: RepoStart } = await import("../herdr-app/mods/repo-start/main.js");
hooks.deregister();
const { calls } = await import(host);
const cx = { notify() {} };

test("a new branch with no profiles shows a message", () => {
  const popup = new RepoStart();
  popup.step = "profiles";
  popup.target = { branch: "fix/test-case" };
  popup.lists = { profiles: profiles("") };
  popup.updateChoices();
  assert.ok(popup.note({}));
});

test("a delayed click on Terminal cannot launch the profile that replaced it", () => {
  calls.length = 0;
  const popup = new RepoStart();
  popup.step = "profiles";
  popup.target = { folder: "/tmp/a" };
  popup.lists = { profiles: null };
  popup.agents = [];
  popup.updateChoices();
  const first = () => popup.row("rs-profiles-0", 0, popup.rows[0], {});
  const terminal = first();
  popup.lists.profiles = profiles("work\tWork\tclaude");
  popup.updateChoices();
  terminal.click({}, cx);
  assert.deepEqual(calls, []);
  first().click({}, cx);
  assert.deepEqual(calls, [["space.new", { folder: "/tmp/a", machine: "", argv: ["/Users/me/.local/bin/cs", "--here", "--start", "work"] }]]);
});

console.log(`herdr-app repo-start: ${cases} cases passed`);

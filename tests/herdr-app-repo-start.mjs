#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  firstStep, listLines, startAt, keyHints, ACTIONS_KEY, hasActions, lineAt, enterAt, profiles, otherClaudeProfiles,
  claudeHome, repos, withPins, expandHome, choices, loadingText, failedText,
} from "../herdr-app/mods/repo-start/model.js";
import {
  checkouts, branchList, worktreeFacts, pullRequests, stateHint, branchFacts, actionHints,
  pruneCandidates, mergedWithChanges, mergedCount, newWorktreeArgs, branchError,
} from "../herdr-app/mods/repo-start/branches.js";
import {
  sessionsAt, busyIn, gitLine, sessionsLine, submoduleText, tildePath, lossOf, lossText, worktreeRequest, cleanupRows, cleanupRequest,
} from "../herdr-app/mods/repo-start/actions.js";
// The engine's own checks of a request, to hold the popup to the contract.
import { worktreeRequestError, seenChanged, removeArgs, cleanupRemovals, remoteDeleteBlock, submoduleLoss } from "../herdr-app/mods/repo-spaces/worktree.js";
import { icon } from "../herdr-app/mods/repo-spaces/menus.js";

const src = "/Users/me/.local/src/";
let cases = 0;
function test(name, fn) {
  fn();
  cases++;
  if (process.env.VERBOSE) console.log(`ok ${name}`);
}

test("the popup opens at the step requested by each sidebar button", () => {
  const repo = "jpc/atlas", folder = `${src}jpc/atlas/main`;
  assert.equal(firstStep({ open: [] }), "repos");
  assert.equal(firstStep({ repo, path: folder }), "checkouts");
  assert.equal(firstStep({ repo, path: folder, step: "branch" }), "branch");
  assert.equal(firstStep({ repo, folder }), "profiles");
  assert.equal(firstStep({ step: "continue", folder }), "continue");
});

test("Start explains which part of a new branch name needs to change", () => {
  const valid = [
    ...["feat", "fix", "refactor", "perf", "docs", "test", "build", "ci", "chore", "exp"].map((type) => `${type}/a-b`),
    "fix/eng-142-token-refresh-now", "feat/a-" + "b".repeat(38),
  ];
  for (const branch of valid) assert.equal(branchError(branch), null, branch);
  for (const branch of [null, 42, ["fix/a-b"], "", "a-b", "fix/a/b"]) {
    assert.equal(branchError(branch), "Use <type>/<slug> with one /");
  }
  assert.equal(branchError("other/a-b"), "Type is one of feat, fix, refactor, perf, docs, test, build, ci, chore, exp");
  for (const branch of ["fix/a-B", "fix/a_b", "fix/a--b", "fix/a-b-"]) {
    assert.equal(branchError(branch), "Slug is lowercase kebab-case");
  }
  assert.equal(branchError("fix/a"), "Slug has 2 to 5 words");
  assert.equal(branchError("feat/a-b-c-d-e-f"), "Slug has 2 to 5 words");
  assert.equal(branchError("feat/a-" + "b".repeat(39)), "Slug has at most 40 characters");
});

test("git checkouts keep their order and open state, skipping prunable worktrees", () => {
  const porcelain = [
    `worktree ${src}jpc/atlas/main`, "HEAD aaa", "branch refs/heads/main", "",
    `worktree ${src}jpc/atlas/feat-x`, "HEAD bbb", "branch refs/heads/feat/x", "",
    `worktree ${src}jpc/atlas/review`, "HEAD ccc", "detached", "",
    `worktree ${src}jpc/atlas/gone`, "HEAD ddd", "branch refs/heads/fix/gone", "prunable gitdir file points to non-existent location", "",
  ].join("\n");
  assert.deepEqual(checkouts(porcelain, [`${src}jpc/atlas/feat-x`]), [
    { path: `${src}jpc/atlas/main`, branch: "main", folder: "main", primary: true, open: false },
    { path: `${src}jpc/atlas/feat-x`, branch: "feat/x", folder: "feat-x", primary: false, open: true },
    { path: `${src}jpc/atlas/review`, branch: null, folder: "review", primary: false, open: false },
  ]);
});

test("branch search keeps checkouts first and distinguishes remotes with the same branch", () => {
  const checkout = { path: `${src}jpc/atlas/feat-login`, branch: "feat/login" };
  const local = [checkout];
  const refs = [
    "refs/heads/feat/login\t\trefs/remotes/origin/trunk", "refs/heads/parked", "refs/heads/origin/shadow",
    "refs/heads/release", "refs/heads/web/v2", "refs/heads/fix/a/c",
    "refs/remotes/origin/release/v2", "refs/remotes/origin/web",
    "refs/remotes/origin/symbol\trefs/remotes/origin/main", "refs/remotes/origin/HEAD", "refs/tags/origin/ambiguous",
    ...["feat/login", "feat-login", "trunk", "parked", "shadow", "ambiguous", "-y", "@", "{{branch}}", "fix/a/b"].map((b) => `refs/remotes/origin/${b}`),
    "refs/remotes/team/fork/fix/a/b",
  ].join("\n");
  const list = branchList(local, refs, "origin\nteam\nteam/fork\n", `${src}jpc/atlas`);
  const byCase = (ignoreCase) => branchList(local, "refs/remotes/origin/feat-Login", "origin", `${src}jpc/atlas`, ignoreCase).remote;
  assert.deepEqual(byCase(true), []);
  assert.deepEqual(byCase(false), [{ branch: "feat-Login", base: "origin/feat-Login", remote: "origin" }]);
  const origin = { remote: { branch: "fix/a/b", base: "origin/fix/a/b", remote: "origin" } };
  const fork = { remote: { branch: "fix/a/b", base: "team/fork/fix/a/b", remote: "team/fork" } };
  const existing = ["parked", "origin/shadow", "release", "web/v2", "fix/a/c"].map((branch) => ({ branch: { branch, existing: true } }));
  assert.deepEqual(choices("checkouts", list), [{ checkout }, ...existing, origin, fork, { action: "branch" }]);
  assert.deepEqual(choices("checkouts", list, "fork fab"), [fork, { action: "branch" }, { action: "create", name: "fork fab" }]);
  assert.deepEqual(choices("checkouts", list, "missing"), [{ action: "branch" }, { action: "create", name: "missing" }]);
  assert.deepEqual(choices("checkouts", { local, remote: [], warning: "git failed" }), [{ checkout }, { action: "branch" }]);
});

test("a local branch without a checkout shows once, under Local branches, tracked or not", () => {
  const refs = [
    "refs/heads/main\t\trefs/remotes/origin/main\t",
    "refs/heads/topic\t\trefs/remotes/other/topic\t[ahead 2]",
    "refs/heads/feat/solo\t\t\t",
    "refs/heads/-x\t\t\t", "refs/heads/feat/a{b}\t\t\t", "refs/heads/feat-taken\t\t\t",
    "refs/remotes/origin/main", "refs/remotes/origin/topic", "refs/remotes/other/topic",
  ].join("\n");
  const local = [
    { path: `${src}jpc/atlas`, branch: "main", primary: true },
    { path: `${src}jpc/atlas/feat-taken`, branch: null },
  ];
  const { branches, remote } = branchList(local, refs, "origin\nother\n", `${src}jpc/atlas`);
  assert.deepEqual(branches, [{ branch: "topic", existing: true }, { branch: "feat/solo", existing: true }]);
  assert.deepEqual(remote, []);
  const differentCase = refs.replace("refs/heads/topic", "refs/heads/Topic");
  assert.deepEqual(branchList([], differentCase, "origin\nother", `${src}jpc/atlas`, true).remote, []);
  assert.deepEqual(newWorktreeArgs(branches[0], "work").slice(2, 7), ["wt", "switch", "topic", "--no-cd", "-x"]);
});

test("the branch list groups worktrees, local and remote branches under headers the cursor skips", () => {
  const main = { path: `${src}jpc/atlas`, branch: "main", primary: true };
  const feat = { path: `${src}jpc/atlas/feat-x`, branch: "feat/x", primary: false };
  const topic = { branch: "topic", existing: true };
  const fix = { branch: "fix/a", base: "origin/fix/a", remote: "origin" };
  const list = { local: [main, feat], branches: [topic], remote: [fix] };
  const rows = choices("checkouts", list, "");
  assert.deepEqual(rows, [{ checkout: main }, { checkout: feat }, { branch: topic }, { remote: fix }, { action: "branch" }]);
  assert.deepEqual(listLines(rows), [
    { header: "Worktrees" }, { at: 0 }, { at: 1 }, { header: "Local branches" }, { at: 2 }, { header: "Remote branches" }, { at: 3 },
  ]);
  assert.deepEqual(listLines(choices("checkouts", list, "fix")), [{ header: "Remote branches" }, { at: 0 }]);
});

test("typed text that names no branch exactly offers to create it, with the cursor there when nothing matches", () => {
  const list = { local: [{ path: "/a", branch: "main" }], branches: [{ branch: "feat/old-one", existing: true }], remote: [{ branch: "fix/a", base: "origin/fix/a", remote: "origin" }] };
  for (const exact of ["main", "feat/old-one", "fix/a", "origin/fix/a", " main "]) {
    assert.equal(choices("checkouts", list, exact).some((r) => r.action === "create"), false, exact);
  }
  const partial = choices("checkouts", list, "feat/old");
  assert.deepEqual(partial.slice(-2), [{ action: "branch" }, { action: "create", name: "feat/old" }]);
  assert.equal(startAt(partial), 0);
  const none = choices("checkouts", list, "feat/new-thing");
  assert.deepEqual(none, [{ action: "branch" }, { action: "create", name: "feat/new-thing" }]);
  assert.equal(startAt(none), 1);
  assert.equal(startAt(choices("repos", [], "zz")), 0);
});

test("the profiles of a folder with sessions also go to each session, and the cursor stays on the profile", () => {
  const list = profiles("work\twork\tclaude\t\t\t\t\ncodex\tcodex\tcodex\t\t\t\t1");
  const here = { path: "/a", title: "fix login", status: "idle", pane: "p1", space: "s1" };
  const sessions = sessionsAt([here, { ...here, path: "/b" }], "/a");
  assert.deepEqual(sessions, [here]);
  const rows = choices("profiles", list, "", { folder: "/a", sessions });
  assert.deepEqual(rows.map((r) => r.profile?.id ?? r.session?.title ?? r.action), ["work", "codex", "fix login", "terminal", "saved"]);
  assert.equal(rows[list.picked].profile.id, "codex");
  assert.deepEqual(sessionsAt(undefined, "/a"), []);
  assert.equal(choices("profiles", list, "", { folder: "/a", branch: "feat/x-y", sessions }).some((r) => r.session), false);
});

test("git gives each local branch its remote, a gone upstream and the commits not pushed", () => {
  const refs = [
    "refs/heads/feat/x\t\trefs/remotes/team/fork/feat/x\t[ahead 3, behind 1]",
    "refs/heads/gone\t\trefs/remotes/origin/gone\t[gone]",
    "refs/heads/solo\t\t\t", "refs/heads/stacked\t\trefs/heads/main\t[ahead 1]",
    "refs/remotes/origin/main\t\t\t",
  ].join("\n");
  const { upstreams } = branchList([], refs, "origin\nteam\nteam/fork\n", `${src}jpc/atlas`);
  assert.deepEqual([...upstreams], [
    ["feat/x", { remote: "team/fork", head: "feat/x", gone: false, ahead: 3 }],
    ["gone", { remote: "origin", head: "gone", gone: true, ahead: 0 }],
  ]);
});

test("wt list gives each branch, or detached worktree, its merged and changes facts", () => {
  const json = JSON.stringify({ items: [
    { branch: "main", worktree: { path: "/a", main: true, changes: { staged: false, modified: false } }, display: { state: "is_main" } },
    { branch: "feat/x", worktree: { path: "/a/x", changes: { staged: false, untracked: true } }, display: { state: "ahead" } },
    { branch: "done", worktree: null, display: { state: "integrated" } },
    { branch: "fresh", display: { state: "empty" } },
    { branch: null, worktree: { path: "/a/d", detached: true, changes: null } },
    { branch: "theirs", remote: "origin", display: { state: "integrated" } },
  ] });
  assert.deepEqual([...worktreeFacts(json)], [
    ["main", { merged: false, changes: false }],
    ["feat/x", { merged: false, changes: true }],
    ["done", { merged: true, changes: false }],
    ["fresh", { merged: true, changes: false }],
    ["/a/d", { merged: false, changes: false }],
  ]);
  assert.throws(() => worktreeFacts("not json"));
});

test("gh keeps one pull request per branch: an open one, else the newest, with where each merged or closed one ended", () => {
  const prs = pullRequests(JSON.stringify([
    { number: 9, state: "CLOSED", headRefName: "feat/x", headRefOid: "c9", isCrossRepository: false, isDraft: false, url: "u9" },
    { number: 4, state: "OPEN", headRefName: "feat/x", headRefOid: "c4", isCrossRepository: false, isDraft: true, url: "u4" },
    { number: 7, state: "MERGED", headRefName: "fix/y", headRefOid: "c7", isCrossRepository: false, isDraft: false, url: "u7" },
    { number: 8, state: "CLOSED", headRefName: "fix/y", headRefOid: "c8", isCrossRepository: false, isDraft: false, url: "u8" },
    { number: 3, state: "OPEN" },
  ]));
  assert.deepEqual([...prs], [
    ["feat/x", { number: 4, state: "OPEN", draft: true, url: "u4", endedAt: ["c9"] }],
    ["fix/y", { number: 8, state: "CLOSED", draft: false, url: "u8", endedAt: ["c7", "c8"] }],
  ]);
});

test("each branch row shows one state hint, by priority", () => {
  const checkout = (branch, more = {}) => ({ checkout: { path: `/a/${branch}`, branch, primary: false, ...more } });
  const facts = {
    upstreams: new Map([
      ["merged", { remote: "origin", gone: true, ahead: 2 }], ["gone", { remote: "origin", gone: true, ahead: 0 }],
      ["dirty", { remote: "origin", gone: false, ahead: 1 }], ["ahead", { remote: "origin", gone: false, ahead: 4 }],
      ["open", { remote: "origin", gone: false, ahead: 0 }], ["closed", { remote: "origin", gone: false, ahead: 0 }],
      ["synced", { remote: "fork", gone: false, ahead: 0 }],
    ]),
    wt: new Map([["merged", { merged: true, changes: true }], ["dirty", { merged: false, changes: true }], ["/a/head", { merged: false, changes: true }]]),
    prs: new Map([["viaPr", { number: 5, state: "MERGED" }], ["open", { number: 12, state: "OPEN" }], ["closed", { number: 2, state: "CLOSED" }], ["fix/r", { number: 6, state: "OPEN" }]]),
  };
  const hint = (row) => stateHint(row, facts);
  assert.deepEqual(hint(checkout("main", { primary: true })), { text: "primary", tone: "dim" });
  assert.deepEqual(hint(checkout("merged")), { text: "merged", tone: "done" });
  assert.deepEqual(hint({ branch: { branch: "viaPr", existing: true } }), { text: "merged", tone: "done" });
  assert.deepEqual(hint(checkout("gone")), { text: "upstream gone", tone: "muted" });
  assert.deepEqual(hint(checkout("dirty")), { text: "changes", tone: "working" });
  assert.deepEqual(hint(checkout("ahead")), { text: "↑4 unpushed", tone: "working" });
  assert.deepEqual(hint({ branch: { branch: "solo", existing: true } }), { text: "local only", tone: "muted" });
  assert.deepEqual(hint(checkout("open")), { text: "PR #12", tone: "muted" });
  assert.deepEqual(hint(checkout("closed")), { text: "PR closed", tone: "muted" });
  assert.deepEqual(hint(checkout("synced")), { text: "fork", tone: "muted" });
  assert.deepEqual(hint({ remote: { branch: "fix/r", base: "origin/fix/r", remote: "origin" } }), { text: "PR #6", tone: "muted" });
  assert.deepEqual(hint({ remote: { branch: "fix/r", base: "fork/fix/r", remote: "fork" } }), { text: "fork", tone: "muted" });
  assert.deepEqual(hint({ remote: { branch: "fix/s", base: "origin/fix/s", remote: "origin" } }), { text: "origin", tone: "muted" });
  assert.deepEqual(hint({ checkout: { path: "/a/head", branch: null, primary: false } }), { text: "changes", tone: "working" });
  assert.deepEqual(stateHint({ checkout: { path: "/a/d", branch: null, primary: false } }, {}), { text: "detached", tone: "muted" });
  // Before wt, gh and git's upstreams load, a row shows only what it knows.
  assert.equal(stateHint(checkout("solo"), {}), null);
});

test("the footer names the keys of each step", () => {
  assert.deepEqual(keyHints("checkouts", false), ["↵ open", "⌘K actions", "esc close"]);
  assert.equal(ACTIONS_KEY.keystroke, "cmd-k");
  assert.deepEqual(keyHints("actions", false), ["↵ run", "esc close"]);
  assert.deepEqual(keyHints("actions", true), ["↵ run", "esc back"]);
  assert.deepEqual(keyHints("loss", true), ["↵ choose", "esc back"]);
  assert.deepEqual(keyHints("repos", false), ["↵ open", "⌃S pin", "esc close"]);
  assert.deepEqual(keyHints("profiles", true), ["↵ open", "esc back"]);
  assert.deepEqual(keyHints("cleanup", true), ["space toggle", "⌘↵ run", "esc back"]);
});

test("agy's second quota belongs to the selected profile", () => {
  const list = profiles([
    "codex\tcodex\tcodex\t\t\t\t",
    "agy\tagy · Gemini\tagy\t5\t20\t3d\t1",
    "\tClaude/GPT\t\t70\t90\t4h\t",
  ].join("\n"));
  assert.equal(list.picked, 1);
  assert.deepEqual(list.rows, [
    { id: "codex", label: "codex", tool: "codex", fiveHour: null, week: null, resets: null, pools: [] },
    { id: "agy", label: "agy · Gemini", tool: "agy", fiveHour: 5, week: 20, resets: "3d", pools: [
      { label: "Claude/GPT", tool: "", fiveHour: 70, week: 90, resets: "4h" },
    ] },
  ]);
});

test("continue offers only other Claude profiles and keeps the suggested one when possible", () => {
  const list = profiles([
    "work\twork\tclaude\t\t\t\t",
    "codex\tcodex\tcodex\t\t\t\t",
    "default\tdefault\tclaude\t5\t20\t3d\t1",
    "/Users/me/.claude-default\t.claude-default\tclaude\t\t\t\t",
  ].join("\n"));
  const [work, , def, path] = list.rows;
  const other = otherClaudeProfiles(list, "/Users/me/.claude-default");
  assert.equal(other.picked, 1);
  assert.deepEqual(choices("continue", other, "", { folder: "/tmp/a" }), [{ profile: work }, { profile: def }]);
  assert.deepEqual(otherClaudeProfiles(list, "default"), { rows: [work, path], picked: 0 });
  assert.deepEqual(otherClaudeProfiles(profiles("work\twork\tclaude\t\t\t\t1\n"), "work"), { rows: [], picked: 0 });
});

test("continue resolves default, absolute and named Claude homes for --config", () => {
  assert.equal(claudeHome("/Users/me/.claude-default", "/Users/me"), "/Users/me/.claude-default");
  assert.equal(claudeHome("default", "/Users/me"), "/Users/me/.claude");
  assert.equal(claudeHome("session", "/Users/me"), "/Users/me/.claude-session");
});

test("repo search matches terms across owner and label and preserves the pinned order", () => {
  const rows = repos("jpc/atlas\tatlas\t/tmp/a\t1\nacme/api\tBackend\t/tmp/b\t0");
  const atlas = { key: "jpc/atlas", label: "atlas", path: "/tmp/a", pinned: true };
  const api = { key: "acme/api", label: "Backend", path: "/tmp/b", pinned: false };
  assert.deepEqual(choices("repos", rows, "ACME bnd"), [{ repo: api }, { action: "empty" }]);
  assert.deepEqual(choices("repos", rows, "sa"), [{ action: "empty" }]);
  assert.deepEqual(choices("repos", rows, ""), [{ repo: atlas }, { repo: api }, { action: "empty" }]);
});

test("pin changes follow all keys from workbench, skip missing repos and keep unpinned order", () => {
  const rows = repos("jpc/api\tapi\t/a\t1\nacme/api\tapi\t/b\t0\nacme/site\tsite\t/c\t0");
  const pinned = withPins(rows, "acme/site\nother/site\njpc/api\n");
  assert.deepEqual(pinned, [{ ...rows[2], pinned: true }, rows[0], rows[1]]);
  assert.deepEqual(withPins(rows, "acme/api\n"), [{ ...rows[1], pinned: true }, { ...rows[0], pinned: false }, rows[2]]);
  assert.deepEqual(withPins(rows, ""), [{ ...rows[0], pinned: false }, rows[1], rows[2]]);
});

test("a folder replaces the repo rows and Empty space even before discovery finishes", () => {
  const rows = repos("acme/api\tBackend\t/tmp/b\t0");
  for (const folder of ["~", "~/.", "~/.local/src", "/", "/api", "/tmp/a $(echo hi) "]) {
    assert.deepEqual(choices("repos", null, folder), [{ folder }]);
    assert.deepEqual(choices("repos", rows, folder), [{ folder }]);
  }
  assert.deepEqual(choices("repos", rows, "ac/ap"), [{ repo: rows[0] }, { action: "empty" }]);
  assert.equal(expandHome("~", "/Users/me"), "/Users/me");
  assert.equal(expandHome("~/", "/Users/me"), "/Users/me");
  assert.equal(expandHome("~/.", "/Users/me"), "/Users/me");
  assert.equal(expandHome("~/a $(echo hi) ", "/Users/me"), "/Users/me/a $(echo hi) ");
  assert.equal(expandHome("/tmp/a b", "/Users/me"), "/tmp/a b");
});

test("only existing folders offer Terminal and Saved sessions", () => {
  const profile = { id: "work" };
  assert.deepEqual(choices("profiles", { rows: [profile] }, "", { folder: "/tmp/a" }), [{ profile }, { action: "terminal" }, { action: "saved" }]);
  assert.deepEqual(choices("profiles", { rows: [profile] }, "", { branch: "fix/bug-one" }), [{ profile }]);
});

test("new worktrees require a known type and a short lowercase slug", () => {
  assert.equal(branchError("feat/token-refresh"), null);
  assert.equal(branchError("fix/eng-142-token-refresh"), null);
  for (const branch of ["feat/auth/token-refresh", "feature/token-refresh", "feat/Token-Refresh",
    "feat/refresh", "feat/a-b-c-d-e-f", "feat/internationalization-localization-support"]) {
    assert.ok(branchError(branch), branch);
  }
});

test("each step names what it loads and what it couldn't load", () => {
  assert.deepEqual(["repos", "checkouts", "profiles", "continue"].map(loadingText), ["Loading repos…", "Loading branches…", "Loading profiles…", "Loading profiles…"]);
  assert.equal(failedText("checkouts", "fatal: not a git repository"), "Couldn't load branches: fatal: not a git repository");
});

test("wt passes the profile as data outside its template and shell arguments", () => {
  const id = "/Users/me/.claude-{{ branch }}";
  assert.deepEqual(newWorktreeArgs({ branch: "feat/token-refresh" }, id), [
    "env", `HERDR_WORKBENCH_PROFILE=${id}`, "wt", "switch", "-c", "feat/token-refresh", "--no-cd", "-x", "zsh", "--", "-c",
    'set -- "$HERDR_WORKBENCH_PROFILE"; unset HERDR_WORKBENCH_PROFILE; "$HOME/.local/bin/workbench" --here --start "$1"; exec zsh -i',
  ]);
});

test("wt creates a local branch from the chosen remote and keeps both names out of the shell", () => {
  const args = newWorktreeArgs({ branch: "fix/a;$x", base: "fork/fix/a;$x" }, "work");
  assert.deepEqual(args.slice(0, 11), [
    "env", "HERDR_WORKBENCH_PROFILE=work", "wt", "switch", "-c", "fix/a;$x", "--base", "fork/fix/a;$x", "--no-cd", "-x", "zsh",
  ]);
  assert.doesNotMatch(args.at(-1), /\$x/);
});

test("Enter waits for the list and requires an explicit selection after a search misses", () => {
  assert.equal(enterAt({ at: 0, count: 1, loading: true }), null);
  assert.equal(enterAt({ at: 2, count: 4 }), 2);
  assert.equal(enterAt({ at: 0, count: 1, unmatched: true }), null);
  assert.equal(enterAt({ at: 0, count: 1, unmatched: true, moved: true }), 0);
  assert.equal(enterAt({ at: 0, count: 0 }), null);
});

// The actions step of a linked worktree on feat/x, as the popup reads it.
const primary = `${src}jpc/atlas/main`;
const featPath = `${src}jpc/atlas/feat-x`;
const facts = (more = {}) => ({
  primary, path: featPath, branch: "feat/x", isPrimary: false, detached: false, head: "abc123", status: "",
  main: "main", notInMain: 6, upstream: { remote: "origin", gone: false, ahead: 0 }, repo: "jpc/atlas", remoteHead: "abc123", remoteInMain: false, submodules: [], ...more,
});
const idle = { path: featPath, title: "fix login", status: "idle", pane: "p1", space: "s1" };
const rowsOf = (input) => choices("actions", { subject: { path: featPath, branch: "feat/x" }, facts: facts(), sessions: [], busy: [], merged: false, pr: null, gh: "ok", ...input });
const labels = (rows) => rows.map((r) => r.label ?? `session ${r.session.title}`);
const removal = (rows) => rows.filter((r) => r.act === "remove" || r.act === "delete-remote");

test("the sidebar opens the popup at a worktree's actions, also for a repo outside ~/.local/src", () => {
  assert.equal(firstStep({ step: "actions", repo: null, path: primary, worktree: featPath }), "actions");
  assert.equal(firstStep({ step: "actions", repo: "jpc/atlas", path: primary, worktree: null, branch: "feat/x" }), "actions");
  assert.equal(firstStep({ step: "actions", repo: null }), "repos");
});

test("only linked worktrees and local branches have actions", () => {
  assert.equal(hasActions({ checkout: { path: primary, branch: "main", primary: true } }), false);
  assert.equal(hasActions({ checkout: { path: featPath, branch: "feat/x", primary: false } }), true);
  assert.equal(hasActions({ checkout: { path: `${src}jpc/atlas/review`, branch: null, primary: false } }), true);
  assert.equal(hasActions({ branch: { branch: "topic", existing: true } }), true);
  assert.equal(hasActions({ remote: { branch: "fix/a", base: "origin/fix/a", remote: "origin" } }), false);
  assert.equal(hasActions({ action: "branch" }), false);
  assert.equal(hasActions(undefined), false);
});

test("the pointer's height in the branch list names its line, headers included", () => {
  const sizes = [24, 31, 31, 24, 31];
  assert.equal(lineAt(sizes, 0), 0);
  assert.equal(lineAt(sizes, 23.9), 0);
  assert.equal(lineAt(sizes, 24), 1);
  assert.equal(lineAt(sizes, 85), 2);
  assert.equal(lineAt(sizes, 86), 3);
  assert.equal(lineAt(sizes, 140), 4);
  assert.equal(lineAt(sizes, 141), -1);
  assert.equal(lineAt(sizes, -1), -1);
});

test("git gives the actions step a branch's commit and upstream", () => {
  const refs = "refs/heads/feat/x\t\trefs/remotes/origin/feat/x\t[ahead 2]\tabc123\n";
  assert.deepEqual(branchFacts(refs, "origin\n", "feat/x"), { head: "abc123", upstream: { remote: "origin", head: "feat/x", gone: false, ahead: 2 } });
  assert.deepEqual(branchFacts("refs/heads/solo\t\t\t\tdef456\n", "origin\n", "solo"), { head: "def456", upstream: null });
  assert.equal(branchFacts("refs/heads/other\t\t\t\tdef456\n", "origin\n", "solo"), null);
});

test("wt and gh tell the actions step whether a branch is merged and what GitHub knows, once read", () => {
  const wt = new Map([["feat/x", { merged: true, changes: false }]]);
  const prs = new Map([["feat/x", { number: 131, state: "OPEN" }]]);
  assert.deepEqual(actionHints({ wt, prs, done: new Set() }, "feat/x"), { merged: true, pr: { number: 131, state: "OPEN" }, gh: "ok" });
  assert.deepEqual(actionHints({ wt, prs }, "topic"), { merged: false, pr: null, gh: "ok" });
  // Before a tool is read it is checking; a tool that failed is missing,
  // and a branch wt can't judge counts as unmerged, which asks first.
  assert.deepEqual(actionHints({ wt: null, prs: null, done: new Set() }, "feat/x"), { merged: null, pr: null, gh: "checking" });
  assert.deepEqual(actionHints({ wt: null, prs: null, done: new Set(["wt", "prs"]) }, "feat/x"), { merged: false, pr: null, gh: "missing" });
});

test("an agent in the worktree or a folder in it is busy there", () => {
  const busy = [{ path: featPath, status: "working", title: "a" }, { path: `${featPath}/web`, status: "blocked", title: "b" }, { path: `${featPath}-2`, status: "working", title: "c" }];
  assert.deepEqual(busyIn(busy, featPath).map((a) => a.title), ["a", "b"]);
  assert.deepEqual(busyIn(undefined, featPath), []);
});

test("the facts of the actions step: the folder, one git line and the sessions there", () => {
  assert.equal(tildePath(featPath, "/Users/me"), "~/.local/src/jpc/atlas/feat-x");
  assert.equal(tildePath("/tmp/x", "/Users/me"), "/tmp/x");
  const pr = { number: 131, state: "OPEN" };
  assert.equal(gitLine(facts(), { merged: false, pr, gh: "ok" }), "Clean · pushed to origin · 6 commits not in main · PR #131 open");
  assert.equal(gitLine(facts({ status: " M a.js\n?? b.js\n", upstream: { remote: "origin", gone: false, ahead: 2 } }), { merged: false, pr: null, gh: "ok" }),
    "2 changed files · ↑2 not pushed to origin · 6 commits not in main · no PR");
  assert.equal(gitLine(facts({ path: null, status: null, upstream: null, notInMain: 1 }), { merged: false, pr: null, gh: "missing" }), "Local only · 1 commit not in main");
  assert.equal(gitLine(facts({ upstream: { remote: "origin", gone: true, ahead: 0 } }), { merged: true, pr: { number: 9, state: "MERGED" }, gh: "ok" }),
    "Clean · origin branch gone · merged into main · PR #9 merged");
  assert.equal(gitLine({ primary, path: featPath, branch: null, detached: true }, {}), "Detached HEAD");
  assert.equal(sessionsLine([idle, { ...idle, title: "build", status: "working" }]), "Sessions here: ○ fix login (idle), ◐ build (working)");
});

test("the sessions line's state glyphs match repo-spaces'", () => {
  for (const status of ["blocked", "done", "working", "idle"]) {
    assert.equal(sessionsLine([{ title: "a", status }]), `Sessions here: ${icon(status)} a (${status})`, status);
  }
});

test("a worktree's actions go to its sessions and the PR, then remove it, with the cursor on keeping the branch", () => {
  const rows = rowsOf({ sessions: [idle], pr: { number: 131, state: "OPEN" } });
  assert.deepEqual(labels(rows), ["session fix login", "Open PR #131 in browser", "Remove worktree, keep branch", "Remove and delete unmerged branch…", "Delete origin/feat/x"]);
  assert.deepEqual(rows.map((r) => r.sep ?? false), [false, false, true, false, false]);
  assert.equal(rows[2].meta, "closes 1 space");
  assert.equal(rows[3].meta, "6 not in main");
  assert.equal(rows[4].off, "PR is open");
  assert.equal(startAt(rows), 2);
  assert.deepEqual(labels(rowsOf({ facts: facts({ remoteHead: "" }) })), ["Remove worktree, keep branch", "Remove and delete unmerged branch…"]);
  assert.equal(rowsOf({ facts: facts({ remoteHead: "" }) }).some((r) => r.sep), false);
  assert.deepEqual(labels(rowsOf({ pr: null })).slice(0, 1), ["Create PR"]);
});

test("a merged worktree's actions start on deleting its branch, and changes make each removal ask", () => {
  const merged = rowsOf({ merged: true, pr: { number: 9, state: "MERGED", endedAt: ["abc123"] } });
  assert.deepEqual(labels(merged), ["Open PR #9 in browser", "Remove worktree, keep branch", "Remove and delete branch", "Delete origin/feat/x"]);
  assert.equal(merged[3].off, undefined);
  assert.equal(startAt(merged), 2);
  const dirty = rowsOf({ merged: true, facts: facts({ status: " M a.js\n" }) });
  assert.deepEqual(labels(removal(dirty)), ["Remove worktree, keep branch…", "Remove and delete branch…", "Delete origin/feat/x"]);
  const remote = rowsOf({ pr: { number: 4, state: "CLOSED", endedAt: ["abc123"] } }).at(-1);
  assert.equal(remote.off, undefined);
  // The branch list draws a row with `remote` as a remote branch.
  assert.deepEqual([remote.remote, remote.remoteName], [undefined, "origin"]);
  assert.equal(rowsOf({ facts: facts({ remoteHead: "abc123" }), pr: null, merged: false }).at(-1).off, "not merged");
});

test("an agent there turns every removal off and keeps its session and PR", () => {
  const rows = rowsOf({ sessions: [idle], busy: [{ path: featPath, status: "blocked", title: "x" }], merged: true, pr: { number: 9, state: "MERGED" } });
  assert.deepEqual(removal(rows).map((r) => r.off), ["agent blocked", "agent blocked", "agent blocked"]);
  assert.deepEqual(rows.filter((r) => !r.off).map((r) => r.session?.title ?? r.act), ["fix login", "pr"]);
  assert.equal(startAt(rows), 0);
  assert.equal(removal(rowsOf({ busy: [{ path: featPath, status: "working", title: "x" }] }))[0].off, "agent working");
});

test("removal rows wait for git and wt, and say why they are off", () => {
  const loading = choices("actions", { subject: { path: featPath, branch: "feat/x" }, facts: null, sessions: [idle], busy: [], merged: null, pr: null, gh: "checking" });
  assert.deepEqual(labels(loading), ["session fix login", "Remove worktree, keep branch", "Remove and delete branch"]);
  assert.deepEqual(removal(loading).map((r) => r.off), ["checking", "checking"]);
  assert.deepEqual(removal(rowsOf({ merged: null, facts: facts({ remoteInMain: true }) })).map((r) => r.off), [undefined, "checking", undefined]);
  assert.equal(rowsOf({ gh: "checking" }).at(-1).off, "checking");
  assert.deepEqual(removal(rowsOf({ facts: facts({ isPrimary: true }) })).map((r) => r.off), ["primary checkout", "primary checkout", "primary checkout"]);
  assert.deepEqual(removal(rowsOf({ facts: facts({ branch: "main" }) })).map((r) => r.off), ["default branch", "default branch", "default branch"]);
  assert.deepEqual(removal(rowsOf({ facts: facts({ main: "" }) })).map((r) => r.off), ["no default branch", "no default branch", "no default branch"]);
  const detached = rowsOf({ subject: { path: featPath, branch: null }, facts: { primary, path: featPath, branch: null, detached: true, isPrimary: false } });
  assert.deepEqual(removal(detached).map((r) => [r.label, r.off]), [["Remove worktree", "detached HEAD"]]);
});

test("the PR row waits for git, which names the clone gh runs in, and stays off when git couldn't be read", () => {
  const hints = actionHints({ wt: null, prs: new Map([["feat/x", { number: 7, state: "OPEN" }]]), done: new Set() }, "feat/x");
  const subject = { path: featPath, branch: "feat/x" };
  const loading = choices("actions", { subject, facts: null, sessions: [], busy: [], ...hints });
  assert.deepEqual(loading.map((r) => [r.label, r.off]), [["Open PR #7 in browser", "checking"], ["Remove worktree, keep branch", "checking"], ["Remove and delete branch", "checking"]]);
  assert.equal(loading[startAt(loading)].off, "checking");
  const failed = choices("actions", { subject, facts: null, failed: "it is not a worktree of this repo", sessions: [idle], busy: [], ...hints });
  assert.deepEqual(failed.map((r) => r.off), [undefined, "couldn't read git", "couldn't read git", "couldn't read git"]);
  assert.equal(rowsOf({ pr: { number: 7, state: "OPEN" } })[0].off, undefined);
});

test("a missing or signed-out gh offers nothing remote", () => {
  const rows = rowsOf({ gh: "missing", merged: true });
  assert.deepEqual(labels(rows), ["Remove worktree, keep branch", "Remove and delete branch"]);
});

test("a branch with no worktree has delete rows in place of the remove rows", () => {
  const branchOnly = (input) => rowsOf({ subject: { path: null, branch: "topic" }, facts: facts({ path: null, branch: "topic", status: null }), ...input });
  const unmerged = branchOnly({ facts: facts({ path: null, branch: "topic", status: null, remoteHead: "" }) });
  assert.deepEqual(labels(unmerged), ["Delete unmerged branch…"]);
  assert.equal(unmerged[0].meta, "6 not in main");
  assert.equal(unmerged[0].sep, undefined);
  const merged = branchOnly({ merged: true, pr: { number: 3, state: "MERGED" } });
  assert.deepEqual(labels(merged), ["Open PR #3 in browser", "Delete branch", "Delete origin/topic"]);
  assert.equal(startAt(merged), 1);
});

test("only a choice that needs -f or -D asks first", () => {
  const [keep, del] = removal(rowsOf({}));
  assert.equal(lossOf(keep, facts()), null);
  assert.deepEqual(lossOf(keep, facts({ status: " M a.js\n" })), { files: [" M a.js"], unmerged: false, commits: 0, submodules: [] });
  assert.deepEqual(lossOf(del, facts()), { files: [], unmerged: true, commits: 6, submodules: [] });
  const [, mergedDelete, remote] = removal(rowsOf({ merged: true }));
  assert.equal(lossOf(mergedDelete, facts()), null);
  assert.equal(lossOf(remote, facts({ status: " M a.js\n" })), null);
});

test("the loss step names the exact loss, says what is saved, and starts on going back", () => {
  const [keep, del] = removal(rowsOf({}));
  const dirty = facts({ status: " M src/a.js\n?? b.txt\nD  c.js\n" });
  const changes = lossText(keep, lossOf(keep, dirty), dirty);
  assert.equal(changes.title, "Discard 3 changed files?");
  assert.equal(changes.detail, "Worktrunk saves them to refs/wt-backup/feat/x, then removes the folder. The branch stays.");
  assert.deepEqual(changes.files, ["M src/a.js", "?? b.txt", "D c.js"]);
  assert.equal(changes.label, "Discard 3 changed files and remove");
  const rows = choices("loss", { label: changes.label });
  assert.deepEqual(rows.map((r) => [r.act, r.label]), [["back", "Back, keep everything"], ["loss", "Discard 3 changed files and remove"]]);
  assert.equal(startAt(rows), 0);

  const unpushed = facts({ upstream: { remote: "origin", gone: false, ahead: 2 } });
  const commits = lossText(del, lossOf(del, unpushed), unpushed);
  assert.equal(commits.title, "Delete 6 commits not in main?");
  assert.equal(commits.detail, "Worktrunk removes the folder and deletes feat/x. 2 of its commits are on no remote.");
  assert.equal(commits.label, "Delete 6 commits not in main and remove");
  const one = facts({ upstream: { remote: "origin", gone: false, ahead: 1 } });
  assert.match(lossText(del, lossOf(del, one), one).detail, / 1 of its commits is on no remote\.$/);
  const pushed = lossText(del, lossOf(del, facts()), facts());
  assert.equal(pushed.detail, "Worktrunk removes the folder and deletes feat/x. origin/feat/x keeps its commits.");

  const both = lossText(del, lossOf(del, dirty), { ...dirty, upstream: null });
  assert.equal(both.title, "Discard 3 changed files and delete 6 commits not in main?");
  assert.equal(both.detail, "Worktrunk saves the changes to refs/wt-backup/feat/x, then removes the folder and deletes feat/x. Its commits are on no remote.");
  assert.equal(both.label, "Discard 3 changed files, delete 6 commits not in main and remove");

  const branchFacts = facts({ path: null, branch: "topic", status: null, notInMain: 1, upstream: null });
  const [branchDelete] = removal(rowsOf({ subject: { path: null, branch: "topic" }, facts: branchFacts }));
  const branch = lossText(branchDelete, lossOf(branchDelete, branchFacts), branchFacts);
  assert.equal(branch.label, "Delete 1 commit not in main");
  assert.equal(branch.detail, "Worktrunk deletes topic. Its commits are on no remote.");

  const many = facts({ status: Array.from({ length: 10 }, (_, i) => ` M f${i}.js`).join("\n") });
  const long = lossText(keep, lossOf(keep, many), many);
  assert.equal(long.files.length, 8);
  assert.equal(long.files.at(-1), "and 3 more");
});

test("a run sends the engine the request it checks, with what the popup showed and the loss confirmed", () => {
  const [keep, del, remote] = removal(rowsOf({ merged: false, pr: { number: 4, state: "CLOSED" } }));
  const clean = worktreeRequest(keep, facts(), lossOf(keep, facts()), 1000);
  assert.deepEqual(clean, {
    at: 1000, primary, branch: "feat/x", path: featPath, action: "remove", deleteBranch: false, remote: null,
    accept: { changes: false, unmerged: false, submodules: false }, seen: { head: "abc123", status: "", remoteHead: null, submodules: [] },
  });
  assert.equal(worktreeRequestError(clean), null);
  assert.equal(seenChanged(clean, { head: "abc123", status: "" }), false);
  assert.deepEqual(removeArgs(primary, clean, false).slice(2, 5), ["remove", "--no-delete-branch", "--foreground"]);

  const dirty = facts({ status: " M a.js\n" });
  const discard = worktreeRequest(del, dirty, lossOf(del, dirty), 1000);
  assert.deepEqual(discard.accept, { changes: true, unmerged: true, submodules: false });
  assert.equal(worktreeRequestError(discard), null);
  assert.equal(seenChanged(discard, { head: "abc123", status: " M a.js\n" }), false);
  assert.deepEqual(removeArgs(primary, discard, true).slice(3, 6), ["--delete-branch", "-f", "-D"]);

  const gone = worktreeRequest(remote, facts(), lossOf(remote, facts()), 1000);
  assert.equal(gone.seen.repo, "jpc/atlas");
  assert.deepEqual([gone.action, gone.remote, gone.seen.remoteHead, gone.deleteBranch], ["delete-remote", "origin", "abc123", false]);
  assert.equal(worktreeRequestError(gone), null);

  const branchFacts = facts({ path: null, branch: "topic", status: null });
  const [branchDelete] = removal(rowsOf({ subject: { path: null, branch: "topic" }, facts: branchFacts, merged: true }));
  const branch = worktreeRequest(branchDelete, branchFacts, null, 1000);
  assert.deepEqual([branch.path, branch.deleteBranch, branch.seen.status], [null, true, null]);
  assert.equal(worktreeRequestError(branch), null);
});

test("a remove that loses submodule commits on no remote asks first, names them, and sends what the engine checks", () => {
  const lib = facts({ submodules: [{ name: "lib", ids: ["a", "b"] }] });
  const [keep, del] = removal(rowsOf({ merged: true, facts: lib }));
  assert.deepEqual([keep.label, del.label], ["Remove worktree, keep branch…", "Remove and delete branch…"]);
  const loss = lossOf(keep, lib);
  assert.deepEqual(loss, { files: [], unmerged: false, commits: 0, submodules: [{ name: "lib", ids: ["a", "b"] }] });
  const text = lossText(keep, loss, lib);
  assert.equal(text.title, "Lose 2 commits in submodule lib?");
  assert.equal(text.detail, "Worktrunk removes the folder. The branch stays. Submodule lib has 2 commits on no remote, which the remove deletes.");
  assert.equal(text.label, "Lose 2 commits in submodule lib and remove");
  const confirmed = worktreeRequest(keep, lib, loss, 1000);
  assert.deepEqual([confirmed.accept.submodules, confirmed.seen.submodules], [true, [{ name: "lib", ids: ["a", "b"] }]]);
  assert.equal(worktreeRequestError(confirmed), null);
  assert.equal(seenChanged(confirmed, { head: "abc123", status: "", submodules: lib.submodules }), false);
  assert.equal(seenChanged(confirmed, { head: "abc123", status: "", submodules: [{ name: "lib", ids: ["a", "c"] }] }), true);
  // A remove that confirmed none goes back to the popup when the engine finds some.
  const clean = worktreeRequest(keep, facts(), lossOf(keep, facts()), 1000);
  assert.deepEqual([clean.accept.submodules, clean.seen.submodules], [false, []]);
  assert.equal(seenChanged(clean, { head: "abc123", status: "", submodules: [] }), false);
  assert.equal(seenChanged(clean, { head: "abc123", status: "", submodules: lib.submodules }), true);
  const branchOnly = facts({ path: null, branch: "topic", status: null, submodules: undefined });
  assert.deepEqual(worktreeRequest(del, branchOnly, null, 1000).seen.submodules, []);
  const two = [...lib.submodules, { name: "lib/vendor", ids: ["c"] }];
  assert.equal(submoduleText(two), "Submodules lib and lib/vendor have 3 commits on no remote");
  const nested = facts({ submodules: two });
  const [, unmergedDelete] = removal(rowsOf({ facts: nested }));
  const both = lossText(unmergedDelete, lossOf(unmergedDelete, nested), nested);
  assert.equal(both.title, "Delete 6 commits not in main and lose 3 commits in 2 submodules?");
});

test("Delete origin/<branch> shows only when the engine runs it: no open PR, and the remote head in main or a merged or closed PR ended there", () => {
  const remoteOff = (pr, remoteInMain) => rowsOf({ merged: true, pr, facts: facts({ remoteInMain }) }).find((r) => r.act === "delete-remote")?.off;
  const ended = (number, state, headRefOid) => ({ number, state, headRefOid, headRefName: "feat/x", isCrossRepository: false, isDraft: false, url: `u${number}` });
  const fork = { ...ended(11, "OPEN", "abc123"), isCrossRepository: true };
  const prs = (list) => pullRequests(JSON.stringify(list)).get("feat/x");
  assert.equal(prs([fork, ended(3, "OPEN", "abc123")]).number, 3, "a newer fork PR must not displace our PR");
  assert.equal(rowsOf({ pr: prs([fork]) }).some((r) => r.act === "pr"), false, "a fork cannot supply a link");
  assert.equal(remoteOff(prs([fork]), true), "PR is open", "it still blocks deletion");
  const cases = [
    [[ended(9, "MERGED", "abc123")], false],
    [[ended(9, "CLOSED", "abc123")], false],
    [[{ ...ended(9, "MERGED", "abc123"), isCrossRepository: true }], false],
    [[{ ...ended(9, "CLOSED", "abc123"), isCrossRepository: true }], false],
    [[{ ...ended(9, "CLOSED", "abc123"), isCrossRepository: undefined }], false],
    [[ended(9, "CLOSED", "abc123"), { ...ended(10, "OPEN", "abc123"), isCrossRepository: true }], false],
    [[ended(9, "MERGED", "old456")], false],
    [[ended(9, "MERGED", "abc123"), ended(12, "CLOSED", "old456")], false],
    [[], true],
    [[], false],
    [[ended(9, "MERGED", "abc123"), ended(12, "OPEN", "abc123")], true],
  ];
  for (const [list, inMain] of cases) {
    const pr = pullRequests(JSON.stringify(list)).get("feat/x") ?? null;
    const engine = remoteDeleteBlock(list, inMain, "abc123");
    assert.equal(remoteOff(pr, inMain) === undefined, engine === null, JSON.stringify({ list, inMain, engine }));
  }
  assert.equal(remoteOff(pullRequests(JSON.stringify([ended(9, "MERGED", "old456")])).get("feat/x"), false), "not merged");
});

test("a held Enter never runs or confirms an action", () => {
  assert.equal(enterAt({ at: 1, count: 2, held: true, step: "loss" }), null);
  assert.equal(enterAt({ at: 0, count: 2, held: true, step: "cleanup" }), null);
  assert.equal(enterAt({ at: 2, count: 3, held: true, step: "actions" }), null);
  assert.equal(enterAt({ at: 1, count: 2, held: false, step: "loss" }), 1);
  assert.equal(enterAt({ at: 1, count: 2, held: true, step: "checkouts" }), 1);
});

// The cleanup step of jpc/atlas, as cleanupFacts reads it.
const merged = (branch, more = {}) => ({ branch, path: `${src}jpc/atlas/${branch.replaceAll("/", "-")}`, head: `h-${branch}`, status: "", ...more });
const cleanupFacts = (candidates, changed = []) => ({ primary, main: "main", candidates, changed });

test("the sidebar's Clean up merged… and the palette open the popup at the repo's cleanup, also outside ~/.local/src", () => {
  assert.equal(firstStep({ step: "cleanup", repo: "jpc/atlas", path: primary }), "cleanup");
  assert.equal(firstStep({ step: "cleanup", repo: null, path: "/w/dots" }), "cleanup");
  assert.equal(firstStep({ step: "cleanup", repo: null }), "repos");
  assert.equal(loadingText("cleanup"), "Loading merged branches…");
});

test("wt's prune preview gives each merged branch and its worktree, if any", () => {
  const json = JSON.stringify([
    { branch: "feat/a", path: `${src}jpc/atlas/feat-a`, kind: "worktree", branch_deleted: true, reason: "ancestor of", target: "main" },
    { branch: "topic", path: null, kind: "branch_only", branch_deleted: true },
    { branch: "feat/gone", path: `${src}jpc/atlas/feat-gone`, kind: "branch_only", branch_deleted: true },
    { path: "/stale", kind: "worktree" },
  ]);
  assert.deepEqual(pruneCandidates(json), [{ branch: "feat/a", path: `${src}jpc/atlas/feat-a` }, { branch: "topic", path: null }, { branch: "feat/gone", path: null }]);
  assert.deepEqual(pruneCandidates("[]"), []);
  assert.throws(() => pruneCandidates("{}"));
  assert.throws(() => pruneCandidates("not json"));
});

test("a merged worktree whose submodules hold commits on no remote shows as skipped, in the engine's words", () => {
  const rows = cleanupRows({ facts: cleanupFacts([merged("feat/a", { submodules: [{ name: "lib", ids: ["a", "b"] }] }), merged("feat/b", { submodules: [] })]) });
  assert.deepEqual(rows.map((r) => [r.prune?.branch ?? r.act, r.off]), [["feat/b", undefined], ["feat/a", "submodule lib has commits on no remote"], ["cleanup", undefined]]);
  const two = [{ name: "lib", ids: ["a", "b"] }, { name: "lib/vendor", ids: ["c"] }];
  assert.equal(cleanupRows({ facts: cleanupFacts([merged("feat/a", { submodules: two })]) })[0].off, submoduleLoss(two));
});

test("a merged worktree with changes, which prune leaves out, shows as skipped", () => {
  const listed = [
    { path: primary, branch: "main", primary: true }, { path: `${src}jpc/atlas/feat-a`, branch: "feat/a", primary: false },
    { path: `${src}jpc/atlas/feat-d`, branch: "feat/d", primary: false }, { path: `${src}jpc/atlas/feat-e`, branch: "feat/e", primary: false },
  ];
  const wt = new Map([["main", { merged: true, changes: true }], ["feat/a", { merged: true, changes: false }], ["feat/d", { merged: true, changes: true }], ["feat/e", { merged: false, changes: true }]]);
  assert.deepEqual(mergedWithChanges(listed, wt, [{ branch: "feat/a" }]), [{ branch: "feat/d", path: `${src}jpc/atlas/feat-d` }]);
  assert.deepEqual(mergedWithChanges(listed, null, []), []);
});

test("the cleanup checks each merged branch that can go and skips, with why, the primary, the default branch, agents, sessions and changes", () => {
  const facts = cleanupFacts([
    merged("feat/a"), merged("topic", { path: null, status: null }), merged("main", { path: primary }), merged("feat/w"), merged("feat/b2"), merged("feat/s"), merged("feat/c", { status: " M a.js\n" }),
  ], [{ branch: "feat/d", path: `${src}jpc/atlas/feat-d` }]);
  const busy = [{ path: `${src}jpc/atlas/feat-w/web`, status: "working", title: "w" }, { path: `${src}jpc/atlas/feat-b2`, status: "blocked", title: "b" }];
  const sessions = [{ path: `${src}jpc/atlas/feat-s`, title: "idle one", status: "idle", pane: "p", space: "s" }];
  const prs = new Map([["feat/a", { number: 127, state: "MERGED" }], ["topic", { number: 3, state: "OPEN" }]]);
  const rows = choices("cleanup", { facts, sessions, busy, prs, unchecked: new Set() });
  assert.deepEqual(rows.map((r) => [r.prune?.branch ?? r.act, r.checked ?? null, r.off ?? null, r.meta ?? null, r.header ?? null]), [
    ["feat/a", true, null, "merged · PR #127", null],
    ["topic", true, null, "merged", null],
    ["main", null, "primary", null, "Skipped"],
    ["feat/w", null, "agent working", null, null],
    ["feat/b2", null, "agent blocked", null, null],
    ["feat/s", null, "session open", null, null],
    ["feat/c", null, "changes", null, null],
    ["feat/d", null, "changes", null, null],
    ["cleanup", null, null, null, null],
  ]);
  assert.equal(rows.at(-1).label, "Remove 1 worktree and 2 branches");
  assert.equal(rows.at(-1).sep, true);
  assert.equal(startAt(rows), 0);
  assert.deepEqual(cleanupRows({ facts: cleanupFacts([merged("main", { path: null, status: null })]) }).map((r) => r.off), ["default branch"], "the default branch never goes");
  assert.deepEqual(cleanupRows({ facts: cleanupFacts([merged("feat/a")]), busy: [{ path: `${src}jpc/atlas/feat-a`, status: "working", title: "a" }] }).map((r) => r.off), ["agent working"]);
  assert.deepEqual(cleanupRows({ facts: null }), [], "nothing until git and wt are read");
});

test("space unchecks a branch, the run row names what it removes, and it is off with nothing checked", () => {
  const facts = cleanupFacts([merged("feat/a"), merged("feat/b")]);
  assert.equal(cleanupRows({ facts }).at(-1).label, "Remove 2 worktrees and branches");
  assert.equal(cleanupRows({ facts, unchecked: new Set(["feat/b"]) }).at(-1).label, "Remove 1 worktree and its branch");
  assert.equal(cleanupRows({ facts: cleanupFacts([merged("x", { path: null }), merged("y", { path: null })]) }).at(-1).label, "Delete 2 branches");
  const none = cleanupRows({ facts, unchecked: new Set(["feat/a", "feat/b"]) });
  assert.deepEqual([none.at(-1).off, none.slice(0, 2).map((r) => r.checked)], ["nothing checked", [false, false]]);
  assert.deepEqual(cleanupRows({ facts: cleanupFacts([merged("feat/a")]), sessions: [{ path: `${src}jpc/atlas/feat-a`, title: "s", status: "idle" }] }).map((r) => r.act ?? r.off), ["session open"], "no run row with nothing ready");
});

test("the cleanup sends one request with each checked branch and what the popup saw, which the engine turns into removes with no -f or -D", () => {
  const facts = cleanupFacts([merged("feat/a"), merged("topic", { path: null, status: null }), merged("feat/b"), merged("feat/s")]);
  const sessions = [{ path: `${src}jpc/atlas/feat-s`, title: "s", status: "idle" }];
  const rows = cleanupRows({ facts, sessions, unchecked: new Set(["feat/b"]) });
  const req = cleanupRequest(facts, rows, 1000);
  assert.deepEqual(req, {
    at: 1000, primary, action: "cleanup", branches: [
      { branch: "feat/a", path: `${src}jpc/atlas/feat-a`, seen: { head: "h-feat/a", status: "" } },
      { branch: "topic", path: null, seen: { head: "h-topic", status: null } },
    ],
  });
  assert.equal(worktreeRequestError(req), null);
  for (const removal of cleanupRemovals(req)) {
    assert.equal(seenChanged(removal, { head: removal.seen.head, status: "" }), false);
    const args = removeArgs(primary, removal, false);
    assert.deepEqual([args.includes("--delete-branch"), args.includes("-f"), args.includes("-D")], [true, false, false]);
  }
});

test("the branch list pins Clean up N merged… only with an empty filter and something merged", () => {
  const main = { path: `${src}jpc/atlas/main`, branch: "main", primary: true };
  const feat = { path: `${src}jpc/atlas/feat-x`, branch: "feat/x", primary: false };
  const list = { local: [main, feat], branches: [{ branch: "topic", existing: true }, { branch: "wip", existing: true }], remote: [] };
  const wt = new Map([["main", { merged: true }], ["feat/x", { merged: true }], ["topic", { merged: true }], ["wip", { merged: false }]]);
  assert.equal(mergedCount(list, wt), 2, "the primary's branch never counts");
  assert.equal(mergedCount(list, null), 0);
  assert.equal(mergedCount(null, wt), 0);
  const rows = choices("checkouts", list, "", undefined, 2);
  assert.deepEqual(rows.slice(-2), [{ action: "branch" }, { action: "cleanup", count: 2 }]);
  assert.equal(startAt(rows), 0);
  assert.equal(choices("checkouts", list, "feat", undefined, 2).some((r) => r.action === "cleanup"), false);
  assert.equal(choices("checkouts", list, "", undefined, 0).some((r) => r.action === "cleanup"), false);
});

async function testAsync(name, fn) {
  await fn();
  cases++;
  if (process.env.VERBOSE) console.log(`ok ${name}`);
}

// The app provides these modules to main.js: commands run for real in
// `app.env`, the zoom and home are the test's, and runs and toasts go to
// `app`. Keep the elements and handlers that the branch list gives GPUI.
const app = { env: process.env, zoom: 1, home: "/Users/me", runs: [], notes: [] };
globalThis.window = { viewport_size: () => app.viewport ?? { width: 1200, height: 900 } };
const elements = new Map();
const div = () => new Proxy({}, {
  get: (node, key, self) => key in node ? node[key] : (arg, fn) => {
    if (key === "when" && arg) return fn(self);
    if (key === "id") elements.set(arg, node);
    if (key === "flex_initial" || key === "flex_none") node.shrinks = key === "flex_initial";
    if (key === "min_h") node.minHeight = arg;
    if (key === "max_w") node.maxWidth = arg;
    if (key === "max_h") node.maxHeight = arg;
    if (key === "accessibility_label") node.label = arg;
    if (key === "aria_selected") node.selected = arg;
    if (key === "track_scroll") node.scroll = arg;
    if (key === "tooltip") node.tip = arg;
    if (key === "gap") node.spacing = arg;
    if (key === "w") node.width = arg;
    if (key === "child") (node.parts ??= []).push(arg);
    if (key === "children") (node.parts ??= []).push(...arg);
    if (key.startsWith("on_")) node[key] = fn ?? arg;
    return self;
  },
});
globalThis.herdrStandIn = {
  div, h_flex: div, v_flex: div, svg: div,
  agents: () => [], terminals: () => app.terminals ?? [], panes: () => [],
  machines: () => app.machines ?? [{ name: null, layout: "ready" }],
  input() {
    const handlers = {};
    return {
      on: (name, fn) => { handlers[name] = fn; },
      value() { return this.text ?? ""; },
      set_value(text) { this.text = text; },
      focus() { this.focused = true; },
      blur() { this.focused = false; },
      handlers,
    };
  },
  scroll: () => ({ positions: [], scroll_to_item(i) { this.positions.push(i); }, offset() { return { y: this.y ?? 0 }; } }),
  v_virtual_list: (id, count, sizes, key, draw) => Object.assign(div().id(id), { count, sizes, key, draw }),
  run: (command, args) => { app.runs.push([command, args]); },
  notify: (n) => { app.notes.push(n); },
  closeOverlay: (id) => { app.closed = id; },
  openOverlay: (spec) => { app.opened = { ...spec, closed: app.closed }; },
  props: () => app.props ?? {},
  home: () => app.home,
  exec: (command, args = [], { cwd, timeout } = {}) => new Promise((resolve, reject) => {
    execFile(command, args, { cwd, env: app.env, timeout, encoding: "utf8", maxBuffer: 1 << 24 }, (e, stdout, stderr) => {
      // A command that cannot start rejects; one that fails or times out gives its code.
      if (typeof e?.code === "string") reject(e);
      else resolve({ code: e ? e.code ?? -1 : 0, stdout, stderr });
    });
  }),
  settings: () => ({ zoom: app.zoom }),
  setShared: (key, value) => { app.shared = [key, value]; },
};
const host = `
  ${Object.keys(globalThis.herdrStandIn).map((name) => `export const ${name} = (...a) => globalThis.herdrStandIn.${name}(...a);`).join("\n")}
  export class View {}
  export const image = null, InputState = { new: input }, Button = { new: (id) => div().id(id) },
    Input = { new: (state) => Object.assign(div(), { state }) }, ScrollHandle = { new: scroll }, VirtualListScrollHandle = { new: scroll },
    Scrollbar = { vertical: div }, theme = () => ({}), knownAgents = null, checking = () => false;
`;
// The cx of a popup's tasks; settle waits until each has ended.
function context() {
  const tasks = [];
  const cx = {
    async sleep() {},
    notify() {},
    stop_propagation() {},
    timer: { after() {} },
    focus_handle: () => ({ focus() {} }),
    spawn(fn) {
      const task = Promise.resolve().then(() => fn(cx));
      tasks.push(task);
      return task;
    },
    async settle() { while (tasks.length) await Promise.all(tasks.splice(0)); },
  };
  return cx;
}
registerHooks({
  resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name)
    ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx),
});
const { default: RepoStart } = await import("../herdr-app/mods/repo-start/main.js");
const { actionFacts, cleanupFacts: readCleanupFacts, branchesOf, HINT_READS } = await import("../herdr-app/mods/repo-start/git.js");

const saved = {
  name: "Fix login", key: "one", id: "id1", cwd: "/repo/worktree", profile: "codex-reserve",
  tool: "codex", time: 500, count: 3, at: 22, excerpt: "reset the token", role: "user",
};
const savedHit = { ...saved, key: '["","one"]', machine: "", sourceKey: "one" };
const searchPage = (rows, more = false) => ({ rows, counts: { all: rows.length, running: 0, completed: 0, blocked: 0 }, more });
const textOf = (el) => typeof el === "string" ? el : Array.isArray(el?.parts) ? el.parts.map(textOf).join(" ") : "";
async function searchPopup(name, exercise) {
  await testAsync(name, async () => {
    const host = globalThis.herdrStandIn, { exec } = host;
    const cx = context(), calls = [], runs = app.runs.length;
    const fixture = {
      reply: ({ op, prompts, cursor }) => {
        if (op === "refresh") return {};
        if (op === "query") return searchPage([saved]);
        if (op === "validate") return { row: saved, argv: ["codex", "resume", "id1"] };
        const offset = cursor?.reverse ? 0 : cursor?.offset ?? 15;
        const messages = Array.from({ length: 15 }, (_, i) => ({
          role: (i + offset) % 2 ? "assistant" : "user", text: "message " + (i + offset), at: i + offset,
        }));
        return { messages: prompts ? messages.filter((m) => m.role === "user") : messages, offset, more: true,
          prev: offset ? { offset: offset - 1, byte: 0, reverse: true } : null,
          next: { offset: offset + messages.length, byte: 0, reverse: false } };
      },
    };
    host.exec = async (cmd, args) => {
      assert.equal(cmd, "/Users/me/.local/bin/workbench-search");
      const input = JSON.parse(args[0]);
      calls.push(input);
      return { code: 0, stdout: JSON.stringify(fixture.reply(input)) };
    };
    let view;
    const open = (hit, restore) => {
      view?.close();
      app.props = { overlay: "find", step: "search", hit, restore };
      view = new RepoStart();
      view.init({}, cx);
    };
    const render = () => {
      elements.clear();
      return view.render(cx);
    };
    const results = () => {
      render();
      const list = elements.get("search-results");
      assert.ok(list, "search should show the combined list");
      const rows = list.draw({ start: 0, end: list.count });
      return { list, rows, text: rows.map(textOf).join(" ") };
    };
    const key = (keystroke, is_held = false) => render().on_key_down({ key: keystroke.split("-").at(-1), keystroke, is_held }, cx);
    const click = (id) => elements.get(id).on_click({}, cx);
    const type = (text) => {
      render();
      const field = elements.get("search-input").state;
      field.set_value(text);
      field.handlers.change({}, cx);
      return field;
    };
    try {
      await exercise({ open, render, results, key, click, type, fixture, calls, cx, runs: () => app.runs.slice(runs) });
    } finally {
      view?.close();
      host.exec = exec;
      app.runs.length = runs;
      delete app.closed;
      delete app.opened;
      delete app.machines;
      delete app.props;
      delete app.viewport;
      delete app.terminals;
    }
  });
}

await searchPopup("Search or run keeps safe commands usable on failure and never submits a stale row", async ({ open, render, key, type, results, fixture, cx, runs }) => {
  fixture.reply = () => ({ error: "History offline" });
  open();
  assert.match(textOf(render()), /Searching/);
  await cx.settle();
  const { text } = results();
  assert.match(text, /Commands.*Open command palette.*Recent sessions/);
  assert.match(textOf(render()), /History offline.*Retry/);
  const input = type("usage");
  assert.match(results().text, /Show account usage/);
  const stale = elements.get("search-results");
  input.set_value("unknown");
  input.handlers.change({}, cx);
  stale.on_item_click("repo-spaces.accounts", cx);
  assert.deepEqual(runs(), []);
  input.set_value("palette");
  input.handlers.submit({}, cx);
  assert.deepEqual(runs(), []);
  assert.match(results().text, /Open command palette/);
  key("cmd-shift-p");
  assert.deepEqual(runs(), []);
  input.handlers.submit({}, cx);
  assert.deepEqual(runs(), [["app.palette", undefined]]);
  assert.equal(app.closed, "find");
});

await searchPopup("Search pastes filters, sorts and reads the highlighted message before an explicit Resume", async ({ open, render, key, click, type, results, calls, cx, runs }) => {
  open();
  await cx.settle();
  const input = type('repo:worktree "reset the token"');
  await cx.settle();
  assert.equal(calls.at(-1).q, 'repo:worktree "reset the token"');
  const { list, text } = results();
  assert.match(text, /Fix login.*3 matches.*codex-reserve.*worktree.*You.*reset the token/);
  for (const sort of ["recent", "oldest", "name", "best"]) {
    click("search-sort");
    await cx.settle();
    assert.equal(calls.at(-1).sort, sort);
    render();
  }
  input.handlers.submit({}, cx);
  assert.equal(input.focused, false);
  assert.match(textOf(render()), /Loading/);
  await cx.settle();
  const root = render();
  assert.equal(calls.at(-1).key, "one");
  assert.equal(calls.at(-1).at, 22);
  assert.match(textOf(root), /Assistant.*Match.*message 22/);
  assert.match(textOf(root), /Resume/);
  const transcript = elements.get("search-transcript");
  const target = transcript.scroll.positions.at(-1);
  assert.match(textOf(transcript.parts[target]), /You.*Match.*message 22/);
  key("down");
  assert.ok(transcript.scroll.positions.at(-1) > target);
  assert.match(textOf(transcript.parts[transcript.scroll.positions.at(-1)]), /Assistant.*message 23/);
  key("enter");
  key("cmd-enter", true);
  assert.deepEqual(runs(), []);
  click("search-later");
  await cx.settle();
  assert.deepEqual(calls.at(-1).cursor, { offset: 30, byte: 0, reverse: false });
  render();
  click("search-earlier");
  await cx.settle();
  assert.deepEqual(calls.at(-1).cursor, { offset: 29, byte: 0, reverse: true });
  render();
  click("search-you");
  await cx.settle();
  assert.equal(calls.at(-1).prompts, true);
  assert.doesNotMatch(textOf(render()), /Assistant/);
  key("escape");
  assert.equal(results().list.scroll, list.scroll);
  assert.ok(input.focused);
  assert.equal(input.value(), 'repo:worktree "reset the token"');
  assert.equal(app.closed, undefined);
  input.handlers.submit({}, cx);
  await cx.settle();
  key("cmd-enter");
  await cx.settle();
  assert.deepEqual(runs(), [["space.new", { machine: "", folder: "/repo/worktree", argv: ["codex", "resume", "id1"] }]]);
  assert.equal(app.closed, "find");
});

await searchPopup("Prompts pages by keyboard, keeps the selected identity and restores the same scroll after a pointer read", async ({ open, render, key, click, type, results, fixture, calls, cx }) => {
  const original = fixture.reply;
  const rows = Array.from({ length: 30 }, (_, i) => ({ ...saved, key: "s" + i, time: 20 + i }));
  fixture.reply = (r) => r.op !== "query" ? original(r) : r.offset ? searchPage([saved]) : searchPage(rows, true);
  open();
  await cx.settle();
  render();
  click("search-prompts");
  await cx.settle();
  assert.equal(calls.at(-1).q.trim(), "you:");
  type('"bold fonts');
  await cx.settle();
  assert.equal(calls.at(-1).q, '"bold fonts" you:', "an open quote must not take in the role filter");
  type("");
  await cx.settle();
  assert.doesNotMatch(results().text, /Open command palette/);
  key("up");
  results();
  elements.get("search-input").state.handlers.submit({}, cx);
  await cx.settle();
  assert.equal(calls.at(-1).offset, 30);
  const { list, rows: page } = results();
  assert.ok(page.some((r, i) => list.key(i) === savedHit.key && r.selected === true));
  list.on_item_click('["","s17"]', cx);
  await cx.settle();
  assert.equal(calls.at(-1).key, "s17");
  assert.equal(calls.at(-1).prompts, true);
  const positions = [...list.scroll.positions];
  render();
  click("search-back");
  const restored = results();
  assert.ok(restored.rows.some((r, i) => list.key(i) === '["","s17"]' && r.selected === true));
  assert.deepEqual(restored.list.scroll.positions, positions);
});

await searchPopup("Insights dismisses Search or run first and restores its query, mode, sort, page, selection, scroll and focus", async ({ open, render, key, type, results, fixture, calls, cx, runs }) => {
  const original = fixture.reply;
  const rows = Array.from({ length: 31 }, (_, i) => ({
    ...saved, key: "s" + i, time: 40 - i, sessionRevision: "rev", turn: "t", anchor: "a", byte: 65540,
  }));
  fixture.reply = (r) => r.op === "query" ? searchPage(rows.slice(r.offset, r.offset + 30), !r.offset) : original(r);
  open();
  await cx.settle();
  const input = type('tool:codex "bold');
  key("ctrl-p");
  key("ctrl-s");
  await cx.settle();
  key("up");
  results();
  input.handlers.submit({}, cx);
  await cx.settle();
  const { list } = results();
  list.scroll.y = 24 + 26 * 62;
  input.handlers.submit({}, cx);
  await cx.settle();
  render();
  assert.match(elements.get("search-insights").label, /Prompt Insights/);
  key("ctrl-shift-i", true);
  assert.equal(app.opened, undefined);
  key("ctrl-shift-i");
  const { closed, mod, kind, key: windowKey, props } = app.opened;
  assert.deepEqual([closed, mod, kind, windowKey, props.caller], ["find", "prompt-insights", "window", "prompt-insights", "popup"]);
  assert.equal(props.hit.sourceKey, "s30");
  assert.equal(props.hit.byte, 65540);
  assert.doesNotMatch(JSON.stringify(props), /reset the token|message 22/);
  assert.deepEqual(runs(), []);
  assert.ok(calls.every((c) => ["query", "read", "refresh"].includes(c.op)));
  const { returnToSearch } = await import("../herdr-app/mods/repo-start/insights.js");
  returnToSearch(props.caller, props.restore);
  assert.equal(app.opened.mod, "repo-start");
  assert.deepEqual(app.opened.props, { step: "search", restore: props.restore });
  rows[30].excerpt = "fresh match";
  app.machines = [{ name: null, layout: "ready" }, { name: "studio", layout: "loading" }];
  open(undefined, app.opened.props.restore);
  assert.doesNotMatch(results().text, /reset the token/);
  await cx.settle();
  const restored = results();
  assert.equal(calls.at(-1).q, 'tool:codex "bold" you:');
  assert.equal(calls.at(-1).sort, "recent");
  assert.equal(calls.at(-1).offset, 30);
  assert.match(restored.text, /Prompts.*fresh match/);
  assert.equal(restored.rows[31].selected, true);
  assert.equal(restored.list.scroll.positions.at(-1), 27);
  const field = elements.get("search-input").state;
  assert.equal(field.value(), 'tool:codex "bold');
  assert.ok(field.focused);
  assert.deepEqual(runs(), []);
});

await searchPopup("a verified sidebar hit opens Insights by pointer and returns to the sidebar without invoking Focus or Resume", async ({ open, render, click, cx, runs }) => {
  open({ ...savedHit, sessionRevision: "rev", turn: "t", anchor: "a", terminal: "t1", savedTime: 0 });
  await cx.settle();
  render();
  click("search-insights");
  click("search-insights");
  const { caller, hit, restore } = app.opened.props;
  assert.equal(caller, "sidebar");
  assert.equal(hit.savedTime, 0);
  assert.equal(app.opened.closed, "find");
  const { returnToSearch } = await import("../herdr-app/mods/repo-start/insights.js");
  returnToSearch(caller, restore);
  assert.deepEqual(runs().map(([name]) => name), ["repo-spaces.remember-search", "repo-spaces.return-search"]);
});

await searchPopup("stale, unverified and live-only hits cannot launch Insights by button or shortcut", async ({ open, render, key, fixture, cx, runs }) => {
  for (const hit of [savedHit, { ...savedHit, role: "name", sourceKey: "live:t1", terminal: "t1", id: "" },
    { ...savedHit, sessionRevision: "rev", turn: "t", anchor: "a" }]) {
    if (hit.anchor) fixture.reply = () => ({ error: "The session changed. Search again." });
    open(hit);
    await cx.settle();
    render();
    assert.equal(elements.has("search-insights"), false);
    key("ctrl-shift-i");
    assert.equal(app.opened, undefined);
  }
  assert.deepEqual(runs(), []);
});

await searchPopup("A direct sidebar hit fits narrow windows, retries failed reads and closes on Back without searching", async ({ open, render, key, click, fixture, calls, cx, runs }) => {
  app.viewport = { width: 240, height: 200 };
  const original = fixture.reply;
  fixture.reply = () => ({ error: "History offline" });
  open(savedHit);
  await cx.settle();
  const root = render();
  assert.ok(root.maxWidth <= 224 && root.maxHeight <= 184);
  assert.match(textOf(root), /History offline/);
  key("cmd-enter");
  assert.deepEqual(runs(), []);
  fixture.reply = original;
  click("search-retry");
  await cx.settle();
  assert.match(textOf(render()), /Match/);
  key("escape");
  assert.equal(app.closed, "find");
  assert.deepEqual(calls.map((r) => r.op), ["read", "read"]);
});

await searchPopup("A live-only result opens a preview and waits for explicit Focus", async ({ open, render, click, results, fixture, cx, runs }) => {
  app.terminals = [{ address: "t1", state: "live", program: { key: "codex", agent: true }, name: "Live thread" }];
  fixture.reply = ({ op }) => op === "refresh" ? {} : searchPage([{
    ...saved, id: "", profile: "", key: "live:t1", name: "Live thread", terminal: "t1", role: "name", state: "running",
  }]);
  open();
  await cx.settle();
  results().list.on_item_click('["","live:t1"]', cx);
  await cx.settle();
  assert.match(textOf(render()), /Live thread.*Focus/);
  assert.deepEqual(runs(), []);
  click("search-act");
  await cx.settle();
  assert.deepEqual(runs(), [["terminal.peek", { terminal: "t1" }]]);
});

await searchPopup("A long reply opens at its first text and keeps the checkout visible", async ({ open, render, key, results, fixture, cx }) => {
  const cwd = "/Users/owner/.local/src/group/atlas/checkout";
  const reply = { ...saved, cwd, role: "assistant", count: 1 };
  const text = "Start of reply " + "long context ".repeat(1000) + "last word";
  fixture.reply = ({ op }) => op === "read" ? {
    offset: 22, messages: [{ at: 22, role: "assistant", text }], more: false,
  } : searchPage([reply]);
  open();
  await cx.settle();
  const { list, rows } = results();
  const row = rows.find((_, i) => list.key(i) === savedHit.key);
  assert.match(textOf(row), /1 match.*atlas › checkout/);
  assert.ok(row.tip.includes(cwd));
  list.on_item_click(savedHit.key, cx);
  await cx.settle();
  render();
  const { parts, scroll } = elements.get("search-transcript");
  assert.match(textOf(parts[scroll.positions.at(-1)]), /Assistant.*Match.*Start of reply/);
  assert.doesNotMatch(textOf(parts[scroll.positions.at(-1)]), /last word/);
  key("down");
  assert.ok(scroll.positions.at(-1) > 0, "arrows can read more of the same reply");
  assert.match(parts.map(textOf).join(" "), /last word/);
});

await searchPopup("Failed validation stays visible above the scrollable transcript", async ({ open, render, key, fixture, cx, runs }) => {
  const original = fixture.reply;
  fixture.reply = (r) => r.op === "validate" ? { error: "Folder removed" } : original(r);
  open(savedHit);
  await cx.settle();
  key("cmd-enter");
  await cx.settle();
  const root = render();
  assert.deepEqual(runs(), []);
  assert.match(textOf(root), /Folder removed/);
  assert.doesNotMatch(textOf(elements.get("search-transcript")), /Folder removed/);
  assert.ok(elements.has("search-retry"));
  assert.ok(!elements.has("search-act"));
});

await testAsync("the PR preview asks for the head repository and ignores a fork's merge", async () => {
  const { exec } = globalThis.herdrStandIn;
  let fields, target;
  globalThis.herdrStandIn.exec = async (_cmd, args) => {
    if (args.includes("get-url")) return { code: 0, stdout: "git@github.com:jpc/atlas.git\n", stderr: "" };
    target = args[args.indexOf("--repo") + 1];
    fields = args[args.indexOf("--json") + 1].split(",");
    const fork = { number: 5, state: "MERGED", headRefName: "feat/x", headRefOid: "abc123", isCrossRepository: true };
    return { code: 0, stdout: JSON.stringify([fork]), stderr: "" };
  };
  try {
    const prs = await HINT_READS.prs("/r");
    assert.equal(target, "github.com/jpc/atlas");
    assert.ok(fields.includes("isCrossRepository"));
    assert.equal(prs.has("feat/x"), false);
  } finally {
    globalThis.herdrStandIn.exec = exec;
  }
});
// A popup without init, with only the state that `state` sets.
const popup = (state) => Object.assign(Object.create(RepoStart.prototype), { open: [], sessions: [], busy: [], hovered: null, ...state });

// Open the real popup from sidebar props. Only the host and commands are stubs.
const turn = () => new Promise((resolve) => setImmediate(resolve));
async function startLoads(name, exercise) {
  await testAsync(name, async () => {
    const { exec } = globalThis.herdrStandIn, now = Date.now;
    const calls = [], writes = [], replies = {};
    const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
      getItem: () => null, setItem: (k) => writes.push(k), removeItem: (k) => writes.push(k),
    } });
    let time = now();
    Date.now = () => time;
    const cx = context();
    const timers = new Set();
    cx.timer.after = (ms, fn, options) => {
      const timer = { due: time + ms, fn, owner: options?.owner, cancel: () => timers.delete(timer) };
      timers.add(timer);
      return timer;
    };
    const advance = (ms) => {
      time += ms;
      for (const timer of timers) if (timer.due <= time) {
        timer.cancel();
        if (timer.owner === null) timer.fn(cx);
      }
    };
    const open = (repo, step = "checkouts") => {
      app.props = { repo, step, path: `/${repo}/linked`, worktree: `/${repo}/linked`, branch: "feat/x", agents: [{}] };
      const view = new RepoStart();
      view.init({}, cx);
      return view;
    };
    globalThis.herdrStandIn.exec = async (cmd, args, options) => {
      const path = options?.cwd ?? args[1];
      const root = path.replace(/\/(linked|main)$/, "");
      const op = cmd === "gh" ? (args.includes("--head") ? "head" : "prs")
        : cmd === "env" ? "url" : cmd === "wt" ? (args.includes("prune") ? "prune" : args[2] === "list" ? "wt" : "default") : args[2];
      calls.push({ op, path });
      const stdout = {
        worktree: `worktree ${root}/main\nbranch refs/heads/main\n\nworktree ${root}/linked\nbranch refs/heads/feat/x\n`,
        "for-each-ref": "refs/heads/feat/x\t\t\t\tabc123\n", remote: "origin\n", config: "false\n",
        url: "git@github.com:jpc/atlas.git\n", default: "main\n", "rev-list": "0\n", "rev-parse": `${path}/.git\n`,
        status: "", wt: '{"items":[{"branch":"feat/x","display":{"state":"integrated"},"worktree":{"changes":{"modified":true}}}]}',
        prune: "[]", head: "[]", prs: '[{"number":7,"headRefName":"feat/x","state":"OPEN"}]',
      };
      if (args[0] === "--git-dir") return { code: 1, stdout: "", stderr: "" };
      return { code: 0, stdout: await (replies[op] ?? stdout[op]), stderr: "" };
    };
    const count = (...ops) => ops.map((op) => calls.filter((c) => c.op === op).length);
    try {
      await exercise({ open, cx, count, replies, calls, advance });
      assert.deepEqual(writes, [], "opening a popup never writes hints to storage");
    } finally {
      if (storage) Object.defineProperty(globalThis, "localStorage", storage);
      else delete globalThis.localStorage;
      globalThis.herdrStandIn.exec = exec;
      Date.now = now;
      delete app.props;
    }
  });
}

await startLoads("each entry step shares its worktree list and Worktrunk read in the primary checkout", async ({ open, cx, count, calls }) => {
  const list = open("org/list"), cleanup = open("org/cleanup", "cleanup"), actions = open("org/actions", "actions");
  await cx.settle();
  assert.deepEqual(count("worktree", "wt", "prs", "head"), [3, 3, 2, 1]);
  assert.ok(calls.filter(({ op }) => ["wt", "prs", "head", "prune"].includes(op)).every(({ path }) => path.endsWith("/main")));
  assert.equal(list.rows.at(-1).count, 1);
  assert.deepEqual(cleanup.cleanupInput().facts.changed, [{ branch: "feat/x", path: "/org/cleanup/linked" }]);
  assert.equal(actions.actionInput().merged, true);
});

await startLoads("closing the owner of a stalled read cannot leave the next popup checking forever", async ({ open, cx, count, replies, advance }) => {
  replies.wt = new Promise(() => {});
  const first = open("org/stalled");
  await turn();
  first.escape(cx);
  const next = open("org/stalled", "actions");
  await turn();
  assert.equal(next.actionInput().merged, null);
  assert.deepEqual(count("wt"), [1]);
  advance(60_000);
  await turn();
  assert.equal(next.actionInput().merged, false);
  delete replies.wt;
  const retry = open("org/stalled", "actions");
  await turn();
  assert.equal(retry.actionInput().merged, true);
  assert.deepEqual(count("wt"), [2]);
});

await startLoads("Esc keeps the selected cleanup action while its child is still loading", async ({ open, cx, replies }) => {
  const view = open("org/escape");
  await cx.settle();
  view.at = view.rows.length - 1;
  const worktree = Promise.withResolvers();
  replies.worktree = worktree.promise;
  view.openCleanup(cx);
  await turn();
  view.escape(cx);
  assert.equal(view.rows[view.at]?.action, "cleanup");
  worktree.resolve("worktree /org/escape/main\nbranch refs/heads/main\n");
  await cx.settle();
  assert.equal(view.rows[view.at]?.action, "cleanup");
});

await startLoads("cleanup shows reviewed candidates before hints and keeps the cursor when skipped rows arrive", async ({ open, cx, count, replies }) => {
  const wt = Promise.withResolvers();
  replies.wt = wt.promise;
  replies.prune = JSON.stringify([{ kind: "worktree", branch: "ready", path: "/org/preview/ready" }]);
  const view = open("org/preview", "cleanup");
  await turn();
  assert.deepEqual(count("worktree", "wt", "status", "prune"), [1, 1, 1, 1]);
  assert.equal(view.rows[0]?.prune?.branch, "ready");
  assert.equal(view.rows[0].checked, true);
  view.at = 1;
  view.moved = true;
  assert.equal(view.rows[view.at].act, "cleanup");
  wt.resolve('{"items":[{"branch":"feat/x","display":{"state":"integrated"},"worktree":{"changes":{"modified":true}}}]}');
  await cx.settle();
  assert.equal(view.rows[1].off, "changes");
  assert.equal(view.rows[view.at].act, "cleanup");
  assert.deepEqual(view.rows.filter((r) => r.checked).map((r) => r.prune.branch), ["ready"]);
});

await startLoads("late cleanup hints keep the candidate selected with the pointer", async ({ open, cx, replies }) => {
  const wt = Promise.withResolvers();
  replies.wt = wt.promise;
  replies.prune = JSON.stringify([{ branch: "one" }, { branch: "two" }]);
  const view = open("org/click", "cleanup");
  await turn();
  view.choose(1, cx);
  assert.equal(view.rows[1].checked, false);
  wt.resolve('{"items":[]}');
  await cx.settle();
  assert.equal(view.rows[view.at].prune.branch, "two");
  assert.deepEqual(view.rows.slice(0, 2).map((row) => row.checked), [true, false]);
});

await startLoads("an empty cleanup preview waits for skipped worktrees before declaring the list empty", async ({ open, cx, replies }) => {
  const wt = Promise.withResolvers();
  replies.wt = wt.promise;
  const view = open("org/skipped", "cleanup");
  await turn();
  assert.equal(view.cleanupNote({}).parts.at(-1).parts.at(-1), "Loading merged branches…");
  wt.resolve('{"items":[{"branch":"feat/x","display":{"state":"integrated"},"worktree":{"changes":{"modified":true}}}]}');
  await cx.settle();
  assert.equal(view.rows[0].off, "changes");
  assert.equal(view.cleanupNote({}).parts.length, 1);
});

await startLoads("closing one popup keeps pending and fresh hints for the next, while local rows appear before either hint", async ({ open, cx, count, replies }) => {
  const wt = Promise.withResolvers(), prs = Promise.withResolvers();
  replies.wt = wt.promise;
  replies.prs = prs.promise;
  const first = open("org/slow");
  await turn();
  first.escape(cx);
  const next = open("org/slow");
  await turn();
  assert.equal(next.rows[0].checkout.branch, "main");
  assert.deepEqual(count("worktree", "wt", "prs"), [2, 1, 1]);
  wt.resolve('{"items":[{"branch":"feat/x","display":{"state":"integrated"}}]}');
  await turn();
  assert.equal(next.rows.at(-1).count, 1);
  assert.equal(first.rows.at(-1).action, "branch", "a closed popup receives no late updates");
  prs.resolve('[{"number":8,"headRefName":"feat/x","state":"OPEN"}]');
  await cx.settle();
  const again = open("org/slow");
  await cx.settle();
  assert.deepEqual(count("worktree", "wt", "prs"), [3, 1, 1]);
  assert.equal(again.hints.prs.get("feat/x").number, 8);
});

await startLoads("expired or failed hints retry by source and an older result cannot replace a newer one", async ({ open, cx, count, replies, advance }) => {
  const old = Promise.withResolvers();
  replies.wt = old.promise;
  const view = open("org/retry");
  await turn();
  advance(120_000);
  replies.wt = "invalid json";
  view.pickRepo({ key: "org/retry", path: "/org/retry/main" }, cx);
  await turn();
  assert.deepEqual(count("wt", "prs"), [2, 2]);
  assert.equal(view.hints.wt, null);
  delete replies.wt;
  view.pickRepo({ key: "org/retry", path: "/org/retry/main" }, cx);
  await turn();
  old.resolve('{"items":[]}');
  await cx.settle();
  assert.equal(view.rows.at(-1).count, 1);
  const again = open("org/retry");
  await cx.settle();
  assert.equal(again.rows.at(-1).count, 1);
  assert.deepEqual(count("wt", "prs"), [3, 2]);
});

await startLoads("warm hints never replace a cleanup preview, status or branch-specific PR check", async ({ open, cx, count, replies }) => {
  const view = open("org/operations");
  await cx.settle();
  view.openActions(1, cx);
  await cx.settle();
  assert.equal(view.actionInput().pr, null);
  view.escape(cx);
  replies.status = "?? new\n";
  replies.head = '[{"number":21,"headRefName":"feat/x","state":"OPEN","isCrossRepository":false}]';
  view.openActions(1, cx);
  await cx.settle();
  assert.equal(view.actionInput().pr.number, 21);
  assert.equal(view.lists.actions.status, "?? new\n");
  view.escape(cx);
  view.openCleanup(cx);
  await cx.settle();
  view.escape(cx);
  view.openCleanup(cx);
  await cx.settle();
  assert.deepEqual(count("worktree", "status", "head", "prune", "wt", "prs"), [5, 2, 2, 2, 1, 1]);
});

await startLoads("a late result cannot renew an expired read after the popup closes", async ({ open, cx, replies, count, advance }) => {
  const slow = Promise.withResolvers();
  replies.wt = slow.promise;
  const first = open("org/sleep");
  await turn();
  first.escape(cx);
  advance(120_000);
  slow.resolve('{"items":[]}');
  await cx.settle();
  delete replies.wt;
  const next = open("org/sleep");
  await cx.settle();
  assert.equal(next.rows.at(-1).count, 1);
  advance(5_000);
  open("org/sleep");
  await cx.settle();
  assert.deepEqual(count("wt", "prs"), [3, 2], "the local hint expires before the network result");
});

await startLoads("opening many repos evicts old hints before they expire", async ({ open, cx, count }) => {
  for (let i = 0; i <= 32; i++) {
    open(`org/bounded${i}`);
    await cx.settle();
  }
  open("org/bounded32");
  open("org/bounded0");
  await cx.settle();
  assert.deepEqual(count("wt", "prs"), [34, 34]);
});

test("a long branch hint leaves the action name visible and the full text in its tooltip", () => {
  const label = "Remove and delete unmerged branch…";
  const meta = "1 not in release/long-term-support-2026-12";
  const view = popup({
    step: "actions", at: 0, rows: [{ act: "remove", label, meta }], trail: [], scroll: { scroll_to_item() {} },
    repo: { key: "jpc/a" }, subject: { branch: "topic" }, lists: {}, hints: { done: new Set() }, failures: {},
    openingSize: { width: 184, height: 84 },
  });
  view.render();
  const row = elements.get("rs-actions-0");
  assert.ok(row.parts.at(-1).maxWidth <= 62);
  assert.equal(row.tip, `${label}, ${meta}`);
});

test("narrow profile rows leave room for the name and keep the usage columns aligned", () => {
  const profile = { label: "Profile 1", tool: "claude", fiveHour: 100, week: 23, resets: "2d" };
  const view = popup({
    step: "profiles", at: 0, agents: [], target: { label: "main" }, lists: { profiles: { rows: [profile] } },
    rows: [{ profile }], trail: [], scroll: { scroll_to_item() {} }, openingSize: { width: 420, height: 440 },
  });
  try {
    app.viewport = { width: 780, height: 620 };
    app.zoom = 3;
    const root = view.render();
    const row = elements.get("rs-profiles-0");
    const widths = (line) => line.parts.slice(-3).map((part) => part.width);
    assert.deepEqual(widths(row), [34, 34, 52]);
    assert.deepEqual(widths(root.parts[0]), widths(row));
    assert.deepEqual(widths(view.pool(profile, {})), widths(row));
    assert.equal(row.spacing, 4);
    app.viewport = { width: 600, height: 300 };
    view.render();
    const tiny = elements.get("rs-profiles-0");
    assert.equal(tiny.parts.length, 4, "keep the name and percentages when the reset column cannot fit");
  } finally {
    app.zoom = 1;
    delete app.viewport;
  }
});

test("a long branch list shrinks above its actions and scrolls them into view in a short window", () => {
  const branches = Array.from({ length: 15 }, (_, i) => ({ branch: `topic-${i}` }));
  const checkouts = { local: [{ branch: "main", path: "/r", primary: true }], branches, remote: [] };
  const scrolls = [];
  const view = popup({
    step: "checkouts", at: 0, repo: { key: "jpc/a" }, lists: { checkouts }, trail: [], openingSize: { width: 420, height: 440 },
    hints: { wt: new Map([["topic-0", { merged: true }]]) }, filters: { checkouts: { value: () => "" } },
    branchScroll: { scroll_to_item: (i) => scrolls.push(i) },
  });
  view.updateChoices();
  const list = view.list({});
  assert.equal(list.shrinks, true);
  assert.equal(list.minHeight, 0);
  assert.equal(elements.get("rs-branches").count, 18);
  assert.equal(elements.get("rs-a:branch").shrinks, false);
  assert.equal(elements.get("rs-a:cleanup").shrinks, false);
  try {
    app.viewport = { width: 560, height: 400 };
    app.zoom = 2;
    view.onKey({ key: "up" }, { notify() {}, stop_propagation() {} });
    view.render();
    const short = elements.get("rs-branches");
    assert.equal(short.key(18), "a:branch");
    assert.equal(short.key(19), "a:cleanup");
    assert.equal(scrolls.at(-1), 19);
    app.viewport = { width: 600, height: 300 };
    app.zoom = 3;
    checkouts.warning = "No remote";
    view.updateChoices();
    view.render();
    const tiny = elements.get("rs-branches");
    assert.equal(tiny.key(0), "warning");
    assert.equal(tiny.key(20), "a:cleanup");
    assert.equal(scrolls.at(-1), 20);
    app.zoom = 1;
    view.render();
    assert.equal(elements.get("rs-branches").count, 18);
  } finally {
    app.zoom = 1;
    delete app.viewport;
  }
});

test("cursor and hover reuse branch sizes until filtering replaces the rows and their click handlers", () => {
  const checkouts = { local: [{ branch: "main", path: "/r", primary: true }], branches: [{ branch: "topic" }], remote: [] };
  const scrolls = [];
  let query = "";
  const view = popup({
    step: "checkouts", at: 0, repo: { key: "jpc/a" }, lists: { checkouts }, hints: {}, trail: [], failures: {},
    filters: { checkouts: { value: () => query, blur() {} } }, branchInput: { blur() {} }, handle: { focus() {} },
    branchScroll: { scroll_to_item: (i) => scrolls.push(i), offset: () => ({ y: 55 }) },
  });
  const cx = { notify() {}, stop_propagation() {}, spawn() {} };
  view.updateChoices();
  view.list({});
  const first = elements.get("rs-branches");
  const pinned = elements.get("rs-a:branch");
  assert.deepEqual(first.sizes, [24, 31, 24, 31]);
  assert.equal(first.key(3), "b:topic");
  elements.get("rs-branch-area").on_mouse_move({ local_position: { y: 25 } }, cx);
  assert.equal(view.hovered, 1);
  view.list({});
  const hovered = elements.get("rs-branches");
  assert.equal(hovered.sizes, first.sizes);
  hovered.draw({ start: 2, end: hovered.count });
  assert.ok(elements.has("actions-b:topic"));
  view.onKey({ key: "down" }, cx);
  view.list({});
  assert.equal(elements.get("rs-branches").sizes, first.sizes);
  view.onKey({ key: "down" }, cx);
  view.list({});
  assert.deepEqual(scrolls, [1, 3], "the pinned action needs no scroll");
  query = "top";
  view.syncFilter();
  view.list({});
  const filtered = elements.get("rs-branches");
  assert.deepEqual(filtered.sizes, [24, 31]);
  assert.equal(filtered.key(1), "b:topic");
  assert.deepEqual(scrolls, [1, 3, 1]);
  first.on_item_click("b:topic", cx);
  first.on_item_secondary_click("b:topic", {}, cx);
  pinned.on_click({}, cx);
  assert.equal(view.step, "checkouts");
  elements.get("rs-branch-area").on_mouse_down({ local_position: { x: 390 }, bounds: { width: 400 } });
  filtered.on_item_click("b:topic", cx);
  assert.equal(view.step, "actions");
  assert.deepEqual(view.subject, { path: null, branch: "topic" });
});

await testAsync("branch discovery parses refs and remote names once and excludes case-insensitive collisions in git order", async () => {
  class Output extends String {
    reads = 0;
    split(separator) { this.reads++; return super.split(separator); }
  }
  const refs = new Output([
    "refs/remotes/team/fork/z", "refs/remotes/origin/TRACKED", "refs/remotes/origin/feat/work",
    "refs/remotes/origin/Release", "refs/remotes/origin/solo/x", "refs/remotes/origin/a",
    "refs/remotes/origin/v1", "refs/remotes/origin/alias\trefs/remotes/origin/a",
    "refs/heads/MAIN\t\trefs/remotes/origin/tracked\t[ahead 1]", "refs/heads/Solo",
    "refs/heads/release/v2", "refs/heads/feat-WORK", "refs/tags/Origin/V1",
  ].join("\n"));
  const names = new Output("origin\nteam\nteam/fork\n");
  const output = {
    worktree: `worktree /r\nbranch refs/heads/main\n\nworktree ${src}jpc/a/FEAT-work\ndetached\n`,
    "for-each-ref": refs, remote: names, config: "true\n",
  };
  const { exec } = globalThis.herdrStandIn;
  globalThis.herdrStandIn.exec = async (_command, args) => ({ code: 0, stdout: output[args[2]] });
  try {
    const list = await branchesOf({ key: "jpc/a", path: "/r" });
    assert.deepEqual(list.branches.map((b) => b.branch), ["Solo", "release/v2"]);
    assert.deepEqual(list.remote.map((r) => [r.remote, r.branch]), [["team/fork", "z"], ["origin", "a"]]);
    assert.deepEqual(list.upstreams.get("MAIN"), { remote: "origin", head: "tracked", gone: false, ahead: 1 });
    assert.deepEqual([refs.reads, names.reads], [1, 1]);
  } finally {
    globalThis.herdrStandIn.exec = exec;
  }
});

test("PR actions pin the reviewed GitHub repository instead of relying on GH_REPO", () => {
  const commands = [];
  const view = popup({ lists: { actions: facts() }, browsePr: (args) => commands.push(args) });
  view.runAction({ act: "pr", pr: { number: 12 } });
  view.runAction({ act: "create-pr" });
  assert.deepEqual(commands, [
    ["pr", "view", "12", "--web", "--repo", "github.com/jpc/atlas"],
    ["pr", "create", "--web", "--head", "feat/x", "--repo", "github.com/jpc/atlas"],
  ]);
});

// Real git and wt in a scratch repo `a` on main with one commit of f and g,
// with their own HOME and git config, never a repo of the user's. Without wt
// on PATH the case says so and skips.
const hasWt = (() => {
  try {
    execFileSync("wt", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
let skipped = 0;
async function withRepo(name, fn) {
  if (!hasWt) {
    skipped++;
    console.log(`skipped, as wt is not on PATH: ${name}`);
    return;
  }
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "repo-start-")));
  const env = { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_GLOBAL: join(dir, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const sh = (cwd, command, args) => execFileSync(command, args, { cwd, env, encoding: "utf8", stdio: "pipe" });
  const git = (cwd, ...args) => sh(cwd, "git", args);
  const a = join(dir, "a");
  const before = app.env;
  app.env = env;
  try {
    git(dir, "init", "-q", "-b", "main", "a");
    writeFileSync(join(a, "f"), "1\n");
    writeFileSync(join(a, "g"), "1\n");
    git(a, "add", "f", "g");
    git(a, "commit", "-qm", "1");
    await testAsync(name, () => fn({ dir, a, git, wt: (...args) => sh(a, "wt", args) }));
  } finally {
    app.env = before;
    rmSync(dir, { recursive: true, force: true });
  }
}

await withRepo("the popup pins PR reads and remote deletion to the reviewed branch's repository", async ({ a, git }) => {
  git(a, "remote", "add", "fork", "git@github.com:jpc/atlas.git");
  git(a, "update-ref", "refs/remotes/fork/main", "HEAD");
  git(a, "branch", "-u", "fork/main");
  const state = await actionFacts(a, { path: a });
  assert.equal(state.repo, "jpc/atlas");
  const cached = new Map([["main", { number: 12 }]]);
  const hints = { prs: cached, done: new Set(["prs"]) };
  assert.equal(actionHints(hints, "main", null, state).gh, "checking");
  assert.equal(actionHints(hints, "main", null, { ...state, prs: null }).gh, "missing");
  assert.equal(actionHints(hints, "main", null, { ...state, prs: new Map() }).pr, null);
  git(a, "config", "remote.fork.pushurl", "git@github.com:other/atlas.git");
  assert.equal((await actionFacts(a, { path: a })).repo, null);
  git(a, "config", "--unset", "remote.fork.pushurl");
  git(a, "update-ref", "refs/remotes/fork/other", "HEAD");
  git(a, "branch", "-u", "fork/other");
  assert.equal((await actionFacts(a, { path: a })).remoteHead, "", "do not offer to delete fork/main for a branch tracking fork/other");
});

await withRepo("removal lists every untracked path even if Git hides them by default", async ({ a, git }) => {
  git(a, "config", "status.showUntrackedFiles", "no");
  writeFileSync(join(a, "unfinished"), "keep");
  assert.equal((await actionFacts(a, { path: a })).status, "?? unfinished\n");
});

await withRepo("the actions allow absent or empty .gitmodules and stop on malformed configuration", async ({ a }) => {
  const read = () => actionFacts(a, { path: a });
  assert.deepEqual((await read()).submodules, []);
  writeFileSync(join(a, ".gitmodules"), "");
  assert.deepEqual((await read()).submodules, []);
  writeFileSync(join(a, ".gitmodules"), "[invalid\n");
  await assert.rejects(read(), /couldn't check submodules/);
});

await withRepo("a missing submodule is safe, an unreadable module directory is not", async ({ a }) => {
  const modules = join(a, ".git/modules");
  writeFileSync(join(a, ".gitmodules"), '[submodule "lib"]\npath = lib\n');
  assert.deepEqual((await actionFacts(a, { path: a })).submodules, []);
  mkdirSync(join(modules, "lib"), { recursive: true });
  chmodSync(modules, 0);
  try {
    await assert.rejects(actionFacts(a, { path: a }), /couldn't check submodule lib/);
  } finally {
    chmodSync(modules, 0o700);
  }
});

await withRepo("the removal confirmation identifies every unpushed submodule commit", async ({ dir, a, git }) => {
  const lib = join(a, "lib");
  git(dir, "clone", "-q", a, "source");
  git(a, "-c", "protocol.file.allow=always", "submodule", "add", "-q", join(dir, "source"), "lib");
  git(a, "commit", "-qm", "lib");
  const ids = ["one", "two"].map((message) => {
    git(lib, "commit", "--allow-empty", "-qm", message);
    return git(lib, "rev-parse", "HEAD").trim();
  });
  const state = await actionFacts(a, { path: a });
  const row = { act: "remove", deleteBranch: false };
  const request = worktreeRequest(row, state, lossOf(row, state), 1000);
  assert.deepEqual(request.seen.submodules, [{ name: "lib", ids: ids.sort() }]);
  assert.equal(worktreeRequestError(request), null);
  const { exec } = globalThis.herdrStandIn;
  try {
    for (const probe of ["rev-parse", "ls-tree", "rev-list"]) {
      globalThis.herdrStandIn.exec = (cmd, args, opts) => args.some((arg) => arg.endsWith("/modules/lib")) && args.includes(probe)
        ? Promise.resolve({ code: 128, stdout: "", stderr: "I/O error" })
        : exec(cmd, args, opts);
      await assert.rejects(actionFacts(a, { path: a }), { message: "couldn't check submodule lib: I/O error" });
    }
  } finally {
    globalThis.herdrStandIn.exec = exec;
  }
});

await withRepo("a merged worktree with changes reads merged, so its row, its actions and the cleanup's Skipped say so", ({ dir, a, git, wt }) => {
  const old = join(dir, "feat-old");
  git(a, "worktree", "add", "-q", "-b", "feat/old", old);
  writeFileSync(join(a, "f"), "2\n");
  git(a, "commit", "-qam", "2");
  writeFileSync(join(old, "g"), "changed\n");
  writeFileSync(join(old, "u"), "new\n");
  const facts = worktreeFacts(wt("list", "--format=json", "--branches"));
  assert.deepEqual(facts.get("feat/old"), { merged: true, changes: true });
  const listed = checkouts(git(a, "worktree", "list", "--porcelain"));
  assert.deepEqual(stateHint({ checkout: listed[1] }, { wt: facts }), { text: "merged", tone: "done" });
  assert.equal(actionHints({ wt: facts }, "feat/old").merged, true);
  assert.deepEqual(mergedWithChanges(listed, facts, []), [{ branch: "feat/old", path: old }]);
});

await withRepo("a merged branch whose worktree folder is gone is a branch with no worktree, in the cleanup as under Local branches", async ({ dir, a, git }) => {
  const gone = join(dir, "feat-gone");
  git(a, "worktree", "add", "-q", "-b", "feat/gone", gone);
  rmSync(gone, { recursive: true });
  const read = await readCleanupFacts(a);
  assert.deepEqual(read.candidates.map((c) => [c.branch, c.path, c.status, c.submodules]), [["feat/gone", null, null, []]]);
  const listed = checkouts(git(a, "worktree", "list", "--porcelain"));
  const refs = git(a, "for-each-ref", "--format=%(refname)%09%(symref)%09%(upstream)%09%(upstream:track)", "refs/heads");
  assert.deepEqual(branchList(listed, refs, "", dir).branches, [{ branch: "feat/gone", existing: true }]);
});

await testAsync("a second Enter or click before the popup closes starts, sends or opens nothing more", async () => {
  const twice = async (view, act) => {
    app.runs = [];
    const cx = context();
    act(view, cx);
    act(view, cx);
    await cx.settle();
    return app.runs;
  };
  const shell = ["space.new", { folder: "/w", machine: "" }];
  assert.deepEqual(await twice(popup({}), (view) => view.start("/w")), [shell]);
  const work = ["space.new", { folder: "/w", machine: "", argv: [`${app.home}/.local/bin/workbench`, "--here", "--start", "work"] }];
  assert.deepEqual(await twice(popup({ target: { folder: "/w", label: "w" } }), (view, cx) => view.pickProfile({ id: "work" }, cx)), [work]);
  assert.deepEqual(await twice(popup({ engine: "c1" }), (view) => view.send({ at: 1 })), [["repo-spaces.worktree-c1", undefined]]);
  assert.deepEqual(app.shared, ["repo-spaces.worktree-c1", { at: 1 }], "each sidebar receives only its own request");
  const empty = popup({ rows: [{ action: "empty" }], at: 0 });
  assert.deepEqual(await twice(empty, (view, cx) => view.choose(0, cx)), [["space.new", undefined]], "the empty space row opens one");
  const { exec } = globalThis.herdrStandIn;
  const ghRuns = [];
  globalThis.herdrStandIn.exec = async (cmd, args) => { if (cmd === "gh") ghRuns.push(args); return { code: 0, stdout: "", stderr: "" }; };
  try {
    await twice(popup({}), (view, cx) => view.browsePr(["pr", "view", "--web"], "open the PR", "/r", cx));
    assert.equal(ghRuns.length, 1, "a PR opens once");
    const gone = popup({ target: { branch: "feat/gone", existing: true, gone: { merged: true }, primary: "/r" } });
    assert.deepEqual((await twice(gone, (view, cx) => view.pickProfile({ id: "work" }, cx))).length, 1, "a branch whose folder is gone opens once");
  } finally {
    globalThis.herdrStandIn.exec = exec;
  }
});

test("the pointer's window px count in script px at the zoom, for the hovered row and the \"…\" lane", () => {
  app.zoom = 2;
  try {
    const view = popup({ branchScroll: { offset: () => ({ x: 0, y: 0 }) } });
    // At zoom 2, window y 100 is script y 50: the first row, under a 24 px header.
    view.trackHover({ local_position: { x: 0, y: 100 } }, [24, 31, 31], [{ header: "Worktrees" }, { at: 0 }, { at: 1 }], { notify() {} });
    assert.equal(view.hovered, 0);
    // An 800 px wide list is 400 script px: the lane starts 28 script px, 56 window px, from its end.
    assert.equal(view.onActionsLane({ local_position: { x: 760, y: 0 }, bounds: { width: 800 } }), true);
    assert.equal(view.onActionsLane({ local_position: { x: 700, y: 0 }, bounds: { width: 800 } }), false);
  } finally {
    app.zoom = 1;
  }
});

await testAsync("the cleanup reads the git of at most 6 merged branches at once, in prune's order", async () => {
  const { exec } = globalThis.herdrStandIn;
  const found = Array.from({ length: 10 }, (_, i) => ({ branch: `feat/b${i}`, path: `/r/b${i}`, kind: "worktree" }));
  let running = 0, most = 0;
  globalThis.herdrStandIn.exec = async (command, args) => {
    if (command !== "git") return args.includes("prune") ? { code: 0, stdout: JSON.stringify(found), stderr: "" } : { code: 1, stdout: "", stderr: "" };
    most = Math.max(most, ++running);
    await new Promise((resolve) => setImmediate(resolve));
    running--;
    // No submodules: git config finds no .gitmodules.
    return { code: args.includes("config") ? 1 : 0, stdout: args.includes("--absolute-git-dir") ? "/r/.git\n" : "", stderr: "" };
  };
  try {
    const read = await readCleanupFacts("/r");
    assert.deepEqual(read.candidates.map((c) => c.branch), found.map((c) => c.branch));
    assert.equal(most, 6);
  } finally {
    globalThis.herdrStandIn.exec = exec;
  }
});

test("the actions step counts a session in a folder inside the worktree, which the remove closes; a branch row counts only its folder's", () => {
  const nested = { ...idle, path: `${featPath}/web` };
  const view = popup({ subject: { path: featPath, branch: "feat/x" }, lists: { actions: facts() }, failures: {}, hints: {}, sessions: [nested] });
  assert.deepEqual(view.actionInput().sessions, [nested]);
  assert.equal(choices("actions", view.actionInput()).find((r) => r.act === "remove").meta, "closes 1 space");
  assert.deepEqual(sessionsAt([nested], featPath), []);
});

test("a local branch whose worktree folder is gone says so, after merged and before upstream gone and local only, and counts merged by git", () => {
  const branch = (name, gone) => ({ branch: { branch: name, existing: true, gone } });
  const upstreams = new Map([["gone-up", { remote: "origin", gone: true, ahead: 0 }]]);
  const wt = new Map([["solo", { merged: false, changes: false }], ["done", { merged: false, changes: false }], ["gone-up", { merged: false, changes: false }]]);
  assert.deepEqual(stateHint(branch("solo", { merged: false }), { upstreams, wt }), { text: "folder gone", tone: "muted" });
  assert.deepEqual(stateHint(branch("gone-up", { merged: false }), { upstreams, wt }), { text: "folder gone", tone: "muted" });
  assert.deepEqual(stateHint(branch("done", { merged: true }), { upstreams, wt }), { text: "merged", tone: "done" });
  const list = { local: [{ path: primary, branch: "main", primary: true }], branches: [branch("done", { merged: true }).branch, branch("solo", { merged: false }).branch], remote: [] };
  assert.equal(mergedCount(list, wt), 1);
  assert.equal(actionHints({ wt, prs: null, done: new Set(["wt"]) }, "done", { merged: true }).merged, true);
  assert.equal(actionHints({ wt, prs: null, done: new Set(["wt"]) }, "solo", { merged: false }).merged, false);
});

// Two branches whose worktree folder was deleted by hand: feat/gone at main's
// commit, so merged, and feat/lost with a commit of its own.
function goneWorktrees({ dir, a, git }) {
  for (const [branch, more] of [["feat/gone", false], ["feat/lost", true]]) {
    const path = join(dir, branch.replace("/", "-"));
    git(a, "worktree", "add", "-q", "-b", branch, path);
    if (more) {
      writeFileSync(join(path, "f"), "lost\n");
      git(path, "commit", "-qam", "lost");
    }
    rmSync(path, { recursive: true });
  }
}

await withRepo("a branch whose worktree folder is gone is merged by git's ancestry in its row, its actions and the Clean up", async (repo) => {
  goneWorktrees(repo);
  const view = popup({ repo: { key: "jpc/a", path: repo.a } });
  const list = await branchesOf(view.repo);
  assert.deepEqual(list.branches.map((b) => [b.branch, b.gone]), [["feat/gone", { merged: true }], ["feat/lost", { merged: false }]]);
  assert.equal(mergedCount(list, new Map()), 1);
  const facts = await actionFacts(repo.a, { path: null, branch: "feat/gone" });
  view.subject = { path: null, branch: "feat/gone" };
  Object.assign(view, { lists: { actions: facts }, failures: {}, hints: { wt: new Map([["feat/gone", { merged: false, changes: false }]]), prs: null, done: new Set(["wt", "prs"]) } });
  const [remove] = choices("actions", view.actionInput());
  assert.deepEqual([remove.label, remove.unmerged, lossOf(remove, facts)], ["Delete branch", false, null]);
  assert.deepEqual((await readCleanupFacts(repo.a)).candidates.map((c) => [c.branch, c.path]), [["feat/gone", null]]);
});

await withRepo("opening a branch whose worktree folder is gone drops only that branch's stale entry first, so wt switch can make it again", async (repo) => {
  goneWorktrees(repo);
  const { a, git, wt } = repo;
  // A worktree moved by hand is prunable too, but its record must survive for `git worktree repair`.
  git(a, "worktree", "add", "-q", "-b", "feat/moved", join(repo.dir, "moved"));
  renameSync(join(repo.dir, "moved"), join(repo.dir, "moved-away"));
  const view = popup({ repo: { key: "jpc/a", path: a } });
  const row = (await branchesOf(view.repo)).branches.find((b) => b.branch === "feat/gone");
  app.runs = [];
  view.target = { ...row, primary: a };
  const cx = context();
  view.pickProfile({ id: "work" }, cx);
  await cx.settle();
  assert.doesNotMatch(git(a, "worktree", "list", "--porcelain"), /gone\nHEAD/);
  assert.match(git(a, "worktree", "list", "--porcelain"), /branch refs\/heads\/feat\/moved\nprunable/, "the moved worktree keeps its record");
  assert.deepEqual(app.runs.map(([name, args]) => [name, args.folder, args.argv.slice(2, 5)]), [["space.new", a, ["wt", "switch", "feat/gone"]]]);
  wt("switch", "feat/gone", "--no-cd", "--yes");
  assert.match(git(a, "worktree", "list"), /\[feat\/gone\]\n/);
  // A prune that fails opens nothing and says why.
  Object.assign(app, { runs: [], notes: [] });
  const failing = popup({ target: { ...row, primary: join(repo.dir, "missing") } });
  failing.pickProfile({ id: "work" }, cx);
  await cx.settle();
  assert.deepEqual([app.runs, app.notes.map((n) => [n.title, n.level])], [[], [["Couldn't open feat/gone", "error"]]]);
});

console.log(`herdr-app repo-start: ${cases} cases passed${skipped ? `, ${skipped} skipped` : ""}`);

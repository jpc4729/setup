#!/usr/bin/env node
import assert from "node:assert/strict";
import { firstStep, enterAt, checkouts, remoteBranches, profiles, otherClaudeProfiles, claudeHome, repos, withPins, expandHome, choices, branchError, newWorktreeArgs } from "../herdr-app/mods/repo-start/model.js";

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
  const remote = remoteBranches(local, refs, "origin\nteam\nteam/fork\n", `${src}jpc/atlas`);
  const byCase = (ignoreCase) => remoteBranches(local, "refs/remotes/origin/feat-Login", "origin", `${src}jpc/atlas`, ignoreCase);
  assert.deepEqual(byCase(true), []);
  assert.deepEqual(byCase(false), [{ branch: "feat-Login", base: "origin/feat-Login" }]);
  const origin = { remote: { branch: "fix/a/b", base: "origin/fix/a/b" } };
  const fork = { remote: { branch: "fix/a/b", base: "team/fork/fix/a/b" } };
  const list = { local, remote };
  assert.deepEqual(choices("checkouts", list), [{ checkout }, { action: "branch" }, origin, fork]);
  assert.deepEqual(choices("checkouts", list, "LOGIN"), [{ checkout }]);
  assert.deepEqual(choices("checkouts", list, "fork fab"), [fork]);
  assert.deepEqual(choices("checkouts", list, "missing"), []);
  assert.deepEqual(choices("checkouts", { local, remote: [], warning: "git failed" }), [{ checkout }, { action: "branch" }]);
});

test("reuse a local branch without a checkout only for its exact upstream", () => {
  const refs = [
    "refs/heads/topic\t\trefs/remotes/other/topic",
    "refs/remotes/origin/topic", "refs/remotes/other/topic",
  ].join("\n");
  const [target, ...rest] = remoteBranches([], refs, "origin\nother\n", `${src}jpc/atlas`);
  assert.deepEqual(target, { branch: "topic", base: "other/topic", existing: true });
  assert.deepEqual(rest, []);
  const differentCase = refs.replace("refs/heads/topic", "refs/heads/Topic");
  assert.deepEqual(remoteBranches([], differentCase, "origin\nother", `${src}jpc/atlas`, true), []);
  assert.deepEqual(newWorktreeArgs(target, "work").slice(2, 7), ["wt", "switch", "topic", "--no-cd", "-x"]);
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

test("wt passes the profile as data outside its template and shell arguments", () => {
  const id = "/Users/me/.claude-{{ branch }}";
  assert.deepEqual(newWorktreeArgs({ branch: "feat/token-refresh" }, id), [
    "env", `HERDR_CS_PROFILE=${id}`, "wt", "switch", "-c", "feat/token-refresh", "--no-cd", "-x", "zsh", "--", "-c",
    'set -- "$HERDR_CS_PROFILE"; unset HERDR_CS_PROFILE; "$HOME/.local/bin/workbench" --here --start "$1"; exec zsh -i',
  ]);
});

test("wt creates a local branch from the chosen remote and keeps both names out of the shell", () => {
  const args = newWorktreeArgs({ branch: "fix/a;$x", base: "fork/fix/a;$x" }, "work");
  assert.deepEqual(args.slice(0, 11), [
    "env", "HERDR_CS_PROFILE=work", "wt", "switch", "-c", "fix/a;$x", "--base", "fork/fix/a;$x", "--no-cd", "-x", "zsh",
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

console.log(`herdr-app repo-start: ${cases} cases passed`);

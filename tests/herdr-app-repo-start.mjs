#!/usr/bin/env node
import assert from "node:assert/strict";
import { firstStep, enterAt, checkouts, profiles, otherClaudeProfiles, claudeHome, repos, choices, branchError, newWorktreeArgs } from "../herdr-app/mods/repo-start/model.js";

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

test("only existing folders offer Terminal and Saved sessions", () => {
  const checkout = { path: "/tmp/a", branch: "main" };
  const profile = { id: "work" };
  assert.deepEqual(choices("checkouts", [checkout]), [{ checkout }, { action: "branch" }]);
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
  assert.deepEqual(newWorktreeArgs("feat/token-refresh", id), [
    "env", `HERDR_CS_PROFILE=${id}`, "wt", "switch", "-c", "feat/token-refresh", "--no-cd", "-x", "zsh", "--", "-c",
    'set -- "$HERDR_CS_PROFILE"; unset HERDR_CS_PROFILE; "$HOME/.local/bin/cs" --here --start "$1"; exec zsh -i',
  ]);
});

test("Enter waits for the list and requires an explicit selection after a search misses", () => {
  assert.equal(enterAt({ at: 0, count: 1, loading: true }), null);
  assert.equal(enterAt({ at: 2, count: 4 }), 2);
  assert.equal(enterAt({ at: 0, count: 1, unmatched: true }), null);
  assert.equal(enterAt({ at: 0, count: 1, unmatched: true, moved: true }), 0);
  assert.equal(enterAt({ at: 0, count: 0 }), null);
});

console.log(`herdr-app repo-start: ${cases} cases passed`);

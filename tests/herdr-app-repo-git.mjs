#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  configChange, fieldWrites, strategyOf, otherStrategy, fieldValue, writeArgs, writeFailed, readArgs, globalFileArgs, parseConfig, parseNames,
  settings, originLabel, repoLabel, checkoutCount, logEntries, shownEntries, commandLine, duration, ago, outputMarkdown, TABS, tabAfter,
} from "../herdr-app/mods/repo-git/model.js";
// The writer of the log and its own copy of repoLabel: one mod cannot import another.
import { logLine, appendLog, gitArgv, fetchArgs, repoLabel as writerRepoLabel } from "../herdr-app/mods/repo-spaces/git-state.js";

let cases = 0;
function test(name, fn) {
  fn();
  cases++;
  if (process.env.VERBOSE) console.log(`ok ${name}`);
}

test("each pull strategy writes both pull keys, and the other settings one key each", () => {
  assert.deepEqual(fieldWrites("strategy", "merge"), [["pull.rebase", "false"], ["pull.ff", "true"]]);
  assert.deepEqual(fieldWrites("strategy", "rebase"), [["pull.rebase", "true"], ["pull.ff", "true"]]);
  assert.deepEqual(fieldWrites("strategy", "ff-only"), [["pull.rebase", "false"], ["pull.ff", "only"]]);
  assert.deepEqual(fieldWrites("strategy", null), [["pull.rebase", null], ["pull.ff", null]]);
  assert.deepEqual(fieldWrites("prune", true), [["fetch.prune", "true"]]);
  assert.deepEqual(fieldWrites("autofetch", false), [["herdr.autofetch", "false"]]);
  assert.deepEqual(fieldWrites("minutes", 30), [["herdr.autofetchMinutes", "30"]]);
});

test("git's values map back to a strategy, and any other pair shows as it is", () => {
  assert.equal(strategyOf("false", "true"), "merge");
  assert.equal(strategyOf("yes", undefined), "rebase");
  assert.equal(strategyOf(null, "true"), "rebase");
  assert.equal(strategyOf("off", "ONLY"), "ff-only");
  assert.equal(strategyOf(undefined, "only"), "ff-only");
  for (const [rebase, ff] of [["merges", "true"], ["true", "only"], ["false", "false"], [undefined, undefined]]) {
    assert.equal(strategyOf(rebase, ff), null, `${rebase} ${ff}`);
  }
  assert.equal(otherStrategy("merges", "true"), "pull.rebase=merges, pull.ff=true");
  assert.equal(otherStrategy(undefined, undefined), "not set");
});

test("auto-fetch is off and runs every 10 minutes unless git config says otherwise", () => {
  assert.equal(fieldValue("autofetch", {}), false);
  assert.equal(fieldValue("autofetch", { "herdr.autofetch": null }), true);
  assert.equal(fieldValue("prune", { "fetch.prune": "true" }), true);
  assert.equal(fieldValue("minutes", {}), 10);
  assert.equal(fieldValue("minutes", { "herdr.autofetchMinutes": "15" }), 15);
  assert.equal(fieldValue("minutes", { "herdr.autofetchMinutes": "1" }), 1);
  for (const bad of ["0", "-5", "soon", ""]) assert.equal(fieldValue("minutes", { "herdr.autofetchMinutes": bad }), 10, bad);
});

test("all repos writes ~/.gitconfig and one repo writes its own config, never prompting", () => {
  assert.deepEqual(writeArgs("all", "/r/main", "pull.ff", "only"),
    ["GIT_TERMINAL_PROMPT=0", "git", "config", "--global", "--replace-all", "pull.ff", "only"]);
  assert.deepEqual(writeArgs("repo", "/r/main", "pull.ff", null),
    ["GIT_TERMINAL_PROMPT=0", "git", "-C", "/r/main", "config", "--local", "--unset-all", "pull.ff"]);
  assert.equal(writeFailed(0, "only"), false);
  assert.equal(writeFailed(5, null), false);
  assert.equal(writeFailed(5, "only"), true);
  assert.equal(writeFailed(255, null), true);
});

test("origin lines name included files, ~/.gitconfig, the repo or the scope that set a value", () => {
  const home = "/Users/me";
  const at = (scope, file) => ({ scope, origin: `file:${file}` });
  assert.equal(originLabel(at("global", "/Users/me/.config/git/defaults"), home), "Set in ~/.config/git/defaults");
  assert.equal(originLabel(at("global", "/Users/me/.gitconfig"), home), "Set in ~/.gitconfig");
  assert.equal(originLabel(at("local", ".git/config"), home), "Set for this repo");
  assert.equal(originLabel(at("worktree", "/r/.git/worktrees/x/config.worktree"), home), "Set for this checkout only (worktree config)");
  assert.equal(originLabel(at("system", "/etc/gitconfig"), home), "Set for this computer in /etc/gitconfig");
  assert.equal(originLabel({ scope: "command", origin: "command line:" }, home), "Set on git's command line");
  assert.equal(originLabel(null, home), "Not set: the default");
});

test("the scope label is owner/repo under ~/.local/src, else the repo's folder", () => {
  assert.equal(repoLabel("/Users/me/.local/src/demo/atlas/main", "/Users/me/.local/src/demo/atlas/main/.git", "/Users/me"), "demo/atlas");
  assert.equal(repoLabel("/tmp/proj/sub", "/tmp/proj/.git", "/Users/me"), "proj");
  assert.equal(repoLabel("/tmp/wt", "/tmp/proj.git", "/Users/me"), "proj");
  const porcelain = ["worktree /tmp/proj.git", "bare", "", "worktree /tmp/a", "HEAD aaa", "branch refs/heads/main", "", "worktree /tmp/b", "HEAD bbb", "detached", ""].join("\n");
  assert.equal(checkoutCount(porcelain), 2);
});

test("the config read keeps git's order, so the last value of a key wins, and an implicit value is true", () => {
  const out = ["global", "file:/h/.config/git/defaults", "pull.rebase\nfalse", "global", "file:/h/.gitconfig", "pull.rebase\ntrue",
    "local", "file:.git/config", "fetch.prune", "local", "file:.git/config", "herdr.autofetchminutes\n15", ""].join("\0");
  const entries = parseConfig(out);
  assert.deepEqual(entries.map((e) => [e.scope, e.key, e.value]), [
    ["global", "pull.rebase", "false"], ["global", "pull.rebase", "true"], ["local", "fetch.prune", null], ["local", "herdr.autofetchMinutes", "15"],
  ]);
  const all = settings(entries, "all");
  assert.equal(all.strategy.value, "rebase");
  assert.equal(all.strategy.origin.origin, "file:/h/.gitconfig");
  assert.equal(all.prune.value, false);
  assert.equal(all.prune.winner.scope, "local");
  const repo = settings(entries, "repo");
  assert.equal(repo.prune.value, true);
  assert.equal(repo.prune.overridden, true);
  assert.equal(repo.prune.winner, null);
  assert.equal(repo.minutes.value, 15);
  assert.equal(repo.strategy.overridden, false);
  assert.deepEqual(parseNames("pull.rebase\0herdr.autofetchminutes\0"), new Set(["pull.rebase", "herdr.autofetchMinutes"]));
});

// Real git in a scratch home and repo: HOME and GIT_CONFIG_GLOBAL point at the
// scratch folder, so no write reaches the user's ~/.gitconfig or a real repo.
test("the dialog's writes reach only the scope it names, and a reset brings back the inherited value", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "repo-git-")));
  try {
    const home = join(root, "home");
    const defaults = join(home, ".config/git/defaults");
    mkdirSync(join(home, ".config/git"), { recursive: true });
    writeFileSync(defaults, "[pull]\n\trebase = false\n\tff = true\n[fetch]\n\tprune = true\n");
    const global = join(home, ".gitconfig");
    writeFileSync(global, "[include]\n\tpath = ~/.config/git/defaults\n");
    const env = { PATH: process.env.PATH, HOME: home, GIT_CONFIG_GLOBAL: global, GIT_CONFIG_NOSYSTEM: "1" };
    const repo = join(root, "repo");
    execFileSync("git", ["init", "-q", repo], { env });
    const git = (args) => spawnSync("env", args, { cwd: home, env, encoding: "utf8" });
    const write = (scope, field, choice) => {
      for (const [key, value] of fieldWrites(field, choice)) {
        const r = git(writeArgs(scope, repo, key, value));
        assert.equal(writeFailed(r.status, value), false, r.stderr);
      }
    };
    const read = (scope, checkout = repo) => {
      const r = git(readArgs(checkout));
      assert.ok(r.status === 0 || r.status === 1, r.stderr);
      const own = git(globalFileArgs());
      return settings(parseConfig(r.stdout), scope, parseNames(own.stdout));
    };
    const label = (field) => originLabel(field.origin, home);

    let all = read("all");
    assert.equal(all.strategy.value, "merge");
    assert.equal(label(all.strategy), "Set in ~/.config/git/defaults");
    assert.equal(all.strategy.resettable, false);
    assert.equal(all.autofetch.value, false);
    assert.equal(label(all.autofetch), "Not set: the default");

    write("all", "strategy", "rebase");
    write("all", "autofetch", true);
    all = read("all", null);
    assert.equal(all.strategy.value, "rebase");
    assert.equal(label(all.strategy), "Set in ~/.gitconfig");
    assert.equal(all.strategy.resettable, true);
    assert.equal(all.autofetch.value, true);
    assert.equal(readFileSync(defaults, "utf8"), "[pull]\n\trebase = false\n\tff = true\n[fetch]\n\tprune = true\n");

    let repoView = read("repo");
    assert.equal(repoView.strategy.value, "rebase");
    assert.equal(repoView.strategy.overridden, false);
    write("repo", "strategy", "ff-only");
    repoView = read("repo");
    assert.equal(repoView.strategy.value, "ff-only");
    assert.equal(repoView.strategy.overridden, true);
    assert.equal(label(repoView.strategy), "Set for this repo");
    assert.equal(execFileSync("git", ["-C", repo, "config", "--local", "--get", "pull.ff"], { env, encoding: "utf8" }), "only\n");
    all = read("all");
    assert.equal(all.strategy.value, "rebase");
    assert.equal(all.strategy.winner.scope, "local");

    write("repo", "strategy", null);
    write("repo", "strategy", null);
    assert.equal(git(["git", "-C", repo, "config", "--local", "--get-regexp", "^pull\\."]).status, 1);
    assert.equal(read("repo").strategy.value, "rebase");

    write("all", "strategy", null);
    all = read("all");
    assert.equal(all.strategy.value, "merge");
    assert.equal(label(all.strategy), "Set in ~/.config/git/defaults");
    assert.equal(readFileSync(defaults, "utf8"), "[pull]\n\trebase = false\n\tff = true\n[fetch]\n\tprune = true\n");
    assert.equal(git(["git", "config", "--file", global, "--get", "herdr.autofetch"]).stdout, "true\n");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a settings write names its scope and follows the last write even in the same millisecond", () => {
  const local = configChange("repo", "/r/.git", 123, 124);
  assert.deepEqual(local, { scope: "repo", commonDir: "/r/.git", previous: 123, at: 124 });
  assert.deepEqual(configChange("all", "/r/.git", local, 124), { scope: "all", commonDir: null, previous: 124, at: 125 });
  assert.deepEqual(configChange("repo", "/s/.git", undefined, 126), { scope: "repo", commonDir: "/s/.git", previous: null, at: 126 });
});

test("← and → move between the Settings and Output tabs and wrap; other keys move nothing", () => {
  assert.deepEqual(TABS.map(([id]) => id), ["settings", "output"]);
  assert.equal(tabAfter("settings", "right"), "output");
  assert.equal(tabAfter("output", "right"), "settings");
  assert.equal(tabAfter("settings", "left"), "output");
  assert.equal(tabAfter("output", "left"), "settings");
  assert.equal(tabAfter("settings", "down"), null);
});

test("Output lists the log newest first, skips a cut line and filters by checkout", () => {
  const a = { at: 1000, repo: "demo/atlas", path: "/src/demo/atlas/main", argv: ["env", "GIT_TERMINAL_PROMPT=0", "git", "fetch", "--all"], code: 0, ms: 850, stdout: "", stderr: "From github.com:demo/atlas" };
  const b = { at: 2000, repo: "demo/atlas", path: "/src/demo/atlas/feat-x", argv: ["git", "pull"], code: 128, ms: 1530, stdout: "", stderr: "fatal: Not possible to fast-forward, aborting." };
  const entries = logEntries([JSON.stringify(a), '{"at": 15', JSON.stringify(b), ""].join("\n"));
  assert.deepEqual(entries, [b, a]);
  assert.deepEqual(shownEntries(entries, "/src/demo/atlas/main"), [a]);
  assert.deepEqual(shownEntries(entries, null), [b, a]);
  assert.equal(shownEntries(Array(150).fill(a), null).length, 100);
  assert.deepEqual(logEntries(null), []);
});

test("Output shows each command as typed, its duration and age, and its text in a fence it cannot close", () => {
  assert.equal(commandLine(["env", "GIT_TERMINAL_PROMPT=0", "git", "fetch", "--all"]), "git fetch --all");
  assert.equal(commandLine(["git", "-c", "core.sshCommand=ssh -o BatchMode=yes", "fetch"]), "git -c 'core.sshCommand=ssh -o BatchMode=yes' fetch");
  assert.equal(duration(850), "850 ms");
  assert.equal(duration(1530), "1.5 s");
  assert.equal(duration(65000), "1 min 5 s");
  assert.equal(ago(0, 12 * 60000), "12 min ago");
  assert.equal(ago("2026-12-18T10:00:00Z", Date.parse("2026-12-18T13:30:00Z")), "3 h ago");
  assert.equal(ago(5000, 20000), "just now");
  assert.equal(outputMarkdown({ stdout: "Updating a..b\n", stderr: "x ``` y\n" }), "````\nUpdating a..b\nx ``` y\n````");
  assert.equal(outputMarkdown({ stdout: "", stderr: " \n" }), null);
});

test("Output reads the log as repo-spaces writes it, and both copies of repoLabel agree", () => {
  const home = "/Users/me";
  const fetch = { at: "2026-12-18T10:00:00.000Z", repo: "demo/atlas", path: `${home}/.local/src/demo/atlas/main`, argv: ["env", ...gitArgv(fetchArgs(false))], code: 0, ms: 850, stdout: "", stderr: "From /r\n" };
  const pull = { ...fetch, path: `${home}/.local/src/demo/atlas/feat`, argv: ["env", ...gitArgv(["pull"])], code: 1, stderr: "x".repeat(9000) };
  const text = appendLog(appendLog(null, logLine(fetch)), logLine(pull));
  const [newest, oldest] = logEntries(text);
  assert.deepEqual(oldest, fetch);
  assert.deepEqual([newest.path, newest.code, newest.stderr.length], [pull.path, 1, 8192]);
  assert.deepEqual(shownEntries([newest, oldest], fetch.path), [oldest]);
  assert.equal(commandLine(oldest.argv), "git -c 'core.sshCommand=ssh -o BatchMode=yes' fetch --all");
  assert.equal(commandLine(newest.argv), "git pull");
  const folders = [
    [`${home}/.local/src/demo/atlas/main`, `${home}/.local/src/demo/atlas/main/.git`],
    [`${home}/.local/src/demo/atlas`, `${home}/.local/src/demo/atlas/.git`],
    [`${home}/.local/src/demo`, `${home}/.local/src/demo/.git`],
    [`${home}/.sample/sub`, `${home}/.sample/.git/`],
    ["/tmp/wt", "/tmp/proj.git"],
    ["/tmp/wt", "/tmp/proj"],
  ];
  for (const [path, common] of folders) assert.equal(writerRepoLabel(path, common, home), repoLabel(path, common, home), `${path} ${common}`);
});

// Hold the host's reply to a read so another control can change while
// it is still in flight. Git itself runs in an isolated home.
const host = `
  export class View {}
  export const div = null, svg = null, v_flex = null, h_flex = null, Button = null, Radio = null, RadioGroup = null, Switch = null, Tabs = null, Tab = null, TextView = null;
  export const run = null, closeOverlay = null, theme = null, home = null, focused = null, readTextFile = null, window = null;
  export const props = () => ({}), checking = () => true, settings = () => ({ zoom: 1 }), shared = () => undefined, setShared = () => {}, exec = (...args) => globalThis.execute(...args);
`;
registerHooks({
  resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name)
    ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx),
});
const { default: RepoGit } = await import("../herdr-app/mods/repo-git/main.js");
{
  const root = mkdtempSync(join(tmpdir(), "repo-git-settings-"));
  try {
    const env = { PATH: process.env.PATH, HOME: root, GIT_CONFIG_GLOBAL: join(root, ".gitconfig"), GIT_CONFIG_NOSYSTEM: "1" };
    const tasks = [];
    const cx = { focus_handle: () => ({ focus() {} }), notify() {}, spawn(fn) { tasks.push(fn(cx)); }, async sleep() {} };
    const started = Promise.withResolvers(), release = Promise.withResolvers();
    let first = true;
    globalThis.execute = async (command, args) => {
      const { status, stdout, stderr } = spawnSync(command, args, { cwd: root, env, encoding: "utf8" });
      if (first && args.includes("--show-origin")) {
        first = false;
        started.resolve();
        await release.promise;
      }
      return { code: status, stdout, stderr };
    };
    const dialog = new RepoGit();
    dialog.init({}, cx);
    dialog.apply("prune", true, cx);
    await started.promise;
    dialog.apply("autofetch", true, cx);
    await new Promise(setImmediate);
    release.resolve();
    await Promise.all(tasks);
    test("a late read after saving the first field keeps the second field's saved value", () => {
      const view = settings(dialog.entries, "all", dialog.globalFile);
      assert.equal(view.prune.value, true);
      assert.equal(view.autofetch.value, true);
      assert.equal(view.autofetch.resettable, true);
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

console.log(`herdr-app repo-git: ${cases} cases passed`);

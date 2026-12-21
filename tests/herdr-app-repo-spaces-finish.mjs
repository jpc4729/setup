// Real Git, a local bare remote, isolated Worktrunk settings and no GitHub traffic.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { reviewFinish, runFinish } from "../herdr-app/mods/repo-spaces/finish.js";

const message = "fix(search): keep the user's $(echo query)";
const staged = { action: "staged", message };
const push = { action: "push", message };
const pr = { action: "pr", message, branch: "fix/keep-query" };
const url = "https://github.com/example/project/pull/42";
const hasWt = spawnSync("wt", ["--version"]).status === 0;

function fixture(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "herdr-finish-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = {
    PATH: process.env.PATH, HOME: dir, GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file",
    GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t",
  };
  const gitAt = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: "pipe" }).trimEnd();
  const path = join(dir, "main");
  const git = (...args) => gitAt(path, ...args);
  const remote = (...args) => gitAt(join(dir, "remote.git"), ...args);
  const write = (name, value) => writeFileSync(join(path, name), value);
  gitAt(dir, "init", "-q", "--bare", "-b", "main", "remote.git");
  gitAt(dir, "clone", "-q", "remote.git", "main");
  write("file", "base");
  write(".gitignore", "private\n");
  git("add", "-A");
  git("commit", "-qm", "base");
  git("push", "-qu", "origin", "main");
  const base = git("rev-parse", "HEAD");
  const calls = [];
  const exec = async (command, args, { cwd, timeout }) => {
    assert.ok(cwd.startsWith(dir + "/"));
    assert.ok(timeout > 0);
    const argv = command === "env" ? args.slice(args.findIndex((a) => !a.includes("="))) : [command, ...args];
    if (argv[0] === "git" && ["status", "commit"].includes(argv[1])) {
      assert.equal(args.includes("GIT_OPTIONAL_LOCKS=0"), argv[1] === "status", "only the review disables optional Git locks");
    }
    calls.push({ cwd, argv });
    if (argv[0] === "gh") {
      assert.equal(argv[1], "pr");
      assert.equal(argv[2], "create");
      return { code: 0, stdout: url + "\n", stderr: "" };
    }
    const { status, stdout, stderr, error } = spawnSync(command, args, { cwd, env, timeout, encoding: "utf8" });
    if (error) throw error;
    // Only the URL read by the mod changes. Git still pushes to a file.
    const output = stdout.replaceAll(join(dir, "remote.git"), "git@github.com:example/project.git");
    return { code: status, stdout: output, stderr };
  };
  const review = () => reviewFinish(exec, path);
  const run = async (request, options) => runFinish(exec, await review(), request, options);
  return { path, base, write, git, gitAt, remote, exec, calls, review, run };
}

test("Commit staged keeps unstaged edits to the same file and never pushes", async (t) => {
  const { path, base, write, git, remote, exec, calls } = fixture(t);
  write("file", "staged");
  git("add", "file");
  write("file", "working");
  write("private", "ignored");
  mkdirSync(join(path, "folder"));
  write("folder/new file", "new");
  const review = await reviewFinish(exec, join(path, "folder"));
  assert.deepEqual([review.path, review.branch, review.target, review.repo, review.ahead], [path, "main", "origin/main", "example/project", 0]);
  assert.deepEqual([review.staged, review.files, review.untracked], [1, 2, 1]);
  assert.deepEqual(review.entries, [
    { path: "file", staged: true, untracked: false },
    { path: "folder/new file", staged: false, untracked: true },
  ]);
  await runFinish(exec, review, staged);
  assert.equal(git("show", "HEAD:file"), "staged");
  assert.equal(git("log", "-1", "--format=%s"), message);
  assert.equal(readFileSync(join(path, "file"), "utf8"), "working");
  assert.equal(git("status", "--porcelain"), " M file\n?? folder/");
  assert.equal(remote("rev-parse", "main"), base);
  assert.equal(calls.some(({ argv }) => argv.includes("push") || argv.includes("add") || argv.includes("wt")), false);
});

test("Commit all pushes directly to main with ahead commits, deletions, links and untracked files", async (t) => {
  const { path, write, git, remote, calls, review, run } = fixture(t);
  git("commit", "-qm", "ahead", "--allow-empty");
  git("rm", "file");
  write("-new \nfile", "new");
  symlinkSync("nowhere", join(path, "link"));
  write("private", "ignored");
  assert.equal((await review()).ahead, 1);
  const progress = [];
  const result = await run(push, { progress: (text) => progress.push(text) });
  assert.deepEqual([result.path, result.branch, result.url], [path, "main", null]);
  assert.equal(remote("rev-parse", "main"), git("rev-parse", "HEAD"));
  assert.equal(remote("show", "main:-new \nfile"), "new");
  assert.equal(remote("show", "main:link"), "nowhere");
  assert.equal(remote("ls-tree", "--name-only", "main", "private", "file"), "");
  assert.equal(git("branch", "--show-current"), "main");
  assert.equal(git("status", "--porcelain"), "");
  assert.ok(progress.length > 1);
  assert.equal(calls.some(({ argv }) => ["gh", "wt"].includes(argv[0])), false);
});

for (const [name, disk, expected] of [["file", 0o755, "100644"], ["file", 0o644, "100755"], ["new", 0o755, "100644"]]) {
  test(`Commit all honors core.filemode=false for ${name === "file" ? "tracked" : "untracked"} files (${expected})`, async (t) => {
    const { path, write, git, remote, run } = fixture(t);
    git("config", "core.filemode", "false");
    if (expected === "100755") git("add", "--chmod=+x", name);
    write(name, "edited");
    chmodSync(join(path, name), disk);
    await run(push);
    assert.equal(remote("show", "main:" + name), "edited");
    assert.equal(remote("ls-tree", "main", name).split(" ")[0], expected);
  });
}

test("A rejected push leaves the commit on the same branch with no fallback", async (t) => {
  const { path, base, write, git, remote, calls, run } = fixture(t);
  write("file", "change");
  writeFileSync(join(path, ".git/hooks/pre-push"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  await assert.rejects(run(push), /push/i);
  assert.equal(git("show", "main:file"), "change");
  assert.equal(remote("rev-parse", "main"), base);
  assert.equal(calls.some(({ argv }) => ["gh", "wt"].includes(argv[0])), false);
});

for (const command of ["add", "diff-tree"]) {
  test(`A changed index during the agent check after ${command} prevents commit and push`, async (t) => {
    const { base, write, git, run, calls } = fixture(t);
    write("file", "reviewed");
    const guard = async () => {
      if (calls.some(({ argv }) => argv.includes(command))) {
        write("new", "late");
        git("add", "new");
      }
    };
    await assert.rejects(run(push, { guard }), /review/i);
    assert.equal(git("rev-parse", "HEAD"), base);
    assert.equal(git("show", ":new"), "late");
  });
}

test("A different file staged at write-tree cannot be committed or pushed", async (t) => {
  const { base, write, git, remote, exec, review } = fixture(t);
  write("file", "reviewed");
  const beforeTree = async (cmd, args, options) => {
    if (args.includes("write-tree")) {
      write("file", "other editor");
      git("add", "file");
    }
    return exec(cmd, args, options);
  };
  await assert.rejects(runFinish(beforeTree, await review(), push), /review/i);
  assert.equal(git("rev-parse", "HEAD"), base);
  assert.equal(remote("rev-parse", "main"), base);
  assert.equal(git("show", ":file"), "other editor");
});

test("A branch change at write-tree stops before a local commit", async (t) => {
  const { base, write, git, exec, review, calls } = fixture(t);
  write("file", "reviewed");
  const rename = async (cmd, args, options) => {
    if (args.includes("write-tree")) git("branch", "-m", "elsewhere");
    return exec(cmd, args, options);
  };
  await assert.rejects(runFinish(rename, await review(), push), /review/i);
  assert.equal(git("rev-parse", "HEAD"), base);
  assert.ok(!calls.some(({ argv }) => argv.includes("commit")));
});

test("Commit staged stops if an agent starts during tree verification", async (t) => {
  const { base, write, git, run, calls } = fixture(t);
  write("file", "reviewed");
  git("add", "file");
  const guard = async () => {
    if (calls.filter(({ argv }) => argv.includes("write-tree")).length === 2) throw new Error("agent busy");
  };
  await assert.rejects(run(staged, { guard }), /agent busy/);
  assert.equal(git("rev-parse", "HEAD"), base);
  assert.equal(git("show", ":file"), "reviewed");
});

for (const change of ["index", "branch"]) {
  test(`A changed ${change} during the final agent check stops the local commit`, async (t) => {
    const { base, write, git, run, calls } = fixture(t);
    write("file", "reviewed");
    git("add", "file");
    const guard = async () => {
      if (calls.filter(({ argv }) => argv.includes("write-tree")).length !== 2) return;
      if (change === "branch") git("branch", "-m", "elsewhere");
      else {
        write("new", "late");
        git("add", "new");
      }
    };
    await assert.rejects(run(staged, { guard }), /review/i);
    assert.equal(git("rev-parse", "HEAD"), base);
    assert.ok(!calls.some(({ argv }) => argv.includes("commit")));
  });
}

test("Even a staged-only commit checks the branch again after hooks", async (t) => {
  const { path, write, git, run } = fixture(t);
  write("file", "reviewed");
  git("add", "file");
  writeFileSync(join(path, ".git/hooks/post-commit"), "#!/bin/sh\ngit branch -m changed\n", { mode: 0o755 });
  await assert.rejects(run(staged), /review/i);
});

test("A rejected commit keeps the previous index version and all working files", async (t) => {
  const { path, write, git, remote, base, run } = fixture(t);
  write("file", "separate staged version");
  git("add", "file");
  write("file", "working version");
  write("new", "untracked");
  writeFileSync(join(path, ".git/hooks/pre-commit"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  await assert.rejects(run(push), /index/);
  assert.equal(git("show", "stash^2:file"), "separate staged version");
  assert.equal(readFileSync(join(path, "file"), "utf8"), "working version");
  assert.equal(readFileSync(join(path, "new"), "utf8"), "untracked");
  assert.equal(remote("rev-parse", "main"), base);
});

test("An unpublished branch pushes only its own name and sets its upstream", async (t) => {
  const { base, path, git, gitAt, remote, exec } = fixture(t);
  const branch = "feat/active-topic";
  const linked = join(path, "../linked");
  git("worktree", "add", "-qb", branch, linked);
  writeFileSync(join(linked, "file"), "publish");
  const seen = await reviewFinish(exec, linked);
  assert.equal(seen.target, "origin/" + branch);
  await runFinish(exec, seen, push);
  assert.equal(gitAt(linked, "rev-parse", "@{upstream}"), remote("rev-parse", branch));
  assert.equal(remote("rev-parse", "main"), base);
});

test("A rejected first push tells the user how to retry without an upstream", async (t) => {
  const { path, write, git, run } = fixture(t);
  git("branch", "-m", "feat/first-push");
  git("branch", "--unset-upstream");
  write("file", "publish");
  writeFileSync(join(path, ".git/hooks/pre-push"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  await assert.rejects(run(push), /git push -u origin HEAD/);
  assert.equal(git("show", "HEAD:file"), "publish");
});

test("The review expires on content changes even when status letters do not change", async (t) => {
  const { base, write, git, exec, review } = fixture(t);
  write("file", "index");
  git("add", "file");
  write("file", "edit");
  write("new", "one");
  for (const change of [() => write("new", "two"), () => write("file", "more"), () => git("add", "file"),
    () => git("branch", "--unset-upstream"), () => git("remote", "set-url", "origin", "../another")]) {
    const before = await review();
    change();
    await assert.rejects(runFinish(exec, before, push), /changed|review/i);
  }
  assert.equal(git("rev-parse", "HEAD"), base);
});

test("Unsafe, incomplete and busy requests do not run", async (t) => {
  const { base, write, git, review, run } = fixture(t);
  await assert.rejects(run(push), /no changes/i);
  write("new", "one");
  await assert.rejects(run(staged), /staged/i);
  await assert.rejects(run({ ...push, message: "  " }), /message/i);
  await assert.rejects(run({ ...push, action: "invalid" }), /action/i);
  await assert.rejects(run({ ...pr, branch: "--help" }), /branch/i);
  await assert.rejects(run(push, { guard: () => { throw new Error("agent busy"); } }), /agent busy/);
  git("remote", "set-url", "--push", "origin", "../other");
  assert.ok((await review()).prBlock);
  await assert.rejects(run(push), /URL|destination/i);
  write(".git/MERGE_HEAD", base + "\n");
  await assert.rejects(review(), /merge/i);
  assert.equal(git("rev-parse", "HEAD"), base);
  assert.equal(git("diff", "--cached", "--name-only"), "");
});

test("An invalid PR branch is refused before any command runs", async () => {
  const message = "Use a branch like fix/keep-query with 2 to 5 lowercase words and a slug of at most 40 characters.";
  for (const branch of [undefined, null, 42, [pr.branch], "feat/ui", "x/one-two", "feat/a-B", "feat/a-b-c-d-e-f", "fix/a-" + "b".repeat(39)]) {
    await assert.rejects(runFinish(assert.fail, { all: true }, { ...pr, branch }), { message });
  }
});

test("Only an explicit move creates a new worktree and opens a PR into the selected branch", { skip: !hasWt }, async (t) => {
  const { path, git, gitAt, base, write, remote, exec, calls } = fixture(t);
  const source = join(path, "../topic");
  git("worktree", "add", "-qb", "topic", source);
  gitAt(source, "push", "-qu", "origin", "topic");
  writeFileSync(join(source, "file"), "staged");
  gitAt(source, "add", "file");
  writeFileSync(join(source, "file"), "unstaged");
  mkdirSync(join(source, "folder"));
  writeFileSync(join(source, "folder/new"), "also moved");
  writeFileSync(join(source, "folder/private"), "ignored");
  write("file", "unrelated work");
  const result = await runFinish(exec, await reviewFinish(exec, source), pr);
  assert.deepEqual([result.branch, result.url], [pr.branch, url]);
  assert.equal(gitAt(source, "branch", "--show-current"), "topic");
  assert.equal(gitAt(source, "status", "--porcelain"), "");
  assert.equal(gitAt(result.path, "status", "--porcelain"), "");
  assert.equal(gitAt(result.path, "branch", "--show-current"), pr.branch);
  assert.equal(gitAt(result.path, "rev-parse", "@{upstream}"), remote("rev-parse", pr.branch));
  assert.equal(remote("rev-parse", "topic"), base);
  assert.equal(remote("show", pr.branch + ":file"), "unstaged");
  assert.equal(remote("show", pr.branch + ":folder/new"), "also moved");
  assert.equal(readFileSync(join(path, "file"), "utf8"), "unrelated work");
  assert.ok(existsSync(join(source, "folder/private")));
  assert.equal(git("show", "stash^2:file"), "staged");
  assert.equal(calls.some(({ argv }) => argv.some((a) => ["-y", "--yes", "--no-hooks", "--force", "--no-verify"].includes(a))), false);
  const gh = calls.find(({ argv }) => argv[0] === "gh");
  assert.equal(gh.cwd, result.path);
  const flag = (name) => gh.argv[gh.argv.indexOf(name) + 1];
  assert.deepEqual(["--repo", "--base", "--head", "--title"].map(flag), ["github.com/example/project", "topic", pr.branch, message]);
});

test("A branch created during push stays untouched", { skip: !hasWt }, async (t) => {
  const { write, git, base, remote, exec, review, calls } = fixture(t);
  write("file", "new feature");
  const race = async (cmd, args, options) => {
    if (args.includes("push") && !args.includes("stash")) git("push", "origin", base + ":refs/heads/" + pr.branch);
    return exec(cmd, args, options);
  };
  await assert.rejects(runFinish(race, await review(), pr), /push/i);
  assert.equal(remote("rev-parse", pr.branch), base);
  assert.ok(!calls.some(({ argv }) => argv.includes("gh")));
});

test("A single-branch clone can open the PR after a successful push", { skip: !hasWt }, async (t) => {
  const { write, git, run, remote } = fixture(t);
  git("config", "remote.origin.fetch", "+refs/heads/main:refs/remotes/origin/main");
  write("file", "single");
  const result = await run(pr);
  assert.equal(remote("show", pr.branch + ":file"), "single");
  assert.equal(result.url, url);
  assert.match(result.warning, /upstream/i);
});

test("An existing remote PR branch stops the move before Worktrunk", async (t) => {
  const { git, write, run, calls } = fixture(t);
  git("push", "origin", "HEAD:refs/heads/" + pr.branch);
  write("file", "keep");
  await assert.rejects(run(pr), /already|exists/i);
  assert.equal(calls.some(({ argv }) => argv.includes("wt")), false);
  assert.equal(git("stash", "list"), "");
  assert.equal(git("status", "--porcelain"), " M file");
});

test("A move cannot let stash overwrite an ignored file under a removed tracked path", async (t) => {
  const { path, write, git, run, calls } = fixture(t);
  git("rm", "file");
  mkdirSync(join(path, "file"));
  write("file/private", "never drop");
  await assert.rejects(run(pr), /ignored/i);
  assert.equal(calls.some(({ argv }) => argv.includes("wt")), false);
  assert.equal(readFileSync(join(path, "file/private"), "utf8"), "never drop");
});

test("A move protects ignored paths that differ only by case", async (t) => {
  const { path, write, git, run, calls } = fixture(t);
  git("config", "core.ignorecase", "true");
  git("rm", "file");
  mkdirSync(join(path, "File"));
  write("File/private", "keep");
  await assert.rejects(run(pr), /ignored/i);
  assert.ok(!calls.some(({ argv }) => argv.includes("stash")));
  assert.equal(readFileSync(join(path, "File/private"), "utf8"), "keep");
});

test("A failed transfer leaves a named backup with staged, unstaged and untracked work", { skip: !hasWt }, async (t) => {
  const { write, git, exec, review, calls } = fixture(t);
  write("file", "staged");
  git("add", "file");
  write("file", "working");
  write("extra", "new");
  const fail = (cmd, args, options) => args.includes("apply") ? { code: 1, stderr: "cannot apply", stdout: "" } : exec(cmd, args, options);
  await assert.rejects(runFinish(fail, await review(), pr), /git stash apply --index [0-9a-f]+/);
  assert.equal(git("show", "stash^2:file"), "staged");
  assert.equal(git("show", "stash:file"), "working");
  assert.equal(git("show", "stash^3:extra"), "new");
  assert.equal(calls.some(({ argv }) => argv.includes("gh")), false);
});

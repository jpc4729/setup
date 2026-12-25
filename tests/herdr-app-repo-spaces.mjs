#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  build, reorder, moves, counts, nextWaiting, sessionsIn, sessionCounts, waitingIn, savedSessions, resumeArgs, placeAt, shownPlace, startContext, sessionId,
  freshProfiles, liveSessionKey, savedDue, ownerHint, herdOpen, revealTarget, toggleHerds, keepShutAfter, liveAgents,
} from "../herdr-app/mods/repo-spaces/model.js";
import { readyRows } from "../herdr-app/mods/repo-spaces/live.js";
import {
  sidebarLayout, rowLanes, placeKind, factsPath, countParts, countTip, placeLabel, menuHeader, repoMenu, remoteMenu, sessionMenu, kidMenu,
  savedMenu, checkoutMenu, MENU_WIDTH, checkoutItems, menuRows, checkoutParts, gitActions, linkedWorktree, withActions,
  confirmText, doneToast,
} from "../herdr-app/mods/repo-spaces/menus.js";
import {
  srcRepo, gitArgv, GIT_READS, trackArgs, gitState, fetchArgs, CONFIG_ARGS, repoConfig, autoFetchDue, logPath, logLine,
  appendLog, repoLabel, gitError, opArgs, GIT_DIR_ARGS, CONFLICT_ARGS, STATUS_ARGS, STASH_ARGS, stashBranch, ago,
  configDue, newestStash, stashMoved, incomingArgs, failureAfterRead,
} from "../herdr-app/mods/repo-spaces/git-state.js";
import { orderedRows } from "../herdr-app/mods/repo-spaces/outline.js";
import {
  liveSessions, trackSessions, toolTerminals, sessionIds, SESSION_IDS, closedRow as matchClosed, closedRecord, keptClosed, addClosed, dropLive, closedIn, closedItems,
  withClosed, CLOSED_HEADER,
} from "../herdr-app/mods/repo-spaces/closed.js";
import {
  worktreeList, worktreeRequestError, worktreeLabel, seenChanged, removeArgs, deleteRemoteArgs, prArgs, remoteDeleteBlock,
  removeOutcome, removedToast, wtError, needsApproval, spacesIn, cleanupRemovals, cleanupToast,
} from "../herdr-app/mods/repo-spaces/worktree.js";

const home = "/Users/me";
const src = `${home}/.local/src/`;
const atlas = `${src}demo/atlas`;
const main = `${atlas}/main`;
const setup = `${src}demo/setup/main`;

// Herdr reports a space's tabs and its terminal panes separately.
function space(id, tabList, { activeTab = 0, ...props } = {}) {
  const ps = [];
  const tabs = tabList.map((panes, index) => {
    const tab = `${id}-tab${index}`;
    for (const { agent, ...pane } of panes) {
      const n = ps.length;
      ps.push({
        tab, pane: `${id}-p${n}`, terminal: `${id}-t${n}`, status: null,
        program: { agent, name: agent ? "Claude Code" : "zsh" },
        ...pane,
      });
    }
    return { id: tab, active: index === activeTab };
  });
  return { s: { id, name: id, tabs, ...props }, ps };
}

function agent(id, cwd, { branch = "main", status = null, ...props } = {}) {
  return space(id, [[{ cwd, branch, status, title: id, agent: true }]], props);
}

const sidebar = (list, ts = [], order, pins) => build(list.map((x) => x.s), list.flatMap((x) => x.ps), ts, home, order, pins);
const run = (list, ts) => sidebar(list, ts).items;
const titles = (items) => items.flatMap(({ group, place }) =>
  (group?.places ?? [place]).map((x) => [group?.label ?? null, x.label, x.entries.map((e) => e.title)]));
let cases = 0;
function test(name, fn) {
  fn();
  cases++;
  if (process.env.VERBOSE) console.log(`ok ${name}`);
}

test("the desktop dialogs, Start and Spaces link to their shared modules", () => {
  assert.equal(readlinkSync(new URL("../herdr-app/mods/repo-spaces/sidebar.js", import.meta.url)), "../repo-agents/sidebar.js");
  for (const file of ["repo-start/github.js", "repo-start/branch-name.js", "repo-start/submodules.js", "repo-start/popup.js", "repo-start/insights.js",
    "repo-finish/branch-name.js", "repo-finish/popup.js", "accounts/popup.js", "repo-confirm/popup.js", "repo-git/popup.js"]) {
    const link = new URL(`../herdr-app/mods/${file}`, import.meta.url);
    assert.equal(readlinkSync(link), "../repo-spaces/" + file.split("/")[1]);
  }
});

test("the sidebar is the rail below 200 px and shows inline actions from 300 px", () => {
  assert.deepEqual(sidebarLayout(199), { rail: true, inline: false });
  assert.deepEqual(sidebarLayout(200), { rail: false, inline: false });
  assert.deepEqual(sidebarLayout(299), { rail: false, inline: false });
  assert.deepEqual(sidebarLayout(300), { rail: false, inline: true });
  assert.deepEqual(sidebarLayout(Infinity), { rail: false, inline: true });
});

test("each row kind shows its inline actions only on hover from 300 px, and \"…\" always on containers", () => {
  const wide = sidebarLayout(300).inline, narrow = sidebarLayout(299).inline;
  const show = (kind, opts) => {
    const { actions, more } = rowLanes(kind, opts);
    return { actions, more };
  };
  const expected = {
    repo: ["worktree", "new"], pinned: ["worktree", "new"], checkout: ["terminal", "new"], folder: ["terminal", "new"],
    remote: ["new"], session: [], kid: [], saved: [],
  };
  const containers = ["repo", "pinned", "checkout", "folder", "remote"];
  for (const [kind, actions] of Object.entries(expected)) {
    const container = containers.includes(kind);
    assert.deepEqual(show(kind, { inline: wide }), { actions: [], more: container }, `${kind} at rest`);
    assert.deepEqual(show(kind, { inline: wide, hovered: true }), { actions, more: true }, `${kind} on hover`);
    assert.deepEqual(show(kind, { inline: narrow, hovered: true }), { actions: [], more: true }, `${kind} on hover below 300 px`);
    assert.deepEqual(show(kind, { inline: narrow }), { actions: [], more: container }, `${kind} at rest below 300 px`);
    assert.deepEqual(show(kind, { inline: wide, menuOpen: true }), { actions: [], more: true }, `${kind} with its menu open`);
  }
  assert.deepEqual(show("space", { inline: wide, hovered: true }), { actions: [], more: false }, "a place without a folder has nothing to start or copy");
});

test("inline actions replace only the Git counts and pencil", () => {
  const parts = ["changes", "counts", "alert"];
  assert.deepEqual(rowLanes("checkout", { inline: true, parts }).status, ["alert", "counts", "changes"]);
  assert.deepEqual(rowLanes("checkout", { inline: true, hovered: true, parts }).status, ["alert"]);
  assert.deepEqual(rowLanes("checkout", { inline: false, hovered: true, parts }).status, ["alert", "counts", "changes"]);
  assert.deepEqual(rowLanes("session", { inline: true, hovered: true, parts: ["herd"] }).status, ["herd"], "a row with no inline actions keeps its status");
});

test("counts read ↑n ↓m in the chip, its tooltip, the screen reader label and the menu caption", () => {
  const git = { branch: "main", upstream: "origin/main", gone: false, behind: 3, ahead: 1 };
  assert.deepEqual(countParts(git), ["↑1", "↓3"]);
  assert.deepEqual(countParts({ ...git, ahead: 0 }), ["↓3"]);
  assert.equal(countTip(git), "1 commit to push to origin/main, 3 commits to pull, as of the last fetch");
  assert.equal(countTip({ ...git, ahead: 0 }), "3 commits to pull from origin/main, as of the last fetch");
  assert.equal(placeLabel("main", "main", git), "main, 1 to push, 3 to pull");
  assert.equal(menuHeader(git, null), "main → origin/main · ↑1 ↓3");
});

const labels = (items) => items.map((item) => item?.[1] ?? "|");

function assertSpacesIcon(path) {
  assert.match(path, /^mods\/repo-spaces\/icons\/[^/]+\.svg$/);
  assert.ok(existsSync(new URL(`../herdr-app/${path}`, import.meta.url)), path);
}

test("each row kind's menu has its items in order", () => {
  assert.equal(MENU_WIDTH, 260);
  assert.deepEqual(labels(repoMenu({ pinned: false })), ["New session in a checkout…", "New worktree…", "Clean up merged…", "|", "Fetch all remotes", "|", "Copy repo path", "|", "Pin repo", "|", "Open git settings…"]);
  assert.deepEqual(labels(repoMenu({ pinned: true }))[8], "Unpin repo");
  assert.deepEqual(labels(remoteMenu({ machine: "studio", path: "/w" })), ["New or saved session…", "Terminal on studio", "|", "Copy path"]);
  assert.deepEqual(labels(sessionMenu({ kids: 0, herdOpen: true })), ["Show", "Rename space…", "|", "Close space"]);
  assert.deepEqual(labels(sessionMenu({ kids: 2, herdOpen: true })), ["Show", "Rename space…", "Hide sub-agents", "|", "Close space"]);
  assert.deepEqual(labels(sessionMenu({ kids: 2, herdOpen: false }))[2], "Show sub-agents");
  assert.deepEqual(labels(kidMenu({ kept: false })), ["Show", "Peek"]);
  assert.deepEqual(labels(kidMenu({ kept: true })), ["Show", "Peek", "Send back to parent"]);
  assert.deepEqual(labels(savedMenu({ claude: true })), ["Resume in a new space", "Continue in another profile…", "|", "Copy session ID"]);
  assert.deepEqual(labels(savedMenu({ claude: false })), ["Resume in a new space", "|", "Copy session ID"]);
  const git = { conflict: null };
  const primary = { conflict: null, gitDir: "/r/.git", common: "/r/.git" };
  for (const items of [checkoutMenu(null), checkoutMenu(git), checkoutMenu(primary)]) {
    assert.equal(items.some((item) => item?.[1].startsWith("Remove")), false, "a folder outside git or the primary checkout has no Remove worktree…");
  }
  const linked = checkoutMenu({ conflict: null, gitDir: "/r/.git/worktrees/feat-x", common: "/r/.git" });
  assert.deepEqual(linked.slice(-2), [null, ["remove", "Remove worktree…", "mods/repo-spaces/icons/trash-2.svg"]], "a linked worktree's menu ends with Remove worktree…");
  for (const items of [repoMenu({ pinned: false }), sessionMenu({ kids: 1, herdOpen: true }), kidMenu({ kept: true }), savedMenu({ claude: true }), linked]) {
    for (const [, label, icon] of items.filter(Boolean)) {
      assert.match(icon, /^mods\/.+\.svg$/, `${label} has an icon`);
      if (!icon.startsWith("mods/workspace-chrome/")) assertSpacesIcon(icon);
    }
  }
});

test("a checkout's menu has the start, sync, stash, clipboard and git settings groups in order; a folder's only start and clipboard", () => {
  const keys = (items) => items.map((item) => item?.[0] ?? "|");
  assert.deepEqual(labels(checkoutMenu(null)), ["New session…", "Terminal here", "Saved sessions", "|", "Copy path", "Copy name"]);
  assert.deepEqual(keys(checkoutMenu(null)), ["new", "terminal", "saved", "|", "copy-path", "copy-name"]);
  assert.deepEqual(labels(checkoutMenu({ conflict: null })), [
    "New session…", "Terminal here", "Saved sessions", "|",
    "Commit changes…", "Open in VS Code", "Fetch all remotes", "Pull", "Push", "Sync", "|",
    "Stash changes", "Pop stash", "|",
    "Copy path", "Copy name", "|",
    "Show git output", "Open git settings…",
  ]);
  assert.deepEqual(keys(checkoutMenu({ conflict: null })).slice(4, 10), ["finish", "code", "fetch", "pull", "push", "sync"]);
  const stopped = checkoutMenu({ conflict: { op: "merge", files: 1 } });
  assert.deepEqual(labels(stopped).slice(11, 15), ["Stash changes", "Pop stash", "Abort merge", "|"]);
  assert.equal(stopped[13][0], "abort");
  assert.equal(labels(checkoutMenu({ conflict: { op: "rebase", files: 1 } }))[13], "Abort rebase");
});

test("a checkout's menu keeps each item that is off, with its reason at its right, where the arrows reach it", () => {
  const git = {
    branch: "main", upstream: "origin/main", gone: false, behind: 0, ahead: 0, detached: false, conflict: null, common: "/r/.git", gitDir: "/r/.git",
    pushTarget: { remote: "origin", remoteRef: "refs/heads/main", commit: "c1" },
  };
  const acts = gitActions({ git, config: { ffOnly: false }, net: null, busy: null, path: "/r", repo: "demo/r", facts: { dirty: false, stash: "" }, fetchedAgo: null });
  const rows = menuRows(checkoutItems(git, acts, true));
  assert.deepEqual(rows.map((row) => row && row.key), [
    "new", "terminal", "saved", null, "finish", "code", "fetch", "pull", "push", "sync", null, "stash", "pop", null, "copy-path", "copy-name", null, "output", "settings",
  ]);
  assert.deepEqual(rows.filter(Boolean).map((row) => [row.stop, row.said]), [
    [0, "New session…"], [1, "Terminal here"], [2, "Saved sessions, on"],
    [3, "Commit changes…"], [4, "Open in VS Code"], [5, "Fetch all remotes"], [6, "Pull"], [7, "Push, nothing to push"], [8, "Sync"],
    [9, "Stash changes, clean"], [10, "Pop stash, no stash"],
    [11, "Copy path"], [12, "Copy name"], [13, "Show git output"], [14, "Open git settings…"],
  ]);
  const pop = rows.find((row) => row?.key === "pop");
  assert.deepEqual([pop.action.enabled, pop.action.hint], [false, "no stash"], "an item that is off shows its reason as its meta");
  assert.equal(rows.find((row) => row?.key === "saved").action.hint, "✓");
  const folder = menuRows(checkoutItems(null, null, false));
  assert.deepEqual(folder.map((row) => row && [row.key, row.said, row.action.enabled]), [
    ["new", "New session…", true], ["terminal", "Terminal here", true], ["saved", "Saved sessions", true], null,
    ["copy-path", "Copy path", true], ["copy-name", "Copy name", true],
  ]);
});

test("the palette names each action as the menu does, after its area", () => {
  const { palette } = JSON.parse(readFileSync(new URL("../herdr-app/mods/repo-spaces/mod.json", import.meta.url), "utf8"));
  assert.deepEqual(palette.map((entry) => [entry.command, entry.title]), [
    ["repo-spaces.next-waiting", "Agents: Go to next waiting"],
    ["repo-spaces.reopen-closed", "Agents: Reopen last closed session"],
    ["repo-spaces.accounts", "Accounts: Show usage…"],
    ["repo-spaces.show-panels", "Workbench: Show Files and Changes buttons"],
    ["repo-spaces.finish-current", "Git: Commit changes…"],
    ["repo-spaces.git-fetch", "Git: Fetch all remotes"],
    ["repo-spaces.git-pull", "Git: Pull"],
    ["repo-spaces.git-push", "Git: Push"],
    ["repo-spaces.git-sync", "Git: Sync"],
    ["repo-spaces.git-stash", "Git: Stash changes"],
    ["repo-spaces.git-pop", "Git: Pop stash"],
    ["repo-spaces.git-output", "Git: Show git output"],
    ["repo-spaces.git-settings", "Git: Open git settings…"],
    ["repo-spaces.worktree-remove", "Worktree: Remove worktree…"],
    ["repo-spaces.worktree-cleanup", "Worktree: Clean up merged…"],
  ]);
  const menu = new Map(checkoutMenu({ conflict: null, gitDir: "/r/.git/worktrees/x", common: "/r/.git" }).filter(Boolean).map(([id, label]) => [id, label]));
  for (const { command, title } of palette.filter((entry) => entry.command.startsWith("repo-spaces.git-"))) {
    const label = menu.get(command.slice("repo-spaces.git-".length));
    assert.equal(title, `Git: ${label}`, command);
  }
  assert.equal(palette.at(-2).title, `Worktree: ${menu.get("remove")}`);
  const repoItems = new Map(repoMenu({ pinned: false }).filter(Boolean).map(([id, label]) => [id, label]));
  assert.equal(palette.at(-1).title, `Worktree: ${repoItems.get("cleanup")}`);
  assert.equal(palette.find((entry) => entry.command === "repo-spaces.reopen-closed").title, "Agents: Reopen last closed session");
});

test("pane navigation can give the sidebar the keyboard", () => {
  const mod = JSON.parse(readFileSync(new URL("../herdr-app/mods/repo-spaces/mod.json", import.meta.url), "utf8"));
  assert.equal(mod.focusable, true);
});

test("only a linked worktree is one, and a repo row's key is owner/repo under src", () => {
  assert.equal(linkedWorktree({ gitDir: "/r/.git/worktrees/x", common: "/r/.git" }), true);
  assert.equal(linkedWorktree({ gitDir: "/r/.git", common: "/r/.git" }), false);
  assert.equal(linkedWorktree(null), false);
  assert.equal(srcRepo(`${atlas}/feat-x`, home), "demo/atlas");
  assert.equal(srcRepo(`${home}/.dotfiles`, home), null);
});

test("git worktree list gives each worktree's folder and branch, the primary first, and whether its folder is gone", () => {
  const out = ["worktree /r", "HEAD a1", "branch refs/heads/main", "", "worktree /r-x", "HEAD b2", "branch refs/heads/feat/x", "locked on a disk", "", "worktree /r-d", "HEAD c3", "detached", "locked", "",
    "worktree /r-p", "HEAD d4", "branch refs/heads/feat/p", "prunable gitdir file points to non-existent location", "", ""].join("\0");
  assert.deepEqual(worktreeList(out), [
    { path: "/r", branch: "main", detached: false, locked: null, prunable: false },
    { path: "/r-x", branch: "feat/x", detached: false, locked: "on a disk", prunable: false },
    { path: "/r-d", branch: null, detached: true, locked: "", prunable: false },
    { path: "/r-p", branch: "feat/p", detached: false, locked: null, prunable: true },
  ]);
});

const removal = (fields = {}) => ({
  at: 1, primary: "/r", branch: "feat/x", path: "/r-x", action: "remove", deleteBranch: false, remote: "origin",
  accept: { changes: false, unmerged: false }, seen: { head: "a1", status: "" }, ...fields,
});

test("a worktree request with a name that a command could read as an option, or without what the popup saw, is refused", () => {
  assert.equal(worktreeRequestError(removal()), null);
  assert.equal(worktreeRequestError(removal({ path: null, deleteBranch: true, seen: { head: "a1" } })), null);
  assert.equal(worktreeRequestError(removal({ action: "delete-remote", path: null, seen: { remoteHead: "a1" } })), "no GitHub repository seen");
  assert.equal(worktreeRequestError(removal({ action: "delete-remote", path: null, seen: { remoteHead: "a1", repo: "demo/atlas" } })), null);
  for (const [fields, why] of [
    [{ branch: "-D" }, "not a branch name"], [{ branch: "--yes" }, "not a branch name"], [{ branch: "a..b" }, "not a branch name"], [{ branch: "x y" }, "not a branch name"],
    [{ action: "prune" }, "unknown action"], [{ primary: "r" }, "no primary checkout"], [{ path: "../x" }, "not a folder"], [{ path: "/r/../x" }, "not a folder"],
    [{ path: null }, "nothing to remove"], [{ seen: { head: "a1" } }, "no status seen"], [{ seen: { status: "" } }, "no commit seen"],
    [{ action: "delete-remote", remote: "--all", seen: { remoteHead: "a1" } }, "not a remote name"], [{ action: "delete-remote" }, "no remote commit seen"],
  ]) assert.equal(worktreeRequestError(removal(fields)), why, JSON.stringify(fields));
  assert.equal(worktreeRequestError(null), "no request");
});

// A cleanup request of the popup: one merged worktree and one branch with none.
const cleanup = (branches = [{ branch: "feat/x", path: "/r-x", seen: { head: "a1", status: "" } }, { branch: "topic", path: null, seen: { head: "b2", status: null } }]) =>
  ({ at: 1, primary: "/r", action: "cleanup", branches });

test("a cleanup is one remove request per branch, each deleting its branch with no -f or -D, and checked as a remove is", () => {
  assert.deepEqual(cleanupRemovals(cleanup()), [
    { at: 1, primary: "/r", branch: "feat/x", path: "/r-x", action: "remove", deleteBranch: true, remote: null, accept: { changes: false, unmerged: false }, seen: { head: "a1", status: "" } },
    { at: 1, primary: "/r", branch: "topic", path: null, action: "remove", deleteBranch: true, remote: null, accept: { changes: false, unmerged: false }, seen: { head: "b2", status: null } },
  ]);
  const smuggled = cleanup([{ branch: "feat/x", path: "/r-x", seen: { head: "a1", status: " M f\n" }, accept: { changes: true, unmerged: true }, deleteBranch: false }]);
  const [only] = cleanupRemovals(smuggled);
  assert.deepEqual(removeArgs("/r", only, true), ["-C", "/r", "remove", "--delete-branch", "--foreground", "--format", "json", "--", "/r-x"], "a branch's own accept never reaches wt");
  assert.equal(worktreeRequestError(cleanup()), null);
  for (const [req, why] of [
    [{ ...cleanup(), primary: "r" }, "no primary checkout"],
    [cleanup([]), "no branches"], [{ ...cleanup(), branches: "feat/x" }, "no branches"],
    [cleanup([{ branch: "-D", path: null, seen: { head: "a1" } }]), "not a branch name"],
    [cleanup([{ branch: "feat/x", path: "../x", seen: { head: "a1", status: "" } }]), "not a folder"],
    [cleanup([{ branch: "feat/x", path: "/r-x", seen: { head: "a1" } }]), "no status seen"],
    [cleanup([{ branch: "feat/x", path: null }]), "no commit seen"],
    [cleanup([null]), "not a branch name"],
  ]) assert.equal(worktreeRequestError(req), why, JSON.stringify(req));
});

test("a cleanup's toast counts what it removed and names each branch it kept with why", () => {
  const done = (branch, path, outcome = "deleted") => ({ branch, path, outcome });
  const kept = (branch, path, reason) => ({ branch, path, reason });
  assert.deepEqual(cleanupToast([done("feat/a", "/r-a"), done("feat/b", "/r-b")]), { title: "Removed 2 worktrees", body: "Removed feat/a and feat/b", level: "success" });
  assert.deepEqual(cleanupToast([done("feat/a", "/r-a"), done("feat/b", "/r-b"), kept("feat/c", "/r-c", "an agent works there")]),
    { title: "Removed 2 worktrees, kept 1", body: "Removed feat/a and feat/b\nKept feat/c: an agent works there", level: "warning" });
  assert.deepEqual(cleanupToast([done("feat/a", "/r-a"), done("topic", null), done("old", null)]), { title: "Removed 1 worktree and 2 branches", body: "Removed feat/a, topic and old", level: "success" });
  assert.deepEqual(cleanupToast([done("feat/a", "/r-a", "retained_unmerged")]),
    { title: "Removed 1 worktree, kept 1", body: "Kept feat/a: its worktree is removed, Worktrunk says unmerged", level: "warning" });
  assert.deepEqual(cleanupToast([kept("feat/a", "/r-a", "a session is open there"), kept("topic", null, "it changed since the list showed")]),
    { title: "Removed nothing, kept 2", body: "Kept feat/a: a session is open there\nKept topic: it changed since the list showed", level: "warning" });
});

test("wt removes with -f only for changes the request accepts and -D only for an unmerged branch it accepts, never with --yes or --no-hooks", () => {
  const tail = ["--foreground", "--format", "json", "--"];
  assert.deepEqual(removeArgs("/r", removal(), false), ["-C", "/r", "remove", "--no-delete-branch", ...tail, "/r-x"]);
  assert.deepEqual(removeArgs("/r", removal(), true), ["-C", "/r", "remove", "--no-delete-branch", ...tail, "/r-x"], "changes without accept.changes take no -f");
  assert.deepEqual(removeArgs("/r", removal({ accept: { changes: true, unmerged: true } }), false), ["-C", "/r", "remove", "--no-delete-branch", ...tail, "/r-x"], "no -f without changes, no -D while the branch stays");
  assert.deepEqual(removeArgs("/r", removal({ deleteBranch: true, accept: { changes: true, unmerged: true } }), true), ["-C", "/r", "remove", "--delete-branch", "-f", "-D", ...tail, "/r-x"]);
  assert.deepEqual(removeArgs("/r", removal({ path: null, deleteBranch: true, accept: { changes: "yes", unmerged: 1 } }), true), ["-C", "/r", "remove", "--delete-branch", ...tail, "feat/x"], "only true accepts");
  assert.deepEqual(deleteRemoteArgs(true, "origin", "feat/x", "a1"), ["push", "--force-with-lease=refs/heads/feat/x:a1", "--", "origin", ":refs/heads/feat/x"]);
  assert.deepEqual(deleteRemoteArgs(false, "origin", "feat/x", "a1").slice(0, 2), ["-c", "core.sshCommand=ssh -o BatchMode=yes"]);
});

test("a request runs only while the engine's fresh read matches what the popup showed and accepts its changes", () => {
  assert.equal(seenChanged(removal(), { head: "a1", status: "" }), false);
  assert.equal(seenChanged(removal(), { head: "b2", status: "" }), true, "a moved head");
  assert.equal(seenChanged(removal(), { head: "", status: "" }), true, "a deleted branch");
  assert.equal(seenChanged(removal(), { head: "a1", status: " M f\n" }), true, "new changes");
  assert.equal(seenChanged(removal({ seen: { head: "a1", status: " M f\n" } }), { head: "a1", status: " M f\n" }), true, "changes that accept.changes does not name");
  assert.equal(seenChanged(removal({ seen: { head: "a1", status: " M f" }, accept: { changes: true } }), { head: "a1", status: " M f\n" }), false);
  assert.equal(seenChanged(removal({ seen: { head: "a1", status: " M f" }, accept: { changes: true } }), { head: "a1", status: " M f\n?? g\n" }), true, "more changes than accepted");
  const seen = { head: "a1", status: "", submodules: [{ name: "lib", ids: ["abc"] }] };
  const approved = removal({ seen, accept: { submodules: true } });
  assert.equal(seenChanged(removal(), seen), true, "a submodule commit on no remote that the popup did not show");
  assert.equal(seenChanged(removal({ seen }), seen), true, "one that accept.submodules does not name");
  assert.equal(seenChanged(approved, seen), false);
  assert.equal(seenChanged(approved, { ...seen, submodules: [{ name: "lib", ids: ["def"] }] }), true, "same submodule and count with another commit");
  assert.equal(seenChanged(approved, { ...seen, submodules: [...seen.submodules, { name: "web", ids: ["def"] }] }), true, "more than accepted");
  assert.equal(seenChanged(removal(), { head: "a1", status: "", submodules: [] }), false);
  assert.equal(worktreeRequestError(removal({ seen: { head: "a1", status: "", submodules: "lib" } })), "no submodules seen");
  for (const invalid of ["lib", { name: "lib" }, { name: "lib", ids: [] }, { name: "lib", ids: [1] }]) {
    assert.equal(worktreeRequestError(removal({ seen: { ...seen, submodules: [invalid] } })), "no submodules seen");
  }
  const remote = removal({ action: "delete-remote", seen: { remoteHead: "a1" } });
  assert.equal(seenChanged(remote, { remoteHead: "a1" }), false);
  assert.equal(seenChanged(remote, { remoteHead: "b2" }), true);
  assert.equal(seenChanged(remote, { remoteHead: "" }), true);
});

test("a remote branch goes only when merged or a merged or closed PR ends at its commit, and never while a PR is open", () => {
  const sameRepo = { number: 3, state: "CLOSED", headRefOid: "a1", isCrossRepository: false };
  for (const state of ["CLOSED", "MERGED"]) {
    assert.equal(remoteDeleteBlock([{ ...sameRepo, state, isCrossRepository: true }], false, "a1"), "it is not merged and has no closed PR at its commit", "a fork cannot authorize deletion");
    assert.equal(remoteDeleteBlock([{ number: 3, state, headRefOid: "a1" }], false, "a1"), "it is not merged and has no closed PR at its commit", "the head repository must be known");
    assert.equal(remoteDeleteBlock([{ ...sameRepo, state }], false, "a1"), null);
  }
  assert.deepEqual(prArgs("feat/x", "demo/atlas"), ["pr", "list", "--head", "feat/x", "--state", "all", "--json", "number,state,headRefOid,isCrossRepository", "--limit", "100", "--repo", "github.com/demo/atlas"]);
  assert.equal(remoteDeleteBlock([], true, "a1"), null);
  assert.equal(remoteDeleteBlock([{ ...sameRepo, state: "MERGED", headRefOid: "old" }], false, "a1"), "it is not merged and has no closed PR at its commit", "a reused branch name: the PR ended at an older commit");
  assert.equal(remoteDeleteBlock([{ ...sameRepo, headRefOid: undefined }], false, "a1"), "it is not merged and has no closed PR at its commit", "a PR without its head commit is not sure");
  assert.equal(remoteDeleteBlock([], false, "a1"), "it is not merged and has no closed PR at its commit");
  assert.equal(remoteDeleteBlock([sameRepo, { ...sameRepo, number: 4, state: "OPEN" }], true, "a1"), "PR #4 is open");
});

test("each removal names what it removed, and a branch that wt kept is a warning", () => {
  const out = (outcome) => JSON.stringify([{ kind: "worktree", branch: "feat/x", branch_outcome: outcome }]);
  assert.equal(removeOutcome(out("deleted")), "deleted");
  assert.equal(removeOutcome("not json"), null);
  assert.deepEqual(removedToast(removal(), "not_attempted"), { title: "Removed r-x · branch kept", level: "success" });
  assert.deepEqual(removedToast(removal({ deleteBranch: true }), "deleted"), { title: "Removed feat/x and its branch", level: "success" });
  assert.deepEqual(removedToast(removal({ deleteBranch: true }), "retained_unmerged"), { title: "Removed r-x · branch kept", body: "Worktrunk kept feat/x: unmerged.", level: "warning" });
  assert.deepEqual(removedToast(removal({ path: null, deleteBranch: true }), "deleted"), { title: "Deleted branch feat/x", level: "success" });
  assert.equal(removedToast(removal({ path: null, deleteBranch: true }), "retained_unmerged").level, "warning");
  assert.equal(worktreeLabel(removal({ action: "delete-remote" })), "origin/feat/x");
  assert.equal(wtError({ stderr: "▲ x\n✗ Cannot remove worktree: feat/z has uncommitted changes\n  ?? u\n", stdout: "" }), "Cannot remove worktree: feat/z has uncommitted changes");
  assert.equal(needsApproval({ stderr: "✗ Cannot prompt for approval in non-interactive environment" }), true);
});

test("a remove closes the spaces whose terminals are all in the worktree, and none when one also has a terminal elsewhere", () => {
  const sp = [
    { id: "s1", name: "Fix", machine: null, tabs: [{ id: "s1-t" }] },
    { id: "s2", name: "Other", machine: null, tabs: [{ id: "s2-t" }] },
    { id: "s3", name: "Far", machine: "box", tabs: [{ id: "s3-t" }] },
  ];
  const ps = [
    { tab: "s1-t", terminal: "t1", cwd: "/r-x" }, { tab: "s1-t", terminal: "t2", cwd: "/r-x/web" }, { tab: "s1-t", terminal: null, cwd: null },
    { tab: "s2-t", terminal: "t3", cwd: "/r-xy" }, { tab: "s3-t", terminal: "t4", cwd: "/r-x" },
  ];
  assert.deepEqual(spacesIn(sp, ps, "/r-x"), { close: [{ id: "s1", terminals: ["t1", "t2"] }], blocker: null });
  assert.deepEqual(spacesIn(sp, [...ps, { tab: "s1-t", terminal: "t5", cwd: "/r" }], "/r-x"), { close: [], blocker: { space: "Fix", cwd: "/r" } });
});

test("a checkout with changes to tracked files shows the pencil after its counts, and says so", () => {
  const git = { branch: "main", upstream: "origin/main", gone: false, behind: 3, ahead: 1, dirty: true };
  assert.deepEqual(checkoutParts(git, false), ["counts", "changes"]);
  assert.deepEqual(checkoutParts(git, true), ["alert", "counts", "changes"]);
  assert.deepEqual(checkoutParts({ ...git, dirty: false }, false), ["counts"]);
  assert.deepEqual(checkoutParts({ ...git, ahead: 0, behind: 0, dirty: null }, false), [], "no pencil while the read failed");
  assert.deepEqual(rowLanes("checkout", { inline: true, parts: ["herd", ...checkoutParts(git, false)] }).status, ["counts", "changes", "herd"]);
  assert.equal(placeLabel("main", "main", git), "main, 1 to push, 3 to pull, uncommitted changes");
});

test("a row's kind follows its machine, folder and git", () => {
  assert.equal(placeKind({ machine: "studio", path: "/w" }, null), "remote");
  assert.equal(placeKind({ machine: "studio", path: null }, null), "space");
  assert.equal(placeKind({ machine: "", path: null }, null), "space");
  assert.equal(placeKind({ machine: "", path: "/w" }, { branch: "main" }), "checkout");
  assert.equal(placeKind({ machine: "", path: "/w" }, null), "folder");
  assert.equal(placeKind({ machine: "", path: "/w" }, undefined), "folder");
});

test("a place row's menu loads Stash and Pop facts unless its folder is outside git", () => {
  const x = { path: "/w" };
  assert.equal(factsPath(x, null), null, "a folder outside git loads none");
  assert.equal(factsPath(x, undefined), "/w", "a checkout not read yet loads them, for when its read lands");
  assert.equal(factsPath(x, { branch: "main" }), "/w");
});

test("a focused session, sub-agent or saved session shows its \"…\" as a hovered one does, and focus shows no inline actions", () => {
  const show = (kind, opts) => {
    const { actions, more } = rowLanes(kind, opts);
    return { actions, more };
  };
  for (const kind of ["session", "kid", "saved"]) {
    assert.deepEqual(show(kind, { inline: true, focused: true }), { actions: [], more: true }, kind);
  }
  assert.deepEqual(show("checkout", { inline: true, focused: true }), { actions: [], more: true });
  assert.deepEqual(show("space", { inline: true, focused: true }), { actions: [], more: false });
});

test("the popup gets each session in a local folder and each working or blocked agent there", () => {
  const { items } = sidebar([
    agent("Lead", main, { status: "working" }),
    agent("Idle", `${atlas}/feat-x`, { branch: "feat/x", status: "idle" }),
    agent("Far", main, { machine: "box", status: "working" }),
    space("e", [], { name: "empty" }),
  ], [{ address: "K", parent: "Lead-t0", state: "live", name: "worker", status: "error" }]);
  assert.deepEqual(startContext(items), {
    sessions: [
      { path: main, title: "Lead", status: "working", pane: "Lead-p0", space: "Lead" },
      { path: `${atlas}/feat-x`, title: "Idle", status: "idle", pane: "Idle-p0", space: "Idle" },
    ],
    busy: [{ path: main, cwd: main, status: "working", title: "Lead" }, { path: main, cwd: null, status: "blocked", title: "worker" }],
  });
  assert.deepEqual(startContext([]), { sessions: [], busy: [] });
});

test("Copy session ID copies the ID, not a transcript path", () => {
  const [claude, codex] = savedSessions("r\t/h/.claude/projects/x/0b9c-41.jsonl\tclaude\tdefault\t1m\t/w\tFix\nx\t0194\tcodex\tcodex\t2m\t/w\tReview");
  assert.equal(sessionId(claude), "0b9c-41");
  assert.equal(sessionId(codex), "0194");
});

// A Claude session in its own space, in `terminal`.
const claudeIn = (id, cwd, terminal, props = {}) =>
  space(id, [[{ cwd, branch: "main", title: id, agent: true, terminal, program: { agent: true, key: "claude", name: "Claude Code" } }]], props);
const feat = `${atlas}/feat-x`;
const DAY = 24 * 60 * 60_000;
// A recently closed record of the session `id`, closed at `at`.
const closedRec = (id, at, { repo = "demo/atlas", path = main } = {}) => ({
  id, kind: "r", target: `${home}/.claude/projects/x/${id}.jsonl`, tool: "claude", profile: "default",
  title: id, folder: path, path, repo, checkout: path.split("/").pop(), at,
});

// A Codex session in its own space, in `terminal`.
const codexIn = (id, cwd, terminal, props = {}) =>
  space(id, [[{ cwd, branch: "main", title: id, agent: true, terminal, program: { agent: true, key: "codex", name: "Codex" } }]], props);

test("a session closes when its terminal runs its agent in no space, not when it moves to another space", () => {
  const agy = space("Plan", [[{ cwd: main, title: "Plan", agent: true, terminal: "t3", program: { agent: true, key: "antigravity", name: "Antigravity" } }]]);
  const first = liveSessions(run([claudeIn("Fix", feat, "t1"), codexIn("Audit", feat, "t2"), agy, agent("Other", main)]), new Map([["t2", 500]]));
  assert.deepEqual([...first.values()], [
    { terminal: "t1", tool: "claude", title: "Fix", cwd: feat, path: feat, repo: "demo/atlas", checkout: "feat-x", activeAt: null },
    { terminal: "t2", tool: "codex", title: "Audit", cwd: feat, path: feat, repo: "demo/atlas", checkout: "feat-x", activeAt: 500 },
    { terminal: "t3", tool: "agy", title: "Plan", cwd: main, path: main, repo: "demo/atlas", checkout: "main", activeAt: null },
  ], "only local Claude, Codex and agy sessions are followed, each with when its state last changed");
  assert.equal(liveSessions(run([claudeIn("Far", "/w", "t9", { machine: "studio" })])).size, 0, "a remote one is not followed");
  let { tracked, gone } = trackSessions(null, first);
  assert.deepEqual(gone, [], "the first render, as after a mod reload, closes none");
  Object.assign(tracked.get("t1"), { id: "s1", home: `${home}/.claude`, folder: feat, tried: true });
  ({ tracked, gone } = trackSessions(tracked, liveSessions(run([claudeIn("Elsewhere", feat, "t1")]))));
  assert.deepEqual(gone.map((s) => s.terminal), ["t2", "t3"], "a session that moved to another space keeps its terminal");
  assert.deepEqual([tracked.get("t1").id, tracked.get("t1").folder, tracked.get("t1").tried], ["s1", feat, true], "and its session ID and folder");
  const replacement = trackSessions(tracked, liveSessions(run([codexIn("Audit", feat, "t1")]))).tracked.get("t1");
  assert.deepEqual([replacement.id, replacement.folder, replacement.tried], [null, null, false], "a different tool in that shell starts with no ID");
  assert.deepEqual(trackSessions(tracked, liveSessions(run([space("Fix", [[{ cwd: feat, terminal: "t1" }]])]))).gone.map((s) => [s.terminal, s.id]), [["t1", "s1"]], "its agent exited, its shell stays");
  assert.deepEqual(trackSessions(tracked, liveSessions(run([]))).gone.map((s) => s.id), ["s1"], "its space closed");
});

test("a Claude's session ID is read again after each change of its state, as after a /clear", () => {
  const live = (at) => liveSessions(run([claudeIn("Fix", feat, "t1"), codexIn("Audit", feat, "t2")]), new Map([["t1", at], ["t2", at]]));
  let { tracked } = trackSessions(null, live(100));
  for (const s of tracked.values()) Object.assign(s, { id: s.tool === "claude" ? "s1" : "c1", tried: true, idAt: 150 });
  ({ tracked } = trackSessions(tracked, live(100)));
  assert.deepEqual([...tracked.values()].map((s) => [s.id, s.tried, s.idAt]), [["s1", true, 150], ["c1", true, 150]], "no change, no read");
  ({ tracked } = trackSessions(tracked, live(200)));
  assert.deepEqual([...tracked.values()].map((s) => [s.id, s.tried, s.idAt, s.activeAt]), [["s1", false, 150, 200], ["c1", true, 150, 200]], "a Claude's changed state reads its ID again; a Codex's is in its arguments");
});

test("the session lookup names a Claude's session ID, and a resumed Codex's or agy's ID from its arguments", () => {
  const ids = sessionIds([
    `t1\targv\tclaude\t--resume\told`, `t1\tclaude\t${home}/.claude-reserve\ts1\t${feat}`, `t2\tclaude\t${home}/.claude\t\t${feat}`, "t3\tclaude\tnot-a-home\ts3\t/w",
    "t4\targv\tcodex\t--no-daemon\tresume\tc1", "t5\targv\t/opt/bin/agy\t--conversation\ta1", "t6\targv\tcodex\t--no-daemon", "t7\targv\tcodex\tresume\t--last", "short", "",
  ].join("\n"));
  assert.deepEqual([...ids], [
    ["t1", { id: "s1", home: `${home}/.claude-reserve`, folder: feat }],
    ["t4", { id: "c1", home: null, folder: null }],
    ["t5", { id: "a1", home: null, folder: null }],
  ]);
});

const closedRow = (listing, ...args) => matchClosed(savedSessions(listing, Infinity), ...args);

test("a closed Claude session is kept as the saved session workbench lists in its own Claude home", () => {
  const older = Array.from({ length: 11 }, (_, i) => `r\t${home}/.claude/projects/x/o${i}.jsonl\tclaude\tdefault\t1h\t${feat}\tOld ${i}`);
  const others = [`x\ts1\tcodex\tcodex\t1m\t${feat}\tA Codex thread`, `r\t${home}/.claude/projects/x/s1.jsonl\tclaude\tdefault\t1m\t${feat}\tIn another home`];
  const own = `r\t${home}/.claude-reserve/projects/x/s1.jsonl\tclaude\treserve\t1m\t${feat}\t`;
  const snap = { id: "s1", tool: "claude", home: `${home}/.claude-reserve`, folder: feat, title: "Fix login", path: feat, repo: "demo/atlas", checkout: "feat-x" };
  assert.equal(closedRow([...older, ...others].join("\n"), snap), null, "not while workbench does not list it, as while it runs");
  assert.equal(closedRow(`r\t${home}/.claude/projects/x/n.jsonl\tclaude\tdefault\t0m\t${feat}\tNew`, { ...snap, id: null }), null, "a Claude without its ID is never guessed");
  assert.equal(closedRow([...older, ...others, own.replace("\t1m\t", "\t10m\t")].join("\n"), snap)?.target, `${home}/.claude-reserve/projects/x/s1.jsonl`, "one idle for 10 minutes before it closed");
  assert.equal(closedRow([...older, ...others, own].join("\n"), { ...snap, idAt: 900, activeAt: 1000 }), null, "not with an ID read before its last state change, as the old ID right after a /clear");
  assert.equal(closedRow([...older, ...others, own].join("\n"), { ...snap, idAt: 1000, activeAt: 1000 })?.target, `${home}/.claude-reserve/projects/x/s1.jsonl`, "an ID read after it is trusted");
  const row = closedRow([...older, ...others, own].join("\n"), snap);
  assert.equal(row?.target, `${home}/.claude-reserve/projects/x/s1.jsonl`, "found past the ten that Saved sessions shows");
  const record = closedRecord(row, snap, 1000);
  assert.deepEqual(record, {
    id: "s1", kind: "r", target: `${home}/.claude-reserve/projects/x/s1.jsonl`, tool: "claude", profile: "reserve",
    title: "Fix login", folder: feat, path: feat, repo: "demo/atlas", checkout: "feat-x", at: 1000,
  }, "an untitled saved session keeps its live title");
  assert.deepEqual(resumeArgs(record), ["workbench", "--here", "--session", `${home}/.claude-reserve/projects/x/s1.jsonl`]);
});

test("a closed Codex or agy session is the one of its tool listed as active when it last changed state, never a guess", () => {
  const now = 100 * 60_000;
  // Active `m` minutes and 20 s before `now`, as workbench gives it: "<m>m".
  const minutesAgo = (m) => now - m * 60_000 - 20_000;
  const row = (id, age, { tool = "codex", profile = "codex-reserve", title = id } = {}) => [tool === "agy" ? "a" : "x", id, tool, profile, age, feat, title].join("\t");
  const snap = { id: null, tool: "codex", cwd: feat, folder: null, title: "Audit", path: feat, repo: "demo/atlas", checkout: "feat-x", activeAt: minutesAgo(1) };
  const listing = [row("c1", "1m"), row("c2", "5m"), row("c0", "12m"), row("c9", "2h"), row("r1", "0m", { tool: "claude", profile: "default" })].join("\n");
  const match = closedRow(listing, snap, new Set(), [], now);
  assert.equal(match?.target, "c1", "the Codex thread listed as active when the closed session last changed state");
  const record = closedRecord(match, snap, 1000);
  assert.deepEqual([record.id, record.kind, record.profile, record.folder, record.title], ["c1", "x", "codex-reserve", feat, "c1"]);
  assert.deepEqual(resumeArgs(record), ["workbench", "--here", "--session", "c1", "--codex-reserve"]);
  assert.equal(closedRow(listing, { ...snap, activeAt: minutesAgo(12) }, new Set(), [], now)?.target, "c0", "one idle for 12 minutes before it closed");
  assert.equal(closedRow(listing, { ...snap, activeAt: minutesAgo(5) }, new Set(["codex:codex-reserve:c2"]), [], now), null, "a recorded or live one is not it");
  assert.equal(closedRow(listing, { ...snap, activeAt: minutesAgo(5) }, new Set(["codex:codex:c2"]), [], now)?.target, "c2", "another profile's record does not hide it");
  assert.equal(closedRow(listing, { ...snap, activeAt: minutesAgo(3) }, new Set(), [], now), null, "another session's activity, not its own, is not it");
  assert.equal(closedRow(listing, { ...snap, activeAt: now - 2 * 60 * 60_000 }, new Set(), [], now), null, "an age in hours is too coarse to tell");
  assert.equal(closedRow(listing, { ...snap, activeAt: null }, new Set(), [], now), null, "one whose last state change the sidebar never saw");
  assert.equal(closedRow("", snap, new Set(), [], now), null, "none listed");
  assert.equal(closedRow([row("c1", "1m"), row("c3", "2m")].join("\n"), snap, new Set(), [], now), null, "two that fit are not told apart");
  const others = (live, at = minutesAgo(1)) => closedRow(listing, { ...snap, activeAt: at }, new Set(live.filter((s) => s.id).map((s) => `codex:codex-reserve:${s.id}`)), live, now);
  assert.equal(others([{ terminal: "t6", tool: "codex", cwd: feat, id: null }]), null, "another Codex running there with no known ID could be the one listed");
  assert.equal(others([{ terminal: "t8", tool: "codex", cwd: `${feat}/web`, id: null }]), null, "a sub-agent's child terminal below the folder counts too");
  assert.equal(others([{ terminal: "t9", tool: "codex", cwd: null, id: null }]), null, "one whose folder is unknown could be there");
  assert.equal(others([{ terminal: "t6", tool: "codex", cwd: feat, id: "c2" }], minutesAgo(5)), null, "a resumed one running there is known, so it is not it");
  assert.equal(others([{ terminal: "t6", tool: "codex", cwd: main, id: null }, { terminal: "t7", tool: "agy", cwd: feat, id: null }])?.target, "c1", "others elsewhere or of another tool do not count");
  assert.equal(closedRow([row("c5", "1h"), row("c6", "0m")].join("\n"), { ...snap, id: "c5", profile: "codex-reserve" }, new Set(), [], now)?.target, "c5", "a resumed one is found by its ID and profile");
  const shared = [row("c1", "1m"), row("c1", "2h", { profile: "codex" })].join("\n");
  assert.equal(closedRow(shared, { ...snap, id: "c1" }), null, "age cannot select the owner of a resumed ID");
  assert.equal(closedRow(shared, snap, new Set(), [], now), null, "age cannot select an account for a fresh terminal either");
  assert.equal(closedRow(shared, { ...snap, id: "c1", profile: "codex" })?.profile, "codex");
  assert.equal(closedRow(row("c1", "1m"), { ...snap, id: "c1", profile: "codex" }), null, "never fall back to another account");
  const agy = closedRow([row("a1", "0m", { tool: "agy", profile: "agy" }), row("c1", "0m")].join("\n"), { ...snap, tool: "agy", activeAt: minutesAgo(0) }, new Set(), [], now);
  assert.deepEqual([agy?.target, agy?.kind], ["a1", "a"]);
});

test("every live terminal here running Claude, Codex or agy counts as one running there, a sub-agent's child terminal too", () => {
  const ts = [
    { address: "t1", state: "live", parent: null, machine: null, cwd: feat, program: { key: "codex" } },
    { address: "t2", state: "live", parent: "t1", machine: null, cwd: `${feat}/web`, program: { key: "codex" } },
    { address: "t3", state: "live", parent: null, machine: null, cwd: feat, program: { key: "shell" } },
    { address: "t4", state: "exited", parent: null, machine: null, cwd: feat, program: { key: "codex" } },
    { address: "studio/t5", state: "live", parent: null, machine: "studio", cwd: feat, program: { key: "codex" } },
    { address: "t6", state: "live", parent: null, machine: null, cwd: main, program: { key: "antigravity" } },
  ];
  assert.deepEqual(toolTerminals(ts, new Map([["t1", { id: "c1" }]])), [
    { terminal: "t1", tool: "codex", cwd: feat, id: "c1" },
    { terminal: "t2", tool: "codex", cwd: `${feat}/web`, id: null, child: true },
    { terminal: "t6", tool: "agy", cwd: main, id: null },
  ]);
});

test("the session lookup script reads hc's foreground process and a Claude's config home", () => {
  const dir = mkdtempSync(join(tmpdir(), "closed-"));
  try {
    mkdirSync(join(dir, "bin"));
    mkdirSync(join(dir, ".claude-reserve/sessions"), { recursive: true });
    mkdirSync(join(dir, ".claude/sessions"), { recursive: true });
    const fg = { t1: { pid: 4242, argv: ["claude"] }, t2: { pid: 4343, argv: ["claude"] }, t4: { pid: 4444, argv: ["codex", "--no-daemon", "resume", "c1"] } };
    writeFileSync(join(dir, "bin/hc"), `#!/bin/sh\ncase "$2" in\n${Object.entries(fg).map(([t, f]) => `${t}) echo '${JSON.stringify({ foreground: f })}' ;;`).join("\n")}\n*) exit 1 ;;\nesac\n`, { mode: 0o755 });
    writeFileSync(join(dir, ".claude-reserve/sessions/4242.json"), JSON.stringify({ pid: 4242, sessionId: "s1", cwd: feat }));
    const out = execFileSync("zsh", ["-c", SESSION_IDS, "zsh", "t1", "", "t2", "", "t3", "", "t4", ""], { env: { ...process.env, HOME: dir, PATH: `${join(dir, "bin")}:${process.env.PATH}` }, encoding: "utf8" });
    assert.deepEqual([...sessionIds(out)], [
      ["t1", { id: "s1", home: join(dir, ".claude-reserve"), folder: feat }],
      ["t4", { id: "c1", home: null, folder: null }],
    ], "t2 runs no Claude session and t3 is not live");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("recently closed keeps one record per session, 30 per repo, for 7 days, until it is live again", () => {
  const now = 100 * DAY;
  let list = addClosed([], closedRec("a", now - 3000), now);
  list = addClosed(list, closedRec("b", now - 2000), now);
  list = addClosed(list, closedRec("a", now - 1000), now);
  assert.deepEqual(list.map((r) => [r.id, r.at]), [["a", now - 1000], ["b", now - 2000]], "newest first, one per session ID");
  let many = [];
  for (let i = 0; i < 31; i++) many = addClosed(many, closedRec(`s${i}`, now - 40_000 + i * 1000), now);
  many = addClosed(many, closedRec("other", now - 50_000, { repo: "demo/setup", path: setup }), now);
  many = addClosed(many, closedRec("loose", now - 60_000, { repo: null, path: "/w" }), now);
  assert.equal(many.filter((r) => r.repo === "demo/atlas").length, 30);
  assert.equal(many.some((r) => r.id === "s0"), false, "the repo's oldest goes");
  assert.deepEqual(many.filter((r) => r.repo !== "demo/atlas").map((r) => r.id), ["other", "loose"], "other repos and folders keep theirs");
  assert.deepEqual(keptClosed([closedRec("old", now - 7 * DAY), closedRec("new", now - 7 * DAY + 1), { id: "broken" }, null], now).map((r) => r.id), ["new"]);
  assert.deepEqual(keptClosed({ not: "a list" }, now), []);
  assert.deepEqual(addClosed([closedRec("old", now - 8 * DAY)], closedRec("c", now), now).map((r) => r.id), ["c"], "an expired one goes on the next write");
  assert.deepEqual(dropLive(list, new Set(["claude:default:a"])).map((r) => r.id), ["b"]);
});

test("a checkout's and a repo's menu show their recently closed sessions after the starts, a removed folder's off", () => {
  const now = 100 * DAY, h = 60 * 60_000;
  const list = keptClosed([
    ...Array.from({ length: 6 }, (_, i) => ({ ...closedRec(`f${i}`, now - (i + 2) * h, { path: feat }), title: `Feat ${i}` })),
    { ...closedRec("m", now - 90 * 60_000), title: "Fix login" },
  ], now);
  assert.deepEqual(closedIn(list, { path: feat }).map((r) => r.id), ["f0", "f1", "f2", "f3", "f4"], "the 5 newest of the folder");
  assert.deepEqual(closedIn(list, { repo: "demo/atlas" }).map((r) => r.id), ["m", "f0", "f1", "f2", "f3"], "the 5 newest of the repo");
  assert.deepEqual(closedIn(list, { repo: "demo/setup" }), []);
  const checkout = menuRows(withClosed(checkoutItems(null, null, false), closedItems(closedIn(list, { path: main }), { now })));
  assert.deepEqual(checkout.map((row) => row && (row.header ?? [row.key, row.said, row.action.hint, row.stop])), [
    ["new", "New session…", "", 0], ["terminal", "Terminal here", "", 1], ["saved", "Saved sessions", "", 2], null,
    CLOSED_HEADER, ["closed:claude:default:m", "Fix login", "1h", 3], null,
    ["copy-path", "Copy path", "", 4], ["copy-name", "Copy name", "", 5],
  ]);
  assert.equal(checkout[5].icon, "mods/repo-spaces/icons/history.svg");
  const repo = withClosed(withActions(repoMenu({ pinned: false })), closedItems(closedIn(list, { repo: "demo/atlas" }).slice(0, 2), { now, repo: true, missing: new Set([feat]) }));
  assert.deepEqual(repo.slice(0, 8).map((item) => (typeof item === "string" ? item : item?.[1] ?? "|")), ["New session in a checkout…", "New worktree…", "Clean up merged…", "|", "Recently closed", "Fix login", "Feat 0", "|"]);
  const [fix, removed] = menuRows(repo).filter((row) => row?.key?.startsWith("closed:"));
  assert.deepEqual([fix.action.enabled, fix.action.hint], [true, "main · 1h"], "a repo's names the checkout");
  assert.deepEqual([removed.action.enabled, removed.action.hint, removed.said], [false, "folder removed", "Feat 0, folder removed"]);
  const plain = checkoutItems(null, null, false);
  assert.equal(withClosed(plain, []), plain, "no group without closed sessions");
});

test("each tab follows its own checkout and a focused shell leaves its tab's agent selected", () => {
  const items = run([space("sp", [
    [{ cwd: main, agent: true, title: "Review" }],
    [{ cwd: `${atlas}/feat-x`, branch: "feat/x", agent: true, title: "Fix" }, { cwd: main, focused: true }],
  ], { active: true, activeTab: 1 })]);
  assert.deepEqual(titles(items), [["atlas", "main", ["Review"]], ["atlas", "feat-x", ["Fix"]]]);
  const [first, second] = items[0].group.places;
  assert.equal(second.branch, "feat/x");
  assert.equal(second.key, "repo:demo/atlas/feat-x", "the saved list reopens under its stored checkout key");
  assert.deepEqual([first.selected, second.selected], [false, true]);
});

test("sessions share checkouts in first-seen order and space.move uses one-based positions", () => {
  const { items, order } = sidebar([
    agent("A", main),
    agent("B", setup),
    agent("C", `${atlas}/feat-x/sub`, { branch: "feat/x" }),
    agent("D", `${main}/web`),
  ]);
  assert.deepEqual(titles(items), [
    ["atlas", "main", ["A", "D"]],
    ["atlas", "feat-x", ["C"]],
    ["setup", "main", ["B"]],
  ]);
  assert.deepEqual(order, ["A", "D", "C", "B"]);
  assert.deepEqual(moves(["A", "B", "C", "D"], order), [{ id: "D", index: 2 }, { id: "C", index: 3 }]);
});

test("dragging siblings keeps children together and restores the order after space.move", () => {
  const split = space("AB", [[{ cwd: main, title: "A", status: "blocked" }], [{ cwd: "/tmp", title: "B", agent: true }]]);
  const feature = agent("C", `${atlas}/feat`), lead = agent("D", main, { status: "blocked" });
  const remote = agent("Remote", main, { machine: "box" });
  const list = [feature, split, lead, remote];
  const ts = [{ address: "kid", parent: "D-t0", state: "live", name: "Child" }];
  const drag = (from, to, saved) => reorder(sidebar(list, ts, saved).siblings, from, to);
  assert.equal(drag("repo-demo/atlas", "place-id:Remote"), null);
  assert.equal(drag("session-D-p0", "session-C-p0"), null);
  let order = drag("repo-demo/atlas", "place-dir:/tmp:");
  order = drag("place-repo:demo/atlas/main", "place-repo:demo/atlas/feat", order);
  order = drag("session-D-p0", "session-AB-p0", order);
  const view = sidebar(list, ts, order);
  assert.deepEqual(view.rows.map((row) => row.title), ["B", "D", "Child", "A", "C", "Remote"]);
  assert.equal(nextWaiting(view).row.title, "D");
  assert.deepEqual(view.order, ["AB", "D", "C", "Remote"]);
  assert.deepEqual(sidebar([split, lead, feature, remote], ts, order).order, view.order);
});

test("a local drop preserves the pane order of an unavailable machine", () => {
  const box = space("box/remote", [[{ agent: true, title: "A" }, { agent: true, title: "B" }]], { machine: "box" });
  const local = [agent("one", main), agent("two", setup)];
  const all = [...local, box];
  const saved = reorder(sidebar(all).siblings, "session-box/remote-p1", "session-box/remote-p0");
  const order = reorder(sidebar(local).siblings, "repo-demo/setup", "repo-demo/atlas", saved);
  assert.deepEqual(sidebar(all, [], order).rows.map((r) => r.title), ["two", "one", "B", "A"]);
});

test("a split shows agent titles and the focused agent takes precedence", () => {
  const { rows, shown } = sidebar([space("a", [[
    { cwd: main },
    { cwd: main, title: "✳ Fix login redirect", status: "working" },
    { cwd: main, agent: true, title: "~/.local/src", focused: true },
  ]], { active: true })]);
  assert.deepEqual(rows.map((e) => e.title), ["Fix login redirect", "Claude Code"]);
  assert.equal(shown.pane, "a-p2");
});

test("spaces without agents remain reachable through their first terminal or the space itself", () => {
  const items = run([
    space("a", [[{ cwd: main }, { cwd: "/tmp" }]]),
    space("n", [], { folder: `${atlas}/feat-x`, name: "atlas" }),
    space("e", [], { name: "empty" }),
  ]);
  assert.deepEqual(titles(items), [["atlas", "main", ["zsh"]], ["atlas", "feat-x", ["atlas"]], [null, "empty", ["empty"]]]);
  const [shell, bare] = items[0].group.places.map((x) => x.entries[0]);
  assert.deepEqual([shell.pane, bare.pane, bare.space], ["a-p0", null, "n"]);
  assert.equal(items[1].place.path, null, "no folder, so no + on it");
});

test("live workers appear depth first and a blocked worker takes priority in a folded checkout", () => {
  const { items } = sidebar([agent("Lead", main, { status: "working" })], [
    { address: "w1", parent: "Lead-t0", state: "live", name: "auth-tests", status: "working" },
    { address: "w2", parent: "Lead-t0", state: "live", template: "codex-worker", status: "error" },
    { address: "w3", parent: "w1", state: "live", program: { name: "Grok" }, status: "done" },
    { address: "w4", parent: "Lead-t0", state: "live", name: "review", status: "working" },
    { address: "w5", parent: "Lead-t0", state: "finished", name: "gone" },
  ]);
  const [place] = items[0].group.places;
  const { kids } = place.entries[0];
  assert.deepEqual(kids.map((k) => [k.depth, k.title, k.status]), [
    [0, "auth-tests", "working"],
    [1, "Grok", "idle"],
    [0, "codex-worker", "blocked"],
    [0, "review", "working"],
  ]);
  assert.deepEqual(counts(kids), [["blocked", 1], ["working", 2], ["idle", 1]]);
  assert.equal(place.status, "blocked");
});

test("each worker gets the shipped agents mod's tree lines and a finished sibling draws none", () => {
  const { rows } = sidebar([agent("Lead", main)], [
    { address: "w1", parent: "Lead-t0", state: "live" },
    { address: "w2", parent: "w1", state: "live" },
    { address: "w3", parent: "Lead-t0", state: "live" },
    { address: "w4", parent: "w3", state: "live" },
    { address: "w5", parent: "w4", state: "live" },
    { address: "w6", parent: "w3", state: "live" },
    { address: "w7", parent: "Lead-t0", state: "finished" },
  ]);
  assert.deepEqual(rows[0].kids.map((k) => [k.terminal, k.lines]), [
    ["w1", ["├"]],
    ["w2", ["│", "└"]],
    ["w3", ["└"]],
    ["w4", ["", "├"]],
    ["w5", ["", "│", "└"]],
    ["w6", ["", "└"]],
  ]);
});

test("a collapsed herd opens only for its selected or peeked worker until its chip shuts it", () => {
  const view = (shownWorker) => sidebar([space("L", [
    [{ cwd: main, agent: true, title: "Lead", status: "working" }],
    [{ cwd: main, terminal: "paned", focused: true }],
  ], { active: true, activeTab: shownWorker ? 1 : 0 })], [
    { address: "paned", parent: "L-t0", state: "live", status: "working" },
    { address: "peek", parent: "L-t0", state: "live", status: "error" },
  ]);
  const lead = view(false);
  const [session] = lead.rows;
  const shut = new Set([session.id]);
  assert.equal(herdOpen(session, new Set(), null, null), true, "open by default");
  assert.equal(herdOpen(session, shut, revealTarget(lead.shown, null, lead.rows), null), false, "a blocked worker does not open it");
  const jump = nextWaiting(lead).jump;
  assert.equal(revealTarget(lead.shown, jump, lead.rows), "peek");
  assert.equal(herdOpen(session, shut, "peek", null), true, "the peeked worker opens it");
  assert.equal(herdOpen(session, shut, "peek", "peek"), false, "its chip shut it on this target");
  const worker = view(true);
  assert.equal(revealTarget(worker.shown, jump, worker.rows), "paned", "the selected worker wins, and a stale jump is ignored");
  assert.equal(revealTarget(lead.shown, { ...jump, shown: "L-t9" }, lead.rows), null);
  assert.equal(herdOpen(worker.rows[0], shut, "paned", "peek"), true);
  assert.equal(herdOpen(session, shut, "elsewhere", null), false);
});

test("a chip click keeps a herd shut only for its reveal: a later jump to the same worker shows it again", () => {
  const view = sidebar([agent("L", main, { status: "working", active: true })], [
    { address: "peek", parent: "L-t0", state: "live", status: "error" },
  ]);
  const [session] = view.rows;
  const shut = new Set([session.id]);
  const jump = nextWaiting(view).jump;
  const target = revealTarget(view.shown, jump, view.rows);
  assert.equal(target, "peek");
  let keepShut = target; // the chip click during this reveal
  keepShut = keepShutAfter(keepShut, target);
  assert.equal(herdOpen(session, shut, target, keepShut), false, "the same reveal stays shut");
  keepShut = keepShutAfter(keepShut, null); // the user shows another session
  const again = nextWaiting(view).jump;
  keepShut = keepShutAfter(keepShut, revealTarget(view.shown, again, view.rows));
  assert.equal(herdOpen(session, shut, "peek", keepShut), true, "a later jump to the worker shows it");
});

test("a chip click stores the collapsed sessions and prunes gone ones only while every layout is ready", () => {
  const { rows } = sidebar([agent("A", main), agent("B", setup)]);
  const [a, b] = rows.map((r) => r.id);
  assert.deepEqual(toggleHerds([a, "session-gone"], b, true, rows, true), [a, b]);
  assert.deepEqual(toggleHerds([a, "session-gone"], b, true, rows, false), [a, "session-gone", b]);
  assert.deepEqual(toggleHerds([a, b], a, false, rows, true), [b]);
  const many = Array.from({ length: 100 }, (_, i) => `session-${i}`);
  const kept = toggleHerds(many, a, true, rows, false);
  assert.deepEqual([kept.length, kept[0], kept[99]], [100, "session-1", a]);
});

test("a Workbench child shows its task name and puts its settings in its detail; other children keep their names", () => {
  const { items } = sidebar([agent("Lead", main, { status: "working" })], [
    { address: "wb-1a2b", parent: "Lead-t0", state: "live", name: "w-1a2b", status: "working", labels: {
      herd: "/tmp/run", name: "fix-login", role: "worker", tool: "codex", model: "gpt-5", effort: "high", depth: "1", attempt: "2",
    } },
    { address: "wb-short", parent: "Lead-t0", state: "live", status: "working", labels: { herd: "/tmp/run", name: "docs", role: "reviewer" } },
    { address: "plain", parent: "Lead-t0", state: "live", name: "plain-name", status: "working", labels: { name: "not-workbench", tool: "grok" } },
  ]);
  const [full, short, plain] = items[0].group.places[0].entries[0].kids;
  assert.equal(full.title, "fix-login");
  assert.match(full.detail, /^fix-login · worker · codex · gpt-5 · high · depth 1 · attempt 2 · /);
  assert.match(short.detail, /^docs · reviewer · /);
  assert.equal(plain.title, "plain-name");
  assert.doesNotMatch(plain.detail, /not-workbench|grok/);
});

test("a kept worker follows its parent in space order and uses its pane's status", () => {
  const { items, order, shown } = sidebar([
    agent("Lead", main),
    agent("Other", setup),
    agent("Worker", main, { status: "done", active: true }),
  ], [{ address: "Worker-t0", parent: "Lead-t0", state: "live", status: "working" }]);
  assert.deepEqual(order, ["Lead", "Worker", "Other"]);
  assert.deepEqual(titles(items), [["atlas", "main", ["Lead"]], ["setup", "main", ["Other"]]]);
  assert.deepEqual([shown.space, shown.pane, shown.status], ["Worker", "Worker-p0", "done"]);
  assert.equal(shown.title, "Worker");
});

test("dragging a repo keeps a remote worker nested without moving its space", () => {
  const list = [agent("A", main), agent("B", setup), agent("Other", main, { machine: "box" })];
  const ts = [{ address: "Other-t0", parent: "B-t0", state: "live" }];
  const saved = reorder(sidebar(list, ts).siblings, "repo-demo/setup", "repo-demo/atlas");
  const { rows, order } = sidebar(list, ts, saved);
  assert.equal(rows[0].kids[0].space, "Other");
  assert.deepEqual(order, ["B", "A", "Other"]);
  assert.deepEqual(moves(["A", "B", "Other"], order), [{ id: "B", index: 1 }]);
});

test("folded counts, selection and waiting follow a kept worker when its parent exits", () => {
  const worker = agent("Worker", main, { status: "blocked", active: true });
  const spaces = [worker, agent("Other", main), agent("Lead", `${atlas}/feat-x`)];
  const terminals = [
    { address: "Worker-t0", parent: "middle", state: "live" },
    { address: "middle", parent: "Lead-t0", state: "live" },
  ];
  const before = sidebar(spaces, terminals);
  const summary = (group) => group.places.map((x) => [x.label, x.count, x.status, x.selected]);
  const group = before.items[0].group;
  assert.deepEqual([group.count, group.status, group.selected], [2, "blocked", true]);
  assert.deepEqual(summary(group), [["main", 1, null, false], ["feat-x", 1, "blocked", true]]);
  assert.deepEqual(before.waiting, [["blocked", 1]]);

  terminals[1].state = "finished";
  worker.ps[0].status = "done";
  const after = sidebar(spaces, terminals);
  const updated = after.items[0].group;
  assert.deepEqual([updated.count, updated.status, updated.selected], [3, "done", true]);
  assert.deepEqual(summary(updated), [["main", 2, "done", true], ["feat-x", 1, null, false]]);
  assert.deepEqual(after.order, ["Worker", "Other", "Lead"]);
  assert.deepEqual(after.waiting, [["done", 1]]);
  assert.equal(nextWaiting(after).row, null);
});

test("a kept terminal without agent status can be selected in its own tab", () => {
  const items = run([space("a", [
    [{ cwd: home, agent: true, terminal: "t1" }],
    [{ cwd: home, terminal: "w1", focused: true }],
  ], { active: true, activeTab: 1 })], [{ address: "w1", parent: "t1", state: "live" }]);
  const place = items[0].place;
  assert.equal(place.entries[0].kids[0].selected, true);
  assert.equal(place.selected, true);
});

test("outside src, each root and branch keeps its own saved sessions and fold state", () => {
  const dot = `${home}/.sample`;
  const items = run([
    agent("A", dot, { name: ".sample" }),
    agent("B", `${dot}/scripts`, { name: ".sample" }),
    agent("C", dot, { name: ".sample", branch: "feat/x" }),
    agent("D", `${dot}/scripts`, { named: true }),
  ]);
  assert.deepEqual(titles(items), [
    [null, ".sample", ["A", "B"]],
    [null, ".sample", ["C"]],
    [null, "scripts", ["D"]],
  ]);
  assert.deepEqual(items.map(({ place }) => place.key), [
    "dir:/Users/me/.sample:main", "dir:/Users/me/.sample:feat/x", "dir:/Users/me/.sample/scripts:main",
  ]);
});

test("later tabs use the known project root and keep unrelated folders separate from home", () => {
  const project = `${home}/work/proj`;
  const items = run([
    agent("Home", home, { name: "~" }),
    space("a", [
      [{ cwd: `${home}/.sample` }],
      [{ cwd: `${project}/sub`, branch: "main", agent: true, title: "Sub" }],
      [{ cwd: `${home}/notes`, branch: "main", agent: true, title: "Notes" }],
    ], { name: ".sample" }),
    agent("Proj", project, { name: "proj" }),
  ]);
  assert.deepEqual(titles(items), [
    [null, "~", ["Home"]],
    [null, "proj", ["Sub", "Proj"]],
    [null, "notes", ["Notes"]],
  ]);
});

test("remote spaces keep their machine and only local folders count as open", () => {
  const { items, open } = sidebar([
    agent("Remote", main, { machine: "box", name: "atlas" }),
    agent("Local", `${atlas}/feat-x/web`),
    agent("Dot", `${home}/.sample`, { name: ".sample" }),
  ]);
  assert.deepEqual([items[0].place.machine, items[0].place.path], ["box", main]);
  assert.deepEqual(open, [`${atlas}/feat-x`, `${home}/.sample`]);
});

test("a repo opens its primary checkout when available, otherwise its first checkout", () => {
  const items = run([
    agent("A", `${atlas}/feat-x/sub`),
    agent("B", `${atlas}/master/web`),
    agent("C", `${src}demo/setup/feat-y`),
  ]);
  assert.deepEqual(items.map(({ group }) => group.path), [`${atlas}/master`, `${src}demo/setup/feat-y`]);
});

test("the owner disambiguates repositories with the same name", () => {
  const items = run([agent("A", main), agent("B", `${src}acme/atlas/main`), agent("C", setup)]);
  assert.deepEqual(items.map(({ group }) => group.label), ["demo/atlas", "acme/atlas", "setup"]);
});

const atlasPin = { key: "demo/atlas", path: main };
const setupPin = { key: "demo/setup", path: setup };

test("idle repos keep pin order, take part in local drags and never count as sessions or open checkouts", () => {
  const pins = [setupPin, atlasPin];
  const idle = sidebar([], [], [], pins);
  assert.deepEqual(idle.items.map(({ group }) => [group.label, group.path, group.places]), [
    ["setup", setup, []], ["atlas", main, []],
  ]);
  assert.deepEqual([idle.order, idle.open, idle.rows, idle.waiting], [[], [], [], []]);
  assert.equal(placeAt(idle.items, main), null);
  const order = reorder(idle.siblings, "repo-demo/atlas", "repo-demo/setup");
  const active = [agent("A", `${atlas}/feat-x`, { active: true, status: "blocked" })];
  const view = sidebar(active, [], order, pins);
  assert.deepEqual(view.items.map(({ group }) => [group.label, group.path, group.count]), [
    ["atlas", `${atlas}/feat-x`, 1], ["setup", setup, 0],
  ]);
  assert.deepEqual(view.open, [`${atlas}/feat-x`]);
  assert.deepEqual(view.order, ["A"]);
  assert.equal(view.shown.title, "A");
  assert.deepEqual(sidebar(active, [], order, []).items, [view.items[0]], "unpinning leaves the live group alone");
  assert.deepEqual(sidebar([], [], order, pins).items, idle.items.toReversed(), "closing the last session restores its pin in drag order");
});

test("a pinned primary clone outside src keeps its drag position across opening and closing", () => {
  const dot = { key: "demo/dotfiles", path: `${home}/.dotfiles` };
  const pins = [atlasPin, dot];
  const idle = sidebar([], [], [], pins);
  const order = reorder(idle.siblings, "repo-demo/dotfiles", "repo-demo/atlas");
  const sessions = [agent("A", main), agent("D", dot.path)];
  const live = sidebar(sessions, [], order, pins);
  assert.deepEqual(live.items.map(({ group, place }) => (group ?? place).label), [".dotfiles", "atlas"]);
  const moved = reorder(live.siblings, "repo-demo/atlas", "repo-demo/dotfiles");
  assert.deepEqual(sidebar([], [], moved, pins).items, idle.items);
  const previous = reorder(sidebar(sessions).siblings, `place-dir:${dot.path}:main`, "repo-demo/atlas");
  assert.equal(sidebar(sessions, [], previous, pins).items[0].place.path, dot.path);
});

test("a pin matches a local owner/repo or dotfiles path, never a remote space", () => {
  const dot = { key: "demo/dotfiles", path: `${home}/.dotfiles` };
  const live = [agent("B", `${src}other/atlas/main`), agent("Dot", `${dot.path}/scripts`, { name: ".dotfiles" }), agent("Remote", main, { machine: "box" })];
  const view = sidebar(live, [], [], [atlasPin, dot]);
  assert.deepEqual(view.items.map(({ group, place }) => (group ?? place).label), ["other/atlas", ".dotfiles", "demo/atlas", "Remote"]);
  assert.deepEqual(view.open, [`${src}other/atlas/main`, dot.path]);
  assert.equal(reorder(view.siblings, "repo-demo/atlas", "place-id:Remote"), null);
  const linked = sidebar([agent("Work", `${src}demo/dotfiles/feat`)], [], [], [dot]);
  assert.deepEqual(linked.items.map(({ group }) => group.path), [`${src}demo/dotfiles/feat`]);
  const nested = sidebar([agent("Scripts", `${dot.path}/scripts`, { named: true })], [], [], [atlasPin, dot]);
  assert.deepEqual(nested.items.map(({ group, place }) => (group ?? place).path), [`${dot.path}/scripts`, main, dot.path]);
  assert.ok(reorder(nested.siblings, "repo-demo/atlas", "place-dir:/Users/me/.dotfiles/scripts:main").includes("repo-demo/dotfiles"));
});

test("waiting jumps visit blocked rows first and advance after a worker preview leaves focus unchanged", () => {
  const list = (active) => sidebar([
    agent("Done", main, { status: "done" }),
    agent("Blocked", main, { status: "blocked", active: active === "Blocked" }),
    agent("Lead", setup, { status: "working", active: active === "Lead" }),
  ], [
    { address: "K1", parent: "Lead-t0", state: "live", status: "error" },
    { address: "K2", parent: "Lead-t0", state: "live", status: "error" },
  ]);
  const lead = list("Lead");
  assert.deepEqual(lead.waiting, [["blocked", 3], ["done", 1]]);
  assert.equal(nextWaiting(list()).row.title, "Blocked");
  const first = nextWaiting(lead);
  const second = nextWaiting(lead, first.jump);
  assert.equal(first.row.terminal, "K1");
  assert.equal(second.row.terminal, "K2");
  assert.equal(nextWaiting(lead, second.jump).row.title, "Blocked");
  assert.equal(nextWaiting(list("Blocked"), first.jump).row.terminal, "K1", "changing focus resets the preview");
});

test("the next finished agent is selected when only the shown agent is blocked", () => {
  const list = sidebar([
    agent("A", main, { status: "done" }),
    agent("B", main, { status: "blocked", active: true }),
    agent("C", main, { status: "done" }),
  ]);
  assert.equal(nextWaiting(list).row.title, "C");
});

test("saved sessions resume with the correct owner even when Codex accounts share a thread", () => {
  const [reserve, primary, claude] = savedSessions([
    "x\t0194\tcodex\tcodex-reserve\t1m\t/repo\tReview",
    "x\t0194\tcodex\tcodex\t2m\t/repo\tReview",
    "r\t/h/a.jsonl\tclaude\tteam1\t3m\t/repo\tFix login",
  ].join("\n"));
  assert.deepEqual(resumeArgs(reserve), ["workbench", "--here", "--session", "0194", "--codex-reserve"]);
  assert.deepEqual(resumeArgs(primary), ["workbench", "--here", "--session", "0194", "--codex"]);
  assert.equal(claude.title, "Fix login");
  assert.deepEqual(resumeArgs(claude, "/bin/workbench"), ["/bin/workbench", "--here", "--session", "/h/a.jsonl"]);
});

test("ownerHint: no hint for the default home, primary Codex and agy", () => {
  assert.equal(ownerHint("default", "claude"), "");
  assert.equal(ownerHint("codex", "codex"), "");
  assert.equal(ownerHint("agy", "agy"), "");
  assert.equal(ownerHint("agy", "claude"), "agy");
  assert.equal(ownerHint("/Users/me/.claude-default", "claude"), ".claude-default");
});

test("the ten newest valid saved sessions keep workbench order, including untitled sessions", () => {
  const lines = Array.from({ length: 11 }, (_, i) => `a\tt${i + 1}\tagy\tagy\t${i + 1}m\t/repo\t`);
  const saved = savedSessions(["r\tshort\tclaude", "", ...lines].join("\n"));
  assert.deepEqual(saved[0], { kind: "a", target: "t1", tool: "agy", profile: "agy", age: "1m", folder: "/repo", title: "" });
  assert.deepEqual(saved.map((s) => s.target), ["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8", "t9", "t10"]);
});

test("the popup gets the original profile list only while it is fresh", () => {
  const tsv = "team\tTeam\tclaude\t12%\t34%\t1h\t1\n";
  const cached = { tsv, at: 1_000 };
  assert.equal(freshProfiles(null, 0), null);
  assert.equal(freshProfiles(cached, 999), null);
  assert.equal(freshProfiles(cached, 30_999), tsv);
  assert.equal(freshProfiles(cached, 31_000), null);
});

test("saved sessions reload on live changes or 30 seconds after the last load finishes", () => {
  const session = agent("Claude", main);
  const key = () => liveSessionKey(sidebar([session]).rows);
  const live = key();
  assert.equal(savedDue(null, live, 0), true, "the eye turned on");
  const loading = { live, loading: true, at: 0 };
  assert.equal(savedDue(loading, key(), 60_000), false, "one load per place in flight");
  const loaded = { live, loading: false, at: 1_000 };
  assert.equal(savedDue(loaded, key(), 30_999), false);
  assert.equal(savedDue(loaded, key(), 31_000), true);
  session.ps[0].title = "Another session";
  assert.equal(savedDue(loading, key(), 1), false, "a title change waits for the current scan");
  assert.equal(savedDue(loaded, key(), 1_001), true, "the latest title triggers the next scan");
});

test("checkout counts come from local ref reads that cannot prompt", () => {
  const reads = [GIT_READS.common, GIT_READS.head, trackArgs("refs/heads/feat/x")];
  assert.deepEqual(reads.map((args) => args[0]), ["rev-parse", "symbolic-ref", "for-each-ref"]);
  assert.equal(trackArgs("refs/heads/feat/x").at(-1), "refs/heads/feat/x");
  assert.deepEqual(gitArgv(["fetch"]), ["GIT_TERMINAL_PROMPT=0", "git", "fetch"]);
});

test("a checkout's git state reads its branch, upstream and counts", () => {
  const head = "refs/heads/main\n";
  assert.deepEqual(gitState(head, "origin/main\tbehind 3\torigin\trefs/heads/main\tabcd\n"),
    { branch: "main", detached: false, upstream: "origin/main", gone: false, behind: 3, ahead: 0, pushTarget: { remote: "origin", remoteRef: "refs/heads/main", commit: "abcd" } });
  assert.deepEqual(gitState(head, "origin/main\tahead 1, behind 3\n"),
    { branch: "main", detached: false, upstream: "origin/main", gone: false, behind: 3, ahead: 1, pushTarget: null });
  assert.deepEqual(gitState(head, "origin/main\t\n"),
    { branch: "main", detached: false, upstream: "origin/main", gone: false, behind: 0, ahead: 0, pushTarget: null });
  assert.deepEqual(gitState("refs/heads/feat-x\n", "\t\n"),
    { branch: "feat-x", detached: false, upstream: null, gone: false, behind: 0, ahead: 0, pushTarget: null });
  assert.deepEqual(gitState("refs/heads/feat-x\n", "origin/feat-x\tgone\n"),
    { branch: "feat-x", detached: false, upstream: "origin/feat-x", gone: true, behind: 0, ahead: 0, pushTarget: null });
  assert.deepEqual(gitState("", ""),
    { branch: null, detached: true, upstream: null, gone: false, behind: 0, ahead: 0, pushTarget: null });
  assert.equal(gitState("refs/heads/new\n", "").upstream, null, "an unborn branch has no upstream");
});

test("the count chip shows outgoing then incoming commits, and nothing without counts", () => {
  const at = (behind, ahead, more = {}) => ({ branch: "main", detached: false, upstream: "origin/main", gone: false, behind, ahead, ...more });
  assert.deepEqual(countParts(at(3, 0)), ["↓3"]);
  assert.deepEqual(countParts(at(3, 1)), ["↑1", "↓3"]);
  assert.deepEqual(countParts(at(0, 1)), ["↑1"]);
  assert.deepEqual(countParts(at(0, 0)), []);
  assert.deepEqual(countParts(at(0, 0, { upstream: null })), []);
  assert.deepEqual(countParts(at(0, 0, { gone: true })), []);
  assert.deepEqual(countParts({ ...at(0, 0), branch: null, detached: true, upstream: null }), []);
  assert.deepEqual(countParts(null), []);
  assert.equal(countTip(at(3, 1)), "1 commit to push to origin/main, 3 commits to pull, as of the last fetch");
  assert.equal(countTip(at(1, 0)), "1 commit to pull from origin/main, as of the last fetch");
  assert.equal(countTip(at(0, 2)), "2 commits to push to origin/main, as of the last fetch");
});

test("a checkout row's label carries its git summary", () => {
  const git = { branch: "main", detached: false, upstream: "origin/main", gone: false, behind: 3, ahead: 1 };
  assert.equal(placeLabel("main", "main", git), "main, 1 to push, 3 to pull");
  assert.equal(placeLabel("feat-x", "feat/x", { ...git, behind: 0, ahead: 0 }), "feat-x, feat/x");
  assert.equal(placeLabel("feat-x", "feat/x", { ...git, behind: 0, ahead: 0, upstream: null }), "feat-x, feat/x, no upstream branch");
  assert.equal(placeLabel("feat-x", "feat/x", { ...git, behind: 0, ahead: 0, gone: true }), "feat-x, feat/x, upstream branch deleted");
  assert.equal(placeLabel("main", null, { ...git, branch: null, detached: true, upstream: null, behind: 0, ahead: 0 }), "main, detached HEAD");
  assert.equal(placeLabel("tmp", null, null), "tmp", "a folder that is not a repo has no git summary");
});

test("a fetch fetches every remote and cannot wait on ssh unless the user set its ssh command", () => {
  assert.deepEqual(fetchArgs(false), ["-c", "core.sshCommand=ssh -o BatchMode=yes", "fetch", "--all"]);
  assert.deepEqual(fetchArgs(true), ["fetch", "--all"]);
});

const defaults = { ssh: false, autofetch: false, minutes: 10, rebase: false, ffOnly: false };

test("a repo's config gives its ssh command, auto-fetch and pull strategy, with git's defaults", () => {
  assert.deepEqual(repoConfig(""), defaults);
  assert.deepEqual(repoConfig("herdr.autofetch\0herdr.autofetchminutes\n5\0core.sshcommand\nssh -i k\0"), { ...defaults, ssh: true, autofetch: true, minutes: 5 });
  assert.deepEqual(repoConfig("herdr.autofetch\ntrue\0herdr.autofetch\noff\0herdr.autofetchminutes\nsoon\0"), defaults, "the last value wins; a bad interval is the default");
  assert.deepEqual(repoConfig("herdr.autofetch\nYes\0herdr.autofetchminutes\n0\0"), { ...defaults, autofetch: true });
  assert.deepEqual(repoConfig("pull.rebase\nfalse\0pull.ff\nonly\0"), { ...defaults, ffOnly: true });
  assert.deepEqual(repoConfig("pull.rebase\nmerges\0pull.ff\nonly\0"), { ...defaults, rebase: true }, "a rebase pull is no fast-forward-only pull");
  assert.deepEqual(repoConfig("pull.rebase\0pull.ff\ntrue\0"), { ...defaults, rebase: true });
});

test("auto-fetch runs when on and its interval has passed since the repo's last fetch", () => {
  const on = { autofetch: true, minutes: 1 };
  assert.equal(autoFetchDue(on, 0, 60_000), true);
  assert.equal(autoFetchDue(on, 1_000, 60_999), false);
  assert.equal(autoFetchDue(on, 1_000, 61_000), true);
  assert.equal(autoFetchDue({ ...on, autofetch: false }, 0, 1e12), false);
});

test("a git read after a watch or the 60 s re-read reads the checkout's config again", () => {
  assert.equal(configDue(null, 0), true, "the first read");
  assert.equal(configDue({ at: 1_000 }, 61_000), true, "a value set by hand since then shows");
  assert.equal(configDue({ at: 1_000 }, 1_000), false, "an overlapping read of the same checkout shares the config read");
  assert.equal(configDue({ at: 1_000 }, 0), false, "an action uses what is known");
});

test("the log keeps one JSON line per operation, cut to 8 KB of output and 500 lines", () => {
  assert.equal(logPath(home), `${home}/.local/state/herdr-app/repo-git.log`);
  const entry = { at: "2026-12-18T10:00:00.000Z", repo: "demo/atlas", path: main, argv: ["env", "GIT_TERMINAL_PROMPT=0", "git", "fetch", "--all"], code: 1, ms: 120, stdout: "x".repeat(9000), stderr: "fatal: no\n" };
  const line = logLine(entry);
  assert.ok(!line.includes("\n"));
  const back = JSON.parse(line);
  assert.deepEqual(Object.keys(back), ["at", "repo", "path", "argv", "code", "ms", "stdout", "stderr"]);
  assert.equal(back.stdout.length, 8192);
  assert.equal(back.stderr, "fatal: no\n");
  assert.equal(appendLog(null, line), `${line}\n`);
  const full = Array.from({ length: 500 }, (_, i) => `{"n":${i}}`).join("\n") + "\n";
  const next = appendLog(full, "{\"n\":500}").split("\n").filter(Boolean);
  assert.deepEqual([next.length, next[0], next[499]], [500, "{\"n\":1}", "{\"n\":500}"]);
  const big = appendLog(Array.from({ length: 40 }, () => line).join("\n") + "\n", line);
  assert.ok(big.length <= 250_000, "the log stays well under readTextFile's 1 MiB");
  assert.ok(big.endsWith(`${line}\n`));
});

test("the log names a checkout's repo as owner/repo, else by its git folder", () => {
  assert.equal(repoLabel(main, `${main}/.git`, home), "demo/atlas");
  assert.equal(repoLabel(`${home}/.sample`, `${home}/.sample/.git`, home), ".sample");
  assert.equal(repoLabel("/tmp/x", "/tmp/repos/x.git", home), "x");
});

test("a failed git run shows the line that says why, else its exit code", () => {
  assert.equal(gitError({ code: 128, stderr: "\nfatal: could not read Username\nmore\n", stdout: "" }, "fetch"), "fatal: could not read Username");
  assert.equal(gitError({ code: 1, stderr: "", stdout: "" }, "fetch"), "git fetch exited with 1");
  const push = { code: 1, stdout: "", stderr: "To /r.git\n ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs to '/r.git'\nhint: Updates were rejected\n" };
  assert.equal(gitError(push, "push"), "[rejected]        main -> main (fetch first)");
  const ffOnly = { code: 128, stdout: "", stderr: "From /r\n   587509a..46a4327  main       -> origin/main\nhint: Diverging branches can't be fast-forwarded\nfatal: Not possible to fast-forward, aborting.\n" };
  assert.equal(gitError(ffOnly, "pull"), "fatal: Not possible to fast-forward, aborting.");
  const rebase = { code: 1, stdout: "Auto-merging f\nCONFLICT (content): Merge conflict in f\n", stderr: "Rebasing (1/1)error: could not apply ef35144... 3\n" };
  assert.equal(gitError(rebase, "pull"), "CONFLICT (content): Merge conflict in f");
  assert.equal(gitError({ code: 1, stdout: "", stderr: "Rebasing (1/1)error: could not apply ef35144... 3\n" }, "pull"), "error: could not apply ef35144... 3");
  const noUpstream = { code: 1, stdout: "", stderr: "There is no tracking information for the current branch.\nPlease specify\n" };
  assert.equal(gitError(noUpstream, "pull"), "There is no tracking information for the current branch.");
});

// Keep inherited Git settings and repository paths out of the fixture commands.
const gitEnv = (dir) => ({
  PATH: process.env.PATH, HOME: dir, GIT_CONFIG_GLOBAL: join(dir, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com",
});

// A scratch bare remote and two clones, never a repo of the user's.
test("the fetch argv updates the counts of a clone from a scratch bare remote", () => {
  const dir = mkdtempSync(join(tmpdir(), "repo-spaces-fetch-"));
  const env = gitEnv(dir);
  const git = (cwd, args) => execFileSync("env", gitArgv(args), { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  // CONFIG_ARGS exits 1 when no key is set, as exec in the app reports it.
  const config = (cwd) => {
    const r = spawnSync("env", gitArgv(CONFIG_ARGS), { cwd, env, encoding: "utf8" });
    assert.ok(r.status === 0 || r.status === 1, r.stderr);
    return repoConfig(r.stdout);
  };
  try {
    git(dir, ["init", "-q", "--bare", "-b", "main", "remote.git"]);
    git(dir, ["clone", "-q", "remote.git", "a"]);
    const a = join(dir, "a");
    git(a, ["commit", "-q", "--allow-empty", "-m", "one"]);
    git(a, ["push", "-q", "-u", "origin", "main"]);
    git(dir, ["clone", "-q", "remote.git", "b"]);
    const b = join(dir, "b");
    git(b, ["commit", "-q", "--allow-empty", "-m", "two"]);
    git(b, ["commit", "-q", "--allow-empty", "-m", "three"]);
    git(b, ["push", "-q"]);
    const state = () => {
      const head = git(a, GIT_READS.head);
      return gitState(head, git(a, trackArgs(head.trim())));
    };
    assert.equal(state().behind, 0, "the counts read no network");
    git(a, fetchArgs(false));
    assert.deepEqual(countParts(state()), ["↓2"]);
    assert.deepEqual(config(a), defaults);
    git(a, ["config", "herdr.autofetch", "true"]);
    git(a, ["config", "herdr.autofetchMinutes", "1"]);
    git(a, ["config", "pull.ff", "only"]);
    assert.deepEqual(config(a), { ...defaults, autofetch: true, minutes: 1, ffOnly: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("each git operation runs plain git, and only the network ones refuse an ssh prompt", () => {
  const ssh = ["-c", "core.sshCommand=ssh -o BatchMode=yes"];
  assert.deepEqual(opArgs("pull", false), [...ssh, "pull"]);
  assert.deepEqual(opArgs("push", true, { remote: "origin", remoteRef: "refs/heads/main", commit: "abcd" }), ["push", "--no-follow-tags", "--", "origin", "abcd:refs/heads/main"]);
  assert.deepEqual(opArgs("stash", false), ["stash", "push"]);
  assert.deepEqual(opArgs("pop", false), ["stash", "pop"]);
  assert.deepEqual(opArgs("abort-merge", false), ["merge", "--abort"]);
  assert.deepEqual(opArgs("abort-rebase", false), ["rebase", "--abort"]);
  assert.throws(() => opArgs("commit", false));
});

test("Pop takes only a stash of this branch, and ages read in minutes, hours and days", () => {
  assert.equal(stashBranch("WIP on main: 413ad5d 1"), "main");
  assert.equal(stashBranch("On feat/x: msg: more"), "feat/x");
  assert.equal(stashBranch(""), null);
  assert.deepEqual([ago(0, 59_999), ago(0, 12 * 60_000), ago(0, 3 * 3_600_000), ago(0, 50 * 3_600_000)], ["just now", "12 min ago", "3 h ago", "2 d ago"]);
});

const checkout = (more = {}) => ({ branch: "main", detached: false, upstream: "origin/main", pushTarget: { remote: "origin", remoteRef: "refs/heads/main", commit: "abcd" }, gone: false, behind: 0, ahead: 0, conflict: null, ...more });
const act = (git, more = {}) => gitActions({ git: checkout(git), config: defaults, net: null, busy: null, path: main, repo: "demo/atlas", facts: { dirty: true, stash: "WIP on main: 1 x" }, fetchedAgo: null, ...more });
const look = ({ enabled, busy, tip, hint }) => [enabled, busy, tip, hint];

test("Pull's state and words follow the checkout's counts, upstream and strategy", () => {
  assert.deepEqual(look(act({}).pull), [true, false, "Up to date with origin/main as of last fetch", ""]);
  assert.equal(act({}, { fetchedAgo: "12 min ago" }).pull.tip, "Up to date with origin/main as of last fetch, 12 min ago");
  assert.deepEqual(look(act({ behind: 3 }).pull), [true, false, "Pull 3 commits from origin/main", "↓3"]);
  assert.equal(act({ ahead: 1 }).pull.tip, "Nothing to pull as of last fetch · 1 to push");
  assert.deepEqual(look(act({ behind: 3, ahead: 1 }).pull), [true, false, "Pull 3 commits from origin/main", "↓3"]);
  assert.deepEqual(look(act({ behind: 3, ahead: 1 }, { config: { ...defaults, ffOnly: true } }).pull),
    [false, false, "Can't fast-forward: 1 local commit isn't on origin/main. Change the pull strategy in the Git dialog.", "can't fast-forward"]);
  assert.deepEqual(look(act({ upstream: null, branch: "feat-x" }).pull), [false, false, "feat-x has no upstream branch", "no upstream"]);
  assert.deepEqual(look(act({ upstream: "origin/feat-x", gone: true }).pull), [false, false, "origin/feat-x was deleted upstream", "upstream deleted"]);
  assert.deepEqual(look(act({ branch: null, detached: true, upstream: null }).pull), [false, false, "Detached HEAD: not on a branch", "detached HEAD"]);
  assert.deepEqual(look(act({ conflict: { op: "merge", files: 3 } }).pull), [false, false, "Pull stopped with conflicts in 3 files", "conflicts"]);
});

test("one network operation runs per repo: a fetch spins everywhere and stops the rest", () => {
  const fetching = act({ behind: 1 }, { net: { op: "fetch", path: `${atlas}/feat` } });
  assert.deepEqual(look(fetching.fetch), [false, true, "Fetching demo/atlas", "running"]);
  assert.deepEqual(look(fetching.pull), [false, false, "Waiting for fetch", "busy"]);
  assert.equal(fetching.stash.enabled, true, "another checkout's fetch leaves this one's files alone");
  const pulling = act({ behind: 1 }, { net: { op: "pull", path: main } });
  assert.deepEqual(look(pulling.pull), [false, true, "Pulling from origin/main", "running"]);
  assert.deepEqual([pulling.fetch.enabled, pulling.push.enabled, pulling.stash.enabled, pulling.pop.enabled], [false, false, false, false]);
  const syncing = act({ behind: 1 }, { net: { op: "sync", path: main } });
  assert.deepEqual([syncing.pull.busy, syncing.sync.busy], [true, true]);
  const elsewhere = act({ behind: 1 }, { net: { op: "push", path: `${atlas}/feat` } });
  assert.deepEqual([elsewhere.pull.busy, elsewhere.pull.tip], [false, "Waiting for push"]);
});

test("Push, Sync, Stash, Pop and Abort say why they are off", () => {
  assert.deepEqual(look(act({ ahead: 1 }).push), [true, false, "Push 1 commit to origin/main", "↑1"]);
  assert.equal(act({}).push.hint, "nothing to push");
  assert.equal(act({ ahead: 1, behind: 2 }).push.hint, "pull first");
  assert.equal(act({ ahead: 1, upstream: null }).push.hint, "no upstream");
  assert.deepEqual(look(act({ ahead: 1, behind: 2 }).sync), [true, false, "Pull from origin/main, then push if the pull works", "↑1 ↓2"]);
  assert.equal(act({ upstream: null }).sync.enabled, false);
  assert.equal(act({}, { facts: { dirty: false, stash: "" } }).stash.hint, "clean");
  assert.equal(act({}, { facts: null }).stash.hint, "checking");
  assert.equal(act({}).pop.enabled, true);
  assert.equal(act({}, { facts: { dirty: false, stash: "WIP on feat-y: 1 x" } }).pop.hint, "newest stash is from feat-y");
  assert.equal(act({}, { facts: { dirty: false, stash: "" } }).pop.hint, "no stash");
  assert.deepEqual(look(act({}, { busy: "stash" }).stash), [false, true, "Stashing…", "running"]);
  const sibling = act({}, { stashing: { op: "stash", path: `${atlas}/feat` } });
  assert.deepEqual(look(sibling.stash), [false, false, "Stashing in another checkout of demo/atlas…", "busy"], "refs/stash is shared by the repo's checkouts");
  assert.deepEqual(look(sibling.pop), [false, false, "Stashing in another checkout of demo/atlas…", "busy"]);
  assert.equal(sibling.pull.enabled, true, "a sibling's stash leaves this checkout's pull alone");
  assert.equal(act({}).abort, null, "Abort shows only after a pull stopped");
  const stopped = act({ conflict: { op: "rebase", files: 1 } });
  assert.deepEqual([stopped.abort.enabled, stopped.abort.tip], [true, "Abort the rebase and go back to before the pull"]);
  assert.deepEqual([stopped.fetch.enabled, stopped.stash.enabled, stopped.pop.enabled], [false, false, false]);
});

test("the menu's header names the branch, its upstream, its counts and the last fetch", () => {
  assert.equal(menuHeader(checkout({ behind: 3, ahead: 1 }), "12 min ago"), "main → origin/main · ↑1 ↓3 · fetched 12 min ago");
  assert.equal(menuHeader(checkout({ branch: "feat-x", upstream: null }), null), "feat-x · no upstream");
  assert.equal(menuHeader(checkout({ upstream: "origin/x", gone: true }), null), "main · upstream deleted");
  assert.equal(menuHeader(checkout({ branch: null, detached: true, upstream: null }), null), "Detached HEAD");
});

test("the confirm lists the working and blocked agents of the checkout, and only those", () => {
  const { items, shown } = sidebar([agent("A", main, { status: "working", active: true }), agent("B", main, { status: "idle" }), agent("C", setup, { status: "blocked" })],
    [{ address: "w1", parent: "B-t0", state: "live", name: "Update docs", status: "error" }]);
  const place = placeAt(items, main);
  assert.equal(shownPlace(items, shown), place);
  assert.equal(shownPlace(items, place.entries[1].kids[0]), place, "a shown sub-agent is in its session's checkout");
  assert.equal(placeAt(items, "/nowhere"), null);
  const agents = liveAgents(place);
  assert.deepEqual(agents, [{ path: main, cwd: main, status: "working", title: "A" }, { path: main, cwd: null, status: "blocked", title: "Update docs" }]);
  const git = checkout({ behind: 3 });
  assert.deepEqual(confirmText("pull", { label: "main", shownPath: "~/.local/src/demo/atlas/main", git, config: defaults, agents }), {
    title: "Pull into main while 2 agents work there?",
    detail: "Merges 3 commits from origin/main into ~/.local/src/demo/atlas/main.",
    lines: ["◐ A", "× Update docs"],
    verb: "Pull anyway",
    destructive: false,
  });
  assert.equal(confirmText("stash", { label: "main", shownPath: "~/x", git, config: defaults, agents: agents.slice(0, 1) }).title, "Stash the changes in main while 1 agent works there?");
  assert.match(confirmText("pull", { label: "main", shownPath: "~/x", git, config: { ...defaults, rebase: true }, agents }).detail, /^Rebases onto 3 commits/);
  assert.match(confirmText("sync", { label: "main", shownPath: "~/x", git, config: { ...defaults, rebase: true }, agents }).detail, /^Rebases onto 3 commits from origin\/main into ~\/x, then pushes\./);
  assert.deepEqual(liveAgents(placeAt(items, setup)), [{ path: setup, cwd: setup, status: "blocked", title: "C" }]);
});

test("pull, push and sync toast what they moved; other operations stay quiet", () => {
  assert.equal(doneToast("pull", "main", { pulled: 3 }), "Pulled 3 commits into main");
  assert.equal(doneToast("pull", "main"), "main was already up to date");
  assert.equal(doneToast("push", "main", { pushed: 1 }), "Pushed 1 commit from main");
  assert.equal(doneToast("sync", "main", { pulled: 2, pushed: 1 }), "Synced main: pulled 2 commits, pushed 1 commit");
  assert.equal(doneToast("sync", "main", { pushed: 1 }), "Synced main: pushed 1 commit");
  assert.equal(doneToast("stash", "main"), null);
});

test("a failed action shows until a fresh read finds its checkout changed, as after a conflict fixed in a terminal", () => {
  const stopped = checkout({ behind: 1, ahead: 1, conflict: { op: "merge", files: 1 } });
  const failed = { op: "pull", error: "CONFLICT (content): Merge conflict in f", at: 1_000 };
  assert.equal(failureAfterRead(failed, checkout({ behind: 1, ahead: 1 }), 999), failed, "a read from before the failure changes nothing");
  const seen = failureAfterRead(failed, stopped, 1_000);
  assert.equal(seen.error, failed.error, "the first read after it keeps it");
  assert.equal(failureAfterRead(seen, stopped, 5_000), seen, "an unchanged checkout keeps it");
  assert.equal(failureAfterRead(seen, checkout({ ahead: 2 }), 9_000), null, "the merge committed: ↑2 shows again");
  assert.equal(failureAfterRead(null, stopped, 9_000), null);
});

// A scratch bare remote and its clones in `dir`, never a repo of the user's.
function scratchRepos(prefix, fn) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  const env = gitEnv(dir);
  const git = (cwd, args) => {
    const r = spawnSync("env", gitArgv(args), { cwd, env, encoding: "utf8" });
    assert.equal(r.status, 0, `${args.join(" ")}: ${r.stderr}`);
    return r.stdout;
  };
  const commit = (cwd, file, text) => {
    execFileSync("sh", ["-c", `printf '%s\\n' "$1" > "$2"`, "sh", text, file], { cwd });
    git(cwd, ["add", file]);
    git(cwd, ["commit", "-qm", `${file} ${text}`]);
  };
  try {
    git(dir, ["init", "-q", "--bare", "-b", "main", "remote.git"]);
    git(dir, ["clone", "-q", "remote.git", "a"]);
    const a = join(dir, "a");
    commit(a, "f", "1");
    git(a, ["push", "-q", "-u", "origin", "main"]);
    fn({ dir, a, git, commit });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("in scratch repos, a pull counts only the commits that came in, with merge and with rebase", () => {
  for (const rebase of ["false", "true"]) {
    scratchRepos("repo-spaces-pulled-", ({ dir, a, git, commit }) => {
      git(dir, ["clone", "-q", "remote.git", "b"]);
      const b = join(dir, "b");
      for (const n of [1, 2, 3]) commit(b, `g${n}`, String(n));
      git(b, ["push", "-q"]);
      commit(a, "h", "local");
      git(a, ["config", "pull.rebase", rebase]);
      const before = git(a, ["rev-parse", "HEAD"]).trim();
      git(a, opArgs("pull", false));
      assert.equal(git(a, incomingArgs(before)).trim(), "3", `pull.rebase=${rebase}: diverged ahead 1, behind 3`);
    });
  }
  scratchRepos("repo-spaces-pulled-", ({ a, git }) => {
    assert.equal(git(a, incomingArgs(git(a, ["rev-parse", "HEAD"]).trim())).trim(), "0", "nothing came in");
  });
});

test("in a scratch repo with a sibling worktree, Pop refuses a stash that the sibling pushed after its check", () => {
  scratchRepos("repo-spaces-stash-", ({ dir, a, git }) => {
    const b = join(dir, "b");
    git(a, ["worktree", "add", "-q", "-b", "feat", b]);
    const dirty = (cwd, text) => execFileSync("sh", ["-c", `printf '%s\\n' "$1" > f`, "sh", text], { cwd });
    dirty(a, "mine");
    git(a, opArgs("stash", false));
    const checked = newestStash(git(a, STASH_ARGS));
    assert.equal(stashBranch(checked.subject), "main");
    assert.match(checked.sha, /^[0-9a-f]{40}$/);
    assert.equal(stashMoved(checked.sha, newestStash(git(a, STASH_ARGS)).sha), null, "unchanged: Pop runs");
    dirty(b, "theirs");
    git(b, opArgs("stash", false));
    assert.equal(stashBranch(newestStash(git(a, STASH_ARGS)).subject), "feat", "refs/stash is shared");
    assert.match(stashMoved(checked.sha, newestStash(git(a, STASH_ARGS)).sha) ?? "", /changed/, "Pop would take the sibling's stash");
  });
  assert.deepEqual(newestStash(""), { sha: "", subject: "" });
});

// Scratch repos only: a bare remote and two clones, never a repo of the user's.
test("in scratch repos, the operations' argv pull, push, stash, pop and leave a readable conflict", () => {
  const dir = mkdtempSync(join(tmpdir(), "repo-spaces-ops-"));
  const env = gitEnv(dir);
  const run = (cwd, args, extra = []) => spawnSync("env", [...extra, ...gitArgv(args)], { cwd, env, encoding: "utf8" });
  const git = (cwd, args) => {
    const r = run(cwd, args);
    assert.equal(r.status, 0, `${args.join(" ")}: ${r.stderr}`);
    return r.stdout;
  };
  const write = (cwd, text) => execFileSync("sh", ["-c", `printf '%s\\n' "$1" > f`, "sh", text], { cwd });
  try {
    git(dir, ["init", "-q", "--bare", "-b", "main", "remote.git"]);
    git(dir, ["clone", "-q", "remote.git", "a"]);
    const a = join(dir, "a"), b = join(dir, "b");
    write(a, "1");
    git(a, ["add", "f"]);
    git(a, ["commit", "-qm", "one"]);
    git(a, ["push", "-q", "-u", "origin", "main"]);
    git(dir, ["clone", "-q", "remote.git", "b"]);
    write(b, "2");
    git(b, ["commit", "-qam", "two"]);
    assert.equal(run(b, opArgs("push", false, gitState("refs/heads/main", git(b, trackArgs("refs/heads/main"))).pushTarget)).status, 0);
    assert.equal(run(a, opArgs("pull", false)).status, 0);
    assert.equal(git(a, ["log", "-1", "--format=%s"]).trim(), "two");

    write(a, "dirty");
    assert.notEqual(run(a, STATUS_ARGS, ["GIT_OPTIONAL_LOCKS=0"]).stdout, "", "a change to a tracked file is something to stash");
    assert.equal(run(a, opArgs("stash", false)).status, 0);
    assert.equal(run(a, STATUS_ARGS, ["GIT_OPTIONAL_LOCKS=0"]).stdout, "");
    assert.equal(stashBranch(newestStash(git(a, STASH_ARGS)).subject), "main");
    assert.equal(run(a, opArgs("pop", false)).status, 0);
    assert.equal(git(a, STASH_ARGS), "");
    git(a, ["checkout", "-q", "--", "f"]);

    write(b, "3");
    git(b, ["commit", "-qam", "three"]);
    git(b, ["push", "-q"]);
    write(a, "4");
    git(a, ["commit", "-qam", "four"]);
    git(a, ["config", "pull.rebase", "false"]);
    const pulled = run(a, opArgs("pull", false));
    assert.notEqual(pulled.status, 0);
    assert.equal(gitError({ code: pulled.status, stdout: pulled.stdout, stderr: pulled.stderr }, "pull"), "CONFLICT (content): Merge conflict in f");
    const gitDir = git(a, GIT_DIR_ARGS).trim();
    assert.equal(gitDir, join(execFileSync("pwd", ["-P"], { cwd: a, encoding: "utf8" }).trim(), ".git"));
    assert.ok(spawnSync("test", ["-e", join(gitDir, "MERGE_HEAD")]).status === 0, "a stopped merge leaves MERGE_HEAD");
    assert.deepEqual(git(a, CONFLICT_ARGS).split("\0").filter(Boolean), ["f"]);
    assert.equal(run(a, opArgs("abort-merge", false)).status, 0);
    assert.ok(spawnSync("test", ["-e", join(gitDir, "MERGE_HEAD")]).status !== 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// git.js imports the app's "herdr" module, which only the app has. Here a
// stand-in answers it: exec runs the command for real, in the scratch repos
// below with their own HOME and git config, files are real files, a folder
// watch fails at once, as one that the app drops, and notify and openOverlay
// only record what they get.
const warningIcon = "mods/repo-spaces/icons/toast-warning.svg";
// A sidebar row at `path` with one working agent, whose live folder is `cwd`.
const working = (path, cwd = path) => ({ place: { path, machine: "", label: "main", entries: [{ status: "working", title: "Fix", kids: [], cwd }] } });
const app = { env: null, home: null, notes: [], overlays: [], runs: [], starts: [], requests: {} };
globalThis.window = { viewport_size: () => app.viewport ?? { width: 1200, height: 900 } };
globalThis.herdrStandIn = {
  exec: (command, args = [], { cwd, timeout } = {}) => new Promise((resolve, reject) => {
    execFile(command, args, { cwd, env: app.env, timeout, encoding: "utf8", maxBuffer: 1 << 24 }, (e, stdout, stderr) => {
      // A command that cannot start rejects; one that fails or times out gives its code.
      if (typeof e?.code === "string") reject(e);
      else resolve({ code: e ? e.code ?? -1 : 0, stdout, stderr });
    });
  }),
  readTextFile: (path) => readFile(path, "utf8").catch((e) => (e.code === "ENOENT" || e.code === "ENOTDIR" ? null : Promise.reject(e))),
  writeTextFile: async (path, text, expected) => {
    const now = await globalThis.herdrStandIn.readTextFile(path);
    if (now !== expected) throw new Error(`${path} changed since it was read`);
    writeFileSync(path, text);
    return null;
  },
  watchFolder: () => {
    const watch = Promise.reject(new Error("no watch here"));
    watch.catch(() => {});
    return Object.assign(watch, { cancel() {} });
  },
  notify: (n) => { app.notes.push(n); },
  openOverlay: (spec) => { app.overlays.push(spec); return "overlay"; },
  props: () => app.props ?? { overlay: "popup" },
  closeOverlay: (id) => { app.closed = id; },
  run: (command, args) => { app.runs.push([command, args]); },
  panes: () => [],
  terminals: () => [],
  home: () => app.home,
  appHome: () => app.home,
  checking: () => false,
  window: () => ({ active: true, visible: true }),
  settings: () => ({ zoom: app.zoom ?? 1 }),
  layout: () => ({ id: "sidebar", size: { px: globalThis.sidebarWidth } }),
  layoutOptions: () => ({ sidebar_button: app.sidebarButton }),
  shared: (key) => app.requests?.[key],
  setShared: (key, value) => { app.requests[key] = value; },
  spaces: () => [],
  machines: () => [{ name: null, layout: "ready" }],
  agents: () => [],
  focused: () => null,
};
const standIn = Object.keys(globalThis.herdrStandIn).map((name) => `export const ${name} = (...a) => globalThis.herdrStandIn.${name}(...a);`).join("\n");
const host = `
  ${standIn}
  export class View {}
  export const ScrollHandle = { new: () => ({
    scroll_to_item(index) { this.at = index; }, release() { this.released = true; },
    offset() { return { y: this.y ?? 0 }; }, viewport_size() { return { height: 96 }; },
  }) };
  export const div = () => new Proxy([], {
    get: (row, key, self) => key in row ? row[key] : (arg, handler) => {
      if (key === "when" && arg) return handler(self);
      if (key === "id") row.id = arg;
      if (key === "child") row.push(arg);
      if (key === "on_click") row.click = arg;
      if (key === "tooltip") row.tip = arg;
      if (key === "accessibility_label") row.label = arg;
      if (key === "on_key_down") row.keyDown = arg;
      if (key === "on_key_up") row.keyUp = arg;
      if (key === "on_scroll_wheel") row.wheel = arg;
      if (key === "on_hover") row.hovered = arg;
      if (key === "on_size_change") row.resize = arg;
      if (key === "on_window_mouse_move") row.move = arg;
      if (key === "tab_index") row.tabIndex = arg;
      if (key === "track_focus") row.focusHandle = arg;
      if (key === "selected") row.selected = arg;
      if (key === "aria_active_descendant") row.highlight = true;
      if (key === "focus") row.ring = arg;
      if (key === "text_color") row.color = arg;
      if (key === "children") { row.kids = arg; row.push(...arg); }
      if (key === "content") row.popup = arg;
      if (key === "size") row.pxSize = arg;
      if (key === "h") row.height = arg;
      if (key === "w") row.width = arg;
      if (key === "max_h") row.maxHeight = arg;
      if (key === "max_w") row.maxWidth = arg;
      if (key === "text_ellipsis_middle") row.ellipsis = "middle";
      if (key === "mode") row.scrollMode = arg;
      if (key === "overflow_y_scroll" || key === "overflow_y_scrollbar") row.overflow = key;
      if (key === "track_scroll") row.scroll = arg;
      if (key === "flex_initial" || key === "flex_1" || key === "flex_none") row.flexRule = key;
      if (key === "bg") row.fillColor = arg;
      if (key === "on_mouse_up") row.releases = { ...row.releases, [arg]: [...(row.releases?.[arg] ?? []), handler] };
      if (key === "on_mouse_move") row.moves = [...(row.moves ?? []), arg];
      if (key === "on_mouse_down") row.presses = { ...row.presses, [arg]: [...(row.presses?.[arg] ?? []), handler] };
      return self;
    },
  });
  export const h_flex = div, v_flex = div, image = (file) => Object.assign(div(), { file }), svg = image;
  export const Button = { new: (id) => div().id(id) }, Popup = { new: (id, trigger) => div().id(id).child(trigger) };
  export const Tabs = Button, Tab = Button, RadioGroup = Button, Radio = Button, Switch = Button, TextView = null;
  export const theme = () => ({ selected: "selected", working: "gray", idle: "gray" });
  export const keys = () => [{ section: "global", action: "app.palette", keys: "cmd-shift-p" }], nextCommand = null, knownAgents = null;
  export const Scrollbar = { vertical: (id) => div().id("bar-" + id) };
  export const InputState = { new: () => ({
    text: "", handlers: {}, on(event, fn) { this.handlers[event] = fn; },
    value() { return this.text; }, set_value(text) { this.text = text; },
    edit(text, cx) { this.text = text; this.handlers.change({}, cx); },
    focus() { this.focused = true; }, release() { this.released = true; },
  }) };
  export const Input = { new: (state) => Object.assign(div(), { state }) };
  export const v_virtual_list = null, VirtualListScrollHandle = null;
`;
// The view's localStorage, which Node has only behind a flag.
const storage = new Map();
globalThis.localStorage = { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)) };
registerHooks({
  resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name)
    ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx),
});
const { GitEngine } = await import("../herdr-app/mods/repo-spaces/git.js");
const { SessionHistory } = await import("../herdr-app/mods/repo-spaces/sessions.js");
const { StartData } = await import("../herdr-app/mods/repo-spaces/start-data.js");
const { factsOf, gitOf } = await import("../herdr-app/mods/repo-spaces/git-io.js");
const { default: RepoSpaces } = await import("../herdr-app/mods/repo-spaces/main.js");
const { default: RepoStart } = await import("../herdr-app/mods/repo-start/main.js");

// The view's cx as the engine uses it; settle waits until every task, also
// those that tasks started, has ended, and throws the first failure.
function context() {
  const tasks = [];
  const cx = {
    notify() {},
    spawn(fn) {
      const task = Promise.resolve().then(() => fn(cx));
      tasks.push(task);
      return task;
    },
    // Lets the other tasks run; a test that needs time to pass moves Date.now.
    sleep: () => new Promise((resolve) => setImmediate(resolve)),
    async settle() {
      while (tasks.length) for (const r of await Promise.allSettled(tasks.splice(0))) if (r.status === "rejected") throw r.reason;
    },
  };
  return cx;
}

// Runs `fn` with the herdr stand-in `name` replaced by `standIn`.
async function withStandIn(name, standIn, fn) {
  const original = globalThis.herdrStandIn[name];
  globalThis.herdrStandIn[name] = standIn;
  try {
    return await fn();
  } finally {
    globalThis.herdrStandIn[name] = original;
  }
}

async function testAsync(name, fn) {
  await fn();
  cases++;
  if (process.env.VERBOSE) console.log(`ok ${name}`);
}

test("Spaces shows a matching branch once and keeps full titles for live and saved sessions", () => {
  const path = `${atlas}/feat-responsive-web-app`;
  const branch = "feat/responsive-web-app";
  const view = sidebar([
    agent("Debug the displayed issue | main", main),
    agent("main", main),
    agent("Action Required | Assess RFC compliance", main),
    agent("Review | feature | feat-responsive-web-app", path, { branch }),
    agent("Fix login | feat/responsive-web-app", path, { branch }),
    agent("Another task | main", path, { branch }),
    agent("Identify uncommitted changes | .dotfiles", `${home}/.dotfiles`),
    agent("Compare | MAIN", `${home}/.dotfiles`),
    agent("Remote | feat-responsive-web-app", path, { branch, name: "feat-responsive-web-app", machine: "box" }),
  ]);
  const checkout = view.items[0].group.places[1];
  const list = savedSessions(`x\tid\tcodex\tcodex\t1h\t${path}\tSaved work | feat-responsive-web-app`);
  const panel = panelOf();
  panel.engine = new GitEngine();
  panel.folded = new Set();
  panel.herds = new Set();
  panel.agents = [];
  panel.eyes = new Set([checkout.key]);
  panel.sessions.saved.set(checkout.key, { list, loading: true });
  const { out: lines } = orderedRows(view.items, panel, null, (place) => panel.sessions.loadSaved(place, context()));
  const out = panel.rows(lines, view.siblings, null, true, panel.viewport, -1, {});
  const text = out.map((row) => row.flat(Infinity).filter((s) => s && s !== "·"));
  assert.deepEqual(text, [
    ["atlas"], ["main"], ["Debug the displayed issue"], ["main"], ["Action Required | Assess RFC compliance"],
    ["feat/responsive-web-app"], ["Review | feature"], ["Fix login"], ["Another task | main"], ["Saved work", "1h"],
    [".dotfiles", "main"], ["Identify uncommitted changes"], ["Compare | MAIN"],
    ["feat-responsive-web-app", "feat/responsive-web-app"], ["Remote | feat-responsive-web-app"],
  ]);
  assert.equal(out[2].tip, `Debug the displayed issue | main · Claude Code · ${main} · main · Unreported`);
  assert.equal(out[5].tip, `${branch}\n${path}\nHold to copy path`);
  assert.equal(out[6].label, `Review | feature | feat-responsive-web-app · Claude Code · ${path} · ${branch} · Unreported`);
  assert.equal(out[9].tip, "Resume “Saved work | feat-responsive-web-app”");
  assert.equal(out[9].label, out[9].tip);
  assert.equal(checkout.entries[1].title, "Fix login | feat/responsive-web-app");
  assert.equal(list[0].title, "Saved work | feat-responsive-web-app");
});

test("an idle pin opens the checkout picker from its row or inline actions, and offers a new worktree even if previously folded", () => {
  app.overlays = [];
  const panel = panelOf();
  panel.engine = { copyId: "c1" };
  panel.folded = new Set(["demo/atlas"]);
  const { items, siblings } = sidebar([], [], [], [atlasPin]);
  panel.hovered = items[0].group.id;
  const { out: lines, activeAt } = orderedRows(items, panel, null);
  const out = panel.rows(lines, siblings, null, true, panel.viewport, -1, {});
  assert.equal(activeAt, -1);
  assert.equal(out.length, 1);
  const [row] = out;
  assert.equal(row[0].file, "mods/workspace-chrome/pin.svg");
  assert.deepEqual(row.flat(Infinity).filter(Boolean), ["atlas"]);
  assert.equal(row.tip, "Choose a checkout of demo/atlas");
  // The hovered row's inline actions, by their tooltips.
  const byTip = (tip) => [...nodes(row)].find((button) => button.tip === tip && Object.hasOwn(button, "click"));
  const cx = { stop_propagation() {} };
  for (const target of [row, byTip("New session in a checkout…"), byTip("New worktree…")]) target.click(null, cx);
  const props = { repo: "demo/atlas", path: main };
  assert.deepEqual(app.overlays.map((o) => [o.mod, o.props.repo, o.props.path, o.props.step]), [
    ["repo-start", props.repo, props.path, undefined], ["repo-start", props.repo, props.path, undefined], ["repo-start", props.repo, props.path, "branch"],
  ]);
});

await testAsync("a sidebar reloaded before its pins helper retries startup once without a hover", async () => {
  const { exec } = globalThis.herdrStandIn;
  app.home = home;
  try {
    for (const installed of [true, false]) {
      const data = new StartData(), cx = context();
      let calls = 0;
      cx.sleep = async () => {};
      globalThis.herdrStandIn.exec = async () => ++calls === 1 || !installed
        ? { code: 1, stderr: "unknown data request" }
        : { code: 0, stdout: `demo/atlas\tatlas\t${main}\t1\n` };
      data.refreshPins(cx);
      await cx.settle();
      data.refreshPins(cx);
      await cx.settle();
      assert.equal(calls, 2);
      assert.deepEqual(data.pins, installed ? [atlasPin] : undefined);
    }
  } finally {
    globalThis.herdrStandIn.exec = exec;
  }
});

await testAsync("pin writes refresh the sidebar without overlapping scans, stale results or retries on every render", async () => {
  const data = new StartData(), popup = new RepoStart(), cx = context();
  const initial = Promise.withResolvers();
  const { exec } = globalThis.herdrStandIn;
  app.home = home;
  const updated = [
    `demo/atlas\tatlas\t${main}\t1`, `demo/setup\tsetup\t${setup}\t0`, "bad\tbad\t/\t1",
    "demo/other\tother\trelative\t1", `demo/dotfiles\tdotfiles\t${home}/.dotfiles\t1`,
    `other/dotfiles\tdotfiles\t${home}/.dotfiles\t1`,
  ].join("\n");
  const replies = [initial.promise, { code: 0, stdout: updated }, { code: 1, stdout: "" }, { code: 0, stdout: "" }];
  const scans = [];
  globalThis.herdrStandIn.exec = (command, args) => {
    assert.equal(command, "zsh");
    if (args[2] === "pin") return Promise.resolve({ code: 0, stdout: "demo/atlas\n" });
    assert.deepEqual(args, ["-f", `${home}/.local/bin/workbench-data.zsh`, "pins"]);
    scans.push(data.pins);
    return Promise.resolve(replies.shift());
  };
  try {
    data.refreshPins(cx);
    const repos = [{ ...atlasPin, label: "atlas", pinned: false }];
    Object.assign(popup, { step: "repos", at: 0, filters: { repos: { value: () => "", focus() {} } }, pendingPins: new Set(), repoOrder: repos, lists: { repos } });
    popup.updateChoices();
    const pin = popup.pinButton(0, popup.rows[0], {});
    assert.match(pin.tip, /Spaces.*Ctrl-S/);
    assert.equal(pin.label, pin.tip);
    const write = context();
    // A closed popup cancels its own tasks. The write and notification must survive Esc.
    const keys = {
      ...write, stop_propagation() {},
      spawn(fn, options) {
        return write.spawn((cx) => app.closed !== "popup" || options?.owner === null ? fn(cx) : undefined);
      },
    };
    popup.trail = [];
    popup.onKey({ keystroke: "ctrl-s" }, keys);
    popup.onKey({ key: "escape" }, keys);
    await write.settle();
    assert.ok(app.requests["repo-start.pinsChanged"]);
    data.refreshPins(cx);
    assert.equal(scans.length, 1);
    initial.resolve({ code: 0, stdout: `demo/setup\tsetup\t${setup}\t1\n` });
    await cx.settle();
    assert.deepEqual(scans, [undefined, undefined], "a pin write during discovery discards the stale list before a second scan");
    assert.deepEqual(data.pins, [atlasPin, { key: "demo/dotfiles", path: `${home}/.dotfiles` }]);
    const pins = data.pins;
    data.refreshPins(cx, true);
    await cx.settle();
    assert.equal(scans.length, 2, "hovering while fresh does not scan again");
    data.pinsAt -= 60_000;
    data.refreshPins(cx, true);
    await cx.settle();
    assert.equal(data.pins, pins, "a failed refresh keeps the last good list");
    data.refreshPins(cx, true);
    await cx.settle();
    assert.equal(scans.length, 3);
    data.pinsAt -= 60_000;
    data.refreshPins(cx, true);
    await cx.settle();
    assert.deepEqual(data.pins, [], "a later hover picks up an unpin in the shell");
  } finally {
    globalThis.herdrStandIn.exec = exec;
  }
});

test("the popup starts local sessions with the installed workbench and remote rows use the remote command", () => {
  app.home = home;
  app.runs = [];
  const panel = new RepoSpaces(), cx = context();
  // A popup starts one space, so each start gets its own.
  const popup = (more = {}) => Object.assign(new RepoStart(), { target: { folder: main }, rows: [{ profile: { id: "team1" } }, { action: "saved" }] }, more);
  popup().choose(0, cx);
  popup().choose(1, cx);
  popup({ step: "continue", session: { target: "/h/a.jsonl" } }).choose(0, cx);
  panel.placeActions({ path: "/remote", machine: "box", label: "remote" }).new.start();
  const script = `${home}/.local/bin/workbench`;
  assert.deepEqual(app.runs, [
    ["space.new", { folder: main, machine: "", argv: [script, "--here", "--start", "team1"] }],
    ["space.new", { folder: main, machine: "", argv: [script, "--here"] }],
    ["space.new", { folder: main, machine: "", argv: [script, "--here", "--session", "/h/a.jsonl", "--config", `${home}/.claude-team1`] }],
    ["space.new", { folder: "/remote", machine: "box", argv: ["workbench", "--here"] }],
  ]);
});

// Initialize the list without starting its background tasks.
function panelOf(copyId = "c1") {
  const panel = new RepoSpaces();
  panel.init({}, {
    focus_handle: () => ({ focus() {}, is_focused: () => false, release() { this.released = true; } }),
    timer: { every() {} }, spawn() {},
  });
  panel.sessions = new SessionHistory(copyId);
  return panel;
}

function* nodes(row) {
  if (!Array.isArray(row)) return;
  yield row;
  for (const child of row) yield* nodes(child);
  if (row.popup) yield* nodes(row.popup);
}
const getRow = (tree, id) => [...nodes(tree)].find((r) => r.id === id);
const images = (row) => [...nodes(row)].filter((x) => typeof x.file === "string").map((x) => x.file.split("/").at(-1).slice(0, -4));
const drawPanel = () => Object.assign(panelOf(), {
  startData: { pins: [], refreshPins() {} }, folded: new Set(), herds: new Set(), eyes: new Set(),
  scroll: { scroll_to_item() {}, offset: () => ({ y: 0 }), viewport_size: () => ({ height: 0 }) },
  engine: { git: new Map(), show() {} },
});

function frameContext(events) {
  const timers = new Set();
  const cx = {
    ...events,
    timer: { after(ms, fn) {
      const task = { ms, fn, cancel: () => timers.delete(task) };
      timers.add(task);
      return task;
    } },
  };
  const tick = (ms = Infinity) => {
    for (const task of [...timers]) if (task.ms <= ms && timers.delete(task)) task.fn(cx);
  };
  return { cx, tick };
}

await testAsync("a long sidebar keeps all tab stops, labels, menus and saved tracking while only drawing nearby rows", async () => {
  const list = Array.from({ length: 200 }, (_, n) => agent(`Task ${n}`, main, { active: n === 150 }));
  list.push(agent("Another", setup));
  const [{ group }, { group: last }] = run(list);
  const panel = drawPanel();
  panel.agents = [];
  panel.sessions.refresh = () => { panel.sessions.staleAt = Infinity; };
  const place = group.places[0];
  panel.eyes.add(place.key);
  const saved = savedSessions(`x\t0194\tcodex\tcodex\t5m\t${main}\tHistory`);
  panel.sessions.saved.set(place.key, { list: saved, at: Date.now(), live: liveSessionKey(place.entries) });
  panel.folded.add(last.key);
  let focused, reads = 0, notifications = 0, height = 78, y = 0, visible = true;
  const requests = [];
  const { cx, tick } = frameContext({
    notify() { notifications++; }, stop_propagation() {},
    focus_handle: () => handle(Symbol()),
  });
  const handle = (id) => ({ is_focused: () => id === focused, focus: () => { focused = id; }, release() {} });
  panel.focus.menuFocus = handle("menu");
  panel.scroll = { offset: () => ({ y }), viewport_size: () => ({ height }), scroll_to_item: (i) => requests.push(i) };
  const sessions = place.entries.map((e) => e.id);
  const keys = [group.id, place.id, ...sessions, `saved-${place.key}-codex-0194`, last.id, `summary-${last.id}`];
  for (const id of keys) panel.focus.handles.set(id, handle(id));
  app.zoom = 1.5;
  const draw = () => panel.render(cx);
  const scroller = (tree) => [...nodes(tree)].find((el) => el.scroll === panel.scroll);
  const paint = (tree, id) => images(getRow(tree, id)).length > 0;
  await withStandIn("home", () => home, () => withStandIn("spaces", () => list.map((x) => x.s), () =>
    withStandIn("panes", () => list.flatMap((x) => x.ps), () => withStandIn("window", () => ({ visible }), () =>
      withStandIn("layout", () => { reads++; return { children: [{ id: "sidebar", size: { px: 300 } }] }; }, () => {
        let tree = draw();
        assert.ok(images(tree).length < 110, "the first frame bounds row contents before measuring");
        assert.deepEqual(requests, [152]);
        assert.equal(scroller(tree).length, 204);
        assert.deepEqual(panel.focus.listed, keys);
        assert.ok(Number.isFinite(panel.sessions.staleAt));
        assert.equal(getRow(tree, sessions[70]).tabIndex, 0);
        assert.match(getRow(tree, sessions[70]).label, /Task 70/);
        assert.match(getRow(tree, keys.at(-1)).label, /Show waiting/);
        assert.ok(!paint(tree, sessions[70]));
        tree.resize({ width: 450 }, cx);
        y = 150 * 26;
        scroller(tree).resize({ height: 117 }, cx);
        tick();
        tree = draw();
        assert.ok(paint(tree, sessions[150]));
        assert.ok(!paint(tree, sessions[0]));
        assert.ok(images(tree).length < 40);
        assert.equal(reads, 1);
        assert.deepEqual(requests, [152]);
        const before = notifications;
        scroller(tree).hovered(true, cx);
        tick();
        assert.equal(notifications, before, "unchanged positions do not repaint");
        scroller(tree).wheel({}, cx);
        y = 70 * 26 + 3;
        tick(16);
        assert.ok(notifications > before, "a wheel jump takes priority over a pending hover check");
        scroller(tree).hovered(false, cx);
        tree = draw();
        assert.ok(paint(tree, sessions[71]));
        assert.ok(!paint(tree, sessions[150]));
        focused = sessions[70];
        tree.keyDown({ keystroke: "tab" }, cx);
        tree = draw();
        getRow(tree, focused).keyDown({ keystroke: "shift-f10" }, cx);
        assert.ok(getRow(draw(), `menu-${sessions[70]}`));
        tree.move({ pressed_button: "left" }, cx);
        y = 0;
        tick();
        tree = draw();
        assert.ok(paint(tree, sessions[0]));
        assert.ok(getRow(tree, `menu-${sessions[70]}`), "scrolling preserves the menu anchor");
        panel.closeMenu(cx);
        focused = keys.at(-1);
        tree.keyUp({ keystroke: "shift-tab" }, cx);
        tick();
        tree = draw();
        assert.equal(requests.at(-1), 203, "a folded count shares its parent's direct child index");
        assert.equal(getRow(tree, focused).focusHandle, panel.focus.handles.get(focused));
        panel.pressed = last.id;
        panel.over = group.id;
        tree = draw();
        assert.equal(getRow(tree, group.id).at(-1).height, 2);
        panel.pressed = panel.over = null;
        focused = null;
        tick();
        visible = false;
        const hidden = notifications;
        list[150].s.active = false;
        list[90].s.active = true;
        draw();
        y = 90 * 26;
        tick();
        assert.equal(notifications, hidden);
        visible = true;
        draw();
        tick();
        tree = draw();
        assert.ok(paint(tree, sessions[89]), "returning to a visible window reads the new scroll position without a wheel event");
        focused = sessions[180];
        tree.resize({ width: 285 }, cx);
        tree = draw();
        tick();
        tree = draw();
        assert.equal(scroller(tree).length, 201);
        assert.equal(requests.at(-1), 90, "a disappearing tab stop cannot cancel the rail's reveal");
        assert.match(getRow(tree, "space-Task 0").label, /^1\. Task 0/);
        assert.ok(!paint(tree, "space-Task 0"));
        assert.ok(images(tree).length < 40);
        height = 520;
        scroller(tree).resize({ height: 780 }, cx);
        tick();
        assert.ok(paint(draw(), "space-Task 108"));
      })))));
  delete app.zoom;
});

test("the seven session states use Lucide, a fixed dot and the same folded state at each level", () => {
  for (const [s, glyph, dot, color] of [
    [agent("Review", main, { status: "blocked" }), "message-square-warning", "blocked", "#F14C4C"],
    [agent("Review", main, { status: "done" }), "circle-check", "done", "#23D18B"],
    [agent("Review", main, { status: "working" }), "activity", "working", "#BD93F9"],
    [agent("Review", main, { status: "idle" }), "moon", "idle", "#A6A7AA"],
    [agent("Review", main), "circle-help", "unreported", "#A6A7AA"],
    [space("Shell", [[{ cwd: main }]]), "square-terminal", "unreported", "#A6A7AA"],
    [space("Space", [], { folder: main }), "panels-top-left", "unreported", "#A6A7AA"],
  ]) {
    const panel = drawPanel();
    const [{ group }] = run([s]);
    const [place] = group.places;
    const session = panel.sessionRow(place.entries[0], place, 2, true, null, {});
    assert.deepEqual(images(session), [glyph, `dot-${dot}`]);
    assert.deepEqual(images(panel.repoRow(group, false, {})), ["chevron-down", "folder", "ellipsis"]);
    panel.folded = new Set([group.key, place.key]);
    for (const row of [session, panel.repoRow(group, false, {}), panel.placeRow(place, 1, group.key, false, {})]) {
      const [icon, point] = [...nodes(row)].filter((x) => typeof x.file === "string" && images(x).some((n) => n === glyph || n === `dot-${dot}`));
      assert.deepEqual([row.height, icon.pxSize, point.pxSize, icon.color], [26, 12, 12, color]);
      for (const x of [icon, point]) assertSpacesIcon(x.file);
      assert.equal(row.tip.includes("Done, unread"), dot === "done");
    }
  }
  const [{ group }] = run([space("Shell", [[{ cwd: main }]]), space("Space", [], { folder: main })]);
  const panel = drawPanel();
  panel.folded.add(group.key);
  assert.ok(images(panel.repoRow(group, false, {})).includes("circle-help"));
  const idle = sidebar([], [], [], [setupPin]).items[0].group;
  assert.ok(!images(panel.repoRow(idle, false, {})).some((name) => name.startsWith("dot-")));
});

test("a shell keeps its terminal icon beside the status of its children", () => {
  const shell = space("Shell", [[{ cwd: main }]]);
  const child = { address: "worker", parent: "Shell-t0", state: "live", status: "working" };
  const [{ group }] = run([shell], [child]);
  const [place] = group.places;
  const panel = drawPanel();
  const session = panel.sessionRow(place.entries[0], place, 2, true, null, {});
  assert.deepEqual(images(session), ["square-terminal", "activity", "chevron-down", "dot-unreported"]);
  const [mixed] = run([shell], [{ ...child, status: null }]);
  panel.folded.add(mixed.group.key);
  assert.ok(images(panel.repoRow(mixed.group, false, {})).includes("circle-help"));
});

test("long titles, deep children, the focused menu and Git controls keep the state slots at every width", () => {
  const title = "Restore the last filter for each workspace | main";
  const workers = Array.from({ length: 100 }, (_, n) => ({
    address: `k${n}`, parent: n ? `k${n - 1}` : `${title}-t0`, name: "Review", state: "live", status: n === 99 ? "error" : "idle",
  }));
  const lead = agent(title, main, { status: "working" });
  lead.ps[0].program.icon = "icons/claude.svg";
  workers.at(-1).program = { name: "Antigravity", icon: "icons/antigravity.svg" };
  const [{ group }] = run([lead, ...Array.from({ length: 99 }, (_, i) => agent(`s${i}`, main))], workers);
  const [place] = group.places;
  const [e] = place.entries;
  const panel = drawPanel();
  panel.engine.git.set(main, { branch: "main", upstream: "origin/main", ahead: 3, behind: 2, dirty: true });
  Object.assign(panel.engine, { prOf: () => null, net: new Map(), busy: new Set(),
    actionsOf: () => assert.fail("an idle checkout does not build menu actions during redraw") });
  panel.alertTip = () => "Fetch failed";
  panel.folded.add(place.key);
  panel.focus.handles.set(e.id, { is_focused: () => true });
  panel.focus.keyboard = true;
  for (const width of [200, 268, 299, 300, 320, 400]) {
    globalThis.sidebarWidth = width;
    panel.render({ timer: { after() {} } });
    panel.hovered = place.id;
    const row = panel.placeRow(place, 1, group.key, sidebarLayout(width).inline, {});
    for (const name of ["git-branch", "message-square-warning", "triangle-alert", "dot-blocked"]) assert.ok(images(row).includes(name), name);
    assert.deepEqual(images(row).slice(-2), ["dot-blocked", "ellipsis"]);
    assert.equal(images(row).includes("plus"), width >= 300);
    assert.equal(images(row).includes("square-pen"), width < 300);
    assert.equal(row.flat(Infinity).includes("↑3"), width < 300);
    assert.ok(row.flat(Infinity).includes("99+") && row.tip.includes("100 sessions") && row.label.includes("100 sub-agents"));
    const session = panel.sessionRow(e, place, 2, true, null, {});
    assert.deepEqual(images(session), ["activity", "claude", "message-square-warning", "chevron-down", "dot-working", "ellipsis"]);
    assert.ok(session.tip.includes(title) && session.label.includes("100 sub-agents"));
    assert.ok([...nodes(session)].some((el) => Array.isArray(el.popup) && el.popup.flat(Infinity).includes(session.tip)), "the keyboard shows the full detail too");
    assert.ok(!Object.hasOwn(session, "fillColor"), "focus does not select");
    const deep = panel.kidRow(e.kids.at(-1), 2, false, {});
    assert.ok(deep.tip.includes("Error") && deep.tip.includes(main));
    assert.ok([...nodes(deep)].length < 24, "only the last few tree lines fit");
    assert.deepEqual(images(deep), ["message-square-warning", "antigravity", "dot-blocked"]);
  }
});

test("a single drag sends one move even in a long list with offline neighbours", () => {
  for (const size of [17, 200]) {
    const ids = Array.from({ length: size }, (_, i) => "space-" + i);
    const panel = panelOf();
    app.runs = [];
    panel.follow(ids, [...ids.slice(1), ids[0]]);
    assert.deepEqual(app.runs, [["space.move", { id: ids[0], index: size }]]);
  }
  const order = ["offline", "A", "B", "C", "D", "other"];
  assert.deepEqual(moves(order, ["offline", "B", "C", "D", "A", "other"]), [{ id: "A", index: 5 }]);
  assert.deepEqual(moves(order, ["offline", "D", "A", "B", "C", "other"]), [{ id: "D", index: 2 }]);
});

await testAsync("an offline machine keeps its space number while local drag order reaches Herdr", async () => {
  const list = [agent("First", main), agent("Second", setup), agent("stale", "/r", { machine: "dev" }), agent("Last", "/r", { machine: "box" })];
  const panel = drawPanel();
  panel.sessions.refresh = () => {};
  globalThis.sidebarWidth = 199;
  storage.set("repos.order", JSON.stringify(["repo-demo/setup", "repo-demo/atlas"]));
  app.runs = [];
  await withStandIn("home", () => home, () => withStandIn("machines", () => [{ name: "dev", layout: "unavailable" }], () =>
    withStandIn("spaces", () => list.map((x) => x.s), () => withStandIn("panes", () => list.flatMap((x) => x.ps), () => {
      const tree = panel.render({ timer: { after() {} } });
      assert.deepEqual(app.runs, [["space.move", { id: "Second", index: 1 }]]);
      assert.match(getRow(tree, "space-Second").tip, /^1\. Second/);
      assert.equal(getRow(tree, "space-stale"), undefined);
      assert.match(getRow(tree, "space-Last").tip, /^4\. Last/);
    }))));
  storage.delete("repos.order");
});

await testAsync("rail and list use the reports on ready machines and never infer reasons from prose", async () => {
  const local = agent("Install", main, { status: "blocked" });
  const remote = agent("dev/t", "/r", { machine: "dev", status: "done" });
  const slots = [{ name: null, layout: "ready" }, { name: "dev", layout: "loading" }];
  const raw = { address: "Install-t0", state: "live", report: { state: "blocked", kind: "auth", message: "Rate limit. Retry in 10s" } };
  const jobs = [raw, { address: "dev/helper", parent: raw.address, status: "error", state: "live" }];
  const report = { address: raw.address, since: Date.now() - 47 * 60000, status: "blocked" };
  const panel = drawPanel();
  panel.sessions.refresh = () => {};
  const draw = (w) => { globalThis.sidebarWidth = w; return panel.render({ timer: { after() {} } }); };
  await withStandIn("machines", () => slots, () => withStandIn("agents", () => [report], () =>
    withStandIn("spaces", () => [local.s, remote.s], () => withStandIn("panes", () => [...local.ps, ...remote.ps], () =>
      withStandIn("terminals", () => jobs, () => {
        for (const [kind, expected] of [["auth", "Sign-in required"], ["permission", "Permission needed"], ["question", "Question"], ["retry", ""]]) {
          raw.report.kind = kind;
          const row = getRow(draw(268), "session-Install-p0");
          assert.ok(row.tip.includes(expected) && row.label.includes("47m"));
          assert.doesNotMatch(row.tip, /Rate limit|Retry/);
        }
        report.since = null;
        for (const layout of ["loading", "unavailable", "ready"]) {
          slots[1].layout = layout;
          for (const width of [199, 200]) {
            const tree = draw(width);
            const rail = width === 199;
            const row = getRow(tree, rail ? "space-Install" : "session-Install-p0");
            assert.doesNotMatch(row.label, /47m|<1m/);
            if (rail) assert.ok(row.flat(Infinity).includes("1") && images(row).includes("dot-blocked"));
            const machine = getRow(tree, "machine-dev");
            assert.equal(Boolean(machine), layout !== "ready");
            if (machine) assert.match(machine.label, layout === "loading" ? /dev.*Loading/ : /dev.*Unavailable/);
            assert.equal(Boolean(getRow(tree, rail ? "space-dev/t" : "session-dev/t-p0")), layout === "ready");
            assert.ok(getRow(tree, "waiting").tip.includes(layout === "ready" ? "2 blocked" : "1 blocked"));
          }
        }
        local.ps[0].status = "working";
        raw.report.kind = "question";
        const rail = draw(199);
        assert.deepEqual(images(getRow(rail, "space-Install")), ["message-square-warning", "dot-blocked"], "live child overrides working on its space");
        const full = draw(300);
        assert.doesNotMatch(getRow(full, "session-Install-p0").label, /Question/);
        assert.deepEqual(images(getRow(full, "waiting")), ["dot-blocked", "dot-done", "arrow-right"]);
        assert.ok(images(full).includes("layers"));
      })))));
});

test("R2 keeps four sessions and three sub-agents at every fold, even with history open", () => {
  const branch = "feat/saved-filters";
  const checkout = `${atlas}/feat-saved-filters`;
  const review = agent("Review settings", main, { status: "done" });
  const sessions = [
    agent("Restore search", main, { status: "working" }), review,
    agent("Fix keyboard focus", checkout, { branch, status: "idle" }),
    agent("Add pinned filters", checkout, { branch, status: "working" }),
  ];
  const request = { address: "migration", parent: "fixtures", state: "live", name: "Approve migration", status: "error" };
  const workers = [
    request,
    { address: "fixtures", parent: "Restore search-t0", state: "live", name: "Check fixtures", status: "working" },
    { address: "types", parent: "Restore search-t0", state: "live", name: "Check type names", status: "done" },
    { address: "old", parent: "fixtures", state: "exited", status: "error" },
  ];
  app.runs = [];
  for (const [raw, read, winner, blocked, done, working, idle] of [
    ["error", "done", "blocked", 1, 1, 3, 2],
    ["working", "done", "done", 0, 1, 4, 2],
    ["working", "idle", "working", 0, 0, 4, 3],
  ]) {
    request.status = raw;
    review.ps[0].status = read;
    const original = structuredClone([sessions, workers]);
    const { items, waiting } = sidebar(sessions, workers);
    const { group } = items[0];
    const [primary, other] = group.places;
    const lead = primary.entries[0];
    assert.deepEqual(lead.kids.map((k) => [k.title, k.depth]), [["Check fixtures", 0], ["Approve migration", 1], ["Check type names", 0]]);
    assert.deepEqual([lead.status, lead.kidStatus], ["working", raw === "error" ? "blocked" : "working"]);
    const panel = Object.assign(panelOf(), { agents: [], engine: { git: new Map() }, eyes: new Set([primary.key]) });
    const list = savedSessions(`x\t0194\tcodex\tcodex\t5m\t${main}\tHistory`);
    panel.sessions.saved.set(primary.key, { list, at: Date.now(), live: liveSessionKey(primary.entries) });
    for (const [folded, hidden, length] of [[[], [], 11], [[], [lead.id], 8], [[primary.key, other.key], [], 3], [[group.key], [], 1]]) {
      panel.folded = new Set(folded);
      panel.herds = new Set(hidden);
      const { out } = orderedRows(items, panel, null, (x) => panel.sessions.loadSaved(x, context()));
      assert.equal(out.length, length);
      assert.deepEqual([group.count, group.subagents, group.status], [4, 3, winner]);
      assert.deepEqual(group.places.map((p) => [p.count, p.subagents, p.status]), [[2, 3, winner], [2, 0, "working"]]);
      assert.deepEqual(group.totals, { blocked, done, working, idle, unreported: 0 });
      assert.deepEqual(waiting, [["blocked", blocked], ["done", done]].filter(([, n]) => n));
      const choices = sessionsIn(items);
      assert.deepEqual(sessionCounts(choices), { all: 5, blocked, running: working, completed: 1 });
      assert.deepEqual(choices.map(({ row, state }) => [row.title, state]), [
        ["Restore search", "running"], ["Check fixtures", "running"], ["Approve migration", raw === "error" ? "blocked" : "running"],
        ["Check type names", "completed"], ["Add pinned filters", "running"],
      ]);
    }
    assert.deepEqual([sessions, workers], original);
    assert.deepEqual(app.runs, [], "drawing the summary never visits a result");
  }
});

test("a kept descendant counts once, even before its parent, with a missing pane report and duplicate live records", () => {
  const sessions = [agent("Kept", main), agent("A", main), agent("B", main)];
  const kept = { address: "Kept-t0", parent: "child", state: "live", status: "error" };
  const workers = [kept, { address: "child", parent: "A-t0", state: "live" }, kept];
  const { items, rows } = sidebar(sessions, workers, ["session-B-p0", "session-A-p0"], [setupPin]);
  const [{ group }, { group: empty }] = items;
  assert.deepEqual(rows.map((r) => [r.terminal, r.status]), [["B-t0", null], ["A-t0", null], ["child", null], ["Kept-t0", null]]);
  assert.deepEqual([group.count, group.subagents, group.status, group.totals.unreported], [2, 2, null, 4]);
  assert.deepEqual([empty.count, empty.subagents, empty.status, empty.totals.unreported], [0, 0, null, 0]);
  assert.deepEqual(sessionsIn(items), [], "a kept pane with no report overrides its terminal");
  assert.deepEqual(sessionCounts(sessionsIn(items)), { all: 0, blocked: 0, running: 0, completed: 0 });
});

test("Sessions keeps a live completion across reads but never treats the unread flag as proof of completion", () => {
  const review = agent("Review", main);
  const raw = { address: "Review-t0", state: "live", status: "done" };
  for (const [status, visible, expected] of [
    ["done", "done", "completed"], ["done", "idle", "completed"], ["working", "working", "running"],
    ["blocked", "blocked", "blocked"], ["idle", "done", null], ["idle", "idle", null], [null, "done", null],
  ]) {
    raw.status = status;
    review.ps[0].status = visible;
    const report = { address: raw.address, status: visible, since: Date.now() - 6 * 60000 };
    const { items, waiting } = build([review.s], review.ps, [raw], home, [], [], [report]);
    assert.deepEqual(sessionsIn(items).map(({ state, ageText }) => [state, ageText]), expected ? [[expected, "6m"]] : []);
    assert.deepEqual(waiting, visible === "done" || visible === "blocked" ? [[visible, 1]] : []);
  }
});

test("Sessions follows project order and keeps each child's own checkout, reason and activation route once", () => {
  const kept = agent("Kept", feat, { branch: "feat/x", status: "idle", active: true });
  const lead = agent("Lead", main, { status: "working" });
  const other = agent("Other", setup, { status: "blocked" });
  const child = { address: "worker", parent: "Lead-t0", state: "live", status: "blocked", cwd: setup, report: { state: "blocked", kind: "auth" } };
  const grandchild = { address: "Kept-t0", parent: "worker", state: "live", status: "done" };
  const list = () => sidebar([kept, lead, other], [grandchild, child, grandchild], ["repo-demo/setup", "repo-demo/atlas"]);
  const { items, shown } = list();
  const choices = sessionsIn(items);
  assert.deepEqual(choices.map(({ row, state, checkout }) => [row.title, state, checkout]), [
    ["Other", "blocked", "setup › main"], ["Lead", "running", "atlas › main"],
    ["worker", "blocked", "setup › main"], ["Kept", "completed", "atlas › feat/x"],
  ]);
  const [, , worker, result] = choices;
  assert.equal(worker.reason, "Sign-in required");
  assert.equal(worker.row.pane, null);
  assert.equal(worker.key, waitingIn(items[1].group)[0].key);
  assert.equal(result.row, shown);
  assert.equal(result.row.depth, 1);
  assert.match(result.path, /Lead \/ worker$/);
  child.parent = "Other-t0";
  assert.ok(!sessionsIn(list().items).some(({ key }) => key === result.key));
});

test("Sessions keeps Spaces' owner labels for matching repository and checkout names", () => {
  const fork = agent("Fork", `${src}other/atlas/main`, { status: "working" });
  fork.ps[0].title = "Review";
  const items = run([agent("Review", main, { status: "working" }), fork]);
  assert.deepEqual(sessionsIn(items).map((item) => item.checkout), ["demo/atlas › main", "other/atlas › main"]);
});

test("Sessions keeps the children of a shell beside another agent without listing the shell", () => {
  const mixed = space("Mixed", [[{ cwd: main, agent: true, status: "working" }, { cwd: main }]]);
  const child = { address: "worker", parent: "Mixed-t1", state: "live", status: "blocked" };
  const { items, waiting } = sidebar([mixed], [child]);
  assert.deepEqual(sessionsIn(items).map(({ row, state }) => [row.terminal, state]), [["Mixed-t0", "running"], ["worker", "blocked"]]);
  assert.deepEqual(waiting, [["blocked", 1]]);
});

test("Sessions includes owners when only a sub-agent uses the other repository", () => {
  const lead = agent("Lead", main, { status: "working" });
  const child = { address: "worker", parent: "Lead-t0", state: "live", status: "working", cwd: `${src}other/atlas/main` };
  const items = run([lead], [child]);
  assert.deepEqual(sessionsIn(items).map((item) => item.checkout), ["demo/atlas › main", "other/atlas › main"]);
});

test("a local child of a remote session uses its own machine and checkout", () => {
  const remote = agent("dev/task", "/r", { machine: "dev", status: "working" });
  const child = { address: "child", parent: "dev/task-t0", state: "live", status: "working", machine: null, cwd: main };
  const choices = sessionsIn(run([remote], [child]));
  assert.deepEqual(choices.map((item) => item.checkout), ["dev › /r", "atlas › main"]);
});

test("Sessions excludes shell, closed and offline terminals and keeps ready remote agents", () => {
  const remote = agent("dev/task", "/r", { machine: "dev", status: "working" });
  const shell = space("Shell", [[{ cwd: main, status: "idle" }]]);
  const exited = agent("Closed", main, { status: "working" });
  const list = [shell, exited, remote];
  const terminals = [
    { address: "Shell-t0", state: "live", status: "done", program: { shell: true } },
    { address: "Closed-t0", state: "exited", status: "working" },
    { address: "dev/helper", machine: "dev", parent: "Shell-t0", state: "live", status: "working" },
  ];
  for (const layout of ["loading", "unavailable", "ready"]) {
    const ready = readyRows([{ name: "dev", layout }], list.map((x) => x.s), list.flatMap((x) => x.ps), terminals, []);
    const { items } = build(ready.spaces, ready.panes, ready.terminals, home);
    assert.deepEqual(sessionsIn(items).map(({ row, checkout }) => [row.terminal, checkout]),
      layout === "ready" ? [["dev/helper", "dev"], ["dev/task-t0", "dev › /r"]] : []);
  }
});

// Paint a second frame after the host gives new rows their keyboard handles.
async function sessionsPanel(list, terminals, check) {
  const panel = drawPanel();
  let focused;
  const { cx, tick } = frameContext({
    ...context(), stop_propagation() {},
    focus_handle: () => {
      const handle = { focus() { focused = handle; }, is_focused: () => focused === handle, release() {} };
      return handle;
    },
  });
  panel.sessions.refresh = () => {};
  panel.scroll.scroll_to_item = (index) => { panel.scroll.at = index; };
  panel.viewFocus = cx.focus_handle();
  panel.filterFocus = cx.focus_handle();
  const draw = (width = globalThis.sidebarWidth, beforeTick) => {
    globalThis.sidebarWidth = width;
    const frame = panel.render(cx);
    // GPUI drops focus as soon as the focused element unmounts.
    if (focused && ![...nodes(frame)].some((el) => el.focusHandle === focused)) focused = null;
    beforeTick?.(frame);
    tick(0);
    return panel.render(cx);
  };
  const key = (row, key) => row.keyDown({ key, keystroke: key }, cx);
  const click = (row) => row.click(null, cx);
  globalThis.sidebarWidth = 320;
  app.runs = [];
  app.overlays = [];
  await withStandIn("home", () => home, () => withStandIn("spaces", () => list.map((x) => x.s), () =>
    withStandIn("panes", () => list.flatMap((x) => x.ps), () => withStandIn("terminals", () => terminals, () =>
      check({ panel, cx, draw, tick, key, click })))));
}

const mac = () => ({ platform: "macos", visible: true });
await testAsync("Search or run opens one combined popup in either window mode without advertising the palette shortcut", () => {
  const win = { ...mac(), titlebar: "none" };
  return withStandIn("window", () => win, () => sessionsPanel([], [], async ({ draw, click }) => {
    const top = new RepoSpaces();
    // Only the list gets focus handles, timers and command listeners.
    await withStandIn("props", () => ({ part: "top" }), () => top.init({}, {}));
    for (const [platform, fullscreen, inHeader] of [["macos", false, false], ["macos", true, true], ["linux", false, true]]) {
      Object.assign(win, { platform, fullscreen });
      for (const width of [320, 160, 159]) {
        const list = draw(width), header = top.render({});
        assert.equal(Boolean(getRow(list, "repo-search")), !inHeader && width >= 160);
        assert.equal(Boolean(getRow(header, "repo-search")), inHeader && width >= 160);
        if (width < 160) continue;
        const button = getRow(inHeader ? header : list, "repo-search");
        assert.deepEqual(button.flat(Infinity), ["Search or run"]);
        assert.equal(button.label, "Search or run");
        assert.equal(typeof button.ring, "function");
        click(button);
        assert.deepEqual(app.overlays.splice(0), [{ mod: "repo-start", kind: "popup", width: 420, height: 440, props: { step: "search" } }]);
        assert.deepEqual(app.runs, []);
      }
    }
    top.close();
  }));
});

await testAsync("the header keeps the window buttons clear and folds, restores or hides the sidebar", async () => {
  const win = { ...mac(), titlebar: "none" };
  const top = new RepoSpaces();
  const requests = app.requests;
  app.requests = { layout: "workbench" };
  app.runs = [];
  try {
    await withStandIn("props", () => ({ part: "top" }), () => top.init({}, {}));
    await withStandIn("window", () => win, () => {
      const toggle = (width) => {
        globalThis.sidebarWidth = width;
        return getRow(top.render({}), "sheet-sidebar-toggle");
      };
      const press = (width, label) => {
        const button = toggle(width);
        assert.deepEqual([button.label, button.tip, button.pxSize], [label, label, 26]);
        assert.deepEqual(images(button), ["sidebar"]);
        const cx = { stop_propagation() {} };
        button.click(null, cx);
        return app.runs.splice(0);
      };
      assert.deepEqual(press(365, "Fold sidebar"), [["layout.resize", { id: "sidebar", px: 76 }]]);
      assert.equal(toggle(76), undefined);
      win.titlebar = "system";
      assert.deepEqual(press(76, "Expand sidebar"), [["layout.resize", { id: "sidebar", px: 365 }]]);
      app.sidebarButton = "hide";
      assert.deepEqual(press(199, "Expand sidebar"), [["layout.resize", { id: "sidebar", px: 365 }]]);
      assert.deepEqual(press(200, "Hide sidebar"), [["layout.hide", { id: "sidebar" }], ["layout.show", { id: "sheet-left-margin" }]]);
      win.fullscreen = true;
      assert.equal(toggle(76).label, "Expand sidebar");
    });
    top.close();
  } finally {
    app.requests = requests;
    delete app.sidebarButton;
  }
});

const searchHit = (key, extra = {}) => ({
  key, id: key, name: "Test coverage", tool: "codex", profile: "codex-reserve", cwd: main,
  time: 1, count: 2, role: "user", at: 17, excerpt: "Add test cases", ...extra,
});
const searchPage = (rows, more = false) => ({
  rows, more, counts: { all: rows.length, running: 0, blocked: 0, completed: 0 },
});
async function searchPanel(query, check, list = []) {
  const calls = [];
  const exec = async (file, args) => {
    assert.equal(file, home + "/.local/bin/workbench-search");
    const request = JSON.parse(args[0]);
    calls.push(request);
    const data = request.op === "refresh" ? {} : await query(request);
    return { code: 0, stdout: JSON.stringify(data) };
  };
  return withStandIn("window", mac, () => withStandIn("exec", exec, () => sessionsPanel(list, [], (panel) => {
    const { draw, click } = panel;
    assert.equal(getRow(draw(), "session-search"), undefined);
    click(getRow(draw(), "view-sessions"));
    const input = getRow(draw(), "session-query")?.state;
    assert.ok(input);
    return check({ ...panel, input, calls, results: () => getRow(draw(), "sessions-list") });
  })));
}

await testAsync("Sessions searches below either status control after a paste and restores the live scroll and filter", () => {
  const list = Array.from({ length: 40 }, (_, i) => agent("Live " + i, main, { status: "working" }));
  const live = searchHit("live", { state: "running", terminal: "Live 0-t0", role: "assistant", excerpt: "I added tests" });
  const saved = searchHit("saved");
  const query = ({ state }) => ({ rows: state ? [live] : [saved, live], counts: { all: 2, running: 1, blocked: 0, completed: 0 } });
  return searchPanel(query, async ({ draw, cx, click, key, input, calls, results }) => {
    for (const [width, id] of [[200, "session-picker"], [320, "session-filters"]]) {
      const tree = draw(width), rendered = [...nodes(tree)];
      assert.ok(rendered.indexOf(getRow(tree, id)) < rendered.indexOf(getRow(tree, "session-query")));
      assert.ok(rendered.indexOf(getRow(tree, "session-query")) < rendered.indexOf(getRow(tree, "sessions-list")));
      assert.equal(getRow(tree, "session-query").label, "Search sessions");
    }
    click(getRow(draw(), "filter-running"));
    const liveList = results(), stale = liveList.kids[0];
    liveList.scroll.y = 24 * 48;
    delete liveList.scroll.at;
    input.edit("   ", cx);
    await cx.settle();
    assert.deepEqual(calls, []);
    const pasted = 'tool:codex "test cases" ✓';
    input.edit(pasted, cx);
    click(stale);
    assert.match(draw().flat(Infinity).join(" "), /Searching/);
    await cx.settle();
    assert.equal(calls[0].q, pasted);
    assert.equal(calls[0].state, "running");
    assert.deepEqual(getRow(draw(), "filter-all").flat(Infinity), ["All", "2"]);
    assert.equal(results().kids.length, 1);
    assert.match(results().kids[0].label, /Assistant.*I added tests/);
    assert.notEqual(results().scroll, liveList.scroll);
    key(getRow(draw(), "session-filters"), "right");
    key(getRow(draw(), "session-filters"), "right");
    await cx.settle();
    assert.equal(calls.at(-1).state, undefined);
    assert.equal(results().kids.length, 2);
    const hit = results().kids[0];
    for (const detail of ["You", "Add test cases", "codex-reserve", "atlas", "2 matches", "Saved"]) assert.ok(hit.label.includes(detail), detail);
    assert.deepEqual(app.runs, []);
    assert.deepEqual(app.overlays, []);
    const oldSort = getRow(draw(), "search-sort"), beforeClear = calls.length;
    click(getRow(draw(200), "clear-search"));
    click(oldSort);
    await cx.settle();
    assert.equal(calls.length, beforeClear, "a queued sort cannot restart a cleared query");
    assert.equal(input.value(), "");
    assert.equal(getRow(draw(320), "filter-running").selected, true);
    assert.equal(results().scroll, liveList.scroll);
    assert.equal(results().scroll.y, 24 * 48);
    assert.equal(results().scroll.at, undefined);
    assert.equal(results().kids.length, 40);
    click(hit);
    assert.deepEqual(app.overlays, []);
  }, list);
});

await testAsync("inline search pages and sorts by identity, then opens the selected transcript without focusing or resuming", () => {
  const hits = Array.from({ length: 36 }, (_, i) => searchHit(String(i), { role: i ? "assistant" : "user", time: i }));
  return searchPanel(({ offset, limit, sort }) => {
    const ordered = sort === "best" ? [hits[0], ...hits.slice(1).reverse()] : hits.slice().reverse();
    return searchPage(ordered.slice(offset, offset + limit), offset + limit < hits.length);
  }, async ({ panel, draw, cx, click, key, input, calls, results }) => {
    input.edit("test", cx);
    await cx.settle();
    assert.equal(results().kids.length, 30);
    assert.ok(results().kids[0].highlight);
    assert.equal(results().kids[29].length, 0, "offscreen rows keep a placeholder");
    key(getRow(draw(), "session-search"), "down");
    assert.equal(results().scroll.at, 1);
    assert.ok(results().kids[1].highlight);
    assert.match(getRow(draw(), "search-sort").label, /Best match/);
    click(getRow(draw(), "search-sort"));
    await cx.settle();
    assert.equal(calls.at(-1).sort, "recent");
    assert.ok(results().kids[0].highlight);
    click(getRow(draw(), "search-more"));
    await cx.settle();
    assert.equal(calls.at(-1).offset, 30);
    assert.equal(results().kids.length, 36);
    assert.equal(getRow(draw(), "search-more"), undefined);
    click(getRow(draw(), "repo-search"));
    assert.deepEqual(app.overlays.pop().props, { step: "search" });
    assert.equal(input.value(), "test");
    assert.ok(results().kids[0].highlight);
    input.handlers.submit({}, cx);
    const props = app.overlays.pop().props;
    assert.equal(props.step, "search");
    assert.deepEqual(props.hit, { ...hits[35], key: '["","35"]', machine: "", sourceKey: "35", process: undefined });
    panel.focusCommand();
    assert.equal(input.focused, true);
    assert.ok(results().kids[0].highlight);
    click(results().kids[1]);
    assert.equal(app.overlays.pop().props.hit.sourceKey, "34");
    assert.ok(results().kids[1].highlight);
    assert.deepEqual(app.runs, []);
    key(getRow(draw(), "session-search"), "escape");
    assert.equal(input.value(), "");
    assert.ok(getRow(draw(), "sessions-empty"));
    input.edit("test", cx);
    await cx.settle();
    const scroll = results().scroll;
    delete scroll.at;
    input.edit("tests", cx);
    await cx.settle();
    assert.equal(results().scroll.at, 0, "reveal the first match even when a new query returns the same first row");
  });
});

await testAsync("return from Insights restores only the originating sidebar search and requests fresh rows", () => {
  const rows = Array.from({ length: 36 }, (_, i) => searchHit(String(i), {
    time: 50 - i, sessionRevision: "r", turn: "t", anchor: "a", state: "running", terminal: "t" + i,
  }));
  return searchPanel(({ q, offset, limit }) => q === "test" ? searchPage(rows.slice(offset, offset + limit), !offset)
    : searchPage([searchHit("different")]), async ({ panel, draw, cx, click, input, calls, results }) => {
    input.edit(" test ", cx);
    click(getRow(draw(), "filter-running"));
    click(getRow(draw(), "search-sort"));
    await cx.settle();
    click(getRow(draw(), "search-more"));
    await cx.settle();
    const list = results();
    list.scroll.y = 29 * 64;
    click(list.kids[30]);
    assert.equal(app.overlays.pop().props.hit.sourceKey, "30");
    panel.rememberSearch();
    click(getRow(draw(), "repo-search"));
    assert.deepEqual(app.overlays.pop().props, { step: "search" });
    input.edit("other", cx);
    click(getRow(draw(), "filter-all"));
    await cx.settle();
    list.scroll.y = 0;
    click(results().kids[0]);
    assert.equal(app.overlays.pop().props.hit.sourceKey, "different");
    click(getRow(draw(), "view-spaces"));
    input.focused = false;
    rows[30].excerpt = "fresh match";
    panel.returnSearch(cx);
    assert.equal(input.value(), " test ");
    assert.equal(input.focused, true);
    assert.doesNotMatch(draw().flat(Infinity).join(" "), /Add test cases/);
    await cx.settle();
    assert.equal(calls.at(-1).offset, 30);
    assert.equal(calls.at(-1).q, "test");
    assert.equal(calls.at(-1).state, "running");
    assert.equal(calls.at(-1).sort, "recent");
    const restored = results();
    assert.equal(restored.kids[30].highlight, true);
    assert.equal(restored.scroll.at, 30, "reveal through row 30 to put row 29 at the top of the 96 px viewport");
    assert.ok(getRow(draw(), "filter-running").selected);
    assert.deepEqual(app.runs, []);
    assert.deepEqual(app.overlays, []);
  });
});

await testAsync("search reports unavailable and empty history, retries, and ignores stale rows while typing", () => {
  let failed = true;
  return searchPanel(({ q }) => failed ? { error: "History unavailable" } : searchPage(q === "test" ? [searchHit("one")] : []),
    async ({ draw, cx, click, input, results }) => {
      input.edit("test", cx);
      await cx.settle();
      assert.match(draw().flat(Infinity).join(" "), /History unavailable/);
      failed = false;
      click(getRow(draw(), "search-retry"));
      await cx.settle();
      const old = results().kids[0];
      input.edit("missing", cx);
      click(old);
      input.handlers.submit({}, cx);
      await cx.settle();
      assert.deepEqual(app.overlays, []);
      assert.match(draw().flat(Infinity).join(" "), /No matches/);
      await withStandIn("machines", () => [{ name: "studio", layout: "unavailable" }], async () => {
        assert.match(draw().flat(Infinity).join(" "), /studio.*offline/i);
      });
    });
});

await testAsync("Sessions shows two-line results across folds and opens the exact pane or child preview", async () => {
  const lead = agent("Lead", main, { active: true, status: "working" });
  lead.ps[0].program.icon = "icons/claude.svg";
  const kept = agent("Kept", feat, { branch: "feat/x", status: "idle" });
  const other = agent("Other", setup, { status: "done" });
  other.ps[0].program = { agent: true, name: "Antigravity", icon: "icons/antigravity.svg" };
  const workers = [
    { address: "child", parent: "Lead-t0", state: "live", status: "blocked", name: "Choose", cwd: main,
      program: { name: "Codex", icon: "icons/codex.svg" },
      report: { state: "blocked", kind: "question", app: "Codex" } },
    { address: "Kept-t0", parent: "child", state: "live", status: "done" },
    { address: "Other-t0", state: "live", status: "done" },
  ];
  const reports = [{ address: "child", status: "blocked", since: Date.now() - 4 * 60000 }];
  await withStandIn("agents", () => reports, () => withStandIn("machines", () => [{ name: "dev", layout: "unavailable" }], () =>
    sessionsPanel([lead, kept, other], workers, ({ panel, click, key, draw }) => {
      const before = [...storage];
      panel.folded.add("demo/atlas");
      panel.herds.add("session-Lead-p0");
      const spaces = draw();
      assert.equal(getRow(spaces, "view-spaces").selected, true);
      assert.equal(getRow(spaces, "session-Lead-p0"), undefined);
      assert.equal(getRow(spaces, "repo-demo/atlas").height, 26);
      click(getRow(spaces, "view-sessions"));
      const tree = draw();
      assert.equal(getRow(tree, "view-sessions").selected, true);
      assert.ok(getRow(tree, "space-accounts") && getRow(tree, "space-new") && getRow(tree, "waiting"));
      assert.match(getRow(tree, "machine-dev").label, /Unavailable/);
      const rows = getRow(tree, "sessions-list").kids;
      assert.deepEqual(rows.map((row) => row.height), [48, 48, 48, 48]);
      assert.deepEqual(rows.map((row) => row.flat(Infinity)), [
        ["Lead", "atlas › main", "Running"], ["Choose", "4m", "atlas › main", "Blocked · Question"],
        ["Kept", "atlas › feat/x", "Completed · Read"], ["Other", "setup › main", "Completed · Unread"],
      ]);
      assert.equal(rows[0].fillColor, "selected");
      assert.deepEqual(images(rows[0]), ["activity", "claude"]);
      assert.deepEqual(images(rows[1]), ["message-square-warning", "corner-down-right", "codex"]);
      assert.deepEqual(images(rows[2]), ["circle-check", "corner-down-right"]);
      assert.deepEqual(images(rows[3]), ["circle-check", "antigravity", "dot-done"]);
      assert.equal(rows[1].tip, rows[1].label);
      for (const text of ["Sub-agent", "Lead", "Choose", "Codex", main, "Blocked · Question", "4m"]) assert.ok(rows[1].label.includes(text), text);
      assert.doesNotMatch(rows[2].label, /Idle/);
      panel.focusCommand();
      assert.ok(rows[0].focusHandle.is_focused());
      rows[1].focusHandle.focus();
      const narrow = getRow(draw(200), "sessions-list").kids[1];
      assert.deepEqual(images(narrow), ["message-square-warning", "corner-down-right", "codex"]);
      assert.ok(narrow.flat(Infinity).includes("Question"));
      assert.ok([...nodes(narrow)].some((el) => Array.isArray(el.popup) && el.popup.flat(Infinity).includes(narrow.tip)));
      assert.deepEqual(app.runs, []);
      click(narrow);
      const current = getRow(draw(), "sessions-list").kids;
      current[2].focusHandle.focus();
      key(current[2], "enter");
      click(current[3]);
      assert.deepEqual(app.runs, [
        ["terminal.peek", { terminal: "child" }], ["pane.focus", { pane: "Kept-p0" }], ["pane.focus", { pane: "Other-p0" }],
      ]);
      const rail = draw(199);
      assert.equal(getRow(rail, "view-spaces"), undefined);
      assert.match(getRow(rail, "space-Lead").label, /^1\. Lead/);
      assert.ok(getRow(rail, "waiting").tip.includes("1 unread"));
      assert.equal(getRow(draw(320), "view-sessions").selected, true);
      key(getRow(draw(), "view-switch"), "left");
      assert.equal(getRow(draw(), "view-spaces").selected, true);
      assert.equal(getRow(draw(), "session-Lead-p0"), undefined);
      assert.deepEqual([[...panel.folded], [...panel.herds], [...storage]], [["demo/atlas"], ["session-Lead-p0"], before]);
    })));
});

await testAsync("Sessions and Spaces keep separate scroll positions and last keyboard rows", () => {
  const list = Array.from({ length: 100 }, (_, i) => agent(`Task ${i}`, main, { active: i === 60, status: "working" }));
  return sessionsPanel(list, [], ({ panel, cx, draw, click, key, tick }) => {
    const spaces = draw(), tree = getRow(spaces, "spaces-list").scroll;
    assert.equal(tree.at, 62);
    panel.focusCommand();
    getRow(spaces, "session-Task 21-p0").focusHandle.focus();
    key(spaces, "tab");
    click(getRow(draw(), "view-sessions"));
    const results = getRow(draw(), "sessions-list");
    assert.notEqual(results.scroll, tree);
    assert.equal(results.scroll.at, 60);
    assert.equal(tree.at, 23);
    results.scroll.y = 48 * 30;
    results.wheel({}, cx);
    tick(16);
    const rows = getRow(draw(), "sessions-list").kids;
    assert.equal(rows.length, 100);
    assert.ok(images(rows[30]).length && !images(rows[55]).length);
    assert.ok(rows.every((row) => row.tabIndex === 0 && row.height === 48));
    rows[89].focusHandle.focus();
    key(rows[89], "enter");
    assert.deepEqual(app.runs, [["pane.focus", { pane: "Task 89-p0" }]]);
    key(draw(), "tab");
    click(getRow(draw(), "view-spaces"));
    assert.equal(results.scroll.at, 89);
    delete results.scroll.at;
    delete tree.at;
    const back = draw();
    assert.equal(getRow(back, "spaces-list").scroll, tree);
    assert.equal(tree.at, undefined);
    panel.focusCommand();
    assert.ok(getRow(back, "session-Task 21-p0").focusHandle.is_focused());
    key(getRow(draw(), "view-switch"), "right");
    const again = getRow(draw(), "sessions-list");
    assert.equal(again.scroll, results.scroll);
    assert.equal(again.scroll.at, undefined);
    panel.focusCommand();
    assert.ok(again.kids[89].focusHandle.is_focused());
  });
});

await testAsync("a stale Sessions click or Enter cannot open a moved, replaced or resumed result", async () => {
  for (const change of ["exit", "resume", "reparent", "checkout", "pane", "terminal"]) {
    const lead = agent("Lead", main, { status: "working" });
    const kept = agent("Kept", main, { status: "done" });
    kept.ps[0].title = "Lead";
    const worker = { address: "Kept-t0", parent: "Lead-t0", state: "live", status: "done" };
    const list = [lead, kept, agent("Other", main, { status: "working" })];
    await sessionsPanel(list, [worker], ({ draw, key, click }) => {
      click(getRow(draw(), "view-sessions"));
      const stale = getRow(draw(), "sessions-list").kids[1];
      stale.focusHandle.focus();
      if (change === "exit") { worker.state = "exited"; list.splice(1, 1); }
      if (change === "resume") kept.ps[0].status = worker.status = "working";
      if (change === "reparent") worker.parent = "Other-t0";
      if (change === "checkout") kept.ps[0].cwd = feat;
      if (change === "pane") kept.ps[0].pane = "different";
      if (change === "terminal") kept.ps[0].terminal = "different";
      click(stale);
      key(stale, "enter");
      assert.deepEqual(app.runs, [], change);
    });
  }
});

await testAsync("a new tool or turn on the same terminal invalidates a running result", async () => {
  const work = agent("Work", main, { status: "working" });
  const report = { address: "Work-t0", status: "working", since: Date.now() - 5000 };
  await withStandIn("agents", () => [report], () => sessionsPanel([work], [], ({ draw, click, key }) => {
    click(getRow(draw(), "view-sessions"));
    const stale = getRow(draw(), "sessions-list").kids[0];
    stale.focusHandle.focus();
    work.ps[0].program = { agent: true, key: "codex", name: "Codex" };
    click(stale);
    key(stale, "enter");
    const current = getRow(draw(), "sessions-list").kids[0];
    current.focusHandle.focus();
    report.since += 1000;
    click(current);
    key(current, "enter");
    assert.deepEqual(app.runs, []);
  }));
});

await testAsync("Sessions filters show live counts, keep their choice and reject results hidden before activation", () => {
  const work = agent("Work", main, { status: "working", active: true });
  const done = agent("Done", feat, { status: "idle" });
  const child = { address: "child", name: "Help", parent: "Work-t0", state: "live", status: "blocked" };
  return sessionsPanel([work, done], [child, { address: "Done-t0", state: "live", status: "done" }], ({ draw, click, key }) => {
    const before = [...storage];
    click(getRow(draw(), "view-sessions"));
    const tree = draw(320);
    assert.deepEqual(getRow(tree, "session-tabs").kids.map((tab) => tab.flat(Infinity)), [
      ["All", "3"], ["Blocked", "1"], ["Running", "1"], ["Completed", "1"],
    ]);
    const stale = getRow(tree, "sessions-list").kids[0];
    click(getRow(tree, "filter-blocked"));
    stale.focusHandle.focus();
    click(stale);
    key(stale, "enter");
    assert.deepEqual(app.runs, []);
    assert.deepEqual(getRow(draw(), "sessions-list").kids.map((x) => x.flat(Infinity)[0]), ["Help"]);
    key(getRow(draw(), "session-filters"), "right");
    assert.equal(getRow(draw(), "filter-running").selected, true);
    click(getRow(draw(), "view-spaces"));
    assert.equal(getRow(draw(), "session-filters"), undefined);
    click(getRow(draw(), "view-sessions"));
    assert.equal(getRow(draw(), "filter-running").selected, true);
    assert.deepEqual([...storage], before);
    child.status = "working";
    assert.deepEqual(getRow(draw(), "filter-running").flat(Infinity), ["Running", "2"]);
    click(getRow(draw(), "filter-blocked"));
    const empty = draw();
    assert.equal(getRow(empty, "filter-blocked").selected, true);
    assert.deepEqual(getRow(empty, "sessions-empty").flat(Infinity), ["No blocked sessions", "2 running · 1 completed", "Show all sessions"]);
    click(getRow(empty, "show-all"));
    assert.equal(getRow(draw(), "filter-all").selected, true);
    assert.equal(getRow(draw(), "sessions-list").kids.length, 3);
  });
});

await testAsync("a worker without a folder on another machine never borrows its parent's path", () => {
  const lead = agent("Lead", "/remote/project", { machine: "dev", status: "working" });
  const child = { address: "local", parent: "Lead-t0", state: "live", status: "working", machine: null };
  return sessionsPanel([lead], [child], ({ draw, click }) => {
    click(getRow(draw(), "view-sessions"));
    const result = getRow(draw(), "sessions-list").kids[1];
    assert.deepEqual(result.flat(Infinity), ["local", "Local", "Running"]);
    assert.doesNotMatch(result.label, /dev|\/remote\/project/);
  });
});

await testAsync("filtering out the active pane preserves the last keyboard row in Sessions", () => {
  const list = ["A", "B", "C"].map((id) => agent(id, main, { active: id === "A", status: "working" }));
  return sessionsPanel(list, [], ({ draw, click, panel }) => {
    click(getRow(draw(), "view-sessions"));
    click(getRow(draw(), "filter-running"));
    const rows = getRow(draw(), "sessions-list").kids;
    panel.focusCommand();
    rows[2].focusHandle.focus();
    draw();
    list[0].ps[0].status = "blocked";
    click(getRow(draw(), "view-spaces"));
    click(getRow(draw(), "view-sessions"));
    const remaining = getRow(draw(), "sessions-list").kids;
    panel.focusCommand();
    assert.ok(remaining[1].focusHandle.is_focused(), "return to C");
  });
});

await testAsync("sidebar tabs handle repeated arrows before repaint and leave modified arrows alone", () =>
  sessionsPanel([], [], ({ draw, key, click, cx }) => {
    const views = getRow(draw(), "view-switch");
    views.keyDown({ key: "right", keystroke: "cmd-right" }, cx);
    assert.equal(getRow(draw(), "view-spaces").selected, true, "leave Cmd-Right to the host");
    const current = getRow(draw(), "view-switch");
    key(current, "right");
    key(current, "left");
    assert.equal(getRow(draw(), "view-spaces").selected, true);
    click(getRow(draw(), "view-sessions"));
    const filters = getRow(draw(), "session-filters");
    key(filters, "right");
    key(filters, "right");
    assert.equal(getRow(draw(), "filter-running").selected, true);
  }));

await testAsync("an overlay opened from the pane leaves focus there when the Sessions filter is empty", () =>
  sessionsPanel([agent("Work", main, { status: "working", active: true })], [], ({ panel, draw, click }) => {
    click(getRow(draw(), "view-sessions"));
    click(getRow(draw(), "filter-blocked"));
    const filter = getRow(draw(), "session-filters").focusHandle;
    panel.openAccounts();
    panel.focusCommand();
    assert.equal(filter.is_focused(), false, "closing Accounts keeps the pane's keyboard");
    panel.focusCommand();
    assert.equal(filter.is_focused(), true, "pane navigation can still enter an empty list");
  }));

await testAsync("switching between equal-sized filters paints the start after a long scroll", () => {
  const list = Array.from({ length: 80 }, (_, i) => agent(`Task ${i}`, main, { status: i < 40 ? "blocked" : "working" }));
  return sessionsPanel(list, [], ({ draw, click, key, tick, cx }) => {
    click(getRow(draw(), "view-sessions"));
    click(getRow(draw(), "filter-blocked"));
    const blocked = getRow(draw(), "sessions-list");
    blocked.scroll.y = 48 * 30;
    blocked.wheel({}, cx);
    tick(16);
    tick(16);
    key(getRow(draw(), "session-filters"), "right");
    const running = getRow(draw(), "sessions-list");
    assert.equal(running.scroll.at, 0);
    running.scroll.y = 0;
    tick(16);
    assert.ok(getRow(draw(), "sessions-list").kids[0].flat(Infinity).includes("Task 40"));
  });
});

await testAsync("the compact session picker cancels with Escape and survives the numbered rail", () => {
  const list = [agent("Work", main, { status: "working" }), agent("Help", setup, { status: "blocked" })];
  return sessionsPanel(list, [], ({ draw, click, key }) => {
    click(getRow(draw(), "view-sessions"));
    const compact = draw(319);
    assert.equal(getRow(compact, "session-tabs"), undefined);
    assert.deepEqual(getRow(compact, "session-picker").flat(Infinity), ["All", "2"]);
    assert.deepEqual(getRow(compact, "waiting").flat(Infinity), ["Next waiting"]);
    click(getRow(compact, "session-picker"));
    const menu = draw(268);
    assert.deepEqual(getRow(menu, "filter-options").kids.map((row) => row.flat(Infinity)), [
      ["All", "2"], ["Blocked", "1"], ["Running", "1"], ["Completed", "0"],
    ]);
    key(getRow(menu, "session-picker"), "down");
    assert.equal(getRow(draw(), "filter-blocked").highlight, true);
    const trigger = getRow(draw(), "session-picker");
    key(trigger, "down");
    key(trigger, "down");
    assert.equal(getRow(draw(), "filter-completed").highlight, true, "repeated keys before repaint");
    key(getRow(draw(), "session-picker"), "escape");
    assert.equal(getRow(draw(), "filter-options"), undefined);
    assert.deepEqual(getRow(draw(), "session-picker").flat(Infinity), ["All", "2"]);
    click(getRow(draw(), "session-picker"));
    key(getRow(draw(), "session-picker"), "up");
    key(getRow(draw(), "session-picker"), "enter");
    const small = draw(200);
    assert.equal(getRow(small, "filter-options"), undefined);
    assert.deepEqual(getRow(small, "session-picker").flat(Infinity), ["Completed", "0"]);
    assert.deepEqual(getRow(small, "waiting").flat(Infinity), []);
    assert.deepEqual(images(getRow(small, "waiting")), ["arrow-right"]);
    click(getRow(small, "session-picker"));
    click(getRow(draw(), "filter-running"));
    const rail = draw(199);
    assert.equal(getRow(rail, "session-picker"), undefined);
    assert.match(getRow(rail, "space-Help").label, /^2\. Help/);
    assert.equal(getRow(draw(320), "filter-running").selected, true);
    assert.deepEqual(app.runs, []);
  });
});

await testAsync("Next waiting reveals a hidden child in All and still visits raw idle unread outside the results", () => {
  const list = [agent("Work", main, { active: true, status: "working" }), agent("Unread", setup, { status: "done" })];
  const child = { address: "child", parent: "Work-t0", name: "Help", state: "live", status: "blocked" };
  return sessionsPanel(list, [child, { address: "Unread-t0", state: "live", status: "idle" }], ({ draw, click }) => {
    click(getRow(draw(), "view-sessions"));
    click(getRow(draw(), "filter-running"));
    click(getRow(draw(268), "waiting"));
    let tree = draw(320);
    assert.equal(getRow(tree, "filter-all").selected, true);
    assert.equal(getRow(tree, "sessions-list").scroll.at, 1);
    assert.deepEqual(app.runs, [["terminal.peek", { terminal: "child" }]]);
    child.status = "working";
    click(getRow(draw(), "filter-completed"));
    click(getRow(draw(), "waiting"));
    tree = draw();
    assert.equal(getRow(tree, "filter-all").selected, true);
    assert.deepEqual(getRow(tree, "filter-completed").flat(Infinity), ["Completed", "0"]);
    assert.equal(getRow(tree, "sessions-list").kids.length, 2);
    assert.deepEqual(app.runs.at(-1), ["pane.focus", { pane: "Unread-p0" }]);
    child.status = "blocked";
    click(getRow(draw(), "filter-blocked"));
    click(getRow(draw(), "waiting"));
    assert.equal(getRow(draw(), "filter-blocked").selected, true, "a visible target keeps its filter");
  });
});

await testAsync("a resumed result returns focus to its filter without activating the next same-title result", async () => {
  for (const width of [320, 200]) {
    const first = agent("Check", main, { status: "idle" }), second = agent("Other", setup, { status: "done" });
    second.ps[0].title = "Check";
    const raw = { address: "Check-t0", state: "live", status: "done" };
    await sessionsPanel([first, second], [raw, { address: "Other-t0", state: "live", status: "done" }], ({ draw, key, click }) => {
      click(getRow(draw(), "view-sessions"));
      click(getRow(draw(), "filter-completed"));
      const tree = draw(width);
      const old = getRow(tree, "sessions-list").kids[0];
      old.focusHandle.focus();
      key(tree, "tab");
      draw();
      first.ps[0].status = raw.status = "working";
      key(old, "enter");
      const changed = draw();
      const filter = getRow(changed, width === 320 ? "session-filters" : "session-picker");
      assert.ok(filter.focusHandle.is_focused());
      const remaining = getRow(changed, "sessions-list").kids;
      assert.deepEqual(remaining.map((row) => row.flat(Infinity)[1]), ["setup › main"]);
      key(remaining[0], "enter");
      assert.deepEqual(getRow(changed, "session-resumed").flat(Infinity), ["Check resumed.", "atlas › main", "Show running sessions"]);
      click(getRow(changed, "show-running"));
      const running = draw(320);
      assert.equal(getRow(running, "filter-running").selected, true);
      assert.equal(getRow(running, "session-resumed"), undefined);
      assert.deepEqual(getRow(running, "sessions-list").kids.map((row) => row.flat(Infinity)[1]), ["atlas › main"]);
      assert.deepEqual(app.runs, []);
      getRow(running, "sessions-list").kids[0].focusHandle.focus();
      first.ps[0].status = raw.status = "blocked";
      const moved = draw(320, (frame) => getRow(frame, "view-switch").focusHandle.focus());
      assert.ok(getRow(moved, "view-switch").focusHandle.is_focused(), "a later focus change wins");
    });
  }
});

// Render from mutable Herdr reports so an event can land before or after a redraw.
async function waitingPanel(list, workers, check) {
  const cx = pressContext(), panel = drawPanel();
  const { group } = run(list, workers)[0];
  const id = `summary-${group.id}`;
  const [primary, other] = group.places;
  panel.sessions.refresh = () => {};
  panel.folded = new Set([group.key, ...group.places.map((x) => x.key)]);
  panel.herds.add(primary.entries[0].id);
  storage.clear();
  storage.set("repos.folded", JSON.stringify([...panel.folded]));
  app.runs = [];
  let focused = id;
  const handle = (name) => ({ is_focused: () => focused === name, focus: () => { focused = name; } });
  panel.focus.handles.set(id, handle(id));
  panel.focus.menuFocus = handle("menu");
  panel.focus.keyboard = true;
  panel.scroll.scroll_to_item = (at) => { panel.scroll.at = at; };
  globalThis.sidebarWidth = 268;
  const draw = () => panel.render(cx);
  const menu = () => getRow(draw(), "waiting-anchor");
  const key = (row, key) => row.keyDown({ key, keystroke: key }, cx);
  const open = () => key(getRow(draw(), id), "enter");
  await withStandIn("home", () => home, () => withStandIn("spaces", () => list.map((x) => x.s), () =>
    withStandIn("panes", () => list.flatMap((x) => x.ps), () => withStandIn("terminals", () => workers, () =>
      check({ panel, cx, group, primary, other, id, draw, menu, key, open, focused: () => focused })))));
  storage.clear();
}

await testAsync("R6 shows the folded count's totals, paths and priority order, then Escape returns to the count without a visit", () => waitingPanel([
  agent("Check workspace data", main, { status: "working", active: true }),
  agent("Earlier result", main, { status: "done" }),
  agent("Review saved filters", `${atlas}/feat-saved-filters`, { branch: "feat/saved-filters", status: "done" }),
  agent("Fix filter", `${atlas}/feat-saved-filters`, { branch: "feat/saved-filters", status: "blocked" }),
  agent("Outside", setup, { status: "blocked" }),
], [
  { address: "migration", parent: "Check workspace data-t0", state: "live", name: "Approve migration", status: "blocked", program: { name: "Codex", icon: "icons/codex.svg" } },
  { address: "helper", parent: "Check workspace data-t0", state: "live", status: "done" },
], ({ panel, cx, group, primary, id, draw, menu, key, open, focused }) => {
  const before = [...storage], count = getRow(draw(), id);
  assert.deepEqual(panel.focus.listed.slice(0, 2), [group.id, id]);
  const totals = "2 worktrees · 4 sessions · 2 sub-agents";
  assert.ok(count.tip.includes(totals) && count.label.includes("Needs you 2 · Done, unread 2 · Working 1 · Idle 1"));
  assert.ok([...nodes(count)].some((el) => Array.isArray(el.popup) && el.popup.flat(Infinity).includes(count.tip)));
  open();
  const anchor = menu();
  assert.equal(anchor?.focusHandle, panel.focus.menuFocus, "only the sidebar anchor can hold focus in Herdr");
  const popup = getRow(anchor, "waiting-popup").popup;
  assert.equal(Object.hasOwn(popup, "focusHandle") || Object.hasOwn(popup, "keyDown"), false);
  assert.equal(focused(), "menu");
  assert.deepEqual([popup.width, getRow(popup, "waiting-header").height, getRow(popup, "waiting-footer").height], [312, 60, 37]);
  const rows = getRow(popup, "waiting-list").kids;
  assert.deepEqual(images(rows[0]), ["message-square-warning", "codex", "dot-blocked", "git-branch", "chevron-right"]);
  assert.deepEqual([...nodes(rows[0])].filter((el) => typeof el.file === "string").map((el) => el.pxSize), [12, 13, 12, 12, 12]);
  assert.ok(rows.every((row) => row.height === 60));
  assert.deepEqual(rows.map((row) => row.flat(Infinity)), [
    ["Approve migration", "Needs you", "main / Check workspace data"], ["Fix filter", "Needs you", "feat/saved-filters"],
    ["Earlier result", "Unread", "main"], ["Review saved filters", "Unread", "feat/saved-filters"],
  ]);
  assert.ok([totals, "1 working", "1 idle", "Esc to close"].every((text) => popup.flat(Infinity).includes(text)));
  key(anchor, "up");
  assert.equal(getRow(menu(), "waiting-list").kids.at(-1).highlight, true);
  const scroll = getRow(menu(), "waiting-list").scroll;
  assert.equal(scroll.at, 3);
  const beforeRedraw = menu();
  key(beforeRedraw, "down");
  key(beforeRedraw, "down");
  assert.equal(getRow(menu(), "waiting-list").kids[1].highlight, true);
  key(menu(), "escape");
  assert.equal(focused(), id);
  assert.equal(menu(), undefined);
  assert.deepEqual([app.runs, [...storage], panel.jump, panel.folded.has(group.key)], [[], before, null, true]);
  assert.equal(getRow(draw(), group.id).fillColor, "selected");
  getRow(draw(), group.id).click(null, cx);
  const chip = getRow(draw(), `summary-${primary.id}`);
  const target = getRow(chip, `click-summary-${primary.id}`);
  assert.ok(target, "a press must reach the count before the row releases keyboard focus");
  let stopped = 0;
  const pointer = { ...cx, stop_propagation() { stopped++; } };
  target.presses.left[0](null, pointer);
  target.click(null, pointer);
  assert.equal(stopped, 2);
  assert.ok(panel.folded.has(primary.key));
  assert.deepEqual(getRow(menu(), "waiting-list").kids.map((row) => row.flat(Infinity)[0]), ["Approve migration", "Earlier result"]);
  assert.equal(getRow(menu(), "waiting-list").scroll, scroll);
  assert.equal(scroll.at, 0);
  getRow(menu(), "waiting-list").kids[1].click(null, cx);
  assert.deepEqual(app.runs, [["pane.focus", { pane: "Earlier result-p0" }]]);
}));

await testAsync("a waiting jump reveals and scrolls to the exact hidden grandchild, then Next waiting advances globally", () => waitingPanel([
  agent("Lead", main, { status: "working", active: true }), agent("Other", feat), agent("Outside", setup, { status: "blocked" }),
], [
  { address: "a", parent: "Lead-t0", state: "live", status: "working", name: "Prepare" },
  { address: "b", parent: "a", state: "live", status: "blocked", name: "Choose" },
  { address: "c", parent: "a", state: "live", status: "blocked", name: "Approve" },
], ({ panel, primary, other, draw, menu, key, open }) => {
  panel.keepShut = "b";
  open();
  assert.ok(getRow(menu(), "waiting-list").flat(Infinity).includes("main / Lead / Prepare"));
  key(menu(), "enter");
  const tree = draw();
  assert.equal(menu(), undefined);
  assert.deepEqual([...panel.folded], [other.key]);
  assert.ok(panel.herds.has(primary.entries[0].id), "the stored session fold is unchanged");
  assert.ok(getRow(tree, "sub-b"));
  assert.equal(panel.scroll.at, 4);
  panel.showNextWaiting();
  draw();
  assert.equal(panel.scroll.at, 5);
  panel.showNextWaiting();
  assert.deepEqual(app.runs, [
    ["terminal.peek", { terminal: "b" }], ["terminal.peek", { terminal: "c" }], ["pane.focus", { pane: "Outside-p0" }],
  ]);
}));

await testAsync("waiting children use their own checkout without borrowing a branch from the parent", () => waitingPanel([
  agent("Lead", main), agent("Kept", feat, { status: "done", branch: null }),
], [
  { address: "worker", parent: "Lead-t0", state: "live", status: "blocked", cwd: feat },
  { address: "Kept-t0", parent: "Lead-t0", state: "live" },
], ({ open, menu }) => {
  open();
  const rows = getRow(menu(), "waiting-list").kids;
  for (const row of rows) {
    assert.doesNotMatch(row.tip, / · main · /);
    assert.match(row.flat(Infinity).at(-1), /feat-x.*Lead/);
  }
  assert.equal(rows[1].flat(Infinity)[0], "Kept");
}));

await testAsync("a preview that exits stops hiding the selected child of another folded session", () => {
  const preview = { address: "preview", parent: "Other-t0", state: "live", status: "blocked" };
  return waitingPanel([agent("Lead", main), agent("Kept", main, { active: true }), agent("Other", main)], [
    { address: "Kept-t0", parent: "Lead-t0", state: "live" }, preview,
  ], ({ open, menu, key, draw }) => {
    open();
    key(menu(), "enter");
    assert.ok(getRow(draw(), "sub-preview"));
    preview.state = "exited";
    assert.ok(getRow(draw(), "sub-Kept-t0"));
  });
});

await testAsync("a stale waiting choice never opens a replacement, even if it moves inside the same repository before Enter", async () => {
  for (const change of ["exit", "read", "reparent", "checkout", "pane", "tab", "terminal"]) {
    const lead = agent("Lead", main, { status: "working", active: true });
    const other = agent("Other", main, { status: "blocked" });
    const kept = agent("Kept", main, { status: "done" });
    const worker = { address: "Kept-t0", parent: "Lead-t0", state: "live", name: "Result" };
    const list = [lead, kept, other];
    await waitingPanel(list, [worker], ({ cx, menu, key, open }) => {
      open();
      key(menu(), "down");
      const stale = menu(), result = getRow(stale, "waiting-list").kids[1];
      assert.equal(result.highlight, true);
      if (change === "exit") { worker.state = "exited"; list.splice(1, 1); }
      if (change === "read") kept.ps[0].status = "idle";
      if (change === "reparent") { worker.parent = "Other-t0"; list.splice(1, 2, other, kept); }
      if (change === "checkout") lead.ps[0].cwd = feat;
      if (change === "pane") kept.ps[0].pane = "different";
      if (change === "tab") {
        kept.s.tabs.push({ id: "new-tab" });
        kept.ps[0].tab = "new-tab";
      }
      if (change === "terminal") kept.ps[0].terminal = "different";
      result.click(null, cx);
      key(stale, "enter");
      assert.deepEqual(app.runs, [], change);
      const fresh = menu();
      assert.ok(!getRow(fresh, "waiting-list").kids.some((row) => row.highlight === true), change);
      key(fresh, "enter");
      assert.deepEqual(app.runs, [], change);
      key(fresh, "down");
      key(menu(), "enter");
      assert.deepEqual(app.runs, [["pane.focus", { pane: "Other-p0" }]], change);
    });
  }
});

await testAsync("the waiting list fits a short zoomed window and scrolls between its header and footer", () =>
  waitingPanel([agent("Lead", main, { status: "blocked" }), agent("Other", main, { status: "done" })], [],
    ({ open, menu, key, panel }) => {
      app.viewport = { width: 560, height: 400 };
      app.zoom = 2;
      try {
        open();
        const popup = getRow(menu(), "waiting-menu"), list = getRow(popup, "waiting-list");
        assert.equal(popup.width, 264);
        assert.equal(list.maxHeight, 85);
        assert.equal(list.overflow, "overflow_y_scroll");
        assert.equal(getRow(popup, "bar-waiting-list").scrollMode, "always");
        assert.equal(list.scroll, panel.menuScroll);
        key(menu(), "up");
        assert.equal(getRow(menu(), "waiting-list").scroll.at, 1);
        app.viewport = { width: 780, height: 345 };
        app.zoom = 3;
        const compact = getRow(menu(), "waiting-menu");
        assert.ok(getRow(compact, "waiting-list").maxHeight >= 60);
        assert.ok(getRow(compact, "close-waiting"));
        assert.equal(getRow(compact, "waiting-footer"), undefined);
        app.viewport.height = 270;
        const tiny = getRow(menu(), "waiting-menu");
        assert.equal(getRow(tiny, "waiting-list").maxHeight, 72);
        assert.equal(getRow(tiny, "waiting-header"), undefined);
        key(menu(), "escape");
        assert.equal(menu(), undefined);
      } finally {
        delete app.viewport;
        delete app.zoom;
      }
    }));

await testAsync("a live menu keeps the same highlighted terminal across reordering and focuses the kept pane", () => {
  const lead = agent("Lead", main, { status: "working" });
  const others = Array.from({ length: 4 }, (_, i) => agent("Other" + i, main));
  return waitingPanel([lead, agent("Kept", main, { status: "done" }), ...others], [
    { address: "Kept-t0", parent: "Lead-t0", state: "live", name: "Result" },
  ], ({ menu, key, open }) => {
    open();
    lead.ps[0].status = "blocked";
    assert.equal(getRow(menu(), "waiting-list").kids[1].highlight, true);
    for (const other of others) other.ps[0].status = "blocked";
    assert.equal(getRow(menu(), "waiting-list").kids[5].highlight, true);
    assert.equal(getRow(menu(), "waiting-list").scroll.at, 5);
    key(menu(), "enter");
    assert.deepEqual(app.runs, [["pane.focus", { pane: "Kept-p0" }]]);
  });
});

await testAsync("the only waiting row can be the current session and an empty list is safe", () => {
  const current = agent("Current", main, { status: "blocked", active: true });
  return waitingPanel([current], [], ({ menu, key, open, panel }) => {
    panel.showNextWaiting();
    assert.deepEqual(app.runs, []);
    open();
    assert.equal(getRow(menu(), "waiting-list").kids.length, 1);
    current.ps[0].status = "idle";
    for (const k of ["down", "up", "enter"]) key(menu(), k);
    assert.ok(getRow(menu(), "waiting-list").flat(Infinity).includes("Nothing waiting"));
    key(menu(), "escape");
    open();
    current.ps[0].status = "blocked";
    key(menu(), "enter");
    assert.deepEqual(app.runs, [], "new work needs a fresh choice");
    key(menu(), "down");
    key(menu(), "enter");
    assert.deepEqual(app.runs, [["pane.focus", { pane: "Current-p0" }]]);
  });
});

await testAsync("one lookup uses live foregrounds, reads Claude metadata again on /clear and calls hc only for incomplete records", async () => {
  const dir = mkdtempSync(join(tmpdir(), "foreground-"));
  const profile = join(dir, ".claude-work");
  const open = [
    claudeIn("Fix", feat, "t1"), codexIn("Audit", feat, "t2"),
    space("Plan", [[{ cwd: main, terminal: "t3", program: { agent: true, key: "antigravity" } }]]),
    ...["t4", "t5", "t6", "t7", "t8", "t9"].map((id) => codexIn(id, feat, id)),
  ];
  const args = [
    ["claude", "--resume", "old"], ["/bin/codex", "--no-daemon", "resume", "c1", "private prompt"],
    ["agy", "--conversation", "a1"], ["codex"], [], ["codex", "resume", 5],
    ["codex", "resume", "bad"], ["agy", "--conversation", "wrong"], ["codex", "resume", "stale"],
  ];
  const raw = open.map(({ ps: [p] }, i) => ({
    address: p.terminal, state: "live", program: p.program, foreground: { pid: 100 + i, argv: args[i] },
  }));
  raw[6].foreground.pid = "106";
  raw[8].state = "exited";
  const calls = [], history = new SessionHistory("one"), cx = context();
  const exec = async (command, argv) => {
    calls.push([command, ...argv]);
    const env = { ...process.env, HOME: dir, PATH: `${dir}:${process.env.PATH}` };
    return { stdout: execFileSync(command, argv, { encoding: "utf8", env }) };
  };
  let since = 10;
  try {
    mkdirSync(join(profile, "sessions"), { recursive: true });
    const save = (sessionId) => writeFileSync(join(profile, "sessions/100.json"), JSON.stringify({ sessionId, cwd: main }));
    save("s1");
    writeFileSync(join(dir, "hc"), '#!/bin/sh\necho "$2" >> "$HOME/lookups"\necho \'{"foreground":{"pid":201,"argv":["codex","resume","fallback"]}}\'\n', { mode: 0o755 });
    await withStandIn("exec", exec, () => withStandIn("agents", () => [{ address: "t1", since }], async () => {
      const items = run(open);
      history.refresh(items, cx, raw);
      await cx.settle();
      assert.equal(calls.length, 1);
      assert.doesNotMatch(JSON.stringify(calls), /private prompt/);
      assert.deepEqual(readFileSync(join(dir, "lookups"), "utf8").trim().split("\n"), ["t5", "t6", "t7", "t8", "t9"]);
      assert.deepEqual(raw.map((t) => history.tracked.get(t.address).id), ["s1", "c1", "a1", null, ...Array(5).fill("fallback")]);
      assert.deepEqual([history.tracked.get("t1").home, history.tracked.get("t1").folder], [profile, main]);
      save("s2");
      since++;
      history.refresh(items, cx, raw);
      await cx.settle();
      assert.equal(history.tracked.get("t1").id, "s2");
      assert.equal(calls.length, 2);
    }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

await testAsync("resumed foregrounds need no helper even at the ID timer, and a replacement wins over an earlier lookup", async () => {
  const history = new SessionHistory("one"), cx = context(), calls = [];
  const raw = [{ address: "t2", state: "live", foreground: { pid: 200, argv: ["codex", "resume", "c1"] } }];
  await withStandIn("exec", async (...call) => { calls.push(call); return { stdout: "" }; }, () =>
    withStandIn("terminals", () => raw, async () => {
      history.refresh(run([codexIn("Audit", feat, "t2")]), cx, raw, [{ address: "t2", since: 42 }]);
      assert.equal(history.tracked.get("t2").activeAt, 42, "tracking uses the same agent snapshot as the rows");
      raw[0] = { address: "t2", state: "live", foreground: { pid: 201, argv: ["agy", "--conversation", "a1"] } };
      const replacement = space("Plan", [[{ cwd: main, terminal: "t2", program: { agent: true, key: "antigravity" } }]]);
      history.refresh(run([replacement]), cx, raw);
      await cx.settle();
      assert.equal(history.tracked.get("t2").id, "a1");
      raw[0].foreground.argv[2] = "a2";
      let redraws = 0;
      cx.notify = () => { redraws++; };
      history.resolveIds(cx, true);
      await cx.settle();
      assert.equal(history.tracked.get("t2").id, "a2");
      assert.equal(redraws, 0, "a background ID update has no visible row to redraw");
      assert.deepEqual(calls, []);
    }));
});

await testAsync("ten due Saved lists share one batch and each has its own ten newest results", async () => {
  const history = new SessionHistory("one"), cx = context(), calls = [];
  const paths = Array.from({ length: 10 }, (_, i) => `/repo ${i}`);
  const output = paths.slice(1).flatMap((path, i) => Array.from({ length: 12 }, (_, j) =>
    `x\t${i}-${j}\tcodex\tcodex\t${j}m\t${path}\tTitle`)).join("\n");
  await withStandIn("home", () => home, () => withStandIn("exec", async (cmd, args) => {
    calls.push([cmd, ...args]);
    return { code: 0, stdout: output };
  }, async () => {
    const states = paths.map((path) => history.loadSaved({ key: path, path, entries: [] }, cx));
    await cx.settle();
    assert.deepEqual(calls, [["zsh", "-f", `${home}/.local/bin/workbench-data.zsh`, "sessions-batch", ...paths]]);
    assert.deepEqual(states[0].list, []);
    for (const [i, state] of states.slice(1).entries()) {
      assert.deepEqual(state.list.map((r) => r.target), Array.from({ length: 10 }, (_, j) => `${i}-${j}`));
    }
  }));
});

await testAsync("saved lists survive an unavailable layout and forget closed places and their pending loads when local spaces are ready", async () => {
  const history = new SessionHistory("one"), cx = context(), slow = Promise.withResolvers();
  const open = run([agent("Fix", main)]), other = run([agent("Notes", "/notes")])[0].place;
  const [here] = open[0].group.places;
  await withStandIn("exec", async (_cmd, argv) => {
    if (argv.at(-1) === "/notes") await slow.promise;
    return { code: 0, stdout: "" };
  }, async () => {
    history.loadSaved(here, cx);
    history.loadSaved(other, cx);
    await cx.sleep(0);
    await withStandIn("machines", () => [{ name: null, layout: "loading" }], () => history.refresh([], cx));
    assert.equal(history.saved.size, 2);
    await withStandIn("machines", () => [{ name: null, layout: "ready" }, { name: "remote", layout: "loading" }], () => history.refresh(open, cx));
    slow.resolve();
    await cx.settle();
    assert.deepEqual([...history.saved.keys()], [here.key]);
    history.refresh([], cx);
    assert.equal(history.saved.size, 0);
  });
});

// No helper runs here. The normal test home is isolated, as with HERDR_APP_HOME.
async function withRecovery(exec, fn) {
  const cx = context(), raw = [];
  const draw = (panel, spaces) => panel.refresh(run(spaces, raw), cx);
  await withStandIn("home", () => home, () => withStandIn("appHome", () => `${home}/.config/herdr-app`, () =>
    withStandIn("terminals", () => raw, () => withStandIn("exec", exec, () => fn({ cx, raw, draw })))));
}

await testAsync("a close before account verification cannot substitute the only listed account", async () => {
  storage.clear();
  const slow = Promise.withResolvers();
  await withRecovery(async (cmd, args) => {
    if (cmd === "zsh") return { code: 0, stdout: `x\tshared\tcodex\tcodex\t1m\t${feat}\tPrimary` };
    if (args.includes("t1:codex")) await slow.promise;
    return { code: 0, stdout: '{"failed":[],"verified":{}}' };
  }, async ({ cx, raw, draw }) => {
    const panel = new SessionHistory("c1");
    raw.push({ address: "t1", state: "live", keep: true, foreground: { pid: 200, argv: ["codex", "resume", "shared"] } });
    draw(panel, [codexIn("Reserve", feat, "t1")]);
    await cx.sleep(0);
    raw.pop();
    draw(panel, []);
    slow.resolve();
    await cx.settle();
    assert.equal(storage.get("repos.closed"), undefined);
  });
});

test("a verified Claude close survives an unrelated child in the same folder", () => {
  const target = `${home}/.claude-work/projects/x/closed.jsonl`;
  const row = { kind: "r", target, tool: "claude", profile: "work" };
  const snap = { tool: "claude", id: "closed", profile: "work", cwd: feat, verification: "verified" };
  const child = { address: "t2", state: "live", parent: "t1", cwd: feat, program: { key: "claude" } };
  assert.equal(matchClosed([row], snap, new Set(), toolTerminals([child], new Map())), row);
});

await testAsync("a Codex resume without an account cannot erase a different account's history", async () => {
  storage.clear();
  const kept = { ...closedRec("shared", Date.now()), kind: "x", tool: "codex", profile: "codex", target: "shared" };
  storage.set("repos.closed", JSON.stringify([kept]));
  await withRecovery(async () => { throw Error("no helper for a temporary terminal"); }, async ({ cx, raw, draw }) => {
    const panel = new SessionHistory("c1");
    raw.push({ address: "t1", state: "live", keep: false, foreground: { pid: 200, argv: ["codex", "resume", "shared"] } });
    draw(panel, [codexIn("Reserve", feat, "t1")]);
    await cx.settle();
    assert.deepEqual(JSON.parse(storage.get("repos.closed")), [kept]);
    panel.showHistory({ repo: kept.repo }, cx);
    assert.deepEqual(panel.history.records, [], "do not offer a possibly live session");
    panel.reopenLast(cx);
    assert.equal(JSON.parse(storage.get("repos.closed"))[0].reopened, undefined);
    raw.pop();
    draw(panel, []);
    await cx.settle();
    panel.showHistory({ repo: kept.repo }, cx);
    assert.deepEqual(panel.history.records, [kept]);
  });
});

await testAsync("recovery resolves equal IDs by account through closing, menu selection and live removal", async () => {
  storage.clear();
  app.runs = [];
  const profiles = ["codex", "codex-reserve"];
  const listing = profiles.map((p, i) => `x\tshared\tcodex\t${p}\t${i}h\t${feat}\tTitle ${p}`).join("\n");
  const exec = async (cmd, args) => {
    if (cmd === "zsh") return { code: 0, stdout: listing };
    const verified = {};
    for (const [i, profile] of profiles.entries()) {
      const t = `t${i}`;
      if (args.includes(`${t}:codex`)) verified[t] = { tool: "codex", id: "shared", profile, created_ms: 100 + i, pid: 200 + i };
    }
    return { code: 0, stdout: JSON.stringify({ failed: [], verified }) };
  };
  await withRecovery(exec, async ({ cx, raw, draw }) => {
    const panel = new SessionHistory("c1");
    const spaces = profiles.map((p, i) => codexIn(p, feat, `t${i}`));
    const terminals = profiles.map((_, i) => ({
      address: `t${i}`, state: "live", keep: true, created_ms: 100 + i,
      foreground: { pid: 200 + i, argv: i ? ["codex", "resume", "shared"] : ["codex"] },
    }));
    raw.push(...terminals);
    draw(panel, spaces);
    await cx.settle();
    const other = closedRec("shared", Date.now() - 1000);
    storage.set("repos.closed", JSON.stringify([other]));
    raw.pop();
    draw(panel, spaces.slice(0, 1));
    await cx.settle();
    const records = () => JSON.parse(storage.get("repos.closed"));
    assert.deepEqual(records().map((s) => s.profile), ["codex-reserve", "default"], "the other live account does not mask this close");
    raw.pop();
    draw(panel, []);
    await cx.settle();
    const list = records();
    assert.deepEqual(list.map((s) => s.profile), ["codex", "codex-reserve", "default"]);
    const items = closedItems(list, { now: Date.now() });
    assert.equal(new Set(items.map(([id]) => id)).size, 3);
    panel.chooseClosed(items[1][0], list, cx);
    assert.deepEqual(app.runs, [["space.new", { folder: feat, machine: "", argv: [`${home}/.local/bin/workbench`, "--here", "--session", "shared", "--codex-reserve"] }]]);
    assert.deepEqual(records().map((s) => Boolean(s.reopened)), [false, true, false]);
    raw.push(terminals[1]);
    draw(panel, [spaces[1]]);
    await cx.settle();
    assert.deepEqual(records().map((s) => s.profile), ["codex", "default"]);
    panel.resolveIds(cx, true);
    await cx.settle();
    assert.deepEqual(records().map((s) => s.profile), ["codex", "default"], "an argv lookup cannot delete the other account");
  });
});

await testAsync("a status change cannot move a verified Codex ID to another account, and an empty probe withdraws verification", async () => {
  for (const withdrawn of [false, true]) {
    storage.clear();
    const slow = Promise.withResolvers(), started = Promise.withResolvers();
    let probes = 0;
    const exec = async (cmd) => {
      if (cmd === "zsh") {
        const profiles = withdrawn ? ["codex", "codex-reserve"] : ["codex"];
        return { code: 0, stdout: profiles.map((p) => `x\tsame\tcodex\t${p}\t0m\t${feat}\tAudit`).join("\n") };
      }
      const t1 = { tool: "codex", id: "same", profile: "codex-reserve", created_ms: 100, pid: 200 };
      if (++probes === 2) {
        started.resolve();
        if (!withdrawn) await slow.promise;
      }
      return { code: 0, stdout: JSON.stringify({ failed: [], verified: probes === 1 ? { t1 } : {} }) };
    };
    await withRecovery(exec, async ({ cx, raw }) => {
      const panel = new SessionHistory("one"), open = run([codexIn("Audit", feat, "t1")]);
      raw.push({ address: "t1", state: "live", keep: true, created_ms: 100, foreground: { pid: 200, argv: ["codex", "resume", "same"] } });
      panel.followClosed(open, cx, raw, []);
      await cx.settle();
      assert.equal(panel.tracked.get("t1").profile, "codex-reserve");
      if (withdrawn) {
        panel.resolveIds(cx, true);
        await cx.settle();
      } else {
        panel.followClosed(open, cx, raw, [{ address: "t1", since: Date.now() }]);
        await started.promise;
        await cx.sleep(0);
      }
      raw.pop();
      panel.followClosed([], cx, raw);
      slow.resolve();
      await cx.settle();
      assert.deepEqual(JSON.parse(storage.get("repos.closed") ?? "[]"), [], withdrawn ? "withdrawn" : "pending");
    });
  }
});

await testAsync("a snapshot cannot name a replacement with the same address and tool", async () => {
  const slow = Promise.withResolvers(), requests = [];
  const exec = async (cmd, args) => {
    if (cmd === "zsh") return { code: 0, stdout: "" };
    requests.push(args);
    if (requests.length === 1) await slow.promise;
    const t1 = { tool: "codex", id: "old", profile: "codex", created_ms: 100, pid: 200 };
    return { code: 0, stdout: JSON.stringify({ failed: [], verified: { t1 } }) };
  };
  await withRecovery(exec, async ({ cx, raw, draw }) => {
    const panel = new SessionHistory("c1"), open = [codexIn("One", feat, "t1")];
    raw.push({ address: "t1", state: "live", keep: true, created_ms: 100, foreground: { pid: 200, argv: ["codex"] } });
    draw(panel, open);
    await cx.sleep(0);
    raw[0].foreground = { pid: 201, argv: ["codex", "resume", "new"] };
    draw(panel, open);
    slow.resolve();
    await cx.settle();
    assert.equal(requests.length, 2);
    assert.equal(panel.tracked.get("t1").id, "new");
    assert.ok(!panel.tracked.get("t1").profile);
  });
});

await testAsync("recovery retries only reported failures with later requests winning", async () => {
  const slow = Promise.withResolvers(), requests = [];
  const exec = async (cmd, args) => {
    if (cmd === "zsh") return { code: 0, stdout: "" };
    requests.push(args.slice(3));
    if (requests.length === 1) {
      await slow.promise;
      return { code: 1, stdout: '{"failed":["t2","t3"],"verified":{}}', stderr: "Unavailable" };
    }
    return { code: 0, stdout: '{"failed":[],"verified":{}}' };
  };
  await withRecovery(exec, async ({ cx, raw, draw }) => {
    const panel = new SessionHistory("c1");
    const open = ["t1", "t2", "t3"].map((t) => codexIn(t, feat, t));
    raw.push(...open.map(({ ps: [p] }) => ({ address: p.terminal, state: "live", keep: true })));
    draw(panel, open);
    await cx.sleep(0);
    raw.pop();
    draw(panel, open.slice(0, 2));
    slow.resolve();
    await cx.settle();
    assert.deepEqual(requests, [["--report", "t1:codex", "t2:codex", "t3:codex"], ["--report", "t3:none", "t2:codex"]]);
  });
});

await testAsync("a persistent recovery failure cannot starve other terminals of periodic verification", async () => {
  const requests = [];
  await withRecovery(async (cmd, args) => {
    if (cmd === "zsh") return { code: 0, stdout: "" };
    requests.push(args.slice(4));
    return { code: 1, stdout: '{"failed":["t2"],"verified":{}}', stderr: "Unavailable" };
  }, async ({ cx, raw, draw }) => {
    const panel = new SessionHistory("c1");
    raw.push(...["t1", "t2"].map((address) => ({ address, state: "live", keep: true })));
    draw(panel, raw.map((t) => codexIn(t.address, feat, t.address)));
    await cx.settle();
    for (let i = 0; i < 2; i++) {
      panel.resolveIds(cx, true);
      await cx.settle();
    }
    assert.deepEqual(requests[1], ["t2:codex"]);
    assert.deepEqual(requests[2].sort(), ["t1:codex", "t2:codex"]);
  });
});

await testAsync("the recovery timer retries one failed address, or all if the failure report is missing or invalid", async () => {
  for (const [stdout, retry] of [
    ['{"failed":["t2"],"verified":{}}', ["t2:codex"]],
    ['{"failed":["t2","t3"]}', ["t1:codex", "t2:codex"]],
    ["", ["t1:codex", "t2:codex"]],
    ["{", ["t1:codex", "t2:codex"]],
  ]) {
    const requests = [];
    const exec = async (cmd, args) => {
      if (cmd === "zsh") return { code: 0, stdout: "" };
      requests.push(args.slice(4));
      if (requests.length === 1) return { code: 1, stdout, stderr: "Unavailable" };
      return { code: 0, stdout: '{"failed":[],"verified":{}}' };
    };
    await withRecovery(exec, async ({ cx, raw, draw }) => {
      const panel = new SessionHistory("c1");
      raw.push(...["t1", "t2"].map((address) => ({ address, state: "live", keep: true })));
      draw(panel, raw.map((t) => codexIn(t.address, feat, t.address)));
      await cx.settle();
      panel.resolveIds(cx, true);
      await cx.settle();
      assert.deepEqual(requests, [["t1:codex", "t2:codex"], retry]);
    });
  }
});

await testAsync("ten simultaneous closes in one folder share all three missing listings", async () => {
  storage.clear();
  const history = new SessionHistory("one"), cx = context(), calls = [];
  const open = Array.from({ length: 10 }, (_, i) => codexIn(`Audit ${i}`, feat, `t${i}`));
  const raw = open.map(({ ps: [p] }, i) => ({ address: p.terminal, state: "live", foreground: { pid: i + 1, argv: ["codex", "resume", `c${i}`] } }));
  await withStandIn("exec", async (_cmd, args) => {
    calls.push(args);
    return { code: 0, stdout: "" };
  }, async () => {
    history.refresh(run(open), cx, raw);
    await cx.settle();
    history.refresh([], cx, []);
    await cx.settle();
    assert.deepEqual(calls.map((args) => args.slice(2)), Array(3).fill(["sessions-batch", feat]));
  });
});

await testAsync("an older close lookup cannot replace the result of a later close", async () => {
  storage.clear();
  const history = new SessionHistory("one"), cx = context(), slow = Promise.withResolvers(), reading = Promise.withResolvers();
  const open = run([codexIn("Audit", feat, "t1")]);
  const raw = [{ address: "t1", state: "live", foreground: { pid: 200, argv: ["codex", "resume", "same"] } }];
  let calls = 0;
  await withStandIn("exec", async () => {
    const earlier = !calls++;
    if (earlier) { reading.resolve(); await slow.promise; }
    return { code: 0, stdout: `x\tsame\tcodex\tcodex\t0m\t${feat}\t${earlier ? "Before" : "After"}` };
  }, async () => {
    history.refresh(open, cx, raw);
    await cx.settle();
    history.tracked.get("t1").profile = "codex";
    history.refresh([], cx, []);
    await reading.promise;
    history.refresh(open, cx, raw);
    await cx.sleep(0);
    history.tracked.get("t1").profile = "codex";
    history.refresh([], cx, []);
    for (let i = 0; i < 10 && !storage.get("repos.closed"); i++) await cx.sleep(0);
    assert.equal(JSON.parse(storage.get("repos.closed"))[0].title, "After");
    slow.resolve();
    await cx.settle();
    assert.equal(JSON.parse(storage.get("repos.closed"))[0].title, "After");
  });
});

await testAsync("a delayed listing cannot put back a session that resumed, or commit while disconnected", async () => {
  for (const replacement of ["resumed", "disconnected", "reopening", "unresolved"]) {
    storage.clear();
    const history = new SessionHistory("one"), cx = context(), slow = Promise.withResolvers(), reading = Promise.withResolvers();
    const open = run([codexIn("Audit", feat, "t1")]);
    const raw = [{ address: "t1", state: "live", foreground: { pid: 200, argv: ["codex", "resume", "same"] } }];
    let layout = "ready";
    await withStandIn("machines", () => [{ name: null, layout }], () => withStandIn("exec", async () => {
      reading.resolve();
      await slow.promise;
      return { code: 0, stdout: `x\tsame\tcodex\tcodex\t0m\t${feat}\tAudit` };
    }, async () => {
      history.refresh(open, cx, raw);
      await cx.settle();
      history.tracked.get("t1").profile = "codex";
      history.refresh([], cx, []);
      await reading.promise;
      if (replacement === "resumed") {
        history.refresh(open, cx, raw);
        await cx.sleep(0);
      } else if (replacement === "unresolved") {
        raw[0].foreground.argv = ["codex"];
        history.refresh(open, cx, raw);
        await cx.sleep(0);
      } else if (replacement === "disconnected") layout = "loading";
      else {
        const record = { ...closedRec("same", Date.now()), kind: "x", tool: "codex", profile: "codex", target: "same", reopened: { by: "other", at: Date.now() } };
        storage.set("repos.closed", JSON.stringify([record]));
      }
      const before = storage.get("repos.closed");
      slow.resolve();
      await cx.settle();
      assert.equal(storage.get("repos.closed"), before, replacement);
    }));
  }
});

await testAsync("recovery follows only kept local root agents, through moves, disconnects and window reopen", async () => {
  const requests = [];
  const exec = async (command, args) => {
    if (command !== "zsh") requests.push([command, ...args]);
    return { code: 0, stdout: "", stderr: "" };
  };
  await withRecovery(exec, async ({ cx, raw, draw }) => {
    const panel = new SessionHistory("c1");
    const open = [
      claudeIn("Fix", feat, "t1"), codexIn("Audit", feat, "t2a"),
      space("Plan", [[{ cwd: main, terminal: "t3", program: { agent: true, key: "antigravity" } }]]),
      codexIn("Remote", "/w", "dev/t4", { machine: "dev" }),
      codexIn("Parked", feat, "t5"), claudeIn("Child", feat, "t6"),
    ];
    raw.push(...open.map(({ ps: [p] }) => ({ address: p.terminal, state: "live", keep: true, program: p.program })));
    raw[4].keep = false;
    raw[5].parent = "t8";
    await withStandIn("checking", () => true, () => draw(panel, open));
    await withStandIn("appHome", () => "/tmp/test", async () => {
      draw(new SessionHistory("isolated"), open);
      await cx.settle();
    });
    assert.deepEqual(requests, []);
    draw(panel, open);
    await cx.settle();
    const command = ["python3", "-I", `${home}/.local/bin/workbench-recovery.py`, "snapshot", "--report"];
    const all = [...command, "t1:claude", "t2a:codex", "t3:agy"];
    assert.deepEqual(requests, [all], "the helper can identify a fresh Codex even without a resume argument");
    open[0] = claudeIn("Moved", feat, "t1");
    draw(panel, open);
    await cx.settle();
    for (const layout of ["loading", "unavailable", null]) {
      await withStandIn("machines", () => layout ? [{ name: null, layout }] : [], async () => {
        draw(panel, []);
        panel.resolveIds(cx, true);
        await cx.settle();
      });
    }
    assert.deepEqual(requests, [all], "neither a move nor a lost connection means close");
    const reopened = new SessionHistory("c2");
    draw(reopened, open);
    await cx.settle();
    assert.deepEqual(requests, [all, all]);
    const reports = [{ address: "t2a", since: 100 }];
    await withStandIn("agents", () => reports, async () => {
      for (let i = 0; i < 10; i++) {
        reports[0].since++;
        draw(reopened, open);
      }
      await cx.settle();
      assert.deepEqual(requests.splice(2), [[...command, "t2a:codex"]], "one retry for a burst of changes");
      reopened.resolveIds(cx, true);
      await cx.settle();
      assert.deepEqual(requests.splice(2), [all], "the regular ID timer also finds sessions saved after launch");
      raw[0].program = { key: "shell", shell: true };
      raw.splice(2, 1);
      draw(reopened, [open[1]]);
      await cx.settle();
      assert.deepEqual(requests.splice(2), [[...command, "t1:none", "t3:none"]], "a return to the shell and a closed pane");
    });
  });
});

await testAsync("a delayed snapshot and ID lookup cannot win over a close or a replacement at the same address", async () => {
  const requests = [], slow = Promise.withResolvers();
  const exec = async (command, args) => {
    if (command !== "zsh") requests.push(args.slice(4));
    if (requests.length <= 1) await slow.promise;
    const stdout = args[1] === SESSION_IDS && args.includes("t2") ? `t1\tclaude\t${home}/.claude\ts1\t${feat}\n` : "";
    return { code: 0, stdout, stderr: "" };
  };
  await withRecovery(exec, async ({ cx, raw, draw }) => {
    const panel = new SessionHistory("c1");
    raw.push({ address: "t1", keep: true, state: "live" }, { address: "t2", keep: true, state: "live" });
    draw(panel, [claudeIn("Fix", feat, "t1"), claudeIn("Docs", feat, "t2")]);
    await cx.sleep(0);
    assert.deepEqual(requests, [["t1:claude", "t2:claude"]]);
    raw.length = 0;
    draw(panel, []);
    raw.push({ address: "t1", keep: true, state: "live" });
    draw(panel, [codexIn("Fix", feat, "t1")]);
    await cx.sleep(0);
    assert.equal(requests.length, 1, "a second writer cannot overtake the first one");
    slow.resolve();
    await cx.settle();
    assert.deepEqual(requests[1].sort(), ["t1:codex", "t2:none"]);
    assert.equal(requests.length, 2);
    assert.equal(panel.tracked.get("t1").id, null, "the old Claude ID cannot attach to the new Codex");
  });
});

await testAsync("a failed snapshot never delays a queued close, and a failed close retries on the timer", async () => {
  const requests = [], slow = Promise.withResolvers();
  app.notes = [];
  const exec = async (command, args) => {
    if (command === "python3") {
      requests.push(args.at(-1));
      if (requests.length === 1) return slow.promise;
      if (requests.length === 2) return { code: 1, stderr: "Unavailable" };
    }
    return { code: 0, stdout: "", stderr: "" };
  };
  await withRecovery(exec, async ({ cx, raw, draw }) => {
    const panel = new SessionHistory("c1");
    raw.push({ address: "t1", keep: true, state: "live" });
    draw(panel, [claudeIn("Fix", feat, "t1")]);
    await cx.sleep(0);
    raw.length = 0;
    draw(panel, []);
    slow.reject(new Error("Unavailable"));
    await cx.settle();
    draw(panel, []);
    await cx.settle();
    assert.deepEqual(requests, ["t1:claude", "t1:none"]);
    assert.deepEqual(app.notes.map((n) => n.level), ["warning"], "warn only once during an outage");
    panel.resolveIds(cx, true);
    await cx.settle();
    assert.deepEqual(requests, ["t1:claude", "t1:none", "t1:none"]);
  });
});

await testAsync("the sidebar keeps a closed Claude session once workbench lists it, never a moved or live one, and drops it when live again", async () => {
  storage.clear();
  const target = `${home}/.claude/projects/x/s1.jsonl`;
  let listing = `r\t${target}\tclaude\tdefault\t0m\t${feat}\tFix login\n`;
  const looks = [];
  const exec = async (_cmd, args) => {
    if (args[1] === SESSION_IDS) return { code: 0, stdout: args.slice(3).includes("t1") ? `t1\tclaude\t${home}/.claude\ts1\t${feat}\n` : "", stderr: "" };
    if (args[0] === "-fc") return { code: 0, stdout: "", stderr: "" }; // no folder is gone
    looks.push(args.at(-1));
    return { code: 0, stdout: listing, stderr: "" };
  };
  await withStandIn("exec", exec, async () => {
    const panel = new SessionHistory("c1"), cx = context();
    const open = run([claudeIn("Fix", feat, "t1")]);
    await withStandIn("machines", () => [{ name: null, layout: "loading" }], () => panel.followClosed(run([]), cx));
    assert.equal(panel.tracked, null, "nothing is followed before this computer's layout is ready");
    panel.followClosed(open, cx);
    await cx.settle();
    assert.equal(panel.tracked.get("t1").id, "s1");
    panel.followClosed(run([claudeIn("Elsewhere", feat, "t1")]), cx);
    await cx.settle();
    assert.deepEqual([looks, storage.get("repos.closed")], [[], undefined], "a session that moved to another space is not closed");
    listing = "";
    panel.followClosed(run([]), cx);
    await cx.settle();
    assert.deepEqual([looks, storage.get("repos.closed")], [[feat, feat, feat], undefined], "one that workbench never lists is not kept");
    panel.followClosed(open, cx);
    await cx.settle();
    listing = `r\t${target}\tclaude\tdefault\t0m\t${feat}\tFix login\n`;
    panel.tracked.set("t2", { terminal: "t2", id: "s1", tried: true });
    panel.confirmClosed({ ...panel.tracked.get("t1") }, cx);
    await cx.settle();
    assert.equal(storage.get("repos.closed"), undefined, "one that is live again in another terminal is not closed");
    panel.tracked.delete("t2");
    panel.followClosed(run([]), cx);
    await cx.settle();
    const [kept] = JSON.parse(storage.get("repos.closed"));
    assert.deepEqual([kept.id, kept.target, kept.title, kept.folder, kept.path, kept.repo, kept.checkout], ["s1", target, "Fix login", feat, feat, "demo/atlas", "feat-x"]);
    app.runs = [];
    panel.chooseClosed("closed:claude:default:s1", [kept], cx);
    panel.followClosed(open, cx);
    await cx.settle();
    assert.deepEqual(JSON.parse(storage.get("repos.closed")), [], "live again, it leaves the list");
    panel.followClosed(run([]), cx);
    await cx.settle();
    panel.reopenLast(cx);
    await cx.settle();
    assert.equal(app.runs.length, 2, "reopened, live and closed again, it is offered again");
  });
});

await testAsync("the sidebar reads a Claude's session ID again when its state changes, and keeps one idle for minutes under the ID read after that", async () => {
  storage.clear();
  let id = "s1", reads = 0, since = Date.now();
  const listing = [`r\t${home}/.claude/projects/x/s1.jsonl\tclaude\tdefault\t10m\t${feat}\tBefore the clear`, `r\t${home}/.claude/projects/x/s2.jsonl\tclaude\tdefault\t10m\t${feat}\tAfter it`].join("\n");
  const exec = async (_cmd, args) => {
    if (args[1] !== SESSION_IDS) return { code: 0, stdout: listing, stderr: "" };
    reads++;
    return { code: 0, stdout: `t1\tclaude\t${home}/.claude\t${id}\t${feat}\n`, stderr: "" };
  };
  await withStandIn("exec", exec, () => withStandIn("agents", () => [{ address: "t1", since }], async () => {
    const panel = new SessionHistory("c1"), cx = context();
    const open = run([claudeIn("Fix", feat, "t1")]);
    panel.followClosed(open, cx);
    await cx.settle();
    panel.followClosed(open, cx);
    await cx.settle();
    assert.deepEqual([reads, panel.tracked.get("t1").id], [1, "s1"], "no state change, no read");
    // A /clear: the state changes, and with it the session, after the last read.
    await new Promise((resolve) => setTimeout(resolve, 5));
    id = "s2";
    since = Date.now();
    panel.followClosed(open, cx);
    await cx.settle();
    assert.deepEqual([reads, panel.tracked.get("t1").id], [2, "s2"]);
    panel.followClosed(run([]), cx);
    await cx.settle();
    assert.deepEqual(JSON.parse(storage.get("repos.closed")).map((r) => r.id), ["s2"], "idle for 10 minutes, kept under the ID read after its last state change");
    storage.clear();
    panel.followClosed(open, cx);
    await cx.settle();
    await new Promise((resolve) => setTimeout(resolve, 5));
    id = "s3";
    since = Date.now();
    panel.followClosed(open, cx);
    panel.followClosed(run([]), cx);
    await cx.settle();
    assert.equal(storage.get("repos.closed"), undefined, "one closed before its ID was read again is not kept");
  }));
});

await testAsync("the sidebar keeps a closed Codex session matched by its last activity and hides it while resumed", async () => {
  storage.clear();
  let listing = "", argv = "codex\t--no-daemon";
  const exec = async (_cmd, args) => {
    if (args[1] === SESSION_IDS) {
      const terminals = args.slice(3).filter((_, i) => i % 2 === 0);
      return { code: 0, stdout: terminals.map((t) => `${t}\targv\t${t === "t5" ? argv : "codex\t--no-daemon"}\n`).join(""), stderr: "" };
    }
    return { code: 0, stdout: listing, stderr: "" };
  };
  // When each one's state last changed: Fresh in the minute before last, the others just now.
  const agents = () => ["t5", "t6", "t7", "t8"].map((address) => ({ address, since: Date.now() - (address === "t7" ? 80_000 : 20_000) }));
  await withStandIn("exec", exec, () => withStandIn("agents", agents, async () => {
    const panel = new SessionHistory("c1"), cx = context();
    panel.followClosed(run([codexIn("Audit", feat, "t5"), codexIn("Review", feat, "t6")]), cx);
    await cx.settle();
    listing = `x\tc1\tcodex\tcodex-reserve\t0m\t${feat}\tAudit the API\n`;
    panel.followClosed(run([codexIn("Review", feat, "t6")]), cx);
    await cx.settle();
    assert.equal(storage.get("repos.closed"), undefined, "not while another Codex runs there that could be the one listed");
    panel.followClosed(run([]), cx);
    await cx.settle();
    const [kept] = JSON.parse(storage.get("repos.closed"));
    assert.deepEqual([kept.id, kept.kind, kept.profile, kept.title, kept.folder, kept.checkout], ["c1", "x", "codex-reserve", "Audit the API", feat, "feat-x"]);
    argv = "codex\t--no-daemon\tresume\tc1";
    panel.followClosed(run([codexIn("Audit", feat, "t5")]), cx);
    await cx.settle();
    assert.deepEqual(panel.availableClosed(Date.now()), [], "resumed, it leaves the list");
    panel.followClosed(run([codexIn("Audit", feat, "t5"), codexIn("Fresh", feat, "t7")]), cx);
    await cx.settle();
    localStorage.setItem("repos.closed", JSON.stringify([{ ...kept, id: "c0", target: "c0", profile: "codex", at: Date.now() - 60_000 }]));
    listing = `x\tc0\tcodex\tcodex\t0m\t${feat}\tKept before\nx\tc2\tcodex\tcodex\t1m\t${feat}\tFresh work\n`;
    panel.followClosed(run([codexIn("Audit", feat, "t5")]), cx);
    await cx.settle();
    assert.deepEqual(JSON.parse(storage.get("repos.closed")).map((r) => r.id), ["c2", "c0"], "an already recorded session is not it");
    panel.followClosed(run([codexIn("Audit", feat, "t5"), codexIn("Child", feat, "t8")]), cx);
    await cx.settle();
    listing = `x\tc3\tcodex\tcodex\t0m\t${feat}\tA sub-agent's thread\n`;
    const child = [{ address: "t9", state: "live", parent: "t5", machine: null, cwd: `${feat}/web`, program: { key: "codex" } }];
    await withStandIn("terminals", () => child, async () => {
      panel.followClosed(run([codexIn("Audit", feat, "t5")]), cx);
      await cx.settle();
    });
    assert.deepEqual(JSON.parse(storage.get("repos.closed")).map((r) => r.id), ["c2", "c0"], "not while a sub-agent's child terminal, which the sidebar does not follow, runs Codex there");
  }));
});

await testAsync("only the open repo or checkout menu reads closed sessions, including changes from other windows", async () => {
  const panel = drawPanel(), cx = { ...context(), ...pressContext() };
  const items = run([agent("Fix", main)]), { group } = items[0], [place] = group.places;
  panel.engine.git.set(main, null);
  const draw = () => {
    panel.sessions.refresh(items, cx);
    return [panel.repoRow(group, false, {}), panel.placeRow(place, 1, group.key, false, {})];
  };
  const now = Date.now(), fix = closedRec("fix", now), gone = closedRec("gone", now, { path: feat });
  const { getItem } = localStorage;
  let reads = 0;
  localStorage.getItem = (key) => { if (key === "repos.closed") reads++; return getItem(key); };
  const folders = [];
  app.runs = [];
  storage.clear();
  try {
    await withStandIn("exec", async (_cmd, args) => {
      folders.push(args.slice(3));
      return { code: 0, stdout: args.includes(feat) ? feat : "", stderr: "" };
    }, async () => {
      const [repo] = draw();
      assert.equal(reads, 0);
      storage.set("repos.closed", JSON.stringify([gone, closedRec("expired", now - 8 * DAY), { ...fix, reopened: { by: "c2", at: now } }]));
      getRow(repo, `more-${group.id}`).click(null, cx);
      await cx.settle();
      assert.deepEqual(folders, [[feat]]);
      reads = 0;
      const [menu, checkout] = draw();
      assert.equal(reads, 1);
      assert.match(getRow(menu, `menu-closed:claude:default:gone-${group.id}`).tip, /was removed/);
      assert.equal(getRow(menu, `menu-closed:claude:default:fix-${group.id}`), undefined);
      storage.set("repos.closed", JSON.stringify([gone, fix]));
      for (const handler of checkout.presses.right) handler(null, cx);
      await cx.settle();
      assert.deepEqual(folders, [[feat], [main]]);
      assert.equal(getRow(draw()[1], `menu-closed:claude:default:gone-${place.id}`), undefined);
      storage.set("repos.closed", JSON.stringify([{ ...fix, reopened: { by: "c2", at: now } }]));
      assert.equal(getRow(draw()[1], `menu-closed:claude:default:fix-${place.id}`), undefined);
      storage.set("repos.closed", JSON.stringify([{ ...fix, reopened: { by: "c2", at: now - 301_000 } }]));
      const shown = getRow(draw()[1], `menu-closed:claude:default:fix-${place.id}`);
      storage.set("repos.closed", JSON.stringify([gone]));
      shown.click(null, cx);
      assert.deepEqual(app.runs, [["space.new", { folder: main, machine: "", argv: [`${home}/.local/bin/workbench`, "--here", "--session", fix.target] }]]);
      await cx.settle();
      reads = 0;
      const [closed] = draw();
      assert.equal(reads, 0, "closing the menu stops history reads");
      await withStandIn("exec", async () => { throw new Error("spawn zsh ENOENT"); }, async () => {
        getRow(closed, `more-${group.id}`).click(null, cx);
        await cx.settle();
        assert.ok("click" in getRow(draw()[0], `menu-closed:claude:default:gone-${group.id}`), "a failed check leaves the item on");
      });
      panel.openWaiting(group, cx);
      reads = 0;
      draw();
      assert.equal(reads, 0, "the waiting menu replaces history");
    });
  } finally {
    localStorage.getItem = getItem;
    storage.clear();
  }
});

await testAsync("a repo menu checks sessions hidden at open and ignores late results for previous folders", async () => {
  const panel = drawPanel(), cx = { ...context(), ...pressContext() };
  const items = run([agent("Fix", main)]), { group } = items[0];
  const draw = (context = cx) => {
    panel.sessions.refresh(items, context);
    return panel.repoRow(group, false, {});
  };
  const now = Date.now(), gone = closedRec("gone", now, { path: feat });
  const folders = [], slow = Promise.withResolvers();
  await withStandIn("exec", async (_cmd, args) => {
    folders.push(args.slice(3));
    if (args.includes(main)) await slow.promise;
    return { code: 0, stdout: args.includes(feat) ? feat : "", stderr: "" };
  }, async () => {
    storage.set("repos.closed", JSON.stringify([gone]));
    const repo = draw();
    storage.set("repos.closed", JSON.stringify([{ ...gone, reopened: { by: "c2", at: now } }]));
    getRow(repo, `more-${group.id}`).click(null, cx);
    storage.set("repos.closed", JSON.stringify([gone]));
    draw();
    await cx.settle();
    const row = getRow(draw(), `menu-closed:claude:default:gone-${group.id}`);
    assert.match(row.tip, /was removed/);
    assert.equal("click" in row, false);
    await cx.settle();
    assert.deepEqual(folders, [[feat]]);

    const old = context();
    storage.set("repos.closed", JSON.stringify([closedRec("fix", now)]));
    draw(old);
    storage.set("repos.closed", JSON.stringify([gone]));
    draw();
    await cx.settle();
    slow.resolve();
    await old.settle();
    assert.deepEqual(folders, [[feat], [main], [feat]]);
    assert.match(getRow(draw(), `menu-closed:claude:default:gone-${group.id}`).tip, /was removed/);
  });
  storage.clear();
});

await testAsync("a closed session reopens as a saved session does, from its menu item or the palette, unless its folder is gone", async () => {
  storage.clear();
  app.home = home;
  app.runs = [];
  app.notes = [];
  let gone = "";
  const exec = async () => ({ code: 0, stdout: gone, stderr: "" });
  await withStandIn("exec", exec, async () => {
    const copy = (copyId) => new SessionHistory(copyId);
    // A copy that runs a later palette command, after the last one's claim.
    const later = (copyId) => { storage.delete("repos.reopen"); return copy(copyId); };
    const panel = copy("c1"), cx = context();
    panel.reopenLast(cx);
    copy("c0").reopenLast(cx);
    await cx.settle();
    assert.deepEqual(app.notes.map((n) => [n.title, n.level]), [["No recently closed session", "info"]], "one command, which every shown copy gets, says so once");
    const record = { ...closedRec("s1", Date.now() - 60_000, { path: feat }), title: "Fix login" };
    const older = { ...closedRec("s0", Date.now() - 120_000, { path: feat }), title: "Older" };
    const resume = (r) => ["space.new", { folder: feat, machine: "", argv: [`${home}/.local/bin/workbench`, "--here", "--session", r.target] }];
    localStorage.setItem("repos.closed", JSON.stringify([record]));
    assert.equal(panel.chooseClosed("copy-path", [record], cx), false, "another item is the menu's own");
    assert.equal(panel.chooseClosed("closed:claude:default:s1", [record], cx), true);
    assert.deepEqual(app.runs, [resume(record)]);
    panel.reopenLast(cx);
    await cx.settle();
    assert.deepEqual([app.runs.length, app.notes.length], [1, 2], "a resumed one does not reopen twice");
    app.runs = [];
    localStorage.setItem("repos.closed", JSON.stringify([record, older]));
    const one = later("c2");
    one.reopenLast(cx);
    one.reopenLast(cx);
    await cx.settle();
    assert.deepEqual(app.runs, [resume(record), resume(older)], "two runs in one copy resume the newest once, then the next");
    app.runs = [];
    localStorage.setItem("repos.closed", JSON.stringify([record, older]));
    const [first, second] = [later("c3"), copy("c4")];
    first.reopenLast(cx);
    second.reopenLast(cx);
    await cx.settle();
    assert.deepEqual(app.runs, [resume(record)], "the one command, which every shown copy gets, resumes once");
    app.runs = [];
    localStorage.setItem("repos.closed", JSON.stringify([{ ...record, reopened: { by: "c3", at: Date.now() - 301_000 } }]));
    later("c7").reopenLast(cx);
    await cx.settle();
    assert.deepEqual(app.runs, [resume(record)], "a resume that never went live within 5 minutes is offered again");
    localStorage.setItem("repos.closed", JSON.stringify([record]));
    gone = `${feat}\n`;
    later("c5").reopenLast(cx);
    await cx.settle();
    assert.deepEqual(app.notes.at(-1), { title: "Can't reopen “Fix login”: folder removed", body: feat, level: "warning", icon: warningIcon });
    assert.deepEqual([app.runs.length, JSON.parse(storage.get("repos.closed"))], [1, [record]], "a removed folder leaves the record offered");
    await withStandIn("exec", async () => { throw new Error("spawn zsh ENOENT"); }, async () => {
      later("c8").reopenLast(cx);
      await cx.settle();
    });
    assert.deepEqual(app.notes.at(-1), { title: "Couldn't reopen “Fix login”", body: "spawn zsh ENOENT", level: "error" }, "a folder check that fails says so");
    const fresh = panelOf("c6");
    fresh.openMenu("repo-demo/atlas", cx, null, { repo: "demo/atlas" });
    await cx.settle();
    assert.deepEqual([...fresh.sessions.missing], [feat], "a menu with closed sessions finds the removed folders");
  });
});

test("a session hides a matching branch suffix but keeps its full title on hover", () => {
  const title = "Review | feature | main";
  const [place] = run([agent(title, main)])[0].group.places;
  const row = panelOf().sessionRow(place.entries[0], place, 0, false, null, {});
  assert.equal(row.flat(Infinity).at(-1), "Review | feature");
  assert.ok(row.tip.includes(title) && row.tip.includes(main) && row.tip.includes("Claude Code") && row.tip.includes("Unreported"));
});

test("a focused row's Enter does what a click does, the menu keys open its menu, and Esc gives the keyboard back to the row", () => {
  app.runs = [];
  const [place] = run([agent("Fix", main)])[0].group.places;
  const e = place.entries[0];
  let focused = false, focusCalls = 0;
  const handle = { is_focused: () => focused, focus() { focusCalls++; } };
  const panel = panelOf();
  panel.focus.handles.set(e.id, handle);
  const row = panel.sessionRow(e, place, 0, true, null, {});
  assert.deepEqual([...panel.focus.drawn], [e.id], "the row asks for its focus handle");
  const cx = { stop_propagation() {}, notify() {} };
  row.keyDown({ keystroke: "enter" }, cx);
  assert.deepEqual(app.runs, [], "a key from the row's \"…\" or menu is theirs");
  focused = true;
  row.keyDown({ keystroke: "enter" }, cx);
  row.keyDown({ keystroke: "enter", is_held: true }, cx);
  assert.deepEqual(app.runs, [["pane.focus", { pane: e.pane }]], "Enter shows the session once, as a click does");
  for (const keystroke of ["shift-f10", "menu"]) {
    panel.menu = null;
    row.keyDown({ keystroke }, cx);
    assert.equal(panel.menu?.id, e.id, `${keystroke} opens the row's menu`);
  }
  panel.closeMenu(cx);
  assert.equal(focusCalls, 1, "closing the menu gives the keyboard back to the row");
  panel.openMenu(e.id, cx);
  panel.closeMenu(cx, false);
  assert.equal(focusCalls, 1, "a press outside the menu leaves the keyboard where it went");
});

test("a focused row shows its ring after Tab or an arrow moved the keyboard, not after a click", () => {
  const [place] = run([agent("Fix", main)])[0].group.places;
  const panel = panelOf();
  const t = { accent: "accent" };
  const ringOf = (row) => row.ring({ border_color: (color) => color });
  const cx = { notify() {} };
  let row = panel.sessionRow(place.entries[0], place, 0, true, null, t);
  assert.equal(ringOf(row), "#00000000", "no ring before a key moved the keyboard");
  panel.focus.keyMoved({ keystroke: "a" }, cx);
  assert.equal(ringOf(panel.sessionRow(place.entries[0], place, 0, true, null, t)), "#00000000", "typing is no move");
  for (const [keystroke, press] of [["tab", "left"], ["down", "right"]]) {
    panel.focus.keyMoved({ keystroke }, cx);
    row = panel.sessionRow(place.entries[0], place, 0, true, null, t);
    assert.equal(ringOf(row), "accent", `${keystroke} shows the ring`);
    for (const handler of row.presses[press]) handler(null, { ...cx, stop_propagation() {}, timer: { after() {} } });
    panel.menu = null; // a right press also opened the row's menu
    assert.equal(ringOf(panel.sessionRow(place.entries[0], place, 0, true, null, t)), "#00000000", `a ${press} press hides it`);
  }
});

test("checkout actions get space before stash hints and the menu can display all Git rows", () => {
  const panel = panelOf(), cx = pressContext();
  panel.openMenu("checkout", cx);
  const git = { branch: "main", upstream: "origin/main", gitDir: "/r/.git/worktrees/x", common: "/r/.git" };
  const acts = gitActions({ git, config: {}, facts: { dirty: false, stash: "other" } });
  const menu = panel.rowMenu("checkout", {
    label: "Checkout", caption: () => "main → origin/main", items: () => checkoutItems(git, acts, false),
  }, {});
  assert.equal(menu.width, 320);
  assert.ok(getRow(menu, "actions-checkout").maxHeight >= 580);
  const pop = getRow(menu, "menu-pop-checkout");
  assert.equal(pop.label, "Pop stash, newest stash is from elsewhere");
  assert.deepEqual([pop[1].flexRule, pop[2].flexRule], ["flex_initial", "flex_1"]);
  assert.match(pop.tip, /newest stash/i);
  assert.equal(panel.rowMenu("plain", { label: "Session", items: () => withActions(kidMenu({ kept: false })) }, {}).width, 260);
});

test("a long recently closed title leaves room for the checkout and age", () => {
  const record = { ...closedRec("a", 0), title: "Review a change to the sidebar with a long session title", checkout: "feat/a-long-checkout-name-that-must-shorten" };
  const items = () => closedItems([record], { now: 3600000, repo: true });
  const menu = panelOf().rowMenu("repo", { label: "Repo", items }, {});
  const [, title, hint] = getRow(menu, "menu-closed:claude:default:a-repo");
  assert.equal(menu.width, 320);
  assert.equal(title.flexRule, "flex_1");
  assert.equal(hint.flexRule, "flex_initial");
  assert.equal(hint.maxWidth, 160);
  assert.equal(hint.ellipsis, "middle");
  assert.equal(hint[0], record.checkout + " · 1h");
});

test("a zoomed checkout menu fits the window and Up reveals the last action below the caption", () => {
  const panel = panelOf(), cx = pressContext();
  panel.openMenu("checkout", cx);
  app.viewport = { width: 560, height: 640 };
  app.zoom = 2;
  try {
    const menu = panel.rowMenu("checkout", {
      label: "Checkout", caption: () => "main", items: () => checkoutItems({ gitDir: "/x", common: "/r" }, null, false),
    }, {});
    const list = getRow(menu, "actions-checkout");
    assert.equal(menu.width, 264);
    assert.equal(list.maxHeight, 292);
    assert.equal(list.overflow, "overflow_y_scroll");
    assert.equal(getRow(menu, "bar-actions-checkout").scrollMode, "always");
    menu.keyDown({ key: "up" }, cx);
    assert.equal(list.scroll.at, list.kids.length - 1);
    assert.equal(list.kids.at(-1).label, "Remove worktree…");
  } finally {
    delete app.viewport;
    delete app.zoom;
  }
});

test("a PR that arrives while the checkout menu is open does not move the keyboard to another action", () => {
  const panel = panelOf(), cx = pressContext();
  panel.openMenu("checkout", cx);
  let selected, pr;
  const menu = () => panel.rowMenu("checkout", {
    label: "Checkout", items: () => checkoutItems({}, null, false, pr), choose: (key) => { selected = key; },
  }, {});
  const initial = menu();
  const fetch = menuRows(checkoutItems({}, null, false)).find((row) => row?.key === "fetch");
  for (let i = 0; i < fetch.stop; i++) initial.keyDown({ key: "down" }, cx);
  assert.equal(getRow(initial, "actions-checkout").scroll.at, 6);
  pr = { number: 131 };
  menu().keyDown({ key: "enter" }, cx);
  assert.equal(selected, "fetch");
});

test("a menu item that is off draws its icon in the dim color of its label", () => {
  const t = { foreground: "fg", muted: "muted", dim: "dim" };
  const items = () => [["on", "On", "on.svg", { enabled: true, busy: false }], ["off", "Off", "off.svg", { enabled: false, busy: false, hint: "why" }]];
  const menu = panelOf().rowMenu("r", { label: "R", items }, t);
  const colors = (key) => {
    const item = getRow(menu, `menu-${key}-r`);
    return [item.color, item[0].color];
  };
  assert.deepEqual([colors("on"), colors("off")], [["fg", "muted"], ["dim", "dim"]]);
});

// The cx of a press, whose 0 ms timers run when the test calls `cx.timers.run()`.
function pressContext() {
  const timers = [];
  return { notify() {}, stop_propagation() {}, timer: { after: (_ms, fn) => timers.push(fn) }, timers: { run: () => timers.splice(0).forEach((fn) => fn()) } };
}

await testAsync("a press gives the keyboard back to the focused pane once it is over, as an Agents row does, unless the click moved it", async () => {
  const [place] = run([agent("Fix", main)])[0].group.places;
  const e = place.entries[0];
  const { div } = await import("gpui-kit");
  const { RowFocus } = await import("../herdr-app/mods/repo-agents/focus.js");
  // What herdr says has the keyboard, and whether the pressed row still has it after the press.
  const cases = [[{ pane: "p1", terminal: "t1" }, true], [{ pane: null, terminal: "t2" }, true], [{ pane: "p1", terminal: "t1" }, false]];
  const pressed = (focused, kept, row) => withStandIn("focused", () => focused, () => {
    app.runs = [];
    const cx = pressContext();
    for (const handler of row(kept).presses.left) handler(null, cx);
    assert.deepEqual(app.runs, [], "nothing moves during the press");
    cx.timers.run();
    return app.runs;
  });
  const spacesRow = (kept) => {
    const panel = panelOf();
    panel.focus.handles.set(e.id, { is_focused: () => kept, focus() {} });
    return panel.sessionRow(e, place, 0, true, null, {});
  };
  const agentsRow = (kept) => {
    const focus = new RowFocus();
    focus.handles.set("agent-a1", { is_focused: () => kept, focus() {} });
    return focus.focusable(div(), "agent-a1", { activate() {} }, {});
  };
  const expected = [[["pane.focus", { pane: "p1" }]], [["pane.focus", { terminal: "t2" }]], []];
  for (const [i, [focused, kept]] of cases.entries()) {
    assert.deepEqual(await pressed(focused, kept, spacesRow), expected[i], `Spaces, case ${i}`);
    assert.deepEqual(await pressed(focused, kept, agentsRow), expected[i], `Agents, case ${i}`);
  }
});

await testAsync("a right press that opens a row's menu leaves the keyboard in the menu, though GPUI gave it to the row", async () => {
  const [place] = run([agent("Fix", main)])[0].group.places;
  const e = place.entries[0];
  const panel = panelOf();
  const moves = [];
  panel.focus.menuFocus = { focus() { moves.push("menu"); }, is_focused: () => false };
  panel.focus.handles.set(e.id, { is_focused: () => true, focus() { moves.push("row"); } });
  await withStandIn("focused", () => ({ pane: "p1", terminal: "t1" }), () => {
    app.runs = [];
    const cx = pressContext();
    for (const handler of panel.sessionRow(e, place, 0, true, null, {}).presses.right) handler(null, cx);
    cx.timers.run();
    assert.equal(panel.menu?.id, e.id);
    assert.deepEqual([app.runs, moves.at(-1)], [[], "menu"]);
  });
});

await testAsync("a menu that a press opened gives the keyboard back to the focused pane when it closes, one opened from a focused row back to the row", async () => {
  const [place] = run([agent("Fix", main)])[0].group.places;
  const e = place.entries[0];
  let rowHas = false, rowFocused = 0;
  const panel = panelOf();
  panel.focus.handles.set(e.id, { is_focused: () => rowHas, focus() { rowFocused++; } });
  const cx = { notify() {} };
  await withStandIn("focused", () => ({ pane: "p1", terminal: "t1" }), () => {
    app.runs = [];
    panel.openMenu(e.id, cx);
    panel.closeMenu(cx);
    assert.deepEqual([app.runs, rowFocused], [[["pane.focus", { pane: "p1" }]], 0], "Esc or a pick hands the keyboard back to the pane");
    app.runs = [];
    rowHas = true;
    panel.openMenu(e.id, cx);
    panel.closeMenu(cx);
    assert.deepEqual([app.runs, rowFocused], [[], 1]);
  });
});

await testAsync("the focus command takes the keyboard after pane navigation, or after any overlay the sidebar opened while a row had it, not after one opened while it was elsewhere", () => engineRepos(async ({ a, b, git, commit, cx, view }) => {
  let rowHas = false, focusCalls = 0;
  const panel = panelOf();
  panel.focus.listed = ["repo-x"];
  panel.engine = new GitEngine(() => view, () => {}, (props) => panel.openStart(props), (spec) => panel.showOverlay(spec));
  panel.focus.handles.set("repo-x", { is_focused: () => rowHas, focus() { focusCalls++; } });
  commit(b, "theirs");
  git(b, ["push", "-q"]);
  git(a, ["fetch", "-q"]);
  view.items = [working(a)];
  panel.focusCommand();
  assert.equal(focusCalls, 1, "pane navigation");
  const overlays = {
    "repo-start": () => panel.openStart({}),
    "repo-git": () => panel.engine.openGitFor("settings", a),
    "repo-confirm": () => panel.engine.request("pull", a, cx),
    accounts: () => panel.openAccounts(),
  };
  for (const [mod, open] of Object.entries(overlays)) {
    for (const had of [false, true]) {
      rowHas = had;
      app.overlays = [];
      const before = focusCalls;
      await open();
      await cx.settle();
      assert.deepEqual(app.overlays.map((o) => o.mod), [mod]);
      panel.focusCommand();
      assert.equal(focusCalls - before, had ? 1 : 0, `${mod} opened while ${had ? "a row" : "nothing here"} had the keyboard`);
      panel.focusCommand();
      assert.equal(focusCalls - before, had ? 2 : 1, `then pane navigation, after ${mod}`);
    }
  }
}));

test("Rename space… and Close space, whose prompts are Herdr's, leave the keyboard after them where an overlay of the sidebar's would", () => {
  const [place] = run([agent("Fix", main)])[0].group.places;
  const e = place.entries[0];
  for (const [item, command] of [["rename", "space.rename"], ["close", "space.close"]]) {
    for (const had of [false, true]) {
      const panel = panelOf();
      let focusCalls = 0, menu = null;
      panel.focus.listed = [e.id];
      panel.focus.handles.set(e.id, { is_focused: () => had, focus() { focusCalls++; } });
      panel.more = (_id, m) => { menu = m; return []; };
      panel.hovered = e.id;
      panel.sessionRow(e, place, 0, true, null, {});
      app.runs = [];
      menu.choose(item, { notify() {} });
      assert.deepEqual(app.runs, [[command, { id: e.space }]]);
      panel.focusCommand();
      assert.equal(focusCalls, had ? 1 : 0, `the "focus" after ${command}'s prompt, opened while ${had ? "a row" : "nothing here"} had the keyboard`);
    }
  }
});

test("← folds and → unfolds a focused row, and a repo, remote, session or saved session row keeps its click", () => {
  app.home = home;
  app.runs = [];
  storage.clear();
  const { group } = run([agent("Fix", main)])[0];
  const [checkout] = group.places;
  const remote = { id: "remote-w", key: "remote-w", label: "w", path: "/w", machine: "studio", branch: null, entries: [] };
  const panel = panelOf();
  Object.assign(panel, { folded: new Set(), agents: [], engine: { git: new Map() } });
  const cx = { notify() {}, stop_propagation() {} };
  const rows = [["repo", group, () => panel.repoRow(group, false, {})], ["checkout", checkout, () => panel.placeRow(checkout, 1, group.key, false, {})], ["remote", remote, () => panel.placeRow(remote, 0, null, false, {})]];
  for (const [name, x, draw] of rows) {
    panel.focus.handles.set(x.id, { is_focused: () => true, focus() {} });
    for (const [keystroke, folded] of [["left", true], ["left", true], ["right", false], ["right", false]]) {
      draw().keyDown({ keystroke }, cx);
      assert.equal(panel.folded.has(x.key), folded, `${keystroke} on the ${name} row`);
    }
  }
  for (const [name, x, draw] of rows.filter(([name]) => name !== "checkout")) {
    draw().click({ click_count: 1 }, cx);
    assert.equal(panel.folded.has(x.key), true, `a click folds the ${name} row`);
    draw().click({ click_count: 1 }, cx);
    assert.equal(panel.folded.has(x.key), false, `a second click unfolds the ${name} row`);
  }
  assert.equal(rows[2][2]().tip, "studio · w\n/w", "a remote row names its machine and folder, with no copy hint");
  const e = checkout.entries[0];
  panel.sessionRow(e, checkout, 2, true, null, {}).click({ click_count: 1 }, cx);
  const s = { kind: "r", target: "/t/old.jsonl", tool: "claude", profile: "default", age: "2h", folder: main, title: "Old" };
  panel.savedRow("saved-old", s, checkout, 2, {}, { list: [s] }).click({ click_count: 1 }, cx);
  assert.deepEqual(app.runs, [["pane.focus", { pane: e.pane }], ["space.new", { folder: main, machine: "", argv: [`${home}/.local/bin/workbench`, "--here", "--session", "/t/old.jsonl"] }]]);
});

await testAsync("pane navigation gives the keyboard to the shown session's row, else the first row, with its ring", async () => {
  app.home = home;
  const handles = new Map();
  const handle = (id) => ({ focus() { handles.set(id, (handles.get(id) ?? 0) + 1); } });
  const focusWith = (list) => withStandIn("spaces", () => list.map((x) => x.s), () => withStandIn("panes", () => list.flatMap((x) => x.ps), () => {
    const ids = sidebar(list).items[0].group.places[0].entries.map((e) => e.id);
    const panel = panelOf();
    panel.focus.listed = ["repo-x", ...ids];
    for (const id of panel.focus.listed) panel.focus.handles.set(id, handle(id));
    panel.focusCommand();
    assert.equal(panel.focus.keyboard, true);
    return ids;
  }));
  const [, shown] = await focusWith([agent("A", main), agent("B", main, { active: true })]);
  assert.deepEqual([...handles], [[shown, 1]]);
  handles.clear();
  await focusWith([agent("A", main), agent("B", main)]);
  assert.deepEqual([...handles], [["repo-x", 1]], "with no session shown, the first row");
});

await testAsync("a short confirmation keeps the warning and title scrollable above the buttons", async () => {
  const { default: Confirm } = await import("../herdr-app/mods/repo-confirm/main.js");
  app.viewport = { width: 600, height: 300 };
  app.zoom = 3;
  app.props = { title: "Abort the merge in main?", detail: "This drops the conflict fixes.", destructive: true, verb: "Abort merge" };
  try {
    const root = new Confirm().render();
    const detail = getRow(root, "repo-confirm-detail");
    assert.equal(detail.overflow, "overflow_y_scrollbar");
    assert.ok(detail.flat(Infinity).includes(app.props.title));
    assert.ok(detail.flat(Infinity).includes(app.props.detail));
    assert.equal(getRow(detail, "yes"), undefined);
    assert.ok(getRow(root, "yes"));
    assert.ok(getRow(root, "no"));
  } finally {
    delete app.props;
    delete app.viewport;
    delete app.zoom;
  }
});

await testAsync("in a short Git dialog the toolbar scrolls with the output and leaves space below the tabs", async () => {
  const { default: Git } = await import("../herdr-app/mods/repo-git/main.js");
  app.viewport = { width: 600, height: 300 };
  app.zoom = 3;
  try {
    const view = Object.assign(new Git(), { tab: "output", checkout: "/example", log: [] });
    const root = view.render();
    const list = getRow(root, "rg-log");
    assert.equal(list.overflow, "overflow_y_scrollbar");
    assert.ok(getRow(list, "rg-filter"));
    assert.ok(getRow(list, "rg-terminal"));
    assert.ok(getRow(root, "rg-tabs"));
    assert.equal(getRow(root, "rg-esc"), undefined);
    view.tab = "settings";
    Object.assign(view, { status: {}, scope: "all", globalFile: new Set(), entries: [], repo: "example" });
    const settings = getRow(view.render(), "rg-settings");
    assert.equal(settings.overflow, "overflow_y_scrollbar");
    assert.ok(getRow(settings, "rg-minutes-4"));
  } finally {
    delete app.viewport;
    delete app.zoom;
  }
});

await testAsync("Accounts in a narrow dialog stacks the usage below each account and pool", async () => {
  const { default: Accounts } = await import("../herdr-app/mods/accounts/main.js");
  const { accounts } = await import("../herdr-app/mods/accounts/model.js");
  const open = () => Object.assign(new Accounts(), {
    at: 0, agents: [], logins: new Map(), refreshed: new Set(), scroll: { scroll_to_item() {} },
    list: accounts("codex\tprimary\t\t/primary\tok\ta@example.org\tpro\t12\t\t90\nagy\tagy\tGemini\t\tok\tb@example.org\t\t20\t\t60"),
  });
  app.viewport = { width: 560, height: 400 };
  app.zoom = 2;
  try {
    const view = open();
    const root = view.render();
    const list = getRow(root, "acc-list");
    const row = getRow(list, "acc-codex-primary");
    assert.ok(row.flat(Infinity).includes("primary"));
    assert.ok(row.flat(Infinity).includes("5h 12%"));
    assert.ok(list.flat(Infinity).includes("week 60%"));
    app.viewport = { width: 900, height: 600 };
    assert.ok(getRow(view.render(), "acc-codex-primary").flat(Infinity).includes("5h 12%"), "the open dialog stays narrow");
    const wide = open().render();
    assert.equal(getRow(wide, "acc-5h-codex-primary").width, 52);
    assert.equal(getRow(wide, "acc-week-agy-agy-Gemini").width, 64);
    const selected = open();
    selected.at = 2;
    const scrolls = [];
    selected.scroll = { scroll_to_item: (i) => scrolls.push(i) };
    selected.render();
    app.viewport.width = 560;
    selected.render();
    selected.render();
    assert.equal(scrolls.length, 2, "reveal the selection once after stacking the usage rows");
    assert.equal(scrolls[1], scrolls[0]);
  } finally {
    delete app.viewport;
    delete app.zoom;
  }
});

test("Spaces fits the start picker and dialogs to the zoomed window without stretching smaller dialogs", () => {
  const panel = drawPanel();
  app.viewport = { width: 780, height: 620 };
  app.zoom = 2;
  app.overlays = [];
  try {
    panel.openStart({});
    panel.openAccounts();
    panel.showOverlay({ mod: "repo-confirm", kind: "dialog", width: 460, height: 210 });
    assert.deepEqual(app.overlays.map(({ mod, width, height }) => [mod, width, height]), [
      ["repo-start", 374, 294], ["accounts", 374, 294], ["repo-confirm", 374, 210],
    ]);
  } finally {
    delete app.viewport;
    delete app.zoom;
    app.overlays = [];
  }
});

await testAsync("every popup the sidebar opens gets the open folders, the sessions, the busy agents and the engine's copy", async () => {
  app.home = home;
  app.overlays = [];
  const list = [agent("Lead", main, { status: "working" })];
  await withStandIn("spaces", () => list.map((x) => x.s), () => withStandIn("panes", () => list.flatMap((x) => x.ps), () => {
    const panel = panelOf();
    panel.engine = { copyId: "c1" };
    panel.openStart({ repo: "demo/atlas", path: main, step: "branch" });
  }));
  assert.deepEqual(app.overlays, [{
    mod: "repo-start", kind: "popup", width: 420, height: 440,
    props: {
      repo: "demo/atlas", path: main, step: "branch", open: [main],
      sessions: [{ path: main, title: "Lead", status: "working", pane: "Lead-p0", space: "Lead" }],
      busy: [{ path: main, cwd: main, status: "working", title: "Lead" }],
      engine: "c1",
    },
  }]);
});

await testAsync("Start, Spaces and the shell share workbench pins in XDG_STATE_HOME", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "workbench-pins-")));
  const state = join(dir, "custom state");
  const env = { HOME: dir, PATH: process.env.PATH, XDG_STATE_HOME: state };
  const previous = { ...app };
  try {
    Object.assign(app, { home: dir, env, requests: {}, notes: [] });
    mkdirSync(join(dir, ".local"));
    symlinkSync(new URL("../herdr-app/workbench-cli/helpers/", import.meta.url), join(dir, ".local/bin"));
    const repo = { key: "demo/atlas", label: "atlas", path: join(dir, ".local/src/demo/atlas/main"), pinned: false };
    mkdirSync(repo.path, { recursive: true });
    const cx = context(), panel = new RepoSpaces();
    panel.startData = new StartData();
    const popup = Object.assign(new RepoStart(), {
      step: "repos", filters: { repos: { focus() {}, value: () => "" } }, pendingPins: new Set(),
      repoOrder: [repo], lists: { repos: [repo] }, rows: [{ repo }], at: 0,
    });
    popup.togglePin(repo, cx);
    await cx.settle();
    assert.deepEqual(app.notes, []);
    assert.equal(popup.rows[0].repo.pinned, true);
    assert.ok(app.requests["repo-start.pinsChanged"]);
    assert.equal(readFileSync(join(state, "workbench/pins"), "utf8"), "demo/atlas\n");
    panel.startData.refreshPins(cx);
    await cx.settle();
    assert.deepEqual(panel.startData.pins, [{ key: repo.key, path: repo.path }]);
    panel.togglePin(repo.key, true, cx);
    await cx.settle();
    assert.deepEqual(app.notes, []);
    assert.deepEqual(panel.startData.pins, []);
    const data = join(dir, ".local/bin/workbench-data.zsh");
    assert.equal(execFileSync("zsh", ["-f", data, "pins"], { env, encoding: "utf8" }), "");
  } finally {
    Object.assign(app, previous);
    rmSync(dir, { recursive: true, force: true });
  }
});

await testAsync("the sidebar retries its first pin read if the helper was not ready", async () => {
  const { exec } = globalThis.herdrStandIn;
  app.home = home;
  try {
    const data = new StartData(), cx = context();
    cx.sleep = async () => {};
    const replies = [{ code: 1 }, { code: 0, stdout: `demo/atlas\tatlas\t${main}\t1\n` }];
    globalThis.herdrStandIn.exec = async () => replies.shift();
    data.refreshPins(cx);
    await cx.settle();
    assert.deepEqual(data.pins, [atlasPin]);
  } finally {
    globalThis.herdrStandIn.exec = exec;
  }
});

// The view publishes paths during render. Run the periodic tick immediately.
function refreshSidebar(engine, paths, events) {
  const { cx } = frameContext(events);
  engine.show(paths, cx);
  engine.refreshDue(cx);
}

// A scratch bare remote, its clone `a` with one pushed commit of the file f,
// and a second clone `b`, all with their own HOME and git config, never a
// repo of the user's; and a GitEngine whose sidebar shows `view` and whose
// popups go to app.starts. gh is a stand-in that prints $HOME/prs.json, and
// fails as signed out without it.
async function engineRepos(fn) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "repo-spaces-engine-")));
  Object.assign(app, { home: dir, notes: [], overlays: [], runs: [], starts: [], requests: {} });
  mkdirSync(join(dir, "bin"));
  writeFileSync(join(dir, "bin/gh"), '#!/bin/sh\necho "$*" >> "$HOME/gh-args"\n[ -f "$HOME/prs.json" ] || { echo "To get started with GitHub CLI, please run: gh auth login" >&2; exit 4; }\ncat "$HOME/prs.json"\n', { mode: 0o755 });
  app.env = { ...gitEnv(dir), PATH: `${join(dir, "bin")}:${process.env.PATH}` };
  const git = (cwd, args) => {
    const r = spawnSync("env", gitArgv(args), { cwd, env: app.env, encoding: "utf8" });
    assert.equal(r.status, 0, `${args.join(" ")}: ${r.stderr}`);
    return r.stdout;
  };
  const write = (cwd, text) => writeFileSync(join(cwd, "f"), `${text}\n`);
  const commit = (cwd, text) => {
    write(cwd, text);
    git(cwd, ["commit", "-qam", text]);
  };
  // Each logged run as its git command and first argument, such as "stash pop".
  const logged = () => {
    let text = "";
    try { text = readFileSync(logPath(dir), "utf8"); } catch {}
    return text.split("\n").filter(Boolean).map((l) => {
      const args = JSON.parse(l).argv.slice(3);
      while (args[0] === "-c") args.splice(0, 2);
      return args.slice(0, 2).join(" ");
    });
  };
  const view = { items: [], shown: null };
  const done = [];
  const engine = new GitEngine(() => view, (path) => done.push(path), (props) => app.starts.push(props), (spec) => app.overlays.push(spec));
  const cx = context();
  try {
    git(dir, ["init", "-q", "--bare", "-b", "main", "remote.git"]);
    git(dir, ["clone", "-q", "remote.git", "a"]);
    const a = join(dir, "a");
    write(a, "1");
    git(a, ["add", "f"]);
    git(a, ["commit", "-qm", "1"]);
    git(a, ["push", "-q", "-u", "origin", "main"]);
    git(dir, ["clone", "-q", "remote.git", "b"]);
    const b = join(dir, "b");
    // The sidebar reads a shown checkout before any action on it.
    refreshSidebar(engine, [a], cx);
    await cx.settle();
    await fn({ dir, a, b, git, write, commit, logged, engine, cx, view, done });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const toasts = () => app.notes.map((n) => n.title);

await testAsync("render only publishes paths, and the next timer reads the latest set unless the panel closed", async () => {
  const engine = new GitEngine(), events = context(), calls = [];
  const { cx, tick } = frameContext(events);
  let starts = 0, redraws = 0;
  events.notify = () => { redraws++; };
  cx.spawn = (fn) => { starts++; return events.spawn(fn); };
  await withStandIn("exec", async (_cmd, args, { cwd }) => {
    if (args.includes("--git-common-dir")) calls.push(cwd);
    return { code: 128, stderr: "not a git repository", stdout: "" };
  }, async () => {
    engine.show(["/closed"], cx);
    engine.show(["/shown"], cx);
    engine.show(["/shown"], cx);
    assert.equal(starts, 0, "even scheduling a spawned read would start commands during render");
    tick(0);
    await events.settle();
    assert.deepEqual(calls, ["/shown"]);
    assert.equal(redraws, 1, "a confirmed non-repository no longer needs a Git menu check");
    engine.show(["/later"], cx);
    engine.close();
    tick(0);
    await events.settle();
    assert.deepEqual(calls, ["/shown"]);
  });
});

await testAsync("minute checks keep polling without repainting unchanged Git and PR hints", () => engineRepos(async ({ engine, cx, git, a, dir, write }) => {
  const now = Date.now;
  let time = now(), redraws = 0;
  cx.notify = () => { redraws++; };
  git(a, ["remote", "set-url", "origin", "https://github.com/demo/atlas.git"]);
  const prs = (headRefName) => writeFileSync(join(dir, "prs.json"), JSON.stringify([{ headRefName, number: 42, state: "OPEN", isCrossRepository: false }]));
  const tick = async () => {
    redraws = 0;
    time += 61_000;
    engine.refreshDue(cx);
    await cx.settle();
    return redraws;
  };
  try {
    Date.now = () => time;
    prs("main");
    assert.equal(await tick(), 1, "the checkout gained a GitHub remote");
    assert.equal(await tick(), 1, "the shown branch gained a PR");
    assert.equal(engine.prOf(a).number, 42);
    assert.equal(await tick(), 0, "same counts, settings and PR");
    prs("other");
    assert.equal(await tick(), 1, "the shown branch lost its PR");
    prs("another");
    assert.equal(await tick(), 0, "another branch changed");
    time += 20_000;
    assert.equal(await tick(), 0, "expiring an unrelated PR after sleep leaves the row unchanged");
    write(a, "edit");
    assert.equal(await tick(), 1, "the pencil appeared");
    assert.equal(engine.git.get(a).dirty, true);
    assert.equal(await tick(), 0);
  } finally {
    Date.now = now;
  }
}));

await testAsync("evicting PR hints does not release the three gh slots before their commands finish", async () => {
  const engine = new GitEngine(), cx = context(), calls = [];
  const show = (repos) => {
    engine.git.clear();
    for (const repo of repos) engine.git.set("/" + repo, { prTarget: { repo, head: "main" } });
    engine.refreshDue(cx);
  };
  await withStandIn("exec", async (cmd, args, { cwd }) => {
    const done = Promise.withResolvers();
    calls.push({ cmd, cwd, done });
    return done.promise;
  }, async () => {
    show(["a", "b", "c"]);
    await cx.sleep();
    assert.deepEqual(calls.map(({ cmd, cwd }) => [cmd, cwd]), [["gh", "/a"], ["gh", "/b"], ["gh", "/c"]]);
    show(["d", "e", "f"]);
    await cx.sleep();
    assert.equal(calls.length, 3);
    calls[0].done.resolve({ code: 0, stdout: "[]" });
    await cx.sleep();
    engine.refreshDue(cx);
    await cx.sleep();
    assert.equal(calls.length, 4, "the next tick can use the one released slot");
    assert.equal(engine.prs.has("a"), false, "a late result cannot restore an evicted hint");
    for (const { done } of calls.slice(1)) done.resolve({ code: 0, stdout: "[]" });
    await cx.settle();
  });
});

await testAsync("the sidebar limits background reads to two, merges pending paths and gives explicit reads priority", async () => {
  const engine = new GitEngine(), cx = context();
  const paths = Array.from({ length: 9 }, (_, i) => "/checkout-" + i);
  let redraws = 0;
  cx.notify = () => { redraws++; };
  const calls = [], slow = Promise.withResolvers(), others = Promise.withResolvers();
  const scan = async (_command, args, { cwd }) => {
    if (args.includes("--git-common-dir")) {
      calls.push(cwd);
      await (cwd === paths[0] ? slow : others).promise;
    }
    return { code: 128, stderr: "not a git repository", stdout: "" };
  };
  await withStandIn("exec", scan, async () => {
    refreshSidebar(engine, paths, cx);
    refreshSidebar(engine, paths, cx);
    await cx.sleep();
    assert.deepEqual(calls, paths.slice(0, 2));
    const shown = paths.slice(0, 8);
    refreshSidebar(engine, shown, cx);
    engine.refreshGit([paths[0], paths[1], paths[7]], cx);
    engine.refreshGit([paths[0], paths[1], paths[7]], cx);
    await cx.sleep();
    assert.deepEqual(calls, [paths[0], paths[1], paths[7]], "an explicit read need not wait for a background slot");
    others.resolve();
    await cx.sleep();
    assert.ok(calls.indexOf(paths[7]) < calls.indexOf(paths[6]), "the explicit request takes a slot before background work");
    assert.deepEqual(calls.toSorted(), [...shown, paths[1]].toSorted(), "a free slot runs the trailing read without waiting for the slowest path");
    assert.equal(redraws, 0, "a burst of completions does not redraw each row");
    engine.refreshDue(cx);
    assert.equal(redraws, 1, "the next tick publishes finished rows even while one scan is blocked");
    refreshSidebar(engine, shown.slice(1), cx);
    slow.resolve();
    await cx.settle();
    assert.deepEqual([...engine.git.keys()].sort(), shown.slice(1), "neither an old result nor its trailing request reopens a closed path");
    assert.equal(calls.length, 9);
  });
});

await testAsync("an explicit read that could not start restores fallback polling even for a previous non-repo", async () => {
  const engine = new GitEngine(), cx = context(), now = Date.now;
  let attempts = 0;
  await withStandIn("exec", async (_cmd, args) => {
    if (args.includes("--git-common-dir") && ++attempts === 2) throw new Error("cannot start");
    return { code: 128, stderr: "not a git repository", stdout: "" };
  }, async () => {
    refreshSidebar(engine, ["/folder"], cx);
    await cx.settle();
    assert.equal(engine.git.get("/folder"), null);
    try {
      Date.now = () => now() + 61_000;
      refreshSidebar(engine, ["/folder"], cx);
      await cx.settle();
      assert.equal(attempts, 1);
      engine.refreshGit(["/folder"], cx);
      await cx.settle();
      Date.now = () => now() + 122_000;
      refreshSidebar(engine, ["/folder"], cx);
      await cx.settle();
      assert.equal(attempts, 3);
    } finally {
      Date.now = now;
    }
  });
});

await testAsync("hidden windows defer new checkouts, watch bursts and overdue scans until visible", () => engineRepos(async ({ a, b, engine, cx }) => {
  const { exec } = globalThis.herdrStandIn;
  const common = engine.git.get(a).common;
  let visible = false;
  const calls = [];
  await withStandIn("window", () => ({ active: true, visible }), () => withStandIn("exec", (cmd, args, opts) => {
    if (args.includes("--git-common-dir")) calls.push(opts.cwd);
    return exec(cmd, args, opts);
  }, async () => {
    refreshSidebar(engine, [a, b], cx);
    await changeGitFolder(engine, cx, common, ["HEAD", "refs/heads/main"]);
    assert.deepEqual(calls, []);
    visible = true;
    await withStandIn("layout", () => ({ id: "sidebar", hidden: true }), async () => {
      engine.refreshDue(cx);
      await cx.settle();
      assert.deepEqual(calls, [], "a hidden sidebar can still receive timer ticks in a visible window");
    });
    refreshSidebar(engine, [a, b], cx);
    await cx.settle();
    assert.deepEqual(calls.splice(0).sort(), [a, b]);
    const now = Date.now;
    try {
      Date.now = () => now() + 61_000;
      visible = false;
      refreshSidebar(engine, [a, b], cx);
      await cx.settle();
      assert.deepEqual(calls, []);
      visible = true;
      refreshSidebar(engine, [a, b], cx);
      await cx.settle();
      assert.deepEqual(calls.sort(), [a, b]);
    } finally {
      Date.now = now;
    }
  }));
}));

await testAsync("one rev-parse finds both git folders in every kind of checkout, also with line breaks in its path", () => engineRepos(async ({ dir, a, git }) => {
  const linked = join(dir, "linked"), odd = join(dir, "odd\n", dir, "odd"), oddLinked = join(dir, "odd\nlinked"), link = join(dir, "link");
  git(a, ["worktree", "add", "-q", "-b", "topic", linked]);
  git(a, ["-c", "protocol.file.allow=always", "submodule", "add", "-q", join(dir, "remote.git"), "sub"]);
  mkdirSync(odd, { recursive: true });
  git(dir, ["clone", "-q", "remote.git", odd]);
  git(odd, ["worktree", "add", "-q", "-b", "topic", oddLinked]);
  symlinkSync(linked, link);
  mkdirSync(join(a, "deep"));
  mkdirSync(join(dir, "outside"));
  const { exec } = globalThis.herdrStandIn;
  let parses = 0;
  await withStandIn("exec", (cmd, args, opts) => {
    if (args.includes("rev-parse")) parses++;
    return exec(cmd, args, opts);
  }, async () => {
    for (const [path, common, gitDir = common] of [
      [a, join(a, ".git")],
      [join(a, "deep"), join(a, ".git")],
      [linked, join(a, ".git"), join(a, ".git/worktrees/linked")],
      [link, join(a, ".git"), join(a, ".git/worktrees/linked")],
      [join(a, "sub"), join(a, ".git/modules/sub")],
      [odd, join(odd, ".git")],
      [oddLinked, join(odd, ".git"), git(oddLinked, ["rev-parse", "--absolute-git-dir"]).replace(/\n$/, "")],
    ]) {
      parses = 0;
      const state = await gitOf(path);
      assert.deepEqual([state?.common, state?.gitDir, parses], [common, gitDir, 1], JSON.stringify(path));
    }
    assert.equal(await gitOf(join(dir, "outside")), null);
  });
  const answer = (result) => withStandIn("exec", async (cmd, args, opts) => args.includes("rev-parse") ? result : exec(cmd, args, opts), () => gitOf(a));
  assert.equal(await answer({ code: 128, stdout: "", stderr: "fatal: detected dubious ownership in repository" }), undefined);
  assert.equal(await answer({ code: 0, stdout: "/one/.git\n/two/.git\n", stderr: "" }), undefined, "never guess folders");
}));

await testAsync("the timer converts the layout only when a read, a PR lookup or a config change would start", () => engineRepos(async ({ a, dir, git, engine, cx }) => {
  const { exec } = globalThis.herdrStandIn, now = Date.now;
  let time = now(), layouts = 0, hidden = false, visible = true, calls = [];
  const tick = async (ms = 1_000) => {
    time += ms;
    layouts = 0;
    calls = [];
    engine.refreshDue(cx);
    await cx.settle();
    return layouts;
  };
  const ran = (word) => calls.some((args) => args.includes(word));
  git(a, ["remote", "set-url", "origin", "https://github.com/demo/atlas.git"]);
  writeFileSync(join(dir, "prs.json"), "[]");
  Date.now = () => time;
  try {
    await withStandIn("layout", () => { layouts++; return { id: "sidebar", hidden }; }, () => withStandIn("window", () => ({ active: true, visible }), () => withStandIn("exec", (cmd, args, opts) => {
      calls.push([cmd, ...args]);
      return exec(cmd, args, opts);
    }, async () => {
      assert.equal(await tick(61_000), 1, "a read is due");
      assert.ok(ran("--git-common-dir"));
      assert.equal(await tick(), 1, "the read found a GitHub remote");
      assert.ok(ran("gh") && !ran("--git-common-dir"));
      for (let i = 0; i < 5; i++) assert.equal(await tick(), 0, "nothing is due");
      assert.deepEqual(calls, []);

      app.requests["repo-git.changed"] = 1;
      hidden = true;
      assert.equal(await tick(), 1);
      assert.deepEqual(calls, [], "a hidden sidebar leaves the config change for later");
      hidden = false;
      assert.equal(await tick(), 1);
      assert.ok(ran("config"));
      assert.equal(await tick(), 0);

      hidden = true;
      assert.equal(await tick(61_000), 1);
      assert.deepEqual(calls, [], "a hidden sidebar starts neither reads nor PR lookups");
      hidden = false;
      assert.equal(await tick(), 1);
      assert.ok(ran("--git-common-dir") && ran("gh"));

      visible = false;
      engine.reads.queue([a], "scan", cx);
      assert.equal(await tick(), 0);
      assert.deepEqual(calls, []);
      visible = true;
      assert.equal(await tick(), 1, "a pending read resumes");
      assert.ok(ran("--git-common-dir"));
    })));
  } finally {
    Date.now = now;
  }
}));

await testAsync("a full queue publishes finished reads without converting the layout again", async () => {
  const engine = new GitEngine(), cx = context(), release = Promise.withResolvers();
  let layouts = 0, redraws = 0;
  cx.notify = () => { redraws++; };
  await withStandIn("layout", () => { layouts++; return { id: "sidebar" }; }, () => withStandIn("exec", async (_cmd, _args, { cwd }) => {
    if (cwd !== "/quick") await release.promise;
    return { code: 128, stderr: "not a git repository", stdout: "" };
  }, async () => {
    refreshSidebar(engine, ["/quick", "/slow", "/slower", "/last"], cx);
    for (let i = 0; i < 5; i++) await cx.sleep();
    assert.deepEqual([layouts, redraws, [...engine.git.keys()]], [1, 0, ["/quick"]]);
    engine.refreshDue(cx);
    engine.refreshDue(cx);
    assert.deepEqual([layouts, redraws], [1, 1], "the path that waits for a slot is not due again");
    release.resolve();
    await cx.settle();
    assert.deepEqual([...engine.git.keys()].sort(), ["/last", "/quick", "/slow", "/slower"]);
  }));
});

await testAsync("an auto-fetch refreshes two paths at a time and leaves room for a manual refresh", () => engineRepos(async ({ a, engine, cx }) => {
  const paths = [a, join(a, "one"), join(a, "two"), join(a, "three")];
  for (const path of paths.slice(1)) mkdirSync(path);
  refreshSidebar(engine, paths, cx);
  await cx.settle();
  const { exec } = globalThis.herdrStandIn, calls = [], release = Promise.withResolvers();
  await withStandIn("exec", async (cmd, args, opts) => {
    if (args.includes("--git-common-dir")) {
      calls.push(opts.cwd);
      await release.promise;
    }
    return exec(cmd, args, opts);
  }, async () => {
    try {
      await engine.fetchRepo(engine.git.get(a).common, a, cx, true);
      await cx.sleep();
      assert.equal(calls.length, 2);
      const manual = paths.find((path) => !calls.includes(path));
      engine.refreshGit([manual], cx);
      await cx.sleep();
      assert.equal(calls.length, 3);
      assert.equal(calls[2], manual);
    } finally {
      release.resolve();
      await cx.settle();
    }
    assert.deepEqual(calls.toSorted(), paths.toSorted());
  });
}));

await testAsync("slow status scans back off without freezing tracking, action checks or explicit refreshes", () => engineRepos(async ({ a, commit, write, engine, cx }) => {
  const { exec } = globalThis.herdrStandIn, now = Date.now;
  let time = now() + 61_000, statuses = 0, configs = 0;
  await withStandIn("exec", (cmd, args, opts) => {
    if (args.includes("status") && ++statuses === 1) time += 5_000;
    if (args.includes("config")) configs++;
    return exec(cmd, args, opts);
  }, async () => {
    Date.now = () => time;
    try {
      write(a, "dirty");
      refreshSidebar(engine, [a], cx);
      await cx.settle();
      assert.equal(engine.git.get(a).dirty, true);
      const deadline = time + 120_000;
      for (const at of [deadline - 65_000, deadline - 5_000]) {
        time = at;
        refreshSidebar(engine, [a], cx);
        await cx.settle();
      }
      refreshSidebar(engine, [a], cx);
      assert.equal(engine.reads.scans.get(a).next, deadline, "the next automatic read must not skip the end of the status backoff");
      commit(a, "pushed later");
      await changeGitFolder(engine, cx, engine.git.get(a).common, ["HEAD", "refs/heads/main"]);
      assert.equal(engine.git.get(a).ahead, 1);
      assert.equal(statuses, 1, "watch reads still track the branch during backoff");
      await engine.fetchRepo(engine.git.get(a).common, a, cx, true);
      await cx.settle();
      assert.equal(statuses, 1, "auto-fetch must respect the same two-minute backoff");
      assert.equal(engine.git.get(a).dirty, true, "keep the last pencil until status answers");
      configs = 0;
      await engine.request("stash", a, cx);
      assert.equal(statuses, 2);
      assert.equal(configs, 1, "the action checks current config even in the same millisecond");
      assert.equal(app.notes.at(-1).body, "No changes to stash");
      engine.refreshGit([a], cx);
      await cx.settle();
      assert.equal(statuses, 3);
      assert.equal(engine.git.get(a).dirty, false);
    } finally {
      Date.now = now;
    }
  });
}));

await testAsync("Git settings reread only affected configs and recover from global, missed or legacy writes", () => engineRepos(async ({ a, b, dir, git, engine, cx }) => {
  const linked = join(dir, "topic");
  git(a, ["worktree", "add", "-q", "-b", "topic", linked]);
  const all = [a, b, linked];
  refreshSidebar(engine, all, cx);
  await cx.settle();
  const { exec } = globalThis.herdrStandIn;
  const calls = [];
  const change = async (stamp, expected) => {
    app.requests["repo-git.changed"] = stamp;
    engine.followConfigChange(cx);
    await cx.settle();
    assert.deepEqual(calls.splice(0).sort(), expected.map((path) => [path, "config"]).sort());
  };
  await withStandIn("exec", (cmd, args, opts) => {
    calls.push([opts.cwd, args[args.indexOf("git") + 1]]);
    return exec(cmd, args, opts);
  }, async () => {
    git(a, ["config", "--local", "herdr.autofetch", "true"]);
    const local = { scope: "repo", commonDir: engine.git.get(a).common, previous: null, at: 1 };
    await change(local, [a, linked]);
    assert.deepEqual(all.map((path) => engine.configKnown.get(path).autofetch), [true, false, true]);
    await change({ ...local }, []);
    await change({ scope: "all", commonDir: null, previous: 1, at: 2 }, all);
    await change({ ...local, previous: 3, at: 4 }, all);
    await change(5, all);
    await change({ ...local, previous: 5, at: 6, commonDir: "" }, all);
    engine.refreshGit([a], cx);
    app.requests["repo-git.changed"] = { ...local, previous: 6, at: 7 };
    engine.followConfigChange(cx);
    await cx.settle();
    assert.deepEqual(calls.filter(([, command]) => command === "status"), [[a, "status"]], "a config update keeps the pending full scan");
    assert.deepEqual(calls.filter(([, command]) => command === "config").sort(), [[a, "config"], [linked, "config"]]);
  });
}));

// Hold the initial scan after Git read the refs, before the sidebar can
// publish the checkout or watch its repo. Commands use their own context.
async function duringFirstScan(engine, paths, operation) {
  const { exec } = globalThis.herdrStandIn, scan = context();
  const waiting = new Set(paths), ready = Promise.withResolvers(), release = Promise.withResolvers();
  refreshSidebar(engine, [], scan);
  await withStandIn("exec", async (cmd, args, opts) => {
    const result = await exec(cmd, args, opts);
    if (args.includes("for-each-ref") && waiting.delete(opts.cwd) && !waiting.size) ready.resolve();
    if (args.includes("status") && args.includes("--untracked-files=no")) await release.promise;
    return result;
  }, async () => {
    refreshSidebar(engine, paths, scan);
    await ready.promise;
    try {
      await operation();
    } finally {
      release.resolve();
      await scan.settle();
    }
  });
}

await testAsync("a palette fetch during the first scan updates the upstream count immediately", () => engineRepos(async ({ a, b, git, commit, engine, cx, view }) => {
  commit(b, "upstream");
  git(b, ["push", "-q"]);
  Object.assign(view, sidebar([agent("here", a, { active: true })]));
  await duringFirstScan(engine, [a], async () => {
    engine.gitCommand("git-fetch", cx);
    await cx.settle();
    assert.equal(app.notes.at(-1)?.level, "success");
  });
  assert.equal(engine.git.get(a).behind, 1);
}));

await testAsync("a Git action does not reopen a row removed while it ran", () => engineRepos(async ({ a, write, engine, cx }) => {
  const { exec } = globalThis.herdrStandIn;
  write(a, "to stash");
  await withStandIn("exec", (cmd, args, opts) => {
    if (args.includes("stash") && args.includes("push")) refreshSidebar(engine, [], cx);
    return exec(cmd, args, opts);
  }, async () => {
    await engine.request("stash", a, cx);
    await cx.settle();
    assert.equal(engine.git.has(a), false);
    assert.equal(engine.configKnown.has(a), false);
  });
}));

for (const reopen of ["before", "after"]) {
  await testAsync(`a Git failure cannot mark a checkout reopened ${reopen} the response`, () => engineRepos(async ({ a, write, engine, cx }) => {
    const { exec } = globalThis.herdrStandIn;
    write(a, "to stash");
    await withStandIn("exec", (cmd, args, opts) => {
      if (!args.includes("stash") || !args.includes("push")) return exec(cmd, args, opts);
      refreshSidebar(engine, [], cx);
      if (reopen === "before") refreshSidebar(engine, [a], cx);
      return Promise.resolve({ code: 1, stderr: "failed", stdout: "" });
    }, async () => {
      await engine.request("stash", a, cx);
      await cx.settle();
      assert.match(app.notes.at(-1).title, /Stash failed/);
      if (reopen === "after") refreshSidebar(engine, [a], cx);
      await cx.settle();
      assert.equal(engine.failed.has(a), false);
    });
  }));
}

await testAsync("a closing sidebar drops a pending config read and the refs it belongs to", () => engineRepos(async ({ a, engine, cx }) => {
  const { exec } = globalThis.herdrStandIn, before = engine.git.get(a);
  const ready = Promise.withResolvers(), config = Promise.withResolvers();
  await withStandIn("exec", (cmd, args, opts) => {
    if (!args.includes("config")) return exec(cmd, args, opts);
    ready.resolve();
    return config.promise;
  }, async () => {
    engine.refreshGit([a], cx);
    await ready.promise;
    engine.close();
    config.resolve({ code: 0, stdout: "herdr.autofetch\ntrue\0" });
    await cx.settle();
    assert.notEqual(engine.configKnown.get(a)?.autofetch, true);
    assert.ok(!engine.git.has(a) || engine.git.get(a) === before);
  });
}));

await testAsync("a closing sidebar protects a running commit until its timeout and cannot release the next copy's lock", () => engineRepos(async ({ a, git, write, engine, cx, view }) => {
  const panel = Object.assign(panelOf(), { engine });
  const other = new GitEngine(() => view, () => {}, () => {}, () => {});
  const locks = () => [other.net.size, other.busy.size, other.stashing.size];
  const state = engine.git.get(a);
  write(a, "2");
  git(a, ["add", "f"]);
  await engine.openFinish({ folder: a, branch: "main", git: state });
  const { exec } = globalThis.herdrStandIn;
  const started = Promise.withResolvers(), commit = Promise.withResolvers(), fetch = Promise.withResolvers();
  await withStandIn("exec", (cmd, args, opts) => {
    if (args.includes("commit")) {
      started.resolve(opts.timeout);
      return commit.promise;
    }
    if (args.includes("fetch")) return fetch.promise;
    return exec(cmd, args, opts);
  }, async () => {
    const finishing = engine.performFinish(engine.pending, { action: "staged", message: "test commit" }, cx);
    const timeout = await started.promise;
    const now = Date.now;
    let time = now() + 300_000;
    Date.now = () => time;
    try {
      assert.deepEqual(locks(), [1, 1, 1], "a live sidebar keeps all three locks");
      panel.close(cx);
      assert.equal(panel.menuScroll.released, true);
      assert.equal(panel.sessionScroll.released, true);
      assert.equal(panel.viewFocus.released, true);
      assert.equal(panel.filterFocus.released, true);
      time += timeout - 1;
      assert.deepEqual(locks(), [1, 1, 1], "the commit can outlive its sidebar");
      time += 300_000;
      assert.deepEqual(locks(), [0, 0, 0], "all abandoned locks expire");
      const replacement = other.fetchRepo(state.common, a, cx);
      commit.resolve({ code: 1, stdout: "", stderr: "timeout" });
      await finishing;
      await cx.settle();
      assert.equal(other.net.get(state.common)?.op, "fetch", "late cleanup leaves the new owner alone");
      fetch.resolve({ code: 0, stdout: "", stderr: "" });
      await replacement;
      await cx.settle();
    } finally {
      Date.now = now;
    }
  });
}));

await testAsync("a sidebar can fetch again after Herdr cancels another copy during its config read", () => engineRepos(async ({ a, engine, cx, view }) => {
  const panel = panelOf("closing");
  panel.engine = new GitEngine(() => view, () => {}, () => {}, () => {});
  const { common } = engine.git.get(a);
  const { exec } = globalThis.herdrStandIn;
  const now = Date.now;
  let pending = false, fetches = 0;
  await withStandIn("exec", (cmd, args, opts) => {
    if (!pending && args.includes("config")) {
      pending = true;
      return new Promise(() => {});
    }
    if (args.includes("fetch")) fetches++;
    return exec(cmd, args, opts);
  }, async () => {
    void panel.engine.fetchRepo(common, a, cx);
    assert.equal(pending, true);
    panel.close(cx);
    try {
      Date.now = () => now() + 300_000;
      await engine.fetchRepo(common, a, cx);
      await cx.settle();
      assert.equal(fetches, 1, "the cancelled fetch no longer owns the repo");
    } finally {
      Date.now = now;
    }
  });
}));

await testAsync("sidebar copies share Git locks across linked checkouts and release them on failure", () => engineRepos(async ({ a, dir, git, write, engine, cx, view }) => {
  const linked = join(dir, "linked");
  git(a, ["worktree", "add", "-q", "-b", "topic", linked]);
  const other = new GitEngine(() => view, () => {}, () => {}, () => {});
  const { exec } = globalThis.herdrStandIn;
  const writes = [];
  write(a, "local");
  write(linked, "linked");
  await withStandIn("exec", async (cmd, args, opts) => {
    const op = args.find((arg) => ["fetch", "pull", "stash"].includes(arg));
    if (op && !args.includes("list")) {
      writes.push([op, opts.cwd]);
      if (opts.cwd === a && op === "fetch") {
        await other.request("fetch", linked, cx);
        throw new Error("fetch failed");
      }
      if (opts.cwd === a && op === "stash") {
        await other.request("stash", linked, cx);
        await other.request("pull", a, cx);
        throw new Error("stash failed");
      }
    }
    return exec(cmd, args, opts);
  }, async () => {
    for (const op of ["fetch", "stash"]) {
      await engine.request(op, a, cx);
      await cx.settle();
      assert.deepEqual(writes.at(-1), [op, a], "the other copy cannot write while the lock is held");
      await other.request(op, linked, cx);
      await cx.settle();
    }
  });
  assert.deepEqual(writes, [["fetch", a], ["fetch", linked], ["stash", a], ["stash", linked]]);
  assert.deepEqual([engine.net.size, engine.busy.size, engine.stashing.size], [0, 0, 0]);
}));

await testAsync("a dirty linked checkout keeps its open PR on hover and opens that PR in the browser", () => engineRepos(async ({ a, dir, git, write, engine, cx }) => {
  const root = join(dir, "feature"), branch = "feat/review";
  git(a, ["worktree", "add", "-q", "-b", branch, root]);
  git(a, ["remote", "set-url", "origin", "https://github.com/old/atlas.git"]);
  git(a, ["config", "url.git@github.com:demo/.insteadOf", "https://github.com/old/"]);
  write(root, "dirty");
  const pr = { headRefName: branch, number: 131, state: "OPEN", isCrossRepository: false };
  writeFileSync(join(dir, "prs.json"), JSON.stringify([
    pr, { ...pr, number: 130 }, { ...pr, number: 132, state: "CLOSED" },
    { ...pr, number: 133, state: "MERGED" }, { ...pr, number: 134, isCrossRepository: true },
    { ...pr, number: 135, headRefName: "main", isCrossRepository: true },
  ]));
  const args = () => readFileSync(join(dir, "gh-args"), "utf8").trim().split("\n");
  const refresh = async () => {
    engine.refreshGit([a, root], cx);
    await cx.settle();
    refreshSidebar(engine, [a, root], cx);
    await cx.settle();
  };
  await refresh();
  await refresh();
  const panel = Object.assign(panelOf(), { folded: new Set(), eyes: new Set(), engine });
  const [{ place }] = run([agent("Review", root, { named: true, branch })]);
  const menu = (x) => menuRows(panel.menuItems(x, engine.git.get(x.path)));
  const item = menu(place).find((row) => row?.key === "pr");
  assert.deepEqual([item?.label, item?.action.hint, item?.said], ["View PR on GitHub", "#131", "View PR on GitHub, #131"]);
  assert.equal(menu({ path: a }).some((row) => row?.key === "pr"), false, "a fork's main is not this repo's main");
  for (const hovered of [null, place.id]) {
    panel.hovered = hovered;
    const row = panel.placeRow(place, 1, null, true, {});
    assert.ok(row.flat(Infinity).includes("#131"));
    assert.match(row.label, /PR #131, uncommitted changes/);
    assert.match(row.tip, /PR #131\nHold to copy path$/);
  }
  assert.equal(args().length, 1, "one PR read serves both checkouts and repeated git reads");
  assert.match(args()[0], /^pr list .*--state open .*--repo github\.com\/demo\/atlas/);
  const selected = engine.prOf(root);
  panel.choosePlace(item.key, place, {}, cx, selected);
  await cx.settle();
  assert.equal(args()[1], "pr view 131 --web --repo github.com/demo/atlas");
  git(root, ["switch", "-q", "--detach"]);
  panel.choosePlace(item.key, place, {}, cx, selected);
  await cx.settle();
  assert.match(app.notes.at(-1).title, /checkout or PR changed/, "a stale menu cannot open a PR after a branch change");
  await refresh();
  assert.equal(menu(place).some((row) => row?.key === "pr"), false);
  assert.ok(!panel.placeRow(place, 1, null, true, {}).flat(Infinity).includes("#131"), "a detached HEAD has no PR");
  assert.equal(args().length, 2);
}));

await testAsync("the checkout loses its PR when the remote or branch changes, GitHub fails or the PR closes", () => engineRepos(async ({ a, dir, git, engine, cx }) => {
  const panel = Object.assign(panelOf(), { eyes: new Set(), engine });
  const file = join(dir, "prs.json"), open = '[{"headRefName":"main","number":9,"state":"OPEN","isCrossRepository":false}]';
  const now = Date.now;
  let elapsed = 0;
  Date.now = () => now() + elapsed;
  const hint = () => panel.menuItems({ path: a }, engine.git.get(a)).find((item) => item?.[0] === "pr")?.[3].hint;
  const read = async (json, advance = 0) => {
    elapsed += advance;
    if (json === null) rmSync(file, { force: true });
    else writeFileSync(file, json);
    engine.refreshGit([a], cx);
    await cx.settle();
    const before = hint();
    refreshSidebar(engine, [a], cx);
    if (advance) assert.equal(hint(), before, "a periodic refresh keeps the same row and menu until gh answers");
    await cx.settle();
    return hint();
  };
  try {
    assert.equal(await read(open), undefined);
    assert.ok(!existsSync(join(dir, "gh-args")), "a local remote makes no GitHub requests");
    git(a, ["remote", "set-url", "origin", "https://github.com/demo/atlas.git"]);
    assert.equal(await read(open), "#9");
    git(a, ["config", "url.git@github.com:other/.pushInsteadOf", "https://github.com/demo/"]);
    assert.equal(await read(open), undefined, "a PR from the fetch repo is unsafe when Git pushes elsewhere");
    git(a, ["config", "--unset", "url.git@github.com:other/.pushInsteadOf"]);
    git(a, ["switch", "-q", "-c", "other"]);
    assert.equal(await read(open), undefined);
    git(a, ["switch", "-q", "main"]);
    for (const missing of ["[]", "bad json", null]) {
      assert.equal(await read(open, 61_000), "#9");
      assert.equal(await read(missing, 61_000), undefined);
    }
    assert.equal(await read(open, 61_000), "#9");
    git(a, ["remote", "set-url", "origin", "https://github.com/other/atlas.git"]);
    assert.equal(await read("[]"), undefined, "a different repo never inherits the previous repo's result");
    assert.deepEqual(app.notes, [], "background reads are quiet");
  } finally {
    Date.now = now;
  }
}));

await testAsync("the worktree menu copies and opens the root from a nested session even while Git is busy", () => engineRepos(async ({ a, dir, git, engine, cx, logged }) => {
  const root = join(dir, "review folder ");
  git(a, ["worktree", "add", "-q", "-b", "feat/review", root]);
  const nested = join(root, "scripts");
  mkdirSync(nested);
  const [{ place: { path } }] = run([agent("Review", nested, { named: true, branch: "feat/review" })]);
  assert.equal(path, nested);
  refreshSidebar(engine, [path], cx);
  await cx.settle();
  const state = engine.git.get(path);
  const panel = new RepoSpaces();
  panel.engine = engine;
  panel.engine.net.set(state.common, { op: "fetch", path });
  panel.eyes = new Set([path]);
  const items = panel.menuItems({ path, key: path }, state);
  assert.deepEqual(labels(items), labels(checkoutMenu(state)), "the checkout menu puts its actions on the model's items");
  assert.deepEqual(items.find((item) => item?.[0] === "saved")[3].hint, "✓", "Saved sessions shows whether it is on");
  assert.equal(items.find((item) => item?.[0] === "fetch")[3].busy, true, "a git item takes its gitActions");
  const { exec } = globalThis.herdrStandIn;
  const opened = [];
  const spy = async (command, args, opts) => {
    if (command === "env") return exec(command, args, opts);
    opened.push([command, ...args]);
    return { code: 0 };
  };
  await withStandIn("exec", spy, async () => {
    panel.choosePlace(items.find((item) => item?.[1] === "Open in VS Code")[0], { path }, {}, cx);
    await cx.settle();
    assert.deepEqual(opened, [["/usr/bin/open", "-a", "Visual Studio Code", root]]);
  });
  const copied = [];
  cx.write_to_clipboard = (text) => copied.push(text);
  for (const label of ["Copy path", "Copy name"]) {
    const [id, , , action] = items.find((item) => item?.[1] === label);
    assert.equal(action.enabled, true);
    panel.choosePlace(id, { path, key: path }, {}, cx);
    await cx.settle();
  }
  assert.deepEqual(copied, [root, "review folder "]);
  assert.deepEqual(app.notes.map((n) => [n.title, n.body, n.level]), [["Copied path", root, "success"], ["Copied name", "review folder ", "success"]]);
  await engine.copyWorktree(dir, false, cx);
  await cx.settle();
  assert.deepEqual(copied, [root, "review folder "], "failed lookup leaves the clipboard unchanged");
  assert.deepEqual([app.notes.at(-1).title, app.notes.at(-1).level], ["Couldn't copy path", "error"]);
  const folder = join(dir, "notes");
  panel.choosePlace("copy-name", { path: folder, key: folder }, {}, cx);
  panel.choosePlace("copy-path", { path: folder, key: folder }, {}, cx);
  await cx.settle();
  assert.deepEqual(copied.slice(2), ["notes", folder], "a folder outside git copies its own path and name");
  panel.engine.net.delete(state.common);
  assert.deepEqual(app.notes.slice(-2).map((n) => n.title), ["Copied name", "Copied path"]);
  assert.deepEqual(logged(), []);
}));

await testAsync("a pull and a stash exclude each other across folders of one checkout", () => engineRepos(async ({ a, engine, cx }) => {
  const sub = join(a, "sub");
  mkdirSync(sub);
  refreshSidebar(engine, [a, sub], cx);
  await cx.settle();
  const state = engine.git.get(a);
  const actions = () => engine.actionsOf(sub, engine.git.get(sub), { dirty: true });
  const pull = engine.perform("pull", a, state, defaults, null, "a", cx);
  const stashEnabled = actions().stash.enabled;
  await pull;
  await cx.settle();
  const stash = engine.perform("stash", a, state, defaults, {}, "a", cx);
  const pullEnabled = actions().pull.enabled;
  await stash;
  await cx.settle();
  assert.deepEqual([stashEnabled, pullEnabled], [false, false]);
}));

await testAsync("a click or Enter on a checkout or folder row folds it, and a steady held press copies its path with the toast", () => engineRepos(async ({ a, dir, git, engine, cx }) => {
  const root = join(dir, "review");
  git(a, ["worktree", "add", "-q", "-b", "feat/review", root]);
  const folder = join(dir, "notes");
  mkdirSync(folder);
  const places = run([
    agent("Primary", a, { named: true }), agent("Review", root, { named: true, branch: "feat/review" }), agent("Notes", folder, { named: true, branch: null }),
  ]).map((item) => item.place);
  assert.deepEqual(places.map((x) => x.path), [a, root, folder]);
  refreshSidebar(engine, [root, folder], cx);
  await cx.settle();
  assert.equal(engine.git.get(folder), null, "the notes folder is outside git");
  storage.clear();
  app.notes = [];
  const panel = panelOf();
  Object.assign(panel, { folded: new Set(), engine });
  const copied = [];
  // The timers of a press, which run when the test says so, unless cancelled.
  const timers = [];
  Object.assign(cx, {
    write_to_clipboard: (text) => copied.push(text), stop_propagation() {},
    timer: { after: (ms, fn) => { const task = { ms, fn, cancel() { task.off = true; } }; timers.push(task); return task; } },
  });
  const elapse = () => timers.splice(0).filter((task) => !task.off).forEach((task) => task.fn(cx));
  const press = (row, at = { x: 10, y: 10 }) => row.presses.left.forEach((handler) => handler({ position: at }, cx));
  for (const x of places) {
    panel.focus.handles.set(x.id, { is_focused: () => true, focus() {} });
    const row = () => panel.placeRow(x, 0, null, false, {});
    assert.equal(row().tip.split("\n").at(-1), "Hold to copy path", "the tooltip says what a held press does");
    row().click({ click_count: 1 }, cx);
    assert.equal(panel.folded.has(x.key), true, "a click folds it");
    row().keyDown({ keystroke: "enter" }, cx);
    assert.equal(panel.folded.has(x.key), false, "Enter unfolds it");
    // A press released before HOLD_MS, also outside the row with the pointer back over it, copies nothing.
    press(row());
    panel.windowMouseUp({ local_position: { x: 300, y: 10 }, bounds: { width: 240, height: 600 } }, cx);
    panel.hovered = x.id;
    elapse();
    // A press that moves more than HOLD_SLOP is no hold either.
    press(row());
    panel.windowMouseMove({ position: { x: 15, y: 10 }, pressed_button: "left" }, cx);
    elapse();
    assert.deepEqual(copied, [], "a short or moving press copies nothing");
    // A steady press copies its path, also with jitter under HOLD_SLOP and
    // while GPUI says the row is not hovered, and the click that ends it does not fold.
    panel.hovered = null;
    press(row());
    panel.windowMouseMove({ position: { x: 12, y: 11 }, pressed_button: "left" }, cx);
    assert.deepEqual(timers.filter((task) => !task.off).map((task) => task.ms).filter((ms) => ms > 0), [500]);
    elapse();
    await cx.settle();
    row().click({ click_count: 1 }, cx);
    assert.equal(panel.folded.has(x.key), false, "the click that ends a hold does not fold it");
    row().click({ click_count: 1 }, cx);
    assert.equal(panel.folded.has(x.key), true, "the next click folds it again");
    row().click({ click_count: 1 }, cx);
    copied.splice(0).forEach((path) => app.notes.push({ copied: path }));
  }
  assert.deepEqual(app.notes.filter((n) => n.copied).map((n) => n.copied), [a, root, folder]);
  assert.deepEqual(app.notes.filter((n) => n.title).map((n) => [n.title, n.body, n.level]), [a, root, folder].map((path) => ["Copied path", path, "success"]));
}));

await testAsync("a checkout's read finds its changes to tracked files", () => engineRepos(async ({ a, write, engine, cx }) => {
  assert.equal(engine.git.get(a).dirty, false);
  write(a, "2");
  engine.refreshGit([a], cx);
  await cx.settle();
  assert.equal(engine.git.get(a).dirty, true);
}));

await testAsync("a git action that is off warns with its menu label and reason", () => engineRepos(async ({ a, b, git, commit, engine, cx }) => {
  await engine.request("pop", a, cx);
  await engine.request("push", a, cx);
  commit(b, "2");
  git(b, ["push", "-q"]);
  git(a, ["fetch", "-q"]);
  commit(a, "3");
  await engine.request("push", a, cx);
  assert.deepEqual(app.notes.map((n) => [n.title, n.body, n.level]), [
    ["Can't pop stash in a: no stash", undefined, "warning"],
    ["Can't push in a: nothing to push", undefined, "warning"],
    ["Can't push in a: pull first", "Pull first: origin/main has 1 commit this branch lacks", "warning"],
  ]);
}));

test("an inline action's tooltip is its menu label", () => {
  const panel = new RepoSpaces();
  const local = panel.placeActions({ path: "/w", label: "w", branch: "main", machine: "" }, null);
  const menu = new Map(checkoutMenu(null).filter(Boolean).map(([id, label]) => [id, label]));
  assert.deepEqual([local.terminal.tip, local.new.tip], [menu.get("terminal"), menu.get("new")]);
  const remote = panel.placeActions({ path: "/w", label: "w", branch: null, machine: "studio" }, null);
  assert.deepEqual([remote.new.tip, remote.terminal.tip], labels(remoteMenu({ machine: "studio" })).slice(0, 2));
});

await testAsync("a selected worker uses its own checkout for commands and warnings", () => engineRepos(async ({ a, b, engine }) => {
  const worker = agent("Worker", b, { status: "blocked", active: true });
  const buildView = () => sidebar([worker, agent("Lead", a)], [{ address: "Worker-t0", parent: "Lead-t0", state: "live" }]);
  const { items, shown } = buildView();
  const agents = (path) => engine.agentsIn(items, path, join(path, ".git"));
  assert.deepEqual([shownPlace(items, shown)?.path, (await agents(a)).length, (await agents(b)).length], [b, 0, 1]);
  worker.s.machine = "remote";
  const remote = buildView();
  assert.equal(shownPlace(remote.items, remote.shown), null);
  const background = sidebar([agent("Lead", a)], [
    { address: "bg", parent: "Lead-t0", state: "live", status: "working", cwd: b },
  ]);
  assert.equal((await engine.agentsIn(background.items, b, join(b, ".git"))).length, 1);
}));

await testAsync("a non-repo outside the checkout cannot block Pull under a translated Git locale", () => engineRepos(async ({ a, dir, engine, view, cx, logged }) => {
  app.env.LC_ALL = "es_ES.UTF-8";
  view.items = [{ place: { path: dir, entries: [{ status: "working", kids: [] }] } }];
  await engine.request("pull", a, cx);
  await cx.settle();
  assert.deepEqual(logged(), ["pull"]);
}));

function menuFor(path, engine, cx) {
  const sidebar = panelOf();
  sidebar.engine = engine;
  sidebar.eyes = new Set();
  sidebar.openMenu("place", cx, path);
  return sidebar;
}

await testAsync("a stale status read cannot replace a newer one for the same open menu", () => engineRepos(async ({ a, write, engine }) => {
  const { exec } = globalThis.herdrStandIn;
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  globalThis.herdrStandIn.exec = async (...args) => {
    const reply = await exec(...args);
    if (args[1].includes("status")) {
      started.resolve();
      await release.promise;
    }
    return reply;
  };
  const first = context(), next = context();
  const sidebar = menuFor(a, engine, first);
  await started.promise;
  globalThis.herdrStandIn.exec = exec;
  write(a, "changed");
  sidebar.loadFacts(a, next);
  await next.settle();
  release.resolve();
  await first.settle();
  assert.equal(sidebar.menuItems({ path: a, key: a }, engine.git.get(a)).find((item) => item?.[0] === "stash")[3].enabled, true);
}));

await testAsync("Pop uses the stash selected in the menu or stops if it changed", () => engineRepos(async ({ a, git, write, engine, cx, logged }) => {
  write(a, "mine");
  git(a, ["stash", "push"]);
  const sidebar = menuFor(a, engine, cx);
  await cx.settle();
  const selected = { git: engine.git.get(a), stashSha: sidebar.facts.stashSha };
  write(a, "theirs");
  git(a, ["stash", "push"]);
  sidebar.chooseItem("pop", a, cx, selected);
  await cx.settle();
  assert.deepEqual(logged(), []);
  assert.match(app.notes[0].body, /newest stash changed/);
}));

await testAsync("Abort merge from a stale menu cannot abort a later rebase", () => engineRepos(async (repos) => {
  const { a, git, engine, cx, logged } = repos;
  await conflictedPull(repos);
  const sidebar = menuFor(a, engine, cx);
  await cx.settle();
  const selected = { git: engine.git.get(a) };
  assert.equal(sidebar.menuItems({ path: a, key: a }, selected.git).find((item) => item?.[0] === "abort")[1], "Abort merge");
  git(a, ["merge", "--abort"]);
  const rebase = spawnSync("git", ["rebase", "origin/main"], { cwd: a, env: app.env, encoding: "utf8" });
  assert.equal(rebase.status, 1, rebase.stderr);
  sidebar.chooseItem("abort", a, cx, selected);
  await cx.settle();
  assert.deepEqual(logged(), ["pull"]);
  assert.equal(git(a, ["diff", "--name-only", "--diff-filter=U"]), "f\n");
}));

await testAsync("the sidebar reads pull and auto-fetch settings for each worktree and fetches from the one that enabled it", () => engineRepos(async ({ dir, a, git, logged, engine, cx }) => {
  const sibling = join(dir, "feat");
  git(a, ["worktree", "add", "-q", "-b", "feat", sibling]);
  git(a, ["config", "extensions.worktreeConfig", "true"]);
  git(sibling, ["config", "--worktree", "pull.ff", "only"]);
  git(sibling, ["config", "--worktree", "herdr.autofetch", "true"]);
  git(sibling, ["branch", "--set-upstream-to=origin/main"]);
  refreshSidebar(engine, [a, sibling], cx);
  await cx.settle();
  const pull = (path) => engine.actionsOf(path, { ...engine.git.get(path), ahead: 1, behind: 1 }).pull;
  assert.equal(pull(sibling).enabled, false);
  assert.equal(pull(a).enabled, true);
  engine.autoFetch(cx);
  await cx.settle();
  assert.deepEqual(logged(), ["fetch --all"]);
  assert.equal(JSON.parse(readFileSync(logPath(dir), "utf8")).path, sibling);
}));

await testAsync("Sync reports an unreadable branch after pull and never pushes it", () => engineRepos(async ({ a, commit, logged, engine, cx }) => {
  commit(a, "local");
  const { exec } = globalThis.herdrStandIn;
  let reads = 0;
  globalThis.herdrStandIn.exec = (command, args, options) => {
    if (args.includes("for-each-ref") && ++reads === 2) return Promise.resolve({ code: 128, stdout: "", stderr: "failed to read refs" });
    return exec(command, args, options);
  };
  try {
    await engine.request("sync", a, cx);
    await cx.settle();
    assert.deepEqual(logged(), ["pull"]);
    assert.deepEqual(toasts(), ["Sync failed in a"]);
  } finally {
    globalThis.herdrStandIn.exec = exec;
  }
}));

await testAsync("a Pop click checks the stash shown before the menu facts refreshed", () => engineRepos(async ({ a, git, write, engine, cx }) => {
  write(a, "mine");
  git(a, ["stash", "push"]);
  const panel = Object.assign(panelOf(), { engine });
  const [{ place }] = run([agent("Review", a, { named: true })]);
  panel.openMenu(place.id, cx, a);
  await cx.settle();
  const pop = getRow(panel.placeRow(place, 1, null, true, {}), `menu-pop-${place.id}`);
  write(a, "theirs");
  git(a, ["stash", "push"]);
  panel.loadFacts(a, cx);
  await cx.settle();
  pop.click({}, { ...cx, stop_propagation() {} });
  await cx.settle();
  assert.equal(git(a, ["stash", "list"]).trim().split("\n").length, 2);
  assert.match(app.notes[0].body, /newest stash changed/);
}));

await testAsync("a Push click cannot use a new upstream learned since the menu was drawn", () => engineRepos(async ({ a, dir, git, commit, engine, cx }) => {
  const base = git(a, ["rev-parse", "HEAD"]);
  git(a, ["push", "-q", "origin", "main:refs/heads/other"]);
  commit(a, "local");
  engine.refreshGit([a], cx);
  await cx.settle();
  const panel = Object.assign(panelOf(), { engine });
  const [{ place }] = run([agent("Review", a, { named: true })]);
  panel.openMenu(place.id, cx, a);
  await cx.settle();
  const push = getRow(panel.placeRow(place, 1, null, true, {}), `menu-push-${place.id}`);
  assert.match(push.tip, /origin\/main/);
  git(a, ["branch", "--set-upstream-to=origin/other", "main"]);
  engine.refreshGit([a], cx);
  await cx.settle();
  assert.equal(engine.git.get(a).upstream, "origin/other");
  push.click({}, { ...cx, stop_propagation() {} });
  await cx.settle();
  for (const branch of ["main", "other"]) assert.equal(git(join(dir, "remote.git"), ["rev-parse", branch]), base);
  assert.match(app.notes.at(-1).body, /upstream changed/);
}));

await testAsync("Push targets the displayed upstream even with a different pushRemote", () => engineRepos(async ({ a, dir, git, commit, engine, cx }) => {
  git(dir, ["clone", "-q", "--bare", "remote.git", "other.git"]);
  git(a, ["remote", "add", "other", join(dir, "other.git")]);
  git(a, ["config", "branch.main.pushRemote", "other"]);
  const base = git(a, ["rev-parse", "HEAD"]);
  commit(a, "local");
  await engine.request("push", a, cx);
  await cx.settle();
  assert.equal(git(join(dir, "other.git"), ["rev-parse", "main"]), base);
  assert.equal(git(join(dir, "remote.git"), ["rev-parse", "main"]), git(a, ["rev-parse", "HEAD"]));
}));

await testAsync("Sync leaves matching branches other than the shown one alone", () => engineRepos(async ({ a, dir, git, commit, engine, cx }) => {
  git(a, ["config", "push.default", "matching"]);
  git(a, ["push", "-q", "origin", "main:refs/heads/private"]);
  const base = git(a, ["rev-parse", "HEAD"]);
  commit(a, "private");
  git(a, ["branch", "private"]);
  commit(a, "local");
  await engine.request("sync", a, cx);
  await cx.settle();
  assert.equal(git(join(dir, "remote.git"), ["rev-parse", "private"]), base);
  assert.equal(git(join(dir, "remote.git"), ["rev-parse", "main"]), git(a, ["rev-parse", "HEAD"]));
}));

const answer = (overlay) => overlay.props.command.name.slice("repo-spaces.".length);

await testAsync("Pop keeps a replacement stash from the same branch made after its prompt", () => engineRepos(async ({ a, git, write, engine, cx, view, logged }) => {
  view.items = [working(a)];
  write(a, "mine");
  git(a, ["stash", "push"]);
  await engine.request("pop", a, cx);
  write(a, "theirs");
  git(a, ["stash", "push"]);
  engine.gitCommand(answer(app.overlays[0]), cx);
  await cx.settle();
  assert.deepEqual(logged(), []);
  assert.equal(git(a, ["stash", "list"]).trim().split("\n").length, 2);
  assert.match(app.notes[0].body, /newest stash changed/);
}));

await testAsync("a changed upstream cancels the pending pull", () => engineRepos(async ({ a, git, engine, cx, view, logged }) => {
  view.items = [working(a)];
  await engine.request("pull", a, cx);
  git(a, ["push", "-q", "origin", "main:refs/heads/other"]);
  git(a, ["branch", "--set-upstream-to=origin/other"]);
  engine.gitCommand(answer(app.overlays[0]), cx);
  await cx.settle();
  assert.deepEqual(logged(), []);
  assert.match(app.notes[0].body, /changed/);
  assert.equal(app.notes[0].icon, warningIcon, "a warning shows its icon, not the gray working dot");
}));

await testAsync("a local upstream disables Push and Sync before any pull", () => engineRepos(async ({ a, git, commit, engine, cx, logged }) => {
  git(a, ["branch", "other"]);
  git(a, ["branch", "--set-upstream-to=other"]);
  commit(a, "local");
  await engine.request("sync", a, cx);
  await cx.settle();
  assert.deepEqual(logged(), []);
  assert.match(app.notes[0].body, /remote branch/);
  engine.refreshGit([a], cx);
  await cx.settle();
  const actions = engine.actionsOf(a, engine.git.get(a));
  assert.equal(actions.push.enabled, false);
  assert.equal(actions.sync.enabled, false);
  assert.equal(actions.pull.enabled, true);
}));

await testAsync("auto-fetch waits for the latest settings before starting another fetch", () => engineRepos(async ({ a, git, engine, cx, logged }) => {
  git(a, ["config", "herdr.autofetch", "true"]);
  engine.refreshGit([a], cx);
  await cx.settle();
  git(a, ["config", "herdr.autofetch", "false"]);
  const { shared } = globalThis.herdrStandIn;
  globalThis.herdrStandIn.shared = () => 1;
  try {
    engine.followConfigChange(cx);
    engine.autoFetch(cx);
    await cx.settle();
    assert.deepEqual(logged(), []);
  } finally {
    globalThis.herdrStandIn.shared = shared;
  }
}));

await testAsync("the engine fetches a repo once at a time, logs it, reads its counts again and shows a failure", () => engineRepos(async ({ a, b, git, commit, logged, engine, cx }) => {
  const common = engine.git.get(a).common;
  commit(b, "2");
  commit(b, "3");
  git(b, ["push", "-q"]);
  assert.equal(engine.git.get(a).behind, 0, "the counts read no network");
  await Promise.all([engine.fetchRepo(common, a, cx), engine.fetchRepo(common, a, cx)]);
  await cx.settle();
  assert.deepEqual(logged(), ["fetch --all"], "a second fetch of the repo while one runs does nothing");
  assert.deepEqual(countParts(engine.git.get(a)), ["↓2"]);
  assert.equal(engine.fetched.get(common).error, null);
  assert.equal(engine.net.size, 0);
  assert.deepEqual(toasts(), ["Fetched a"], "the one fetch that ran says so once");

  git(a, ["remote", "set-url", "origin", "/nowhere/remote.git"]);
  await engine.request("fetch", a, cx);
  await cx.settle();
  assert.deepEqual(logged(), ["fetch --all", "fetch --all"]);
  assert.deepEqual(toasts(), ["Fetched a", "Fetch failed in a"]);
  assert.match(engine.fetched.get(common).error, /nowhere/);
  engine.gitCommand("git-output", cx);
  assert.deepEqual(app.overlays.map((o) => [o.mod, o.props.tab, o.props.path]), [["repo-git", "output", a]], "the toast's action shows the failed checkout's output");
}));

await testAsync("auto-fetch fetches a repo with herdr.autofetch set, once per its minutes", () => engineRepos(async ({ a, git, logged, engine, cx }) => {
  engine.autoFetch(cx);
  await cx.settle();
  assert.deepEqual(logged(), [], "off by default");
  git(a, ["config", "herdr.autofetch", "true"]);
  engine.refreshGit([a], cx);
  await cx.settle();
  engine.autoFetch(cx);
  await cx.settle();
  engine.autoFetch(cx);
  await cx.settle();
  assert.deepEqual(logged(), ["fetch --all"], "the next one waits herdr.autofetchMinutes");
}));

await testAsync("the engine pulls with the repo's strategy: merge, rebase, and fast-forward only, which refuses a diverged branch", async () => {
  for (const [strategy, config] of [["merge", ["pull.rebase", "false"]], ["rebase", ["pull.rebase", "true"]], ["ff-only", ["pull.ff", "only"]]]) {
    await engineRepos(async ({ a, b, git, commit, logged, engine, cx }) => {
      git(a, ["config", ...config]);
      commit(b, "2");
      commit(b, "3");
      git(b, ["push", "-q"]);
      writeFileSync(join(a, "g"), "local\n");
      git(a, ["add", "g"]);
      git(a, ["commit", "-qm", "local"]);
      git(a, ["fetch", "-q"]);
      engine.refreshGit([a], cx);
      await cx.settle();
      assert.deepEqual(countParts(engine.git.get(a)), ["↑1", "↓2"], strategy);
      await engine.request("pull", a, cx);
      await cx.settle();
      if (strategy === "ff-only") {
        assert.deepEqual(toasts(), ["Can't pull in a: can't fast-forward"]);
        assert.match(app.notes[0].body, /Can't fast-forward/);
        assert.deepEqual(logged(), [], "a refused pull runs nothing");
        git(a, ["reset", "-q", "--hard", "HEAD~1"]);
        engine.refreshGit([a], cx);
        await cx.settle();
        app.notes.length = 0;
        await engine.request("pull", a, cx);
        await cx.settle();
      }
      assert.deepEqual(toasts(), ["Pulled 2 commits into a"], strategy);
      assert.deepEqual(logged(), ["pull"], strategy);
      assert.equal(git(a, ["show", "HEAD:f"]), "3\n", strategy);
      const merges = Number(git(a, ["rev-list", "--count", "--merges", "HEAD"]));
      const ahead = { merge: 2, rebase: 1, "ff-only": 0 }[strategy];
      assert.deepEqual([merges, engine.git.get(a).behind, engine.git.get(a).ahead], [strategy === "merge" ? 1 : 0, 0, ahead], strategy);
      assert.match(git(a, ["log", "-1", "--format=%s"]), { merge: /^Merge /, rebase: /^local$/m, "ff-only": /^3$/m }[strategy], strategy);
    });
  }
});

await testAsync("Sync pulls, then pushes what the branch has ahead after the pull; Push pushes alone", () => engineRepos(async ({ a, b, git, commit, logged, engine, cx }) => {
  git(a, ["config", "pull.rebase", "true"]);
  commit(b, "2");
  git(b, ["push", "-q"]);
  writeFileSync(join(a, "g"), "local\n");
  git(a, ["add", "g"]);
  git(a, ["commit", "-qm", "local"]);
  await engine.request("sync", a, cx);
  await cx.settle();
  assert.deepEqual(toasts(), ["Synced a: pulled 1 commit, pushed 1 commit"]);
  assert.deepEqual(logged(), ["pull", "push --no-follow-tags"], "a sync that pushes logs two runs");
  assert.equal(git(b, ["ls-remote", "origin", "main"]).split("\t")[0], git(a, ["rev-parse", "HEAD"]).trim());
  commit(a, "4");
  engine.refreshGit([a], cx);
  await cx.settle();
  await engine.request("push", a, cx);
  await cx.settle();
  assert.deepEqual(toasts().slice(1), ["Pushed 1 commit from a"]);
  assert.deepEqual(engine.git.get(a).ahead, 0);
}));

await testAsync("a pull asks first while an agent works in the checkout, and its confirm runs it", () => engineRepos(async ({ a, b, git, commit, logged, engine, cx, view }) => {
  git(a, ["config", "pull.rebase", "false"]);
  commit(b, "2");
  git(b, ["push", "-q"]);
  view.items = [working(a)];
  await engine.request("pull", a, cx);
  const { mod, props: { title, detail, lines, verb, destructive } } = app.overlays[0];
  assert.deepEqual({ mod, title, detail, lines, verb, destructive }, {
    mod: "repo-confirm",
    title: "Pull into main while 1 agent works there?",
    detail: "Merges new commits from origin/main into ~/a.",
    lines: ["◐ Fix"],
    verb: "Pull anyway",
    destructive: false,
  });
  assert.match(app.overlays[0].props.command.name, /^repo-spaces\.pull-\w+-confirmed$/);
  assert.deepEqual(logged(), []);
  engine.gitCommand("stash-confirmed", cx);
  await cx.settle();
  assert.deepEqual(logged(), [], "another confirm's answer runs nothing");
  await engine.request("pull", a, cx);
  engine.gitCommand(answer(app.overlays[1]), cx);
  await cx.settle();
  assert.deepEqual(logged(), ["pull"]);
  assert.deepEqual(toasts(), ["Pulled 1 commit into main"]);
  engine.gitCommand(answer(app.overlays[1]), cx);
  await cx.settle();
  assert.deepEqual(app.notes.filter((n) => n.level !== "success"), [], "the same answer again is ignored, with no toast");
}));

// A merge conflict in f: b and a each change f, and a pulls with merge.
async function conflictedPull({ a, b, git, commit, engine, cx }) {
  git(a, ["config", "pull.rebase", "false"]);
  commit(b, "theirs");
  git(b, ["push", "-q"]);
  commit(a, "mine");
  await engine.request("pull", a, cx);
  await cx.settle();
}

await testAsync("a failed pull shows until a read finds its checkout changed, as after a conflict fixed in a terminal", () => engineRepos(async (repos) => {
  const { a, git, write, engine, cx } = repos;
  await conflictedPull(repos);
  assert.deepEqual(toasts(), ["Pull failed in a"]);
  assert.equal(app.notes[0].body, "CONFLICT (content): Merge conflict in f");
  assert.deepEqual(engine.git.get(a).conflict, { op: "merge", files: 1 });
  assert.equal(engine.failed.get(a)?.op, "pull", "the read after the failure keeps it");
  engine.refreshGit([a], cx);
  await cx.settle();
  assert.equal(engine.failed.get(a)?.op, "pull", "an unchanged checkout keeps it");
  write(a, "both");
  git(a, ["commit", "-qam", "merged"]);
  engine.refreshGit([a], cx);
  await cx.settle();
  assert.equal(engine.failed.get(a), undefined, "the merge committed");
  assert.deepEqual([engine.git.get(a).conflict, engine.git.get(a).ahead], [null, 2]);
}));

await testAsync("Abort ends a stopped merge and clears its failure", () => engineRepos(async (repos) => {
  const { a, git, logged, engine, cx } = repos;
  await conflictedPull(repos);
  await engine.request("abort", a, cx);
  engine.gitCommand(answer(app.overlays.at(-1)), cx);
  await cx.settle();
  assert.deepEqual(logged(), ["pull", "merge --abort"]);
  assert.deepEqual([engine.git.get(a).conflict, engine.failed.get(a)], [null, undefined]);
  assert.equal(git(a, ["status", "--porcelain"]), "");
}));

await testAsync("Stash and Pop run in the checkout, and Pop refuses a stash that a sibling worktree pushed after its check", () => engineRepos(async ({ dir, a, git, write, logged, engine, cx, done }) => {
  const sibling = join(dir, "feat");
  git(a, ["worktree", "add", "-q", "-b", "feat", sibling]);
  write(a, "mine");
  await engine.request("stash", a, cx);
  await cx.settle();
  assert.deepEqual([git(a, ["status", "--porcelain"]), git(a, ["stash", "list"]).split("\n").filter(Boolean).length], ["", 1]);
  await engine.request("pop", a, cx);
  await cx.settle();
  assert.deepEqual([readFileSync(join(a, "f"), "utf8"), git(a, STASH_ARGS)], ["mine\n", ""]);
  assert.deepEqual(logged(), ["stash push", "stash pop"]);
  assert.deepEqual(done, [a, a], "each operation's end lets the view load the menu's state again");

  await engine.request("stash", a, cx);
  await cx.settle();
  const checked = await factsOf(a);
  assert.deepEqual([checked.dirty, checked.stash.startsWith("WIP on main:")], [false, true]);
  write(sibling, "theirs");
  git(sibling, opArgs("stash", false));
  const state = engine.git.get(a);
  await engine.perform("pop", a, state, await engine.configOf(a), checked, "a", cx);
  await cx.settle();
  assert.deepEqual(toasts(), ["Pop failed in a"]);
  assert.match(app.notes[0].body, /newest stash changed/);
  assert.deepEqual(logged(), ["stash push", "stash pop", "stash push"], "the refused pop runs no git stash pop");
  assert.equal(readFileSync(join(a, "f"), "utf8"), "1\n");
  assert.equal(git(a, ["stash", "list"]).split("\n").filter(Boolean).length, 2);
  app.notes.length = 0;
  await engine.request("pop", a, cx);
  assert.deepEqual(toasts(), ["Can't pop stash in a: newest stash is from feat"], "a fresh check finds the sibling's stash on top");
}));

await testAsync("only issued confirmation IDs count, and replay after eviction cannot consume the next answer", () => engineRepos(async ({ a, git, write, engine, cx, view }) => {
  view.items = [working(a)];
  write(a, "mine");
  await engine.request("stash", a, cx);
  const first = answer(app.overlays[0]);
  engine.gitCommand(first.replace(/1-confirmed$/, "2-confirmed"), cx);
  assert.deepEqual(app.notes, [], "an unissued answer cannot reserve a future ID");
  await engine.request("stash", a, cx);
  engine.gitCommand(answer(app.overlays[1]), cx);
  await cx.settle();
  const stashes = () => git(a, ["stash", "list"]).split("\n").filter(Boolean);
  assert.equal(stashes().length, 1);
  for (let i = 0; i < 100; i++) engine.confirmation("stash");
  app.notes = [];
  engine.gitCommand(first, cx);
  engine.gitCommand(answer(app.overlays[1]), cx);
  await cx.settle();
  assert.deepEqual(app.notes, [], "both discarded and consumed answers stay quiet");
  assert.equal(stashes().length, 1);
}));

await testAsync("worktree notification actions are bounded, one-shot and expire even between timer ticks", async () => {
  const opened = [], engine = new GitEngine(null, null, (props) => opened.push(props.branch)), cx = context();
  const commands = Array.from({ length: 100 }, (_, i) => engine.actionsCommand({ branch: "topic-" + i }, main));
  engine.worktreeCommand(commands[0], cx);
  engine.worktreeCommand(commands.at(-1), cx);
  engine.worktreeCommand(commands.at(-1), cx);
  const now = Date.now;
  try {
    Date.now = () => now() + 61_000;
    engine.worktreeCommand(commands.at(-2), cx);
  } finally {
    Date.now = now;
  }
  assert.deepEqual(opened, ["topic-99"]);
});

await testAsync("a confirm answered after its window runs nothing and says so", () => engineRepos(async ({ a, b, git, commit, engine, cx, view }) => {
  commit(b, "2");
  git(b, ["push", "-q"]);
  view.items = [working(a)];
  await engine.request("pull", a, cx);
  const now = Date.now;
  Date.now = () => now() + 61_000;
  try {
    engine.gitCommand(answer(app.overlays[0]), cx);
    await cx.settle();
  } finally {
    Date.now = now;
  }
  assert.equal(readFileSync(join(a, "f"), "utf8"), "1\n");
  assert.deepEqual(app.notes.map((n) => [n.title, n.level, n.icon]), [["Confirmation expired. Nothing ran.", "warning", warningIcon]]);
}));

await testAsync("Abort merge always asks first with a destructive named verb, and its confirm aborts", () => engineRepos(async ({ a, b, git, commit, engine, cx }) => {
  git(a, ["config", "pull.rebase", "false"]);
  commit(b, "theirs");
  git(b, ["push", "-q"]);
  commit(a, "mine");
  assert.throws(() => git(a, ["pull", "-q"]), "the pull stops on a conflict");
  await engine.request("abort", a, cx);
  const { mod, props: { title, detail, lines, verb, destructive } } = app.overlays[0];
  assert.deepEqual({ mod, title, detail, lines, verb, destructive }, {
    mod: "repo-confirm",
    title: "Abort the merge in a?",
    detail: "Puts ~/a back as it was before the merge and drops the conflict fixes made so far.",
    lines: [],
    verb: "Abort merge",
    destructive: true,
  });
  assert.equal(existsSync(join(a, ".git/MERGE_HEAD")), true, "nothing runs before the answer");
  engine.gitCommand(answer(app.overlays[0]), cx);
  await cx.settle();
  assert.equal(existsSync(join(a, ".git/MERGE_HEAD")), false);
  assert.equal(readFileSync(join(a, "f"), "utf8"), "mine\n");
}));

await testAsync("a git action and the sync's check read no git status, which only the sidebar's read runs", () => engineRepos(async ({ a, commit, engine, cx }) => {
  const statuses = [];
  const { exec } = globalThis.herdrStandIn;
  const spy = (command, args, opts) => {
    if (args.includes("status")) statuses.push(args);
    return exec(command, args, opts);
  };
  await withStandIn("exec", spy, async () => {
    const refreshGit = engine.refreshGit;
    engine.refreshGit = () => {};
    commit(a, "2");
    await engine.request("sync", a, cx);
    await cx.settle();
    assert.deepEqual(statuses, [], "pull, the check before the push and the push wait for no status");
    engine.refreshGit = refreshGit;
    engine.refreshGit([a], cx);
    await cx.settle();
    assert.equal(statuses.length, 1, "the sidebar's read finds the changes dot");
  });
}));

async function changeGitFolder(engine, cx, common, paths) {
  const batches = paths.map((path) => [`${common}/${path}`]);
  const watch = () => {
    const next = batches.shift();
    const pending = next ? Promise.resolve(next) : Promise.reject(new Error("no watch here"));
    pending.catch(() => {});
    return Object.assign(pending, { cancel() {} });
  };
  await withStandIn("watchFolder", watch, async () => {
    engine.watch(common, cx);
    await cx.settle();
  });
}

await testAsync("the git folder watch ignores fsmonitor cookies and merges a burst of ref changes", () => engineRepos(async ({ a, engine, cx }) => {
  const { exec } = globalThis.herdrStandIn;
  const common = engine.git.get(a).common, reads = [];
  await withStandIn("exec", (cmd, args, opts) => {
    if (args.includes("--git-common-dir")) reads.push(opts.cwd);
    return exec(cmd, args, opts);
  }, async () => {
    await changeGitFolder(engine, cx, common, ["fsmonitor--daemon/cookies/4242-1"]);
    assert.deepEqual(reads, []);
    await changeGitFolder(engine, cx, common, ["HEAD", "refs/heads/main", "index"]);
    assert.deepEqual(reads, [a]);
  });
}));

await testAsync("Copy repo path copies the main worktree, never a linked one", () => engineRepos(async ({ a, dir, git, engine, cx }) => {
  const linked = join(dir, "feat");
  git(a, ["worktree", "add", "-q", "-b", "feat", linked]);
  const panel = new RepoSpaces();
  panel.engine = engine;
  const copied = [];
  cx.write_to_clipboard = (text) => copied.push(text);
  panel.chooseRepo("copy-path", { key: "demo/a", label: "a", path: linked }, {}, false, cx);
  await cx.settle();
  assert.deepEqual(copied, [a]);
  assert.deepEqual(app.notes.map((n) => [n.title, n.body, n.level]), [["Copied repo path", a, "success"]]);
}));

await testAsync("Fetch all remotes says when it worked, and an auto-fetch stays quiet", () => engineRepos(async ({ a, engine, cx }) => {
  await engine.request("fetch", a, cx);
  await engine.fetchRepo(engine.git.get(a).common, a, cx, true);
  await cx.settle();
  assert.deepEqual(app.notes.map((n) => [n.title, n.level]), [["Fetched a", "success"]]);
}));

await testAsync("an answer to a confirm that a newer one replaced runs nothing and says so", () => engineRepos(async ({ a, b, git, commit, write, engine, cx, view }) => {
  commit(b, "2");
  git(b, ["push", "-q"]);
  view.items = [working(a)];
  await engine.request("pull", a, cx);
  write(a, "mine");
  await engine.request("stash", a, cx);
  engine.gitCommand(answer(app.overlays[0]), cx);
  await cx.settle();
  assert.equal(readFileSync(join(a, "f"), "utf8"), "mine\n", "neither the pull nor the stash ran");
  assert.deepEqual(app.notes.map((n) => [n.title, n.level, n.icon]), [["Confirmation expired. Nothing ran.", "warning", warningIcon]]);
  engine.gitCommand(answer(app.overlays[1]), cx);
  await cx.settle();
  assert.equal(git(a, ["stash", "list"]).trim().split("\n").length, 1, "the newer confirm still runs");
}));

await testAsync("another sidebar copy stays quiet on an answer to a confirm it did not open", () => engineRepos(async ({ a, git, write, engine, cx, view }) => {
  const other = new GitEngine(() => view, () => {}, () => {}, (spec) => app.overlays.push(spec));
  view.items = [working(a)];
  write(a, "theirs");
  await other.request("stash", a, cx);
  write(a, "mine");
  await engine.request("stash", a, cx);
  other.gitCommand(answer(app.overlays[1]), cx);
  await cx.settle();
  assert.deepEqual(app.notes, [], "the copy with its own open confirm says nothing");
  assert.equal(git(a, ["stash", "list"]).trim(), "", "and runs nothing");
}));

await testAsync("a menu never shows another checkout's Stash and Pop facts", () => engineRepos(async ({ a, b, write, engine, cx }) => {
  const panel = panelOf();
  panel.engine = engine;
  write(a, "2");
  panel.openMenu("place-a", cx, a);
  await cx.settle();
  assert.equal(panel.facts.dirty, true);
  panel.closeMenu(cx);
  panel.openMenu("place-b", cx, null);
  assert.equal(panel.facts, null, "a menu opened before its checkout's first read shows no facts");
  panel.openMenu("place-b", cx, b);
  await cx.settle();
  assert.equal(panel.facts.dirty, false);
}));

// The worktree engine runs real wt; without it on PATH its cases say so and skip.
const hasWt = (() => {
  try {
    execFileSync("wt", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
// The real wt, for a stand-in on the scratch PATH that hands it the rest.
const realWt = hasWt ? execFileSync("sh", ["-c", "command -v wt"], { encoding: "utf8" }).trim() : null;
let skipped = 0;
// The app's spaces, panes and live terminals as `list` (of space) and `live` give them, while `fn` runs.
const withSpaces = (list, live, fn) => withStandIn("spaces", () => list.map((x) => x.s), () => withStandIn("panes", () => list.flatMap((x) => x.ps), () => withStandIn("terminals", () => live, fn)));

function confirmFinish(engine, cx, action, branch, overlay = app.overlays.at(-1)) {
  const command = answer(overlay);
  app.requests["repo-spaces.finish"] = { command, action, message: "fix(test): private title", branch };
  engine.gitCommand(command, cx);
  assert.equal(app.requests["repo-spaces.finish"], null);
  return command;
}

await testAsync("a palette commit during the first scan refreshes the root and selected subfolder", () => engineRepos(async ({ a, git, write, engine, cx }) => {
  const cwd = join(a, "src");
  mkdirSync(cwd);
  write(a, "2");
  git(a, ["add", "f"]);
  const here = space("a", [[{ cwd, branch: "main", focused: true }]], { active: true });
  await duringFirstScan(engine, [a, cwd], () => withSpaces([here], [], async () => {
    engine.finishCommand("finish-current", cx);
    await cx.settle();
    confirmFinish(engine, cx, "staged");
    await cx.settle();
    assert.equal(app.notes.at(-1).level, "success");
  }));
  assert.deepEqual([a, cwd].map((path) => engine.git.get(path).ahead), [1, 1]);
}));

await testAsync("an evicted Finish answer clears only its own message and cannot commit", () => engineRepos(async ({ a, git, write, engine, cx }) => {
  write(a, "2");
  git(a, ["add", "f"]);
  await engine.openFinish({ folder: a, branch: "main", git: engine.git.get(a) });
  const command = answer(app.overlays.at(-1));
  for (let i = 0; i < 64; i++) engine.confirmation("stash");
  const other = new GitEngine();
  const payload = { command, action: "staged", message: "private" };
  app.requests["repo-spaces.finish"] = payload;
  other.gitCommand(command, cx);
  assert.equal(app.requests["repo-spaces.finish"], payload, "another sidebar leaves the answer for its owner");
  confirmFinish(engine, cx, "staged");
  await cx.settle();
  assert.equal(git(a, ["show", "HEAD:f"]), "1\n");
  assert.deepEqual(app.notes, []);
}));

await testAsync("the tab and palette use only the active local checkout, including a subfolder", () => engineRepos(async ({ a, b, git, engine, cx, write }) => {
  const cwd = join(a, "src");
  mkdirSync(cwd);
  write(a, "2");
  git(a, ["add", "f"]);
  const here = space("a", [[{ cwd, branch: "main", focused: true }]], { active: true });
  await withSpaces([here], [], async () => {
    // Beside a file's tab, whose pane has no folder, the space's terminal counts.
    here.s.tabs[0].active = here.ps[0].focused = false;
    here.s.tabs.push({ id: "file-tab", active: true });
    here.ps.push({ tab: "file-tab", pane: "file-pane", mod: "repo-editor", terminal: null, cwd: null, focused: true, name: `f · ${a}/f` });
    engine.finishCommand("finish-current", cx);
    await cx.settle();
    assert.deepEqual(app.overlays.map((o) => [o.mod, o.props.branch]), [["repo-finish", "main"]]);
    app.overlays = [];
    here.s.tabs.pop();
    here.ps.pop();
    here.s.tabs[0].active = here.ps[0].focused = true;
    const tab = (request) => {
      app.requests["repo-notes.finish"] = { path: a, branch: "main", at: Date.now(), ...request };
      engine.finishCommand("finish", cx);
      assert.equal(app.requests["repo-notes.finish"], null);
    };
    for (const invalid of [{ at: Date.now() - 60_000 }, { path: b }, { branch: "other" }]) {
      tab(invalid);
      await cx.settle();
    }
    here.s.machine = "remote";
    engine.finishCommand("finish-current", cx);
    await cx.settle();
    here.s.machine = null;
    assert.equal(app.overlays.length, 0);
    tab();
    engine.finishCommand("finish", cx);
    await cx.settle();
    assert.equal(app.overlays.length, 1);
    const review = app.overlays[0];
    assert.deepEqual([review.mod, review.kind, review.width, review.props.branch, review.props.staged], ["repo-finish", "dialog", 560, "main", 1]);
    assert.ok(review.props.expires > Date.now() + 9 * 60_000);
    assert.doesNotMatch(JSON.stringify(review), /remote\.git|\.git"|[a-f0-9]{40}/);
    engine.finishCommand("finish-current", cx);
    await cx.settle();
    assert.equal(app.overlays.length, 2);
    assert.equal(app.overlays[1].mod, "repo-finish");
    confirmFinish(engine, cx, "push", undefined, review);
    await cx.settle();
    assert.match(app.notes.at(-1).title, /expired/i);
    here.ps[0].cwd = b;
    confirmFinish(engine, cx, "push");
    await cx.settle();
    assert.equal(git(a, ["show", "HEAD:f"]), "1\n");
    assert.equal(git(b, ["show", "HEAD:f"]), "1\n");
  });
}));

await testAsync("the menu commits staged files only once, under the Git locks, without logging the title or remote URL", () => engineRepos(async ({ dir, a, git, write, engine, cx }) => {
  const panel = Object.assign(panelOf(), { engine });
  const state = engine.git.get(a);
  const choose = (branch) => panel.choosePlace("finish", { path: a, branch }, {}, cx, null, state);
  write(a, "2");
  git(a, ["add", "f"]);
  write(a, "3");
  choose("other");
  await cx.settle();
  assert.equal(app.overlays.length, 0);
  choose("main");
  await cx.settle();
  const { props } = app.overlays[0];
  assert.equal(props.partial, true);
  assert.equal(props.target, "origin/main");
  const { exec } = globalThis.herdrStandIn;
  let commits = 0;
  await withStandIn("exec", async (cmd, args, opts) => {
    if (args.includes("commit")) {
      commits++;
      assert.equal(engine.net.get(state.common).op, "finish");
      assert.equal(engine.busy.get(state.gitDir), "finish");
      assert.equal(engine.stashing.has(state.common), true);
      assert.match(engine.actionsOf(a, state, null).finish.tip, /Committing on main/);
    }
    return exec(cmd, args, opts);
  }, async () => {
    const command = confirmFinish(engine, cx, "staged");
    engine.gitCommand(command, cx);
    await cx.settle();
  });
  assert.equal(commits, 1);
  assert.equal(git(a, ["show", "HEAD:f"]), "2\n");
  assert.equal(git(a, ["show", "origin/main:f"]), "1\n");
  assert.deepEqual([engine.net.size, engine.busy.size, engine.stashing.size], [0, 0, 0]);
  assert.equal(app.notes.at(-1).level, "success");
  assert.match(app.notes.at(-1).title, /main/);
  assert.doesNotMatch(readFileSync(join(dir, ".local/state/herdr-app/repo-git.log"), "utf8"), /private title|remote\.git/);
}));

await testAsync("the idle timer frees abandoned Finish reviews and notifications, and an expired receipt cannot open output", () => engineRepos(async ({ a, git, write, engine, cx }) => {
  write(a, "2");
  git(a, ["add", "f"]);
  const selected = { folder: a, branch: "main", git: engine.git.get(a) };
  await engine.openFinish(selected);
  confirmFinish(engine, cx, "staged");
  await cx.settle();
  const receipt = app.notes.at(-1).action.name.slice("repo-spaces.".length);
  write(a, "3");
  await engine.openFinish(selected);
  const review = app.overlays.at(-1);
  const unused = engine.actionsCommand({ branch: "topic" }, a);
  const now = Date.now;
  try {
    Date.now = () => now() + 61_000;
    const count = app.overlays.length;
    engine.gitCommand(receipt, cx);
    assert.equal(app.overlays.length, count);
    engine.expireCommands();
    assert.ok(engine.pending);
    assert.equal(engine.notifications.size, 0);
    Date.now = () => review.props.expires;
    engine.expireCommands();
    assert.equal(engine.pending, null);
  } finally {
    Date.now = now;
  }
  engine.worktreeCommand(unused, cx);
  assert.deepEqual(app.starts, []);
  confirmFinish(engine, cx, "push", undefined, review);
  await cx.settle();
  assert.match(app.notes.at(-1).title, /expired/i);
  assert.equal(git(a, ["show", "HEAD:f"]), "2\n");
}));

await testAsync("a stale, busy or agent-owned checkout never commits or pushes", () => engineRepos(async ({ a, git, write, engine, cx, view }) => {
  const state = engine.git.get(a);
  const open = () => engine.openFinish({ folder: a, branch: "main", git: state });
  write(a, "2");
  view.items = [working(a)];
  await open();
  assert.equal(app.overlays.length, 0);
  assert.match(JSON.stringify(app.notes.at(-1)), /agent/);
  view.items = [];
  for (const status of ["working", "blocked"]) {
    await withSpaces([], [{ address: "other", state: "live", status, cwd: join(a, "sub") }], open);
    assert.equal(app.overlays.length, 0, "a live terminal without a pane is still working here");
  }
  for (const lock of [engine.net, engine.stashing, engine.busy]) {
    await open();
    lock.set(state.common, "busy");
    assert.equal(engine.actionsOf(a, state, null).finish.enabled, false);
    confirmFinish(engine, cx, "push");
    await cx.settle();
    assert.match(JSON.stringify(app.notes.at(-1)), /busy|another git/i);
    assert.equal(lock.size, 1);
    lock.delete(state.common);
  }
  await open();
  view.items = [working(a)];
  view.items[0].place.entries[0].status = "blocked";
  confirmFinish(engine, cx, "push");
  await cx.settle();
  assert.match(JSON.stringify(app.notes.at(-1)), /agent/);
  view.items = [];
  await open();
  write(a, "3");
  confirmFinish(engine, cx, "push");
  await cx.settle();
  assert.match(JSON.stringify(app.notes.at(-1)), /review/i);
  assert.equal(git(a, ["diff", "--cached", "--name-only"]), "");
  assert.equal(git(a, ["show", "HEAD:f"]), "1\n");
  assert.equal(git(a, ["show", "origin/main:f"]), "1\n");
}));

await testAsync("the direct push reports a local commit even when publication fails", () => engineRepos(async ({ a, dir, git, write, engine, cx }) => {
  write(a, "2");
  writeFileSync(join(dir, "remote.git/hooks/pre-receive"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  await engine.openFinish({ folder: a, branch: "main", git: engine.git.get(a) });
  confirmFinish(engine, cx, "push");
  await cx.settle();
  assert.equal(git(a, ["show", "HEAD:f"]), "2\n");
  assert.equal(git(a, ["show", "origin/main:f"]), "1\n");
  assert.equal(app.notes.at(-1).level, "error");
  assert.match(app.notes.at(-1).body, /commit is in/);
  assert.deepEqual([engine.net.size, engine.busy.size, engine.stashing.size], [0, 0, 0]);
}));

async function withWt(name, fn) {
  if (!hasWt) {
    skipped++;
    console.log(`skipped, as wt is not on PATH: ${name}`);
    return;
  }
  await testAsync(name, () => engineRepos(async (repos) => {
    // A linked worktree of `branch` beside `a`, and what the popup shows of it.
    const worktree = (branch, folder = branch.replaceAll("/", "-")) => {
      const path = join(repos.dir, folder);
      repos.git(repos.a, ["worktree", "add", "-q", "-b", branch, path]);
      return path;
    };
    const head = (branch) => repos.git(repos.a, ["rev-parse", `refs/heads/${branch}`]).trim();
    const status = (path) => repos.git(path, ["status", "--porcelain", "--untracked-files=all"]);
    const removal = (branch, path, fields = {}) => ({
      at: Date.now(), primary: repos.a, branch, path, action: "remove", deleteBranch: false, remote: "origin",
      accept: { changes: false, unmerged: false }, seen: { head: head(branch), status: path ? status(path) : undefined }, ...fields,
    });
    const log = join(repos.dir, ".local/state/herdr-app/repo-git.log");
    const logged = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
    const notes = () => app.notes.map((n) => [n.title, n.level]);
    const run = async (req) => {
      await repos.engine.runWorktreeRequest(req, repos.cx);
      await repos.cx.settle();
    };
    await fn({ ...repos, worktree, head, status, removal, logged, notes, run });
  }));
}

// Only remote discovery sees GitHub. Git itself pushes to local files.
function withGithubRemote(dir, fn) {
  const { exec } = globalThis.herdrStandIn;
  return withStandIn("exec", async (cmd, args, opts) => {
    const r = await exec(cmd, args, opts);
    if (args.includes("get-url")) r.stdout = r.stdout.replaceAll(join(dir, "remote.git"), "git@github.com:demo/atlas.git")
      .replaceAll(join(dir, "other.git"), "https://github.com/other/atlas.git");
    return r;
  }, fn);
}

await withWt("a second sidebar cannot stash in a checkout during cleanup", async ({ a, git, write, worktree, head, run, view, cx }) => {
  const path = worktree("feat/done");
  const other = new GitEngine(() => view, () => {}, () => {}, () => {});
  const { exec } = globalThis.herdrStandIn;
  const req = { at: Date.now(), primary: a, action: "cleanup", branches: [{ branch: "feat/done", path, seen: { head: head("feat/done"), status: "" } }] };
  await withStandIn("exec", async (cmd, args, opts) => {
    if (args.includes("wt") && args.includes("remove")) {
      write(path, "late");
      await other.request("stash", path, cx);
      return { code: 1, stdout: "", stderr: "worktree changed" };
    }
    return exec(cmd, args, opts);
  }, () => run(req));
  assert.equal(git(a, ["stash", "list"]), "");
  assert.equal(readFileSync(join(path, "f"), "utf8"), "late\n");
});

await withWt("a successful move reports the worktree, PR and backup and invalidates its PR cache", async ({ dir, a, write, git, engine, cx, logged }) => {
  write(a, "moved");
  const repo = "demo/atlas";
  engine.prs.set(repo, {});
  writeFileSync(join(dir, "prs.json"), "https://github.com/demo/atlas/pull/123\n");
  await withGithubRemote(dir, async () => {
    await engine.openFinish({ folder: a, branch: "main", git: engine.git.get(a) });
    confirmFinish(engine, cx, "pr", "feat/add-search");
    await cx.settle();
  });
  assert.equal(app.notes.at(-1).level, "success", JSON.stringify(app.notes));
  assert.match(app.notes.at(-1).title, /#123/);
  assert.match(app.notes.at(-1).body, /stash|backup/i);
  assert.equal(engine.prs.has(repo), false);
  assert.equal(git(a, ["show", "HEAD:f"]), "1\n");
  assert.doesNotMatch(JSON.stringify(logged()), /private title|git@github/);
  const calls = () => readFileSync(join(dir, "gh-args"), "utf8");
  assert.doesNotMatch(calls(), /pr view/);
  engine.gitCommand(app.notes.at(-1).action.name.slice("repo-spaces.".length), cx);
  await cx.settle();
  assert.match(calls(), /pr view 123 --web --repo github.com\/demo\/atlas/);
});

await withWt("a remove keeps the branch, logs one wt line, toasts and frees the lock", async ({ a, git, engine, worktree, removal, logged, notes, run }) => {
  const path = worktree("feat/x");
  await run(removal("feat/x", path));
  assert.equal(existsSync(path), false);
  assert.match(git(a, ["branch", "--list", "feat/x"]), /feat\/x/);
  assert.deepEqual(notes(), [["Removed feat-x · branch kept", "success"]]);
  const [line, ...more] = logged();
  assert.deepEqual([more.length, line.argv.slice(0, 6), line.argv.includes("--no-delete-branch"), line.argv.includes("-f"), line.argv.includes("--yes")], [0, ["env", "GIT_TERMINAL_PROMPT=0", "wt", "-C", a, "remove"], true, false, false]);
  assert.equal(engine.net.size, 0);
});

await withWt("a remove deletes a merged branch", async ({ a, git, worktree, removal, notes, run }) => {
  const path = worktree("feat/x");
  await run(removal("feat/x", path, { deleteBranch: true }));
  assert.equal(existsSync(path), false);
  assert.equal(git(a, ["branch", "--list", "feat/x"]), "");
  assert.deepEqual(notes(), [["Removed feat/x and its branch", "success"]]);
});

await withWt("Delete branch refuses while a worktree holds the branch, and deletes it once that worktree's folder was deleted by hand", async ({ a, git, worktree, removal, notes, run }) => {
  const path = worktree("feat/x");
  await run(removal("feat/x", null, { deleteBranch: true }));
  assert.match(git(a, ["branch", "--list", "feat/x"]), /feat\/x/);
  rmSync(path, { recursive: true, force: true });
  await run(removal("feat/x", null, { deleteBranch: true }));
  assert.equal(git(a, ["branch", "--list", "feat/x"]), "");
  assert.equal(git(a, ["worktree", "list", "--porcelain"]).includes(path), false, "wt prunes its entry");
  assert.deepEqual(notes(), [["Can't delete feat/x: it is checked out in ~/feat-x", "warning"], ["Deleted branch feat/x", "success"]]);
});

await withWt("an unmerged branch stays without accept.unmerged and goes with it", async ({ a, git, commit, worktree, removal, logged, notes, run }) => {
  const path = worktree("feat/y");
  commit(path, "y");
  await run(removal("feat/y", path, { deleteBranch: true }));
  assert.equal(existsSync(path), false);
  assert.match(git(a, ["branch", "--list", "feat/y"]), /feat\/y/, "the unmerged branch stays");
  assert.deepEqual(app.notes.map((n) => [n.title, n.body, n.level, n.icon]), [["Removed feat-y · branch kept", "Worktrunk kept feat/y: unmerged.", "warning", warningIcon]]);
  await run(removal("feat/y", null, { deleteBranch: true, accept: { changes: false, unmerged: true } }));
  assert.equal(git(a, ["branch", "--list", "feat/y"]), "");
  assert.deepEqual(notes().at(-1), ["Deleted branch feat/y", "success"]);
  assert.deepEqual(logged().map((l) => l.argv.includes("-D")), [false, true], "-D only with accept.unmerged");
});

await withWt("changes refuse without accept.changes, and with it wt saves them to refs/wt-backup/<branch>", async ({ a, git, write, worktree, removal, logged, notes, run }) => {
  const path = worktree("feat/z");
  write(path, "dirty");
  await run(removal("feat/z", path));
  assert.equal(existsSync(path), true, "nothing ran");
  assert.deepEqual(notes(), [["feat-z changed. Check it again.", "warning"]]);
  assert.deepEqual(app.starts, [{ step: "actions", repo: null, path: a, worktree: path, branch: "feat/z" }], "the popup opens at the actions again");
  assert.deepEqual(logged(), []);
  await run(removal("feat/z", path, { accept: { changes: true, unmerged: false } }));
  assert.equal(existsSync(path), false);
  assert.match(git(a, ["for-each-ref", "refs/wt-backup/"]), /refs\/wt-backup\/feat\/z/);
  assert.deepEqual(logged().map((l) => l.argv.includes("-f")), [true]);
});

await withWt("the primary checkout, the default branch, a working agent, a moved head and a held lock refuse and run nothing", async ({ a, git, commit, engine, worktree, head, removal, logged, notes, run, view }) => {
  await run(removal("main", a));
  const path = worktree("feat/x");
  await run({ ...removal("feat/x", null, { action: "delete-remote", seen: { remoteHead: head("main"), repo: "demo/atlas" } }), branch: "main" });
  view.items = [working(path)];
  await run(removal("feat/x", path));
  assert.deepEqual(app.notes.at(-1).body, "◐ Fix", "the warning names each agent");
  // A repo of its own inside the worktree, such as a gitignored clone.
  const nested = join(path, "vendor/lib");
  mkdirSync(nested, { recursive: true });
  git(nested, ["init", "-q"]);
  view.items = [working(nested)];
  await withSpaces([space("Idle", [[{ cwd: path }]])], [], () => run(removal("feat/x", path, { accept: { changes: true, unmerged: false } })));
  assert.deepEqual([app.runs, existsSync(nested)], [[], true], "an agent in a repo nested in the worktree refuses too, and no space closes");
  // A worktree inside its own checkout, as Claude Code makes them: the row is
  // the checkout's, and only the agent's live folder is in the worktree.
  view.items = [working(a, join(path, "src"))];
  await withSpaces([space("Fix", [[{ cwd: join(path, "src") }]])], [], () => run(removal("feat/x", path, { accept: { changes: true, unmerged: false } })));
  assert.deepEqual([app.runs, existsSync(path), app.notes.at(-1).title], [[], true, "Can't remove feat-x: an agent works there"], "an agent whose live folder is in the worktree refuses, though its row is elsewhere");
  view.items = [];
  const seen = removal("feat/x", path);
  commit(path, "moved");
  await run(seen);
  engine.net.set(engine.git.get(a).common, { op: "fetch", path: a });
  await run(removal("feat/x", path));
  engine.net.delete(engine.git.get(a).common);
  assert.deepEqual(notes(), [
    ["Can't remove a: it is the primary checkout", "warning"],
    ["Can't delete origin/main: it is the default branch", "warning"],
    ["Can't remove feat-x: an agent works there", "warning"],
    ["Can't remove feat-x: an agent works there", "warning"],
    ["Can't remove feat-x: an agent works there", "warning"],
    ["feat-x changed. Check it again.", "warning"],
    ["Can't remove feat-x: another git operation runs in this repo", "warning"],
  ]);
  assert.equal(existsSync(path), true);
  assert.deepEqual(logged(), []);
});

// A space can change its checkout while its terminal shuts down.
function closingSpace(path, change, fn) {
  const list = [space("Idle", [[{ cwd: path }]])];
  const { run } = globalThis.herdrStandIn;
  return withSpaces(list, [], () => withStandIn("run", (command, args) => {
    run(command, args);
    if (command === "space.close") {
      list.length = 0;
      change();
    }
  }, fn));
}

await withWt("removal checks the worktree and loss approval again after its spaces close", async ({ git, a, write, commit, worktree, removal, logged, run }) => {
  const path = worktree("feat/x");
  write(path, "accepted");
  const remove = () => run(removal("feat/x", path, { deleteBranch: true, accept: { changes: true, unmerged: true } }));
  mkdirSync(join(path, "drafts"));
  writeFileSync(join(path, "drafts", "reviewed"), "accepted");
  await closingSpace(path, () => writeFileSync(join(path, "drafts", "new"), "not accepted"), remove);
  assert.equal(existsSync(path), true, "an additional file was never approved");
  await closingSpace(path, () => commit(path, "new commit"), remove);
  assert.equal(existsSync(path), true, "a new commit was never approved");
  assert.equal(app.starts.length, 2, "both changes reopen the review");
  await closingSpace(path, () => git(a, ["worktree", "lock", path]), remove);
  assert.match(app.notes.at(-1).title, /it is locked/);
  assert.deepEqual(logged(), [], "no wt remove ran");
});

await withWt("a remove closes the idle spaces there first, and refuses while one also has a terminal elsewhere or they don't stop", async ({ a, worktree, removal, notes, run }) => {
  const path = worktree("feat/x");
  const idle = space("Idle", [[{ cwd: path }, { cwd: join(path, "web") }]]);
  const mixed = space("Mixed", [[{ cwd: path }, { cwd: a }]]);
  await withSpaces([idle, mixed], [], () => run(removal("feat/x", path)));
  assert.deepEqual(app.runs, [], "no space closes");
  const now = Date.now;
  let clock = now();
  Date.now = () => (clock += 1000);
  try {
    await withSpaces([idle], [{ address: "Idle-t0", state: "live" }], () => run(removal("feat/x", path, { at: now() })));
  } finally {
    Date.now = now;
  }
  assert.equal(existsSync(path), true);
  await closingSpace(path, () => {}, () => run(removal("feat/x", path)));
  assert.deepEqual(app.runs, [["space.close", { id: "Idle", confirmed: true }], ["space.close", { id: "Idle", confirmed: true }]]);
  assert.equal(existsSync(path), false);
  assert.deepEqual(notes(), [
    ["Can't remove feat-x: its space Mixed also has a terminal in ~/a", "warning"],
    ["Can't remove feat-x: its sessions haven't stopped yet", "warning"],
    ["Removed feat-x · branch kept", "success"],
  ]);
});

await withWt("an agent that starts working after the check refuses before any space closes, and after the closes before wt runs", async ({ worktree, removal, logged, notes, run, view }) => {
  const path = worktree("feat/x");
  const idle = space("Idle", [[{ cwd: path }]]);
  let reads = 0;
  Object.defineProperty(view, "items", { configurable: true, get: () => (reads++ ? [working(path)] : []) });
  await withSpaces([idle], [], () => run(removal("feat/x", path)));
  assert.deepEqual(app.runs, [], "no space closes");
  Object.defineProperty(view, "items", { configurable: true, get: () => (app.runs.length ? [working(path)] : []) });
  await withSpaces([idle], [], () => run(removal("feat/x", path)));
  assert.deepEqual(app.runs, [["space.close", { id: "Idle", confirmed: true }]]);
  assert.equal(existsSync(path), true);
  assert.deepEqual(logged(), [], "wt never ran");
  assert.deepEqual(notes(), [["Can't remove feat-x: an agent works there", "warning"], ["Can't remove feat-x: an agent works there", "warning"]]);
});

await withWt("a failed submodule configuration read refuses removal before closing spaces", async ({ worktree, removal, logged, run }) => {
  const path = worktree("feat/s");
  const { exec } = globalThis.herdrStandIn;
  await withStandIn("exec", (cmd, args, opts) => args.includes("config") && args.includes("--file")
    ? Promise.resolve({ code: 128, stdout: "", stderr: "fatal: bad config line 1" })
    : exec(cmd, args, opts), () => closingSpace(path, () => {}, () => run(removal("feat/s", path))));
  assert.deepEqual(app.runs, [], "the session stays open on a failed read");
  assert.deepEqual(logged(), []);
  assert.equal(existsSync(path), true);
  assert.match(app.notes.at(-1).title, /couldn't check its submodules/);
});

await withWt("a submodule commit on no remote is a loss: Remove runs only when the request names and accepts it, Clean up keeps it", async ({ a, dir, git, engine, cx, worktree, head, status, removal, logged, notes, run }) => {
  git(dir, ["config", "--global", "protocol.file.allow", "always"]);
  git(dir, ["init", "-q", "--bare", "-b", "main", "lib.git"]);
  git(dir, ["clone", "-q", "lib.git", "lib"]);
  const lib = join(dir, "lib");
  writeFileSync(join(lib, "l"), "1\n");
  git(lib, ["add", "l"]);
  git(lib, ["commit", "-qm", "l"]);
  git(lib, ["push", "-q", "origin", "main"]);
  git(a, ["submodule", "add", "-q", "../lib.git", "lib"]);
  git(a, ["commit", "-qm", "lib"]);
  const path = worktree("feat/s");
  git(path, ["submodule", "update", "-q", "--init"]);
  // A commit in the worktree's submodule that its branch pins and no remote has.
  writeFileSync(join(path, "lib/l"), "local\n");
  git(join(path, "lib"), ["commit", "-qam", "local"]);
  git(path, ["commit", "-qam", "bump lib"]);
  assert.equal(status(path), "", "the worktree looks clean");
  await run(removal("feat/s", path));
  assert.equal(existsSync(path), true, "nothing ran");
  assert.deepEqual(app.notes.map((n) => [n.title, n.body]), [["feat-s changed. Check it again.", "Submodule lib has commits on no remote."]]);
  assert.deepEqual(app.starts, [{ step: "actions", repo: null, path: a, worktree: path, branch: "feat/s" }]);
  await run({ at: Date.now(), primary: a, action: "cleanup", branches: [{ branch: "feat/s", path, seen: { head: head("feat/s"), status: "" } }] });
  assert.equal(existsSync(path), true);
  assert.deepEqual([notes().at(-1), app.notes.at(-1).body], [["Removed nothing, kept 1", "warning"], "Kept feat/s: submodule lib has commits on no remote"]);
  assert.deepEqual(logged(), []);
  const sub = join(path, "lib");
  const pinned = git(sub, ["rev-parse", "HEAD"]).trim();
  const side = (name) => git(sub, ["commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", name]).trim();
  const first = side("first"), second = side("second");
  git(sub, ["branch", "extra", first]);
  const approved = (id) => removal("feat/s", path, {
    accept: { changes: false, unmerged: false, submodules: true },
    seen: { head: head("feat/s"), status: "", submodules: [{ name: "lib", ids: [pinned, id].sort() }] },
  });
  await closingSpace(path, () => git(sub, ["branch", "-f", "extra", second]), () => run(approved(first)));
  assert.equal(status(path), "", "the parent still looks clean");
  assert.deepEqual(logged(), [], "another unpushed commit in the same submodule requires new approval");
  assert.equal(app.starts.length, 2);
  const { exec } = globalThis.herdrStandIn;
  for (const probe of ["rev-parse", "ls-tree", "rev-list"]) {
    await withStandIn("exec", (cmd, args, opts) => args.some((arg) => arg.endsWith("/modules/lib")) && args.includes(probe)
      ? Promise.resolve({ code: 128, stdout: "", stderr: "I/O error" })
      : exec(cmd, args, opts), () => run(removal("feat/s", path)));
    assert.deepEqual(logged(), [], `a failed ${probe} must not hide the unpushed commits`);
    assert.match(app.notes.at(-1).title, /couldn't check submodule lib/);
    assert.equal(app.notes.at(-1).body, "I/O error");
  }
  await withStandIn("exec", (cmd, args, opts) => args.includes("wt") && args.includes("remove")
    ? Promise.resolve({ code: 1, stdout: "", stderr: "Cannot prompt for approval" })
    : exec(cmd, args, opts), () => run(approved(second)));
  const retry = app.notes.at(-1).action;
  assert.match(retry.name, /^repo-spaces\.worktree-actions-/, "a submodule loss needs fresh approval even without -f or -D");
  assert.equal(retry.args, undefined);
  engine.worktreeCommand(retry.name.slice("repo-spaces.".length), cx);
  assert.deepEqual(app.starts.at(-1), { step: "actions", repo: null, path: a, worktree: path, branch: "feat/s" });
  assert.equal(app.starts.length, 3);
  await run(approved(second));
  assert.equal(existsSync(path), false, "the loss step named it");
  assert.deepEqual(logged().map((r) => r.code), [1, 0]);
});

await withWt("a nested submodule's commit on no remote counts too, named under its parent", async ({ a, dir, git, worktree, removal, status, notes, run }) => {
  git(dir, ["config", "--global", "protocol.file.allow", "always"]);
  const bare = (name, file) => {
    git(dir, ["init", "-q", "--bare", "-b", "main", `${name}.git`]);
    git(dir, ["clone", "-q", `${name}.git`, name]);
    const clone = join(dir, name);
    writeFileSync(join(clone, file), "1\n");
    git(clone, ["add", file]);
    git(clone, ["commit", "-qm", file]);
    return clone;
  };
  const deep = bare("deep", "d");
  git(deep, ["push", "-q", "origin", "main"]);
  const lib = bare("lib", "l");
  git(lib, ["submodule", "add", "-q", "--name", "deep lib.v2", "../deep.git", "my deep"]);
  git(lib, ["commit", "-qm", "deep"]);
  git(lib, ["push", "-q", "origin", "main"]);
  git(a, ["submodule", "add", "-q", "../lib.git", "lib"]);
  git(a, ["commit", "-qm", "lib"]);
  const path = worktree("feat/n");
  git(path, ["submodule", "update", "-q", "--init", "--recursive"]);
  // Only the nested submodule holds a commit that no remote has; its parents pin it.
  writeFileSync(join(path, "lib/my deep/d"), "local\n");
  git(join(path, "lib/my deep"), ["commit", "-qam", "local"]);
  git(join(path, "lib"), ["commit", "-qam", "bump deep"]);
  git(path, ["commit", "-qam", "bump lib"]);
  assert.equal(status(path), "", "the worktree looks clean");
  const { actionFacts } = await import("../herdr-app/mods/repo-start/git.js");
  const head = (folder) => git(join(path, folder), ["rev-parse", "HEAD"]).trim();
  assert.deepEqual((await actionFacts(a, { path })).submodules, [
    { name: "lib", ids: [head("lib")] },
    { name: "lib/deep lib.v2", ids: [head("lib/my deep")] },
  ]);
  const gitDir = git(path, ["rev-parse", "--absolute-git-dir"]).trim();
  const libDir = join(gitDir, "modules/lib");
  const { exec } = globalThis.herdrStandIn;
  const reads = [];
  await withStandIn("exec", (cmd, args, opts) => {
    if (args.includes("--git-dir")) {
      assert.deepEqual([cmd, ...args.slice(0, 4)], ["env", "LC_ALL=C", "GIT_TERMINAL_PROMPT=0", "git", "--git-dir"]);
      assert.equal(opts.timeout, 10_000);
      reads.push([args[5], opts.cwd]);
    }
    return exec(cmd, args, opts);
  }, () => run(removal("feat/n", path)));
  assert.deepEqual(reads, [
    ["config", gitDir], ["rev-parse", gitDir], ["ls-tree", gitDir],
    ["config", libDir], ["rev-parse", libDir], ["ls-tree", libDir],
    ["rev-list", gitDir], ["rev-list", gitDir],
  ]);
  assert.equal(existsSync(path), true, "nothing ran");
  assert.deepEqual(app.notes.map((n) => [n.title, n.body]), [["feat-n changed. Check it again.", "Submodules lib and lib/deep lib.v2 have commits on no remote."]]);
  assert.deepEqual(notes().length, 1);
});

// A project hook in the primary checkout `a` that runs on each remove.
function removeHook(a, git) {
  mkdirSync(join(a, ".config"));
  writeFileSync(join(a, ".config/wt.toml"), '[pre-remove]\ncleanup = "true"\n');
  git(a, ["add", ".config"]);
  git(a, ["commit", "-qm", "hook"]);
}

await withWt("a locked worktree or a hook that needs approval refuses before any space closes, the hook's toast opens its approval", async ({ a, git, worktree, removal, logged, notes, run }) => {
  const path = worktree("feat/h");
  const idle = space("Idle", [[{ cwd: path }]]);
  git(a, ["worktree", "lock", "--reason", "on a disk", path]);
  await withSpaces([idle], [], () => run(removal("feat/h", path)));
  assert.deepEqual(app.notes.map((n) => [n.title, n.body]), [["Can't remove feat-h: it is locked", "on a disk"]]);
  git(a, ["worktree", "unlock", path]);
  removeHook(a, git);
  await withSpaces([idle], [], () => run(removal("feat/h", path)));
  assert.equal(existsSync(path), true);
  assert.deepEqual(app.runs, [], "no space closes");
  assert.deepEqual(logged(), [], "wt never ran");
  const note = app.notes.at(-1);
  assert.deepEqual([note.title, note.level], ["Can't remove feat-h: a project hook needs approval", "warning"]);
  assert.deepEqual(note.action, { name: "space.new", args: { folder: a, machine: "", argv: ["wt", "-C", a, "config", "approvals", "add"] } });
  await run({ at: Date.now(), primary: a, action: "cleanup", branches: [{ branch: "feat/h", path, seen: { head: removal("feat/h", path).seen.head, status: "" } }] });
  assert.deepEqual(notes().at(-1), ["Removed nothing, kept 1", "warning"]);
  assert.equal(app.notes.at(-1).body, "Kept feat/h: a project hook needs approval");
  assert.deepEqual(logged(), []);
});

await withWt("a late hook approval always reopens the worktree for a fresh loss check", async ({ a, dir, git, write, commit, engine, cx, worktree, removal, logged, run }) => {
  // The hooks changed after the engine's check: it finds none, wt then asks.
  writeFileSync(join(dir, "bin/wt"), `#!/bin/sh\ncase " $* " in *" hook show "*) echo '[]'; exit 0 ;; esac\nexec '${realWt}' "$@"\n`, { mode: 0o755 });
  removeHook(a, git);
  const path = worktree("feat/h");
  await run(removal("feat/h", path));
  assert.equal(existsSync(path), true);
  let note = app.notes.at(-1);
  assert.deepEqual([note.title, note.level], ["Remove failed in feat-h", "error"]);
  assert.match(note.action.name, /^repo-spaces\.worktree-actions-/, "even a clean worktree can gain unpushed submodule commits before retry");
  assert.equal(note.action.args, undefined);
  write(path, "dirty");
  await run(removal("feat/h", path, { accept: { changes: true, unmerged: false } }));
  assert.equal(existsSync(path), true);
  note = app.notes.at(-1);
  assert.deepEqual([note.title, note.body, note.action.args], ["Remove failed in feat-h", "A project hook needs approval. Click to confirm the removal again.", undefined]);
  assert.match(note.action.name, /^repo-spaces\.worktree-actions-/);
  engine.worktreeCommand(note.action.name.slice("repo-spaces.".length), cx);
  assert.deepEqual(app.starts, [{ step: "actions", repo: null, path: a, worktree: path, branch: "feat/h" }], "the popup opens at that worktree's actions, to confirm again on fresh facts");
  commit(path, "unmerged");
  await run(removal("feat/h", path, { deleteBranch: true, accept: { changes: false, unmerged: true } }));
  assert.equal(existsSync(path), true);
  note = app.notes.at(-1);
  assert.match(note.action.name, /^repo-spaces\.worktree-actions-/, "an accepted -D reopens too");
  assert.equal(logged().filter((l) => l.argv.includes("-f") || l.argv.includes("-D")).length, 2, "wt got them, the toast never does");
});

await withWt("a remote delete during the first scan updates the known worktree paths", async ({ a, dir, git, engine, worktree, head, removal, run }) => {
  const path = worktree("feat/merged");
  git(path, ["push", "-qu", "origin", "feat/merged"]);
  git(a, ["branch", "--set-upstream-to=origin/feat/merged", "main"]);
  writeFileSync(join(dir, "prs.json"), "[]");
  const req = removal("feat/merged", path, { action: "delete-remote", seen: { remoteHead: head("feat/merged"), repo: "demo/atlas" } });
  await duringFirstScan(engine, [a, path], () => withGithubRemote(dir, () => run(req)));
  assert.equal(app.notes.at(-1).level, "success");
  assert.deepEqual([a, path].map((p) => engine.git.get(p).gone), [true, true]);
});

await withWt("a remote delete refuses unknown, mismatched, multiple and changed push destinations", async ({ a, dir, git, removal, logged, run }) => {
  const remote = join(dir, "remote.git"), other = join(dir, "other.git");
  git(a, ["push", "-q", "origin", "main:refs/heads/feat/x"]);
  git(dir, ["clone", "-q", "--bare", remote, other]);
  writeFileSync(join(dir, "prs.json"), "[]");
  const req = removal("main", null, { action: "delete-remote", branch: "feat/x", seen: { repo: "demo/atlas", remoteHead: git(a, ["rev-parse", "main"]).trim() } });
  await run(req);
  await withGithubRemote(dir, async () => {
    git(a, ["config", "remote.origin.pushurl", other]);
    await run(req);
    git(a, ["config", "remote.origin.pushurl", remote]);
    git(a, ["config", "--add", "remote.origin.pushurl", other]);
    await run(req);
    assert.ok(!existsSync(join(dir, "gh-args")), "no PR check until the repository is known");
    git(a, ["config", "--unset-all", "remote.origin.pushurl"]);
    git(a, ["config", "remote.origin.url", other]);
    await run(req);
    assert.deepEqual(logged(), [], "the same commit on another repository does not authorize a delete");
    git(a, ["config", "remote.origin.url", remote]);
    const { exec } = globalThis.herdrStandIn;
    await withStandIn("exec", async (cmd, args, opts) => {
      if (cmd === "gh") git(a, ["config", "remote.origin.pushurl", other]);
      return exec(cmd, args, opts);
    }, () => run(req));
  });
  assert.equal(app.notes.length, 5);
  assert.ok(app.notes.every((n) => n.level === "warning"));
  assert.deepEqual(logged(), [], "none of the requests may push");
  for (const path of [remote, other]) assert.match(git(path, ["branch", "--list", "feat/x"]), /feat\/x/);
});

await withWt("a full page of closed PRs cannot hide an older open PR during deletion", async ({ a, dir, git, removal, logged, run }) => {
  git(a, ["push", "-q", "origin", "main:refs/heads/feat/old"]);
  const remoteHead = git(a, ["rev-parse", "main"]).trim();
  const req = removal("main", null, { branch: "feat/old", action: "delete-remote", seen: { remoteHead, repo: "demo/atlas" } });
  const closed = Array.from({ length: 100 }, (_, i) => ({ number: i + 2, state: "CLOSED" }));
  const { exec } = globalThis.herdrStandIn;
  await withStandIn("exec", (cmd, args, opts) => cmd === "gh"
    ? Promise.resolve({ code: 0, stderr: "", stdout: JSON.stringify(args.includes("open") ? [{ number: 1, state: "OPEN" }] : closed) })
    : exec(cmd, args, opts), () => withGithubRemote(dir, () => run(req)));
  assert.deepEqual(logged(), [], "the branch with an open PR must stay");
  assert.match(app.notes.at(-1).title, /PR #1 is open/);
});

await withWt("a merged remote branch goes with a lease on the commit seen, and stays after the remote moved, while a PR is open or when its closed PR ended at an older commit", async ({ a, b, dir, git, commit, engine, removal, logged, notes, run: request }) => {
  const run = (req) => withGithubRemote(dir, () => request(req));
  const remote = join(dir, "remote.git");
  const push = (branch) => git(a, ["push", "-q", "origin", `main:refs/heads/${branch}`]);
  const tip = (branch) => git(a, ["rev-parse", `refs/remotes/origin/${branch}`]).trim();
  const deletion = (branch) => removal("main", null, { action: "delete-remote", branch, seen: { remoteHead: tip(branch), repo: "demo/atlas" } });
  const onRemote = (branch) => git(remote, ["branch", "--list", branch]).trim();
  writeFileSync(join(dir, "prs.json"), "[]");
  push("feat/x");
  await run(deletion("feat/x"));
  assert.equal(onRemote("feat/x"), "");
  assert.match(logged()[0].argv.join(" "), new RegExp(`push --force-with-lease=refs/heads/feat/x:${git(a, ["rev-parse", "main"]).trim()} -- origin :refs/heads/feat/x$`));
  assert.match(readFileSync(join(dir, "gh-args"), "utf8"), /pr list --head feat\/x --state all .*--repo github\.com\/demo\/atlas/);
  push("feat/m");
  const stale = deletion("feat/m");
  git(b, ["fetch", "-q"]);
  git(b, ["switch", "-q", "feat/m"]);
  commit(b, "theirs");
  git(b, ["push", "-q"]);
  await run(stale);
  assert.equal(onRemote("feat/m"), "feat/m", "the lease keeps a remote branch that moved");
  push("feat/p");
  writeFileSync(join(dir, "prs.json"), '[{"number":7,"state":"OPEN"},{"number":5,"state":"CLOSED"}]');
  await run(deletion("feat/p"));
  rmSync(join(dir, "prs.json"));
  await run(deletion("feat/p"));
  assert.equal(onRemote("feat/p"), "feat/p");
  git(a, ["switch", "-q", "-c", "feat/u"]);
  commit(a, "unmerged");
  git(a, ["push", "-q", "-u", "origin", "feat/u"]);
  git(a, ["switch", "-q", "main"]);
  writeFileSync(join(dir, "prs.json"), "[]");
  await run(deletion("feat/u"));
  assert.equal(onRemote("feat/u"), "feat/u");
  // A reused branch name: an old PR from feat/u was closed at main's commit.
  writeFileSync(join(dir, "prs.json"), `[{"number":8,"state":"MERGED","isCrossRepository":false,"headRefOid":"${git(a, ["rev-parse", "main"]).trim()}"}]`);
  await run(deletion("feat/u"));
  assert.equal(onRemote("feat/u"), "feat/u", "a PR that ended at an older commit is not this branch's");
  writeFileSync(join(dir, "prs.json"), `[{"number":9,"state":"CLOSED","isCrossRepository":false,"headRefOid":"${tip("feat/u")}"}]`);
  await run(deletion("feat/u"));
  assert.equal(onRemote("feat/u"), "");
  assert.deepEqual(notes(), [
    ["Deleted origin/feat/x", "success"],
    ["Delete failed in origin/feat/m", "error"],
    ["Can't delete origin/feat/p: PR #7 is open", "warning"],
    ["Can't delete origin/feat/p: couldn't check its pull requests", "warning"],
    ["Can't delete origin/feat/u: it is not merged and has no closed PR at its commit", "warning"],
    ["Can't delete origin/feat/u: it is not merged and has no closed PR at its commit", "warning"],
    ["Deleted origin/feat/u", "success"],
  ]);
  assert.equal(logged().length, 3, "one line per push, none for a refusal");
  assert.equal(engine.net.size, 0);
});

await withWt("only the named copy takes a worktree request, once, and not after its window", async ({ git, a, engine, cx, worktree, removal, notes }) => {
  const path = worktree("feat/x");
  const other = new GitEngine(() => ({ items: [], shown: null }), () => {}, () => {}, () => {});
  const key = `repo-spaces.worktree-${engine.copyId}`;
  app.requests[key] = removal("feat/x", path);
  other.worktreeCommand(`worktree-${engine.copyId}`, cx);
  await cx.settle();
  assert.equal(existsSync(path), true, "another copy leaves it alone");
  app.requests[key] = removal("feat/x", path, { at: Date.now() - 61_000 });
  engine.worktreeCommand(`worktree-${engine.copyId}`, cx);
  await cx.settle();
  assert.equal(existsSync(path), true, "an expired request runs nothing");
  assert.equal(app.requests[key], null, "an expired request is consumed");
  app.requests[key] = removal("feat/x", path, { at: Date.now() + 61_000 });
  engine.worktreeCommand(`worktree-${engine.copyId}`, cx);
  await cx.settle();
  assert.equal(existsSync(path), true, "a future timestamp cannot authorize removal or block a later request");
  app.requests[key] = removal("feat/x", path);
  const second = `repo-spaces.worktree-${other.copyId}`;
  app.requests[second] = removal("feat/y", worktree("feat/y"));
  engine.worktreeCommand(`worktree-${engine.copyId}`, cx);
  await cx.settle();
  assert.equal(existsSync(app.requests[second].path), true, "a second popup cannot replace the first request");
  assert.equal(app.requests[key], null);
  git(a, ["worktree", "add", "-q", path, "feat/x"]);
  engine.worktreeCommand(`worktree-${engine.copyId}`, cx);
  await cx.settle();
  assert.equal(existsSync(path), true, "the same request runs once");
  const expired = ["Confirmation expired. Nothing ran.", "warning"];
  assert.deepEqual(notes(), [expired, expired, ["Removed feat-x · branch kept", "success"]]);
});

await withWt("a cleanup removes each merged worktree and branch under one lock, with a remove's refusals, and keeps one with a session", async ({ a, git, commit, engine, worktree, head, status, logged, run, view }) => {
  const done = worktree("feat/done");
  const busy = worktree("feat/busy");
  const open = worktree("feat/open");
  const moved = worktree("feat/moved");
  git(a, ["branch", "topic"]);
  const item = (branch, path) => ({ branch, path, seen: { head: head(branch), status: path ? status(path) : null } });
  const req = {
    at: Date.now(), primary: a, action: "cleanup",
    branches: [item("feat/done", done), item("feat/busy", busy), item("feat/open", open), item("feat/moved", moved), item("topic", null), item("main", a)],
  };
  commit(moved, "moved");
  view.items = [working(busy)];
  const idle = space("Idle", [[{ cwd: open }]]);
  await withStandIn("spaces", () => [idle.s], () => withStandIn("panes", () => idle.ps, () => run(req)));
  assert.deepEqual([done, busy, open, moved].map(existsSync), [false, true, true, true]);
  assert.deepEqual(git(a, ["branch", "--list", "feat/done", "topic"]), "", "both merged branches go");
  assert.deepEqual(app.runs, [], "it closes no space");
  assert.deepEqual(app.notes.map((n) => [n.title, n.body, n.level, n.icon]), [[
    "Removed 1 worktree and 1 branch, kept 4",
    "Removed feat/done and topic\nKept feat/busy: an agent works there\nKept feat/open: a session is open there\nKept feat/moved: it changed since the list showed\nKept main: it is the primary checkout",
    "warning", warningIcon,
  ]]);
  assert.deepEqual(logged().map((l) => [l.argv.includes("--delete-branch"), l.argv.includes("-f") || l.argv.includes("-D") || l.argv.includes("--yes")]), [[true, false], [true, false]], "one wt line per removal");
  assert.equal(engine.net.size, 0);
});

await withWt("a cleanup runs nothing while the repo's lock is held or when the request is malformed", async ({ a, engine, worktree, head, status, logged, notes, run }) => {
  const path = worktree("feat/x");
  const req = { at: Date.now(), primary: a, action: "cleanup", branches: [{ branch: "feat/x", path, seen: { head: head("feat/x"), status: status(path) } }] };
  engine.net.set(engine.git.get(a).common, { op: "fetch", path: a });
  await run(req);
  engine.net.delete(engine.git.get(a).common);
  await run({ ...req, branches: [] });
  assert.equal(existsSync(path), true);
  assert.deepEqual(logged(), []);
  assert.deepEqual(notes(), [["Can't clean up merged: another git operation runs in this repo", "warning"], ["Can't clean up merged: no branches", "warning"]]);
});

await testAsync("Clean up merged… opens the popup at the cleanup of the shown checkout's repo, or of a repo row, and warns outside git", () => engineRepos(async ({ a, dir, git, engine, cx }) => {
  const linked = join(dir, "feat-x");
  git(a, ["worktree", "add", "-q", "-b", "feat/x", linked]);
  mkdirSync(join(linked, "web"));
  await engine.openCleanup(join(linked, "web"));
  await engine.openCleanup(dir);
  engine.worktreeCommand("worktree-cleanup", cx);
  await cx.settle();
  assert.deepEqual(app.starts, [{ step: "cleanup", repo: null, path: a }]);
  assert.deepEqual(app.notes.map((n) => [n.title, n.level]), [
    [`Can't clean up merged in ${dir.split("/").pop()}: this folder is not in a git repo`, "warning"],
    ["No checkout shown", "info"],
  ]);
  const panel = panelOf();
  const starts = [];
  panel.openStart = (props) => starts.push(props);
  panel.chooseRepo("cleanup", { key: "demo/atlas", path: main }, {}, false, cx);
  assert.deepEqual(starts, [{ step: "cleanup", repo: "demo/atlas", path: main }]);
}));

await testAsync("Remove worktree… opens the popup at a linked worktree's actions and warns on the primary or a folder outside git", () => engineRepos(async ({ a, dir, git, engine, cx }) => {
  const linked = join(dir, "feat-x");
  git(a, ["worktree", "add", "-q", "-b", "feat/x", linked]);
  mkdirSync(join(linked, "web"));
  await engine.openActions(join(linked, "web"));
  await engine.openActions(a);
  await engine.openActions(dir);
  await cx.settle();
  assert.deepEqual(app.starts, [{ step: "actions", repo: null, path: a, worktree: linked }]);
  assert.deepEqual(app.notes.map((n) => [n.title, n.level]), [
    ["Can't remove a: it is the primary checkout", "warning"],
    [`Can't remove ${dir.split("/").pop()}: this folder is not in a git repo`, "warning"],
  ]);
}));

test("Open git settings… opens the Git dialog at 560 × 600", () => {
  app.overlays = [];
  new GitEngine(() => ({ items: [], shown: null }), () => {}, () => {}, (spec) => app.overlays.push(spec)).openGitFor("settings", "/nowhere");
  assert.deepEqual(app.overlays.map(({ mod, width, height }) => [mod, width, height]), [["repo-git", 560, 600]]);
});


await testAsync("a session that starts during the git read gets a confirmation", () => engineRepos(async ({ a, engine, cx, view, logged }) => {
  const request = engine.request("pull", a, cx);
  view.items = [working(a)];
  await request;
  await cx.settle();
  assert.deepEqual(logged(), []);
  assert.equal(app.overlays[0]?.mod, "repo-confirm");
}));

await testAsync("a session in another folder of the checkout also needs confirmation", () => engineRepos(async ({ a, b, engine, cx, view, logged }) => {
  const sub = join(a, "sub");
  mkdirSync(sub);
  refreshSidebar(engine, [a, sub], cx);
  await cx.settle();
  view.items = [working(sub), working(b)];
  await engine.request("pull", a, cx);
  await cx.settle();
  assert.deepEqual(logged(), []);
  assert.equal(app.overlays[0]?.mod, "repo-confirm");
  refreshSidebar(engine, [], cx); // The rail hides Git controls, but the palette still works.
  await engine.request("pull", a, cx);
  await cx.settle();
  assert.deepEqual(logged(), []);
  assert.match(app.overlays[1]?.props.title, /1 agent works there/);
  writeFileSync(join(sub, ".git"), "broken");
  await engine.request("pull", a, cx);
  await cx.settle();
  assert.deepEqual(logged(), []);
  assert.match(app.notes[0].body, /Could not check the agents/);
}));

await testAsync("an old confirmation cannot run a newer operation in a different checkout", () => engineRepos(async ({ a, b, engine, cx, view, logged }) => {
  view.items = [working(a), working(b)];
  await engine.request("pull", a, cx);
  await engine.request("pull", b, cx);
  engine.gitCommand(answer(app.overlays[0]), cx);
  await cx.settle();
  assert.deepEqual(logged(), []);
  engine.gitCommand(answer(app.overlays[1]), cx);
  await cx.settle();
  assert.deepEqual(logged(), ["pull"]);
}));

console.log(`herdr-app repo-spaces: ${cases} cases passed${skipped ? `, ${skipped} skipped` : ""}`);

if (process.argv.includes("--benchmark")) await benchmarkSidebar();

// Keep timings separate from pass/fail checks. These measure the real sidebar
// code with the test host, without touching a user's history, Git or terminals.
async function benchmarkSidebar() {
  const host = globalThis.herdrStandIn;
  host.readTextFile = async () => null;
  const tasks = [];
  let searches = 0, listings = 0;
  host.home = () => home;
  host.layout = () => ({ children: [{ id: "sidebar", size: { px: 300 } }] });
  host.exec = async (cmd, args) => {
    if (cmd === "zsh") listings++;
    if (!cmd.endsWith("/workbench-search")) return { code: 0, stdout: "" };
    const { op } = JSON.parse(args[0]);
    if (op === "query") searches++;
    const data = op === "query" ? { rows: [], counts: { all: 0, running: 0, blocked: 0, completed: 0 } } : {};
    return { code: 0, stdout: JSON.stringify(data) };
  };
  const events = {
    notify() {},
    focus_handle: () => ({ is_focused: () => false, focus() {}, release() {} }),
    spawn(fn) { tasks.push(fn(cx)); },
    sleep: () => new Promise((resolve) => setImmediate(resolve)),
  };
  const { cx, tick: advance } = frameContext(events);
  async function settle() {
    while (tasks.length) await Promise.all(tasks.splice(0));
  }
  for (const n of [17, 50, 200]) {
    const list = Array.from({ length: n }, (_, i) => agent(`Task ${i}`, main, { active: !i, status: "working" }));
    host.spaces = () => list.map((x) => x.s);
    host.panes = () => list.flatMap((x) => x.ps);
    const panel = drawPanel();
    panel.scroll.viewport_size = () => ({ height: 720 });
    const samples = [];
    for (let i = 0; i < 120; i++) {
      const start = performance.now();
      panel.render(cx);
      if (i >= 20) samples.push(performance.now() - start);
      advance();
    }
    samples.sort((a, b) => a - b);
    const order = list.map((x) => x.s.id);
    const commands = moves(order, [...order.slice(1), order[0]]).length;
    console.log(`${n} spaces: render p50 ${samples[49].toFixed(2)} ms, p95 ${samples[94].toFixed(2)} ms, first-to-last moves ${commands}`);
    await settle();
  }

  const history = new SessionHistory("bench");
  history.tracked = new Map();
  listings = 0;
  for (let i = 0; i < 10; i++) {
    history.confirmClosed({ tool: "codex", id: String(i), cwd: main, path: main, folder: main, activeAt: Date.now() }, cx);
  }
  await settle();
  console.log(`10 simultaneous closes without matches: ${listings} history listings`);
  const search = panelOf().results;
  search.open(cx);
  await settle();
  searches = 0;
  for (let i = 1; i <= 20; i++) {
    search.update(cx, "a".repeat(i));
    await Promise.resolve();
  }
  advance();
  await settle();
  search.close();
  console.log(`Queries for 20 search edits: ${searches}`);

  // Sample the periodic callbacks of an idle, visible 200-space sidebar.
  // Start with a settled layout and keep all user data and I/O mocked.
  const panel = new RepoSpaces();
  const intervals = [];
  panel.init({}, { ...cx, spawn() {}, timer: { every: (ms, run) => intervals.push({ ms, run }) } });
  panel.startData.refreshPins = () => {};
  for (let i = 0; i < 2; i++) {
    panel.render(cx);
    advance();
    await settle();
  }
  const start = process.cpuUsage();
  for (const { ms, run } of intervals) {
    for (let t = ms; t <= 60_000; t += ms) run(cx);
  }
  await settle();
  const { user, system } = process.cpuUsage(start);
  console.log(`Idle callbacks per simulated minute: ${((user + system) / 1000).toFixed(2)} ms CPU`);
  console.log(`Peak process RSS: ${(process.resourceUsage().maxRSS / 1024).toFixed(1)} MiB`);
}

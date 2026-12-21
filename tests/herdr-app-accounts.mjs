#!/usr/bin/env node
// Weekdays and clock times of resets are local: pin the zone before any Date.
process.env.TZ = "UTC";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { registerHooks } from "node:module";
import {
  mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, readlinkSync, existsSync, copyFileSync, rmSync, symlinkSync, lstatSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  accounts, installedTools, sections, cursorRows, firstCursor, percentText, resetText, ageText, detailLine, shareNote, emptyNote,
  missingTip, rowLabel, keyOf, due, nextDueIn, ageState, failTip, refreshTip, actionOf, actionLabel, statusArgv, loginStatus, loginSpace,
  connecting, newAccount, nameError, listedRow, existsNote,
} from "../herdr-app/mods/accounts/model.js";

const HOME = "/Users/me";
// 2026-12-18 12:00:00 UTC, a Friday, in seconds.
const NOW = Date.parse("2026-12-18T12:00:00Z") / 1000;
const at = (iso) => String(Date.parse(iso) / 1000);
let cases = 0;
function test(name, fn) {
  fn();
  cases++;
  if (process.env.VERBOSE) console.log(`ok ${name}`);
}

// The 14 fields of `workbench --list accounts`: tool, id, pool, home, state, account,
// plan, 5h %, 5h reset, week %, week reset, saved, tried, shares.
const row = (...fields) => fields.join("\t");
const TSV = [
  row("claude", "default", "", `${HOME}/.claude`, "ok", "me@example.com", "Max", "34", at("2026-12-18T14:10:00Z"), "92", at("2026-12-22T09:00:00Z"), String(NOW - 180), String(NOW - 180), ""),
  row("claude", "team1", "", `${HOME}/.claude-team1`, "ok", "me@example.com", "", "0", at("2026-12-18T11:00:00Z"), "15", at("2026-12-19T08:30:00Z"), String(NOW - 7200), "", "default"),
  row("claude", "team2", "", `${HOME}/.claude-team2`, "out", "", "", "", "", "", "", "", "", ""),
  row("claude", "broken", "", `${HOME}/.claude-broken`, "unreadable", "", "", "", "", "", "", "", "", ""),
  row("codex", "codex", "", `${HOME}/.codex`, "ok", "work@example.com", "pro", "", at("2026-12-18T10:00:00Z"), "61", at("2026-12-24T12:00:00Z"), String(NOW - 4 * 86400), "", ""),
  row("codex", "codex-reserve", "", `${HOME}/.codex-reserve`, "", "", "", "", "", "", "", "", "", ""),
  row("agy", "agy", "Gemini", "", "ok", "gmail@example.com", "", "15", at("2026-12-18T13:00:00Z"), "17", at("2026-12-23T00:00:00Z"), String(NOW - 30), String(NOW - 30), ""),
  row("agy", "agy", "Claude/GPT", "", "ok", "gmail@example.com", "", "0", "", "0", "", String(NOW - 30), String(NOW - 30), ""),
  row("grok", "grok", "", "", "ok", "x@example.com", "SuperGrok", "", "", "2", at("2026-12-21T12:00:00Z"), String(NOW - 600), String(NOW - 600), ""),
  "",
].join("\n");

const list = accounts(TSV);
const byId = (id) => list.find((a) => a.id === id);

test("each row becomes an account, and agy's pools join its one account", () => {
  assert.deepEqual(list.map((a) => `${a.tool}:${a.id}`), [
    "claude:default", "claude:team1", "claude:team2", "claude:broken", "codex:codex", "codex:codex-reserve", "agy:agy", "grok:grok",
  ]);
  assert.deepEqual(byId("default"), {
    tool: "claude", id: "default", home: `${HOME}/.claude`, state: "ok", account: "me@example.com", plan: "Max",
    fiveHour: { used: 34, resets: NOW + 7800 }, week: { used: 92, resets: Number(at("2026-12-22T09:00:00Z")) },
    saved: NOW - 180, tried: NOW - 180, shares: "", pools: [],
  });
  const agy = byId("agy");
  assert.equal(agy.account, "gmail@example.com");
  assert.deepEqual(agy.fiveHour, { used: null, resets: null });
  assert.deepEqual(agy.pools.map((p) => [p.label, p.fiveHour.used, p.week.used]), [["Gemini", 15, 17], ["Claude/GPT", 0, 0]]);
});

test("an account that is not logged in shows no usage", () => {
  const out = accounts(row("codex", "codex", "", `${HOME}/.codex`, "out", "", "", "40", at("2026-12-18T13:00:00Z"), "50", "", String(NOW), "", ""))[0];
  assert.deepEqual([out.fiveHour, out.week], [{ used: null, resets: null }, { used: null, resets: null }]);
  assert.equal(detailLine(byId("team2"), HOME), "Not logged in");
});

test("a section shows for each installed tool, in the spec's order, also with no account", () => {
  const agents = [
    { key: "grok", installed: true }, { key: "claude", installed: true }, { key: "codex", installed: false },
    { key: "antigravity", run: ["agy"], installed: true },
  ];
  const installed = installedTools(agents);
  assert.deepEqual([...installed].sort(), ["agy", "claude", "grok"]);
  assert.deepEqual(sections(null, installed).map((s) => [s.name, s.accounts]),
    [["Claude Code", null], ["Antigravity", null], ["Grok", null]]);
  const loaded = sections(list.filter((a) => a.tool !== "agy"), installed);
  assert.deepEqual(loaded.map((s) => [s.tool, s.accounts.length]), [["claude", 4], ["codex", 2], ["agy", 0], ["grok", 1]]);
  assert.deepEqual(sections(null, null), []);
});

test("an empty section, or one with no logged-in account, says so", () => {
  const [claude, , agy] = sections(list.filter((a) => a.tool !== "agy"), new Set(["claude", "codex", "agy"]));
  assert.equal(emptyNote(claude), null);
  assert.equal(emptyNote(agy), "No Antigravity account is logged in");
  assert.equal(emptyNote({ ...claude, accounts: [byId("team2"), byId("broken")] }), "No Claude Code home is logged in");
  assert.equal(emptyNote({ ...claude, accounts: null }), null);
});

test("the cursor starts on the first account that needs action, else the first", () => {
  const shown = sections(list, new Set());
  assert.equal(firstCursor(cursorRows(shown)), 2);
  assert.equal(firstCursor([byId("default"), byId("codex")]), 0);
  assert.equal(firstCursor([]), 0);
});

test("the Claude Code and Codex sections end with a connect row that the cursor reaches", () => {
  const rows = cursorRows(sections(list, new Set(["agy", "grok"])));
  assert.deepEqual(rows.map(keyOf), [
    "claude-default", "claude-team1", "claude-team2", "claude-broken", "claude/connect",
    "codex-codex", "codex-codex-reserve", "codex/connect", "agy-agy", "grok-grok",
  ]);
  // An empty section still connects, once its accounts are read.
  assert.deepEqual(cursorRows(sections([], new Set(["claude", "grok"]))), [{ tool: "claude", connect: true }]);
  assert.deepEqual(cursorRows(sections(null, new Set(["claude"]))), []);
  // The cursor starts on an account, not on a connect row before it.
  assert.equal(firstCursor([{ tool: "claude", connect: true }, byId("codex")]), 1);
  assert.equal(firstCursor([{ tool: "claude", connect: true }, { tool: "codex", connect: true }]), 0);
});

test("a failed refresh says what it couldn't refresh and why, in its tooltip and its spoken label", () => {
  assert.equal(failTip({ saved: null }, NOW, "workbench timed out"), "Couldn't refresh usage: workbench timed out. No usage saved yet.");
  assert.match(rowLabel(byId("default"), "Claude Code", NOW, HOME, { refresh: "failed" }), / Couldn't refresh usage\./);
});

test("a new home's name follows workbench: its characters, and no name that workbench takes for another tool or option", () => {
  const chars = "Use up to 32 lowercase letters, digits, - or _. Start with a letter or digit.";
  for (const tool of ["claude", "codex"]) {
    for (const name of ["Team 3", "team 3", "Team3", "-x", "_x", "a.b", "a/b", "x".repeat(33), ""]) assert.equal(nameError(tool, name), chars, name);
    for (const name of ["team3", "3", "a_b-c", "x".repeat(32)]) assert.equal(nameError(tool, name), null, name);
  }
  assert.equal(nameError("claude", "default"), "default is your ~/.claude home.");
  for (const name of ["codex", "codex-reserve", "codex-work"]) {
    assert.equal(nameError("claude", name), "A Claude home with this name would hide the Codex row in workbench.", name);
  }
  assert.equal(nameError("claude", "agy"), "A Claude home with this name would hide the Antigravity row in workbench.");
  for (const name of ["here", "list", "start", "session", "config"]) {
    assert.equal(nameError("claude", name), `workbench uses --${name} as an option; pick another name.`);
  }
  // workbench reads --<name> as the profile ~/.claude-<name> when that folder exists, so `workbench --resume` would start ~/.claude-resume.
  for (const name of ["resume", "continue", "help", "debug", "verbose", "model", "print", "version", "no-chrome", "add-dir"]) {
    assert.equal(nameError("claude", name), `Claude Code uses --${name} as an option; pick another name.`, name);
  }
  assert.equal(nameError("claude", "codexy"), null);
  assert.equal(nameError("claude", "grok"), null);
  // A Codex home is ~/.codex-<name>, which no Claude profile or workbench option is.
  for (const name of ["default", "codex", "agy", "here", "reserve"]) assert.equal(nameError("codex", name), null, name);
});

test("a connected name gives the home and id that workbench lists, and opens its login space in the user's home", () => {
  const wrapper = "/app/mods/accounts/login.sh";
  const claude = newAccount("claude", "team3", HOME);
  assert.deepEqual([claude.id, claude.home], ["team3", `${HOME}/.claude-team3`]);
  assert.deepEqual(loginSpace(claude, wrapper, HOME), {
    name: "Log in · team3", folder: HOME, machine: "", argv: ["bash", wrapper, "--connect", "claude", "team3", `${HOME}/.claude-team3`],
  });
  const codex = newAccount("codex", "work", HOME);
  assert.deepEqual(loginSpace(codex, wrapper, HOME), {
    name: "Log in · codex-work", folder: HOME, machine: "", argv: ["bash", wrapper, "--connect", "codex", "codex-work", `${HOME}/.codex-work`],
  });
  assert.equal(keyOf(codex), "codex-codex-work");
  // A row's own spelling of its home: macOS folder names ignore case.
  const spelled = accounts([
    row("claude", "Team4", "", `${HOME}/.claude-Team4`, "out", "", "", "", "", "", "", "", "", ""),
    row("codex", "codex-Work", "", `${HOME}/.codex-Work`, "out", "", "", "", "", "", "", "", "", ""),
  ].join("\n"));
  const rows = [...list, ...spelled];
  for (const [tool, name, id, home] of [
    ["claude", "team1", "team1", "~/.claude-team1"], ["codex", "reserve", "codex-reserve", "~/.codex-reserve"],
    ["claude", "team4", "Team4", "~/.claude-Team4"], ["codex", "work", "codex-Work", "~/.codex-Work"],
  ]) {
    const listed = listedRow(newAccount(tool, name, HOME), rows);
    assert.equal(listed?.id, id, name);
    assert.equal(existsNote(listed, HOME), `${home} already exists. Use Log in on its row.`);
  }
  // A home that workbench does not list has no row, so it connects, and login.sh decides.
  assert.equal(listedRow(newAccount("claude", "team9", HOME), rows), null);
  assert.equal(listedRow(newAccount("codex", "team1", HOME), rows), null);
});

test("usage cells: percent, then reset time, relative under a day, else weekday and time", () => {
  assert.equal(percentText(34), "34%");
  assert.equal(percentText(33.6), "34%");
  assert.equal(percentText(0), "0%");
  assert.equal(percentText(null), "–");
  assert.equal(resetText(NOW + 7800, NOW), "2h 10m");
  assert.equal(resetText(NOW + 7200, NOW), "2h");
  assert.equal(resetText(NOW + 45 * 60, NOW), "45m");
  assert.equal(resetText(NOW + 20, NOW), "1m");
  assert.equal(resetText(Number(at("2026-12-19T08:30:00Z")), NOW), "20h 30m");
  assert.equal(resetText(Number(at("2026-12-22T09:00:00Z")), NOW), "Tue 09:00");
  assert.equal(resetText(NOW - 60, NOW), "reset");
  assert.equal(resetText(null, NOW), "");
});

test("the age of the usage: now, minutes, hours, days, any age", () => {
  assert.equal(ageText(NOW - 30, NOW), "now");
  assert.equal(ageText(NOW + 30, NOW), "now");
  assert.equal(ageText(NOW - 240, NOW), "4m");
  assert.equal(ageText(NOW - 7200, NOW), "2h");
  assert.equal(ageText(NOW - 30 * 3600, NOW), "1d");
  assert.equal(ageText(NOW - 3 * 86400, NOW), "3d");
  assert.equal(ageText(null, NOW), "–");
});

test("the second line: account and plan, with the states that replace them", () => {
  assert.equal(detailLine(byId("default"), HOME), "me@example.com · Max");
  assert.equal(detailLine(byId("team1"), HOME), "me@example.com");
  assert.equal(detailLine(byId("codex-reserve"), HOME), "Login unknown");
  for (const login of ["expired", "connected", "ok"]) {
    const a = byId("codex-reserve");
    const expected = login === "expired" ? "Not logged in" : "Logged in";
    assert.equal(detailLine(a, HOME, login), expected);
    assert.ok(rowLabel(a, "Codex", NOW, HOME, { login }).includes(expected));
  }
  assert.equal(detailLine({ ...byId("codex-reserve"), state: "ok" }, HOME), "Logged in");
  assert.equal(detailLine(byId("broken"), HOME), "Can't read ~/.claude-broken/.claude.json");
  assert.equal(detailLine({ ...byId("broken"), id: "default", home: `${HOME}/.claude` }, HOME), "Can't read ~/.claude.json");
  assert.equal(detailLine(byId("grok"), HOME), "x@example.com · SuperGrok");
});

test("homes on the same account say they share limits", () => {
  assert.equal(shareNote(byId("team1")), "Same account as default: these homes share limits.");
  assert.equal(shareNote(byId("default")), null);
});

test("Grok's missing window explains itself; other missing values do not", () => {
  const grok = byId("grok");
  assert.equal(missingTip(grok, grok.fiveHour), "Grok reports no 5-hour or weekly limit");
  assert.equal(missingTip(grok, grok.week), null);
  assert.equal(missingTip(byId("codex"), byId("codex").fiveHour), null);
});

test("a row's screen reader label reads the whole row", () => {
  assert.equal(rowLabel(byId("default"), "Claude Code", NOW, HOME),
    "Claude Code, default, me@example.com, Max. 5-hour 34 percent, resets in 2 hours 10 minutes. "
    + "Week 92 percent, near the limit, resets Tuesday 9:00. Updated 3 minutes ago.");
  assert.equal(rowLabel(byId("team1"), "Claude Code", NOW, HOME),
    "Claude Code, team1, me@example.com. 5-hour 0 percent, reset. Week 15 percent, resets in 20 hours 30 minutes. "
    + "Updated 2 hours ago. Same account as default: these homes share limits.");
  assert.equal(rowLabel(byId("team2"), "Claude Code", NOW, HOME), "Claude Code, team2, Not logged in.");
  assert.equal(rowLabel(byId("broken"), "Claude Code", NOW, HOME), "Claude Code, broken, Can't read ~/.claude-broken/.claude.json.");
  assert.equal(rowLabel(byId("agy"), "Antigravity", NOW, HOME),
    "Antigravity, agy, gmail@example.com. Gemini 5-hour 15 percent, resets in 1 hour. Gemini week 17 percent, resets Wednesday 0:00. "
    + "Claude/GPT 5-hour 0 percent. Claude/GPT week 0 percent. Updated just now.");
  assert.equal(rowLabel(byId("grok"), "Grok", NOW, HOME),
    "Grok, grok, x@example.com, SuperGrok. 5-hour unknown. Week 2 percent, resets Monday 12:00. Updated 10 minutes ago.");
});

// An account of `tool` whose usage workbench saved `saved` seconds ago and last tried
// `tried` seconds ago, null for never.
function aged(tool, saved, tried, state = "ok") {
  const ago = (s) => (s == null ? null : NOW - s);
  return { ...byId(tool === "claude" ? "default" : tool), state, saved: ago(saved), tried: ago(tried) };
}

test("an account is due after 5 minutes since its last save and its last try, as workbench probes it", () => {
  assert.equal(due(aged("claude", 301, 301), NOW), true);
  assert.equal(due(aged("claude", 299, null), NOW), false);
  assert.equal(due(aged("claude", 3600, 120), NOW), false);
  assert.equal(due(aged("claude", null, null), NOW), true);
  assert.equal(due(aged("claude", null, null, "out"), NOW), false);
  assert.equal(due(aged("claude", null, null, "unreadable"), NOW), false);
  assert.equal(due(aged("codex", 600, 600), NOW), true);
  assert.equal(due(aged("codex", null, null, ""), NOW), true);
  assert.equal(due(aged("codex", 600, null, "out"), NOW), false);
  assert.equal(due(aged("grok", 600, 200), NOW), false);
  assert.equal(due(aged("agy", 600, null, "out"), NOW), true);
});

test("Refresh says when the next account is due, and nothing is forced before", () => {
  const fresh = [aged("claude", 240, 240), aged("codex", 240, 30), aged("claude", null, null, "out")];
  assert.equal(nextDueIn(fresh, NOW), 60);
  assert.equal(refreshTip(fresh, NOW), "All accounts updated in the last 5 minutes · next in 1 min");
  assert.equal(refreshTip([aged("claude", 130, null)], NOW), "All accounts updated in the last 5 minutes · next in 3 min");
  assert.equal(nextDueIn([...fresh, aged("grok", 900, 900)], NOW), 0);
  assert.equal(refreshTip([aged("grok", 900, 900)], NOW), "Refresh the accounts not updated in the last 5 minutes (Ctrl-R)");
  assert.equal(nextDueIn([aged("claude", null, null, "out")], NOW), null);
  assert.equal(refreshTip([], NOW), "No account to refresh");
});

test("the age cell marks usage past 15 minutes and a try that saved nothing", () => {
  assert.equal(ageState(aged("codex", 60, 60), NOW), "fresh");
  assert.equal(ageState(aged("codex", 20 * 60, 20 * 60), NOW), "stale");
  assert.equal(ageState(aged("codex", 30 * 3600, 30 * 3600), NOW), "stale");
  assert.equal(ageState(aged("codex", 7200, 600), NOW), "failed");
  assert.equal(ageState(aged("grok", null, 600), NOW), "failed");
  // A Claude probe touches its stamp before it runs: give it time to save.
  assert.equal(ageState(aged("claude", 7200, 10), NOW), "stale");
  assert.equal(ageState(aged("claude", 7200, 40), NOW), "failed");
  // Once the dialog's own refresh has ended, its try is done at once.
  assert.equal(ageState(aged("claude", 7200, 10), NOW, true), "failed");
  assert.equal(ageState(aged("claude", 5, 10), NOW, true), "fresh");
  assert.equal(ageState(aged("claude", null, null, "out"), NOW), "fresh");
});

test("a failed refresh keeps the data and says how old it is", () => {
  assert.equal(failTip(aged("codex", 7200, 600), NOW), "Couldn't refresh usage: the last try got no usage. Showing data from 2h ago.");
  assert.equal(failTip(aged("codex", 7200, 600), NOW, "workbench exited with 1"), "Couldn't refresh usage: workbench exited with 1. Showing data from 2h ago.");
  assert.equal(failTip(aged("grok", null, 600), NOW), "Couldn't refresh usage: the last try got no usage. No usage saved yet.");
});

test("the screen reader hears a refresh and a failed one", () => {
  const a = aged("codex", 7200, 600);
  assert.match(rowLabel(a, "Codex", NOW, HOME, { refresh: "refreshing" }), /Updated 2 hours ago\. Refreshing\.$/);
  assert.match(rowLabel(a, "Codex", NOW, HOME, { refresh: "failed" }), /Updated 2 hours ago\. Couldn't refresh usage\.$/);
  assert.equal(keyOf(a), "codex-codex");
});

test("rows offer Log in when logged out and Log in again only on a clear auth failure", () => {
  assert.equal(actionOf(byId("team2"), null), "login");
  assert.equal(actionOf(byId("default"), "expired"), "relogin");
  assert.equal(actionOf(byId("default"), "ok"), null);
  assert.equal(actionOf(byId("default"), null), null);
  assert.equal(actionOf(byId("broken"), null), null);
  assert.deepEqual(actionLabel("relogin", byId("team1"), "Claude Code"), ["Log in again", "Log in again to team1, Claude Code"]);
  assert.deepEqual(actionLabel("login", byId("team2"), "Claude Code"), ["Log in", "Log in to team2, Claude Code"]);
  assert.equal(firstCursor([byId("default"), byId("team1")], (a) => (a.id === "team1" ? "expired" : null)), 1);
  assert.match(rowLabel(byId("default"), "Claude Code", NOW, HOME, { login: "expired" }), / Login expired\.$/);
  assert.match(rowLabel(byId("default"), "Claude Code", NOW, HOME, { login: "connected" }), / Connected\.$/);
});

test("the dialog asks login.sh --status, and reads only its exit code", () => {
  const wrapper = "/app/mods/accounts/login.sh";
  assert.deepEqual(statusArgv(byId("default"), wrapper), ["bash", wrapper, "--status", "claude", "default", `${HOME}/.claude`]);
  assert.deepEqual(statusArgv(byId("grok"), wrapper), ["bash", wrapper, "--status", "grok", "grok", ""]);
  assert.equal(loginStatus(0), "ok");
  assert.equal(loginStatus(1), "expired");
  assert.equal(loginStatus(2), null);
  assert.equal(loginStatus(127), null);
});

test("Log in opens a space named for the account, in its home, running the wrapper", () => {
  const wrapper = "/app/mods/accounts/login.sh";
  assert.deepEqual(loginSpace(byId("team1"), wrapper, HOME), {
    name: "Log in · team1", folder: `${HOME}/.claude-team1`, machine: "", argv: ["bash", wrapper, "claude", "team1", `${HOME}/.claude-team1`],
  });
  assert.deepEqual(loginSpace(byId("grok"), wrapper, HOME), {
    name: "Log in · grok", folder: HOME, machine: "", argv: ["bash", wrapper, "grok", "grok", ""],
  });
});

test("Accounts, reopened after a login, finds the row it started from for 30 minutes", () => {
  const entry = JSON.stringify({ tool: "claude", id: "team1", at: NOW - 60 });
  assert.equal(connecting(entry, list, NOW), byId("team1"));
  assert.equal(connecting(JSON.stringify({ tool: "claude", id: "team1", at: NOW - 31 * 60 }), list, NOW), null);
  assert.equal(connecting(JSON.stringify({ tool: "codex", id: "team1", at: NOW }), list, NOW), null);
  assert.equal(connecting("{", list, NOW), null);
  assert.equal(connecting(null, list, NOW), null);
});

// Let the dialog receive the installed tools, workbench output and login replies in
// any order. Only the host calls are fakes.
const host = `
  export class View {}
  export const InputState = { new: () => ({ on() {} }) }, ScrollHandle = { new() {} };
  export const div = null, svg = null, image = null, v_flex = null, h_flex = null, Button = null, Input = null;
  export const run = null, props = null, closeOverlay = null, theme = null, home = () => ${JSON.stringify(HOME)};
  export const checking = () => false, appHome = () => "/app", settings = () => ({ zoom: 1 });
  export const knownAgents = () => globalThis.tools.promise, exec = (...args) => globalThis.execute(...args);
`;
registerHooks({
  resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name)
    ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx),
});
const { default: Accounts } = await import("../herdr-app/mods/accounts/main.js");
let pendingLogin = null;
Object.defineProperty(globalThis, "localStorage", { value: {
  getItem: () => pendingLogin, removeItem: () => { pendingLogin = null; },
} });

async function openDialog(tsv) {
  const tasks = [];
  const cx = {
    focus_handle: () => ({ focus() {} }), timer: { after() {}, every() {} },
    notify() { dialog.rows = dialog.cursorList(); }, stop_propagation() {}, spawn(fn) { tasks.push(fn(cx)); },
  };
  const tools = globalThis.tools = Promise.withResolvers();
  const refresh = Promise.withResolvers(), status = Promise.withResolvers(), checks = [];
  const lists = [];
  globalThis.execute = (command, args) => {
    if (command === "bash") {
      checks.push(args);
      return status.promise;
    }
    lists.push([command, ...args]);
    return args.includes("--refresh") ? refresh.promise : { code: 0, stdout: tsv };
  };
  const dialog = new Accounts();
  dialog.init({}, cx);
  await tasks[1];
  assert.deepEqual(lists, [
    [`${HOME}/.local/bin/workbench`, "--list", "accounts"],
    [`${HOME}/.local/bin/workbench`, "--list", "accounts", "--refresh"],
  ]);
  return { dialog, cx, tools, refresh, status, tasks, checks };
}

{
  const codex = row("codex", "codex", "", `${HOME}/.codex`, "ok", "", "", "", "", "", "", "", "", "");
  const { dialog, cx, tools, refresh, tasks } = await openDialog(codex);
  dialog.onKey({ key: "down" }, cx);
  refresh.resolve({ code: 0, stdout: codex });
  await tasks[2];
  test("refresh keeps a selection the user made during the probe", () => {
    assert.equal(keyOf(dialog.cursorList()[dialog.at]), "codex/connect");
  });
  tools.resolve([{ key: "claude", installed: true }]);
  await tasks[0];
  test("a late installed section before the selection keeps the selected row", () => {
    assert.equal(keyOf(dialog.cursorList()[dialog.at]), "codex/connect");
  });
}

{
  const codex = (saved, tried) => row("codex", "codex", "", `${HOME}/.codex`, "ok", "", "", "20", "", "", "", saved, tried, "");
  const { dialog, tools, refresh, status, tasks } = await openDialog(codex(1, 2));
  const now = Math.floor(Date.now() / 1000);
  tools.resolve([]);
  refresh.resolve({ code: 0, stdout: codex(now, now) });
  await tasks.at(-1);
  status.resolve({ code: 1 });
  await Promise.all(tasks);
  test("a late login check for a previous failure cannot expire a fresh account", () => {
    const [a] = dialog.list;
    assert.equal(actionOf(a, dialog.loginOf(a)), null);
  });

  pendingLogin = JSON.stringify({ tool: "codex", id: "codex", at: now });
  const reopened = await openDialog(codex("", ""));
  reopened.tools.resolve([]);
  reopened.refresh.resolve({ code: 0, stdout: codex(now, now) });
  await reopened.tasks.at(-1);
  reopened.status.resolve({ code: 0 });
  await Promise.all(reopened.tasks);
  test("a refresh during login confirmation keeps the one status check", () => {
    assert.equal(reopened.checks.length, 1);
    assert.equal(reopened.dialog.connected, "codex-codex");
    assert.equal(pendingLogin, null);
  });
}

// The login wrapper, with fake tools that record each call and the
// environment that matters, in a temporary home: it never logs in for real.
// The installer copies both scripts together and puts the helpers in ~/.local/bin.
const repo = fileURLToPath(new URL("..", import.meta.url));
const wrapper = join(repo, "herdr-app/mods/accounts/login.sh");
const limits = join(repo, "herdr-app/workbench-cli/helpers/workbench-limits.py");
// A login also records what the home holds then, in FAKE_SEEN.
const FAKE = `#!/bin/sh
printf '%s CLAUDE_CONFIG_DIR=%s CODEX_HOME=%s\n' "$(basename "$0") $*" "\${CLAUDE_CONFIG_DIR-unset}" "\${CODEX_HOME-unset}" >> "$FAKE_CALLS"
case "$(basename "$0") $*" in
  "claude auth login"|"codex login")
    ls -A "\${CODEX_HOME:-$CLAUDE_CONFIG_DIR}" > "$FAKE_SEEN" 2>&1
    [ ! -f "$HOME/change-login" ] || ln -s ../.codex-work/auth.json "$CODEX_HOME/auth.json" ;;
esac
case "$(basename "$0") $*" in
  *" login status"|*" auth status --json"|*"login --status"|*"whoami --format json")
    [ -z "\${FAKE_STATUS_CODE-}" ] || { printf '%s' "$FAKE_STATUS_OUT"; printf '%s' "$FAKE_STATUS_ERR" >&2; exit "$FAKE_STATUS_CODE"; }
    [ "$FAKE_LOGGED_IN" = 1 ] || { echo "Not logged in" >&2; [ "$(basename "$0")" = claude ] && echo '{"loggedIn": false}'; [ "$(basename "$0")" = grok ] && echo '{"isAuthenticated": false}'; exit 1; }
    case "$(basename "$0")" in
      claude) echo '{"loggedIn": true, "email": "me@example.com"}' ;;
      agy) echo 'Signed in as gmail@example.com (Google).' ;;
      grok) echo '{"isAuthenticated": true, "userInfo": {"email": "x@example.com"}}' ;;
      codex) echo 'Logged in using ChatGPT' ;;
    esac ;;
  *) exit "$FAKE_LOGIN_EXIT" ;;
esac
`;

// `status` runs its --status mode. A `reply`, { out, err, code }, is what each
// tool's status command prints and exits with, and `connect` runs it as the
// name step does. `homes` are made first, as ~/<name>, then `files`, empty, and
// `made`, { "<path below ~>": "<target>" }, each a link, its target starting
// with ~ for the home. The result has what the account's home held at login,
// `seen`, and after, `links`, each link's target, else "dir" or "file", or null
// when there is no home.
function runWrapper(args, {
  loginExit = 0, loggedIn = 1, stdin = "", status = false, connect = false, reply = null, homes = [], files = [], made = {},
  cached = null, xdg = false,
} = {}) {
  const root = mkdtempSync(join(tmpdir(), "accounts-login-"));
  const home = join(root, "home"), bin = join(root, "bin"), calls = join(root, "calls"), seen = join(root, "seen");
  const cache = xdg ? join(root, "custom cache") : join(home, ".cache");
  mkdirSync(join(home, ".local/bin"), { recursive: true });
  mkdirSync(join(cache, "workbench"), { recursive: true });
  for (const name of homes) mkdirSync(join(home, name), { recursive: true });
  for (const name of files) writeFileSync(join(home, name), "");
  for (const [path, target] of Object.entries(made)) symlinkSync(target.replace("~", home), join(home, path));
  mkdirSync(bin);
  copyFileSync(limits, join(home, ".local/bin/workbench-limits.py"));
  copyFileSync(join(repo, "bin/codex-reserve"), join(home, ".local/bin/codex-reserve"));
  for (const tool of ["claude", "codex", "agy", "grok", "herdr-app"]) writeFileSync(join(bin, tool), FAKE, { mode: 0o755 });
  writeFileSync(calls, "");
  const env = {
    PATH: `${bin}:${process.env.PATH}`, HOME: home, FAKE_CALLS: calls, FAKE_SEEN: seen, FAKE_LOGIN_EXIT: String(loginExit), FAKE_LOGGED_IN: String(loggedIn),
    CLAUDE_CONFIG_DIR: "/elsewhere",
    ...(xdg && { XDG_CACHE_HOME: cache }),
    ...(reply && { FAKE_STATUS_OUT: reply.out ?? "", FAKE_STATUS_ERR: reply.err ?? "", FAKE_STATUS_CODE: String(reply.code ?? 0) }),
  };
  const stampOf = (tool, codexHome) => {
    const result = spawnSync("python3", ["-I", "-c",
      "import runpy, sys; print(runpy.run_path(sys.argv[1])['cache_path'](sys.argv[2], sys.argv[3] or None).with_suffix('.attempt'))",
      join(home, ".local/bin/workbench-limits.py"), tool, codexHome ?? ""], { env, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    const stamp = result.stdout.trim();
    assert.equal(dirname(stamp), join(cache, "workbench-limits"));
    return stamp;
  };
  const stampName = args[1].replaceAll("/", "%");
  const stamps = {
    claude: join(cache, "workbench", stampName),
    other: args[0] === "claude" ? null : stampOf(args[0], args[0] === "codex" ? args[2].replace("~", home) : null),
  };
  for (const stamp of Object.values(stamps)) if (stamp) { mkdirSync(join(stamp, ".."), { recursive: true }); writeFileSync(stamp, "1"); }
  if (cached) {
    const base = stamps.other.slice(0, -".attempt".length);
    writeFileSync(base + ".account", JSON.stringify(cached));
    writeFileSync(base + ".json", JSON.stringify(args[0] === "agy" ? [[42, null, null, null], [12, null, null, null]] : [[42, null, null, null]]));
  }
  const argv = [wrapper, ...(status ? ["--status"] : []), ...(connect ? ["--connect"] : []), args[0], args[1], args[2].replace("~", home)];
  const r = spawnSync("bash", argv, { cwd: home, env, input: stdin, encoding: "utf8" });
  const accountHome = argv.at(-1);
  const saved = cached && spawnSync("python3", ["-I", limits, "accounts", accountHome || args[0]], { env, encoding: "utf8" });
  if (saved) assert.equal(saved.status, 0, saved.stderr);
  const result = {
    saved: saved && saved.stdout.trimEnd().split("\n").map((line) => line.split("\t").slice(2).filter(Boolean)),
    code: r.status, stdout: r.stdout, out: r.stdout + r.stderr,
    calls: readFileSync(calls, "utf8").replaceAll(home, "~").trim().split("\n").filter(Boolean),
    cleared: Object.fromEntries(Object.entries(stamps).map(([k, p]) => [k, p ? !existsSync(p) : null])),
    oldStamp: existsSync(join(cache, "cs", stampName)),
    seen: existsSync(seen) ? readFileSync(seen, "utf8").split("\n").filter(Boolean).sort() : null,
    links: accountHome && existsSync(accountHome)
      ? Object.fromEntries(readdirSync(accountHome).sort().map((name) => [name, entryOf(join(accountHome, name), home)]))
      : null,
  };
  rmSync(root, { recursive: true, force: true });
  return result;
}

const entryOf = (path, home) => {
  const stat = lstatSync(path);
  return stat.isSymbolicLink() ? readlinkSync(path).replace(home, "~") : stat.isDirectory() ? "dir" : "file";
};

test("the wrapper logs the default Claude home in with CLAUDE_CONFIG_DIR unset, checks it, clears its stamp and reopens Accounts", () => {
  const r = runWrapper(["claude", "default", "~/.claude"]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.calls, [
    "claude auth login CLAUDE_CONFIG_DIR=unset CODEX_HOME=unset",
    "claude auth status --json CLAUDE_CONFIG_DIR=unset CODEX_HOME=unset",
    "herdr-app do repo-spaces.accounts CLAUDE_CONFIG_DIR=/elsewhere CODEX_HOME=unset",
  ]);
  assert.match(r.out, /Connected as me@example\.com\./);
  assert.equal(r.cleared.claude, true);
});

test("a named Claude home and a Codex home log in with their own home and clear their own stamp", () => {
  const claude = runWrapper(["claude", "team1", "~/.claude-team1"], { xdg: true });
  assert.equal(claude.code, 0, claude.out);
  assert.equal(claude.calls[0], "claude auth login CLAUDE_CONFIG_DIR=~/.claude-team1 CODEX_HOME=unset");
  assert.equal(claude.cleared.claude, true);
  const codex = runWrapper(["codex", "codex-reserve", "~/.codex-reserve"], { xdg: true });
  assert.equal(codex.code, 0, codex.out);
  assert.deepEqual(codex.calls.slice(0, 2), [
    "codex login CLAUDE_CONFIG_DIR=/elsewhere CODEX_HOME=~/.codex-reserve",
    "codex login status CLAUDE_CONFIG_DIR=/elsewhere CODEX_HOME=~/.codex-reserve",
  ]);
  assert.match(codex.out, /Connected\./);
  assert.deepEqual(codex.cleared, { claude: false, other: true });
});

test("a Claude login clears the old stamp only until the installer finishes migrating it", () => {
  for (const complete of [false, true]) {
    const r = runWrapper(["claude", "default", "~/.claude"], {
      homes: [complete ? ".cache/cs/.workbench-stamps/complete" : ".cache/cs"],
      files: [".cache/cs/default"],
    });
    assert.equal(r.code, 0, r.out);
    assert.equal(r.oldStamp, complete);
    assert.equal(r.cleared.claude, true);
  }
});

test("logging into a profile named pins preserves both pin lists when cache and state share a folder", () => {
  const r = runWrapper(["claude", "pins", "~/.claude-pins"], {
    homes: [".cache/cs"], files: [".cache/cs/pins"], made: { ".local/state": "~/.cache" },
  });
  assert.equal(r.code, 0, r.out);
  assert.equal(r.oldStamp, true);
  assert.equal(r.cleared.claude, false);
});

test("a confirmed login lets Accounts refresh at once, without a cached sign-out, identity or usage", () => {
  const codex = ["codex", "codex-work", "~/.codex-work"];
  const cached = { state: "ok", account: "old@example.com", plan: "old" };
  const out = runWrapper(codex, { cached: { state: "out" } });
  assert.deepEqual(out.saved, [[]]);
  for (const args of [codex, ["agy", "agy", ""], ["grok", "grok", ""]]) {
    const r = runWrapper(args, { cached });
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(r.saved, args[0] === "agy" ? [[], []] : [[]]);
  }
  const failed = runWrapper(codex, { cached, loginExit: 1 });
  assert.deepEqual(failed.saved[0].slice(0, 4), ["ok", "old@example.com", "old", "42"]);
});

test("a missing Claude or Codex home is made and linked by agent-home.sh before its login", () => {
  const claude = runWrapper(["claude", "team3", "~/.claude-team3"]);
  assert.equal(claude.code, 0, claude.out);
  assert.equal(claude.calls[0], "claude auth login CLAUDE_CONFIG_DIR=~/.claude-team3 CODEX_HOME=unset");
  const claudeLinks = {
    "CLAUDE.md": "~/.claude/CLAUDE.md", agents: "~/.claude/agents", "settings.json": "~/.claude/settings.json", skills: "~/.claude/skills",
  };
  assert.deepEqual(claude.seen, Object.keys(claudeLinks).sort());
  assert.deepEqual(claude.links, claudeLinks);
  const codex = runWrapper(["codex", "codex-work", "~/.codex-work"]);
  assert.equal(codex.code, 0, codex.out);
  assert.equal(codex.calls[0], "codex login CLAUDE_CONFIG_DIR=/elsewhere CODEX_HOME=~/.codex-work");
  const codexLinks = Object.fromEntries(["AGENTS.md", "agents", "hooks.json", "mcp-oauth-locks", "requirements.toml", "rules"]
    .map((name) => [name, `~/.codex/${name}`]));
  assert.deepEqual(codex.seen, Object.keys(codexLinks).sort());
  assert.deepEqual(codex.links, codexLinks);
});

test("a Codex name from the connect row makes ~/.codex-<name> and logs in there", () => {
  const [, , flag, ...args] = loginSpace(newAccount("codex", "work", "~"), wrapper, "~").argv;
  assert.equal(flag, "--connect");
  const r = runWrapper(args, { connect: true });
  assert.equal(r.code, 0, r.out);
  assert.equal(r.calls[0], "codex login CLAUDE_CONFIG_DIR=/elsewhere CODEX_HOME=~/.codex-work");
  assert.equal(r.links["AGENTS.md"], "~/.codex/AGENTS.md");
});

// A normal login leaves existing homes alone.
test("logging in again changes no existing home, also a hand-made or linked one; the default homes and --status make nothing", () => {
  const claude = runWrapper(["claude", "work", "~/.claude-work"], {
    homes: [".claude-work/skills"], made: { ".claude-work/settings.json": "~/work/settings.json" },
  });
  assert.equal(claude.code, 0, claude.out);
  assert.equal(claude.calls[0], "claude auth login CLAUDE_CONFIG_DIR=~/.claude-work CODEX_HOME=unset");
  assert.deepEqual(claude.links, { "settings.json": "~/work/settings.json", skills: "dir" });
  const codex = runWrapper(["codex", "codex-own", "~/.codex-own"], { homes: [".codex-own"], files: [".codex-own/AGENTS.md"] });
  assert.equal(codex.code, 0, codex.out);
  assert.equal(codex.calls[0], "codex login CLAUDE_CONFIG_DIR=/elsewhere CODEX_HOME=~/.codex-own");
  assert.deepEqual(codex.links, { "AGENTS.md": "file" });
  for (const args of [["claude", "default", "~/.claude"], ["codex", "codex", "~/.codex"]]) {
    const r = runWrapper(args);
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.out, /Making/);
  }
  const status = runWrapper(["claude", "team3", "~/.claude-team3"], { status: true });
  assert.equal(status.code, 0, status.out);
  assert.equal(status.links, null);
});

test("a listed Claude home that links another home logs in there, as workbench starts it", () => {
  const r = runWrapper(["claude", "alias", "~/.claude-alias"], { homes: [".claude-team1"], made: { ".claude-alias": "~/.claude-team1" } });
  assert.equal(r.code, 0, r.out);
  assert.equal(r.calls[0], "claude auth login CLAUDE_CONFIG_DIR=~/.claude-alias CODEX_HOME=unset");
  assert.deepEqual(r.links, {});
});

test("connect sets up an existing home only when it has none of the entries agent-home.sh links, else refuses", () => {
  const empty = runWrapper(["claude", "empty", "~/.claude-empty"], { connect: true, homes: [".claude-empty"] });
  assert.equal(empty.code, 0, empty.out);
  assert.equal(empty.links["settings.json"], "~/.claude/settings.json");
  const own = runWrapper(["codex", "codex-own", "~/.codex-own"], { connect: true, homes: [".codex-own"], files: [".codex-own/AGENTS.md"] });
  assert.notEqual(own.code, 0);
  assert.deepEqual(own.calls, []);
  assert.match(own.out, /codex-own: .*\/\.codex-own already has AGENTS\.md\. Set it up by hand\./);
  assert.deepEqual(own.links, { "AGENTS.md": "file" });
});

test("connect refuses a Codex name when workbench would start a Claude home, even one with no account row", () => {
  const r = runWrapper(["codex", "codex-work", "~/.codex-work"], { connect: true, homes: [".claude-codex-work"] });
  assert.notEqual(r.code, 0);
  assert.deepEqual(r.calls, []);
  assert.equal(r.links, null);
  assert.match(r.out, /workbench --codex-work/);
});

// macOS folder names ignore case, so ~/.codex-work would open ~/.codex-Work.
test("a home that exists under another spelling is not logged in", () => {
  for (const [args, other] of [[["codex", "codex-work", "~/.codex-work"], ".codex-Work"], [["claude", "work", "~/.claude-work"], ".claude-Work"]]) {
    for (const connect of [true, false]) {
      const r = runWrapper(args, { connect, homes: [other], files: [`${other}/auth.json`] });
      assert.notEqual(r.code, 0, r.out);
      assert.deepEqual(r.calls, []);
      assert.match(r.out, new RegExp(`/\\${other} already exists, and folder names here ignore case\\. Pick another name\\.`));
    }
  }
});

test("a home that agent-home.sh refuses is not logged in", () => {
  const r = runWrapper(["claude", "nested", "~/nested/.claude-x"]);
  assert.notEqual(r.code, 0);
  assert.deepEqual(r.calls, []);
  assert.match(r.out, /agent-home: expected .* not '.*\/nested\/\.claude-x'/);
  assert.match(r.out, /Could not set up .*\/nested\/\.claude-x\. Close this space\./);
  assert.equal(r.links, null);
});

// Its login would write through the link into ~/.codex/auth.json.
test("primary Codex login refuses a shared login, even on retry", () => {
  const primary = ["codex", "codex", "~/.codex"];
  const linked = runWrapper(primary, { homes: [".codex"], made: { ".codex/auth.json": "../.codex-work/auth.json" } });
  assert.deepEqual(linked.calls, []);
  const changed = runWrapper(primary, { homes: [".codex"], files: ["change-login"], loginExit: 1, stdin: "\n" });
  assert.equal(changed.calls.length, 1);
});

test("an existing Codex home that shares ~/.codex's login is not logged in", () => {
  const r = runWrapper(["codex", "codex-x", "~/.codex-x"], {
    homes: [".codex-x"], made: { ".codex-x/auth.json": "~/.codex/auth.json", ".codex-x/AGENTS.md": "~/.codex/AGENTS.md" },
  });
  assert.notEqual(r.code, 0);
  assert.deepEqual(r.calls, []);
  assert.match(r.out, /codex-x: each account needs its own auth\.json/);
  assert.deepEqual(r.links, { "AGENTS.md": "~/.codex/AGENTS.md", "auth.json": "~/.codex/auth.json" });
});

test("agy and Grok log in with their own commands and report the account", () => {
  const agy = runWrapper(["agy", "agy", ""]);
  assert.deepEqual(agy.calls.slice(0, 2).map((c) => c.split(" CLAUDE")[0]), ["agy login", "agy login --status"]);
  assert.match(agy.out, /Connected as gmail@example\.com\./);
  assert.equal(agy.cleared.other, true);
  const grok = runWrapper(["grok", "grok", ""]);
  assert.deepEqual(grok.calls.slice(0, 2).map((c) => c.split(" CLAUDE")[0]), ["grok login", "grok whoami --format json"]);
  assert.match(grok.out, /Connected as x@example\.com\./);
});

test("a failed or unconfirmed login keeps the stamp, does not reopen Accounts, and offers another try", () => {
  const failed = runWrapper(["claude", "team1", "~/.claude-team1"], { loginExit: 1 });
  assert.notEqual(failed.code, 0);
  assert.match(failed.out, /Login failed\. Press Enter to try again, or close this space\./);
  assert.equal(failed.calls.some((c) => c.startsWith("herdr-app")), false);
  assert.equal(failed.cleared.claude, false);
  const retried = runWrapper(["codex", "codex", "~/.codex"], { loggedIn: 0, stdin: "\n" });
  assert.equal(retried.calls.filter((c) => c.startsWith("codex login CLAUDE")).length, 2);
  assert.equal(retried.cleared.other, false);
});

test("--status asks each tool in the account's home, the default Claude home with CLAUDE_CONFIG_DIR unset, and prints the account", () => {
  const homes = [
    [["claude", "default", "~/.claude"], "claude auth status --json CLAUDE_CONFIG_DIR=unset CODEX_HOME=unset", "me@example.com\n"],
    [["claude", "team1", "~/.claude-team1"], "claude auth status --json CLAUDE_CONFIG_DIR=~/.claude-team1 CODEX_HOME=unset", "me@example.com\n"],
    [["codex", "codex", "~/.codex"], "codex login status CLAUDE_CONFIG_DIR=/elsewhere CODEX_HOME=~/.codex", ""],
    [["agy", "agy", ""], "agy login --status CLAUDE_CONFIG_DIR=/elsewhere CODEX_HOME=unset", "gmail@example.com\n"],
    [["grok", "grok", ""], "grok whoami --format json CLAUDE_CONFIG_DIR=/elsewhere CODEX_HOME=unset", "x@example.com\n"],
  ];
  for (const [args, call, account] of homes) {
    const r = runWrapper(args, { status: true });
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(r.calls, [call]);
    assert.equal(r.stdout, account);
    assert.equal(Object.values(r.cleared).some(Boolean), false);
  }
  assert.equal(runWrapper(["codex", "codex", "~/.codex"], { status: true, loggedIn: 0 }).code, 1);
});

test("--status exits 1 only when the tool says plainly that the login expired, else 2 for an unclear answer", () => {
  const status = (args, out, code = 0, err = "") => runWrapper(args, { status: true, reply: { out, err, code } }).code;
  const claude = ["claude", "default", "~/.claude"];
  const expires = (ms) => JSON.stringify({ loggedIn: true, loginExpiresAt: new Date(Date.now() + ms).toISOString() });
  assert.equal(status(claude, expires(86400e3)), 0);
  assert.equal(status(claude, JSON.stringify({ loggedIn: true, loginExpiresAt: null })), 0);
  assert.equal(status(claude, expires(-60e3)), 1);
  assert.equal(status(claude, JSON.stringify({ loggedIn: false, authMethod: "none" })), 1);
  assert.equal(status(claude, "error: network", 1), 2);
  const codex = ["codex", "codex", "~/.codex"];
  assert.equal(status(codex, "Logged in using ChatGPT\n"), 0);
  assert.equal(status(codex, "", 1, "Not logged in\n"), 1);
  assert.equal(status(codex, "", 1, "Cannot check if logged in or not logged in: read failed\n"), 2);
  assert.equal(status(codex, "", 1, "Error: failed to read config\n"), 2);
  const agy = ["agy", "agy", ""];
  assert.equal(status(agy, "", 1), 1);
  assert.equal(status(agy, "", 2), 2);
  const grok = ["grok", "grok", ""];
  assert.equal(status(grok, JSON.stringify({ isAuthenticated: false })), 1);
  assert.equal(status(grok, JSON.stringify({ isAuthenticated: true })), 0);
  assert.equal(status(grok, "not json"), 2);
});

// Check the render methods as well as those the dialog tests call.
test("the dialog defines each method that it calls on itself", () => {
  const source = readFileSync(new URL("../herdr-app/mods/accounts/main.js", import.meta.url), "utf8");
  const defined = new Set([...source.matchAll(/^ {2}(?:async )?(\w+)\(/gm)].map((m) => m[1]));
  const called = new Set([...source.matchAll(/this\.(\w+)\(/g)].map((m) => m[1]));
  assert.deepEqual([...called].filter((name) => !defined.has(name)), []);
});

console.log(`herdr-app accounts: ${cases} cases passed`);

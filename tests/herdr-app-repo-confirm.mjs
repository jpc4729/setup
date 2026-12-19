#!/usr/bin/env node
import assert from "node:assert/strict";
import { confirmView, primaryColors, confirmKey } from "../herdr-app/mods/repo-confirm/model.js";

let cases = 0;
function test(name, fn) {
  fn();
  cases++;
  if (process.env.VERBOSE) console.log(`ok ${name}`);
}

const theme = { solid: "#eeeeee", solid_foreground: "#111111", blocked: "#e06c75" };

test("the confirm shows its question, one sentence, one line per agent and its named verb", () => {
  assert.deepEqual(confirmView({
    title: "Pull into main while 2 agents work there?",
    detail: "Merges 1 commit from origin/main into ~/src/atlas/main.",
    lines: ["◐ Fix login", "× Review"],
    verb: "Pull anyway",
  }), {
    title: "Pull into main while 2 agents work there?",
    detail: "Merges 1 commit from origin/main into ~/src/atlas/main.",
    lines: ["◐ Fix login", "× Review"],
    verb: "Pull anyway",
    destructive: false,
  });
});

test("a confirm without a question, lines or verb still asks and confirms", () => {
  assert.deepEqual(confirmView({}), { title: "Are you sure?", detail: "", lines: [], verb: "Confirm", destructive: false });
  assert.deepEqual(confirmView(null), confirmView({}));
});

test("only a destructive confirm colors its primary in the blocked color", () => {
  assert.equal(confirmView({ destructive: true }).destructive, true);
  assert.equal(confirmView({ destructive: "yes" }).destructive, false);
  assert.equal(primaryColors(theme, true).bg, "#e06c75");
  assert.deepEqual(primaryColors(theme, false), { bg: "#eeeeee", fg: "#111111" });
});

test("Enter confirms only on its first press, so a held Enter cannot run an abort", () => {
  assert.equal(confirmKey({ key: "enter", is_held: false }), "yes");
  assert.equal(confirmKey({ key: "enter" }), "yes");
  assert.equal(confirmKey({ key: "enter", is_held: true }), "held");
  assert.equal(confirmKey({ key: "escape" }), "no");
  assert.equal(confirmKey({ key: "a" }), null);
});

console.log(`herdr-app repo-confirm: ${cases} cases passed`);

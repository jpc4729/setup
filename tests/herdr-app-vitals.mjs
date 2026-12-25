#!/usr/bin/env node
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { parse, parts, form } from "../herdr-app/mods/vitals/model.js";

// Shortened macOS output for a 12-core, 18 GB Mac.
const SAMPLE = `12
19327352832
--
Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages wired down:                             235650.
Pages purgeable:                                   2.
Anonymous pages:                              281635.
Pages stored in compressor:                   933482.
Pages occupied by compressor:                 462547.
--
142.3
120.9
 96.8
--
Filesystem   1024-blocks      Used Available Capacity iused      ifree %iused  Mounted on
/dev/disk3s5   971350180 460728756 480781124    49% 6474379 4807811240    0%   /System/Volumes/Data
`;

const GiB = 2 ** 30;
let cases = 0;
function test(name, fn) {
  fn();
  cases++;
  if (process.env.VERBOSE) console.log(`ok ${name}`);
}

test("the sidebar averages CPU over cores, shows free disk space and fills bars by usage", () => {
  const v = parse(SAMPLE);
  // (281635 anonymous - 2 purgeable + 235650 wired + 462547 compressor) x 16384
  assert.deepEqual(v.ram, { used: 16053534720, total: 19327352832 });
  assert.deepEqual(v.disk, { free: 480781124 * 1024, total: 971350180 * 1024 });
  const readings = parts(v);
  assert.deepEqual(readings.map((p) => p.long), ["CPU 30%", "RAM 15/18 GB", "Disk 492 GB free"]);
  assert.deepEqual(readings.map((p) => p.short), ["CPU 30%", "RAM 15/18G", "Disk 492G"]);
  assert.deepEqual(readings.map((p) => Number(p.use.toFixed(3))), [0.3, 0.831, 0.505]);
});

test("incomplete readings do not show misleading numbers", () => {
  assert.equal(parse(SAMPLE.split("--\nFilesystem")[0]), null);
  assert.equal(parse(SAMPLE.replace("Pages wired down", "Pages wired")), null);
});

function warned(cpu, usedGiB, freeGB, totalGB = 100) {
  return parts({
    cpu,
    ram: { used: usedGiB * GiB, total: 10 * GiB },
    disk: { free: freeGB * 1e9, total: totalGB * 1e9 },
  }).filter((p) => p.warn).map((p) => p.key);
}

test("CPU and RAM warn at 90%", () => {
  assert.deepEqual(warned(89.9, 8.9, 50), []);
  assert.deepEqual(warned(90, 9, 50), ["cpu", "ram"]);
});

test("disk warns with less than 10% or 20 GB free", () => {
  assert.deepEqual(warned(10, 1, 20), []);
  assert.deepEqual(warned(10, 1, 19.9), ["disk"]);
  assert.deepEqual(warned(10, 1, 99, 1000), ["disk"]);
  assert.deepEqual(warned(10, 1, 100, 1000), []);
});

test("the line is three bars in the rail below 200 px, short below 260 px and long from there", () => {
  assert.equal(form(199), "bars");
  assert.equal(form(200), "short");
  assert.equal(form(259), "short");
  assert.equal(form(260), "long");
  assert.equal(form(Infinity), "long");
});

// Draw the line in a fake Herdr that keeps each element's calls.
const app = globalThis.vitalsApp = { width: 268, visible: true };
const host = `
  const app = globalThis.vitalsApp;
  export class View {}
  export const div = () => {
    const calls = {}, el = new Proxy({}, { get: (_, key) => key === "calls" ? calls : (arg, fn) => {
      if (key === "when") { if (arg) fn(el); } else calls[key] = arg;
      return el;
    } });
    return el;
  };
  export const h_flex = div, v_flex = div;
  export const theme = () => ({ dim: "dim", blocked: "blocked" }), settings = () => ({}), checking = () => false;
  export const window = () => ({ visible: app.visible }), layout = () => ({ id: "sidebar", size: { px: app.width } });
  export const exec = (...args) => app.exec(...args);
`;
registerHooks({
  resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name)
    ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx),
});
const { default: Vitals } = await import("../herdr-app/mods/vitals/main.js");

let redraws = 0, reads = 0, poll, row, result;
const cx = {
  notify() { redraws++; row = view.render().calls; },
  spawn(fn) { fn(cx); },
  timer: { every(ms, fn) { assert.equal(ms, 15_000); poll = fn; } },
};
app.exec = async (_command, _args, { timeout }) => {
  assert.equal(timeout, 5000);
  reads++;
  return result;
};
const view = new Vitals();
const settled = () => new Promise((resolve) => setImmediate(resolve));
/** Reads the sample with other numbers, and gives how many redraws that made. */
async function read({ cpu = "142.3", free = "480781124", code = 0, stderr = "" } = {}) {
  result = { code, stderr, stdout: SAMPLE.replace("142.3", cpu).replace("480781124", free) };
  const before = redraws;
  poll(cx);
  await settled();
  return redraws - before;
}
const line = () => row.children.map((el) => el.calls.child);

result = { code: 0, stdout: SAMPLE, stderr: "" };
view.init({}, cx);
row = view.render().calls;
await settled();
assert.deepEqual([redraws, line()], [1, ["CPU 30%", "RAM 15/18 GB", "Disk 492 GB free"]], "the first data shows");
assert.equal(await read(), 0, "the same data redraws nothing");
assert.equal(await read({ cpu: "143.3" }), 0, "30.08% still shows as 30%");
assert.match(row.tooltip, /^CPU 30\.0%/);
row.on_hover(false, cx);
assert.equal(redraws, 1, "a pointer that leaves redraws nothing");
row.on_hover(true, cx);
assert.match(row.tooltip, /^CPU 30\.1%/, "a pointer that enters gets the last read's numbers");
row.on_hover(true, cx);
assert.equal(redraws, 2);
assert.equal(await read({ cpu: "200" }), 1);
assert.equal(line()[0], "CPU 35%");
assert.equal(await read({ cpu: "850.3" }), 1);
assert.deepEqual([line()[0], row.children[0].calls.text_color], ["CPU 89%", undefined]);
// 89.6% and 90.1% both show as 90%: only the color differs.
await read({ cpu: "857.5" });
assert.deepEqual([line()[0], row.children[0].calls.text_color], ["CPU 90%", undefined]);
assert.equal(await read({ cpu: "863.5" }), 1);
assert.deepEqual([line()[0], row.children[0].calls.text_color], ["CPU 90%", "blocked"]);

// The rail compares its bars, and a new width draws the last read.
await read();
assert.equal(await read({ cpu: "143.3" }), 0);
row.on_size_change({ width: 60 }, cx);
assert.match(row.tooltip, /^CPU 30\.1%/);
const bars = () => row.children.map((el) => el.calls.child.calls.h);
assert.deepEqual(bars(), [4, 12, 7]);
assert.equal(await read({ cpu: "160" }), 0, "31% is a bar of 4 px too");
assert.equal(await read({ cpu: "400" }), 1);
assert.deepEqual(bars(), [7, 12, 7]);
row.on_size_change({ width: 240 }, cx);
assert.deepEqual(line(), ["CPU 51%", "RAM 15/18G", "Disk 492G"]);

// An error shows once, and the data after it shows again.
assert.equal(await read({ code: 1, stderr: "no df" }), 1);
assert.deepEqual([row.child, row.tooltip], ["–", "The vitals command failed: no df"]);
assert.equal(await read({ code: 1, stderr: "no df" }), 0);
assert.equal(await read({ code: 1, stderr: "no ps" }), 1);
assert.equal(await read(), 1);
app.visible = false;
reads = 0;
await read();
assert.equal(reads, 0, "a hidden window reads nothing");
cases++;

console.log(`herdr-app vitals: ${cases} cases passed`);

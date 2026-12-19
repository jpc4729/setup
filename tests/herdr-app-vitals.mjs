#!/usr/bin/env node
import assert from "node:assert/strict";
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

console.log(`herdr-app vitals: ${cases} cases passed`);

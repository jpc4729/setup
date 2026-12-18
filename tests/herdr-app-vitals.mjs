#!/usr/bin/env node
// Tests the data of the Herdr app's vitals sidebar mod: the parse of its one
// command's output into CPU, RAM and disk use, the line's long and short forms,
// the warn marks, the tooltip, and the form for each sidebar width. The UI part
// runs only in the app: `just herdr-app-check` also loads the mod with
// `herdr-app check` when the app is installed.
import assert from "node:assert/strict";
import { SCRIPT, parse, parts, tip, form } from "../herdr-app/mods/vitals/model.js";

// The output of SCRIPT on a 12-core, 18 GB Mac, with the ps section cut to its
// eight busiest processes and three idle ones (they sum to 723.3).
const SAMPLE = `12
19327352832
--
Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                                     6208.
Pages active:                                 212358.
Pages inactive:                               209517.
Pages speculative:                              1182.
Pages throttled:                                   0.
Pages wired down:                             235650.
Pages purgeable:                                   2.
"Translation faults":                      743928304.
Pages copy-on-write:                        48256711.
Pages zero filled:                         395650735.
Pages reactivated:                         122198327.
Pages purged:                                7917171.
File-backed pages:                            141422.
Anonymous pages:                              281635.
Pages stored in compressor:                   933482.
Pages occupied by compressor:                 462547.
Decompressions:                             94363181.
Compressions:                              155147603.
Pageins:                                    10725183.
Pageouts:                                      10909.
Swapins:                                       88288.
Swapouts:                                     306384.
--
142.3
120.9
116.5
 99.8
 73.0
 72.4
 51.1
 46.9
  0.3
  0.0
  0.1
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

test("the command reads only cheap, fixed paths, with no top", () => {
  assert.match(SCRIPT, /\/usr\/sbin\/sysctl -n hw\.ncpu hw\.memsize/);
  assert.match(SCRIPT, /\/bin\/df -k \/System\/Volumes\/Data/);
  assert.doesNotMatch(SCRIPT, /\btop\b/);
});

test("parse: CPU is the sum of ps %cpu over the cores, RAM is app + wired + compressed pages, disk is the Data volume", () => {
  const v = parse(SAMPLE);
  assert.equal(v.cores, 12);
  assert.ok(Math.abs(v.cpu - 723.3 / 12) < 1e-9);
  // (281635 anonymous - 2 purgeable + 235650 wired + 462547 compressor) x 16384
  assert.deepEqual(v.ram, { used: 16053534720, total: 19327352832 });
  assert.deepEqual(v.disk, { free: 480781124 * 1024, total: 971350180 * 1024 });
});

test("parse: CPU caps at 100%", () => {
  const busy = SAMPLE.replace(/^12$/m, "4");
  assert.equal(parse(busy).cpu, 100);
});

test("parse: output that is cut short or unknown gives null", () => {
  assert.equal(parse(""), null);
  assert.equal(parse(SAMPLE.split("--\nFilesystem")[0]), null);
  assert.equal(parse(SAMPLE.replace("Pages wired down", "Pages wired")), null);
  assert.equal(parse(SAMPLE.replace(" 99.8", " 99,8")), null);
});

test("parts: the long and short forms of the sample, none warned", () => {
  assert.deepEqual(parts(parse(SAMPLE)).map(({ key, long, short, warn }) => [key, long, short, warn]), [
    ["cpu", "CPU 60%", "CPU 60%", false],
    ["ram", "RAM 15/18 GB", "RAM 15/18G", false],
    ["disk", "Disk 492 GB free", "Disk 492G", false],
  ]);
});

test("parts: each part's use, from 0 to 1, for the rail's bars", () => {
  const use = parts(parse(SAMPLE)).map((p) => Math.round(p.use * 1000) / 1000);
  assert.deepEqual(use, [0.603, 0.831, 0.505]);
});

// Vitals with 10 GB of RAM and, by default, a 100 GB disk.
const vitals = (cpu, usedGiB, freeGB, totalGB = 100) => ({ cores: 12, cpu, ram: { used: usedGiB * GiB, total: 10 * GiB }, disk: { free: freeGB * 1e9, total: totalGB * 1e9 } });
const warned = (v) => parts(v).filter((p) => p.warn).map((p) => p.key);

test("warn: CPU and RAM at 90% and up", () => {
  assert.deepEqual(warned(vitals(89.9, 8.9, 50)), []);
  assert.deepEqual(warned(vitals(90, 9, 50)), ["cpu", "ram"]);
});

test("warn: disk with less than 10% or 20 GB free", () => {
  assert.deepEqual(warned(vitals(10, 1, 20)), []);
  assert.deepEqual(warned(vitals(10, 1, 19.9)), ["disk"]);
  assert.deepEqual(warned(vitals(10, 1, 99, 1000)), ["disk"]);
  assert.deepEqual(warned(vitals(10, 1, 100, 1000)), []);
});

test("disk free below 10 GB keeps one decimal", () => {
  const disk = parts(vitals(10, 1, 8.44))[2];
  assert.equal(disk.long, "Disk 8.4 GB free");
  assert.equal(disk.short, "Disk 8.4G");
});

test("tip: the exact numbers", () => {
  assert.equal(tip(parse(SAMPLE)), [
    "CPU 60.3% of 12 cores",
    "RAM 14.95 of 18.00 GB used (83%): app, wired and compressed",
    "Disk 492.32 of 994.66 GB free (49%)",
  ].join("\n"));
});

test("form: long in a wide sidebar, short below 260 px, bars in the rail below 160 px", () => {
  assert.equal(form(268), "long");
  assert.equal(form(260), "long");
  assert.equal(form(259), "short");
  assert.equal(form(160), "short");
  assert.equal(form(159), "bars");
  assert.equal(form(76), "bars");
});

console.log(`herdr-app vitals: ${cases} cases passed`);

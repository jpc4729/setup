// The data of the vitals sidebar line, with no UI and no herdr import, so that
// node can test it.
import { railed } from "./layout.js";

// One cheap command for all three: the cores and RAM size, the page counts,
// each process's recent CPU share, and the Data volume's space, in sections
// split by `--`. `top -l` would take a second. C numbers, so `ps` never prints 0,5.
export const SCRIPT = [
  "export LC_ALL=C",
  "/usr/sbin/sysctl -n hw.ncpu hw.memsize",
  "echo --",
  "/usr/bin/vm_stat",
  "echo --",
  "/bin/ps -A -o %cpu=",
  "echo --",
  "/bin/df -k /System/Volumes/Data",
].join("; ");

/** @param {string | undefined} s */
const num = (s) => (/^\d+(\.\d+)?$/.test(s ?? "") ? Number(s) : NaN);

// vm_stat's counts by name ("Pages wired down": 235650) and its page size.
/** @param {string} text */
function pages(text) {
  /** @type {Record<string, number>} */
  const count = {};
  for (const m of text.matchAll(/^"?([^":\n]+)"?:\s+(\d+)\.$/gm)) count[m[1]] = Number(m[2]);
  return { size: num(text.match(/page size of (\d+) bytes/)?.[1]), count };
}

// The output of SCRIPT as { cores, cpu, ram: { used, total }, disk: { free, total } }:
// cpu in percent, the rest in bytes; null when a section is missing or odd.
// CPU is the sum of the processes' shares over the cores, at most 100. RAM used
// is what Activity Monitor counts: app memory (anonymous less purgeable), wired
// and compressed pages.
/** @param {string} stdout */
export function parse(stdout) {
  const [sizes, vm, ps, df] = stdout.split(/^--$/m).map((s) => s.trim());
  if (df === undefined) return null;
  const [cores, memsize] = sizes.split("\n").map(num);
  const { size, count } = pages(vm);
  const shares = ps.split("\n").map((l) => num(l.trim()));
  const [, blocks, , available] = df.split("\n").at(-1).trim().split(/\s+/).map(num);
  const v = {
    cores,
    cpu: Math.min(100, shares.reduce((a, b) => a + b, 0) / cores),
    ram: {
      used: (count["Anonymous pages"] - count["Pages purgeable"] + count["Pages wired down"] + count["Pages occupied by compressor"]) * size,
      total: memsize,
    },
    disk: { free: available * 1024, total: blocks * 1024 },
  };
  const all = [cores, v.cpu, v.ram.used, v.ram.total, v.disk.free, v.disk.total];
  return all.every(Number.isFinite) && cores > 0 && memsize > 0 && blocks > 0 ? v : null;
}

// RAM in GB as Activity Monitor gives it (2^30 bytes), disk in GB as Finder
// gives it (10^9 bytes).
const GiB = 2 ** 30;
const GB = 1e9;
/** @param {number} bytes */
const diskGB = (bytes) => (bytes < 10 * GB ? (bytes / GB).toFixed(1) : String(Math.round(bytes / GB)));

/** @typedef {NonNullable<ReturnType<typeof parse>>} Reading */

// The line's three parts: each with its long and short text, its use from 0 to
// 1 for the rail's bar, and `warn` at high use: CPU or RAM at 90% and up, disk
// with less than 10% or 20 GB free.
/** @param {Reading} v */
export function parts(v) {
  const used = Math.round(v.ram.used / GiB);
  const total = Math.round(v.ram.total / GiB);
  const free = diskGB(v.disk.free);
  return [
    { key: "cpu", long: `CPU ${Math.round(v.cpu)}%`, short: `CPU ${Math.round(v.cpu)}%`, use: v.cpu / 100, warn: v.cpu >= 90 },
    { key: "ram", long: `RAM ${used}/${total} GB`, short: `RAM ${used}/${total}G`, use: v.ram.used / v.ram.total, warn: v.ram.used / v.ram.total >= 0.9 },
    { key: "disk", long: `Disk ${free} GB free`, short: `Disk ${free}G`, use: 1 - v.disk.free / v.disk.total, warn: v.disk.free / v.disk.total < 0.1 || v.disk.free < 20 * GB },
  ];
}

/** @param {number} x */
const pct = (x) => `${Math.round(x * 100)}%`;

// The tooltip: the exact numbers, one line each.
/** @param {Reading} v */
export const tip = (v) => [
  `CPU ${v.cpu.toFixed(1)}% of ${v.cores} cores`,
  `RAM ${(v.ram.used / GiB).toFixed(2)} of ${(v.ram.total / GiB).toFixed(2)} GB used (${pct(v.ram.used / v.ram.total)}): app, wired and compressed`,
  `Disk ${(v.disk.free / GB).toFixed(2)} of ${(v.disk.total / GB).toFixed(2)} GB free (${pct(v.disk.free / v.disk.total)})`,
].join("\n");

// The line's form for the sidebar's width in px: the long one in the default
// 268 px sidebar, the short one below 260 px, and in the rail, which the
// sidebar becomes below 200 px as repo-spaces' does, three bars.
/** @param {number} width */
export const form = (width) => (railed(width) ? "bars" : width < 260 ? "short" : "long");

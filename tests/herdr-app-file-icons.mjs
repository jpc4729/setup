#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

// Compare with the icons and colors that VS Code 1.151 shows, without needing VS Code.
const home = new URL("../herdr-app/", import.meta.url);
const { fileIcon } = await import(new URL("mods/repo-files/icons.js", home));
const { ICONS, ...tables } = await import(new URL("mods/repo-files/icons-data.js", home));

const FILES = [
  // Seti's exact names win over the extension.
  ["README.md", "info", "#519aba", "#498ba7"],
  ["tsconfig.json", "tsconfig", "#519aba", "#498ba7"],
  ["TODO.md", "todo", "#bfbfbf", "#202020"],
  // The longest extension wins.
  ["a.d.ts", "typescript", "#519aba", "#498ba7"],
  ["a.test.ts", "typescript", "#e37933", "#cc6d2e"],
  // Languages match an exact name, a pattern, then an extension.
  [".gitignore", "git", "#41535b", "#3b4b52"],
  ["Dockerfile", "docker", "#519aba", "#498ba7"],
  ["compose.prod.yaml", "docker", "#f55385", "#dd4b78"],
  ["ci.yaml", "yml", "#a074c4", "#9068b0"],
  ["notes.md", "markdown", "#519aba", "#498ba7"],
  ["x.PY", "python", "#519aba", "#498ba7"],
  ["main.rs", "rust", "#6d8086", "#627379"],
  ["run.sh", "shell", "#8dc149", "#7fae42"],
  // Unknown names get the default, also when they are names of object members.
  ["justfile", "default", "#d4d7d6", "#bfc2c1"],
  ["constructor", "default", "#d4d7d6", "#bfc2c1"],
  ["a.unknown", "default", "#d4d7d6", "#bfc2c1"],
];

for (const [name, icon, dark, light] of FILES) {
  await test(`${name} has VS Code's icon in dark and light`, () => {
    const path = `mods/repo-files/icons/${icon}.svg`;
    assert.deepEqual(fileIcon(name, true), { path, color: dark });
    assert.deepEqual(fileIcon(name, false), { path, color: light });
  });
}

await test("every name, extension and pattern has a known icon", () => {
  for (const [table, icons] of Object.entries(tables)) {
    assert.ok(icons.size, table);
    for (const [key, icon] of icons) assert.ok(ICONS.has(icon), `${table} ${key}: ${icon}`);
  }
});

await test("every icon has two colors and a drawable SVG, and no SVG is unused", () => {
  const files = new Set();
  for (const [icon, [file, ...colors]] of ICONS) {
    files.add(`${file}.svg`);
    assert.equal(colors.length, 2, icon);
    for (const color of colors) assert.match(color, /^#[0-9a-f]{6}$/, icon);
    const svg = readFileSync(new URL(`mods/repo-files/icons/${file}.svg`, home), "utf8");
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" [^<>]*viewBox="0 0 1000 1000"[^<>]*>\n  <!--[^<>]*-->\n  <path d="M[-\d ,MLHVQCZ]+Z" \/>\n<\/svg>\n$/, file);
  }
  const folder = readdirSync(new URL("mods/repo-files/icons/", home));
  assert.deepEqual(folder.filter((file) => file.endsWith(".svg")).sort(), [...files].sort());
  assert.ok(folder.includes("LICENSE"));
});

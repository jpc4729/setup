import { exec } from "herdr";

/** @import { ExecResult } from "herdr" */

// Git config -z gives "key\nvalue" records. A module's name can contain
// spaces and dots and can differ from the path where it is checked out.
/** @param {string} stdout */
const submoduleNames = (stdout) => stdout.split("\0").filter(Boolean)
  .map((record) => record.slice("submodule.".length, record.indexOf("\n") - ".path".length));

// test -e cannot distinguish a missing directory from a denied stat.
/** @param {string} dir */
async function missing(dir) {
  const result = await exec("python3", ["-IS", "-c", `import os, sys
try: os.lstat(sys.argv[1])
except FileNotFoundError: sys.exit(0)
sys.exit(1)`, dir]);
  return result.code === 0;
}

// Removal deletes the submodule repos even in a clean worktree. Include
// commits pinned by a parent when no remote has them. Each call reads all
// repos again so the engine can detect changes since the popup's review.
/**
 * @param {string} path
 * @param {string} gitDir
 * @param {(cwd: string, args: string[]) => Promise<ExecResult>} runGit
 * @param {(result: ExecResult, op: string, name?: string) => Error} error
 */
export async function unpushedSubmodules(path, gitDir, runGit, error) {
  /** @type {{name: string, dir: string}[]} */
  const repos = [];

  /** @param {string} parentDir @param {string[]} config @param {string} prefix */
  async function discover(parentDir, config, prefix) {
    const keys = await runGit(parentDir, ["--git-dir", parentDir, "config", ...config, "-z", "--get-regexp", "^submodule\\..*\\.path$"]);
    if (keys.code === 1 && !keys.stderr.trim()) return; // no .gitmodules or no submodules
    if (keys.code !== 0) throw error(keys, "config");
    for (const name of submoduleNames(keys.stdout)) {
      const dir = `${parentDir}/modules/${name}`;
      const probe = await runGit(parentDir, ["--git-dir", dir, "rev-parse", "--git-dir"]);
      if (probe.code !== 0) {
        if (await missing(dir)) continue; // never checked out
        throw error(probe, "rev-parse", name);
      }
      repos.push({ name: prefix + name, dir });
      const nested = await runGit(parentDir, ["--git-dir", dir, "ls-tree", "--full-tree", "HEAD", "--", ".gitmodules"]);
      if (nested.code !== 0) throw error(nested, "ls-tree", name);
      if (nested.stdout) await discover(dir, ["--blob", "HEAD:.gitmodules"], `${prefix + name}/`);
    }
  }

  await discover(gitDir, ["--file", `${path}/.gitmodules`], "");
  const submodules = [];
  for (const { name, dir } of repos) {
    const local = await runGit(gitDir, ["--git-dir", dir, "rev-list", "--all", "--not", "--remotes"]);
    if (local.code !== 0) throw error(local, "rev-list", name);
    const ids = local.stdout.split("\n").filter(Boolean).sort();
    if (ids.length) submodules.push({ name, ids });
  }
  return submodules;
}

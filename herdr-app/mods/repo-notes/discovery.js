import { exec, home } from "herdr";

/** @typedef {Awaited<ReturnType<typeof repository>>} Repository */
/** @typedef {{ path: string, label: string, current: boolean }} Worktree */

/** @param {string} cwd @param {...string} args */
const git = (cwd, ...args) => exec("env", ["LC_ALL=C", "git", ...args], { cwd });

// The branch button needs only the checkout. A Git error must never create
// a second note under a subfolder of that checkout.
/** @param {string} cwd */
export async function checkout(cwd) {
  const result = await git(cwd, "rev-parse", "--show-toplevel");
  if (result.code === 128 && /^fatal: not a git repository \(/.test(result.stderr)) return null;
  const path = result.stdout.replace(/\n$/, "");
  if (result.code !== 0 || !path.startsWith("/")) throw Error(result.stderr?.trim() || "No local checkout");
  return path;
}

/** @param {string} path */
const folder = (path) => path.split("/").pop() || "/";

/** @param {string} primary */
function repoName(primary) {
  const src = `${home()}/.local/src/`;
  const name = primary.startsWith(src) && primary.slice(src.length).split("/")[1];
  return name || folder(primary.replace(/\/?\.git$/, ""));
}

// Git lists the primary first, even when it is bare. Keep it as the repo
// identity and reserve absolute paths for the existing checkout notes.
/** @param {string} current */
export async function repository(current) {
  const { code, stdout, stderr } = await git(current, "worktree", "list", "--porcelain", "-z");
  if (code !== 0) throw Error(stderr?.trim() || "Cannot read the worktree list");
  if (!stdout.endsWith("\0\0")) throw Error("Incomplete worktree list");
  let primary = "";
  /** @type {Worktree[]} */
  const trees = [];
  for (const record of stdout.slice(0, -2).split("\0\0")) {
    const [root, ...fields] = record.split("\0");
    if (!root.startsWith("worktree /")) throw Error("Invalid path in worktree list");
    const path = root.slice("worktree ".length);
    if (!primary) primary = path;
    if (fields.includes("bare") || fields.some((field) => /^prunable( |$)/.test(field))) continue;
    const branch = fields.find((field) => field.startsWith("branch "))?.slice("branch ".length);
    const label = branch?.replace(/^refs\/heads\//, "") || folder(path);
    trees.push({ path, label, current: path === current });
  }
  if (!trees.some((tree) => tree.current)) throw Error("The worktree list does not include the current checkout");
  return { primary, key: `repo:${primary}`, name: repoName(primary), trees };
}

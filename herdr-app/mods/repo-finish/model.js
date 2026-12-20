/**
 * @typedef {{
 *   command: { name: string }, overlay: string, expires: number, path: string, branch: string,
 *   entries: { path: string, staged: boolean, untracked: boolean }[],
 *   files: number, staged: number, untracked: number, partial: boolean, all: boolean, ahead: number,
 *   upstream: string | null, remote: string | null, target: string | null, pushBlock: string | null, prBlock: string | null
 * }} ReviewProps
 */

// Herdr loads each mod separately. The test checks that the two copies
// of this rule in the review and in repo-spaces/finish.js stay identical.
/** @param {string} name */
export function finishBranchError(name) {
  if (typeof name !== "string" || !/^(feat|fix|refactor|perf|docs|test|build|ci|chore|exp)\/[a-z0-9]+(-[a-z0-9]+){1,4}$/.test(name) || name.split("/")[1].length > 40) {
    return "Use a branch like fix/keep-query with 2 to 5 lowercase words and a slug of at most 40 characters.";
  }
  return null;
}

/** @param {number} n */
export const files = (n) => `${n} ${n === 1 ? "file" : "files"}`;

/** @param {ReviewProps} p */
export function choices(p) {
  const none = !p.all ? "No changes after staging all files." : null;
  return [
    { id: "staged", label: "Commit staged", hint: files(p.staged), reason: p.staged ? null : "No staged changes." },
    { id: "push", label: "Commit all and push", hint: `${files(p.files)} → ${p.target}`, reason: none ?? p.pushBlock },
    { id: "pr", label: "Move to a new worktree and open a PR", hint: files(p.files), reason: none ?? p.prBlock },
  ];
}

// The button describes exactly the request it sends. A missing choice
// never selects another action, even if only one is available.
/** @param {ReviewProps} p @param {string} action @param {string} message @param {string} branch */
export function review(p, action, message, branch) {
  if (Date.now() >= p.expires) return { label: "Commit changes", error: "Review expired. Close this dialog and review the branch again." };
  const selected = choices(p).find((item) => item.id === action);
  if (!selected || selected.reason) {
    return { label: "Commit changes", detail: p.files ? "Choose what to commit." : "No changes to commit." };
  }
  const pr = action === "pr";
  const range = p.ahead ? ` and ${p.ahead} unpushed ${p.ahead === 1 ? "commit" : "commits"}` : "";
  const label = pr ? `Move, push and open PR into ${p.branch}` : `${selected.label} to ${p.branch}`;
  let detail = "Local only. Unstaged changes stay in this checkout.";
  if (pr) {
    detail = `Push to ${p.remote}/${branch || "…"} and open a PR into ${p.branch}.`
      + `\nIncludes untracked files${range}. This checkout stays on ${p.branch} with a stash backup.`;
  } else if (action === "push") {
    detail = `Push this commit${p.upstream ? range : " and any earlier local commits"} to ${p.target}. Includes untracked files.`;
    if (p.partial) detail += "\nGit saves the previous staged versions in a stash backup.";
  }
  const error = pr && branch && finishBranchError(branch) || (pr && branch === p.branch ? "Choose a different branch name." : null)
    || (/[\r\n\0]/.test(message) ? "Enter a one-line commit message." : null);
  const ready = message.trim() && !error && (!pr || branch);
  const request = ready ? { action, message: message.trim(), ...(pr ? { branch } : {}) } : null;
  return { label, detail, error, request };
}

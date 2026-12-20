// Start and Spaces load separately. Keep both copies identical.
// Keep only the GitHub owner and repo, never credentials in the URL.
/** @param {string} url */
export function githubRepo(url) {
  const match = url?.match(/^(?:git@github\.com:|(?:https|git):\/\/github\.com\/|ssh:\/\/git@(?:github\.com|ssh\.github\.com:443)\/)([\w-]+)\/([\w.-]+?)(?:\.git)?\/?$/i);
  if (!match || match[2] === "." || match[2] === "..") return null;
  return (match[1] + "/" + match[2]).toLowerCase();
}

// The tracking refs come from fetch. A PR on that repo can guard a push
// only if Git resolves every URL rewrite to one matching destination.
/** @param {typeof import("herdr").exec} exec @param {string} cwd @param {string} remote */
export async function githubRemote(exec, cwd, remote) {
  /** @param {string[]} flags */
  const resolve = async (...flags) => {
    const args = ["remote", "get-url", "--all", ...flags, "--", remote];
    const result = await exec("env", ["GIT_TERMINAL_PROMPT=0", "git", ...args], { cwd, timeout: 15_000 });
    const url = result.stdout.replace(/\n$/, "");
    return result.code === 0 && !url.includes("\n") ? githubRepo(url) : null;
  };
  try {
    const repo = await resolve();
    return repo && repo === await resolve("--push") ? repo : null;
  } catch { return null; }
}

// The data of the Accounts dialog, with no UI and no herdr import, so that
// node can test it. `workbench --list accounts` gives the accounts of each tool, their
// login state and the usage workbench saved, of any age. Times are in seconds.

/**
 * @typedef {Awaited<ReturnType<typeof import("herdr").knownAgents>>[number]} KnownAgent
 * @typedef {ReturnType<typeof usage>} Usage
 * @typedef {{fiveHour: Usage, week: Usage}} Windows
 * @typedef {{tool: string, id: string, home: string, missing?: boolean, connect?: false}} LoginTarget
 * @typedef {LoginTarget & Windows & {
 *   state: string, account: string, plan: string, saved: number | null, tried: number | null,
 *   shares: string, pools: (Windows & {label: string})[]
 * }} Account
 * @typedef {ReturnType<typeof sections>[number]} Section
 * @typedef {{tool: string, connect: true, state?: never, tried?: never}} ConnectRow
 * @typedef {Account | ConnectRow} CursorRow
 * @typedef {ReturnType<typeof loginStatus>} LoginStatus
 * @typedef {LoginStatus | "connected"} LoginResult
 * @typedef {ReturnType<typeof ageState> | "refreshing"} RefreshState
 */

// The tools the dialog shows, in its order, with their names. `noun` is what
// one login of the tool is: a Claude or Codex home, else an account. A tool
// with `connect` can have many homes, so its section ends with a connect row
// that makes a new ~/.<tool>-<name>, `placeholder` the name it suggests.
export const TOOLS = [
  { tool: "claude", name: "Claude Code", noun: "home", connect: { placeholder: "work" } },
  { tool: "codex", name: "Codex", noun: "home", connect: { placeholder: "work" } },
  { tool: "agy", name: "Antigravity", noun: "account" },
  { tool: "grok", name: "Grok", noun: "account" },
];

/** @param {string} s */
const number = (s) => (s && Number.isFinite(parseFloat(s)) ? parseFloat(s) : null);
/** @param {string} used @param {string} resets */
const usage = (used, resets) => ({ used: number(used), resets: number(resets) });
/** @type {Usage} */
const NONE = { used: null, resets: null };

// The accounts of `workbench --list accounts`, in its order. Its 14 tab-separated
// fields are tool, id, pool, home, state (ok, out, unreadable or empty before
// the first probe), account, plan, the 5-hour percent and reset, the weekly
// percent and reset, saved, tried and shares (another Claude home on the same
// account). Each gives { tool, id, home, state, account, plan, fiveHour, week,
// saved, tried, shares, pools }, with each window as { used, resets }. A line
// with a pool, as agy has Gemini and Claude/GPT, goes in `pools` of its
// account as { label, fiveHour, week }, and the account's own windows stay
// empty. An account that is not logged in shows no usage.
/** @param {string} tsv */
export function accounts(tsv) {
  /** @type {Account[]} */
  const list = [];
  for (const line of (tsv ?? "").split("\n")) {
    if (!line.trim()) continue;
    const [tool, id, pool, home, state, account, plan, fiveUsed, fiveResets, weekUsed, weekResets, saved, tried, shares] = line.split("\t");
    const out = state === "out";
    const windows = {
      fiveHour: out ? NONE : usage(fiveUsed, fiveResets),
      week: out ? NONE : usage(weekUsed, weekResets),
    };
    const last = list.at(-1);
    if (pool && last?.tool === tool && last.id === id) {
      last.pools.push({ label: pool, ...windows });
      continue;
    }
    list.push({
      tool, id, home: home ?? "", state: state ?? "", account: account ?? "", plan: plan ?? "",
      ...(pool ? { fiveHour: NONE, week: NONE } : windows),
      saved: number(saved), tried: number(tried), shares: shares ?? "",
      pools: pool ? [{ label: pool, ...windows }] : [],
    });
  }
  return list;
}

// The tools of TOOLS that knownAgents() reports installed, as a Set. The app
// knows claude and codex by key, and agy by the command that starts it.
/** @param {KnownAgent[]} agents */
export function installedTools(agents) {
  /** @param {string} tool */
  const installed = (tool) => agents.some((a) => (a.key === tool || a.run?.[0] === tool) && a.installed);
  return new Set(TOOLS.map((t) => t.tool).filter(installed));
}

// One section per tool that is `installed` (a Set, null while unknown) or has
// an account in `list`, in TOOLS order: { tool, name, noun, accounts }, with
// `accounts` null until `list` is read.
/** @param {Account[] | null} list @param {Set<string> | null} installed */
export function sections(list, installed) {
  return TOOLS.filter(({ tool }) => installed?.has(tool) || list?.some((a) => a.tool === tool))
    .map((s) => ({ ...s, accounts: list ? list.filter((a) => a.tool === s.tool) : null }));
}

// The rows the cursor moves through, in display order: every account, and
// after the accounts of a tool with `connect`, its connect row { tool, connect:
// true }, once the accounts are read.
/** @param {Section[]} shown @returns {CursorRow[]} */
export const cursorRows = (shown) => shown.flatMap((s) => {
  if (!s.accounts) return [];
  return s.connect ? [...s.accounts, { tool: s.tool, connect: true }] : s.accounts;
});

/** @param {CursorRow} a */
const needsAction = (a) => a.state === "out" || a.state === "unreadable";

// Where the cursor starts: the first account that needs action, as one that
// `loginOf(a)` says has an "expired" login, else the first account, else the
// first row.
/** @param {CursorRow[]} rows @param {(row: CursorRow) => LoginStatus} [loginOf] */
export function firstCursor(rows, loginOf = () => null) {
  const action = rows.findIndex((a) => needsAction(a) || loginOf(a) === "expired");
  return Math.max(0, action >= 0 ? action : rows.findIndex((a) => !a.connect));
}

/** @param {Account} a */
const loggedIn = (a) => !needsAction(a);

// The line of a section that has accounts but none logged in, else null.
/** @param {Section} section */
export function emptyNote({ name, noun, accounts: rows }) {
  if (!rows || rows.some(loggedIn)) return null;
  return `No ${name} ${noun} is logged in`;
}

// The row's key: an account's tool and id, or a connect row's tool and
// "/connect", which no id from a file name can hold.
/** @param {LoginTarget | ConnectRow} a */
export const keyOf = (a) => (a.connect === true ? `${a.tool}/connect` : `${a.tool}-${a.id}`);

// workbench probes an account at most once in this many seconds.
const REFRESH_EVERY = 300;
// Usage older than this many seconds shows a clock.
const STALE_AFTER = 900;
// A Claude probe touches its stamp before it runs, and workbench stops it after 22
// seconds: until then a try that has saved nothing yet may still be running.
const PROBE_LIMIT = 25;

// Whether `workbench --list accounts --refresh` probes the account: a Claude home
// that is logged in, a Codex home with an auth.json (workbench says out without
// one), agy and Grok.
/** @param {Account} a */
const probed = (a) => (a.tool === "claude" ? a.state === "ok" : a.tool !== "codex" || a.state !== "out");
/** @param {number | null} t @param {number} now */
const recent = (t, now) => t != null && now - t < REFRESH_EVERY;

// Whether workbench would probe `a` now: no save and no try in the last 5 minutes.
/** @param {Account} a @param {number} now */
export const due = (a, now) => probed(a) && !recent(a.saved, now) && !recent(a.tried, now);

// The seconds until the first account of `list` is due, 0 when one is, null
// when workbench probes none of them.
/** @param {Account[]} list @param {number} now */
export function nextDueIn(list, now) {
  const waits = list.filter(probed).map((a) => Math.max(0, Math.max(a.saved ?? -Infinity, a.tried ?? -Infinity) + REFRESH_EVERY - now));
  return waits.length ? Math.min(...waits) : null;
}

// The Refresh button's tooltip: what it would refresh, else when it can.
/** @param {Account[]} list @param {number} now */
export function refreshTip(list, now) {
  const wait = nextDueIn(list, now);
  if (wait === null) return "No account to refresh";
  if (wait === 0) return "Refresh the accounts not updated in the last 5 minutes (Ctrl-R)";
  return `All accounts updated in the last 5 minutes · next in ${Math.ceil(wait / 60)} min`;
}

// The age cell's mark: "failed" when the last try, done by now, saved no
// usage, "stale" past 15 minutes, else "fresh". `ended` says that the refresh
// that tried it has ended, so its try is done.
/** @param {Account} a @param {number} now */
export function ageState(a, now, ended = false) {
  if (!probed(a)) return "fresh";
  const done = ended || now - a.tried > PROBE_LIMIT;
  if (a.tried != null && done && (a.saved == null || a.tried > a.saved)) return "failed";
  return a.saved != null && now - a.saved > STALE_AFTER ? "stale" : "fresh";
}

// The tooltip of a failed refresh, with its `reason` when known.
/** @param {Pick<Account, "saved">} a @param {number} now */
export function failTip(a, now, reason = "the last try got no usage") {
  const age = ageText(a.saved, now);
  const shown = a.saved == null ? "No usage saved yet." : `Showing data from ${age === "now" ? "just now" : `${age} ago`}.`;
  return `Couldn't refresh usage: ${reason}. ${shown}`;
}

/** @param {number | null} used */
export const nearLimit = (used) => used != null && used >= 90;

/** @param {number | null} used */
export const percentText = (used) => (used == null ? "–" : `${Math.round(used)}%`);

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAY = 86400;

// The hours and minutes until `resets`, at least one minute.
/** @param {number} resets @param {number} now */
function until(resets, now) {
  const minutes = Math.max(1, Math.ceil((resets - now) / 60));
  return { h: Math.floor(minutes / 60), m: minutes % 60 };
}

// When the window resets: empty when unknown, "reset" once passed, "2h 10m"
// within a day, else the local weekday and time, "Tue 09:00".
/** @param {number | null} resets @param {number} now */
export function resetText(resets, now) {
  if (resets == null) return "";
  if (resets <= now) return "reset";
  if (resets - now < DAY) {
    const { h, m } = until(resets, now);
    return [h && `${h}h`, m && `${m}m`].filter(Boolean).join(" ");
  }
  const d = new Date(resets * 1000);
  return `${DAYS[d.getDay()]} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

// The age of the usage that workbench saved at `saved`: now, 4m, 2h or 3d.
/** @param {number | null} saved @param {number} now */
export function ageText(saved, now) {
  if (saved == null) return "–";
  const s = Math.max(0, now - saved);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < DAY) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / DAY)}d`;
}

/** @param {string} path @param {string} homeDir */
const tilde = (path, homeDir) => (path.startsWith(`${homeDir}/`) ? `~${path.slice(homeDir.length)}` : path);

// The row's second line: its account and plan, or what keeps it from showing them.
// Claude Code keeps the account of ~/.claude in ~/.claude.json.
/** @param {Account} a @param {string} homeDir @param {LoginResult} [login] */
export function detailLine(a, homeDir, login = null) {
  if (!a.state && !login) return "Login unknown";
  if (login === "expired" && !a.account) return "Not logged in";
  if (a.state === "out") return "Not logged in";
  if (a.state === "unreadable") return `Can't read ${a.id === "default" ? "~/.claude.json" : `${tilde(a.home, homeDir)}/.claude.json`}`;
  return [a.account || "Logged in", a.plan].filter(Boolean).join(" · ");
}

/** @param {Account} a */
export const shareNote = (a) => (a.shares ? `Same account as ${a.shares}: these homes share limits.` : null);

// The tooltip of an empty usage cell `w` of `a`, where it needs one.
/** @param {Account} a @param {Usage} w */
export function missingTip(a, w) {
  if (a.tool !== "grok" || a.state !== "ok" || w.used != null || w.resets != null) return null;
  return "Grok reports no 5-hour or weekly limit";
}

/** @param {number} n @param {string} unit */
const count = (n, unit) => `${n} ${unit}${n === 1 ? "" : "s"}`;

/** @param {number} resets @param {number} now */
function spokenReset(resets, now) {
  if (resets <= now) return "reset";
  if (resets - now < DAY) {
    const { h, m } = until(resets, now);
    return `resets in ${[h && count(h, "hour"), m && count(m, "minute")].filter(Boolean).join(" ")}`;
  }
  const d = new Date(resets * 1000);
  return `resets ${DAY_NAMES[d.getDay()]} ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** @param {string} title @param {Usage} w @param {number} now */
function spokenWindow(title, w, now) {
  if (w.used == null && w.resets == null) return `${title} unknown.`;
  const parts = [`${title} ${w.used == null ? "unknown" : `${Math.round(w.used)} percent`}`];
  if (nearLimit(w.used)) parts.push("near the limit");
  if (w.resets != null) parts.push(spokenReset(w.resets, now));
  return `${parts.join(", ")}.`;
}

/** @param {number | null} saved @param {number} now */
function spokenAge(saved, now) {
  if (saved == null) return "Never updated.";
  const s = Math.max(0, now - saved);
  if (s < 60) return "Updated just now.";
  if (s < 3600) return `Updated ${count(Math.floor(s / 60), "minute")} ago.`;
  if (s < DAY) return `Updated ${count(Math.floor(s / 3600), "hour")} ago.`;
  return `Updated ${count(Math.floor(s / DAY), "day")} ago.`;
}

/** @type {Partial<Record<RefreshState | LoginResult, string>>} */
const SPOKEN = { refreshing: "Refreshing.", failed: "Couldn't refresh usage.", expired: "Login expired.", connected: "Connected." };

// What a screen reader announces for the account row `a` of the tool `name`,
// with its refresh and the result of the latest login check, if any.
/**
 * @param {Account} a @param {string} name @param {number} now @param {string} homeDir
 * @param {{refresh?: RefreshState, login?: LoginResult}} [status]
 */
export function rowLabel(a, name, now, homeDir, { refresh = null, login = null } = {}) {
  const head = `${name}, ${a.id}, ${detailLine(a, homeDir, login).replace(" · ", ", ")}.`;
  if (needsAction(a)) return head;
  const windows = a.pools.length
    ? a.pools.flatMap((p) => [spokenWindow(`${p.label} 5-hour`, p.fiveHour, now), spokenWindow(`${p.label} week`, p.week, now)])
    : [spokenWindow("5-hour", a.fiveHour, now), spokenWindow("Week", a.week, now)];
  return [head, ...windows, spokenAge(a.saved, now), SPOKEN[refresh], SPOKEN[login], shareNote(a)].filter(Boolean).join(" ");
}

// The row's action: "login" when it is not logged in, "relogin" when its
// `login`, from loginStatus, has "expired", else null.
/** @param {Account} a @param {LoginStatus} login */
export function actionOf(a, login) {
  if (a.state === "out") return "login";
  if (a.state !== "unreadable" && login === "expired") return "relogin";
  return null;
}

// The button text of the action and what a screen reader announces for it.
/** @param {ReturnType<typeof actionOf>} action @param {Account} a @param {string} name */
export function actionLabel(action, a, name) {
  const text = action === "relogin" ? "Log in again" : "Log in";
  return [text, `${text} to ${a.id}, ${name}`];
}

// The command that asks the tool, in the account's home, whether `a` is
// logged in: the `wrapper`, login.sh, in its --status mode. The tool reads
// its own login: the dialog never reads auth.json, the Keychain or a token.
/** @param {Account} a @param {string} wrapper */
export const statusArgv = (a, wrapper) => ["bash", wrapper, "--status", a.tool, a.id, a.home];

// The login of an account from the exit code of statusArgv: "ok", "expired"
// when the tool says plainly that it is not logged in, as Claude's loggedIn
// false or a loginExpiresAt in the past, Codex's "Not logged in", agy's exit 1
// or Grok's isAuthenticated false, else null for an unclear answer.
/** @param {number} code */
export const loginStatus = (code) => (code === 0 ? "ok" : code === 1 ? "expired" : null);

/** @param {string} text @returns {Record<string, unknown> | null} */
const json = (text) => {
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
};

// The space.new arguments that log `a` in: a space named for the account, in
// its home (agy and Grok have none, and login.sh has yet to make or set up a
// `missing` one, so the user's), running the `wrapper`, login.sh, with
// --connect for a `missing` one, and the account's tool, id and home.
/** @param {LoginTarget} a @param {string} wrapper @param {string} homeDir */
export function loginSpace(a, wrapper, homeDir) {
  const folder = a.home && !a.missing ? a.home : homeDir;
  const argv = ["bash", wrapper, ...(a.missing ? ["--connect"] : []), a.tool, a.id, a.home];
  return { name: `Log in · ${a.id}`, folder, machine: "", argv };
}

// The account that connecting `name` for `tool` makes, as workbench names it: the
// Claude home ~/.claude-<name> is the profile <name>, the Codex home
// ~/.codex-<name> the account codex-<name>. Claude keys its login to the exact
// spelling of the home, so it is $HOME/.claude-<name>, as workbench starts it.
/** @param {string} tool @param {string} name @param {string} homeDir */
export function newAccount(tool, name, homeDir) {
  return { tool, id: tool === "claude" ? name : `codex-${name}`, home: `${homeDir}/.${tool}-${name}`, missing: true };
}

const NAME = /^[a-z0-9][a-z0-9_-]{0,31}$/;
// workbench's own options, which a profile named like them cannot use as --<name>.
const WORKBENCH_OPTIONS = ["here", "list", "start", "session", "config"];
// Claude Code's long options, which workbench passes on, but reads as the profile
// ~/.claude-<name> when that folder exists: from `claude --help` of Claude Code
// 2.1.353.
const CLAUDE_OPTIONS = [
  "add-dir", "agent", "agents", "all", "allow-account-switch", "allow-dangerously-skip-permissions", "allowed", "allowed-tools",
  "append-system-prompt", "autocompact", "ax-screen-reader", "background", "bare", "betas", "bg", "brief", "chrome", "cloud",
  "continue", "dangerously-skip-permissions", "debug", "debug-file", "desktop", "disable-slash-commands", "disallowed",
  "disallowed-tools", "effort", "environment", "exclude-dynamic-system-prompt-sections", "fallback-model", "file", "fork-session",
  "forward-subagent-text", "from-pr", "help", "ide", "include-hook-events", "include-partial-messages", "input-format",
  "json-schema", "max-budget-usd", "mcp-config", "model", "name", "no-chrome", "no-session-persistence", "output-format",
  "permission-mode", "permission-prompt-tool", "permission-prompts", "plugin-dir", "plugin-url", "print", "prompt-suggestions",
  "remote-control", "remote-control-session-name-prefix", "replay-user-messages", "restricted", "resume", "safe-mode",
  "session-id", "setting-sources", "settings", "strict-mcp-config", "system-prompt", "system-prompt-snapshot", "teleport", "tmux",
  "tools", "verbose", "version", "worktree",
];

// Why `name`, not empty, cannot name a new home of `tool`, else null. workbench takes
// --codex, --agy and --codex-<name> for those tools when no Claude home has
// that name, so a Claude home named like them would hide their rows in workbench.
/** @param {string} tool @param {string} name */
export function nameError(tool, name) {
  if (!NAME.test(name)) return "Use up to 32 lowercase letters, digits, - or _. Start with a letter or digit.";
  if (tool !== "claude") return null;
  if (name === "default") return "default is your ~/.claude home.";
  const hidden = name === "agy" ? "agy" : name === "codex" || name.startsWith("codex-") ? "codex" : null;
  if (hidden) return `A Claude home with this name would hide the ${TOOLS.find((t) => t.tool === hidden).name} row in workbench.`;
  if (WORKBENCH_OPTIONS.includes(name)) return `workbench uses --${name} as an option; pick another name.`;
  if (CLAUDE_OPTIONS.includes(name)) return `Claude Code uses --${name} as an option; pick another name.`;
  return null;
}

// The row of `list` for the new account `a`, else null. macOS folder names
// ignore case, so ~/.codex-work is ~/.codex-Work. An existing home with no row
// connects, and login.sh decides whether to set it up.
/** @param {LoginTarget} a @param {Account[]} list */
export const listedRow = (a, list) => list.find((r) => keyOf(r).toLowerCase() === keyOf(a).toLowerCase()) ?? null;

// The message of a new account whose home `row` already lists.
/** @param {Account} row @param {string} homeDir */
export const existsNote = (row, homeDir) => `${tilde(row.home, homeDir)} already exists. Use Log in on its row.`;

// A login started this long ago, in seconds, no longer marks its row.
const CONNECTING_FOR = 1800;

// The account of `list` that the saved `entry`, the JSON { tool, id, at } of a
// login started from the dialog, names, while it is recent, else null.
/** @param {string | null} entry @param {Account[]} list @param {number} now */
export function connecting(entry, list, now) {
  const c = json(entry ?? "");
  if (!c || typeof c.at !== "number" || now - c.at > CONNECTING_FOR) return null;
  return list.find((a) => a.tool === c.tool && a.id === c.id) ?? null;
}

# claude

Claude Code's home. `./install.sh` copies this folder into `~/.claude` and merges `settings.json`. This README and `WORKFLOWS.md` stay in the repo. Edit here, never in `~/.claude`, then run `./install.sh` again.

The idea: fast while building, strict before done. Every task ends with the full test suite and one `reviewer`, except a typo or comment fix, and a `verifier` also runs with a plan or when a mistake costs much. Hard limits live in settings, such as deny rules, not in more text.

## Use it

- [`WORKFLOWS.md`](WORKFLOWS.md): the flow, the words and commands to type, and prompts to copy. Ask plainly; Claude runs one flow for every task and skips the steps a small task does not need.
- Choose the model when the session starts. A model switch sends the whole conversation again at the cache-write price; an `/effort` change does not. When the status line shows `cache expired` or `cache cold`, the next message does the same.
- For a hard task, such as a major refactor, a migration or a deep investigation, start the session on Fable 5.2, not on Opus 5.5 with `/effort xhigh`. A switch from Fable 5.2 to another model also drops Fable's reasoning.

## Files

- `CLAUDE.md`: the rules for the main session. One short core, because less text means better adherence.
- `settings.json`: merged into `~/.claude/settings.json` by `install.sh`. Repo keys win, and Claude Code keeps the keys it writes.
- `agents/`: `scout`, `verifier`, `worker`, `planner`, `clerk`, `researcher`, `reviewer` and `browser`.
- `hooks/`: `nested-agents.sh` lets a subagent start only a `clerk` or a `browser`, only the main session start an agent on Fable, with a reason, and no call give the `planner` a model or effort override, `bash-reads.sh` refuses a file read through `cat`, `sed`, `head`, `tail` or `nl`, as a nudge that needs `perl` and whose header lists the ways past, `plan-tickets.sh` shows you the plan path and tickets when a `planner` returns, and `worker-report.sh` sends a `worker` report back once when its first line does not start with `Done`, `Partly done`, `Blocked` or `Answer:`.
- `mods/worklog/`, off: a mod that draws a live tree of the main session's prompts, decisions, edits, commands and subagents in a pane beside the chat. `/worklog` opens it, `/worklog history` lists the last 5 sessions in the pane, and `/worklog <id>` shows one. The model logs decisions and findings with `mcp__worklog__record`: no system-prompt text, about 110 tokens of tool schema, and no command output in its context. Headless runs record nothing. To turn it on, add `"CLAUDE_CODE_PLUGIN_DIRS": "~/.claude/mods/worklog"` to `env` in `settings.json`, and take `.env.CLAUDE_CODE_PLUGIN_DIRS` out of `claude_drop` in `install.sh`.
- `statusline-command.sh`: the status line. Profile, folder, branch, model, running subagents by type and model, tokens, rate limits, prompt cache, diff and age in one line. Each part stays dim until it needs you.
- [`../bin/scratch`](../bin/scratch), installed in `~/.local/bin`: `scratch <slug>` makes and prints a new task folder, `/tmp/agents/<owner>/<repo>/<slug>.XXXXXX`, for the scratch files of an agent.
- [`../bin/quiet`](../bin/quiet), installed in `~/.local/bin`: `quiet <command>` prints one line on a pass and the full output on a failure, to save context.

## The rules, in short

- Senior quality in the fewest steps: correct first, then fast.
- The codebase is Claude's own, an idea from Anthropic's Fable 5.2 guide: Claude merges the code that a change would repeat, fixes bugs in the code it touches unless a user or another caller can depend on one, keeps every other behavior and names each change past the task. Product behavior, scope, priority and spend stay your choice.
- One flow for every task: understand, plan, build, check, review once, report. A small task skips the plan, and Claude builds it itself. With a plan, a fresh `worker` builds each ticket, and tickets that share no file and wait for no open ticket run at the same time. Each worker gets a decision or a failed check back once in the same session, and Claude writes a `Result:` line under each done ticket, so the plan holds the state of the work. One `reviewer` hunts for defects in the whole diff and checks the fixes once, and with a plan or a costly change one `verifier` also checks it. A subagent starts fresh with a brief, and a fork is only for side research.
- Claude asks only what the facts cannot settle, in one round with its picks, and goes on. It waits only when a wrong pick is costly and hard to undo.
- One review and one fix round, never a score or a loop. When the last review still finds a defect, the report says so first and does not call the work done. One task a session: Claude tells you to `/clear` between unrelated tasks. After a compaction, it reads the plan file and the changed files again and goes on.
- Claude reads the change before it runs anything. Checks run through `quiet`, only on the changed files, and on the whole repo only when the change can break code outside them. At the end, the repo's full test suite runs, as its CI runs it.
- Tests follow the repo's rule. When the repo has none, Claude adds a test for each bug fix and each new branch of logic, where the repo keeps tests of that kind.
- Claude does each step itself, also outside the repo, and stops for you only at a critical step: data that nothing can bring back, money, a production or shared system, something sent as you, credentials or access, or what only you have, such as a password or a 2FA code. A status note goes with the next action, not in a turn of its own.
- Replies are in STE. Findings come ranked, each with evidence.
- Markdown has only plain sentences, headings, lists, links and code. No bold.
- Git: reads are free. A git write or a new pull request runs only when you ask for it. One ask to commit or push covers a run of work, and each other write needs its own ask. Claude changes the branch in the session's folder or makes a worktree only when you ask. Agents and subagents work in that folder and branch, and Claude tells you when work needs its own branch.

## Agents

- `scout` (Opus 5.5, `medium`): maps what exists, and returns facts, checks, open decisions and risks, or `CLEAR:`. Read-only. It runs at `medium` because reading is cheap, so speed matters more.
- `verifier` (Opus 5.5, `xhigh`): checks finished work claim by claim, such as code, an analysis, a plan or a number, quickly, the same way each run and with no bias to find problems. It reports scope gaps as `MISSING`, `EXTRA` or `WRONG`, and has no Edit or Write tool. A missed failure costs more than tokens. The main session starts it on Opus 5.5, or on Fable 5.2 for a reason in the Fable rule of `CLAUDE.md`, and "two models" adds a second one on Fable 5.2, so a different model also checks the work. It follows a repo's `.claude/skills/verify/` recipe, which `/verify-setup` writes.
- `worker` (Opus 5.5, `high`): does the work that Claude delegates, in place of `general-purpose`: research, code search, multi-step tasks and code changes. It knows where to find the repo's coding rules, so a brief does not repeat them. It runs a git write or opens the pull request when the brief says that you asked for it.
- `planner` (Fable 5.2, `high`): writes or revises one plan of tickets in `~/.local/state/plans/<repo>/`, when the work needs more than one ticket. A fresh `worker` builds each ticket. The file is outside the repo, so nothing commits it. Each ticket fits one fresh session, so the plan has no session owner. It always runs on Fable 5.2, because a bad plan multiplies work.
- `clerk` (Haiku 5.5, `high`): does one narrow task that the parent checks, such as a summary, a list, a count or a change the brief spells out. Several run at once. It costs at least 20 times less than Opus 5.5 for a prompt up to 100K tokens, and at least 4 times less above that, and it is the fastest model. It is weaker at agentic coding, so it gets no judgment, design or review. At `low`, Haiku more often skips a search or stops early.
- `researcher` (Opus 5.5, `high`): answers one question from the web and current docs, and gives each fact with its URL and the date of the source. Read-only, with no code in the repo.
- `reviewer` (Opus 5.5, `high`): finds the defects in a diff or an area of code, most severe first, each with the input or state that breaks it and its evidence. It does not fix. Unlike `verifier`, it starts from no list of claims.
- `browser` (Sonnet 5.5, `high`): checks a web page or app in a real browser with the `agent-browser` CLI, and gives `PASS` or `FAIL` for each expected result with a screenshot. It changes no code.

How they work together:

- All eight set `omitClaudeMd: true`, because main-session rules such as "run the checks" or "ask me" would fight their jobs. Each reads the repo's `AGENTS.md` and `CLAUDE.md` itself, except `clerk`, `researcher` and `browser`, whose brief is all their context.
- None sets `maxTurns`, so each runs until its task is done.
- `scout`, `planner` and `reviewer` can start a `clerk`, and `worker` and `verifier` a `clerk` or a `browser`, with no round trip to the main session. `hooks/nested-agents.sh` refuses any other agent type and any `model` override from them, because Claude Code ignores the type list in `Agent(...)` in subagent frontmatter. A `clerk`, `researcher` or `browser` starts nothing, and `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH=2` stops a deeper chain.
- `scout`, `verifier`, `reviewer`, `researcher` and `browser` have no Edit or Write tool. `scout`, `verifier` and `reviewer` tell their clerks to change nothing: `scout` maps before you choose, and `verifier` and `reviewer` must not fix what they judge.
- Each prompt follows the style of the built-in `general-purpose` prompt: an opening paragraph, then plain labeled lists such as `Your strengths:` and `Guidelines:`.

## Settings

- Permissions: `acceptEdits`, plus an allow list for git reads, `git add`, `shellcheck`, `shfmt` and `zsh -n`. Other commands ask first. Each risky git write is on the ask list, so it asks even when the allow list names it.
- Models: only Fable 5.2, Opus 5.5, Sonnet 5.5 and Haiku 5.5 (`enforceAvailableModels`). The default is `claude-opus-5-5[1m]`. Fable 5.2 costs more than Opus 5.5 and takes longer turns, so a subagent gets it as a `model` override only with a reason from the Fable rule in `CLAUDE.md`, such as your ask. Any other agent with no model of its own, such as `general-purpose`, runs on Opus 5.5 (`CLAUDE_CODE_SUBAGENT_MODEL`). The variable does not change a fork, Explore or Plan.
- Effort: `high` on each model, so the main session runs `high`. On Anthropic's SWE-bench Pro run, Opus 5.5 at `xhigh` scored about 1.4 points above `high`, at 2.5 times the cost, and Anthropic says to test Fable 5.2 before Opus 5.5 past `high`. Each agent's `effort` frontmatter outranks these: `planner` and `worker` run at `high`, `verifier` at `xhigh`, and `scout` at `medium`, to move its balance toward speed. `worker` runs at `high` because it writes most of the code, and a bug that reaches a pull request costs more than its time. A Fable override passes `effort: medium`, which outranks the frontmatter; the hook refuses any override on `planner`. `verifier` runs at `xhigh` by your choice: it is the quality gate, and a missed failure costs more than its time. The cost is real: at `xhigh`, most agent time was model time (64% for `worker`, 89% for `verifier`, 98% for `planner`), with a median of about 15 minutes a run, over about 450 runs in October 2026. So `worker` and `planner` stay at `high`. At `xhigh`, Fable 5.2 starts subagents to review its own work, Sonnet can start its own review rounds, sometimes with reviewer subagents, and Haiku can end a turn with no visible text.
- Refusals: a request that a safety classifier flags ends with a refusal. Its fallback models (Opus 4.8, Opus 5 and Sonnet 5) are not in the list, so Claude Code does not switch.
- Advisor: off. With Opus 5.5 as the main model it was Opus advising Opus: no stronger model, but 18 to 30% of model time, at about 2 minutes a call.
- Context: compaction in a 400K window of the 1M (`autoCompactWindow`). Haiku 5.5 gets a 100K window and compacts near 67K, so its requests mostly stay under 100K tokens. Above that, every Haiku price is 5 times higher.
- Skills: unused bundled skills are off (`skillOverrides`), so their descriptions use no context. The skills set to `user-invocable-only` run only when you type their name. The skills set to `name-only` put only their name in the context, and the model can still start them. `workflowSizeGuideline: small`.
- Git: the ask list makes you approve each reset, branch switch, rebase, amend, stash, worktree command, history rewrite, tag and ref delete, force and delete push, forced fetch, `pull --rebase`, and each `wt` and `gh` command that changes or deletes a branch, a repo or a release, also after a global option such as `git -C`. It prompts also in `bypassPermissions` mode, and `dontAsk` mode and a `-p` run refuse these commands. `EnterWorktree`, worktree isolation (`Agent(isolation:worktree)`) and cloud isolation stay denied, so every subagent works in your folder and branch. It does not catch combined short flags such as `-uf`, a delete push written `origin :branch`, or shortened options such as `--amen`. With a global option first, a commit message or path that contains a listed word asks too. `GIT_EDITOR=true`, so git never waits for an editor. `includeGitInstructions: false`, because `CLAUDE.md` holds the git rules. `attribution` is empty, so commits get no Claude trailer.
- Prompt cache: Claude Code's defaults, on purpose. The main session gets a 1-hour cache on a subscription within plan usage. Subagents get 5 minutes, because they send a request every few seconds. A 1-hour cache on `verifier` pays only if most of its runs resume 5 to 60 minutes later. Tool search is on, so MCP tools load only when Claude needs one, and a server that connects during a session does not reset the cache.
- Quiet and private: Concise output style. No spinner tips, feedback survey or error reports. No claude.ai connectors or skill sync, no Gmail, Calendar or Drive MCP, and no remote control. Auto memory is off, so what Claude knows is in files you can read.
- History: Claude Code's default of 30 days. Older transcripts, checkpoints and plans are deleted at startup.
- Real edits: `CLAUDE_CODE_THRIFTY_SONIC=0`, so Claude edits with Edit and Write, not `sed`. The docs do not list this switch. It turns off the `tengu_thrifty_sonic` test, as read in the 2.1.293 binary and still present in 2.1.323, so check it again after an update.
- Plugins: context7 for current library docs, TypeScript, Rust and Swift LSP, Paper for design, and you-should-know, a side agent that flags what you might miss.

## Change it

1. Edit the files here. Run `./install.sh -n` to see what changes, then `./install.sh`.
2. A key you delete from `settings.json` stays in the live file. Delete it there too. `install.sh` deletes only the keys this repo dropped: `advisorModel`, `cleanupPeriodDays`, `env.CLAUDE_CODE_AUTO_COMPACT_WINDOW`, `env.CLAUDE_CODE_PLUGIN_DIRS` and the old hooks.
3. `install.sh` never deletes a file. Remove a file the repo dropped by hand, such as `~/.claude/hooks/session-plans.sh` and `~/.claude/hooks/verifier-report.sh`.

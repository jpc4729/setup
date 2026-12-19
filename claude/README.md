# claude

Claude Code's home. `./install.sh` copies this folder into `~/.claude` and merges `settings.json`. This README and `WORKFLOWS.md` stay in the repo. Edit here, never in `~/.claude`, then run `./install.sh` again.

Claude checks answers against their sources, runs the full CI test suite for code changes and chooses the review by risk and size.

## Use it

- See [`WORKFLOWS.md`](WORKFLOWS.md) for the steps, commands and prompts to copy.
- Choose the model when the session starts. A model switch sends the whole conversation again at the cache-write price; an `/effort` change does not. When the status line shows `cache expired` or `cache cold`, the next message does the same.
- For a hard task, such as a major refactor, a migration or a deep investigation, start the session on Fable 5.2, not on Opus 5.5 with `/effort xhigh`. A switch from Fable 5.2 to another model also drops Fable's reasoning.

## Files

- [`CLAUDE.md`](CLAUDE.md) sets the main session rules for decisions, checks, subagents, replies and Git.
- `settings.json`: merged into `~/.claude/settings.json` by `install.sh`. Repo keys win, and Claude Code keeps the keys it writes.
- Claude Code, Codex and Grok read [`~/.claude/plan-build.md`](plan-build.md) only when building a plan and [`~/.claude/review.md`](review.md) only for independent review or verification. Only Claude Code uses the last section of the review guide.
- `agents/` contains `scout`, `verifier`, `worker`, `planner`, `clerk`, `researcher`, `designer`, `reviewer` and `browser`.
- `mods/worklog/`, off: a mod that draws a live tree of the main session's prompts, decisions, edits, commands and subagents in a pane beside the chat. `/worklog` opens it, `/worklog history` lists the last 5 sessions in the pane, and `/worklog <id>` shows one. The model logs decisions and findings with `mcp__worklog__record`: no system-prompt text, about 110 tokens of tool schema, and no command output in its context. Headless runs record nothing. To turn it on, add `"CLAUDE_CODE_PLUGIN_DIRS": "~/.claude/mods/worklog"` to `env` in `settings.json`, and take `.env.CLAUDE_CODE_PLUGIN_DIRS` out of `claude_drop` in `install.sh`.
- `statusline-command.sh`: the status line. Profile, folder, branch, model, running subagents by type and model, tokens, rate limits, prompt cache, diff and age in one line. Each part stays dim until it needs you.
- [`../bin/scratch`](../bin/scratch), installed in `~/.local/bin`: `scratch <slug>` makes and prints a new task folder, `/tmp/agents/<owner>/<repo>/<slug>.XXXXXX`, for the scratch files of an agent.
- [`../bin/quiet`](../bin/quiet), installed in `~/.local/bin`: `quiet <command>` prints one line on a pass and the full output on a failure, to save context.

## The rules, in short

- You decide product behavior, scope, priority and spend. Claude owns the implementation, checks callers before removing code and leaves unrelated bugs alone.
- Claude and its workers make routine, reversible choices. Claude asks only for missing approval, a step only you can take or an important decision only you can make with no safe default. It groups related questions and keeps working on independent steps. Silence never counts as approval.
- Claude does simple work itself, even across files, unless you ask for workers. It plans complex work when each part must pass before the next. If the planner returns `NO PLAN:`, Claude treats the single task as simple work. Otherwise it assigns one `worker` per ready, open ticket. It skips completed tickets on resume. Claude sends decisions and failed checks to the same worker and records each completed ticket's `Result:`. After compaction it rereads the build guide, the plan and the changed files.
- The main session chooses native subagents for short tasks and specialists. It favors the [Workbench skill](../skills/my-skills/workbench/SKILL.md) for large independent tasks in separate Herdr terminals. Ask it to `trigger parallel workbench subagents` to start ready, independent tasks together and queue the rest until slots open. When Workbench is unavailable, Claude reports the fallback and uses native workers unless you require Workbench.
- The main session can run up to 3 live Workbench workers or reviewers directly across all runs. Each can run 1 live Workbench child. The child cannot start another Workbench agent. The main session and both levels can use native subagents as needed under their tool rules. Native subagents do not count toward Workbench limits.
- Claude investigates failures and continues while the evidence supports a safe next step. A worker needs new evidence to repeat a failed approach. A fresh `planner` revises open tickets if the approach must change.
- Claude reads the diff and runs the smallest check for what it cannot prove by reading. It uses `quiet` for checks and limits lint, format and type checks to changed files unless the change could break other code.
- Tests follow the repo's rule. When the repo has none, Claude adds a test for each bug fix and each new branch of logic, where the repo keeps tests of that kind.
- Claude always reviews the whole task diff. If you request a commit, the review comes first. Planned changes and changes to schemas, stored data, money, login, permissions, concurrency or an API others use get a deep `reviewer` and a `verifier` at any size. Otherwise a typo or comment fix, or a change of at most 2 files and 30 lines total, needs only Claude's own review. Other changes get one `reviewer`.
- Reviewers and verifiers inspect the commit, branch, patch or working tree you name. Claude reproduces bugs and checks design findings against the source before fixing them. Each agent that raised a concern checks the fixes once. If a defect or a `not ready` verdict remains, the report leads with it and leaves the work open.
- Claude needs approval before irreversible data loss, spending money or paid quota, changing production or shared systems, sending or publishing as you, or changing credentials, keys or access.
- Replies use ASD-STE100 Simplified Technical English. Claude asks one short question per decision. It puts its choice first, marks it `(recommended)` and gives the reason and effect in one sentence. Findings come in order of importance, each with evidence.
- Git writes, new pull requests and worktree moves and removals need your explicit request. Unless you say where to work, Claude decides from the size of a task whether it needs a new worktree, with no request. Claude never changes the branch of a checkout, even at your request, and uses or makes the worktree of the other branch. A request to commit or push covers repeats of that action during the task. Claude silently skips unrequested actions. Removing a worktree keeps the local branch unless you also request its deletion.

## Agents

- `scout` (Opus 5.5, `medium`): maps what exists, and returns facts, checks, open decisions and risks, or `CLEAR:`. Read-only. It runs at `medium` because reading is cheap, so speed matters more.
- `verifier` (Opus 5.5, `xhigh`): checks finished work claim by claim, such as code, an analysis, a plan or a number, with no bias to find problems. It reports scope gaps as `MISSING`, `EXTRA` or `WRONG` and leaves files unchanged. The default is Opus 5.5. The Fable rule in `CLAUDE.md` allows an override. With `two models`, one verifier runs on Opus 5.5 and the other on Fable 5.2. It follows a repo's `.claude/skills/verify/` recipe when one exists. Use `/verify-setup` to write one.
- `worker` (Opus 5.5, `high`) handles a task or plan ticket. It fixes requested bugs and bugs it causes. Its brief must pass on your request for a Git write and confirm your approval for protected actions such as a deployment.
- `planner` (Fable 5.2, `high`): writes or revises one plan of tickets in `~/.local/state/plans/<repo>/`, when the work needs more than one ticket. A fresh `worker` builds each ticket. The file is outside the repo, so nothing commits it. Each ticket fits one fresh session, so the plan has no session owner. It always runs on Fable 5.2, because a bad plan multiplies work.
- `clerk` (Haiku 5.5, `high`): does one narrow task that the parent checks, such as a summary, a list, a count or a change the brief spells out. Several run at once. It costs at least 20 times less than Opus 5.5 for a prompt up to 100K tokens, and at least 4 times less above that, and it is the fastest model. It is weaker at agentic coding, so it gets no judgment, design or review. At `low`, Haiku more often skips a search or stops early.
- `researcher` (Opus 5.5, `high`): answers one question from the web and current docs, and gives each fact with its URL and the date of the source. Read-only, with no code in the repo.
- [`designer`](agents/designer.md) (Opus 5.5, `high`) compares ways to complete a task and recommends a flow. It reads and searches files, loads no design skill and takes visual direction from the brief and product. It separates observations from assumptions and gives each check a starting state, action and observable result. See the [example brief](WORKFLOWS.md#prompts-to-copy).
- `reviewer` (Opus 5.5, `high`) reports correctness findings first, then up to five lines of design findings. Each bug needs a reachable input or state that shows the failure. Each design finding needs evidence of a cost in the source and a simpler alternative that preserves behavior. With `depth: deep` (`xhigh` on Opus or `medium` on Fable), it proves each bug with a failing run and lists unconfirmed bugs as `SUSPECT` lines for Claude to test. It does not fix. Unlike `verifier`, it starts from no list of claims.
- `browser` (Sonnet 5.5, `high`): checks a web page or app in a real browser with the `agent-browser` CLI, and gives `PASS` or `FAIL` for each expected result with a screenshot. It changes no code.

How they work together:

- All agents set `omitClaudeMd: true`, because main-session rules such as "run the checks" or "ask me" would fight their jobs. `clerk`, `researcher` and `browser` rely on their briefs. `designer` reads relevant product files. The other agents read the repo's `AGENTS.md` and `CLAUDE.md` themselves.
- None sets `maxTurns`, so each runs until its task is done.
- Native subagents inherit Claude’s tools. Their prompts assign read-only work to the scout, reviewer, verifier, researcher, designer and browser. Native subagents cannot use the Workbench skill.
- Each prompt follows the style of the built-in `general-purpose` prompt: an opening paragraph, then plain labeled lists such as `Your strengths:` and `Guidelines:`.

## Settings

- `bypassPermissions` gives Claude and its agents access to local commands without a project command list. This includes scripts and isolated headless browser checks. Use trusted projects. Claude can still ask about critical paths.
- Models: only Fable 5.2, Opus 5.5, Sonnet 5.5 and Haiku 5.5 (`enforceAvailableModels`). The default is `claude-opus-5-5[1m]`. Fable 5.2 costs more than Opus 5.5 and takes longer turns, so a subagent gets it as a `model` override only with a reason from the Fable rule in `CLAUDE.md`, such as your ask. Any other agent with no model of its own, such as `general-purpose`, runs on Opus 5.5 (`CLAUDE_CODE_SUBAGENT_MODEL`). The variable does not change a fork, Explore or Plan.
- Effort: `high` on each model, so the main session runs `high`. On Anthropic's SWE-bench Pro run, Opus 5.5 at `xhigh` scored about 1.4 points above `high`, at 2.5 times the cost, and Anthropic says to test Fable 5.2 before Opus 5.5 past `high`. Each agent's `effort` frontmatter outranks these: `planner` and `worker` run at `high`, `verifier` at `xhigh`, and `scout` at `medium`, to move its balance toward speed. `worker` runs at `high` because it writes most of the code, and a bug that reaches a pull request costs more than its time. A large review, or `deep review`, starts `reviewer` at `effort: xhigh`, or `medium` on Fable. A Fable override passes `effort: medium`, which outranks the frontmatter. `verifier` runs at `xhigh` by your choice: it is the quality gate, and a missed failure costs more than its time. The cost is real: at `xhigh`, most agent time was model time (64% for `worker`, 89% for `verifier`, 98% for `planner`), with a median of about 15 minutes a run, over about 450 runs in October 2026. So `worker` and `planner` stay at `high`. At `xhigh`, Fable 5.2 starts subagents to review its own work, Sonnet can start its own review rounds, sometimes with reviewer subagents, and Haiku can end a turn with no visible text.
- Refusals: a request that a safety classifier flags ends with a refusal. Its fallback models (Opus 4.8, Opus 5 and Sonnet 5) are not in the list, so Claude Code does not switch.
- Advisor: off. With Opus 5.5 as the main model it was Opus advising Opus: no stronger model, but 18 to 30% of model time, at about 2 minutes a call.
- Context: compaction in a 400K window of the 1M (`autoCompactWindow`). Haiku 5.5 gets a 100K window and compacts near 67K, so its requests mostly stay under 100K tokens. Above that, every Haiku price is 5 times higher.
- Skills: unused bundled skills are off (`skillOverrides`), so their descriptions use no context. The skills set to `user-invocable-only` run only when you type their name. The skills set to `name-only` put only their name in the context, and the model can still start them. `workflowSizeGuideline: small`.
- The [Git instructions](CLAUDE.md#git) still apply. `GIT_EDITOR=true`, so git never waits for an editor. `includeGitInstructions: false`, because `CLAUDE.md` holds the git rules. `attribution` is empty, so commits get no Claude trailer.
- Prompt cache: Claude Code's defaults, on purpose. The main session gets a 1-hour cache on a subscription within plan usage. Subagents get 5 minutes, because they send a request every few seconds. A 1-hour cache on `verifier` pays only if most of its runs resume 5 to 60 minutes later. Tool search is on, so MCP tools load only when Claude needs one, and a server that connects during a session does not reset the cache.
- Quiet and private: Concise output style. No spinner tips, feedback survey or error reports. No claude.ai connectors or skill sync, no Gmail, Calendar or Drive MCP, and no remote control. Auto memory is off, so what Claude knows is in files you can read.
- History: Claude Code's default of 30 days. Older transcripts, checkpoints and plans are deleted at startup.
- Real edits: `CLAUDE_CODE_THRIFTY_SONIC=0`, so Claude edits with Edit and Write, not `sed`. The docs do not list this switch. It turns off the `tengu_thrifty_sonic` test, as read in the 2.1.293 binary and still present in 2.1.323, so check it again after an update.
- Plugins: context7 for current library docs, TypeScript, Rust and Swift LSP, Paper for design, and you-should-know, a side agent that flags what you might miss.

## Change it

1. Edit the files here. Run `./install.sh -n` to see what changes, then `./install.sh`.
2. Installation clears the old permission lists and removes the managed command and review hooks from settings. It keeps other hook commands and leaves old scripts on disk.

# claude

Claude Code's home. `./install.sh` copies this folder into `~/.claude` and merges `settings.json`. This README and `WORKFLOWS.md` stay in the repo. Edit here, never in `~/.claude`, then run `./install.sh` again.

Claude checks answers against their sources, runs the full CI test suite for code changes and chooses the review by risk and size.

## Use it

- See [`WORKFLOWS.md`](WORKFLOWS.md) for the steps, commands and prompts to copy.
- Choose the model when the session starts. A model switch sends the whole conversation again at the cache-write price; an `/effort` change does not. When the status line shows `cache expired` or `cache cold`, the next message does the same.
- For a hard task, such as a major refactor, a migration or a deep investigation, start the session with `claude --effort max`.

## Files

- [`CLAUDE.md`](CLAUDE.md) sets the main session rules for decisions, checks, subagents, replies and Git.
- `settings.json`: merged into `~/.claude/settings.json` by `install.sh`. Repo keys win, and Claude Code keeps the keys it writes.
- Claude Code, Codex and Grok load [build-plan](../skills/my-skills/build-plan/SKILL.md), [finish](../skills/my-skills/finish/SKILL.md) and [review-work](../skills/my-skills/review-work/SKILL.md) as needed.
- `agents/` contains `scout`, `verifier`, `worker`, `planner`, `clerk`, `researcher`, `designer`, `reviewer` and `browser`.
- `statusline-command.sh`: the status line. Profile, folder, branch, model, running subagents by type and model, tokens, rate limits, prompt cache, diff and age in one line. Each part stays dim until it needs you.
- [`../bin/scratch`](../bin/scratch), installed in `~/.local/bin`: `scratch <slug>` makes and prints a new task folder, `/tmp/agents/<owner>/<repo>/<slug>.XXXXXX`, for the scratch files of an agent.
- [`../bin/quiet`](../bin/quiet), installed in `~/.local/bin`: `quiet <command>` prints one line on a pass and the full output on a failure, to save context.

## The rules, in short

- Claude and its workers can run local commands, scripts and an isolated headless browser for the task. They must leave your personal browser profile alone.
- Claude needs approval before irreversible data loss, spending money or paid quota, changing production or shared systems, sending or publishing as you, or changing credentials, keys or access. It moves personal files to the Trash with `/usr/bin/trash` and leaves the Trash intact.
- Claude does simple work itself unless you ask for workers. For dependent steps it gives each ready ticket to one worker with the claims a verifier will check. For other work, the claims come from your request. It resumes open tickets and rereads the plan and changed files after compaction. See [how Workbench handles independent tasks](../docs/agents.md#running-workbench).
- After edits, `finish` checks the whole diff, updates docs and runs checks with `quiet`. If the change affects what a program does, Claude also runs the program and uses the changed path, by the repo's `verify` or `run-*` skill if it has one. The [review rules](WORKFLOWS.md#who-reviews-a-change) depend on risk and size. Claude confirms reported defects and sends fixes back to the agents that found them at most twice. A `ready with notes` verdict is a pass: only small errors in docs, comments or wording are open, and Claude fixes them with no new check.
- Claude replies in ASD-STE100 Simplified Technical English and gives evidence for findings. It reports any remaining defect or `not ready` verdict first.
- Claude stays on the starting branch in the starting checkout. Each Git write, new pull request or worktree change needs your explicit request. “Commit all and push” sends every change to the same remote branch, including on `main`. Claude reports a blocked push.

## Agents

- `scout` (Opus 5.6, `medium`): maps what exists, and returns facts, checks, open decisions and risks, or `CLEAR:`. Read-only. It runs at `medium` because reading is cheap, so speed matters more.
- `verifier` (Opus 5.6, `xhigh`): checks finished work claim by claim, such as code, an analysis, a plan or a number, with no bias to find problems. It reports scope gaps as `MISSING`, `EXTRA` or `WRONG` and leaves files unchanged. The default is Opus 5.6. The max rule in `CLAUDE.md` allows an override to `max` effort. With `two models`, one verifier runs at `xhigh` and the other at `max`, both on Opus 5.6. It follows a repo's `.claude/skills/verify/` recipe when one exists. Use `/verify-setup` to write one.
- `worker` (Opus 5.6, `medium`, or `high` to fix a bug in existing code) handles a task or plan ticket. It fixes requested bugs and bugs it causes. Its brief must pass on any request for a Git write and confirm approval for protected actions such as a deployment.
- `planner` (Opus 5.6, `xhigh`): writes or revises one plan of tickets in `~/.local/state/plans/<repo>/`, when the work needs more than one ticket. A fresh `worker` builds each ticket. The file is outside the repo, so nothing commits it. Each ticket fits one fresh session, so the plan has no session owner. It always runs at `xhigh`, because a bad plan multiplies work.
- `clerk` (Haiku 5.5, `high`): does one narrow task that the parent checks, such as a summary, a list, a count or a change the brief spells out. Several run at once. It costs at least 20 times less than Opus 5.6 for a prompt up to 100K tokens, and at least 4 times less above that, and it is the fastest model. It is weaker at agentic coding, so it gets no judgment, design or review. At `low`, Haiku more often skips a search or stops early.
- `researcher` (Opus 5.6, `high`): answers one question from the web and current docs, and gives each fact with its URL and the date of the source. Read-only, with no code in the repo.
- [`designer`](agents/designer.md) (Opus 5.6, `high`) compares ways to complete a task and recommends a flow. It reads and searches files, loads no design skill and takes visual direction from the brief and product. It separates observations from assumptions and gives each check a starting state, action and observable result. See the [example brief](WORKFLOWS.md#prompts-to-copy).
- `reviewer` (Opus 5.6, `high`) reports correctness findings first, then up to five lines of design findings. Each bug needs a reachable input or state that shows the failure. Each design finding needs evidence of a cost in the source and a simpler alternative that preserves behavior. With `depth: deep` (`xhigh`, or `max` under the max rule), it proves each bug with a failing run and lists unconfirmed bugs as `SUSPECT` lines for Claude to test. It does not fix. Unlike `verifier`, it starts from no list of claims.
- `browser` (Sonnet 5.6, `high`): checks a web page or app in a real browser with the `agent-browser` CLI, and gives `PASS` or `FAIL` for each expected result with a screenshot. It changes no code.

How they work together:

- All agents set `omitClaudeMd: true`, because main-session rules such as "run the checks" or "ask me" would fight their jobs. `clerk`, `researcher` and `browser` rely on their briefs. `designer` reads relevant product files. The other agents read the repo's `AGENTS.md` and `CLAUDE.md` themselves.
- None sets `maxTurns`, so each runs until its task is done.
- Native subagents inherit Claude’s tools. Their prompts assign read-only work to the scout, reviewer, verifier, researcher, designer and browser. Native subagents cannot use the Workbench skill.
- Each prompt follows the style of the built-in `general-purpose` prompt: an opening paragraph, then plain labeled lists such as `Your strengths:` and `Guidelines:`.

## Settings

- `bypassPermissions` runs local commands with no prompt. Claude Code still asks about an `rm` or `rmdir` that may remove a critical path, such as `~`. In the main session, it refuses the command after two minutes without an answer. The prompt of a background subagent has no time limit. A deny rule, which also holds in this mode, stops each agent with worktree isolation. Auto mode is off (`disableAutoMode`). If you want stricter guards, [customize the rules](../guard/README.md) to suit your workflow.
- Models: only Opus 5.6, Sonnet 5.6 and Haiku 5.5 (`enforceAvailableModels`). The default is `claude-opus-5-6[1m]`. `max` effort costs more and takes longer turns, so a subagent gets it as an `effort` override only with a reason from the max rule in [`CLAUDE.md`](CLAUDE.md#subagents), such as your ask. Any other agent with no model of its own, such as `general-purpose`, runs on Opus 5.6 (`CLAUDE_CODE_SUBAGENT_MODEL`). The variable does not change a fork, Explore or Plan.
- Effort: `high` on each model, so the main session runs `high` by your choice. Anthropic [recommends `medium`](https://platform.claude.com/docs/en/build-with-claude/effort) as the start for Opus 5.6 and a higher level where the gain is worth the cost. Each agent's `effort` frontmatter outranks these settings. `worker` runs at `medium`, because its brief gives a clear scope and other agents can check its work. `CLAUDE.md` tells the main session to start it at `effort: high` to fix a bug in existing code, the case for which [Claude Code's docs](https://code.claude.com/docs/en/model-config) suggest `high`. A Workbench worker starts with `--agent`, which ignores the `effort` frontmatter, so its [template](../herdr-core/templates/claude-worker.md) passes `--effort medium`. Change both together. `planner` runs at `xhigh`: a bad plan multiplies work, but those docs warn that `max` is prone to overthinking. `scout` runs at `medium`, to move its balance toward speed. `verifier` runs at `xhigh` by your choice: it is the quality gate, and a missed failure costs more than its time. A large review, or `deep review`, starts `reviewer` at `effort: xhigh`. An override under the max rule passes `effort: max`, which outranks the frontmatter. The cost of `xhigh` is real: most agent time was model time (89% for `verifier`, 98% for `planner`), over about 450 runs in October 2026. At `xhigh`, Sonnet can start its own review rounds, sometimes with reviewer subagents, and Haiku can end a turn with no visible text.
- Refusals: a request that a safety classifier flags ends with a refusal. Its fallback models (Opus 4.8, Opus 5, Opus 5.5, Sonnet 5 and Sonnet 5.5) are not in the list, so Claude Code does not switch.
- Advisor: off. With Opus 5.5 as the main model it was Opus advising Opus: no stronger model, but 18 to 30% of model time, at about 2 minutes a call.
- Context: compaction in a 400K window of the 1M (`autoCompactWindow`). Haiku 5.5 gets a 100K window and compacts near 67K, so its requests mostly stay under 100K tokens. Above that, every Haiku price is 5 times higher.
- Skills: unused bundled skills are off (`skillOverrides`), so their descriptions use no context. The skills set to `user-invocable-only` run only when you type their name. The skills set to `name-only` put only their name in the context, and the model can still start them.
- Workflows: off (`enableWorkflows`), because the `Workflow` tool alone takes about 8,600 tokens of context in each main session. To use one, or `/deep-research`, start with `claude --settings '{"enableWorkflows": true}'`. For a workflow, put `ultracode` in the prompt. `workflowSizeGuideline: small` then applies.
- The [Git instructions](CLAUDE.md#git) still apply. `GIT_EDITOR=true`, so git never waits for an editor. `includeGitInstructions: false`, because `CLAUDE.md` holds the git rules. `attribution` is empty, so commits get no Claude trailer.
- Prompt cache: Claude Code's defaults, on purpose. The main session gets a 1-hour cache on a subscription within plan usage. Subagents get 5 minutes, because they send a request every few seconds. A 1-hour cache on `verifier` pays only if most of its runs resume 5 to 60 minutes later. Tool search is on, so MCP tools load only when Claude needs one, and a server that connects during a session does not reset the cache.
- Quiet and private: Concise output style. No spinner tips, feedback survey, feedback command, error reports or usage metrics. `DISABLE_TELEMETRY` also stops [feature flags](https://code.claude.com/docs/en/env-vars#features-that-need-feature-flag-fetching), so features such as `/ship`, `/steward`, `/restart`, `/skill-doctor`, ultrareview, the effort level shortcuts, skills from MCP servers and the you-should-know plugin do not work. The skills among them are `off` in `skillOverrides`, and the plugin is `false` in `enabledPlugins`. To get them back, turn those on and remove the variable from `settings.json` here and in `~/.claude`, because the merge keeps keys that only the live file has. No claude.ai connectors or skill sync, no Gmail, Calendar or Drive MCP, and no remote control. Auto memory is off, so what Claude knows is in files you can read.
- History: Claude Code's default of 30 days. Older transcripts, checkpoints and plans are deleted at startup.
- Real edits: `CLAUDE_CODE_THRIFTY_SONIC=0`, so Claude edits with Edit and Write, not `sed`. The docs do not list this switch. It turns off the `tengu_thrifty_sonic` test, as read in the 2.1.293 binary and still present in 2.1.323, so check it again after an update.
- Plugins: context7 for current library docs, TypeScript, Rust and Swift LSP, and Paper for design.

## Change it

1. Edit the files here. Run [the workflow checks](../docs/agents.md#skills-and-checks), preview the changes with `./install.sh -n`, then run `./install.sh`.
2. Installation clears the old permission lists, except the shipped deny rule, and removes the old managed command, review and permission hooks from settings. It keeps other hook commands and leaves old scripts on disk.

## Measure a change

Run [`agent-stats`](../bin/agent-stats) with a number of days or a start date such as `2026-10-01`. The default is seven days. It measures Claude Code only, using local transcripts and Git history. It reports time, output tokens, estimated list-price costs, agent runs and verifier results. It counts shared work once, keeps work unique to each copy and reports the number of unreadable files. Workbench [prompt history cleanup](../skills/my-skills/workbench/references/limits.md#prompt-history) leaves transcripts intact.

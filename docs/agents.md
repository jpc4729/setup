# How I coordinate agents

I develop the workflow in [Claude Code](../claude/README.md) first. [Codex](../codex/AGENTS.md) and the [Grok Build CLI](../grok/AGENTS.md) use the same [build-plan](../skills/my-skills/build-plan/SKILL.md), [finish](../skills/my-skills/finish/SKILL.md) and [review-work](../skills/my-skills/review-work/SKILL.md) skills. The Grok settings target the unified CLI 2.x.

## Choose the right kind of help

- For a short edit, I keep the work in the main session.
- For short tasks, specialist checks, or work that needs close coordination, I use a native subagent. A scout can map a call path without putting every file in the main conversation.
- For large, independent tasks, I use [Workbench workers](#running-workbench). I can inspect each terminal, answer a question, or take over a session. An explicit Workbench request also applies to a small task.
- For two changes that need the same file, I assign them in sequence. For changes that need separate branches, I use [separate worktrees](local-src.md).

## Running Workbench

Start the coordinator in a live, local Herdr desktop terminal. The [skill](../skills/my-skills/workbench/SKILL.md) needs Python 3.9 or later, the `hc` command, and the [worker and reviewer templates](../herdr-core/templates/). Check the terminal and templates from that shell.

```sh
hc get "$HC_TERMINAL_ID"
hc templates
```

I use `/workbench <task>` in Claude Code or Grok and `$workbench <task>` in Codex. The phrase `trigger parallel workbench subagents` asks the coordinator to fill free slots with ready tasks and queue the rest. See the [rate limit example](../README.md#an-example-request). If Workbench is unavailable, the coordinator can use native workers for unstarted tasks unless I specifically require Workbench.

For a Codex coordinator, use `codex --no-daemon` so Herdr gets the current terminal address. The picker adds this flag in Herdr.

### Accounts and permissions

Each tool has a worker and a reviewer template. Workers default to the coordinator’s tool unless I name another. The main session uses a Workbench reviewer template only when I ask for a review by a different tool. For example, in Claude Code I can ask for a Codex review of the combined diff. A request for a fresh reviewer alone can use a native subagent.

- Claude Code uses `~/.claude`, and Codex uses `~/.codex`, even when the coordinator runs under another account. A Herdr Core process with `CLAUDE_CONFIG_DIR` or `CODEX_HOME` set blocks workers for the corresponding tool.
- Both Codex templates require `gpt-6.3-astra` and use `--no-daemon`. Changing the main Codex model leaves this requirement in place. Review the [template launch options](../herdr-core/templates/) when you [customize your guards](../guard/README.md).

### Prompt history

Except on `start --dry-run`, `herd.py` cleans recognized Workbench prompts from Claude Code and Codex history, even when Grok runs the command. This includes eligible linked accounts. It preserves other prompts and leaves transcripts and Grok history alone. A pasted copy of an exact notice can disappear too. See [account and message checks](../skills/my-skills/workbench/references/limits.md#prompt-history).

### Who owns what

The coordinator creates a run folder with `scratch herd-<slug>` and records tasks, owners, decisions, and questions in `logs/run.md`. For each editing worker, the brief lists its goal, files, exclusions, claims and check. Concurrent workers get separate ports or build folders when needed.

The coordinator launches each Workbench agent with [herd.py](../skills/my-skills/workbench/scripts/herd.py). A direct `hc run` bypasses coordination. The main session has three direct slots across its runs. Each direct worker or reviewer has one child slot. A child cannot start another Workbench session. Idle and blocked workers still occupy slots. Native subagents cannot use this skill and do not occupy Workbench slots.

The coordinator supplies one `--owns` argument per file or folder. Workbench checks overlapping registered paths when a worker starts or resumes. Workers without declared paths, native subagents, and other processes can still change files. See [ownership checks](../skills/my-skills/workbench/references/start-options.md#guard-the-files-of-a-worker) and [slot limits](../skills/my-skills/workbench/references/limits.md).

### What comes back

Each worker writes a report in `logs/<name>.a<attempt>.r<round>.md`. A new attempt gets a new file, so a late result from an earlier attempt stays separate. Claude Code and Grok coordinators wait in the background. For a result, the worker sends a Codex coordinator the first word and the report path. The coordinator reads the full file.

- A `Waiting:` report means a background task or native subagent is still running. The worker sends no notification to Codex for this report.
- A `Blocked` report needs an answer. The coordinator resolves what it can from the brief and repo. It asks me for any missing decision or approval.
- For a completed edit, the coordinator reads the diff, checks the result, and acknowledges the report. If `work_changed` later becomes true, it inspects the affected files again. This check uses file metadata.
- The main session checks the whole change. A fresh reviewer can then check the combined behavior across the workers’ files.

### When a worker goes quiet

1. Type `check worker reports` in the coordinator. It can use `herd.py runs` to find a run after a restart or `/clear`, then `herd.py status` to see each worker’s next step.
2. If a send was interrupted, check the screen before asking the coordinator to resend. [Recovery](../skills/my-skills/workbench/references/recovery.md) covers uncertain sends, exits, and retries.
3. To continue a worker yourself, ask the coordinator to [hand it over](../skills/my-skills/workbench/references/handoff.md). `herd.py keep` releases a live worker to you, but it still ends with its parent. If you need the session to survive the coordinator, request a handoff at launch.
4. `idle_folders` can include runs whose reports another session is still reading. Before following a cleanup instruction, check the original folder’s `logs/run.md`. Clean only runs that belong to this session or that I explicitly name for cleanup. A missing run log or an unknown worker state blocks cleanup.

## Native roles and review

The main session owns the final result. The [Claude guide](../claude/README.md#agents) describes the individual role prompts.

- A `scout` locates relevant files. A `researcher` checks external sources. A `designer` compares user flows. A `browser` exercises the app in a real browser.
- A `planner` writes one to five tickets when tasks depend on each other. The main session records testable claims under `## Claims` in the plan and gives each ready ticket and its claims to one fresh `worker`. Claude Code also has a `clerk` for narrow reads, summaries, and counts.
- A `reviewer` looks for defects. A `verifier` checks specific claims against evidence. I use both for a plan or changes involving stored data, schemas, money, login, permissions, concurrency, or a shared API.
- For other changes, a typo or comment fix, or a change of at most 30 lines, gets the main session’s review. Larger changes get a separate reviewer. Agents that report problems check the fixes at most twice.

## Models and effort

```text
role        Claude Code          Codex                   Grok
main        Opus 5.6 · high       GPT-6.3 Astra · xhigh   grok-4.7 · xhigh
scout       Opus 5.6 · medium     GPT-6.3 Astra · high    grok-4.7 · high
worker      Opus 5.6 · medium     GPT-6.3 Astra · xhigh   grok-4.7 · xhigh
verifier    Opus 5.6 · xhigh      GPT-6.3 Astra · xhigh   grok-4.7 · xhigh
planner     Opus 5.6 · xhigh      GPT-6.3 Astra · xhigh   grok-4.7 · xhigh
clerk       Haiku 5.5 · high      none                    none
researcher  Opus 5.6 · high       GPT-6.3 Astra · high    grok-4.7 · high
designer    Opus 5.6 · high       GPT-6.3 Astra · high    grok-4.7 · high
reviewer    Opus 5.6 · high       GPT-6.3 Astra · xhigh   grok-4.7 · xhigh
browser     Sonnet 5.6 · high     GPT-6.3 Astra · high    grok-4.7 · high
```

- In Claude Code, a `worker` that must fix a bug in existing code starts at `high`.
- Grok's subagents use its default model and set only the effort. A second verifier in a two-model check runs on `grok-4.6`.
- Codex uses `gpt-6.3-astra` for all sessions, `/review` and subagents. Each new subagent gets a brief and starts at `high` by default. The main agent selects `xhigh` for planning, implementation, review and verification. The desktop app opens `/review` in a separate chat. Codex replies at low verbosity, has memories and analytics off, and its status line shows the folder, branch, model, effort, context left and usage limits.

## Working rules

- Use the smallest clear change that meets the request. Protect data, security and accessibility.
- Answer questions and report reviews or verification without edits. Give findings with evidence in ASD-STE100 Simplified Technical English.
- Ask for approval before irreversible data loss, spending money or paid quota, changing production or shared systems, sending or publishing as the user, or changing credentials, keys or access. Move personal files to the Trash with `/usr/bin/trash`. Never empty it in the same session.
- After edits, check the full diff before a completion report or a requested commit. Update affected docs. If the change affects what a program does, run it and use the changed path. Run lint, formatting and type checks on affected files and the full CI test suite for code changes. Skip checks that passed on the same content.
- Follow the repo's test rules, including for fixes after review. If it has none, test each bug fix and new branch through public behavior. Mock only external code.
- Workflows are off in Claude Code and Grok to save context. Turn them on for one session with `claude --settings '{"enableWorkflows": true}'` or `GROK_WORKFLOWS=1`. In Claude Code, also put `ultracode` in the request. This also brings back `/deep-research`. While they are off, Grok's `/goal` uses its older driver.
- Codex creates a goal, scheduled task or cloud task only on request. It marks a goal blocked after three consecutive turns with the same blocker and waits for a request to resume.

### Git

- Agents stay in the starting checkout and on its branch unless you specify another checkout. They never switch a checkout to another branch. Your Git target takes priority over the repo's workflow. “Commit all and push” sends all changes to the same branch on the remote, including `main`. If the push fails, agents report the error.
- See the [checkout guide](local-src.md#agents-and-git) for worktrees and post-merge cleanup.
- Codex sets `GIT_EDITOR`, `GIT_SEQUENCE_EDITOR` and `GIT_MERGE_AUTOEDIT` for its shell, so an agent's git command never waits in an editor. The Codex desktop app writes Conventional Commit messages and pull request text with no generated-by or co-author line. These settings control only the text that the model writes. The app can still add its own `Co-authored-by` trailer.

## Skills and checks

The [skill catalog](../skills/README.md) lists the skills shared by the three tools and their sources.

Run `python3 -I tests/workflow.py` with Python 3.9 or later and `yq` to check the rules, skills, source settings and isolated account examples. Add `--accounts` to check installed settings in the primary Claude Code and Codex homes, Codex reserve and accounts linked by the installer. The check skips project settings, starts no agents and prints no settings. It checks the skill files in this repo. If the installer left a conflicting skill in place, inspect that installed copy separately. Claude Code blocks automatic use with `off` or `user-invocable-only`. In Codex, the last matching `[[skills.config]]` entry by name or `SKILL.md` path wins.

Run [`agent-stats`](../claude/README.md#measure-a-change) to measure Claude Code only. Test the report with `python3 -I tests/agent-stats.py`.

Use [Context Doctor](../skills/my-skills/context-doctor/SKILL.md) to review project `AGENTS.md` files. Its default `checkup` is read-only. Use `treat` to trim existing instructions or `scaffold` to add missing guidance. Run `bash tests/context-doctor.sh` to test the skill.

Select [paper-use](../skills/my-skills/paper-use/SKILL.md) in Codex and name the scope of the change. Try “Change the title on this instance only” or “Show me every use of this component before changing its default.” The [worked example](../skills/my-skills/paper-use/references/component-example.md) shows both scopes.

To test Workbench and its cleanup checks without starting Herdr Core, run these commands from the setup checkout.

```sh
python3 -I tests/herd.py
python3 -I tests/herd-hc.py --self-test
```

# How I coordinate agents

I develop the workflow in [Claude Code](../claude/README.md) first. [Codex](../codex/AGENTS.md) and the [Grok Build CLI](../grok/AGENTS.md) follow the same [plan](../claude/plan-build.md) and [review](../claude/review.md) guides. The last section of the review guide is specific to Claude Code. The Grok settings target the unified CLI 2.x.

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
- Both Claude Code templates run with `--dangerously-skip-permissions`. Both Codex templates require `gpt-6.3-astra` and use `--no-daemon` and `--yolo`. Changing the main Codex model leaves this requirement in place. Grok uses `--trust`, `--always-approve`, and `--sandbox disabled`. Check the [safety settings](install.md#safety) first.

### Who owns what

The coordinator creates a run folder with `scratch herd-<slug>` and records tasks, owners, decisions, and questions in `logs/run.md`. For each editing worker, the brief lists its goal, files, exclusions, and check. Concurrent workers get separate ports or build folders when needed.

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
2. If a send was interrupted, check the screen before asking the coordinator to resend. [Recovery](../skills/my-skills/workbench/references/recovery.md) covers `unconfirmed_message`, exit, and retry cases.
3. To continue a worker yourself, ask the coordinator to [hand it over](../skills/my-skills/workbench/references/handoff.md). `herd.py keep` releases a live worker to you, but it still ends with its parent. If you need the session to survive the coordinator, request a handoff at launch.
4. `idle_folders` can include runs whose reports another session is still reading. Before following a cleanup instruction, check the original folder’s `logs/run.md`. Clean only runs that belong to this session or that I explicitly name for cleanup. A missing run log or an unknown worker state blocks cleanup.

## Native roles and review

The main session owns the final result. The [Claude guide](../claude/README.md#agents) describes the individual role prompts.

- A `scout` locates relevant files. A `researcher` checks external sources. A `designer` compares user flows. A `browser` exercises the app in a real browser.
- A `planner` writes one to five tickets when tasks depend on each other. A fresh `worker` handles each ready ticket. Claude Code also has a `clerk` for narrow reads, summaries, and counts.
- A `reviewer` looks for defects. A `verifier` checks specific claims against evidence. I use both for a plan or changes involving stored data, schemas, money, login, permissions, concurrency, or a shared API.
- For other changes, a typo or comment fix, or up to two files and 30 lines in total, gets the main session’s review. Larger changes get a separate reviewer. Agents that report problems check the fixes once.

## Models and effort

```text
role        Claude Code          Codex                   Grok
main        Opus 5.5 · high       GPT-6.3 Astra · xhigh   grok-4.7 · xhigh
scout       Opus 5.5 · medium     GPT-6.3 Astra · high    grok-4.7 · high
worker      Opus 5.5 · high       GPT-6.3 Astra · xhigh   grok-4.7 · xhigh
verifier    Opus 5.5 · xhigh      GPT-6.3 Astra · xhigh   grok-4.7 · xhigh
planner     Fable 5.2 · high      GPT-6.3 Astra · xhigh   grok-4.7 · xhigh
clerk       Haiku 5.5 · high      none                    none
researcher  Opus 5.5 · high       GPT-6.3 Astra · high    grok-4.7 · high
designer    Opus 5.5 · high       GPT-6.3 Astra · high    grok-4.7 · high
reviewer    Opus 5.5 · high       GPT-6.3 Astra · xhigh   grok-4.7 · xhigh
browser     Sonnet 5.5 · high     GPT-6.3 Astra · high    grok-4.7 · high
```

- Grok's subagents use its default model and set only the effort. A second verifier in a two-model check runs on `grok-4.6`.
- Codex uses `gpt-6.3-astra` for all sessions, `/review` and subagents. Each new subagent gets a brief and starts at `high` by default. The main agent selects `xhigh` for planning, implementation, review, verification and other work that needs extra reasoning. The desktop app opens `/review` in a separate chat. Codex replies at low verbosity, has memories and analytics off, and its status line shows the folder, branch, model, effort, context left and usage limits.

## Working rules

- Do exactly what you ask, at the quality a strict senior reviewer would approve.
- Favor clear code. Share logic that must stay in sync. Check callers, configuration and public contracts before removing obsolete code or dependencies.
- Check answers, analysis and reviews against their sources without editing. For code changes, run the full CI test suite. Limit lint, format and type checks to the affected files.
- Follow the repo's test rule. When it has none, add a test for each bug fix and each new branch of logic, where the repo keeps tests of that kind, through the public interface.
- Make routine, reversible choices and leave unrelated bugs alone. Ask only for a required approval, a step only you can take or an important decision without a safe default.
- Reply in ASD-STE100 Simplified Technical English, with evidence and no bold.
- Build simple changes directly. For complex work, start workers on open tickets once their dependencies pass. Resume with the remaining tickets. Check the whole diff before any requested commit. Report any remaining defect first.
- Claude Code and Grok start a workflow only when the current request contains `ultracode`. They allow up to three retry rounds. They report a failed workflow and leave it stopped.
- Codex creates a goal, scheduled task or cloud task only on request. It marks a goal blocked after three consecutive turns with the same blocker and waits for a request to resume.

### Git

- Reads are free. Git writes and pull requests need your request. One request to commit or push covers a run of work. A request to merge a branch also lets Codex fetch that branch without forcing updates or pruning refs. Other writes need their own request.
- Agents stay in the starting checkout and on its branch unless you specify another checkout. They never switch a checkout to another branch. Your Git target takes priority over the repo's workflow. “Commit all and push” sends all changes to the same branch on the remote, including `main`. If the push fails, agents report the error.
- Agents create a branch, worktree or pull request only when you ask. After a merge, explicitly request a pull in the primary clone, worktree removal or both. Removing a worktree keeps the branch unless you also request its deletion.
- Codex sets `GIT_EDITOR`, `GIT_SEQUENCE_EDITOR` and `GIT_MERGE_AUTOEDIT` for its shell, so an agent's git command never waits in an editor. The Codex desktop app writes Conventional Commit messages and pull request text with no generated-by or co-author line. These settings control only the text that the model writes. The app can still add its own `Co-authored-by` trailer.

## Skills and checks

The [skill catalog](../skills/README.md) lists the skills shared by the three tools and their sources.

Use [Context Doctor](../skills/my-skills/context-doctor/SKILL.md) to review project `AGENTS.md` files. Its default `checkup` is read-only. Use `treat` to trim existing instructions or `scaffold` to add missing guidance. Run `bash tests/context-doctor.sh` to test the skill.

Select [paper-use](../skills/my-skills/paper-use/SKILL.md) in Codex and name the scope of the change. Try “Change the title on this instance only” or “Show me every use of this component before changing its default.” The [worked example](../skills/my-skills/paper-use/references/component-example.md) shows both scopes.

To test Workbench and its cleanup checks without starting Herdr Core, run these commands from the setup checkout.

```sh
python3 -I tests/herd.py
python3 -I tests/herd-hc.py --self-test
```

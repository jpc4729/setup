# skills

Every skill in this setup. `./install.sh` copies each skill folder into `~/.agents/skills`, and links it into `~/.claude/skills`, so one copy serves every tool. The installer leaves a conflicting personal copy or link of `build-plan`, `finish`, `review-work`, `workbench` or `worktree` in place and prints a warning. Check any warning before you use the workflow. This README stays in the repo.

## my-skills

Skills that I wrote, or that I adapted, changed or took ideas from another skill, vendored or public. They are under the repo's MIT license. When a skill comes from another one, its line names the source.

- [`build-plan`](my-skills/build-plan/SKILL.md) plans work with dependent steps. It gives workers the claims to check and records each ticket’s result.
- `changelist`: writes a short list of the changes in a session, a branch, a commit or a PR, in plain words, ready to paste into a PR, a chat or a standup.
- [`context-doctor`](my-skills/context-doctor/SKILL.md) reviews only project-owned `AGENTS.md` files and skips all `.<tool>/rules/` trees. It asks which mistake each instruction prevents, cites evidence for its findings and uses sentence case for headings. The default `checkup` proposes cuts without editing. Use `treat` to trim existing guidance or `scaffold` to fill a proven gap.
- `diagnose`: finds a bug's cause from a command that shows the failure. Inspired by [diagnosing-bugs](https://github.com/mattpocock/skills/tree/main/skills/engineering/diagnosing-bugs) from Matt Pocock's skills, MIT.
- `figma-ux`: does UX and UI design work in Figma and FigJam through the Figma MCP server, the way a product designer works, from research to handoff. Its `scripts/contrast.py` measures WCAG contrast.
- [`finish`](my-skills/finish/SKILL.md) checks the full change after edits, updates docs, uses the changed path of the program and runs the required tests before a completion report or a requested commit.
- `handoff`: turns a conversation into a handoff document and a kickoff prompt. Adapted from [handoff](https://github.com/mattpocock/skills/tree/main/skills/productivity/handoff) from Matt Pocock's skills, MIT.
- `intent`: writes intent trees, then checks the code against them.
- [`paper-use`](my-skills/paper-use/SKILL.md) builds, mirrors and audits Paper files. It can turn frames into components, edit a single instance, check which screens a shared change affects and sync verified code exports. See the [JSX example](my-skills/paper-use/references/component-example.md).
- `replies`: after `/replies`, ends each answer that has news for another person with a short reply to copy into Slack, email or a pull request, in the recipient's language and in simple English. It never sends the reply. `/replies off` stops it.
- `retro`: turns a session's mistakes into a check, hook, script or rule. Adapted from [retro](https://github.com/mattpocock/skills/tree/main/skills/engineering/retro) from Matt Pocock's skills, MIT.
- [`review-work`](my-skills/review-work/SKILL.md) assigns independent reviews and verification. It sends fixes back to the agents that found each defect.
- `sharpen-prompt`: rewrites a rough prompt into a short, direct one. When you ask, it uses a Claude Code session as context, found by its ID or by a search.
- [`ui-principles`](my-skills/ui-principles/SKILL.md) designs, reviews and fixes mobile and web interfaces. Use `/ui-principles review --changed` for a read-only review. Ask for [per-attribute scores](my-skills/ui-principles/references/quality.md) to see the evidence and gaps.
- `ui-refs`: routes UI work, when you type its name, to the right part of two skill sets: motion and touch to the right file of [Emil Kowalski's skills](https://github.com/emilkowalski/skills), MIT, and visual direction, palettes, fonts, UX rules, charts and stack guidance to the search tool or the references of [UI UX Pro Max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill), MIT. `install.sh` fetches a copy of each, pinned to one commit, into `~/.local/share/emil-kowalski-ui-skills/` and `~/.local/share/ui-ux-pro-max/`, and the skill reads them there.
- `verify-setup`: writes a repo's `.claude/skills/verify/SKILL.md`, the recipe that agents follow to prove a change in the real app. Inspired by `create-verification-skill` from poteto's [pstack](https://github.com/cursor/plugins/tree/main/pstack), MIT.
- `wayfinder`: settles the open decisions of a big idea, one per session. Adapted from [wayfinder](https://github.com/mattpocock/skills/tree/main/skills/engineering/wayfinder) from Matt Pocock's skills, MIT.
- [`workbench`](my-skills/workbench/SKILL.md) coordinates Claude Code, Codex, and Grok workers and reviewers in separate Herdr terminals. Start with the [parallel task example](../README.md#an-example-request). The [coordination guide](../docs/agents.md#running-workbench) covers ownership, reports, handoffs, and recovery. [Orca’s orchestration skill](https://github.com/stablyai/orca/blob/c81c8d6d/src/cli/skills/guides/orchestration.md) informed the retry and cleanup rules. See [references and credits](../README.md#references-and-credits) for the other projects I studied.
- [`write-skill`](my-skills/write-skill/SKILL.md) writes, reviews or fixes a skill to my guidelines: short plain sentences under `#` headings, with only what an agent cannot work out alone.
- [`worktree`](my-skills/worktree/SKILL.md) creates a Git worktree, or cleans up after a merge, only when you ask.
- `wtf-pr`: explains what a GitHub PR does, of any size, in plain words and a fixed layout, so a person can decide on it. It does not review the code.

## vendored

Skills from upstream, pinned in [`../skills-lock.json`](../skills-lock.json), each with its upstream `LICENSE`:

- `agent-browser` from [vercel-labs/agent-browser](https://github.com/vercel-labs/agent-browser), Apache-2.0.
- `grilling` from [mattpocock/skills](https://github.com/mattpocock/skills), MIT.
- `ponytail`, `ponytail-audit`, `ponytail-debt` and `ponytail-review` from [DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail), MIT.
- `security-audit` from [cloudflare/security-audit-skill](https://github.com/cloudflare/security-audit-skill), MIT.
- `thermo-nuclear-code-quality-review` from [cursor/plugins](https://github.com/cursor/plugins), MIT.
- Changes from upstream: a shorter `description`, a `metadata` block and a Codex `agents/openai.yaml`. `security-audit` is unchanged.

## Start rules

- All three tools can start `build-plan`, `finish`, `review-work`, `workbench` and `worktree` automatically. Codex uses `policy.allow_implicit_invocation: true` in `agents/openai.yaml`. See [the checks for settings that block these skills](../docs/agents.md#skills-and-checks).
- The main session can run up to 3 live Workbench workers or reviewers directly across all runs. Each can run 1 live Workbench child. The child cannot start another Workbench agent. Native subagents cannot use the skill and do not count toward these limits.
- The other skills in `my-skills` and `grilling` start only when you type their name. They set `disable-model-invocation: true` for Claude Code and Grok, and `policy.allow_implicit_invocation: false` in `agents/openai.yaml` for Codex. This policy differs from `[[skills.config]]` in `~/.codex/config.toml`, which can turn a skill off entirely.
- The model can start `agent-browser`, the four `ponytail` skills and `security-audit` by itself. Claude Code loads only their names.
- Codex CLI and local agents in the desktop app use the same skill settings. Both discover personal skills in `~/.agents/skills` and project skills in `.agents/skills` from the working directory up to the repository root. Codex has no documented per-skill equivalent for Claude Code's `name-only`. This setup keeps those skills available for automatic selection. Run `codex debug prompt-input` in the project to inspect the terminal CLI's model-visible skill list. The desktop app bundles its own engine. See [Codex skill discovery and invocation](https://learn.chatgpt.com/docs/build-skills) and [desktop agent configuration](https://learn.chatgpt.com/docs/developer-settings#agent-configuration).
- `thermo-nuclear-code-quality-review` is off in every tool.

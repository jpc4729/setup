# My Herdr setup for macOS

This repo shares my personal macOS setup. Take the parts you like and adapt them to your workflow.

I usually have a feature in progress, a fix waiting for an answer, and a review I need to read. Three tabs called `main` tell me very little. I want to see which checkout each task belongs to, who needs me, and what I can safely leave running.

![Codex shows three rate limit tickets on feat/rate-limit. In the Herdr sidebar, the login fix needs an answer and the dark mode tests are done.](docs/images/workbench.png)

Herdr is the terminal app I use on macOS. I call my [desktop layout](herdr-app/README.md) Workbench. The `workbench` command helps me find a session. The Workbench skill lets one agent coordinate several others. The screenshots show the running app with sample repositories, conversations, agent states, and usage figures.

[Sidebar](#the-sidebar) · [Worktrees](#worktrees) · [Session picker](#workbench) · [Agent rules](#why-i-use-agentsmd) · [Native and Workbench agents](#workbench-subagents) · [Install](#install) · [Credits](#references-and-credits)

## The sidebar

I start with what I know about the task.

- If I know the checkout, I use Spaces. I expand `api` to see `main` and `feat/rate-limit`, then expand a checkout to see its terminals. The pencil means tracked files changed. `↑2` means two commits are ahead of the upstream I last fetched.
- To see who needs an answer across projects, I choose [Sessions](herdr-app/docs/sessions.md#find-a-live-session) beside Spaces and select Blocked. I can also filter by Running or Completed. I can find a live subagent here without expanding its group in Spaces.
- To find an old answer, I [search past conversations](herdr-app/docs/sessions.md#search-conversations) by name, prompt or reply. I read the matching message before I resume the session.
- To find instructions I repeat, I open [Prompt Insights](herdr-app/docs/sessions.md#prompt-insights) beside Stickies. I can read each example in context before copying a suggested rule.
- To check or fix one line, I click the file in [Files](herdr-app/docs/files.md). It opens in its own tab beside the terminal. `Cmd S` saves it.
- I keep the Agents list below sorted by priority. It can show the tab name instead of the session title. In the screenshot, I click “Login redirect” under “Needs you” to answer “Fix login redirect”. “Settings” has an unread result for “Test dark mode”. “API” is still working on “Plan Postgres upgrade”.

In Spaces, a folded repository still shows its most urgent state. Click the count to find the waiting session. From the keyboard, open the command palette with `Cmd Shift P` and choose “Agents: Go to next waiting”. It visits blocked agents before unread results.

The [guide to all sixteen mods](herdr-app/README.md#what-each-mod-does) covers the menus, file tabs, account limits, Git actions, notes, and the CPU, memory, and disk readings at the bottom.

## Worktrees

Suppose I need to change the API rate limit while a database migration runs on `main`. Switching branches in that folder would change the files under the running process. I give the feature its own worktree. Both checkouts share Git history. Each has its own files and staging area.

```text
~/.local/src/acme/api/
  main/              main                database migration
  feat-rate-limit/   feat/rate-limit     rate limit tests
```

1. In Spaces, open the repository’s “…” menu. Choose “New session in a checkout…” to find a branch, or “New worktree…” to create one.
2. Choose a profile and start the task there. Give each running server its own port. Worktrunk copies ignored files such as `.env` in the background, so I check local settings before starting a second server.
3. Return to either task from its row. The other process keeps its folder and branch.

I use this same layout for a shell, a pull request review, or several agents. The [worktree guide](docs/local-src.md) covers the equivalent `wt` commands and cleanup.

## Workbench

The `workbench` command is my terminal picker for `~/.local/src/<owner>/<repo>/<checkout>`. I type part of a repo, branch, tool, or conversation title and press Enter to open the selection. With the search clear, Right expands a row, Left folds it, and `Ctrl-O` selects the next waiting session. `Ctrl-T` opens a shell in the selected folder. `Ctrl-S` pins or unpins the repo.

When I already have the right folder, I run `workbench --here`. This works outside `~/.local/src` too. I can see which account has time left and resume a saved conversation without searching my shell history.

![The local picker lists Claude Code, Codex and Antigravity profiles and two saved sessions. Notes shows a shared API test port and the next check for the rate limit worktree.](docs/images/notes.png)

I keep the test port in the repository note. The question “Does a second key still work after the first hits its limit?” belongs to the feature, so it goes in the worktree note. Both stay on this Mac, outside Git. [Stickies](herdr-app/docs/notes.md) keep a short reminder over the terminal.

The [picker reference](herdr-app/workbench-cli/README.md) covers profile changes, session ownership, previews, and shortcuts. Herdr desktop and the [Herdr TUI](docs/install.md#herdr-in-the-terminal) have separate live sessions.

## Why I use AGENTS.md

When I ask for a rate limit, I want to decide how many requests a customer gets. I don’t want to decide which files to read, which tests to run, or whether two workers can safely edit the same checkout. My agent instructions make those choices consistent across sessions.

I write the rules for [Claude Code](claude/CLAUDE.md) first, then adapt them for [Codex](codex/AGENTS.md) and [Grok](grok/AGENTS.md). The [checkout rules](src/AGENTS.md) live in `~/.local/src` because a branch switch there could change the files under another session.

## Workbench subagents

The main session coordinates the work and owns the result. For a small fix, it usually makes the edit itself. I give it two ways to delegate.

- A native subagent runs inside the tool I’m already using. I use one for a short task, a specialist check, or work that needs close coordination. A scout can trace how the API identifies a customer and return the relevant files without filling the main conversation with search results.
- A [Workbench subagent](skills/my-skills/workbench/SKILL.md) runs in its own Herdr Core terminal. I use one for a large, independent task with its own files and check, or whenever I explicitly request Workbench, even for a small task. I can watch the terminal, see a blocked worker in the sidebar, or [take over](docs/agents.md#when-a-worker-goes-quiet).

A worker can run either way. In the same task, a native planner can write the tickets, Workbench workers can implement them, and a native reviewer can check the result. They share one checkout, so each file has one owner at a time.

### An example request

In the Codex session above, I can follow up with this request. Claude Code and Grok use `/workbench` in place of `$workbench`.

```text
$workbench Implement the rate limit plan.
Please trigger parallel workbench subagents.
Check that key B still works after key A exceeds 100 requests in a minute.
Run the API tests and report what passed. Do not stage, commit, or push.
```

Workers use the coordinator’s tool by default. If I’m in Claude Code and want a separate Codex review, I ask for a Codex Workbench reviewer.

### How I keep workers coordinated

When one part must pass before another can start, a [planner](claude/agents/planner.md) writes a plan. The main session shows me its path and the ticket list before work starts. Each ticket gives one fresh worker a goal, the files it owns, an example to follow, a check, and any tickets it must wait for.

1. T1 adds the counter in `src/limits.ts`. The main session runs the ticket’s check. Request 100 must pass and request 101 must fail for the same key within a minute.
2. T2 and T3 both say `After: T1`. Once T1 passes, one worker connects the counter to `src/middleware/rate-limit.ts`. Another tests the counter directly in `tests/rate-limit.test.ts`. They can start together because neither needs the other’s changes. If they needed the same file, the planner would put them in sequence.
3. The main session [checks each ticket](skills/my-skills/build-plan/SKILL.md) and runs the shared build or type check. A failed check goes back to the worker with the command and the failing lines. Only tickets that pass get `Status: done` and a `Result:` in the plan.

Here’s why I check the pieces together. The counter could pass every unit test while the middleware sends it the same key for every customer. In one minute, request 101 from key A should get HTTP 429 and the first request from key B should get HTTP 200.

Before work starts, the main session records these checks under `## Claims` in the plan and gives each worker its claims. The [finish skill](skills/my-skills/finish/SKILL.md) checks the combined diff and runs the full CI test suite for code changes. For planned work, the [review-work skill](skills/my-skills/review-work/SKILL.md) sends a reviewer to look for defects and a verifier to check the claims.

### What I keep and what goes in /tmp

- The checkout holds the code and tests I want to review together.
- The planner saves this example in `~/.local/state/plans/acme/api/key-limits.md`, outside Git. The plan and ticket results stay there until I ask to delete them.
- [`scratch herd-key-limits`](bin/scratch) gives each Workbench run a fresh folder such as `/tmp/agents/acme/api/herd-key-limits.aB3cD4/`. Temporary scripts go in `scripts/`, downloads in `downloads/<name>/`, and coordination files in `logs/`.

If I return to a blocked run, `logs/run.md` tells me who owns each task and which questions are open. For T1, I can compare the assignment in `logs/counter.brief.md` with the worker’s report in `logs/counter.a1.r1.md`. Each attempt and follow-up gets a separate report, so a late answer can’t replace a newer one.

After the checks and review, the coordinator stops its finished workers and uses `herd.py clean` to remove that run’s folder. I can close the terminals, keep the plan, and review just the three files in the commit dialog below.

Workbench also [cleans prompt history](skills/my-skills/workbench/references/limits.md#prompt-history) in Claude Code and Codex, except on `start --dry-run`. It replaces recognized worker prompts and notices with spaces. A pasted copy of an exact notice can disappear too. Session transcripts stay intact.

The [coordination guide](docs/agents.md#running-workbench) explains how Workbench checks declared paths for overlap, queues tasks when all three direct slots are full, and recovers reports after a restart.

## Review and finish

After checking the diff and staging the files, I click the branch beside Notes. The dialog shows which files will go into the commit and where a push will send them. “Commit staged” saves them locally. “Commit all and push” adds the remaining changes and pushes to the displayed target. On `main` it pushes directly to `main`.

![The Commit changes dialog shows the three staged rate limit files, the push target origin/feat/rate-limit, and an option to move the work to a new worktree and open a pull request.](docs/images/commit.png)

If I start a fix on `main` and decide it needs a pull request, I choose “Move to a new worktree and open a PR”. Herdr keeps a stash backup and uses the original GitHub branch as the PR base. Both push options include new files Git does not ignore and earlier unpushed commits. In the example, that includes the two commits marked `↑2`.

Herdr desktop stops the commit if it detects a working or blocked agent in the checkout. I check other terminals myself. The [Git guide](herdr-app/docs/git.md) covers the checks, recovery, and merged worktree cleanup.

## Safety

If you want stricter guards, [customize the rules](guard/README.md) to suit your workflow.

## Install

Read the [installation guide](docs/install.md) before running the installer. It changes multiple tool homes, replaces managed settings, and shares project trust and tool approvals with Codex reserve. Review those choices and back up any local configuration you want to keep.

Open Herdr desktop to create its `main` layout. Keep the window open for the layout switch. From a clone of this repository, preview the changes first.

```sh
./install.sh -n
```

After reviewing the preview and adapting the settings, install and select the layout.

```sh
./install.sh
herdr-app do layout.switch '{"name":"workbench"}'
```

### Herdr startup

For automatic session recovery, put `~/.local/bin` on your `PATH` and add `source ~/.local/bin/workbench-shell.zsh` to `~/.zshrc`. This also opens the picker in new, focused Herdr TUI panes. After a restart, [check the last turn](herdr-app/docs/sessions.md#recover-after-a-restart) before continuing. Recovery sends no prompt and repeats no command.

## More of my setup

- [Agent roles, models, and review rules](docs/agents.md) explain who plans, builds, and checks the work.
- [Prompts I use](claude/WORKFLOWS.md#prompts-to-copy) show how to ask for a plan, a review, or a verification.
- [Skills and their sources](skills/README.md) cover handoffs, debugging, UI references, and the other tools I use.
- [What the installer changes](docs/install.md#what-installsh-does) lists the files, backups, and account settings.

## References and credits

- [Herdr](https://github.com/herdrdev/herdr) provides the desktop layout and terminal interface. [Herdr Core](https://github.com/herdrdev/herdr-core) runs the terminals. I adapted Herdr’s [Agents panel and sort menu](herdr-app/mods/repo-agents/main.js) to group sessions by checkout and its [confirmation dialog](herdr-app/mods/repo-confirm/main.js) for Git actions. The [Files](herdr-app/mods/repo-files/main.js) and [Changes](herdr-app/mods/repo-changes/main.js) panels, the [tab bar](herdr-app/mods/repo-tabs/main.js), the [pane header](herdr-app/mods/repo-pane/main.js) and the [+ menu](herdr-app/mods/repo-menu/main.js) adapt Herdr’s own.
- [Seti UI](https://github.com/jesseweed/seti-ui), the default icon theme of VS Code, provides the file icons.
- [Herdr community mods](https://herdr.dev/gallery/?type=mods), the [layout examples](https://github.com/herdrdev/herdr-layout-examples), and [Awesome Herdr](https://github.com/yigitkonur/awesome-herdr) are useful places to find other approaches.
- [Orca’s orchestration skill](https://github.com/stablyai/orca/blob/c81c8d6d/src/cli/skills/guides/orchestration.md) and [worker teardown guide](https://github.com/stablyai/orca/blob/c81c8d6d/src/cli/skills/guides/orchestration/references/worker-teardown.md) informed how Workbench separates retries, acknowledges reports, and handles workers whose state is unknown.
- [Foreman](https://github.com/GenaroSalomone/foreman), [herdr-tui-orchestrator](https://github.com/xphiwork-dot/herdr-skills/blob/c1b8c1f/skills/herdr-tui-orchestrator/SKILL.md), and [herdr-swarm](https://github.com/arronKler/herdr-skills/blob/890f5be/skills/herdr-swarm/templates/leaf-brief.md) were references for short reports and briefs passed by file.
- [Worktrunk](https://worktrunk.dev) manages the worktrees. [fzf](https://github.com/junegunn/fzf) powers the terminal picker. [Matt Pocock’s skills](https://github.com/mattpocock/skills) are the source of several adaptations, including [handoff](skills/my-skills/handoff/SKILL.md).

## License

My work is under the [MIT license](LICENSE). The adapted Herdr code retains the Apache 2.0 notices in [Agents](herdr-app/mods/repo-agents/LICENSE), [Confirm](herdr-app/mods/repo-confirm/LICENSE), [Files](herdr-app/mods/repo-files/LICENSE), [Changes](herdr-app/mods/repo-changes/LICENSE), the [editor](herdr-app/mods/repo-editor/LICENSE), the [tab bar](herdr-app/mods/repo-tabs/LICENSE), the [pane header](herdr-app/mods/repo-pane/LICENSE) and the [+ menu](herdr-app/mods/repo-menu/LICENSE). The file icons keep the [MIT notice of Seti UI](herdr-app/mods/repo-files/icons/LICENSE). See also the [LobeHub notice for the picker assets](herdr-app/workbench-cli/assets/LICENSE-LobeHub.txt) and the [vendored skill licenses](skills/README.md#vendored).

# My Herdr setup for macOS

This repo exists only to share my personal setup. The shortcuts, models, layout, and rules for when an agent should ask me first all reflect how I like to work on my Mac. Take the parts you like. My [permission settings](#safety) give agents broad access to the machine.

I usually have a feature in progress, a fix waiting for an answer, and a review I need to read. Three tabs called `main` tell me very little. I want to see which checkout each task belongs to, who needs me, and what I can safely leave running.

![Herdr with the api and web repositories open. The login fix needs an answer, the dark mode tests are done, and the picker previews three files on feat/rate-limit.](docs/images/workbench.png)

Herdr is the terminal app I use on macOS. I call my [desktop layout](herdr-app/README.md) Workbench. The `workbench` command helps me find a session. The Workbench skill lets one agent coordinate several others. All three screenshots show the running app with sample repositories, sessions, agent states, and usage figures.

[Sidebar](#the-sidebar) · [Worktrees](#worktrees) · [Session picker](#workbench) · [Agent rules](#why-i-use-agentsmd) · [Parallel agents](#workbench-subagents) · [Install](#install) · [Credits](#references-and-credits)

## The sidebar

I start with what I know about the task.

- If I know the checkout, I use Spaces. I expand `api` to see `main` and `feat/rate-limit`, then expand a checkout to see its terminals. The pencil means tracked files changed. `↑2` means two commits are ahead of the upstream I last fetched.
- To see who needs an answer across projects, I choose [Sessions](herdr-app/docs/sessions.md#find-a-live-session) beside Spaces and select Blocked. I can also filter by Running or Completed. I can find a live subagent here without expanding its group in Spaces.
- I keep the Agents list below sorted by priority. It can show the tab name instead of the session title. In the screenshot, I click “Login redirect” under “Needs you” to answer “Fix login redirect”. “Settings” has an unread result for “Test dark mode”. “API” is still working on “Plan Postgres upgrade”.

In Spaces, a folded repository still shows its most urgent state. Click the count to find the waiting session. From the keyboard, open the command palette with `Cmd Shift P` and choose “Agents: Go to next waiting”. It visits blocked agents before unread results.

The [guide to all nine mods](herdr-app/README.md#what-each-mod-does) covers the menus, account limits, Git actions, notes, and the CPU, memory, and disk readings at the bottom.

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

I want a fresh session to know which decisions it can make without interrupting me. I write the rules for [Claude Code](claude/CLAUDE.md) first, then adapt them for [Codex](codex/AGENTS.md) and [Grok](grok/AGENTS.md). I keep the [checkout rules](src/AGENTS.md) in `~/.local/src` because a branch switch there could change the files under another session.

- For a simple fix, the main agent does the work directly. When one change depends on another, I use a plan so the next worker starts only after the required checks pass.
- I give each task one owner. One worker can edit the rate limiter while another writes the tests. If both need the same file, they take turns so the second worker sees the first worker’s changes.
- A rate limiter can pass a test with one API key and still block every customer. I want a test that shows a second key still works after the first hits its limit. The main agent checks the combined diff and runs the full CI test suite for code changes.
- Agents can run local checks without asking each time. I decide which changes to save and share, so Git writes such as commits and pushes need my explicit request. I also require approval before an agent spends money, changes access, or deletes data it cannot recover.

## Workbench subagents

The [Workbench skill](skills/my-skills/workbench/SKILL.md) lets the main session start workers in Herdr Core terminals. Workers use the coordinator’s tool by default. For a review in a separate Workbench terminal, I ask for a different tool by name. I can open a worker’s terminal to see why it stopped. The coordinator gets a short report and checks the actual changes.

I use native subagents for quick research and specialist checks. I use Workbench when independent tasks have clear file boundaries and I want to follow them in separate terminals. Several workers can share one checkout. A separate branch still needs a separate worktree.

### An example request

Here I start Claude Code in a local Herdr desktop terminal. Claude Code runs the two workers. I ask Codex to review their work. Grok also uses `/workbench`. A Codex coordinator uses `$workbench`.

```text
/workbench Add a rate limit of 100 requests per API key per minute.
Please trigger parallel workbench subagents.

Give the implementation worker src/limits.ts and src/middleware/rate-limit.ts.
Give the test worker tests/rate-limit.test.ts. Check that one key hitting
the limit leaves a second key usable.

After both finish, have a fresh Codex Workbench reviewer check the combined diff.
Run the API tests and report what passed. Do not stage, commit, or push.
```

### How I keep workers coordinated

1. The coordinator records the tasks, owners, and checks in a run log. It queues the review until both edits are ready.
2. Each editing worker gets a brief and a set of paths. `herd.py start --owns` refuses overlapping assignments registered by live workers. This check depends on workers declaring and respecting their paths.
3. Each attempt and follow-up gets a separate report. A worker can ask a question or report that it is still waiting. The coordinator reads the result, checks the diff, and acknowledges it. If a file changes after that, Workbench can flag it for another check.
4. The main session checks the combined work. Cleanup waits for confirmation that the workers have finished. If I take over a worker, the coordinator stops sending it tasks.

The coordinator can run three direct Workbench workers or reviewers across all runs. Each can start one Workbench child. The child cannot start another. Idle and blocked workers still occupy slots. Native subagents have separate limits.

The [coordination guide](docs/agents.md#running-workbench) explains the six templates, account selection, stalled workers, and how to recover reports.

## Review and finish

After checking the diff and staging the files, I click the branch beside Notes. The dialog shows which files will go into the commit and where a push will send them. “Commit staged” saves them locally. “Commit all and push” adds the remaining changes and pushes to the displayed target. On `main` it pushes directly to `main`.

![The Commit changes dialog shows the three staged rate limit files, the push target origin/feat/rate-limit, and an option to move the work to a new worktree and open a pull request.](docs/images/commit.png)

If I start a fix on `main` and decide it needs a pull request, I choose “Move to a new worktree and open a PR”. Herdr keeps a stash backup and uses the original GitHub branch as the PR base. Both push options include new files Git does not ignore and earlier unpushed commits. In the example, that includes the two commits marked `↑2`.

Herdr desktop stops the commit if it detects a working or blocked agent in the checkout. I check other terminals myself. The [Git guide](herdr-app/docs/git.md) covers the checks, recovery, and merged worktree cleanup.

## Safety

My defaults allow unattended commands outside the checkout. Claude Code uses `bypassPermissions`, Codex uses `never` with `danger-full-access`, and Grok uses `always-approve` with `yolo`. Changing account settings alone can still leave broad access. Check the [launch flags for Spaces and the picker](herdr-app/workbench-cli/README.md#choose-an-account) and the [worker and reviewer flags](docs/agents.md#accounts-and-permissions).

I rely on the agent to follow the approval rules in my instructions. The [optional guard](docs/install.md#optional-guard) adds prompts for selected commands and blocks some tools. It still leaves broad access.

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

- [Herdr](https://github.com/herdrdev/herdr) provides the desktop layout and terminal interface. [Herdr Core](https://github.com/herdrdev/herdr-core) runs the terminals. I adapted Herdr’s [Agents panel and sort menu](herdr-app/mods/repo-agents/main.js) to group sessions by checkout and its [confirmation dialog](herdr-app/mods/repo-confirm/main.js) for Git actions.
- [Herdr community mods](https://herdr.dev/gallery/?type=mods), the [layout examples](https://github.com/herdrdev/herdr-layout-examples), and [Awesome Herdr](https://github.com/yigitkonur/awesome-herdr) are useful places to find other approaches.
- [Orca’s orchestration skill](https://github.com/stablyai/orca/blob/c81c8d6d/src/cli/skills/guides/orchestration.md) and [worker teardown guide](https://github.com/stablyai/orca/blob/c81c8d6d/src/cli/skills/guides/orchestration/references/worker-teardown.md) informed how Workbench separates retries, acknowledges reports, and handles workers whose state is unknown.
- [Foreman](https://github.com/GenaroSalomone/foreman), [herdr-tui-orchestrator](https://github.com/xphiwork-dot/herdr-skills/blob/c1b8c1f/skills/herdr-tui-orchestrator/SKILL.md), and [herdr-swarm](https://github.com/arronKler/herdr-skills/blob/890f5be/skills/herdr-swarm/templates/leaf-brief.md) were references for short reports and briefs passed by file.
- [Worktrunk](https://worktrunk.dev) manages the worktrees. [fzf](https://github.com/junegunn/fzf) powers the terminal picker. [Matt Pocock’s skills](https://github.com/mattpocock/skills) are the source of several adaptations, including [handoff](skills/my-skills/handoff/SKILL.md).

## License

My work is under the [MIT license](LICENSE). The adapted Herdr code retains the Apache 2.0 notices in [Agents](herdr-app/mods/repo-agents/LICENSE) and [Confirm](herdr-app/mods/repo-confirm/LICENSE). See also the [LobeHub notice for the picker assets](herdr-app/workbench-cli/assets/LICENSE-LobeHub.txt) and the [vendored skill licenses](skills/README.md#vendored).

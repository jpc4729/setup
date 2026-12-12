# setup

My agent setup, Claude Code first. I build and tune it in Claude Code. Codex, Grok and opencode get the same rules, git approval rules, subagents and skills, each in its own syntax and on its analogous models. Grok is the unified Grok Build CLI 2.x. This setup does not configure the Grok Build desktop app, formerly Cursor.

```text
        CLAUDE CODE SUBAGENTS · FABLE 5.2 + OPUS 5.5 + SONNET 5.5 + HAIKU 5.5

                        Opus 5.5 · high · main session
                                      |
        one flow for every task: understand, plan, build, check, review by size,
                    report. A small task skips the plan.
                                      |
          +-------------------+-------+-----------+-------------------+
          |                   |                   |                   |
        scout              planner              worker             verifier
          |                   |                   |                   |
   Opus 5.5 · medium  Fable 5.2 · high    Opus 5.5 · high     Opus 5.5 · xhigh
          |                   |                   |                   |
   facts before a       1-5 tickets for     builds a ticket   checks claims on
  question to you      work with 2+ parts    or a task       a plan or a costly
     read-only                                                 diff, read-only
          |                   |                   |                   |
          +-------------------+-------+-----------+-------------------+
                                      |
              main session runs the checks and the full tests,
      a reviewer sized to the change: none when trivial, deep for a plan,
                 one fix round, a report, and never a score

    Opus 5.5 · high     researcher for the web, designer for UX and UI,
                        reviewer for correctness and code design
    Sonnet 5.5 · high   browser for checks in a real browser

  scout, planner and reviewer can start a Haiku 5.5 clerk, and worker and verifier
          a clerk or a browser. No subagent can start any other agent.
  Plan with Fable. Map, write and judge with Opus. Read with Haiku. Browse with Sonnet.
```

## Claude Code first

- `claude/` is the reference. A change starts there, and each other tool copies it in its own syntax. Until a tool copies it, that tool keeps its earlier text: the review by size and its Stop hook, `plan-build.md`, the reviewer's two passes and deep mode, and the rules that `CLAUDE.md` dropped because a hook or a tool already gives them are in `claude/` only for now.
- Claude's ask list is the source of the git approval rules in the other tools.
- All four tools have `scout`, `worker`, `verifier`, `planner`, `researcher`, `designer`, `reviewer` and `browser`. Only Claude Code has `clerk` and lets a subagent start another agent.
- Each tool gives each role its analogous model:

```text
role        Claude Code          Codex                   Grok               opencode
main        Opus 5.5 · high       GPT-6.3 Astra · xhigh   grok-4.7 · xhigh   glm-5.3-flash · high
scout       Opus 5.5 · medium     GPT-6.3 Astra · high    grok-4.7 · high    glm-5.3-flash · high
worker      Opus 5.5 · high       GPT-6.3 Astra · xhigh   grok-4.7 · xhigh   glm-5.3 · high
verifier    Opus 5.5 · xhigh      GPT-6.3 Astra · xhigh   grok-4.7 · xhigh   glm-5.3 · high
planner     Fable 5.2 · high      GPT-6.3 Astra · xhigh   grok-4.7 · xhigh   glm-5.3 · high
clerk       Haiku 5.5 · high      none                    none               none
researcher  Opus 5.5 · high       GPT-6.3 Astra · high    grok-4.7 · high    glm-5.3-flash · high
designer    Opus 5.5 · high       GPT-6.3 Astra · high    grok-4.7 · high    glm-5.3 · high
reviewer    Opus 5.5 · high       GPT-6.3 Astra · xhigh   grok-4.7 · xhigh   glm-5.3 · high
browser     Sonnet 5.5 · high     GPT-6.3 Astra · high    grok-4.7 · high    glm-5.3-flash · high
```

- Grok's subagents use its default model and set only the effort. A second verifier in a two-model check runs on `grok-4.6`.
- Codex uses `gpt-6.3-astra` for all sessions, `/review` and subagents. Each new subagent gets a brief and starts at `high` by default. The main agent selects `xhigh` for planning, implementation, review, verification and other work that needs extra reasoning. The desktop app opens `/review` in a separate chat. Codex replies at low verbosity, has memories and analytics off, and its status line shows the folder, branch, model, effort, context left and usage limits.

## Install

You need bash, rsync, [jq](https://jqlang.org) and [yq](https://github.com/mikefarah/yq). The worktree layout also needs [Worktrunk](https://worktrunk.dev). The herdr config also needs [herdr](https://herdr.dev). `cs` also needs zsh, git, [fzf](https://github.com/junegunn/fzf) 0.66 or later and [ripgrep](https://github.com/BurntSushi/ripgrep). Saved Codex sessions also need Python 3 and the Codex CLI. Claude Code's `bash-reads.sh` hook also needs perl, which macOS has; without it the hook lets each command run.

```sh
git clone https://github.com/jpc4729/setup.git
cd setup
./install.sh -n   # list what would change
./install.sh
```

- First, edit the models, login and themes in `claude/settings.json`, `codex/config.toml`, `grok/config.toml` and `opencode/opencode.jsonc`. They are mine. If you change the Codex model or effort, update `codex/AGENTS.md` and `tests/install-settings.sh` to match.
- Put `~/.local/bin` on your PATH, before the folder of the real `agent-browser`. Every tool runs its checks through `quiet`, and `agent-browser` runs through the wrapper that keeps its browsers from stalling the Mac.
- If your `~/.zshrc` aliases `rm`, `cp` or `mv` to `-i`, set those aliases only in a terminal, such as inside `if [[ -t 0 && -z ${CLAUDECODE-}${AI_AGENT-} ]]; then ... fi`. Agents load your aliases, and an agent's `rm <file>` then waits at `remove <file>?` until it times out.
- Export `CONTEXT7_API_KEY`. For Codex, also add it as `[mcp_servers.context7.http_headers]` in `~/.codex/config.toml`.
- Install the Codex CLI with `brew install --cask codex` and sign in with `codex login`. For desktop, install [ChatGPT for macOS](https://chatgpt.com/download/) and select Codex.
- For Paper Desktop, run `codex plugin marketplace add paper-design/agent-plugins`, then `codex plugin add paper-desktop@paper`. Open a file in Paper Desktop and start a new Codex session. [Paper plugin marketplace](https://github.com/paper-design/agent-plugins/blob/main/.agents/plugins/marketplace.json)
- Run `./install.sh` again after you pull.

## What install.sh does

- Copies each tool folder into its home. A replaced file stays beside it as `<name>.bak`.
- Merges settings for Claude Code, Codex and Grok. Repo values win for managed keys. Codex retains personal skill rules in order and puts managed rules last. Machine-specific values such as Codex's `notify` command stay in the live file. The installer removes retired keys such as `personality` and the name-keyed `apps.figma` and `apps.google_drive` in Codex, and `permission.deny` in Grok.
- Keeps Codex's context small: the bundled system skills are off, and each ChatGPT app connector is off except GitHub, Search Service, Hotline and the desktop app's Automations.
- Copies the skills into `~/.agents/skills`, and links them into `~/.claude/skills`.
- Copies `bin/quiet`, `bin/scratch`, `bin/agent-stats`, `bin/cs`, its `bin/cs-codex.py` helper and `bin/agent-browser` into `~/.local/bin`.
- Copies `src/AGENTS.md` into `~/.local/src`, and merges `worktrunk/config.toml` into `~/.config/worktrunk/config.toml`.
- Merges `herdr/config.toml` into `~/.config/herdr/config.toml`, and copies `herdr/status.sh` beside it. Run `herdr server reload-config` to load it in a running herdr. Copies the `repo-label` plugin into `~/.config/herdr/plugins` and links it: each workspace in `~/.local/src/<owner>/<repo>/<folder>` gets the label `<repo>`, not herdr's `main` or branch folder. When the workspace leaves `~/.local/src`, it gets herdr's label for its folder again. A name you give a workspace stays. The plugin also lists the agent sessions of each workspace under its branch in the spaces list, one row each with its state symbol and the title that the agent sets, such as the Claude Code session title, and up to 4 rows, the last `+N more`. It puts each title in the top border of its pane, and the config frames a lone pane too so that it has one; a name you give a pane with `herdr pane rename` stays. It keeps the workspaces of one repo together in the list, and one you drag out of its block goes back. A title changes when its session changes state, such as at the end of a turn, because herdr runs no plugin hook when only a title changes. herdr groups only the workspaces that `herdr worktree` opens, so the plugin does this in place of collapsible groups. `herdr plugin disable local.repo-label` turns it off.
- Copies `herdr-app/` into `~/.config/herdr-app` for the Herdr desktop app, a separate program from herdr, and makes its `repos` layout from the app's own `main` layout, with the `repo-spaces` sidebar mod in place of the spaces list. The app must have started once, so that `main` is there; then each install makes the layout again, and the app's updates to `main` reach it. In that sidebar, each repo in `~/.local/src` is a row that folds, with its spaces under it and each agent session under its space, with its state and its live title. A folded repo shows its most urgent state and its session count, and a space that you move out of its repo goes back. It has no machine headers, no git ahead and behind counts, and no drag. Show the layout once with `herdr-app do layout.switch '{"name":"repos"}'`. Agents that you start in herdr do not show in the app, and the other way around.
- On macOS, installs Codex's `requirements.toml` as a managed preference.
- Fetches Emil Kowalski's skills into `~/.local/share/emil-kowalski-ui-skills` and the UI UX Pro Max skill into `~/.local/share/ui-ux-pro-max`, each pinned to one commit: the copies that the `ui-refs` skill reads. It fetches a copy again only when its pin in `install.sh` changes.
- Never links and never deletes. A link would carry agent state back into the repo.

For merged settings, a changed file gets a private `.bak` containing its previous contents. A repeat install with the same settings leaves both files in place. On macOS, the installer refuses a replacement that would discard an access-control list or change the live file's owner or group. If an app changes the settings during the merge, close the app and rerun `./install.sh`. If an interruption or a backup conflict prevents restoration, the previous backup remains in `.setup-settings.*/previous/` beside the settings file. Run `bash tests/install-settings.sh` to check the installer in a temporary home.

## Layout

```text
claude/            → ~/.claude             the reference: rules, settings, nine agents, hooks, status line, worklog mod (off)
codex/             → ~/.codex              rules, config, eight agents, policy, command rules
grok/              → ~/.grok               rules, config, eight agents
opencode/          → ~/.config/opencode    rules, config, eight agents
skills/my-skills/  → ~/.agents/skills      skills I wrote or adapted
skills/vendored/   → ~/.agents/skills      vendored skills, pinned in skills-lock.json
bin/quiet          → ~/.local/bin/quiet    one line on a pass, full output on a failure
bin/scratch        → ~/.local/bin/         a new task folder in /tmp/agents/<owner>/<repo>/ for an agent's temp files
bin/agent-stats    → ~/.local/bin/         Claude Code agent runs, minutes, efforts, list-price costs and quality guards
bin/cs             → ~/.local/bin/         start, go to or resume Claude Code and Codex sessions in ~/.local/src
bin/agent-browser  → ~/.local/bin/         runs the real agent-browser: at most 3 sessions, none when memory is low, nice 10, 10-minute idle stop
src/AGENTS.md      → ~/.local/src/         rules for agents: layout, branch names and worktrees
worktrunk/         → ~/.config/worktrunk   the worktree path for that layout, merged
herdr/             → ~/.config/herdr       theme, tab bar, host vitals, repo labels and session titles for herdr, config merged
herdr-app/         → ~/.config/herdr-app   spaces by repo with session titles for the Herdr desktop app, layout made from its own
docs/                                      the cs demo, its VHS tape, and local-src.md, the ~/.local/src notes for people
AGENTS.md                                  rules for an agent that edits this repo
.githooks/commit-msg                       Conventional Commits subject, 72 characters at most
```

To turn on the commit hook in a clone, run `git config core.hooksPath .githooks`.

## Rules

Every tool gets the same short core:

- Do exactly what you ask, at the quality a strict senior reviewer would approve.
- Favor clear code. Share logic that must stay in sync. Check callers, configuration and public contracts before removing obsolete code or dependencies.
- Check the smallest thing while working, then run the repo's checks on the changed files and its full test suite.
- Follow the repo's test rule. When it has none, add a test for each bug fix and each new branch of logic, where the repo keeps tests of that kind, through the public interface.
- Do each step, also outside the repo, and stop only at a critical step: data that nothing can bring back, money, a production or shared system, something sent as you, credentials or access, or what only you have.
- Reply in ASD-STE100 Simplified Technical English, with evidence and no bold.
- Run one flow for every task: understand, plan, build, check, review, report. A small task skips the plan. A defect left after one fix round goes first in the report. Claude Code reviews by size: a trivial change gets no review, each other change one `reviewer`, and a plan or a costly change a deep `reviewer` and a `verifier`, and a Stop hook asks once for the review when a change past trivial has none. The other tools still give each diff one `reviewer`, except a typo or comment fix.
- Start a workflow, loop or cloud task only when you ask, with 3 retry rounds at most.

Git:

- Reads are free. A git write or a pull request waits for your ask. One ask to commit or push covers a run of work, and each other write needs its own ask.
- An agent changes the branch in the session's folder or makes a worktree only when you ask.
- Agents and subagents work in the session's folder and branch, and an agent tells you when work needs its own branch. Claude also denies worktree isolation.
- Codex sets `GIT_EDITOR`, `GIT_SEQUENCE_EDITOR` and `GIT_MERGE_AUTOEDIT` for its shell, so an agent's git command never waits in an editor. The Codex desktop app writes Conventional Commit messages and pull request text with no generated-by or co-author line. These settings control only the text that the model writes: the app can still add its own `Co-authored-by` trailer.

## Worktrees

- Each clone and worktree is in `~/.local/src/<owner>/<repo>/<branch>`. The primary clone is the folder of the default branch, such as `main`, and stays on it.
- Worktrunk makes each worktree there: `wt switch -c feat/oauth-refresh` makes `feat-oauth-refresh/`.
- Branch names are `<type>/<slug>`: a Conventional Commits type, then 2 to 5 lowercase words in kebab-case.
- An agent opens as few pull requests as possible. It puts all the work you give it in a checkout, of any type or area, on that branch for one pull request. It suggests a second branch or pull request only when you ask, or when the work is in another repo.
- When you ask an agent in a checkout or a repo folder for a new worktree, it makes the worktree with `wt switch -c` and does no work in it. It gives you one command that starts a session there with the same Claude Code account, then a kickoff prompt, with a handoff document when the conversation has context that the new session needs.
- `cs`, from any folder, opens a picker, a table that shows only your repos: first the repos that you pinned, then the repos with a session that waits for you (blocked or done), then the one with your latest known Claude Code or Codex session. ctrl-s on any row pins its repo, or unpins it: a pinned repo shows ★ and stays on top, in the order you pinned it, and the pins stay in `~/.local/state/cs/pins`, one `<owner>/<repo>` a line, which you can also edit. The right arrow opens a repo to its checkouts and a checkout to its sessions, the left arrow closes, and a closed row still shows a blocked or done session under it. The table fits the rows that show and the window: a column with no value is gone, a narrow window gives up the path, then the owner, the account and the status word, and a resize redraws it. A checkout shows its branch and changes: enter starts `claude` there with the selected profile. Enter on a repo row starts `claude` in the repo folder. Ctrl-G on either folder starts Codex. The top of the preview shows each Claude Code profile that is logged in, `~/.claude` as `default` and each `~/.claude-<name>`, with its session and week limits and when the fuller one resets. The hint `tab profile` means that tab and shift-tab change the profile that is selected: `cs` starts on the one with the most room, marks it in that block and shows it with its used percent in the prompt. When Codex is installed and no `~/.claude-codex` exists, which would make `codex` a Claude Code profile, a `codex` row with no limits comes after the profiles: tab or `cs --codex` can select it, never the preselection, the full key hint, in a window wide enough for it, then says `start Codex`, and enter on a checkout or repo row starts Codex, as ctrl-g does, with none of the `claude` args. A Claude resume keeps its own profile when `codex` is selected. While `cs` shows, it refreshes the limits in the background, at most once per 5 minutes per home, with `claude -p "/usage"`, which is not a documented use and sends no model request. It moves the preselection only when it can redraw the prompt, so Enter always starts the profile shown. The refresh needs a logged-in Claude Code and no extra setup. Live sessions show their tool and title. Enter in herdr focuses the selected pane. Enter on a saved session resumes it in its original folder. The picker includes up to 30 recent Claude sessions across profiles and up to 30 resumable Codex threads from the current Codex account across repo folders, checkouts and their subfolders. Codex history loads alongside Git and Claude before the list opens, with a two-second budget for the app-server exchange. Typing searches every row, by exact text, so a search for a repo or branch also keeps its sessions. The args go to `claude`, such as `cs -c`, except, in any place, `--<name>` for the account `~/.claude-<name>`, such as `cs --work`, `--codex` for the codex row, or `--config <path>` for any config home, such as `cs --config ~/work/claude-home`: a new session then starts with that account, which the prompt shows and tab can still change. The last of these flags wins, but `--config` wins over them all. A Claude resume keeps the account that owns the session, unless tab or a flag chose another profile, such as when the owner is at its limit: `cs` then copies the transcript and its folder of subagents and tool results into that home and resumes it there, and the original stays, so the session then shows once for each home. A copy already there that is newer stays as it is, and one that differs stops the resume with an error. The sessions in a `--config` home also show. A `--config` folder must exist. ctrl-t on any row opens a new shell in its folder, with no claude: a script cannot move the shell that started it, and `exit` goes back. An account `<name>` is the config home `~/.claude-<name>`.

  ![cs with example repos: the picker lists the repos, with the Claude Code profiles and their limits, then the codex row, at the top of the preview and the selected profile in the prompt. Tab moves the selection to the next profile. The picker then opens a repo to its checkouts and a checkout to its sessions, showing labeled Claude and Codex sessions and a preview of the selected row. A search for login keeps a checkout and its session, and ctrl-t opens a shell in that checkout.](docs/cs.gif)

  Two settings change what `cs` shows. Export them in `~/.zshrc`, or set them before the command, such as `CS_LAYOUT=flat cs`: `cs` is a script, so a variable that is not exported does not reach it.
  - `CS_LAYOUT=flat` shows the checkouts, then the sessions open in herdr, then the recent ones, in place of the tree.
  - `CS_BRANCH_INFO` adds branch data, none by default: `base` for the commits ahead and behind the default branch `origin/HEAD`, such as `main +4 -1`, `merged` for a pushed branch with no commit that the default branch lacks, or `gone` when its upstream is gone, and `pr` for its pull request in the preview under the profiles, from [gh](https://cli.github.com). For example, `export CS_BRANCH_INFO='base merged'`.

  To make the demo again after a change to `cs`, run `vhs docs/cs.tape` from the repo root. It needs [VHS](https://github.com/charmbracelet/vhs), and `docs/cs-demo.sh` builds the example repos, sessions and profiles in a disposable scratch directory.

- To open `cs` in each new herdr pane, tab or workspace that has the focus, add these lines to `~/.zshrc`. Esc gives the prompt. A pane opened with `--no-focus`, as scripts and agents do before `herdr pane run` or `herdr agent start`, gets a plain prompt. `CS_AUTO_PANE` holds the pane ID, so a later shell in the pane, such as the one ctrl-t opens, does not open `cs` again.

  ```zsh
  if [[ -n ${HERDR_PANE_ID-} && ${CS_AUTO_PANE-} != "$HERDR_PANE_ID" ]] && (( $+commands[cs] )); then
    export CS_AUTO_PANE=$HERDR_PANE_ID
    autoload -Uz add-zsh-hook
    _cs_first_prompt() {
      add-zsh-hook -d precmd _cs_first_prompt
      herdr pane get "$HERDR_PANE_ID" 2> /dev/null | jq -e .result.pane.focused > /dev/null && cs
    }
    precmd_functions=(_cs_first_prompt $precmd_functions)
  fi
  ```

- `~/.local/src/AGENTS.md` has the rules for agents, and [docs/local-src.md](docs/local-src.md) the notes for people, with the `wt` commands and cleanup. Claude Code reads it in each session under `~/.local/src`, because `claude/settings.json` loads `AGENTS.md` together with `CLAUDE.md`.

## Subagents

- `scout`: finds the facts before a question to you. Read-only.
- `worker`: does delegated work: research, search, multi-step tasks and code changes.
- `verifier`: checks finished work claim by claim, with no bias to find problems. One line per claim, then a verdict. One `verifier` checks the whole diff of a plan. Without a plan, one starts only when a mistake is costly: a schema or stored data, money, login or permissions, concurrency, or an API that others use.
- `planner`: writes 1 to 5 tickets when the work has two or more parts, and a fresh `worker` builds each one. Tickets that share no file and wait for no open ticket run at the same time. In each tool the planner writes its plan file in `~/.local/state/plans` itself, and the main session shows you the plan path and its tickets.
- `clerk`: Claude only. One narrow task on Haiku 5.5, such as a summary, a list or a count.
- `researcher`: answers one question from the web and current docs, and gives each fact with its URL and the date of the source. Read-only.
- [`designer`](claude/WORKFLOWS.md#prompts-to-copy) compares UX or UI options and recommends a flow and checks. Give it the task, constraints, evidence and any visual direction from the user or product. The main session includes the chosen flow and checks in the plan or implementation brief.
- `reviewer` finds bugs and code design defects without making changes. Each bug needs a reachable input or state. Each design finding needs evidence of a cost in the source and a simpler alternative that preserves behavior. Claude Code starts a reviewer for changes past 2 files or 30 lines. For a plan or a costly change, it uses `depth: deep`, which requires a failing run for each confirmed bug. The reviewer checks fixes once as `FIXED` or `OPEN`. The other tools review each final diff except a typo or comment fix.
- `browser`: checks a web page or app in a real browser with the `agent-browser` CLI, and gives PASS or FAIL for each expected result. It changes no code.
- In Claude Code, `scout`, `planner` and `reviewer` can start a `clerk`, and `worker` and `verifier` a `clerk` or a `browser`. The `nested-agents.sh` hook refuses any other agent type and any `model` override, and refuses a `model` or `effort` override on the `planner`, which always runs on Fable. A `clerk`, `researcher`, `designer` or `browser` starts nothing.
- The parent gives subagents wide reads, big split changes and reviews, and checks each diff they return. The final review reads the diffs of plan tickets.
- Details for Claude are in [claude/README.md](claude/README.md).

## Safety

- Claude's ask list is the source. Codex, Grok and opencode copy it in their own syntax, and each risky git write asks you first.
- Among others, it covers resets, branch switches, rebases, amends, stashes, history rewrites, force and delete pushes, and branch, repo and release deletes.
- Codex's prefix rules catch only the start of a command. Its rules text covers the rest.
- No tool runs a git hook.

## Why

Git and branches:

- One folder has one branch, one index and one set of files. A branch change by one agent changes the files under every other agent there.
- A worktree has its own index, so its commits and its pull request hold only its own changes.
- Agents work in your folder and branch, so you see each change where you work. You decide when work gets its own worktree.
- Hard limits are permission rules, not text or hooks. In Claude, an ask rule prompts even when the tool approves commands on its own. A Claude hook that times out, crashes or is missing lets the command run.
- Git writes and pull requests wait for your ask, so you decide what changes your work and what leaves your machine.

Short text:

- Less text means better adherence, and each rule line costs context in every request.
- STE and no bold: one meaning per word, and easy to scan.
- `quiet` keeps a long passing log out of the context.
- In Claude Code, the `bash-reads.sh` hook refuses a Bash command that prints a file through `cat`, `sed`, `head`, `tail` or `nl`, and tells the agent to use Read with a line range. The rule as text alone did not hold. A read that pipes into another command, such as `cat f | rg x`, is refused too, because `rg x f` does the same. A redirect to a file, a heredoc, `sed -i`, `tail -f`, a file under a temp folder and a command such as `git diff` still pass. It also catches a reader behind a path such as `/bin/cat`, behind `env`, `sudo`, `xargs` or another wrapper, in a subshell or after `&`, and one that takes its file by `<`. It is a nudge, not a boundary: its header lists what still gets past it.
- One review round and one fix round, never a score: loops of review cost the most time.

Subagents:

- A subagent keeps the main context small: it does the wide read or the long run, and only its result comes back.
- `scout`, `verifier`, `reviewer`, `researcher`, `designer` and `browser` do not edit. In Codex, `designer` inherits the session's permissions and relies on read-only instructions.
- `verifier` starts with a fresh context and has no quota of problems, because invented findings cost extra rounds.
- Subagents do not follow the main session's rules, because "ask me" or "run the checks" would fight their jobs.
- `clerk` costs at least 20 times less than Opus 5.5 for a prompt up to 100K tokens. It is weaker at judgment, so the parent checks each result.
- The parent reviews each diff a subagent returns, because a report is a claim, not proof.

## Skills

The 24 skills are in [skills/](skills/README.md), one copy for every tool:

- `skills/my-skills/`: 16 skills that I wrote, or adapted from other skills, such as `wayfinder` and `handoff` from Matt Pocock's skills.
- `skills/vendored/`: 8 skills from upstream, each with its upstream `LICENSE`.

Use [Context Doctor](skills/my-skills/context-doctor/SKILL.md) to review project `AGENTS.md` files. Its default `checkup` is read-only. Use `treat` to trim existing instructions or `scaffold` to add missing guidance. Run `bash tests/context-doctor.sh` to test the skill.

## License

[MIT](LICENSE), except the vendored skills, which keep their own licenses. [skills/README.md](skills/README.md) names the source of each adapted skill.

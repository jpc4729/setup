# Workflows

Say what you want. For a question, analysis, review or verification alone, Claude checks the sources and reports without edits.

## The flow

1. With `ask first`, Claude gives you options and its recommendation, then waits for your choice.
2. Claude does simple work itself unless you ask for workers. For complex work with dependent steps, it uses the `build-plan` skill, and a `planner` writes tickets. Claude shows the plan path and tickets before it starts workers. With `plan only`, it shows the plan or single ticket and stops.
3. Claude gives each ready ticket to one worker with its files and claims. It favors native subagents for short tasks and the `workbench` skill for large independent tasks in separate Herdr terminals. It starts independent tasks together and starts queued Workbench tasks as slots open. It skips completed tickets on resume and sends a failed check back to the same worker.
4. After edits, Claude runs the `finish` skill without being asked. It reviews the whole change, updates affected docs and checks lint, formatting and types. For code changes, it also runs the full test suite as CI does. If the change affects what a program does, it runs the program and uses the changed path.
5. For a change that is not trivial, `finish` starts the `review-work` skill unless you say `no review`. Claude checks reported defects, fixes those in scope and sends the fixes back at most twice.
6. Claude gives the result, changes, checks and any risk or blocker. If a defect or a `not ready` verdict remains, it says so first.

Planning and review briefs cite files as `path:line`. Reviewers and verifiers get your exact request. Verifiers also get the claims from the plan or your request.

Claude follows the repo's test rules, including for fixes after review. If there are none, it adds a test for each bug fix and each new branch of logic through public behavior. It mocks only external code.

The main session can run up to 3 live Workbench workers or reviewers directly across all runs. Each can run 1 live Workbench child. The child cannot start another Workbench agent. The main session and both levels can use native subagents as needed under their tool rules. Native subagents do not use Workbench slots. The Workbench limits work only when agents cooperate, so agents start each Workbench worker or reviewer only with `herd.py start`, never with a direct `hc run`.

## Who reviews a change

The first matching rule applies.

- Large changes get a deep `reviewer` and a `verifier`. This includes a planned change or any change to a schema, stored data, money, login, permissions, concurrency or an API others use, even in one line.
- Trivial changes need only Claude's own review. These are typo or comment fixes, or changes of at most 30 lines, in any number of files.
- Normal changes get one `reviewer`.

## What to type

```
what you want                 type
----------------------------  ---------------------------------
any task                      just ask
a hard task, at max effort    claude --effort max
a list of fixes               paste it: "Refute these, then fix"
attack a plan, no edits       paste "Attack this plan"
eval a skill                  paste "Eval the skill <name>"
stop after the plan           add "plan only"
options before any work       add "ask first"
proof for risky work          add "verify this"
skip reviewer and verifier    add "no review"
a bug hunt in the review      add "deep review"
proof from two verifiers      add "verify this with two models"
parts built in parallel       add "use workers"
workers in Herdr terminals    /workbench <task>
parallel Herdr workers        add "trigger parallel workbench subagents"
cheap summaries or counts     add "use clerks"
a second review               "review again"
checks after edits            nothing, Claude runs finish itself
commit or push                ask for it explicitly
a bug                         /diagnose <symptom>
a big, unclear idea           /wayfinder <idea>
see the app run               /run
a recipe to prove changes     /verify-setup
bugs in a diff or an area     "find bugs in <diff or path>"
what a PR does                /wtf-pr <PR>
a short list of changes       /changelist, or add <PR, branch, commit or range>
replies to send to others     /replies, or add <who and where>; /replies off
Claude Code's bug review      /code-review
simpler code                  /simplify
write or fix a skill          /skills-claude
review project AGENTS.md      /context-doctor checkup
choose a UX or UI flow        "Ask designer to compare ways to <task>."
review changed UI             /ui-principles review --changed
fix and recheck a screen      /ui-principles fix <path> and rate each attribute
a rough prompt to sharpen     /sharpen-prompt <prompt>
with a session as context     add "use session <id>" or "find the session about <words>"
conflicts after a rule edit   /doctor prompt-audit
a workflow of agents          claude --settings '{"enableWorkflows": true}', then add "ultracode"
a new worktree                "new worktree for <branch or task>"
cleanup after a merge         "pull main and remove this worktree"
```

Workflows are off by default. A workflow stays small, under about 5 agents (`workflowSizeGuideline`), unless the prompt asks for more.

## Prompts to copy

Fill the `<...>` parts. A prompt that says to stop does only that. The others run the whole flow.

When the interaction is open, give `designer` the task, constraints, evidence and any visual direction from the user or product.

```text
Ask designer how to let a visitor change a booking without losing the original slot if the new one is taken. Use <screen or file path> and <support report>. Compare the options, recommend a flow and give a check for that failure.
```

For example, a visitor has a 10 am booking and tries to switch to 11 am. Someone else takes 11 am before confirmation. The visitor should see that 10 am is still booked and be able to choose another time. If you proceed, Claude passes the chosen flow and checks into the plan or implementation brief.

Build a feature:

```text
Build <feature> in <area or path>. Done when <result I can see>.
Out of scope: <what to leave alone>.
```

Fix a list of findings:

```text
Refute these, then fix the ones you cannot disprove, most important first.
Assume each finding is wrong. Keep it only with the input or state that makes it true, and say why you dropped the rest.
One repair. Do not add machinery for a case nothing can reach. A smaller change that meets the request wins.
<paste the findings>
```

Find and fix a bug:

```text
/diagnose <symptom>. It happens when <steps>. Expected: <result>.
```

Review a branch before a pull request:

```text
Review this branch against main. Look for defects in the changes since the branches split.
Each defect needs the input or state that breaks it. A risk no caller, input or stored data can reach is not a defect.
Report the defects in order of importance.
```

Plan only, build later:

```text
Plan only: <work>. Show me the tickets and stop.
```

```text
Attack this plan. Change nothing.
Give it to one fresh `verifier` with only my request word for word, the plan path and the repo, not this conversation, so it reads the plan as a worker will. Claims:
C1 A worker that reads only this plan and the repo can build each ticket on the first try. For each ticket that fails, name what it lacks.
C2 Each assumption the plan depends on holds in the repo. Name the main one, and the input that shows the plan is wrong.
C3 No smaller design meets the Goal. Name one if it exists.
C4 Each ticket is one change you can measure alone. Name each ticket that bundles changes.
C5 Tickets that run at the same time share no file and need no result of each other. Name each pair that does.
Follow Occam's razor, and keep the design highly cohesive and loosely coupled.
```

```text
Build the plan in <plan path>.
If this plan has no attack yet, stop and do that first, with the "Attack this plan" prompt. Change nothing until I say so.
```

Plans are in `~/.local/state/plans/<repo>/`.

Ask for evidence about the code.

```text
How does <thing> work? Give the file and line number for each step.
```

Risky change, with proof:

```text
<task>. Verify this. Each claim is one yes/no check a run can fail:
<claim, such as "the migration keeps every row">
```

Check a page in a real browser:

```text
<UI change>. Check it in agent-browser at <url> and show a screenshot.
```

A long job toward one number:

```text
/goal <number> reaches <target>, measured by <command>. Make one change at a time and measure after each. Revert a change that does not move the number. Do not delete a feature or a test. Stop after 50 turns.
```

Eval a skill:

```text
Eval the skill <name>, then improve it. Change nothing else.
1. Take 10 real tasks that used it, inputs unchanged. If you cannot find 10, ask me.
2. Write 8 yes/no questions, one fact each. Show them and wait.
3. Run each task in a fresh subagent with only the skill and that input. Do not post or spend. Write what those steps would do.
4. A separate subagent judges. It sees only the input and the output. I grade all 10 first. Continue only when the judge matches me on 9 of 10, and fails the ones I failed.
5. Take the question with the worst pass rate. Try two fixes. Keep one only when that question passes on at least 2 more tasks and no other question drops.
6. Save the new skill as a new file. Give me the before and after scores and the lines you changed.
```

Continue in a fresh session:

```text
/handoff <what the next session does>
```

Then `/clear`, and paste the kickoff prompt that `/handoff` printed.

## Keep it quick

- One task in a session. Type `/clear` between unrelated tasks.
- A session went wrong: `/retro`.

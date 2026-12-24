---
name: review-work
description: "Get an independent review of work that is not trivial, or when the user says verify this, deep review, two models or review again. Main session only."
argument-hint: "[verify | deep | two models] [target]"
---

# Review work

Start fresh agents, by the size of the change:

- Large: one deep `reviewer` and one `verifier`. This is a planned change, or one of any size to a schema, stored data, money, login, permissions, concurrency or an API that others use.
- All else: one `reviewer`.

The user can name more: `verify this` is a `verifier`, `two models` is two on different models or efforts, or one if your rules file allows no other, `deep review` is a deep `reviewer`, and `review again` is one fresh `reviewer`. If the change is trivial or the user asks only for a review, start just the agents that they name. If they name none, the size decides.

In Claude Code, set a deep `reviewer` to `effort: xhigh`. Use `effort: max` only on Opus and only if the user asks for max or `two models`, or a defect is hard to test and costly to undo. Start that brief with `Max: <reason>` and report why.

Give each agent the user's exact request, the changed paths and the commit, range or working tree. Keep the brief short. Cite files as `path:line` without copying their contents. Name unrelated edits. Leave out your own verdict. For a deep review, write `depth: deep` and ask it to trace failure paths through callers and check edge cases. Give a `verifier` the claims from the plan or the request. Never derive them from the result.

If the user asked only for a review or a verification, report the result and edit nothing. Else:

1. Reproduce each reported failure before you fix it, and drop one that you cannot. For a design finding, confirm its cost in the source.
2. Fix confirmed defects in scope. Apply the [test rule in `finish`](../finish/SKILL.md) and rerun the affected checks. Send the fixes to the same agent to check only its open findings and what the fixes could change. Do this at most twice. `ready with notes` is a pass: fix its notes in scope and send nothing back. Do not repeat the rest of `finish`.
3. Name each finding that you dropped or left open, with the reason. If a defect or `not ready` remains, put it first in your report and do not call the work done.

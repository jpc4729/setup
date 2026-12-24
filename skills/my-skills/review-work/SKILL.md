---
name: review-work
description: "Get an independent review of work that is not trivial, or when the user says verify this, deep review, two models or review again. Main session only."
argument-hint: "[verify | deep | two models] [target]"
---

# Pick fresh agents

Large, one deep `reviewer` and one `verifier`: planned work, or any change to a schema, stored data, money, login, permissions, concurrency or an API that others use.
Trivial, none: a typo, a comment or at most 30 changed lines, without those risks.
All else, one `reviewer`.
The user's words win. `verify this` is a `verifier`, `deep review` a deep `reviewer` and `review again` a fresh `reviewer`. `two models` is two verifiers on different models or efforts, or one if your rules allow no other.

# Brief them

Give each the user's exact request, the changed paths, the revision or working tree, and the unrelated edits to ignore. Cite files as `path:line`. Leave out your verdict.
Write `depth: deep` for a deep review. Give a `verifier` the claims from the plan or the request, never from the result.

# Use the result

If the user asked only for a review, report it and edit nothing.
Confirm each finding with a run or in the source, and drop the others. Fix the confirmed ones in scope and rerun their checks.
Send the fixes to the same agent, at most twice, to check only its open findings and what the fixes touch. `ready with notes` is a pass: fix the notes and send nothing back.
Report first what is still broken, then what you dropped or left open and why. With a defect or `not ready` left, the work is not done.

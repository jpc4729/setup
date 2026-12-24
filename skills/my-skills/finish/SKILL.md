---
name: finish
description: "Close a change to files before you call it done. Main session only."
---

Read the whole diff, workers' changes included. Fix wrong behavior, drift from the request, needless code and unclear names in scope. Report the rest.
Remove what the change made obsolete and update the affected docs.
Follow the repo's test rules, also for fixes after review. If it has none, test each bug fix and new branch of logic through public behavior, and mock only external code.
Run lint, format and type checks on the changed files, or wider if other code can break, and for code the full CI suite once. Prefix them with `quiet`. Skip what already passed on this content. Report unrelated failures and leave them alone.
If behavior changed, run the program on local or test data, use the changed path and try to break it. Follow the repo's `verify` or `run-*` skill if it has one. If it cannot run, say why.
Use the `review-work` skill, unless the user said `no review` or the change only fixes a typo or a comment.

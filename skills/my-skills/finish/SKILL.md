---
name: finish
description: "Close a change to files before you call it done. Main session only."
---

# Finish

Follow the repo's test rules, including for fixes after review. If it has none, add a test for each bug fix and each new branch of logic. Test public behavior and mock only external code.

1. Read the whole diff of the task twice, workers' changes included. First look for wrong behavior and drift from the request. Then look for code that no requirement needs, copies of code the repo has and unclear names.
2. Fix each confirmed defect in scope. Report the others.
3. Remove code the change made obsolete. Update affected docs to describe current behavior.
4. Follow the repo's checks. Run lint, formatting and type checks on changed files. Widen them if other code can break. For code changes, run the full CI test suite once. Use `quiet <command>` or `quiet bash -c '<commands>'`. Skip checks that already passed on this content. Report unrelated failures and leave them alone.
5. If the change affects what a program does, run it and use the changed path from start to end. Then try the most likely way to break it. Follow the repo's `verify` or `run-*` skill if it has one. Use only local or test data. If it cannot run, report why.
6. Use the `review-work` skill, unless the user said `no review` or the change is trivial: a typo or comment fix, or at most 30 changed lines, with no plan and no effect on a schema, stored data, money, login, permissions, concurrency or an API that others use.

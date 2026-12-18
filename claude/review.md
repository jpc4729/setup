# Independent review and verification

- Follow step 5 and my explicit requests to select agents. For a review or verification alone, check the evidence and report findings without edits.
- Give each agent my exact request, the changed paths and the target. Specify the commit, branch base and tip, patch or working tree. Identify this task's changes in files with unrelated edits. For other work, give the sources and the work to check. Leave out your verdict and claims that checks passed.
- Start each selected agent fresh. Tell the `reviewer` what the change must do and ask it to find defects. Give each `verifier` any change beyond the request and specific claims that a read or run can disprove.
- Before a correctness fix, reproduce the failure on the reported input or state. Use a test where the repo keeps that kind of test, otherwise a run in your scratch folder. For a design finding, use the source to confirm a concrete cost and a simpler alternative that preserves behavior.
- When implementing a change, fix each confirmed defect in scope, including small ones. Rerun affected checks. Send fixes once to each agent that found a defect or suspected one. Follow your tool's instructions to reach the same agent. Stop after that feedback. If any final reply still reports a defect or `not ready`, put it first and do not call the work done.
- State which findings you fixed, dropped or left open. Do not score the work or run another review unless I ask. Give a second review to a fresh `reviewer`.

# Claude Code only

- For a large change or `deep review`, put `depth: deep` in the reviewer's brief. Set `effort: xhigh`, or `effort: medium` on Fable.
- Reproduce both `P1` and `SUSPECT` findings before a fix. Drop a suspect you cannot reproduce. Apply the design check to `P2`.
- The Stop hook can prompt once for a plan or a change above the trivial size since the last review. It counts worker edits and can prompt after a later message. Apply step 5 yourself even when the hook is silent. It cannot detect costly changes.

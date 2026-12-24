---
name: handoff
description: "Write a handoff document and kickoff prompt for a new session"
argument-hint: "[what the next session will do]"
disable-model-invocation: true
metadata:
  short-description: "Handoff document and kickoff prompt"
---

Write a document, then a kickoff prompt, for a new session that may use another tool and sees nothing of this one. If the user names a focus, fit both to it.

# Document

First finish or undo the current step, so no file is half edited.
Save it in the folder that `scratch handoff` prints, else in the system's temporary folder, never in the workspace. Keep the file and give its path. If you cannot write files, print it.
Give the goal, limits and definition of done. Give what is done, what remains in order, what is broken or blocked, and the open questions and approvals. A handoff grants no new permission.
Give the repo, branch, changed files and the checks you ran with their results. Mark what you did not verify.
Give each decision with its reason, and each failed approach with why it failed.
Name plans, issues and commits by path or URL. Copy only facts that the next session cannot reach. Leave out secrets and personal data.

# Kickoff prompt

Print one short code block that starts with `Read <handoff path>, then`. Give the goal, the definition of done and any limit. Tell the session to check the current state, take the next open step and ask for access that it lacks.
If it cannot read the file, tell the user to attach it.

# User request

$ARGUMENTS

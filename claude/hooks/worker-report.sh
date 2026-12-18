#!/usr/bin/env bash
set -euo pipefail

# SubagentStop on worker: the report's first line must start with `Done`,
# `Partly done`, `Blocked` or `Answer:`, the outcome the parent acts on, as
# worker.md asks. A `Done`, `Partly done` or `Blocked` report may have at most
# 1500 characters, because each report stays in the parent's chat and the
# parent reads the diff and reruns the checks itself; an `Answer:` has no cap,
# as the answer is the content. Exit 2 sends the reason back to the worker,
# which then writes the report again. It blocks once: with `stop_hook_active`
# set, the worker stops whatever it wrote. List marks, `#`, `*` and backticks
# before the word do not count. Any failure, such as bad JSON, no jq or no
# `last_assistant_message`, lets the worker stop.

{ payload=$(< /dev/stdin); } 2> /dev/null || payload=$(cat)
reason=$(jq -r '
  if .stop_hook_active == true or (.last_assistant_message | type) != "string" then empty
  else
    .last_assistant_message as $report
    | ([$report | splits("\n") | gsub("[`*]"; "") | sub("^[\\s>#-]+"; "")
      | select(. != "")] | first // "") as $first
    | "Keep a `Done`, `Partly done` or `Blocked` report to 1500 characters at most: name the changed files and checks, not their output or the diff. The parent can ask you for detail." as $cap
    | if $first | test("^answer:"; "i") then empty
    elif $first | test("^(done|partly done|blocked)\\b"; "i") | not then
      "Start the first line of your report with `Done`, `Partly done`, `Blocked` or `Answer:`."
        + (if ($report | length) > 1500 then " \($cap)" else "" end)
        + " Then write the whole report again."
    elif ($report | length) > 1500 then
      "Your report has \($report | length) characters. \($cap) Then write the whole report again."
    else empty end
  end' <<< "$payload" 2> /dev/null) || exit 0

[[ -z $reason ]] && exit 0
echo "$reason" >&2
exit 2

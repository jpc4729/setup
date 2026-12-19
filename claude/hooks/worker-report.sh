#!/usr/bin/env bash
set -euo pipefail

# SubagentStop on worker: the report's first line must start with `Done`,
# `Partly done`, `Blocked` or `Answer:`, the outcome the parent acts on, as
# worker.md asks. A `Done` report may have at most 1500 characters, about a
# first line and one line for each of its five items, because each report
# stays in the parent's chat and the parent reads the diff and reruns the
# checks itself. `Partly done`, `Blocked` and `Answer:` have no cap: they carry
# the questions, evidence or answer that the parent needs. Exit 2 sends the
# reason back to the worker, which then writes the report again. It blocks
# once: with `stop_hook_active` set, the worker stops whatever it wrote. List
# marks, `#`, `*` and backticks before the word do not count. Any failure, such
# as bad JSON, no jq or no `last_assistant_message`, lets the worker stop.

{ payload=$(< /dev/stdin); } 2> /dev/null || payload=$(cat)
reason=$(jq -r '
  if .stop_hook_active == true or (.last_assistant_message | type) != "string" then empty
  else
    .last_assistant_message as $report
    | ([$report | splits("\n") | gsub("[`*]"; "") | sub("^[\\s>#-]+"; "")
      | select(. != "")] | first // "") as $first
    | "Keep a `Done` report to 1500 characters at most: one line for each item of the report, with no steps you took, no restated brief and no command output. The parent can ask you for detail." as $cap
    | if $first | test("^answer:"; "i") then empty
    elif $first | test("^(done|partly done|blocked)\\b"; "i") | not then
      "Start the first line of your report with `Done`, `Partly done`, `Blocked` or `Answer:`."
        + (if ($report | length) > 1500 then " \($cap)" else "" end)
        + " Then write the whole report again."
    elif ($first | test("^done\\b"; "i")) and ($report | length) > 1500 then
      "Your report has \($report | length) characters. \($cap) Then write the whole report again."
    else empty end
  end' <<< "$payload" 2> /dev/null) || exit 0

[[ -z $reason ]] && exit 0
echo "$reason" >&2
exit 2

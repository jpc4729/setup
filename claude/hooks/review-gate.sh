#!/usr/bin/env bash
set -euo pipefail

# Stop: when files in this repo changed after the last `reviewer` or
# `verifier`, block once and tell Claude to do step 5 of CLAUDE.md.
#
# - A change is an Edit, Write, MultiEdit or NotebookEdit under the repo, or a
#   `worker`, started or sent a message. A `clerk` or other agent is not a
#   change, as most of them only read; their edits show at the next change.
# - A review is a `reviewer` or `verifier` call whose result is not an error,
#   or a SendMessage to one. Each Agent result maps an agent id to its type,
#   so a SendMessage finds its agent.
# - Changes add up over your prompts until a review, as a task can span them.
#   Only a prompt you type counts, not a task notification or a compaction.
#   "no review" in your prompt clears the changes and the plan, and the hook
#   ignores changes until your next prompt. It counts at the end of the
#   prompt, or as its own clause: after the start or a mark such as `,` `(`
#   or a backtick, and not followed by another word except "please" or
#   "needed". A plan made then still counts when it is
#   built at a later prompt.
# - The size is the diff from the last commit before the first unreviewed
#   change, so a commit does not hide it. It covers the edited files, or the
#   whole repo when an agent made changes, as the transcript does not name
#   its files, or when an edited path has a `.` or `..` part. Trivial (at most SMALL_FILES files and SMALL_LINES lines)
#   passes, except while agents build a plan, from a `planner` to the next
#   review: that is tier large. The hook cannot see a costly area, so for a
#   small change there step 5 applies by its text alone.
# - It blocks once: with `stop_hook_active` set, or a background subagent or
#   workflow running, Claude stops. It cannot see a change
#   made through Bash. Any failure, such as bad JSON, no jq or no git, lets
#   Claude stop. A transcript line that is not JSON is skipped.

SMALL_FILES=2 SMALL_LINES=30 SMALL_BYTES=65536

{ payload=$(< /dev/stdin); } 2> /dev/null || payload=$(cat)
IFS=$'\t' read -r active bg transcript cwd < <(jq -r '[
  (.stop_hook_active // false),
  ([(.background_tasks // [])[] | select((.type? // "subagent") | IN("subagent", "workflow"))] | length),
  (.transcript_path // ""), (.cwd // "")] | @tsv' \
  <<< "$payload" 2> /dev/null) || exit 0
[[ $active == false && $bg == 0 && -f $transcript && -d $cwd ]] || exit 0
cd "$cwd" && root=$(git rev-parse --show-toplevel 2> /dev/null) || exit 0
# git gives the resolved root (/private/tmp/...), and Claude can write the path
# that cwd uses (/tmp/...), so a path under either one is in the repo.
prefix=$(git rev-parse --show-prefix 2> /dev/null) || exit 0
lroot="${cwd%/}/"
lroot="${lroot%"$prefix"}"

# One pass over the transcript. Line 1 is "<unreviewed> <plan build>
# <whole diff> <time of the first unreviewed change>", then one edited repo
# path per line. `types` maps a tool call id, then an agent id, to the agent
# type. `pending` holds the review calls that wait for their result.
state=$(jq -Rrn --arg root "$root/" --arg lroot "$lroot" '
  def text: if (.message.content | type) == "string" then .message.content
    else [.message.content[]? | select(.type? == "text") | .text] | join(" ") end;
  def prompt: .type == "user" and (.isMeta | not) and (.isCompactSummary | not)
    and ((.origin.kind // "human") == "human")
    and (text | length > 0) and (text | startswith("<task-notification") | not);
  def clear: .change = -1 | .since = "" | .worker = false | .whole = false | .planner = false | .paths = [];
  def changed($d): if .skip then . elif .change > .review then .change = .i
    else .change = .i | .since = ($d.timestamp // "") end;
  def reviewed: .review = .i | .since = "" | .worker = false | .whole = false | .planner = false | .paths = [];
  reduce (inputs | fromjson? | select(type == "object" and (.isSidechain | not))) as $d (
    {i: 0, change: -1, review: -1, since: "", planner: false, worker: false, whole: false, skip: false,
      paths: [], types: {}, pending: {}};
    .i += 1
    | if ($d | prompt) then
        (if .skip then (.planner and (.worker | not)) as $plan | clear | .planner = $plan else . end)
        | .skip = ($d | text | ascii_downcase
          | test("(^|[,.;:!?()\\[`\"\\x27\\n-]\\s*)no review\\b(?!\\s+(?!please\\b|needed\\b)[a-z])|\\bno review[.!]?\\s*$"))
        | if .skip then clear else . end
      elif $d.type == "assistant" then
        reduce ($d.message.content[]? | select(.type? == "tool_use")) as $t (.;
          ($t.input.file_path // $t.input.notebook_path // "") as $p
          | (if $t.name == "Agent" then $t.input.subagent_type // ""
            elif $t.name == "SendMessage" then .types[($t.input.to // "" | tostring | split(" ")[0])] // ""
            else "" end) as $type
          | (if $t.name == "Agent" then .types[$t.id // ""] = $type else . end)
          | if ($t.name | test("^(Edit|Write|MultiEdit|NotebookEdit)$"))
            and ($p | startswith($root) or startswith($lroot))
          then changed($d) | ($p | ltrimstr($root) | ltrimstr($lroot)) as $rel
            | if $rel | test("(^|/)\\.\\.?(/|$)") then .whole = true else .paths += [$rel] end
          elif $type == "worker" then changed($d) | .worker = true
          elif ($type | test("^(reviewer|verifier)$")) and $t.name == "Agent" then .pending[$t.id // ""] = true
          elif $type | test("^(reviewer|verifier)$") then reviewed
          elif $type == "planner" then .planner = true
          else . end)
      elif $d.type == "user" then
        reduce ($d.message.content[]? | select(.type? == "tool_result")) as $r (.;
          ($r.tool_use_id // "") as $id
          | (if .pending[$id] and ($r.is_error | not) then reviewed else . end)
          | del(.pending[$id])
          | if ($d.toolUseResult | type) == "object" and ($d.toolUseResult.agentId | type) == "string"
            then .types[$d.toolUseResult.agentId] = (.types[$id] // "") else . end)
      else . end)
  | "\(.change > .review) \(.planner and .worker) \(.worker or .whole) \(.since)", (.paths | unique[])' \
  < "$transcript" 2> /dev/null) || exit 0
read -r unreviewed planner worker since <<< "$state"
[[ $unreviewed == true ]] || exit 0

cd "$root" || exit 0 # the paths are relative to the repo root
base=HEAD
if [[ -n $since ]]; then
  before=$(git rev-list -1 --before="$since" HEAD 2> /dev/null) || before=
  [[ -z $before ]] || base=$before
fi
paths=()
if [[ $worker == false ]]; then
  while IFS= read -r p; do paths+=("$p"); done < <(tail -n +2 <<< "$state")
fi
git=(git --literal-pathspecs)
files=0 lines=0
while IFS=$'\t' read -r added deleted _; do
  files=$((files + 1))
  [[ $added == - ]] || lines=$((lines + added + deleted))
done < <("${git[@]}" diff "$base" --numstat -- "${paths[@]+"${paths[@]}"}" 2> /dev/null)
# New files: count each one, and their lines only while the size can still
# be trivial. A file over SMALL_BYTES counts as past trivial with no read.
# awk reads `./name`, so a name with `=` is a file, not an assignment.
new=()
while IFS= read -r -d '' f; do
  files=$((files + 1))
  new+=("./$f")
done < <(
  "${git[@]}" ls-files --others --exclude-standard -z -- "${paths[@]+"${paths[@]}"}" 2> /dev/null
)
for f in "${new[@]+"${new[@]}"}"; do
  ((files <= SMALL_FILES && lines <= SMALL_LINES)) || break
  [[ -f $f && -r $f ]] || continue
  if (($(wc -c < "$f") > SMALL_BYTES)); then
    lines=$((lines + SMALL_LINES + 1))
  else
    lines=$((lines + $(awk 'END { print NR }' "$f" 2> /dev/null || echo 0)))
  fi
done

why="Review gate: no reviewer has checked the change ($files files, $lines lines or more"
pause="If the work is not finished, or you wait for an answer from the user, say so in one line and stop."
if [[ $planner == true ]]; then
  echo "$why, after a plan). Do step 5 now: tier large when this change builds the plan, else by size. Then report. $pause" >&2
elif ((files > SMALL_FILES || lines > SMALL_LINES)); then
  echo "$why). Do step 5 now: by this count the tier is normal, or large in a costly area, or trivial for a typo or comment fix. Then report. $pause" >&2
else
  exit 0
fi
exit 2

#!/usr/bin/env bash
set -euo pipefail

# Stop: when files in this repo changed after the last `reviewer` or
# `verifier`, block once and tell Claude to do step 5 of CLAUDE.md.
#
# - A change is an Edit, Write, MultiEdit or NotebookEdit under the repo, or a
#   `worker`, started or sent a message. A `clerk` or other agent that the
#   main session starts is not a change, as most of them only read; their
#   edits count only where a path counts by its diff.
# - A review is a `reviewer` or `verifier` call whose result is not an error,
#   or a SendMessage to one. Each Agent result maps an agent id to its type,
#   so a SendMessage finds its agent.
# - Changes add up over your prompts until a review, as a task can span them.
#   It blocks only when a change came after your last prompt, or after its
#   last block, so a reply that changes nothing, such as an answer or a wait
#   for you, passes, and a change whose Stop it skipped still counts. The task
#   notification of a `worker` that ends is a change.
#   Only a prompt you type counts, not a task notification or a compaction.
#   "no review" in your prompt clears the changes and the plan, and the hook
#   ignores changes until your next prompt. It counts at the end of the
#   prompt, or as its own clause: after the start or a mark such as `,` `(`
#   or a backtick, and not followed by another word except "please" or
#   "needed". A plan made then still counts when it is
#   built at a later prompt.
# - After a review, the size is the lines that the edits since it change,
#   taken from their inputs, as the diff of a file also holds the lines that
#   the review saw. An edit that failed counts nothing, and an ignored file
#   does not count, as in a diff. A path that a Write, a NotebookEdit or an
#   Edit with `replace_all` changed, whose old text the input does not show,
#   counts by its diff, as does each path before any review: the diff from
#   the last commit before the first unreviewed change, so a commit does not
#   hide it. Both cover the edited files. A `worker`'s own edits since the
#   review come the same way from its transcript, which Claude Code keeps in
#   `<session>/subagents/agent-<id>.jsonl`. The diff covers the whole repo
#   when a worker's id or transcript is missing, as then nothing names its
#   files, or when an edited path has a `.` or `..` part. Trivial (at most SMALL_FILES files and SMALL_LINES lines)
#   passes, except while agents build a plan, from a `planner` to the next
#   review: that is tier large. The hook cannot see a costly area, so for a
#   small change there step 5 applies by its text alone.
# - It blocks once: with `stop_hook_active` set, or a background subagent or
#   workflow running, Claude stops. It cannot see a change
#   made through Bash. Any failure, such as bad JSON, no jq or no git, lets
#   Claude stop. A transcript line that is not JSON is skipped.
# - An hc worker of the workbench skill (HERD_WORKER=1, set by its template) is
#   never blocked: its coordinator reviews the whole change.

SMALL_FILES=2 SMALL_LINES=30 SMALL_BYTES=65536
# About 3 ms of jq for one edit, so 500 such edits take about 1.5 s.
DIFF_CELLS=2500

{ payload=$(< /dev/stdin); } 2> /dev/null || payload=$(cat)
[[ ${HERD_WORKER:-} == 1 ]] && exit 0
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

# Adds to `files` and `lines` the size of the diff from the last commit before
# the time $1 (or from HEAD), of the paths after it, or of the whole repo.
count_diff() {
  local since=$1 base=HEAD before added deleted f new=()
  shift
  if [[ -n $since ]]; then
    before=$(git rev-list -1 --before="$since" HEAD 2> /dev/null) || before=
    [[ -z $before ]] || base=$before
  fi
  local git=(git --literal-pathspecs)
  while IFS=$'\t' read -r added deleted _; do
    files=$((files + 1))
    [[ $added == - ]] || lines=$((lines + added + deleted))
  done < <("${git[@]}" diff "$base" --numstat -- "$@" 2> /dev/null)
  # New files: count each one, and their lines only while the size can still
  # be trivial. A file over SMALL_BYTES counts as past trivial with no read.
  # awk reads `./name`, so a name with `=` is a file, not an assignment.
  while IFS= read -r -d '' f; do
    files=$((files + 1))
    new+=("./$f")
  done < <("${git[@]}" ls-files --others --exclude-standard -z -- "$@" 2> /dev/null)
  for f in "${new[@]+"${new[@]}"}"; do
    ((files <= SMALL_FILES && lines <= SMALL_LINES)) || break
    [[ -f $f && -r $f ]] || continue
    if (($(wc -c < "$f") > SMALL_BYTES)); then
      lines=$((lines + SMALL_LINES + 1))
    else
      lines=$((lines + $(awk 'END { print NR }' "$f" 2> /dev/null || echo 0)))
    fi
  done
}

# The size of the edits in one transcript, shared by the pass over the main
# session and the pass over each worker's own transcript. `edited` gives the
# repo path of an edit call. `record` adds its lines to `paths`, and its mark
# to count the path by its diff to `by_diff`, and keeps both in `sizes` by
# call id, so `failed` takes them back when the result is an error. `hunk`
# counts the lines that an Edit changes, as `git diff --numstat` would: the
# lines that are not in the longest run of lines (`common`) the old and the
# new text share in order. A line that only one text has is never in that
# run, and when those lines are already past trivial, that count is the
# size. Else the search runs without them, past the lines the texts share at
# their start and end, if at most DIFF_CELLS pairs of lines are left; past
# that, it counts each line left as changed. The first and last line of an
# edit can be part of a line, so a count can differ from git by about 2
# lines. An input that `size` cannot read counts as past trivial.
# shellcheck disable=SC2016 # the $ names are jq variables
size_defs='
  def lines: (. // "") | tostring | if . == "" then [] else rtrimstr("\n") | split("\n") end;
  def counts: reduce .[] as $line ({}; .[$line] += 1);
  def excess($c; $other): [$c | to_entries[] | .value - ($other[.key] // 0) | select(. > 0)] | add // 0;
  def ends($a; $b): ([($a | length), ($b | length)] | min) as $m
    | (first(range(0; $m) | select($a[.] != $b[.])) // $m) as $p
    | [$p, (first(range(0; $m - $p) | select($a[-1 - .] != $b[-1 - .])) // ($m - $p))];
  def common($a; $b): reduce $a[] as $x ([range(0; ($b | length) + 1) | 0];
      . as $up | reduce range(0; $b | length) as $j ([0];
        . + [if $x == $b[$j] then $up[$j] + 1 else ([.[$j], $up[$j + 1]] | max) end]))
    | .[-1];
  def hunk($a; $b): ($a | counts) as $ca | ($b | counts) as $cb
    | (excess($ca; $cb) + excess($cb; $ca)) as $unshared
    | if $unshared >= $big then $unshared else
        [$a[] | select($cb[.])] as $x | [$b[] | select($ca[.])] as $y
        | ends($x; $y) as [$p, $s]
        | $x[$p:($x | length) - $s] as $mx | $y[$p:($y | length) - $s] as $my
        | (if ($mx | length) * ($my | length) <= $cells then common($mx; $my) else 0 end) as $shared
        | ($a | length) + ($b | length) - 2 * ($p + $s + $shared) end;
  # Texts that differ only in a final newline split into the same lines; such an
  # edit counts as 1 line, where git counts 2, so its file still counts.
  def edit_lines($old; $new): [hunk($old | lines; $new | lines), (if $old != $new then 1 else 0 end)] | max;
  def size: .input as $in
    | if .name == "Edit" then edit_lines($in.old_string; $in.new_string)
      elif .name == "MultiEdit" then
        [$in.edits | if type == "array" then .[] else error end | edit_lines(.old_string; .new_string)]
        | add // 0
      else 0 end;
  def tool_uses: .message.content[]? | select(.type? == "tool_use")
    | .input |= (objects // {}) | .name |= tostring | .id |= (. // "" | tostring);
  def edited($t): ($t.input.file_path // $t.input.notebook_path // "" | tostring) as $p
    | select(($t.name | test("^(Edit|Write|MultiEdit|NotebookEdit)$")) and ($p | startswith($root) or startswith($lroot)))
    | $p | ltrimstr($root) | ltrimstr($lroot);
  def record($t; $rel): if $rel | test("(^|/)\\.\\.?(/|$)") then .whole = true
    else (try ($t | size) catch $big) as $n
      | (if ($t.name | IN("Write", "NotebookEdit"))
          or ([$t.input | .replace_all?, (.edits[]? | objects | .replace_all?)] | any(. == true))
        then 1 else 0 end) as $by_diff
      | .paths[$rel] += $n | .by_diff[$rel] += $by_diff | .sizes[$t.id] = [$rel, $n, $by_diff] end;
  def failed($r): ($r.tool_use_id // "" | tostring) as $id | .sizes[$id] as $s
    | (if $s and $r.is_error == true then .paths[$s[0]] -= $s[1] | .by_diff[$s[0]] -= $s[2] else . end)
    | del(.sizes[$id]);
  def path_lines($all): .by_diff as $by_diff
    | .paths | to_entries[] | "\(.value)\t\($all or ($by_diff[.key] // 0) > 0)\t\(.key)";
'
jq_args=(--arg root "$root/" --arg lroot "$lroot" --argjson big $((SMALL_LINES + 1)) --argjson cells "$DIFF_CELLS")

# One pass over the main transcript. Line 1 is "<unreviewed> <plan build>
# <whole diff> <time of the first unreviewed change>", line 2 is "<before any
# review>|<time of the last review>|<worker ids>", then "<lines the edits
# since the review change>\t<count by diff>\t<path>" per edited repo path;
# before any review, each path counts by its diff. `types` maps a tool call
# id, then an agent id, to the agent type. `pending` holds the review calls
# that wait for their result, with the time of the call, which is the time
# of the review. `workers` holds the id of each worker that changed something
# since the review, and `spawning` each worker call that waits for its id;
# with no id, the whole diff counts. `ran` holds each worker call whose result
# is an error: a refusal did nothing, but a worker that ran and then failed
# left a meta file that names its call.
state=$(jq -Rrn "${jq_args[@]}" "$size_defs"'
  def text: if (.message.content | type) == "string" then .message.content
    else [.message.content[]? | select(.type? == "text") | .text] | join(" ") end;
  def prompt: .type == "user" and (.isMeta | not) and (.isCompactSummary | not)
    and ((.origin.kind // "human") == "human")
    and (text | length > 0) and (text | startswith("<task-notification") | not);
  # A notification that comes in the middle of a turn is only a queued command.
  def note: if .type == "user" then text
    elif .attachment.type? == "queued_command" then .attachment.prompt // "" | tostring else "" end;
  def reset($d): .from = ($d.timestamp // "" | tostring) | .since = "" | .worker = false | .whole = false
    | .planner = false | .paths = {} | .by_diff = {} | .sizes = {} | .workers = {} | .spawning = {} | .ran = {} | .unknown = false;
  def clear($d): .change = -1 | reset($d);
  def reviewed($d): .review = .i | reset($d);
  def changed($d): if .skip then . else
    (if .change > .review then . else .since = ($d.timestamp // "") end) | .change = .i end;
  def worker_changed($d; $id): changed($d) | .worker = true
    | if $id | test("^[A-Za-z0-9_-]+$") then .workers[$id] = true else .unknown = true end;
  reduce (inputs | fromjson? | select(type == "object" and (.isSidechain | not))) as $d (
    {i: 0, change: -1, review: -1, asked: -1, gated: -1, skip: false, types: {}, pending: {}} | reset({});
    .i += 1
    | (if $d.type == "user" and $d.isMeta == true and ($d | text | contains("Review gate: ")) then .gated = .i else . end)
    | if ($d | prompt) then
        .asked = .i
        | (if .skip then (.planner and (.worker | not)) as $plan | clear($d) | .planner = $plan else . end)
        | .skip = ($d | text | ascii_downcase
          | test("(^|[,.;:!?()\\[`\"\\x27\\n-]\\s*)no review\\b(?!\\s+(?!please\\b|needed\\b)[a-z])|\\bno review[.!]?\\s*$"))
        | if .skip then clear($d) else . end
      elif $d.type == "assistant" then
        reduce ($d | tool_uses) as $t (.;
          (if $t.name == "Agent" then $t.input.subagent_type // "" | tostring
            elif $t.name == "SendMessage" then .types[($t.input.to // "" | tostring | split(" ")[0])] // ""
            else "" end) as $type
          | (if $t.name | IN("Agent", "SendMessage") then .types[$t.id] = $type else . end)
          | (first(edited($t)) // null) as $rel
          | if $rel != null then changed($d) | record($t; $rel)
          elif $type == "worker" and $t.name == "Agent" then changed($d) | .worker = true | .spawning[$t.id] = true
          elif $type == "worker" then worker_changed($d; $t.input.to // "" | tostring | split(" ")[0])
          elif ($type | test("^(reviewer|verifier)$")) and $t.name == "Agent" then .pending[$t.id] = ($d.timestamp // "" | tostring)
          elif $type | test("^(reviewer|verifier)$") then reviewed($d)
          elif $type == "planner" then .planner = true
          else . end)
      elif $d.type == "user" or $d.type == "attachment" then
        # A background worker reports in a task notification, after a later
        # prompt too, so its turn is a change.
        (first($d | note | select(startswith("<task-notification"))) // "") as $note
        | (($note | capture("<tool-use-id>(?<id>[^<]*)</tool-use-id>") | .id) // "") as $tool
        | (($note | capture("<task-id>(?<id>[^<]*)</task-id>") | .id) // "") as $agent
        | (if .types[$tool] == "worker" then worker_changed($d; $agent) else . end)
        | (($d.toolUseResult | objects | .agentId | strings) // null) as $launched
        | reduce ($d.message.content[]? | select(.type? == "tool_result")) as $r (.;
          ($r.tool_use_id // "" | tostring) as $id
          | (if .pending[$id] and ($r.is_error | not) then reviewed({timestamp: .pending[$id]}) else . end)
          | del(.pending[$id])
          | failed($r)
          | (if .spawning[$id] and $launched then .workers[$launched] = true | del(.spawning[$id])
              elif .spawning[$id] and $r.is_error == true then .ran[$id] = true | del(.spawning[$id]) else . end)
          | if $launched then .types[$launched] = (.types[$id] // "") else . end)
      else . end)
  | "\(.change > .review and (.change > .asked or .gated < .change)) \(.planner and .worker) \(.whole or .unknown or (.spawning | length > 0)) \(.since)",
    "\(.review < 0)|\(.from)|\(.workers | keys | join(" "))|\(.ran | keys | join(" "))",
    path_lines(.review < 0)' \
  < "$transcript" 2> /dev/null) || exit 0
{
  read -r unreviewed planner whole since
  IFS='|' read -r before_review reviewed_at worker_ids failed_calls
} <<< "$state"
[[ $unreviewed == true ]] || exit 0

# Each worker's own edits since the review come from its transcript, which
# Claude Code keeps beside the session's, and so do the edits of each agent
# that it starts, such as a `clerk`, up to 3 levels. With one transcript
# missing, the whole diff counts, as the hook cannot name the agent's files.
# A change that an agent makes through Bash is not seen, as in the session.
agents="$transcript"
agents="${agents%.jsonl}/subagents"
worker_lines=
queue=$worker_ids
# A failed worker call with no meta file was refused, so it did nothing.
metas=("$agents"/*.meta.json)
for call in $failed_calls; do
  [[ -e ${metas[0]} ]] || break
  # A meta file ends with no newline, so each is read alone.
  while IFS= read -r meta; do
    if jq -e --arg call "$call" '.toolUseId? == $call' "$meta" > /dev/null 2>&1; then
      queue+=" $(basename "$meta" .meta.json | sed 's/^agent-//')"
    fi
  done < <(grep -lF -- "$call" "${metas[@]}" 2> /dev/null)
done
seen=" " level=0
while [[ $whole == false && -n ${queue// /} ]]; do
  ((level++ < 3)) || {
    whole=true
    break
  }
  read -ra ids <<< "$queue"
  queue='' own=()
  for id in "${ids[@]}"; do
    [[ $seen != *" $id "* ]] || continue
    seen+="$id "
    if [[ $id =~ ^[A-Za-z0-9_-]+$ && -f $agents/agent-$id.jsonl ]]; then own+=("$agents/agent-$id.jsonl"); else whole=true; fi
  done
  [[ $whole == false && ${#own[@]} -gt 0 ]] || continue
  found=$(jq -Rrn "${jq_args[@]}" --arg from "$reviewed_at" --argjson all "$before_review" "$size_defs"'
    reduce (inputs | fromjson? | objects) as $d ({paths: {}, by_diff: {}, sizes: {}, whole: false, agents: {}};
      if $d.type == "assistant" and ($from == "" or ($d.timestamp // "" | tostring) > $from) then
        reduce ($d | tool_uses) as $t (.;
          (first(edited($t)) // null) as $rel | if $rel != null then record($t; $rel) else . end)
      elif $d.type == "user" then
        (($d.toolUseResult | objects | .agentId | strings) // null) as $started
        | (if $started then .agents[$started] = true else . end)
        | reduce ($d.message.content[]? | select(.type? == "tool_result")) as $r (.; failed($r))
      else . end)
    | if .whole then "whole" else path_lines($all), (.agents | keys[] | "agent\t\(.)") end' "${own[@]}" 2> /dev/null) || {
    whole=true
    break
  }
  while IFS=$'\t' read -r n by_diff p; do
    if [[ $n == whole ]]; then
      whole=true
    elif [[ $n == agent ]]; then
      queue+=" $by_diff"
    elif [[ -n $n ]]; then
      worker_lines+="$n"$'\t'"$by_diff"$'\t'"$p"$'\n'
    fi
  done <<< "$found"
done

cd "$root" || exit 0 # the paths are relative to the repo root
files=0 lines=0
if [[ $whole == true ]]; then
  count_diff "$since"
else
  # The main session and its workers can edit one path: add their lines up.
  paths=()
  while IFS=$'\t' read -r n by_diff p; do
    if [[ $by_diff == true ]]; then
      paths+=("$p")
    elif ((n > 0)) && ! git check-ignore -q -- "$p" 2> /dev/null; then # n is 0 when each edit failed
      files=$((files + 1)) lines=$((lines + n))
    fi
  done < <({
    tail -n +3 <<< "$state"
    printf '%s' "$worker_lines"
  } | awk -F'\t' 'NF == 3 { n[$3] += $1; if ($2 == "true") d[$3] = 1 }
    END { for (p in n) print n[p] "\t" ((p in d) ? "true" : "false") "\t" p }')
  ((${#paths[@]} == 0)) || count_diff "$since" "${paths[@]}"
fi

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

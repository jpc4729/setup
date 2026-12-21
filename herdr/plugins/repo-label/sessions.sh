#!/bin/sh
# shellcheck shell=sh  # herdr runs it with sh
# herdr groups only the workspaces that `herdr worktree` opened, so it lists
# workspaces in ~/.local/src/<owner>/<repo>/<folder> flat. This script shows
# the agent sessions in their place. The title of a session is
# terminal_title_stripped: the terminal title that the agent sets, such as the
# Claude Code session title, with no spinner.
# - Space rows: the tokens session_1 to session_4 of a workspace hold herdr's
#   state symbol and the title of one agent pane each, and the rows of
#   [ui.sidebar.spaces] in config.toml show them under the branch. A fifth
#   session turns the last row into "+N more".
# - Pane borders: the title of each agent pane is its border title, guarded by
#   its agent, so it goes when the agent exits. A name that you give a pane
#   with `herdr pane rename` stays: the script clears its title there.
# - Order: the workspaces of one repo move to the end of the block that starts
#   at the first of them, so each repo is one block.
# It sends only the reports whose value herdr does not show yet.
set -eu

herdr=${HERDR_BIN_PATH:-herdr}
src="$HOME/.local/src/"
source="plugin:${HERDR_PLUGIN_ID:-local.repo-label}"
us=$(printf '\037')

# Runs overlap, because each event starts one. herdr ignores a report whose seq
# is not higher than the last, so an older run that ends last changes nothing.
seq=$(perl -MTime::HiRes=time -e 'printf "%d\n", time * 1000' 2> /dev/null) ||
  seq=$(date +%s)000

lists=$({
  "$herdr" workspace list
  "$herdr" pane list
} | jq -cs '{workspaces: (.[0].result.workspaces // []), panes: (.[1].result.panes // [])}')

# One line per report: its herdr arguments, joined by the unit separator,
# which the script replaces with a space in titles.
printf '%s\n' "$lists" | jq -r --arg us "$us" --arg source "$source" --arg seq "$seq" '
  def title:
    if (.agent // "") == "" or (.terminal_title_stripped // "") == "" then null
    else .terminal_title_stripped | gsub("[\u0000-\u001f]"; " ") end;
  {blocked: "×", working: "◐", done: "✓", idle: "○"} as $icon
  | (reduce .panes[] as $p ({titles: {}, reports: []};
      ($p | title) as $title
      | if ($p.agent // "") != "" and $p.workspace_id != null then
          .titles[$p.workspace_id] += ["\($icon[$p.agent_status] // "·") \($title // $p.agent)"]
        else . end
      | (if ($p.label // "") != "" then null else $title end) as $want
      | if $want == $p.title then . else
          .reports += [["pane", "report-metadata", $p.pane_id, "--source", $source, "--seq", $seq]
            + if $want then ["--agent", $p.agent, "--title", $want] else ["--clear-title"] end]
        end)) as $sessions
  | (.workspaces[]
      | .workspace_id as $id
      | (.tokens // {}) as $now
      | $sessions.titles[$id] // []
      | (if length > 4 then .[:3] + ["+\(length - 3) more"] else . end) as $titles
      | [range(4) | {key: "session_\(. + 1)", value: $titles[.]}]
      | select(any(.[]; .value != $now[.key]))
      | ["workspace", "report-metadata", $id, "--source", $source, "--seq", $seq]
        + [.[] | if .value then "--token", "\(.key)=\(.value)" else "--clear-token", .key end]),
    $sessions.reports[]
  | join($us)' |
  while IFS= read -r line; do
    set -f
    IFS=$us
    # shellcheck disable=SC2086  # split on the unit separator only
    set -- $line
    unset IFS
    set +f
    # A workspace or pane can close during the run; go on with the others.
    "$herdr" "$@" > /dev/null || continue
  done

# The herdr CLI cannot reorder workspaces, so this uses the socket API, and
# skips when the socket or a netcat with -U is missing. The repo of a workspace
# is the one of its first pane, as label.sh takes it. For each repo whose
# workspaces are not one block, move the ones after its first gap to just after
# the run that starts at its first workspace. Workspaces of other repos keep
# their order, and a workspace that you drag out of its block goes back. herdr
# applies the moves one after another, so each one is computed on the order
# that the moves before it leave.
[ -S "${HERDR_SOCKET_PATH:-}" ] || exit 0
printf '%s\n' "$lists" | jq -c --arg src "$src" '
  (.workspaces | map(.workspace_id)) as $order
  | (.panes | unique_by(.workspace_id)
      | map(select((.cwd // "") | startswith($src))
        | {key: .workspace_id, value: (.cwd | ltrimstr($src) | split("/") | select(length >= 3) | .[0:2] | join("/"))})
      | from_entries) as $repo
  | reduce ([$order[] | $repo[.] // empty] | unique[]) as $r ({order: $order, moves: []};
      .order as $now
      | [$now | to_entries[] | select($repo[.value] == $r) | .key] as $at
      | (first(range(1; $at | length) | select($at[.] != $at[. - 1] + 1)) // null) as $gap
      | if $gap == null then . else
          [$now[$at[$gap:][]]] as $ids
          | $now[$at[$gap - 1] + 1] as $before
          | ($now - $ids) as $rest
          | ($rest | index($before)) as $k
          | .order = $rest[:$k] + $ids + $rest[$k:]
          | .moves += [{id: "repo-label:sessions", method: "workspace.move_block",
              params: {workspace_ids: $ids, before_workspace_id: $before}}]
        end)
  | .moves[]' |
  while IFS= read -r request; do
    printf '%s\n' "$request" | nc -U -w 2 "$HERDR_SOCKET_PATH" > /dev/null 2>&1 || true
  done

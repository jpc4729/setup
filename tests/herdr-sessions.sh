#!/usr/bin/env bash
# Contract tests for the herdr repo-label plugin. A fake herdr
# serves fixed workspace and pane lists and records each call, and a fake nc
# records each socket request, so no herdr server runs.
# Usage: bash tests/herdr-sessions.sh
set -euo pipefail

repo="$(cd "$(dirname "$0")/.." && pwd)"
plugin="$repo/herdr/plugins/repo-label"
scratch="$(cd "$repo" && ./bin/scratch herdr-sessions)"
trap 'rm -rf "$scratch"' EXIT
tmp="$scratch/downloads/fixture"
pass=0
fail=0

assert_eq() {
  local name="$1" got="$2" want="$3"
  if [[ "$got" == "$want" ]]; then
    pass=$((pass + 1))
    echo "PASS  $name"
  else
    fail=$((fail + 1))
    echo "FAIL  $name"
    echo "      got:  $got"
    echo "      want: $want"
  fi
}

mkdir -p "$tmp/bin" "$tmp/home"
cat > "$tmp/bin/herdr" << 'EOF'
#!/bin/sh
case "$1 $2" in
  "workspace list") cat "$FIXTURE/workspaces.json" ;;
  "pane list") cat "$FIXTURE/panes.json" ;;
  *)
    out=$1
    shift
    for arg; do out="$out | $arg"; done
    printf '%s\n' "$out" >> "$FIXTURE/calls"
    ;;
esac
EOF
cat > "$tmp/bin/nc" << 'EOF'
#!/bin/sh
cat >> "$FIXTURE/requests"
EOF
chmod +x "$tmp/bin/herdr" "$tmp/bin/nc"
(cd "$tmp" && python3 -I -c 'import socket; socket.socket(socket.AF_UNIX).bind("sock")')

src="$tmp/home/.local/src"
cat > "$tmp/workspaces.json" << 'EOF'
{"result": {"workspaces": [
  {"workspace_id": "a1", "label": "atlas"},
  {"workspace_id": "x", "label": "mine", "tokens": {"session_1": "○ gone"}},
  {"workspace_id": "a2", "label": "feat"},
  {"workspace_id": "d", "label": "old-repo"},
  {"workspace_id": "a3", "label": "atlas"},
  {"workspace_id": "c1", "label": "cdp", "tokens": {"session_1": "○ Same"}},
  {"workspace_id": "c2", "label": "atlas"}
]}}
EOF
cat > "$tmp/panes.json" << EOF
{"result": {"panes": [
  {"pane_id": "a1:p1", "workspace_id": "a1", "cwd": "$src/o/atlas/main", "agent": "claude", "agent_status": "working", "terminal_title_stripped": "Bug hunt", "title": "Bug hunt"},
  {"pane_id": "a1:p2", "workspace_id": "a1", "cwd": "$src/o/atlas/main", "agent": "claude", "agent_status": "idle", "terminal_title_stripped": "a=b\u0007 title"},
  {"pane_id": "x:p1", "workspace_id": "x", "cwd": "$src/o/other/main", "title": "Old"},
  {"pane_id": "a2:p1", "workspace_id": "a2", "cwd": "$src/o/atlas/feat", "agent": "codex", "agent_status": "blocked", "terminal_title_stripped": "", "title": "Old"},
  {"pane_id": "d:p1", "workspace_id": "d", "cwd": "$tmp/home/.dotfiles", "agent": "claude", "agent_status": "done", "terminal_title_stripped": "T1", "label": "mine", "title": "T1"},
  {"pane_id": "a3:p3", "workspace_id": "a3", "cwd": "$src/o/atlas/main", "agent": "claude", "agent_status": "done", "terminal_title_stripped": "Z"},
  {"pane_id": "c1:p1", "workspace_id": "c1", "cwd": "$src/t/cdp/main", "agent": "claude", "agent_status": "idle", "terminal_title_stripped": "Same", "title": "Same"},
  {"pane_id": "a3:p1", "workspace_id": "a3", "agent": "codex", "agent_status": "working"},
  {"pane_id": "a3:p2", "workspace_id": "a3", "agent": "claude", "agent_status": "idle", "terminal_title_stripped": "A"},
  {"pane_id": "a3:p4", "workspace_id": "a3", "agent": "claude", "agent_status": "idle"},
  {"pane_id": "a3:p5", "workspace_id": "a3", "agent": "claude", "agent_status": "idle"},
  {"pane_id": "c2:p1", "workspace_id": "c2", "cwd": "$src/t/cdp/fix"}
]}}
EOF

env -i PATH="$tmp/bin:$PATH" HOME="$tmp/home" FIXTURE="$tmp" HERDR_BIN_PATH="$tmp/bin/herdr" \
  HERDR_PLUGIN_ID=local.repo-label HERDR_SOCKET_PATH="$tmp/sock" sh "$plugin/sessions.sh"
calls=$(sed -E 's/--seq \| [0-9]+/--seq | N/' "$tmp/calls")
call() { grep -F "report-metadata | $1 |" <<< "$calls" || true; }
s='--source | plugin:local.repo-label | --seq | N'

assert_eq "space rows: two sessions, a title with = and a control character" "$(call a1 | grep '^workspace')" \
  "workspace | report-metadata | a1 | $s | --token | session_1=◐ Bug hunt | --token | session_2=○ a=b  title | --clear-token | session_3 | --clear-token | session_4"
assert_eq "space rows: a session with no title shows its agent" "$(call a2 | grep '^workspace')" \
  "workspace | report-metadata | a2 | $s | --token | session_1=× codex | --clear-token | session_2 | --clear-token | session_3 | --clear-token | session_4"
assert_eq "space rows: five agents keep pane order and show the overflow count" "$(call a3)" \
  "workspace | report-metadata | a3 | $s | --token | session_1=✓ Z | --token | session_2=◐ codex | --token | session_3=○ A | --token | session_4=+2 more"
assert_eq "space rows: a row with no session left is cleared" "$(call x | grep '^workspace')" \
  "workspace | report-metadata | x | $s | --clear-token | session_1 | --clear-token | session_2 | --clear-token | session_3 | --clear-token | session_4"
assert_eq "space rows: no report when herdr shows the same rows" "$(call c1 | grep '^workspace' || true)" ""

assert_eq "pane title: set, guarded by its agent, with no control character" "$(call a1:p2)" \
  "pane | report-metadata | a1:p2 | $s | --agent | claude | --title | a=b  title"
assert_eq "pane title: no report when herdr shows the same title" "$(call a1:p1)" ""
assert_eq "pane title: clear when the agent has no title" "$(call a2:p1)" \
  "pane | report-metadata | a2:p1 | $s | --clear-title"
assert_eq "pane title: clear when the agent exits" "$(call x:p1)" \
  "pane | report-metadata | x:p1 | $s | --clear-title"
assert_eq "pane title: a pane name you gave wins, so the title is cleared" "$(call d:p1)" \
  "pane | report-metadata | d:p1 | $s | --clear-title"

assert_eq "order: the atlas workspaces after the gap move to the end of its block" "$(cat "$tmp/requests")" \
  '{"id":"repo-label:sessions","method":"workspace.move_block","params":{"workspace_ids":["a2","a3"],"before_workspace_id":"x"}}'

mkdir -p "$src/o/atlas" "$tmp/state"
printf '%s\n' old-repo > "$tmp/state/d"
cat > "$tmp/bin/cat" << 'EOF'
#!/bin/sh
case "$1" in
  "$HERDR_PLUGIN_STATE_DIR"/*) printf '%s\n' "${1##*/}" >> "$FIXTURE/reads" ;;
esac
exec /bin/cat "$@"
EOF
chmod +x "$tmp/bin/cat"
env -i PATH="$tmp/bin:$PATH" HOME="$tmp/home" FIXTURE="$tmp" HERDR_BIN_PATH="$tmp/bin/herdr" \
  HERDR_PLUGIN_STATE_DIR="$tmp/state" sh "$plugin/label.sh"
assert_eq "labels: skip state reads only for correct repo labels" "$(sort "$tmp/reads")" $'a2\nc2\nd\nx'
assert_eq "labels: rename the checkout, previous repo and saved label, preserving custom names" \
  "$(grep '^workspace | rename' "$tmp/calls")" \
  "workspace | rename | a2 | atlas
workspace | rename | c2 | cdp
workspace | rename | d | .dotfiles"
assert_eq "labels: save the fallback label after leaving a repo" "$(cat "$tmp/state/d")" ".dotfiles"

echo ""
echo "$pass passed, $fail failed"
[[ $fail -eq 0 ]]

#!/usr/bin/env bash
# Replay agy screens from herdrdev/herdr#6141 against the local override.
set -euo pipefail

if ! command -v herdr > /dev/null; then
  echo "herdr is not installed, skipping the agy detection check"
  exit 0
fi

repo="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(cd "$repo" && ./bin/scratch herdr-agy)"
trap 'rm -rf "$tmp"' EXIT
home="$tmp/downloads/home"
config="$home/.config/herdr"
manifest="$config/agent-detection/agy.toml"
mkdir -p "$config/agent-detection"
cp "$repo/herdr/agent-detection/agy.toml" "$manifest"
fail=0

check() {
  local name="$1" state="$2" screen="$3" result
  result="$(env -i PATH="$PATH" HOME="$home" HERDR_CONFIG_PATH="$config/config.toml" XDG_STATE_HOME="$home/state" \
    herdr agent explain --file /dev/stdin --agent agy --json <<< "$screen")"
  if ! jq -e --arg file "$manifest" --arg state "$state" '
    .manifest_source == $file and .state == $state and .visible_blocker == ($state == "blocked")
  ' <<< "$result" > /dev/null; then
    echo "FAIL  $name expected $state from $manifest" >&2
    jq '{state, visible_blocker, matched_rule, manifest_source, warning}' <<< "$result" >&2
    fail=1
  fi
}

cancel="esc to cancel                accept-edits · Gemini 4 Neon · xhigh"
status="« [personal] ~ | Gemini 4 Neon (XHigh) · xhigh | ctx 13%"
diff="↑/↓ Navigate · f full diff"
command="↑/↓ Navigate · tab Amend · ctrl+g edit/expand command"
edit="Accept this file edit?
> 1. Yes, accept this change
  2. Yes, and always allow non-workspace access
  3. No, reject this change"

# Narrow panes can retain just the hints and footer.
check "outside read" blocked "  ↑/↓ Navigate
$cancel"
create="Allow creation of this file?
> 1. Yes, allow creation
  2. No, deny creation

  $diff
$cancel"
check "create" blocked "$create"
check "create after shortcuts" blocked "You can use ? for shortcuts.
$create"
check "create after spinner" blocked "⠋ Thinking
$create"
check "create after completion" blocked "↑/↓ Navigate · enter Select · tab Complete
$create"
check "edit with compact hints" blocked "$diff
$cancel"
check "command with stacked status" blocked "$command
  $cancel
$status"
check "edit without hints" blocked "$edit"
check "edit followed directly by status" blocked "$edit
$status"
check "edit with status" blocked "$edit
  $diff
$status"
check "edit with working border" blocked "$edit
──── esc to cancel ────"
check "edit with stacked border and status" blocked "$edit
  $diff
──── esc to cancel ────
$status"
check "command without hints" blocked "Run this command?
  1. Yes, run command
> 2. No, cancel"
check "outside read without hints" blocked "Allow access to this file?
> 1. Yes, allow access
  2. No, deny access"
check "sandbox command" blocked "🔓 Allow sandbox bypass for command execution?
❯ 1. Yes, run command
  2. No, cancel"

# Keep the previously recognized dialogs and working indicators.
check "command" blocked "$command
$cancel"
check "question" blocked "↑/↓ Navigate · enter Select · esc Skip
$cancel"
check "trust" blocked "Do you trust the contents of this project?
> 1. Yes, I trust this folder
↑/↓ Navigate · enter Confirm"
check "legacy permission" blocked "Requesting permission for:
  date -u
Do you want to proceed?"
check "working border" working "────
$cancel"
check "spinner" working "⠋ Thinking"

check "slash menu" idle "> 1. /compact
↑/↓ Navigate · enter Select · tab Complete
? for shortcuts"
check "quoted edit with prompt" idle "$edit
>"
check "quoted edit with status" idle "$edit
? for shortcuts
$status"
check "quoted edit during work" working "$edit
⠋ Thinking
────
$cancel"
check "quoted options in prose" idle "$edit
Those were the options."
check "unrelated numbered list" idle "Which color?
> 1. Red
  2. Blue"
check "question without choices" idle "Run this command?"
check "quoted hints with prompt" idle "$diff
$cancel
>"
check "quoted hints with typed prompt" idle "$diff
$cancel
> summarize"
check "quoted hints with numeric prompt" idle "$diff
$cancel
> 123"
check "slash menu while working" idle "↑/↓ Navigate · enter Select · tab Complete
$cancel"
check "quoted hints while working" working "$diff
$cancel
⠋ Thinking"
check "navigation in output" working "Navigate to the file
────
$cancel"

exit "$fail"

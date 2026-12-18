#!/usr/bin/env bash
# Test explicit invocation and the read-only AGENTS.md inventory.
set -euo pipefail

repo="$(cd "$(dirname "$0")/.." && pwd)"
skill="$repo/skills/my-skills/context-doctor"
tmp="$(cd "$repo" && bash bin/scratch context-doctor)"
trap 'rm -rf "$tmp"' EXIT
empty="$tmp/downloads/empty"
clean="$tmp/downloads/clean project"
links="$tmp/downloads/links"
mkdir -p "$empty" "$clean" "$links" "$tmp/scripts"

fail() {
  echo "FAIL  $1" >&2
  echo "$output" >&2
  exit 1
}

# Include linked targets elsewhere in the fixtures, but ignore Git's own files.
tree_digest() {
  find "$tmp/downloads" -path '*/.git' -prune -o -print -type f -exec cksum {} + | sort
}

run_readonly() {
  local want="$1" status=0 before
  shift
  before="$(tree_digest)"
  output="$(PATH="$tmp/scripts:$PATH" bash "$skill/scripts/intake.sh" "$@" 2>&1)" || status=$?
  [[ "$status" == "$want" ]] || fail "intake $* exited $status, expected $want"
  [[ "$(tree_digest)" == "$before" ]] || fail "intake $* changed the fixtures"
  echo "PASS  intake $* exited $want and left the fixtures untouched"
}

assert_match() {
  grep -qE "$2" <<< "$output" || fail "$1"
  echo "PASS  $1"
}

assert_no_match() {
  if grep -qE "$2" <<< "$output"; then fail "$1"; fi
  echo "PASS  $1"
}

echo "== explicit invocation =="
yq --front-matter=extract -e '.name == "context-doctor" and .disable-model-invocation == true' \
  "$skill/SKILL.md" > /dev/null
echo "PASS  Claude requires explicit invocation of context-doctor"
yq -e '.policy.allow_implicit_invocation == false' "$skill/agents/openai.yaml" > /dev/null
echo "PASS  Codex requires explicit invocation of context-doctor"

echo "== intake: scope =="
run_readonly 2 "$tmp/missing"
run_readonly 2 "$empty" --strict

for dir in .git node_modules vendor .venv .cache build pkg/dist .claude/rules \
  .claude/worktrees/feature mixed/.CLAUDE/Rules nested/.cursor/rules; do
  mkdir -p "$empty/$dir"
  printf 'Excluded\n' > "$empty/$dir/AGENTS.md"
done
touch "$empty/Agents.md" "$empty/CLAUDE.md" "$empty/AGENTS.override.md"
run_readonly 0 --strict "$empty"
assert_match "no files are measured outside the scope" '^Measured files: 0$'
assert_no_match "excluded paths stay out of the inventory" '^- '

mkdir -p "$empty/.claude/notes"
touch "$empty/.claude/notes/AGENTS.md"
ln -s "$empty/.claude" "$links/tool"
run_readonly 0 --strict "$links/tool"
assert_match "a linked tool root retains ordinary files" '^- notes/AGENTS\.md '
assert_no_match "the tool root excludes rules and worktrees" '(rules|worktrees)/'

mkdir -p "$empty/web/rules" "$empty/api" "$empty/.cursor"
touch "$empty/web/rules/AGENTS.md"
ln -s missing "$empty/api/AGENTS.md"
run_readonly 0 --strict "$empty/web"
assert_match "ordinary rules stay in scope despite a broken link in a sibling" '^- rules/AGENTS\.md '

# Check roots linked into rules, out of rules, and through a linked tool directory.
ln -s "$empty/mixed/.CLAUDE/Rules" "$links/alias"
ln -s "$empty/web" "$empty/.cursor/rules"
ln -s "$empty/.cursor" "$links/cursor"
for scope in "$links/alias" "$empty/.cursor/rules" "$links/cursor/rules/rules"; do
  run_readonly 2 --strict "$scope"
  assert_no_match "a linked root cannot expose a rules tree" 'AGENTS\.md'
done

echo "== intake: measurements =="
mkdir -p "$clean/pkg with spaces" "$clean/"$'spoof\n## fake'
printf 'A\r\nB' > "$clean/AGENTS.md"
printf 'Caf\351\n' > "$clean/pkg with spaces/AGENTS.md"
touch "$clean/"$'spoof\n## fake/AGENTS.md'
run_readonly 0 --strict "$clean"
assert_match "root counts CRLF and the final unterminated line" '^- AGENTS\.md +\(lines: 2, bytes: 4\)$'
assert_match "spaces and non-UTF-8 bytes are safe" '^- pkg with spaces/AGENTS\.md +\(lines: 1, bytes: 5\)$'
assert_match "control characters cannot inject headings" '^- .*spoof.*fake/AGENTS\.md'
assert_match "empty files count" '^Measured files: 3$'
assert_match "sums exact bytes" '^Bytes: 9$'
assert_no_match "intake never prints a file body" 'Caf'

unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_OBJECT_DIRECTORY GIT_COMMON_DIR
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
owned="$tmp/downloads/owned"
mkdir -p "$owned/build" "$owned/pkg/dist" "$owned/pkg/build"
git -C "$owned" init -q
touch "$owned/build/source" "$owned/build/AGENTS.md" "$owned/pkg/dist/AGENTS.md" "$owned/pkg/build/AGENTS.md"
git -C "$owned" add build/source pkg/dist/AGENTS.md
run_readonly 0 --strict "$owned"
assert_match "a tracked sibling makes build an owned directory" '^- build/AGENTS\.md '
assert_match "a tracked nested dist folder is scanned" '^- pkg/dist/AGENTS\.md '
assert_no_match "an untracked build folder is excluded" 'pkg/build'

echo "== intake: links and failures =="
ln -s "$clean/AGENTS.md" "$links/AGENTS.md"
run_readonly 0 --strict "$links"
assert_match "a valid link is reported separately" '^- AGENTS\.md +\(symlink, not measured\)$'
assert_match "links do not count as measured files" '^Measured files: 0$'
assert_match "no bytes through symlinks" '^Bytes: 0$'

mkdir "$links/bad"
ln -s missing "$links/bad/AGENTS.md"
run_readonly 0 "$links"
assert_match "a broken link is explicit" '^- bad/AGENTS\.md +\(symlink target unavailable'
run_readonly 1 --strict "$links"

mkdir "$tmp/downloads/special"
mkfifo "$tmp/downloads/special/AGENTS.md"
run_readonly 1 --strict "$tmp/downloads/special"
assert_match "special files are reported without opening them" 'AGENTS\.md +\(cannot measure\)'

printf '#!/bin/sh\nexit 1\n' > "$tmp/scripts/find"
chmod +x "$tmp/scripts/find"
run_readonly 1 --strict "$clean"
assert_match "a failed walk is not a clean empty inventory" 'Incomplete inventory'

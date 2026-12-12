#!/usr/bin/env bash
# Test the skill package and its read-only AGENTS.md inventory.
# Usage: bash tests/context-doctor.sh
set -euo pipefail

repo="$(cd "$(dirname "$0")/.." && pwd)"
SKILL_DIR="$repo/skills/my-skills/context-doctor"
INTAKE="$SKILL_DIR/scripts/intake.sh"
PASS=0
FAIL=0
failures=()

ok() {
  PASS=$((PASS + 1))
  echo "PASS  $1"
}

no() {
  FAIL=$((FAIL + 1))
  failures+=("$1")
  echo "FAIL  $1"
}

assert() {
  local name="$1"
  shift
  if "$@"; then ok "$name"; else no "$name"; fi
}

assert_eq() {
  local name="$1" got="$2" want="$3"
  if [[ "$got" == "$want" ]]; then
    ok "$name"
  else
    no "$name"
    echo "      got:  $got"
    echo "      want: $want"
  fi
}

assert_match() {
  local name="$1" hay="$2" re="$3"
  if grep -qE "$re" <<< "$hay"; then ok "$name"; else no "$name"; fi
}

assert_no_match() {
  local name="$1" hay="$2" re="$3"
  if grep -qE "$re" <<< "$hay"; then no "$name"; else ok "$name"; fi
}

frontmatter_of() {
  awk 'BEGIN { n = 0 }
    NR == 1 && $0 == "---" { n = 1; next }
    n == 1 && $0 == "---" { exit }
    n == 1 { print }' "$1"
}

tree_digest() {
  find "$1" -path '*/.git' -prune -o -print -type f -exec cksum {} + | sort
}

run_readonly_cmd() {
  local fixture="$1" label="$2" before after
  shift 2
  before="$(tree_digest "$fixture")"
  READONLY_STATUS=0
  READONLY_OUTPUT="$("$@" 2>&1)" || READONLY_STATUS=$?
  after="$(tree_digest "$fixture")"
  assert_eq "$label left $(basename "$fixture") untouched" "$after" "$before"
}

run_readonly() {
  local fixture="$1"
  shift
  run_readonly_cmd "$fixture" intake bash "$INTAKE" "$@" "$fixture"
}

echo "== package =="

assert "SKILL.md exists" test -f "$SKILL_DIR/SKILL.md"
assert "intake.sh is executable" test -x "$INTAKE"
# shellcheck disable=SC2016  # Check the literal placeholders in the skill.
assert "the documented scanner command names the scoped inventory" grep -Fxq \
  'bash "${CLAUDE_SKILL_DIR}/scripts/intake.sh" "$SCOPE"' "$SKILL_DIR/SKILL.md"
assert "examples/reductions.md exists" test -f "$SKILL_DIR/examples/reductions.md"

if [[ -f "$SKILL_DIR/SKILL.md" ]]; then
  SKILL_FM="$(frontmatter_of "$SKILL_DIR/SKILL.md")"

  NAME="$(sed -nE 's/^name:[[:space:]]*//p' <<< "$SKILL_FM")"
  assert_eq "frontmatter name matches the directory" "$NAME" "$(basename "$SKILL_DIR")"

  DESC="$(sed -nE 's/^description:[[:space:]]*//p' <<< "$SKILL_FM")"
  assert "description is present" test -n "$DESC"
  # An unquoted YAML scalar carrying `: ` or an angle bracket fails to parse, and
  # a skill whose frontmatter fails to parse is silently absent in every tool.
  if [[ "$DESC" == '"'* ]]; then
    last="$(printf '%s' "$DESC" | tail -c 1)"
    assert "description is a closed quoted scalar" test "${DESC:0:1}${last}" = '""'
  else
    assert_no_match "unquoted description has no colon-space" "$DESC" ': '
  fi
  assert_no_match "description has no angle brackets" "$DESC" '[<>]'
  assert_match "frontmatter starts the skill only by name" "$SKILL_FM" \
    '^disable-model-invocation: true'
else
  no "frontmatter checks skipped: SKILL.md missing"
fi
assert "agents/openai.yaml exists" test -f "$SKILL_DIR/agents/openai.yaml"
assert_match "openai.yaml denies implicit invocation" \
  "$(cat "$SKILL_DIR/agents/openai.yaml")" 'allow_implicit_invocation: false'
# Grok promotes metadata.short-description and Codex reads the yaml; neither
# falls back to the other, so a drift between them is two display strings.
OPENAI_SD="$(sed -nE 's/^[[:space:]]*short_description:[[:space:]]*//p' \
  "$SKILL_DIR/agents/openai.yaml" | sed -E 's/^"(.*)"$/\1/')"
SKILL_SD="$(frontmatter_of "$SKILL_DIR/SKILL.md" |
  sed -nE 's/^[[:space:]]*short-description:[[:space:]]*//p' | sed -E 's/^"(.*)"$/\1/')"
assert_eq "openai.yaml short_description matches the skill metadata" "$OPENAI_SD" "$SKILL_SD"
assert "short description is present" test -n "$SKILL_SD"

dead=""
while IFS= read -r hit; do
  [[ -n "$hit" ]] || continue
  [[ -e "$SKILL_DIR/${hit##*:}" ]] || dead="$dead $hit"
done < <(cd "$SKILL_DIR" && grep -roE --include='*.md' "\`(references|scripts|examples)/[A-Za-z0-9._/-]+\`" . | tr -d "\`" | sort -u)
assert_eq "every references, scripts and examples path resolves" "$dead" ""

# Check the headings in this package, including the title after a step number.
heading_errors() {
  awk '
    /^(```|~~~)/ { fence = !fence; next }
    !fence && /^#+[[:space:]]+/ {
      title = $0
      sub(/^#+[[:space:]]+/, "", title)
      sub(/^(Step[[:space:]]+)?[0-9]+\.[[:space:]]+/, "", title)
      if (title !~ /^[[:upper:]]/) print
    }'
}

assert_eq "the heading check catches lowercase titles and skips code" \
  "$(heading_errors << 'EOF'
# lowercase
## Step 2. challenge each instruction
### 3. Keep this
```markdown
# sample text
```
EOF
  )" '# lowercase
## Step 2. challenge each instruction'
assert_match "the skill uses its display name" "$(cat "$SKILL_DIR/SKILL.md")" '^# Context Doctor$'
while IFS= read -r -d '' doc; do
  assert_eq "$(basename "$doc") headings start with capitals" "$(heading_errors < "$doc")" ""
done < <(find "$SKILL_DIR" -name '*.md' -type f -print0)

tmp="$(cd "$repo" && bash bin/scratch context-doctor)"
trap 'rm -rf "$tmp"' EXIT
empty="$tmp/downloads/empty"
clean="$tmp/downloads/clean project"
links="$tmp/downloads/links"
mkdir -p "$empty" "$clean" "$links"

echo "== intake: argument handling =="

ec=0
out="$(bash "$INTAKE" "$tmp/missing" 2>&1)" || ec=$?
assert_eq "missing root exits 2" "$ec" "2"
assert_match "missing root names the path" "$out" 'not a directory'

ec=0
bash "$INTAKE" --nope . > /dev/null 2>&1 || ec=$?
assert_eq "unknown option exits 2" "$ec" "2"

ec=0
out="$(bash "$INTAKE" --help 2>&1)" || ec=$?
assert_eq "--help exits 0" "$ec" "0"
assert_match "--help prints usage" "$out" '^Usage: intake\.sh'
assert_match "--help explains strict mode" "$out" 'incomplete inventory exits 1 with --strict'

ec=0
bash "$INTAKE" "$empty" --strict > /dev/null 2>&1 || ec=$?
assert_eq "an option after the root exits 2" "$ec" "2"

echo "== read-only assertion =="

mutate() {
  printf changed > "$1/probe"
}
readonly_rejects_mutation() {
  local PASS=0 FAIL=0
  local failures=()
  run_readonly_cmd "$empty" mutation mutate "$empty" > /dev/null
  [[ "$FAIL" == 1 && "${#failures[@]}" == 1 ]]
}
assert "the read-only assertion records a mutating command as a failure" readonly_rejects_mutation
rm -f "$empty/probe"

echo "== intake: scope =="

for dir in .git node_modules vendor .venv venv .next .turbo .cache build target coverage \
  pkg/dist .claude/rules pkg/.claude/rules .claude/worktrees/feature \
  mixed/.CLAUDE/Rules .agents/rules nested/.cursor/rules; do
  mkdir -p "$empty/$dir"
  printf 'Excluded\n' > "$empty/$dir/AGENTS.md"
done
printf 'Unrelated\n' > "$empty/Agents.md"
printf 'Do not follow\n' > "$empty/CLAUDE.md"
touch "$empty/AGENTS.override.md" "$empty/AGENT.md" "$empty/package.json" "$empty/.claude/rules/foo.md"
run_readonly "$empty" --strict
assert_eq "no AGENTS.md is a valid result" "$READONLY_STATUS" 0
assert_eq "intake ignores unrelated files and excluded trees" "$READONLY_OUTPUT" '# Context Doctor intake

## AGENTS.md files

## Summary
Measured files: 0
Bytes: 0'
out="$(cd "$empty" && bash "$INTAKE")"
assert_eq "no root means the current directory" "$out" "$READONLY_OUTPUT"

# Starting at the parent of rules/ must preserve the same exclusions.
mkdir -p "$empty/.claude/notes"
touch "$empty/.claude/notes/AGENTS.md"
ln -s "$empty/.claude" "$tmp/downloads/parent"
for root in "$empty/.claude" "$tmp/downloads/parent"; do
  run_readonly "$root" --strict
  assert_eq "an inventory of a tool directory succeeds" "$READONLY_STATUS" 0
  assert_match "the tool root retains ordinary files" "$READONLY_OUTPUT" '^- notes/AGENTS\.md '
  assert_no_match "the tool root excludes rules and worktrees" "$READONLY_OUTPUT" '(rules|worktrees)/'
done

mkdir -p "$empty/web/rules" "$empty/api"
touch "$empty/web/rules/AGENTS.md"
ln -s missing "$empty/api/AGENTS.md"
run_readonly "$empty/web" --strict
assert_eq "a sibling's broken link cannot fail a scoped inventory" "$READONLY_STATUS" 0
assert_match "an ordinary rules directory is in scope" "$READONLY_OUTPUT" '^- rules/AGENTS\.md '

ln -s "$empty/mixed/.CLAUDE/Rules" "$tmp/downloads/alias"
ec=0
out="$(bash "$INTAKE" --strict "$tmp/downloads/alias" 2>&1)" || ec=$?
assert_eq "a root inside an excluded rules tree is invalid" "$ec" 2
assert_no_match "a linked root cannot expose a rules tree" "$out" 'AGENTS\.md'
mkdir -p "$tmp/downloads/linked/.claude"
ln -s "$empty/web" "$tmp/downloads/linked/.claude/rules"
ec=0
bash "$INTAKE" "$tmp/downloads/linked/.claude/rules" > /dev/null 2>&1 || ec=$?
assert_eq "an excluded root cannot link out of a rules tree" "$ec" 2

ln -s "$tmp/downloads/linked/.claude" "$tmp/downloads/tool"
for scope in "$tmp/downloads/tool/rules" "$tmp/downloads/tool/rules/rules"; do
  ec=0
  out="$(bash "$INTAKE" --strict "$scope" 2>&1)" || ec=$?
  assert_eq "a linked tool and linked rules cannot hide the boundary" "$ec" 2
  assert_no_match "a double link cannot expose a rules tree" "$out" 'AGENTS\.md'
done
ln -s "$empty/web" "$tmp/downloads/site"
run_readonly "$tmp/downloads/site/rules" --strict
assert_eq "a linked project can contain ordinary rules" "$READONLY_STATUS" 0
assert_match "ordinary rules stay visible through a linked project" "$READONLY_OUTPUT" '^- AGENTS\.md '

mkdir -p "$empty/.hidden/project/rules"
printf 'Keep\n' > "$empty/.hidden/project/rules/AGENTS.md"
run_readonly "$empty" --strict
assert_match "ordinary project rules remain in scope" "$READONLY_OUTPUT" '^- \.hidden/project/rules/AGENTS\.md '

echo "== intake: measurements =="

mkdir -p "$clean/pkg with spaces" "$clean/-e" "$clean/"$'spoof\n## fake' "$clean/empty"
printf 'A\r\nB' > "$clean/AGENTS.md"
printf 'A\r\nB' > "$clean/pkg with spaces/AGENTS.md"
printf 'Caf\351\n' > "$clean/-e/AGENTS.md"
touch "$clean/"$'spoof\n## fake/AGENTS.md' "$clean/empty/AGENTS.md"
run_readonly "$clean" --strict
assert_eq "repeated text across scopes is not a defect" "$READONLY_STATUS" 0
assert_eq "report headings start with capitals" "$(heading_errors <<< "$READONLY_OUTPUT")" ""
assert_match "root counts CRLF and the final unterminated line" "$READONLY_OUTPUT" '^- AGENTS\.md  \(lines: 2, bytes: 4\)$'
assert_match "nested path keeps spaces" "$READONLY_OUTPUT" '^- pkg with spaces/AGENTS\.md  \(lines: 2, bytes: 4\)$'
assert_match "non-UTF-8 bytes and leading dashes are safe" "$READONLY_OUTPUT" '^- -e/AGENTS\.md  \(lines: 1, bytes: 5\)$'
assert_match "control characters cannot inject headings" "$READONLY_OUTPUT" '^- .*spoof.*fake/AGENTS\.md.*'
assert_match "an empty file is measured" "$READONLY_OUTPUT" '^- empty/AGENTS\.md  \(lines: 0, bytes: 0\)$'
assert_match "counts only measured files" "$READONLY_OUTPUT" '^Measured files: 5$'
assert_match "sums exact bytes" "$READONLY_OUTPUT" '^Bytes: 13$'
assert_no_match "intake never prints a file body" "$READONLY_OUTPUT" 'Caf'

unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_OBJECT_DIRECTORY GIT_COMMON_DIR
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
owned="$tmp/downloads/owned"
mkdir -p "$owned/build" "$owned/pkg/dist" "$owned/pkg/build"
git -C "$owned" init -q
touch "$owned/build/source" "$owned/build/AGENTS.md" "$owned/pkg/dist/AGENTS.md" "$owned/pkg/build/AGENTS.md"
git -C "$owned" add build/source pkg/dist/AGENTS.md
run_readonly "$owned" --strict
assert_eq "tracked build scan succeeds" "$READONLY_STATUS" 0
assert_match "a tracked sibling makes build an owned directory" "$READONLY_OUTPUT" '^- build/AGENTS\.md '
assert_match "a tracked nested dist folder is scanned" "$READONLY_OUTPUT" '^- pkg/dist/AGENTS\.md '
assert_no_match "an untracked build folder is excluded" "$READONLY_OUTPUT" 'pkg/build'

echo "== intake: links and failures =="

ln -s "$clean" "$links/external"
ln -s "$clean/AGENTS.md" "$links/AGENTS.md"
run_readonly "$links" --strict
assert_eq "a valid link is not a defect" "$READONLY_STATUS" 0
assert_match "a link is reported separately" "$READONLY_OUTPUT" '^- AGENTS\.md  \(symlink, not measured\)$'
assert_no_match "a symlinked directory is not followed" "$READONLY_OUTPUT" 'external'
assert_match "links do not count as measured files" "$READONLY_OUTPUT" '^Measured files: 0$'
assert_match "no bytes through symlinks" "$READONLY_OUTPUT" '^Bytes: 0$'

mkdir "$links/bad" "$links/directory"
ln -s missing "$links/bad/AGENTS.md"
ln -s "$clean" "$links/directory/AGENTS.md"
run_readonly "$links"
assert_eq "a broken link does not fail a normal scan" "$READONLY_STATUS" 0
assert_match "a broken link is explicit" "$READONLY_OUTPUT" '^- bad/AGENTS\.md  \(symlink target unavailable or not a file\)$'
assert_match "a symlink to a directory is not called broken" "$READONLY_OUTPUT" '^- directory/AGENTS\.md  \(symlink target unavailable or not a file\)$'
run_readonly "$links" --strict
assert_eq "strict rejects a broken link" "$READONLY_STATUS" 1

mkdir -p "$tmp/downloads/special/nested"
mkfifo "$tmp/downloads/special/nested/AGENTS.md"
run_readonly "$tmp/downloads/special" --strict
assert_eq "strict rejects a non-regular file" "$READONLY_STATUS" 1
assert_match "special files are reported without opening them" "$READONLY_OUTPUT" 'nested/AGENTS\.md  \(cannot measure\)'

mkdir "$tmp/scripts"
printf '#!/bin/sh\nexit 1\n' > "$tmp/scripts/find"
chmod +x "$tmp/scripts/find"
run_readonly_cmd "$clean" intake env PATH="$tmp/scripts:$PATH" bash "$INTAKE" --strict "$clean"
assert_eq "strict rejects a failed walk" "$READONLY_STATUS" 1
assert_match "a failed walk is not a clean empty inventory" "$READONLY_OUTPUT" 'Incomplete inventory'

echo "$PASS passed, $FAIL failed"
if ((FAIL > 0)); then
  printf 'Failed:\n'
  printf '  - %s\n' "${failures[@]}"
  exit 1
fi

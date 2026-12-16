#!/usr/bin/env bash
# Inline examples check one prefix at a time. Another rule can still match it.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
if ! command -v codex > /dev/null; then
  echo "Codex is not installed, skipping its Git rule checks"
  exit 0
fi

rules=()
for file in codex/rules/*.rules; do
  rules+=(-r "$file")
done

expect_decision() {
  local expected=$1 actual
  shift
  actual=$(codex execpolicy check "${rules[@]}" -- "$@" | jq -er '.decision // "session"')
  if [[ "$actual" != "$expected" ]]; then
    echo "$*: expected $expected, got $actual" >&2
    exit 1
  fi
}

expect_decision session git clone repo
expect_decision session git pull --ff-only origin main
expect_decision session git fetch origin main
expect_decision session git merge main
expect_decision session git push origin main
expect_decision session wt switch -c feature --no-cd --format json
expect_decision session wt remove
expect_decision session wt remove --foreground
expect_decision session wt -v remove feature
expect_decision session wt -y -v list

expect_decision prompt git pull --rebase=m
expect_decision prompt git pull --prune
expect_decision prompt git push --force-with-lease
expect_decision prompt git push --delete origin old
expect_decision prompt git worktree remove old
expect_decision prompt wt remove -D
expect_decision prompt wt remove -fy
expect_decision prompt wt remove -yf
expect_decision prompt wt remove --force-delete
expect_decision prompt wt -y remove
expect_decision prompt wt -vy remove
expect_decision prompt wt -vv remove -fD
expect_decision prompt wt switch --clobber
expect_decision prompt wt switch -x tool
expect_decision prompt wt -y -v remove
expect_decision prompt wt --verbose --yes switch feature
expect_decision prompt wt -y -C repo switch feature
expect_decision prompt wt remove --foreground --force
expect_decision prompt wt remove --foreground -y

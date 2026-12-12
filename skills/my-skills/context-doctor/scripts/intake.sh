#!/usr/bin/env bash
# Read-only inventory of project AGENTS.md files. Never print their contents.
set -euo pipefail
export LC_ALL=C
unset CDPATH

STRICT=0
usage() {
  echo "Usage: intake.sh [--strict] [directory]" >&2
  echo "List AGENTS.md files under the directory (default: current directory)." >&2
  echo "An incomplete inventory exits 1 with --strict. Invalid arguments exit 2." >&2
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    -h | --help)
      usage
      exit 0
      ;;
    --strict)
      STRICT=1
      shift
      ;;
    -*)
      echo "intake.sh: unknown option: $1" >&2
      usage
      exit 2
      ;;
    *) break ;;
  esac
done

ROOT="${1-.}"
if [[ $# -gt 1 ]]; then
  echo "intake.sh: unexpected argument: $2" >&2
  usage
  exit 2
fi
if [[ ! -d "$ROOT" ]] || ! cd -- "$ROOT"; then
  echo "intake.sh: not a directory or cannot enter: $ROOT" >&2
  exit 2
fi

# Use the same .<tool>/rules boundary for a linked root and for the walk.
# Match directory names without regard to case on macOS. Keep AGENTS.md exact.
rules_tree='/\.[^/][^/]*/rules'
shopt -s nocasematch
physical_root="$(pwd -P)"
check_root() {
  local path="$PWD" parent
  [[ "$path/" =~ $rules_tree/ || "$physical_root/" =~ $rules_tree/ ]] && return 1
  # A link to a tool followed by a link out of rules hides the boundary
  # from both root names. Check each link in its physical parent.
  while [[ -n "$path" ]]; do
    if [[ -L "$path" ]]; then
      parent="$(cd -P -- "${path%/*}/" && pwd -P)" || return 1
      [[ "$parent/${path##*/}/" =~ $rules_tree/ ]] && return 1
    fi
    path="${path%/*}"
  done
  return 0
}
if ! check_root; then
  echo "intake.sh: scan root is inside a rules directory" >&2
  exit 2
fi

# The relative walk loses the tool directory's name when it starts there.
exclude=(-iregex ".*$rules_tree" -o -ipath '*/.claude/worktrees')
if [[ "${PWD##*/}" == .* || "${physical_root##*/}" == .* ]]; then
  exclude+=(-o -ipath './rules')
fi
if [[ "${PWD##*/}" == .claude || "${physical_root##*/}" == .claude ]]; then
  exclude+=(-o -ipath './worktrees')
fi

files=0
total=0
incomplete=0
in_git=0
if git rev-parse --is-inside-work-tree > /dev/null 2>&1; then
  in_git=1
fi

measure() {
  local path="$1" label="${1#./}" lines bytes
  # A newline in a name must not create another line in the report.
  if [[ "$label" == *[[:cntrl:]]* ]]; then
    printf -v label '%q' "$label"
  fi
  if [[ -L "$path" ]]; then
    if [[ -f "$path" ]]; then
      printf -- '- %s  (symlink, not measured)\n' "$label"
    else
      printf -- '- %s  (symlink target unavailable or not a file)\n' "$label"
      incomplete=1
    fi
  elif [[ -f "$path" ]] && lines="$(awk 'END { print NR }' < "$path")" && bytes="$(wc -c < "$path")"; then
    printf -- '- %s  (lines: %d, bytes: %d)\n' "$label" "$lines" "$bytes"
    files=$((files + 1))
    total=$((total + bytes))
  else
    printf -- '- %s  (cannot measure)\n' "$label"
    incomplete=1
  fi
}

# Stop at build directories. Descend only when Git tracks something inside.
scan() {
  local path
  while IFS= read -r -d '' path; do
    if [[ -z "$path" ]]; then
      # An empty record signals a failed walk, even after partial output.
      incomplete=1
    elif [[ ! -L "$path" && -d "$path" ]]; then
      ((in_git)) || continue
      if git --literal-pathspecs ls-files --error-unmatch -- "$path/" > /dev/null 2>&1; then
        scan "$path"
      elif [[ $? != 1 ]]; then
        incomplete=1
      fi
    else
      measure "$path"
    fi
  done < <(
    find "$1" -mindepth 1 \
      \( "${exclude[@]}" -o -name .git \
      -o -name node_modules -o -name vendor -o -name .venv -o -name venv \
      -o -name .next -o -name .turbo \) -prune -o \
      -type d \( -name dist -o -name build -o -name target -o -name .cache \
      -o -name coverage \) -prune -print0 -o \
      -name AGENTS.md ! -type d -print0 | sort -z || printf '\0'
  )
}

printf '# Context Doctor intake\n\n## AGENTS.md files\n'
scan .
printf '\n## Summary\nMeasured files: %d\nBytes: %d\n' "$files" "$total"
if ((incomplete)); then
  echo "Incomplete inventory. Some paths could not be checked."
  exit "$STRICT"
fi

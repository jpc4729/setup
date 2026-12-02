#!/usr/bin/env bash
# Install this setup into the agent homes under $HOME.
#
#   ./install.sh      install
#   ./install.sh -n   list what would change, write nothing
#
# Files are copied, never symlinked: every agent writes state into its home,
# and a symlink would carry those writes back into this repo.
# A replaced file is kept beside it as <name>.bak.
set -euo pipefail

repo="$(cd "$(dirname "$0")" && pwd)"
dry=""
[[ "${1:-}" == "-n" ]] && dry="-nv"

for tool in jq yq rsync; do
  command -v "$tool" > /dev/null || {
    echo "install.sh: $tool is missing" >&2
    exit 1
  }
done

# The apps rewrite these files themselves, so they are merged, not copied:
# the keys here win, and every key the app wrote survives.
merged="claude/settings.json codex/config.toml grok/config.toml cursor/mcp.json cursor/cli-config.json"

# A merge never deletes a key, so this jq filter deletes what claude/settings.json
# set before and has dropped: the advisor, the history limit, the compaction env
# var, the mod path that turned worklog on, the Fable 5.1 effort, and the hooks
# that ran deleted scripts. Hook entries of your own stay.
claude_drop='del(.advisorModel, .cleanupPeriodDays, .env.CLAUDE_CODE_AUTO_COMPACT_WINDOW, .env.CLAUDE_CODE_PLUGIN_DIRS, .modelSettings."claude-fable-5-1")
  | if .hooks then .hooks |= with_entries(
      .value |= map(select(any(.hooks[]?; (.command // "") | test("/(session-plans|verifier-report)\\.sh$")) | not))
      | select(.value | length > 0)) else . end'

# copy <repo dir> <home dir>
copy() {
  local excludes=() f
  for f in $merged; do
    [[ "${f%/*}" == "$1" ]] && excludes+=(--exclude "/${f##*/}")
  done
  # The managed policy is installed separately.
  [[ "$1" != codex ]] || excludes+=(--exclude "/requirements.toml")
  [[ -n "$dry" ]] || mkdir -p "$2"
  # A folder's README.md and WORKFLOWS.md document the repo, not the home.
  rsync -a ${dry:+"$dry"} --backup --suffix=.bak --exclude .DS_Store \
    --exclude /README.md --exclude /WORKFLOWS.md ${excludes[@]+"${excludes[@]}"} "$repo/$1/" "$2/"
}

# Codex reads the managed macOS preference, not the user requirements file.
# Keep the expanded file for inspection.
codex_requirements() {
  local live="$HOME/.codex/requirements.toml" tmp encoded
  if [[ -n "$dry" ]]; then
    echo "expand codex/requirements.toml into $live"
    [[ "$(uname -s)" != Darwin ]] || echo "install com.openai.codex managed requirements preference"
    return
  fi
  tmp="$(mktemp)"
  sed "s|@HOME@|$HOME|g" "$repo/codex/requirements.toml" > "$tmp"
  if ! cmp -s "$tmp" "$live"; then
    [[ ! -f "$live" ]] || cp "$live" "$live.bak"
    install -m 600 "$tmp" "$live"
  fi
  rm -f "$tmp"
  if [[ "$(uname -s)" == Darwin ]]; then
    encoded="$(base64 < "$live" | tr -d '\n')"
    defaults write com.openai.codex requirements_toml_base64 "$encoded"
  fi
}

# merge <repo file> <home file>
merge() {
  local live="$2" tmp new=""
  if [[ -n "$dry" ]]; then
    echo "merge $1 into $live"
    return
  fi
  mkdir -p "$(dirname "$live")"
  tmp="$(mktemp)"
  # Codex expands neither ~ nor $HOME in its config.
  sed "s|@HOME@|$HOME|g" "$repo/$1" > "$tmp"
  # 0600: API-key headers get added to these files by hand. A new file still
  # goes through the merge, so the next run finds nothing to rewrite.
  [[ -f "$live" ]] || { install -m 600 "$tmp" "$live" && new=1; }
  # shellcheck disable=SC2016  # $f is a yq variable
  case "$live" in
    # grok/config.toml moved its git rules from permission.deny to permission.ask.
    */.grok/config.toml) yq -p toml -o toml eval-all '. as $f ireduce ({}; . * $f) | del(.permission.deny)' "$live" "$tmp" ;;
    *.toml) yq -p toml -o toml eval-all '. as $f ireduce ({}; . * $f)' "$live" "$tmp" ;;
    */.claude/settings.json) jq -s ".[0] * .[1] | $claude_drop" "$live" "$tmp" ;;
    *) jq -s '.[0] * .[1]' "$live" "$tmp" ;;
  esac > "$tmp.out" || echo "install.sh: $live does not parse; left alone" >&2
  # cat, not mv: keeps the live file's mode.
  if [[ -s "$tmp.out" ]] && ! cmp -s "$tmp.out" "$live"; then
    [[ -n "$new" ]] || cp "$live" "$live.bak"
    cat "$tmp.out" > "$live"
  fi
  rm -f "$tmp" "$tmp.out"
}

copy claude "$HOME/.claude"
copy codex "$HOME/.codex"
copy cursor "$HOME/.cursor"
copy grok "$HOME/.grok"
copy opencode "$HOME/.config/opencode"
copy src "$HOME/.local/src"

# Every tool's rules run checks through quiet, so it must be on PATH.
[[ -n "$dry" ]] || mkdir -p "$HOME/.local/bin"
rsync -a ${dry:+"$dry"} --backup --suffix=.bak "$repo/bin/quiet" "$repo/bin/scratch" "$repo/bin/agent-stats" "$repo/bin/cs" "$repo/bin/agent-browser" "$HOME/.local/bin/"
case ":$PATH:" in
  *":$HOME/.local/bin:"*) ;;
  *) echo "install.sh: add ~/.local/bin to PATH, so the agents can run quiet" >&2 ;;
esac
for f in $merged; do
  merge "$f" "$HOME/.$f"
done
merge worktrunk/config.toml "$HOME/.config/worktrunk/config.toml"
merge herdr/config.toml "$HOME/.config/herdr/config.toml"
# tab_bar_right in the herdr config runs this script. merge made its folder.
rsync -a ${dry:+"$dry"} --backup --suffix=.bak "$repo/herdr/status.sh" "$HOME/.config/herdr/"
# The repo-label plugin names each workspace in ~/.local/src after its repo.
# Linking it again is safe.
rsync -a ${dry:+"$dry"} --backup --suffix=.bak "$repo/herdr/plugins/repo-label" "$HOME/.config/herdr/plugins/"
if [[ -n "$dry" ]]; then
  echo "link herdr plugin $HOME/.config/herdr/plugins/repo-label"
elif command -v herdr > /dev/null; then
  # An older herdr refuses the plugin; the rest of the install goes on.
  herdr plugin link "$HOME/.config/herdr/plugins/repo-label" > /dev/null ||
    echo "install.sh: herdr did not link the repo-label plugin" >&2
else
  echo "install.sh: herdr is missing, so the repo-label plugin is not linked" >&2
fi
# The Herdr desktop app: the repo-spaces sidebar mod and the notes for agents.
# The app writes every other file in its folder.
copy herdr-app "$HOME/.config/herdr-app"
# The repos layout is the app's shipped main layout with repo-spaces in place of
# spaces, made from the app's own copy so that its updates reach it at the next
# install. The app writes main.json at its first start.
herdr_main="$HOME/.config/herdr-app/layouts/main.json"
if [[ -n "$dry" ]]; then
  echo "make $HOME/.config/herdr-app/layouts/repos.json from $herdr_main"
elif [[ -f "$herdr_main" ]]; then
  if jq 'if [.. | objects | select(.id == "spaces" and .content.mod == "spaces")] | length == 1
    then (.. | objects | select(.id == "spaces") | .content.mod) = "repo-spaces"
    else error("no one spaces block") end' "$herdr_main" > "$herdr_main.repos"; then
    mv "$herdr_main.repos" "${herdr_main%/*}/repos.json"
  else
    rm -f "$herdr_main.repos"
    echo "install.sh: $herdr_main has no one spaces block, so the repos layout is not made" >&2
  fi
else
  echo "install.sh: start the Herdr app once, then run this again to make its repos layout" >&2
fi
codex_requirements

# Codex and Grok read ~/.agents/skills. Claude gets one symlink per skill into
# it. Cursor gets real copies, because it skips a symlinked skill.
# A skill folder of the same name is replaced; other skills are left alone.
for dir in "$repo"/skills/vendored/*/ "$repo"/skills/my-skills/*/; do
  name="$(basename "$dir")"
  for home in "$HOME/.agents/skills" "$HOME/.cursor/skills"; do
    [[ -n "$dry" ]] || mkdir -p "$home/$name"
    rsync -a ${dry:+"$dry"} --delete --exclude .DS_Store "$dir" "$home/$name/"
  done
  link="$HOME/.claude/skills/$name"
  if [[ -e "$link" && ! -L "$link" ]]; then
    echo "install.sh: $link is a real folder; left alone" >&2
  elif [[ -n "$dry" ]]; then
    echo "link $link"
  else
    mkdir -p "$HOME/.claude/skills"
    ln -sfn "../../.agents/skills/$name" "$link"
  fi
done

# The ui-refs skill reads two third-party skill sets from
# copies pinned to one commit each. To move a pin, replace the SHA, run this
# script, and check that each file, heading and search.py flag that the
# skill's Step 1 names still exists.
fetch_pinned() { # <folder in ~/.local/share> <sha> <owner/repo> <tar args>...
  local dest="$HOME/.local/share/$1" sha="$2" repo="$3" tmp
  shift 3
  if [[ -n "$dry" ]]; then
    echo "fetch $dest at $sha"
  elif [[ "$(cat "$dest/.pin" 2> /dev/null)" != "$sha" ]]; then
    tmp="$(mktemp -d)"
    if curl -fsSL "https://github.com/$repo/archive/$sha.tar.gz" |
      tar -xz -C "$tmp" --strip-components 1 "$@"; then
      echo "$sha" > "$tmp/.pin"
      mkdir -p "$dest"
      rsync -a --delete "$tmp/" "$dest/"
    else
      echo "install.sh: could not fetch $repo; ui-refs has no copy of it to read" >&2
    fi
    rm -rf "$tmp"
  fi
}
fetch_pinned emil-kowalski-ui-skills cdc447ac47ade70daa931b5134a56f9ba0b26e95 emilkowalski/skills \
  --exclude '*/.claude-plugin/*' --exclude '*/skills/ask-emil/*' \
  --exclude '*/skills/write-swift/*' --exclude '*/skills/emil-design-eng/*'
fetch_pinned ui-ux-pro-max f823ab5fb970de820e5a0626a0786aba9aee0543 nextlevelbuilder/ui-ux-pro-max-skill \
  --exclude '*/scripts/tests/*' '*/LICENSE' '*/.claude/skills/ui-ux-pro-max/*'

# Skills you start by name. The `user-invocable-only` entries of Claude's
# skillOverrides are the one list. Codex, Cursor and Grok have no such setting,
# so each installed copy gets the flag each one honors: `disable-model-invocation`
# for Cursor and Grok, `policy.allow_implicit_invocation` for Codex. opencode
# denies the same names in opencode.jsonc.
while IFS= read -r name; do
  for skill in "$HOME/.agents/skills/$name" "$HOME/.cursor/skills/$name"; do
    if [[ -n "$dry" ]]; then
      echo "start $skill only by name"
      continue
    fi
    [[ -f "$skill/SKILL.md" ]] || continue
    awk '
      NR == 1 && $0 == "---" { print; print "disable-model-invocation: true"; fm = 1; next }
      fm && $0 == "---" { fm = 0 }
      fm && /^disable-model-invocation:/ { next }
      { print }
    ' "$skill/SKILL.md" > "$skill/SKILL.md.tmp"
    mv "$skill/SKILL.md.tmp" "$skill/SKILL.md"
    mkdir -p "$skill/agents"
    yaml="$skill/agents/openai.yaml"
    [[ -f "$yaml" ]] || : > "$yaml"
    awk '
      /^[[:space:]]*allow_implicit_invocation:/ { next }
      { print }
      /^policy:/ { print "  allow_implicit_invocation: false"; done = 1 }
      END { if (!done) { print "policy:"; print "  allow_implicit_invocation: false" } }
    ' "$yaml" > "$yaml.tmp"
    mv "$yaml.tmp" "$yaml"
  done
done < <(jq -r '.skillOverrides // {} | to_entries[] | select(.value == "user-invocable-only") | .key' "$repo/claude/settings.json")

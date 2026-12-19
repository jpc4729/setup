#!/usr/bin/env bash
# Install this setup into the agent homes under $HOME.
#
#   ./install.sh      install
#   ./install.sh -n   list what would change, write nothing
#
# Copy files out of the repo so agents cannot write state back into it.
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
merged="claude/settings.json codex/config.toml grok/config.toml"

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

# Codex enforces a forced macOS preference, not the user requirements file.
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

source "$repo/bin/codex-reserve"
source "$repo/herdr-app/mods/accounts/agent-home.sh"

# Only homes linked to the primary instructions or settings opt into updates.
codex_homes=("$HOME/.codex-reserve")
install_agent_homes() {
  local file home
  for file in "$HOME"/.claude-?*/settings.json "$HOME"/.codex-?*/AGENTS.md; do
    home="${file%/*}"
    [[ -d "$home" && ! -L "$home" ]] || continue
    case "${home##*/}" in
      .claude-*) points_to "$file" "$HOME/.claude/settings.json" || continue ;;
      .codex-reserve) continue ;;
      *)
        points_to "$file" "$HOME/.codex/AGENTS.md" || continue
        codex_homes+=("$home")
        continue
        ;;
    esac
    link_agent_home "$home" install "$dry"
  done
  for home in "${codex_homes[@]}"; do
    link_agent_home "$home" install "$dry"
  done
}

settings_readable() {
  case "$1" in
    ghostty/config) return 0 ;; # Line-based settings are copied verbatim.
    *.toml) yq -p toml -o toml '.' "$2" > /dev/null 2>&1 ;;
    *) jq -es 'length == 1 and (.[0] | type == "object")' "$2" > /dev/null 2>&1 ;;
  esac
}

merge_settings() {
  local filter selector
  case "$1" in
    ghostty/config)
      cat "$2" || return 1
      if ! grep -Fqx -f "$3" "$2"; then
        [[ ! -s "$2" || -z "$(tail -c 1 "$2")" ]] || printf '\n'
        cat "$3"
      fi
      ;;
    *.toml)
      filter="[.] | .[0] as \$live | .[1] as \$enforced | \$live * \$enforced"
      case "$1" in
        # Grok moved its git rules to permission.ask.
        grok/config.toml) filter+=' | del(.permission.deny)' ;;
        codex/config.toml)
          # has checks keys literally, unlike yq's wildcard string equality.
          selector='pick(["name", "path"]) | @json'
          filter+=" | (select((\$enforced.skills.config | tag) == \"!!seq\") | .skills.config) = (
            (\$enforced.skills.config | map({\"key\": ($selector), \"value\": true}) | from_entries) as \$managed
            | [(\$live.skills.config // [])[] | ($selector) as \$key
                | select(\$managed | has(\$key) | not)] + \$enforced.skills.config
          ) | del(.personality) | del(.apps.figma) | del(.apps.google_drive)"
          ;;
      esac
      yq -p toml -o toml eval-all "$filter" "$2" "$3"
      ;;
    claude/settings.json) jq -s ".[0] * .[1] | $claude_drop" "$2" "$3" ;;
    *) jq -s '.[0] * .[1]' "$2" "$3" ;;
  esac
}

file_state() {
  [[ -f "$1" && ! -L "$1" ]] || return 1
  if [[ "$settings_os" == Darwin ]]; then stat -f '%d:%i:%u:%g:%Lp' "$1"; else stat -c '%d:%i:%u:%g:%a' "$1"; fi
}

without_acl() {
  [[ "$settings_os" == Darwin ]] || return 0
  local listing
  listing="$(LC_ALL=C ls -qlde "$1")" && [[ "$listing" != *$'\n'* ]]
}

settings_error() {
  echo "install.sh: $1 ($2); left alone" >&2
  return 1
}

confirm_snapshot() {
  # This cannot prevent an app from writing after the check.
  if [[ "$(file_state "$1")" != "$2" ]] || ! cmp -s "$3" "$1" || [[ "$(file_state "$1")" != "$2" ]]; then
    settings_error 'settings changed while installing or could not be read' "$1"
  fi
}

confirm_replacement() {
  confirm_snapshot "$1" "$2" "$3" || return 1
  without_acl "$1" || settings_error 'cannot safely replace a file with an ACL' "$1"
}

# merge <repo file> <home file>
merge() (
  local source="$1" live="$2" parent="${2%/*}" stage expanded snapshot candidate base state="" settings_os
  local backup="$2.bak" candidate_state next_backup next_state previous="" previous_snapshot previous_state=""
  if [[ -n "$dry" ]]; then
    echo "merge $source into $live"
    return
  fi
  settings_os="$(uname -s)"

  # Settings and backups can contain API-key headers. Stage privately on the
  # same filesystem so the completed files can be published atomically.
  umask 077
  if ! mkdir -p "$parent" || ! stage="$(mktemp -d "$parent/.setup-settings.XXXXXX")"; then
    settings_error 'could not stage settings' "$live"
    return 1
  fi
  # shellcheck disable=SC2329  # Invoked by the EXIT trap.
  cleanup_stage() {
    # After backup publication, interruption can leave this as the last link.
    if [[ -n "$previous" && -f "$previous" && ! "$previous" -ef "$backup" ]]; then
      echo "install.sh: previous backup kept at $previous" >&2
      rm -f "$expanded" "$snapshot" "$candidate" "$next_backup" "$previous_snapshot"
    else
      rm -rf "$stage"
    fi
  }
  trap cleanup_stage EXIT
  # Remove inherited permissions before placing any settings bytes in the stage.
  if [[ "$settings_os" == Darwin ]] && { ! chmod -N "$stage" || ! without_acl "$stage"; }; then
    settings_error 'could not make settings stage private' "$live"
    return 1
  fi
  expanded="$stage/overlay"
  snapshot="$stage/snapshot"
  candidate="$stage/${live##*/}"
  base="$expanded"
  # Codex expands neither ~ nor $HOME in its config.
  if ! jq -jn --rawfile source "$repo/$source" --arg home "$HOME" '$source | split("@HOME@") | join($home)' > "$expanded" ||
    ! settings_readable "$source" "$expanded"; then
    settings_error 'could not prepare settings from source' "$source"
    return 1
  fi

  if [[ -e "$live" || -L "$live" ]]; then
    if ! state="$(file_state "$live")" || ! cat "$live" > "$snapshot"; then
      settings_error 'could not read regular settings' "$live"
      return 1
    fi
    if ! settings_readable "$source" "$snapshot"; then
      echo "install.sh: $live does not parse; left alone" >&2
      return 0
    fi
    base="$snapshot"
  fi

  if ! merge_settings "$source" "$base" "$expanded" > "$candidate" || [[ ! -s "$candidate" ]]; then
    settings_error 'could not merge settings' "$live"
    return 1
  fi
  if [[ -z "$state" ]]; then
    if ! candidate_state="$(file_state "$candidate")" || [[ "$candidate_state" != *:"$EUID":*:600 ]] || ! without_acl "$candidate"; then
      settings_error 'staged settings are not private' "$live"
      return 1
    fi
    # link(1) uses the exact path and refuses to replace a concurrent file.
    link "$candidate" "$live" || settings_error 'could not create settings' "$live"
    return
  fi
  if cmp -s "$candidate" "$snapshot"; then
    confirm_snapshot "$live" "$state" "$snapshot"
    return
  elif [[ "$?" != 1 ]]; then
    settings_error 'could not compare settings' "$live"
    return 1
  fi

  if ! chmod "${state##*:}" "$candidate" || ! candidate_state="$(file_state "$candidate")" ||
    [[ "${candidate_state#*:*:}" != "${state#*:*:}" ]] || ! without_acl "$candidate"; then
    settings_error 'could not preserve settings ownership and mode' "$live"
    return 1
  fi
  next_backup="$candidate.bak"
  if ! cat "$snapshot" > "$next_backup" || ! next_state="$(file_state "$next_backup")" ||
    [[ "$next_state" != *:"$EUID":*:600 ]] || ! without_acl "$next_backup"; then
    settings_error 'could not stage private backup' "$backup"
    return 1
  fi

  # Keep the previous backup's inode until the live replacement succeeds.
  if [[ -e "$backup" || -L "$backup" ]]; then
    previous="$stage/previous/${backup##*/}"
    previous_snapshot="$stage/previous-snapshot"
    if ! previous_state="$(file_state "$backup")" || ! without_acl "$backup" ||
      ! cat "$backup" > "$previous_snapshot" || ! mkdir "$stage/previous" || ! link "$backup" "$previous"; then
      settings_error 'could not save previous backup' "$backup"
      return 1
    fi
    confirm_snapshot "$previous" "$previous_state" "$previous_snapshot" || return 1
  fi
  confirm_replacement "$live" "$state" "$snapshot" || return 1
  if [[ -z "$previous_state" ]]; then
    if ! link "$next_backup" "$backup"; then
      settings_error 'could not create backup' "$backup"
      return 1
    fi
  else
    confirm_replacement "$backup" "$previous_state" "$previous_snapshot" || return 1
    if ! mv -f "$next_backup" "$parent/"; then
      settings_error 'could not publish backup' "$backup"
      return 1
    fi
  fi

  if confirm_replacement "$live" "$state" "$snapshot" && mv -f "$candidate" "$parent/"; then
    previous=""
    return 0
  fi
  echo "install.sh: could not replace settings ($live); left alone" >&2
  # Do not restore over a backup that another writer changed.
  if confirm_replacement "$backup" "$next_state" "$snapshot"; then
    if [[ -n "$previous_state" ]]; then
      if mv -f "$previous" "$parent/"; then return 1; fi
    elif ! rm -f "$backup"; then
      echo "install.sh: could not remove unused backup ($backup)" >&2
    fi
  fi
  return 1
)

# Finish the build before replacing any installed file.
release=""
if [[ -n "$dry" ]]; then
  echo "build and install $HOME/.local/bin/workbench and $HOME/.local/bin/cs-view"
else
  (cd "$repo/cs-view" && PATH="$PATH${CARGO_HOME:+:$CARGO_HOME/bin}:$HOME/.cargo/bin:$HOME/.local/share/cargo/bin" env -u CARGO_BUILD_TARGET cargo build --locked --release --quiet --target-dir target)
  release="$repo/cs-view/target/release"
  for exe in "$release"/{workbench,cs-view}; do
    if [[ ! -f "$exe" || ! -x "$exe" ]]; then
      echo "install.sh: missing executable $exe" >&2
      exit 1
    fi
  done
fi

install_agent_homes
copy claude "$HOME/.claude"
copy codex "$HOME/.codex"
copy grok "$HOME/.grok"
copy src "$HOME/.local/src"

# Every tool's rules run checks through quiet, so it must be on PATH.
[[ -n "$dry" ]] || mkdir -p "$HOME/.local/bin"
rsync -a ${dry:+"$dry"} --checksum --backup --suffix=.bak \
  "$repo"/bin/{quiet,scratch,agent-stats,codex-reserve,agent-browser} \
  "$repo"/cs-view/helpers/{cs-data.zsh,cs-discovery.zsh,cs-agy.py,cs-codex.py,cs-limits.py} \
  ${release:+"$release/workbench" "$release/cs-view"} "$HOME/.local/bin/"
if [[ "$(uname -s)" == Darwin ]]; then
  [[ -n "$dry" ]] || mkdir -p "$HOME/Library/Fonts"
  rsync -a ${dry:+"$dry"} --checksum --backup --suffix=.bak "$repo/cs-view/assets/HerdrTools.ttf" "$HOME/Library/Fonts/"
  ghostty="$HOME/Library/Application Support/com.mitchellh.ghostty/config"
  [[ ! -e "$ghostty.ghostty" ]] || ghostty="$ghostty.ghostty"
  merge ghostty/config "$ghostty"
fi
case ":$PATH:" in
  *":$HOME/.local/bin:"*) ;;
  *) echo "install.sh: add ~/.local/bin to PATH, so the agents can run quiet" >&2 ;;
esac
for f in $merged; do
  merge "$f" "$HOME/.$f"
done
for home in "${codex_homes[@]}"; do
  _codex_reserve_safe "$home"
  merge codex/config.toml "$home/config.toml"
done
merge worktrunk/config.toml "$HOME/.config/worktrunk/config.toml"
merge herdr/config.toml "$HOME/.config/herdr/config.toml"
copy herdr/agent-detection "$HOME/.config/herdr/agent-detection"
copy herdr-core/templates "${XDG_CONFIG_HOME:-$HOME/.config}/herdr-core/templates"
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
# The Herdr desktop app uses its own main layout and the installed sidebar mods.
copy herdr-app "$HOME/.config/herdr-app"
# The app writes main.json at its first start.
herdr_main="$HOME/.config/herdr-app/layouts/main.json"
if [[ -n "$dry" ]]; then
  echo "make $HOME/.config/herdr-app/layouts/workbench.json from $herdr_main"
elif [[ -f "$herdr_main" ]]; then
  layout_tmp="$(mktemp "$herdr_main.XXXXXX")"
  if jq -e 'def spaces: .. | objects | select(.id == "spaces" and .content.mod? == "sheet-side" and .content.props.part? == "spaces");
    def footer: .. | objects | select(.id == "sidebar-footer");
    def side: .. | objects | select(.children | type == "array") | select(any(.children[]; .id? == "sidebar-footer"));
    def vitals: {"id": "vitals", "type": "block", "size": {"px": 26}, "content": {"mod": "vitals"}};
    if [spaces] | length != 1 then error("expected one sheet-side spaces block")
    elif ([footer] | length != 1) or ([side] | length != 1) then error("expected one sidebar-footer in a children array")
    else (spaces | .content) = {"mod": "repo-spaces"}
      | (side | .children) |= map(if .id? == "sidebar-footer" then vitals, . else . end)
      | (.. | objects | select(has("terminal_padding")) | .terminal_padding) = [4, 4]
      | .terminal_padding = [4, 4]
    end' "$herdr_main" > "$layout_tmp"; then
    mv "$layout_tmp" "${herdr_main%/*}/workbench.json"
  else
    rm -f "$layout_tmp"
    echo "install.sh: could not build the workbench layout from $herdr_main" >&2
    exit 1
  fi
else
  echo "install.sh: start the Herdr app once, then run this again to make its workbench layout" >&2
fi
codex_requirements

# Only retire the three files and Claude link shipped by setup at 2e98a1b.
# Keep the whole directory outside skill discovery, including its permissions.
retire_herd() (
  local old="$HOME/.agents/skills/herd" link="$HOME/.claude/skills/herd" backup="$HOME/.agents/herd.bak"
  [[ -d "$old" && ! -L "$old" && -L "$link" && "$link" -ef "$old" &&
    "$(readlink "$link")" == ../../.agents/skills/herd ]] || return 0
  [[ ! -L "$HOME/.agents" && ! -L "$HOME/.agents/skills" && ! -L "$HOME/.claude" && ! -L "$HOME/.claude/skills" ]] || return 0
  cd "$old"
  shopt -s dotglob nullglob
  local files=(* agents/* scripts/*)
  [[ ${#files[@]} == 5 && -f SKILL.md && -f agents/openai.yaml && -f scripts/herd.py ]] || return 0
  for file in "${files[@]}"; do
    [[ ! -L "$file" ]] || return 0
  done
  shasum -a 256 -c - > /dev/null 2>&1 << 'HASHES' || return 0
81624953ffced8f9454037be5704e7801884bd526ddc2b892a4c6543be5e8126  SKILL.md
43a39af46e7c7e5f051a637b1b26e1e6bda9ca032df2aff6e05f6c552d06a5a8  agents/openai.yaml
b0e28ad4e715d7d2c66aa54d1b21c9c1833413dd339dab7317936db2ad383a65  scripts/herd.py
HASHES
  if [[ -e "$backup" || -L "$backup" ]]; then
    echo "install.sh: $backup already exists. Left $old in place." >&2
    return
  fi
  echo "move $old to $backup and unlink $link"
  [[ -z "$dry" ]] || return 0
  mv "$old" "$backup"
  unlink "$link"
)

# Codex and Grok read ~/.agents/skills. Claude gets one symlink per skill into
# it. A skill folder of the same name is replaced; other skills are left alone.
for dir in "$repo"/skills/vendored/*/ "$repo"/skills/my-skills/*/; do
  name="$(basename "$dir")"
  home="$HOME/.agents/skills"
  link="$HOME/.claude/skills/$name"
  # An existing Workbench may have local edits or extra files. Only a matching
  # installation can replace Herd, and it needs no second sync.
  if [[ "$name" == workbench && (-e "$home/$name" || -L "$home/$name" || -e "$link" || -L "$link") ]]; then
    if [[ -d "$home/$name" && ! -L "$home/$name" ]] && points_to "$link" "$home/$name" &&
      diff -qr "$dir" "$home/$name/" > /dev/null; then
      retire_herd
    else
      echo "install.sh: existing workbench skill or link left alone" >&2
    fi
    continue
  fi
  [[ -n "$dry" ]] || mkdir -p "$home/$name"
  rsync -a ${dry:+"$dry"} --delete --exclude .DS_Store "$dir" "$home/$name/"
  if [[ -e "$link" && ! -L "$link" ]]; then
    echo "install.sh: $link is a real folder; left alone" >&2
  elif [[ -n "$dry" ]]; then
    echo "link $link"
  else
    mkdir -p "$HOME/.claude/skills"
    ln -sfn "../../.agents/skills/$name" "$link"
  fi
  [[ "$name" != workbench ]] || retire_herd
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
# skillOverrides are the one list. Codex and Grok have no such setting,
# so each installed copy gets the flag each one honors: `disable-model-invocation`
# for Grok, `policy.allow_implicit_invocation` for Codex.
while IFS= read -r name; do
  skill="$HOME/.agents/skills/$name"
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
done < <(jq -r '.skillOverrides // {} | to_entries[] | select(.value == "user-invocable-only") | .key' "$repo/claude/settings.json")

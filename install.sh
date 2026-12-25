#!/usr/bin/env bash
# Install this setup into the agent homes under $HOME.
#
#   ./install.sh              install
#   ./install.sh -n           list what would change, write nothing
#   ./install.sh --guard      also install the optional guard in guard/
#   ./install.sh --no-guard   remove the optional guard
#
# Copy files out of the repo so agents cannot write state back into it.
# A replaced file is kept beside it as <name>.bak.
set -euo pipefail

repo="$(cd "$(dirname "$0")" && pwd)"
dry=""
guard=""
for arg in "$@"; do
  case "$arg" in
    -n) dry="-nv" ;;
    --guard) guard=on ;;
    --no-guard) guard=off ;;
    *)
      echo "install.sh: unknown option $arg" >&2
      exit 2
      ;;
  esac
done

# The guard is opt-in. Its installed copy records the choice for later runs.
guard_marker="$HOME/.claude/guard.json"
guard_rules="$HOME/.codex/rules/guard.rules"

for tool in jq yq rsync; do
  command -v "$tool" > /dev/null || {
    echo "install.sh: $tool is missing" >&2
    exit 1
  }
done

# The apps rewrite these files themselves, so they are merged, not copied:
# the keys here win, and every key the app wrote survives.
merged="claude/settings.json codex/config.toml grok/config.toml"

# Delete retired settings. A user hook can share a matcher with a retired hook.
claude_drop='del(.advisorModel, .cleanupPeriodDays, .env.CLAUDE_CODE_AUTO_COMPACT_WINDOW, .env.CLAUDE_CODE_PLUGIN_DIRS,
    .modelSettings["claude-fable-5-1", "claude-fable-5-2", "claude-opus-5-5", "claude-sonnet-5-5"], .permissions.allow, .permissions.ask, .skillOverrides["skills-claude"])
  | if .hooks then
    .hooks |= with_entries(
      .value |= map(
        .hooks |= map(select((.command // "") | test("^~/\\.claude/hooks/(bash-reads|block-dangerous-git|block-worktree|nested-agents|plan-tickets|review-gate|session-plans|verifier-report|worker-report)\\.sh$") | not))
        | .hooks -= [$retired]
        | select(.hooks | length > 0))
      | select(.value | length > 0))
    | if .hooks == {} then del(.hooks) else . end
  else . end'

# copy <repo dir> <home dir>
copy() {
  local excludes=() f
  for f in $merged; do
    [[ "${f%/*}" == "$1" ]] && excludes+=(--exclude "/${f##*/}")
  done
  # Leave user hooks and rules alone, even if empty folders remain in the checkout.
  case "$1" in
    claude) excludes+=(--exclude "/hooks") ;;
    codex) excludes+=(--exclude "/requirements.toml" --exclude "/rules") ;;
  esac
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
source "$repo/codex-reserve-plugins.sh"

# Only homes linked to the primary instructions or settings opt into updates.
codex_homes=("$HOME/.codex-reserve")
install_agent_homes() {
  local file home
  _codex_login_safe "$HOME/.codex"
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
        grok/config.toml) filter+=' | del(.permission.allow) | del(.permission.ask) | del(.permission.deny)' ;;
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
    claude/settings.json)
      # Shipped deny rules stay with or without the guard.
      # Report dropped rules, except shipped rules, and guard rules while it is on or being removed.
      # The default install never reads guard/.
      local retired guard_on=false guard_lists='{"ask":[],"deny":[]}'
      [[ ! -f "$guard_marker" ]] || guard_on=true
      if [[ "$guard_on" == true || "$guard" == off ]]; then
        guard_lists="$(jq -c '{ask: [], deny: []} + .permissions' "$repo/guard/claude.json")" || return 1
      fi
      jq -es --argjson guard "$guard_lists" '
        (.[1].permissions.deny // []) as $shipped
        | .[0] | [(.permissions.ask // [])[], (.permissions.deny // [])[]] - ($guard.ask + $guard.deny + $shipped) | length > 0
      ' "$2" "$3" > /dev/null 2>&1 &&
        echo "install.sh: the merge drops Claude permission rules; it keeps only the optional guard (./install.sh --guard)" >&2
      # Match the whole hook that older versions shipped, so an edited copy stays.
      retired='{"type":"command","command":"jq -c \u0027select(.permission_mode == \"bypassPermissions\" and (.tool_input.command // \"\" | test(\"\\\\b(rm|rmdir)\\\\b\"))) | {hookSpecificOutput: {hookEventName: \"PermissionRequest\", decision: {behavior: \"deny\", message: \"Refused without a prompt. Claude Code would ask the user about this Bash command, because it may remove a critical path such as ~, / or the working folder, or it cannot rule out a dangerous rm. Retry only in a safer form: a literal path, a ${VAR:?} guard on each variable in an rm path, or simpler commands in separate calls. If the task still needs this removal, continue the rest of the task and give the user the exact command to run.\"}}}\u0027","timeout":10}'
      jq -s --argjson guard "$guard_lists" --argjson guard_on "$guard_on" --argjson retired "$retired" '
        .[0] * .[1]
        | '"$claude_drop"'
        | if $guard_on then .permissions.ask = $guard.ask
          | .permissions.deny = $guard.deny + ((.permissions.deny // []) - $guard.deny) else . end' "$2" "$3"
      ;;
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
  local merged_file
  local backup="$2.bak" candidate_state next_backup next_state previous="" previous_snapshot previous_state=""
  if [[ -n "$dry" ]]; then
    echo "merge $source into $live"
    if [[ "$live" == "$HOME/.codex-reserve/config.toml" ]]; then
      echo "sync Codex plugin packages and tool approvals from $HOME/.codex into $parent"
    fi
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
      rm -f "$expanded" "$snapshot" "$candidate" "$next_backup" "$previous_snapshot" "$stage/merged" "$stage/reserve.json"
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

  # Publish the settings and mirrored approvals in the same replacement.
  merged_file="$candidate"
  if [[ "$live" == "$HOME/.codex-reserve/config.toml" ]]; then
    if [[ ! -s "$HOME/.codex/config.toml" ]] || ! settings_readable "$source" "$HOME/.codex/config.toml"; then
      echo "install.sh: unreadable primary Codex settings. Left $live alone." >&2
      return 0
    fi
    merged_file="$stage/merged"
  fi
  if ! merge_settings "$source" "$base" "$expanded" > "$merged_file" || [[ ! -s "$merged_file" ]]; then
    settings_error 'could not merge settings' "$live"
    return 1
  fi
  if [[ "$merged_file" != "$candidate" ]]; then
    copy_reserve_plugins || return 1
    if ! mirror_reserve "$merged_file" "$stage/reserve.json" > "$candidate" ||
      [[ ! -s "$candidate" ]] || ! settings_readable "$source" "$candidate"; then
      settings_error 'could not mirror primary settings' "$live"
      return 1
    fi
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
  elif [[ "$merged_file" != "$candidate" ]]; then
    # Mirroring can move a whole TOML table without changing its values.
    local before after
    if ! before="$(yq -p toml -o json -I 0 'sort_keys(..)' "$snapshot")" ||
      ! after="$(yq -p toml -o json -I 0 'sort_keys(..)' "$candidate")"; then
      settings_error 'could not compare settings' "$live"
      return 1
    fi
    if [[ "$before" == "$after" ]]; then
      confirm_snapshot "$live" "$state" "$snapshot"
      return
    fi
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
cli="$repo/herdr-app/workbench-cli"
release=""
helpers=("$cli"/helpers/workbench-{agy,codex,limits,recovery}.py "$cli"/helpers/workbench-{accounts,data,discovery,keys,render,sessions,shell,usage}.zsh)
for helper in "${helpers[@]}"; do
  if [[ ! -f "$helper" || -L "$helper" ]]; then
    echo "install.sh: missing Workbench helper $helper" >&2
    exit 1
  fi
done
if [[ -n "$dry" ]]; then
  echo "build and install $HOME/.local/bin/workbench, $HOME/.local/bin/workbench-render and $HOME/.local/bin/workbench-search"
else
  (cd "$cli" && PATH="$PATH${CARGO_HOME:+:$CARGO_HOME/bin}:$HOME/.cargo/bin:$HOME/.local/share/cargo/bin" env -u CARGO_BUILD_TARGET cargo build --locked --release --quiet --target-dir target)
  release="$cli/target/release"
  for exe in "$release"/{workbench,workbench-render,workbench-search}; do
    if [[ ! -f "$exe" || -L "$exe" || ! -x "$exe" ]]; then
      echo "install.sh: missing executable $exe" >&2
      exit 1
    fi
  done
fi

install_agent_homes
copy claude "$HOME/.claude"
copy codex "$HOME/.codex"

# Keep the shared rules directory on new installs. Move only exact copies
# from either repository, leaving local edits, links and backups intact.
rules="$HOME/.codex/rules"
if [[ ! -L "$HOME/.codex" && ! -L "$rules" ]]; then
  if [[ ! -e "$rules" ]]; then
    [[ -n "$dry" ]] || mkdir -m 700 "$rules"
  fi
  for name in allow filesystem git package-managers secrets; do
    rule="$rules/$name.rules"
    [[ ! -L "$rule" && -f "$rule" ]] || continue
    digest="$(shasum -a 256 < "$rule")"
    grep -Fqx "${digest%% *} $name" << 'RULES' || continue
0d29415033dcfede31ded093bf169941a6dca3c88140afafb0b94601309c8463 allow
221ec25f1e114097bc09fd1b6f9940dc809cbee6c9a7632be0d902e814bd092b allow
2e83a9f8af9b0726e777178ec55d8416a2c0756bcfd56d4c61910b5264ff9466 allow
3efd924736af5dab48a6386836c9e4b9c915da5d1ad375a883560ee178e8b9d0 allow
6271c50c5d89d892d3fca0abaef4d40a3e274032fa07af6aff9fcc2ec5f0633c allow
6fecbacc6860e746f0a977ae47bb26c4541216dac316dc506d7081af7e985211 allow
7820b6add99b98731deadc42918e7393319a401a0a364af06738ea5096e2a581 allow
97538e85899396e02e1d3ec18259dbc092b6eb0ce7bda09337069f5854e1d2e2 allow
bdbdca91df98a3ec7bdf36d8dffe008107ff1c4da13b47059ce749df59871a61 allow
be762063f592bf974f720d621ce185eb5508d5d6c3c2e5676a2366de9f3e2eb4 allow
cd098eb5e4de6b0c62ee851c18c7b6eb5ff0e416e3c06e2f641f1f9980fc80c6 allow
e9856c6e7fceb90b3802f1c273a92cfe986b7ffb3d9e2d4dc0acacd2ecd5db1c allow
11ff62c8e18edf8e91e0461b9b0f7612fa70b40759a447151308c295702ef760 filesystem
a0261710ffbea1a6329d2e14f528617257e97d317172576eba788ad1ce6f0b16 filesystem
ede2c5f0e3209f9ff96e5d911b68664a9402c8dd38e44325dcc3d25be5fd9747 filesystem
0157f850a71db33f1db7f86921c82db727db707a5988b8ff2cd5036d0c32d620 git
02fbbed632a5f2c20948a36ae94ea09af24624837d0228e24ef56357c375d62a git
0b5e3816db44fbd310d130447bb9d3d7e1fd4522ac85f9b64803462c1f65a8e9 git
15be4f662bcb2e73ac49ab5ce71a4026a48a44f02429171aa55faa9af42a778d git
1c89c912a7074463c49342db575b2168b49666c48e0a667fe203698ed02ee7b4 git
20e90bdb34dc33dc828da740ad5b2ea37b4720f1d34db313fdfc789e338317a2 git
34768cbf05a09ff850ba555901fdd6a6cb7a966419a9adb6649e38da1db4927b git
4d4b26ea8be67ac1549af531dd2c125f8a24385b9a8c9b78ce291d997535675a git
54efad90c799acfbdb1e45f1eca3c0d308e620996eedc67c9dccff7d28ca6010 git
5ad00edb26a2dcfdf30fbbbfc9ef23d5646564428c3f4ed1b7363f3c8b5efb48 git
65dc572a139d798c258de65f28a67ff9547d8a2126f19913909766409ae2c24e git
6e425007352affdf44b3b4c3c43873a426592d7d3031c35a32f287d59df08cc9 git
7ad6f286f6aba6bf9f3d119c1aec43a0efef77a633b5503e399093a2a93acf5a git
7e8ff41da1c4a8782f4566a070ddedc9dbd025c56caada255f8ced1cf4960519 git
8cba06f1a5e2a8728a0f6cbeb289770abbc0a58a0453289fa7be52350ef424c5 git
ade0b9a968e1c87eb9a7129309cd9f1cdf77208ac27063e619a2a104d15f4d52 git
b55239a8bef40513129090a42e13ba380a0f86e5414e5f26d34e70cd5d725dbd git
b782cd1af1f742fc4e91b921642ac548ee636b33d127e9262e00d6582fb29d2b git
2385a8cb0e75dc405e4460ea605c0a6ded1fd4f287943b144aa678cfd95362b6 package-managers
8751173eaba63da8e0537f7d8c972c867ab92eeae5f01daea9605b92ea86bc7e package-managers
ca3c74f1f6db1adb2cfb85cf9b4f2f0d57214bc66f55e31030af90ce75bc38ef package-managers
db36fb271b10a3a6d7ea6f0e9ad09e22f248a9c25ee6be1d9e165bab0591286a package-managers
00b9744518ce005ad1e2beb9d5e359f33c407ad59fe8210219fc1098befe7bc6 secrets
0e95d190199071b735be46f4637d1f783513f7facccc7062ef8faba5f103299d secrets
bc1043950bd85f135d5911ddad46b58e84533a8160444d6405c01e88b0b2e119 secrets
c340ede4deb4da6a8261fb18234a2b1aaa03fa06c705b0c7a7b4c70a278d77b9 secrets
d6bca254b90c9f6ceeb80d8b464cf2886f8a1369ca46e6f8fa34e40cc6509ce9 secrets
RULES
    backup="$rule.retired"
    n=0
    while [[ -e "$backup" || -L "$backup" ]]; do
      n=$((n + 1))
      backup="$rule.retired.$n"
    done
    echo "move $rule to $backup"
    [[ -n "$dry" ]] || mv -n "$rule" "$backup"
  done
fi

# install_guard <repo file> <home file>
install_guard() {
  if [[ -d "${2%/*}" ]]; then
    rsync -a ${dry:+"$dry"} --checksum --backup --suffix=.bak "$repo/$1" "$2"
  elif [[ -n "$dry" ]]; then
    echo "install $1 as $2"
  else
    echo "install.sh: ${2%/*} is missing; $1 not installed" >&2
  fi
}

# remove_guard <home file>
remove_guard() {
  [[ -e "$1" || -L "$1" ]] || return 0
  echo "remove $1"
  [[ -n "$dry" ]] || rm -f "$1"
}

# Like the retirement above, never write through a linked Codex home or rules folder.
if [[ -L "$HOME/.codex" || -L "${guard_rules%/*}" ]]; then
  codex_guard=false
else
  codex_guard=true
fi

if [[ "$guard" == off ]]; then
  remove_guard "$guard_marker"
  if [[ "$codex_guard" == true ]]; then
    remove_guard "$guard_rules"
  elif [[ -e "$guard_rules" ]]; then
    echo "install.sh: ${guard_rules%/*} is a link; guard.rules not removed" >&2
  fi
elif [[ "$guard" == on || -f "$guard_marker" ]]; then
  install_guard guard/claude.json "$guard_marker"
  if [[ "$codex_guard" == true ]]; then
    install_guard guard/codex/guard.rules "$guard_rules"
  else
    echo "install.sh: ${guard_rules%/*} is a link; guard.rules not installed" >&2
  fi
fi

copy grok "$HOME/.grok"
copy src "$HOME/.local/src"

workbench_error() {
  echo "workbench: $1" >&2
  exit 1
}

# Hold each usage lock through publication. For Claude, a missing source stamp
# means that a login has invalidated the staged copy.
publish_cache() {
  python3 -IS - "$@" << 'PY'
import fcntl
import os
import subprocess
import sys
from contextlib import suppress
from pathlib import Path

claude = sys.argv[1] == "stamps"
stage, dest, previous = map(Path, sys.argv[2:])
stamps = stage.iterdir() if claude else {file.with_suffix(".attempt") for file in stage.iterdir()}
for stamp in sorted(stamps):
    with stamp.open("rb" if claude else "ab") as lock:
        if not claude:
            fcntl.flock(lock, fcntl.LOCK_EX)
        subprocess.run(["mv", "-n", stamp, dest], check=True)
        if stamp.exists():
            continue
        # A login may have cleared a different stamp just before this move.
        if claude:
            cleared = not os.path.lexists(previous / stamp.name)
        else:
            cleared = os.path.lexists(previous / stamp.with_suffix(".cleared").name)
        if cleared:
            published = dest / stamp.name
            # The login can also remove the published copy itself.
            with suppress(FileNotFoundError):
                if os.path.samestat(published.lstat(), os.fstat(lock.fileno())):
                    published.unlink()
            continue
        if not claude:
            for ext in (".account", ".json"):
                file = stamp.with_suffix(ext)
                if file.exists():
                    subprocess.run(["mv", "-n", file, dest], check=True)
PY
}

# Prepare independent copies with the original attempt and refresh times. Leave the
# originals intact. Claim each cache batch before publication so a later login
# or a clear between applies can never bring old account data back.
migrate() (
  local kind="$1" from="$2" to="$3" marker="$2/.workbench-$1" stage file name sibling error
  local -a links=(-c %h)
  [[ $OSTYPE != darwin* ]] || links=(-f %l)
  shift 3
  [[ ! -L "$from" && ! -L "$to" ]] || workbench_error "expected separate directories at $from and $to"
  [[ -e "$from" ]] || return 0
  [[ -d "$from" ]] || workbench_error "expected a directory at $from"
  if [[ -e "$marker" || -L "$marker" ]]; then
    [[ -d "$marker" && ! -L "$marker" ]] || workbench_error "unexpected migration marker at $marker"
    if [[ ! -d "$marker/complete" ]]; then
      echo "workbench: interrupted migration. Check the originals in $from before restoring any missing files." >&2
    fi
    return 0
  fi
  # After the switch, wait for any writer that already holds the previous lock.
  if [[ "$kind" == pins && -f "$from/pins.lock" && ! -L "$from/pins.lock" ]]; then
    zsh -fc 'zmodload zsh/system && zsystem flock -t 2 -i .01 "$1"' zsh "$from/pins.lock" ||
      workbench_error "could not wait for the previous pin writer"
  fi
  mkdir -p "$to"
  stage=$(mktemp -d "$to/.migration.XXXXXX")
  trap 'rm -rf "$stage"' EXIT
  for file in "$@"; do
    [[ -f "$file" && ! -L "$file" && "$(/usr/bin/stat "${links[@]}" "$file")" == 1 ]] || continue
    [[ "$kind" == stamps && ("$file" -ef "$state/cs/pins" || "$file" -ef "$state/cs/pins.lock") ]] && continue
    name=${file##*/}
    [[ ! -e "$to/$name" && ! -L "$to/$name" ]] || continue
    if [[ "$kind" == limits ]]; then
      # Never combine the usage and identity of different logins.
      for sibling in "$to/${name%.*}".{account,json,attempt}; do
        [[ ! -e "$sibling" && ! -L "$sibling" ]] || continue 2
      done
    fi
    if ! error=$(cp -p "$file" "$stage/" 2>&1); then
      # A login can invalidate an old cache entry between the check and the copy.
      [[ "$kind" != pins && ! -e "$file" && ! -L "$file" ]] || workbench_error "$error"
      rm -f "$stage/$name"
    fi
  done
  if [[ "$kind" == pins ]]; then
    if [[ -f "$stage/pins" ]]; then
      mv -n "$stage/pins" "$to/"
    fi
    mkdir "$marker" "$marker/complete"
    return 0
  fi
  mkdir "$marker"
  publish_cache "$kind" "$stage" "$to" "$from"
  mkdir "$marker/complete"
)

# The previous picker still reads cs-data.zsh. Keep that set together if
# the pin copy fails after the new picker has replaced the old one.
restore_picker() {
  if [[ ! -e "$state/workbench/pins" && ! -L "$state/workbench/pins" ]] &&
    cmp -s "$dir/workbench" "$release/workbench"; then
    mv -f "$dir/workbench.bak" "$dir/workbench"
  fi
}

install_workbench() (
  local state=${XDG_STATE_HOME:-$HOME/.local/state} cache=${XDG_CACHE_HOME:-$HOME/.cache}
  local dir="$HOME/.local/bin" root expected name file digest
  local replace=false
  if [[ -z "$dry" ]]; then
    for root in "$state" "$cache"; do
      [[ "$root" == /* && (-d "$root" || (! -e "$root" && ! -L "$root")) ]] || workbench_error "invalid XDG path: $root"
    done
    umask 077
    shopt -s nullglob dotglob
    migrate stamps "$cache/cs" "$cache/workbench" "$cache/cs"/*
    migrate limits "$cache/cs-limits" "$cache/workbench-limits" "$cache/cs-limits"/*.{json,account,attempt}
    if [[ -f "$dir/workbench" && ! -L "$dir/workbench" ]] && ! cmp -s "$dir/workbench" "$release/workbench"; then
      replace=true
    fi
  fi

  rsync -a ${dry:+"$dry"} --checksum --backup --suffix=.bak \
    "${helpers[@]}" ${release:+"$release/workbench-render" "$release/workbench-search" "$release/workbench"} "$dir/"
  if [[ -z "$dry" ]]; then
    [[ "$replace" == false ]] || trap restore_picker EXIT
    migrate pins "$state/cs" "$state/workbench" "$state/cs/pins"
    trap - EXIT
  fi

  # Only the exact previous helper copies belong to this installer.
  while read -r expected name; do
    file="$dir/$name"
    [[ -f "$file" && ! -L "$file" ]] || continue
    digest=$(shasum -a 256 < "$file")
    if [[ ${digest%% *} == "$expected" ]]; then
      echo "remove $file"
      [[ -n "$dry" ]] || rm "$file"
    fi
  done << 'HELPERS'
4f04aa7e639e202de08ffe0ebbe29210b1635eed2a271587f91ab7b1c0831e2d cs-agy.py
43b24fad4d005b75d4d8561fc9e4b2f2d99012394665e5fb4cca5578465cbeee cs-codex.py
101922ad38717e3ded2becebd20fd1c625c81fd9398cf1c92c5ffe4d0b3001d6 cs-data.zsh
11c0d28d02d26df539a0a19cb19dd7d90af4e91a071d352759b7ada325f74089 cs-discovery.zsh
33ad4a46834f1816161efb2f2b74e82057068868aa9e5bf00bdcf4bb323998ad cs-limits.py
HELPERS
)

install_herdr_login() (
  local agents="$HOME/Library/LaunchAgents" name=com.jpc4729.herdr-login.plist stage
  [[ ! -L "$HOME/Library" && ! -L "$agents" ]] || workbench_error "expected a separate directory at $agents"
  [[ -f "$cli/$name" && ! -L "$cli/$name" ]] || workbench_error "missing login item at $cli/$name"
  if [[ -e "$agents/$name" || -L "$agents/$name" ]]; then
    if [[ -L "$agents/$name" || ! -f "$agents/$name" ]] || ! cmp -s "$cli/$name" "$agents/$name"; then
      echo "install.sh: existing login item $agents/$name left alone" >&2
    fi
    return
  fi
  if [[ -n "$dry" ]]; then
    echo "install $agents/$name"
    return
  fi
  umask 022
  mkdir -p "$agents"
  stage="$(mktemp -d "$agents/.setup-login.XXXXXX")"
  trap 'rm -rf "$stage"' EXIT
  install -m 644 "$cli/$name" "$stage/$name"
  link "$stage/$name" "$agents/$name"
)

# Every tool's rules run checks through quiet, so it must be on PATH.
[[ -n "$dry" ]] || mkdir -p "$HOME/.local/bin"
rsync -a ${dry:+"$dry"} --checksum --backup --suffix=.bak \
  "$repo"/bin/{quiet,scratch,agent-stats,codex-reserve,agent-browser} "$HOME/.local/bin/"
install_workbench
if [[ "$(uname -s)" == Darwin ]]; then
  install_herdr_login
  [[ -n "$dry" ]] || mkdir -p "$HOME/Library/Fonts"
  rsync -a ${dry:+"$dry"} --checksum --backup --suffix=.bak "$cli/assets/HerdrTools.ttf" "$HOME/Library/Fonts/"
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

# Herdr loads imports from each mod's own folder. macOS rsync cannot
# follow source links and check their contents with --checksum together.
install_desktop() {
  local app="$repo/herdr-app" dest="$HOME/.config/herdr-app" mod file source target
  local options=(-a ${dry:+"$dry"} --checksum --no-links --backup --suffix=.bak --exclude .DS_Store)
  local shared
  rsync "${options[@]}" "$app/AGENTS.local.md" "$app/mods" "$dest/"
  for mod in "$app"/mods/*; do
    [[ -d "$mod" && ! -L "$mod" ]] || continue
    shared=()
    for file in "$mod"/*.js; do
      [[ -L "$file" ]] || continue
      target="$(readlink "$file")"
      source="$app/mods/${target#../}"
      [[ "$target" =~ ^\.\./repo-(agents|editor|files|spaces|tabs)/"${file##*/}"$ && ! -L "${source%/*}" && -f "$source" && ! -L "$source" ]] ||
        workbench_error "invalid shared module $file"
      shared+=("$source")
    done
    ((${#shared[@]})) || continue
    rsync "${options[@]}" "${shared[@]}" "$dest/mods/${mod##*/}/"
  done
}
install_desktop

# The app writes main.json at its first start.
herdr_main="$HOME/.config/herdr-app/layouts/main.json"
herdr_layout="${herdr_main%/*}/workbench.json"
if [[ -n "$dry" ]]; then
  echo "make $herdr_layout from $herdr_main"
elif [[ -f "$herdr_main" ]]; then
  layout_tmp="$(mktemp "$herdr_main.XXXXXX")"
  if jq -se '
    def node($id): .. | objects | select(.id == $id);
    def part($id): node($id) | select(.content.mod? == "sheet-side" and .content.props.part? == $id);
    def top: node("sidebar-top") | select(.type == "block" and .content.mod? == "sheet-side" and .content.props.part? == "top");
    def side: .. | objects | select(.children | type == "array") | select(any(.children[]; .id? == "sidebar-footer"));
    def tabs: node("tabs") | select(.type == "block" and .content.mod? == "sheet-tabs" and .size);
    def terminal: recurse(.children[]?) | select(.id == "main" and .type == "block" and .content.tab? == "active" and .content.pane.header.content.mod? == "sheet-pane");
    def panels: node("panel") | .children[]? | select(.id == "panel-body" and .type == "stack")
      | select(any(.children[]?; .id == "files" and .content.mod? == "files"))
      | select(any(.children[]?; .id == "changes" and .content.mod? == "changes"));
    def invalid($why): error("herdr-app main.json " + $why + ": update install.sh");
    if length != 1 then invalid("needs one layout") else .[0] end
    | if [part("spaces")] | length != 1 then invalid("needs one sheet-side spaces block")
    elif ([node("sidebar-top")] | length != 1) or ([top] | length != 1) then invalid("needs one sheet-side sidebar-top block")
    elif [part("agents")] | length != 1 then invalid("needs one sheet-side agents block")
    elif ([node("sidebar-footer")] | length != 1) or ([side] | length != 1) then invalid("needs one sidebar-footer in a children array")
    elif [tabs] | length != 1 then invalid("needs one sheet-tabs block")
    elif [panels] | length != 1 then invalid("needs one panel-body stack with Files and Changes")
    elif ([node("main")] | length != 1) or ([terminal] | length != 1) then invalid("needs one active terminal block named main with sheet-pane headers")
    elif [node("workbench-tabs"), node("repo-tools"), node("notes"), node("vitals"), node("stickies")] | length != 0 then invalid("already uses a Workbench id")
    else
      (part("spaces") | .content) = {mod: "repo-spaces"}
      | (top | .content.mod) = "repo-spaces"
      | (part("agents") | .content) = {mod: "repo-agents"}
      | (side | .children) |= map(if .id? == "sidebar-footer" then {id: "vitals", type: "block", size: {px: 26}, content: {mod: "vitals"}}, . else . end)
      # Give the tab bar its own saved panel choices. The stock layout has no Notes.
      | tabs |= {id: "workbench-tabs", type: "row", resizable: false, size: .size, children: [
          (.size = {weight: 1} | .content.mod = "repo-tabs" | .content.props.workbench = true),
          {id: "repo-tools", type: "block", size: {px: 208}, window_drag: true,
           content: {mod: "repo-notes", props: {part: "tools"}}}
        ]}
      | (panels | .children) += [{id: "notes", type: "block", content: {mod: "repo-notes"}}]
      # panels finds the stack by its stock mods, so change them last and together.
      | (panels | .children) |= map(if .id == "files" or .id == "changes" then .content.mod = "repo-" + .id else . end)
      | (terminal | .floating) += [{id: "stickies", edge: "right", align: "start", content: {mod: "repo-notes", props: {part: "stickies"}}}]
      # terminal finds the block by its stock header, so change that last.
      | (terminal | .content.pane.header.content.mod) = "repo-pane"
      | (.. | objects | select(has("terminal_padding")) | .terminal_padding) = [4, 4]
      | .terminal_padding = [4, 4]
    end' "$herdr_main" > "$layout_tmp"; then
    if [[ -f "$herdr_layout" && ! -L "$herdr_layout" ]] && cmp -s "$layout_tmp" "$herdr_layout"; then
      rm -f "$layout_tmp"
    else
      mv "$layout_tmp" "$herdr_layout"
    fi
  else
    rm -f "$layout_tmp"
    echo "install.sh: could not build the workbench layout from $herdr_main" >&2
    exit 1
  fi
else
  echo "install.sh: start the Herdr app once, then run this again to make its workbench layout" >&2
fi
codex_requirements

# Only replace a skill and link that match an unedited setup release.
known_skill() (
  local old="$HOME/.agents/skills/$1" link="$HOME/.claude/skills/$1" file
  [[ -d "$old" && ! -L "$old" && -L "$link" && "$link" -ef "$old" &&
    "$(readlink "$link")" == "../../.agents/skills/$1" ]] || return 1
  [[ ! -L "$HOME/.agents" && ! -L "$HOME/.agents/skills" && ! -L "$HOME/.claude" && ! -L "$HOME/.claude/skills" ]] || return 1
  cd "$old" || return 1
  shopt -s dotglob nullglob
  local files=(* agents/* references/* scripts/*)
  [[ -f SKILL.md && -f agents/openai.yaml ]] || return 1
  for file in "${files[@]}"; do
    [[ ! -L "$file" ]] || return 1
  done
  if [[ ${#files[@]} == 3 ]]; then
    # 07bdfc8
    case "$1" in
      build-plan) shasum -a 256 -c - > /dev/null 2>&1 << 'HASHES' && return 0 ;;
5937d4a4b64f9bc804f40eca33e4f3f28566b95cea5a88784dc6fa788bbe0a76  SKILL.md
b48a6ba375b9511d2a7e8be341958b8b1d0dd13db35042f3a4634c7720b39092  agents/openai.yaml
HASHES
      finish) shasum -a 256 -c - > /dev/null 2>&1 << 'HASHES' && return 0 ;;
5c366ce8cc4701c73acd8e1aadc39ca2723c4f0feba005e87dba7547023e231a  SKILL.md
5d4733598e99332327384ec059e20ed35f9032239bb89529fb2e78992da30e4e  agents/openai.yaml
HASHES
      review-work) shasum -a 256 -c - > /dev/null 2>&1 << 'HASHES' && return 0 ;;
a4f19a93bd645ca795968e32d3565897c776ab4e0074313a588551b6522bc6a2  SKILL.md
d237a4cd509a9153296064b5a11ffa6035efcbff2ad1ec814b3c591b990d7367  agents/openai.yaml
HASHES
      worktree) shasum -a 256 -c - > /dev/null 2>&1 << 'HASHES' && return 0 ;;
dd8a52301571d5e71d0a47ae8e334cbcbfeaa7fc079d8d12958d87fd4ee05f4e  SKILL.md
82a7d62809f8f9b3db7eef3b4eed9411b581d3a0f8cb09651c37d410fe0892e5  agents/openai.yaml
HASHES
    esac
    # 6fd5e14
    case "$1" in
      build-plan) shasum -a 256 -c - > /dev/null 2>&1 << 'HASHES' ;;
1dcb32b054b49a268869061ed373534b7f0ba290daca7d8cc6a36a1773300a43  SKILL.md
b48a6ba375b9511d2a7e8be341958b8b1d0dd13db35042f3a4634c7720b39092  agents/openai.yaml
HASHES
      finish) shasum -a 256 -c - > /dev/null 2>&1 << 'HASHES' ;;
8b7fd5d0713cf31c51a511fe1f444a18f3c6609271a3563586804c9e0b292bf4  SKILL.md
5d4733598e99332327384ec059e20ed35f9032239bb89529fb2e78992da30e4e  agents/openai.yaml
HASHES
      review-work) shasum -a 256 -c - > /dev/null 2>&1 << 'HASHES' ;;
fb72aa1f57c57168d824b5773332b7f252dcde724f9192ceb825d475e7f905c0  SKILL.md
d237a4cd509a9153296064b5a11ffa6035efcbff2ad1ec814b3c591b990d7367  agents/openai.yaml
HASHES
      *) return 1 ;;
    esac
    return
  fi
  for file in references/*; do
    [[ -f "$file" ]] || return 1
  done
  if [[ "$1" == skills-claude && ${#files[@]} == 5 ]]; then
    # 07bdfc8, with the start flags that this installer adds.
    shasum -a 256 -c - > /dev/null 2>&1 << 'HASHES'
3ef803c6364ca82b1191a5bb3956afeb167d092fc6dbed9c193179ccea4baff8  SKILL.md
7cd2066346349e10a55e870b6492fa0076d9b8894431191dbb42b799bf528192  agents/openai.yaml
aad98c2a9d6cf2eceb194c7433162af120d4953d69631d2f0a187be3037ab9f4  references/frontmatter.md
HASHES
    return
  fi
  [[ -f scripts/herd.py ]] || return 1
  if [[ "$1" == workbench && ${#files[@]} == 11 ]]; then
    # Workbench 07bdfc8, 6fd5e14 and c78549a include five references.
    shasum -a 256 -c - > /dev/null 2>&1 << 'HASHES' && return 0
94456c29e797332aa21a6dcbc07dfe7b4aab329258a830c6f3d9fad6ddb7e0c1  SKILL.md
3ea119c1402a1e094ba209d689ddc075ba419ffc3d6f69ef082766c74d088909  agents/openai.yaml
26ffd429ce55122c6a848e4faa3d0b24c756b3bc3418584beb7d5452d74972ac  references/depth-1.md
5a32c87803ffccced72e8328cd12dcab3eebe4a0702e3568422e19bdc1253c14  references/handoff.md
f86ebae1d9b34e23ce263589083c35dabd1dace1175107b353c70667c31d0d4c  references/limits.md
114ce866c9c0e8258476114666b941028ec572bb34e43a5a82758b227494743d  references/recovery.md
30bfa2d11eafd3b89707f12c1b0ada5ead601b1351533b9f71260d19718bd619  references/start-options.md
06122448c1ae3f9d29cca6bb45b5f78be48a8a54b3c6ecfda1eb7eaf8f0a6e44  scripts/herd.py
HASHES
    shasum -a 256 -c - > /dev/null 2>&1 << 'HASHES' && return 0
4dfbea166f606a012c3ea32308e8f89afe605a5c5d2ea15ef38cc2f929bde2b2  SKILL.md
3ea119c1402a1e094ba209d689ddc075ba419ffc3d6f69ef082766c74d088909  agents/openai.yaml
26ffd429ce55122c6a848e4faa3d0b24c756b3bc3418584beb7d5452d74972ac  references/depth-1.md
5a32c87803ffccced72e8328cd12dcab3eebe4a0702e3568422e19bdc1253c14  references/handoff.md
f86ebae1d9b34e23ce263589083c35dabd1dace1175107b353c70667c31d0d4c  references/limits.md
114ce866c9c0e8258476114666b941028ec572bb34e43a5a82758b227494743d  references/recovery.md
30bfa2d11eafd3b89707f12c1b0ada5ead601b1351533b9f71260d19718bd619  references/start-options.md
06122448c1ae3f9d29cca6bb45b5f78be48a8a54b3c6ecfda1eb7eaf8f0a6e44  scripts/herd.py
HASHES
    shasum -a 256 -c - > /dev/null 2>&1 << 'HASHES'
22db4de8eb90bf1ba4fd804b9c935c0e07fc59e62c4c906a05e213d836652498  SKILL.md
3ea119c1402a1e094ba209d689ddc075ba419ffc3d6f69ef082766c74d088909  agents/openai.yaml
26ffd429ce55122c6a848e4faa3d0b24c756b3bc3418584beb7d5452d74972ac  references/depth-1.md
5a32c87803ffccced72e8328cd12dcab3eebe4a0702e3568422e19bdc1253c14  references/handoff.md
e98d3dc6b7069fa2fdeabbd7472059dc92a9ced83b895679cd3bfebe9b9dbd2c  references/limits.md
37511150f951ae55bce269d812098a0e34ed442845fce1065588875d465985bc  references/recovery.md
30bfa2d11eafd3b89707f12c1b0ada5ead601b1351533b9f71260d19718bd619  references/start-options.md
f6a939342bd88d5b4d05a0540084c53fd51c8cff3644817040bbcd397fad59f0  scripts/herd.py
HASHES
    return
  fi
  if [[ "$1" == workbench && ${#files[@]} == 12 ]]; then
    # Workbench c865ba2 and b951399 include six references.
    shasum -a 256 -c - > /dev/null 2>&1 << 'HASHES' && return 0
ee9e643b58be414885713f94083cc0fe3dd9f57d080661ca41a8f98cc10c703d  SKILL.md
3ea119c1402a1e094ba209d689ddc075ba419ffc3d6f69ef082766c74d088909  agents/openai.yaml
0aa183acdbab123687457fffbf402bb7b89908bd3674a5ca6745855e112e5bf0  references/depth-1.md
89a97973e3c5554cc34a67263165e24a933461c51987123150987c277b8ea59f  references/handoff.md
53a80627eb3639eac1073f751f60c0d995440151def169a6cc6a8088823ea622  references/limits.md
11f43a3d90d8e2ca1c664e38747d17f51ba1b65031a2817185360cc712602734  references/recovery.md
1d188752bdc2004f9f7416a7332c11446baa2469c98c4cf5d58af9e244aab326  references/send-mode.md
cc2e9880ece23116324e28079e39e84576ebff178b4a2b7f446b8a717a5f478f  references/start-options.md
392553d3da9414a9d67bf77730e0e38ca7fdab1350841ba5d482b0ee9306c4f6  scripts/herd.py
HASHES
    shasum -a 256 -c - > /dev/null 2>&1 << 'HASHES'
605b8c338ad896100bbacf213e212ea673b063cf88cd7d3e7838205233301ba4  SKILL.md
3ea119c1402a1e094ba209d689ddc075ba419ffc3d6f69ef082766c74d088909  agents/openai.yaml
ca7c009204c6ad01ec073342308c5928710f191f9c89843a47c19b7d8e6cc469  references/depth-1.md
89a97973e3c5554cc34a67263165e24a933461c51987123150987c277b8ea59f  references/handoff.md
8caf70be5d69c72010c7d3d3b71a77315bbeda663ba08085acc66413973e0937  references/limits.md
c20c2f1de67dcb5d952566afbe6e0018f6528f358613a6757fdb960cf471f3fb  references/recovery.md
1d188752bdc2004f9f7416a7332c11446baa2469c98c4cf5d58af9e244aab326  references/send-mode.md
432295c6b6d5c3f638cc6164f7d4edeee5b0c7d4b705219cbc6c0e79c87d90c0  references/start-options.md
9bc7a18d5d31b17cde80ef51eebee2ab835225ecc60d661dd5bea090f8776cd5  scripts/herd.py
HASHES
    return
  fi
  [[ ${#files[@]} == 5 ]] || return 1
  if [[ $1 == herd ]]; then
    # 2e98a1b
    shasum -a 256 -c - > /dev/null 2>&1 << 'HASHES'
81624953ffced8f9454037be5704e7801884bd526ddc2b892a4c6543be5e8126  SKILL.md
43a39af46e7c7e5f051a637b1b26e1e6bda9ca032df2aff6e05f6c552d06a5a8  agents/openai.yaml
b0e28ad4e715d7d2c66aa54d1b21c9c1833413dd339dab7317936db2ad383a65  scripts/herd.py
HASHES
    return
  fi
  # Workbench 63e23eb, 5ca347f and 59c9cf2.
  shasum -a 256 -c - > /dev/null 2>&1 << 'HASHES' && return 0
6e942909b2f8fe1bc69ab2e39f77bee1d59df201b74c40cbea547c22ffd2dce2  SKILL.md
3ea119c1402a1e094ba209d689ddc075ba419ffc3d6f69ef082766c74d088909  agents/openai.yaml
6e6e6cbaa65f5b0fda21adbe54d3b85cb13b6acabe0ee4d3c975d9866b4c97c3  scripts/herd.py
HASHES
  shasum -a 256 -c - > /dev/null 2>&1 << 'HASHES' && return 0
9a1f4afbce768e1071942f466306b3f40406518789ce1e15ea2ec0f9300f70c6  SKILL.md
3ea119c1402a1e094ba209d689ddc075ba419ffc3d6f69ef082766c74d088909  agents/openai.yaml
cbd7a8a6eb714aed29c3cb2902db0760fc6594fda77257bd58224dd42577c7fc  scripts/herd.py
HASHES
  shasum -a 256 -c - > /dev/null 2>&1 << 'HASHES'
50c0fc37ae6ef2abb5de089d80e5c5f21f3383965dfb4dc3adca625b24187669  SKILL.md
3ea119c1402a1e094ba209d689ddc075ba419ffc3d6f69ef082766c74d088909  agents/openai.yaml
df46fa4ba7c468da24935d6dfe1476a925596b8fedbfef555eafd87bfac83f02  scripts/herd.py
HASHES
)

# Keep the whole directory outside skill discovery, including its permissions.
retire_skill() (
  local old="$HOME/.agents/skills/$1" link="$HOME/.claude/skills/$1" backup="$HOME/.agents/$1.bak"
  known_skill "$1" || return 0
  if [[ -e "$backup" || -L "$backup" ]]; then
    echo "install.sh: $backup already exists. Left $old in place." >&2
    return
  fi
  echo "move $old to $backup and unlink $link"
  [[ -z "$dry" ]] || return 0
  mv "$old" "$backup"
  unlink "$link"
)

# A personal skill can already have the name write-skill. This setup's copy has
# the display name from its agents/openai.yaml.
personal_write_skill() {
  local skill="$HOME/.agents/skills/write-skill" label
  [[ -e "$skill" || -L "$skill" ]] || return 1
  label="$(grep display_name: "$repo/skills/my-skills/write-skill/agents/openai.yaml")"
  [[ -L "$skill" ]] || ! grep -Fqx -- "$label" "$skill/agents/openai.yaml" 2> /dev/null
}

# Codex and Grok read ~/.agents/skills. Claude gets one symlink per skill into
# it. The workflow skills can collide with an existing personal skill.
for dir in "$repo"/skills/vendored/*/ "$repo"/skills/my-skills/*/; do
  name="$(basename "$dir")"
  home="$HOME/.agents/skills"
  link="$HOME/.claude/skills/$name"
  if [[ "$name" =~ ^(workbench|build-plan|finish|review-work|worktree)$ &&
    (-e "$home/$name" || -L "$home/$name" || -e "$link" || -L "$link") ]]; then
    if [[ -d "$home/$name" && ! -L "$home/$name" ]] && points_to "$link" "$home/$name" &&
      diff -qr "$dir" "$home/$name/" > /dev/null; then
      [[ "$name" != workbench ]] || retire_skill herd
      continue
    elif ! known_skill "$name"; then
      echo "install.sh: existing $name skill or link left alone" >&2
      continue
    fi
  elif [[ "$name" == write-skill ]] && personal_write_skill; then
    echo "install.sh: existing $name skill or link left alone" >&2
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
  [[ "$name" != workbench ]] || retire_skill herd
  # write-skill replaces skills-claude.
  [[ "$name" != write-skill ]] || retire_skill skills-claude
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
  [[ "$name" != write-skill ]] || ! personal_write_skill || continue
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

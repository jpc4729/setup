#!/usr/bin/env bash
# The installer repairs shared links and backs up conflicts. Login only creates
# new links and must refuse a conflict even if it appears during setup.
points_to() {
  local dest
  [[ -L "$1" ]] || return 1
  dest="$(readlink "$1")" || return 1
  [[ "$dest" == /* ]] || dest="${1%/*}/$dest"
  [[ "$dest" == "$2" || ("${dest%/*}" -ef "${2%/*}" && "${dest##*/}" == "${2##*/}") ]]
}

link_agent_home() (
  local home="$1" mode="$2" dry_run="${3-}" primary name target dest link stamp backup n
  local shared
  case "${home##*/}" in
    .claude-?*)
      primary="$HOME/.claude"
      shared=(settings.json CLAUDE.md skills agents)
      ;;
    .codex-?*)
      primary="$HOME/.codex"
      shared=(AGENTS.md agents rules requirements.toml hooks.json mcp-oauth-locks)
      _codex_reserve_safe "$home"
      ;;
    *) return 2 ;;
  esac
  if [[ -L "$home" || "$home" -ef "$primary" ]]; then
    echo "${home##*/.}: expected a separate directory at $home" >&2
    return 1
  fi
  # Check before rsync can replace a primary link or mkdir can follow it.
  for name in "${shared[@]}"; do
    if [[ "$mode" == login && (-e "$home/$name" || -L "$home/$name") ]]; then
      echo "${home##*/.}: $home already has $name. Set it up by hand." >&2
      return 1
    fi
    target="$primary/$name"
    while [[ -L "$target" ]]; do
      dest="$(readlink "$target")"
      while [[ "$dest" == ?*/ ]]; do dest="${dest%/}"; done
      [[ "$dest" == /* ]] || dest="${target%/*}/$dest"
      if [[ ! -e "$target" || ("${dest%/*}" -ef "$home" && "${dest##*/}" == "$name") ]]; then
        echo "${home##*/.}: check the primary link at $primary/$name before sharing it" >&2
        return 1
      fi
      target="$dest"
    done
  done
  if [[ -z "$dry_run" ]]; then
    umask 077
    mkdir -p "$home"
    if [[ "$primary" == "$HOME/.codex" ]]; then
      mkdir -p "$primary/mcp-oauth-locks"
      chmod 700 "$home"
    fi
  fi
  for name in "${shared[@]}"; do
    target="$primary/$name"
    link="$home/$name"
    if [[ "$mode" == install ]]; then
      points_to "$link" "$target" && continue
      if [[ -n "$dry_run" ]]; then
        echo "link $link to $target"
        continue
      fi
      if [[ -e "$link" || -L "$link" ]]; then
        stamp="$(date -u +%Y%m%dT%H%M%SZ)"
        backup="$link.bak-$stamp"
        n=0
        while [[ -e "$backup" || -L "$backup" ]]; do
          n=$((n + 1))
          backup="$link.bak-$stamp.$n"
        done
        mv "$link" "$backup"
        echo "moved $link to $backup"
      fi
    fi
    ln -s "$target" "$home/"
  done
)

if [[ ${BASH_SOURCE[0]} == "$0" ]]; then
  set -euo pipefail
  # shellcheck source=bin/codex-reserve
  source "$HOME/.local/bin/codex-reserve"
  if [[ "${1-}" == --check ]]; then
    shift
    if [[ "${1-}" == "$HOME/.codex" ]]; then
      _codex_login_safe "$1"
      exit
    fi
    _codex_reserve_safe "$1"
    exit
  fi
  home="${1-}"
  if [[ "${home%/*}" != "$HOME" || ("${home##*/}" != .claude-?* && "${home##*/}" != .codex-?*) ]]; then
    echo "agent-home: expected \$HOME/.claude-<name> or \$HOME/.codex-<name>, not '$home'" >&2
    exit 2
  fi
  link_agent_home "$home" login
fi

#!/usr/bin/env bash
# Logs one account in, in the space that the Accounts dialog of the Herdr app
# opens for it: login.sh <tool> <id> <home>, as `workbench --list accounts` names them,
# with --connect first from the name step. A missing ~/.claude-<name> or
# ~/.codex-<name>, or with --connect an existing one that has none of the
# entries it links, is first made and linked by agent-home.sh, installed beside
# it. Another existing home is left as it is:
# with --connect it is refused, else a Codex home is only checked for a login of
# its own.
# It runs the tool's login in the account's home, then asks the tool whether
# the account is logged in. On success it prints the account, clears the
# account's probe stamp, so the next refresh probes it at once, and reopens
# Accounts with `herdr-app do repo-spaces.accounts`. On failure Enter tries
# again. With --status first, login.sh --status <tool> <id> <home> only asks
# the tool: it prints the account and exits 0 when the account is logged in, 1
# when the tool says plainly that it is not, and 2 for an unclear answer. It
# never reads auth.json, the Keychain or a token.
set -uo pipefail

mode=login
case ${1-} in
  --status | --connect)
    mode=${1#--}
    shift
    ;;
esac
tool=$1 id=$2 home=${3:-}
cache=${XDG_CACHE_HOME:-$HOME/.cache}
limits="$HOME/.local/bin/workbench-limits.py"

# Runs "$@" in the account's home. The default Claude home needs
# CLAUDE_CONFIG_DIR unset, not set to ~/.claude, as workbench starts it.
in_home() {
  case $tool in
    claude)
      if [[ $id == default ]]; then
        env -u CLAUDE_CONFIG_DIR "$@"
      else
        env CLAUDE_CONFIG_DIR="$home" "$@"
      fi
      ;;
    codex) env CODEX_HOME="$home" "$@" ;;
    *) "$@" ;;
  esac
}

login() {
  case $tool in
    claude) in_home claude auth login ;;
    codex) in_home codex login ;;
    agy) agy login ;;
    grok) grok login ;;
    *) return 1 ;;
  esac
}

# Claude reports login in JSON, regardless of its exit code. A time without
# an offset is local and a date alone is UTC, as in the dialog.
claude_status() {
  python3 -I -c '
import json, sys, time
from datetime import datetime, timezone

def passed(ends):
    try:
        t = datetime.fromisoformat(ends.replace("Z", "+00:00"))
    except (AttributeError, ValueError):
        return False
    if t.tzinfo is None and len(ends) == 10:
        t = t.replace(tzinfo=timezone.utc)
    return t.timestamp() <= time.time()

try:
    s = json.load(sys.stdin)
except (ValueError, RecursionError):
    sys.exit(2)
if not isinstance(s, dict) or not isinstance(s.get("loggedIn"), bool):
    sys.exit(2)
if not s["loggedIn"] or passed(s.get("loginExpiresAt")):
    sys.exit(1)
email = s.get("email")
print(email if isinstance(email, str) else "")
'
}

# Asks the tool whether the account is logged in. Prints the account, empty
# when the tool does not say, and returns 0 when it is logged in, 1 when the
# tool says plainly that it is not, as Codex's "Not logged in" or agy's exit
# 1, and another code for an unclear answer, such as an error.
status() {
  local out code
  case $tool in
    claude)
      out=$(in_home claude auth status --json)
      claude_status <<< "$out"
      ;;
    codex)
      out=$(in_home codex login status 2>&1)
      code=$?
      ((code == 0)) && return 0
      ((code == 1)) && grep -qix 'not logged in' <<< "$out" && return 1
      return 2
      ;;
    # workbench decides these, so the dialog and the workbench account list agree.
    agy | grok) python3 -I "$limits" login "$tool" ;;
    *) return 2 ;;
  esac
}

# Forget the previous login's identity, usage and throttle. Claude owns its
# usage cache and keys it to the account, so workbench keeps only the probe stamp.
clear_cache() {
  if [[ $tool == claude ]]; then
    local stamp="${id//\//%}" state="${XDG_STATE_HOME:-$HOME/.local/state}"
    # The pins profile shares this path with repo pins when the XDG roots coincide.
    if [[ "$cache/cs/$stamp" -ef "$state/cs/pins" || "$cache/workbench/$stamp" -ef "$state/workbench/pins" ]]; then
      return 0
    fi
    # Invalidate the source first so a concurrent migration can discard its copy.
    if [[ ! -L "$cache/cs" && ! -d "$cache/cs/.workbench-stamps/complete" ]]; then
      rm -f -- "$cache/cs/$stamp" || return 1
    fi
    [[ ! -L "$cache/workbench" ]] && rm -f -- "$cache/workbench/$stamp"
    return
  fi
  in_home python3 -I "$limits" clear "$tool"
}

# Prints the name under which the folder of $home holds it when it holds it
# only under another spelling, as .codex-Work for ~/.codex-work: macOS folder
# names ignore case, so the login would go to that home.
other_spelling() {
  local names
  names=$(ls -A "${home%/*}" 2> /dev/null) || return 1
  grep -qxF -- "${home##*/}" <<< "$names" && return 1
  grep -m1 -ixF -- "${home##*/}" <<< "$names"
}

# Makes a missing Claude or Codex home with agent-home.sh, which links its
# settings.json or AGENTS.md, and with --connect sets up an existing one that
# has none of those entries. A login never moves anything aside or relinks an
# existing home. It refuses an existing Codex home that shares ~/.codex's
# login, which the login would overwrite. The tool makes a missing ~/.claude or
# ~/.codex itself, and agy and Grok have one home each.
make_home() {
  local script other
  script="$(dirname "${BASH_SOURCE[0]}")/agent-home.sh"
  [[ $tool == claude || $tool == codex ]] || return 0
  if [[ $home == "$HOME/.$tool" ]]; then
    [[ $tool != codex ]] || bash "$script" --check "$home"
    return
  fi
  if [[ $mode == connect && $tool == codex && -e "$HOME/.claude-$id" ]]; then
    echo "$HOME/.claude-$id already takes workbench --$id. Pick another name." >&2
    return 1
  fi
  if other=$(other_spelling); then
    echo "${home%/*}/$other already exists, and folder names here ignore case. Pick another name." >&2
    return 1
  fi
  if [[ ! -e $home && ! -L $home ]]; then
    echo "Making $home…"
    bash "$script" "$home"
  elif [[ $mode == connect ]]; then
    bash "$script" "$home"
  elif [[ $tool == codex ]]; then
    bash "$script" --check "$home"
  fi
}

if [[ $mode == status ]]; then
  status
  code=$?
  exit $((code > 1 ? 2 : code))
fi

while :; do
  if ! make_home; then
    echo "Could not set up $home. Close this space."
    exit 1
  fi
  mode=login
  echo "Logging in to $id ($tool)…"
  if login && who=$(status); then
    clear_cache || echo "Could not clear the previous login's usage for $id." >&2
    if [[ -n $who ]]; then echo "Connected as $who."; else echo "Connected."; fi
    herdr-app "do" repo-spaces.accounts > /dev/null 2>&1 || echo "Open Accounts in Herdr to see its usage."
    exit 0
  fi
  echo "Login failed. Press Enter to try again, or close this space."
  read -r || exit 1
done

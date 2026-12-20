# True when workbench can run Codex in ~/.codex-$1, a separate folder with its own
# auth.json and config.toml, including among other named accounts. install.sh sets
# up reserve, which a standalone workbench starts with its codex-reserve command.
# Another home needs a login, a config.toml or the AGENTS.md that agent-home.sh links.
# The name stays within the characters that the feeds of workbench can hold.
_workbench_codex_home_ready() {
  emulate -L zsh
  [[ -n $1 && $1 != *[^A-Za-z0-9._-]* ]] || return 1
  local primary=$HOME/.codex home=$HOME/.codex-$1 name
  if [[ $1 == reserve ]]; then
    [[ -z ${WORKBENCH_STANDALONE-} || -n ${commands[codex-reserve]-} ]] || return 1
  else
    [[ -e $home/auth.json || -e $home/config.toml || -L $home/AGENTS.md ]] || return 1
  fi
  [[ ! -L $primary || -d $primary ]] || return 1
  [[ -d $home && ! -L $home && ! $home -ef $primary ]] || return 1
  zmodload -F zsh/stat b:zstat || return 1
  local -a links
  for name in auth.json config.toml; do
    [[ ! -L $home/$name && ! $home/$name -ef $primary/$name &&
      ( ! -L $primary/$name || -e $primary/$name ) ]] || return 1
    [[ -e $home/$name ]] || continue
    [[ -f $home/$name ]] && zstat -A links +nlink -- $home/$name 2>/dev/null &&
      (( links[1] == 1 )) || return 1
  done
}

# The names of the ready Codex homes, codex-<name> for each ~/.codex-<name>, in
# name order, into reply.
_workbench_codex_homes() {
  emulate -L zsh
  local h
  reply=()
  for h in $HOME/.codex-?*(N); do
    _workbench_codex_home_ready ${${h:t}#.codex-} && reply+=(${${h:t}#.})
  done
  return 0
}

# The account of the config home $1, in REPLY: empty for ~/.claude, the
# default; <name> for ~/.claude-<name>; else the absolute path of the home, as
# also for ~/.claude-default, because default names only ~/.claude.
_workbench_acct() {
  emulate -L zsh
  REPLY=${1:a}
  if [[ $REPLY == $HOME/.claude ]]; then REPLY=
  elif [[ ${REPLY:h} == $HOME && ${REPLY:t} == .claude-?* && ${REPLY:t} != .claude-default ]]; then REPLY=${${REPLY:t}#.claude-}
  fi
}

# True when the profile name $1 is an agent row, which starts that tool in place of
# Claude, when it is installed and no Claude home has that name.
_workbench_agent() {
  [[ $1 == (codex|codex-?*|agy) && ! -e $HOME/.claude-$1 ]] || return 1
  [[ $1 != codex-?* ]] || _workbench_codex_home_ready ${1#codex-} || return 1
  (( ${+commands[${1%%-*}]} ))
}

# workbench --list profiles: the rows of the limits block of workbench --here, from the saved
# limits, with no refresh, one line each with tab-separated fields: id, name,
# tool (claude, codex or agy), 5h used, week used and resets as the block shows
# them, - for none, then 1 on the row that workbench --here selects, with the profile
# $1 that a flag chose, else 0. The second pool of agy has an empty id, as
# nothing starts it alone, and the tool agy.
_workbench_list_profiles() {
  emulate -L zsh
  local tmp pick line shown tool picked REPLY
  local -a limits f
  tmp=$(mktemp -d "${TMPDIR:-/tmp}/workbench.XXXXXX") || return 1
  {
    _workbench_prepare $tmp "$1" || return 1
    _workbench_limits $tmp ${functions_source[_workbench_limits]:a:h}/workbench-limits.py
    _workbench_pick $tmp
    _workbench_chosen $tmp
    pick=$REPLY
    _workbench_limit_rows $tmp all
    for line in $limits; do
      _workbench_limit_cells "$line"
      picked=0
      [[ -n $f[1] && $f[1] == "$pick" ]] && picked=1
      print -r -- "$f[1]"$'\t'"$shown"$'\t'"${(L)tool:-agy}"$'\t'"${${f[2]:+$f[2]%}:--}"$'\t'"${${f[4]:+$f[4]%}:--}"$'\t'"$REPLY"$'\t'$picked
    done
  } always {
    command rm -rf -- "$tmp"
  }
}

# workbench --list accounts: each account of each installed tool, Claude Code, Codex,
# agy and Grok in that order, from the saved usage of any age, one line each
# with tab-separated fields: tool (claude, codex, agy or grok); id, as workbench names
# it: default, a name or a path for a Claude home, codex or codex-<name> for a
# Codex home, else the tool; pool, Gemini or Claude/GPT on the two lines of
# agy, else empty; home, the Claude or Codex home; state: ok, out when not
# logged in, unreadable when Claude cannot read its .claude.json, or empty
# before the first probe of a Codex, agy or Grok account; account, its email,
# else the display or organization name of a Claude account; plan; the percent
# used and reset time of the session, then of the week; the time the usage was
# saved and the time of the last probe, in seconds; and shares, another Claude
# home logged in to the same account, which shares its limits. A value that is
# not known is empty. After a reset, a window keeps its reset time, and its
# percent is 0 for Claude, else empty, as in workbench. With --refresh, first probes
# each due account as the picker does, with its stamps, and waits up to 20
# seconds for the probes.
_workbench_list_accounts() {
  emulate -L zsh
  local helper=${functions_source[_workbench_list_accounts]:a:h}/workbench-limits.py line
  local -a accounts a f
  _workbench_accounts $helper
  if [[ $1 == --refresh ]]; then
    _workbench_refresh_accounts $helper
    _workbench_accounts $helper
  fi
  for line in $accounts; do
    a=("${(@ps:\t:)line}")
    _workbench_fields "$a[2]"$'\t'"$a[8]"$'\t'"$a[9]"$'\t'"$a[10]"$'\t'"$a[11]" $a[1]
    a[8]=$f[2] a[10]=$f[4]
    print -r -- "${(pj:\t:)a}"
  done
}

# The lines of workbench --list accounts into accounts of the caller, before a passed
# reset clears its percent, with the usage helper $1. A Claude home lists when
# it is ~/.claude, has an account or cannot be read, or links its
# settings.json; ~/.codex when it has an auth.json or config.toml, which workbench
# never reads, or links its AGENTS.md; and each ~/.codex-<name> that
# _workbench_codex_homes names, as workbench starts it. A Codex home with no auth.json is not
# logged in.
_workbench_accounts() {
  emulate -L zsh
  zmodload zsh/datetime
  zmodload -F zsh/stat b:zstat
  local helper=$1 h j r name other state tool id prog REPLY
  local -a homes files names bodies targets f mtime reply
  local -A home row bad first shares
  accounts=()
  if (( ${+commands[claude]} )); then
    for h in $HOME/.claude(|-?*)(N-/); do
      # The home and profile name are literal TSV fields and login arguments.
      [[ $h != *[[:cntrl:]]* ]] || continue
      _workbench_acct $h
      name=${REPLY:-default}
      homes+=($name) home[$name]=$h
      files=($h/.claude.json)
      # Claude Code keeps the account of ~/.claude in ~/.claude.json.
      [[ -n $REPLY ]] || files=($HOME/.claude.json $files)
      for j in $files; do
        [[ -e $j ]] || continue
        if [[ -f $j && -r $j ]] && r=$(<$j) 2>/dev/null && [[ -n $r && $r != *$'\0'* ]]; then
          names+=($name) bodies+=("$r")
        else bad[$name]=1; fi
      done
    done
    _workbench_claude_jq
    prog=$REPLY'
      def str: if type == "string" then gsub("[[:cntrl:]]"; " ") else "" end;
      split("\u0000") | to_entries[] | (.key + 1) as $n | .value | (fromjson? // null)
      | if type != "object" then [$n, "unreadable"]
        else (.oauthAccount | if type == "object" then . else {} end) as $a
        | ($a.accountUuid | str) as $id
        | if $id == "" then [$n, "out"]
          else [$n, "ok", $id,
            ([$a.emailAddress, $a.displayName, $a.organizationName] | map(str | select(. != "")) | first // ""),
            ($a.planDisplayName | str), usage($id)]
          end
        end | flatten | @tsv'
    # Each file is parsed on its own, and the first with an account wins.
    if (( $#bodies && ${+commands[jq]} )); then
      for r in ${(f)"$(builtin print -rN -- "$bodies[@]" | jq -Rrs $prog 2>/dev/null)"}; do
        f=("${(@ps:\t:)r}")
        name=$names[f[1]]
        [[ -n $name && -z $row[$name] ]] || continue
        case $f[2] in
          ok)
            row[$name]=${(pj:\t:)f[3,-1]}
            # Show the first other home that uses the same account.
            other=$first[$f[3]]
            if [[ -z $other ]]; then first[$f[3]]=$name
            else
              shares[$name]=$other
              [[ -n $shares[$other] ]] || shares[$other]=$name
            fi
            ;;
          unreadable) bad[$name]=1 ;;
        esac
      done
    fi
    for name in $homes; do
      h=$home[$name]
      # The ID, account, plan and the five usage fields.
      f=('' '' '' '' '' '' '' '')
      if [[ -n $row[$name] ]]; then state=ok f=("${(@ps:\t:)row[$name]}")
      elif [[ -n $bad[$name] ]]; then state=unreadable
      elif (( ${+commands[jq]} )); then state=out
      else state=; fi
      [[ $name == default || $state == (ok|unreadable) || -L $h/settings.json ]] || continue
      mtime=()
      _workbench_stamp $name
      zstat -A mtime +mtime -- $REPLY 2>/dev/null && (( mtime[1] > EPOCHSECONDS )) && mtime=()
      # The account ID stays inside workbench.
      accounts+=("claude"$'\t'"$name"$'\t\t'"$h"$'\t'"$state"$'\t'"${(pj:\t:)${(@)f[2,8]}}"$'\t'"$mtime[1]"$'\t'"$shares[$name]")
    done
  fi
  if (( ${+commands[codex]} )); then
    h=$HOME/.codex
    [[ -d $h && ( -e $h/auth.json || -e $h/config.toml || -L $h/AGENTS.md ) ]] && targets+=($h)
    _workbench_codex_homes
    targets+=($HOME/.$^reply)
  fi
  (( ${+commands[agy]} )) && targets+=(agy)
  (( ${+commands[grok]} )) && targets+=(grok)
  (( $#targets && ${+commands[python3]} )) && [[ -f $helper ]] || return 0
  _workbench_python
  for r in ${(f)"$(command "$REPLY" -IS $helper accounts $targets 2>/dev/null)"}; do
    f=("${(@ps:\t:)r}")
    tool=$f[1] id=$f[1] h=
    if [[ $f[1] == /* ]]; then
      tool=codex h=$f[1] id=${${h:t}#.}
      [[ -e $h/auth.json ]] || f[3]=out
    fi
    accounts+=("$tool"$'\t'"$id"$'\t'"$f[2]"$'\t'"$h"$'\t'"${(pj:\t:)${(@)f[3,11]}}"$'\t')
  done
}

# Writes the preselected profile to the file pick of the folder $1: the lowest
# used percent. A profile with no value comes after those with one, and the limits
# file has the names in order, so the first of equal profiles is the first by
# name. Empty with no profile. Never an agent row: only tab selects it. The file
# is replaced at once, as a preview may read it while the refresh writes it.
_workbench_pick() {
  emulate -L zsh
  local line best REPLY
  local -a rows=(${(f)"$(<$1/limits)"})
  local -i low=-1
  while (( $#rows )) && _workbench_agent "${rows[-1]%%$'\t'*}"; do rows[-1]=(); done
  best=${rows[1]%%$'\t'*}
  for line in $rows; do
    _workbench_used "$line"
    [[ -n $REPLY ]] && (( low < 0 || REPLY < low )) || continue
    low=$REPLY best=${line%%$'\t'*}
  done
  print -r -- "$best" > $1/pick.$$ && command mv -f -- $1/pick.$$ $1/pick
}

# The selected profile of the folder $1, in REPLY: its file fixed, from a flag or
# tab, else its file pick. Only tab writes the one and only _workbench_pick the other, so
# a late _workbench_refresh cannot undo a tab.
_workbench_chosen() {
  if [[ -e $1/fixed ]]; then
    REPLY=$(<$1/fixed)
    [[ $2 == r ]] && _workbench_agent "$REPLY" && REPLY=${3:-default}
  elif [[ $2 == r ]]; then
    REPLY=${3:-default}
  else REPLY=$(<$1/pick); fi
  return 0
}

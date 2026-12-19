# Shell data providers and per-picker fzf callbacks for the Rust workbench binary.
# Source this file for individual probes or execute it with a command below.

source "${${(%):-%N}:a:h}/cs-discovery.zsh" || return 1

# True when workbench can run Codex in ~/.codex-$1, a separate folder with its own
# auth.json and config.toml, including among other named accounts. install.sh sets
# up reserve, which a standalone workbench starts with its codex-reserve command.
# Another home needs a login, a config.toml or the AGENTS.md that agent-home.sh links.
# The name stays within the characters that the feeds of workbench can hold.
_cs_codex_home_ready() {
  emulate -L zsh
  [[ -n $1 && $1 != *[^A-Za-z0-9._-]* ]] || return 1
  local primary=$HOME/.codex home=$HOME/.codex-$1 name
  if [[ $1 == reserve ]]; then
    [[ -z ${CS_STANDALONE-} || -n ${commands[codex-reserve]-} ]] || return 1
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
_cs_codex_homes() {
  emulate -L zsh
  local h
  reply=()
  for h in $HOME/.codex-?*(N); do
    _cs_codex_home_ready ${${h:t}#.codex-} && reply+=(${${h:t}#.})
  done
  return 0
}

# Build the feed and callbacks consumed by the Rust picker. The same shell
# probes also serve the Herdr popup, where there is no terminal or fzf.
_cs_feed() {
  emulate -L zsh
  local tmp=$1 layout=$2 chosen=$3 info=$4 async=$5 query=$6 src=$HOME/.local/src REPLY
  local -a dirs limits records
  local callback=_cs_key
  if [[ $layout != here ]]; then
    # The discover callback will collect all checkouts once fzf is ready.
    if [[ $async == 1 ]]; then dirs=("$src"/*/*/*(N/Y1))
    else dirs=("$src"/*/*/*(N/)); fi
    (( $#dirs )) || { print -u2 "workbench: no checkout in $src"; return 1; }
  else
    callback=_cs_here_key
  fi
  : > $tmp/open
  print -r -- "$layout" > $tmp/layout
  _cs_renderer $tmp || return 1
  _cs_prepare $tmp "$chosen" $callback || return 1
  _cs_limits $tmp &
  local limits_job=$!
  # Parse the callback snapshot once, while the cached limits load.
  zcompile $tmp/ctl
  if [[ $layout == here ]]; then
    : > $tmp/nopane
    records=(${(0)"$(_cs_rows "$PWD" here "" "${(M)chosen:#/*}" "$PWD" < /dev/null)"})
    print -rN -- $records > $tmp/rows
    wait $limits_job || return 1
    limits=(${(f)"$(<$tmp/limits)"})
    if (( ! $#limits && ! $#records )); then print -u2 'workbench: no profile to start'; return 1; fi
    _cs_pick $tmp
    _cs_here_rows $tmp || { print -u2 "workbench: cs-view failed to render the list"; return 1; }
    print -r -- $#records > $tmp/records
    _cs_hint here $tmp $#records
  else
    [[ $layout == tree && -n $query ]] && : > $tmp/all
    if [[ $async == 1 ]]; then
      print -r -- "$info" > $tmp/info
      print -r -- "${(M)chosen:#/*}" > $tmp/home
      print -r -- 'Loading folders and sessions…' > $tmp/title
      : > $tmp/loading
    else
      _cs_rows "$src" "$layout" "$info" "${(M)chosen:#/*}" "${dirs[@]}" > $tmp/rows
    fi
    wait $limits_job || return 1
    if [[ $async != 1 ]]; then
      _cs_view $tmp > $tmp/first || { print -u2 "workbench: cs-view failed to render the list"; return 1; }
    fi
    _cs_pick $tmp
    print -r -- "$(<$tmp/title)" > $tmp/shown
    _cs_prompt $tmp
    print -r -- "$REPLY" > $tmp/prompt
    if [[ $async == 1 ]]; then REPLY=hidden
    else _cs_pane $tmp ${#${(0)"$(<$tmp/first)"}}; fi
    print -r -- "$REPLY" > $tmp/pane
    _cs_hint "$layout" $tmp
  fi
  print -r -- "$REPLY" > $tmp/footer
  _cs_watch $tmp || return 0
}

# The picker of workbench --here, from the limits and rows of its folder $1, as fzf
# reads it, with the fields of workbench: kind, target, text, folder and account. The
# file items holds the column titles, each profile, of kind n, then the titles
# of the sessions and each session. A title has the kind -, which Enter skips.
# The file at holds the position of the selected profile. The second pool of agy
# has no id, as nothing starts it alone, so it is a second line of the agy row.
# fzf owns the cursor. The prompt shows the explicit resume destination.
_cs_here_rows() {
  emulate -L zsh
  local pick id title REPLY
  local -a limits block items sessions
  local -i i at=1 C H L side
  _cs_chosen $1
  pick=$REPLY
  _cs_limit_rows $1 all
  # The profiles line up with the session rows, which _cs_view sizes the same way.
  _cs_size $1
  block=("${(@f)$(FZF_PREVIEW_COLUMNS=$L _cs_limits_block $1 here)}")
  (( $#limits )) && items=($'-\t\t'$block[1])
  for (( i = 1; i <= $#limits; i++ )); do
    id=${limits[i]%%$'\t'*}
    if [[ -z $id ]]; then items[-1]+=$'\n'$block[i+1]; continue; fi
    items+=("n"$'\t'"$id"$'\t'"$block[i+1]")
    [[ $id == "$pick" ]] && at=$(( $#items - 1 ))
  done
  sessions=(${(0)"$(_cs_view $1)"}) || return 1
  if (( $#sessions )); then
    # Sessions takes the place of Spaces, and lines up with Profile. An empty
    # line sets it off from the profiles.
    title=$(<$1/title)
    (( $#items )) && title=$'\n'$title
    items+=($'-\t\t'${title/Spaces    /  Sessions} $sessions)
  fi
  print -rN -- $items > $1/items.$$ && command mv -f -- $1/items.$$ $1/items
  print -r -- $at > $1/at
}

# The event $2 of workbench --here in its folder $1. enter accepts a row of the kind $3
# other than a title. Tab moves the cursor on a profile and keeps it on a
# session. Never reload on Tab: a fast Enter can accept the previous row.
# As in workbench, the selection then moves to the new preselection, but only while
# the cursor stays on the old one with no query: a key that moved it made a
# choice. A reload keeps the cursor where it is.
_cs_here_key() {
  emulate -L zsh
  local dir=$1 old REPLY acts="reload-sync(cat ${(q)1}/items)"
  case $2 in
    loaded) print -r -- "pos($(<$dir/at))+unbind(load)" ;;
    enter) [[ -n $3 && $3 != - ]] && print accept ;;
    profile)
      [[ $4 == [nr] ]] || return 0
      _cs_cycle "$dir" "$3" "$4" "$5" "$6" || return 0
      if [[ $4 == n ]]; then
        [[ -n $FZF_QUERY ]] || print -r -- "$REPLY" > $dir/at
        print -r -- "pos($REPLY)"
        return
      fi
      shift 1 ;&
    focus)
      acts=show-header
      [[ -n $FZF_QUERY && $3 == [rxa] ]] && acts=hide-header
      REPLY='❯ '
      [[ $3 == r ]] && _cs_prompt "$dir" "$3" "$4"
      print -r -- "$acts+change-prompt:$REPLY" ;;
    resize)
      _cs_here_rows $dir || { print abort; return; }
      _cs_hint here $dir $3
      print -r -- "$acts+change-footer:$REPLY" ;;
    refreshed)
      old=$(<$dir/at)
      _cs_pick $dir
      _cs_here_rows $dir || { print abort; return; }
      [[ -z $FZF_QUERY && $FZF_POS == "$old" ]] && acts+="+pos($(<$dir/at))"
      print -r -- "$acts" ;;
  esac
  return 0
}

# workbench --list profiles: the rows of the limits block of workbench --here, from the saved
# limits, with no refresh, one line each with tab-separated fields: id, name,
# tool (claude, codex or agy), 5h used, week used and resets as the block shows
# them, - for none, then 1 on the row that workbench --here selects, with the profile
# $1 that a flag chose, else 0. The second pool of agy has an empty id, as
# nothing starts it alone, and the tool agy.
_cs_list_profiles() {
  emulate -L zsh
  local tmp pick line shown tool picked REPLY
  local -a limits f
  tmp=$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-cs.XXXXXX") || return 1
  {
    _cs_prepare $tmp "$1" || return 1
    _cs_limits $tmp ${functions_source[_cs_limits]:a:h}/cs-limits.py
    _cs_pick $tmp
    _cs_chosen $tmp
    pick=$REPLY
    _cs_limit_rows $tmp all
    for line in $limits; do
      _cs_limit_cells "$line"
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
_cs_list_accounts() {
  emulate -L zsh
  local helper=${functions_source[_cs_list_accounts]:a:h}/cs-limits.py line
  local -a accounts a f
  _cs_accounts $helper
  if [[ $1 == --refresh ]]; then
    _cs_refresh_accounts $helper
    _cs_accounts $helper
  fi
  for line in $accounts; do
    a=("${(@ps:\t:)line}")
    _cs_fields "$a[2]"$'\t'"$a[8]"$'\t'"$a[9]"$'\t'"$a[10]"$'\t'"$a[11]" $a[1]
    a[8]=$f[2] a[10]=$f[4]
    print -r -- "${(pj:\t:)a}"
  done
}

# The lines of workbench --list accounts into accounts of the caller, before a passed
# reset clears its percent, with the usage helper $1. A Claude home lists when
# it is ~/.claude, has an account or cannot be read, or links its
# settings.json; ~/.codex when it has an auth.json or config.toml, which workbench
# never reads, or links its AGENTS.md; and each ~/.codex-<name> that
# _cs_codex_homes names, as workbench starts it. A Codex home with no auth.json is not
# logged in.
_cs_accounts() {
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
      _cs_acct $h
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
    _cs_claude_jq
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
      _cs_stamp $name
      zstat -A mtime +mtime -- $REPLY 2>/dev/null && (( mtime[1] > EPOCHSECONDS )) && mtime=()
      # The account ID stays inside workbench.
      accounts+=("claude"$'\t'"$name"$'\t\t'"$h"$'\t'"$state"$'\t'"${(pj:\t:)${(@)f[2,8]}}"$'\t'"$mtime[1]"$'\t'"$shares[$name]")
    done
  fi
  if (( ${+commands[codex]} )); then
    h=$HOME/.codex
    [[ -d $h && ( -e $h/auth.json || -e $h/config.toml || -L $h/AGENTS.md ) ]] && targets+=($h)
    _cs_codex_homes
    targets+=($HOME/.$^reply)
  fi
  (( ${+commands[agy]} )) && targets+=(agy)
  (( ${+commands[grok]} )) && targets+=(grok)
  (( $#targets && ${+commands[python3]} )) && [[ -f $helper ]] || return 0
  _cs_python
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

# Probes each due account in accounts of the caller with the usage helper $1,
# as _cs_refresh does: a Claude home that is logged in, a Codex home with an
# auth.json, agy and Grok.
_cs_refresh_accounts() {
  emulate -L zsh
  zmodload zsh/datetime zsh/zselect 2>/dev/null || return 0
  zmodload -F zsh/stat b:zstat 2>/dev/null || return 0
  local cache=${XDG_CACHE_HOME:-$HOME/.cache}/cs line
  local -a f pids
  local -i stop
  trap 'stop=1' TERM HUP INT
  mkdir -p -- $cache && builtin cd -q -- $cache || return 0
  for line in $accounts; do
    (( stop )) && break
    f=("${(@ps:\t:)line}")
    # The second agy pool comes from the same probe.
    [[ $f[3] == Claude/GPT ]] && continue
    case $f[1] in
      claude) [[ $f[5] == ok ]] && _cs_probe claude "$f[2]" "$f[12]" ;;
      codex) [[ -e $f[4]/auth.json ]] && _cs_probe codex "$f[4]" "$f[12]" $1 ;;
      *) _cs_probe $f[1] "" "$f[12]" $1 ;;
    esac
  done
  _cs_await
}

# workbench --list repos: each repo of ~/.local/src in the order of the tree of workbench,
# the pinned ones first in the order of _cs_pins, one line each with
# tab-separated fields: <owner>/<repo>, its name, the folder to open, which is
# its primary clone or else its first checkout, and 1 when it is pinned, else
# 0. ~/.dotfiles is the primary clone of the repo of its origin, whose
# worktrees go in ~/.local/src. It comes last unless pinned, or in the place of
# that repo once ~/.local/src has a worktree of it.
_cs_list_repos() {
  emulate -L zsh
  local src=$HOME/.local/src dots=$HOME/.dotfiles k r d REPLY
  local -a dirs f keys reply
  local -A paths pinned
  _cs_pins || { print -u2 "workbench: cannot read $REPLY"; return 1; }
  if [[ $1 == pins ]]; then
    # Spaces needs no session ranking. Visit only pinned repos and prefer
    # the primary clone as _cs_tree does, then the first folder by name.
    (( $#reply )) || return 0
    for k in $reply; do
      _cs_pin_key "$k" && [[ $k != .* && $k != */.* ]] || continue
      for d in "$src/$k"/*(N/n); do
        [[ $d != *[[:cntrl:]]* ]] || continue
        [[ -z $paths[$k] || -d $d/.git ]] && paths[$k]=$d
      done
    done
  else
    dirs=("$src"/*/*/*(N/))
  fi
  # The first checkout of each repo in the tree is its primary clone, if any.
  if (( $#dirs )); then
    for r in ${(0)"$(_cs_rows "$src" repos "" "" "${dirs[@]}" < /dev/null)"}; do
      f=("${(@ps:\t:)r}")
      [[ $f[1] == c ]] || continue
      k=${${f[2]#$src/}:h}
      [[ -z $paths[$k] ]] || continue
      paths[$k]=$f[2]
      keys+=($k)
    done
  fi
  if [[ -d $dots/.git ]] && r=$(git -C $dots remote get-url origin 2>/dev/null); then
    k=${(j:/:)${(s:/:)${${r%.git}//:/\/}}[-2,-1]}
    if [[ $k == ?*/?* ]]; then
      (( ${keys[(Ie)$k]} )) || keys+=($k)
      paths[$k]=$dots
    fi
  fi
  for k in $reply; do
    [[ -n $paths[$k] ]] || continue
    pinned[$k]=1
    print -r -- "$k"$'\t'"${k:t}"$'\t'"$paths[$k]"$'\t'1
  done
  [[ $1 == pins ]] && return 0
  for k in $keys; do
    [[ -z $pinned[$k] ]] && print -r -- "$k"$'\t'"${k:t}"$'\t'"$paths[$k]"$'\t'0
  done
  return 0
}

# Fills the new folder $1 of a picker for _cs_limits and _cs_refresh: the file
# fixed with the profile $2 that a flag chose, if any, the helpers that read
# the limits, and ctl, which runs the function $3 with the folder and its own
# args. Without a callback, profile lookup only needs the flags.
# The file flag keeps that home listed, also when it is not logged in,
# after tab has replaced the file fixed. fzf runs each key in a new process,
# which has no function of this shell, so ctl loads the functions of this workbench,
# as an update can change cs-data.zsh and the files that it writes while it is open.
_cs_prepare() {
  if [[ -n $2 ]]; then
    print -r -- "$2" > $1/fixed
    print -r -- "$2" > $1/flag
  fi
  [[ -n $3 ]] || return 0
  local -a helpers=(${functions_source[_cs_limits]:a:h}/cs-*.py(N.))
  typeset -fm '_cs_*' > $1/ctl
  print -r -- 'if [[ $1 == cleanup ]]; then _cs_stop "${0:h}"; else '"$3"' "${0:h}" "$@"; fi' >> $1/ctl
  if (( $#helpers )); then command cp -- $helpers $1/; fi
}

# Starts _cs_refresh for the picker in the folder $1, when its fzf can listen
# there, and keeps the pid of the job in the file job. fzf takes a socket only
# with a .sock name, and fails to start on a path past the 103 bytes that
# macOS allows.
_cs_watch() {
  setopt localoptions nomultibyte
  (( $#1 + 9 < 104 )) || return 1
  { _cs_refresh $1; [[ ! -d $1 || -e $1/ended ]] || : > $1/ended; } < /dev/null > /dev/null 2>&1 &!
  print -r -- $! > $1/job
}

# Stops the refresh of the picker in the folder $1 before Rust removes the folder. A
# picker can stay open for days, and the pid of an ended job can be another
# process.
_cs_stop() {
  [[ -f $1/job && ! -e $1/ended ]] || return 0
  local pid=$(<$1/job)
  [[ $pid == <1-> ]] && kill "$pid" 2>/dev/null || return 0
  # Wait for the writer to release its directory before Rust removes it.
  zmodload zsh/zselect || return 0
  repeat 100; do
    [[ ! -e $1/ended ]] && kill -0 "$pid" 2>/dev/null || break
    zselect -t 2
  done
  return 0
}

# The account of the config home $1, in REPLY: empty for ~/.claude, the
# default; <name> for ~/.claude-<name>; else the absolute path of the home, as
# also for ~/.claude-default, because default names only ~/.claude.
_cs_acct() {
  emulate -L zsh
  REPLY=${1:a}
  if [[ $REPLY == $HOME/.claude ]]; then REPLY=
  elif [[ ${REPLY:h} == $HOME && ${REPLY:t} == .claude-?* && ${REPLY:t} != .claude-default ]]; then REPLY=${${REPLY:t}#.claude-}
  fi
}

# True when the profile name $1 is an agent row, which starts that tool in place of
# Claude, when it is installed and no Claude home has that name.
_cs_agent() {
  [[ $1 == (codex|codex-?*|agy) && ! -e $HOME/.claude-$1 ]] || return 1
  [[ $1 != codex-?* ]] || _cs_codex_home_ready ${1#codex-} || return 1
  (( ${+commands[${1%%-*}]} ))
}

# Copies the session of the transcript $1 into the config home of the profile
# $2, so that claude --resume finds it there: the transcript to the same place
# under projects, and the folder of its subagents and tool results beside it.
# A transcript only grows. A copy there that is the start of $1 is replaced; one
# that starts with $1 is newer and stays. A copy that differs from $1 has turns
# of its own, so it stays and the resume stops.
_cs_copy() {
  emulate -L zsh
  zmodload -F zsh/stat b:zstat
  local from=$1 to big small
  local -a a b
  local -i n
  case $2 in
    default) to=$HOME/.claude ;;
    /*) to=$2 ;;
    *) to=$HOME/.claude-$2 ;;
  esac
  to+=/projects/${from#${from%/projects/*}/projects/}
  if [[ -e $to ]]; then
    zstat -A a +size -- $from || return 1
    zstat -A b +size -- $to || return 1
    if (( b[1] >= a[1] )); then n=$a[1] big=$to small=$from; else n=$b[1] big=$from small=$to; fi
    # head takes no count of 0, and an empty file is the start of any file.
    (( n == 0 )) || head -c $n -- $big | cmp -s - $small ||
      { print -u2 "workbench: $to differs from $from: resume it with the profile that owns it"; return 1; }
    (( b[1] >= a[1] )) && return 0
  fi
  # The folder goes first, so that a failed copy leaves no transcript that a
  # later run would take as complete.
  # command skips the asking aliases of toolbox.zsh.
  if [[ -d ${from:r} ]]; then command mkdir -p -- ${to:r} && command cp -Rp -- ${from:r}/. ${to:r}/ || return 1; fi
  command mkdir -p -- ${to:h} && command cp -p -- $from $to
}

# The helpers need only the standard library. With a plain pyenv global
# version use its binary directly, without running the shim for every probe.
_cs_python() {
  local root=${PYENV_ROOT:-$HOME/.pyenv} version
  REPLY=$commands[python3]
  [[ $REPLY == "$root/shims/python3" && -z $PYENV_VERSION && -f $root/version ]] || return 0
  version=$(<$root/version)
  if [[ $version == 3.<9->.<-> && -x $root/versions/$version/bin/python3 ]]; then
    REPLY=$root/versions/$version/bin/python3
  fi
}

# The same foregrounds as cs-view, for the limits and preview.
_cs_palette() {
  text=$'\e[38;2;204;204;204m' dim=$'\e[38;2;145;153;166m' bold=$'\e[1;38;2;229;229;229m' accent=$'\e[38;2;189;147;249m'
  th=$'\e[1;38;2;145;153;166m' amber=$'\e[38;2;220;220;170m' green=$'\e[38;2;137;209;133m' rose=$'\e[38;2;244;135;113m'
  reset=$'\e[0m'
}

# Keep source marks stable. Map them to the same logo glyphs as the Rust rows.
_cs_dots() {
  local -a marks=(✻ ⬡ ✦)
  dot=(Claude "$marks[1] " Codex "$marks[2] " Agy "$marks[3] ")
  brand=($marks[1] $'\e[38;2;217;119;87m' $marks[2] $'\e[38;2;122;157;255m' $marks[3] $'\e[38;2;49;134;255m')
  (( ${+logo} )) || return 0
  if [[ ${CS_LOGOS-} == kitty && ${CS_LOGO_RGB-} == <0-255>\;<0-255> ]]; then
    # The foreground encodes the image ID. Both cells refer to the same image.
    local icon=$'\U0010EEEE\u0305\u0305\U0010EEEE\u0305\u030D' i
    for i in 1 2 3; do
      logo[$marks[i]]=$icon
      brand[$marks[i]]=$'\e[38;2;'${CS_LOGO_RGB}";${i}m"
    done
  elif [[ ${CS_LOGOS-} == font ]]; then logo=(✻ $'\U000FC001' ⬡ $'\U000FC002' ✦ $'\U000FC003')
  else logo=(✻ ✻ ⬡ ⬡ ✦ ✦); fi
}

# $1 cut with … or padded to $2 columns, in REPLY.
_cs_cell() {
  emulate -L zsh
  local s
  if (( ${(m)#1} > $2 )); then
    s=${(mr:$2-1:: :)1}
    # zsh keeps a wide character that crosses the cut, one column too many.
    (( ${(m)#s} < $2 )) || s=$s[1,-2]
    REPLY=${(mr:$2:: :)${:-$s…}}
  else REPLY=${(mr:$2:: :)1}; fi
}

# The jq definitions that read a .claude.json in REPLY. usage($id) gives the
# percent and reset of the session, then of the week, then the time the value
# was saved, in seconds. What is missing or has another shape is empty, and so
# is a value saved for an account other than $id: the key is internal to
# Claude Code, so no shape of it may stop workbench.
_cs_claude_jq() {
  REPLY='
    def win: if type == "object" and (.utilization | type) == "number"
      then [(.utilization | [., 0] | max | [., 100] | min | floor),
        (try (.resets_at | sub("\\.[0-9]+"; "") | sub("\\+00:00$"; "Z") | fromdateiso8601) catch "")]
      else ["", ""] end;
    def usage($id): (.cachedUsageUtilization | try .accountUuid catch null) as $saved
      | (if $saved == null or $saved == $id then .cachedUsageUtilization else null end) as $c
      | [($c | try .utilization.five_hour catch null | win),
         ($c | try .utilization.seven_day catch null | win),
         ($c | try (.fetchedAtMs | if type == "number" and . >= 0 and . <= now * 1000 then . / 1000 | floor else "" end) catch "")];'
}

# Saves the limits of each logged-in home to the file limits of the folder $1,
# one line for each, by name: name, percent and reset time of the session, then
# of the week, then the time the value was saved, in seconds. The home named in
# the file flag of $1 joins them, with empty values if it is not logged in.
# _cs_claude_jq reads the values. The Codex and agy rows come last. The agy row
# holds five more fields for its Claude/GPT pool, keeping just one tab stop.
# Replace the file atomically.
_cs_limits() {
  emulate -L zsh
  local reader=${2:-$1/cs-limits.py}
  local h j r REPLY flag empty=$'\t\t\t\t'
  local -a files rows agents names bodies cache reply
  local -A cached seen
  local -i fd=0
  local prog
  _cs_claude_jq
  prog=$REPLY'
    split("\u0000") | to_entries[] | (.key + 1) as $n | .value | fromjson? | objects
    | (try .oauthAccount.accountUuid catch null) as $id
    | select($id | type == "string" and . != "")
    | [$n, usage($id)] | flatten | @tsv'
  [[ -e $1/flag ]] && flag=$(<$1/flag)
  # An agent flag selects its row without moving it ahead of Claude profiles.
  _cs_agent "$flag" && flag=
  _cs_codex_homes
  for h in codex $reply agy; do _cs_agent $h && agents+=($h); done
  cache=(${XDG_CACHE_HOME:-$HOME/.cache}/cs-limits/*.json(N.[1]))
  if (( $#agents && $#cache && ${+commands[python3]} )) && [[ -f $reader ]]; then
    _cs_python
    exec {fd}< <(command "$REPLY" -IS $reader read ${(M)agents:#codex-*} 2>/dev/null)
  fi
  if (( ${+commands[jq]} )); then
    for h in $HOME/.claude(|-?*)(N-/) ${(M)flag:#/*}; do
      _cs_acct $h
      files=($h/.claude.json)
      # Claude Code keeps the account of ~/.claude in ~/.claude.json.
      [[ -n $REPLY ]] || files=($HOME/.claude.json $files)
      for j in $files; do
        [[ -f $j && -r $j ]] || continue
        r=$(<$j) 2>/dev/null || continue
        [[ -n $r && $r != *$'\0'* ]] || continue
        names+=("${REPLY:-default}")
        bodies+=("$r")
      done
    done
    # Parse each file independently in one jq. An unreadable or malformed
    # profile must not hide later profiles or the default home's fallback.
    if (( $#bodies )); then
      for r in ${(f)"$(builtin print -rN -- "$bodies[@]" | jq -Rrs $prog 2>/dev/null)"}; do
        h=$names[${r%%$'\t'*}]
        [[ -n $seen[$h] ]] && continue
        seen[$h]=1
        rows+=("$h"$'\t'${r#*$'\t'})
        [[ $h == "$flag" ]] && flag=
      done
    fi
  fi
  # A home from a flag shows even when it is not logged in.
  [[ -n $flag ]] && rows+=("$flag"$'\t\t\t\t\t')
  if (( fd )); then
    for r in ${(f)"$(</dev/fd/$fd)"}; do
      h=${r%%$'\t'*}
      r=${r//$'\t'-/$'\t'}
      cached[$h]=${r#*$'\t'}
    done
    exec {fd}<&-
  fi
  rows=(${(ou)rows})
  for h in $agents; do
    r=$h$'\t'${cached[$h]:-$empty}
    [[ $h == agy ]] && r+=$'\t'${cached[agy-3p]:-$empty}
    rows+=("$r")
  done
  print -rl -- $rows > $1/limits.$$ && command mv -f -- $1/limits.$$ $1/limits
}

# The line $1 of the limits file into the array f of the caller. Preserve
# Claude's 0% after a reset. Other agents need a fresh reading for that window.
# $2 names the tool of a line whose name does not, as for any Codex home.
_cs_fields() {
  zmodload zsh/datetime
  local expired=0
  f=("${(@ps:\t:)1}")
  if [[ -n $2 ]]; then [[ $2 == claude ]] || expired=
  elif [[ -z $f[1] ]] || _cs_agent "$f[1]"; then expired=; fi
  [[ -n $f[3] ]] && (( f[3] <= EPOCHSECONDS )) && f[2]=$expired f[3]=
  [[ -n $f[5] ]] && (( f[5] <= EPOCHSECONDS )) && f[4]=$expired f[5]=
  return 0
}

# The higher percent of the two windows of the limits line $1, in REPLY: empty
# when neither window has a value.
_cs_used() {
  emulate -L zsh
  local -a f
  _cs_fields "$1"
  REPLY=
  [[ -n $f[2]$f[4] ]] && REPLY=$(( ${f[2]:-0} > ${f[4]:-0} ? ${f[2]:-0} : ${f[4]:-0} ))
  return 0
}

# Writes the preselected profile to the file pick of the folder $1: the lowest
# used percent. A profile with no value comes after those with one, and the limits
# file has the names in order, so the first of equal profiles is the first by
# name. Empty with no profile. Never an agent row: only tab selects it. The file
# is replaced at once, as a preview may read it while the refresh writes it.
_cs_pick() {
  emulate -L zsh
  local line best REPLY
  local -a rows=(${(f)"$(<$1/limits)"})
  local -i low=-1
  while (( $#rows )) && _cs_agent "${rows[-1]%%$'\t'*}"; do rows[-1]=(); done
  best=${rows[1]%%$'\t'*}
  for line in $rows; do
    _cs_used "$line"
    [[ -n $REPLY ]] && (( low < 0 || REPLY < low )) || continue
    low=$REPLY best=${line%%$'\t'*}
  done
  print -r -- "$best" > $1/pick.$$ && command mv -f -- $1/pick.$$ $1/pick
}

# The selected profile of the folder $1, in REPLY: its file fixed, from a flag or
# tab, else its file pick. Only tab writes the one and only _cs_pick the other, so
# a late _cs_refresh cannot undo a tab.
_cs_chosen() {
  if [[ -e $1/fixed ]]; then
    REPLY=$(<$1/fixed)
    [[ $2 == r ]] && _cs_agent "$REPLY" && REPLY=${3:-default}
  elif [[ $2 == r ]]; then
    REPLY=${3:-default}
  else REPLY=$(<$1/pick); fi
  return 0
}

# Tab: moves the selection of the folder $1 by $2 steps through its limits
# file, which has the profiles in name order and then the agent rows, and wraps.
# The file fixed holds its ID and REPLY returns its position.
_cs_cycle() {
  emulate -L zsh
  local -a f
  local -i i
  if [[ $3 == n ]]; then
    # With --no-sort, matching profiles precede the heading and all sessions.
    local kind id
    while IFS=$'\t' read -r kind id && [[ $kind == n ]]; do
      f+=("$id")
    done < "$5"
    i=$FZF_POS
    (( i >= 1 && i <= $#f )) || return 1
  else
    f=(${${(f)"$(<$1/limits)"}%%$'\t'*})
    _cs_chosen "$1" "$3" "$4"
    if [[ $3 == r ]]; then
      # Cycling into Codex or agy would silently resume the original account.
      while (( $#f )) && _cs_agent "$f[-1]"; do f[-1]=(); done
    fi
    i=${f[(ie)$REPLY]}
    (( $#f > 1 )) || [[ $3 == r && $#f == 1 && i -gt 1 ]] || return 1
  fi
  # With no profile, as with only agent rows, tab goes to the first row.
  (( i > $#f && $2 > 0 )) && i=0
  i=$(( (i - 1 + $2 + $#f) % $#f + 1 ))
  REPLY=$i
  print -r -- "$f[i]" > $1/fixed.$$ && command mv -f -- $1/fixed.$$ $1/fixed
}

# The prompt in REPLY for the folder $1 of workbench, from its files and the size of fzf
# alone, so that any key can call it: the selected profile and its used percent,
# then ❯. With no profile it is the ❯ of FZF_DEFAULT_OPTS. The whole prompt takes
# at most half of L from _cs_size, so that the query has room: the percent drops
# first, and then _cs_cell cuts the name.
_cs_prompt() {
  emulate -L zsh
  local name line pct
  local -i C H L side room
  _cs_chosen "$1" "$2" "$3"
  name=$REPLY
  [[ -n $name ]] || { REPLY='❯ '; return; }
  for line in ${(f)"$(<$1/limits)"}; do
    [[ $line == "$name"$'\t'* ]] || continue
    _cs_used "$line"
    pct=$REPLY
    break
  done
  name=${name/#$HOME\//\~/}
  _cs_size $1
  room=$(( L / 2 ))
  if [[ -n $pct ]] && (( ${(m)#name} + 1 + $#pct + 4 <= room )); then
    name+=" $pct%"
  elif (( ${(m)#name} + 3 > room )); then
    _cs_cell "$name" $(( room > 4 ? room - 3 : 1 ))
    name=$REPLY
  fi
  REPLY="$name ❯ "
}

# The attempt stamp of the Claude profile $1 into REPLY, in the cache folder of
# workbench, whose mtime is the time of the last probe.
_cs_stamp() {
  REPLY=${XDG_CACHE_HOME:-$HOME/.cache}/cs/${1//\//%}
}

# Starts a probe of the account $2 of the tool $1 when its value, saved at the
# time $3, is older than 5 minutes or missing, and adds its pid to pids of the
# caller. The probe saves the value that _cs_limits and workbench --list accounts read.
# For Claude, $2 is the profile name: print mode /usage costs no turn or API
# time. No home is tried twice in 5 minutes, as the fetch can be rate limited
# and workbench opens in each new herdr pane: a stamp file for each home, from
# _cs_stamp, touched before the run, holds the time of the last attempt, and
# also stops two panes from fetching at once. For Codex, agy and Grok, the
# helper $4 throttles its own requests, and $2 is the Codex home, empty for
# the one that workbench inherits.
_cs_probe() {
  emulate -L zsh
  local tool=$1 name=$2 stamp lock REPLY
  local -a run mtime
  local -i claimed
  if [[ $tool != claude ]]; then
    [[ -n $3 ]] && (( EPOCHSECONDS - $3 < 300 )) && return 0
    (( ${+commands[python3]} )) && [[ -f $4 ]] || return 0
    _cs_python
    [[ -n $name ]] && run=(env "CODEX_HOME=$name")
    command $run "$REPLY" -IS $4 refresh $tool < /dev/null > /dev/null 2>&1 &
    pids+=($!)
    return 0
  fi
  [[ -n $3 ]] && (( EPOCHSECONDS - $3 <= 300 )) && return 0
  _cs_stamp $name
  stamp=$REPLY
  # The lock makes the check and the touch one step, so that workbench runs that start
  # together probe the home once: a run that finds it held leaves the probe to
  # the run that holds it.
  zmodload zsh/system 2>/dev/null && : >> $stamp.lock &&
    zsystem flock -t 0 -f lock -- $stamp.lock 2>/dev/null || return 0
  zstat -A mtime +mtime -- $stamp 2>/dev/null && (( mtime[1] <= EPOCHSECONDS && EPOCHSECONDS - mtime[1] < 300 )) ||
    { touch -- $stamp && claimed=1 }
  zsystem flock -u $lock
  (( claimed )) || return 0
  # As Enter does: the default home needs the variable unset, not set to ~/.claude.
  case $name in
    default) run=(env -u CLAUDE_CONFIG_DIR) ;;
    /*) run=(env "CLAUDE_CONFIG_DIR=$name") ;;
    *) run=(env "CLAUDE_CONFIG_DIR=$HOME/.claude-$name") ;;
  esac
  # Run from the cache folder, which has no project settings or hooks. Claude
  # Code keeps a folder in the home for each path it runs in, so the path stays.
  [[ -n ${CS_STANDALONE-} ]] || run+=("CLAUDE_CODE_PLUGIN_CACHE_DIR=$HOME/.claude/plugins")
  # Only the value that the run saves counts. Its output can hold private details.
  $run claude -p /usage --output-format json \
    --no-session-persistence --model haiku --max-turns 1 --strict-mcp-config \
    --mcp-config '{"mcpServers":{}}' --setting-sources project < /dev/null > /dev/null 2>&1 &
  pids+=($!)
}

# Waits for the probes in pids of the caller until they end or the 20 second
# limit stops them, with a KILL 2 seconds later for one that ignores the TERM.
# The stop flag of the caller, which its trap sets, stops them at once. With
# the folder $1 of a picker, runs that end update its limits, and through its
# socket fzf moves the preselection and redraws only the preview and the
# prompt, so its cursor, query and list stay. The preselection moves only with
# the prompt that shows it, so with no redraw Enter still starts the profile
# shown. With no curl the new value shows at the next open.
_cs_await() {
  emulate -L zsh
  local dir=$1 pid sig previous
  local -a live
  local -i redraw deadline=$(( EPOCHSECONDS + 20 ))
  while (( ($#pids || redraw) && ! stop )); do
    if (( $#pids && EPOCHSECONDS >= deadline )); then
      kill -${sig:-TERM} $pids 2>/dev/null
      sig=KILL
      (( deadline += 2 ))
    fi
    zselect -t 20
    live=()
    for pid in $pids; kill -0 $pid 2>/dev/null && live+=($pid)
    # Publish completed probes without waiting for the slowest. A fast one
    # can finish before fzf starts listening, so retry while polling the rest.
    if [[ -n $dir ]] && (( $#live < $#pids && ! stop && ${+commands[curl]} )); then
      previous=$(<$dir/limits)
      _cs_limits $dir
      # refresh-preview returns the user to the top even if nothing changed.
      [[ $(<$dir/limits) != "$previous" ]] && redraw=25
    fi
    pids=($live)
    if (( redraw && ! stop )); then
      (( redraw-- ))
      curl -fs --max-time 2 --unix-socket $dir/fzf.sock -d "transform:zsh -f ${(q)dir}/ctl refreshed {1} {5}" http://localhost && redraw=0
    fi
  done
  if (( stop && $#pids )); then
    kill $pids 2>/dev/null
    [[ -n $dir ]] && : > $dir/ended
    zselect -t 200
    kill -KILL $pids 2>/dev/null
  fi
}

# Gets live limits for each listed home of the folder $1 of workbench whose saved value
# is older than 5 minutes or missing, one probe for each home at once, as
# _cs_probe starts them and _cs_await publishes them. A failed run leaves the
# saved value. workbench stops this job with a TERM; the trap only sets a flag, so
# that each probe already started is in pids and is stopped too.
_cs_refresh() {
  emulate -L zsh
  zmodload zsh/datetime zsh/zselect 2>/dev/null || return 0
  zmodload -F zsh/stat b:zstat 2>/dev/null || return 0
  local dir=$1 cache=${XDG_CACHE_HOME:-$HOME/.cache}/cs line name home
  local -a f pids
  local -i stop
  trap 'stop=1' TERM HUP INT
  mkdir -p -- $cache && builtin cd -q -- $cache || return 0
  for line in ${(f)"$(<$dir/limits)"}; do
    (( stop )) && break
    f=("${(@ps:\t:)line}")
    name=$f[1]
    if _cs_agent "$name"; then
      home=
      [[ $name == codex-?* ]] && home=$HOME/.$name
      # Both agy pools come from one read. Even if only the second has
      # data, a fresh cache needs no helper to check the attempt stamp.
      _cs_probe ${name%%-*} "$home" "${f[6]:-$f[11]}" $dir/cs-limits.py
    else
      _cs_probe claude "$name" "$f[6]"
    fi
  done
  (( $#pids )) || return 0
  _cs_await $dir
}

# $1 seconds in short form, in REPLY: 40m, 6h, 1d or 1d 1h.
_cs_span() {
  emulate -L zsh
  local -i s=$(( $1 < 0 ? 0 : $1 ))
  if (( s < 3600 )); then REPLY="$(( s / 60 ))m"
  elif (( s < 86400 )); then REPLY="$(( s / 3600 ))h"
  else
    REPLY="$(( s / 86400 ))d"
    (( s % 86400 < 3600 )) || REPLY+=" $(( s % 86400 / 3600 ))h"
  fi
}

# The percent $1, or - when it is empty, right-aligned to $2 columns in its
# color, in REPLY. It reads the colors of its caller.
_cs_pct() {
  emulate -L zsh
  local c=$text v="$1%"
  if [[ -z $1 ]]; then c=$dim v=-
  elif (( $1 >= 100 )); then c=$'\e[2m'$rose
  elif (( $1 >= 90 )); then c=$rose
  elif (( $1 >= 70 )); then c=$amber; fi
  printf -v REPLY '%s%*s%s' "$c" $2 "$v" "$reset"
}

# The rows in a preview of $2 lines, for row kind $3 and session owner $4, or
# every row when $2 is all, as workbench --here has no destination to show.
# In compact mode the usage belongs to the tool and home Enter will use. The pane
# and the preview share limit_lines so scrolling keeps the whole table fixed.
# The second agy pool has an empty selection id and stays with its first pool.
_cs_limit_rows() {
  emulate -L zsh
  local -a last
  local REPLY
  limits=(${(f)"$(<$1/limits)"})
  (( $#limits )) || return 0
  last=("${(@ps:\t:)limits[-1]}")
  local other
  (( $#last > 6 )) && other=$'\t'"${(pj:\t:)last[7,11]}"
  # Leave at least four lines for the destination and its context.
  if [[ $2 != all ]] && (( $#limits + (${#other} > 0) + 5 > $2 )); then
    [[ -e $1/pick ]] && _cs_chosen "$1" "$3" "$4"
    case $3 in
      s) limits=(); return ;;
      x|a)
        if [[ $3 == x ]]; then REPLY=$4; else REPLY=agy; fi
        # A Claude profile with the same name has separate usage.
        _cs_agent "$REPLY" || { limits=("${(C)REPLY}"); limit_lines=2; return; } ;;
    esac
    limits=(${(M)limits:#"$REPLY"$'\t'*})
    [[ -n $REPLY && $#limits -gt 0 ]] || limits=("${REPLY:-Claude}")
    [[ $REPLY == agy && $2 -ge 7 ]] || other=
  fi
  if [[ $2 != all ]]; then
    local -i gaps=$(( $#limits - 1 ))
    limit_lines=$(( 1 + $#limits + (${#other} > 0) ))
    (( limit_lines + gaps + 4 <= $2 )) && (( limit_lines += gaps ))
  fi
  [[ -z $other ]] || limits+=("$other")
}

# The cells of the limits line $1 for the row kind $2, as the limits block and
# workbench --list profiles show them, into the locals of the caller: f from
# _cs_fields; shown, the name; tool, Claude, Codex or Agy, empty for the second
# pool of agy; and in REPLY the reset of the window with the higher percent,
# the week when they are equal, or - with none. A one-field line in the preview
# of a Codex or agy session belongs to its tool, also when _cs_limit_rows names
# a tool that workbench cannot start.
_cs_limit_cells() {
  emulate -L zsh
  local c
  _cs_fields "$1"
  shown=${f[1]/#$HOME\//\~/}
  (( $#f > 6 )) && shown='agy · Gemini'
  tool=Claude
  if _cs_agent "$f[1]"; then tool=Codex; [[ $f[1] == agy ]] && tool=Agy
  elif (( $#f == 1 )) && [[ $2 == x ]]; then tool=Codex
  elif (( $#f == 1 )) && [[ $2 == a ]]; then tool=Agy; fi
  if [[ -z $shown ]]; then shown='Claude/GPT' tool=; fi
  # Empty fields of a window sort below every percent.
  c=$f[3]
  [[ -n $f[4] ]] && (( f[4] >= ${f[2]:--1} )) && c=$f[5]
  if [[ -n $c ]]; then _cs_span $(( c - EPOCHSECONDS )); else REPLY=-; fi
}

# Resets is the reset of the window with the higher percent, the week when
# they are equal. Age shows when a value is older than 15 minutes. A narrow
# preview gives up Resets, then Age, then the longer usage headings and
# finally the 5h column. Each row starts with two columns, which
# hold ▸ on the selected profile when the row kind $2 starts a new session, or
# when it resumes one and tab or a flag fixed the selection to a Claude profile.
# Only a preview passes the height $3, including the heading and any gaps.
_cs_limits_block() {
  emulate -L zsh
  zmodload zsh/datetime
  local text dim bold accent th amber green rose reset
  _cs_palette
  local line row c pick shown tool mark REPLY
  local tot='2+pm+(sw?sw+2:0)+(ww?ww+2:0)+(tw?tw+2:0)+(aw?aw+2:0)'
  local -a f ids names tools session week resets ages
  local -A dot brand logo
  local -i W=${FZF_PREVIEW_COLUMNS:-80} sw=7 ww=9 tw=6 aw=3 nw=7 pw pm old i
  local -i spaced=$(( ${3:-0} > $#limits + 1 ))
  (( $#limits )) || return 0
  _cs_dots
  local indent='  '
  (( ${#logo[✻]} > 1 )) && indent='   '
  if [[ $2 == [cp] || $2 == r && -e $1/fixed ]]; then
    _cs_chosen $1
    pick=$REPLY
    [[ $2 == r ]] && _cs_agent "$pick" && pick=
  fi
  for line in $limits; do
    _cs_limit_cells "$line" "$2"
    # Each name has room for its tool logo. The second pool of agy has no
    # logo and lines up under the name of the first.
    ids+=("$f[1]") names+=("$indent$shown") tools+=("$tool") session+=("$f[2]") week+=("$f[4]")
    (( ${(m)#shown} + $#indent > nw )) && nw=$(( ${(m)#shown} + $#indent ))
    resets+=("$REPLY")
    (( $#REPLY > tw )) && tw=$#REPLY
    if [[ -n $f[6] ]]; then
      (( EPOCHSECONDS - f[6] > 900 )) && old=1
      _cs_span $(( EPOCHSECONDS - f[6] ))
    else REPLY=-; fi
    ages+=("$REPLY")
    (( $#REPLY > aw )) && aw=$#REPLY
  done
  (( old )) || aw=0
  # The floor fits agy · Gemini whole, after its logo and a space.
  pm=$(( nw > 12 + $#indent ? 12 + $#indent : nw ))
  (( $tot > W )) && tw=0
  (( $tot > W )) && aw=0
  (( $tot > W )) && sw=4 ww=4
  (( $tot > W )) && sw=0
  (( $tot > W )) && ww=0
  pw=$(( W - 2 - (sw ? sw + 2 : 0) - (ww ? ww + 2 : 0) - (tw ? tw + 2 : 0) - (aw ? aw + 2 : 0) ))
  (( pw > nw )) && pw=$nw
  (( pw < 1 )) && pw=1
  _cs_cell Profile $pw
  row="  $REPLY"
  if (( sw == 7 )); then row+="  5h used  Week used"
  else
    (( sw )) && row+="    5h"
    (( ww )) && row+="  Week"
  fi
  (( tw )) && row+="  ${(l:tw:: :)${:-Resets}}"
  (( aw )) && row+="  ${(l:aw:: :)${:-Age}}"
  print -r -- "$th$row$reset"
  for (( i = 1; i <= $#names; i++ )); do
    if (( spaced && i > 1 )) && [[ -n $ids[i] ]]; then print; fi
    _cs_cell "$names[i]" $pw
    c='  '
    [[ -n $pick && $ids[i] == "$pick" ]] && c="$accent▸$reset "
    row="$c$text$REPLY$reset"
    if [[ -n $tools[i] ]] && (( pw >= $#indent - 1 )); then
      mark=${dot[$tools[i]][1]}
      row="$c$brand[$mark]$logo[$mark]$text${REPLY[$#indent,-1]}$reset"
    fi
    if (( sw )); then _cs_pct "$session[i]" $sw; row+="  $REPLY"; fi
    if (( ww )); then _cs_pct "$week[i]" $ww; row+="  $REPLY"; fi
    (( tw )) && row+="  $dim${(l:tw:: :)resets[i]}$reset"
    (( aw )) && row+="  $dim${(l:aw:: :)ages[i]}$reset"
    print -r -- "$row"
  done
}

# The action and destination of Enter, below the usage rows. After the folder
# of workbench come the kind, target, working folder, session owner and PR setting.
_cs_details() {
  emulate -L zsh
  local dir=$1 kind=$2 target=$3 folder=$4 title action tool=Claude key=Enter REPLY r
  local -a fields
  local -A dot brand logo
  local text dim bold accent th amber green rose reset
  _cs_palette
  _cs_dots
  _cs_limits_block "$dir" "$kind" "$limit_lines"
  # A title can be part of a private prompt. Keep it out of process arguments.
  if [[ $kind == [srxa] ]]; then
    for r in ${(0)"$(<$dir/rows)"}; do
      [[ $r == "$kind"$'\t'"$target"$'\t'* ]] || continue
      fields=("${(@ps:\t:)r}")
      [[ $kind != x || $fields[5] == "$5" ]] || continue
      title=$fields[11]
      # The action already names the tool of its logo. A live session keeps it.
      if [[ $kind != s ]]; then [[ -n $brand[$title[1]] ]] && title=$title[3,-1]
      elif [[ -n $brand[$title[1]] ]]; then title=$brand[$title[1]]$logo[$title[1]]$text$title[2,-1]; fi
      break
    done
  fi
  case $kind in
    [cp]) _cs_chosen "$dir"
      _cs_agent "$REPLY" && tool=${REPLY/#codex/Codex}
      action="Start $tool" ;;
    s) if [[ -n ${HERDR_ENV-} || -n ${HC_TERMINAL_ID-} ]]; then action="Focus $target in herdr"
       else
         key=Ctrl-T action="Go to folder" title="$target in herdr · $title"
         [[ -n ${CS_STANDALONE-} ]] && action="Open a shell in"
       fi ;;
    r) action='Resume Claude' ;;
    x) action="Resume ${5/#codex/Codex}" ;;
    a) action='Resume agy' ;;
  esac
  if (( $#limits && room > 5 )); then print; (( room-- )); fi
  print -r -- "  $accent$key$reset  $text$action$reset  $bold${folder#$HOME/.local/src/}$reset"
  [[ -n $title ]] && print -r -- "  $text$title$reset"
  case $kind in
    p) _cs_worktrees "$dir" "$target" ;;
    c) _cs_checkout "$folder" "$6" ;;
    [sr])
      print
      (( room -= 2 + (${#title} > 0) ))
      (( room < 1 )) && room=1
      if [[ $kind == s ]]; then
        if [[ -n ${HC_TERMINAL_ID-} && -z ${HERDR_ENV-} ]]; then
          hc read "$target" --json | jq -r '.text // ""' | tail -n "$room"
        else herdr agent read "$target" --lines "$room"; fi
      else
        # Reuse only the visible lines in this private picker. A replacement,
        # edit or resize gets a different key. fzf can cancel a preview mid-write.
        zmodload -F zsh/stat b:zstat
        local -A file
        zstat -F '%s.%9.' -H file -- "$target" 2>/dev/null || return 0
        local prompts cache=$dir/prompts-$file[device]-$file[inode]-$file[mtime]-$file[ctime]-$file[size]-$room
        if [[ -f $cache ]]; then
          prompts=$(<$cache)
        else
          setopt pipefail
          if prompts=$({ rg -F '"last-prompt"' "$target" || (( $? == 1 )); } |
            jq -r 'select(.type == "last-prompt") | "› " + (.lastPrompt // "" | gsub("\n"; " "))' | uniq | tail -n "$room"); then
            print -r -- "$prompts" > $cache.$$ && command mv -f -- $cache.$$ $cache
          fi
        fi
        if [[ -n $prompts ]]; then print -r -- "$prompts"; fi
      fi ;;
  esac
}

# A repo row starts in the repo folder. Use its checkout rows, even when the
# tree is closed, so their order, branch names and Git counts match the list.
_cs_worktrees() {
  local r heading=Worktrees
  local -a f
  for r in ${(0)"$(<$1/rows)"}; do
    [[ $r == c$'\t'* ]] || continue
    f=("${(@ps:\t:)r}")
    [[ ${f[2]:h} == "$2" ]] || continue
    if [[ -n $heading ]]; then print; print -r -- "  $th$heading$reset"; heading=; fi
    print -r -- "  $text$f[11]$reset${f[15]:+  $f[15]}"
  done
}

# Read the current checkout without locking its index. Only this row has a
# branch whose history and optional pull request belong in the preview.
_cs_checkout() {
  local -a st
  local history line
  print
  st=(${(f)"$(git --no-optional-locks -C "$1" status --porcelain=v1 --branch)"}) || return
  print -r -- "  ${th}Branch$reset  $text${st[1]#\#\# }$reset"
  shift st
  if (( $#st )); then
    print -r -- "  ${th}Changes$reset  $#st"
    for line in $st; print -r -- "  $text$line$reset"
  else print -r -- "  ${th}Changes$reset  ${dim}clean$reset"; fi
  if (( $2 )); then
    (cd "$1" && gh pr view --json number,state,title,url -t '  #{{.number}} {{.state}} {{.title}}  {{.url}}{{"\n"}}' 2>/dev/null)
  fi
  history=$(git -C "$1" log -5 --format="  $dim%h$reset  %s" 2>/dev/null) || return
  print
  print -r -- "  ${th}Recent commits$reset"
  print -r -- "$history"
}

# The size of fzf, into C and H of the caller, and the shape that fits it, for
# the folder $1 of workbench: side is 1 for the preview beside the list in a wide
# window that shows a preview, and L is the width of the list, less the
# columns of pointer, marker, scrollbar and border.
_cs_size() {
  emulate -L zsh
  C=${FZF_COLUMNS:-${COLUMNS:-80}} H=${FZF_LINES:-${LINES:-24}} side=0
  (( H >= 18 && C >= 150 )) && [[ ! -e $1/nopane ]] && side=1
  L=$(( side ? C - C * 45 / 100 - 4 : C - 3 ))
}

# The preview window for $2 rows of the folder $1, in REPLY. A focus or profile
# change passes the current pane in $3, row kind in $4 and owner in $5.
# Keep the height during a search. Under the list, the preview
# takes the lines that the rows and 6 lines of prompt, titles and hints leave, at
# least 35% of the window, so that the list has no empty lines. A low window, or
# one where ctrl-/ hid it, has no preview. Long lines wrap. The limits block
# stays at the top while the rest scrolls; fzf would draw the scroll position
# over its first line, so a preview with the block shows none.
_cs_pane() {
  emulate -L zsh
  local -i C H L side n limit_lines
  local -a limits
  _cs_size $1
  if (( H < 18 )) || [[ -e $1/nopane ]]; then REPLY=hidden; return
  elif (( side )); then n=$H REPLY=nohidden,right,45%,border-left,wrap
  elif [[ $3 == *,down,* ]]; then n=${${3#*,down,}%%,*} REPLY=${3%,noinfo,*}
  else
    n=$(( H - 6 - ${2:-0} ))
    (( n < H * 35 / 100 )) && n=$(( H * 35 / 100 ))
    REPLY=nohidden,down,$n,border-top,wrap
  fi
  _cs_limit_rows $1 $n "$4" "$5"
  (( limit_lines )) && REPLY+=,noinfo,~$limit_lines
  return 0
}

# The longest key hints that fit the list in REPLY: layout, folder of workbench and
# row kind (or the presence of saved sessions for --here).
# Only two or more rows in the limits block, agent rows too, have a tab hint, as
# with fewer the key does nothing. Only a folder accepts Ctrl-G.
_cs_hint() {
  emulate -L zsh
  local jump=cd
  [[ -n ${CS_STANDALONE-} ]] && jump=shell
  local k=$'\e[38;2;189;147;249m' t=$'\e[38;2;145;153;166m' arrows fold compact keys s tab agent key tool=Claude
  local -a hints rows=(${(f)"$(<$2/limits)"})
  local -i C H L side
  _cs_size $2
  _cs_chosen $2
  _cs_agent "$REPLY" && tool=${REPLY/#codex/Codex}
  (( $#rows > 1 )) && tab="${k}tab$t agent/profile  " agent="${k}tab$t agent  " key="${k}tab$t "
  if [[ $1 == tree ]]; then arrows="$k→$t open  $k←$t close  " fold="$k→←$t fold  " compact="$k→←$t  " keys="$k→←$t "; fi
  if [[ $1 == here ]]; then
    local action=start profile folder=${PWD/#$HOME\//\~/}
    if (( $3 )); then
      action='start or resume'
      (( $#rows )) || action=resume
    fi
    (( $#rows > 1 )) && profile="${k}tab$t profile  "
    [[ -n $profile ]] || key=
    hints=("${k}enter$t $action in $folder  $profile${k}esc$t cancel"
           "${k}enter$t $action  $profile${k}esc$t cancel"
           "${k}enter$t open  $profile${k}esc$t"
           "$k⏎$t open  $key${k}esc$t")
  elif [[ $3 == [srxa] ]]; then
    local action=resume enter="$k⏎$t "
    if [[ $3 == s ]]; then
      if [[ -n ${HERDR_ENV-} || -n ${HC_TERMINAL_ID-} ]]; then action=focus
      else action= enter=; fi
    fi
    [[ -n $action ]] && action="${k}enter$t $action  "
    hints=("$action${k}ctrl-t$t $jump  $tab${k}ctrl-s$t pin"
           "$action${k}^T$t $jump  $key$k^S$t pin"
           "$enter$k^T$t $key$k^S$t")
  else
    hints=("$arrows${k}enter$t start $tool  ${k}ctrl-g$t Codex  $tab${k}ctrl-t$t $jump  ${k}ctrl-s$t pin"
           "$fold${k}enter$t start  ${k}^G$t Codex  $agent${k}^T$t $jump  ${k}^S$t pin"
           "$compact${k}enter$t start  $agent${k}^S$t pin"
           "$keys$k⏎$t $k^G$t $key$k^T $k^S$t")
  fi
  for s in "${hints[@]}"; do
    (( ${(m)#${(S)s//$'\e['*m}} <= L )) && break
  done
  REPLY=$s
}

# Keep the renderer with the picker, like ctl. A build or apply can replace
# the installed executable while an older picker still has rows to redraw.
_cs_renderer() {
  local dir=${functions_source[_cs_renderer]:a:h}
  local renderer=${CS_RENDERER:-$dir/cs-view}
  [[ -z ${CS_RENDERER-} && $dir == */cs-view/helpers ]] && renderer=${dir:h}/target/release/cs-view
  # Both installers replace the executable. Keep the old inode so macOS
  # need not check a new copy on every open. TMPDIR can be on another volume.
  if [[ -x $renderer ]]; then
    command ln -- "${renderer:A}" "$1/cs-view" 2>/dev/null && return 0
    command cp -L -- "$renderer" "$1/cs-view" && return 0
  fi
  if [[ -n ${CS_STANDALONE-} ]]; then
    print -u2 "workbench: cannot use $renderer. Run ./install.sh in the setup repo."
  else
    print -u2 "workbench: cannot use $renderer. Run 'just cs-build' in the dotfiles repo."
  fi
  return 1
}

# Render NUL records for fzf. A failed reload must never accept an old row.
_cs_view() {
  local -i C H L side
  _cs_size $1
  # Keep the order stable across folds even when another picker changes pins.
  if [[ ! -e $1/pins ]]; then
    local REPLY
    local -a reply
    _cs_pins
    print -rl -- $reply > $1/pins || return 1
  fi
  "$1/cs-view" "$1" "$(( L > 0 ? L : 1 ))" --pins "$1/pins" "${@:2}" || {
    : > $1/render-failed
    return 1
  }
}

# Validate the fold before accepting input. The selected folder already exists
# in both lists, so Enter can accept it immediately even if the pin order changes.
_cs_fold() {
  _cs_view "$1" > "$1/fold" || { print abort; return; }
  print -r -- "${2}reload-sync(cat ${(q)1}/fold)"
}

# Read the pinned repos into reply, in display order. For a change, lock a
# sibling file before reading. The pins file itself is replaced on each write.
_cs_pins() {
  REPLY=${XDG_STATE_HOME:-$HOME/.local/state}/cs/pins
  reply=()
  if [[ $1 == lock ]]; then
    mkdir -p -- ${REPLY:h} && : >> $REPLY.lock || return 1
    zmodload zsh/system && zsystem flock -t 2 -i .01 $REPLY.lock || return 1
  fi
  [[ -e $REPLY || -L $REPLY ]] || return 0
  [[ -f $REPLY && -r $REPLY ]] || return 1
  # Ignore whitespace, blank lines and duplicates in hand-edited files.
  reply=(${(u)${${(f)"$(<$REPLY)"}//[[:space:]]/}:#})
}

_cs_pin_key() {
  [[ $1 =~ '^[^/[:space:][:cntrl:]]+/[^/[:space:][:cntrl:]]+$' &&
     $1 != (.|..)/* && $1 != */(.|..) ]]
}

# Herdr sets an explicit state. Ctrl-S toggles the current state.
_cs_change_pin() {
  local REPLY tmp
  [[ $# == 2 ]] && _cs_pin_key "$2" || { print -u2 'workbench: expected owner/repo'; return 1; }
  _cs_pins lock || return 1
  local -i at=${reply[(Ie)$2]}
  if (( at )); then
    [[ $1 == pin ]] && return 0
    reply[at]=()
  else
    [[ $1 == unpin ]] && return 0
    reply+=("$2")
  fi
  tmp=$(mktemp "$REPLY.XXXXXX") || return 1
  print -rC1 -- $reply > $tmp && command mv -f -- $tmp $REPLY || {
    command rm -f -- $tmp
    return 1
  }
}

# Append the focused row's actions to _cs_key's list. The colon form of
# change-prompt must come last so a profile name can contain ) or +.
_cs_focus_actions() {
  local REPLY
  _cs_hint "$(<$1/layout)" "$1" "$2"
  acts+=("change-footer($REPLY)" "${@:4}")
  _cs_prompt "$1" "$2" "$3"
  acts+=("change-prompt:$REPLY")
}

# One key or event of workbench, in the folder $1 of workbench, whose rows file holds all
# rows, whose open file holds the id of each open row, and whose all file exists
# while there is a query. $2 view prints the rows that show. Each other $2 prints
# the fzf actions for it: for right and left, $3, $4 and $5 are the id, parents
# and has-rows fields of the row at the cursor. The arrows move in the query when
# it is not empty. Closing removes only rows below the row that stays, so its
# position holds. The preview keeps its size while you type. The titles change
# after the rows load or a flat search finishes. ctrl-/ hides or shows the preview, and
# the list then refits as it does when the window changes size. read-limits
# saves the limits. Details prints the preview for the row kind $3. Focus
# updates the prompt after a reset and fits the header to the session. Refreshed, which the limits
# refresh sends, moves the preselection to the saved limits and shows it in the
# preview and the prompt. profile moves the selection
# $3 steps through the limits file, which has the profiles in name order and then
# the agent rows, and wraps, from the first or last row when none is selected; the
# file fixed then holds it, the hint names the tool that Enter starts, and with
# fewer than two rows it does nothing. A resize
# or a preview that grows ends with a full redraw, as fzf leaves old cells in the
# scrollbar column beside fixed preview lines; a redraw shows a blank frame, so
# no other change gets one. pin adds the repo $3 to the pins file, or removes it,
# and the cursor follows its row through the reload, by the target and owner that
# --id-nth names.
_cs_key() {
  emulate -L zsh
  local dir=$1 r target discovered reload="reload-sync(zsh -f ${(q)1}/ctl view)" REPLY
  local -a f acts open=(${(f)"$(<$1/open)"})
  [[ -e $dir/render-failed ]] && { print abort; return; }
  # Only Ctrl-O moves to a row that is not visible yet.
  if [[ $2 == loaded && ! -e $dir/loading ]]; then
    if [[ -s $dir/next ]]; then
      acts+=("pos($(<$dir/next))")
      : > $dir/next
    fi
    if [[ -e $dir/pending ]]; then
      acts+=("execute-silent(command rm -f -- ${(q)dir}/pending)")
      [[ -s $dir/pending ]] && acts+=(accept-non-empty)
    fi
    set -- "$dir" result "$3" "$4"
  fi
  if [[ -e $dir/loading ]]; then
    case $2 in
      discover)
        local src=$HOME/.local/src
        _cs_rows "$src" "$(<$dir/layout)" "$(<$dir/info)" "$(<$dir/home)" "$src"/*/*/*(N/) < /dev/null > $dir/rows
        # Give fzf the initial rows directly. A reload of an empty stream
        # can be lost when a keystroke arrives with the load event.
        : > $dir/rendering
        FZF_COLUMNS=$3 FZF_LINES=$4 _cs_view $dir
        return ;;
      loaded)
        command rm -f -- $dir/loading
        discovered=1
        acts+=('rebind(ctrl-t,enter,double-click)')
        # A resize during discovery also changes the prompt and footer.
        if [[ -e $dir/redraw ]]; then set -- "$dir" resize "$3" "$4"
        else set -- "$dir" result "$3" "$4"; fi ;;
      change)
        if [[ -n $FZF_QUERY ]]; then : > $dir/all
        else command rm -f -- $dir/all; fi
        [[ -e $dir/rendering ]] && : > $dir/redraw
        return 0 ;;
      resize) : > $dir/redraw; return ;;
      left|right) [[ -n $FZF_QUERY ]] || return 0 ;;
      profile|refreshed|read-limits|preview) ;;
      *) return 0 ;;
    esac
  fi
  case $2 in
    view) _cs_view $dir ;;
    enter)
      if [[ -e $dir/pending ]]; then print enter > $dir/pending
      else print accept-non-empty; fi ;;
    next)
      [[ -z $FZF_QUERY ]] || return 0
      [[ $3 == s ]] && target=$4
      _cs_view $dir --next="$target" > $dir/jump || { print abort; return; }
      if [[ -s $dir/next ]]; then
        : > $dir/pending
        print -r -- "untrack-current+reload-sync(cat ${(q)dir}/jump)"
      fi ;;
    codex) [[ $3 == [cp] ]] || return 0; print -r -- 'print(ctrl-g)+accept' ;;
    read-limits) _cs_limits $dir ;;
    refreshed) _cs_pick $dir; _cs_prompt "$dir" "$3" "$4"; print -r -- "refresh-preview+change-prompt:$REPLY" ;;
    details)
      local -a limits
      local -i room=${FZF_PREVIEW_LINES:-1} limit_lines
      _cs_limit_rows $dir $room "$3" "$6"
      (( room -= limit_lines ))
      _cs_details "$dir" "${@:3}" ;;
    change)
      if [[ -n $FZF_QUERY && ! -e $dir/all ]]; then : > $dir/all; print -r -- "$reload+first"
      elif [[ -z $FZF_QUERY && -e $dir/all ]]; then command rm -f -- $dir/all; print -r -- "$reload+first"
      else print first; fi ;;
    result)
      r=$(<$dir/title)
      # A search keeps its matches. Hide the disabled shortcut without moving columns.
      [[ -n $FZF_QUERY ]] && r=${r/\^O*m next/       }
      [[ $r == "$(<$dir/shown)" ]] || { print -r -- "$r" > $dir/shown; acts+=("change-header($r)"); }
      # On clearing a search the match count can still belong to the old query.
      _cs_pane $dir "${FZF_TOTAL_COUNT:-$FZF_MATCH_COUNT}" "" "$3" "$4"
      target=$(<$dir/pane)
      if [[ ( -z $FZF_QUERY || $target == hidden ) && $REPLY != "$target" ]]; then
        print -r -- "$REPLY" > $dir/pane
        acts+=("change-preview-window($REPLY)")
        if [[ $target == hidden ]] || (( ${${REPLY#*,down,}%%,*} > ${${target#*,down,}%%,*} )); then
          acts+=(clear-screen)
        fi
      fi
      # Focus events during discovery were ignored, including for a typed query.
      if [[ -n $discovered && $3 == [rsxa] ]]; then
        _cs_focus_actions "$dir" "$3" "$4"
      fi
      print -r -- "${(j:+:)acts}" ;;
    preview)
      if [[ -e $dir/nopane ]]; then command rm -f -- $dir/nopane; else : > $dir/nopane; fi
      if [[ -e $dir/loading ]]; then : > $dir/redraw; return; fi ;&
    resize)
      _cs_pane $dir $FZF_MATCH_COUNT "" "$3" "$4"
      print -r -- "$REPLY" > $dir/pane
      acts+=("change-preview-window($REPLY)")
      _cs_focus_actions "$dir" "$3" "$4" "$reload" clear-screen
      print -r -- "${(j:+:)acts}" ;;
    profile)
      _cs_cycle "$dir" "$3" "$4" "$5" || return 0
      if [[ -e $dir/loading ]]; then _cs_prompt $dir; print -r -- "change-prompt:$REPLY"; return; fi
      shift 1
      acts+=(refresh-preview) ;&
    focus)
      target=$(<$dir/pane)
      _cs_pane $dir "${FZF_MATCH_COUNT:-0}" "$target" "$3" "$4"
      if [[ $REPLY != "$target" ]]; then
        print -r -- "$REPLY" > $dir/pane
        acts+=("change-preview-window($REPLY)")
        [[ $target == hidden ]] && acts+=(clear-screen)
      fi
      _cs_focus_actions "$dir" "$3" "$4"
      print -r -- "${(j:+:)acts}" ;;
    right)
      [[ -z $FZF_QUERY ]] || { print forward-char; return; }
      [[ -n $5 ]] || return 0
      if (( ${open[(Ie)$3]} )); then print down; return; fi
      print -r -- "$3" >> $dir/open
      _cs_fold "$dir" ;;
    left)
      [[ -z $FZF_QUERY ]] || { print backward-char; return; }
      target=$3
      [[ -n $5 ]] && (( ${open[(Ie)$3]} )) || target=${4##*\|}
      [[ -n $target ]] || return 0
      local -A positions=(${(0)"$(<$dir/positions)"})
      [[ -n $positions[$target] ]] || return 0
      print -rl -- ${open:#$target} > $dir/open
      _cs_fold "$dir" "pos($positions[$target])+" ;;
    pin)
      [[ -n $3 ]] || return 0
      local -a reply
      _cs_change_pin toggle "$3" || return 1
      print -rC1 -- $reply > $dir/pins || return 1
      print -r -- "track-current+$reload" ;;
  esac
}

if [[ $ZSH_EVAL_CONTEXT == toplevel ]]; then
  case $1 in
    profiles) _cs_list_profiles "$2" ;;
    accounts) _cs_list_accounts "$2" ;;
    repos|pins) _cs_list_repos "$1" ;;
    pin|unpin) _cs_change_pin "$@" && print -rC1 -- $reply ;;
    sessions) _cs_rows "$PWD" sessions "" "${(M)2:#/*}" "$PWD" < /dev/null ;;
    copy) _cs_copy "$2" "$3" ;;
    prepare) shift; _cs_feed "$@" ;;
    cleanup) _cs_stop "$2" ;;
    *) print -u2 "workbench: unknown data request"; exit 1 ;;
  esac
fi

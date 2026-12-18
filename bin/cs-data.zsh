# Shell data providers and per-picker fzf callbacks for the Rust cs binary.
# Source this file for individual probes or execute it with a command below.

_cs_codex_reserve_ready() {
  [[ -z ${CS_STANDALONE-} || -n ${commands[codex-reserve]-} ]] || return 1
  local primary=$HOME/.codex reserve=$HOME/.codex-reserve name
  [[ ! -L $primary || -d $primary ]] || return 1
  [[ -d $reserve && ! -L $reserve && ! $reserve -ef $primary ]] || return 1
  for name in auth.json config.toml; do
    [[ ! -L $reserve/$name && ! $reserve/$name -ef $primary/$name &&
      ( ! -L $primary/$name || -e $primary/$name ) ]] || return 1
  done
}

# Build the feed and callbacks consumed by the Rust picker. The same shell
# probes also serve the Herdr popup, where there is no terminal or fzf.
_cs_feed() {
  emulate -L zsh
  local tmp=$1 layout=$2 chosen=$3 info=$4 async=$5 query=$6 src=$HOME/.local/src REPLY
  local -a dirs limits records
  local callback=_cs_key
  if [[ $layout != here ]]; then
    dirs=("$src"/*/*/*(N/))
    (( $#dirs )) || { print -u2 "cs: no checkout in $src"; return 1; }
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
    if (( ! $#limits && ! $#records )); then print -u2 'cs: no profile to start'; return 1; fi
    _cs_pick $tmp
    _cs_here_rows $tmp || { print -u2 "cs: cs-view failed to render the list"; return 1; }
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
      _cs_view $tmp > $tmp/first || { print -u2 "cs: cs-view failed to render the list"; return 1; }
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

# The picker of cs --here, from the limits and rows of its folder $1, as fzf
# reads it, with the fields of cs: kind, target, text, folder and account. The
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

# The event $2 of cs --here in its folder $1. enter accepts a row of the kind $3
# other than a title. Tab moves the cursor on a profile and keeps it on a
# session. Never reload on Tab: a fast Enter can accept the previous row.
# As in cs, the selection then moves to the new preselection, but only while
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

# cs --list profiles: the rows of the limits block of cs --here, from the saved
# limits, with no refresh, one line each with tab-separated fields: id, name,
# tool (claude, codex or agy), 5h used, week used and resets as the block shows
# them, - for none, then 1 on the row that cs --here selects, with the profile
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

# cs --list repos: each repo of ~/.local/src in the order of the tree of cs,
# the pinned ones first in the order of _cs_pins, one line each with
# tab-separated fields: <owner>/<repo>, its name, the folder to open, which is
# its primary clone or else its first checkout, and 1 when it is pinned, else
# 0. ~/.dotfiles is the primary clone of the repo of its origin, whose
# worktrees go in ~/.local/src. It comes last unless pinned, or in the place of
# that repo once ~/.local/src has a worktree of it.
_cs_list_repos() {
  emulate -L zsh
  local src=$HOME/.local/src dots=$HOME/.dotfiles k r REPLY
  local -a dirs=("$src"/*/*/*(N/)) f keys reply
  local -A paths pinned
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
  _cs_pins
  for k in $reply; do
    [[ -n $paths[$k] ]] || continue
    pinned[$k]=1
    print -r -- "$k"$'\t'"${k:t}"$'\t'"$paths[$k]"$'\t'1
  done
  for k in $keys; do
    [[ -z $pinned[$k] ]] && print -r -- "$k"$'\t'"${k:t}"$'\t'"$paths[$k]"$'\t'0
  done
  return 0
}

# cs --list sessions: the saved sessions that cs --here lists for the current
# folder, newest first, one line each with tab-separated fields: kind (r, x or
# a), target, tool (claude, codex or agy), the profile that owns it as cs --list
# profiles names it, age, folder and title.
_cs_list_sessions() {
  emulate -L zsh
  local r tool profile mark
  local -a f
  local -A dot brand
  _cs_dots
  for r in ${(0)"$(_cs_rows "$PWD" here "" "" "$PWD" < /dev/null)"}; do
    f=("${(@ps:\t:)r}")
    case $f[1] in
      r) tool=claude profile=${f[5]:-default} mark=$dot[Claude] ;;
      x) tool=codex profile=$f[5] mark=$dot[Codex] ;;
      a) tool=agy profile=agy mark=$dot[Agy] ;;
      *) continue ;;
    esac
    print -r -- "$f[1]"$'\t'"$f[2]"$'\t'$tool$'\t'"$profile"$'\t'"$f[16]"$'\t'"$f[4]"$'\t'"${f[11]#$mark}"
  done
  return 0
}

# Fills the new folder $1 of a picker for _cs_limits and _cs_refresh: the file
# fixed with the profile $2 that a flag chose, if any, the helpers that read
# the limits, and ctl, which runs the function $3 with the folder and its own
# args. Without a callback, profile lookup only needs the flags.
# The file flag keeps that home listed, also when it is not logged in,
# after tab has replaced the file fixed. fzf runs each key in a new process,
# which has no function of this shell, so ctl loads the functions of this cs,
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
  [[ $1 == (codex|codex-reserve|agy) && ! -e $HOME/.claude-$1 ]] || return 1
  [[ $1 != codex-reserve ]] || _cs_codex_reserve_ready || return 1
  (( ${+commands[${1%-reserve}]} ))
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
      { print -u2 "cs: $to differs from $from: resume it with the profile that owns it"; return 1; }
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

# Records for cs, after the folder, the layout, the extra branch data and a
# config home that is not ~/.claude or ~/.claude-<name>, or an empty arg: kind,
# target, empty display text, folder, account, then the fields that _cs_trow
# lists, which _cs_view makes into the table. Kind c is a
# checkout with its changed files and commits ahead and behind, the one with
# the latest session first; s is a session open in herdr, the ones that
# wait for you first; r, x and a are recent Claude, Codex and agy
# sessions, in a muted color, so that they do not compete with them;
# p, only in the tree layout, is a repo folder. The target is the checkout, the
# herdr pane, the transcript, the Codex thread ID, the agy ID or the repo folder.
# _cs_tree gives the tree order. The repos layout only needs that order
# and the checkout paths. The layout here, for cs --here, takes any
# folder as src and itself as the one checkout, and lists only the r, x and a
# rows of sessions in that folder.
# Transcripts are an internal format: read only the folder, entrypoint, titles
# and prompts, so a format change hides a row or a title but breaks no resume.
_cs_rows() {
  emulate -L zsh
  # Control characters in a path could split a snapshot field or an open row ID.
  set -- "$1" "$2" "$3" "$4" "${(@)${@[5,-1]}:#*[[:cntrl:]]*}"
  (( $# > 4 )) || return 0
  local -i codexfd=0 reservefd=0 agyfd=0 gitfd=0
  {
    # The bounded queries overlap the independent Claude and Git scans.
    local REPLY
    # The readers of here keep only the sessions of the folder itself, which
    # need not be a Git checkout, before their limit of 30.
    local -a exact
    [[ $2 == here ]] && exact=(--exact)
    _cs_python
    if (( ${+commands[python3]} && ${+commands[codex]} )); then
      local reader=${functions_source[_cs_rows]:a:h}/cs-codex.py
      exec {codexfd}< <(command "$REPLY" -IS "$reader" $exact "${@[5,-1]}")
      if _cs_codex_reserve_ready; then
        exec {reservefd}< <(CODEX_HOME=$HOME/.codex-reserve command "$REPLY" -IS "$reader" $exact "${@[5,-1]}")
      fi
    fi
    if (( ${+commands[python3]} && ${+commands[agy]} )); then
      exec {agyfd}< <(command "$REPLY" -IS "${functions_source[_cs_rows]:a:h}/cs-agy.py" $exact "${@[5,-1]}")
    fi
    if [[ $2 == (tree|flat) ]]; then
      exec {gitfd}< <(_cs_git "$3" "${@[5,-1]}")
    fi
    _cs_snapshot "$@"
  } always {
    (( gitfd )) && exec {gitfd}<&-
    (( codexfd )) && exec {codexfd}<&-
    (( reservefd )) && exec {reservefd}<&-
    (( agyfd )) && exec {agyfd}<&-
  }
}

# Bound each Git pass to 16 checkouts. Read status in blocks, since a dirty
# checkout can fill its pipe. Only its summary has to wait for the other scans.
_cs_git_scan() {
  local query=$1 d
  shift
  local -a fds args st ab note
  local -i i fd n=0
  for (( i = 1; i <= $#; i++ )); do
    while (( n < $# && n < i + 15 )); do
      d=${@[++n]}
      case $query in
        status) args=(status --porcelain=v2 --branch) ;;
        base) args=(symbolic-ref -q --short refs/remotes/origin/HEAD) ;;
        compare) args=(rev-list --left-right --count "$base[${d:h}]...HEAD") ;;
      esac
      # A status refresh must not take index.lock from a concurrent commit.
      exec {fd}< <(git --no-optional-locks -C "$d" "${args[@]}" 2>/dev/null)
      fds[n]=$fd
    done
    d=${@[i]}
    fd=$fds[i]
    case $query in
      status)
        st=(${(f)"$(</dev/fd/$fd)"})
        ab=(${=${${(M)st:#\# branch.ab *}#\# branch.ab }})
        note=(${${st:#\#*}:+±${#${st:#\#*}}})
        (( ${ab[1]#+} )) && note+=("↑${ab[1]#+}")
        (( ${ab[2]#-} )) && note+=("↓${ab[2]#-}")
        notes[$d]="$note"
        heads[$d]=${${(M)st:#\# branch.head *}#\# branch.head }
        if (( details )) && [[ -n $heads[$d] ]]; then
          : ${repos[${d:h}]:=$d}
          upstream[$d]=${${(M)st:#\# branch.upstream *}#\# branch.upstream }
          (( $#ab )) && tracked[$d]=1
        fi ;;
      base) base[${d:h}]=$(</dev/fd/$fd) ;;
      compare) counts[$d]=$(</dev/fd/$fd) ;;
    esac
    exec {fd}<&-
  done
}

# This process owns all checkout pipes. Only its one output pipe reaches cs.
_cs_git() {
  local -a info=(${=1}) branches lr note
  shift
  local -i details=$(( ${info[(Ie)base]} + ${info[(Ie)merged]} ))
  local -A heads notes repos base upstream tracked counts
  local d k s up
  _cs_git_scan status "$@"
  if (( details )); then
    # All worktrees of a repo share origin/HEAD. Query one live checkout.
    _cs_git_scan base "${(@v)repos}"
    for d; do
      k=${d:h}
      [[ -n $heads[$d] && -n $base[$k] && $heads[$d] != ${base[$k]#*/} ]] && branches+=("$d")
    done
    _cs_git_scan compare "${branches[@]}"
    for d in $branches; do
      k=${d:h}
      # lr: the commits behind, then ahead of, the default branch.
      lr=(${=counts[$d]})
      note=()
      if (( ${info[(Ie)base]} )); then
        s=
        (( lr[2] )) && s+=" +$lr[2]"
        (( lr[1] )) && s+=" -$lr[1]"
        [[ -n $s ]] && note+=("${base[$k]#*/}$s")
      fi
      # A new branch may track the default branch without ever being pushed.
      up=$upstream[$d]
      if (( ${info[(Ie)merged]} )) && [[ -n $up && $up != $base[$k] ]]; then
        if (( $#lr == 2 && ! lr[2] && lr[1] )); then note+=(merged)
        elif [[ -z $tracked[$d] ]]; then note+=(gone)
        fi
      fi
      (( $#note )) && notes[$d]+="${notes[$d]:+ }$note"
    done
  fi
  for d; printf '%s\t%s\n' "$heads[$d]" "$notes[$d]"
}

# The desktop window owns the tabs. Only hc knows each terminal's current
# folder. Join by terminal address to exclude remote and detached sessions.
_cs_live() {
  local desktop
  if [[ -n ${HC_TERMINAL_ID-} && -z ${HERDR_ENV-} ]]; then
    (( ${+commands[hc]} && ${+commands[herdr-app]} )) || return 0
    desktop=1
  elif (( ! ${+commands[herdr]} )); then return 0; fi
  {
    if [[ -n $desktop ]]; then hc ls --json && herdr-app ls
    else herdr agent list; fi
  } 2>/dev/null | jq -sr --arg src "$1/" --arg self "${HC_TERMINAL_ID-}" '
    def desktop:
      INDEX(.[0].terminals[]? | select(.state == "live"); .address) as $live
      | .[1].spaces[]? | select(.machine == null) | .tabs[]? as $tab
      | $tab.terminals[]? | .terminal as $id | $live[$id] as $t
      | select($t and $id != $self and ($id | test("^t[a-z0-9]+$")))
      | select(.app or .status or $t.status)
      | {pane_id: $id, cwd: $t.cwd, agent_status: (.status // $t.status),
         terminal_title_stripped: (.name // $tab.name // $id), agent: (.app // $t.agent)};
    [(if length == 2 then desktop else .[0].result.agents[]? end)
      | select((.cwd // "") | startswith($src) and (test("[[:cntrl:]]") | not))]
    | sort_by({blocked: 0, done: 1, working: 2, idle: 3}[.agent_status // ""] // 4)
    | .[] | [.pane_id, (.cwd | ltrimstr($src)), .agent_status, .terminal_title_stripped,
        ({claude:"Claude", "claude-code":"Claude", codex:"Codex", agy:"Agy", antigravity:"Agy"}[.agent // ""] // "")]
      | map((. // "") | gsub("[[:cntrl:]]"; " ")) | join("\t")'
}

_cs_snapshot() {
  # Slice Claude titles by character even in a shell with the C locale.
  local LC_ALL=C.UTF-8
  zmodload -F zsh/stat b:zstat
  zmodload zsh/datetime
  local src=$1 layout=$2 home=$4 r d t k title acct age mark kind saved head note REPLY
  local -i i fd
  shift 4
  # The layout here, of cs --here, has only the saved sessions of the folder src
  # itself, which can be anywhere, and no live pane: it runs without herdr.
  local within=${(b)src}/'*'
  [[ $layout == here ]] && within=${(b)src}
  local -A folder entry custom ai asked checkouts used rank heads notes dot brand
  local -a sessions files picked recent running records bodies kids f g mtime parts order
  _cs_dots
  if [[ $layout != here ]] && (( ${+commands[jq]} )); then
    sessions=(${(f)"$(_cs_live "$src")"})
  fi
  if [[ $layout != repos ]] && (( ${+commands[jq]} )); then
    # Each running session has a sessions/<pid>.json in its config home. jq parses
    # each file alone, as it stops at the first of its input files that does not
    # parse, and a file can be half written or gone.
    records=($HOME/.claude(|-*)/sessions/*.json(N))
    [[ -n $home ]] && records+=($home/sessions/*.json(N))
    for r in $records; do bodies+=("$(<$r)"); done 2>/dev/null
    (( $#bodies )) &&
      for r in ${(f)"$(print -rN -- $bodies | jq -Rsr 'split("\u0000")[] | (fromjson | "\(.pid) \(.sessionId)")?' 2>/dev/null)"}; do
        [[ ${r%% *} == <1-> ]] && kill -0 ${r%% *} 2>/dev/null && running+=(${r#* })
      done
  fi
  # The 30 latest sessions over all config homes that do not run, as the /resume
  # picker lists them: no claude -p or SDK session, none without a prompt. The
  # title is your last name for it, else its last AI title, else its last prompt.
  # Batch the headers to stay below the argument limit even with long paths.
  # awk keeps only the match of each file and key that the loop uses, as a zsh
  # loop over thousands of matches is slower than the rg. Claude Code names the
  # folder of a project for its path with - for each character outside a-z, A-Z
  # and 0-9, where [:alnum:] would keep a letter such as é.
  local slug=${src//[^a-zA-Z0-9]/-} projects
  # The projects of each folder under src, or of src alone for here.
  projects=$slug-'*'
  [[ $layout == here ]] && projects=$slug
  files=($HOME/.claude(|-*)/projects/${~projects}/*.jsonl(N.om))
  # A glob sorts only its own files, so sort again with those of the other home.
  if [[ -n $home ]]; then
    files+=($home/projects/${~projects}/*.jsonl(N.))
    parts=()
    for t in $files; do
      zstat -A mtime +mtime -- $t 2>/dev/null || continue
      parts+=("$mtime[1] $t")
    done
    files=(${(u)${${(On)parts}#* }})
  fi
  (( $#files && ${+commands[rg]} && ${+commands[jq]} )) || files=()
  local -a matches=(-o --with-filename --no-line-number --field-match-separator $'\t') escaped
  local json_string='"(\\.|[^"\\])*"'
  for (( i = 1; i <= $#files; i += 128 )); do
    for r in ${(f)"$(rg -m3 $matches '"(cwd|entrypoint)":'$json_string $files[i,i+127] |
      awk -F '\t' '{ k = $1 FS substr($2, 2, 3) } !(k in seen) { seen[k]; print }')"}; do
      t=${r%%$'\t'*}
      r=${r#*$'\t'}
      case $r in
        \"cwd*\\*) escaped+=("$t"$'\t'"${r#*:}") ;;
        \"cwd*) : ${folder[$t]:=${${r#*\":\"}%\"}} ;;
        *) : ${entry[$t]:=${${r#*\":\"}%\"}} ;;
      esac
    done
  done
  # Decode escaped paths in one pass. Control characters would split a row.
  if (( $#escaped )); then
    for r in ${(f)"$(print -rl -- $escaped | jq -Rr '
      split("\t") as [$file, $cwd] | $cwd | fromjson? |
      select(test("[[:cntrl:]]") | not) | "\($file)\t\(.)"')"}; do
      folder[${r%%$'\t'*}]=${r#*$'\t'}
    done
  fi
  # The transcripts already descend by mtime, so stat only the newest
  # transcript of each repo and checkout, whether or not it can resume.
  for d; checkouts[$d]=1
  for t in $files; do
    [[ $folder[$t] == $src/* ]] || continue
    parts=(${(s:/:)${folder[$t]#$src/}})
    k=$src/${(j:/:)parts[1,2]}
    d=$src/${(j:/:)parts[1,3]}
    [[ -n $checkouts[$d] ]] || d=
    [[ -n $used[$k] && ( -z $d || -n $used[$d] ) ]] && continue
    zstat -A mtime +mtime -- $t 2>/dev/null || continue
    [[ -n $d ]] && : ${used[$d]:=$mtime[1]}
    : ${used[$k]:=$mtime[1]}
  done
  # Repo order depends on transcript dates, never on the text of a prompt.
  [[ $layout == repos ]] && files=()
  for t in $files; do
    (( $#picked < 60 )) || break
    (( ${running[(Ie)${t:t:r}]} )) && continue
    [[ $entry[$t] != sdk* && $folder[$t] == ${~within} && -d $folder[$t] ]] && picked+=($t)
  done
  # Titles can be anywhere in a large transcript. Read the first 30, then
  # small batches only if a file vanished or lacked a title and prompt.
  local -a batch
  local -i need
  while (( $#picked && $#recent < 30 )); do
    need=$(( 30 - $#recent ))
    (( need < 8 )) && need=8
    batch=($picked[1,need])
    shift $#batch picked
    for r in ${(f)"$(rg $matches '"(customTitle|aiTitle|lastPrompt)":'$json_string $batch |
      awk -F '\t' '{ last[$1 FS substr($2, 2, 3)] = $0 } END { for (k in last) print last[k] }')"}; do
      t=${r%%$'\t'*}
      r=${r#*$'\t'}
      case $r in
        \"customTitle*) custom[$t]=${${r#*\":\"}%\"} ;;
        \"aiTitle*) ai[$t]=${${r#*\":\"}%\"} ;;
        *) asked[$t]=${${r#*\":\"}%\"} ;;
      esac
    done
    for t in $batch; do
      (( $#recent < 30 )) || break
      title=${custom[$t]:-${ai[$t]:-$asked[$t]}}
      [[ -n $title ]] || continue
      title=${${title//\\n/ }//\\\"/\"}
      _cs_acct ${t%/projects/*}
      acct=$REPLY
      zstat -A mtime +mtime -- $t 2>/dev/null || continue
      recent+=("$mtime[1] r"$'\t'"$t"$'\t'"$folder[$t]"$'\t'"$acct"$'\t'"${title[1,100]}")
    done
  done
  if (( gitfd )); then
    for d; do
      IFS=$'\t' read -ru $gitfd head note
      heads[$d]=$head
      notes[$d]=$note
    done
  fi

  for kind fd acct in x $codexfd codex x $reservefd codex-reserve a $agyfd ""; do
    (( fd )) || continue
    # Read the whole pipe without asking zsh's read -d to change the
    # terminal mode from fzf's background discovery process.
    saved=$(</dev/fd/$fd)
    i=0
    for r in ${(f)saved}; do
      f=("${(@ps:\t:)r}")
      if [[ $layout == here ]]; then
        # Its readers list only the folder itself (--exact), which can be any
        # folder, so it has no worktree to check.
        k=$src d=$src
      else
        parts=(${(s:/:)${f[2]#$src/}})
        k=$src/${(j:/:)parts[1,2]}
        d=$src/${(j:/:)parts[1,3]}
        # A stale worktree can still have a .git file. The repo popup has no
        # Git column, so check only folders with an agy session, once each.
        if [[ $kind == a && $layout == repos && -z ${heads[$d]+x} ]]; then
          heads[$d]=$(git --no-optional-locks -C "$d" rev-parse --show-toplevel 2>/dev/null)
        fi
        [[ $kind == a && -z $heads[$d] ]] && continue
      fi
      (( ++i <= 30 )) || break
      [[ $layout == repos ]] || recent+=("$f[3] $kind"$'\t'"$f[1]"$'\t'"$f[2]"$'\t'"$acct"$'\t'"$f[4]")
      if [[ -n $checkouts[$d] ]] && (( ! ${+used[$d]} || f[3] > used[$d] )); then
        used[$d]=$f[3]
      fi
      (( ! ${+used[$k]} || f[3] > used[$k] )) && used[$k]=$f[3]
    done
  done
  # Rank distinct timestamps, so the path breaks ties and waiting repos can
  # still take rank 0.
  i=0
  for t in ${(On-u)${(v)used}}; rank[$t]=$(( ++i ))
  for d in ${(k)used}; used[$d]=$rank[$used[$d]]
  for d; order+=("${used[$d]:-999999} $d")
  set -- ${${(on)order}#* }
  # One row for each session: kind, target, status, path under
  # ~/.local/src, title, folder, account, age.
  for r in $sessions; do
    f=("${(@ps:\t:)r}")
    title=$f[4]
    [[ -n $f[5] ]] && title=$dot[$f[5]]$title
    g=(s "$f[1]" "$f[3]" "$f[2]" "$title" "$src/$f[2]" "")
    kids+=("${(pj:\t:)g}")
  done
  for r in ${(On)recent}; do
    f=("${(@ps:\t:)${r#* }}")
    mark=$dot[Claude]
    [[ $f[1] == x ]] && mark=$dot[Codex]
    [[ $f[1] == a ]] && mark=$dot[Agy]
    (( age = EPOCHSECONDS - ${r%% *} ))
    if (( age < 3600 )); then age="$(( age / 60 ))m"
    elif (( age < 86400 )); then age="$(( age / 3600 ))h"
    else age="$(( age / 86400 ))d"; fi
    # The path is empty for a session of here, which is in src itself.
    g=("$f[1]" "$f[2]" "resume" "${${f[3]#$src}#/}" "$mark$f[5]" "$f[3]" "$f[4]" "$age")
    kids+=("${(pj:\t:)g}")
  done

  [[ $layout == (tree|repos) ]] && { _cs_tree "$@"; return; }
  # The flat layout: each checkout, then each session, none with parents. Here
  # has only the sessions.
  if [[ $layout != here ]]; then
    for d; printf '%s\t%s\t\t%s\t\t\t\t\t0\tr\t%s\t%s\t+ new\t\t%s\t\t\t%s\0' c "$d" "$d" \
      "${d:h:t}" "${heads[$d]:-${d:t}}" "$notes[$d]" "${d#$src/}"
  fi
  for r in $kids; _cs_srow "" 0 "${(@ps:\t:)r}"
}

# The tree layout of the snapshot, after its checkouts. It reads src, kids,
# heads and notes and updates used in its caller. It writes records, and
# _cs_view makes the table from them. Each repo comes in order: first the repos
# with a session that waits for you (blocked or done), then the one with the
# latest session, then by name; _cs_view puts the pinned repos above them all.
# Under it, the sessions in its folder, then each checkout, the primary clone
# first, with the sessions in it. A repo with one
# checkout and no session of its own is one row. A checkout shows its branch,
# and ⚠ with the folder when the branch does not match the folder name. A repo
# opens to its checkouts and its own sessions, and a checkout to its sessions.
_cs_tree() {
  emulate -L zsh
  local d k c r repo
  local -A names branches groups waits
  local -a repos order ds f parts
  # Group checkouts and sessions once, using the same NUL separator as the snapshot.
  for d; do
    k=${${d:h}#$src/}
    names[$d]=${heads[$d]:-${d:t}}
    [[ ${names[$d]//\//-} == ${d:t} ]] || names[$d]+=" ⚠ ${d:t}"
    if [[ -d $d/.git ]]; then branches[$k]=$d$'\0'$branches[$k]
    else branches[$k]+=$d$'\0'; fi
    repos+=($k)
  done
  for r in $kids; do
    f=("${(@ps:\t:)r}")
    parts=(${(s:/:)f[4]})
    repo=${(j:/:)parts[1,2]}
    k=${(j:/:)parts[1,3]}
    [[ -n $names[$src/$k] ]] || k=$repo
    groups[$k]+=$r$'\0'
    repos+=($repo)
    [[ $f[1] == s && $f[3] == (blocked|done) ]] || continue
    used[$src/$repo]=0
    for c in $k $repo; do
      [[ $waits[$c] == blocked ]] || waits[$c]=$f[3]
    done
  done
  for k in ${(u)repos}; order+=("${used[$src/$k]:-999999} $k")
  for k in ${${(on)order}#* }; do
    ds=(${(0)branches[$k]})
    if (( $#ds == 1 )) && [[ -z $groups[$k] ]]; then
      d=$ds[1]
      _cs_trow c "$d" r "${k:t}" "$names[$d]" "$notes[$d]" "${d#$src/}" "${d#$src/}" 0 ""
      continue
    fi
    _cs_trow p "$src/$k" r "${k:t}" "" "" "$k" "$k" 0 ""
    for d in $ds; _cs_trow c "$d" b "$names[$d]" "" "$notes[$d]" "${d#$src/}" "${d#$src/}" 1 "$k"
  done
}

# The record of a repo or checkout row, then of the session rows of its group:
# $1 kind, $2 folder, $3 style (r repo, b branch), $4 name, $5 branch after a
# repo name, $6 note, $7 path, $8 id, which is also the group, $9 depth, $10 the
# ids of its parents, joined by |. It reads groups and waits from
# its callers. After the fields of _cs_rows, with an empty display field, come
# the id, parents, 1 for a row with rows under it, depth, style, name, branch,
# status, a reserved field, note, age, account and path. The status of a repo or
# checkout is the most urgent session under it, which shows while it is closed.
_cs_trow() {
  emulate -L zsh
  local r has w=$waits[$8]
  local -a rows=(${(0)groups[$8]})
  [[ $1 == p || $#rows -gt 0 ]] && has=1
  printf '%s\t%s\t\t%s\t\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t\t%s\t\t\t%s\0' "$1" "$2" "$2" \
    "$8" "${10}" "$has" "$9" "$3" "$4" "$5" "$w" "$6" "$7"
  for r in $rows; _cs_srow "${10:+${10}|}$8" $(( $9 + 1 )) "${(@ps:\t:)r}"
}

# The record of a session row: $1 the ids of its parents, $2 its depth, then the
# fields of a session row of _cs_rows.
_cs_srow() {
  emulate -L zsh
  # The logo identifies Codex. Its main account shows as empty, as the
  # default Claude home does, and codex-reserve as reserve.
  local account=${(D)9}
  [[ $3 == x ]] && account=${${9#codex}#-}
  printf '%s\t%s\t\t%s\t%s\t\t%s\t\t%s\ts\t%s\t\t%s\t\t\t%s\t%s\t%s\0' "$3" "$4" "$8" "$9" \
    "$1" "$2" "$7" "$5" "${10}" "$account" "$6"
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

# Saves the limits of each logged-in home to the file limits of the folder $1,
# one line for each, by name: name, percent and reset time of the session, then
# of the week, then the time the value was saved, in seconds. The home named in
# the file flag of $1 joins them, with empty values if it is not logged in. What
# is missing or has another shape is empty, and so is a value saved for another
# account: the key is internal to Claude Code, so no shape of it may stop cs. The
# Codex and agy rows come last. The agy row holds five more fields for its
# Claude/GPT pool, keeping just one tab stop. Replace the file atomically.
_cs_limits() {
  emulate -L zsh
  local reader=${2:-$1/cs-limits.py}
  local h j r REPLY flag empty=$'\t\t\t\t'
  local -a files rows agents names bodies cache
  local -A cached seen
  local -i fd=0 reservefd=0 stream
  local prog='
    def win: if type == "object" and (.utilization | type) == "number"
      then [(.utilization | [., 0] | max | [., 100] | min | floor),
        (try (.resets_at | sub("\\.[0-9]+"; "") | sub("\\+00:00$"; "Z") | fromdateiso8601) catch "")]
      else ["", ""] end;
    split("\u0000") | to_entries[] | (.key + 1) as $n | .value | fromjson? | objects
    | (try .oauthAccount.accountUuid catch null) as $id
    | select($id | type == "string" and . != "")
    | (.cachedUsageUtilization | try .accountUuid catch null) as $saved
    | (if $saved == null or $saved == $id then .cachedUsageUtilization else null end) as $c
    | [$n, ($c | try .utilization.five_hour catch null | win),
       ($c | try .utilization.seven_day catch null | win),
       ($c | try (.fetchedAtMs | if type == "number" then . / 1000 | floor else "" end) catch "")]
    | flatten | @tsv'
  [[ -e $1/flag ]] && flag=$(<$1/flag)
  # An agent flag selects its row without moving it ahead of Claude profiles.
  _cs_agent "$flag" && flag=
  for h in codex codex-reserve agy; do _cs_agent $h && agents+=($h); done
  cache=(${XDG_CACHE_HOME:-$HOME/.cache}/cs-limits/*.json(N.[1]))
  if (( $#agents && $#cache && ${+commands[python3]} )) && [[ -f $reader ]]; then
    _cs_python
    exec {fd}< <(command "$REPLY" -IS $reader read 2>/dev/null)
    if (( ${agents[(Ie)codex-reserve]} )); then
      exec {reservefd}< <(CODEX_HOME=$HOME/.codex-reserve command "$REPLY" -IS $reader read 2>/dev/null)
    fi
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
  for stream in $fd $reservefd; do
    (( stream )) || continue
    for r in ${(f)"$(</dev/fd/$stream)"}; do
      h=${r%%$'\t'*}
      if (( stream == reservefd )); then
        [[ $h == codex ]] || continue
        h=codex-reserve
      fi
      r=${r//$'\t'-/$'\t'}
      cached[$h]=${r#*$'\t'}
    done
    exec {stream}<&-
  done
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
_cs_fields() {
  zmodload zsh/datetime
  local expired=0
  f=("${(@ps:\t:)1}")
  if [[ -z $f[1] ]] || _cs_agent "$f[1]"; then expired=; fi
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

# The prompt in REPLY for the folder $1 of cs, from its files and the size of fzf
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

# Gets live limits for each listed home of the folder $1 of cs whose saved value
# is older than 5 minutes or missing, one claude for each home at once: print
# mode /usage costs no turn or API time and saves the value that _cs_limits reads.
# No home is tried twice in 5 minutes, as the fetch can be rate limited and cs
# opens in each new herdr pane: a stamp file for each home, touched before the
# run, holds the time of the last attempt, and also stops two panes from
# fetching at once. The Codex and agy helpers throttle their own requests.
# Runs that end, or that the 20 second limit stops, then
# update the limits, and through its socket fzf moves the preselection and
# redraws only the preview and the prompt, so its cursor, query and list stay.
# The preselection moves only with the prompt that shows it, so with no redraw
# Enter still starts the profile shown. A failed run leaves the saved value, and
# with no curl the new one shows at the next open. cs stops this job with a TERM; the trap only sets a
# flag, so that each claude already started is in pids and is stopped too, with
# a KILL 2 seconds later for one that ignores the TERM.
_cs_refresh() {
  emulate -L zsh
  zmodload zsh/datetime zsh/zselect 2>/dev/null || return 0
  zmodload -F zsh/stat b:zstat 2>/dev/null || return 0
  local dir=$1 cache=${XDG_CACHE_HOME:-$HOME/.cache}/cs line name stamp pid sig previous REPLY
  local -a f mtime run pids live
  local -i stop redraw deadline
  trap 'stop=1' TERM HUP INT
  mkdir -p -- $cache && builtin cd -q -- $cache || return 0
  for line in ${(f)"$(<$dir/limits)"}; do
    (( stop )) && break
    f=("${(@ps:\t:)line}")
    name=$f[1]
    if _cs_agent "$name"; then
      # Both agy pools come from one read. Even if only the second has
      # data, a fresh cache needs no helper to check the attempt stamp.
      local fetched=${f[6]:-$f[11]}
      [[ -n $fetched ]] && (( EPOCHSECONDS - fetched < 300 )) && continue
      if (( ${+commands[python3]} )) && [[ -f $dir/cs-limits.py ]]; then
        _cs_python
        run=()
        [[ $name == codex-reserve ]] && run=(env "CODEX_HOME=$HOME/.codex-reserve")
        command $run "$REPLY" -IS $dir/cs-limits.py refresh ${name%-reserve} &
        pids+=($!)
      fi
      continue
    fi
    [[ -n $f[6] ]] && (( EPOCHSECONDS - f[6] <= 300 )) && continue
    stamp=$cache/${name//\//%}
    zstat -A mtime +mtime -- $stamp 2>/dev/null && (( EPOCHSECONDS - mtime[1] < 300 )) && continue
    touch -- $stamp || continue
    # As Enter does: the default home needs the variable unset, not set to ~/.claude.
    case $name in
      default) run=(env -u CLAUDE_CONFIG_DIR) ;;
      /*) run=(env "CLAUDE_CONFIG_DIR=$name") ;;
      *) run=(env "CLAUDE_CONFIG_DIR=$HOME/.claude-$name") ;;
    esac
    # Run from the cache folder, which has no project settings or hooks. Claude
    # Code keeps a folder in the home for each path it runs in, so the path stays.
    [[ -n ${CS_STANDALONE-} ]] || run+=("CLAUDE_CODE_PLUGIN_CACHE_DIR=$HOME/.claude/plugins")
    $run claude -p /usage --output-format json \
      --no-session-persistence --model haiku --max-turns 1 --strict-mcp-config \
      --mcp-config '{"mcpServers":{}}' --setting-sources project &
    pids+=($!)
  done
  (( $#pids )) || return 0
  deadline=$(( EPOCHSECONDS + 20 ))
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
    if (( $#live < $#pids && ! stop && ${+commands[curl]} )); then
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
    : > $dir/ended
    zselect -t 200
    kill -KILL $pids 2>/dev/null
  fi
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
# every row when $2 is all, as cs --here has no destination to show.
# In compact mode the usage belongs to the tool and home Enter will use. The pane
# and the preview must agree on their count or scrolling moves the wrong rows.
# Only the preview splits out the second agy pool, with an empty selection id.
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
        _cs_agent "$REPLY" || { limits=("${(C)REPLY}"); return; } ;;
    esac
    limits=(${(M)limits:#"$REPLY"$'\t'*})
    [[ -n $REPLY && $#limits -gt 0 ]] || limits=("${REPLY:-Claude}")
    [[ $REPLY == agy && $2 -ge 7 ]] || other=
  fi
  [[ -z $other ]] || limits+=("$other")
}

# The cells of the limits line $1 for the row kind $2, as the limits block and
# cs --list profiles show them, into the locals of the caller: f from
# _cs_fields; shown, the name; tool, Claude, Codex or Agy, empty for the second
# pool of agy; and in REPLY the reset of the window with the higher percent,
# the week when they are equal, or - with none. A one-field line in the preview
# of a Codex or agy session belongs to its tool, also when _cs_limit_rows names
# a tool that cs cannot start.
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
# of cs come the kind, target, working folder, session owner and PR setting.
_cs_details() {
  emulate -L zsh
  local dir=$1 kind=$2 target=$3 folder=$4 title action tool=Claude key=Enter REPLY r
  local -a fields
  local -A dot brand logo
  local text dim bold accent th amber green rose reset
  _cs_palette
  _cs_dots
  _cs_limits_block "$dir" "$kind"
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
# the folder $1 of cs: side is 1 for the preview beside the list in a wide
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
  local -i C H L side n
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
  (( $#limits )) && REPLY+=,noinfo,~$(( $#limits + 1 ))
  return 0
}

# The longest key hints that fit the list in REPLY: layout, folder of cs and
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
  [[ -z ${CS_RENDERER-} && ${dir:t} == dot_zshrc.d ]] && renderer=${dir:h}/cs-view/target/release/cs-view
  # Both installers replace the executable. Keep the old inode so macOS
  # need not check a new copy on every open. TMPDIR can be on another volume.
  if [[ -x $renderer ]]; then
    command ln -- "${renderer:A}" "$1/cs-view" 2>/dev/null && return 0
    command cp -L -- "$renderer" "$1/cs-view" && return 0
  fi
  if [[ -n ${CS_STANDALONE-} ]]; then
    print -u2 "cs: cannot use $renderer. Run ./install.sh in the setup repo."
  else
    print -u2 "cs: cannot use $renderer. Run 'just cs-build' in the dotfiles repo."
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

# The file of pinned repos, in REPLY, and its repos, in reply: one <owner>/<repo>
# of ~/.local/src a line, in the order they show. The file can be edited by
# hand, so spaces and carriage returns go, and so do empty and repeated lines.
_cs_pins() {
  REPLY=${XDG_STATE_HOME:-$HOME/.local/state}/cs/pins
  reply=()
  [[ -r $REPLY ]] && reply=(${(u)${${(f)"$(<$REPLY)"}//[[:space:]]/}:#})
}

# One key or event of cs, in the folder $1 of cs, whose rows file holds all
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
# change-prompt comes last, in its colon form, so that a name can hold ) or +.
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
      local -i room=${FZF_PREVIEW_LINES:-1}
      _cs_limit_rows $dir $room "$3" "$6"
      (( $#limits )) && (( room -= $#limits + 1 ))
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
        _cs_hint "$(<$dir/layout)" $dir "$3"
        acts+=("change-footer($REPLY)")
        _cs_prompt "$dir" "$3" "$4"
        acts+=("change-prompt:$REPLY")
      fi
      print -r -- "${(j:+:)acts}" ;;
    preview)
      if [[ -e $dir/nopane ]]; then command rm -f -- $dir/nopane; else : > $dir/nopane; fi
      if [[ -e $dir/loading ]]; then : > $dir/redraw; return; fi ;&
    resize)
      _cs_pane $dir $FZF_MATCH_COUNT "" "$3" "$4"
      print -r -- "$REPLY" > $dir/pane
      acts+=("change-preview-window($REPLY)")
      _cs_hint "$(<$dir/layout)" $dir "$3"
      acts+=("change-footer($REPLY)" "$reload" clear-screen)
      _cs_prompt "$dir" "$3" "$4"
      print -r -- "${(j:+:)acts}+change-prompt:$REPLY" ;;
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
      _cs_hint "$(<$dir/layout)" $dir "$3"
      acts+=("change-footer($REPLY)")
      _cs_prompt "$dir" "$3" "$4"
      acts+=("change-prompt:$REPLY")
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
      _cs_pins
      mkdir -p -- ${REPLY:h} || return 0
      f=($reply)
      if (( ${f[(Ie)$3]} )); then f=(${f:#${(b)3}}); else f+=("$3"); fi
      print -rl -- $f > $REPLY.$$ && command mv -f -- $REPLY.$$ $REPLY || return 1
      print -rl -- $f > $dir/pins || return 1
      print -r -- "track-current+$reload" ;;
  esac
}

if [[ $ZSH_EVAL_CONTEXT == toplevel ]]; then
  case $1 in
    profiles) _cs_list_profiles "$2" ;;
    repos) _cs_list_repos ;;
    sessions) _cs_list_sessions ;;
    copy) _cs_copy "$2" "$3" ;;
    prepare) shift; _cs_feed "$@" ;;
    cleanup) _cs_stop "$2" ;;
    *) print -u2 "cs: unknown data request"; exit 1 ;;
  esac
fi

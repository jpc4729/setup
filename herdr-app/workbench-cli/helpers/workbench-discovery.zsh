# Bound each Git pass to 16 checkouts. Read status in blocks, since a dirty
# checkout can fill its pipe. Only its summary has to wait for the other scans.
_workbench_git_scan() {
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

# This process owns all checkout pipes. Only its one output pipe reaches workbench.
_workbench_git() {
  local -a info=(${=1}) branches lr note
  shift
  local -i details=$(( ${info[(Ie)base]} + ${info[(Ie)merged]} ))
  local -A heads notes repos base upstream tracked counts
  local d k s up
  _workbench_git_scan status "$@"
  if (( details )); then
    # All worktrees of a repo share origin/HEAD. Query one live checkout.
    _workbench_git_scan base "${(@v)repos}"
    for d; do
      k=${d:h}
      [[ -n $heads[$d] && -n $base[$k] && $heads[$d] != ${base[$k]#*/} ]] && branches+=("$d")
    done
    _workbench_git_scan compare "${branches[@]}"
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

# The tree layout of the snapshot, after its checkouts. It reads src, kids,
# heads and notes and updates used in its caller. For the repos layout it
# writes only the first checkout path of each repo. Otherwise it writes records, and
# _workbench_view makes the table from them. Each repo comes in order: first the repos
# with a session that waits for you (blocked or done), then the one with the
# latest session, then by name; _workbench_view puts the pinned repos above them all.
# Under it, the sessions in its folder, then each checkout, the primary clone
# first, with the sessions in it. A repo with one
# checkout and no session of its own is one row. A checkout shows its branch,
# and ⚠ with the folder when the branch does not match the folder name. A repo
# opens to its checkouts and its own sessions, and a checkout to its sessions.
_workbench_tree() {
  emulate -L zsh
  local d k c r repo
  local -A names branches groups waits
  local -a repos order ds f parts
  # Group checkouts and sessions once, using the same NUL separator as the snapshot.
  for d; do
    k=${${d:h}#$src/}
    if [[ -d $d/.git ]]; then branches[$k]=$d$'\0'$branches[$k]
    else branches[$k]+=$d$'\0'; fi
    repos+=($k)
    [[ $layout == repos ]] && continue
    names[$d]=${heads[$d]:-${d:t}}
    [[ ${names[$d]//\//-} == ${d:t} ]] || names[$d]+=" ⚠ ${d:t}"
  done
  for r in $kids; do
    f=("${(@ps:\t:)r}")
    parts=(${(s:/:)f[4]})
    repo=${(j:/:)parts[1,2]}
    if [[ $layout != repos ]]; then
      k=${(j:/:)parts[1,3]}
      [[ -n $names[$src/$k] ]] || k=$repo
      groups[$k]+=$r$'\0'
      repos+=($repo)
    fi
    [[ $f[1] == s && $f[3] == (blocked|done) ]] || continue
    used[$src/$repo]=0
    [[ $layout == repos ]] && continue
    for c in $k $repo; do
      [[ $waits[$c] == blocked ]] || waits[$c]=$f[3]
    done
  done
  for k in ${(u)repos}; order+=("${used[$src/$k]:-999999} $k")
  for k in ${${(on)order}#* }; do
    ds=(${(0)branches[$k]})
    if [[ $layout == repos ]]; then
      print -rN -- "$ds[1]"
      continue
    fi
    if (( $#ds == 1 )) && [[ -z $groups[$k] ]]; then
      d=$ds[1]
      _workbench_trow c "$d" r "${k:t}" "$names[$d]" "$notes[$d]" "${d#$src/}" "${d#$src/}" 0 ""
      continue
    fi
    _workbench_trow p "$src/$k" r "${k:t}" "" "" "$k" "$k" 0 ""
    for d in $ds; _workbench_trow c "$d" b "$names[$d]" "" "$notes[$d]" "${d#$src/}" "${d#$src/}" 1 "$k"
  done
}

# The record of a repo or checkout row, then of the session rows of its group:
# $1 kind, $2 folder, $3 style (r repo, b branch), $4 name, $5 branch after a
# repo name, $6 note, $7 path, $8 id, which is also the group, $9 depth, $10 the
# ids of its parents, joined by |. It reads groups and waits from
# its callers. After the fields of _workbench_rows, with an empty display field, come
# the id, parents, 1 for a row with rows under it, depth, style, name, branch,
# status, a reserved field, note, age, account and path. The status of a repo or
# checkout is the most urgent session under it, which shows while it is closed.
_workbench_trow() {
  emulate -L zsh
  local r has w=$waits[$8]
  local -a rows=(${(0)groups[$8]})
  [[ $1 == p || $#rows -gt 0 ]] && has=1
  printf '%s\t%s\t\t%s\t\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t\t%s\t\t\t%s\0' "$1" "$2" "$2" \
    "$8" "${10}" "$has" "$9" "$3" "$4" "$5" "$w" "$6" "$7"
  for r in $rows; _workbench_srow "${10:+${10}|}$8" $(( $9 + 1 )) "${(@ps:\t:)r}"
}

# The record of a session row: $1 the ids of its parents, $2 its depth, then the
# fields of a session row of _workbench_rows.
_workbench_srow() {
  emulate -L zsh
  # The logo identifies Codex. Show only the home suffix, empty for the
  # primary account, as for the default Claude home.
  local account=${(D)9}
  [[ $3 == x ]] && account=${${9#codex}#-}
  printf '%s\t%s\t\t%s\t%s\t\t%s\t\t%s\ts\t%s\t\t%s\t\t\t%s\t%s\t%s\0' "$3" "$4" "$8" "$9" \
    "$1" "$2" "$7" "$5" "${10}" "$account" "$6"
}

# workbench --list repos: each repo of ~/.local/src in the order of the tree of workbench,
# the pinned ones first in the order of _workbench_pins, one line each with
# tab-separated fields: <owner>/<repo>, its name, the folder to open, which is
# its primary clone or else its first checkout, and 1 when it is pinned, else
# 0. ~/.dotfiles is the primary clone of the repo of its origin, whose
# worktrees go in ~/.local/src. It comes last unless pinned, or in the place of
# that repo once ~/.local/src has a worktree of it.
_workbench_list_repos() {
  emulate -L zsh
  local src=$HOME/.local/src dots=$HOME/.dotfiles k r d REPLY
  local -a keys reply
  local -A paths pinned
  _workbench_pins || { print -u2 "workbench: cannot read $REPLY"; return 1; }
  if [[ $1 == pins ]]; then
    # Spaces needs no session ranking. Visit only pinned repos and prefer
    # the primary clone as _workbench_tree does, then the first folder by name.
    (( $#reply )) || return 0
    for k in $reply; do
      _workbench_pin_key "$k" && [[ $k != .* && $k != */.* ]] || continue
      for d in "$src/$k"/*(N/n); do
        [[ $d != *[[:cntrl:]]* ]] || continue
        [[ -z $paths[$k] || -d $d/.git ]] && paths[$k]=$d
      done
    done
  else
    for d in ${(0)"$(_workbench_rows "$src" repos "" "" "$src"/*/*/*(N/) < /dev/null)"}; do
      k=${${d#$src/}:h}
      paths[$k]=$d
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

# Read the pinned repos into reply, in display order. For a change, lock a
# sibling file before reading. The pins file itself is replaced on each write.
_workbench_pins() {
  local state=${XDG_STATE_HOME:-$HOME/.local/state}
  REPLY=$state/workbench/pins
  reply=()
  if [[ $1 == lock ]]; then
    mkdir -p -- ${REPLY:h} && : >> $REPLY.lock || return 1
    zmodload zsh/system && zsystem flock -t 2 -i .01 $REPLY.lock || return 1
    # Creating the new store first would make the installer skip the original pins.
    if [[ ! -e $REPLY && -d $state/cs && ! -d $state/cs/.workbench-pins/complete ]]; then
      print -u2 'workbench: retry after the pin upgrade finishes'
      return 1
    fi
  fi
  [[ -e $REPLY || -L $REPLY ]] || return 0
  [[ -f $REPLY && -r $REPLY ]] || return 1
  # Ignore whitespace, blank lines and duplicates in hand-edited files.
  reply=(${(u)${${(f)"$(<$REPLY)"}//[[:space:]]/}:#})
}

_workbench_pin_key() {
  [[ $1 =~ '^[^/[:space:][:cntrl:]]+/[^/[:space:][:cntrl:]]+$' &&
     $1 != (.|..)/* && $1 != */(.|..) ]]
}

# Herdr sets an explicit state. Ctrl-S toggles the current state.
_workbench_change_pin() {
  local REPLY tmp
  [[ $# == 2 ]] && _workbench_pin_key "$2" || { print -u2 'workbench: expected owner/repo'; return 1; }
  _workbench_pins lock || return 1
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

# Tab: moves the selection of the folder $1 by $2 steps through its limits
# file, which has the profiles in name order and then the agent rows, and wraps.
# The file fixed holds its ID and REPLY returns its position.
_workbench_cycle() {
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
    _workbench_chosen "$1" "$3" "$4"
    if [[ $3 == r ]]; then
      # Cycling into Codex or agy would silently resume the original account.
      while (( $#f )) && _workbench_agent "$f[-1]"; do f[-1]=(); done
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

# Validate the fold before accepting input. The selected folder already exists
# in both lists, so Enter can accept it immediately even if the pin order changes.
_workbench_fold() {
  _workbench_view "$1" > "$1/fold" || { print abort; return; }
  print -r -- "${2}reload-sync(cat ${(q)1}/fold)"
}

# Append the focused row's actions to _workbench_key's list. The colon form of
# change-prompt must come last so a profile name can contain ) or +.
_workbench_focus_actions() {
  local REPLY
  _workbench_hint "$(<$1/layout)" "$1" "$2"
  acts+=("change-footer($REPLY)" "${@:4}")
  _workbench_prompt "$1" "$2" "$3"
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
_workbench_key() {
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
        _workbench_rows "$src" "$(<$dir/layout)" "$(<$dir/info)" "$(<$dir/home)" "$src"/*/*/*(N/) < /dev/null > $dir/rows
        # Give fzf the initial rows directly. A reload of an empty stream
        # can be lost when a keystroke arrives with the load event.
        : > $dir/rendering
        FZF_COLUMNS=$3 FZF_LINES=$4 _workbench_view $dir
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
    view) _workbench_view $dir ;;
    enter)
      if [[ -e $dir/pending ]]; then print enter > $dir/pending
      else print accept-non-empty; fi ;;
    next)
      [[ -z $FZF_QUERY ]] || return 0
      [[ $3 == s ]] && target=$4
      _workbench_view $dir --next="$target" > $dir/jump || { print abort; return; }
      if [[ -s $dir/next ]]; then
        : > $dir/pending
        print -r -- "untrack-current+reload-sync(cat ${(q)dir}/jump)"
      fi ;;
    codex) [[ $3 == [cp] ]] || return 0; print -r -- 'print(ctrl-g)+accept' ;;
    read-limits) _workbench_limits $dir ;;
    refreshed) _workbench_pick $dir; _workbench_prompt "$dir" "$3" "$4"; print -r -- "refresh-preview+change-prompt:$REPLY" ;;
    details)
      local -a limits
      local -i room=${FZF_PREVIEW_LINES:-1} limit_lines
      _workbench_limit_rows $dir $room "$3" "$6"
      (( room -= limit_lines ))
      _workbench_details "$dir" "${@:3}" ;;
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
      _workbench_pane $dir "${FZF_TOTAL_COUNT:-$FZF_MATCH_COUNT}" "" "$3" "$4"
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
        _workbench_focus_actions "$dir" "$3" "$4"
      fi
      print -r -- "${(j:+:)acts}" ;;
    preview)
      if [[ -e $dir/nopane ]]; then command rm -f -- $dir/nopane; else : > $dir/nopane; fi
      if [[ -e $dir/loading ]]; then : > $dir/redraw; return; fi ;&
    resize)
      _workbench_pane $dir $FZF_MATCH_COUNT "" "$3" "$4"
      print -r -- "$REPLY" > $dir/pane
      acts+=("change-preview-window($REPLY)")
      _workbench_focus_actions "$dir" "$3" "$4" "$reload" clear-screen
      print -r -- "${(j:+:)acts}" ;;
    profile)
      _workbench_cycle "$dir" "$3" "$4" "$5" || return 0
      if [[ -e $dir/loading ]]; then _workbench_prompt $dir; print -r -- "change-prompt:$REPLY"; return; fi
      shift 1
      acts+=(refresh-preview) ;&
    focus)
      target=$(<$dir/pane)
      _workbench_pane $dir "${FZF_MATCH_COUNT:-0}" "$target" "$3" "$4"
      if [[ $REPLY != "$target" ]]; then
        print -r -- "$REPLY" > $dir/pane
        acts+=("change-preview-window($REPLY)")
        [[ $target == hidden ]] && acts+=(clear-screen)
      fi
      _workbench_focus_actions "$dir" "$3" "$4"
      print -r -- "${(j:+:)acts}" ;;
    right)
      [[ -z $FZF_QUERY ]] || { print forward-char; return; }
      [[ -n $5 ]] || return 0
      if (( ${open[(Ie)$3]} )); then print down; return; fi
      print -r -- "$3" >> $dir/open
      _workbench_fold "$dir" ;;
    left)
      [[ -z $FZF_QUERY ]] || { print backward-char; return; }
      target=$3
      [[ -n $5 ]] && (( ${open[(Ie)$3]} )) || target=${4##*\|}
      [[ -n $target ]] || return 0
      local -A positions=(${(0)"$(<$dir/positions)"})
      [[ -n $positions[$target] ]] || return 0
      print -rl -- ${open:#$target} > $dir/open
      _workbench_fold "$dir" "pos($positions[$target])+" ;;
    pin)
      [[ -n $3 ]] || return 0
      local -a reply
      _workbench_change_pin toggle "$3" || return 1
      print -rC1 -- $reply > $dir/pins || return 1
      print -r -- "track-current+$reload" ;;
  esac
}

# The event $2 of workbench --here in its folder $1. enter accepts a row of the kind $3
# other than a title. Tab moves the cursor on a profile and keeps it on a
# session. Never reload on Tab: a fast Enter can accept the previous row.
# As in workbench, the selection then moves to the new preselection, but only while
# the cursor stays on the old one with no query: a key that moved it made a
# choice. A reload keeps the cursor where it is.
_workbench_here_key() {
  emulate -L zsh
  local dir=$1 old REPLY acts="reload-sync(cat ${(q)1}/items)"
  case $2 in
    loaded) print -r -- "pos($(<$dir/at))+unbind(load)" ;;
    enter) [[ -n $3 && $3 != - ]] && print accept ;;
    profile)
      [[ $4 == [nr] ]] || return 0
      _workbench_cycle "$dir" "$3" "$4" "$5" "$6" || return 0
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
      [[ $3 == r ]] && _workbench_prompt "$dir" "$3" "$4"
      print -r -- "$acts+change-prompt:$REPLY" ;;
    resize)
      _workbench_here_rows $dir || { print abort; return; }
      _workbench_hint here $dir $3
      print -r -- "$acts+change-footer:$REPLY" ;;
    refreshed)
      old=$(<$dir/at)
      _workbench_pick $dir
      _workbench_here_rows $dir || { print abort; return; }
      [[ -z $FZF_QUERY && $FZF_POS == "$old" ]] && acts+="+pos($(<$dir/at))"
      print -r -- "$acts" ;;
  esac
  return 0
}

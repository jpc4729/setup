# The same foregrounds as workbench-render, for the limits and preview.
_workbench_palette() {
  text=$'\e[38;2;204;204;204m' dim=$'\e[38;2;145;153;166m' bold=$'\e[1;38;2;229;229;229m' accent=$'\e[38;2;189;147;249m'
  th=$'\e[1;38;2;145;153;166m' amber=$'\e[38;2;220;220;170m' green=$'\e[38;2;137;209;133m' rose=$'\e[38;2;244;135;113m'
  reset=$'\e[0m'
}

# Keep source marks stable. Map them to the same logo glyphs as the Rust rows.
_workbench_dots() {
  local -a marks=(✻ ⬡ ✦)
  dot=(Claude "$marks[1] " Codex "$marks[2] " Agy "$marks[3] ")
  brand=($marks[1] $'\e[38;2;217;119;87m' $marks[2] $'\e[38;2;122;157;255m' $marks[3] $'\e[38;2;49;134;255m')
  (( ${+logo} )) || return 0
  if [[ ${WORKBENCH_LOGOS-} == kitty && ${WORKBENCH_LOGO_RGB-} == <0-255>\;<0-255> ]]; then
    # The foreground encodes the image ID. Both cells refer to the same image.
    local icon=$'\U0010EEEE\u0305\u0305\U0010EEEE\u0305\u030D' i
    for i in 1 2 3; do
      logo[$marks[i]]=$icon
      brand[$marks[i]]=$'\e[38;2;'${WORKBENCH_LOGO_RGB}";${i}m"
    done
  elif [[ ${WORKBENCH_LOGOS-} == font ]]; then logo=(✻ $'\U000FC001' ⬡ $'\U000FC002' ✦ $'\U000FC003')
  else logo=(✻ ✻ ⬡ ⬡ ✦ ✦); fi
}

# $1 cut with … or padded to $2 columns, in REPLY.
_workbench_cell() {
  emulate -L zsh
  local s
  if (( ${(m)#1} > $2 )); then
    s=${(mr:$2-1:: :)1}
    # zsh keeps a wide character that crosses the cut, one column too many.
    (( ${(m)#s} < $2 )) || s=$s[1,-2]
    REPLY=${(mr:$2:: :)${:-$s…}}
  else REPLY=${(mr:$2:: :)1}; fi
}

# The prompt in REPLY for the folder $1 of workbench, from its files and the size of fzf
# alone, so that any key can call it: the selected profile and its used percent,
# then ❯. With no profile it is the ❯ of FZF_DEFAULT_OPTS. The whole prompt takes
# at most half of L from _workbench_size, so that the query has room: the percent drops
# first, and then _workbench_cell cuts the name.
_workbench_prompt() {
  emulate -L zsh
  local name line pct
  local -i C H L side room
  _workbench_chosen "$1" "$2" "$3"
  name=$REPLY
  [[ -n $name ]] || { REPLY='❯ '; return; }
  for line in ${(f)"$(<$1/limits)"}; do
    [[ $line == "$name"$'\t'* ]] || continue
    _workbench_used "$line"
    pct=$REPLY
    break
  done
  name=${name/#$HOME\//\~/}
  _workbench_size $1
  room=$(( L / 2 ))
  if [[ -n $pct ]] && (( ${(m)#name} + 1 + $#pct + 4 <= room )); then
    name+=" $pct%"
  elif (( ${(m)#name} + 3 > room )); then
    _workbench_cell "$name" $(( room > 4 ? room - 3 : 1 ))
    name=$REPLY
  fi
  REPLY="$name ❯ "
}

# $1 seconds in short form, in REPLY: 40m, 6h, 1d or 1d 1h.
_workbench_span() {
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
_workbench_pct() {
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
_workbench_limit_rows() {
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
    [[ -e $1/pick ]] && _workbench_chosen "$1" "$3" "$4"
    case $3 in
      s) limits=(); return ;;
      x|a)
        if [[ $3 == x ]]; then REPLY=$4; else REPLY=agy; fi
        # A Claude profile with the same name has separate usage.
        _workbench_agent "$REPLY" || { limits=("${(C)REPLY}"); limit_lines=2; return; } ;;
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
# _workbench_fields; shown, the name; tool, Claude, Codex or Agy, empty for the second
# pool of agy; and in REPLY the reset of the window with the higher percent,
# the week when they are equal, or - with none. A one-field line in the preview
# of a Codex or agy session belongs to its tool, also when _workbench_limit_rows names
# a tool that workbench cannot start.
_workbench_limit_cells() {
  emulate -L zsh
  local c
  _workbench_fields "$1"
  shown=${f[1]/#$HOME\//\~/}
  (( $#f > 6 )) && shown='agy · Gemini'
  tool=Claude
  if _workbench_agent "$f[1]"; then tool=Codex; [[ $f[1] == agy ]] && tool=Agy
  elif (( $#f == 1 )) && [[ $2 == x ]]; then tool=Codex
  elif (( $#f == 1 )) && [[ $2 == a ]]; then tool=Agy; fi
  if [[ -z $shown ]]; then shown='Claude/GPT' tool=; fi
  # Empty fields of a window sort below every percent.
  c=$f[3]
  [[ -n $f[4] ]] && (( f[4] >= ${f[2]:--1} )) && c=$f[5]
  if [[ -n $c ]]; then _workbench_span $(( c - EPOCHSECONDS )); else REPLY=-; fi
}

# Resets is the reset of the window with the higher percent, the week when
# they are equal. Age shows when a value is older than 15 minutes. A narrow
# preview gives up Resets, then Age, then the longer usage headings and
# finally the 5h column. Each row starts with two columns, which
# hold ▸ on the selected profile when the row kind $2 starts a new session, or
# when it resumes one and tab or a flag fixed the selection to a Claude profile.
# Only a preview passes the height $3, including the heading and any gaps.
_workbench_limits_block() {
  emulate -L zsh
  zmodload zsh/datetime
  local text dim bold accent th amber green rose reset
  _workbench_palette
  local line row c pick shown tool mark REPLY
  local tot='2+pm+(sw?sw+2:0)+(ww?ww+2:0)+(tw?tw+2:0)+(aw?aw+2:0)'
  local -a f ids names tools session week resets ages
  local -A dot brand logo
  local -i W=${FZF_PREVIEW_COLUMNS:-80} sw=7 ww=9 tw=6 aw=3 nw=7 pw pm old i
  local -i spaced=$(( ${3:-0} > $#limits + 1 ))
  (( $#limits )) || return 0
  _workbench_dots
  local indent='  '
  (( ${#logo[✻]} > 1 )) && indent='   '
  if [[ $2 == [cp] || $2 == r && -e $1/fixed ]]; then
    _workbench_chosen $1
    pick=$REPLY
    [[ $2 == r ]] && _workbench_agent "$pick" && pick=
  fi
  for line in $limits; do
    _workbench_limit_cells "$line" "$2"
    # Each name has room for its tool logo. The second pool of agy has no
    # logo and lines up under the name of the first.
    ids+=("$f[1]") names+=("$indent$shown") tools+=("$tool") session+=("$f[2]") week+=("$f[4]")
    (( ${(m)#shown} + $#indent > nw )) && nw=$(( ${(m)#shown} + $#indent ))
    resets+=("$REPLY")
    (( $#REPLY > tw )) && tw=$#REPLY
    if [[ -n $f[6] ]]; then
      (( EPOCHSECONDS - f[6] > 900 )) && old=1
      _workbench_span $(( EPOCHSECONDS - f[6] ))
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
  _workbench_cell Profile $pw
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
    _workbench_cell "$names[i]" $pw
    c='  '
    [[ -n $pick && $ids[i] == "$pick" ]] && c="$accent▸$reset "
    row="$c$text$REPLY$reset"
    if [[ -n $tools[i] ]] && (( pw >= $#indent - 1 )); then
      mark=${dot[$tools[i]][1]}
      row="$c$brand[$mark]$logo[$mark]$text${REPLY[$#indent,-1]}$reset"
    fi
    if (( sw )); then _workbench_pct "$session[i]" $sw; row+="  $REPLY"; fi
    if (( ww )); then _workbench_pct "$week[i]" $ww; row+="  $REPLY"; fi
    (( tw )) && row+="  $dim${(l:tw:: :)resets[i]}$reset"
    (( aw )) && row+="  $dim${(l:aw:: :)ages[i]}$reset"
    print -r -- "$row"
  done
}

# The action and destination of Enter, below the usage rows. After the folder
# of workbench come the kind, target, working folder, session owner and PR setting.
_workbench_details() {
  emulate -L zsh
  local dir=$1 kind=$2 target=$3 folder=$4 title action tool=Claude key=Enter REPLY r
  local -a fields
  local -A dot brand logo
  local text dim bold accent th amber green rose reset
  _workbench_palette
  _workbench_dots
  _workbench_limits_block "$dir" "$kind" "$limit_lines"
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
    [cp]) _workbench_chosen "$dir"
      _workbench_agent "$REPLY" && tool=${REPLY/#codex/Codex}
      action="Start $tool" ;;
    s) if [[ -n ${HERDR_ENV-} || -n ${HC_TERMINAL_ID-} ]]; then action="Focus $target in herdr"
       else
         key=Ctrl-T action="Go to folder" title="$target in herdr · $title"
         [[ -n ${WORKBENCH_STANDALONE-} ]] && action="Open a shell in"
       fi ;;
    r) action='Resume Claude' ;;
    x) action="Resume ${5/#codex/Codex}" ;;
    a) action='Resume agy' ;;
  esac
  if (( $#limits && room > 5 )); then print; (( room-- )); fi
  print -r -- "  $accent$key$reset  $text$action$reset  $bold${folder#$HOME/.local/src/}$reset"
  [[ -n $title ]] && print -r -- "  $text$title$reset"
  case $kind in
    p) _workbench_worktrees "$dir" "$target" ;;
    c) _workbench_checkout "$folder" "$6" ;;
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
_workbench_worktrees() {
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
_workbench_checkout() {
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
_workbench_size() {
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
_workbench_pane() {
  emulate -L zsh
  local -i C H L side n limit_lines
  local -a limits
  _workbench_size $1
  if (( H < 18 )) || [[ -e $1/nopane ]]; then REPLY=hidden; return
  elif (( side )); then n=$H REPLY=nohidden,right,45%,border-left,wrap
  elif [[ $3 == *,down,* ]]; then n=${${3#*,down,}%%,*} REPLY=${3%,noinfo,*}
  else
    n=$(( H - 6 - ${2:-0} ))
    (( n < H * 35 / 100 )) && n=$(( H * 35 / 100 ))
    REPLY=nohidden,down,$n,border-top,wrap
  fi
  _workbench_limit_rows $1 $n "$4" "$5"
  (( limit_lines )) && REPLY+=,noinfo,~$limit_lines
  return 0
}

# The longest key hints that fit the list in REPLY: layout, folder of workbench and
# row kind (or the presence of saved sessions for --here).
# Only two or more rows in the limits block, agent rows too, have a tab hint, as
# with fewer the key does nothing. Only a folder accepts Ctrl-G.
_workbench_hint() {
  emulate -L zsh
  local jump=cd
  [[ -n ${WORKBENCH_STANDALONE-} ]] && jump=shell
  local k=$'\e[38;2;189;147;249m' t=$'\e[38;2;145;153;166m' arrows fold compact keys s tab agent key tool=Claude
  local -a hints rows=(${(f)"$(<$2/limits)"})
  local -i C H L side
  _workbench_size $2
  _workbench_chosen $2
  _workbench_agent "$REPLY" && tool=${REPLY/#codex/Codex}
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
_workbench_renderer() {
  local dir=${functions_source[_workbench_renderer]:a:h}
  local renderer=${WORKBENCH_RENDERER:-$dir/workbench-render}
  [[ -z ${WORKBENCH_RENDERER-} && $dir == */workbench-cli/helpers ]] && renderer=${dir:h}/target/release/workbench-render
  # Both installers replace the executable. Keep the old inode so macOS
  # need not check a new copy on every open. TMPDIR can be on another volume.
  if [[ -x $renderer ]]; then
    command ln -- "${renderer:A}" "$1/workbench-render" 2>/dev/null && return 0
    command cp -L -- "$renderer" "$1/workbench-render" && return 0
  fi
  print -u2 "workbench: cannot use $renderer. Run ./install.sh in the setup repo."
  return 1
}

# Render NUL records for fzf. A failed reload must never accept an old row.
_workbench_view() {
  local -i C H L side
  _workbench_size $1
  # Keep the order stable across folds even when another picker changes pins.
  if [[ ! -e $1/pins ]]; then
    local REPLY
    local -a reply
    _workbench_pins
    print -rl -- $reply > $1/pins || return 1
  fi
  "$1/workbench-render" "$1" "$(( L > 0 ? L : 1 ))" --pins "$1/pins" "${@:2}" || {
    : > $1/render-failed
    return 1
  }
}

# The picker of workbench --here, from the limits and rows of its folder $1, as fzf
# reads it, with the fields of workbench: kind, target, text, folder and account. The
# file items holds the column titles, each profile, of kind n, then the titles
# of the sessions and each session. A title has the kind -, which Enter skips.
# The file at holds the position of the selected profile. The second pool of agy
# has no id, as nothing starts it alone, so it is a second line of the agy row.
# fzf owns the cursor. The prompt shows the explicit resume destination.
_workbench_here_rows() {
  emulate -L zsh
  local pick id title REPLY
  local -a limits block items sessions
  local -i i at=1 C H L side
  _workbench_chosen $1
  pick=$REPLY
  _workbench_limit_rows $1 all
  # The profiles line up with the session rows, which _workbench_view sizes the same way.
  _workbench_size $1
  block=("${(@f)$(FZF_PREVIEW_COLUMNS=$L _workbench_limits_block $1 here)}")
  (( $#limits )) && items=($'-\t\t'$block[1])
  for (( i = 1; i <= $#limits; i++ )); do
    id=${limits[i]%%$'\t'*}
    if [[ -z $id ]]; then items[-1]+=$'\n'$block[i+1]; continue; fi
    items+=("n"$'\t'"$id"$'\t'"$block[i+1]")
    [[ $id == "$pick" ]] && at=$(( $#items - 1 ))
  done
  sessions=(${(0)"$(_workbench_view $1)"}) || return 1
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

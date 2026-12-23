# Match the Rust CLI's inherited_account, including aliases and removed homes.
_workbench_inherited_account() {
  [[ ${1:a:h} == "$HOME" && ${1:a:t} == .codex-?* ]] && return 0
  local h
  for h in $HOME/.codex-?*(N); do
    [[ $1 -ef $h ]] && return 0
  done
  return 1
}

# Herdr asks for several exact folders without going through the Rust CLI.
_workbench_sessions_batch() {
  emulate -L zsh
  local -a folders=("${(@uM)@:#/*}")
  (( $#folders )) || return 0
  local WORKBENCH_STANDALONE=1
  if [[ -n $CODEX_HOME ]] && _workbench_inherited_account "$CODEX_HOME"; then
    local -x CODEX_HOME=$HOME/.codex
  fi
  _workbench_rows "$folders[1]" sessions "" "" "${folders[@]}"
}

# Records for workbench, after the folder, the layout, the extra branch data and a
# config home that is not ~/.claude or ~/.claude-<name>, or an empty arg: kind,
# target, empty display text, folder, account, then the fields that _workbench_trow
# lists, which _workbench_view makes into the table. Kind c is a
# checkout with its changed files and commits ahead and behind, the one with
# the latest session first; s is a session open in herdr, the ones that
# wait for you first; r, x and a are recent Claude, Codex and agy
# sessions, in a muted color, so that they do not compete with them;
# p, only in the tree layout, is a repo folder. The target is the checkout, the
# herdr pane, the transcript, the Codex thread ID, the agy ID or the repo folder.
# In tree order, the repos layout emits only the first checkout path of each
# repo, terminated by NUL. The layout here, for workbench --here, takes any
# folder as src and itself as the one checkout, and lists only the r, x and a
# rows of sessions in that folder.
# workbench --list sessions: the saved sessions that workbench --here lists for the current
# folder, newest first, one line each with tab-separated fields: kind (r, x or
# a), target, tool (claude, codex or agy), the profile that owns it as workbench --list
# profiles names it, age, folder and title.
# Transcripts are an internal format: read only the folder, entrypoint, titles
# and prompts, so a format change hides a row or a title but breaks no resume.
# The title of a session that a Workbench coordinator started starts with
# "worker: ": its first message has the task line that names the coordinator,
# which the task line of a handoff does not.
_workbench_rows() {
  emulate -L zsh
  # Control characters in a path could split a snapshot field or an open row ID.
  set -- "$1" "$2" "$3" "$4" "${(@)${@[5,-1]}:#*[[:cntrl:]]*}"
  (( $# > 4 )) || return 0
  local -i codexfd=0 agyfd=0 gitfd=0 fd
  local kind acct
  # The kind, stream and account of each other Codex home, as _workbench_snapshot reads them.
  local -a codexhomes
  {
    # The bounded queries overlap the independent Claude and Git scans.
    local REPLY
    local -a reply
    # The readers of here keep only the sessions of the folder itself, which
    # need not be a Git checkout, before their limit of 30.
    local -a exact
    [[ $2 == (here|sessions) ]] && exact=(--exact)
    _workbench_python
    if (( ${+commands[python3]} && ${+commands[codex]} )); then
      local reader=${functions_source[_workbench_rows]:a:h}/workbench-codex.py
      exec {codexfd}< <(command "$REPLY" -IS "$reader" $exact "${@[5,-1]}")
      _workbench_codex_homes
      for acct in $reply; do
        exec {fd}< <(CODEX_HOME=$HOME/.$acct command "$REPLY" -IS "$reader" $exact "${@[5,-1]}")
        codexhomes+=(x $fd $acct)
      done
    fi
    if (( ${+commands[python3]} && ${+commands[agy]} )); then
      exec {agyfd}< <(command "$REPLY" -IS "${functions_source[_workbench_rows]:a:h}/workbench-agy.py" $exact "${@[5,-1]}")
    fi
    if [[ $2 == (tree|flat) ]]; then
      exec {gitfd}< <(_workbench_git "$3" "${@[5,-1]}")
    fi
    _workbench_snapshot "$@"
  } always {
    (( gitfd )) && exec {gitfd}<&-
    (( codexfd )) && exec {codexfd}<&-
    for kind fd acct in $codexhomes; do exec {fd}<&-; done
    (( agyfd )) && exec {agyfd}<&-
  }
}

# The desktop window owns the tabs. Only hc knows each terminal's current
# folder. Join by terminal address to exclude remote and detached sessions.
_workbench_live() {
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

_workbench_snapshot() {
  # Slice Claude titles by character even in a shell with the C locale.
  local LC_ALL=C.UTF-8
  zmodload -F zsh/stat b:zstat
  zmodload zsh/datetime
  local src=$1 layout=$2 home=$4 r d t k title field acct age tool kind saved head note REPLY
  local output=$layout
  [[ $layout == sessions ]] && layout=here
  local -i i fd
  shift 4
  local -A folder entry custom ai asked worker checkouts used rank heads notes dot brand
  local -a sessions files picked recent records bodies kids f g mtime parts order
  local -A running
  [[ $layout == repos ]] || _workbench_dots
  if [[ $layout != here ]] && (( ${+commands[jq]} )); then
    sessions=(${(f)"$(_workbench_live "$src")"})
  fi
  if [[ $layout != repos ]] && (( ${+commands[jq]} )); then
    # Each running session has a sessions/<pid>.json in its config home. jq parses
    # each file alone, as it stops at the first of its input files that does not
    # parse, and a file can be half written or gone.
    records=($HOME/.claude(|-*)/sessions/*.json(N))
    [[ -n $home ]] && records+=($home/sessions/*.json(N))
    for r in $records; do bodies+=("$(<$r)"); done 2>/dev/null
    # The same transcript can exist in two profiles. Keep each record's
    # position, including empty or partial files, to recover its config home.
    if (( $#bodies )); then
      for r in ${(f)"$(print -rN -- "${bodies[@]}" | jq -Rsr '
        split("\u0000") | to_entries[] | .key as $i | .value |
        (fromjson | select(.sessionId | type == "string") | [$i+1, .pid, .sessionId] | @tsv)?
      ' 2>/dev/null)"}; do
        f=("${(@ps:\t:)r}")
        [[ $f[2] == <1-> ]] && kill -0 $f[2] 2>/dev/null && running[${records[$f[1]]:h:h}/$f[3]]=1
      done
    fi
  fi
  # The 30 latest sessions over all config homes that do not run, as the /resume
  # picker lists them: no claude -p or SDK session, none without a prompt. The
  # title is your last name for it, else its last AI title, else its last prompt.
  # Batch the headers to stay below the argument limit even with long paths.
  # awk keeps only the match of each file and key that the loop uses, as a zsh
  # loop over thousands of matches is slower than the rg. Claude Code names the
  # folder of a project for its path with - for each character outside a-z, A-Z
  # and 0-9, where [:alnum:] would keep a letter such as é.
  local projects=${src//[^a-zA-Z0-9]/-}-'*'
  local -i scopes=1
  local -A pending candidates shown
  if [[ $layout == here ]]; then
    # The project slug can collide. Match each header against the exact paths
    # and count candidates and titles separately for each requested folder.
    for d; do
      checkouts[$d]=${d//[^a-zA-Z0-9]/-}
      (( ++pending[$checkouts[$d]] ))
    done
    projects="(${(kj:|:)pending})"
    scopes=$#checkouts
  fi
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
  local -a matches=(-o --with-filename --no-line-number --field-match-separator $'\t') escaped batch
  local json_string='"(\\.|[^"\\])*"'
  local -i candidate_limit=60 session_limit=30 batch_size=128
  [[ $layout == here ]] && batch_size=$candidate_limit
  for (( i = 1; i <= $#files; i += batch_size )); do
    if (( scopes > 1 )); then
      # A quiet folder must not cause a full scan of a busy project's history.
      batch=()
      for t in $files[i,i+batch_size-1]; do
        (( pending[${t:h:t}] )) && batch+=($t)
      done
      (( $#batch )) || continue
    else
      batch=($files[i,i+batch_size-1])
    fi
    escaped=()
    for r in ${(f)"$(rg -m3 $matches '"(cwd|entrypoint)":'$json_string $batch |
      awk -F '\t' '{ k = $1 FS substr($2, 2, 3) } !(k in seen) { seen[k]; print }')"}; do
      t=${r%%$'\t'*}
      r=${r#*$'\t'}
      case $r in
        \"cwd*\\*) escaped+=("$t"$'\t'"${r#*:}") ;;
        \"cwd*) : ${folder[$t]:=${${r#*\":\"}%\"}} ;;
        *) : ${entry[$t]:=${${r#*\":\"}%\"}} ;;
      esac
    done
    # Decode escaped paths before filtering. Control characters would split a row.
    if (( $#escaped )); then
      for r in ${(f)"$(print -rl -- $escaped | jq -Rr '
        split("\t") as [$file, $cwd] | $cwd | fromjson? |
        select(test("[[:cntrl:]]") | not) | "\($file)\t\(.)"')"}; do
        folder[${r%%$'\t'*}]=${r#*$'\t'}
      done
    fi
    [[ $layout == repos ]] && continue
    for t in $batch; do
      (( $#picked < candidate_limit * scopes )) || break
      [[ -n $running[${t:h:h:h}/${t:t:r}] ]] && continue
      d=$folder[$t]
      [[ $entry[$t] != sdk* && -n $d ]] || continue
      if [[ $layout == here ]]; then
        [[ $checkouts[$d] == "${t:h:t}" ]] && (( ${candidates[$d]:-0} < candidate_limit )) || continue
      else
        [[ $d == "$src"/* ]] || continue
      fi
      [[ -d $d ]] || continue
      if [[ $layout == here ]]; then
        # Expand the value before arithmetic. A folder may contain a literal ].
        candidates[$d]=$(( ${candidates[$d]:-0} + 1 ))
        (( ${candidates[$d]} == candidate_limit )) && (( --pending[${t:h:t}] ))
      fi
      picked+=($t)
    done
    # Only layouts that rank checkouts need headers past the candidate limit.
    [[ $layout == here ]] && (( $#picked == candidate_limit * scopes )) && break
  done
  if [[ $layout != here ]]; then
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
  fi
  # Titles can be anywhere in a large transcript. Read the first 30, then
  # small batches only if a file vanished or lacked a title and prompt.
  local -i need
  while (( $#picked && $#recent < session_limit * scopes )); do
    need=$(( session_limit * scopes - $#recent ))
    (( need > session_limit )) && need=$session_limit
    (( need < 8 )) && need=8
    (( need > $#picked )) && need=$#picked
    batch=()
    for t in $picked[1,need]; do
      (( scopes == 1 || ${shown[$folder[$t]]:-0} < session_limit )) && batch+=($t)
    done
    shift $need picked
    (( $#batch )) || continue
    # Decode only the last value of each field. Keep each title in one TSV cell.
    rg $matches '"(customTitle|aiTitle|lastPrompt)":'$json_string $batch |
      awk -F '\t' '{ last[$1 FS substr($2, 2, 3)] = $0 } END { for (k in last) print last[k] }' |
      jq -Rr 'split("\t") as [$file, $pair] | "{\($pair)}" | fromjson? | to_entries[] |
        [$file, .key, (.value[:100] | gsub("[[:cntrl:]]"; " "))] | join("\t")' |
      while IFS=$'\t' read -r t field title; do
        case $field in
          customTitle) custom[$t]=$title ;;
          aiTitle) ai[$t]=$title ;;
          lastPrompt) asked[$t]=$title ;;
        esac
      done
    # -m1 stops at the first user message, so a task line that a later message
    # quotes marks no coordinator and no transcript is read past its start.
    # The pattern is the start of the task line that herd.py's task_line gives
    # a worker, so a message that quotes a part of that line marks nothing.
    # Older lines end at the mode. A handoff line has no report or coordinator.
    for t in ${(f)"$(rg -m1 $matches '"type":"user"|Brief: .+?\. Report: .+?\. Coordinator: t[a-z0-9]+\. Mode: (quiet|send)\.' $batch |
      awk -F '\t' '$2 ~ /^"/ { user[$1] } $2 ~ /^B/ { task[$1] } END { for (t in task) if (t in user) print t }')"}; do
      worker[$t]=1
    done
    for t in $batch; do
      (( $#recent < session_limit * scopes )) || break
      (( scopes == 1 || ${shown[$folder[$t]]:-0} < session_limit )) || continue
      title=${custom[$t]:-${ai[$t]:-$asked[$t]}}
      [[ -n $title ]] || continue
      [[ -n $worker[$t] ]] && title="worker: $title"
      _workbench_acct ${t%/projects/*}
      acct=$REPLY
      zstat -A mtime +mtime -- $t 2>/dev/null || continue
      (( scopes > 1 )) && shown[$folder[$t]]=$(( ${shown[$folder[$t]]:-0} + 1 ))
      recent+=("$mtime[1] r"$'\t'"$t"$'\t'"$folder[$t]"$'\t'"$acct"$'\t'"$title")
    done
  done
  if (( gitfd )); then
    for d; do
      IFS=$'\t' read -ru $gitfd head note
      heads[$d]=$head
      notes[$d]=$note
    done
  fi

  for kind fd acct in x $codexfd codex $codexhomes a $agyfd ""; do
    (( fd )) || continue
    # Read the whole pipe without asking zsh's read -d to change the
    # terminal mode from fzf's background discovery process.
    saved=$(</dev/fd/$fd)
    i=0
    for r in ${(f)saved}; do
      f=("${(@ps:\t:)r}")
      if [[ $layout != here ]]; then
        parts=(${(s:/:)${f[2]#$src/}})
        k=$src/${(j:/:)parts[1,2]}
        d=$src/${(j:/:)parts[1,3]}
        # A stale worktree can still have a .git file. The repo popup has no
        # Git column, so check only folders with an agy session, once each.
        if [[ $kind == a && $layout == repos && -z ${heads[$d]+x} ]]; then
          heads[$d]=$(git --no-optional-locks -C "$d" rev-parse --show-toplevel 2>/dev/null)
        fi
        [[ $kind == a && -z $heads[$d] ]] && continue
        # In exact mode the readers already apply the limit per folder.
        (( ++i <= session_limit )) || break
      fi
      [[ $layout == repos ]] || recent+=("$f[3] $kind"$'\t'"$f[1]"$'\t'"$f[2]"$'\t'"$acct"$'\t'"$f[4]")
      [[ $layout == here ]] && continue
      if [[ -n $checkouts[$d] ]] && (( ! ${+used[$d]} || f[3] > used[$d] )); then
        used[$d]=$f[3]
      fi
      (( ! ${+used[$k]} || f[3] > used[$k] )) && used[$k]=$f[3]
    done
  done
  if [[ $layout != here ]]; then
    # Rank distinct timestamps, so the path breaks ties and waiting repos can
    # still take rank 0.
    i=0
    for t in ${(On-u)${(v)used}}; rank[$t]=$(( ++i ))
    for d in ${(k)used}; used[$d]=$rank[$used[$d]]
    for d; order+=("${used[$d]:-999999} $d")
    set -- ${${(on)order}#* }
  fi
  # One row for each session: kind, target, status, path under
  # ~/.local/src, title, folder, account, age. The repos layout stops at the path.
  for r in $sessions; do
    f=("${(@ps:\t:)r}")
    g=(s "$f[1]" "$f[3]" "$f[2]")
    if [[ $layout != repos ]]; then
      title=$f[4]
      [[ -n $f[5] ]] && title=$dot[$f[5]]$title
      g+=("$title" "$src/$f[2]" "")
    fi
    kids+=("${(pj:\t:)g}")
  done
  for r in ${(On)recent}; do
    f=("${(@ps:\t:)${r#* }}")
    case $f[1] in
      r) tool=Claude ;;
      x) tool=Codex ;;
      a) tool=Agy ;;
    esac
    (( age = EPOCHSECONDS - ${r%% *} ))
    if (( age < 3600 )); then age="$(( age / 60 ))m"
    elif (( age < 86400 )); then age="$(( age / 3600 ))h"
    else age="$(( age / 86400 ))d"; fi
    if [[ $output == sessions ]]; then
      acct=${f[4]:-default}
      [[ $f[1] == a ]] && acct=agy
      printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$f[1]" "$f[2]" "${(L)tool}" "$acct" "$age" "$f[3]" "$f[5]"
      continue
    fi
    # The path is empty for a session of here, which is in src itself.
    g=("$f[1]" "$f[2]" "resume" "${${f[3]#$src}#/}" "$dot[$tool]$f[5]" "$f[3]" "$f[4]" "$age")
    kids+=("${(pj:\t:)g}")
  done

  [[ $layout == (tree|repos) ]] && { _workbench_tree "$@"; return; }
  # The flat layout: each checkout, then each session, none with parents. Here
  # has only the sessions.
  if [[ $layout != here ]]; then
    for d; printf '%s\t%s\t\t%s\t\t\t\t\t0\tr\t%s\t%s\t+ new\t\t%s\t\t\t%s\0' c "$d" "$d" \
      "${d:h:t}" "${heads[$d]:-${d:t}}" "$notes[$d]" "${d#$src/}"
  fi
  for r in $kids; _workbench_srow "" 0 "${(@ps:\t:)r}"
}

# Copies the session of the transcript $1 into the config home of the profile
# $2, so that claude --resume finds it there: the transcript to the same place
# under projects, and the folder of its subagents and tool results beside it.
# A transcript only grows. A copy there that is the start of $1 is replaced; one
# that starts with $1 is newer and stays. A copy that differs from $1 has turns
# of its own, so it stays and the resume stops.
_workbench_copy() {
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

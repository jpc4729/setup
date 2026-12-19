# Records for workbench, after the folder, the layout, the extra branch data and a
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
# and the checkout paths. The layout here, for workbench --here, takes any
# folder as src and itself as the one checkout, and lists only the r, x and a
# rows of sessions in that folder.
# workbench --list sessions: the saved sessions that workbench --here lists for the current
# folder, newest first, one line each with tab-separated fields: kind (r, x or
# a), target, tool (claude, codex or agy), the profile that owns it as workbench --list
# profiles names it, age, folder and title.
# Transcripts are an internal format: read only the folder, entrypoint, titles
# and prompts, so a format change hides a row or a title but breaks no resume.
_cs_rows() {
  emulate -L zsh
  # Control characters in a path could split a snapshot field or an open row ID.
  set -- "$1" "$2" "$3" "$4" "${(@)${@[5,-1]}:#*[[:cntrl:]]*}"
  (( $# > 4 )) || return 0
  local -i codexfd=0 agyfd=0 gitfd=0 fd
  local kind acct
  # The kind, stream and account of each other Codex home, as _cs_snapshot reads them.
  local -a codexhomes
  {
    # The bounded queries overlap the independent Claude and Git scans.
    local REPLY
    local -a reply
    # The readers of here keep only the sessions of the folder itself, which
    # need not be a Git checkout, before their limit of 30.
    local -a exact
    [[ $2 == (here|sessions) ]] && exact=(--exact)
    _cs_python
    if (( ${+commands[python3]} && ${+commands[codex]} )); then
      local reader=${functions_source[_cs_rows]:a:h}/cs-codex.py
      exec {codexfd}< <(command "$REPLY" -IS "$reader" $exact "${@[5,-1]}")
      _cs_codex_homes
      for acct in $reply; do
        exec {fd}< <(CODEX_HOME=$HOME/.$acct command "$REPLY" -IS "$reader" $exact "${@[5,-1]}")
        codexhomes+=(x $fd $acct)
      done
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
    for kind fd acct in $codexhomes; do exec {fd}<&-; done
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

# This process owns all checkout pipes. Only its one output pipe reaches workbench.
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
  local src=$1 layout=$2 home=$4 r d t k title field acct age tool kind saved head note REPLY
  local output=$layout
  [[ $layout == sessions ]] && layout=here
  local -i i fd
  shift 4
  # The layout here, of workbench --here, has only the saved sessions of the folder src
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
  local -a matches=(-o --with-filename --no-line-number --field-match-separator $'\t') escaped batch
  local json_string='"(\\.|[^"\\])*"'
  local -i candidate_limit=60 session_limit=30 batch_size=128
  [[ $layout == here ]] && batch_size=$candidate_limit
  for (( i = 1; i <= $#files; i += batch_size )); do
    batch=($files[i,i+batch_size-1])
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
      (( $#picked < candidate_limit )) || break
      (( ${running[(Ie)${t:t:r}]} )) && continue
      [[ $entry[$t] != sdk* && $folder[$t] == ${~within} && -d $folder[$t] ]] && picked+=($t)
    done
    # Only layouts that rank checkouts need headers past the candidate limit.
    [[ $layout == here && $#picked == $candidate_limit ]] && break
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
  while (( $#picked && $#recent < session_limit )); do
    need=$(( session_limit - $#recent ))
    (( need < 8 )) && need=8
    batch=($picked[1,need])
    shift $#batch picked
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
    for t in $batch; do
      (( $#recent < session_limit )) || break
      title=${custom[$t]:-${ai[$t]:-$asked[$t]}}
      [[ -n $title ]] || continue
      _cs_acct ${t%/projects/*}
      acct=$REPLY
      zstat -A mtime +mtime -- $t 2>/dev/null || continue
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
      fi
      (( ++i <= session_limit )) || break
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
  # The logo identifies Codex. Show only the home suffix, empty for the
  # primary account, as for the default Claude home.
  local account=${(D)9}
  [[ $3 == x ]] && account=${${9#codex}#-}
  printf '%s\t%s\t\t%s\t%s\t\t%s\t\t%s\ts\t%s\t\t%s\t\t\t%s\t%s\t%s\0' "$3" "$4" "$8" "$9" \
    "$1" "$2" "$7" "$5" "${10}" "$account" "$6"
}

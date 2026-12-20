# The jq definitions that read a .claude.json in REPLY. usage($id) gives the
# percent and reset of the session, then of the week, then the time the value
# was saved, in seconds. What is missing or has another shape is empty, and so
# is a value saved for an account other than $id: the key is internal to
# Claude Code, so no shape of it may stop workbench.
_workbench_claude_jq() {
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
# _workbench_claude_jq reads the values. The Codex and agy rows come last. The agy row
# holds five more fields for its Claude/GPT pool, keeping just one tab stop.
# Replace the file atomically.
_workbench_limits() {
  emulate -L zsh
  local reader=${2:-$1/workbench-limits.py}
  local h j r REPLY flag empty=$'\t\t\t\t'
  local -a files rows agents names bodies cache reply
  local -A cached seen
  local -i fd=0
  local prog
  _workbench_claude_jq
  prog=$REPLY'
    split("\u0000") | to_entries[] | (.key + 1) as $n | .value | fromjson? | objects
    | (try .oauthAccount.accountUuid catch null) as $id
    | select($id | type == "string" and . != "")
    | [$n, usage($id)] | flatten | @tsv'
  [[ -e $1/flag ]] && flag=$(<$1/flag)
  # An agent flag selects its row without moving it ahead of Claude profiles.
  _workbench_agent "$flag" && flag=
  _workbench_codex_homes
  for h in codex $reply agy; do _workbench_agent $h && agents+=($h); done
  cache=(${XDG_CACHE_HOME:-$HOME/.cache}/workbench-limits/*.json(N.[1]))
  if (( $#agents && $#cache && ${+commands[python3]} )) && [[ -f $reader ]]; then
    _workbench_python
    exec {fd}< <(command "$REPLY" -IS $reader read ${(M)agents:#codex-*} 2>/dev/null)
  fi
  if (( ${+commands[jq]} )); then
    for h in $HOME/.claude(|-?*)(N-/) ${(M)flag:#/*}; do
      _workbench_acct $h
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
_workbench_fields() {
  zmodload zsh/datetime
  local expired=0
  f=("${(@ps:\t:)1}")
  if [[ -n $2 ]]; then [[ $2 == claude ]] || expired=
  elif [[ -z $f[1] ]] || _workbench_agent "$f[1]"; then expired=; fi
  [[ -n $f[3] ]] && (( f[3] <= EPOCHSECONDS )) && f[2]=$expired f[3]=
  [[ -n $f[5] ]] && (( f[5] <= EPOCHSECONDS )) && f[4]=$expired f[5]=
  return 0
}

# The higher percent of the two windows of the limits line $1, in REPLY: empty
# when neither window has a value.
_workbench_used() {
  emulate -L zsh
  local -a f
  _workbench_fields "$1"
  REPLY=
  [[ -n $f[2]$f[4] ]] && REPLY=$(( ${f[2]:-0} > ${f[4]:-0} ? ${f[2]:-0} : ${f[4]:-0} ))
  return 0
}

# The attempt stamp of the Claude profile $1 into REPLY, in the cache folder of
# workbench, whose mtime is the time of the last probe.
_workbench_stamp() {
  REPLY=${XDG_CACHE_HOME:-$HOME/.cache}/workbench/${1//\//%}
}

# Starts a probe of the account $2 of the tool $1 when its value, saved at the
# time $3, is older than 5 minutes or missing, and adds its pid to pids of the
# caller. The probe saves the value that _workbench_limits and workbench --list accounts read.
# For Claude, $2 is the profile name: print mode /usage costs no turn or API
# time. No home is tried twice in 5 minutes, as the fetch can be rate limited
# and workbench opens in each new herdr pane: a stamp file for each home, from
# _workbench_stamp, touched before the run, holds the time of the last attempt, and
# also stops two panes from fetching at once. For Codex, agy and Grok, the
# helper $4 throttles its own requests, and $2 is the Codex home, empty for
# the one that workbench inherits.
_workbench_probe() {
  emulate -L zsh
  local tool=$1 name=$2 stamp lock REPLY
  local -a run mtime
  local -i claimed
  if [[ $tool != claude ]]; then
    [[ -n $3 ]] && (( EPOCHSECONDS - $3 < 300 )) && return 0
    (( ${+commands[python3]} )) && [[ -f $4 ]] || return 0
    _workbench_python
    [[ -n $name ]] && run=(env "CODEX_HOME=$name")
    command $run "$REPLY" -IS $4 refresh $tool < /dev/null > /dev/null 2>&1 &
    pids+=($!)
    return 0
  fi
  [[ -n $3 ]] && (( EPOCHSECONDS - $3 <= 300 )) && return 0
  _workbench_stamp $name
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
  [[ -n ${WORKBENCH_STANDALONE-} ]] || run+=("CLAUDE_CODE_PLUGIN_CACHE_DIR=$HOME/.claude/plugins")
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
_workbench_await() {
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
      _workbench_limits $dir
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
# _workbench_probe starts them and _workbench_await publishes them. A failed run leaves the
# saved value. workbench stops this job with a TERM; the trap only sets a flag, so
# that each probe already started is in pids and is stopped too.
_workbench_refresh() {
  emulate -L zsh
  zmodload zsh/datetime zsh/zselect 2>/dev/null || return 0
  zmodload -F zsh/stat b:zstat 2>/dev/null || return 0
  local dir=$1 cache=${XDG_CACHE_HOME:-$HOME/.cache}/workbench line name home
  local -a f pids
  local -i stop
  trap 'stop=1' TERM HUP INT
  mkdir -p -- $cache && builtin cd -q -- $cache || return 0
  for line in ${(f)"$(<$dir/limits)"}; do
    (( stop )) && break
    f=("${(@ps:\t:)line}")
    name=$f[1]
    if _workbench_agent "$name"; then
      home=
      [[ $name == codex-?* ]] && home=$HOME/.$name
      # Both agy pools come from one read. Even if only the second has
      # data, a fresh cache needs no helper to check the attempt stamp.
      _workbench_probe ${name%%-*} "$home" "${f[6]:-$f[11]}" $dir/workbench-limits.py
    else
      _workbench_probe claude "$name" "$f[6]"
    fi
  done
  (( $#pids )) || return 0
  _workbench_await $dir
}

# Probes each due account in accounts of the caller with the usage helper $1,
# as _workbench_refresh does: a Claude home that is logged in, a Codex home with an
# auth.json, agy and Grok.
_workbench_refresh_accounts() {
  emulate -L zsh
  zmodload zsh/datetime zsh/zselect 2>/dev/null || return 0
  zmodload -F zsh/stat b:zstat 2>/dev/null || return 0
  local cache=${XDG_CACHE_HOME:-$HOME/.cache}/workbench line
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
      claude) [[ $f[5] == ok ]] && _workbench_probe claude "$f[2]" "$f[12]" ;;
      codex) [[ -e $f[4]/auth.json ]] && _workbench_probe codex "$f[4]" "$f[12]" $1 ;;
      *) _workbench_probe $f[1] "" "$f[12]" $1 ;;
    esac
  done
  _workbench_await
}

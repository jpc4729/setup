# Shell data providers and per-picker fzf callbacks for the Rust workbench binary.
# Source this file for individual probes or execute it with a command below.

source "${${(%):-%N}:a:h}/workbench-discovery.zsh" || return 1
if [[ $ZSH_EVAL_CONTEXT == toplevel ]]; then
  case $1 in
    pins) _workbench_list_repos pins; return ;;
    pin|unpin) _workbench_change_pin "$@" && print -rC1 -- $reply; return ;;
  esac
fi

source "${${(%):-%N}:a:h}/workbench-sessions.zsh" || return 1
source "${${(%):-%N}:a:h}/workbench-accounts.zsh" || return 1
source "${${(%):-%N}:a:h}/workbench-usage.zsh" || return 1
source "${${(%):-%N}:a:h}/workbench-render.zsh" || return 1
source "${${(%):-%N}:a:h}/workbench-keys.zsh" || return 1

# Build the feed and callbacks consumed by the Rust picker. The same shell
# probes also serve the Herdr popup, where there is no terminal or fzf.
_workbench_feed() {
  emulate -L zsh
  local tmp=$1 layout=$2 chosen=$3 info=$4 async=$5 query=$6 src=$HOME/.local/src REPLY
  local -a dirs limits records
  local callback=_workbench_key
  if [[ $layout != here ]]; then
    # The discover callback will collect all checkouts once fzf is ready.
    if [[ $async == 1 ]]; then dirs=("$src"/*/*/*(N/Y1))
    else dirs=("$src"/*/*/*(N/)); fi
    (( $#dirs )) || { print -u2 "workbench: no checkout in $src"; return 1; }
  else
    callback=_workbench_here_key
  fi
  : > $tmp/open
  print -r -- "$layout" > $tmp/layout
  _workbench_renderer $tmp || return 1
  _workbench_prepare $tmp "$chosen" $callback || return 1
  _workbench_limits $tmp &
  local limits_job=$!
  # Parse the callback snapshot once, while the cached limits load.
  zcompile $tmp/ctl
  if [[ $layout == here ]]; then
    : > $tmp/nopane
    records=(${(0)"$(_workbench_rows "$PWD" here "" "${(M)chosen:#/*}" "$PWD" < /dev/null)"})
    print -rN -- $records > $tmp/rows
    wait $limits_job || return 1
    limits=(${(f)"$(<$tmp/limits)"})
    if (( ! $#limits && ! $#records )); then print -u2 'workbench: no profile to start'; return 1; fi
    _workbench_pick $tmp
    _workbench_here_rows $tmp || { print -u2 "workbench: workbench-render failed to render the list"; return 1; }
    print -r -- $#records > $tmp/records
    _workbench_hint here $tmp $#records
  else
    [[ $layout == tree && -n $query ]] && : > $tmp/all
    if [[ $async == 1 ]]; then
      print -r -- "$info" > $tmp/info
      print -r -- "${(M)chosen:#/*}" > $tmp/home
      print -r -- 'Loading folders and sessions…' > $tmp/title
      : > $tmp/loading
    else
      _workbench_rows "$src" "$layout" "$info" "${(M)chosen:#/*}" "${dirs[@]}" > $tmp/rows
    fi
    wait $limits_job || return 1
    if [[ $async != 1 ]]; then
      _workbench_view $tmp > $tmp/first || { print -u2 "workbench: workbench-render failed to render the list"; return 1; }
    fi
    _workbench_pick $tmp
    print -r -- "$(<$tmp/title)" > $tmp/shown
    _workbench_prompt $tmp
    print -r -- "$REPLY" > $tmp/prompt
    if [[ $async == 1 ]]; then REPLY=hidden
    else _workbench_pane $tmp ${#${(0)"$(<$tmp/first)"}}; fi
    print -r -- "$REPLY" > $tmp/pane
    _workbench_hint "$layout" $tmp
  fi
  print -r -- "$REPLY" > $tmp/footer
  _workbench_watch $tmp || return 0
}

# Fills the new folder $1 of a picker for _workbench_limits and _workbench_refresh: the file
# fixed with the profile $2 that a flag chose, if any, the helpers that read
# the limits, and ctl, which runs the function $3 with the folder and its own
# args. Without a callback, profile lookup only needs the flags.
# The file flag keeps that home listed, also when it is not logged in,
# after tab has replaced the file fixed. fzf runs each key in a new process,
# which has no function of this shell, so ctl loads the functions of this workbench,
# as an update can change workbench-data.zsh and the files that it writes while it is open.
_workbench_prepare() {
  if [[ -n $2 ]]; then
    print -r -- "$2" > $1/fixed
    print -r -- "$2" > $1/flag
  fi
  [[ -n $3 ]] || return 0
  local -a helpers=(${functions_source[_workbench_limits]:a:h}/workbench-*.py(N.))
  typeset -fm '_workbench_*' > $1/ctl
  print -r -- 'if [[ $1 == cleanup ]]; then _workbench_stop "${0:h}"; else '"$3"' "${0:h}" "$@"; fi' >> $1/ctl
  if (( $#helpers )); then command cp -- $helpers $1/; fi
}

# Starts _workbench_refresh for the picker in the folder $1, when its fzf can listen
# there, and keeps the pid of the job in the file job. fzf takes a socket only
# with a .sock name, and fails to start on a path past the 103 bytes that
# macOS allows.
_workbench_watch() {
  setopt localoptions nomultibyte
  (( $#1 + 9 < 104 )) || return 1
  { _workbench_refresh $1; [[ ! -d $1 || -e $1/ended ]] || : > $1/ended; } < /dev/null > /dev/null 2>&1 &!
  print -r -- $! > $1/job
}

# Stops the refresh of the picker in the folder $1 before Rust removes the folder. A
# picker can stay open for days, and the pid of an ended job can be another
# process.
_workbench_stop() {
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

# The helpers need only the standard library. With a plain pyenv global
# version use its binary directly, without running the shim for every probe.
_workbench_python() {
  local root=${PYENV_ROOT:-$HOME/.pyenv} version
  REPLY=$commands[python3]
  [[ $REPLY == "$root/shims/python3" && -z $PYENV_VERSION && -f $root/version ]] || return 0
  version=$(<$root/version)
  if [[ $version == 3.<9->.<-> && -x $root/versions/$version/bin/python3 ]]; then
    REPLY=$root/versions/$version/bin/python3
  fi
}

if [[ $ZSH_EVAL_CONTEXT == toplevel ]]; then
  case $1 in
    profiles) _workbench_list_profiles "$2" ;;
    accounts) _workbench_list_accounts "$2" ;;
    repos) _workbench_list_repos repos ;;
    sessions) _workbench_rows "$PWD" sessions "" "${(M)2:#/*}" "$PWD" < /dev/null ;;
    sessions-batch) shift; _workbench_sessions_batch "$@" < /dev/null ;;
    copy) _workbench_copy "$2" "$3" ;;
    prepare) shift; _workbench_feed "$@" ;;
    cleanup) _workbench_stop "$2" ;;
    *) print -u2 "workbench: unknown data request"; exit 1 ;;
  esac
fi

# Source this file from ~/.zshrc to open the picker in a focused Herdr TUI pane
# and recover saved sessions in local Herdr desktop terminals.
if [[ -n ${HERDR_PANE_ID-} && ${WORKBENCH_AUTO_PANE-} != "$HERDR_PANE_ID" ]] && (( ${+commands[workbench]} )); then
  export WORKBENCH_AUTO_PANE=$HERDR_PANE_ID
  _workbench_first_prompt() {
    autoload -Uz add-zsh-hook
    add-zsh-hook -d precmd _workbench_first_prompt
    # A restored pane can already have its resume command waiting on stdin.
    local -a reply
    zmodload zsh/zselect && zselect -t 0 -r 0 && return 0
    herdr pane get "$HERDR_PANE_ID" 2> /dev/null | jq -e .result.pane.focused > /dev/null && workbench
  }
  precmd_functions=(_workbench_first_prompt $precmd_functions)
elif [[ -o interactive && -t 0 && -t 1 && -t 2 && -z ${_workbench_recovery_action-} &&
       -n ${HC_SCOPE-} && -n ${HC_TERMINAL_ID-} &&
       -z ${HERDR_ENV-}${HERDR_PANE_ID-}${TMUX-}${SSH_TTY-}${SSH_CLIENT-}${SSH_CONNECTION-} ]]; then
  # Herdr can run its own resume with zsh -lic and then exec a shell in
  # the same terminal. Retire the old record even if the native command
  # finished before Spaces could save a new one.
  typeset -g _workbench_recovery_action=restore
  if [[ ${WORKBENCH_RECOVERY_SHELL-} == "$HC_SCOPE:$HC_TERMINAL_ID:"* ]]; then
    [[ $WORKBENCH_RECOVERY_SHELL == "$HC_SCOPE:$HC_TERMINAL_ID:$$" ]] || return 0
    _workbench_recovery_action=retire
  fi
  export WORKBENCH_RECOVERY_SHELL="$HC_SCOPE:$HC_TERMINAL_ID:$$"
  [[ -z ${ZSH_EXECUTION_STRING-} ]] || return 0
  typeset -g _workbench_recovery_helper="${${(%):-%N}:a:h}/workbench-recovery.py"

  # The helper becomes the agent. Only its parent shell sees the exit status.
  _workbench_recover() {
    emulate -L zsh
    local ret
    command python3 -I "$_workbench_recovery_helper" "$1"
    ret=$?
    if (( ret )); then
      command python3 -I "$_workbench_recovery_helper" failed
      print -u2 -- "Workbench recovery exited with status $ret. Run workbench-recover here to retry."
      return $ret
    fi
    command python3 -I "$_workbench_recovery_helper" clear
  }

  _workbench_recovery_prompt() {
    emulate -L zsh
    local action=$_workbench_recovery_action
    _workbench_recovery_action=clear
    [[ -f ${XDG_STATE_HOME:-$HOME/.local/state}/workbench/recovery/$HC_TERMINAL_ID.json ]] || return 0
    local -a reply
    zmodload zsh/zselect || return 0
    zselect -t 0 -r 0 && action=retire
    if [[ $action == restore ]]; then
      _workbench_recover restore
    else
      command python3 -I "$_workbench_recovery_helper" "$action"
    fi
    return 0
  }
  workbench-recover() { _workbench_recover retry }
  precmd_functions=(_workbench_recovery_prompt ${precmd_functions:#_workbench_recovery_prompt})
fi

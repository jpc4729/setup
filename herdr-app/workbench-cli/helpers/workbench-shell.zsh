# Source this file from ~/.zshrc to open workbench once in a focused Herdr pane.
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
fi

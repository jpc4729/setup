# Makes herdr-app/workbench-cli/demo.gif. Run `vhs herdr-app/workbench-cli/demo.tape` from the repo root.
Output herdr-app/workbench-cli/demo.gif
Set Shell zsh
Set FontSize 16
Set Width 1240
Set Height 760
Set Padding 16
Set WindowBar Colorful
Set TypingSpeed 90ms
# Skip the real zsh startup files before the isolated shell starts.
Env ZDOTDIR "/dev/null"

Hide
Type@5ms `D=$(env -i PATH="$PATH" /bin/bash herdr-app/workbench-cli/demo.sh) || exit 1; trap 'rm -rf -- "$D"' EXIT; cd "$D/home" && env -i HOME="$D/home" PATH="$D/bin:$PATH" TMPDIR="$D/tmp" SHELL=/bin/zsh TERM="$TERM" LANG=en_US.UTF-8 /bin/zsh`
Enter
Sleep 5s
Type@5ms "cd ~ && clear"
Enter
Show

Sleep 800ms
Type "workbench"
Sleep 500ms
Enter
Sleep 3s
Tab
Sleep 2s
Right
Sleep 2s
Down@500ms 2
Sleep 500ms
Right
Sleep 2s
Down
Sleep 3s
Down@500ms 2
Sleep 2s
Left
Sleep 2s
Type "login"
Sleep 2.5s
Ctrl+T
Sleep 3.5s

Hide
Ctrl+D
Sleep 500ms
Ctrl+D
Sleep 500ms
Type@5ms `rm -rf -- "$D"; trap - EXIT`
Enter
Sleep 500ms

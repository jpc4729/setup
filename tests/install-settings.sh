#!/usr/bin/env bash
set -euo pipefail

repo="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(cd "$repo" && ./bin/scratch install-settings)"
trap 'rm -rf "$tmp"' EXIT
fixture="$tmp/scripts/setup"
fixture_home="$tmp/downloads/home & team"
fake_bin="$tmp/scripts/bin"
installed_bin="$fixture_home/.local/bin"
live="$fixture_home/.codex/config.toml"
primary="$fixture_home/.codex"
reserve="$fixture_home/.codex-reserve"
herdr="$fixture_home/.config/herdr"
cli="$repo/herdr-app/workbench-cli"
fixture_cli="$fixture/herdr-app/workbench-cli"
login_item=com.jpc4729.herdr-login.plist
agents="$fixture_home/Library/LaunchAgents"
cache="$fixture_home/cache"
state="$fixture_home/state"
log="$tmp/logs/install"
mkdir -p "$tmp/logs" "$fake_bin" "$fixture_home"
mkdir -p "$fixture"/{bin,claude,codex,grok,src,worktrunk,herdr/plugins/repo-label,skills/{vendored,my-skills}/fixture} "$fixture_cli"
cp "$repo"/{install,codex-reserve-plugins}.sh "$fixture/"
cp -R "$repo/skills/my-skills/workbench" "$fixture/skills/my-skills/"
cp -R "$repo/herdr-app"/{AGENTS.local.md,README.md,docs,mods} "$fixture/herdr-app/"
cp -R "$repo/ghostty" "$fixture/"
cp -R "$repo/guard" "$fixture/"
cp "$repo"/bin/{quiet,scratch,agent-stats,codex-reserve,agent-browser} "$fixture/bin/"
cp -R "$cli"/{helpers,assets} "$cli/$login_item" "$fixture_cli/"
cp -R "$repo/herdr/agent-detection" "$fixture/herdr/"
mkdir -p "$fixture/herdr-core/templates"
printf '%s\n' 'worker template' > "$fixture/herdr-core/templates/claude-worker.md"
touch "$fixture/herdr/status.sh"
printf '%s\n' '{"managed":true}' > "$fixture/claude/settings.json"
for source in codex/requirements.toml grok/config.toml worktrunk/config.toml herdr/config.toml; do
  printf '%s\n' 'managed = true' > "$fixture/$source"
done
cat > "$fixture/codex/config.toml" << 'TOML'
ordinary = ["managed"]
[[skills.config]]
name = "managed"
enabled = false
[[skills.config]]
path = "@HOME@/managed/SKILL.md"
enabled = false
TOML
mkdir -p "$fixture_home/.local/share/"{emil-kowalski-ui-skills,ui-ux-pro-max}
printf '%s\n' cdc447ac47ade70daa931b5134a56f9ba0b26e95 > "$fixture_home/.local/share/emil-kowalski-ui-skills/.pin"
printf '%s\n' f823ab5fb970de820e5a0626a0786aba9aee0543 > "$fixture_home/.local/share/ui-ux-pro-max/.pin"

cat > "$fake_bin/stub" << 'BASH'
#!/usr/bin/env bash
set -euo pipefail
tool="${0##*/}"
case "$tool:$WRITE_TEST" in
  cargo:build-fail) exit 99 ;;
  cargo:no-renderer | cargo:no-picker | cargo:no-search)
    mkdir -p target/release
    for exe in no-picker:workbench no-renderer:workbench-render no-search:workbench-search; do
      [[ "${exe%:*}" != "$WRITE_TEST" ]] || continue
      touch "target/release/${exe#*:}"
      chmod +x "target/release/${exe#*:}"
    done
    exit 0
    ;;
  cargo:*) [[ -z ${CARGO_BUILD_TARGET-} ]] || exit 98; umask 022 ;;
  defaults:* | herdr:*) exit 0 ;;
  date:*) echo 20261216T120000Z; exit 0 ;;
  curl:*) exit 99 ;;
  link:create | ln:create | install:create)
    if [[ "$*" == *config.toml* && "$*" == *"$LIVE"* ]]; then
      printf '%s\n' 'raced = true' > "$LIVE"
    fi
    ;;
  link:link-fail) exit 99 ;;
  link:backup-edit)
    if [[ "$1" == "$LIVE.bak" ]]; then
      PATH="$REAL_PATH" "$tool" "$@"
      printf '%s\n' 'concurrent backup' > "$LIVE.bak"
      exit 0
    fi
    ;;
  mv:backup-fail)
    [[ "$*" != *config.toml.bak* ]] || exit 99
    ;;
  mv:replace-fail)
    if [[ "$*" == *config.toml* && "$*" != *config.toml.bak* ]]; then exit 99; fi
    ;;
  mv:interrupt)
    if [[ "$1" == -f && "$2" == */config.toml.bak && "$3" == "${LIVE%/*}/" ]]; then
      PATH="$REAL_PATH" "$tool" "$@"
      kill -TERM "$PPID"
      exit 0
    fi
    ;;
  mv:late-edit | link:late-edit)
    if [[ "$2" == "$LIVE.bak" || ("$tool" == mv && "$2" == */config.toml.bak && "$2" != */previous/*) ]]; then
      PATH="$REAL_PATH" "$tool" "$@"
      printf '%s\n' 'raced = true' > "$LIVE"
      exit 0
    fi
    ;;
  mv:replace-race)
    if [[ "$*" == *config.toml* && "$*" != *config.toml.bak* ]]; then
      printf '%s\n' 'concurrent backup' > "$LIVE.bak"
      exit 99
    fi
    ;;
  cat:read-fail)
    [[ "${1-}" != "$LIVE" ]] || exit 99
    ;;
  yq:merge-fail)
    if [[ "$*" == *eval-all* ]]; then
      printf '%s\n' 'partial output'
      exit 99
    fi
    ;;
  yq:edit | yq:mode | yq:inode | yq:noop)
    if [[ "$*" == *eval-all* ]]; then
      case "$WRITE_TEST" in
        edit | noop) printf '%s\n' 'raced = true' > "$LIVE" ;;
        mode) chmod 640 "$LIVE" ;;
        inode) cp "$LIVE" "$LIVE.new" && /bin/mv -f "$LIVE.new" "$LIVE" ;;
      esac
    fi
    ;;
esac
PATH="$REAL_PATH"
exec "$tool" "$@"
BASH
chmod +x "$fake_bin/stub"
for tool in cargo defaults herdr curl install link ln mv cat yq date; do
  ln -s stub "$fake_bin/$tool"
done

apply() (
  umask 000
  local test="$1"
  shift
  export REAL_PATH="$PATH"
  export CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}" RUSTUP_HOME="${RUSTUP_HOME:-$HOME/.rustup}"
  PATH="$fake_bin:$PATH" HOME="$fixture_home" XDG_CONFIG_HOME="$fixture_home/.config" TMPDIR="$tmp/logs" \
    XDG_CACHE_HOME="$cache" XDG_STATE_HOME="$state" \
    CARGO_BUILD_TARGET=other WRITE_TEST="$test" LIVE="$live" /bin/bash "$fixture/install.sh" "$@" > "$log" 2>&1
)

fail() {
  printf '%s\n' "$1" >&2
  cat "$log" >&2
  exit 1
}

state() {
  if [[ "$(uname -s)" == Darwin ]]; then stat -f '%i:%Lp' "$1"; else stat -c '%i:%a' "$1"; fi
}

check_desktop() {
  local app="$1/.config/herdr-app" file
  for file in README.md docs workbench-cli; do
    [[ ! -e "$app/$file" && ! -L "$app/$file" ]] || fail "installed repository-only $file"
  done
  for file in AGENTS.local.md mods/repo-notes/stickies.js mods/repo-spaces/icons/activity.svg \
    mods/{accounts,prompt-insights,repo-agents,repo-confirm,repo-finish,repo-git,repo-notes,repo-spaces,repo-start}/popup.js \
    mods/{prompt-insights,repo-notes,repo-spaces,repo-start}/insights.js \
    mods/prompt-insights/{mod.json,chart.svg,main.js,model.js,detail.js,patterns.js,place.js,review.js,review-panel.js,search.js,ui.js} \
    mods/repo-agents/{focus,live,place,status}.js mods/repo-finish/branch-name.js mods/repo-start/{branch-name,github,submodules}.js \
    mods/repo-{changes,editor,files,menu,pane,tabs}/{LICENSE,mod.json,main.js} mods/repo-files/icons/{LICENSE,typescript.svg} \
    mods/repo-{changes,files,notes,spaces}/last-terminal.js mods/repo-{changes,files}/tree.js mods/repo-{editor,files,pane,tabs}/open.js \
    mods/repo-{pane,tabs}/{files,icons,icons-data}.js mods/repo-tabs/{changes.svg,sidebar.js} mods/repo-files/{focus,icons,icons-data}.js mods/repo-editor/{draft,syntax}.js \
    mods/{repo-agents,repo-notes,repo-spaces,repo-tabs,vitals}/layout.js mods/repo-spaces/{git-reads,outline,search,sidebar,viewport}.js mods/repo-start/{finder,loading,place,search}.js; do
    [[ -f "$app/$file" && ! -L "$app/$file" && ! -e "$app/$file.bak" ]] || fail "missing, linked or replaced $file"
    cmp "$fixture/herdr-app/$file" "$app/$file" || fail "unexpected contents of $file"
  done
}

ghostty="$fixture_home/Library/Application Support/com.mitchellh.ghostty/config"
mkdir -p "${ghostty%/*}"
printf 'font-family = Menlo' > "$ghostty"
apply build-fail -n || fail 'dry run failed'
[[ "$(< "$ghostty")" == 'font-family = Menlo' ]] || fail 'dry run wrote Ghostty settings'
[[ ! -e "$primary" && ! -e "$reserve" && ! -e "$herdr" && ! -e "$fixture_home/.config/herdr-core" && ! -e "$fixture_home/.local/bin" && ! -e "$fixture_home/Library/Fonts" ]] || fail 'dry run wrote files'
grep -Fq "merge codex/config.toml into $reserve/config.toml" "$log" || fail 'dry run omitted reserve settings'
grep -Fq "$reserve/hooks.json" "$log" || fail 'dry run omitted reserve links'
grep -Fq "$installed_bin/workbench" "$log" || fail 'dry run omitted workbench'
grep -Fq "$installed_bin/workbench-render" "$log" || fail 'dry run omitted workbench-render'
grep -Fq "$installed_bin/workbench-search" "$log" || fail 'dry run omitted workbench-search'
grep -Fq 'workbench-recovery.py' "$log" || fail 'dry run omitted session recovery'
[[ ! -e "$agents" ]] || fail 'dry run created LaunchAgents'
if [[ "$(uname -s)" == Darwin ]]; then
  grep -Fq "$agents/$login_item" "$log" || fail 'dry run omitted the login item'
fi
if grep -Fq 'workbench-cli/' "$log"; then fail 'dry run included the CLI source'; fi

mkdir -p "$installed_bin"
printf '#!/bin/sh\ntouch "%s/cs-was-run"\n' "$fixture_home" > "$installed_bin/cs"
chmod +x "$installed_bin/cs"
cp "$installed_bin/cs" "$tmp/logs/custom-cs"
printf 'saved cs\n' > "$installed_bin/cs.bak"
printf 'custom renderer\n' > "$installed_bin/cs-view"
printf 'old picker\n' > "$installed_bin/workbench"
printf 'old renderer\n' > "$installed_bin/workbench-render"
mkdir -p "$state/cs" "$cache"/{cs,cs-limits,workbench,workbench-limits}
printf 'owner/b\nowner/a\n' > "$state/cs/pins"
touch "$state/cs/pins.lock"
printf 'old\n' > "$cache/cs/default"
printf 'new\n' > "$cache/workbench/default"
touch "$cache/cs/%custom home"
ln -s "$cache/cs/default" "$cache/cs/linked"
ln "$cache/cs/default" "$cache/cs/hardlink"
for file in codex-1.{attempt,account,json} agy-2.{account,json} grok-3.json; do
  echo "$file" > "$cache/cs-limits/$file"
done
mkdir "$cache/cs-limits/grok-3.cleared"
echo newer > "$cache/workbench-limits/agy-2.json"
touch -t 202001020304 "$cache/cs/%custom home" "$cache/cs-limits/"*
legacy_helpers=63e23eb779213542102a5c68ca6f2aeb6491b2f9:cs-view/helpers
if git -C "$repo" cat-file -e "$legacy_helpers" 2> /dev/null; then
  git -C "$repo" archive "$legacy_helpers" -- 'cs-*' | tar -xf - -C "$installed_bin"
fi
echo edited >> "$installed_bin/cs-agy.py"
ln -sf "$installed_bin/cs-agy.py" "$installed_bin/cs-discovery.zsh"
apply build-fail -n || fail 'upgrade dry run failed'
[[ ! -e "$state/workbench" && ! -e "$cache/cs/.workbench-stamps" && ! -e "$cache/cs-limits/.workbench-limits" ]] ||
  fail 'upgrade dry run migrated Workbench data'
for failure in build-fail no-renderer no-picker no-search; do
  if apply "$failure"; then fail "ignored Workbench failure ($failure)"; fi
  [[ ! -e "$primary" && ! -e "$fixture_home/.agents" && ! -e "$state/workbench" &&
    ! -e "$cache/cs/.workbench-stamps" && ! -e "$cache/cs-limits/.workbench-limits" &&
    "$(< "$installed_bin/workbench")" == 'old picker' && "$(< "$installed_bin/workbench-render")" == 'old renderer' ]] ||
    fail "Workbench failure changed the previous installation ($failure)"
  if [[ "$failure" != build-fail ]]; then
    grep -Fq 'missing executable' "$log" || fail "did not check for each executable ($failure)"
    rm -r "$fixture_cli/target"
  fi
done
[[ ! -e "$agents" ]] || fail 'a failed build installed the login item'
rm "$fixture_cli/helpers/workbench-keys.zsh"
if apply normal; then fail 'accepted a missing Workbench helper'; fi
grep -Fq 'missing Workbench helper' "$log" && [[ ! -e "$primary" ]] ||
  fail 'installer changed files before checking the helpers'
rm -r "$fixture_cli"
ln -s "$cli" "$fixture_cli"

fresh="$tmp/downloads/fresh"
mkdir -p "$fresh/.local"
cp -R "$fixture_home/.local/share" "$fresh/.local/"
ln -s "$fixture/install.sh" "$fixture/herdr-app/mods/repo-start/outside.js"
if fixture_home="$fresh" state="" cache="" apply normal -n; then fail 'accepted an external mod link'; fi
grep -Fq 'invalid shared module' "$log" || fail 'missing shared module error'
unlink "$fixture/herdr-app/mods/repo-start/outside.js"
fixture_home="$fresh" state="" cache="" apply normal || fail 'fresh install failed'
check_desktop "$fresh"
[[ ! -e "$fresh/.local/state/workbench" && ! -e "$fresh/.cache/workbench-limits" &&
  ! -e "$fresh/.local/bin/workbench.bak" && -x "$fresh/.local/bin/workbench-render" && -x "$fresh/.local/bin/workbench-search" ]] ||
  fail 'fresh install created migration data or missed the renderer or search'
HOME="$fresh" XDG_CACHE_HOME="" XDG_STATE_HOME="" env -u WORKBENCH_HELPERS -u WORKBENCH_CD_FILE \
  "$fresh/.local/bin/workbench" --list repos || fail 'fresh picker could not use the installed helpers'

mkdir "$tmp/logs/pin-store"
ln -s "$tmp/logs/pin-store" "$state/workbench"
if apply normal; then fail 'accepted a linked pin directory'; fi
[[ "$(< "$installed_bin/workbench")" == 'old picker' && ! -e "$tmp/logs/pin-store/pins" && ! -e "$state/cs/.workbench-pins" ]] ||
  fail 'lost the previous picker or wrote into a linked pin directory'
unlink "$state/workbench"
apply normal || fail 'initial install failed'
if [[ "$(uname -s)" == Darwin ]]; then
  cmp "$cli/assets/HerdrTools.ttf" "$fixture_home/Library/Fonts/HerdrTools.ttf" || fail 'tool logos were not installed'
  cmp "$cli/$login_item" "$agents/$login_item" || fail 'missing Herdr login item'
  [[ ! -L "$agents/$login_item" ]] || fail 'linked the login item to the checkout'
  initial_login="$(state "$agents/$login_item")"
  chmod 700 "$agents"
  echo kept > "$agents/other.plist"
else
  [[ ! -e "$agents/$login_item" ]] || fail 'installed a macOS login item on another system'
fi
check_desktop "$fixture_home"
cmp "$cli/target/release/workbench-render" "$installed_bin/workbench-render" || fail 'release renderer was not installed'
cmp "$cli/target/release/workbench-search" "$installed_bin/workbench-search" || fail 'release search was not installed'
[[ -x "$installed_bin/workbench-render" && ! -L "$installed_bin/workbench-render" &&
  "$(< "$installed_bin/workbench-render.bak")" == 'old renderer' ]] || fail 'missing executable or backup'
cmp "$repo/herdr/agent-detection/agy.toml" "$herdr/agent-detection/agy.toml" || fail 'agy detection was not installed'
cmp "$cli/target/release/workbench" "$installed_bin/workbench" || fail 'native workbench was not installed'
[[ -x "$installed_bin/workbench" && ! -L "$installed_bin/workbench" &&
  "$(< "$installed_bin/workbench.bak")" == 'old picker' ]] || fail 'missing executable or workbench backup'
[[ "$(< "$installed_bin/cs-view")" == 'custom renderer' && "$(tail -1 "$installed_bin/cs-agy.py")" == edited &&
  -L "$installed_bin/cs-discovery.zsh" ]] || fail 'installer removed a custom file or link'
for file in cs-codex.py cs-limits.py cs-data.zsh; do
  [[ ! -e "$installed_bin/$file" ]] || fail "installer kept the retired $file"
done
[[ -d "$state/cs/.workbench-pins/complete" && -d "$cache/cs/.workbench-stamps/complete" &&
  -d "$cache/cs-limits/.workbench-limits/complete" ]] || fail 'Workbench migration did not finish'
cmp "$state/cs/pins" "$state/workbench/pins" || fail 'lost pin order or original pins'
[[ ! -e "$state/workbench/pins.lock" && "$(< "$cache/workbench/default")" == new &&
  ! -L "$cache/workbench/linked" && ! -e "$cache/workbench/linked" && ! -e "$cache/workbench/hardlink" &&
  "$(< "$cache/workbench-limits/agy-2.json")" == newer && ! -e "$cache/workbench-limits/agy-2.account" &&
  ! -e "$cache/workbench-limits/grok-3.json" && ! -e "$cache/workbench-limits/grok-3.attempt" ]] ||
  fail 'migration mixed identities, restored cleared usage, followed a link or overwrote files'
for file in "$cache/cs/%custom home" "$cache"/cs-limits/codex-1.*; do
  copy=${file/\/cs/\/workbench}
  cmp "$file" "$copy" && [[ ! "$file" -ef "$copy" && ! "$file" -ot "$copy" && ! "$file" -nt "$copy" ]] ||
    fail "invalid migration of $file"
done
echo changed > "$state/workbench/pins"
rm "$cache/workbench/%custom home" "$cache/workbench-limits"/codex-1.*
skills="$fixture_home/.agents/skills"
links="$fixture_home/.claude/skills"
[[ -L "$links/workbench" && "$links/workbench" -ef "$skills/workbench" ]] || fail 'Claude did not receive Workbench'
diff -r "$repo/skills/my-skills/workbench" "$skills/workbench" || fail 'incorrect Workbench skill'
for helper in "$cli"/helpers/workbench-*.{py,zsh} "$repo/bin/codex-reserve"; do
  [[ ! -L "$installed_bin/${helper##*/}" ]] || fail "$helper was installed as a link"
  cmp "$helper" "$installed_bin/${helper##*/}" || fail "$helper was not installed"
done
[[ "$(state "$live")" == *:600 && ! -e "$live.bak" ]] || fail 'first file was not private or got a backup'
[[ "$(state "$reserve")" == *:700 && "$(state "$reserve/config.toml")" == *:600 &&
  ! "$reserve/config.toml" -ef "$live" ]] || fail 'reserve settings were not private and separate'
for name in AGENTS.md agents rules requirements.toml hooks.json mcp-oauth-locks; do
  [[ "$(readlink "$reserve/$name")" == "$primary/$name" ]] || fail "reserve did not link $name"
done
[[ -d "$primary/mcp-oauth-locks" && ! -e "$primary/hooks.json" ]] || fail 'expected shared MCP locks and no hooks yet'
[[ -d "$reserve/rules" && -z "$(ls -A "$reserve/rules/")" ]] || fail 'missing or nonempty shared rule directory'
printf 'late hooks\n' > "$primary/hooks.json"
[[ "$(< "$reserve/hooks.json")" == 'late hooks' ]] || fail 'late primary hooks did not reach reserve'
initial="$(state "$live")"
initial_reserve="$(state "$reserve/config.toml")"
initial_view="$(state "$installed_bin/workbench-render")"
initial_picker="$(state "$installed_bin/workbench")"
work="$fixture_home/.codex-work"
team="$fixture_home/.claude-team"
mkdir "$work" "$team" "$fixture_home/.codex-local"
ln -s ../.codex/AGENTS.md "$work/AGENTS.md"
ln -s "$fixture_home/.claude/settings.json" "$team/settings.json"
ln -s ../custom "$fixture_home/.codex-local/AGENTS.md"
printf 'private\n' > "$work/auth.json"
apply normal || fail 'first rerun failed'
check_desktop "$fixture_home"
[[ "$(readlink "$team/agents")" == "$fixture_home/.claude/agents" &&
  "$(readlink "$work/AGENTS.md")" == ../.codex/AGENTS.md && "$(readlink "$work/rules")" == "$primary/rules" &&
  "$(< "$work/auth.json")" == private && -s "$work/config.toml" && ! "$work/config.toml" -ef "$live" &&
  ! -e "$fixture_home/.codex-local/config.toml" ]] || fail 'named account discovery or link repair failed'
named_config="$(state "$work/config.toml")"
if [[ "$(uname -s)" == Darwin ]]; then
  [[ "$(< "$ghostty")" == $'font-family = Menlo\nfont-codepoint-map = U+FC001-U+FC003=Herdr Tools' ]] ||
    fail 'Ghostty needs exactly one tool logo mapping and its original settings'
  [[ "$(< "$ghostty.bak")" == 'font-family = Menlo' ]] || fail 'Ghostty backup changed on repeat install'
  [[ "$(state "$agents/$login_item")" == "$initial_login" && "$(state "$agents")" == *:700 &&
    "$(< "$agents/other.plist")" == kept ]] || fail 'repeat install changed login items or folder mode'
  echo mine > "$agents/$login_item"
  apply normal || fail 'install beside custom login item failed'
  [[ "$(< "$agents/$login_item")" == mine ]] || fail 'replaced a custom login item'
  rm "$agents/$login_item"
  ln -s missing "$agents/$login_item"
  apply normal || fail 'install beside custom login link failed'
  [[ "$(readlink "$agents/$login_item")" == missing ]] || fail 'replaced a custom login link'
  rm "$agents/$login_item"
  mv "$agents" "$agents.saved"
  ln -s "$agents.saved" "$agents"
  if apply normal; then fail 'accepted a linked LaunchAgents folder'; fi
  [[ ! -e "$agents.saved/$login_item" ]] || fail 'installed through a linked LaunchAgents folder'
  unlink "$agents"
  mv "$agents.saved" "$agents"
fi
[[ "$(< "$state/workbench/pins")" == changed && "$(< "$state/cs/pins")" == $'owner/b\nowner/a' &&
  ! -e "$cache/workbench/%custom home" && ! -e "$cache/workbench-limits/codex-1.json" ]] ||
  fail 'rerun lost pins or restored cleared usage'
[[ "$(state "$installed_bin/workbench-render")" == "$initial_view" && "$(< "$installed_bin/workbench-render.bak")" == 'old renderer' ]] ||
  fail 'first rerun replaced the renderer or its backup'
[[ "$(state "$installed_bin/workbench")" == "$initial_picker" && "$(< "$installed_bin/workbench.bak")" == 'old picker' ]] ||
  fail 'first rerun replaced workbench or its backup'
cmp "$tmp/logs/custom-cs" "$installed_bin/cs" || fail 'installer replaced a custom cs'
[[ ! -e "$fixture_home/cs-was-run" && "$(< "$installed_bin/cs.bak")" == 'saved cs' ]] || fail 'installer ran cs or replaced its backup'
[[ "$(state "$live")" == "$initial" && ! -e "$live.bak" ]] || fail 'first rerun replaced settings or made a backup'
[[ "$(state "$reserve/config.toml")" == "$initial_reserve" && -z "$(find "$reserve" -name '*.bak*')" ]] ||
  fail 'first rerun changed reserve settings or backed up a correct link'

for revision in b951399 5ca347f8d84e48fd1971402b1b201816dd78587a 59c9cf29c83fff3fbc2ead18b91a1f79bc0bb9b0 63e23eb779213542102a5c68ca6f2aeb6491b2f9 c865ba23ddee3f9219534884eaf50c678ff7c1f9 c78549ae33cb5af2f3401779f468fce5f4f8e45f 6fd5e14 07bdfc8; do
  legacy="$revision:skills/my-skills/workbench"
  git -C "$repo" cat-file -e "$legacy" 2> /dev/null || continue
  rm -r "$skills/workbench"
  mkdir "$skills/workbench"
  git -C "$repo" archive "$legacy" | tar -xf - -C "$skills/workbench"
  if [[ -d "$skills/workbench/references" ]]; then
    ref="$skills/workbench/references/limits.md"
    echo mine >> "$ref"
    apply normal || fail 'install beside an edited Workbench reference failed'
    [[ "$(tail -1 "$ref")" == mine ]] || fail 'replaced an edited Workbench reference'
    git -C "$repo" show "$legacy/references/limits.md" > "$ref"
    touch "$skills/workbench/references/.local"
    apply normal || fail 'install beside a private Workbench reference failed'
    [[ -f "$skills/workbench/references/.local" ]] || fail 'removed a private Workbench reference'
    rm "$skills/workbench/references/.local"
  fi
  apply normal || fail 'Workbench upgrade failed'
  diff -r "$repo/skills/my-skills/workbench" "$skills/workbench" || fail 'old Workbench launch checks stayed active'
done

printf '\nlocal edit\n' >> "$skills/workbench/SKILL.md"
apply normal || fail 'install beside an edited Workbench skill failed'
[[ "$(tail -1 "$skills/workbench/SKILL.md")" == 'local edit' && "$(readlink "$links/workbench")" == ../../.agents/skills/workbench ]] ||
  fail 'installer replaced an edited Workbench file or link'
cp "$fixture/skills/my-skills/workbench/SKILL.md" "$skills/workbench/"
printf 'keep\n' > "$skills/workbench/local-notes.md"
apply normal || fail 'install beside extra Workbench files failed'
[[ -f "$skills/workbench/local-notes.md" && "$(< "$links/workbench/local-notes.md")" == keep ]] ||
  fail 'installer removed an extra Workbench file or link'
rm "$skills/workbench/local-notes.md"

mv "$skills/workbench" "$tmp/logs/setup-workbench"
mkdir "$skills/workbench"
printf 'mine\n' > "$skills/workbench/SKILL.md"
ln -sfn ../custom "$links/workbench"
apply normal || fail 'install beside a custom Workbench skill failed'
[[ "$(< "$skills/workbench/SKILL.md")" == mine && "$(readlink "$links/workbench")" == ../custom ]] ||
  fail 'installer replaced a custom Workbench skill or link'
mv "$skills/workbench" "$tmp/logs/custom-workbench"
ln -s "$tmp/logs/custom-workbench" "$skills/workbench"
ln -sfn ../../.agents/skills/workbench "$links/workbench"
apply normal || fail 'install beside a linked Workbench skill failed'
[[ -L "$skills/workbench" && "$(< "$links/workbench/SKILL.md")" == mine ]] || fail 'installer wrote through a Workbench link'
unlink "$skills/workbench"
mv "$tmp/logs/setup-workbench" "$skills/workbench"

# Use the actual previous release when the checkout has its history.
rules="$primary/rules"
old_rules=cc2965be0b96d9a78e9257c5c4505289fcc652ce:codex/rules
if git -C "$repo" cat-file -e "$old_rules" 2> /dev/null; then
  mkdir -p "$rules"
  git -C "$repo" archive "$old_rules" | tar -xf - -C "$rules"
  mv "$rules/secrets.rules" "$tmp/logs/custom-rule"
  ln -s "$tmp/logs/custom-rule" "$rules/secrets.rules"
  printf 'mine\n' > "$rules/package-managers.rules.retired"
  ln -s "$tmp/logs/missing" "$rules/git.rules.retired"
  apply build-fail -n || fail 'Codex rules dry run failed'
  [[ -f "$rules/filesystem.rules" && ! -e "$rules/filesystem.rules.retired" ]] || fail 'dry run changed Codex rules'
  apply normal || fail 'Codex rules upgrade failed'
  for name in allow git filesystem package-managers; do
    [[ ! -e "$rules/$name.rules" ]] || fail "$name rule stayed active"
  done
  [[ -f "$rules/allow.rules.retired" && -f "$rules/filesystem.rules.retired" &&
    -f "$rules/git.rules.retired.1" && -L "$rules/git.rules.retired" &&
    -f "$rules/package-managers.rules.retired.1" && "$(< "$rules/package-managers.rules.retired")" == mine ]] || fail 'missing or replaced backup'
  cp "$rules/git.rules.retired.1" "$rules/git.rules"
  printf '\nlocal\n' >> "$rules/git.rules"
  apply normal || fail 'repeat Codex rules upgrade failed'
  [[ "$(tail -1 "$rules/git.rules")" == local && -L "$rules/secrets.rules" ]] || fail 'changed a local rule'
  mv "$rules" "$tmp/logs/linked-rules"
  ln -s "$tmp/logs/linked-rules" "$rules"
  mv "$rules/allow.rules.retired" "$rules/allow.rules"
  apply normal || fail 'linked Codex rules upgrade failed'
  [[ -L "$rules" && -f "$rules/allow.rules" ]] || fail 'changed a linked rule directory'
fi

legacy=2e98a1b9692851a25225d62ce1a1945edcba784f:skills/my-skills/herd
if git -C "$repo" cat-file -e "$legacy" 2> /dev/null; then
  old="$skills/herd"
  backup="$fixture_home/.agents/herd.bak"
  mkdir "$old"
  git -C "$repo" archive "$legacy" | tar -xf - -C "$old"
  cp -R "$old" "$tmp/logs/original-herd"
  ln -s ../../.agents/skills/herd "$links/herd"
  apply build-fail -n || fail 'Herd upgrade dry run failed'
  grep -Fq "$backup" "$log" || fail 'dry run omitted the old Herd backup'
  if apply build-fail; then fail 'Herd upgrade ignored a build failure'; fi
  [[ -L "$links/herd" && -d "$old" && ! -e "$backup" ]] || fail 'early Herd migration'
  printf '\ncustom\n' >> "$old/scripts/herd.py"
  apply normal || fail 'install beside a custom Herd skill failed'
  [[ -L "$links/herd" && "$(tail -1 "$old/scripts/herd.py")" == custom ]] || fail 'moved a custom Herd skill'
  cp "$tmp/logs/original-herd/scripts/herd.py" "$old/scripts/"
  touch "$old/.local"
  apply normal || fail 'install beside local Herd files failed'
  [[ -f "$old/.local" && -L "$links/herd" ]] || fail 'moved local Herd files'
  rm "$old/.local"
  ln -sfn ../custom "$links/herd"
  apply normal || fail 'install beside a custom Herd link failed'
  [[ "$(readlink "$links/herd")" == ../custom && -d "$old" ]] || fail 'changed a custom Herd link'
  ln -sfn ../../.agents/skills/herd "$links/herd"
  apply normal || fail 'Herd upgrade failed'
  [[ ! -e "$old" && ! -L "$links/herd" ]] || fail 'setup Herd is still discoverable'
  apply normal || fail 'repeat Herd upgrade failed'
  diff -r "$tmp/logs/original-herd" "$backup" || fail 'lost the original Herd skill'
fi

# Build from main on every install. A failed render must keep the last good layout.
layouts="$fixture_home/.config/herdr-app/layouts"
mkdir -p "$layouts"
cat > "$tmp/logs/main.json" << 'JSON'
{
  "panels": [
    {"id":"spaces","terminal_padding":[6,18],"content":{"mod":"sheet-side","props":{"part":"spaces"}}},
    {"id":"agents","content":{"mod":"sheet-side","props":{"part":"agents"}}},
    {"id":"spaces","content":{"mod":"other"}},
    {"id":"sidebar","children":[{"id":"sidebar-top","type":"block","size":{"px":46},"content":{"mod":"sheet-side","props":{"part":"top"}}},{"id":"sidebar-footer","content":{"mod":"sheet-side","props":{"part":"foot"}}}]}
  ],
  "children": [
    {"id":"tabs","type":"block","size":{"px":46},"window_drag":true,"content":{"mod":"sheet-tabs"}},
    {"id":"panel","type":"column","hidden":true,"size":{"px":368},"min":280,"max":900,"children":[
      {"id":"panel-body","type":"stack","active":"files","children":[
        {"id":"files","type":"block","content":{"mod":"files","props":{"bare":true}}},
        {"id":"changes","type":"block","content":{"mod":"changes","props":{"bare":true}}}
      ]}
    ]},
    {"id":"main","type":"block","content":{"tab":"active","pane":{"header":{"content":{"mod":"sheet-pane"}}}},"floating":[{"id":"existing"}]}
  ]
}
JSON
cp "$tmp/logs/main.json" "$layouts/main.json"
apply normal || fail "the layout did not render"
jq -e '
  [.panels[].content] == [{"mod": "repo-spaces"}, {"mod": "repo-agents"}, {"mod": "other"}, null] and
  [.panels[3].children[] | [.id, .content.mod, .content.props.part]] ==
    [["sidebar-top", "repo-spaces", "top"], ["vitals", "vitals", null], ["sidebar-footer", "sheet-side", "foot"]] and
  .terminal_padding == [4, 4] and .panels[0].terminal_padding == [4, 4] and
  (.children[0] | .id == "workbench-tabs" and .type == "row" and .resizable == false and .size.px == 46 and
    (.children[0] | .id == "tabs" and .window_drag and .content.mod == "repo-tabs" and .content.props.workbench and .size.weight == 1) and
    (.children[1] | .id == "repo-tools" and .window_drag and .content == {"mod":"repo-notes","props":{"part":"tools"}} and .size == {"px":208})) and
  (.children[1] | .hidden and .size.px == 368 and .min == 280 and .max == 900 and
    (.children[0] | .active == "files" and
      [.children[] | [.id, .content.mod, .content.props.bare]] ==
        [["files","repo-files",true], ["changes","repo-changes",true], ["notes","repo-notes",null]])) and
  .children[2].content.pane.header.content.mod == "repo-pane" and
  .children[2].floating == [{"id":"existing"}, {"id":"stickies","edge":"right","align":"start","content":{"mod":"repo-notes","props":{"part":"stickies"}}}]
' "$layouts/workbench.json" > /dev/null ||
  fail "unexpected Workbench layout: $(< "$layouts/workbench.json")"
[[ "$(state "$work/config.toml")" == "$named_config" ]] || fail 'repeat install replaced the named config'
cp "$layouts/workbench.json" "$tmp/logs/workbench.json"
installed_layout="$(state "$layouts/workbench.json")"
apply normal || fail 'install with an existing workbench layout failed'
cmp "$layouts/workbench.json" "$tmp/logs/workbench.json" || fail 'repeat install changed the workbench layout'
[[ "$(state "$layouts/workbench.json")" == "$installed_layout" ]] || fail 'repeat install replaced the workbench layout'
for change in '.panels[0].content.mod = "spaces"' 'del(.panels[1])' '.panels += [.panels[1]]' '.panels[1].content.mod = "agents"' \
  'del(.panels[3])' 'del(.panels[3].children[0])' '.panels[3].children[0].content.mod = "top"' '.children[0].content.mod = "tabs"' '.children += [.children[0]]' \
  '.children[1].children[0].type = "row"' 'del(.children[1].children[0].children[1])' '.children += [{"id":"notes"}]' \
  'del(.children[2])' '.children[2].content.tab = "inactive"' '.children[2].content.pane.header.content.mod = "pane"' '.children += [.children[2]]' \
  '.children[2].floating += [{"id":"stickies"}]' '.children += [{"id":"vitals"}]' '., .'; do
  jq "$change" "$tmp/logs/main.json" > "$layouts/main.json"
  if apply normal; then fail "the layout rendered after $change"; fi
done
cmp "$layouts/workbench.json" "$tmp/logs/workbench.json" || fail 'bad main layout replaced the last good layout'
rm "$layouts/main.json"
rm "$work/config.toml"
ln "$live" "$work/config.toml"
if apply normal; then fail 'accepted a named home with shared config'; fi
rm "$work/config.toml"
templates="$fixture_home/.config/herdr-core/templates"
cmp "$fixture/herdr-core/templates/claude-worker.md" "$templates/claude-worker.md" || fail 'missing Workbench worker template'
[[ ! -e "$templates/claude-worker.md.bak" ]] || fail 'repeat install backed up an unchanged Workbench template'

cat > "$fake_bin/codex" << 'BASH'
#!/usr/bin/env bash
printf '%s\n' "$CODEX_HOME" "$@" > "$HOME/launch"
BASH
chmod +x "$fake_bin/codex"
launch() {
  PATH="$installed_bin:$fake_bin:$PATH" HOME="$1" CODEX_HOME="$1/.codex" codex-reserve resume "two words"
}
launch "$fixture_home" || fail 'installed reserve launcher failed'
[[ "$(< "$fixture_home/launch")" == "$reserve"$'\n--yolo\nresume\ntwo words' ]] || fail 'reserve launcher restored old permissions or changed its home'
PATH="$installed_bin:$fake_bin:$PATH" HOME="$fixture_home" codex-reserve fork --profile readonly
[[ "$(< "$fixture_home/launch")" == "$reserve"$'\nfork\n--profile\nreadonly' ]] || fail 'reserve launcher overrode a profile'
PATH="$installed_bin:$fake_bin:$PATH" HOME="$fixture_home" codex-reserve fork -c 'sandbox_mode = "read-only"'
[[ "$(< "$fixture_home/launch")" == "$reserve"$'\nfork\n-c\nsandbox_mode = "read-only"' ]] || fail 'reserve launcher overrode sandbox_mode'
PATH="$installed_bin:$fake_bin:$PATH" HOME="$fixture_home" codex-reserve fork -c 'default_permissions=":read-only"'
[[ "$(< "$fixture_home/launch")" == "$reserve"$'\nfork\n-c\ndefault_permissions=":read-only"' ]] || fail 'reserve launcher overrode default_permissions'
PATH="$installed_bin:$fake_bin:$PATH" HOME="$fixture_home" codex-reserve --model test fork --last
[[ "$(< "$fixture_home/launch")" == "$reserve"$'\n--yolo\n--model\ntest\nfork\n--last' ]] || fail 'reserve launcher missed a fork'
rm "$reserve/config.toml"
ln "$live" "$reserve/config.toml"
if apply normal; then fail 'accepted a hard link to the current primary config'; fi
if launch "$fixture_home" 2> "$log"; then fail 'launched with a shared config'; fi
[[ "$live" -ef "$reserve/config.toml" ]] || fail 'installer changed the shared config'
rm "$reserve/config.toml"
cp "$live" "$reserve/config.toml"

check_unsafe_home() {
  local fixture_home="$tmp/downloads/unsafe-$1"
  local primary="$fixture_home/.codex" reserve="$fixture_home/.codex-reserve"
  local live="$primary/config.toml"
  mkdir -p "$primary" "$reserve"
  case "$1" in
    missing) rmdir "$reserve" ;;
    linked) rmdir "$reserve" && ln -s "$primary" "$reserve" ;;
    same) rmdir "$primary" && ln -s "$reserve" "$primary" ;;
    symlink) ln -s "$fixture_home/elsewhere" "$reserve/auth.json" ;;
    hardlink) touch "$primary/auth.json" && ln "$primary/auth.json" "$reserve/auth.json" ;;
    reverse) touch "$reserve/auth.json" && ln -s "$reserve/auth.json" "$primary/auth.json" ;;
    dangling) ln -s ../.codex-reserve/auth.json "$primary/auth.json" ;;
    hooks) echo local > "$reserve/hooks.json" && ln -s ../.codex-reserve/hooks.json "$primary/hooks.json" ;;
    agents) mkdir "$reserve/agents" && ln -s "$reserve/agents/" "$primary/agents" ;;
    locks) ln -s "$reserve/mcp-oauth-locks" "$primary/mcp-oauth-locks" ;;
    chain)
      touch "$fixture_home/external"
      ln -s "$fixture_home/external" "$reserve/requirements.toml"
      ln -s "$reserve/requirements.toml" "$primary/requirements.toml"
      ;;
  esac
  case "$1" in
    hooks | agents | locks | chain) ;;
    *)
      if launch "$fixture_home" 2> "$log" || [[ -e "$fixture_home/launch" ]]; then fail "launcher accepted $1 home"; fi
      ;;
  esac
  [[ "$1" != missing ]] || return 0
  if apply normal; then fail "installer accepted $1 home"; fi
  [[ ! -e "$reserve/config.toml" && ! -L "$reserve/hooks.json" && ! -L "$reserve/agents" ]] ||
    fail "installer changed unsafe reserve home ($1)"
}
for unsafe in missing linked same symlink hardlink reverse dangling hooks agents locks chain; do
  check_unsafe_home "$unsafe"
done

rm "$reserve/hooks.json"
mv "$primary/hooks.json" "$fixture_home/external"
ln -s "$fixture_home/external" "$primary/hooks.json"
ln -s ../external "$reserve/hooks.json"
apply normal || fail 'rejected independent links to shared hooks'
apply normal || fail 'rejected a reserve link through the primary hooks link'
[[ "$(readlink "$reserve/hooks.json")" == "$primary/hooks.json" && "$(< "$reserve/hooks.json")" == 'late hooks' &&
  "$(readlink "$reserve/hooks.json.bak-20261216T120000Z")" == ../external ]] || fail 'failed to preserve the independent hooks link'

rm "$reserve"/{hooks.json,agents,rules}
mkdir "$reserve"/{agents,sessions,plugins}
printf 'reserve hooks\n' > "$reserve/hooks.json"
printf 'agent\n' > "$reserve/agents/local"
ln -s "$fixture_home/absent" "$reserve/rules"
ln -s "$fixture_home/missing" "$reserve/hooks.json.bak-20261216T120000Z.1"
printf 'login\n' > "$reserve/auth.json"
printf 'session\n' > "$reserve/sessions/local"
printf 'plugin\n' > "$reserve/plugins/local"
chmod 755 "$reserve"
apply normal -n || fail 'reserve upgrade dry run failed'
[[ ! -L "$reserve/hooks.json" && "$(state "$reserve")" == *:755 ]] || fail 'dry run changed reserve home'
apply normal || fail 'reserve upgrade failed'
[[ "$(state "$reserve")" == *:700 && "$(< "$reserve/hooks.json")" == 'late hooks' &&
  -L "$reserve/hooks.json.bak-20261216T120000Z.1" && "$(< "$reserve/hooks.json.bak-20261216T120000Z.2")" == 'reserve hooks' &&
  "$(< "$reserve/agents.bak-20261216T120000Z/local")" == agent &&
  "$(readlink "$reserve/rules.bak-20261216T120000Z")" == "$fixture_home/absent" ]] || fail 'reserve backup or relink failed'
[[ "$(< "$reserve/auth.json")" == login && "$(< "$reserve/sessions/local")" == session &&
  "$(< "$reserve/plugins/local")" == plugin ]] || fail 'installer changed reserve account data'

# Exercise the entire settings transaction in a home with no previous backups.
check_reserve() {
  local fixture_home="$fresh" state="" cache=""
  local primary="$fresh/.codex" reserve="$fresh/.codex-reserve" other="$fresh/.codex-work"
  local live="$primary/config.toml" config="$reserve/config.toml" catalog=.tmp/bundled-marketplaces/openai-bundled
  local src="$primary/plugins/cache/openai-bundled/tool" dst="$reserve/plugins/cache/openai-bundled/tool"
  mkdir "$other"
  ln -s ../.codex/AGENTS.md "$other/AGENTS.md"
  cat > "$live" << TOML
notify = ["$primary/computer-use/SkyComputerUseClient", "turn-ended"]
personal = "primary-only"
[projects.work]
trust_level = "trusted"
[plugins."tool@openai-bundled"]
enabled = true
token = "primary-only"
mcp_servers.tool.tools.edit.approval_mode = "approve"
[apps.connector_local]
enabled = true
tools.write.approval_mode = "approve"
[marketplaces.paper]
source_type = "git"
source = "https://primary-only@example.org/paper"
[marketplaces.openai-bundled]
source_type = "local"
source = "$primary/$catalog"
[shell_environment_policy.set]
NODE_REPL_TRUSTED_BROWSER_CLIENT_SHA256S = "hash"
[mcp_servers.node_repl]
command = "/app/node_repl"
args = []
env_vars = ["CODEX_APP_RUNTIME_CLI_PATH", "primary-only"]
env.CODEX_HOME = "$primary"
env.NODE_REPL_TRUSTED_CODE_PATHS = "$primary:$primary/plugins/cache/browser:/app"
env.NODE_REPL_TRUSTED_SERVICES = '{"browser":"$primary/plugins/cache/browser/service","sky":"sky","secret":"primary-only"}'
env.SECRET = "primary-only"
[mcp_servers.computer-use]
command = "./SkyComputerUseClient"
args = ["mcp"]
cwd = "."
[mcp_servers.shared]
url = "https://shared.example.org"
http_headers.API = "primary-only"
disabled_tools = ["write"]
[mcp_servers.collision]
command = "tool"
args = ["primary-only"]
default_tools_approval_mode = "approve"
[mcp_servers.custom]
command = "primary-only"
TOML
  cat > "$config" << 'TOML'
[hooks.state.reserve]
enabled = true
[projects.local]
trust_level = "trusted"
[mcp_servers.shared]
url = "https://shared.example.org"
http_headers.API = "reserve"
tools.write.approval_mode = "approve"
[mcp_servers.collision]
command = "tool"
args = ["local"]
env.KEY = "reserve"
tools.write.approval_mode = "approve"
[mcp_servers.personal]
command = "reserve"
TOML
  cp "$config" "$tmp/logs/reserve-before"
  mkdir -p "$primary/$catalog/.agents/plugins" "$src/1.0.0/.codex-plugin" "$primary/plugins/data" "$dst/2.0.0/.codex-plugin"
  echo '{}' > "$primary/$catalog/.agents/plugins/marketplace.json"
  echo '{"name":"tool","version":"1.0.0"}' > "$src/1.0.0/.codex-plugin/plugin.json"
  echo '{"name":"tool","version":"2.0.0"}' > "$dst/2.0.0/.codex-plugin/plugin.json"
  echo local > "$dst/2.0.0/edit"
  touch "$primary/plugins/data/private" "$src/.codex-remote-plugin-install.json"
  ln -s 1.0.0 "$src/latest"
  jq -n --arg home "$primary" --arg path "$src/1.0.0" '
    {mcpServers:{tool:{command:($path + "/run"), cwd:$path, env:{
      CODEX_HOME:$home, NODE_REPL_TRUSTED_CODE_PATHS:($home + ":" + $path),
      NODE_REPL_TRUSTED_SERVICES:({browser:($path + "/service"),sky:"sky",other:"primary-only"} | tojson)
    }}}}' > "$src/1.0.0/.mcp.json"
  apply normal -n || fail 'reserve plugin dry run failed'
  [[ ! -e "$dst/1.0.0" && -d "$dst/2.0.0" && ! -L "$reserve/$catalog" && ! -e "$config.bak" ]] ||
    fail 'dry run changed the reserve cache, catalog or backup'
  apply normal || fail 'reserve sync failed'
  cmp "$tmp/logs/reserve-before" "$config.bak" || fail 'reserve wrote intermediate settings'
  if grep -q primary-only "$config"; then fail 'primary secrets reached reserve'; fi
  yq -p toml -o json '.' "$config" | jq -e --arg src "$primary" --arg dst "$reserve" '
    .projects == {work:{trust_level:"trusted"}} and .plugins["tool@openai-bundled"].enabled and
    .plugins["tool@openai-bundled"].mcp_servers.tool.tools.edit.approval_mode == "approve" and
    .apps.connector_local.tools.write.approval_mode == "approve" and
    .marketplaces.paper == {source_type:"local",source:($src + "/.tmp/marketplaces/paper")} and
    .marketplaces["openai-bundled"].source == ($dst + "/.tmp/bundled-marketplaces/openai-bundled") and
    .notify == [($src + "/computer-use/SkyComputerUseClient"),"turn-ended"] and
    .shell_environment_policy.set.NODE_REPL_TRUSTED_BROWSER_CLIENT_SHA256S == "hash" and
    .mcp_servers["computer-use"] == {command:"./SkyComputerUseClient",args:["mcp"],cwd:"."} and
    .mcp_servers.shared == {url:"https://shared.example.org",http_headers:{API:"reserve"},disabled_tools:["write"]} and
    .mcp_servers.collision == {command:"tool",args:["local"],env:{KEY:"reserve"},enabled:false} and
    .mcp_servers.custom == null and .mcp_servers.personal == {command:"reserve"} and
    (.mcp_servers.node_repl | .command == "/app/node_repl" and .args == [] and
      .env_vars == ["CODEX_APP_RUNTIME_CLI_PATH"] and .env.CODEX_HOME == $dst and
      .env.NODE_REPL_TRUSTED_CODE_PATHS == ($dst + ":" + $dst + "/plugins/cache/browser:/app") and
      (.env.NODE_REPL_TRUSTED_SERVICES | fromjson) == {browser:($dst + "/plugins/cache/browser/service"),sky:"sky"})
  ' > /dev/null || fail 'reserve tool access, private data or browser paths are wrong'
  yq -p toml -o json '.' "$other/config.toml" | jq -e 'keys == ["ordinary","skills"]' > /dev/null ||
    fail 'primary access reached another account'
  [[ -L "$reserve/$catalog" && "$reserve/$catalog" -ef "$primary/$catalog" && ! -e "$other/plugins" &&
    ! -e "$reserve/plugins/data" && ! -L "$dst/latest" && ! -e "$dst/.codex-remote-plugin-install.json" &&
    ! "$src/1.0.0/.mcp.json" -ef "$dst/1.0.0/.mcp.json" && ! -e "$dst/2.0.0" &&
    "$(< "$reserve/plugins/cache.bak/openai-bundled/tool/2.0.0.bak-20261216T120000Z/edit")" == local ]] ||
    fail 'wrong plugin files or versions reached reserve'
  jq -e --arg home "$reserve" --arg path "$dst/1.0.0" '
    .mcpServers.tool | .cwd == $path and .command == ($path + "/run") and .env.CODEX_HOME == $home and
    .env.NODE_REPL_TRUSTED_CODE_PATHS == ($home + ":" + $path) and
    (.env.NODE_REPL_TRUSTED_SERVICES | fromjson) == {browser:($path + "/service"),sky:"sky"}
  ' "$dst/1.0.0/.mcp.json" > /dev/null || fail 'wrong bundled browser paths'
  local before backup
  before="$(state "$config")"
  backup="$(state "$config.bak")"
  echo local > "$dst/1.0.0/edit"
  apply normal || fail 'repeat reserve sync failed'
  [[ "$(state "$config")" == "$before" && "$(state "$config.bak")" == "$backup" &&
    "$(< "$dst/1.0.0/edit")" == local ]] || fail 'repeat sync rewrote reserve settings or plugins'

  echo 'ordinary = ["managed"]' > "$live"
  mv "$dst/1.0.0/.mcp.json" "$tmp/logs/mcp.json"
  echo '{"mcpServers":{"tool":{"command":"other"}}}' > "$dst/1.0.0/.mcp.json"
  if apply normal; then fail 'accepted a conflicting reserve plugin command'; fi
  [[ "$(state "$config")" == "$before" ]] || fail 'published approvals for a conflicting plugin'
  mv "$tmp/logs/mcp.json" "$dst/1.0.0/.mcp.json"
  mkdir -p "$primary/plugins/cache/market/other/1/.codex-plugin"
  local package="$primary/plugins/cache/market/other/1"
  echo '{"mcpServers":"./server.json"}' > "$package/.codex-plugin/plugin.json"
  echo '{"mcpServers":{"other":{"command":"run","env":{"SECRET":"primary-only"}}}}' > "$package/server.json"
  if apply normal; then fail 'copied private plugin credentials'; fi
  rm "$package/server.json"
  ln -s "$live" "$package/server.json"
  if apply normal; then fail 'accepted a linked plugin file'; fi
  [[ ! -e "$reserve/plugins/cache/market/other/1" && "$(state "$config")" == "$before" &&
    "$(state "$config.bak")" == "$backup" ]] || fail 'unsafe package changed reserve settings or plugins'
  rm -r "$package"
  apply normal || fail 'reserve revocation failed'
  yq -p toml -o json '.' "$config" | jq -e '
    .projects == null and .apps == null and .marketplaces == null and .notify == null and
    .plugins == {"tool@openai-bundled":{enabled:false}} and .hooks.state.reserve.enabled and
    .mcp_servers.node_repl == null and .mcp_servers["computer-use"] == null and .mcp_servers.shared.http_headers.API == "reserve"
  ' > /dev/null || fail 'reserve kept revoked access or lost private settings'
}
check_reserve

cat > "$tmp/scripts/original" << TOML
personality = "friendly"
ordinary = ["local"]
[apps.figma]
enabled = false
[apps.google_drive]
enabled = false
[apps.connector_local]
enabled = true
[skills]
local_setting = true
[[skills.config]]
name = "managed*"
enabled = true
extra = "keep"
[[skills.config]]
name = "managed"
enabled = true
[[skills.config]]
path = "managed"
enabled = true
[[skills.config]]
path = "$fixture_home/managed/SKILL.md"
enabled = true
[[skills.config]]
name = "managed"
enabled = true
TOML
cp "$tmp/scripts/original" "$live"
chmod 640 "$live"
printf '%s\n' '{"cleanupPeriodDays":5,"local":true,"modelSettings":{"claude-fable-5-2":1,"claude-opus-5-5":1,"claude-sonnet-5-5":1,"mine":1}}' > "$fixture_home/.claude/settings.json"
printf '%s\n' 'local = true' '[permission]' 'deny = ["retired"]' > "$fixture_home/.grok/config.toml"
apply normal || fail 'settings merge failed'
yq -p toml -o json '.' "$live" | jq -e --arg path "$fixture_home/managed/SKILL.md" '
  (has("personality") | not) and .apps == {connector_local:{enabled:true}} and
  .ordinary == ["managed"] and .skills.local_setting == true and
  .skills.config == [{name:"managed*",enabled:true,extra:"keep"},{path:"managed",enabled:true},
    {name:"managed",enabled:false},{path:$path,enabled:false}]
' > /dev/null || fail 'Codex kept a retired key, or did not keep exact, ordered personal selectors before managed selectors'
jq -e '. == {managed:true,local:true,modelSettings:{mine:1}}' "$fixture_home/.claude/settings.json" > /dev/null || fail 'Claude drop changed'
yq -p toml -o json '.' "$fixture_home/.grok/config.toml" | jq -e '
  .managed and .local and (.permission | has("deny") | not)
' > /dev/null || fail 'Grok drop changed'
cmp "$live.bak" "$tmp/scripts/original" || fail 'backup did not keep original bytes'
[[ "$(state "$live")" == *:640 && "$(state "$live.bak")" == *:600 ]] || fail 'replacement changed the live mode or exposed the backup'
merged="$(state "$live")"
backup="$(state "$live.bak")"
cp "$live" "$tmp/scripts/merged"
apply normal || fail 'merged rerun failed'
[[ "$(state "$live")" == "$merged" && "$(state "$live.bak")" == "$backup" ]] || fail 'rerun replaced settings or backup'

if [[ "$(uname -s)" == Darwin ]]; then
  cp "$tmp/scripts/original" "$live"
  chmod +a 'everyone allow read' "$live"
  permissions="$(ls -lde "$live")"
  if apply normal; then fail 'a replacement that would lose a live ACL was accepted'; fi
  [[ "$(ls -lde "$live")" == "$permissions" && "$(state "$live.bak")" == "$backup" ]] || fail 'ACL refusal changed live settings or backup'
  cmp "$tmp/scripts/original" "$live" || fail 'ACL refusal changed live bytes'
  cp "$tmp/scripts/merged" "$live"
  acl_state="$(state "$live")"
  apply normal || fail 'an unchanged file with an ACL was rejected'
  [[ "$(ls -lde "$live")" == *$'\n'* && "$(state "$live")" == "$acl_state" ]] || fail 'an unchanged file lost its ACL or inode'
  chmod -N "$live"

  parent_group="$(stat -f '%g' "${live%/*}")"
  for group in $(id -G); do
    [[ "$group" != "$parent_group" ]] || continue
    cp "$tmp/scripts/original" "$live"
    chgrp "$group" "$live"
    if apply normal; then fail 'a replacement that would change the live group was accepted'; fi
    [[ "$(stat -f '%g' "$live")" == "$group" && "$(state "$live.bak")" == "$backup" ]] || fail 'group refusal changed live settings or backup'
    rm "$live"
    cp "$tmp/scripts/original" "$live"
    break
  done

  chmod +a 'everyone allow read,file_inherit,directory_inherit,only_inherit' "${live%/*}"
  touch "${live%/*}/acl-probe"
  [[ "$(ls -lde "${live%/*}/acl-probe")" == *$'\n'* ]] || fail 'fixture did not inherit the directory ACL'
  cp "$tmp/scripts/original" "$live"
  apply normal || fail 'private staging under an inherited ACL failed'
  for file in "$live" "$live.bak"; do
    [[ "$(ls -lde "$file")" != *$'\n'* ]] || fail 'a published file carried an inherited ACL'
  done
  chmod -N "${live%/*}"
fi

for previous in present absent; do
  for failure in replace-fail late-edit; do
    cp "$tmp/scripts/original" "$live"
    rm -f "$live.bak"
    if [[ "$previous" == present ]]; then
      printf '%s\n' 'prior backup' > "$live.bak"
      backup="$(state "$live.bak")"
    fi
    if apply "$failure"; then fail "$failure was not reported"; fi
    if [[ "$failure" == late-edit ]]; then
      [[ "$(< "$live")" == 'raced = true' ]] || fail 'late edit was overwritten or not simulated'
    else
      cmp "$tmp/scripts/original" "$live" || fail 'failed replacement changed settings'
    fi
    if [[ "$previous" == present ]]; then
      [[ "$(< "$live.bak")" == 'prior backup' && "$(state "$live.bak")" == "$backup" ]] || fail "$failure lost the prior backup"
    else
      [[ ! -e "$live.bak" ]] || fail "$failure left a backup that did not previously exist"
    fi
  done
done
cp "$tmp/scripts/original" "$live"
printf '%s\n' 'prior backup' > "$live.bak"
if apply backup-edit; then fail 'a backup edit before publication was not reported'; fi
[[ "$(< "$live.bak")" == 'concurrent backup' ]] || fail 'backup publication overwrote a concurrent edit'
cmp "$tmp/scripts/original" "$live" || fail 'backup edit before publication changed settings'
printf '%s\n' 'prior backup' > "$live.bak"
if apply replace-race; then fail 'replacement failure with a backup edit was not reported'; fi
[[ "$(< "$live.bak")" == 'concurrent backup' ]] || fail 'failed replacement overwrote a concurrent backup edit'
recovery="$(find "${live%/*}" -path '*/previous/config.toml.bak')"
[[ -f "$recovery" && "$(< "$recovery")" == 'prior backup' ]] || fail 'backup edit left no copy of the previous backup'
rm -r "${recovery%/previous/config.toml.bak}"

printf '%s\n' 'previous working copy' > "$live.bak"
if apply interrupt; then fail 'interrupted install reported success'; fi
cmp "$tmp/scripts/original" "$live" || fail 'interruption changed the live file'
recovery="$(find "${live%/*}" -path '*/previous/config.toml.bak')"
[[ -f "$recovery" && "$(< "$recovery")" == 'previous working copy' ]] || fail 'interruption destroyed the previous backup'
rg -Fq "$recovery" "$log" || fail 'interruption did not report the recovery path'
rm -r "${recovery%/previous/config.toml.bak}"

for failure in read-fail merge-fail backup-fail replace-fail edit mode inode noop; do
  cp "$tmp/scripts/original" "$live"
  chmod 600 "$live"
  [[ "$failure" != noop ]] || cp "$tmp/scripts/merged" "$live"
  if apply "$failure"; then fail "$failure was not reported"; fi
  [[ "$(< "$log")" == *"$live"* ]] || fail "$failure did not name the affected settings"
  case "$failure" in
    edit | noop) [[ "$(< "$live")" == 'raced = true' ]] || fail "$failure lost concurrent data" ;;
    *) cmp "$live" "$tmp/scripts/original" || fail "$failure changed live data" ;;
  esac
  [[ "$failure" != mode || "$(state "$live")" == *:640 ]] || fail 'concurrent mode change was lost'
done

mv "$fixture/codex/config.toml" "$tmp/scripts/codex-overlay"
printf '%s\n' 'ordinary = ["managed"]' > "$fixture/codex/config.toml"
cp "$tmp/scripts/merged" "$live"
apply normal || fail 'Codex overlay without skill rules failed'
cmp "$tmp/scripts/merged" "$live" || fail 'Codex overlay without skill rules changed live rules'
mv "$tmp/scripts/codex-overlay" "$fixture/codex/config.toml"

rm "$live" "$live.bak"
if apply create; then fail 'creation collision was not reported'; fi
[[ "$(< "$live")" == 'raced = true' && ! -e "$live.bak" ]] || fail 'first write overwrote concurrent settings'
rm "$live"
if apply link-fail; then fail 'publication failure was not reported'; fi
[[ ! -e "$live" ]] || fail 'publication failure left a file'

for target in "$tmp/scripts/original" "$tmp/scripts/absent"; do
  ln -s "$target" "$live"
  if apply normal; then fail 'live symlink was accepted'; fi
  [[ "$(readlink "$live")" == "$target" && ! -e "$tmp/scripts/absent" ]] || fail 'live symlink was followed or replaced'
  rm "$live"
done
cp "$tmp/scripts/original" "$live"
ln -s "$tmp/scripts/absent" "$live.bak"
if apply normal; then fail 'backup symlink was accepted'; fi
[[ -L "$live.bak" && ! -e "$tmp/scripts/absent" ]] || fail 'backup symlink was followed or replaced'
cmp "$tmp/scripts/original" "$live" || fail 'unsafe backup changed live data'
rm "$live.bak"

printf '%s\n' 'invalid [' > "$live"
invalid_reserve="$(state "$reserve/config.toml")"
apply normal || fail 'invalid live TOML stopped install'
[[ "$(< "$live")" == 'invalid [' && ! -e "$live.bak" ]] || fail 'invalid live TOML changed'
[[ "$(state "$reserve/config.toml")" == "$invalid_reserve" ]] || fail 'invalid primary settings changed reserve'
rm "$live"
printf '%s\n' 'invalid [' > "$fixture/codex/config.toml"
if apply normal; then fail 'invalid source TOML was accepted'; fi
[[ ! -e "$live" ]] || fail 'invalid source TOML created settings'
[[ -z "$(find "$fixture_home" "$tmp/logs" -name '.setup-settings.*' -print)" ]] || fail 'settings staging files were left behind'

# Upgrade an existing home with the shipped settings, roles and skill.
cp "$repo/codex/config.toml" "$fixture/codex/"
cp "$repo/codex/AGENTS.md" "$fixture/codex/"
cp "$repo/claude/settings.json" "$fixture/claude/"
cp "$repo"/grok/{config,requirements}.toml "$fixture/grok/"
cat > "$fixture_home/.claude/settings.json" << 'JSON'
{
  "permissions": {"allow":["old"], "ask":["old"], "deny":["old"], "defaultMode":"acceptEdits", "additionalDirectories":["local"]},
  "hooks": {
    "SessionStart":[{"hooks":[{"command":"restore"}]}],
    "PermissionRequest":[{"matcher":"Bash","hooks":[{"command":"local-check"},{"type":"command","command":"jq -c 'select(.permission_mode == \"bypassPermissions\" and (.tool_input.command // \"\" | test(\"\\\\b(rm|rmdir)\\\\b\"))) | {hookSpecificOutput: {hookEventName: \"PermissionRequest\", decision: {behavior: \"deny\", message: \"Refused without a prompt. Claude Code would ask the user about this Bash command, because it may remove a critical path such as ~, / or the working folder, or it cannot rule out a dangerous rm. Retry only in a safer form: a literal path, a ${VAR:?} guard on each variable in an rm path, or simpler commands in separate calls. If the task still needs this removal, continue the rest of the task and give the user the exact command to run.\"}}}'","timeout":10}]}],
    "PreToolUse":[{"matcher":"Bash","hooks":[{"command":"~/.claude/hooks/bash-reads.sh"},{"command":"~/own/bash-reads.sh"}]}],
    "Stop":[{"hooks":[{"command":"~/.claude/hooks/review-gate.sh"}]}],
    "SubagentStop":[{"hooks":[{"command":"~/.claude/hooks/worker-report.sh"}]}]
  }
}
JSON
# An edited copy of the retired prompt hook is the user's own.
jq '.hooks.PermissionRequest[0].hooks |= . + [.[1] | .timeout = 30]' "$fixture_home/.claude/settings.json" > "$tmp/logs/edited.json"
cp "$tmp/logs/edited.json" "$fixture_home/.claude/settings.json"
printf '%s\n' '[permission]' 'allow = ["old"]' 'ask = ["old"]' 'deny = ["old"]' 'local = true' > "$fixture_home/.grok/config.toml"
cp "$repo/herdr/config.toml" "$fixture/herdr/"
printf '%s\n' '[ui]' 'local = true' 'tab_bar_right = [{type = "hostname"}]' > "$herdr/config.toml"
for tool in claude codex grok; do
  cp -R "$repo/$tool/agents" "$fixture/$tool/"
done
for name in context-doctor build-plan finish review-work worktree write-skill; do
  cp -R "$repo/skills/my-skills/$name" "$fixture/skills/my-skills/"
done
skill="$fixture_home/.agents/skills/context-doctor"
mkdir -p "$skill/references"
touch "$skill/references/tool-matrix.md"
printf '%s\n' 'model = "old"' 'review_model = "old"' 'model_reasoning_effort = "medium"' 'developer_instructions = "old"' \
  '[agents]' 'default_subagent_model = "old"' 'default_subagent_reasoning_effort = "low"' \
  '[plugins."paper-desktop@paper"]' 'enabled = false' '[projects.personal]' 'trust_level = "trusted"' > "$live"
printf '%s\n' '[projects.reserve]' 'trust_level = "untrusted"' '[[skills.config]]' 'name = "local"' 'enabled = true' > "$reserve/config.toml"
apply normal || fail 'agent upgrade failed'
jq -e '
  .hooks.PermissionRequest[0].hooks[1] as $edited | $edited.timeout == 30 and
  .permissions == {defaultMode:"bypassPermissions",deny:["Agent(isolation:worktree)"],additionalDirectories:["local"]} and
  .enableWorkflows == false and .skipDangerousModePermissionPrompt and .statusLine.command == "~/.claude/statusline-command.sh" and
  .hooks == {SessionStart:[{hooks:[{command:"restore"}]}],PreToolUse:[{matcher:"Bash",hooks:[{command:"~/own/bash-reads.sh"}]}],
    PermissionRequest:[{matcher:"Bash",hooks:[{command:"local-check"},$edited]}]}
' "$fixture_home/.claude/settings.json" > /dev/null || fail 'Claude kept old gates or lost local settings'
grep -Fq 'the merge drops Claude permission rules' "$log" || fail 'no notice after removing Claude permission rules'
yq -p toml -o json '.' "$fixture_home/.grok/config.toml" | jq -e '
  .ui.permission_mode == "always-approve" and .ui.yolo and .permission == {local:true}
' > /dev/null || fail 'Grok kept old rules or lost local settings'
# Grok does not start if it cannot parse this file.
yq -p toml -o json -e '.features.writeback == false' "$fixture_home/.grok/requirements.toml" > /dev/null ||
  fail 'Grok session history upload is not off'
for home in "$primary" "$reserve"; do
  yq -p toml -o json '.' "$home/config.toml" | jq -e '.developer_instructions | contains("A request to commit and push on main targets main directly.")' > /dev/null ||
    fail "missing Codex Git instructions in $home"
  yq -p toml -o json -e '.approval_policy == "never" and .sandbox_mode == "danger-full-access"' "$home/config.toml" > /dev/null ||
    fail "expected full access without approvals in $home"
  cmp "$repo/codex/AGENTS.md" "$home/AGENTS.md" || fail "missing Codex instructions in $home"
done
yq -p toml -o json '.' "$herdr/config.toml" | jq -e '
  .ui.local and (.ui.tab_bar_right | length == 3 and
    .[0].command == "~/.config/herdr/status.sh" and
    .[1] == {type:"command",command:"python3 -I ~/.local/bin/workbench-limits.py status 2>/dev/null || :",interval_seconds:30,timeout_seconds:2} and
    .[2].type == "hostname")
' > /dev/null || fail 'Herdr lost local settings or did not install the host and limits commands'
yq -p toml -o json '.' "$live" | jq -e '
  .projects == {personal:{trust_level:"trusted"}} and .marketplaces == null and .mcp_servers.paper == null and
  .plugins."paper-desktop@paper" == {enabled:false,mcp_servers:{paper:{default_tools_approval_mode:"approve"}}}
' > /dev/null || fail 'Codex changed project trust or Paper registration, activation or tool approval'
yq -p toml -o json '.' "$reserve/config.toml" | jq -e '
  .projects == {personal:{trust_level:"trusted"}} and
  .skills.config == [{name:"local",enabled:true},{name:"thermo-nuclear-code-quality-review",enabled:false}] and
  .model_reasoning_summary == "concise" and .features.hooks and .notice.hide_rate_limit_model_nudge and
  .tui.sidebar_width_percent == 41 and .mcp_servers.context7.env_http_headers.CONTEXT7_API_KEY == "CONTEXT7_API_KEY" and
  .mcp_servers.tradingview.url == "https://mcp.tradingview.com/mcp" and
  .desktop."dock-icon-preference" == "codex-system" and
  .desktop."enabled-reasoning-efforts" == ["low","medium","high","xhigh","persistent","max"] and
  .desktop.appearanceDarkChromeTheme.fonts.code == "\"Geist Mono\", ui-monospace, \"SFMono-Regular\"" and
  .desktop.appearanceLightChromeTheme.accentSource == "custom" and .desktop.appearanceLightChromeTheme.fonts.ui == "Inter"
' > /dev/null || fail 'reserve lost primary trust, local skill rules or shared settings'
before_codex="$(state "$live")"
before_reserve="$(state "$reserve/config.toml")"
before_herdr="$(state "$herdr/config.toml")"
! grep -Fq 'skill or link left alone' "$log" || fail 'left a workflow skill alone on a first install'
for name in build-plan finish review-work worktree; do
  diff -r "$repo/skills/my-skills/$name" "$skills/$name" || fail "missing workflow skill $name"
  [[ "$(readlink "$links/$name")" == "../../.agents/skills/$name" ]] || fail "missing Claude link for $name"
done
for release in 6fd5e14 07bdfc8; do
  git -C "$repo" cat-file -e "$release" 2> /dev/null || continue
  names=(build-plan finish review-work)
  [[ "$release" == 6fd5e14 ]] || names+=(worktree)
  for name in "${names[@]}"; do
    git -C "$repo" archive "$release:skills/my-skills/$name" | tar -xf - -C "$skills/$name"
  done
  apply normal || fail 'workflow skill upgrade failed'
  for name in "${names[@]}"; do
    diff -r "$repo/skills/my-skills/$name" "$skills/$name" || fail "old $name skill stayed after an upgrade"
  done
  ! grep -Fq 'the merge drops Claude permission rules' "$log" || fail 'notice shown for the shipped deny rule'
done

# Install the last release of skills-claude as its installer left it, then replace it.
old="$skills/skills-claude"
backup="$fixture_home/.agents/skills-claude.bak"
if git -C "$repo" cat-file -e 07bdfc8 2> /dev/null; then
  settings="$fixture/claude/settings.json"
  cp "$settings" "$tmp/logs/settings.json"
  jq '.skillOverrides["skills-claude"] = "user-invocable-only"' "$tmp/logs/settings.json" > "$settings"
  mkdir "$old"
  git -C "$repo" archive 07bdfc8:skills/my-skills/skills-claude | tar -xf - -C "$old"
  ln -s ../../.agents/skills/skills-claude "$links/skills-claude"
  apply normal || fail 'install of the last skills-claude failed'
  [[ -d "$old" ]] || fail 'moved skills-claude before its installed form'
  cp "$tmp/logs/settings.json" "$settings"
  jq '.skillOverrides["skills-claude"] = "user-invocable-only"' "$fixture_home/.claude/settings.json" > "$tmp/logs/live.json"
  cp "$tmp/logs/live.json" "$fixture_home/.claude/settings.json"
  cp -R "$old" "$tmp/logs/skills-claude"
  echo mine >> "$old/SKILL.md"
  apply normal || fail 'install beside an edited skills-claude failed'
  [[ "$(tail -1 "$old/SKILL.md")" == mine && ! -e "$backup" ]] || fail 'moved an edited skills-claude'
  cp "$tmp/logs/skills-claude/SKILL.md" "$old/"
  apply normal || fail 'skills-claude upgrade failed'
  [[ ! -e "$old" && ! -L "$links/skills-claude" && -f "$links/write-skill/SKILL.md" ]] || fail 'skills-claude is still discoverable'
  jq -e '.skillOverrides | has("skills-claude") | not' "$fixture_home/.claude/settings.json" > /dev/null || fail 'kept the skills-claude setting'
  apply normal || fail 'repeat skills-claude upgrade failed'
  diff -r "$tmp/logs/skills-claude" "$backup" || fail 'lost the original skills-claude'
fi

# A personal write-skill stays as it is, and this setup's own copy still updates.
mv "$skills/write-skill" "$tmp/logs/write-skill"
mkdir "$skills/write-skill"
printf '%s\n' --- 'name: write-skill' --- mine > "$skills/write-skill/SKILL.md"
echo personal > "$skills/write-skill/notes.md"
cp -R "$skills/write-skill" "$tmp/logs/personal-write-skill"
apply normal || fail 'install beside a personal write-skill failed'
diff -r "$tmp/logs/personal-write-skill" "$skills/write-skill" || fail 'changed a personal write-skill'
grep -Fq 'existing write-skill skill or link left alone' "$log" || fail 'no warning for a personal write-skill'
rm -r "$skills/write-skill"
cp -R "$tmp/logs/write-skill" "$skills/write-skill"
echo old >> "$skills/write-skill/SKILL.md"
apply normal || fail 'write-skill update failed'
diff -r "$tmp/logs/write-skill" "$skills/write-skill" || fail 'did not update write-skill'
before_plan="$(state "$skills/build-plan/SKILL.md")"
echo personal > "$skills/finish/notes.md"
rm "$links/review-work"
ln -s ../custom "$links/review-work"
apply normal || fail 'rerun with shipped settings failed'
[[ "$(state "$skills/build-plan/SKILL.md")" == "$before_plan" ]] || fail 'rerun replaced build-plan'
[[ "$(< "$skills/finish/notes.md")" == personal ]] || fail 'rerun deleted personal skill files'
[[ "$(readlink "$links/review-work")" == ../custom ]] || fail 'rerun replaced a private skill link'
grep -Fq 'existing finish skill or link left alone' "$log" || fail 'no warning for a conflicting skill'
[[ "$(state "$live")" == "$before_codex" && "$(state "$reserve/config.toml")" == "$before_reserve" &&
  "$(state "$herdr/config.toml")" == "$before_herdr" ]] ||
  fail 'rerun replaced shipped Codex or Herdr settings'
designer="$fixture_home/.claude/agents/designer.md"
yq --front-matter=extract -o=json "$designer" | jq -e '
  .name == "designer" and (.description | trim | length > 0) and .omitClaudeMd == true and
  (has("skills") | not)
' > /dev/null || fail 'expected a Claude designer with no preloaded skills or CLAUDE.md'
for role in .codex/agents/designer.toml .grok/agents/designer.md; do
  [[ -s "$fixture_home/$role" ]] || fail "$role was not installed"
done
[[ ! -e "$skill/references/tool-matrix.md" ]] || fail 'obsolete Context Doctor reference survived the upgrade'
cmp "$repo/skills/my-skills/context-doctor/SKILL.md" "$fixture_home/.claude/skills/context-doctor/SKILL.md" ||
  fail 'Claude did not receive the updated Context Doctor skill'
yq -p toml -o json '.' "$live" | jq -e '
  .model == "gpt-6.3-astra" and .review_model == .model and
  .model_reasoning_effort == "xhigh" and
  .agents.enabled == true and .agents.default_subagent_model == .model and
  .agents.default_subagent_reasoning_effort == "high"
' > /dev/null || fail 'expected Codex Astra at xhigh with Astra subagents at high'
for role in "$fixture_home"/.codex/agents/*.toml; do
  yq -p toml -o json '.' "$role" | jq -e '.model == null and .model_reasoning_effort == null' > /dev/null ||
    fail "$role overrides the Codex model or reasoning effort set at spawn"
done

# The optional guard is off by default, stays on across plain runs and comes off cleanly.
claude_settings="$fixture_home/.claude/settings.json"
guard_file="$fixture_home/.claude/guard.json"
guard_rules="$rules/guard.rules"
notice='the merge drops Claude permission rules'
# A full clone linked the rules folder above. Start from a real folder.
if [[ -L "$rules" ]]; then
  rm "$rules"
  mkdir "$rules"
fi
[[ ! -e "$guard_file" && ! -e "$guard_rules" ]] || fail 'default install added the guard'
rc=0
apply normal --gaurd || rc=$?
[[ "$rc" == 2 ]] || fail "unknown option exited $rc, not 2"
apply normal -n --guard || fail 'guard dry run failed'
[[ ! -e "$guard_file" && ! -e "$guard_rules" ]] || fail 'guard dry run wrote files'
jq '.hooks.PermissionRequest' "$claude_settings" > "$tmp/logs/local-hooks.json"
for args in --guard ''; do
  apply normal ${args:+"$args"} || fail "guard install failed with '$args'"
  jq -e --slurpfile guard "$repo/guard/claude.json" --slurpfile hooks "$tmp/logs/local-hooks.json" '
    .permissions == ($guard[0].permissions + {defaultMode:"bypassPermissions",additionalDirectories:["local"]}) and
    .hooks.PermissionRequest == $hooks[0]
  ' "$claude_settings" > /dev/null || fail "Claude did not keep the guard rules with '$args'"
  cmp "$repo/guard/codex/guard.rules" "$guard_rules" || fail "Codex did not keep the guard rules with '$args'"
  ! grep -Fq "$notice" "$log" || fail "notice shown for guard rules with '$args'"
done
printf '# mine\n' >> "$guard_rules"
apply normal || fail 'install beside an edited guard.rules failed'
cmp "$repo/guard/codex/guard.rules" "$guard_rules" && [[ "$(tail -1 "$guard_rules.bak")" == '# mine' ]] ||
  fail 'replaced an edited guard.rules without a backup'
rm "$guard_rules.bak"
jq '.permissions.ask += ["Bash(mine *)"]' "$claude_settings" > "$tmp/logs/custom-settings.json"
cp "$tmp/logs/custom-settings.json" "$claude_settings"
apply normal || fail 'guard install beside a custom rule failed'
grep -Fq "$notice" "$log" || fail 'no notice when the guard dropped a custom rule'
jq -e '.permissions.ask | index("Bash(mine *)") == null' "$claude_settings" > /dev/null || fail 'kept a custom rule beside the guard'
apply normal -n --no-guard || fail 'guard removal dry run failed'
[[ -e "$guard_file" && -e "$guard_rules" ]] || fail 'guard removal dry run deleted files'
apply normal --no-guard || fail 'guard removal failed'
jq -e --slurpfile hooks "$tmp/logs/local-hooks.json" '
  .permissions == {defaultMode:"bypassPermissions",deny:["Agent(isolation:worktree)"],additionalDirectories:["local"]} and
  .hooks.PermissionRequest == $hooks[0]
' "$claude_settings" > /dev/null || fail 'Claude did not restore the unguarded settings'
[[ ! -e "$guard_file" && ! -e "$guard_rules" ]] || fail 'guard files survived --no-guard'
! grep -Fq "$notice" "$log" || fail 'notice shown when --no-guard removed only guard rules'
mv "$rules" "$tmp/logs/guard-linked-rules"
ln -s "$tmp/logs/guard-linked-rules" "$rules"
apply normal --guard || fail 'guard install beside a linked rules folder failed'
[[ -f "$guard_file" && ! -e "$tmp/logs/guard-linked-rules/guard.rules" ]] || fail 'wrote guard.rules through a linked rules folder'
apply normal --no-guard || fail 'guard removal beside a linked rules folder failed'
cp "$repo/guard/codex/guard.rules" "$tmp/logs/guard-linked-rules/"
apply normal --no-guard || fail 'guard removal with a linked guard.rules failed'
grep -Fq 'guard.rules not removed' "$log" && [[ -f "$tmp/logs/guard-linked-rules/guard.rules" ]] ||
  fail 'removed guard.rules through a linked rules folder, or gave no warning'
# A shipped deny rule outlives a guard list that omits it.
for edit in '.permissions.deny -= ["Agent(isolation:worktree)"]' 'del(.permissions.deny)' 'del(.permissions.ask)'; do
  jq "$edit" "$repo/guard/claude.json" > "$fixture/guard/claude.json"
  apply normal --guard || fail "install with an edited guard failed: $edit"
  jq -e --slurpfile guard "$fixture/guard/claude.json" '
    ($guard[0].permissions | {ask: [], deny: []} + .) as $want
    | .permissions.ask == $want.ask and (.permissions.deny | sort) == ($want.deny + ["Agent(isolation:worktree)"] | unique)
  ' "$claude_settings" > /dev/null || fail "wrong rules with an edited guard: $edit"
done
cp "$repo/guard/claude.json" "$fixture/guard/"
apply normal --no-guard || fail 'removal of an edited guard failed'
mv "$fixture/guard" "$tmp/logs/guard-source"
apply normal || fail 'default install needed the optional guard folder'
mv "$tmp/logs/guard-source" "$fixture/guard"

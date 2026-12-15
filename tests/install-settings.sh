#!/usr/bin/env bash
set -euo pipefail

repo="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(cd "$repo" && ./bin/scratch install-settings)"
trap 'rm -rf "$tmp"' EXIT
fixture="$tmp/scripts/setup"
fixture_home="$tmp/downloads/home & team"
fake_bin="$tmp/scripts/bin"
live="$fixture_home/.codex/config.toml"
herdr="$fixture_home/.config/herdr"
log="$tmp/logs/install"
mkdir -p "$tmp/logs" "$fake_bin" "$fixture_home"
mkdir -p "$fixture"/{bin,claude,codex,grok,opencode,src,worktrunk,herdr/plugins/repo-label,herdr-app,skills/{vendored,my-skills}/fixture}
cp "$repo/install.sh" "$fixture/"
cp "$repo"/bin/{quiet,scratch,agent-stats,cs,cs-*.py,agent-browser} "$fixture/bin/"
cp -R "$repo/herdr/agent-detection" "$fixture/herdr/"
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
  defaults:* | herdr:*) exit 0 ;;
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
    [[ "$1" != "$LIVE" ]] || exit 99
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
for tool in defaults herdr curl install link ln mv cat yq; do
  ln -s stub "$fake_bin/$tool"
done

apply() (
  umask 000
  local test="$1"
  shift
  export REAL_PATH="$PATH"
  PATH="$fake_bin:$PATH" HOME="$fixture_home" TMPDIR="$tmp/logs" \
    WRITE_TEST="$test" LIVE="$live" /bin/bash "$fixture/install.sh" "$@" > "$log" 2>&1
)

fail() {
  printf '%s\n' "$1" >&2
  cat "$log" >&2
  exit 1
}

state() {
  if [[ "$(uname -s)" == Darwin ]]; then stat -f '%i:%Lp' "$1"; else stat -c '%i:%a' "$1"; fi
}

apply normal -n || fail 'dry run failed'
[[ ! -e "$fixture_home/.codex" && ! -e "$herdr" && ! -e "$fixture_home/.local/bin" ]] || fail 'dry run wrote files'
apply normal || fail 'initial install failed'
cmp "$repo/herdr/agent-detection/agy.toml" "$herdr/agent-detection/agy.toml" || fail 'agy detection was not installed'
for helper in cs-agy.py cs-codex.py cs-limits.py; do
  cmp "$repo/bin/$helper" "$fixture_home/.local/bin/$helper" || fail "$helper was not installed"
done
[[ "$(state "$live")" == *:600 && ! -e "$live.bak" ]] || fail 'first file was not private or got a backup'
initial="$(state "$live")"
apply normal || fail 'first rerun failed'
[[ "$(state "$live")" == "$initial" && ! -e "$live.bak" ]] || fail 'first rerun replaced settings or made a backup'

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
printf '%s\n' '{"cleanupPeriodDays":5,"local":true}' > "$fixture_home/.claude/settings.json"
printf '%s\n' 'local = true' '[permission]' 'deny = ["retired"]' > "$fixture_home/.grok/config.toml"
apply normal || fail 'settings merge failed'
yq -p toml -o json '.' "$live" | jq -e --arg path "$fixture_home/managed/SKILL.md" '
  (has("personality") | not) and .apps == {connector_local:{enabled:true}} and
  .ordinary == ["managed"] and .skills.local_setting == true and
  .skills.config == [{name:"managed*",enabled:true,extra:"keep"},{path:"managed",enabled:true},
    {name:"managed",enabled:false},{path:$path,enabled:false}]
' > /dev/null || fail 'Codex kept a retired key, or did not keep exact, ordered personal selectors before managed selectors'
jq -e '. == {managed:true,local:true}' "$fixture_home/.claude/settings.json" > /dev/null || fail 'Claude drop changed'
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
apply normal || fail 'invalid live TOML stopped install'
[[ "$(< "$live")" == 'invalid [' && ! -e "$live.bak" ]] || fail 'invalid live TOML changed'
rm "$live"
printf '%s\n' 'invalid [' > "$fixture/codex/config.toml"
if apply normal; then fail 'invalid source TOML was accepted'; fi
[[ ! -e "$live" ]] || fail 'invalid source TOML created settings'
[[ -z "$(find "$fixture_home" "$tmp/logs" -name '.setup-settings.*' -print)" ]] || fail 'settings staging files were left behind'

# Upgrade an existing home with the shipped settings, roles and skill.
cp "$repo/codex/config.toml" "$fixture/codex/"
cp "$repo/herdr/config.toml" "$fixture/herdr/"
printf '%s\n' '[ui]' 'local = true' 'tab_bar_right = [{type = "hostname"}]' > "$herdr/config.toml"
for tool in claude codex grok opencode; do
  cp -R "$repo/$tool/agents" "$fixture/$tool/"
done
cp -R "$repo/skills/my-skills/context-doctor" "$fixture/skills/my-skills/"
skill="$fixture_home/.agents/skills/context-doctor"
mkdir -p "$skill/references"
touch "$skill/references/tool-matrix.md"
printf '%s\n' 'model = "old"' 'review_model = "old"' 'model_reasoning_effort = "medium"' \
  '[agents]' 'default_subagent_model = "old"' 'default_subagent_reasoning_effort = "low"' \
  '[plugins."paper-desktop@paper"]' 'enabled = false' '[projects.personal]' 'trust_level = "trusted"' > "$live"
apply normal || fail 'agent upgrade failed'
yq -p toml -o json '.' "$herdr/config.toml" | jq -e '
  .ui.local and (.ui.tab_bar_right | length == 3 and
    .[0].command == "~/.config/herdr/status.sh" and
    .[1] == {type:"command",command:"python3 -I ~/.local/bin/cs-limits.py status 2>/dev/null || :",interval_seconds:30,timeout_seconds:2} and
    .[2].type == "hostname")
' > /dev/null || fail 'Herdr lost local settings or did not install the host and limits commands'
yq -p toml -o json '.' "$live" | jq -e '
  .projects == {personal:{trust_level:"trusted"}} and .marketplaces == null and .mcp_servers.paper == null and
  .plugins."paper-desktop@paper" == {enabled:false,mcp_servers:{paper:{default_tools_approval_mode:"approve"}}}
' > /dev/null || fail 'Codex changed project trust or Paper registration, activation or tool approval'
before_codex="$(state "$live")"
before_herdr="$(state "$herdr/config.toml")"
apply normal || fail 'rerun with shipped settings failed'
[[ "$(state "$live")" == "$before_codex" && "$(state "$herdr/config.toml")" == "$before_herdr" ]] ||
  fail 'rerun replaced shipped Codex or Herdr settings'
designer="$fixture_home/.claude/agents/designer.md"
yq --front-matter=extract -o=json "$designer" | jq -e '
  .name == "designer" and (.description | trim | length > 0) and .omitClaudeMd == true and
  (has("skills") | not) and (.tools | split(",") | map(trim) | sort == ["Glob", "Grep", "Read"])
' > /dev/null || fail 'expected a Claude designer with read-only tools and no preloaded skills or CLAUDE.md'
for role in .codex/agents/designer.toml .grok/agents/designer.md .config/opencode/agents/designer.md; do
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

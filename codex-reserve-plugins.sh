# shellcheck shell=bash
# The desktop app writes these settings in both config.toml and bundled plugins.
codex_node_env='[
  "CODEX_HOME", "CODEX_CLI_PATH", "NODE_REPL_NATIVE_PIPE_CONNECT_TIMEOUT_MS",
  "NODE_REPL_NODE_MODULE_DIRS", "NODE_REPL_NODE_PATH", "NODE_REPL_TRUSTED_CODE_PATHS",
  "NODE_REPL_TRUSTED_SERVICES", "NODE_REPL_LAZY_TRUSTED_WORKER", "NODE_REPL_ENABLE_AUDIO",
  "NODE_REPL_INSTRUCTIONS_USE_CASE_BROWSER", "NODE_REPL_INSTRUCTIONS_USE_CASE_CHROME",
  "NODE_REPL_INSTRUCTIONS_USE_CASE_COMPUTER_USE", "BROWSER_USE_AVAILABLE_BACKENDS",
  "BROWSER_USE_TINYSKY_ENABLED", "BROWSER_USE_CODEX_APP_BUILD_FLAVOR", "BROWSER_USE_CODEX_APP_VERSION",
  "SKY_CUA_SERVICE_PATH", "SKY_ENABLE_AUDIO", "SKY_AUDIO_MODEL_ALLOWLIST"
]'

# The same desktop services can be registered in TOML or in a bundled plugin.
codex_reserve_jq=$(cat << 'JQ'
  def reserve_path:
    if . == $src or startswith($src + "/plugins/cache/") then $dst + ltrimstr($src) else . end;
  def reserve_services:
    (.env.NODE_REPL_TRUSTED_CODE_PATHS | select(. != null)) |=
      (split(":") | map(reserve_path) | join(":"))
    | (.env.NODE_REPL_TRUSTED_SERVICES | select(. != null)) |= (
        (try fromjson catch error("invalid NODE_REPL_TRUSTED_SERVICES"))
        | (pick((.browser, .sky) | strings) // {})
        | (.browser | strings) |= reserve_path
        | tojson);
JQ
)

# Neither account may reach the other's writable cache through a link.
check_plugin_dirs() {
  local dir
  for dir in "$@"; do
    if [[ -L "$dir" || (-e "$dir" && ! -d "$dir") ]]; then
      echo "codex-reserve: expected a separate plugin directory at $dir" >&2
      return 1
    fi
  done
}

check_plugin_files() {
  local unsafe
  unsafe=$(find "$1" ! -type d ! \( -type f -links 1 \) -print -quit) || return 1
  if [[ -n "$unsafe" ]]; then
    echo "codex-reserve: unsafe plugin entry at $unsafe" >&2
    return 1
  fi
}

# The manifest can register servers inline or name a file relative to the package.
plugin_mcp_reference() {
  local reference
  reference=$(jq -er '
    .mcpServers |
    if . == null or type == "object" then ""
    elif type == "string" and (test("[[:cntrl:]]") | not) then .
    else error("invalid mcpServers") end
  ' "$1/.codex-plugin/plugin.json") || return 1
  if [[ "$reference" == /* || "/$reference/" == */../* || (-n "$reference" && ! -f "$1/$reference") ]]; then
    echo "codex-reserve: expected an MCP file inside ${2:-$1}" >&2
    return 1
  fi
  printf '%s\n' "$reference"
}

# Compare the commands and endpoints that receive tool approvals. A local
# install of the same version can have its own headers and environment.
plugin_transports() {
  local reference file
  local -a files=("$1/.codex-plugin/plugin.json")
  reference=$(plugin_mcp_reference "$1") || return 1
  for file in .mcp.json "$reference"; do
    [[ -f "$1/$file" ]] && files+=("$1/$file")
  done
  jq -csS --arg src "$HOME/.codex" --arg dst "$HOME/.codex-reserve" --arg package "$1" "$codex_reserve_jq"'
    .[0] |= {mcpServers: (.mcpServers | if type == "object" then . else {} end)}
    | map((.mcpServers // .) | map_values(
        {url, command, args: (.args // []), cwd}
        | if $package | startswith($src + "/plugins/cache/openai-bundled/") then
            ((.command, .cwd) | strings) |= reserve_path
          else . end))
  ' "${files[@]}"
}

# All packages must use the reserve login. Only new copies need the additional
# check for literal headers and private environment values from primary.
check_plugin_mcp() {
  local file reference
  reference=$(plugin_mcp_reference "$@") || return 1
  for file in .codex-plugin/plugin.json .mcp.json "$reference"; do
    [[ -f "$1/$file" ]] || continue
    jq -es --arg reserve "$HOME/.codex-reserve" --arg source "${2:-}" \
      --arg bundled "$HOME/.codex/plugins/cache/openai-bundled/" --argjson node_env "$codex_node_env" '
      (if $source | startswith($bundled) then $node_env + [
        "CODEX_MCP_PARENT_BINDING_ID", "CUA_REPL_CONFIRMATION_POLICY_CONFIG", "CUA_REPL_OMIT_CONFIRMATION_POLICY",
        "CUA_REPL_ENABLED_SURFACES", "NODE_REPL_UNTRUSTED_ENV_ALLOWLIST", "NODE_REPL_JS_BANNER", "NODE_REPL_TOOL_OVERRIDES"
      ] else ["CODEX_HOME"] end) as $allowed
      | length == 1 and all(.. | objects;
        ((has("CODEX_HOME") | not) or .CODEX_HOME == $reserve) and
        ($source == "" or (
          .http_headers == null and .httpHeaders == null and .headers == null and .bearer_token == null and
          (((.env // {}) | keys) - $allowed == []))))
    ' "$1/$file" > /dev/null && continue
    echo "codex-reserve: check CODEX_HOME, headers and environment in ${2:-$1}/$file" >&2
    return 1
  done
}

# Publish whole packages so a failed copy does not block a later install.
copy_plugin_version() (
  local source="$1" dest="$2" version="${1##*/}" stage primary reserve
  check_plugin_files "$source" || return 1
  if [[ -d "$dest/$version" ]]; then
    check_plugin_files "$dest/$version" && check_plugin_mcp "$dest/$version" || return 1
    primary=$(plugin_transports "$source") || return 1
    reserve=$(plugin_transports "$dest/$version") || return 1
    if [[ "$primary" != "$reserve" ]]; then
      echo "codex-reserve: different MCP registrations at $source and $dest/$version" >&2
      return 1
    fi
    return
  fi
  mkdir -p "$dest" || return 1
  stage=$(mktemp -d "$dest/.plugin.XXXXXX") || return 1
  trap 'rm -rf "$stage"' EXIT
  cp -RP "$source" "$stage/" || return 1
  # A concurrent plugin update can change the source during the copy.
  check_plugin_files "$stage/$version" || return 1
  # The desktop app writes absolute paths into bundled MCP settings.
  if [[ "$source" == "$HOME/.codex/plugins/cache/openai-bundled/"* && -f "$stage/$version/.mcp.json" ]]; then
    jq --arg src "$HOME/.codex" --arg dst "$HOME/.codex-reserve" "$codex_reserve_jq"'
      .mcpServers[] |= (
        if .env.CODEX_HOME == $src then .env.CODEX_HOME = $dst else . end |
        reserve_services |
        ((.command, .cwd) | strings) |= reserve_path
      )
    ' "$stage/$version/.mcp.json" > "$stage/mcp.json" || return 1
    mv "$stage/mcp.json" "$stage/$version/.mcp.json" || return 1
  fi
  check_plugin_mcp "$stage/$version" "$source" || return 1
  mv -n "$stage/$version" "$dest/" && [[ ! -e "$stage/$version" ]]
)

# Codex looks for the bundled catalog under the running account's CODEX_HOME.
link_bundled_catalog() {
  local path=".tmp/bundled-marketplaces/openai-bundled" manifest=".agents/plugins/marketplace.json"
  local source="$HOME/.codex/$path" dest="$HOME/.codex-reserve/$path"
  check_plugin_dirs "$HOME/.codex/.tmp" "${source%/*}" "$source" "$source/.agents" "$source/.agents/plugins" || return 1
  if [[ -L "$source/$manifest" ]]; then
    echo "codex-reserve: unexpected catalog link at $source/$manifest" >&2
    return 1
  fi
  [[ -f "$source/$manifest" ]] || return 0
  check_plugin_dirs "$HOME/.codex-reserve/.tmp" "${dest%/*}" || return 1
  if [[ -L "$dest" ]]; then
    points_to "$dest" "$source" && return 0
  elif [[ ! -e "$dest" ]]; then
    mkdir -p "${dest%/*}" && ln -s "$source" "${dest%/*}/"
    return
  else
    check_plugin_dirs "$dest" "$dest/.agents" "$dest/.agents/plugins" || return 1
    [[ ! -L "$dest/$manifest" && -f "$dest/$manifest" ]] && return 0
  fi
  echo "codex-reserve: check the bundled catalog at $dest" >&2
  return 1
}

back_up_plugin() {
  local path="$1" dir="$2" stamp backup n=0
  stamp="$(date -u +%Y%m%dT%H%M%SZ)" || return 1
  backup="$dir/${path##*/}.bak-$stamp"
  while [[ -e "$backup" || -L "$backup" ]]; do
    n=$((n + 1))
    backup="$dir/${path##*/}.bak-$stamp.$n"
  done
  mkdir -p "$dir" || return 1
  # mv -n can return success when another writer claimed the backup name.
  if ! mv -n "$path" "$backup" || [[ -e "$path" || -L "$path" ]]; then
    echo "codex-reserve: could not move $path to $backup" >&2
    return 1
  fi
  echo "codex-reserve: moved $path to $backup"
}

copy_reserve_plugins() (
  local src="$HOME/.codex/plugins/cache" dst="$HOME/.codex-reserve/plugins/cache" market plugin package dest shared backup
  _codex_login_safe "$HOME/.codex" || return 1
  check_plugin_dirs "$HOME/.codex" "${src%/*}" "$src" "${dst%/*}" "$dst" || return 1
  link_bundled_catalog || return 1
  shopt -s nullglob
  for market in "$src"/*; do
    check_plugin_dirs "$market" "$dst/${market##*/}" || return 1
    for plugin in "$market"/*; do
      dest="$dst/${market##*/}/${plugin##*/}"
      check_plugin_dirs "$plugin" "$dest" || return 1
      # Leave aliases, remote install records and unversioned packages alone.
      shared=false
      for package in "$plugin"/[0-9]*; do
        check_plugin_dirs "$package" "$dest/${package##*/}" || return 1
        [[ -f "$package/.codex-plugin/plugin.json" ]] || continue
        shared=true
        copy_plugin_version "$package" "$dest" || return 1
      done
      # Codex can load a newer reserve version with the primary approvals.
      [[ "$shared" == true ]] || continue
      for package in "$dest"/[0-9]*; do
        check_plugin_dirs "$package" || return 1
        [[ -f "$package/.codex-plugin/plugin.json" && ! -f "$plugin/${package##*/}/.codex-plugin/plugin.json" ]] || continue
        backup="$dst.bak/${market##*/}/${plugin##*/}"
        check_plugin_dirs "$dst.bak" "${backup%/*}" "$backup" || return 1
        back_up_plugin "$package" "$backup" || return 1
      done
    done
  done
  # Primary can grant access to a plugin before its package is cached there.
  for package in "$dst"/*/*/[0-9]*; do
    plugin="${package%/*}"
    check_plugin_dirs "${plugin%/*}" "$plugin" "$package" || return 1
    [[ -f "$package/.codex-plugin/plugin.json" && ! -f "$src/${package#"$dst"/}/.codex-plugin/plugin.json" ]] || continue
    check_plugin_files "$package" && check_plugin_mcp "$package" || return 1
  done
)

# Select only the settings shared with reserve. Remove old values on the
# same paths before merging so that revoking an approval takes effect too.
mirror_reserve() {
  local primary="$HOME/.codex" patch="$2"
  yq -p toml -o json -I 0 '
    pick(["notify","projects","plugins","apps","marketplaces","desktop","tui","shell_environment_policy","mcp_servers"])
    | .mcp_servers |= ((. // {}) | with_entries(
        (select(.key != "node_repl" and .key != "computer-use") | .value) |=
          pick(["url","command","args","cwd","enabled","enabled_tools","disabled_tools","default_tools_enabled","default_tools_approval_mode","tools"])))
  ' "$primary/config.toml" "$1" |
    jq -es --arg src "$primary" --arg dst "$HOME/.codex-reserve" --argjson node_env "$codex_node_env" "$codex_reserve_jq"'
      def tools:
        .enabled, .enabled_tools, .disabled_tools, .default_tools_enabled, .default_tools_approval_mode,
        (.tools[]? | .enabled, .approval_mode);
      def apps: .apps[]? | tools, .destructive_enabled, .open_world_enabled;
      def shared:
        .projects[]?.trust_level,
        (.plugins[]? | .enabled, apps, (.mcp_servers[]? | tools)),
        apps, (.mcp_servers[]? | tools),
        (.marketplaces[]? | .source_type, .source),
        .desktop.migratedFollowUpQueueToSteer, .tui.screen_reader_detection_done, (.tui.model_availability_nux[]? | numbers),
        .shell_environment_policy.set.NODE_REPL_TRUSTED_BROWSER_CLIENT_SHA256S,
        (.notify | select(length == 2 and .[1] == "turn-ended" and (.[0] | endswith("/SkyComputerUseClient")))),
        (.mcp_servers["computer-use"] | .command, .cwd, (.args | select(. == ["mcp"]))),
        (.mcp_servers.node_repl | .command, .startup_timeout_sec, .env_vars, (.args | select(. == [])),
          ($node_env[] as $key | .env[$key]));

      def for_reserve:
        (pick(shared | select(. != null and type != "object")) // {})
        | (.marketplaces | select(. != null)) |= with_entries(
            if .value.source_type == "git" then
              select(.key | test("^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$"))
              | .value = {source_type:"local", source:($src + "/.tmp/marketplaces/" + .key)}
            elif .key == "openai-bundled" and .value.source_type == "local" and
              .value.source == ($src + "/.tmp/bundled-marketplaces/openai-bundled") then
              .value.source |= ($dst + ltrimstr($src))
            else select(.value.source_type == "local" and (.value.source | startswith("/"))) end)
        | (.mcp_servers.node_repl | select(. != null)) |= (
            .env.CODEX_HOME = $dst
            | (.env_vars | select(. != null)) |= map(select(
                . == "BROWSER_USE_ACCESS_EXECUTOR_ID" or . == "BROWSER_USE_ACCESS_PIPE_PATH" or
                . == "BROWSER_USE_ACCESS_VERIFYING_IDENTITY" or . == "CODEX_APP_RUNTIME_CLI_PATH"))
            | reserve_services);

      def transport: [.url, .command, (.args // []), .cwd];
      def prune: walk(if type == "object" then with_entries(select(.value != null and .value != {})) else . end);
      if length != 2 then error("expected two Codex configs") else . end
      | ["node_repl", "computer-use"] as $desktop
      # Compare transports before dropping them. A name alone cannot identify
      # the server that received approval. Keep wildcards out of yq delpaths.
      | .[1].mcp_servers as $local
      | (.[0].mcp_servers | keys - $desktop | map(. as $name |
          select((test("[*?]") | not) and ($local | has($name))))) as $common
      | map(.mcp_servers |= with_entries(.key as $name |
          if $common | index($name) then
            .value |= (if transport == ($local[$name] | transport) then del(.url, .command, .args, .cwd)
                       else {enabled:false} end)
          else select($desktop | index($name)) end))
      # Do not approve a desktop command if filtering changed its invocation.
      | (.[0] | .mcp_servers as $original | for_reserve
          | (.mcp_servers | objects) |= with_entries(.key as $name | select(
              ($common | index($name)) or
              ((.value.command // "") != "" and (.value | transport) == ($original[$name] | transport))))) as $primary
      | .[1] as $reserve
      | $reserve | pick(.notify, .projects, .plugins, .apps, .marketplaces, .mcp_servers)
      | del(shared, (.marketplaces[]? | .last_updated, .last_revision))
      | prune
      | .mcp_servers as $private
      | . * $primary
      # Removing a switch can turn a remote plugin back on by account default.
      | reduce (($reserve.plugins // {}) | keys[]) as $id (.;
          if $primary.plugins[$id] == null or
            ($reserve.plugins[$id].enabled == false and $primary.plugins[$id].enabled == null)
          then .plugins[$id].enabled = false else . end)
      # Never send retained credentials to a new command or leave them without a transport.
      | reduce ($desktop[] | select(. as $name | $private[$name])) as $name (.;
          $reserve.mcp_servers[$name] as $old
          | if $old.url or ($old | transport) != ($primary.mcp_servers[$name] | transport)
            then .mcp_servers[$name] = ($old | del(tools) | prune | .enabled = false) else . end)
      | {settings: ., drop: [$common[] as $name | ($reserve.mcp_servers[$name] | keys[]) as $key | ["mcp_servers", $name, $key]]}
    ' > "$patch" || return 1
  # Keep unrelated TOML types, including times and floats, in their original file.
  PATCH="$patch" yq -p toml -o toml '
    load(strenv(PATCH)) as $patch
    | del(.notify, .projects, .plugins, .apps, .marketplaces, .mcp_servers.node_repl, .mcp_servers.computer-use,
      .desktop.migratedFollowUpQueueToSteer, .tui.screen_reader_detection_done, .tui.model_availability_nux,
      .shell_environment_policy.set.NODE_REPL_TRUSTED_BROWSER_CLIENT_SHA256S)
    | delpaths($patch.drop) | . * $patch.settings
  ' "$1"
}

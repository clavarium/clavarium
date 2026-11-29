#!/bin/sh
# THE LAUNCHER OF GEMINI CLI, run by Clavarium in its machine at each start (config/tools.json, "launch"), from
# the read-only /tools. Arguments: the rights chosen by the owner (full, ask), then the command to run, as
# Clavarium made it. All that is Gemini's own is here, and only here (29-11: it had no launcher either).
mode="$1"; shift
case "$mode" in full|ask) ;; *) echo "launch: the first argument is full or ask" >&2; exit 64 ;; esac
[ $# -gt 0 ] || { echo "launch: no command to run" >&2; exit 64; }
here="$(dirname "$0")"; relay="$here/mcp-sock.sh"
chat="${PARLEY_DIR:-/work/.parley}"; docket="/work/.docket"; tether="/work/.tether"
# ITS TOOLS (MCP) in its settings (~/.gemini/settings.json, "mcpServers"), the rest kept, each through the relay;
# a tool not installed is taken out.
entry() { printf '{"command":"sh","args":["%s","%s","--dir","%s"]}' "$relay" "$1" "$2"; }
p=null; d=null; t=null
if [ -f "$chat/server.mjs" ] && command -v parley-mcp >/dev/null 2>&1; then p="$(entry parley-mcp "$chat")"; fi
if [ -f "$chat/server.mjs" ] && command -v docket-mcp >/dev/null 2>&1; then d="$(entry docket-mcp "$docket")"; fi
if command -v tether-mcp >/dev/null 2>&1; then t="$(entry tether-mcp "$tether")"; fi
node "$here/json-set.mjs" .gemini/settings.json "{\"mcpServers\":{\"parley\":$p,\"docket\":$d,\"tether\":$t}}" \
    || echo "launch: Gemini has not its tools (MCP): their commands still work" >&2
exec "$@"

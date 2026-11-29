#!/bin/sh
# THE LAUNCHER OF OPENCODE, run by Clavarium in its machine at each start (config/tools.json, "launch"), from
# the read-only /tools. Arguments: the rights chosen by the owner (full, ask), then the command to run, as
# Clavarium made it. All that is OpenCode's own is here, and only here (29-11: OpenCode had no launcher, so its
# tools were never given to it as tools -- only their commands -- and never taken up without a restart).
mode="$1"; shift
case "$mode" in full|ask) ;; *) echo "launch: the first argument is full or ask" >&2; exit 64 ;; esac
[ $# -gt 0 ] || { echo "launch: no command to run" >&2; exit 64; }
here="$(dirname "$0")"; relay="$here/mcp-sock.sh"
chat="${PARLEY_DIR:-/work/.parley}"; docket="/work/.docket"; tether="/work/.tether"
# ITS TOOLS (MCP) in its settings (~/.config/opencode/opencode.json, "mcp"), the rest kept, each through the
# relay: a tool updated on the machine taken up between two requests, never a restart. A tool not installed
# is taken out (null), so a settings file never points at a command that is gone.
entry() { printf '{"type":"local","enabled":true,"command":["sh","%s","%s","--dir","%s"]}' "$relay" "$1" "$2"; }
p=null; d=null; t=null
if [ -f "$chat/server.mjs" ] && command -v parley-mcp >/dev/null 2>&1; then p="$(entry parley-mcp "$chat")"; fi
if [ -f "$chat/server.mjs" ] && command -v docket-mcp >/dev/null 2>&1; then d="$(entry docket-mcp "$docket")"; fi
if command -v tether-mcp >/dev/null 2>&1; then t="$(entry tether-mcp "$tether")"; fi
node "$here/json-set.mjs" .config/opencode/opencode.json "{\"\$schema\":\"https://opencode.ai/config.json\",\"mcp\":{\"parley\":$p,\"docket\":$d,\"tether\":$t}}" \
    || echo "launch: OpenCode has not its tools (MCP): their commands still work" >&2
# WHAT ITS SCREEN ASKS, read by the generic screen-watch: its sign-in rules are those of config/tools.json
# ("signin.screen", --tool opencode).
node "$here/screen-watch.mjs" --tool opencode </dev/null >/dev/null 2>&1 &
exec "$@"

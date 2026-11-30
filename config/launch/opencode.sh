#!/bin/sh
# THE LAUNCHER OF OPENCODE, run by Clavarium in its machine at each start (config/tools.json, "launch"), from
# the read-only /tools. Arguments: the rights chosen by the owner (full, ask), then the command to run, as
# Clavarium made it. All that is OpenCode's own is here, and only here (29-11: OpenCode had no launcher, so its
# tools were never given to it as tools -- only their commands -- and never taken up without a restart).
mode="$1"; shift
case "$mode" in full|ask) ;; *) echo "launch: the first argument is full or ask" >&2; exit 64 ;; esac
[ $# -gt 0 ] || { echo "launch: no command to run" >&2; exit 64; }
here="$(dirname "$0")"
if sh -n "$here/mcp-tools.sh" 2>/dev/null; then . "$here/mcp-tools.sh"; fi   # the tools, the same for every agent; without it, the agent starts all the same
# ITS TOOLS (MCP) in its settings (~/.config/opencode/opencode.json, "mcp"), the rest kept, each through the
# relay: a tool updated on the machine taken up between two requests, never a restart. A tool not installed
# is taken out (null), so a settings file never points at a command that is gone.
node "$here/json-set.mjs" .config/opencode/opencode.json "{\"\$schema\":\"https://opencode.ai/config.json\",\"mcp\":$(mcp_json list)}" \
    || echo "launch: OpenCode has not its tools (MCP): their commands still work" >&2
# WHAT ITS SCREEN ASKS, read by the generic screen-watch: its sign-in rules are those of config/tools.json
# ("signin.screen", --tool opencode).
node "$here/screen-watch.mjs" --tool opencode </dev/null >/dev/null 2>&1 &
mcp_warn || echo "launch: its tools could not be read: it starts without them" >&2
exec "$@"

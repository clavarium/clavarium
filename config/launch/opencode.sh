#!/bin/sh
# THE LAUNCHER OF OPENCODE, run by Clavarium in its machine at each start (config/tools.json, "launch"), from
# the read-only /tools. Arguments: the rights chosen by the owner (full, ask), then the command to run, as
# Clavarium made it. All that is OpenCode's own is here, and only here (29-11: OpenCode had no launcher, so its
# tools were never given to it as tools -- only their commands -- and never taken up without a restart).
mode="$1"; shift
case "$mode" in full|ask) ;; *) echo "launch: the first argument is full or ask" >&2; exit 64 ;; esac
[ $# -gt 0 ] || { echo "launch: no command to run" >&2; exit 64; }
here="$(dirname "$0")"
if sh -n "$here/start-agent.sh" 2>/dev/null; then . "$here/start-agent.sh"; settings_guard .config/opencode/opencode.json; fi   # its safety nets; without them, it starts all the same
tools_off() { node "$here/json-set.mjs" .config/opencode/opencode.json "{\"mcp\":$(mcp_json_none)}"; }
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
# CLAVARIUM'S TOOLS ONLY (06-12, the default): its own question box, timers, cloud pages and connectors turned off,
# as far as it allows (own-tools.mjs, the same for every AI); given back when the owner chose so.
own=on; [ "${CLAVARIUM_OTHER_TOOLS:-}" = 1 ] && own=off; unset CLAVARIUM_OTHER_TOOLS
node "$here/own-tools.mjs" opencode "$own" || echo "launch: its own tools could not be turned off: the rule is said all the same" >&2
# How it takes up its last session (start-agent.sh: the server says only resume or fresh).
resume_words='--continue'
command -v start_agent >/dev/null 2>&1 && start_agent "$@"
exec "$@"

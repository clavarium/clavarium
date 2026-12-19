#!/bin/sh
# THE LAUNCHER OF GEMINI CLI, run by Clavarium in its machine at each start (config/tools.json, "launch"), from
# the read-only /tools. Arguments: the rights chosen by the owner (full, ask), then the command to run, as
# Clavarium made it. All that is Gemini's own is here, and only here (29-11: it had no launcher either).
mode="$1"; shift
case "$mode" in full|ask) ;; *) echo "launch: the first argument is full or ask" >&2; exit 64 ;; esac
[ $# -gt 0 ] || { echo "launch: no command to run" >&2; exit 64; }
# ITS OWN WORKING LOG (not the chat), tidied as the person chose (gemini-tidy.sh), in the background: never holds its start.
if [ -n "$CLAVARIUM_HISTORY_DELETE_DAYS" ] && [ -r "$(dirname "$0")/gemini-tidy.sh" ]; then (sh "$(dirname "$0")/gemini-tidy.sh" tidy >/dev/null 2>&1 &); fi
here="$(dirname "$0")"
if sh -n "$here/start-agent.sh" 2>/dev/null; then . "$here/start-agent.sh"; settings_guard .gemini/settings.json; fi   # its safety nets; without them, it starts all the same
tools_off() { node "$here/json-set.mjs" .gemini/settings.json "{\"mcpServers\":$(mcp_json_none)}"; }
if sh -n "$here/mcp-tools.sh" 2>/dev/null; then . "$here/mcp-tools.sh"; fi   # the tools, the same for every agent; without it, the agent starts all the same
# ITS TOOLS (MCP) in its settings (~/.gemini/settings.json, "mcpServers"), the rest kept, each through the relay;
# a tool not installed is taken out.
node "$here/json-set.mjs" .gemini/settings.json "{\"mcpServers\":$(mcp_json args)}" \
    || echo "launch: Gemini has not its tools (MCP): their commands still work" >&2
mcp_warn || echo "launch: its tools could not be read: it starts without them" >&2
# CLAVARIUM'S TOOLS ONLY (06-12, the default): its own question box, timers, cloud pages and connectors turned off,
# as far as it allows (own-tools.mjs, the same for every AI); given back when the owner chose so.
own=on; [ "${CLAVARIUM_OTHER_TOOLS:-}" = 1 ] && own=off; unset CLAVARIUM_OTHER_TOOLS
node "$here/own-tools.mjs" gemini "$own" || echo "launch: its own tools could not be turned off: the rule is said all the same" >&2
# How it takes up its last session (start-agent.sh: the server says only resume or fresh).
resume_words='--resume latest'
command -v start_agent >/dev/null 2>&1 && start_agent "$@"
exec "$@"

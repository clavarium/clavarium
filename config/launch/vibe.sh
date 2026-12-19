#!/bin/sh
# THE LAUNCHER OF VIBE (Mistral), run by Clavarium in its machine at each start (config/tools.json,
# "launch"), from the read-only /tools. Arguments: the rights chosen by the owner (full, ask), then the
# command to run, as Clavarium made it. All that is Vibe's own is here, and only here (02-11).
mode="$1"; shift
case "$mode" in full|ask) ;; *) echo "launch: the first argument is full or ask" >&2; exit 64 ;; esac
[ $# -gt 0 ] || { echo "launch: no command to run" >&2; exit 64; }
# ITS OWN WORKING LOG (not the chat), tidied as the person chose (vibe-tidy.sh), in the background: never holds its start.
if [ -n "$CLAVARIUM_HISTORY_DELETE_DAYS" ] && [ -r "$(dirname "$0")/vibe-tidy.sh" ]; then (sh "$(dirname "$0")/vibe-tidy.sh" tidy >/dev/null 2>&1 &); fi
here="$(dirname "$0")"
if sh -n "$here/start-agent.sh" 2>/dev/null; then . "$here/start-agent.sh"; settings_guard .vibe/config.toml toml; fi   # its safety nets; without them, it starts all the same
tools_off() { node "$here/toml-block.mjs" .vibe/config.toml tools; }
if sh -n "$here/mcp-tools.sh" 2>/dev/null; then . "$here/mcp-tools.sh"; fi   # the tools, the same for every agent; without it, the agent starts all the same
# ITS KEY: a secret named MISTRAL_API_KEY given to the conversation is in its environment; Vibe reads it
# there, and asks nothing. Without it, Vibe asks for it in its terminal at its first start.
# ITS TOOLS (MCP) in its settings (~/.vibe/config.toml), a block of their own, each through the relay.
block="$(mcp_toml array)"
node "$here/toml-block.mjs" .vibe/config.toml tools "$block" \
    || echo "launch: Vibe has not its tools (MCP)" >&2
# WHAT ITS SCREEN ASKS, read by the generic screen-watch -- Vibe's own words: an update told to the
# agent, which restarts when it suits it.
node "$here/screen-watch.mjs" \
    --tool vibe \
    'notice:(new version|update) (is )?available[^\n]{0,120}=Your tool has an update: when nothing runs, run docket restart to take it up.' \
    </dev/null >/dev/null 2>&1 &
mcp_warn || echo "launch: its tools could not be read: it starts without them" >&2
# CLAVARIUM'S TOOLS ONLY (06-12, the default): its own question box, timers, cloud pages and connectors turned off,
# as far as it allows (own-tools.mjs, the same for every AI); given back when the owner chose so.
own=on; [ "${CLAVARIUM_OTHER_TOOLS:-}" = 1 ] && own=off; unset CLAVARIUM_OTHER_TOOLS
node "$here/own-tools.mjs" vibe "$own" || echo "launch: its own tools could not be turned off: the rule is said all the same" >&2
# How it takes up its last session (start-agent.sh: the server says only resume or fresh).
resume_words='--continue'
command -v start_agent >/dev/null 2>&1 && start_agent "$@"
exec "$@"

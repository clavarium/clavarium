#!/bin/sh
# THE LAUNCHER OF CODEX (OpenAI), run by Clavarium in its machine at each start (config/tools.json,
# "launch"), from the read-only /tools. Arguments: the rights chosen by the owner (full, ask), then the
# command to run, as Clavarium made it. All that is Codex's own is here, and only here (02-11).
mode="$1"; shift
case "$mode" in full|ask) ;; *) echo "launch: the first argument is full or ask" >&2; exit 64 ;; esac
[ $# -gt 0 ] || { echo "launch: no command to run" >&2; exit 64; }
# ITS OWN WORKING LOG (not the chat), tidied as the person chose (codex-tidy.sh), in the background: never holds its start.
if [ -n "$CLAVARIUM_HISTORY_DELETE_DAYS" ] && [ -r "$(dirname "$0")/codex-tidy.sh" ]; then (sh "$(dirname "$0")/codex-tidy.sh" tidy >/dev/null 2>&1 &); fi
here="$(dirname "$0")"
if sh -n "$here/start-agent.sh" 2>/dev/null; then . "$here/start-agent.sh"; settings_guard .codex/config.toml; fi   # its safety nets; without them, it starts all the same
tools_off() { node "$here/toml-block.mjs" .codex/config.toml tools '[projects."/work"]
trust_level = "trusted"'; }
if sh -n "$here/mcp-tools.sh" 2>/dev/null; then . "$here/mcp-tools.sh"; fi   # the tools, the same for every agent; without it, the agent starts all the same
# ITS SETTINGS (~/.codex/config.toml), in a block of their own, the rest kept: its work folder trusted (no
# question at its first start), and its tools (MCP) each through the relay -- a tool updated on the
# machine taken up between two requests, never a restart.
block='[projects."/work"]
trust_level = "trusted"'
block="$block
$(mcp_toml table)"
node "$here/toml-block.mjs" .codex/config.toml tools "$block" \
    || echo "launch: Codex may ask its first questions, and has not its tools (MCP)" >&2
# WHAT ITS SCREEN ASKS, read by the generic screen-watch -- Codex's own words: its sign-in link (and the
# code beside it) sent to the person's chat; an update told to the agent, which restarts when it suits it.
node "$here/screen-watch.mjs" \
    --tool codex \
    'link:https://auth\.openai\.com/\S+' \
    'link:https://chatgpt\.com/\S*auth\S*' \
    'notice:update available[^\n]{0,120}=Your tool has an update: when nothing runs, run docket restart to take it up.' \
    </dev/null >/dev/null 2>&1 &
mcp_warn || echo "launch: its tools could not be read: it starts without them" >&2
# CLAVARIUM'S TOOLS ONLY (06-12, the default): its own question box, timers, cloud pages and connectors turned off,
# as far as it allows (own-tools.mjs, the same for every AI); given back when the owner chose so.
own=on; [ "${CLAVARIUM_OTHER_TOOLS:-}" = 1 ] && own=off; unset CLAVARIUM_OTHER_TOOLS
node "$here/own-tools.mjs" codex "$own" || echo "launch: its own tools could not be turned off: the rule is said all the same" >&2
# How it takes up its last session (start-agent.sh: the server says only resume or fresh).
resume_words='resume --last'
command -v start_agent >/dev/null 2>&1 && start_agent "$@"
exec "$@"

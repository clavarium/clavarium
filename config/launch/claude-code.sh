#!/bin/sh
# THE LAUNCHER OF CLAUDE CODE, run by Clavarium in its machine at each start
# (config/tools.json, "launch"), from the read-only /tools: the agent cannot
# change it. Arguments: the rights chosen by the owner (full: acts without
# asking; ask: asks first), then the command to run, as Clavarium made it.
#
# Claude Code trusts skipDangerousModePermissionPrompt only in its settings
# FILE: on its command line it is ignored, and so is
# --dangerously-skip-permissions ("Bypass permissions was requested at launch
# and ignored"). So the file says it, for the rights of this start.
mode="$1"; shift
case "$mode" in
    full) keys='{"skipDangerousModePermissionPrompt": true}' ;;
    ask) keys='{"skipDangerousModePermissionPrompt": null}' ;;
    *) echo "launch: the first argument is full or ask" >&2; exit 64 ;;
esac
[ $# -gt 0 ] || { echo "launch: no command to run" >&2; exit 64; }
# ITS OWN WORKING LOG (not the chat), tidied as the person chose (claude-code-tidy.sh), in the background: never holds its start.
if [ -n "$CLAVARIUM_HISTORY_DELETE_DAYS" ] && [ -r "$(dirname "$0")/claude-code-tidy.sh" ]; then (sh "$(dirname "$0")/claude-code-tidy.sh" tidy >/dev/null 2>&1 &); fi
here="$(dirname "$0")"
if sh -n "$here/start-agent.sh" 2>/dev/null; then . "$here/start-agent.sh"; settings_guard .claude.json json; fi   # its safety nets; without them, it starts all the same
tools_off() { for n in $(mcp_names); do claude mcp remove --scope user "$n" >/dev/null 2>&1; done; }
node "$(dirname "$0")/json-set.mjs" .claude/settings.json "$keys" \
    || echo "launch: the settings of Claude Code were not changed: it may ask before acting" >&2
# ITS FIRST QUESTIONS ANSWERED BEFORE THEY ARE ASKED (02-11): the welcome (theme, tips) taken as seen, and its
# work folder trusted -- in its own file, as it records them itself; nothing to answer in the terminal.
node "$(dirname "$0")/json-set.mjs" .claude.json '{"hasCompletedOnboarding": true, "projects": {"/work": {"hasTrustDialogAccepted": true}}}' \
    || echo "launch: Claude Code may ask its first questions in the terminal" >&2
# ITS TOOLS (MCP), EACH THROUGH THE SHARED HOST (11-11, #350; the relay since 02-11): one program for all its
# tools (mcp-sock.sh -> tools-host.mjs), a tool updated on the machine taken up between two of its requests,
# the session never restarted. Declared once, by Claude Code itself (its other servers kept); an older
# declaration (the relay alone) is replaced.
# Looked for in its settings first, since asking Claude Code takes seconds. Nothing stops the start.
if sh -n "$here/mcp-tools.sh" 2>/dev/null; then . "$here/mcp-tools.sh"; fi   # the tools, the same for every agent; without it, the agent starts all the same
tool() {   # NAME FOLDER COMMAND ARGS...
    [ $# -gt 1 ] || return 0   # not here: what it has is left as it is
    name="$1"; folder="$2"; shift 2
    if grep -q "\"$folder\"" "$HOME/.claude.json" 2>/dev/null && grep -q "mcp-sock.sh" "$HOME/.claude.json" 2>/dev/null \
        && node -e 'const d=require(process.argv[1]);const s=d.mcpServers?.[process.argv[2]];const a=JSON.stringify(s?.args??[]);process.exit(a.includes("mcp-sock.sh")&&a.includes(JSON.stringify(process.argv[3]))?0:1)' "$HOME/.claude.json" "$name" "$1" 2>/dev/null; then return 0; fi
    claude mcp remove --scope user "$name" >/dev/null 2>&1
    claude mcp add --scope user "$name" -- sh "$relay" "$@" >/dev/null 2>&1 \
        || echo "launch: $name was not given to Claude Code as tools: the command $name still works" >&2
}
chat="${PARLEY_DIR:-/work/.parley}"
each_tool tool
# ITS PULSE: Claude Code's own hooks say to the chat that it acts, and when its turn ends, so that
# the person sees "Working..." while it works without a word (parley pulse; nothing posted).
if [ -f "$chat/server.mjs" ]; then
    node "$(dirname "$0")/claude-pulse.mjs" "$chat" \
        || echo "launch: the chat will not say when Claude Code works without a word" >&2
fi
# WHAT ITS SCREEN ASKS (02-11), read by the generic screen-watch -- Claude Code's own words, here and only
# here: not signed in (at its start, or signed out on the way: « Login expired », 15-11), its sign-in started by itself, its link sent to the person's chat, the code they paste
# there typed back (02-11, tried on a real Claude Code); an update installed told to the agent, which restarts
# when it suits it (never in the middle of its work). A tool that changes its words: only these lines change.
# Since 15-11 (#362) its sign-in rules are those of config/tools.json ("signin.screen", --tool): the lines
# below are the fallback of an older server, and its notice. The link may go to another conversation (screen-watch.mjs).
node "$(dirname "$0")/screen-watch.mjs" \
    --tool claude-code \
    'type:((^|\n)[ ●⎿]*[^\n]{0,60} · Please run(?= /login *(\n|$))|Not logged in|Login expired|OAuth token (has )?expired|Invalid API key)[^\n]{0,24}/login=/login' \
    'keys:Select login method:=Enter' \
    'link:https://(claude\.ai|claude\.com|console\.anthropic\.com)/\S*oauth\S*' \
    'code:Paste code here' \
    'notice:(update|updated|installed)[^\n]{0,80}restart=Your tool was updated: when nothing runs, run docket restart to take it up.' \
    </dev/null >/dev/null 2>&1 &
mcp_warn || echo "launch: its tools could not be read: it starts without them" >&2
# CLAVARIUM'S TOOLS ONLY (06-12, the default): its own question box, timers, cloud pages and connectors turned off,
# as far as it allows (own-tools.mjs, the same for every AI); given back when the owner chose so.
own=on; [ "${CLAVARIUM_OTHER_TOOLS:-}" = 1 ] && own=off; unset CLAVARIUM_OTHER_TOOLS
node "$here/own-tools.mjs" claude-code "$own" || echo "launch: its own tools could not be turned off: the rule is said all the same" >&2
# How it takes up its last session (start-agent.sh: the server says only resume or fresh).
resume_words='--continue'
command -v start_agent >/dev/null 2>&1 && start_agent "$@"
exec "$@"

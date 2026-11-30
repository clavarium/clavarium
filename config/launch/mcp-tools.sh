#!/bin/sh
# THE TOOLS (MCP) EVERY AGENT IS GIVEN: ONE LIST, the same for all of them (30-11). Sourced by each launcher
# (. "$here/mcp-tools.sh"), which then only says where its agent reads its tools, and how they are written there.
# A tool is added HERE, and nowhere else.
#
#   each_tool CALL   runs, for each tool:  CALL NAME FOLDER COMMAND ARGS...   given to this conversation
#                                          CALL NAME                         not here (no chat, not installed)
#   $relay           what its command is started through (the shared host: taken up without a restart).
#   mcp_json SHAPE   the tools as JSON, {"name": entry or null}: SHAPE "args" ({command, args}) or "list"
#                    ({type: local, enabled, command: [...]}), for json-set.mjs (null takes a tool out).
#   mcp_toml HEAD    the tools as TOML, HEAD "table" ([mcp_servers.name]) or "array" ([[mcp_servers]], name inside).
relay="$here/mcp-sock.sh"
chat="${PARLEY_DIR:-/work/.parley}"
each_tool() {
    # Its chat, when it has one: the version installed on the machine, else the copy beside the chat.
    if [ ! -f "$chat/server.mjs" ]; then "$1" parley
    elif command -v parley-mcp >/dev/null 2>&1; then "$1" parley "$chat" parley-mcp --dir "$chat"
    else "$1" parley "$chat" node "$chat/server.mjs" --dir "$chat"; fi
    # Its docket, with its chat: what woke it, and the reminders it sets itself.
    if [ -f "$chat/server.mjs" ] && command -v docket-mcp >/dev/null 2>&1; then "$1" docket /work/.docket docket-mcp --dir /work/.docket; else "$1" docket; fi
    # Its tether: the accesses it was given.
    if command -v tether-mcp >/dev/null 2>&1; then "$1" tether /work/.tether tether-mcp --dir /work/.tether; else "$1" tether; fi
}
# The command through the relay, as a quoted list ("a", "b"): the same in JSON and in TOML.
mcp_list() { _s=''; for _a in "$@"; do printf '%s"%s"' "$_s" "$_a"; _s=', '; done; }
_json() {
    _n="$1"; printf '%s"%s":' "$_sep" "$_n"; _sep=','
    if [ $# -eq 1 ]; then printf 'null'; return 0; fi
    shift 2
    if [ "$_shape" = list ]; then printf '{"type":"local","enabled":true,"command":[%s]}' "$(mcp_list sh "$relay" "$@")"
    else printf '{"command":"sh","args":[%s]}' "$(mcp_list "$relay" "$@")"; fi
}
mcp_json() { _shape="$1"; _sep=''; printf '{'; each_tool _json; printf '}'; }
_toml() {
    [ $# -gt 1 ] || return 0
    _n="$1"; shift 2
    if [ "$_shape" = array ]; then printf '[[mcp_servers]]\nname = "%s"\ntransport = "stdio"\n' "$_n"; else printf '[mcp_servers.%s]\n' "$_n"; fi
    printf 'command = "sh"\nargs = [%s]\n' "$(mcp_list "$relay" "$@")"
}
mcp_toml() { _shape="$1"; each_tool _toml; }

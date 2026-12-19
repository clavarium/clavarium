#!/bin/sh
# THE START OF AN AGENT, AND ITS TWO SAFETY NETS (the owner, 30-11), the same for all of them. Sourced by each launcher.
#
#   settings_guard FILE [json|toml]   its settings (in the home), before they are written to. Said of which kind only when
#                  the agent takes nothing else (json: no comments): one that cannot be read is then put back at once.
#                  Of another agent, only a start that fails says it: its settings may hold what we do not know of.
#   start_agent COMMAND ARGS...       runs it. Ended in error within its first seconds, it is started again:
#                  A. once without our tools (tools_off, the launcher's own);
#                  B. then, still in error, with the settings of the last start that went well.
#   A file put aside is kept beside it (.broken-DATE), never erased. What was done is told to the agent, in its docket.
#
# THE MODE OF THIS START (18-12): the server says only resume or fresh (CLAVARIUM_START); how its tool takes up its last
# session is its launcher's knowledge: it sets resume_words (claude: --continue), put right after the command's name.
# A resume that ends in error within RESUME_GRACE seconds (no session of its own here) gives way to a new one.
SOON="${CLAVARIUM_START_SOON:-20}"
RESUME_GRACE="${CLAVARIUM_RESUME_GRACE:-20}"
_mode="${CLAVARIUM_START:-fresh}"; unset CLAVARIUM_START
resume_words=''
# Its tool's command, with its resume words after its name (one argument each, split on spaces).
_resume() {
    _cmd="$1"; shift
    # shellcheck disable=SC2086
    _from=$(date +%s); "$_cmd" $resume_words "$@"; _code=$?
    if [ "$_code" -ne 0 ] && [ "$_code" -lt 128 ] && [ $(( $(date +%s) - _from )) -lt "$RESUME_GRACE" ]; then
        echo; echo 'No session to take up here: a new one starts.'; return 1
    fi
    return 0
}
_file=''; _kind=''
_tell() {
    echo "launch: $1" >&2
    if command -v docket >/dev/null 2>&1 && [ -d "${DOCKET_DIR:-/work/.docket}" ]; then
        timeout 10 docket remind --in 1m "$1" --dir "${DOCKET_DIR:-/work/.docket}" </dev/null >/dev/null 2>&1 &
    fi
}
# 0: can be read (or nobody here can tell); 1: cannot.
_readable() {
    case "$_kind" in
        json) command -v node >/dev/null 2>&1 || return 0
              node -e 'try { JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); } catch (e) { process.exit(e instanceof SyntaxError ? 1 : 0); }' "$_file" ;;
        toml) python3 -c 'import tomllib' 2>/dev/null || return 0
              python3 -c 'import sys, tomllib
try: tomllib.load(open(sys.argv[1], "rb"))
except (tomllib.TOMLDecodeError, UnicodeDecodeError): sys.exit(1)
except OSError: pass' "$_file" ;;
        *) return 0 ;;
    esac
}
# The last good copy put in its place, the file put aside. 1: nothing done (no file, or it could not be put aside).
_put_back() {
    [ -f "$_file" ] || return 1
    if [ -f "$_file.good" ] && cmp -s "$_file" "$_file.good"; then return 1; fi
    _aside="$_file.broken-$(date +%Y%m%d-%H%M%S)"
    cp -p "$_file" "$_aside" || return 1
    if [ -f "$_file.good" ]; then cp -p "$_file.good" "$_file.new" && mv "$_file.new" "$_file" || return 1; _with="the last good copy is back"
    else rm -f "$_file"; _with="no good copy yet: it starts with none"; fi
    _tell "Settings could not be used: $_with; yours kept in $_aside. Tell the person."
}
settings_guard() {
    _file="$HOME/$1"; _kind="${2:-}"
    [ -s "$_file" ] || return 0
    _readable || _put_back || return 0
}
# Still running after its first seconds: its settings are good, kept for another day.
_keep_good() {
    ( sleep "$SOON"; kill -0 "$1" 2>/dev/null || exit 0; [ ! -e "$2" ] || exit 0
      if [ -s "$_file" ] && _readable; then cp -p "$_file" "$_file.good.new" && mv "$_file.good.new" "$_file.good"; fi ) </dev/null >/dev/null 2>&1 &
    _keeper=$!
}
# 0: it ended well, or late, or somebody ended it; 1: in error, at once.
_run() {
    _ended="$HOME/.clavarium-start-$$"; rm -f "$_ended"
    [ -z "$_file" ] || _keep_good "$$" "$_ended"
    _from=$(date +%s); "$@"; _code=$?
    [ -z "$_file" ] || { : > "$_ended"; kill "$_keeper" 2>/dev/null; rm -f "$_ended"; }
    if [ "$_code" -eq 0 ] || [ "$_code" -ge 128 ] || [ $(( $(date +%s) - _from )) -ge "$SOON" ]; then return 0; fi
    return 1
}
start_agent() {
    # An interrupt is the agent's: this shell outlives it, and the agent is given it as ever (not ignored).
    trap : INT QUIT
    if [ "$_mode" = resume ] && [ -n "$resume_words" ]; then _resume "$@" && exit "$_code"; fi
    _run "$@" && exit "$_code"
    _first=$_code
    tools_off 2>/dev/null
    echo "launch: it ended in error ($_first): started again without its tools" >&2
    _tell "Your start failed ($_first): started again without your tools (MCP). Their commands still work. Tell the person."
    _run "$@" && exit "$_code"
    if [ -n "$_file" ] && _put_back; then
        echo "launch: in error again: started with its last good settings" >&2
        _run "$@" && exit "$_code"
        # Its settings were not the cause: they are put back as they were.
        cp -p "$_aside" "$_file" 2>/dev/null && rm -f "$_aside"
        _tell "Its settings were not the cause of the failed start: they are back as they were."
    fi
    exit "$_code"
}

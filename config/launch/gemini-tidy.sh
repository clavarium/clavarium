#!/bin/sh
# THE TIDY OF GEMINI CLI (18-12): its own working log -- not the chat -- as the person chose (see claude-code-tidy.sh).
# Its log: ~/.gemini/tmp/<project>/chats/*.json. Its own cleanup told the same delay, the supported way:
# general.sessionRetention { enabled, maxAge "<days>d" }; Never: off. Ours stays the fallback, and archives.
here="$(dirname "$0")"
days="${CLAVARIUM_HISTORY_DELETE_DAYS:-0}"
case "$days" in ''|*[!0-9]*|0) keys='{"general": {"sessionRetention": {"enabled": false}}}' ;;
    *) keys="{\"general\": {\"sessionRetention\": {\"enabled\": true, \"maxAge\": \"${days}d\"}}}" ;; esac
if [ "$1" = tidy ]; then node "$here/json-set.mjs" .gemini/settings.json "$keys" >/dev/null 2>&1 || true; fi
exec node "$here/history-tidy.mjs" "$1" --files '.gemini/tmp/*/chats/*.json'

#!/bin/sh
# THE TIDY OF MISTRAL VIBE (18-12): its own working log -- not the chat -- as the person chose (see claude-code-tidy.sh).
# Its log: a folder per session, ~/.vibe/logs/session/session_*/ (its index is made again from them). Deleted whole,
# never archived (it reads plain files only). It has no cleanup of its own.
here="$(dirname "$0")"
exec node "$here/history-tidy.mjs" "$1" --dirs '.vibe/logs/session/session_*'

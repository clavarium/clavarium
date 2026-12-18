#!/bin/sh
# THE TIDY OF OPENCODE (18-12): its own working log -- not the chat -- as the person chose (see claude-code-tidy.sh).
# Its log: one SQLite database, ~/.local/share/opencode/opencode.db, a session a row of session_v2 (time_updated in
# ms), its messages, parts and the rest deleted with it by the database's own cascade. Deleted only, never archived,
# and only with the database idle (history-tidy.mjs: its copy, one transaction, its integrity checked). It has no
# cleanup of its own.
here="$(dirname "$0")"
exec node "$here/history-tidy.mjs" "$1" --sqlite .local/share/opencode/opencode.db --table session_v2 --id id --updated time_updated --unit ms --label OpenCode

#!/bin/sh
# THE TIDY OF CLAUDE CODE (18-12): its own working log -- not the chat -- archived then deleted as the person chose
# (CLAVARIUM_HISTORY_ARCHIVE_DAYS, CLAVARIUM_HISTORY_DELETE_DAYS; 0: never). Run by its launcher at each start and by
# the server once a day: tidy | measure | restore; says one JSON line (history-tidy.mjs).
# Its log: ~/.claude/projects/<folder>/<session>.jsonl, its sub-agents in <session>/ beside it; its memory/ never.
# Its own cleanup is told the same delay, the supported way: cleanupPeriodDays (0 there wipes every session: Never is
# a hundred years). Ours stays the fallback, and archives.
here="$(dirname "$0")"
days="${CLAVARIUM_HISTORY_DELETE_DAYS:-0}"
case "$days" in ''|*[!0-9]*|0) days=36500 ;; esac
if [ "$1" = tidy ]; then node "$here/json-set.mjs" .claude/settings.json "{\"cleanupPeriodDays\": $days}" >/dev/null 2>&1 || true; fi
exec node "$here/history-tidy.mjs" "$1" --files '.claude/projects/*/*.jsonl' --with '{dir}/{id}'

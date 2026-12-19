#!/bin/sh
# THE TIDY OF CODEX (18-12): its own working log -- not the chat -- as the person chose (see claude-code-tidy.sh).
# Its log: ~/.codex/sessions/<y>/<m>/<d>/rollout-*.jsonl. Codex compresses its sessions older than a week by itself
# (.jsonl.zst) and reads them: never archived here, only deleted, plain or compressed. It has no cleanup of its own.
here="$(dirname "$0")"
exec node "$here/history-tidy.mjs" "$1" --files '.codex/sessions/*/*/*/*.jsonl' --files '.codex/sessions/*/*/*/*.jsonl.zst' --archive none

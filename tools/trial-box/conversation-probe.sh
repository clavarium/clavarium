#!/bin/bash
# THE AI TOOL STARTS AND RUNS IN A CONVERSATION'S MACHINE (#649, plan-v4 section 6), checked on a machine where
# Clavarium runs in local mode (a GitHub runner, or a box), with a FAKE MODEL: no real model, no key, no cost.
#   1. a conversation with OpenCode is made through the API, and waited for (ready);
#   2. in its machine: the fake model (fake-model.mjs) started, OpenCode's opencode.json pointed at it,
#      the tool started again to read it; the tool's process still runs 60 s later;
#   3. a message is written in its chat; the fake model must get OpenCode's request.
# Any step missing FAILS (exit 1), never a silent skip. Times go to $TIMES (one "name seconds" per line).
#   conversation-probe.sh [NAME]
set -u
N=${1:-trial}; U=${CLAVARIUM_URL:-http://127.0.0.1:7717}; TIMES=${TIMES:-/dev/null}
HERE=$(cd "$(dirname "$0")" && pwd)
H=(-H "Origin: $U" -H 'Content-Type: application/json')
VM="clv-$N"
MP=${MP:-"sudo multipass"}
say() { printf '%s %s\n' "$(date +%T)" "$*"; }
# In a GitHub run, the outcome is an annotation too (readable without signing in).
note() { [ -n "${GITHUB_ACTIONS:-}" ] && echo "::$1 title=conversation::$2"; return 0; }
fail() { say "FAIL: $*"; note error "$*"; diagnose; exit 1; }
field() { python3 -c "import json,sys
d=json.load(sys.stdin); d=d.get('conversations',d) if isinstance(d,dict) else d
c=next((c for c in d if c.get('name')=='$N'),{})
print(c.get('$1','') if not isinstance(c.get('$1'),dict) else json.dumps(c.get('$1')))"; }
conv() { curl -s --max-time 20 "${H[@]}" "$U/api/conversations" | field "$1"; }
# As the owner of its work folder: the conversation's own account in its machine (ubuntu, or the uid the
# server maps it to: 999 in a box under WSL, 19-12).
WU=ubuntu
inside() { timeout 300 $MP exec "$VM" -- sudo -u "$WU" "$@"; }
diagnose() {
    say "--- diagnosis"
    curl -s "${H[@]}" "$U/api/conversations" | head -c 2000; echo
    $MP list 2>&1 | head
    inside sh -c 'tmux -L clavarium ls; tmux -L clavarium capture-pane -p -t '"$N"' 2>/dev/null | tail -40; pgrep -af opencode | cut -c1-160; ls -la /work; tail -5 /work/fake-model.log' 2>&1 | tail -70
    sudo journalctl -u clavarium --since "-20 min" --no-pager 2>&1 | grep -v '^ ' | tail -120 | cut -c1-240
    # #685 follow-up (20-12, its machine Running but no longer reached by ssh): can the host reach it, is its qemu
    # alive and busy, did the host kernel or the VM manager say anything, what network rules stand.
    ip=$($MP list --format csv 2>/dev/null | awk -F, -v v="$VM" '$1 == v {print $3}')
    [ -n "$ip" ] && { ping -c 2 -W 2 "$ip" > /dev/null 2>&1 && echo "ping $ip: answers" || echo "ping $ip: no answer"; }
    ps -o pid,stat,etime,pcpu,rss,args -C qemu-system-x86_64 2>&1 | cut -c1-200
    free -m; sudo dmesg 2>&1 | tail -25 | cut -c1-200
    sudo journalctl -u snap.multipass.multipassd --since "-20 min" --no-pager 2>&1 | grep -v -i "sshfs" | tail -40 | cut -c1-240
    sudo nft list table bridge clavarium 2>&1 | head -60
    # Where this machine mounts its work disks, and what the VM manager (its own mount namespace) sees there.
    findmnt -no TARGET,PROPAGATION / 2>&1 | sed 's/^/root mount: /'
    at=$(findmnt -rno TARGET | grep "/work/$N\$" | head -1); echo "work disk here: ${at:-not mounted}"
    p=$(pgrep -o multipassd); [ -n "$p" ] && [ -n "$at" ] && sudo nsenter -t "$p" -m sh -c "ls -ldn '$at'; findmnt -no SOURCE '$at' || echo 'not mounted there'" 2>&1 | sed 's/^/as the VM manager sees it: /'
    sudo journalctl -u snap.multipass.multipassd -n 400 --no-pager 2>&1 | grep -i -E "mount|sshfs" | tail -15 | cut -c1-240
}
# OpenCode's own process, never a command that only names it (screen-watch --tool opencode, this pgrep's sudo).
running() { inside pgrep -f '(^|/)opencode(\.exe)?( |$)' > /dev/null; }
timed() { echo "$1 $2" >> "$TIMES"; say "$1: $2 s"; note notice "$1: $2 s"; }

# 1. The conversation.
s=$(date +%s)
curl -s "${H[@]}" -X POST "$U/api/conversations" -d "{\"name\":\"$N\",\"tool\":\"opencode\",\"memoryMb\":2048}" | head -c 400; echo
phase=""; was=""
while [ $(( $(date +%s) - s )) -lt ${READY_MAX_S:-2100} ]; do
    phase=$(conv phase); step=$(conv step)
    # Each change said as it comes: a run cut short by its time limit still shows how far it got.
    [ "$phase/$step" = "$was" ] || { say "after $(( $(date +%s) - s )) s: $phase -- $step"; was="$phase/$step"; }
    case "$phase" in ready|failed|error) break ;; esac
    sleep 5
done
[ "$phase" = ready ] || fail "the conversation is $phase, not ready, after $(( $(date +%s) - s )) s ($(conv step))"
timed conversation-ready $(( $(date +%s) - s ))

# 2. The fake model in its machine, OpenCode pointed at it, the tool started again.
# Its work folder is mounted from the server: waited for (2 min at most), then what it is, said.
for _ in $(seq 1 24); do
    uid=$(timeout 60 $MP exec "$VM" -- sudo stat -c %u /work 2>/dev/null | tr -dc 0-9)
    [ -n "$uid" ] && [ "$uid" != 65534 ] && break
    sleep 5
done
timeout 60 $MP exec "$VM" -- sudo sh -c 'ls -ldn /work; grep " /work " /proc/mounts' 2>&1 | sed 's/^/  work folder: /'
[ -n "$uid" ] && WU="#$uid"
say "the fake model and opencode.json put in its machine, as uid ${uid:-?}"
command="$(timeout 120 $MP exec "$VM" -- sh -c 'command -v node || ls /usr/local/bin/node /opt/*/bin/node 2>/dev/null | head -1')"
[ -n "$command" ] || fail "no node in the conversation's machine"
inside tee /work/fake-model.mjs < "$HERE/fake-model.mjs" > /dev/null || fail "the fake model could not be put in /work"
inside tee /work/opencode.json > /dev/null <<'EOF' || fail "opencode.json could not be written"
{"$schema":"https://opencode.ai/config.json","model":"fake/fake-1","provider":{"fake":{"npm":"@ai-sdk/openai-compatible","name":"Trial box fake model","options":{"baseURL":"http://127.0.0.1:4010/v1","apiKey":"none"},"models":{"fake-1":{"name":"Fake 1"}}}}}
EOF
# Its output closed INSIDE the machine: one left open there keeps the exec, and this probe, waiting for ever (19-12).
inside sh -c "setsid -f '$command' /work/fake-model.mjs --port 4010 --log /work/fake-model.log < /dev/null > /dev/null 2>&1"
sleep 2
inside curl -s http://127.0.0.1:4010/v1/models | grep -q fake-1 || fail "the fake model does not answer in the machine"
s=$(date +%s)
curl -s "${H[@]}" -X POST "$U/api/conversations/$N/fresh-start" -d '{"now":true}'; echo
for _ in $(seq 1 60); do running && break; sleep 2; done
running || fail "OpenCode is not running after its start"
timed tool-start $(( $(date +%s) - s ))
# Its machine looked at every 10 s while it runs (#685 follow-up): when it stops answering, said at once.
for i in 1 2 3 4 5 6; do
    sleep 10
    timeout 20 $MP exec "$VM" -- true 2>/dev/null || say "after $((i * 10)) s: its machine does not answer"
done
running || fail "OpenCode stopped within 60 s"
say "OpenCode still runs after 60 s"

# 3. A message in its chat; the fake model must be asked.
s=$(date +%s)
curl -s "${H[@]}" -X POST "$U/api/conversations/$N/talk" -d '{"text":"Trial box check: please answer in one short sentence."}' | head -c 300; echo
got=""
for _ in $(seq 1 ${ANSWER_TRIES:-90}); do
    got=$(inside sh -c 'cat /work/fake-model.log 2>/dev/null' | head -3)
    [ -n "$got" ] && break
    sleep 5
done
[ -n "$got" ] || fail "the fake model got no request from OpenCode after $(( $(date +%s) - s )) s"
timed message-to-model $(( $(date +%s) - s ))
say "the fake model was asked: $got"
sleep 20
inside sh -c 'tmux -L clavarium capture-pane -p -t '"$N"' 2>/dev/null | grep -c "Hello from the trial box fake model"' | sed 's/^/answer shown on the tool screen: /'
say "PASS: OpenCode runs in the conversation's machine and asks its model"; note notice "PASS: OpenCode runs in the conversation's machine and asks its model"

#!/bin/bash
# CLAVARIUM, TO TRY ON THIS COMPUTER (#649): what a double-click runs on Linux and on a Mac
# (Clavarium.command calls it). The "box" is a whole Ubuntu with Clavarium installed in local mode; this
# starts it in QEMU and opens the browser on its page. Same steps on every OS:
#   1. check what is needed, BEFORE anything starts, and say plainly what is missing (all of it at once);
#   2. start the box -- its image is never changed: the person's changes go to a disk beside it;
#   3. "Clavarium starts..." until the page answers; 4. open the browser on it.
#
#   clavarium-try.sh [--check] [--no-browser] [--stop] [--state DIR] [BOX.qcow2]
#     --check       the checks only (exit 0: it can start here; 2: something is missing)
#     --no-browser  do not open the browser (tests)
#     --stop        stop the box that runs
#
# What it reads of the machine can be pointed elsewhere for the tests (test/trial-launcher.test.mjs):
# TRY_OS, TRY_ARCH, TRY_MEMINFO, TRY_KVM, TRY_NESTED, TRY_HV, TRY_FREE_MB, TRY_MEM_BYTES, TRY_AVAIL_MB.
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
CHECK=no; BROWSER=yes; STOP=no; BOX=""; STATE=""
while [ $# -gt 0 ]; do
    case "$1" in
        --check) CHECK=yes; shift ;;
        --no-browser) BROWSER=no; shift ;;
        --stop) STOP=yes; shift ;;
        --state) STATE="${2:-}"; shift 2 ;;
        -*) echo "unknown option: $1" >&2; exit 64 ;;
        *) BOX="$1"; shift ;;
    esac
done
OS=${TRY_OS:-$(uname -s)}; ARCH=${TRY_ARCH:-$(uname -m)}
case "$OS" in Darwin) DEF_STATE="$HOME/Library/Application Support/Clavarium" ;; *) DEF_STATE="${XDG_DATA_HOME:-$HOME/.local/share}/clavarium-try" ;; esac
STATE=${STATE:-$DEF_STATE}
[ -n "$BOX" ] || BOX="$HERE/clavarium-box.qcow2"
# MIN_RAM_MB: the memory floor (8 GB for a person; a test machine may lower it).
PORT=${PORT:-17717}; MEM_MB=${MEM_MB:-4096}; CPUS=${CPUS:-2}; NEED_DISK_MB=${NEED_DISK_MB:-20000}
QEMU=${QEMU:-}
[ -n "$QEMU" ] || QEMU=$(command -v qemu-system-x86_64 || true)
[ -n "$QEMU" ] || { [ -x "$HERE/qemu/qemu-system-x86_64" ] && QEMU="$HERE/qemu/qemu-system-x86_64"; }
say() { printf '%s\n' "$*"; }

if [ "$STOP" = yes ]; then
    pid=$(cat "$STATE/qemu.pid" 2>/dev/null) || { say "Clavarium is not running."; exit 0; }
    kill "$pid" 2>/dev/null; for _ in $(seq 1 60); do kill -0 "$pid" 2>/dev/null || break; sleep 1; done
    rm -f "$STATE/qemu.pid"; say "Clavarium stopped."; exit 0
fi

# -- 1. What is needed, all checked before anything starts.
missing=(); notes=(); ACCEL=tcg
if [ "$OS" = Darwin ]; then
    ram=$(( ${TRY_MEM_BYTES:-$(sysctl -n hw.memsize 2>/dev/null || echo 0)} / 1048576 ))
    if [ -n "${TRY_AVAIL_MB:-}" ]; then avail=$TRY_AVAIL_MB
    else avail=$(vm_stat 2>/dev/null | awk '/page size of/{ps=$8} /Pages free|Pages inactive|Pages speculative/{gsub(/\./,"",$NF); n+=$NF} END{print int(n*ps/1048576)}'); fi
    hv=${TRY_HV-$(sysctl -n kern.hv_support 2>/dev/null || echo 0)}
    if [ "$ARCH" = x86_64 ] && [ "$hv" = 1 ]; then ACCEL=hvf
    elif [ "$ARCH" = x86_64 ]; then notes+=("This Mac's hypervisor is not available: the box runs emulated, very slowly.")
    else notes+=("Apple silicon: this box is for Intel/AMD processors, so it runs emulated, very slowly (an arm64 box would be needed for full speed).")
    fi
    notes+=("On a Mac, conversations could not start in this box yet (no nested virtualisation here).")
else
    ram=$(awk '/MemTotal/{print int($2/1024)}' "${TRY_MEMINFO:-/proc/meminfo}")
    avail=$(awk '/MemAvailable/{print int($2/1024)}' "${TRY_MEMINFO:-/proc/meminfo}")
    kvm=${TRY_KVM:-/dev/kvm}
    if [ ! -e "$kvm" ]; then missing+=("Virtualisation is off in this computer's firmware (BIOS/UEFI): turn on Intel VT-x or AMD-V.")
    elif [ ! -r "$kvm" ] || [ ! -w "$kvm" ]; then missing+=("Access to virtualisation: add yourself to the group kvm (sudo usermod -aG kvm \$USER), then log in again.")
    else
        ACCEL=kvm
        # shellcheck disable=SC2086
        grep -q -E '^(Y|1)' ${TRY_NESTED:-/sys/module/kvm_intel/parameters/nested /sys/module/kvm_amd/parameters/nested} 2>/dev/null \
            || notes+=("Nested virtualisation is off: the page works, but conversations could not start in this box.")
    fi
    [ "$ARCH" = x86_64 ] || missing+=("This computer is $ARCH: the box is for Intel/AMD (x86_64) processors.")
fi
[ "$ram" -ge "${MIN_RAM_MB:-7500}" ] || missing+=("Memory: this computer has $((ram / 1024)) GB; Clavarium needs 8 GB.")
[ "$avail" -ge $((MEM_MB + 500)) ] || missing+=("Free memory: $((avail / 1024)) GB free now; close some programs to free $(( (MEM_MB + 500) / 1024 + 1 )) GB.")
if ! mkdir -p "$STATE" 2>/dev/null || [ ! -w "$STATE" ]; then missing+=("The box's folder cannot be written: $STATE")
else
    free=${TRY_FREE_MB:-$(df -Pm "$STATE" | awk 'NR==2{print $4}')}
    [ -e "$STATE/disk.qcow2" ] || [ "${free:-0}" -ge "$NEED_DISK_MB" ] || missing+=("Disk: $((${free:-0} / 1024)) GB free; Clavarium needs $((NEED_DISK_MB / 1024)) GB.")
fi
[ -n "$QEMU" ] && [ -x "$QEMU" ] || missing+=("QEMU, the program that runs the box, is missing from this download.")
if [ ${#missing[@]} -gt 0 ]; then
    say "Clavarium cannot start on this computer yet:"; for m in "${missing[@]}"; do say "  - $m"; done; exit 2
fi
for n in "${notes[@]}"; do say "Note: $n"; done
if [ "$CHECK" = yes ]; then say "Ready to start here ($ACCEL)."; exit 0; fi

# -- 2. The box: a disk beside the shipped image (made once), so the image itself stays as downloaded.
[ -r "$BOX" ] || { say "The box image is missing: $BOX"; exit 1; }
if [ -e "$STATE/qemu.pid" ] && kill -0 "$(cat "$STATE/qemu.pid")" 2>/dev/null; then say "Clavarium runs already."
else
    BOX=$(cd "$(dirname "$BOX")" && pwd)/$(basename "$BOX")
    [ -e "$STATE/disk.qcow2" ] || qemu-img create -q -f qcow2 -F qcow2 -b "$BOX" "$STATE/disk.qcow2" 60G || { say "The box's disk could not be made in $STATE."; exit 1; }
    case "$ACCEL" in kvm) cpu=host ;; hvf) cpu=host ;; *) cpu=max ;; esac
    say "Clavarium starts..."
    "$QEMU" -name clavarium-try -machine q35,accel="$ACCEL" -cpu "$cpu" -smp "$CPUS" -m "$MEM_MB" \
        -display none -serial file:"$STATE/console.log" -monitor none -pidfile "$STATE/qemu.pid" -daemonize \
        -drive file="$STATE/disk.qcow2",if=virtio,discard=unmap \
        -netdev user,id=n0,hostfwd=tcp:127.0.0.1:"$PORT"-:7718 -device virtio-net-pci,netdev=n0 \
        || { say "The box did not start (see $STATE/console.log)."; exit 1; }
fi
# -- 3. Its page (inside, the box forwards its port 7718 to Clavarium's 127.0.0.1:7717).
t0=$(date +%s); code=""
for _ in $(seq 1 ${WAIT_S:-1800}); do
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 "http://127.0.0.1:$PORT/") && [ "$code" = 200 ] && break
    sleep 1
done
[ "$code" = 200 ] || { say "Clavarium did not answer (see $STATE/console.log)."; exit 1; }
say "Clavarium is ready after $(( $(date +%s) - t0 )) s: http://127.0.0.1:$PORT/"
# -- 4. The browser.
if [ "$BROWSER" = yes ]; then
    if [ "$OS" = Darwin ]; then open "http://127.0.0.1:$PORT/"
    elif command -v xdg-open >/dev/null; then xdg-open "http://127.0.0.1:$PORT/" >/dev/null 2>&1 &
    fi
fi
exit 0

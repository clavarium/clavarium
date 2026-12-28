#!/bin/bash
# BUILDS THE CLAVARIUM BOX (#649) on a Linux x86_64 machine with KVM (a GitHub runner): a stock Ubuntu 24.04
# cloud image, booted once in QEMU, installs Clavarium in local mode (deploy/install.sh --local) and seals
# itself; then the box is written out twice:
#   OUT/clavarium-box.qcow2   for Linux and the Mac (clavarium-try.sh starts it)
#   OUT/Clavarium.wsl         for Windows (WSL 2: a tar of its files, plus the WSL layer of wsl/)
# Nothing secret goes in: no key, no pairing, no machine id, no SSH host key; each box makes its own.
#   build-box.sh SRC OUT [--version X.Y.Z]     (SRC: a Clavarium working tree; run as root)
# Without --version, the working tree itself is installed (--from-dir: the commit under test).
set -u
SRC=$(cd "$1" && pwd); OUT=$2; shift 2
VERSION=""; [ "${1:-}" = --version ] && VERSION=$2
HERE=$(cd "$(dirname "$0")" && pwd)
TIMES=${TIMES:-$OUT/times.log}
IMG_URL=https://cloud-images.ubuntu.com/noble/current
mkdir -p "$OUT"; W=$(mktemp -d "${BOX_WORK:-/var/tmp}/box-build.XXXX")
say() { printf '%s %s\n' "$(date +%T)" "$*"; }
timed() { echo "$1 $2" >> "$TIMES"; say "$1: $2 s"; }

# The stock image, checked against Ubuntu's sums.
s=$(date +%s)
curl -fsSL -o "$W/base.img" "$IMG_URL/noble-server-cloudimg-amd64.img" || { say "no Ubuntu image"; exit 1; }
curl -fsSL "$IMG_URL/SHA256SUMS" | grep ' \*\?noble-server-cloudimg-amd64.img$' | awk '{print $1"  '"$W/base.img"'"}' | sha256sum -c - || { say "the Ubuntu image's sum is wrong"; exit 1; }
timed image-download $(( $(date +%s) - s ))
qemu-img create -q -f qcow2 -F qcow2 -b "$W/base.img" "$W/work.qcow2" 40G

# What the box gets at its one build boot: a NoCloud seed disk (label cidata) with the working tree in it.
mkdir -p "$W/seed"
# The working tree goes in whole: install.sh reads its own tree (the pinned Node.js), --version or not.
tar -C "$SRC" --exclude=./node_modules --exclude=./.git -czf "$W/seed/src.tgz" .
printf 'instance-id: clavarium-box-build\nlocal-hostname: clavarium\n' > "$W/seed/meta-data"
install_args="--local --updates off"
if [ -n "$VERSION" ]; then install_args="$install_args --version $VERSION"; else install_args="$install_args --from-dir /opt/clavarium-src"; fi
cat > "$W/seed/user-data" <<EOF
#cloud-config
write_files:
  - path: /etc/systemd/system/clavarium-page.socket
    content: |
      # The box's page, for the launcher (QEMU forwards a port of this computer to 7718 here).
      [Socket]
      ListenStream=0.0.0.0:7718
      [Install]
      WantedBy=sockets.target
  - path: /etc/systemd/system/clavarium-page.service
    content: |
      [Service]
      ExecStart=/usr/lib/systemd/systemd-socket-proxyd 127.0.0.1:7717
  - path: /etc/systemd/system/ssh.service.d/clavarium-box.conf
    content: |
      # Each box makes its own SSH host keys (none is shipped).
      [Service]
      ExecStartPre=/usr/bin/ssh-keygen -A
  - path: /etc/netplan/90-clavarium-box.yaml
    permissions: '0600'
    content: |
      network: {version: 2, ethernets: {all: {match: {name: "e*"}, dhcp4: true}}}
  - path: /root/build.sh
    permissions: '0755'
    content: |
      #!/bin/bash
      c() { echo "BOX \$*" > /dev/ttyS0; }
      c "probe kvm: \$(ls -l /dev/kvm 2>&1) nested-flags: \$(grep -c -E 'vmx|svm' /proc/cpuinfo)"
      s=\$(date +%s)
      # First boot: snapd still seeding and apt's daily jobs would be in the installer's way.
      systemctl stop unattended-upgrades apt-daily.timer apt-daily-upgrade.timer apt-daily.service apt-daily-upgrade.service 2>/dev/null
      snap wait system seed.loaded
      mkdir -p /opt/clavarium-src
      mkdir -p /run/seed && mount -o ro LABEL=cidata /run/seed && tar -xzf /run/seed/src.tgz -C /opt/clavarium-src && umount /run/seed
      bash /opt/clavarium-src/deploy/install.sh $install_args > /var/log/clavarium-box-install.log 2>&1
      rc=\$?
      c "install rc=\$rc in \$(( \$(date +%s) - s )) s"
      tail -25 /var/log/clavarium-box-install.log | sed 's/^/BOX install: /' > /dev/ttyS0
      systemctl enable --now clavarium-page.socket
      c "page: \$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:7717/) via-7718: \$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:7718/)"
      c "disk: \$(df -h / | tail -1)"
      # Sealed: no machine id, no SSH host keys, no cloud-init next time, nothing cached.
      systemctl stop clavarium.service 2>/dev/null; snap stop multipass > /dev/null 2>&1
      apt-get clean; rm -rf /var/lib/apt/lists/* /var/log/journal/* /tmp/* /var/tmp/* /etc/ssh/ssh_host_*
      cloud-init clean --logs > /dev/null 2>&1; touch /etc/cloud/cloud-init.disabled
      rm -f /etc/netplan/50-cloud-init.yaml; truncate -s 0 /etc/machine-id
      fstrim -av > /dev/null 2>&1
      c "BUILD-END rc=\$rc"
      sync; poweroff
runcmd:
  - [/root/build.sh]
EOF
genisoimage -quiet -output "$W/seed.iso" -volid cidata -joliet -rock "$W/seed/user-data" "$W/seed/meta-data" "$W/seed/src.tgz" || { say "no seed disk (genisoimage)"; exit 1; }

# The one build boot: it installs, seals and powers off by itself.
s=$(date +%s)
timeout "${BUILD_TIMEOUT:-2700}" qemu-system-x86_64 -name clavarium-box-build -machine q35,accel=kvm -cpu host -smp "${CPUS:-4}" -m "${MEM_MB:-8192}" \
    -display none -serial file:"$OUT/build-console.log" -monitor none \
    -drive file="$W/work.qcow2",if=virtio,discard=unmap -drive file="$W/seed.iso",if=virtio,format=raw,readonly=on -netdev user,id=n0 -device virtio-net-pci,netdev=n0
rcq=$?
timed box-build-boot $(( $(date +%s) - s ))
grep '^BOX ' "$OUT/build-console.log" | tail -40
grep -q 'BOX BUILD-END rc=0' "$OUT/build-console.log" || { say "the box was not built (qemu rc=$rcq): see build-console.log"; exit 1; }

# For Linux and the Mac: one standalone, compressed qcow2.
s=$(date +%s)
qemu-img convert -c -O qcow2 "$W/work.qcow2" "$OUT/clavarium-box.qcow2" || exit 1
timed qcow2-compress $(( $(date +%s) - s ))

# For Windows: its files as a tar, with the WSL layer (later entries win at extraction).
s=$(date +%s)
modprobe nbd max_part=8 || exit 1
qemu-nbd -r -c /dev/nbd0 "$W/work.qcow2" && sleep 2
mkdir -p "$W/root"; part=$(lsblk -lnpo NAME,LABEL /dev/nbd0 | awk '$2=="cloudimg-rootfs"{print $1; exit}')
mount -o ro "$part" "$W/root" || { qemu-nbd -d /dev/nbd0; exit 1; }
tar --numeric-owner --xattrs --acls -C "$W/root" -cpf "$W/box.tar" \
    --exclude=./boot/* --exclude=./lib/modules/* --exclude=./usr/lib/modules/* --exclude=./etc/resolv.conf \
    --exclude=./swap.img --exclude=./lost+found --exclude=./etc/netplan/* --exclude=./etc/fstab .
umount "$W/root"; qemu-nbd -d /dev/nbd0 > /dev/null
S=$W/wsl; mkdir -p "$S/etc/systemd/system" "$S/usr/lib/wsl"
cp "$HERE/wsl/wsl.conf" "$HERE/wsl/wsl-distribution.conf" "$S/etc/"
cp "$HERE/wsl/clavarium-oobe.sh" "$S/usr/lib/wsl/"
# WSL mounts / private: shared again before snapd, else a work disk never reaches the VM manager (/work owned by nobody).
mkdir -p "$S/etc/systemd/system/sysinit.target.wants"
cp "$HERE/wsl/clavarium-shared-mounts.service" "$S/etc/systemd/system/"
ln -sf /etc/systemd/system/clavarium-shared-mounts.service "$S/etc/systemd/system/sysinit.target.wants/"
# Units Microsoft says to keep off in WSL (it sets the network and /tmp itself); the box's page proxy is not needed.
for u in systemd-resolved.service systemd-networkd.service systemd-networkd-wait-online.service NetworkManager.service tmp.mount clavarium-page.socket; do ln -sf /dev/null "$S/etc/systemd/system/$u"; done
: > "$S/etc/fstab"
find "$S" -type d -exec chmod 0755 {} +; find "$S" -type f -exec chmod 0644 {} +; chmod 0755 "$S/usr/lib/wsl/clavarium-oobe.sh"
tar --numeric-owner --owner=0 --group=0 -C "$S" -rf "$W/box.tar" ./etc ./usr
gzip -1 -c "$W/box.tar" > "$OUT/Clavarium.wsl"
timed wsl-export $(( $(date +%s) - s ))
rm -rf "$W"
( cd "$OUT" && sha256sum clavarium-box.qcow2 Clavarium.wsl > SHA256SUMS && ls -l )
for f in clavarium-box.qcow2 Clavarium.wsl; do echo "size-mb-$f $(( $(stat -c %s "$OUT/$f") / 1048576 ))" >> "$TIMES"; done

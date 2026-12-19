#!/bin/bash
# Clavarium setup, made by clavarium.org/install-new.html. Runs once, as root,
# at the server's first start. What it did: /var/log/clavarium-setup.log
set -euo pipefail
exec >> /var/log/clavarium-setup.log 2>&1
echo "clavarium-setup: start $(date -u +%FT%TZ)"
# The network first: up to 10 minutes.
for i in $(seq 1 60); do curl -fsSI https://clavarium.org/ >/dev/null && break; sleep 10; done
curl -fsSL --retry 5 -o /root/clavarium-install.sh https://clavarium.org/install.sh
bash /root/clavarium-install.sh < /dev/null
# Online: HTTPS on ports 80 and 443 of this server, its administrator.
/usr/local/bin/clavarium online --port --domain home.example.org --admin you@example.org --yes < /dev/null
echo "clavarium-setup: done $(date -u +%FT%TZ)"

#!/bin/bash
# Runs every morning. Updates install themselves, but some only count after a restart.
set -euo pipefail

# No answer can also mean that the quiz is just stopping. Tomorrow is soon enough.
health=$(curl -s --max-time 5 http://127.0.0.1:5173/healthz) || health='no answer'
if [[ $health != *'"games":0,'* ]]; then
  echo "Not now: $health"
  exit
fi

# Its package restarts Caddy at once, which cuts off every canvas. So apt.conf leaves it to this.
DEBIAN_FRONTEND=noninteractive apt-get install -y --only-upgrade caddy || echo 'Could not update Caddy'

if [[ -e /var/run/reboot-required ]]; then
  echo 'Restarting the server for an update'
  systemctl reboot
elif [[ $(readlink "/proc/$(systemctl show --property MainPID --value suzuri)/exe") == *' (deleted)' ]]; then
  echo 'Restarting the quiz for a new version of Node'
  systemctl restart suzuri
fi

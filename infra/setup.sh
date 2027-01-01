#!/bin/bash
# Prepares a fresh Debian 13 server. Run it again after changing something in this folder.
# Usage, as root: setup.sh <hostname>
set -euo pipefail
cd "$(dirname "$0")"

fail() {
  echo "$*" >&2
  exit 1
}

host=${1:-}
[[ $host =~ ^[a-z0-9-]+(\.[a-z0-9-]+)+$ ]] || fail 'Usage: setup.sh <hostname>'
((EUID == 0)) || fail 'Run this as root.'
[[ $(. /etc/os-release && echo "$ID $VERSION_ID") == 'debian 13' ]] || fail 'This is not Debian 13.'

# Packages. A repository's key only counts for that repository.
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y ca-certificates curl nftables opendoas unattended-upgrades
curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key -o /etc/apt/keyrings/nodesource.asc
curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/gpg.key -o /etc/apt/keyrings/caddy.asc
chmod 644 /etc/apt/keyrings/{nodesource,caddy}.asc
install -m 644 suzuri.sources /etc/apt/sources.list.d/suzuri.sources
install -m 644 apt.conf /etc/apt/apt.conf.d/52suzuri
apt-get update
apt-get install -y nodejs caddy

# Users. "admin" is for you, and "suzuri" runs the quiz.
id admin &>/dev/null || useradd --create-home --shell /bin/bash admin
id suzuri &>/dev/null || useradd --system --home-dir /srv/suzuri --shell /usr/sbin/nologin suzuri
install -m 600 <(echo 'permit nopass admin') /etc/doas.conf
keys=/home/admin/.ssh/authorized_keys
if [[ ! -s $keys ]]; then
  install -d -m 700 -o admin -g admin /home/admin/.ssh
  install -m 600 -o admin -g admin /root/.ssh/authorized_keys "$keys"
fi

# Folders. The credentials are only for root, and systemd passes them on.
install -d -o admin -g admin /srv/suzuri /srv/suzuri/releases
install -d -m 700 /etc/suzuri

# Services. The quiz itself starts with the first "npm run deploy".
# The log may have IDs in Discord's own error messages, so it doesn't stay forever.
install -D -m 644 <(printf '[Journal]\nSystemMaxUse=500M\nMaxRetentionSec=1month\n') /etc/systemd/journald.conf.d/suzuri.conf
install -D -m 644 <(printf '[Service]\nEnvironment=SUZURI_HOST=%s\n' "$host") /etc/systemd/system/caddy.service.d/suzuri.conf
install -m 644 suzuri.service suzuri-daily.service suzuri-daily.timer /etc/systemd/system
install -m 755 daily.sh /usr/local/sbin/suzuri-daily
install -m 644 nftables.conf /etc/nftables.conf
install -m 644 Caddyfile /etc/caddy/Caddyfile
systemctl daemon-reload
systemctl restart systemd-journald
systemctl enable nftables caddy suzuri
systemctl reload-or-restart nftables caddy
systemctl enable --now suzuri-daily.timer

# Last, SSH: only with a key and not as root, once "admin" can log in and become root.
grep -Eq '^(ssh|ecdsa|sk)-' "$keys" || fail "There is no plain key in $keys, so SSH stays as it was."
runuser -u admin -- doas true || fail 'The user "admin" can not use doas, so SSH stays as it was.'
# The first setting counts, so this file has to sort before the ones from the image.
ssh=/etc/ssh/sshd_config.d/00-suzuri.conf
printf '%s no\n' PasswordAuthentication KbdInteractiveAuthentication PermitRootLogin > "$ssh"
if ! sshd -t; then
  rm "$ssh"
  fail 'sshd does not accept its settings, so SSH stays as it was.'
fi
systemctl reload-or-restart ssh
settings=$(sshd -T)
[[ $settings == *'passwordauthentication no'* && $settings == *'permitrootlogin no'* ]] ||
  fail 'Another file in /etc/ssh still allows passwords or root.'

echo "Done. From now on, log in as admin@$host."

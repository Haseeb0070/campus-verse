#!/usr/bin/env bash
# Run once on the VPS as root. Installs the update script and makes a key for the GitHub Action
# that can ONLY run that script: no shell, no port forwarding, no other commands. Safe to run
# again; it keeps the existing key.
set -euo pipefail

install -m 755 /srv/campusverse/app/infra/vps/deploy.sh /usr/local/bin/campusverse-deploy

KEY=/root/.ssh/campusverse_deploy
[ -f "$KEY" ] || ssh-keygen -q -t ed25519 -N "" -C "github-actions campusverse deploy" -f "$KEY"

LINE="restrict,command=\"/usr/local/bin/campusverse-deploy\" $(cat "$KEY.pub")"
touch /root/.ssh/authorized_keys
chmod 600 /root/.ssh/authorized_keys
grep -qF "$(cut -d' ' -f2 "$KEY.pub")" /root/.ssh/authorized_keys || echo "$LINE" >> /root/.ssh/authorized_keys

echo "Installed. The deploy key's private half is in $KEY (copy it into GitHub, then you may delete it)."

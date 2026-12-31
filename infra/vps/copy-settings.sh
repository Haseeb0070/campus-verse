#!/usr/bin/env bash
# Asks for the settings that only live on Render (the secret key, so everyone stays signed in; file storage, email, the website's shared
# secret, platform owners, push notifications) and saves them in the server's settings. Values
# are typed hidden and kept only in the settings file. Press Enter to skip one.
#
#   sudo bash /srv/campusverse/app/infra/vps/copy-settings.sh
#
# Find each value in Render: campusverse-api > Environment.
set -euo pipefail
ENV_FILE=/srv/campusverse/app/backend/.env

for key in SECRET_KEY R2_BUCKET R2_ACCOUNT_ID R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY EMAIL_URL \
           DEFAULT_FROM_EMAIL PROXY_SHARED_SECRET PLATFORM_OWNERS EXPO_ACCESS_TOKEN; do
  read -rsp "$key (hidden, Enter to skip): " value; echo
  [ -n "$value" ] || continue
  # Drop any earlier line for this key (set or commented out), then add the new one.
  grep -vE "^#? ?$key=" "$ENV_FILE" > "$ENV_FILE.new" || true
  printf '%s=%s\n' "$key" "$value" >> "$ENV_FILE.new"
  mv "$ENV_FILE.new" "$ENV_FILE"
done
chown campusverse:campusverse "$ENV_FILE"
chmod 600 "$ENV_FILE"
systemctl restart campusverse-api campusverse-worker
echo "Saved, and the API restarted."

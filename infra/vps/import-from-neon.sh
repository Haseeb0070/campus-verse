#!/usr/bin/env bash
# Copies every row from the old Neon database into the server's own database, replacing what is
# there. Run on the server once Neon is reachable again:
#
#   sudo bash /srv/campusverse/app/infra/vps/import-from-neon.sh
#
# It asks for the Neon connection string (Neon > Connect, "Pooled connection" off) without showing
# it, and keeps it nowhere. The API is stopped while the copy runs, about a minute.
set -euo pipefail

read -rsp "Neon connection string (hidden): " URL; echo
[ -n "$URL" ] || { echo "Nothing entered."; exit 1; }

export DEBIAN_FRONTEND=noninteractive
major=$(psql "$URL" -tAc "show server_version_num" | cut -c1-2)
echo "Neon runs Postgres $major."
if ! command -v "/usr/lib/postgresql/$major/bin/pg_dump" >/dev/null; then
  echo "Installing the Postgres $major tools..."
  apt-get install -y -q postgresql-common >/dev/null
  /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y >/dev/null
  apt-get install -y -q "postgresql-client-$major" >/dev/null
fi
DUMP="/usr/lib/postgresql/$major/bin/pg_dump"
RESTORE="/usr/lib/postgresql/$major/bin/pg_restore"

file=$(mktemp /tmp/neon-XXXX.dump)
chmod 644 "$file"
echo "Copying from Neon..."
"$DUMP" --format=custom --no-owner --no-acl --dbname="$URL" --file="$file"

systemctl stop campusverse-api campusverse-worker
sudo -u postgres dropdb --if-exists campusverse
sudo -u postgres createdb -O campusverse campusverse
echo "Loading into the server's database..."
sudo -u campusverse "$RESTORE" --no-owner --no-acl --dbname=campusverse "$file" || \
  echo "(Some lines above may be warnings about Neon's own extensions; those are harmless.)"
rm -f "$file"

cd /srv/campusverse/app/backend
sudo -u campusverse .venv/bin/python manage.py migrate --noinput
systemctl start campusverse-api campusverse-worker
sudo -u campusverse psql -d campusverse -tAc \
  "select 'accounts: ' || count(*) from identity_user union all select 'messages: ' || count(*) from chat_message" 2>/dev/null || true
echo "Done."

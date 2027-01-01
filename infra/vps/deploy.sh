#!/usr/bin/env bash
# Updates CampusVerse on the VPS to the latest commit on main: pulls the code, installs
# dependencies, migrates the database, collects static files and restarts the API and jobs.
# If the API doesn't come back healthy, it goes back to the commit that was running before.
#
# Installed as /usr/local/bin/campusverse-deploy. The GitHub Action logs in with a key that
# can run only this script (see infra/vps/install-deploy.sh), so the key can't do anything else.
set -euo pipefail

APP=/srv/campusverse/app
BACKEND=$APP/backend
HEALTH=http://127.0.0.1:8010/api/health
HOST=campusverse.187-7-29-214.sslip.io
as_app() { sudo -u campusverse -H bash -lc "cd '$BACKEND' && $1"; }

# One update at a time, even if two pushes land together.
exec 9>/run/campusverse-deploy.lock
flock -w 600 9

cd "$APP"
before=$(sudo -u campusverse git rev-parse HEAD)
sudo -u campusverse git fetch -q origin main
after=$(sudo -u campusverse git rev-parse origin/main)

if [ "$before" = "$after" ]; then
  echo "Already up to date at ${after:0:7}."
  exit 0
fi

echo "Updating ${before:0:7} -> ${after:0:7}"
sudo -u campusverse git log --oneline "$before..$after" | head -20

update_to() {
  sudo -u campusverse git reset -q --hard "$1"
  as_app "~/.local/bin/uv sync --frozen --no-dev -q"
  as_app ".venv/bin/python manage.py migrate --noinput"
  as_app ".venv/bin/python manage.py collectstatic --noinput >/dev/null"
  systemctl restart campusverse-api campusverse-worker
}

healthy() {
  for _ in $(seq 1 20); do
    # Asked the way nginx asks (HTTPS, the site's name), or Django answers with a redirect.
    code=$(curl -s -o /dev/null -w '%{http_code}' -H "X-Forwarded-Proto: https" -H "Host: $HOST" "$HEALTH")
    if [ "$code" = "200" ]; then return 0; fi
    sleep 3
  done
  return 1
}

if update_to "$after" && healthy; then
  # Keep this script itself up to date with the repo's copy.
  install -m 755 "$APP/infra/vps/deploy.sh" /usr/local/bin/campusverse-deploy
  echo "Done: running ${after:0:7}."
  exit 0
fi

echo "The update didn't come up healthy. Going back to ${before:0:7}." >&2
journalctl -u campusverse-api -n 30 --no-pager >&2 || true
# Database migrations aren't undone: Django migrations here only add, so the old code still runs.
update_to "$before" || true
healthy && echo "Back on ${before:0:7}; the site is still up." >&2
exit 1

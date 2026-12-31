#!/usr/bin/env bash
# Sets up the CampusVerse API on an Ubuntu 24.04 VPS, next to whatever the server already runs.
# Safe to run again: it only adds what is missing, and on later runs it updates the code.
#
#   sudo bash setup.sh <api address>        e.g. sudo bash setup.sh campusverse.187-7-29-214.sslip.io
#
# What it installs, all listening on 127.0.0.1 only, behind the server's nginx:
#   Postgres (database), Redis (cache and job queue), the API (Gunicorn, port 8010), the Celery
#   worker with its scheduler, and Centrifugo (live chat, port 8001). nginx gets one new site for
#   the address, and certbot gives it an HTTPS certificate. Other nginx sites are not touched.
#
# The website stays on Vercel: set BACKEND_URL there to https://<api address>.
set -euo pipefail

HOST="${1:?Give the API address, e.g. campusverse.187-7-29-214.sslip.io}"
REPO="https://github.com/Haseeb0070/campus-verse.git"
WEB="https://campus-verse-flame.vercel.app"
HOME_DIR=/srv/campusverse
APP="$HOME_DIR/app"
ENV_FILE="$APP/backend/.env"
CENTRIFUGO_VERSION=6.10.2

export DEBIAN_FRONTEND=noninteractive
say() { printf '\n== %s\n' "$*"; }
as_app() { sudo -u campusverse -H bash -lc "$*"; }

say "Packages"
apt-get update -q
apt-get install -y -q postgresql redis-server git curl openssl nginx certbot python3-certbot-nginx

say "App user"
id campusverse >/dev/null 2>&1 || useradd --system --create-home --home-dir "$HOME_DIR" --shell /bin/bash campusverse
install -d -o campusverse -g campusverse "$HOME_DIR/media"

say "Database (local socket, no password: the app's Linux user is its database user)"
if ! sudo -u postgres psql -tAc "select 1 from pg_roles where rolname='campusverse'" | grep -q 1; then
  sudo -u postgres createuser campusverse
fi
if ! sudo -u postgres psql -tAc "select 1 from pg_database where datname='campusverse'" | grep -q 1; then
  sudo -u postgres createdb -O campusverse campusverse
fi

say "Code"
if [ -d "$APP/.git" ]; then
  as_app "cd $APP && git pull --ff-only"
else
  as_app "git clone $REPO $APP"
fi
as_app "command -v uv >/dev/null || curl -LsSf https://astral.sh/uv/install.sh | sh"
as_app "cd $APP/backend && ~/.local/bin/uv sync --frozen --no-dev"

say "Settings ($ENV_FILE)"
if [ ! -f "$ENV_FILE" ]; then
  rnd() { openssl rand -hex 32; }
  cat > "$ENV_FILE" <<EOF
DEBUG=false
SECRET_KEY=$(rnd)
ALLOWED_HOSTS=$HOST,127.0.0.1,localhost
DATABASE_URL=postgres:///campusverse
REDIS_URL=redis://127.0.0.1:6379/1
FRONTEND_URL=$WEB
TIME_ZONE=Asia/Karachi
MEDIA_ROOT=$HOME_DIR/media
CRON_SECRET=$(rnd)
# Lecture reminders and CR/GR requests lapsing run on the API's own one-minute timer.
IN_PROCESS_JOBS=true
CENTRIFUGO_API_URL=http://127.0.0.1:8001/api
CENTRIFUGO_WS_URL=wss://$HOST/connection/websocket
CENTRIFUGO_API_KEY=$(rnd)
CENTRIFUGO_TOKEN_SECRET=$(rnd)
OPEN_SIGNUP=false
DEMO_SEED=false
# Copy these from Render (campusverse-api > Environment), then: systemctl restart campusverse-api campusverse-worker
# R2_BUCKET=
# R2_ACCOUNT_ID=
# R2_ACCESS_KEY_ID=
# R2_SECRET_ACCESS_KEY=
# EMAIL_URL=
# DEFAULT_FROM_EMAIL=
# PROXY_SHARED_SECRET=
# PLATFORM_OWNERS=
# EXPO_ACCESS_TOKEN=
EOF
  chown campusverse:campusverse "$ENV_FILE"
  chmod 600 "$ENV_FILE"
fi
envval() { grep -E "^$1=" "$ENV_FILE" | head -1 | cut -d= -f2-; }

say "Database tables and static files"
as_app "cd $APP/backend && .venv/bin/python manage.py migrate --noinput && .venv/bin/python manage.py collectstatic --noinput >/dev/null"

say "Centrifugo $CENTRIFUGO_VERSION"
if ! /usr/local/bin/centrifugo version 2>/dev/null | grep -q "$CENTRIFUGO_VERSION"; then
  tmp=$(mktemp -d)
  curl -fsSL -o "$tmp/c.tgz" "https://github.com/centrifugal/centrifugo/releases/download/v$CENTRIFUGO_VERSION/centrifugo_${CENTRIFUGO_VERSION}_linux_amd64.tar.gz"
  tar -xzf "$tmp/c.tgz" -C "$tmp" centrifugo
  install -m 755 "$tmp/centrifugo" /usr/local/bin/centrifugo
  rm -rf "$tmp"
fi
install -d /etc/centrifugo
install -m 644 "$APP/infra/centrifugo/config.prod.json" /etc/centrifugo/config.json
cat > /etc/centrifugo/env <<EOF
CENTRIFUGO_HTTP_SERVER_ADDRESS=127.0.0.1
CENTRIFUGO_HTTP_SERVER_PORT=8001
CENTRIFUGO_CLIENT_TOKEN_HMAC_SECRET_KEY=$(envval CENTRIFUGO_TOKEN_SECRET)
CENTRIFUGO_HTTP_API_KEY=$(envval CENTRIFUGO_API_KEY)
CENTRIFUGO_CLIENT_ALLOWED_ORIGINS=$WEB
EOF
chmod 600 /etc/centrifugo/env

say "Services"
cat > /etc/systemd/system/campusverse-api.service <<EOF
[Unit]
Description=CampusVerse API
After=network.target postgresql.service redis-server.service

[Service]
User=campusverse
WorkingDirectory=$APP/backend
ExecStart=$APP/backend/.venv/bin/gunicorn config.wsgi:application --bind 127.0.0.1:8010 --workers 3 --timeout 60 --access-logfile -
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
cat > /etc/systemd/system/campusverse-worker.service <<EOF
[Unit]
Description=CampusVerse background jobs (Celery worker and scheduler)
After=network.target postgresql.service redis-server.service

[Service]
User=campusverse
WorkingDirectory=$APP/backend
ExecStart=$APP/backend/.venv/bin/celery -A config worker --beat --concurrency 2 --schedule $HOME_DIR/celerybeat-schedule --loglevel INFO
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
cat > /etc/systemd/system/campusverse-realtime.service <<EOF
[Unit]
Description=CampusVerse live chat (Centrifugo)
After=network.target

[Service]
User=campusverse
EnvironmentFile=/etc/centrifugo/env
ExecStart=/usr/local/bin/centrifugo --config /etc/centrifugo/config.json
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now redis-server postgresql campusverse-realtime campusverse-api campusverse-worker
systemctl restart campusverse-realtime campusverse-api campusverse-worker

say "nginx site for $HOST"
if [ ! -f /etc/nginx/sites-available/campusverse ]; then
  cat > /etc/nginx/sites-available/campusverse <<EOF
server {
    listen 80;
    listen [::]:80;
    server_name $HOST;
    client_max_body_size 25m;

    location /connection/ {
        proxy_pass http://127.0.0.1:8001;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_read_timeout 3600s;
    }

    location / {
        proxy_pass http://127.0.0.1:8010;
        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 120s;
    }
}
EOF
  ln -sf /etc/nginx/sites-available/campusverse /etc/nginx/sites-enabled/campusverse
  nginx -t
  systemctl reload nginx
fi

say "HTTPS certificate"
if [ ! -d "/etc/letsencrypt/live/$HOST" ]; then
  certbot --nginx -d "$HOST" --non-interactive --redirect
fi

say "Check"
sleep 2
curl -fsS "https://$HOST/api/health" && echo
systemctl --no-pager --lines=0 status campusverse-api campusverse-worker campusverse-realtime | grep -E "●|Active"

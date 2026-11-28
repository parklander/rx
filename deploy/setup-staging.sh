#!/usr/bin/env bash
# One-time setup of a staging copy of rx beside the live site, on the same droplet. Run as root,
# after the live site is set up:
#   bash /opt/rx/deploy/setup-staging.sh staging.rx.rtams.ca
# It runs the 'staging' branch from /opt/rx-staging on port 8101 with its own database (rx_staging)
# and media folder, filled with a copy of the live plans. The live site, its database and its
# backups are not changed. Add the DNS record for the domain first so HTTPS works.
set -euo pipefail
DOMAIN=${1:?usage: bash setup-staging.sh <domain, e.g. staging.rx.rtams.ca>}
INSTANCE=staging
. "$(dirname "$(readlink -f "$0")")/instance.sh"
[ -f /etc/rx.env ] && [ -d /opt/rx/.git ] || { echo "set up the live site first (setup.sh)" >&2; exit 1; }

REPO=$(sudo -u rx git -C /opt/rx remote get-url origin)
[ -d "$APP/.git" ] || { install -d -o rx -g rx "$APP"; sudo -u rx git clone -q "$REPO" "$APP"; }
sudo -u rx git -C "$APP" fetch -q origin "$BRANCH"
sudo -u rx git -C "$APP" checkout -q -B "$BRANCH" "origin/$BRANCH"
[ -x "$APP/.venv/bin/python" ] || sudo -u rx python3 -m venv "$APP/.venv"
sudo -u rx "$APP/.venv/bin/pip" install -q -r "$APP/requirements.txt"

# Same database role as live, its own database; DEM tiles and other sources are shared (read only here).
if [ ! -f "$ENVFILE" ]; then
  url=$(grep '^RX_DATABASE_URL=' /etc/rx.env | cut -d= -f2- | sed 's#/rx$#/rx_staging#')
  tz=$(grep '^RX_TZ=' /etc/rx.env | cut -d= -f2- || echo America/Winnipeg)
  printf 'RX_DATABASE_URL=%s\nRX_TZ=%s\nRX_MEDIA_DIR=%s\nRX_SOURCE_DIR=/var/lib/rx/sources\nRX_INSTANCE=staging\n' "$url" "$tz" "$MEDIA" > "$ENVFILE"
  chown root:rx "$ENVFILE"; chmod 640 "$ENVFILE"
fi
install -d -o rx -g rx "$MEDIA"

sed -e 's#^Description=.*#Description=rx prescribed fire planning (staging)#' \
    -e "s#/opt/rx#$APP#g" -e "s#/etc/rx.env#$ENVFILE#" -e "s#--port 8100#--port $PORT#" \
    /opt/rx/deploy/rx.service > /etc/systemd/system/$SERVICE.service
systemctl daemon-reload
systemctl enable "$SERVICE"

if ! grep -q "^$DOMAIN " /etc/caddy/Caddyfile; then
  printf '\n%s {\n\tencode zstd gzip\n\treverse_proxy 127.0.0.1:%s\n}\n' "$DOMAIN" "$PORT" >> /etc/caddy/Caddyfile
fi
systemctl reload caddy || systemctl restart caddy

bash "$APP/deploy/refresh-staging.sh" --yes
echo
echo "Done: https://$DOMAIN (sign in with your live username and password)."
echo "Update it with:   bash $APP/deploy/update.sh staging"
echo "Fresh live copy:  bash $APP/deploy/refresh-staging.sh"

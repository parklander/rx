#!/usr/bin/env bash
# Pull the latest code, apply new migrations, restart. Run as root on the droplet.
#   bash /opt/rx/deploy/update.sh                          live site (branch main)
#   bash /opt/rx-staging/deploy/update.sh staging          staging site (branch staging)
# Before pulling, the database is dumped and the running commit recorded, so a bad update can be
# undone with rollback.sh.
set -euo pipefail
here=$(dirname "$(readlink -f "$0")")
# Run from a copy, so pulling new code doesn't change this script while it runs.
if [ -z "${RX_UPDATE_COPY:-}" ]; then
  tmp=$(mktemp -d); cp "$here/update.sh" "$here/instance.sh" "$tmp/"
  RX_UPDATE_COPY=1 exec bash "$tmp/update.sh" "$@"
fi
INSTANCE=${1:-live}
. "$here/instance.sh"

predeploy_backup
sudo -u rx git -C "$APP" fetch -q origin "$BRANCH"
sudo -u rx git -C "$APP" checkout -q "$BRANCH"
sudo -u rx git -C "$APP" merge -q --ff-only "origin/$BRANCH"
sudo -u rx "$APP/.venv/bin/pip" install -q -r "$APP/requirements.txt"
run_migrations

if [ "$INSTANCE" = live ]; then
  # Backups and the data sync timers belong to the live site only.
  install -m 755 "$APP/deploy/backup.sh" /etc/cron.daily/rx-backup
  install -d -o rx -g rx /var/lib/rx/sources
  install -m 644 "$APP/deploy/rx-habitat-sync.service" "$APP/deploy/rx-habitat-sync.timer" "$APP/deploy/rx-dem-sync.service" "$APP/deploy/rx-dem-sync.timer" /etc/systemd/system/
  systemctl daemon-reload && systemctl enable --now rx-habitat-sync.timer rx-dem-sync.timer
fi
systemctl restart "$SERVICE"
echo "$INSTANCE updated to $(sudo -u rx git -C "$APP" rev-parse --short HEAD). Undo with: bash $APP/deploy/rollback.sh${1:+ $1}"

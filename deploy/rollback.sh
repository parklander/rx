#!/usr/bin/env bash
# Undo an update: put back the code and the database exactly as they were before it.
#   bash /opt/rx/deploy/rollback.sh                 live, newest pre-update backup
#   bash /opt/rx/deploy/rollback.sh live list       list the backups
#   bash /opt/rx/deploy/rollback.sh live 20261128-183000
#   bash /opt/rx-staging/deploy/rollback.sh staging
# WARNING: anything entered in rx after that backup (plan edits, site visits) is lost from the
# database. Field photos are kept. The database as it is now is dumped first, just in case.
set -euo pipefail
here=$(dirname "$(readlink -f "$0")")
# Run from a copy: the checkout this script lives in is about to change under it.
if [ -z "${RX_ROLLBACK_COPY:-}" ]; then
  tmp=$(mktemp -d); cp "$here/rollback.sh" "$here/instance.sh" "$tmp/"
  RX_ROLLBACK_COPY=1 exec bash "$tmp/rollback.sh" "$@"
fi
INSTANCE=${1:-live}
. "$here/instance.sh"

if [ "${2:-}" = list ]; then
  for f in $(ls -1t "$PREDEPLOY"/*.dump 2>/dev/null); do
    s=$(basename "$f" .dump); echo "$s  commit $(cut -c1-7 "$PREDEPLOY/$s.commit")  $(du -h "$f" | cut -f1)"
  done
  exit 0
fi
STAMP=${2:-$(ls -1t "$PREDEPLOY"/*.dump 2>/dev/null | head -1 | xargs -r basename -s .dump)}
[ -n "$STAMP" ] && [ -f "$PREDEPLOY/$STAMP.dump" ] || { echo "no backup found in $PREDEPLOY" >&2; exit 1; }
COMMIT=$(cat "$PREDEPLOY/$STAMP.commit")
# Check the backup can be read before anything is changed.
pg_restore -l < "$PREDEPLOY/$STAMP.dump" > /dev/null || { echo "backup $STAMP is unreadable; nothing changed" >&2; exit 1; }

echo "Roll $INSTANCE back to backup $STAMP (commit ${COMMIT:0:7})."
echo "Anything entered in rx since $STAMP will be removed from the database."
read -r -p "Type ROLLBACK to continue: " ok
[ "$ok" = ROLLBACK ] || { echo "cancelled"; exit 1; }

install -d -m 700 "$PREDEPLOY/safety"
safety="$PREDEPLOY/safety/before-rollback-$(date +%Y%m%d-%H%M%S).dump"
sudo -u postgres pg_dump -Fc "$DB" > "$safety"
echo "current database saved to $safety"

systemctl stop "$SERVICE"
sudo -u rx git -C "$APP" checkout -q "$BRANCH"
sudo -u rx git -C "$APP" reset -q --hard "$COMMIT"
sudo -u rx "$APP/.venv/bin/pip" install -q -r "$APP/requirements.txt"
sudo -u postgres dropdb --force "$DB"
sudo -u postgres createdb -O rx "$DB"
sudo -u postgres pg_restore -d "$DB" < "$PREDEPLOY/$STAMP.dump"
systemctl start "$SERVICE"
echo "$INSTANCE is back at ${COMMIT:0:7} with the database from $STAMP."
echo "The next update.sh will pull the newer code again, so fix or revert it on GitHub first."

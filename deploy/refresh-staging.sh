#!/usr/bin/env bash
# Replace the staging database and photos with a fresh copy of the live site's, then bring staging
# up to its own code's migrations. Run as root:  bash /opt/rx-staging/deploy/refresh-staging.sh
# Live is only read (pg_dump), never changed. Anything entered on staging is overwritten.
set -euo pipefail
INSTANCE=staging
. "$(dirname "$(readlink -f "$0")")/instance.sh"

if [ "${1:-}" != --yes ]; then
  read -r -p "Overwrite everything on staging with a copy of live? [y/N] " ok
  [ "$ok" = y ] || [ "$ok" = Y ] || { echo "cancelled"; exit 1; }
fi
dump=$(mktemp --suffix=.dump)
sudo -u postgres pg_dump -Fc rx > "$dump"
pg_restore -l < "$dump" > /dev/null || { echo "could not copy the live database; staging unchanged" >&2; exit 1; }
systemctl stop "$SERVICE" || true
sudo -u postgres dropdb --if-exists --force "$DB"
sudo -u postgres createdb -O rx "$DB"
sudo -u postgres pg_restore -d "$DB" < "$dump"
rm -f "$dump"
[ -d /opt/rx/media ] && rsync -a --delete /opt/rx/media/ "$MEDIA/" && chown -R rx:rx "$MEDIA" || true
run_migrations
systemctl start "$SERVICE"
echo "staging now holds a copy of live from $(date '+%Y-%m-%d %H:%M')"

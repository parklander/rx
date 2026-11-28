# Settings for one rx instance on the droplet. Sourced by update.sh, rollback.sh and the staging scripts.
#   live:    https://rx.rtams.ca          /opt/rx          database rx          branch main
#   staging: https://staging.rx.rtams.ca  /opt/rx-staging  database rx_staging  branch staging
INSTANCE=${INSTANCE:-live}
case "$INSTANCE" in
  live)
    APP=/opt/rx; ENVFILE=/etc/rx.env; SERVICE=rx; DB=rx; BRANCH=main
    MEDIA=/opt/rx/media; PORT=8100 ;;
  staging)
    APP=/opt/rx-staging; ENVFILE=/etc/rx-staging.env; SERVICE=rx-staging; DB=rx_staging; BRANCH=staging
    MEDIA=/var/lib/rx-staging/media; PORT=8101 ;;
  *) echo "unknown instance '$INSTANCE' (use live or staging)" >&2; exit 2 ;;
esac
PREDEPLOY=/var/backups/rx/predeploy/$INSTANCE
KEEP_PREDEPLOY=10

# Dump the database and record the running commit, so rollback.sh can put both back.
predeploy_backup() {
  local stamp; stamp=$(date +%Y%m%d-%H%M%S)
  install -d -m 700 "$PREDEPLOY"
  sudo -u postgres pg_dump -Fc "$DB" > "$PREDEPLOY/$stamp.dump"
  sudo -u rx git -C "$APP" rev-parse HEAD > "$PREDEPLOY/$stamp.commit"
  # keep the newest $KEEP_PREDEPLOY
  ls -1t "$PREDEPLOY"/*.dump 2>/dev/null | tail -n +$((KEEP_PREDEPLOY + 1)) | while read -r f; do rm -f "$f" "${f%.dump}.commit"; done
  echo "backup: $PREDEPLOY/$stamp (commit $(cut -c1-7 "$PREDEPLOY/$stamp.commit"))"
}

run_migrations() {
  sudo -u rx bash -c "set -a; . $ENVFILE; cd $APP && .venv/bin/python migrate.py"
}

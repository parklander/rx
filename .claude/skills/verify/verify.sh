#!/usr/bin/env bash
# Build a throwaway rx (own database, port and media folder), then check it end to end.
#   verify.sh          up + ui + api, then stop the app
#   verify.sh up       build and leave running on http://127.0.0.1:8199 (users: admin boss planner viewer, password "verify")
#   verify.sh ui|api   run one set of checks against the running app ("api" approves the demo plan, so run it last)
#   verify.sh down     stop the app and drop the database
# It only ever touches the database rx_verify. It refuses to run on the droplet.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../../.." && pwd)
work=${RX_VERIFY_DIR:-${TMPDIR:-/tmp}/rx-verify}; port=8199
py=$root/.venv/bin/python
[ ! -e /etc/rx.env ] && [ ! -d /opt/rx ] || { echo "this looks like the rx droplet: run verify somewhere else" >&2; exit 2; }

# Nothing from the caller's shell may point the checks at a real database, a paid AI key or the live fwx site.
unset RX_AI_PROVIDER RX_AI_API_KEY RX_AI_MODEL RX_AI_BASE_URL ANTHROPIC_API_KEY OPENAI_API_KEY GEMINI_API_KEY
export RX_DATABASE_URL=postgresql://rx_verify:rx_verify@127.0.0.1/rx_verify
export RX_MEDIA_DIR=$work/media RX_SOURCE_DIR=$work/sources RX_FWX_URL=http://127.0.0.1:9 RX_INSECURE_COOKIE=1 RX_TZ=America/Winnipeg
export RX_VERIFY_URL=http://127.0.0.1:$port RX_VERIFY_DIR=$work

as_pg() { if [ "$(id -u)" = 0 ]; then runuser -u postgres -- "$@"; else sudo -u postgres "$@"; fi; }

stop_app() {
  [ -f "$work/app.pid" ] || return 0
  local pid; pid=$(cat "$work/app.pid")
  # only stop the process if it is still our uvicorn
  if tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null | grep -q "app:app.*--port $port"; then
    kill "$pid"
    for _ in $(seq 50); do kill -0 "$pid" 2>/dev/null || break; sleep 0.1; done
  fi
  rm -f "$work/app.pid"
}

up() {
  mkdir -p "$work/media" "$work/sources" "$work/shots"
  [ -x "$py" ] || python3 -m venv "$root/.venv"
  "$py" -c 'import fastapi, uvicorn, psycopg, psycopg_pool, httpx, docx, pyproj, shapely, multipart, PIL, pyogrio, rasterio' 2>/dev/null \
    || "$root/.venv/bin/pip" install -q -r "$root/requirements.txt"
  as_pg psql -qc 'select 1' >/dev/null 2>&1 || { if [ "$(id -u)" = 0 ]; then service postgresql start; else sudo service postgresql start; fi; sleep 2; }
  as_pg psql -qc 'select 1' >/dev/null || { echo "PostgreSQL is not running" >&2; exit 1; }
  stop_app
  # Same privileges as the live site: an ordinary role; postgres creates the extensions.
  as_pg psql -qAtc "select 1 from pg_roles where rolname='rx_verify'" | grep -q 1 || as_pg psql -qc "create role rx_verify login password 'rx_verify'"
  as_pg dropdb --if-exists --force rx_verify
  as_pg createdb -O rx_verify rx_verify
  as_pg psql -q -v ON_ERROR_STOP=1 -d rx_verify -c "create extension postgis" -c "create extension pgcrypto" \
    || { echo "PostGIS missing: apt-get install -y postgresql-16-postgis-3" >&2; exit 1; }

  # Migrations meet a database that already holds plans, as they will on staging and live:
  # build and fill it with the code on origin/main, then apply this checkout's migrations.
  local base=$root
  if git -C "$root" rev-parse -q --verify origin/main >/dev/null; then
    base=$work/base; rm -rf "$base"; mkdir -p "$base"
    git -C "$root" archive origin/main | tar -x -C "$base"
    echo "== database as on origin/main ($(git -C "$root" rev-parse --short origin/main))"
  else
    echo "== no origin/main here: the upgrade from existing data is NOT tested"
  fi
  (cd "$base" && "$py" migrate.py | tail -1 && "$py" seed_demo.py)
  echo "== migrations in this checkout"
  (cd "$root" && "$py" migrate.py)
  local u
  for u in admin:admin boss:burn_boss planner:planner viewer:viewer; do
    (cd "$root" && echo verify | "$py" manage.py create-user "${u%%:*}" "${u##*:}" "Verify ${u%%:*}" >/dev/null)
  done
  (cd "$root" && exec "$py" -m uvicorn app:app --host 127.0.0.1 --port $port) > "$work/app.log" 2>&1 &
  echo $! > "$work/app.pid"
  for _ in $(seq 60); do
    kill -0 "$(cat "$work/app.pid")" 2>/dev/null || { tail -30 "$work/app.log"; echo "app did not start" >&2; exit 1; }
    curl -sf --noproxy '*' -o /dev/null "$RX_VERIFY_URL/" && { echo "== rx is up: $RX_VERIFY_URL (log: $work/app.log)"; return; }
    sleep 0.5
  done
  tail -30 "$work/app.log"; echo "app did not answer" >&2; exit 1
}

ui() { echo "== browser checks"; node "$here/check_ui.cjs"; }
api() { echo "== API, import and export checks"; "$py" "$here/check_api.py"; }

case "${1:-all}" in
  up) up ;;
  ui) ui ;;
  api) api ;;
  down) stop_app; as_pg dropdb --if-exists --force rx_verify; echo "stopped" ;;
  all)
    up; rc=0
    ui || rc=1
    api || rc=1
    if grep -n "Traceback" "$work/app.log" >/dev/null; then echo "FAIL  tracebacks in $work/app.log"; grep -A40 -m1 Traceback "$work/app.log" | tail -25; rc=1; fi
    stop_app
    [ $rc = 0 ] && echo "VERIFY PASSED. Now look at the screenshots in $work/shots" || echo "VERIFY FAILED"
    exit $rc ;;
  *) sed -n 2,8p "$0"; exit 2 ;;
esac

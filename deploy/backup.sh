#!/usr/bin/env bash
# Runs inside the `backup` service. Commands:
#   schedule         one backup every day at BACKUP_AT
#   now              one backup now, restored into a throwaway database and compared
#   check            is the last good backup recent? (the service's health check)
#   list             the backups there are
#   restore <stamp>  puts a backup in place of the live data; what was there is kept beside it
set -euo pipefail

DB=${DB:-almarakby}
PROOF="${DB}_restore_check"
DIR=${DIR:-/backups}
UPLOADS=${UPLOADS:-/uploads}
KEEP_DAYS=${KEEP_DAYS:-30}
umask 077

say() { echo "$(date '+%F %T') $*"; }
sql() { psql -X -v ON_ERROR_STOP=1 -At "$@"; }
COUNTS="select table_name, (xpath('/row/n/text()', query_to_xml(format('select count(*) n from public.%I', table_name), false, true, '')))[1]
  from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1;"

restore_into() { # <database> <dump>
  createdb "$1"
  pg_restore --no-owner --exit-on-error -d "$1" "$2"
}

backup() (
  stamp=$(date +%Y-%m-%d_%H%M%S)
  dump="$DIR/db_$stamp.dump" files="$DIR/uploads_$stamp.tgz"
  tmp=$(mktemp -d)
  trap 'exec 3>&- 2>/dev/null || true; rm -rf "$tmp" "$dump.partial" "$files.partial"; dropdb --if-exists "$PROOF"' EXIT

  # One snapshot for the dump and the counts, so that work going on meanwhile cannot make them differ.
  mkfifo "$tmp/in"
  sql -d "$DB" <"$tmp/in" >"$tmp/out" &
  session=$!
  exec 3>"$tmp/in"
  echo "begin isolation level repeatable read read only; select 'snapshot ' || pg_export_snapshot();" >&3
  for _ in $(seq 100); do grep -q ^snapshot "$tmp/out" && break; sleep 0.1; done
  snapshot=$(sed -n 's/^snapshot //p' "$tmp/out")
  [ -n "$snapshot" ] || { say 'could not open the database'; exit 1; }
  pg_dump -Fc --snapshot="$snapshot" -d "$DB" -f "$dump.partial"
  echo "\\o $tmp/live
$COUNTS
\\o
commit;" >&3
  exec 3>&-
  wait "$session"

  # Files are only ever added, so every file the dump mentions is in an archive made after it.
  tar -C "$UPLOADS" --exclude='./.before_*' --exclude='./.incoming_*' -czf "$files.partial" .
  gzip -t "$files.partial"

  dropdb --if-exists "$PROOF"
  restore_into "$PROOF" "$dump.partial"
  sql -d "$PROOF" -c "$COUNTS" >"$tmp/restored"
  [ -s "$tmp/live" ] && cmp -s "$tmp/live" "$tmp/restored" || { say 'the restored copy is not the same'; diff "$tmp/live" "$tmp/restored" || true; exit 1; }

  mv "$dump.partial" "$dump"
  mv "$files.partial" "$files"
  date +%s >"$DIR/last-ok"
  say "backup $stamp is good: $(wc -l <"$tmp/live") tables restored and compared, $(du -h "$dump" | cut -f1) + $(du -h "$files" | cut -f1) of files"

  # Older ones go, except the first of each month.
  find "$DIR" -maxdepth 1 -type f \( -name 'db_????-??-??_??????.dump' -o -name 'uploads_????-??-??_??????.tgz' \) \
    ! -name '*_????-??-01_*' -mtime "+$KEEP_DAYS" -print -delete
)

check() {
  [ -f "$DIR/last-ok" ] && [ $(($(date +%s) - $(cat "$DIR/last-ok"))) -lt $((26 * 3600)) ] ||
    { echo 'no good backup in the last 26 hours'; return 1; }
}

schedule() {
  trap 'exit 0' TERM INT
  while :; do
    next=$(date -d "today ${BACKUP_AT:-02:30}" +%s)
    [ "$next" -gt "$(date +%s)" ] || next=$(date -d "tomorrow ${BACKUP_AT:-02:30}" +%s)
    say "next backup: $(date -d "@$next" '+%F %T')"
    sleep $((next - $(date +%s))) & wait $!
    "$BASH" "$0" now || say 'BACKUP FAILED'
  done
}

restore() {
  stamp=${1:?which backup? see: list}
  dump="$DIR/db_$stamp.dump" files="$DIR/uploads_$stamp.tgz"
  [ -f "$dump" ] && [ -f "$files" ] || { say "no backup $stamp"; exit 1; }
  now=$(date +%Y%m%d%H%M%S)
  if [ "$(sql -d postgres -c "select count(*) from pg_stat_activity where datname = '$DB'")" != 0 ]; then
    say "the system is still running: stop the api service first"; exit 1
  fi
  restore_into "${DB}_incoming_$now" "$dump"
  mkdir "$UPLOADS/.incoming_$now"
  tar -C "$UPLOADS/.incoming_$now" -xzf "$files"
  # Everything is ready: change places. The data that was live stays as <database>_before_<time>.
  sql -d postgres -c "alter database \"$DB\" rename to \"${DB}_before_$now\"" -c "alter database \"${DB}_incoming_$now\" rename to \"$DB\""
  mkdir "$UPLOADS/.before_$now"
  find "$UPLOADS" -mindepth 1 -maxdepth 1 ! -name '.incoming_*' ! -name '.before_*' -exec mv -t "$UPLOADS/.before_$now" {} +
  find "$UPLOADS/.incoming_$now" -mindepth 1 -maxdepth 1 ! -name '.before_*' -exec mv -t "$UPLOADS" {} +
  chown --reference="$UPLOADS/.before_$now" "$UPLOADS/.before_$now"
  rm -rf "$UPLOADS/.incoming_$now"
  say "restored $stamp. The data that was live is kept in the database ${DB}_before_$now and the folder .before_$now"
}

case "${1:-}" in
  now) backup ;;
  check) check ;;
  schedule) schedule ;;
  list) ls -lh "$DIR" ;;
  restore) restore "${2:-}" ;;
  *) sed -n '2,8p' "$0"; exit 1 ;;
esac

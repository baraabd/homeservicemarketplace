#!/bin/sh
set -eu
set -o pipefail
umask 077
export TZ=UTC
repo=/store/bamrak-v1
dump=/tmp/bamrak.dump
host=bamrak
tag=bamrak-nightly-v1
endpoint=${BACKUP_B2_ENDPOINT:-}
bucket=${BACKUP_B2_BUCKET:-}
offsite="$endpoint$bucket${BACKUP_B2_KEY_ID:-}${BACKUP_B2_APPLICATION_KEY:-}"
fail() { echo "backup: $*" >&2; exit 1; }
local_repo() { restic --no-cache -r "$repo" "$@"; }
b2() {
  AWS_ACCESS_KEY_ID="$BACKUP_B2_KEY_ID" AWS_SECRET_ACCESS_KEY="$BACKUP_B2_APPLICATION_KEY" \
    AWS_DEFAULT_REGION="$region" RESTIC_FROM_PASSWORD="$RESTIC_PASSWORD" \
    restic --no-cache -o s3.connections=1 -r "s3:https://$endpoint/$bucket/bamrak-restic-v1" "$@"
}
ensure_repo() {
  "$1" cat config >/dev/null 2>&1 || {
    [ "$?" = 10 ] || fail "cannot read $1 repository"
    shift
    "$@"
  }
}
configure_b2() {
  : "${BACKUP_B2_KEY_ID:?B2 key ID missing}" "${BACKUP_B2_APPLICATION_KEY:?B2 key missing}"
  case "$endpoint$bucket" in *[!a-zA-Z0-9.-]*) fail 'invalid B2 hostname or bucket';; esac
  region=${endpoint#s3.}
  region=${region%.backblazeb2.com}
  [ "$endpoint" = "s3.$region.backblazeb2.com" ] && [ -n "$region" ] || fail 'expected B2 S3 hostname'
  case "$bucket" in ''|*.*) fail 'expected dedicated B2 bucket name';; esac
}
copy_b2() {
  configure_b2
  ensure_repo b2 b2 init --from-repo "$repo" --copy-chunker-params
  b2 copy --from-repo "$repo" --host "$host" --tag "$tag" latest
  b2 check
  date +%s > /store/remote.ok
}
snapshot() {
  [ "$PGSSLMODE" = verify-full ] && [ -r "$PGSSLROOTCERT" ] || fail 'database TLS required'
  [ -r /source/restricted ] && [ -r /source/media ] || fail 'source UID mismatch'
  trap 'rm -f "$dump"' EXIT
  pg_dump --format=custom --lock-wait-timeout=30s --file="$dump"
  pg_restore --exit-on-error --file=/dev/null "$dump"
  needed=$(du -sk /source/media /source/restricted "$dump" | awk '{n+=$1} END{print n+0}')
  free=$(df -Pk /store | awk 'END{print $4}')
  [ "$free" -gt "$((needed+4194304))" ] || fail 'keep 4 GiB disk reserve'
  ensure_repo local_repo local_repo init
  local_repo backup --quiet --host "$host" --tag "$tag" --read-concurrency 1 "$dump" /source/media /source/restricted
  local_repo check
  local_repo forget --host "$host" --tag "$tag" --keep-last 3 --prune
  date +%s > /store/local.ok
  echo 'backup: local snapshot validated'
  if [ -n "$offsite" ]; then copy_b2; else echo 'backup: LOCAL ONLY, no B2 configured'; fi
}
drill() {
  # Only an isolated, temporary PostgreSQL cluster on a private Unix socket.
  unset PGHOST PGHOSTADDR PGDATABASE PGPASSWORD PGPORT PGUSER PGSSLMODE PGSSLROOTCERT PGSERVICE
  work=$(mktemp -d)
  trap 'pg_ctl -D "$work/db" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$work"' EXIT
  initdb -D "$work/db" -U drill --auth-local=trust --auth-host=reject --no-sync >/dev/null
  pg_ctl -D "$work/db" -l "$work/log" -o "-h '' -k $work -p 55432 -c shared_buffers=8MB -c max_connections=10" -w start
  export PGHOST="$work" PGUSER=drill PGPORT=55432 PGDATABASE=postgres
  "$1" dump --host "$host" --tag "$tag" latest "$dump" | \
    pg_restore --no-owner --no-acl --exit-on-error --single-transaction -d postgres
  rows=$(psql -XAt -v ON_ERROR_STOP=1 -c 'SELECT count(*) FROM public._prisma_migrations WHERE finished_at IS NOT NULL')
  [ "$rows" -gt 0 ] || fail 'no applied migrations'
  pg_ctl -D "$work/db" -m fast -w stop
  rm -rf "$work/db"
  "$1" check --read-data
  echo "backup: restore drill passed ($rows migrations, all encrypted packs verified)"
}
recent() {
  [ -s "$1" ] && [ "$(( $(date +%s) - $(cat "$1") ))" -lt "$2" ]
}
case "${1:-}" in
  health)
    recent /store/local.ok 97200 || exit 1
    [ -z "$offsite" ] || recent /store/remote.ok 97200
    ;;
  schedule)
    while :; do
      # Catch missed 02:15 UTC runs, including first startup.
      due=$(( ( $(date +%s) - 8100 ) / 86400 * 86400 + 8100 ))
      if [ ! -s /store/local.ok ] || [ "$(cat /store/local.ok)" -lt "$due" ]; then
        backup now || { echo 'backup failed; retrying in one hour' >&2; sleep 3600; }
      elif [ -n "$offsite" ] && { [ ! -s /store/remote.ok ] || [ "$(cat /store/remote.ok)" -lt "$(cat /store/local.ok)" ]; }; then
        backup mirror || { echo 'B2 backup failed; retrying in one hour' >&2; sleep 3600; }
      fi
      sleep 60
    done
    ;;
  now|mirror|drill|drill-b2)
    [ "${#RESTIC_PASSWORD}" -ge 32 ] || fail 'repository password required'
    exec 9>/store/backup.lock
    flock -n 9 || fail 'backup operation already running'
    case "$1" in
      now) snapshot ;;
      mirror) copy_b2 ;;
      drill) drill local_repo ;;
      drill-b2) configure_b2; drill b2 ;;
    esac
    ;;
  *) fail 'expected schedule, now, mirror, drill, drill-b2 or health' ;;
esac

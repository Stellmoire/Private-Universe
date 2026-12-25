#!/usr/bin/env bash
# Synthetic encrypted Telegram-only backup and independent empty PG18 restore.
# Both PostgreSQL containers run networkless with disposable private sockets.
set -euo pipefail
umask 077
uid=$(id -u); gid=$(id -g)
test "$uid" -ne 0
root=$(mktemp -d "${TMPDIR:-/tmp}/vu-pg.XXXXXXXX")
socket="$root/socket"
mkdir -m 700 "$socket"
# Some CI/workstation TMPDIR parents carry SGID; enforce exact private modes.
chmod g-s "$root" "$socket"
chmod 0700 "$root" "$socket"
name="vu-remote-restore-$(basename "$root" | tr '.' '-')"
image='postgres:18.7@sha256:64c8b0d31e4ab6ea665e8426ea406a94bf52de3c05b3a4a8bf713704eefa9328'
cid=''
cleanup(){
  if [[ -n $cid ]]; then docker rm -f -v "$cid" >/dev/null 2>&1 || true; fi
  rm -rf -- "$root"
}
trap cleanup EXIT
cid=$(docker run --rm -d --name "$name" --label velour.scope=independent-restore-fixture \
  --network none --user "$uid:$gid" \
  --mount "type=bind,src=$socket,dst=/var/run/postgresql" \
  -e PGDATA=/tmp/fixture-pgdata -e POSTGRES_DB=velour \
  -e POSTGRES_HOST_AUTH_METHOD=trust "$image" \
  -c listen_addresses='' -c unix_socket_permissions=0700)
test "$(docker inspect --format '{{.HostConfig.NetworkMode}}' "$cid")" = none
ready=false
for attempt in $(seq 1 60); do
  if [[ -S "$socket/.s.PGSQL.5432" ]] && docker logs "$cid" 2>&1 | grep -q 'PostgreSQL init process complete'; then
    ready=true; break
  fi
  sleep 1
done
if [[ $ready != true ]]; then echo 'Independent restore fixture not ready' >&2; exit 1; fi
chmod g-s "$socket"
chmod 0700 "$socket"
test "$(stat -c '%a:%u' "$socket")" = "700:$uid"
env -i PATH="$PATH" HOME="$HOME" TMPDIR="${TMPDIR:-/tmp}" \
  PGHOST="$socket" PGPORT=5432 PGDATABASE=velour PGUSER=postgres \
  node scripts/prepare-postgres-fixture.mjs
# The source fixture starts a SECOND isolated PG18, and can only reach the
# independent restore database by the explicitly injected absolute socket.
TMPDIR="$root" VELOUR_SERIAL_RESTORE_PHASE="" VELOUR_SERIAL_RESTORE_ROOT="" \
  VELOUR_REMOTE_RESTORE_PGHOST="$socket" bash scripts/test-postgres-fixture.sh

#!/usr/bin/env bash
# Synthetic integration only: no network or access to existing databases.
set -euo pipefail
umask 077
uid=$(id -u)
gid=$(id -g)
test "$uid" -ne 0
root=$(mktemp -d "${TMPDIR:-/tmp}/vu-pg.XXXXXXXX")
socket="$root/socket"
mkdir -m 700 "$socket"
name="vu-pg-fixture-$(basename "$root" | tr '.' '-')"
image='postgres:18.7@sha256:64c8b0d31e4ab6ea665e8426ea406a94bf52de3c05b3a4a8bf713704eefa9328'
cid=''
cleanup() {
  if [ -n "$cid" ]; then
    docker rm -f -v "$cid" >/dev/null 2>&1 || true
  fi
  rm -rf -- "$root"
}
trap cleanup EXIT
# Local trust is limited to this private socket, owned by the test UID.
# The container cannot reach any host or remote database over a network.
cid=$(docker run --rm -d --name "$name" --label velour.scope=synthetic-postgres-fixture \
  --network none --user "$uid:$gid" \
  --mount "type=bind,src=$socket,dst=/var/run/postgresql" \
  -e PGDATA=/tmp/fixture-pgdata -e POSTGRES_DB=velour \
  -e POSTGRES_HOST_AUTH_METHOD=trust "$image" \
  -c listen_addresses='' -c unix_socket_permissions=0700)
test "$(docker inspect --format '{{.HostConfig.NetworkMode}}' "$cid")" = none
test "$(stat -c '%a:%u' "$root")" = "700:$uid"
ready=false
for attempt in $(seq 1 60); do
  if [ -S "$socket/.s.PGSQL.5432" ] &&
     docker logs "$cid" 2>&1 | grep -q 'PostgreSQL init process complete'; then
    ready=true; break
  fi
  sleep 1
done
if [ "$ready" != true ]; then
  echo 'Disposable PostgreSQL fixture did not become ready' >&2
  exit 1
fi
chmod 00700 "$socket"
test "$(stat -c '%a:%u' "$socket")" = "700:$uid"
# Bootstrap only the just-created, networkless local fixture.
env -i PATH="$PATH" HOME="$HOME" TMPDIR="${TMPDIR:-/tmp}" \
  PGHOST="$socket" PGPORT=5432 PGDATABASE=velour PGUSER=postgres \
  node scripts/prepare-postgres-fixture.mjs
phase="${VELOUR_SERIAL_RESTORE_PHASE:-}"
case "$phase" in
  ''|source) suite=test/postgres-import.test.mjs ;;
  restore) suite=test/postgres-serial-restore.test.mjs ;;
  admission) suite=test/postgres-ai-turn-admission.test.mjs ;;
  admission-restore) suite=test/postgres-shared-journal-restore.test.mjs ;;
  *) echo 'Unknown synthetic test phase' >&2; exit 1 ;;
esac
env -i PATH="$PATH" HOME="$HOME" TMPDIR="${TMPDIR:-/tmp}" \
  PGHOST="$socket" PGPORT=5432 PGDATABASE=velour PGUSER=velour_fixture \
  VELOUR_RESTORE_PGHOST="${VELOUR_RESTORE_PGHOST:-}" \
  VELOUR_REMOTE_RESTORE_PGHOST="${VELOUR_REMOTE_RESTORE_PGHOST:-}" \
  VELOUR_SERIAL_RESTORE_PHASE="$phase" VELOUR_SERIAL_RESTORE_ROOT="${VELOUR_SERIAL_RESTORE_ROOT:-}" \
  VELOUR_PG_FIXTURE=disposable node --test "$suite"
# This existing CI entrypoint also runs the independent, encrypted remote-only
# restore test. Supplying a remote restore socket prevents recursive spawning
# when the child source fixture is invoked by that separate test script.
if [[ "$phase" == source && -z "${VELOUR_REMOTE_RESTORE_PGHOST:-}" ]]; then
  bash scripts/test-postgres-remote-restore.sh
fi

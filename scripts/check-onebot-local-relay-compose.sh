#!/usr/bin/env bash
# #16: configuration-only test; never contacts Telegram or starts containers.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
fixture=$(mktemp -d)
trap 'rm -rf -- "$fixture"' EXIT
mkdir "$fixture/archive" "$fixture/relay" "$fixture/files"
printf '%s\n' 'TELEGRAM_BOT_ID=12345678' 'AUTHOR_ID=111111' 'APP_ORIGIN=https://example.invalid' > "$fixture/archive.env"
printf '%s\n' 'TELEGRAM_BOT_ID=12345678' 'STORAGE_BOT_TOKEN=synthetic-invalid-token' > "$fixture/relay.env"
export PU_REVIEWED_IMAGE=fixture.invalid/private-universe:synthetic
export PU_ARCHIVE_ENV="$fixture/archive.env" PU_RELAY_ENV="$fixture/relay.env"
export PU_ARCHIVE_DATA="$fixture/archive" PU_RELAY_DATA="$fixture/relay"
export PU_CANDIDATE_PORT=18780
export PU_INGRESS_SUBNET=10.241.10.0/28
export PU_RELAY_FRONT_SUBNET=10.241.11.0/28
export PU_RELAY_EGRESS_SUBNET=10.241.12.0/28
export PU_SHARED_TELEGRAM_FILES_DIR="$fixture/files"
export PU_SHARED_API_NETWORK=velour-telegram-api-synthetic-private

base=deploy/storage-relay.candidate.compose.yaml
overlay=deploy/storage-relay.onebot-local.review.compose.yaml
docker compose -f "$base" --profile candidate config --format json > "$fixture/cloud.json"
docker compose -f "$base" -f "$overlay" --profile candidate config --format json > "$fixture/onebot.json"

node --input-type=module - "$fixture/cloud.json" "$fixture/onebot.json" "$fixture/files" "$PU_SHARED_API_NETWORK" <<'NODE'
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const [beforePath,afterPath,media,network] = process.argv.slice(2);
const cloud=JSON.parse(readFileSync(beforePath,'utf8'));
const local=JSON.parse(readFileSync(afterPath,'utf8'));
const names=Object.keys(local.services).sort();
assert.deepEqual(names,['archive','relay'],'no additional Bot API or bot process');
assert.deepEqual(local.services.archive,cloud.services.archive,'archive must be untouched');
const old=cloud.services.relay,relay=local.services.relay;
assert.equal(old.environment.STORAGE_RELAY_TRANSPORT,'cloud');
assert.equal(relay.environment.STORAGE_RELAY_TRANSPORT,'local');
assert.equal(relay.environment.STORAGE_MEDIA_ROOT,'/var/lib/velvet-telegram-files');
assert.equal(relay.environment.TELEGRAM_BOT_ID,old.environment.TELEGRAM_BOT_ID);
assert.equal(relay.environment.STORAGE_BOT_TOKEN,old.environment.STORAGE_BOT_TOKEN);
assert.equal(relay.user,'10001:10001');
assert.equal(relay.read_only,true);
assert.equal(relay.privileged??false,false);
assert.deepEqual(relay.cap_drop,['ALL']);
assert.ok(relay.security_opt.includes('no-new-privileges:true'));
assert.equal(relay.pull_policy,'never');
assert.equal(relay.healthcheck.test[0],'CMD');
assert.equal(relay.ports?.length??0,0,'no API or relay host port');
assert.equal(relay.volumes.length,2,'existing journal plus readonly media');
const journal=relay.volumes.find(x=>x.target==='/relay');
const files=relay.volumes.find(x=>x.target==='/var/lib/velvet-telegram-files');
assert.ok(journal&&files);
assert.equal(journal.read_only??false,false);
assert.equal(journal.source,old.volumes[0].source);
assert.equal(files.type,'bind');
assert.equal(files.source,media);
assert.equal(files.read_only,true);
assert.equal(files.bind?.create_host_path??false,false);
assert.equal(local.networks.telegram_api_shared.external,true);
assert.equal(local.networks.telegram_api_shared.name,network);
assert.deepEqual(Object.keys(relay.networks).sort(),[
  'relay_front','telegram_api_shared'
], 'local-only relay must have no direct internet egress');
assert.deepEqual(Object.keys(local.services.archive.networks).sort(),
  ['ingress','relay_front']);
assert.equal(local.services.archive.environment.STORAGE_BOT_TOKEN,undefined);
assert.equal(local.services['telegram-bot-api'],undefined);
console.log('ONE_BOT_LOCAL_RELAY_COMPOSE_REVIEW_PASS (synthetic only)');
NODE

# Explicit required fields must fail closed even when the ordinary Cloud base
# Compose remains valid. No network lookup and no actual container start.
if env -u PU_SHARED_API_NETWORK docker compose -f "$base" -f "$overlay" --profile candidate config --quiet >/dev/null 2>&1; then
  echo 'SHARED_NETWORK_REQUIRED_GUARD_FAILED' >&2; exit 1
fi
if env -u PU_SHARED_TELEGRAM_FILES_DIR docker compose -f "$base" -f "$overlay" --profile candidate config --quiet >/dev/null 2>&1; then
  echo 'READONLY_MEDIA_SOURCE_REQUIRED_GUARD_FAILED' >&2; exit 1
fi
echo 'MISSING_SHARED_NETWORK_AND_MEDIA_FAIL_CLOSED_PASS'
echo 'NO_BOT_TOKEN_REQUEST_NO_CLOUD_LOGOUT_NO_CONTAINER_START'

# Verify runtime structural safety entirely with fake Docker inspection payloads.
# No Docker command executes from this suite and no real bot token is read.
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s test -p 'test_onebot_runtime_readiness.py' -q

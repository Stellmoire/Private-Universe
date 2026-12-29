#!/usr/bin/env bash
set -euo pipefail
umask 077
fixture=$(mktemp -d)
trap 'rm -rf -- "$fixture"' EXIT
mkdir "$fixture/archive" "$fixture/relay"
# Invalid, synthetic credentials only: this check never starts a service.
printf '%s\n' 'TELEGRAM_BOT_ID=12345678' 'AUTHOR_ID=111111' 'APP_ORIGIN=https://example.invalid' > "$fixture/archive.env"
printf '%s\n' 'TELEGRAM_BOT_ID=12345678' 'STORAGE_BOT_TOKEN=not-a-valid-token' > "$fixture/relay.env"
export PU_REVIEWED_IMAGE=velour-fixture:local
export PU_ARCHIVE_ENV="$fixture/archive.env" PU_RELAY_ENV="$fixture/relay.env"
export PU_ARCHIVE_DATA="$fixture/archive" PU_RELAY_DATA="$fixture/relay"
export PU_CANDIDATE_PORT=18780
export PU_INGRESS_SUBNET=10.241.10.0/28 PU_RELAY_FRONT_SUBNET=10.241.11.0/28 PU_RELAY_EGRESS_SUBNET=10.241.12.0/28
docker compose -f deploy/storage-relay.candidate.compose.yaml --profile candidate config --format json > "$fixture/model.json"
node --input-type=module - "$fixture/model.json" <<'NODE'
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const m=JSON.parse(readFileSync(process.argv[2],'utf8'));
const {archive:a,relay:r}=m.services;
assert.deepEqual(Object.keys(m.services).sort(),['archive','relay']);
assert.equal(a.user,'1000:1000');
assert.equal(r.user,'10001:10001');
for(const s of [a,r]){
  assert.equal(s.read_only,true);
  assert.equal(s.privileged??false,false);
  assert.deepEqual(s.cap_drop,['ALL']);
  assert.ok(s.security_opt.includes('no-new-privileges:true'));
  assert.equal(s.pull_policy,'never');
  assert.equal(s.restart,'unless-stopped');
  assert.deepEqual(s.profiles,['candidate']);
  assert.equal(s.volumes.length,1);
  assert.equal(s.volumes[0].bind?.create_host_path??false,false);
  assert.equal(s.volumes[0].type,'bind');
}
assert.equal(a.volumes[0].target,'/var/lib/private-universe');
assert.equal(r.volumes[0].target,'/relay');
assert.notEqual(a.volumes[0].source,r.volumes[0].source);
assert.deepEqual(Object.keys(a.networks).sort(),['ingress','relay_front']);
assert.deepEqual(Object.keys(r.networks).sort(),['relay_egress','relay_front']);
assert.equal(m.networks.relay_front.internal,true);
assert.ok(r.networks.relay_front.aliases.includes('velour-storage-relay'));
assert.equal(a.ports.length,1);
assert.equal(a.ports[0].host_ip,'127.0.0.1');
assert.equal(r.ports?.length??0,0);
assert.equal(r.logging.driver,'none');
assert.equal(a.depends_on.relay.condition,'service_healthy');
assert.equal(r.healthcheck.test[0],'CMD');
assert.ok(r.healthcheck.test.join(' ').includes('8082'));
assert.equal(a.environment.MEDIA_STORAGE_MODE,'telegram-forum-mirror');
assert.equal(r.environment.STORAGE_RELAY_TRANSPORT,'cloud');
assert.equal(a.environment.STORAGE_BOT_TOKEN,undefined);
assert.equal(r.environment.AUTHOR_ID,undefined);
assert.equal(r.environment.STORAGE_BOT_TOKEN,'not-a-valid-token');
console.log('Compose candidate configuration PASS (synthetic only; no containers started)');
NODE

# Review-only same-existing-bot overlay must stay in CI as a separate,
# entirely synthetic composition check. It never starts Telegram or Docker.
bash scripts/check-onebot-local-relay-compose.sh

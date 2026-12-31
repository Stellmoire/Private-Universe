import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';

for (const [label, pattern] of [['compatible release transaction synthetic fixtures', 'test_compatible_release.py'], ['forward recovery transaction synthetic fixtures', 'test_forward_recovery.py'], ['protected release approval synthetic fixtures', 'test_release_approval.py'], ['quiesced schema probe synthetic fixtures', 'test_release_schema_probe.py'], ['versioned release operator synthetic fixtures', 'test_release_operator.py'], ['migration mutation intent synthetic fixtures', 'test_migration_intent.py'], ['integrated server release synthetic fixtures', 'test_server_release.py'], ['server image and rehearsal evidence fixtures', 'test_server_host.py'], ['independent native rehearsal evidence fixtures', 'test_server_rehearsal.py'], ['rootless rehearsal boundary fixtures', 'test_rootless_rehearsal.py'], ['current-main release candidate fixtures', 'test_release_candidate.py'], ['protected CI producer fixtures', 'test_release_ci_host.py'], ['Docker build image identity fixtures', 'test_image_build_identity.py']]) {
 test(label, () => {
  const result = spawnSync('python3', ['-m', 'unittest', 'discover', '-s', 'test',
    '-p', pattern, '-v'], {
    cwd: new URL('../', import.meta.url),
    env: {PATH: process.env.PATH ?? '/usr/bin:/bin', LANG: 'C.UTF-8',
      PYTHONDONTWRITEBYTECODE: '1', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null'},
    encoding: 'utf8', timeout: 60000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, (result.stderr ?? '') + (result.stdout ?? ''));
});
}

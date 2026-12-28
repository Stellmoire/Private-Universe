import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';

test('CI provenance shadow: exact tree, trusted metadata and fail-closed fixtures', () => {
  const result = spawnSync('python3', ['-B', '-m', 'unittest', 'discover', '-s', 'test',
    '-p', 'test_ci_provenance.py', '-v'], {
    cwd: new URL('../', import.meta.url),
    env: {PATH: process.env.PATH ?? '/usr/bin:/bin', LANG: 'C.UTF-8',
      PYTHONDONTWRITEBYTECODE: '1', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null'},
    encoding: 'utf8', timeout: 60000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, (result.stderr ?? '') + (result.stdout ?? ''));
});

import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';

test('Telegram archive and retrieval synthetic fixtures', () => {
  const result = spawnSync('python3', ['-m', 'unittest', 'discover', '-s', 'test',
    '-p', 'test_telegram_archive.py', '-v'], {
    cwd: new URL('../', import.meta.url),
    env: {PATH: process.env.PATH ?? '/usr/bin:/bin', LANG: 'C.UTF-8',
      PYTHONDONTWRITEBYTECODE: '1', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null'},
    encoding: 'utf8', timeout: 60000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, (result.stderr ?? '') + (result.stdout ?? ''));
});

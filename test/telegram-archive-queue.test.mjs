import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';

test('Telegram archive scheduling policy synthetic fixtures', () => {
  const result = spawnSync('python3', ['-m', 'unittest', 'discover', '-s', 'test',
    '-p', 'test_telegram_archive_queue.py', '-v'], {
    cwd: new URL('../', import.meta.url),
    env: {PATH: process.env.PATH ?? '/usr/bin:/bin', LANG: 'C.UTF-8',
      PYTHONDONTWRITEBYTECODE: '1'},
    encoding: 'utf8', timeout: 60000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, (result.stderr ?? '') + (result.stdout ?? ''));
});

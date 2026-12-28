import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test } from 'node:test';

const run = promisify(execFile);
const script = fileURLToPath(new URL('./beta-recovery-rehearsal.mjs', import.meta.url));

function manifest(base) {
  return run(process.execPath, [script, 'manifest', base], {
    env: {},
    timeout: 5000,
  });
}

test('rejects a non-loopback HTTP target before reading login credentials', async () => {
  await assert.rejects(manifest('http://remote.invalid'), /requires HTTPS or loopback HTTP/);
});

test('permits loopback HTTP but refuses an HTTP redirect', async (t) => {
  const paths = [];
  const server = createServer((req, res) => {
    paths.push(req.url);
    res.writeHead(req.url.endsWith('/login') ? 302 : 200, { Location: '/redirected' }).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/`;
  await assert.rejects(run(process.execPath, [script, 'manifest', base], {
    env: {
      REHEARSAL_OWNER_EMAIL: 'synthetic@example.invalid',
      REHEARSAL_OWNER_PASSWORD: randomBytes(16).toString('hex'),
    },
    timeout: 5000,
  }), /redirect/i);
  assert.deepEqual(paths, ['/api/v1/auth/login']);
});

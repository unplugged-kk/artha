// Synthetic PostgreSQL recovery only. Both servers are created by this invocation.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_ROLE_FIXTURE, appRoleSeedSql, schemaFiles } from './lib/quality-pg-run.mjs';
import { createDockerCliDriver, provisionDisposablePostgres } from './lib/quality-pg.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'artha-private-recovery-'));
const keyPath = join(dir, 'synthetic-passphrase');
const ciphertextPath = join(dir, 'ledger.pgdump.gpg');
const startedAt = new Date().toISOString();
const children = [];

function checked(command, args, opts = {}) {
  const result = spawnSync(command, args, { maxBuffer: 16 * 1024 * 1024, timeout: 120_000, ...opts });
  assert.equal(result.status, 0, `${command} failed (${result.error?.code ?? result.signal ?? result.status})`);
  return result.stdout;
}

async function fresh() {
  const handle = await provisionDisposablePostgres({ driver: createDockerCliDriver() });
  assert.ok(handle.ok, handle.code);
  children.push(handle);
  const created = handle.createDatabase();
  assert.ok(created.ok, created.code);
  return { handle, name: created.database };
}

function postgres({ handle, name }, binary, args, input) {
  assert.ok(handle.verifyServer().ok);
  return checked('docker', ['exec', '-i', handle.containerId, binary, '-U', handle.user, '-d', name, ...args], { input });
}

function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

let result;
try {
  const source = await fresh();
  const applied = source.handle.applySchema(source.name, schemaFiles(root));
  assert.ok(applied.ok, applied.code);
  postgres(source, 'psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-f', '-'], appRoleSeedSql());
  const dump = postgres(source, 'pg_dump', ['-Fc', '--no-owner', '--no-acl']);
  assert.ok(dump.length > 0);

  writeFileSync(keyPath, randomBytes(32).toString('base64url'), { mode: 0o600, flag: 'wx' });
  const gpg = ['--no-options', '--homedir', dir, '--batch', '--pinentry-mode', 'loopback', '--passphrase-file', keyPath];
  checked('gpg', [...gpg, '--symmetric', '--cipher-algo', 'AES256', '--output', ciphertextPath], { input: dump });
  const artifactDigest = digest(readFileSync(ciphertextPath));
  const decrypted = checked('gpg', [...gpg, '--decrypt', ciphertextPath]);
  assert.equal(digest(decrypted), digest(dump));
  assert.ok(artifactDigest !== digest(dump));

  const target = await fresh();
  assert.notEqual(source.handle.containerId, target.handle.containerId);
  postgres(target, 'pg_restore', ['--exit-on-error', '--single-transaction', '--no-owner', '--no-acl'], decrypted);
  const table = (db) => postgres(db, 'psql', ['-X', '-At', '-c', 'SELECT count(*), sum(amount) FROM transactions']).toString().trim();
  assert.equal(table(target), '2|-220.0000');
  assert.equal(table(target), table(source));
  const role = target.handle.createAppRole(target.name);
  assert.ok(role.ok, role.code);
  const verifierEnv = {
    PATH: process.env.PATH,
    NODE_ENV: 'test',
    DATABASE_HOST: target.handle.host,
    DATABASE_PORT: String(target.handle.port),
    DATABASE_NAME: target.name,
    DATABASE_APP_USER: role.role,
    DATABASE_APP_PASSWORD: role.password,
    ARTHA_APP_ROLE_FIXTURE: JSON.stringify(APP_ROLE_FIXTURE),
  };
  const rlsOutput = checked(process.execPath, ['scripts/verify-app-role-rls.mjs'], { cwd: root, env: verifierEnv }).toString();
  const rls = JSON.parse(rlsOutput.trim().split('\n').at(-1));
  assert.ok(rls.ok);
  result = {
    outcome: 'PASS',
    // PARTIAL by construction: this proves the PostgreSQL dump/restore path and
    // RLS on the restored copy. It does NOT prove the application's encrypted
    // export/restore, attachment recovery, or an off-host copy, so the release
    // gate reports the backup check PARTIAL (REQUIRED_CHECK_COVERAGE_GAPS).
    scope: 'synthetic-postgres-only',
    partial: true,
    notCovered: [
      'application encrypted export/restore',
      'attachment recovery',
      'off-host backup copy and retention',
      'restore under the production image/deployment configuration',
    ],
    startedAt,
    finishedAt: new Date().toISOString(),
    sourceRunId: source.handle.runId, targetRunId: target.handle.runId,
    migrationsApplied: applied.applied, encryptedBytes: readFileSync(ciphertextPath).length,
    ciphertextSha256: artifactDigest, restoredMovement: table(target), rls,
  };
} finally {
  const cleanup = await Promise.all(children.map((handle) => handle.dispose()));
  assert.ok(cleanup.every((item) => item.ok), 'dispose only the runner-owned disposable servers');
}
// The encrypted fixture and its throwaway key remain local in a mode-0700 directory.
process.stdout.write(`${JSON.stringify({ ...result, evidenceDirectory: dir }, null, 2)}\n`);

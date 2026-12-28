// Opt-in: creates TWO real throwaway PostgreSQL containers via Docker.
//   QUALITY_PG_INTEGRATION=1 node --test scripts/lib/quality-pg.integration.test.mjs
// It never touches an existing container, volume, or database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { createDockerCliDriver, provisionDisposablePostgres } from './quality-pg.mjs';
import { compareMigrationFilenames } from './migration-filename.mjs';

const enabled = process.env.QUALITY_PG_INTEGRATION === '1';
const opts = { skip: enabled ? false : 'set QUALITY_PG_INTEGRATION=1 (creates disposable containers)' };
const root = join(import.meta.dirname, '..', '..');

const containers = () =>
  spawnSync('docker', ['ps', '-a', '--format', '{{.ID}} {{.Names}}'], { encoding: 'utf8' })
    .stdout.split('\n').filter((l) => l && !l.includes('artha-quality-pg-')).sort();

test('real instances: provision, schema, role, RLS counts, guarded drop, cleanup', opts, async () => {
  const driver = createDockerCliDriver();
  const before = containers();
  const a = await provisionDisposablePostgres({ driver, readinessTimeoutMs: 120_000 });
  const b = await provisionDisposablePostgres({ driver, readinessTimeoutMs: 120_000 });
  try {
    assert.equal(a.ok, true, JSON.stringify(a));
    assert.equal(b.ok, true, JSON.stringify(b));
    assert.notEqual(a.port, b.port);
    assert.equal(a.verifyServer().ok, true);

    const dbA = a.createDatabase();
    const dbB = b.createDatabase();
    assert.equal(dbA.ok, true, JSON.stringify(dbA));
    assert.equal(dbB.ok, true, JSON.stringify(dbB));

    const files = [{ name: 'schema.sql', content: readFileSync(join(root, 'database/schema.sql'), 'utf8') }];
    const migrationDir = join(root, 'database/migrations');
    for (const f of readdirSync(migrationDir).filter((n) => n.endsWith('.sql')).sort(compareMigrationFilenames)) {
      files.push({ name: f, content: readFileSync(join(migrationDir, f), 'utf8') });
    }
    const applied = a.applySchema(dbA.database, files);
    assert.equal(applied.ok, true, JSON.stringify(applied));

    const role = a.createAppRole(dbA.database);
    assert.equal(role.ok, true, JSON.stringify(role));
    const rls = a.rlsSummary(dbA.database);
    assert.equal(rls.ok, true);
    assert.ok(rls.tablesWithRls > 0 && rls.policies > 0, JSON.stringify(rls));

    // Seed synthetic fixture rows as the owner, then verify RLS enforcement as the non-privileged app role.
    const userA = 'aaaaaaaa-1111-4111-8111-111111111111';
    const userB = 'bbbbbbbb-2222-4222-8222-222222222222';
    const seedSql = [
      "INSERT INTO currencies (code, name, symbol, decimal_places, is_active) VALUES ('USD', 'US Dollar', '$', 2, true) ON CONFLICT (code) DO NOTHING;",
      `INSERT INTO users (id, email, first_name, last_name, auth_provider, role, is_active, email_verified) VALUES ('${userA}', 'rls-a@example.invalid', 'Synth', 'A', 'local', 'user', true, true), ('${userB}', 'rls-b@example.invalid', 'Synth', 'B', 'local', 'user', true, true);`,
      `INSERT INTO accounts (id, user_id, account_type, name, currency_code, opening_balance, current_balance) VALUES ('11111111-1111-4111-8111-111111111111', '${userA}', 'CHEQUING', 'Synth A Chequing', 'USD', 100, 100), ('22222222-2222-4222-8222-222222222222', '${userB}', 'CHEQUING', 'Synth B Chequing', 'USD', 200, 200);`,
    ].join('\n');
    const seeded = spawnSync(
      'docker',
      ['exec', '-i', a.containerId, 'psql', '-U', a.user, '-d', dbA.database, '-v', 'ON_ERROR_STOP=1', '-X', '-At', '-f', '-'],
      { input: seedSql, encoding: 'utf8' },
    );
    assert.equal(seeded.status, 0, seeded.stderr);

    const execAsAppRole = (statement) =>
      spawnSync(
        'docker',
        ['exec', '-i', '-e', `PGPASSWORD=${role.password}`, a.containerId, 'psql', '-U', role.role, '-d', dbA.database, '-v', 'ON_ERROR_STOP=1', '-X', '-At', '-c', statement],
        { encoding: 'utf8' },
      );

    // Fail-closed: without app.current_user_id set, app role sees 0 accounts.
    const noContext = execAsAppRole('SELECT count(*) FROM accounts;');
    assert.equal(noContext.status, 0, noContext.stderr);
    assert.equal(noContext.stdout.trim(), '0');

    // Scoped context: app role sees only User A's account.
    const scoped = execAsAppRole(`BEGIN; SELECT set_config('app.current_user_id', '${userA}', true), set_config('app.real_user_id', '${userA}', true); SELECT name FROM accounts; COMMIT;`);
    assert.equal(scoped.status, 0, scoped.stderr);
    assert.match(scoped.stdout, /Synth A Chequing/);
    assert.doesNotMatch(scoped.stdout, /Synth B Chequing/);

    // WITH CHECK: app role acting as User A cannot insert an account owned by User B.
    const crossInsert = execAsAppRole(`BEGIN; SELECT set_config('app.current_user_id', '${userA}', true), set_config('app.real_user_id', '${userA}', true); INSERT INTO accounts (user_id, account_type, name, currency_code) VALUES ('${userB}', 'CHEQUING', 'Forged', 'USD'); COMMIT;`);
    assert.notEqual(crossInsert.status, 0);
    assert.match(crossInsert.stderr, /row-level security policy/);

    // Refusals against real servers.
    assert.equal(a.dropDatabase(dbB.database).code, 'NOT_CREATED_BY_THIS_RUN');
    for (const name of ['artha_quality', 'postgres', 'artha', 'artha_test', 'artha_recovery', 'artha_recovery_test']) {
      assert.equal(a.dropDatabase(name).ok, false, name);
    }
    assert.equal(a.applySchema(dbB.database, files.slice(0, 1)).code, 'NOT_CREATED_BY_THIS_RUN');
    assert.equal(b.verifyServer().ok, true, 'instance B untouched by A refusals');

    assert.equal(a.dropDatabase(dbA.database).ok, true);
  } finally {
    const ra = a.ok ? await a.dispose() : null;
    const rb = b.ok ? await b.dispose() : null;
    if (ra) assert.equal(ra.ok, true);
    if (rb) assert.equal(rb.ok, true);
  }
  assert.deepEqual(containers(), before, 'no pre-existing container was added, removed or changed');
});

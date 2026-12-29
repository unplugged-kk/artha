// Safety tests for quality-pg.mjs using a fake Docker driver. No Docker is started.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  databaseNameProblem,
  parseLoopbackPort,
  provisionDisposablePostgres,
  runIdProblem,
} from './quality-pg.mjs';

const CID = 'c'.repeat(64);

/** Minimal in-memory Docker + psql. `opts` bends it to model hostile states. */
function fakeDriver(opts = {}) {
  const calls = [];
  const state = {
    databases: new Map([['artha_quality', null]]),
    guc: null,
    runId: null,
    roles: new Map(),
  };
  return {
    calls,
    state,
    run(argv, extra) {
      calls.push({ argv, input: extra?.input });
      const [cmd] = argv;
      if (cmd === 'create') {
        const label = argv[argv.indexOf('--label') + 1];
        state.runId = label.split('=')[1];
        state.guc = argv[argv.length - 1].split('=')[1];
        return { status: 0, stdout: opts.createId ?? CID, stderr: '' };
      }
      if (cmd === 'start') return { status: opts.startFails ? 1 : 0, stdout: '', stderr: 'boom' };
      if (cmd === 'inspect') {
        const name = `/artha-quality-pg-${state.runId}`;
        const d = state.drift ?? {};
        const label = d.label ?? state.runId;
        return { status: 0, stdout: `${d.id ?? CID}|${d.name ?? name}|${label}`, stderr: '' };
      }
      if (cmd === 'port') return { status: 0, stdout: opts.port ?? '127.0.0.1:49152', stderr: '' };
      if (cmd === 'rm') return { status: 0, stdout: '', stderr: '' };
      if (cmd === 'exec') {
        if (argv.includes('pg_isready')) return { status: opts.neverReady ? 1 : 0, stdout: '', stderr: '' };
        const statement = argv[argv.indexOf('-c') + 1] ?? '';
        if (argv.includes('-f')) return { status: opts.applyFails ? 1 : 0, stdout: '', stderr: 'bad sql' };
        if (statement.startsWith('SHOW')) {
          return { status: 0, stdout: state.gucOverride ?? state.guc, stderr: '' };
        }
        let m = /^CREATE DATABASE "(.+)"$/.exec(statement);
        if (m) {
          state.databases.set(m[1], null);
          return { status: 0, stdout: '', stderr: '' };
        }
        m = /^COMMENT ON DATABASE "(.+)" IS '(.+)'$/.exec(statement);
        if (m) {
          if (opts.markerFails) return { status: 1, stdout: '', stderr: 'no' };
          state.databases.set(m[1], 'markerOverride' in opts ? opts.markerOverride : m[2]);
          return { status: 0, stdout: '', stderr: '' };
        }
        m = /datname = '(.+)'$/.exec(statement);
        if (statement.startsWith('SELECT shobj_description') && m) {
          return { status: 0, stdout: state.databases.get(m[1]) ?? '', stderr: '' };
        }
        m = /^DROP DATABASE "(.+)" WITH \(FORCE\)$/.exec(statement);
        if (m) {
          state.databases.delete(m[1]);
          return { status: 0, stdout: '', stderr: '' };
        }
        if (statement.startsWith('CREATE ROLE')) {
          state.roles.set('r', true);
          return { status: 0, stdout: '', stderr: '' };
        }
        if (statement.startsWith('SELECT rolsuper')) {
          return { status: 0, stdout: opts.roleAttrs ?? 'f|f', stderr: '' };
        }
        return { status: 0, stdout: '', stderr: '' };
      }
      return { status: 1, stdout: '', stderr: 'unexpected' };
    },
  };
}

const sleep = async () => {};
const provision = (driver, extra = {}) =>
  provisionDisposablePostgres({ driver, sleep, readinessTimeoutMs: 3000, pollIntervalMs: 1000, ...extra });

test('database name guard refuses production-like, shared, recovery and unknown names', () => {
  for (const bad of [
    'artha', 'artha_test', 'postgres', 'template1', 'artha_production', 'artha_prod',
    'artha_recovery', 'artha_recovery_test', 'artha-final-synthetic', 'artha_recovery_target', 'artha_staging', 'artha_test_backup',
    'artha_test_ZZZZZZZZZZZZZZZZ', 'artha_test_0123', 'artha_test_0123456789abcdef; DROP', '', null, 42,
  ]) {
    assert.notEqual(databaseNameProblem(bad), null, `${bad} must be refused`);
  }
  assert.equal(databaseNameProblem('artha_test_0123456789abcdef'), null);
});

test('run id and loopback port parsing fail closed', () => {
  assert.notEqual(runIdProblem('../x'), null);
  assert.notEqual(runIdProblem(7), null);
  assert.equal(parseLoopbackPort('127.0.0.1:5432'), 5432);
  for (const bad of ['0.0.0.0:5432', ':::5432', '127.0.0.1:99999', '', '127.0.0.1:1\n127.0.0.1:2']) {
    assert.equal(parseLoopbackPort(bad), null, bad);
  }
});

test('provision publishes only loopback, uses tmpfs and a server marker, no host DB input', async () => {
  process.env.DATABASE_HOST = 'prod.example';
  process.env.PGHOST = 'prod.example';
  const driver = fakeDriver();
  const handle = await provision(driver);
  delete process.env.DATABASE_HOST;
  delete process.env.PGHOST;
  assert.equal(handle.ok, true);
  const create = driver.calls.find((c) => c.argv[0] === 'create').argv;
  assert.ok(create.includes('127.0.0.1::5432'));
  assert.ok(create.some((a) => a.startsWith('/var/lib/postgresql/data:rw')));
  assert.ok(create.includes('--tmpfs'));
  assert.ok(!create.join(' ').includes('prod.example'));
  assert.ok(!create.includes('-v') && !create.includes('--volume'));
  assert.equal(handle.host, '127.0.0.1');
  assert.ok(create.includes(`artha.quality_run=${handle.runId}`));
});

test('readiness timeout, start failure, bad id and non-loopback port all fail closed and clean up only the owned id', async () => {
  for (const [opts, code] of [
    [{ neverReady: true }, 'READINESS_TIMEOUT'],
    [{ startFails: true }, 'START_FAILED'],
    [{ createId: 'not-a-container-id' }, 'CREATE_INVALID_ID'],
    [{ port: '0.0.0.0:5432' }, 'PORT_UNSAFE'],
  ]) {
    const driver = fakeDriver(opts);
    const result = await provision(driver);
    assert.equal(result.ok, false);
    assert.equal(result.code, code);
    const removals = driver.calls.filter((c) => c.argv[0] === 'rm');
    for (const r of removals) assert.deepEqual(r.argv, ['rm', '--force', CID]);
    if (code !== 'CREATE_INVALID_ID') assert.equal(removals.length, 1);
  }
});

test('cleanup refuses when ownership drifts after provisioning', async () => {
  for (const drift of [{ label: 'someone-else' }, { id: 'd'.repeat(64) }, { name: '/other' }]) {
    const driver = fakeDriver();
    const handle = await provision(driver);
    driver.state.drift = drift;
    const disposed = await handle.dispose();
    assert.equal(disposed.ok, false);
    assert.equal(disposed.code, 'OWNERSHIP_MISMATCH');
    assert.equal(driver.calls.some((c) => c.argv[0] === 'rm'), false);
  }
});

test('createDatabase makes a conforming, marked database; drop removes only it', async () => {
  const driver = fakeDriver();
  const handle = await provision(driver);
  const made = handle.createDatabase();
  assert.equal(made.ok, true);
  assert.equal(databaseNameProblem(made.database), null);
  assert.equal(driver.state.databases.get(made.database), `artha-quality-run:${handle.runId}`);
  const second = handle.createDatabase();
  assert.notEqual(second.database, made.database);
  assert.equal(handle.dropDatabase(made.database).ok, true);
  assert.equal(driver.state.databases.has(made.database), false);
  assert.equal(driver.state.databases.has(second.database), true);
  assert.equal(driver.state.databases.has('artha_quality'), true);
});

test('drop refuses names this run did not create, even when they look valid', async () => {
  const driver = fakeDriver();
  driver.state.databases.set('artha_test_0123456789abcdef', `artha-quality-run:${'x'}`);
  const handle = await provision(driver);
  const refused = handle.dropDatabase('artha_test_0123456789abcdef');
  assert.equal(refused.code, 'NOT_CREATED_BY_THIS_RUN');
  assert.equal(driver.state.databases.has('artha_test_0123456789abcdef'), true);
  for (const name of ['artha', 'artha_test', 'postgres', 'artha_recovery', 'artha_recovery_test', 'artha-final-synthetic', 'unknown_db', 'artha_quality']) {
    const result = handle.dropDatabase(name);
    assert.equal(result.ok, false, name);
    assert.equal(driver.state.databases.has(name), name === 'artha_quality' || false, name);
  }
  assert.equal(driver.calls.some((c) => c.argv.some((a) => /^DROP DATABASE/.test(a))), false);
});

test('drop refuses when the run marker is missing or different', async () => {
  for (const markerOverride of ['', 'artha-quality-run:other-run', null]) {
    const driver = fakeDriver({ markerOverride });
    const handle = await provision(driver);
    const made = handle.createDatabase();
    assert.equal(made.ok, true);
    const result = handle.dropDatabase(made.database);
    assert.equal(result.code, 'MARKER_MISSING');
    assert.equal(driver.state.databases.has(made.database), true);
  }
});

test('a server reporting another run marker is refused before any create, drop or schema step', async () => {
  const driver = fakeDriver();
  const handle = await provision(driver);
  const made = handle.createDatabase();
  assert.equal(made.ok, true);
  const before = driver.calls.length;
  driver.state.gucOverride = 'a-different-server';
  assert.equal(handle.verifyServer().code, 'SERVER_IDENTITY_MISMATCH');
  assert.equal(handle.createDatabase().code, 'SERVER_IDENTITY_MISMATCH');
  assert.equal(handle.dropDatabase(made.database).code, 'SERVER_IDENTITY_MISMATCH');
  assert.equal(handle.applySchema(made.database, [{ name: 'x', content: 'select 1' }]).code, 'SERVER_IDENTITY_MISMATCH');
  assert.equal(handle.createAppRole(made.database).code, 'SERVER_IDENTITY_MISMATCH');
  assert.equal(handle.rlsSummary(made.database).code, 'SERVER_IDENTITY_MISMATCH');
  const after = driver.calls.slice(before);
  assert.equal(after.some((c) => c.argv.some((a) => /^CREATE DATABASE|^DROP DATABASE|^CREATE ROLE/.test(a)) || c.argv.includes('-f')), false);
  assert.equal(driver.state.databases.has(made.database), true);
});

test('marker failure rolls the new database back with the guarded drop', async () => {
  const driver = fakeDriver({ markerFails: true });
  const handle = await provision(driver);
  const result = handle.createDatabase();
  assert.equal(result.ok, false);
  assert.equal(result.code, 'MARKER_FAILED');
  assert.equal(result.cleanup.code, 'MARKER_MISSING');
});

test('applySchema and app role only touch databases this run created', async () => {
  const driver = fakeDriver();
  const handle = await provision(driver);
  const files = [{ name: 'schema.sql', content: 'select 1;' }];
  assert.equal(handle.applySchema('artha_quality', files).code, 'NOT_CREATED_BY_THIS_RUN');
  assert.equal(handle.createAppRole('artha_test').code, 'NOT_CREATED_BY_THIS_RUN');
  const made = handle.createDatabase();
  assert.equal(handle.applySchema(made.database, files).ok, true);
  assert.equal(handle.createAppRole(made.database).ok, true);
  const failing = fakeDriver({ applyFails: true });
  const h = await provision(failing, { runId: 'run-cccccccc-3' });
  const db = h.createDatabase();
  assert.equal(h.applySchema(db.database, files).code, 'SCHEMA_APPLY_FAILED');
});

test('application role that is superuser or bypasses RLS is never handed out', async () => {
  for (const roleAttrs of ['t|f', 'f|t', 't|t', '']) {
    const driver = fakeDriver({ roleAttrs });
    const handle = await provision(driver);
    const made = handle.createDatabase();
    assert.equal(handle.createAppRole(made.database).code, 'ROLE_PRIVILEGED');
  }
});

test('concurrent provisioning yields unique run ids, names and databases', async () => {
  const handles = await Promise.all(Array.from({ length: 12 }, () => provision(fakeDriver())));
  assert.equal(new Set(handles.map((h) => h.runId)).size, 12);
  assert.equal(new Set(handles.map((h) => h.name)).size, 12);
  assert.equal(new Set(handles.map((h) => h.createDatabase().database)).size, 12);
});

test('dispose removes exactly the created container id, once', async () => {
  const driver = fakeDriver();
  const handle = await provision(driver);
  assert.equal((await handle.dispose()).ok, true);
  assert.equal((await handle.dispose()).alreadyDisposed, true);
  const removals = driver.calls.filter((c) => c.argv[0] === 'rm');
  assert.equal(removals.length, 1);
  assert.deepEqual(removals[0].argv, ['rm', '--force', CID]);
});

test('no code path prunes volumes or removes by name', async () => {
  const driver = fakeDriver({ neverReady: true });
  await provision(driver);
  for (const c of driver.calls) {
    assert.ok(!c.argv.includes('prune'));
    assert.ok(!(c.argv[0] === 'rm' && c.argv.some((a) => a.startsWith('artha-'))));
    assert.ok(!(c.argv[0] === 'volume'));
  }
});

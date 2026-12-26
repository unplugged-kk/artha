// Disposable PostgreSQL provisioning for the quality runner.
//
// Two layers of ownership, both proven before any destructive step:
//  - the CONTAINER is created here and carries a run label plus a server-side
//    marker (`artha.quality_run` GUC), so the server identifies itself;
//  - each test DATABASE is `artha_test_<16 hex>`, created by this run, recorded
//    in memory, and stamped with a run marker comment. Dropping requires the
//    name pattern, membership in this run's set, a verified server, and the
//    marker still matching. Anything uncertain refuses.
//
// This module creates ONE throwaway PostgreSQL container and can remove ONLY
// that container. It is deliberately not wired into suite execution yet.
//
// The safety properties, in the order they are enforced:
//
//  1. Identity is generated here, never taken from the caller's environment.
//     A run id is `crypto.randomUUID()` plus fresh random bytes; container
//     names and labels are derived from it.
//  2. No host database input is read. `DATABASE_*`, `PG*`, or a caller-supplied
//     host/port/name cannot influence the container or the returned connection.
//  3. Storage is a tmpfs, the data directory is never a named volume, and the
//     container is published only on `127.0.0.1:<ephemeral>`.
//  4. The created container id is captured from `docker create -q`, validated,
//     and is the only id cleanup may act on. Before removal, `docker inspect`
//     must report the same id, our expected name, and our ownership label;
//     otherwise cleanup refuses and reports the id for a human to handle.
//  5. Readiness is bounded. Any failure after creation runs the same guarded
//     cleanup and returns a fail-closed result.
//  6. Nothing here ever prunes volumes, removes containers by name, or touches
//     another project's services.
//
// Safety is exercised by quality-pg.test.mjs (fake driver, negative cases) and
// quality-pg.integration.test.mjs (a real, separately created instance).

import { randomBytes, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

export const DEFAULT_IMAGE = 'postgres:16-alpine';
export const DEFAULT_USER = 'artha_quality';
export const DEFAULT_DATABASE = 'artha_quality';

const CONTAINER_ID = /^[0-9a-f]{64}$/;
const RUN_ID = /^[a-z0-9][a-z0-9-]{7,79}$/;
const IMAGE = /^[a-z0-9][a-z0-9._/-]*(?::[A-Za-z0-9._-]+)?$/;
const IDENTIFIER = /^[a-z][a-z0-9_]{0,62}$/;

export const TEST_DB_PATTERN = /^artha_test_[0-9a-f]{16}$/;
const MARKER_PREFIX = 'artha-quality-run:';
const GUC = 'artha.quality_run';
const PRODUCTION_LIKE = /prod|live|real|staging|recovery|synthetic|backup|dev/i;
const LEGACY_SHARED = new Set(['artha', 'artha_test', 'postgres', 'template0', 'template1']);

/** Why a database name may not be created or dropped here, or null. */
export function databaseNameProblem(name) {
  if (typeof name !== 'string' || name === '') return 'database name must be a non-empty string';
  if (LEGACY_SHARED.has(name)) return `${name} is a shared or system database`;
  if (PRODUCTION_LIKE.test(name)) return `${name} looks like a non-disposable database`;
  if (!TEST_DB_PATTERN.test(name)) return `${name} does not match the disposable naming convention`;
  return null;
}

const OWNER_LABEL = 'artha.quality.run';
const KIND_LABEL = 'artha.quality.kind';
const KIND = 'disposable-postgres';

/** A fresh, unpredictable run identity. Never derived from the environment. */
export function newRunId() {
  return `${randomUUID()}-${randomBytes(4).toString('hex')}`;
}

/** Why a run id is unusable, or null when it is safe to embed in a name. */
export function runIdProblem(value) {
  if (typeof value !== 'string') return 'run id must be a string';
  if (!RUN_ID.test(value)) return 'run id contains unsafe characters or is too short';
  return null;
}

/** Real driver: every Docker interaction goes through `docker <argv>`. */
export function createDockerCliDriver({ spawn = spawnSync, dockerBin = 'docker' } = {}) {
  return {
    run(argv, opts = {}) {
      const result = spawn(dockerBin, argv, {
        encoding: 'utf8',
        timeout: 120_000,
        ...(opts.input === undefined ? {} : { input: opts.input }),
      });
      return {
        status: result.status,
        stdout: (result.stdout ?? '').trim(),
        stderr: (result.stderr ?? '').trim(),
        error: result.error,
      };
    },
  };
}

function failure(code, reason, extra = {}) {
  return Object.freeze({ ok: false, code, reason, ...extra });
}

function checkIdentifier(label, value) {
  return typeof value === 'string' && IDENTIFIER.test(value)
    ? null
    : `${label} must match ${IDENTIFIER}`;
}

/** `127.0.0.1:<ephemeral>` only; anything broader is refused. */
export function parseLoopbackPort(stdout) {
  const lines = String(stdout ?? '').trim().split('\n').filter(Boolean);
  if (lines.length !== 1) return null;
  const match = /^127\.0\.0\.1:(\d{1,5})$/.exec(lines[0]);
  if (!match) return null;
  const port = Number(match[1]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return port;
}

function makeSecretFile(tmpRoot, user, database, password) {
  const dir = mkdtempSync(join(tmpRoot, 'artha-quality-pg-'));
  chmodSync(dir, 0o700);
  const path = join(dir, 'env');
  writeFileSync(
    path,
    [
      `POSTGRES_USER=${user}`,
      `POSTGRES_DB=${database}`,
      `POSTGRES_PASSWORD=${password}`,
      '',
    ].join('\n'),
    { mode: 0o600 },
  );
  return { dir, path };
}

/**
 * Create a disposable PostgreSQL container.
 *
 * Returns a frozen handle on success; every failure is `{ ok: false, code }`.
 * On failure after creation, cleanup is attempted against the captured id only
 * and its result is included in the failure.
 */
export async function provisionDisposablePostgres({
  driver,
  runId = newRunId(),
  image = DEFAULT_IMAGE,
  user = DEFAULT_USER,
  database = DEFAULT_DATABASE,
  readinessTimeoutMs = 120_000,
  pollIntervalMs = 1_000,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  tmpRoot = tmpdir(),
} = {}) {
  if (!driver || typeof driver.run !== 'function') {
    return failure('DRIVER_MISSING', 'no Docker driver was provided');
  }
  const idProblem = runIdProblem(runId);
  if (idProblem) return failure('RUN_ID_UNSAFE', idProblem);
  if (!IMAGE.test(image)) return failure('IMAGE_UNSAFE', `unsafe image reference ${JSON.stringify(image)}`);
  for (const [label, value] of [['user', user], ['database', database]]) {
    const problem = checkIdentifier(label, value);
    if (problem) return failure('IDENTIFIER_UNSAFE', problem);
  }
  if (!Number.isFinite(readinessTimeoutMs) || readinessTimeoutMs <= 0) {
    return failure('TIMEOUT_INVALID', 'readiness timeout must be positive');
  }

  const name = `artha-quality-pg-${runId}`;
  const password = randomBytes(24).toString('base64url');
  const secret = makeSecretFile(tmpRoot, user, database, password);

  let containerId = null;
  let disposed = false;

  function verifyOwnership() {
    const inspected = driver.run([
      'inspect',
      '--format',
      `{{.Id}}|{{.Name}}|{{index .Config.Labels "${OWNER_LABEL}"}}`,
      containerId,
    ]);
    if (inspected.status !== 0) {
      return failure('INSPECT_FAILED', 'could not verify container ownership', {
        containerId,
        detail: inspected.stderr || inspected.error?.message,
      });
    }
    const [gotId, gotName, gotLabel] = String(inspected.stdout).split('|');
    if (gotId !== containerId || gotName !== `/${name}` || gotLabel !== runId) {
      return failure('OWNERSHIP_MISMATCH', 'refusing to act on a container this run does not own', {
        containerId,
        expected: { id: containerId, name: `/${name}`, label: runId },
      });
    }
    return Object.freeze({ ok: true });
  }

  const createdDatabases = new Set();

  function sql(db, statement, input) {
    const argv = ['exec', '-i', containerId, 'psql', '-U', user, '-d', db, '-v', 'ON_ERROR_STOP=1', '-X', '-At'];
    argv.push(...(input === undefined ? ['-c', statement] : ['-f', '-']));
    return driver.run(argv, input === undefined ? undefined : { input });
  }

  /** Container is ours AND the server inside it reports this run's marker. */
  function verifyServer() {
    if (!containerId) return failure('NO_CONTAINER', 'nothing was created');
    const owned = verifyOwnership();
    if (!owned.ok) return owned;
    const shown = sql(database, `SHOW ${GUC}`);
    if (shown.status !== 0 || shown.stdout !== runId) {
      return failure('SERVER_IDENTITY_MISMATCH', 'server does not report this run marker', {
        containerId,
      });
    }
    return Object.freeze({ ok: true });
  }

  /** Create one fresh, marked database for this run. */
  function createDatabase() {
    const server = verifyServer();
    if (!server.ok) return server;
    const dbName = `artha_test_${randomBytes(8).toString('hex')}`;
    const problem = databaseNameProblem(dbName);
    if (problem) return failure('DATABASE_NAME_REFUSED', problem);
    const made = sql(database, `CREATE DATABASE "${dbName}"`);
    if (made.status !== 0) {
      return failure('CREATE_DATABASE_FAILED', 'could not create the run database', { detail: made.stderr });
    }
    createdDatabases.add(dbName);
    const marked = sql(database, `COMMENT ON DATABASE "${dbName}" IS '${MARKER_PREFIX}${runId}'`);
    if (marked.status !== 0) {
      const cleanup = dropDatabase(dbName);
      return failure('MARKER_FAILED', 'could not stamp the run marker', { cleanup });
    }
    return Object.freeze({ ok: true, database: dbName, runId });
  }

  /** Drop one database, only if this run created it and its marker still matches. */
  function dropDatabase(dbName) {
    const problem = databaseNameProblem(dbName);
    if (problem) return failure('DATABASE_REFUSED', problem);
    if (!createdDatabases.has(dbName)) {
      return failure('NOT_CREATED_BY_THIS_RUN', `${dbName} was not created by this run`);
    }
    const server = verifyServer();
    if (!server.ok) return server;
    const marker = sql(
      database,
      `SELECT shobj_description(oid, 'pg_database') FROM pg_database WHERE datname = '${dbName}'`,
    );
    if (marker.status !== 0 || marker.stdout !== `${MARKER_PREFIX}${runId}`) {
      return failure('MARKER_MISSING', 'run marker absent or different; refusing to drop', { database: dbName });
    }
    const dropped = sql(database, `DROP DATABASE "${dbName}" WITH (FORCE)`);
    if (dropped.status !== 0) {
      return failure('DROP_FAILED', 'drop failed', { database: dbName, detail: dropped.stderr });
    }
    createdDatabases.delete(dbName);
    return Object.freeze({ ok: true });
  }

  /** Apply schema.sql then every migration, in order, into this run's database. */
  function applySchema(dbName, files) {
    if (databaseNameProblem(dbName) || !createdDatabases.has(dbName)) {
      return failure('NOT_CREATED_BY_THIS_RUN', `${dbName} was not created by this run`);
    }
    const server = verifyServer();
    if (!server.ok) return server;
    for (const file of files) {
      const applied = sql(dbName, '', file.content);
      if (applied.status !== 0) {
        return failure('SCHEMA_APPLY_FAILED', `failed applying ${file.name}`, { detail: applied.stderr });
      }
    }
    return Object.freeze({ ok: true, applied: files.length });
  }

  /** Least-privilege application role; refuses to hand it out if it can bypass RLS. */
  function createAppRole(dbName) {
    if (databaseNameProblem(dbName) || !createdDatabases.has(dbName)) {
      return failure('NOT_CREATED_BY_THIS_RUN', `${dbName} was not created by this run`);
    }
    const server = verifyServer();
    if (!server.ok) return server;
    const role = `artha_app_${randomBytes(6).toString('hex')}`;
    const rolePassword = randomBytes(18).toString('base64url');
    const statements = [
      `CREATE ROLE ${role} LOGIN PASSWORD '${rolePassword}' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT`,
      `GRANT CONNECT ON DATABASE "${dbName}" TO ${role}`,
    ];
    for (const statement of statements) {
      const done = sql(database, statement);
      if (done.status !== 0) return failure('ROLE_FAILED', 'could not create application role', { detail: done.stderr });
    }
    const grants = sql(
      dbName,
      `GRANT USAGE ON SCHEMA public TO ${role}; GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO ${role}; GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO ${role}; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO ${role}; DO $$ BEGIN IF to_regclass('public.schema_migrations') IS NOT NULL THEN EXECUTE 'REVOKE INSERT, UPDATE, DELETE ON public.schema_migrations FROM ${role}'; END IF; END $$;`,
    );
    if (grants.status !== 0) return failure('ROLE_FAILED', 'could not grant privileges', { detail: grants.stderr });
    const attrs = sql(database, `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = '${role}'`);
    if (attrs.status !== 0 || attrs.stdout !== 'f|f') {
      return failure('ROLE_PRIVILEGED', 'application role is superuser or bypasses RLS', { observed: attrs.stdout });
    }
    return Object.freeze({ ok: true, role, password: rolePassword });
  }

  /** Counts only; says nothing about enforcement behavior. */
  function rlsSummary(dbName) {
    if (databaseNameProblem(dbName) || !createdDatabases.has(dbName)) {
      return failure('NOT_CREATED_BY_THIS_RUN', `${dbName} was not created by this run`);
    }
    const server = verifyServer();
    if (!server.ok) return server;
    const rows = sql(
      dbName,
      "SELECT (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity), (SELECT count(*) FROM pg_policies WHERE schemaname = 'public')",
    );
    const [tables, policies] = String(rows.stdout).split('|').map(Number);
    if (rows.status !== 0 || !Number.isInteger(tables) || !Number.isInteger(policies)) {
      return failure('RLS_QUERY_FAILED', 'could not summarise RLS state');
    }
    return Object.freeze({ ok: true, tablesWithRls: tables, policies });
  }

  /** Remove only the container this call created, after proving it is ours. */
  async function dispose() {
    if (disposed) return Object.freeze({ ok: true, alreadyDisposed: true });
    if (!containerId) return failure('NO_CONTAINER', 'nothing was created');

    const owned = verifyOwnership();
    if (!owned.ok) return owned;

    const removed = driver.run(['rm', '--force', containerId]);
    if (removed.status !== 0) {
      return failure('REMOVE_FAILED', 'could not remove the disposable container', {
        containerId,
        detail: removed.stderr || removed.error?.message,
      });
    }
    disposed = true;
    return Object.freeze({ ok: true });
  }

  try {
    const created = driver.run([
      'create',
      '-q',
      '--name',
      name,
      '--label',
      `${OWNER_LABEL}=${runId}`,
      '--label',
      `${KIND_LABEL}=${KIND}`,
      '--tmpfs',
      '/var/lib/postgresql/data:rw,noexec,nosuid,size=512m',
      '--env-file',
      secret.path,
      '--publish',
      '127.0.0.1::5432',
      image,
      'postgres',
      '-c',
      `${GUC}=${runId}`,
    ]);
    if (created.status !== 0) {
      return failure('CREATE_FAILED', 'docker create failed', {
        detail: created.stderr || created.error?.message,
      });
    }
    containerId = String(created.stdout).trim();
    if (!CONTAINER_ID.test(containerId)) {
      return failure('CREATE_INVALID_ID', 'docker create did not return a usable container id');
    }

    const started = driver.run(['start', containerId]);
    if (started.status !== 0) {
      return failure('START_FAILED', 'docker start failed', {
        detail: started.stderr || started.error?.message,
        cleanup: await dispose(),
      });
    }

    // Readiness must include the marker, not just pg_isready. During first
    // initialization the postgres entrypoint runs a TEMPORARY server that
    // accepts connections but does not carry the `-c artha.quality_run=...`
    // setting; under load this window is long enough that pg_isready alone
    // returned a server whose marker was empty (SERVER_IDENTITY_MISMATCH on
    // every later step). Poll both conditions instead.
    const attempts = Math.max(1, Math.ceil(readinessTimeoutMs / pollIntervalMs));
    let ready = false;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const readyResult = driver.run([
        'exec',
        containerId,
        'pg_isready',
        '-U',
        user,
        '-d',
        database,
      ]);
      if (readyResult.status === 0) {
        const shown = sql(database, `SHOW ${GUC}`);
        if (shown.status === 0 && String(shown.stdout).trim() === runId) {
          ready = true;
          break;
        }
      }
      if (attempt < attempts - 1) await sleep(pollIntervalMs);
    }
    if (!ready) {
      return failure(
        'READINESS_TIMEOUT',
        'database did not report this run marker within the bound',
        { cleanup: await dispose() },
      );
    }

    const portResult = driver.run(['port', containerId, '5432/tcp']);
    const port = portResult.status === 0 ? parseLoopbackPort(portResult.stdout) : null;
    if (!port) {
      return failure('PORT_UNSAFE', 'container is not published on an ephemeral loopback port', {
        cleanup: await dispose(),
      });
    }

    return Object.freeze({
      ok: true,
      containerId,
      runId,
      name,
      host: '127.0.0.1',
      port,
      user,
      database,
      password,
      connection: Object.freeze({
        host: '127.0.0.1',
        port,
        user,
        database,
        password,
      }),
      verifyServer,
      createDatabase,
      dropDatabase,
      applySchema,
      createAppRole,
      rlsSummary,
      dispose,
    });
  } catch (error) {
    let cleanup;
    if (containerId) {
      try {
        cleanup = await dispose();
      } catch (cleanupError) {
        cleanup = failure('CLEANUP_ERROR', cleanupError?.message ?? String(cleanupError), {
          containerId,
        });
      }
    }
    return failure('DRIVER_ERROR', error?.message ?? String(error), {
      ...(containerId ? { containerId } : {}),
      ...(cleanup ? { cleanup } : {}),
    });
  } finally {
    rmSync(secret.dir, { recursive: true, force: true });
  }
}

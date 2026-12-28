// Bridges quality-pg.mjs to the executor: provision a fresh instance, create one
// marked database, apply schema.sql plus every migration, verify the application
// role cannot bypass RLS, and hand back an environment containing ONLY that
// database. Ambient DATABASE_* / PG* variables are never forwarded.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createDockerCliDriver, databaseNameProblem, provisionDisposablePostgres } from './quality-pg.mjs';
import { verifyDisposableAppStack } from './quality-stack.mjs';
import { compareMigrationFilenames } from './migration-filename.mjs';

const AMBIENT_DB = /^(DATABASE_|PG[A-Z0-9_]*$|POSTGRES_|ARTHA_APP_ROLE_FIXTURE$)/;

export const APP_ROLE_FIXTURE = Object.freeze({
  tenantA: 'aaaaaaaa-1111-4111-8111-111111111111',
  tenantB: 'bbbbbbbb-2222-4222-8222-222222222222',
  accountA: '11111111-1111-4111-8111-111111111111',
  accountB: '22222222-2222-4222-8222-222222222222',
  categoryA: '33333333-3333-4333-8333-333333333331',
  categoryB: '33333333-3333-4333-8333-333333333332',
  payeeA: '44444444-4444-4444-8444-444444444441',
  payeeB: '44444444-4444-4444-8444-444444444442',
  txA: '55555555-5555-4555-8555-555555555551',
  txB: '55555555-5555-4555-8555-555555555552',
  splitA: '66666666-6666-4666-8666-666666666661',
  splitB: '66666666-6666-4666-8666-666666666662',
  budgetA: '77777777-7777-4777-8777-777777777771',
  budgetB: '77777777-7777-4777-8777-777777777772',
});

export function appRoleSeedSql() {
  const f = APP_ROLE_FIXTURE;
  return [
    "INSERT INTO currencies (code, name, symbol, decimal_places, is_active) VALUES ('INR', 'Indian Rupee', '₹', 2, true) ON CONFLICT (code) DO NOTHING;",
    `INSERT INTO users (id, email, first_name, last_name, auth_provider, role, is_active, email_verified) VALUES ('${f.tenantA}', 'rls-tenant-a@example.invalid', 'Tenant', 'A', 'local', 'user', true, true), ('${f.tenantB}', 'rls-tenant-b@example.invalid', 'Tenant', 'B', 'local', 'user', true, true);`,
    `INSERT INTO accounts (id, user_id, account_type, name, currency_code, opening_balance, current_balance) VALUES ('${f.accountA}', '${f.tenantA}', 'CHEQUING', 'Tenant A Chequing', 'INR', 1000, 900), ('${f.accountB}', '${f.tenantB}', 'CHEQUING', 'Tenant B Chequing', 'INR', 2000, 1880);`,
    `INSERT INTO categories (id, user_id, name, is_income) VALUES ('${f.categoryA}', '${f.tenantA}', 'Tenant A Groceries', false), ('${f.categoryB}', '${f.tenantB}', 'Tenant B Dining', false);`,
    `INSERT INTO payees (id, user_id, name) VALUES ('${f.payeeA}', '${f.tenantA}', 'Tenant A Merchant'), ('${f.payeeB}', '${f.tenantB}', 'Tenant B Merchant');`,
    `INSERT INTO transactions (id, user_id, account_id, transaction_date, payee_id, category_id, amount, currency_code, is_split, description) VALUES ('${f.txA}', '${f.tenantA}', '${f.accountA}', '2026-02-10', '${f.payeeA}', '${f.categoryA}', -100, 'INR', true, 'Tenant A Split'), ('${f.txB}', '${f.tenantB}', '${f.accountB}', '2026-02-10', '${f.payeeB}', '${f.categoryB}', -120, 'INR', true, 'Tenant B Split');`,
    `INSERT INTO transaction_splits (id, transaction_id, kind, category_id, amount) VALUES ('${f.splitA}', '${f.txA}', 'category', '${f.categoryA}', -100), ('${f.splitB}', '${f.txB}', 'category', '${f.categoryB}', -120);`,
    `INSERT INTO budgets (id, user_id, name, budget_type, period_start, currency_code) VALUES ('${f.budgetA}', '${f.tenantA}', 'Tenant A Budget', 'MONTHLY', '2026-02-01', 'INR'), ('${f.budgetB}', '${f.tenantB}', 'Tenant B Budget', 'MONTHLY', '2026-02-01', 'INR');`,
  ].join('\n');
}

export function schemaFiles(repoRoot) {
  const files = [{ name: 'schema.sql', content: readFileSync(join(repoRoot, 'database/schema.sql'), 'utf8') }];
  const dir = join(repoRoot, 'database/migrations');
  for (const name of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort(compareMigrationFilenames)) {
    files.push({ name, content: readFileSync(join(dir, name), 'utf8') });
  }
  return files;
}

export async function provisionForSuite({
  repoRoot,
  driver = createDockerCliDriver(),
  files = schemaFiles,
  mode = 'owner',
}) {
  if (mode === 'disposable-stack') {
    const stack = verifyDisposableAppStack();
    if (!stack.ok) return stack;
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !AMBIENT_DB.test(k)));
    Object.assign(env, {
      NODE_ENV: 'test',
      BASE_URL: stack.baseUrl,
    });
    return {
      ok: true,
      env,
      meta: {
        stack: stack.project,
        baseUrl: stack.baseUrl,
        apiUrl: stack.apiUrl,
        containers: stack.containers,
      },
      async cleanup() {
        return { ok: true };
      },
    };
  }
  const handle = await provisionDisposablePostgres({ driver });
  if (!handle.ok) return handle;
  const fail = async (step) => ({ ...step, ok: false, cleanup: await handle.dispose() });
  const created = handle.createDatabase();
  if (!created.ok) return fail(created);
  const dbProblem = databaseNameProblem(created.database);
  if (dbProblem || handle.host !== '127.0.0.1') {
    return fail({ code: 'ENV_VALIDATION_FAILED', reason: dbProblem ?? 'host must be loopback' });
  }
  const applied = handle.applySchema(created.database, files(repoRoot));
  if (!applied.ok) return fail(applied);
  const role = handle.createAppRole(created.database);
  if (!role.ok) return fail(role);
  const rls = handle.rlsSummary(created.database);
  if (!rls.ok) return fail(rls);

  if (mode === 'app-role') {
    // Bootstrap seeding runs strictly under the owner role before the
    // non-privileged application-role verification process starts.
    const seeded = driver.run(
      ['exec', '-i', handle.containerId, 'psql', '-U', handle.user, '-d', created.database, '-v', 'ON_ERROR_STOP=1', '-X', '-At', '-f', '-'],
      { input: appRoleSeedSql() },
    );
    if (seeded.status !== 0) {
      return fail({ code: 'SEED_FAILED', reason: seeded.stderr || 'could not seed app-role fixture' });
    }
  }

  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !AMBIENT_DB.test(k)));
  if (mode === 'app-role') {
    // Physical credential separation: the child verification process receives
    // ONLY the non-superuser NOBYPASSRLS application role credentials.
    Object.assign(env, {
      NODE_ENV: 'test',
      DATABASE_HOST: '127.0.0.1',
      DATABASE_PORT: String(handle.port),
      DATABASE_NAME: created.database,
      DATABASE_APP_USER: role.role,
      DATABASE_APP_PASSWORD: role.password,
      ARTHA_APP_ROLE_FIXTURE: JSON.stringify(APP_ROLE_FIXTURE),
    });
  } else {
    Object.assign(env, {
      NODE_ENV: 'test',
      DATABASE_HOST: '127.0.0.1',
      DATABASE_PORT: String(handle.port),
      DATABASE_USER: handle.user,
      DATABASE_PASSWORD: handle.password,
      DATABASE_NAME: created.database,
      DATABASE_APP_USER: role.role,
      DATABASE_APP_PASSWORD: role.password,
    });
  }
  return {
    ok: true,
    env,
    meta: {
      runId: handle.runId,
      containerId: handle.containerId,
      database: created.database,
      mode,
      appRole: role.role,
      migrationsApplied: applied.applied,
      tablesWithRls: rls.tablesWithRls,
      policies: rls.policies,
    },
    async cleanup() {
      const dropped = handle.dropDatabase(created.database);
      const disposed = await handle.dispose();
      return dropped.ok && disposed.ok
        ? { ok: true }
        : { ok: false, code: dropped.ok ? disposed.code : dropped.code };
    },
  };
}

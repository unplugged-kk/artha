#!/usr/bin/env node
// Standalone verification using ONLY the non-superuser, NOBYPASSRLS application role.
// Bootstrap/migration/seeding happens beforehand under the owner role; this script
// never receives owner credentials (DATABASE_USER / DATABASE_PASSWORD are absent).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(repoRoot, 'backend', 'package.json'));
const { Client } = require('pg');

assert.equal(process.env.DATABASE_USER, undefined, 'bootstrap owner DATABASE_USER must not be passed to app-role verification');
assert.equal(process.env.DATABASE_PASSWORD, undefined, 'bootstrap owner DATABASE_PASSWORD must not be passed to app-role verification');

const host = process.env.DATABASE_HOST;
const port = Number(process.env.DATABASE_PORT);
const database = process.env.DATABASE_NAME;
const user = process.env.DATABASE_APP_USER;
const password = process.env.DATABASE_APP_PASSWORD;
const fixture = JSON.parse(process.env.ARTHA_APP_ROLE_FIXTURE || '{}');

assert.equal(host, '127.0.0.1', 'app-role verification requires loopback host');
assert.ok(Number.isInteger(port) && port > 0, 'valid ephemeral port required');
assert.match(database || '', /^artha_test_[0-9a-f]{16}$/, 'disposable database name required');
assert.match(user || '', /^artha_app_[0-9a-f]{12}$/, 'non-superuser app role required');
assert.ok(password, 'app role password required');

const client = new Client({ host, port, database, user, password });
await client.connect();

const checks = [];
async function check(name, fn) {
  await fn();
  checks.push({ name, status: 'PASS' });
  console.log(`PASS ${name}`);
}

async function inTenantTx(tenantId, fn) {
  await client.query('BEGIN');
  try {
    await client.query("SELECT set_config('app.current_user_id', $1, true), set_config('app.real_user_id', $1, true)", [tenantId]);
    const res = await fn();
    await client.query('COMMIT');
    return res;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  }
}

try {
  await check('role_catalog_non_privileged', async () => {
    const { rows } = await client.query(`
      SELECT r.rolname::text AS current_user,
             r.rolsuper, r.rolbypassrls, r.rolreplication,
             r.rolcreaterole, r.rolcreatedb, r.rolinherit,
             (d.datdba = r.oid) AS owns_database,
             (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
               WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity AND c.relowner = r.oid) AS owned_policied_tables
        FROM pg_roles r
        JOIN pg_database d ON d.datname = current_database()
       WHERE r.rolname = current_user
    `);
    assert.equal(rows.length, 1);
    const row = rows[0];
    assert.equal(row.current_user, user);
    assert.equal(row.rolsuper, false);
    assert.equal(row.rolbypassrls, false);
    assert.equal(row.rolreplication, false);
    assert.equal(row.rolcreaterole, false);
    assert.equal(row.rolcreatedb, false);
    assert.equal(row.rolinherit, false);
    assert.equal(row.owns_database, false);
    assert.equal(row.owned_policied_tables, 0);
  });

  await check('privilege_boundary_refuses_owner_escalation_and_schema_migrations_write', async () => {
    await assert.rejects(
      () => client.query('SET ROLE artha_quality'),
      (err) => err.code === '42501',
    );
    await assert.rejects(
      () => client.query("INSERT INTO schema_migrations (filename) VALUES ('999_forged.sql')"),
      (err) => err.code === '42501',
    );
  });

  await check('rls_fail_closed_without_guc', async () => {
    for (const table of ['users', 'accounts', 'transactions', 'transaction_splits', 'categories', 'budgets']) {
      const { rows } = await client.query(`SELECT count(*)::int AS c FROM ${table}`);
      assert.equal(rows[0].c, 0, `${table} must return 0 rows without app.current_user_id`);
    }
    await assert.rejects(
      () => client.query(
        "INSERT INTO accounts (user_id, account_type, name, currency_code) VALUES ($1, 'CHEQUING', 'No GUC', 'INR')",
        [fixture.tenantA],
      ),
      (err) => err.code === '42501',
    );
  });

  await check('rls_fail_closed_on_malformed_guc', async () => {
    await assert.rejects(
      async () => inTenantTx('not-a-uuid', () => client.query('SELECT count(*) FROM accounts')),
      (err) => err.code === '22P02',
    );
  });

  await check('tenant_scoped_select_isolation', async () => {
    await inTenantTx(fixture.tenantA, async () => {
      const accts = await client.query('SELECT id, user_id FROM accounts ORDER BY id');
      assert.deepEqual(accts.rows.map((r) => r.id), [fixture.accountA]);
      const txs = await client.query('SELECT id FROM transactions ORDER BY id');
      assert.deepEqual(txs.rows.map((r) => r.id), [fixture.txA]);
      const splits = await client.query('SELECT id FROM transaction_splits ORDER BY id');
      assert.deepEqual(splits.rows.map((r) => r.id), [fixture.splitA]);
      const budgets = await client.query('SELECT id FROM budgets ORDER BY id');
      assert.deepEqual(budgets.rows.map((r) => r.id), [fixture.budgetA]);
    });
    await inTenantTx(fixture.tenantB, async () => {
      const accts = await client.query('SELECT id FROM accounts ORDER BY id');
      assert.deepEqual(accts.rows.map((r) => r.id), [fixture.accountB]);
      const txs = await client.query('SELECT id FROM transactions ORDER BY id');
      assert.deepEqual(txs.rows.map((r) => r.id), [fixture.txB]);
    });
  });

  await check('cross_tenant_select_update_delete_rejected', async () => {
    await inTenantTx(fixture.tenantA, async () => {
      const selAcct = await client.query('SELECT id FROM accounts WHERE user_id = $1', [fixture.tenantB]);
      assert.equal(selAcct.rowCount, 0);
      const selSplit = await client.query('SELECT id FROM transaction_splits WHERE transaction_id = $1', [fixture.txB]);
      assert.equal(selSplit.rowCount, 0);
      const upd = await client.query("UPDATE accounts SET name = 'Tampered' WHERE id = $1", [fixture.accountB]);
      assert.equal(upd.rowCount, 0);
      const del = await client.query('DELETE FROM transactions WHERE id = $1', [fixture.txB]);
      assert.equal(del.rowCount, 0);
    });
    await inTenantTx(fixture.tenantB, async () => {
      const { rows } = await client.query('SELECT name FROM accounts WHERE id = $1', [fixture.accountB]);
      assert.equal(rows[0]?.name, 'Tenant B Chequing');
      const tx = await client.query('SELECT id FROM transactions WHERE id = $1', [fixture.txB]);
      assert.equal(tx.rowCount, 1);
    });
  });

  await check('cross_tenant_insert_rejected_by_with_check', async () => {
    await assert.rejects(
      () => inTenantTx(fixture.tenantA, () =>
        client.query(
          "INSERT INTO accounts (user_id, account_type, name, currency_code) VALUES ($1, 'CHEQUING', 'Forged B', 'INR')",
          [fixture.tenantB],
        ),
      ),
      (err) => err.code === '42501',
    );
    await assert.rejects(
      () => inTenantTx(fixture.tenantA, () =>
        client.query(
          "INSERT INTO transactions (user_id, account_id, transaction_date, amount, currency_code) VALUES ($1, $2, '2026-02-11', -50, 'INR')",
          [fixture.tenantB, fixture.accountB],
        ),
      ),
      (err) => err.code === '42501',
    );
    await assert.rejects(
      () => inTenantTx(fixture.tenantA, () =>
        client.query(
          "INSERT INTO transaction_splits (transaction_id, kind, category_id, amount) VALUES ($1, 'category', $2, -10)",
          [fixture.txB, fixture.categoryA],
        ),
      ),
      (err) => err.code === '42501',
    );
  });

  await check('tenant_scoped_insert_succeeds_and_remains_isolated', async () => {
    const newId = '88888888-8888-4888-8888-888888888881';
    await inTenantTx(fixture.tenantA, async () => {
      const ins = await client.query(
        "INSERT INTO accounts (id, user_id, account_type, name, currency_code, opening_balance, current_balance) VALUES ($1, $2, 'SAVINGS', 'Tenant A Savings', 'INR', 500, 500)",
        [newId, fixture.tenantA],
      );
      assert.equal(ins.rowCount, 1);
    });
    await inTenantTx(fixture.tenantB, async () => {
      const sel = await client.query('SELECT id FROM accounts WHERE id = $1', [newId]);
      assert.equal(sel.rowCount, 0);
    });
  });

  await check('post_commit_connection_reuse_stays_fail_closed', async () => {
    const { rows } = await client.query('SELECT count(*)::int AS c FROM accounts');
    assert.equal(rows[0].c, 0);
  });

  console.log(JSON.stringify({ ok: true, role: user, database, checksPassed: checks.length, checks }));
} finally {
  await client.end();
}

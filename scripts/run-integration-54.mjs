#!/usr/bin/env node
// Runs the full 54 committed PostgreSQL integration suites serially in bounded
// memory batches against the runner-provisioned disposable PostgreSQL database.
// Excludes any untracked dirty-worktree specs (e.g. ordinary-cash-summary).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const backendDir = join(repoRoot, 'backend');

assert.match(
  process.env.DATABASE_NAME || '',
  /^artha_test_[0-9a-f]{16}$/,
  'integration-54 must run only against a runner-provisioned artha_test_<hex> database',
);
assert.equal(
  process.env.DATABASE_HOST,
  '127.0.0.1',
  'integration-54 requires loopback DATABASE_HOST',
);

// Exact 54 committed integration specs at HEAD e5c88944c93d2fae40ba05c853dd947b1769dc66.
export const COMMITTED_INTEGRATION_SUITES = [
  'test/integration/action-history-actor.integration.spec.ts',
  'test/integration/anomalies.integration.spec.ts',
  'test/integration/attachment-late-write.integration.spec.ts',
  'test/integration/attachment-scan-pair.integration.spec.ts',
  'test/integration/backup-restore.integration.spec.ts',
  'test/integration/balance-delta-recompute.integration.spec.ts',
  'test/integration/budget-split-transfer-spending.integration.spec.ts',
  'test/integration/categorization-suggest.integration.spec.ts',
  'test/integration/category-delete-set-null.integration.spec.ts',
  'test/integration/category-service-write.integration.spec.ts',
  'test/integration/coach.integration.spec.ts',
  'test/integration/cross-owner-transfers.integration.spec.ts',
  'test/integration/emergency-access-grant-cycles.integration.spec.ts',
  'test/integration/fund-classification.integration.spec.ts',
  'test/integration/fund-comparison.integration.spec.ts',
  'test/integration/fund-rolling-returns.integration.spec.ts',
  'test/integration/fx-fee-summary.integration.spec.ts',
  'test/integration/gem-price.integration.spec.ts',
  'test/integration/golden-financial-fixture.integration.spec.ts',
  'test/integration/holding-concurrent-trades.integration.spec.ts',
  'test/integration/import-source-accounts.integration.spec.ts',
  'test/integration/investment-transactions.integration.spec.ts',
  'test/integration/job-claim-lease-rollout.integration.spec.ts',
  'test/integration/joint-accounts.integration.spec.ts',
  'test/integration/logout-revoke-failpoint.integration.spec.ts',
  'test/integration/manual-price-snapshot-recovery.integration.spec.ts',
  'test/integration/migration-140-preflight.integration.spec.ts',
  'test/integration/migration-149-backfill.integration.spec.ts',
  'test/integration/migration-path.integration.spec.ts',
  'test/integration/mny-import.integration.spec.ts',
  'test/integration/mny-import-job.integration.spec.ts',
  'test/integration/mny-staging.integration.spec.ts',
  'test/integration/oidc-callback.integration.spec.ts',
  'test/integration/oidc-identities.integration.spec.ts',
  'test/integration/payee-lookup-quota.integration.spec.ts',
  'test/integration/provider-health.integration.spec.ts',
  'test/integration/push-chart-token.integration.spec.ts',
  'test/integration/report-investment-cash.integration.spec.ts',
  'test/integration/rls-enable.integration.spec.ts',
  'test/integration/rls-enforcement.integration.spec.ts',
  'test/integration/rls-harness.integration.spec.ts',
  'test/integration/rls-helpers-and-trigger.integration.spec.ts',
  'test/integration/runtime-role.integration.spec.ts',
  'test/integration/scheduled-investment-split-fx.integration.spec.ts',
  'test/integration/scheduled-loan-dated-balance.integration.spec.ts',
  'test/integration/scheduled-loan-pricing-concurrency.integration.spec.ts',
  'test/integration/schema-entity-parity.integration.spec.ts',
  'test/integration/security-cross-user-isolation.integration.spec.ts',
  'test/integration/security-transaction-history.integration.spec.ts',
  'test/integration/security-transfer.integration.spec.ts',
  'test/integration/support-backup.integration.spec.ts',
  'test/integration/system-alert-dedupe.integration.spec.ts',
  'test/integration/transactions.integration.spec.ts',
  'test/integration/transfers.integration.spec.ts',
];

const ISOLATED_RLS_SUITE = 'test/integration/rls-enable.integration.spec.ts';
const BATCH_SIZE = 4;
const BATCH_TIMEOUT_MS = 600_000;

function buildBatches(suites) {
  const normal = suites.filter((s) => s !== ISOLATED_RLS_SUITE);
  const batches = [];
  for (let i = 0; i < normal.length; i += BATCH_SIZE) {
    batches.push({
      specs: normal.slice(i, i + BATCH_SIZE),
      heapMb: 2560,
      isolatedTranspile: false,
    });
  }
  batches.push({
    specs: [ISOLATED_RLS_SUITE],
    heapMb: 3072,
    isolatedTranspile: true,
  });
  return batches;
}

function runBatch(batch, jsonPath) {
  return new Promise((resolvePromise) => {
    const argv = [
      `--max-old-space-size=${batch.heapMb}`,
      'node_modules/jest/bin/jest.js',
      '--config',
      './test/jest-e2e.json',
      '--runInBand',
      '--json',
      '--outputFile',
      jsonPath,
    ];
    if (batch.isolatedTranspile) {
      argv.push(
        '--transform',
        '{"^.+\\\\.(t|j)s$": ["ts-jest", {"isolatedModules": true, "diagnostics": false}]}',
      );
    }
    argv.push('--runTestsByPath', ...batch.specs);

    const started = Date.now();
    const child = spawn('node', argv, {
      cwd: backendDir,
      env: { ...process.env, TZ: 'UTC' },
      stdio: ['ignore', 'inherit', 'inherit'],
    });
    let settled = false;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGKILL');
      } catch {
        // already exited
      }
    }, BATCH_TIMEOUT_MS);

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolvePromise({
        status: null,
        signal: null,
        timedOut: false,
        error: err.message,
        durationMs: Date.now() - started,
      });
    });

    child.on('exit', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolvePromise({
        status: code,
        signal,
        timedOut,
        error: null,
        durationMs: Date.now() - started,
      });
    });
  });
}

const workDir = mkdtempSync(join(tmpdir(), 'artha-int54-'));
const batches = buildBatches(COMMITTED_INTEGRATION_SUITES);
const report = {
  totalSuites: COMMITTED_INTEGRATION_SUITES.length,
  batchSize: BATCH_SIZE,
  database: process.env.DATABASE_NAME,
  batches: [],
  totals: {
    suitesPassed: 0,
    suitesFailed: 0,
    suitesBlocked: 0,
    testsPassed: 0,
    testsFailed: 0,
    testsPending: 0,
    testsTotal: 0,
  },
};

let anyFailed = false;
let anyBlocked = false;

try {
  for (const [idx, batch] of batches.entries()) {
    const jsonPath = join(workDir, `batch-${idx}.json`);
    console.log(`\n=== Integration batch ${idx + 1}/${batches.length} (${batch.specs.join(', ')}) ===`);
    const res = await runBatch(batch, jsonPath);

    let jestJson = null;
    try {
      jestJson = JSON.parse(readFileSync(jsonPath, 'utf8'));
    } catch {
      jestJson = null;
    }

    let status;
    if (res.timedOut || res.signal || res.error || res.status === null) {
      status = 'BLOCKED';
      anyBlocked = true;
      report.totals.suitesBlocked += batch.specs.length;
    } else if (res.status !== 0) {
      status = 'FAILED';
      anyFailed = true;
    } else {
      status = 'VERIFIED';
    }

    if (jestJson) {
      report.totals.suitesPassed += jestJson.numPassedTestSuites ?? 0;
      report.totals.suitesFailed += jestJson.numFailedTestSuites ?? 0;
      report.totals.testsPassed += jestJson.numPassedTests ?? 0;
      report.totals.testsFailed += jestJson.numFailedTests ?? 0;
      report.totals.testsPending += jestJson.numPendingTests ?? 0;
      report.totals.testsTotal += jestJson.numTotalTests ?? 0;
    } else if (status === 'FAILED') {
      report.totals.suitesFailed += batch.specs.length;
    }

    report.batches.push({
      index: idx + 1,
      specs: batch.specs,
      isolatedTranspile: batch.isolatedTranspile,
      status,
      exitCode: res.status,
      signal: res.signal,
      timedOut: res.timedOut,
      error: res.error,
      durationMs: res.durationMs,
      numPassedTestSuites: jestJson?.numPassedTestSuites ?? null,
      numFailedTestSuites: jestJson?.numFailedTestSuites ?? null,
      numPassedTests: jestJson?.numPassedTests ?? null,
      numFailedTests: jestJson?.numFailedTests ?? null,
      numPendingTests: jestJson?.numPendingTests ?? null,
    });
  }

  // Run-scoped by default so two gate runs cannot overwrite each other's report.
  const reportOut = process.env.INTEGRATION_54_REPORT_PATH
    || (process.env.QUALITY_RUN_DIR
      ? join(process.env.QUALITY_RUN_DIR, 'integration-54-report.json')
      : join(repoRoot, 'quality-results', `integration-54-manual-${process.pid}.json`));
  writeFileSync(reportOut, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`\nINTEGRATION_54_SUMMARY ${JSON.stringify(report.totals)}`);
  console.log(`INTEGRATION_54_REPORT ${reportOut}`);
} finally {
  rmSync(workDir, { recursive: true, force: true });
}

if (anyBlocked && !anyFailed) {
  console.error('Integration run had BLOCKED batch(es) (timeout/signal).');
  process.kill(process.pid, 'SIGTERM');
}
if (anyFailed || anyBlocked) {
  process.exit(1);
}

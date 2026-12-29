# Verification results

Status: **PARTIALLY VERIFIED**. Selected baseline: `15520e7997086acd13c041beff38e09313f111ac`. Results below do not establish browser end-to-end correctness, persisted balances, or recovery readiness.

## Focused backend tests

From `backend/`, the following ran with `TZ` not explicitly set, on synthetic fixtures:

```sh
node --max-old-space-size=3072 node_modules/jest/bin/jest.js --runInBand --silent --runTestsByPath \
  src/import/xlsx-sheet-reader.util.spec.ts src/import/csv-parser.spec.ts \
  src/budgets/budget-spending.util.spec.ts src/common/ledger-balance-sql.spec.ts \
  src/backup/backup-crypto.util.spec.ts src/backup/restore-plan.spec.ts
```

**257 passed**, six suites; log `/tmp/artha-financial-focused.log`.

```sh
node --max-old-space-size=3072 node_modules/jest/bin/jest.js --runInBand --silent --runTestsByPath \
  src/import/xlsx-import.service.spec.ts src/import/import-regular-processor.service.spec.ts \
  src/transactions/transaction-transfer.service.spec.ts \
  src/transactions/transaction-reconciliation.service.spec.ts
```

**299 passed**, four suites; log `/tmp/artha-financial-services.log`. These are predominantly unit/service-level tests, not independent persisted-ledger checks. An earlier broader Jest invocation ran out of JavaScript heap; `/tmp/artha-financial-unit.log`. It is not a full-suite pass.

## Frontend dependency update checks

The uncommitted DOMPurify override update passed frontend `npm run build`, `npx tsc --noEmit`, `npx eslint .`, and `npx vitest run src/lib/pdf-export{,-cards,-tables,-fonts}.test.ts` (34 tests across four files). The PDF tests mock jsPDF, so they do not exercise the real sanitizer or browser PDF export. `npm test` was stopped after roughly 28 minutes without a result; it is not a full-suite pass. The running synthetic stack was built from the earlier baseline, not this update.

## Timezone regression

At the baseline, six affected backend suites passed 431 tests in each of `TZ=UTC` and `TZ=Asia/Kolkata`. Under `TZ=America/Los_Angeles`, 429 passed and two Yahoo trading-date tests failed on local-weekday assertions; production impact was not established. Logs: `/tmp/artha-tz-UTC-verification.log`, `/tmp/artha-tz-Asia-Kolkata-verification.log`, and `/tmp/artha-tz-America-Los_Angeles-verification.log`.

A targeted working-tree change uses request-local `todayYMD()` for net-worth defaults. New regressions were observed failing on the old implementation and passing after the change; the full net-worth service spec passed 130 tests with isolated transpilation. Logs: `/tmp/artha-tz-before-fix.log`, `/tmp/artha-tz-investment-before.log`, `/tmp/artha-tz-final.log`. Backend type-checking and build also passed on the working tree: `cd backend && node --max-old-space-size=3072 node_modules/typescript/bin/tsc --noEmit` (exit 0; `/tmp/artha-backend-typecheck.log`), and `cd backend && npm run build` (exit 0; `/tmp/artha-backend-build-retry.log`). The two Yahoo spec assertions were subsequently corrected to use UTC weekdays; the affected spec passed 179 tests under each of UTC, Asia/Kolkata and America/Los_Angeles with isolated transpilation, in `/tmp/artha-yahoo-tz-<timezone>.log` (slashes replaced by hyphens). This is not evidence of a production build, database integration, or browser result for the change.

## Isolated PostgreSQL integration

A newly created PostgreSQL 16 container with tmpfs storage and a loopback-only dynamically allocated port hosted synthetic test data. From `backend/`, with connection environment variables targeting that container:

```sh
node --max-old-space-size=3072 node_modules/jest/bin/jest.js \
  --config ./test/jest-e2e.json --runInBand \
  --runTestsByPath test/integration/backup-restore.integration.spec.ts
```

**21 tests passed**, one suite; `/tmp/artha-recovery-isolated-test.log`. This tests synthetic users within one database, not a restore to a separate application/database target. The test container remains running with temporary storage.

## Schema and migrations

`scripts/verify-schema.sh` exited 0 using its ephemeral PostgreSQL 16 container. It compared the schema built from `schema.sql` with the same schema after replaying all retained migrations twice, and reported every retained migration a no-op on top of the schema. Log: `/tmp/artha-final-schema-verification.log`. This checks replay/drift, not every possible upgrade from an older deployed database or financial workflows against the resulting schema.

## Isolated PostgreSQL financial integration

Five suites ran serially against a newly created PostgreSQL 16 container with tmpfs storage and a randomly allocated loopback-only port: `import-source-accounts` (11 tests), `transactions` (7), `transfers` (5), `balance-delta-recompute` (1), and `budget-split-transfer-spending` (3). All **27 passed**. From `backend/`, each suite was invoked with `node --max-old-space-size=3072 node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --silent --runTestsByPath test/integration/<suite>.integration.spec.ts`, with `DATABASE_*` pointing exclusively at the disposable container. Logs: `/tmp/artha-pg-<suite>.log`. The container was removed by the test's exit trap.

The mixed-account test passes CSV content shaped as XLSX-reader output to the service, not an actual XLSX upload or browser. Tests build their schema from entities and do not verify production migrations. They exercise routing, transfer legs, balances, retries and review behavior, but do not replace the complete import acceptance journey.

## RLS integration

On disposable PostgreSQL 16 containers, `rls-harness` (14 tests), `rls-enforcement` (35) and `runtime-role` (27) passed, serially. The RLS-enable suite's first process was killed (cause not established), and its first retry reached the 1536 MB Node heap limit. A second retry with a 3072 MB heap and ts-jest isolated transpilation passed all 17 tests: `/tmp/artha-pg-rls-enable-isolated.log`. The transform disables ts-jest diagnostics and does not type-check. Invocation per suite: `node --max-old-space-size=<heap-mb> node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --silent --runTestsByPath test/integration/<suite>.integration.spec.ts`. Logs are `/tmp/artha-pg-rls-harness.log`, `/tmp/artha-pg-rls-enforcement-retry.log`, `/tmp/artha-pg-runtime-role.log` and `/tmp/artha-pg-rls-enable-retry.log`. The harness synchronizes entities and selectively applies RLS SQL; this is not verification of production migrations, deployed roles, or production RLS configuration.

## Actual XLSX synthetic API acceptance

An actual synthetic mixed-account `.xlsx` passed the upload, sheet discovery, conversion, preview and posting API path against the development stack. Header discovery found row 4, conversion returned four rows, preview identified both accounts and the card payment, and posting reported four imported and zero errors. Reposting converted content reported zero imported and four skipped; this was not a renamed-file test. Independent SQL found five postings, a ₹760 bank balance from ₹1,000 opening balance, a ₹0 card balance, and reciprocal ±₹40 transfer legs across accounts. `node /tmp/artha-xlsx-acceptance/run.cjs` exited 0; `/tmp/artha-xlsx-acceptance/api.log` and `/tmp/artha-xlsx-acceptance/sql.log` contain evidence.

An initial Playwright upload attempt failed after 240 seconds waiting for the upload input on an “Unable to connect” page. After the development routes were warmed, a retry using the normal service worker passed: the browser review displayed the ₹240 bank decrease, posted the workbook, confirmed ₹760 bank and ₹0 card balances, and re-uploaded the workbook under a different filename with zero imported and unchanged balances. Command: `cd e2e && ./node_modules/.bin/playwright test --config /tmp/artha-xlsx-acceptance/playwright.config.cjs --project='' --timeout=150000`; `/tmp/artha-xlsx-acceptance/browser-retry2.log` reports one pass in 48.2 s; screenshot `e2e/test-results/import-xlsx-mixed-review.png`. This is one Chromium journey on the development stack. Invalid-row cases, failed-batch atomicity, mobile and production-image behavior remain unverified.

## Independent synthetic recovery rehearsal

**VERIFIED, scoped to development-target stacks:** `scripts/beta-recovery-rehearsal.mjs` seed, source manifest, tenant isolation, encrypted export, target restore, target manifest and compare completed successfully between `artha-final-synthetic` and `artha-recovery-target`, with separate PostgreSQL volumes. Before registration the target had zero users, accounts and transactions. The matching manifests contained two accounts, six postings, one attachment, budget and monthly category data; restore reported 15 rows and zero skipped attachments. Independent target SQL checked ₹809 bank and ₹0 card balances and reciprocal, equal-and-opposite transfer legs. The 2,912-byte export carried the `ARBE` envelope marker and restored using the configured synthetic password. Exact commands and artifact hash: `/tmp/artha-recovery-run-eXhmb3/RESULTS.md` (private synthetic evidence directory).

RLS was off. This does not prove off-host or fresh-host recovery, production-image behavior, PostgreSQL RLS, or an independent cryptographic audit. Target emptiness was checked for users, accounts and transactions, not every table.

## Synthetic API smoke and restart

A clean `git archive` of the baseline was built using an isolated E2E Compose project, `artha-final-synthetic`, with frontend and backend ports bound to loopback and a dedicated PostgreSQL volume. The `release-smoke.mjs` seed ran against `http://127.0.0.1:3001`, with `SMOKE_STATE=/tmp/artha-final-synthetic-smoke-state.json`. The background monitor lost capture during restart, so its full output is unavailable. The state file was written at 04:25:17 UTC, before PostgreSQL and frontend started at 04:25:21 and backend at 04:25:30 on 2026-12-07, as shown by file metadata and `docker inspect`.

After all three containers reported healthy, `SMOKE_STATE=/tmp/artha-final-synthetic-smoke-state.json node scripts/release-smoke.mjs verify http://127.0.0.1:3001` exited 0. Log: `/tmp/artha-synthetic-smoke-verify.log`. The API checks confirmed the synthetic account balance and edited transaction persisted, the deleted transaction remained absent, anonymous requests were rejected, and a second user could not access the first user's records. This is API-level evidence on the baseline's development-target image, not a browser journey, a production image, or verification of the later working-tree changes.

## Browser attempt

On `http://localhost:3001`, Chromium submitted the synthetic user's login form (HTTP 201) and reached the desktop dashboard. Screenshots and the browser diagnostics are recorded in `DESIGN_AUDIT.md`. Subsequent route attempts returned 503 or timed out. A follow-up reproduced a service-worker-generated 503 after its 10-second network timeout; slow development compilation is a supported trigger, not proof of production behavior. No transaction journey, physical-device test, or complete accessibility review was performed. This is a development-server result, not a production-image browser pass.

## Outstanding gates

**BLOCKED / unverified:** Remaining browser journeys, mixed-account XLSX posting and atomicity, SQL reconciliation of persisted synthetic balances, complete backend and frontend suites, full accessibility and mobile review, production/off-host backup recovery, and RLS-enforced recovery. Backup crypto and restore-plan unit tests do not substitute for a recovery rehearsal. No real workbook or financial data was imported.

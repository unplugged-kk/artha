# Artha v1 — feature acceptance matrix

Baseline: `release/personal-beta-2026-11-2x` @ `15520e7997086acd13c041beff38e09313f111ac`
(30 ahead / 0 behind `origin/main` `ef58487e5`). See `BASELINE.md`.

Inventory is from the tree itself: `backend/src` (67 controllers, 673 unit spec
files, 197 migrations), `frontend/src` (885 test files), `e2e/tests` (44 Playwright
specs, 200 `test(` cases), `backend/test/integration` (53 suites).

## How to read the Status column

Two independent questions are answered here and must not be conflated:

* **Implementation** — does the feature exist in this SHA?
* **Evidence** — has it been *executed* on this SHA?

The mission's verdict vocabulary is used strictly. `CODE VERIFIED` means the code
path was read and the spec/integration test exists in the tree; it does **not** mean
the test passed. On this baseline only the four rows in §A were executed.

Nothing in this document is a browser journey result. No browser journey has been
run on `15520e799` (see `E2E_RESULTS.md`), and no import touched a real workbook.

## A. Executed evidence (the only rows with runtime proof)

| Feature | Command | Result | Status |
|---|---|---|---|
| Financial unit/service logic (import reader, CSV parser, ledger-balance SQL, budget spending, backup crypto, restore plan) | focused Jest run, 6 suites | 257 passed, 0 failed (`/tmp/artha-financial-focused.log`) | VERIFIED |
| Import + transfer + reconciliation services | Jest run, 4 suites | 299 passed, 0 failed (`/tmp/artha-financial-services.log`) | VERIFIED |
| RLS integration, disposable PostgreSQL 16 containers | serial `node --max-old-space-size=<mb> node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --silent --runTestsByPath test/integration/<suite>.integration.spec.ts` | `rls-harness` 14, `rls-enforcement` 35, `runtime-role` 27, `rls-enable` 17 — **93 passed, 0 failed** across 4 suites. Enable ran 14.665 s on a 3072 MB heap with ts-jest `isolatedModules` and `diagnostics: false`, i.e. **no type-check**; its earlier kill and 1536 MB OOM remain history. Harness syncs entities + selective RLS SQL, so not production migrations/roles | VERIFIED (93) — migrations, deployed roles and a live `enforce` runtime unverified |
| Schema replay / migration drift | `scripts/verify-schema.sh` | exit 0; ephemeral `postgres:16-alpine`; per retained migration, replayed twice over `schema.sql`, dump vs dump diff clean ("every retained migration is a no-op when replayed on top of schema.sql") | VERIFIED — replay/drift only; not an upgrade path from arbitrary old databases |
| Frontend production-dependency audit | `cd frontend && npm audit --omit=dev --audit-level=high` | 0 vulnerabilities, exit 0 (installed `dompurify` 3.5.1) | VERIFIED |
| Frontend production build | `next build` | ✓ Compiled successfully in 7.3 min | VERIFIED |
| PDF export tests (4 files, `jspdf` mocked) | vitest on `pdf-export*.test.ts`, `pdf-fonts.test.ts` | 34 passed | VERIFIED |
| Frontend full unit suite | `vitest run` | stopped deliberately after ~28 min with **no verdict**; 5.3 kB of output against 885 test files, no failure established | BLOCKED (interrupted, no verdict) |
| Backend build | `npm run build` (`nest build`) | passed; `dist/main.js` 05:11:52 | VERIFIED |
| Net-worth spec with working-tree fix | `npx jest src/net-worth/net-worth.service.spec.ts --runInBand` | 130 passed / 130, 84.4 s; regression cases failed before the fix | VERIFIED (unit) |
| Yahoo Finance timezone slice | isolated transpilation, three zones | 179 passed each under UTC / Asia/Kolkata / America/Los_Angeles; the two LA `getDay()` failures are fixed in the working tree | VERIFIED (unit) |
| 27 financial integration tests on a real PostgreSQL 16 container (tmpfs, random loopback port) | serial `jest --config ./test/jest-e2e.json --runInBand --runTestsByPath test/integration/<suite>.integration.spec.ts`, `DATABASE_*` bound to that container only | **27 passed, 0 failed**: import-source-accounts 11, transactions 7, transfers 5, balance-delta-recompute 1, budget-split-transfer-spending 3 (`/tmp/artha-pg-<suite>.log`). CSV shaped as XLSX-reader output, **not** an uploaded workbook; schema built from entities, **not** migrations | VERIFIED (service/DB layer) |
| Net-worth date boundaries across server timezones | `cd backend && TZ=UTC npx jest src/net-worth/net-worth.service.spec.ts -t "date boundaries across server timezones" --runInBand --silent` | 3 passed / 119 skipped, exit 0, 126 s (`/tmp/release-docs-tz-spec.log`) | VERIFIED |
| Backup/restore integration (`backup-restore.integration.spec.ts`) | integration suite against isolated tmpfs `postgres:16-alpine` | 21 passed, 124.77 s (`/tmp/artha-recovery-isolated-test.log`); same-DB synthetic users | PARTIALLY VERIFIED |
| Independent synthetic recovery rehearsal (`scripts/beta-recovery-rehearsal.mjs`) | source `artha-final-synthetic` → target `artha-recovery-target`, separate PostgreSQL containers **and** named volumes, all healthy | all 7 subcommands passed; manifests identical (2 accounts, 6 postings, 1 attachment + budget/monthly categories); 2,912-byte `ARBE` export restored with 15 rows and 0 skipped attachments; target SQL confirms bank INR 809 / card INR 0 and reciprocal transfer legs. `/tmp/artha-recovery-run-eXhmb3/RESULTS.md` | VERIFIED — development stack, RLS off; no off-host, fresh-host or cryptography audit |
| CSRF guard | guard suite | 22 passed (`SECURITY_RESULTS.md`) | VERIFIED |

| Synthetic API smoke, seed phase | `SMOKE_STATE=/tmp/artha-final-synthetic-smoke-state.json node scripts/release-smoke.mjs seed http://127.0.0.1:3001` | state written 04:25:17 UTC; **seed output lost** when the monitor dropped capture, so the effect is inferred from the state file | PARTIALLY VERIFIED |
| Synthetic API smoke, verify phase after restart | `SMOKE_STATE=/tmp/artha-final-synthetic-smoke-state.json node scripts/release-smoke.mjs verify http://127.0.0.1:3001` | exit 0, 12/12 PASS — balance `666.91` persisted, edit kept, delete absent, anon `401`, cross-user `404`s (`/tmp/artha-synthetic-smoke-verify.log`) | VERIFIED (API level) |

A broader combined unit run terminated on a JS heap OOM, so **there is no
full-suite pass on this SHA** (`E2E_RESULTS.md`).

## B. Matrix

| # | Feature | Existing implementation | Required change | E2E test (present / executed) | Status |
|---|---|---|---|---|---|
| 1 | Local authentication (email+password, JWT cookie) | `backend/src/auth`, refresh-token rotation with reuse detection, trusted-device cookie, step-up module | None for pilot. Turn registration off after household account creation | `e2e/tests/auth.spec.ts` (5), `security.spec.ts` (6), `security-detail.spec.ts` (10) / not executed | CODE VERIFIED |
| 2 | 2FA / trusted devices | `backend/src/auth` trusted-device + step-up | Verify 2FA enable→challenge→trusted-device skip path | covered inside `security-detail.spec.ts` / not executed | CODE VERIFIED |
| 3 | OIDC / Auth0 sign-in | `backend/src/auth/oidc`, `auth/identities`, migration `20261118085649_user_identities.sql`; disabled unless configured (`oidc.service.ts:83`) | Commit the uncommitted integration-spec patch; resolve `functions 95%` coverage gate; four owner-only browser journeys | no dedicated e2e spec / not executed | BLOCKED (checks red, journeys untested) |
| 4 | Access control / RLS | `database/` RLS policies; `rls-enable`, `rls-enforcement`, `rls-harness` integration; `RLS_MODE` default `off` (`docker-compose.prod.yml:47`) | Decide `enforce` for the private install or record the accepted residual risk; confirm policies on migration-built schema with deployed roles | 93 RLS integration tests pass (14/35/27/17); `authorization.spec.ts` (1) unexecuted | PARTIALLY VERIFIED — policy mechanics tested, `off`-by-default runtime open |
| 5 | Dashboard | `frontend/src/app`, dashboard widgets with co-located `.test.tsx` | None | route smoke in `artha-foundation.spec.ts` (7) / not executed | CODE VERIFIED |
| 6 | Accounts (bank/cash/wallet/credit card, currencies) | `backend/src/accounts` + `account-export.service.ts` | None | `accounts.spec.ts` (5), `multi-currency.spec.ts` (3), `currencies.spec.ts` (6) / not executed | CODE VERIFIED |
| 7 | Opening and current balances | balance recompute + `balance-delta-recompute` integration | None | inside `accounts.spec.ts` / not executed | CODE VERIFIED |
| 8 | Transactions CRUD, search, history | `backend/src/transactions` (`transactions.service`, `transaction-analytics`, `joint-register`) | None | `transactions.spec.ts` (6) / not executed | CODE VERIFIED |
| 9 | Void / reversal handling | `VOID` status on the transaction status enum; void excluded from summaries in analytics/ledger | Re-verify the void→summary invariant against a persisted ledger | not isolated in e2e / not executed | CODE VERIFIED |
| 10 | Splits | `transaction-split.service`, `transaction_splits` with tags/parent (migrations) | None | split form in `transactions.spec.ts` unexecuted; split spending proven by 3 `budget-split-transfer-spending` DB tests | PARTIALLY VERIFIED |
| 11 | Transfers (both legs) | `transaction-transfer.service`, `cross-owner-transfers` and `transfers` integration | None | `bills`/`accounts` journeys, `transfers` integration / not executed | CODE VERIFIED |
| 12 | Categories | `backend/src/categories` | None | `categories.spec.ts` (5), `category-detail.spec.ts` (8) / not executed | CODE VERIFIED |
| 13 | Payees | `backend/src/payees`, `payee-lookup-quota` integration | None | `payees.spec.ts` (5), `payee-detail.spec.ts` (8) / not executed | CODE VERIFIED |
| 14 | Tags | `backend/src/tags` | None | `tags.spec.ts` (5) / not executed | CODE VERIFIED |
| 15 | Rules (auto-categorisation) | `backend/src/rules` | None | `rules.spec.ts` (5) / not executed | CODE VERIFIED |
| 16 | Attachments | `backend/src/attachments` (controller, mime util, orphan sweeper), `attachment-scan-pair` + `attachment-late-write` integration | Confirm upload size/mime limits for the private host | `attachments.spec.ts` (4) / not executed | CODE VERIFIED |
| 17 | Recurring / scheduled transactions | `backend/src/scheduled-transactions`, `scheduled-*` integration suites | None | `bills.spec.ts` (7), `bills-filter.spec.ts` (2) / not executed | CODE VERIFIED |
| 18 | CSV import | `backend/src/import` (`csv-parser`) | None | `import.spec.ts` (5) not executed; CSV parsing exercised inside the 11 `import-source-accounts` DB tests | VERIFIED (unit + DB service layer) |
| 19 | XLSX / mixed-account import | `xlsx-import.service`, `xlsx-sheet-reader.util`, `import-regular-processor`, `import-source-accounts` integration | Still needed: invalid-row handling, failed-batch atomicity, mobile widths, and posting against **migrations** rather than entity-built schema | real `.xlsx` passed **both** layers. API: sheets→to-csv→headers→parse→overlaps→post, imported 4 / errors 0, replay 0/4 skipped; SQL 5 postings, bank 760, card 0, ±40 reciprocal. Browser: one Chromium journey — review showed INR 240 decrease, posted, UI confirmed ₹760/₹0, a renamed identical workbook imported 0 with unchanged balances, reload agreed (1 passed, 48.2 s; `browser-retry2.log`, screenshot `e2e/test-results/import-xlsx-mixed-review.png`) | PARTIALLY VERIFIED — API + one browser journey; edge cases and migrations open |
| 20 | Duplicate / overlap detection | `import-identity.util.ts` — SHA-256 identity hash, unique per account | The changed-file / review-required path is still unproven | API replay: **imported 0 / skipped 4**; browser: **rename-and-reupload imported 0** with balances unchanged. `overlaps` was `[]` before the first post. 11 DB tests cover retries | PARTIALLY VERIFIED |
| 21 | MS Money / MNY import | `mny-import`, `mny-staging`, `mny-import-job` integration | None | `import-mny.spec.ts` (4) / not executed | CODE VERIFIED |
| 22 | SMS intake / share target | `backend/src/import` (sms), mobile share flows | Not required for v1 daily use | `sms-intake.spec.ts` (2), `share-target.spec.ts` (5) / not executed | DEFERRED |
| 23 | Reconciliation | `transaction-reconciliation.service` (system vs statement difference, stale markers) | Still no DB-level or UI reconciliation run | `reconciliation.spec.ts` (4) unexecuted; not among the 27 DB tests | VERIFIED (unit only) |
| 24 | Budgets | `backend/src/budgets`, `budget-spending.util`, `budget-split-transfer-spending` integration | Refund handling still needs DB-level proof | 3 `budget-split-transfer-spending` DB tests passed (split and transfer exclusion, actual vs budget); `budgets.spec.ts` (4) unexecuted | PARTIALLY VERIFIED |
| 25 | Goals | `backend/src/goals` (`goals.service`, `utils/goal-calculator.util`, controller), `frontend/src/app/goals/page.tsx`; unit specs exist, no dedicated E2E file | Add a dedicated journey; only a route smoke exists | only `/goals` route smoke at `artha-foundation.spec.ts:30` / not executed | CODE VERIFIED |
| 26 | Reports (built-in) | `backend/src/built-in-reports` controller: spending by category/payee, income by source, monthly trend, income vs expenses, cash flow, YoY, weekend vs weekday | None | `reports.spec.ts` (8) / not executed | CODE VERIFIED |
| 27 | Securities / holdings / watchlists | `backend/src/securities` (holdings, investment-transactions, portfolio, securities, performance-comparison controllers), `watchlists` | None | `securities.spec.ts` (6), `investments.spec.ts` (6), `watchlists.spec.ts` (4) / not executed | CODE VERIFIED |
| 28 | Mutual funds / AMFI NAV | `amfi-nav.service.ts` implements the quote-provider interface; `provider-health` integration | Display provider + valuation timestamp in UI (verify) | `fund-comparison.spec.ts` (9), `fund-rolling-returns.spec.ts` (3) / not executed | CODE VERIFIED |
| 29 | Investment P&L / cost basis / XIRR | `investment-reports`, `gem-strategy`, `investment-account-consolidation` integration; XIRR implemented in `securities/xirr.util.ts` and consumed by `portfolio-calculation.service.ts` / `portfolio.service.ts` | None | `gem-strategy.spec.ts` (5), `investment-account-consolidation.spec.ts` (7) / not executed | CODE VERIFIED |
| 30 | Asset allocation | No dedicated module or endpoint: no `allocation` symbol exists in a securities/investment service (`grep -rli allocation backend/src` hits only unrelated code such as budget allocation) | Define scope or keep out of v1 | 0 e2e, 0 integration | DEFERRED |
| 31 | Net worth | `backend/src/net-worth` service/spec; UI in dashboard | Five default `endDate` sites still derive the day from UTC (`net-worth.service.ts:553, :591`, `:781`, `:1130`, `:1463`; `toDateString` `:2622`, `:2627`); PR #43 changed only the start bound (`:549`) and enumeration (`:1827`). One probe returned an inconsistent result (below); the rest share the expression but were never probed individually. Intended semantics (request timezone vs server timezone vs UTC) are undocumented and under investigation — do not assign a fix until they are decided | **no e2e, no integration suite.** Probed: system time `2026-12-31T20:00:00Z` + `TZ=Asia/Kolkata` ⇒ `getLlmHistory` start `2026-01-01`, end `2026-12-31` (bounds on different clocks). TZ slice: UTC 431 pass, Kolkata 431 pass, Los_Angeles 429 pass / 2 fail at `securities/yahoo-finance.service.spec.ts:1299` | PARTIALLY VERIFIED — inconsistency observed; the working-tree edit (`todayYMD()`) now passes 130/130 of its spec and builds, but has **no** DB, browser or image verification, and the clean images predate it |
| 32 | Loans / amortization / scenarios | `loan-rate-changes`, `loan-scenarios`, `scheduled-loan-*` integration | None | inside `bills`/reports journeys / not executed | CODE VERIFIED |
| 33 | Tax (India) | `backend/src/tax-india` calculators only — no HTTP controller; reachable through `mcp/tools/india-tax.tool.ts` and `ai/query/tool-executor.service.ts` | Deferred by definition; do not surface as a UI feature | 0 e2e (itest references calculators) | DEFERRED |
| 34 | AI assistant / MCP | `backend/src/ai` (status/configs/usage, tool executor), `backend/src/mcp` HTTP controller (`@Post`, `@Get`) | Not on the v1 critical path | `gem-strategy`/`coach` integration / not executed | DEFERRED |
| 35 | Settings | `backend/src/users`, settings UI | None | `settings.spec.ts` (6) / not executed | CODE VERIFIED |
| 36 | Multi-currency / FX | `backend/src/currencies`, `fx-fee-summary`, `scheduled-investment-split-fx` integration | None | `multi-currency.spec.ts` (3), `currencies.spec.ts` (6) / not executed | CODE VERIFIED |
| 37 | Backup | `backend/src/backup`, encrypted-backup path gated on a stored login password (`backup-encryption.service.ts:47-62`) | Make encryption deterministic for the private host; define an off-host target | `backup.spec.ts` (3) unexecuted; integration 21 tests passed (same-DB); encrypted export produced and restored in the independent rehearsal | PARTIALLY VERIFIED — on-host proven, off-host not |
| 38 | Restore | restore plan + refusal guards; `backup-restore.integration.spec.ts` | Restore into a separate host and with RLS `enforce`; audit the cryptography rather than infer it from a successful password restore | rehearsal executed against a separate application + PostgreSQL target: manifests match, target-side SQL agrees, source untouched | VERIFIED — development stack, RLS off, same host |
| 39 | Export | `accounts/account-export.service.ts`; export covered in `backup.spec.ts` | None | `backup.spec.ts` (3) / not executed | CODE VERIFIED |
| 40 | Data sharing / delegation / emergency access | `backend/src/delegation`, `emergency-access`, `joint-accounts`, `cross-owner-transfers` integration | None | `delegation.spec.ts` (3), `emergency-access.spec.ts` (1), `joint-accounts.spec.ts` (2) / not executed | CODE VERIFIED |
| 41 | Notifications / push | `notification-center`, `push`, `push-chart-token` integration | Not required for v1 | `error-states.spec.ts` (2) only | DEFERRED |
| 42 | Admin / action history / danger zone | `backend/src/admin`, `action-history`, `zz-danger-zone.spec.ts` (1) | None | `admin.spec.ts` (2), `action-history.spec.ts` (1) / not executed | CODE VERIFIED |
| 43 | Mobile-width usability | `mobile.spec.ts` (3) | Run at phone width; not physical devices | present / not executed | CODE VERIFIED |
| 44 | Accessibility | frontend a11y assertions inside component tests (885 files) | No standalone axe journey | inside unit layer only | PARTIALLY VERIFIED |
| 45 | Private HTTPS access (Cloudflare) | `docker-compose.cloudflare.yml` overlay sets `CLOUDFLARE`-style client-IP header and removes published ports | Owner account/domain decision, Tunnel + Access | none | BLOCKED |

## C. Coverage gaps this inventory exposes

1. **No net-worth integration suite and no net-worth E2E spec**, for a figure the
   owner will look at daily. It is also the feature with the default-date risk in
   row 31: one probe showed two bounds resolved against different clocks, but until
   the intended timezone semantics are written down that is an inconsistency in
   search of a specification, not a stated bug. What is missing is not another test
   of current behaviour but the decision itself — request timezone, server timezone
   and UTC are three different answers and only one of them can be intended.
2. **Goal creation is not journey-tested** — one route smoke only.
3. **Asset allocation** has no backend module of its own and no test at any layer.
4. **Backup encryption is opportunistic**, so "encrypted backup" is not yet a
   property the product guarantees.
5. **RLS is off by default**, so the 93 passing RLS integration tests describe what
   the policies *can* do on an entity-synchronised schema with harness-applied SQL —
   not what the shipped migrations and the default-off runtime actually do. The
   `rls-enable` suite now passes, but with ts-jest isolated transpilation and no
   type-check, so it also tells you nothing about type correctness in that path.

## D. Local stack state as of 2026-12-07 04:33 UTC

All three containers of the isolated project `artha-final-synthetic` are
`running`/`healthy` with `restarts=0` (backend started 04:25:30.874Z, frontend
04:25:21.083Z, postgres 04:25:21.095Z); `/api/v1/health/live` answers **200**, the
frontend **307**. An earlier reading of this same stack showed backend health at
`starting` with reset connections while `nest build` was still running — that was
the startup window and is superseded.

After the restart, `release-smoke.mjs verify` passed 12/12 API checks with the state
file written at 04:25:17, *before* the restarted containers started, so the data
genuinely survived a restart. Details in `E2E_RESULTS.md`.

This promotes none of §B: it is API-level evidence from E2E development-target
images, taken before the uncommitted working-tree changes, with no browser journey
driven.

Separately, 27 integration tests passed against a disposable PostgreSQL 16 container
(§A), which is genuine database-level ledger evidence — but at the service layer,
with CSV shaped as XLSX-reader output and entity-built schema, so it is not an import
journey and says nothing about production migrations.

Two further boundary facts. **Browser:** a session reached the login form and the
dashboard (net worth rendered ₹667.00) at 1440 px; `/accounts`, `/transactions`,
`/import`, `/reconcile`, `/budgets`, `/investments`, `/reports`, `/reports/net-worth`,
`/settings` returned **503 "Unable to connect"**, as did every route at 390 px, and
one retry timed out on `/login`; `/import` later returned 200. Three screens loaded;
no journey is verified. The 503 cause is now partly identified: the registered
service worker returns its offline response after a fixed ~10 s timeout —
`/transactions` observed 503 in 10.24 s with `fromServiceWorker: true`, and an
unchanged-worker reproduction against a deliberately delayed origin produced the
same 503 at 10.2 s while the origin went on to return 200. Development route
compilation of 2.7–3.6 min is the plausible trigger. This is a development-stack
behaviour; production was never measured.
**Images:** the clean synthetic images were built before the `dompurify` bump and the
net-worth edit, so nothing above was observed against the current working tree.
**Schema:** replay is clean — every retained migration is a no-op on top of
`database/schema.sql`, replayed twice, in an ephemeral PostgreSQL 16 container. This
is drift control for the shipped migration set; it does not demonstrate an upgrade
from any particular previously deployed database, and the 27 financial integration
tests still build schema from entities, so nothing yet proves financial behaviour on
a migration-built schema.

**Import, API and one browser journey:** an actual synthetic mixed-account `.xlsx`
passed the full API path at 05:18–05:19 UTC — header at row 4, both accounts and the
transfer detected in preview, 4 imported / 0 errors, replay 0 imported / 4 skipped,
and independent SQL showing 5 postings with bank ₹760, card ₹0 and reciprocal ±₹40
legs. At 05:29 UTC the same journey passed **in Chromium**: review displayed the
INR 240 decrease, posting succeeded, the UI confirmed ₹760 / ₹0, a renamed-identical
workbook imported 0 with unchanged balances, and a reload agreed (1 passed, 48.2 s,
`/tmp/artha-xlsx-acceptance/browser-retry2.log`). An earlier browser attempt failed at
240 s on an "Unable to connect" page while dev routes were cold; it passed on retry
after warm-up with the normal service worker.

What is still open for this feature: invalid-row handling, failed-batch atomicity,
mobile widths, production images, and any schema built by migrations rather than
entities.

**Frontend suite:** `vitest run` over the whole frontend was stopped after ~28 min
without a verdict (5.3 kB of output against 885 test files). That is interrupted, not
failed — no failing assertion was established — so no claim of a green frontend suite
exists either way; only targeted slices (34 PDF tests, plus net-worth 130 and Yahoo
179×3 on the backend) have passed.

## E. What this matrix does not tell you

Presence of a spec is not a pass. Every `CODE VERIFIED` row above needs execution
on this SHA before it can become `VERIFIED`, and every E2E row needs a browser run
against a live stack that has not yet been started on this baseline.

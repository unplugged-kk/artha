# Feature test coverage

Mapped at commit `e5c88944c93d2fae40ba05c853dd947b1769dc66` on 2026-12-07. Built by reading the actual routes, controllers, entities, specs and Playwright files on this checkout.

**Two different claims appear below and are never merged:**

- **Existence** — the screen, endpoint, entity and test file exist and I read the mapping. That is `CODE VERIFIED`.
- **Executed evidence** — a run produced a log, scoped to the exact source revision and environment in `TEST_RESULTS.md` and `E2E_RESULTS.md`. Several runs predate this commit or used the older baseline image; they do not prove this exact candidate was tested end-to-end.

Nothing here says a feature is complete. A row can have unit, integration and browser tests that all exist and still be `BLOCKED`, because a required acceptance rule was never executed. Missing mappings are `BLOCKED`, not blank.

## Scale of the estate (counted, not estimated)

| Layer | Count | Where |
|---|---:|---|
| Backend unit specs | 673 | `backend/src/**/*.spec.ts` |
| PostgreSQL integration suites | 54 | `backend/test/integration/*.integration.spec.ts` |
| Legacy API e2e suites | 5 | `backend/test/*.e2e-spec.ts` |
| Frontend test files | 884 | `frontend/src/**/*.test.ts(x)` (594 `.tsx`, 290 `.ts`) |
| Playwright specs | 45 (`202` `test()` calls) | `e2e/tests/*.spec.ts`, `e2e/push/*.spec.ts` |
| App routes | 56 | `frontend/src/app/**/page.tsx` |
| Nest controllers / route handlers | 67 / 517 | `backend/src/**/*.controller.ts` |
| Entities | 84 | `backend/src/**/*.entity.ts` |

Previous scoped evidence includes 556 focused backend unit/service tests, 27 financial PostgreSQL integration tests, 21 backup/restore tests, isolated RLS tests, schema replay, local builds, and one XLSX Playwright journey. The OIDC and golden fixture tests were reported on the local candidate; their exact test environment must be checked separately. See `docs/final-release/TEST_RESULTS.md` and `docs/final-release/E2E_RESULTS.md` for revision, commands and limitations; a prior-baseline test or image is not an end-to-end test of this candidate.

## A. Authentication and user management

| Feature | UI | API | Entity | Unit | Integration | Browser | Financial rule | Status |
|---|---|---|---|---|---|---|---|---|
| Registration | `/register` | `POST /auth/register` | `User` | `auth.service.spec.ts`, `register/page.test.tsx` | — | `auth.spec.ts` | — | CODE VERIFIED |
| Login / logout / session expiry | `/login`, `/change-password` | `POST /auth/login`, `/auth/logout`, `/auth/refresh` | `RefreshToken` | `auth/*.spec.ts` | `logout-revoke-failpoint` | `auth.spec.ts` | — | CODE VERIFIED |
| 2FA, trusted devices, backup codes | `/setup-2fa`, `/settings` | `/auth/2fa/*`, `/auth/2fa/trusted-devices` | `TrustedDevice` | `auth/2fa*.spec.ts` | — | `security.spec.ts` (3 tests) | — | CODE VERIFIED |
| Password reset / email verify | `/forgot-password`, `/reset-password`, `/verify-email` | `/auth/forgot-password`, `/reset-password`, `/verify-email` | — | page tests exist | — | `security.spec.ts` (rejects missing/invalid token) | — | PARTIALLY VERIFIED — no happy-path reset in a browser |
| OIDC / OAuth login, linking, unlinking | `/auth/callback` | `/auth/oidc*`, `/auth/identities` | `UserIdentity` | `oidc*.spec.ts` | `oidc-identities` **21 executed, passed** | **none** | — | PARTIALLY VERIFIED — 4 owner-only browser journeys untested (PR #42) |
| Authorization / user isolation | — | every scoped route | — | `jest-config.guard`, `scoped-db` specs | `security-cross-user-isolation`, `cross-owner-transfers`, `security-transfer` | `authorization.spec.ts` (unauthenticated redirect only) | — | CODE VERIFIED |
| Delegation / shared access | `/settings/shared-access` | `/delegation` | `AccountDelegate`, `AccountDelegateGrant` | `delegation/*.spec.ts` | `joint-accounts`, `cross-owner-transfers` | `delegation.spec.ts` (3) | transfer legs must survive unshare | PARTIALLY VERIFIED |
| Emergency access | `/settings/emergency-access`, `/emergency-access/claim` | `/emergency-access` | `EmergencyAccessContact` | controller specs | `emergency-access-grant-cycles` | `emergency-access.spec.ts` (render only); claim route **unmapped** | — | BLOCKED — claim route has no browser test |
| Personal access tokens | settings | `/auth/tokens` | `PersonalAccessToken` | specs exist | — | none | — | CODE VERIFIED |

## B. Accounts

| Feature | UI | API | Entity | Unit | Integration | Browser | Status |
|---|---|---|---|---|---|---|---|
| Create / edit | `/accounts`, `/accounts/[id]` | `POST /accounts`, `PATCH /accounts/:id` | `Account` | `accounts.service.spec.ts`, `accounts/page.test.tsx` | `golden-financial-fixture` | `accounts.spec.ts` (create/edit, rejects empty name) | CODE VERIFIED |
| Close / reopen | `/accounts` | `POST /accounts/:id/reopen` | `Account` | `accounts.controller.spec.ts` | — | `investment-account-consolidation.spec.ts` (close+reopen one row) | PARTIALLY VERIFIED — non-investment reopen only in unit |
| Opening balance | `/accounts/[id]` | account create/update DTO | `Account` | unit | `golden-financial-fixture` (₹1,000 opening → ₹760 after ledger) | API-only acceptance (see H) | PARTIALLY VERIFIED |
| Current / historical balance | dashboard, `/accounts/[id]` | `/accounts/daily-balances`, `/balances-as-of`, `/summary`, `/:id/balance` | `Account` | `balance-forecast*.spec.ts` | `balance-delta-recompute` **1 executed, passed** | none directly | PARTIALLY VERIFIED — SQL-checked for one fixture |
| Account types / currency | `/accounts`, `/currencies` | same | `Account`, `Currency` | `currencies/*.spec.ts` | `fx-fee-summary`, `multi-currency` (browser only) | `multi-currency.spec.ts` (3) | PARTIALLY VERIFIED |
| Credit card statement cycle | `/accounts/[id]` (credit-card-detail) | statement fields on account; `/accounts/:id` | `Account.statementDueDay/SettlementDay` | `statement-cycle.service.spec.ts`, `statement-cycle.util.spec.ts`, `CreditCardDetailView.test.tsx`, `StatementPanel.test.tsx` | only inside `golden-financial-fixture` | **none** | BLOCKED — no browser or dedicated integration test for cycle/payment allocation |

## C. Transactions

| Feature | UI | API | Entity | Unit | Integration | Browser | Status |
|---|---|---|---|---|---|---|---|
| Create income / expense | `/transactions` | `POST /transactions` | `Transaction` | `transactions.service.spec.ts` | `transactions` **7 executed, passed** | `transactions.spec.ts` (2 of 6) | PARTIALLY VERIFIED |
| Edit | `/transactions` | `PATCH /transactions/:id` | `Transaction` | unit | `golden-financial-fixture` (edit replaces amount on the same row) | `transactions.spec.ts` | PARTIALLY VERIFIED |
| Delete / void | `/transactions` | `DELETE /transactions/:id`, `PATCH /transactions/:id/status` | `Transaction.status` | `transaction-status-cycle.test.ts`, `TransactionList.test.tsx` | `golden-financial-fixture` asserts `VOID` row and voided-exclusion | **none** (no browser void) | BLOCKED — void has no browser journey |
| Split transactions | in-form split tab, `SplitEditor` | `POST /transactions/:id/splits` | `TransactionSplit` | `transaction-split.service.spec.ts`, `SplitEditor.test.tsx` | `budget-split-transfer-spending` (3, passed) | **none** (only a comment mentions the split tab) | BLOCKED — no browser split journey |
| Search / filter / pagination / date | `/transactions` | `GET /transactions` (`filter-options`, `grouped-totals`) | — | `transaction-search*.spec.ts` | — | `transactions.spec.ts` (list) | CODE VERIFIED |
| Category / payee mapping | `/transactions` | same | `Category`, `Payee` | `categorization-suggest`, unit specs | `payee-lookup-quota` | `categories.spec.ts`, `payees.spec.ts` | CODE VERIFIED |
| Attachments | transaction dialog | `/transactions/:id/attachments` | `TransactionAttachment`, `AttachmentBlob` | 43 spec files | `attachment-late-write`, `attachment-scan-pair` | `attachments.spec.ts` (4) | PARTIALLY VERIFIED |
| Bulk update / action history | `/transactions` | `/transactions/bulk-update`, `/action-history` | — | `transaction-bulk-update.service.spec.ts` | `action-history-actor` | `action-history.spec.ts` (1) | CODE VERIFIED |
| Recurring (bills) | `/bills`, `/reminders` | `/scheduled-transactions` | `ScheduledTransaction` (+overrides, postings) | 13 spec files | `scheduled-investment-split-fx`, `scheduled-loan-*` | `bills.spec.ts` (7), `bills-filter.spec.ts` (2) | PARTIALLY VERIFIED |

## D. Transfers

| Feature | UI | API | Entity | Unit | Integration | Browser | Status |
|---|---|---|---|---|---|---|---|
| Internal transfer, two legs | `/transactions` (transfer tab) | `POST /transactions/transfer` | `Transaction.linkedTransactionId` | `transaction-transfer.service.spec.ts`, `transfer-payee-stamp.guard.spec.ts` | `transfers` **5 executed, passed**; `golden-financial-fixture` asserts reciprocal equal-and-opposite legs on distinct accounts | `transactions.spec.ts` (1) | VERIFIED, scoped — two-leg invariant checked in SQL |
| Transfer edit / reversal | `/transactions` | `PATCH /transactions/:id/transfer`, `DELETE /transactions/:id/transfer` | same | unit | — | **none** | BLOCKED |
| No false income / expense | reports | — | — | `budget-spending.util.spec.ts` | `budget-split-transfer-spending` | — | PARTIALLY VERIFIED |

## E. Credit cards

| Feature | UI | API | Entity | Unit | Integration | Browser | Status |
|---|---|---|---|---|---|---|---|
| Card balance / outstanding / utilization | dashboard widgets, `/accounts/[id]` | `/accounts/:id/balance` | `Account` | `CreditUtilization*.test.tsx`, `CreditCardSummaryCards.test.tsx` | `golden-financial-fixture` (card ₹0) | **none** | BLOCKED |
| Statement cycle / payment allocation / partial payment | `StatementPanel`, `PaymentSetupDialog` | account fields | `Account` | component tests only | **none** | **none** | BLOCKED — no cycle or allocation test at DB or browser level |
| No double counting | — | — | — | — | `golden-financial-fixture` (transfer legs distinct) | — | PARTIALLY VERIFIED |

## F. Budgets

| Feature | UI | API | Entity | Unit | Integration | Browser | Status |
|---|---|---|---|---|---|---|---|
| Create / edit / category allocation | `/budgets`, `/budgets/create`, `/budgets/[id]/edit` | `POST/PATCH /budgets`, `/budgets/:id/categories` | `Budget`, `BudgetCategory` | `budgets.service.spec.ts`, `BudgetWizard*.test.tsx` | — | `budgets.spec.ts` (list, actuals, four-bucket, delete) | PARTIALLY VERIFIED — browser wizard creation unmapped |
| Actual spend vs budget | `/budgets/[id]` | `/budgets/:id/summary`, `/dashboard-summary` | — | `budget-spending.util.spec.ts`, `budget-reports.service.spec.ts` | `budget-split-transfer-spending` (3, passed) | `budgets.spec.ts` (actuals) | PARTIALLY VERIFIED |
| Refund behaviour | — | — | — | `budget-spending.util.spec.ts` clamps refunds to 0 | **none** | **none** | BLOCKED — refund rule is unit-only |
| Period rollover / history / trends | `/budgets/[id]` | `/budgets/:id/periods`, `/reports/*` | `BudgetPeriod`, `BudgetPeriodCategory` | `budget-period.service.spec.ts`, `budget-trend-reports.service.spec.ts` | — | — | CODE VERIFIED |

## G. Investments

| Feature | UI | API | Entity | Unit | Integration | Browser | Status |
|---|---|---|---|---|---|---|---|
| Planned vs executed investment | `/investments`, `/bills` | `/investment-transactions`, `/scheduled-transactions` | `InvestmentTransaction`, `ScheduledTransaction` | 50 spec files | `investment-transactions`, `scheduled-investment-split-fx` | `investments.spec.ts` (records a BUY) | PARTIALLY VERIFIED |
| Buy | `/transactions`, `/investments` | `POST /investment-transactions` | `InvestmentTransaction`, `Holding` | unit | `holding-concurrent-trades`, `golden-financial-fixture` | `investments.spec.ts` | PARTIALLY VERIFIED |
| Sell / dividend / redemption | `/investments` | same | same | unit (`SELL`/`DIVIDEND` in 32/22 specs) | `investment-transactions` | **none** | BLOCKED — no browser sell/dividend |
| Valuation / prices / AMFI NAV | `/securities/[id]`, reports | `/securities/prices/*`, `/holdings` | `SecurityPrice`, `MarketIndexPrice` | `amfi-nav.service.spec.ts`, 50 specs | `manual-price-snapshot-recovery`, `fund-rolling-returns` | `security-detail.spec.ts` (10), `fund-comparison.spec.ts` (11) | PARTIALLY VERIFIED — live provider not exercised |
| Cost basis / realized & unrealized gain | `/securities/[id]`, `/reports/investment/*` | `/investment-transactions/realized-gains`, `/capital-gains` | `Holding` | `investment-replay.util.spec.ts`, `xirr.util.spec.ts` | `investment-transactions` | `security-detail.spec.ts` | PARTIALLY VERIFIED |
| XIRR / performance | `/reports/investment/*` | `/investments/performance` | — | `xirr.util.spec.ts` | **none** | **none** | CODE VERIFIED |
| Asset allocation | `/investments` | `/portfolio/allocation*` | — | 33 specs mention allocation | **none** | `AssetAllocationChart.test.tsx` only | CODE VERIFIED — no integration or browser test |

## H. Reports and net worth

| Feature | UI | API | Entity | Unit | Integration | Browser | Status |
|---|---|---|---|---|---|---|---|
| Income vs expense | `/reports` | `/built-in-reports/income-vs-expenses` | — | `income-reports.service.spec.ts` | `golden-financial-fixture` records **F-14 discrepancy** | `reports.spec.ts` (8) | **FAILED** — F-14 voided expense still counted (₹5,000) |
| Investment purchase not an expense | `/reports` | summary endpoints | — | — | `golden-financial-fixture` records **F-16 discrepancy** (₹25,100) | — | **FAILED** |
| Monthly cash flow / category / account reports | `/reports`, `/insights` | `/built-in-reports/*` | — | 11 spec files | `report-investment-cash` | `reports.spec.ts` | PARTIALLY VERIFIED |
| Custom reports | `/reports/custom/*` | `/reports/custom` | `CustomReport` | unit | — | `reports.spec.ts` (create via builder) | CODE VERIFIED |
| Net worth | dashboard, `/reports/net-worth` | `/net-worth/monthly`, `/investments-monthly` | `MonthlyAccountBalance` | `net-worth.service.spec.ts` (130 executed on working tree) | **none** | `reports.spec.ts` (render only) | PARTIALLY VERIFIED — no net-worth integration suite exists |
| Month boundaries / timezone | — | same | — | TZ tests executed (431×2, 179×3) | — | — | PARTIALLY VERIFIED — request-vs-server TZ semantics undecided |
| Goals | `/goals` | `/goals`, `/goals/:id/transactions` | `Goal`, `GoalTransaction` | `goals.service.spec.ts`, `goals/page.test.tsx` | **none** | route smoke only | BLOCKED — no CRUD or contribution journey |

## I. Imports and reconciliation

| Feature | UI | API | Entity | Unit | Integration | Browser | Status |
|---|---|---|---|---|---|---|---|
| CSV / QIF / OFX upload + preview | `/import` | `/import/csv/*`, `/import/qif*`, `/import/ofx*` | `ImportColumnMapping` | 68 spec files | `import-source-accounts` **11 executed, passed** | `import.spec.ts` (QIF end to end) | PARTIALLY VERIFIED |
| XLSX sheet discovery + mapping | `/import` wizard | `/import/xlsx/sheets`, `/to-csv` | — | `xlsx-sheet-reader.util.spec.ts` | `import-source-accounts` | `import-xlsx-mixed-accounts.spec.ts` **1 executed, passed** | VERIFIED, scoped — one synthetic mixed-account workbook |
| Duplicate detection / re-import | `/import` | `/import/csv/overlaps`, `/import/csv` | — | unit | `import-source-accounts` | same spec (renamed duplicate → 0 imported) | PARTIALLY VERIFIED |
| Failed batch / atomicity | `/import` | — | — | — | **none** | **none** | BLOCKED — only all-valid paths ran |
| Per-row account override | review step | `/import/csv` | — | unit | `import-source-accounts` | mixed-account spec | PARTIALLY VERIFIED |
| MS Money (.mny) import | `/import` | `/import/mny/*` | `ImportJob`, `ImportStagedFile` | `mny-*.spec.ts` | `mny-import`, `mny-import-job`, `mny-staging` | `import-mny.spec.ts` (4) | PARTIALLY VERIFIED |
| SMS intake | `/import` | `/import/sms` | `SmsSenderRegistry` | unit | — | `sms-intake.spec.ts` (2) | CODE VERIFIED |
| Reconciliation | `/reconcile` | `/transactions/reconcile/:accountId`, `/:id/reconcile` | `Transaction.reconciledStatus` | 7 `reconcil*` unit specs | **none** | `reconciliation.spec.ts` (4) | BLOCKED — no DB-level reconciliation test |
| Import UX clarity (preview, warnings, phone) | `/import` | — | — | component tests | — | partial | BLOCKED — phone-width import review never captured |

## J. Backup and recovery

| Feature | UI | API | Entity | Unit | Integration | Browser | Status |
|---|---|---|---|---|---|---|---|
| Export / encrypted backup | `/settings` | `POST /backup/export`, `/backup/encryption*` | `AutoBackupSettings` | 33 spec files | `backup-restore` **21 executed, passed** | `backup.spec.ts` (3) | VERIFIED, scoped |
| Restore to separate target | `/settings` | `POST /backup/restore/ticket`, `/restore` | — | `restore-plan.spec.ts` | `backup-restore` | — | VERIFIED — independent stacks, dev images, RLS off |
| Attachments / relationships / balances after restore | — | — | `AttachmentBlob` | unit | `attachment-*` | — | PARTIALLY VERIFIED — 1 attachment restored |
| Off-host / fresh-host recovery | — | — | — | — | **none** | **none** | BLOCKED |
| RLS enforcement on restore | — | — | — | — | `rls-enable`, `rls-enforcement`, `rls-harness`, `runtime-role` (93 executed) | — | PARTIALLY VERIFIED — RLS_MODE is `off` in every running stack |

## Uncovered functionality (explicit)

1. **Two financial defects are live, not covered-and-passing.** `golden-financial-fixture` passes by *recording* F-14 (voided expense counted, ₹5,000) and F-16 (investment cash counted as spending, ₹25,100). Passing that suite is not evidence those rules hold; see `FINANCIAL_VERIFICATION.md`.
2. **No browser journey** for: void, split, transfer edit/reversal, credit-card statement cycle, sell/dividend, goals CRUD, emergency-access claim, verify-email, `/settings/ai`, `/settings/tours`.
3. **No integration suite** for: net worth, goals, reconciliation, credit cards, asset allocation.
4. **Routes with zero Playwright reference** (`grep` over `e2e/`): `/admin/notifications`, `/change-password`, `/verify-email`, `/setup-2fa`, `/settings/ai`, `/settings/tours`, `/emergency-access/claim`, `/reports/investment/*`, `/budgets/create`. `/admin/users` has two tests in `admin.spec.ts` (admin sees the list, non-admin redirected).
5. **No visual regression**: zero committed screenshot baselines; the only PNG under `e2e/` outside `node_modules` is the manual import-review capture.
6. **Accessibility is not in the suite**: `scripts/a11y-audit.cjs` exists (axe-core over 6 pages × 3 modes) but has no `npm`/CI wiring, and no `jest-axe`/`toHaveNoViolations` assertion exists in `frontend/src`. 23 `*mobileWrapped.test.tsx` files prove component-level reflow only.
7. **API contract**: no OpenAPI snapshot test. `api/docs` is registered only when `NODE_ENV !== 'production'` (`backend/src/main.ts:540-550`). Validation is DTO-level (202 files use `class-validator`), and `schema-entity-parity` is the closest contract check.
8. **`push/admin-notifications.controller.ts` is the only controller without a sibling spec.**
9. **Mobile** is one Chromium spec at 390×844 (`e2e/tests/mobile.spec.ts`, 3 tests) — no WebKit or physical device.

## Limits of this document

Every mapping above is from reading files in this checkout, not from a generated index; `quality/features.json` (the machine-checked registry described in `QUALITY_PLATFORM_ARCHITECTURE.md`) does not exist yet, so this file is not enforced against drift. I did not run the 54 integration suites or the 45 Playwright specs in full, so "CODE VERIFIED" says the test exists and reads as if it targets the feature — not that it passes today. Counts exclude `node_modules`. No row here was verified against a production image.

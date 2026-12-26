# Financial verification

Status: **implementation VERIFIED on disposable PostgreSQL and over HTTP**; **production-image financial replay and full-suite release gate still open**, and **NO-GO** for real data. Historical result: the ordinary-spending acceptance expectation FAILED on the earlier candidate's running synthetic image (`15520e7997086acd13c041beff38e09313f111ac`), which does not establish current-candidate behavior. Current local candidate source is `e5c88944c93d2fae40ba05c853dd947b1769dc66` plus the uncommitted execution work; image behavior of the current candidate is not established here.

## 2026-12-10 execution checkpoint

The final execution mandate explicitly authorizes implementation of the frozen summary contract. That authorization supersedes the historical implementation hold described below, not the prohibition on real data. The isolated execution worktree carried a pre-existing backend draft; it did **not** compile (its FX helpers were imported but absent, and `FxAggregate` was called with a constructor argument and a method it does not have), so it had never been executed. It has been repaired and reviewed in full: `fxStatus`/`combineFxStates` added to `common/fx-aggregate.ts`, every consumer call site fixed, and the report/query null-handling corrected. The dashboard pie/bars and category/payee headlines now read ordinary endpoints. Converted built-in report figures are withheld when the server reports incomplete FX. The 142 focused dashboard/category/payee and 130 report tests cover signed refunds, gross payee outflows and separate credits, missing FX, request failure and drill-down query arguments, using controlled API responses. The tests do not establish API parity, production-image financial arithmetic, or final backend acceptance. `INV-FX-001` and `INV-REPORT-001` in `docs/system-invariants.md` remain release requirements.

### Focused backend evidence

- The ordinary-cash fixture passed 7/7 against disposable PostgreSQL after 198 migration replays. It covered VOID, refunds and excess refunds, mixed ordinary/investment/transfer splits, investment cash legs, unclassified credits, complete and missing FX, and cross-tenant isolation under `artha_app`.
- The golden fixture passed 11/11. An investment purchase moved the register expense total from 51,150 to 76,250, while ordinary totals stayed at 60,000 income, 26,150 expenses and 8 transactions. The 5,000 VOID debit remained visible and moved no money (13 register rows, 12 non-VOID before the purchase).
- Coach 8/8 and Anomaly 5/5 passed on disposable PostgreSQL. A Coach regression proves an uncategorized positive credit is not salary.
- The ordinary REST surface passed 8/8 over real HTTP → controller → `TransactionsService` → PostgreSQL, with only auth/CSRF/throttling stubbed: ordinary summary body and native buckets, refund netting, transfer and unclassified-credit exclusions, incomplete-FX nullability with `missingRatePairs`, category breakdown (`netSpend`, `grossMovement`, authoritative `totalSpending`), week buckets honouring `week_starts_on` with range-clipped `startDate`/`endDate`, owned-payee detail, request-validation 400s, and register-summary VOID semantics (`transactionCount` includes VOID, movement zero). It found and fixed two production defects: an impossible calendar date such as `2026-13-45` reached PostgreSQL and returned 500 (`validateDateParam` now checks the calendar, shared by every dated endpoint), and `status != 'VOID'` treated a NULL status as VOID (`IS DISTINCT FROM 'VOID'` everywhere the register or ordinary query zeroes VOID movement).
- Backend unit suites on the touched surface: 3,835 tests across 135 suites (transactions, common/db, built-in-reports, coach, anomalies, mcp, ai/query, categories, payees) and the backend `tsc --noEmit -p tsconfig.test.json` typecheck, all green.
- `GET /transactions/ordinary-summary` now also carries `grossMovement` (top level, per native currency bucket and in `convertedTotals`) so the category average is `grossMovement / ordinaryTransactionCount` from one call, with VOID already outside both.
- A separate local production-image smoke test passed 12/12 checks, including a synthetic expense and a second tenant with no visibility into it. Neither these tests nor the focused frontend tests establish full browser drill-down parity or a release verdict.

- Not covered here: the full 56-suite integration set and the full backend unit run, production-image replay of the ordinary endpoints, and browser drill-down parity. `docs/final-release/FINAL_ACCEPTANCE_MATRIX.md` carries the release verdict.

## Decision conformance (20 approved decisions)

Implementation lives in `backend/src/transactions/ordinary-cash-summary.service.ts` (one aggregate + one query builder); consumers in `transaction-analytics.service.ts`, `built-in-reports/*`, `coach/coach.service.ts`, `anomalies/anomaly-detection.service.ts`, `mcp/**`.

| # | Decision | Implemented as | Guarded by |
|---|---|---|---|
| 1 | Register endpoint keeps its shape/meaning | `GET /transactions/summary` unchanged; additive `nonVoidTransactionCount` only | `ordinary-endpoints` (register case), `transaction-analytics` 162 tests |
| 2 | Dedicated ordinary endpoint | `GET /transactions/ordinary-summary` with the contract fields | `ordinary-endpoints` 1-3, `ordinary-cash-summary` 7 |
| 3 | Consumer compatibility | Existing keys preserved; MCP `artha://financial-summary` keeps `totalIncome`/`totalExpenses`/`netCashFlow`/`transactionCount` aliases beside the ordinary ones | `financial-summary.resource.spec.ts` |
| 4 | One shared implementation | `OrdinaryCashSummaryService`; every consumer injects it (optional injection only as a legacy fallback) | module graph + `ordinary-endpoints`, `anomalies`, `coach` integration |
| 5 | VOID counted in register | `transactionCount` includes VOID rows | `golden-financial-fixture` (13 vs 12), `ordinary-endpoints` register case |
| 6 | VOID moves zero | `CASE WHEN status IS DISTINCT FROM 'VOID' THEN amount ELSE 0` in summary/grouped/monthly/tag queries | `transaction-analytics` spec, golden fixture (pre-buy 51,150 not 56,150) |
| 7 | VOID out of averages and ordinary counts | `nonVoidTransactionCount`; ordinary count excludes VOID; `grossMovement` excludes VOID | `ordinary-cash-summary` PG-VOID-01/02, `ordinary-endpoints` |
| 8 | VOID out of ordinary totals | `status IS DISTINCT FROM 'VOID'` in the ordinary base query | PG-VOID-01/02 |
| 9 | Ordinary exclusions | transfers (`isTransfer`, `transferAccountId`), brokerage sub-type, `investment_transactions` linkage, `kind = 'investment'` split lines | PG-SPLIT/INV/XFER cases, `report-investment-cash` 40/40 |
| 10 | Mixed splits keep ordinary siblings | split-line predicate, not parent discard | PG-SPLIT-01/02 |
| 11 | Opening balances never movement | no `Transaction` rows are consulted | golden fixture balances |
| 12 | Category refund netting | `netSpend = -(debits + credits)` per category | PG-REFUND-01, `ordinary-endpoints` |
| 13 | Excess refunds stay negative | negative `netSpend` reduces `ordinaryExpenses`, never income | PG-REFUND-02, `ordinary-cash-summary` unit |
| 14 | Uncategorized credits unclassified | `unclassifiedCredits`; no `transaction_type` added | PG-CRED-01, coach regression, smoke |
| 15 | Native currency buckets | `byCurrency` always populated, never mixed | PG-FX-01, `ordinary-endpoints` FX case |
| 16 | Incomplete FX withholds scalars | `fxComplete`, `missingCurrencies`, `missingRatePairs`, `convertedTotals: null`, scalars `null` (`FxAggregate`, plus `IS DISTINCT FROM` review of `INV-FX-001`) | PG-FX-01, `fx-aggregate` 12 tests, `fx-fallback.guard.spec.ts` |
| 17 | AI/MCP/coach/anomaly on the shared domain; recent-transactions register-based | `getLlmListTransactions`, `getLlmPeriodComparison`, `artha://financial-summary`, `CoachService`, `categorySpend` migrated; `artha://recent-transactions` untouched | `ai/query` 530, `mcp` 262, coach 8, anomalies 5 |
| 18 | Payee gross outflows, separate credits, folding | `getOrdinaryPayeeBreakdown` with `MIN_AGGREGATION_COUNT = 3` folding applied to credits too | PG-UI-01 (folded row has `lastTransactionDate: null`) |
| 19 | `PayeeSummaryCards` aligned with gross outflows | backend now returns gross `outflows` + `credits` for both widgets (frontend binding is the frontend agent's) | `ordinary-endpoints` payee case |
| 20 | Additive payee `credits` | `credits`, `period1Credits`, `period2Credits`, `period1.credits`, `period2.credits` | `ordinary-endpoints`, `transaction-analytics` 162 |
| 21 | Dashboard charts consume backend totals | new ordinary category/period endpoints; no client re-derivation required | frontend agent's suite; API shape in this doc |

## Independently reproduced discrepancy (historical)

A new synthetic user and records on `artha-final-synthetic` exercised `GET /transactions/summary`. Initially `totalExpenses` was ₹0. After marking a ₹5,000 expense VOID, the summary reported ₹5,000 rather than the ordinary-spending expectation of ₹0. After a ₹25,100 investment BUY it rose by ₹25,100. Independent PostgreSQL queries confirmed the VOID status, zero non-void bank expenses, and the BUY's 100 units at ₹250 plus ₹100 commission. The separate income-versus-expenses built-in report returned zero in this minimal case; this does not establish a defect in every report.

Evidence: `node /tmp/artha-financial-defect-repro/repro.cjs` created a new synthetic user and rows; API and SQL logs are `/tmp/artha-financial-defect-repro/api.log` and `/tmp/artha-financial-defect-repro/sql.log`. The script creates additional synthetic data each time and does not clean it up. No browser-visible reproduction was performed. The summary has documented register-row semantics, yet category and payee widgets label figures derived from it as spending. These uses have conflicting expectations; a global change could break register totals. An independent source review found investment/transfer exclusion options exist and split-line handling must preserve ordinary siblings. Define separate register/cash-movement and ordinary-spending contracts and migrate consumers deliberately; include void, refund, mixed-split, transfer and BUY/SELL regression cases. That hold is superseded: the 20 financial summary accounting and compatibility decisions in `PROPOSED_SUMMARY_CONTRACT.md` (and `SUMMARY_CONTRACT_IMPACT_NOTE.md`) are owner-approved and implemented, including calculation, `GET /transactions/ordinary-summary`, consumer migrations and golden-fixture promotion (see the checkpoint above). Real financial data remains **NO-GO**. Do not reinterpret all outflows as expenses or silently change unrelated register totals.

The local `golden-financial-fixture.integration.spec.ts` currently asserts the two discrepancies as known observations; a passing test records them, not their correction. It should promote corrected independent expectations if a contract-preserving repair is established.

## Prior evidence and remaining work

Prior synthetic runs passed 556 focused unit/service tests, 27 isolated financial PostgreSQL integration tests, an actual mixed-account XLSX API journey and one Chromium review/post journey; see `E2E_RESULTS.md` for exact scope and limitations. Separate-target encrypted synthetic recovery passed with RLS off. Full ledger and budget correctness, error-batch atomicity, all daily workflows, production images and migration-built financial testing remain unverified. Do not use or import real data until all mandatory gates pass and the owner explicitly approves.

# Summary contract — compatibility matrix, field specifications, and verification plan

Status: **FROZEN SPECIFICATION — IMPLEMENTED 2026-12-10; the spec text below is unchanged.** No schema migration was required (the deferred `transaction_type` discriminator remains deferred).  
Baseline commit: `e5c88944c93d2fae40ba05c853dd947b1769dc66` (`release/artha-private-v1`).  
Companions: `PROPOSED_SUMMARY_CONTRACT.md` (all 20 owner-approved decisions), `FINANCIAL_VERIFICATION.md` (reproduced discrepancies F-14 / F-16).  
**Boundary (historical):** this text was written before implementation was authorized. The final execution mandate authorized it, and steps 1-5 of the dependency sequence below are implemented and tested; `golden-financial-fixture.integration.spec.ts` now asserts the corrected semantics instead of recording the defects. Evidence: `FINANCIAL_VERIFICATION.md`. **Real financial data remains NO-GO.**

---

## 1. Complete REST / AI / MCP / internal / UI compatibility matrix

| Layer & File | Route / Identifier | Contract Role | Current Behavior | Frozen Target Behavior & Compatibility |
|---|---|---|---|---|
| **REST** (`backend/src/transactions/transactions.controller.ts`) | `GET /transactions/summary` | **Register movement** | Calls `analyticsService.getSummary(..., undefined, undefined)`. Includes `VOID` amounts in totals & `transactionCount`. | **Preserve route & response keys.** `VOID` stays in visible `transactionCount` with `₹0` movement; exclude `VOID` from average denominators. |
| **REST** (`backend/src/transactions/transactions.controller.ts`) *(proposed)* | `GET /transactions/ordinary-summary` | **Ordinary income/spending** | Not implemented. | Dedicated endpoint backed by shared ordinary domain service (Section 2). Wait for explicit implementation authorization. |
| **REST** (`backend/src/transactions/transactions.controller.ts`) | `GET /transactions/grouped-totals`, `/monthly-totals`, `/tag-breakdown` | Register / Scoped | Uses `createFilteredAnalyticsQuery` (includes `VOID`, whole-row transfers, cash-side investments). | Register callers zero `VOID` movement; spending callers exclude `VOID`, transfers, investments. |
| **REST: Built-in Reports** (`backend/src/built-in-reports/`) | `/spending-by-category`, `/spending-by-payee`, `/income-vs-expenses`, `/monthly-spending-trend`, `/income-by-source`, `/monthly-comparison` | **Ordinary** (category-netted; payee-gross) | Excludes `VOID`, transfers, investments. `ReportCurrencyService` silently returns unconverted amounts on missing FX; `isNetSpending` hides negative category net; `getIncomeVsExpenses` counts uncategorized `> 0` as income. | Route through shared ordinary domain: fail FX completeness (`fxComplete: false`, `missingCurrencies`, `missingRatePairs`, `null` converted totals), allow negative category net spend (never reclassify as income), keep uncategorized credits unclassified, preserve `getSpendingByPayee` `total` as gross outflow + additive `credits`. |
| **Internal: Coach** (`backend/src/coach/coach.service.ts`) | `CoachService.weeklyMetrics` | **Ordinary** | Calls `analytics.getSummary(..., true, true)` (includes `VOID`, no category refund netting, uncategorized `> 0` as income). | Migrate to shared ordinary domain implementation and honor `fxComplete`. |
| **Internal: Anomalies** (`backend/src/anomalies/anomaly-detection.service.ts`) | `AnomalyDetectionService.categorySpend` | **Ordinary** | Calls `analytics.getGroupedTotals({ groupBy: 'category' })` without `excludeInvestmentLinked`, `excludeTransfers`, or `VOID` exclusion. | Migrate to shared ordinary category-spending calculation (excludes `VOID`, transfers, investments; nets refunds per category). |
| **AI & MCP Tools** (`tool-executor.service.ts`, `transactions.tool.ts`) | `list_transactions` (`getLlmListTransactions`) | **Ordinary** | Summary header calls `getSummary(..., true, true)` (includes `VOID`, no refund netting), disagreeing with `getLlmGroupedBreakdown` (`status != 'VOID'`). | Preserve `listTransactionsOutput` keys (`totalIncome`, `totalExpenses`, `netCashFlow`, `transactionCount`, `byCurrency`, `groupedBy`, `breakdown`, `transfers`) + additive `unclassifiedCredits`, `fxComplete`, `missingCurrencies`, `missingRatePairs`, `convertedTotals`. `VOID` excluded from `transactionCount` and totals; scalar converted totals `null` when `fxComplete === false`. |
| **AI & MCP Tools** (`tool-executor.service.ts`, `transactions.tool.ts`) | `compare_periods` (`getLlmPeriodComparison`) | **Ordinary** | Excludes `VOID`, transfers, investments; filters `SPLIT_AMOUNT < 0` for `expenses` (no category refund netting; payee gross only). | Preserve `comparePeriodsOutput` schema (`period1`, `period2`, `totalChange`, `totalChangePercent`, `comparison`). Category mode uses shared category refund netting; payee mode preserves `period1Amount`/`period2Amount` as gross outflows + additive `period1Credits`/`period2Credits` + `fxComplete`/`missingCurrencies`/`missingRatePairs`. |
| **AI & MCP Tools** (`tool-executor.service.ts`, `reports.tool.ts`) | `get_report` / `generate_report` | **Ordinary** | Delegates to `BuiltInReportsService` + `NetWorthService.getLlmHistory`. | Preserve `generateReportOutput`; inherits shared ordinary domain, additive payee `credits`, and `fxComplete: false` nullability. |
| **MCP Resource** (`financial-summary.resource.ts`) | `artha://financial-summary` | **Ordinary** | Calls `accountsService.getSummary` + `analyticsService.getSummary(..., excludeInvestmentLinked=true)` (omits `excludeTransfers` and `VOID` exclusion). | Migrate `currentMonth` to shared ordinary domain service (excluding `VOID`, transfers, investments; category refund netting; unclassified credits; `fxComplete` nullability), preserving resource envelope. |
| **MCP Resource** (`recent-transactions.resource.ts`) | `artha://recent-transactions` | **Register movement** | Calls `transactionsService.findAll` + `analyticsService.getSummary(..., true)`. | **Keep register-based** (`VOID` counted in `transactionCount`, `₹0` movement) matching `recentTransactions` rows. |
| **Internal: Budgets & Custom Reports** (`budget-spending.util.ts`, `reports.service.ts`) | Budget progress & custom reports | Domain-specific | Budgets clamp category spend at `0` (`Math.max(-raw, 0)`) and count transfer-goal budgets explicitly; custom reports obey user `includeTransfers`. | Keep budget and custom-report contracts intact; verify `investment-filter.util.ts` and FX completeness parity. |
| **UI: BankingDetailView** (`BankingDetailView.tsx`, `BankingSummaryCards.tsx`) | `Money In` / `Money Out` | **Register movement** | Calls `GET /transactions/summary` for one account. | **Stays on `GET /transactions/summary`** (`VOID` counted in row count, `₹0` movement, transfers kept as account movement). |
| **UI: Category widgets & pages** (`CategoryInfoWidget.tsx`, `app/categories/[id]/page.tsx`) | `Total Spent` / `Earned`, `averageAmount` | **Ordinary** | Calls `GET /transactions/summary` + `netEntityTotal`; `averageAmount` includes `VOID` in denominator. | Switch to `GET /transactions/ordinary-summary`; show negative category net on excess refunds without flipping to income; exclude `VOID` from count/average; show missing-FX warning when `fxComplete === false`. |
| **UI: Payee widgets & pages** (`PayeeInfoWidget.tsx`, `app/payees/[id]/page.tsx`, `PayeeSummaryCards.tsx`) | `Total Spent`, `Income`, `averageAmount` | **Payee gross + separate credits** | `PayeeInfoWidget` keeps `totals.expenses` gross + separate `income`/`net` lines; `app/payees/[id]/page.tsx` currently uses `netEntityTotal` on `PayeeSummaryCards`. | **Align `PayeeSummaryCards` with `PayeeInfoWidget` (Decision 19):** display gross payee outflows and separate credits; exclude `VOID`, transfers, investments, and exclude `VOID` from `averageAmount`. |
| **UI: CreditCardDetailView** (`CreditCardDetailView.tsx`) | Cycle spending breakdown | Scoped ordinary/card | Calls `GET /transactions/grouped-totals` (`includeUnreconciledBeforeStart: true`). | Exclude `VOID` movement (`₹0`) and card repayments (`isTransfer=true`); preserve drill-down parity into `/transactions`. |
| **UI: Transactions & Dashboard** (`app/transactions/page.tsx`, `ExpensesPieChart.tsx`, `IncomeExpensesBarChart.tsx`) | Register chart & dashboard ordinary charts | Register vs. Ordinary | Dashboard charts call `transactionsApi.getAllPages` and reimplement transfer, `accountType`, and refund logic client-side without `VOID` exclusion. | Keep `/transactions` register summary & account balance charts register-based. Migrate `ExpensesPieChart` & `IncomeExpensesBarChart` to consume authoritative shared backend ordinary results (no client-side classification/exclusions/netting; see Section 4A). |

---

## 2. Endpoint & response-field definitions

### A. Existing register endpoint: `GET /transactions/summary` *(unchanged contract)*
- **Query validation (`TransactionsController.getSummary`):** `accountId`/`accountIds` (`parseIds`), `startDate`/`endDate` (`validateDateParam` `YYYY-MM-DD`), `categoryId`/`categoryIds` (`parseCategoryIds`, supporting `'uncategorized'` and `'transfer'`), `payeeId`/`payeeIds` (`parseIds`), `tagIds` (`parseUuids`), `search` (`resolveSearchTerm`), `amountFrom`/`amountTo` (finite numbers; `400` if `NaN`). Scoped by JWT/session auth + `resolveOwnContextJointScope` + `withScopedDb` RLS.
- **Response fields (native per currency in `byCurrency`; register-movement meaning preserved):**
  - `totalIncome`: `number` (sum of positive non-`VOID` movements).
  - `totalExpenses`: `number` (sum of `ABS` negative non-`VOID` movements).
  - `netCashFlow`: `number` (`totalIncome - totalExpenses`).
  - `transactionCount`: `number` (count of distinct visible matching register rows, **including visible `VOID` rows**).
  - `firstTransactionDate`, `lastTransactionDate`: `string | null` (`YYYY-MM-DD`).
  - `byCurrency`: `Record<string, { totalIncome: number; totalExpenses: number; netCashFlow: number; transactionCount: number }>`.

### B. Proposed dedicated ordinary endpoint: `GET /transactions/ordinary-summary` *(approved contract; not implemented)*
- **Query validation & auth:** Identical filter DTO and validation guards (`validateDateParam`, `parseIds`, `parseCategoryIds`, `parseUuids`, `resolveSearchTerm`, `amountFrom`/`amountTo`, `resolveOwnContextJointScope`, `withScopedDb` RLS). Passing `categoryIds=transfer` yields an empty ordinary set because own-account transfers are excluded.
- **Serialization & rounding:** Numeric values rounded to 2 decimal places (`roundMoney` / `sumMoney`), serialized as JSON `number` or `null` (when withheld by `fxComplete === false`).

| Field | Type | Native vs. Converted | Meaning & Behavior |
|---|---|---|---|
| `ordinaryIncome` | `number \| null` | **Converted aggregate** (in display currency; equals native value for single currency matching display currency) | Sum of active, non-transfer, non-investment inflows where `Category.isIncome === true` (or explicit income discriminator). **`null` when `fxComplete === false`.** |
| `ordinaryExpenses` | `number \| null` | **Converted aggregate** | Sum across categories of `-(debits + credits)` (non-`VOID`, non-transfer, non-investment, `Category.isIncome === false` or uncategorized debits). Negative category net reduces this sum. **`null` when `fxComplete === false`.** |
| `netOrdinaryCashFlow` | `number \| null` | **Converted aggregate** | `roundMoney(ordinaryIncome - ordinaryExpenses)` when `fxComplete === true`. **`null` when `fxComplete === false`.** |
| `unclassifiedCredits` | `number \| null` | **Converted aggregate** | Sum of positive non-`VOID`, non-transfer, non-investment credits with `categoryId IS NULL` and no explicit income discriminator. **`null` when `fxComplete === false`.** |
| `ordinaryTransactionCount` | `number` | Currency-independent count | Distinct count of non-`VOID`, non-transfer, non-investment transactions matching filters (`VOID` excluded; average denominator). |
| `byCurrency` | `Record<string, OrdinaryCurrencyBucket>` | **Native currency** (never converted or mixed) | Always populated per currency `{ ordinaryIncome, ordinaryExpenses, netOrdinaryCashFlow, unclassifiedCredits, ordinaryTransactionCount }`, even when `fxComplete === false`. |
| `fxComplete` | `boolean` | Completeness flag | `true` iff every currency in `byCurrency` with activity equals the user's display currency or has a valid FX rate (`convertWithRateLookup`); `false` if any rate is missing. |
| `missingCurrencies` | `string[]` | Completeness metadata | Sorted ISO currency codes present in `byCurrency` missing conversion to the display currency (`[]` when `fxComplete === true`). |
| `missingRatePairs` | `string[]` | Completeness metadata | Sorted `"FROM->TO"` rate pairs missing for conversion (`[]` when `fxComplete === true`). |
| `convertedTotals` | `{ currency: string; ordinaryIncome: number; ordinaryExpenses: number; netOrdinaryCashFlow: number; unclassifiedCredits: number } \| null` | **Converted aggregate** | Populated in the user's preferred display currency (`preferredCurrency(prefs)`) when `fxComplete === true`; strictly **`null` when `fxComplete === false`**. |

---

## 3. FX completeness & nullability specification (Decision 18)

1. **Native vs. converted separation:** `byCurrency` **always** holds exact native-currency values per ISO currency code and is never nulled when FX rates are missing. `convertedTotals` and top-level `ordinaryIncome`, `ordinaryExpenses`, `netOrdinaryCashFlow`, and `unclassifiedCredits` are **converted aggregates** in the user's preferred display currency.
2. **Fail-closed on missing FX rates:** Whenever any currency bucket in `byCurrency` cannot be converted to the display currency:
   - `fxComplete` **must** be `false`.
   - `missingCurrencies` **must** list every unconvertible currency code (sorted).
   - `missingRatePairs` **must** list every missing `"FROM->TO"` pair (sorted).
   - `ordinaryIncome`, `ordinaryExpenses`, `netOrdinaryCashFlow`, `unclassifiedCredits`, and `convertedTotals` **must all be `null`**.
   - Never fall back to unconverted native amounts (fixing `ReportCurrencyService.convertAmount`'s current silent unconverted return).
3. **Single-currency native display:** When all active rows share one currency equal to the user's display currency (or have a valid rate to it), `fxComplete` is `true`, `missingCurrencies` / `missingRatePairs` are `[]`, and all converted fields equal the rounded totals.

---

## 4. Payee-level gross outflow & `credits` specification (Decisions 19 & 20)

- **Scope & difference from category reporting:** Category-level reporting nets refunds against expenses within each category (allowing negative category net spend). Payee-level reporting **preserves gross outflows** and exposes **credits separately** without silently netting refunds into payee spending or inventing a payee refund attribution rule.
- **Fields & units:**
  - `SpendingByPayeeResponse` (`BuiltInReportsService.getSpendingByPayee`):
    - Preserve `PayeeSpendingItem.total`: `number` — gross non-`VOID`, non-transfer, non-investment outflows (`SUM(ABS(outflow))` via `REPORTABLE_TX_AMOUNT < 0`), converted to display currency, `>= 0`.
    - Add `PayeeSpendingItem.credits`: `number` — separate non-`VOID`, non-transfer, non-investment positive inflows/refunds (`SUM(inflow)` via `REPORTABLE_TX_AMOUNT > 0`) for that payee in display currency, `>= 0` (always positive magnitude).
    - Add `fxComplete`, `missingCurrencies`, `missingRatePairs` on `SpendingByPayeeResponse`; withhold `totalSpending: null` (and per-item `total: null`, `credits: null` if converted across incomplete rates, retaining native per-currency detail if needed) when `fxComplete === false`.
  - `LlmPeriodComparisonResult` (`compare_periods(groupBy='payee')`):
    - Preserve `period1.total`, `period2.total`, `totalChange`, `totalChangePercent`, and per-row `period1Amount`, `period2Amount`, `change`, `changePercent` as **gross outflows** (`SPLIT_AMOUNT < 0`), keeping `comparePeriodsOutput` compatible.
    - Add optional `period1Credits?: number`, `period2Credits?: number` per payee row (positive credit magnitude in display currency) and `period1.credits` / `period2.credits`, `fxComplete`, `missingCurrencies`, `missingRatePairs`.
    - **Privacy folding (`MIN_AGGREGATION_COUNT = 3`):** `period1Credits` and `period2Credits` **must** obey the exact same `MIN_AGGREGATION_COUNT` (`3`) threshold and `"Other (aggregated)"` suppression behavior as `period1Amount` / `period2Amount`. Below-threshold payees (`count < 3`) **must never** be emitted as named rows (credits cannot bypass privacy folding or leak single-payee amounts) and must fold into `"Other (aggregated)"`'s `period1Credits`/`period2Credits`; above-threshold payees (`count >= 3`) emit named rows with both gross outflows and separate credits.
- **UI alignment (`PayeeSummaryCards` & `PayeeInfoWidget`):** Both `/payees/[id]` (`PayeeSummaryCards`) and the transactions sidebar (`PayeeInfoWidget`) display gross outflows (`Total Spent`) and separate credits (`Income / Credits`) rather than netting refunds via `netEntityTotal`, and exclude `VOID` from average denominators.

---

## 4A. Dashboard chart calculation ownership & migration specification

- **Authoritative backend ownership:** `ExpensesPieChart` (`frontend/src/components/dashboard/ExpensesPieChart.tsx`) and `IncomeExpensesBarChart` (`frontend/src/components/dashboard/IncomeExpensesBarChart.tsx`) **must** consume authoritative shared backend ordinary-summary / ordinary-breakdown endpoints (`GET /transactions/ordinary-summary` plus shared ordinary category-breakdown / period-series endpoints backed by the shared ordinary domain implementation, supporting `startDate`, `endDate`, `accountIds`, and weekly/monthly buckets).
- **No client-side business rules:** Client-side chart components **must stop** calling `transactionsApi.getAllPages` and **must not** reimplement `isTransfer` checks, `accountType !== 'INVESTMENT'` checks, split-line filtering, `VOID` exclusions, or category-refund netting in TypeScript. Client code is strictly limited to formatting (`useNumberFormat`, `useDateFormat`), rendering Recharts slices/bars, loading/error states, incomplete-FX indicators, and drill-down navigation.
- **Preserve register-based visualizations:** Account balance charts and account `Money In / Money Out` summaries (`BankingDetailView`, `AccountInfoWidget`, `/transactions` register movement summary) remain register-based (`GET /transactions/summary`, `GET /accounts/daily-balances`).
- **Loading, error, incomplete-FX & drill-down states:**
  - **Loading state:** Keep existing skeleton placeholders (`loading = isLoading || dataLoading`) while backend request is in flight.
  - **Error state:** Render an explicit `WidgetMessage` error notice when the backend query fails rather than showing an empty/zero chart.
  - **Incomplete FX (`fxComplete === false`):** Never render partial or unconverted totals as complete cross-currency totals. Surface the backend's `missingCurrencies` / `missingRatePairs` and withheld state (`ordinaryExpenses === null` / `convertedTotals === null`) clearly in the widget footer/banner (matching Decision 18).
  - **Drill-down consistency:** Clicking a category slice in `ExpensesPieChart` or a bar/period in `IncomeExpensesBarChart` navigates to `/transactions?...` carrying the exact `startDate`, `endDate`, `accountIds` (when filtered), and `categoryIds` used to query the backend ordinary endpoint.

---

## 5. Uncategorized-credit classification specification (deferred discriminator)

Inspection of `database/schema.sql`, `backend/src/transactions/entities/transaction.entity.ts`, `transaction-split.entity.ts`, and `backend/src/transactions/dto/create-transaction.dto.ts` confirms:
- `transactions` has **no** `transaction_type` column (`status`, `is_transfer`, `is_split`, `category_id`, `payment_method`, `amount`, `currency_code`).
- `CreateTransactionDto` accepts no `transactionType` field (`TransactionSplit.kind` only discriminates `'category' | 'transfer' | 'investment'`).
- Only `Category.isIncome` (`categories.is_income`) explicitly establishes ordinary income in the current schema.
- **V1 Classification rule & deferred schema enhancement:**
  1. Active non-transfer, non-investment credit (`amount > 0`) with `Category.isIncome === true` -> **`ordinaryIncome`**.
  2. Active non-transfer, non-investment credit (`amount > 0`) with `Category.isIncome === false` -> **category refund**, netted against debits in that category (`ordinaryExpenses`).
  3. Active non-transfer, non-investment credit (`amount > 0`) with `categoryId IS NULL` -> **`unclassifiedCredits`** in V1 (never inferred from positive sign, account type, or absence of an expense category).
  4. **Deferred:** Adding a `transaction_type` column or schema migration is explicitly **deferred** out of this phase and may only be revisited through a separately approved product/schema decision.

---

## 6. Independent PostgreSQL verification truth table & layer requirements

All cases below must pass independent raw-SQL assertions on disposable PostgreSQL (`scripts/lib/quality-pg.mjs`) and on the migration-built production image:

| ID | Seeded Synthetic Ledger | Register (`GET /transactions/summary`, `artha://recent-transactions`) | Ordinary (`GET /transactions/ordinary-summary`, `BuiltInReports`, AI/MCP, `Coach`, `Anomaly`) | Payee (`PayeeInfoWidget`, `PayeeSummaryCards`, `getSpendingByPayee`, `compare_periods('payee')`) |
|---|---|---|---|---|
| `PG-VOID-01` | `₹5,000` (`VOID`, Groceries, Payee M1) + `₹200` (`UNRECONCILED`, Groceries, Payee M1) | `transactionCount = 2`, `totalExpenses = 200`, `totalIncome = 0`, `netCashFlow = -200`; avg denom `1` (`200`) | `ordinaryTransactionCount = 1`, `ordinaryExpenses = 200`, `ordinaryIncome = 0`, avg `200` | `total = 200`, `credits = 0`, `VOID` excluded from count/avg |
| `PG-VOID-02` | Only `₹5,000` (`VOID`) | `transactionCount = 1`, `totalExpenses = 0`, `totalIncome = 0`, `netCashFlow = 0`; avg denom `0` (`null`) | `ordinaryTransactionCount = 0`, `ordinaryExpenses = 0`, `ordinaryIncome = 0` | `total = 0`, `credits = 0` (not listed as spending) |
| `PG-REFUND-01` | `-₹100` + `+₹20` (both Groceries, `isIncome=false`, Payee M1) | `transactionCount = 2`, `totalExpenses = 100`, `totalIncome = 20`, `netCashFlow = -80` | `ordinaryExpenses = 80`, `ordinaryIncome = 0`, `ordinaryTransactionCount = 2` | Payee M1: `total = 100` (gross), `credits = 20` (separate) |
| `PG-REFUND-02` | Cat A: `-₹100`; Cat B: `-₹50` + `+₹80` (Payee M2, `isIncome=false`) | `transactionCount = 3`, `totalExpenses = 150`, `totalIncome = 80`, `netCashFlow = -70` | Cat B net = **`-30`**; `ordinaryExpenses = 100 + (-30) = 70`; **`ordinaryIncome = 0`** | Payee M2: `total = 50` (gross), `credits = 80` (separate) |
| `PG-SPLIT-01` | Split parent `-₹560`: `-₹60` ordinary (Groceries, Payee M1) + `-₹500` embedded `kind='investment'` `BUY` | Embedded investment split excluded; `totalExpenses = 60`, `transactionCount = 1` | `ordinaryExpenses = 60`, `ordinaryIncome = 0` | Payee M1: `total = 60`, `credits = 0` (`REPORTABLE_TX_AMOUNT`) |
| `PG-SPLIT-02` | Split parent `-₹460`: `-₹120` Dining + `-₹40` transfer split + `-₹300` investment split | Transfer & investment splits excluded; `totalExpenses = 120` | `ordinaryExpenses = 120`, `ordinaryIncome = 0` | `total = 120`, `credits = 0` |
| `PG-INV-01` | `INVESTMENT_CASH`: `-₹25,100` `BUY`, `+₹10,000` `SELL`, `+₹500` `DIVIDEND` (`investment_transactions`), `-₹150` ordinary fee; `INVESTMENT_BROKERAGE` trades | Cash-sleeve register: `totalExpenses = 25,250`, `totalIncome = 10,500`; brokerage excluded | `ordinaryExpenses = 150`, `ordinaryIncome = 0` | Ordinary fee `total = 150` only (`BUY`/`SELL`/`DIVIDEND` excluded) |
| `PG-XFER-01` | Bank-to-bank transfer `₹40` + bank-to-card repayment `₹500` (`isTransfer=true`, one with explicit `categoryId`) | Per-account register: `-40`/`-500` & `+40`/`+500`; cross-account net = `0` | `ordinaryExpenses = 0`, `ordinaryIncome = 0`, `ordinaryTransactionCount = 0` | Excluded (`isTransfer = true`) |
| `PG-CRED-01` | Uncategorized `+₹100` credit (`categoryId IS NULL`) + Salary `+₹1,000` (`Category.isIncome=true`) | `totalIncome = 1100`, `totalExpenses = 0`, `transactionCount = 2` | `ordinaryIncome = 1000`, **`unclassifiedCredits = 100`**, `ordinaryExpenses = 0` | Salary `credits = 1000`; uncategorized `credits = 100` (not `ordinaryIncome`) |
| `PG-RLS-01` | User A & User B under `RLS_MODE=on` with `artha_app` role | User A register sees zero User B rows; unset `app.current_user_id` -> `0` rows/totals | User A ordinary summary & anomaly baseline see zero User B rows | Payee report isolated to User A |
| `PG-FX-01` | `INR` `₹100` + `USD` `$10`: (a) `USD->INR` rate present; (b) `USD->INR` rate missing | `byCurrency` retains `INR` and `USD` native buckets | (a) `fxComplete = true`, `missingCurrencies = []`, `missingRatePairs = []`, `convertedTotals != null`; (b) **`fxComplete = false`**, `missingCurrencies = ['USD']`, `missingRatePairs = ['USD->INR']`, **`ordinaryIncome = null`, `ordinaryExpenses = null`, `netOrdinaryCashFlow = null`, `unclassifiedCredits = null`, `convertedTotals = null`**, `byCurrency` native buckets retained | (b) `fxComplete = false`, `missingCurrencies = ['USD']`, `missingRatePairs = ['USD->INR']`, `totalSpending = null` |
| `PG-PRIV-01` | Payee M_below with `2` tx (`< MIN_AGGREGATION_COUNT=3`: `-₹100`, `+₹25` credit); Payee M_above with `3` tx (`>= 3`: `-₹40`, `-₹60`, `+₹15` credit) | Register lists all rows normally | Ordinary category totals unaffected by payee folding | `compare_periods(groupBy='payee')`: M_below suppressed (`total=100`, `credits=25` folded into `"Other (aggregated)"`, no individual identity leaked); M_above emitted as named row (`total=100`, `credits=15`) |
| `PG-ADAPT-01` | Same ledger via REST, AI, MCP, `CoachService`, `AnomalyDetectionService` | REST `/summary` and `artha://recent-transactions` match register contract | REST `/ordinary-summary`, `BuiltInReports`, AI/MCP `list_transactions` / `compare_periods` / `get_report`, `artha://financial-summary`, `CoachService`, `AnomalyDetectionService` match identical shared domain numbers & nullability | `PayeeInfoWidget`, `PayeeSummaryCards`, `getSpendingByPayee`, `compare_periods('payee')` match gross `total` + separate `credits` |

### Final list of acceptance tests (required across layers before release)
1. **Database & Domain SQL (`PG-*` on disposable PG + production image):** `PG-VOID-01`, `PG-VOID-02`, `PG-REFUND-01`, `PG-REFUND-02`, `PG-SPLIT-01`, `PG-SPLIT-02`, `PG-INV-01`, `PG-XFER-01`, `PG-CRED-01`, `PG-RLS-01`, `PG-FX-01`, `PG-PRIV-01` (below-threshold `< 3` suppression + above-threshold `>= 3` emission for both outflows and `credits`), and `PG-ADAPT-01`.
2. **REST, AI, MCP & Internal Service Contract Tests:** DTO validation (`400` on invalid dates/amounts/UUIDs), `GET /transactions/summary` backward compatibility (`VOID` count vs `₹0` movement), `GET /transactions/ordinary-summary` native vs converted fields & `fxComplete: false` `null` scalar enforcement, `BuiltInReportsService` (`SpendingByPayeeResponse.credits` + `fxComplete: false`), `ToolExecutorService` (`list_transactions`, `compare_periods`, `get_report`), `McpTransactionsTools` / `McpReportsTools` / `McpFinancialSummaryResource` / `McpRecentTransactionsResource`, `CoachService.weeklyMetrics`, and `AnomalyDetectionService.categorySpend`.
3. **Frontend Component & Playwright E2E Tests:** `BankingDetailView` register continuity, `CategoryInfoWidget` & `/categories/[id]` ordinary summary + negative net spend + `VOID` excluded from average denominators, `PayeeInfoWidget` & `PayeeSummaryCards` (`/payees/[id]`) gross outflow + separate credits alignment, `ExpensesPieChart` & `IncomeExpensesBarChart` consuming authoritative backend endpoints (loading/error/`fxComplete: false` states, zero client-side financial rules, drill-down URL parity), and end-to-end verification on migration-built production images.

---

## 7. Final implementation dependency sequence (post-authorization)

1. **Step 1 — Shared ordinary domain service (backend foundation):** Implement the single shared ordinary income/spending domain service (`VOID`/transfer/investment exclusions via `investment-filter.util.ts`, mixed-split preservation, category refund netting allowing negative net, `unclassifiedCredits`, strict `fxComplete: false` scalar `null` + `byCurrency` native retention). *No schema migration.*
2. **Step 2 — Register `VOID` movement fix & dedicated ordinary endpoint:** Update register queries (`GET /transactions/summary`, `/grouped-totals`, `/monthly-totals`, `artha://recent-transactions`) so visible `VOID` rows stay in `transactionCount` with `₹0` movement and are excluded from average denominators. Expose `GET /transactions/ordinary-summary` (and ordinary category/period endpoints needed by dashboard charts) without breaking `/transactions/summary`.
3. **Step 3 — Migrate backend reports, internal services, AI & MCP adapters:** Migrate `BuiltInReportsService` (adding `credits` on `getSpendingByPayee` and replacing `ReportCurrencyService`'s silent unconverted fallback with `fxComplete: false`), `CoachService`, `AnomalyDetectionService`, AI/MCP `list_transactions`, `compare_periods` (adding `period1Credits`/`period2Credits` under `MIN_AGGREGATION_COUNT` privacy folding), and `artha://financial-summary` onto Step 1's shared domain service.
4. **Step 4 — Migrate frontend widgets & dashboard charts (depends on Steps 2–3):** Switch `CategoryInfoWidget`, `/categories/[id]`, `PayeeInfoWidget`, `/payees/[id]` (`PayeeSummaryCards` aligned to gross outflow + separate credits), `ExpensesPieChart`, and `IncomeExpensesBarChart` to Step 2's authoritative backend endpoints; remove client-side transaction-page aggregation/classification; keep `BankingDetailView` on `/transactions/summary`; render `fxComplete: false` warnings and preserve drill-down parity.
5. **Step 5 — Golden fixture promotion & full multi-layer acceptance (depends on Steps 1–4):** Update `golden-financial-fixture.integration.spec.ts` and run all DB (`PG-*`), adapter, component, and Playwright E2E acceptance suites on disposable PostgreSQL and migration-built production images.

---

## 8. Remaining technical status & deferred items

- **Deferred schema enhancement:** No `transaction_type` column exists on `transactions` (`database/schema.sql`, `transaction.entity.ts`). Uncategorized positive non-transfer, non-investment credits remain `unclassifiedCredits` in V1; adding an explicit `transaction_type` column/discriminator is deferred and requires a separate approved product/schema decision.
- **No remaining open accounting ambiguities:** All 20 accounting/compatibility decisions plus payee privacy folding and dashboard chart ownership are resolved in documentation and await explicit owner authorization before implementation.

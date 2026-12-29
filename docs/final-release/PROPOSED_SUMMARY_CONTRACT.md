# Proposed summary contract — frozen owner-approved specification (20 decisions)

Status: **FROZEN OWNER-APPROVED SPECIFICATION — IMPLEMENTED 2026-12-10; the spec text below is unchanged and remains the source of truth.**  
Baseline commit: `e5c88944c93d2fae40ba05c853dd947b1769dc66` (`release/artha-private-v1`).  
**Authorization boundary (historical):** this text was originally documentation-only. The final execution mandate authorized implementation of exactly these decisions, and it is now implemented (one shared service, `GET /transactions/ordinary-summary` plus the category/period/payee endpoints, consumer migrations including AI/MCP, golden-fixture promotion). Evidence: `FINANCIAL_VERIFICATION.md`. **Real financial data remains NO-GO.**

---

## 1. Complete final accounting contract (all 20 approved decisions)

### A. Contract separation, endpoints & compatibility
1. **Preserve register endpoint:** Keep `GET /transactions/summary` as the **register-movement** endpoint and preserve its existing response shape (`totalIncome`, `totalExpenses`, `netCashFlow`, `transactionCount`, `firstTransactionDate`, `lastTransactionDate`, `byCurrency`). Do not silently repurpose existing fields.
2. **Dedicated ordinary endpoint:** Introduce `GET /transactions/ordinary-summary` as the dedicated **ordinary income/spending** endpoint with fields: `ordinaryIncome`, `ordinaryExpenses`, `netOrdinaryCashFlow`, `unclassifiedCredits`, `ordinaryTransactionCount`, `byCurrency`, `fxComplete`, `missingCurrencies`, `missingRatePairs`, `convertedTotals`. (Contract approved; implementation requires separate authorization.)
3. **Consumer compatibility:** Preserve existing REST, AI, and MCP field meanings and backward compatibility during deployment.
4. **One shared domain implementation:** Route all ordinary income/spending calculations (`GET /transactions/ordinary-summary`, `BuiltInReports`, `CoachService`, `AnomalyDetectionService`, AI tools, and MCP financial summaries) through one shared backend domain implementation.

### B. `VOID` row semantics
5. **Register counts:** Count visible `VOID` rows in register `transactionCount` (`GET /transactions/summary` and `artha://recent-transactions`).
6. **Register movement totals:** `VOID` rows contribute `₹0` to register movement totals (`totalIncome`, `totalExpenses`, `netCashFlow`, `byCurrency`, and register grouped/monthly totals).
7. **Averages & ordinary counts:** Exclude `VOID` rows from average-amount denominators and from ordinary transaction counts (`ordinaryTransactionCount` and AI/MCP ordinary summaries). Preserve visible `VOID` rows and their register-count behavior on register surfaces.
8. **Ordinary totals:** Exclude `VOID` rows from `ordinaryIncome`, `ordinaryExpenses`, `netOrdinaryCashFlow`, and `unclassifiedCredits` (`₹0`).

### C. Exclusions, transfers, investments & mixed splits
9. **Ordinary exclusions:** Exclude `VOID` rows, all own-account transfers (`isTransfer = true`, including categorized transfers and credit-card repayments, and split `transferAccountId IS NOT NULL`), and all investment-linked movements (`accountSubType = 'INVESTMENT_BROKERAGE'`, `investment_transactions` cash legs, and embedded `kind = 'investment'` / linked split lines). Use [investment-filter.util.ts](file:///home/ubuntu/git/artha/backend/src/common/investment-filter.util.ts) linkage predicates rather than `account_type` alone.
10. **Mixed splits:** Preserve ordinary sibling split lines while excluding investment-linked and transfer-linked split lines rather than discarding the split parent.
11. **Opening balances:** Stored on `accounts.opening_balance`, not as `Transaction` rows; never counted as register movement or ordinary income/spending.

### D. Category refunds & excess refunds
12. **Category-level refund netting:** Net positive refunds against expenses within their category (`netSpend = -(debits + credits)` within the category).
13. **Excess refunds:** Allow **negative** category net spending when refunds exceed expenses in a category (e.g., `₹50` expense + `₹80` refund = `-₹30` category net spending, reducing aggregate `ordinaryExpenses`). Do **not** reclassify excess refunds as `ordinaryIncome`.

### E. Uncategorized positive credits (deferred discriminator)
14. **Default to unclassified (V1):** Classify a positive credit as `ordinaryIncome` only when transaction type explicitly establishes income. Do not infer income from positive sign (`amount > 0`), account type, or absence of an expense category. Inspection of `database/schema.sql`, `Transaction` (`transaction.entity.ts`), and `CreateTransactionDto` confirms `Category.isIncome` exists on `categories` while **no `transaction_type` schema field is currently available on `Transaction`**. Therefore, uncategorized positive non-transfer, non-investment credits (`categoryId IS NULL`) **remain unclassified (`unclassifiedCredits`) in V1**. Do **not** add a schema field or migration in this phase; any future `transaction_type` discriminator is **deferred** and may only be revisited through a separately approved product/schema decision.

### F. Multi-currency completeness & incomplete FX scalar nullability
15. **Multi-currency completeness rules:** Keep native currency buckets separate in `byCurrency` and never silently sum unconverted native amounts across currencies as complete totals.
16. **Incomplete FX scalar totals (Decision 18):** When `fxComplete === false`:
    - `ordinaryIncome: null`
    - `ordinaryExpenses: null`
    - `netOrdinaryCashFlow: null`
    - `unclassifiedCredits: null` (when expressed as a converted aggregate)
    - `convertedTotals: null`
    - Retain native-currency values separately in `byCurrency` (never `null` for native per-currency buckets).
    - Populate `missingCurrencies` (sorted ISO currency codes) and `missingRatePairs` (sorted `"FROM->TO"` pairs).
    - Do not present partial or unconverted native sums as complete cross-currency totals.

### G. MCP, anomaly detection, payee privacy & dashboard chart ownership
17. **MCP & anomaly scope:** Use the shared ordinary income/spending implementation for `artha://financial-summary`, AI/MCP `list_transactions`, `compare_periods`, `get_report`/`generate_report`, `CoachService`, and `AnomalyDetectionService.categorySpend`. Keep `artha://recent-transactions` **register-based**.
18. **Payee gross outflows, separate credits & privacy folding:** Preserve **gross outflows** and show credits separately at payee level (`PayeeInfoWidget`, `getSpendingByPayee`, `compare_periods(groupBy='payee')`). Do not silently net refunds against payee spending or invent a payee attribution rule; preserve category-level refund netting. In `compare_periods(groupBy='payee')`, `period1Credits` and `period2Credits` **must** obey the same `MIN_AGGREGATION_COUNT` (`3`) threshold and `"Other (aggregated)"` suppression behavior as existing payee amounts so credits never bypass privacy folding.
19. **`PayeeSummaryCards` alignment (Decision 19):** Align `PayeeSummaryCards` on `/payees/[id]` with `PayeeInfoWidget` to display gross payee outflows and separate credits rather than `netEntityTotal` (`expenses - income`).
20. **Additive payee `credits` field (Decision 20):** On `getSpendingByPayee` and `compare_periods(groupBy='payee')`, preserve existing `total` (and `period1Amount`/`period2Amount`) as gross outflows and add a separate `credits` field (`period1Credits`/`period2Credits` in period comparison) without breaking existing response schemas or consumers.
21. **Dashboard chart calculation ownership:** `ExpensesPieChart` and `IncomeExpensesBarChart` **must** consume authoritative shared backend ordinary-summary/ordinary-breakdown results. Client-side code may format and render results, handle loading/error/incomplete-FX UI, and trigger drill-downs, but **must not** independently reimplement financial classification, transfer exclusions, investment exclusions, or refund netting. Register-based visualizations (e.g., account balance/register movement cards) remain register-based.

---

## 2. Frozen contract truth table

| Synthetic event | Ordinary income | Ordinary spending | Unclassified credits | Payee gross outflow / `credits` | Register (`count` / `movement`) |
|---|---:|---:|---:|---|---|
| `VOID` `₹5,000` expense | `₹0` | `₹0` | `₹0` | `₹0` / `₹0` (`VOID` excluded) | `+1` visible register count; `₹0` movement; excluded from ordinary count & avg denominator. |
| `₹25,100` `BUY` cash debit (`investment_transactions` leg) | `₹0` | `₹0` | `₹0` | Excluded (investment-linked) | Visible in `INVESTMENT_CASH` register (`-₹25,100`); excluded from ordinary spending. |
| `₹100` expense + `₹20` same-category refund (`Merchant A`) | `₹0` | `₹80` | `₹0` | `total: ₹100` / `credits: ₹20` | `+2` register count; `-₹100` outflow and `+₹20` inflow in register movements. |
| `₹50` expense + `₹80` same-category refund (`Merchant B`, excess refund) | `₹0` | `-₹30` | `₹0` | `total: ₹50` / `credits: ₹80` | `+2` register count; category net `-₹30` (reduces aggregate ordinary spending, **not** `ordinaryIncome`). |
| Own-account transfer `₹40` (bank-to-bank or card repayment, even if categorized) | `₹0` | `₹0` | `₹0` | Excluded (`isTransfer = true`) | Two reciprocal legs visible per account (`-₹40` / `+₹40`); `₹0` ordinary. |
| Split parent: `₹60` ordinary expense + `₹500` embedded `BUY` | `₹0` | `₹60` | `₹0` | `total: ₹60` / `credits: ₹0` | Ordinary `₹60` line preserved; `₹500` `BUY` split excluded. |
| Uncategorized `+₹100` credit (`categoryId IS NULL`, no income discriminator) | `₹0` | `₹0` | `+₹100` | `total: ₹0` / `credits: ₹100` (unclassified) | Visible `+₹100` inflow in register; left unclassified (not `ordinaryIncome`). |
| Categorized salary `+₹1,000` (`Category.isIncome = true`) | `+₹1,000` | `₹0` | `₹0` | `total: ₹0` / `credits: ₹1,000` | Visible `+₹1,000` inflow in register; `ordinaryIncome = ₹1,000`. |
| Multi-currency (`₹100` INR + `$10` USD) with missing `USD->INR` rate | `null` | `null` | `null` | `fxComplete: false`, `missingCurrencies: ['USD']`, `missingRatePairs: ['USD->INR']` | `byCurrency` keeps `INR` and `USD` native buckets separate; `convertedTotals: null`. |

---

## 3. Companion specification

Complete REST/AI/MCP/internal/UI compatibility matrix, endpoint/DTO/field definitions, FX nullability table (native vs. converted fields), payee-level specification, unclassified-credit audit, 13-case PostgreSQL verification truth table, layer test requirements, backward-compatible deployment sequence, and remaining technical questions live in `SUMMARY_CONTRACT_IMPACT_NOTE.md`.

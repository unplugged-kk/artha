import { Injectable } from "@nestjs/common";
import { Brackets, DataSource, EntityManager, SelectQueryBuilder } from "typeorm";
import { Transaction, TransactionStatus } from "./entities/transaction.entity";
import { SplitKind } from "./entities/split-kind.enum";
import { Category } from "../categories/entities/category.entity";
import { UserPreference } from "../users/entities/user-preference.entity";
import { ExchangeRateService } from "../currencies/exchange-rate.service";
import { withScopedDb } from "../common/db/scoped-db";
import { getAllCategoryIdsWithChildren } from "../common/category-tree.util";
import { applyInvestmentTransactionFilters, investmentLinkedSplitExclusion } from "../common/investment-filter.util";
import { convertWithRateLookup } from "../common/currency-conversion.util";
import { preferredCurrency } from "../common/default-currency.util";
import { FxAggregate, combineFxStates, fxStatus, type FxStatus } from "../common/fx-aggregate";
import { roundMoney, sumMoney, toMoneyNumber } from "../common/round.util";
import {
  buildTransactionSearchClause,
  escapeLikePattern,
} from "./transaction-search.util";
import { parseSearchTerm, SearchTermPreferences } from "./transaction-search-parse.util";
import { buildTagKeyFilterClause, TagKeyFilter } from "./tag-key-filter.util";

export interface OrdinarySummaryFilters {
  accountId?: string;
  accountIds?: string[];
  startDate?: string;
  endDate?: string;
  categoryId?: string;
  categoryIds?: string[];
  payeeId?: string;
  payeeIds?: string[];
  tagId?: string;
  tagIds?: string[];
  tagKeyFilters?: TagKeyFilter[];
  status?: TransactionStatus[];
  search?: string;
  amountMin?: number;
  amountMax?: number;
  /** Authorized joint account IDs visible alongside the caller's own ledger. */
  includeJointAccountIds?: string[];
}

export interface OrdinaryCurrencyBucket {
  currency: string;
  ordinaryIncome: number;
  ordinaryExpenses: number;
  netOrdinaryCashFlow: number;
  unclassifiedCredits: number;
  /** `sum(abs(amount))` over the same ordinary rows: the average's numerator. */
  grossMovement: number;
  ordinaryTransactionCount: number;
}

export interface OrdinaryConvertedTotals {
  currency: string;
  ordinaryIncome: number;
  ordinaryExpenses: number;
  netOrdinaryCashFlow: number;
  unclassifiedCredits: number;
  grossMovement: number;
}

export interface OrdinarySummaryResult {
  ordinaryIncome: number | null;
  ordinaryExpenses: number | null;
  netOrdinaryCashFlow: number | null;
  unclassifiedCredits: number | null;
  /**
   * `sum(abs(amount))` over the same ordinary rows, so an average is
   * `grossMovement / ordinaryTransactionCount` -- the gross numerator the
   * category widget has always shown, not the net one.
   */
  grossMovement: number | null;
  ordinaryTransactionCount: number;
  currency: string;
  fxComplete: boolean;
  missingCurrencies: string[];
  missingRatePairs: string[];
  convertedTotals: OrdinaryConvertedTotals | null;
  byCurrency: Record<string, OrdinaryCurrencyBucket>;
}

export interface OrdinaryCategoryCurrencyBucket {
  currency: string;
  netSpend: number;
  netAmount: number;
  /** `sum(abs(amount))` over the same ordinary rows: the historic average numerator. */
  grossMovement: number;
  transactionCount: number;
}

export interface OrdinaryCategoryBreakdownItem {
  categoryId: string | null;
  categoryName: string;
  parentId: string | null;
  color: string | null;
  icon: string | null;
  isIncome: boolean;
  netSpend: number | null;
  grossMovement: number | null;
  transactionCount: number;
  fxComplete: boolean;
  missingCurrencies: string[];
  missingRatePairs: string[];
  byCurrency: Record<string, OrdinaryCategoryCurrencyBucket>;
}

export interface OrdinaryCategoryBreakdownResult {
  categories: OrdinaryCategoryBreakdownItem[];
  totalSpending: number | null;
  unclassifiedCredits: number | null;
  ordinaryTransactionCount: number;
  currency: string;
  fxComplete: boolean;
  missingCurrencies: string[];
  missingRatePairs: string[];
}

export interface OrdinaryMonthlyCategoryItem {
  categoryId: string | null;
  categoryName: string;
  color: string | null;
  total: number | null;
  fxComplete: boolean;
  missingCurrencies: string[];
  missingRatePairs: string[];
}

export interface OrdinaryMonthlyCategoryMonth {
  month: string;
  categories: OrdinaryMonthlyCategoryItem[];
  totalSpending: number | null;
  fxComplete: boolean;
  missingCurrencies: string[];
  missingRatePairs: string[];
}

export interface OrdinaryMonthlyCategoryResult {
  data: OrdinaryMonthlyCategoryMonth[];
  currency: string;
  fxComplete: boolean;
  missingCurrencies: string[];
  missingRatePairs: string[];
}

export type OrdinaryPeriodGranularity = "week" | "month" | "year";

export interface OrdinaryPeriodPoint {
  period: string;
  /** ISO date of the bucket's first day, clipped to `startDate` when given. */
  startDate: string;
  /** ISO date of the bucket's last day, clipped to `endDate` when given. */
  endDate: string;
  ordinaryIncome: number | null;
  ordinaryExpenses: number | null;
  netOrdinaryCashFlow: number | null;
  unclassifiedCredits: number | null;
  grossMovement: number | null;
  ordinaryTransactionCount: number;
  fxComplete: boolean;
  missingCurrencies: string[];
  missingRatePairs: string[];
  byCurrency: Record<string, OrdinaryCurrencyBucket>;
}

export interface OrdinaryPeriodSeriesResult {
  granularity: OrdinaryPeriodGranularity;
  currency: string;
  fxComplete: boolean;
  missingCurrencies: string[];
  missingRatePairs: string[];
  totals: {
    ordinaryIncome: number | null;
    ordinaryExpenses: number | null;
    netOrdinaryCashFlow: number | null;
    unclassifiedCredits: number | null;
    ordinaryTransactionCount: number;
  };
  series: OrdinaryPeriodPoint[];
}

export interface OrdinaryPayeeCurrencyBucket {
  currency: string;
  outflows: number;
  credits: number;
  transactionCount: number;
}

export interface OrdinaryPayeeBreakdownItem {
  payeeId: string | null;
  payeeName: string;
  outflows: number | null;
  credits: number | null;
  /** Latest eligible (non-VOID/transfer/investment) date; `null` on folded rows. */
  lastTransactionDate: string | null;
  transactionCount: number;
  fxComplete: boolean;
  missingCurrencies: string[];
  missingRatePairs: string[];
  byCurrency: Record<string, OrdinaryPayeeCurrencyBucket>;
}

export interface OrdinaryPayeeBreakdownResult {
  payees: OrdinaryPayeeBreakdownItem[];
  lastTransactionDate: string | null;
  totalOutflows: number | null;
  totalCredits: number | null;
  currency: string;
  fxComplete: boolean;
  missingCurrencies: string[];
  missingRatePairs: string[];
}

export interface OrdinaryBucketQueryRow {
  currency: string;
  categoryId: string | null;
  isIncome: boolean | string | null;
  isUnclassifiedCredit: number | string | null;
  netAmount: number | string | null;
  grossAmount?: number | string | null;
}

export interface OrdinaryCountQueryRow {
  currency: string;
  ordinaryTransactionCount: number | string | null;
}

/**
 * Pure aggregation of pre-filtered ordinary transaction SQL groups into native
 * per-currency buckets and strict fail-closed cross-currency totals.
 *
 * Contract rules enforced:
 * - Income (`Category.isIncome === true`) adds to `ordinaryIncome`.
 * - Expense categories (`Category.isIncome === false`) net credits against
 *   debits within each category (`netSpend = -(debits + credits)`); excess
 *   refunds produce negative category net spending and reduce
 *   `ordinaryExpenses` without reclassifying into `ordinaryIncome`.
 * - Uncategorized debits (`categoryId === null && amount <= 0`) add to
 *   `ordinaryExpenses`.
 * - Uncategorized positive credits (`categoryId === null && amount > 0`) stay
 *   isolated in `unclassifiedCredits` (never offset debits or become income).
 * - Missing FX rates for any active currency withhold all converted scalars as
 *   `null` (`fxComplete: false`) while preserving `byCurrency` native totals.
 */
export function aggregateOrdinarySummary(params: {
  bucketRows: OrdinaryBucketQueryRow[];
  countRows: OrdinaryCountQueryRow[];
  displayCurrency: string;
  rates: ReadonlyMap<string, number>;
}): OrdinarySummaryResult {
  const { bucketRows, countRows, displayCurrency, rates } = params;

  const countsByCurrency = new Map<string, number>();
  let totalCount = 0;
  for (const row of countRows) {
    if (!row.currency) continue;
    const count = Math.trunc(Number(row.ordinaryTransactionCount) || 0);
    countsByCurrency.set(
      row.currency,
      (countsByCurrency.get(row.currency) ?? 0) + count,
    );
    totalCount += count;
  }

  const incomeParts = new Map<string, number[]>();
  const expenseParts = new Map<string, number[]>();
  const unclassifiedParts = new Map<string, number[]>();
  const grossParts = new Map<string, number[]>();
  const currencies = new Set<string>(countsByCurrency.keys());

  const pushPart = (
    map: Map<string, number[]>,
    currency: string,
    value: number,
  ) => {
    const existing = map.get(currency);
    if (existing) existing.push(value);
    else map.set(currency, [value]);
  };

  for (const row of bucketRows) {
    const currency = row.currency;
    if (!currency) continue;
    currencies.add(currency);

    const signedNet = toMoneyNumber(row.netAmount);
    pushPart(grossParts, currency, Math.abs(toMoneyNumber(row.grossAmount)));
    const hasCategory = row.categoryId !== null && row.categoryId !== undefined;
    const isIncome = row.isIncome === true || row.isIncome === "true";
    const isUnclassifiedCredit =
      Number(row.isUnclassifiedCredit) === 1 || (!hasCategory && signedNet > 0);

    if (hasCategory && isIncome) {
      pushPart(incomeParts, currency, signedNet);
    } else if (isUnclassifiedCredit) {
      pushPart(unclassifiedParts, currency, signedNet);
    } else {
      // Both categorized expense buckets (already signed-netted in SQL per category)
      // and uncategorized debits contribute `-signedNet` to ordinaryExpenses.
      // When category refunds exceed category expenses, `signedNet > 0`, so
      // `-signedNet < 0` reduces aggregate `ordinaryExpenses` cleanly.
      pushPart(expenseParts, currency, -signedNet);
    }
  }

  const byCurrency: Record<string, OrdinaryCurrencyBucket> = {};
  const sortedCurrencies = [...currencies].sort();

  const incomeAgg = new FxAggregate();
  const expensesAgg = new FxAggregate();
  const unclassifiedAgg = new FxAggregate();
  const grossAgg = new FxAggregate();
  const missingCurrencySet = new Set<string>();
  const getRate = (from: string, to: string) => rates.get(`${from}->${to}`);

  for (const currency of sortedCurrencies) {
    const ordinaryIncome = sumMoney(incomeParts.get(currency) ?? []);
    const ordinaryExpenses = sumMoney(expenseParts.get(currency) ?? []);
    const unclassifiedCredits = sumMoney(unclassifiedParts.get(currency) ?? []);
    const netOrdinaryCashFlow = roundMoney(ordinaryIncome - ordinaryExpenses);
    const grossMovement = sumMoney(grossParts.get(currency) ?? []);
    const ordinaryTransactionCount = countsByCurrency.get(currency) ?? 0;

    byCurrency[currency] = {
      currency,
      ordinaryIncome,
      ordinaryExpenses,
      netOrdinaryCashFlow,
      unclassifiedCredits,
      grossMovement,
      ordinaryTransactionCount,
    };

    const convIncome = convertWithRateLookup(
      ordinaryIncome,
      currency,
      displayCurrency,
      getRate,
    );
    const convExpenses = convertWithRateLookup(
      ordinaryExpenses,
      currency,
      displayCurrency,
      getRate,
    );
    const convUnclassified = convertWithRateLookup(
      unclassifiedCredits,
      currency,
      displayCurrency,
      getRate,
    );
    const convGross = convertWithRateLookup(
      grossMovement,
      currency,
      displayCurrency,
      getRate,
    );

    if (
      convIncome === null ||
      convExpenses === null ||
      convUnclassified === null ||
      convGross === null
    ) {
      missingCurrencySet.add(currency);
    }

    incomeAgg.add(convIncome, currency, displayCurrency);
    expensesAgg.add(convExpenses, currency, displayCurrency);
    unclassifiedAgg.add(convUnclassified, currency, displayCurrency);
    grossAgg.add(convGross, currency, displayCurrency);
  }

  const fxComplete =
    incomeAgg.isComplete &&
    expensesAgg.isComplete &&
    unclassifiedAgg.isComplete &&
    grossAgg.isComplete &&
    missingCurrencySet.size === 0;

  if (!fxComplete) {
    const pairSet = new Set<string>([
      ...incomeAgg.missingPairs,
      ...expensesAgg.missingPairs,
      ...unclassifiedAgg.missingPairs,
      ...grossAgg.missingPairs,
    ]);
    return {
      ordinaryIncome: null,
      ordinaryExpenses: null,
      netOrdinaryCashFlow: null,
      unclassifiedCredits: null,
      grossMovement: null,
      ordinaryTransactionCount: totalCount,
      currency: displayCurrency,
      fxComplete: false,
      missingCurrencies: [...missingCurrencySet].sort(),
      missingRatePairs: [...pairSet].sort(),
      convertedTotals: null,
      byCurrency,
    };
  }

  const ordinaryIncome = roundMoney(incomeAgg.total ?? 0);
  const ordinaryExpenses = roundMoney(expensesAgg.total ?? 0);
  const netOrdinaryCashFlow = roundMoney(ordinaryIncome - ordinaryExpenses);
  const unclassifiedCredits = roundMoney(unclassifiedAgg.total ?? 0);
  const grossMovement = roundMoney(grossAgg.total ?? 0);

  return {
    ordinaryIncome,
    ordinaryExpenses,
    netOrdinaryCashFlow,
    unclassifiedCredits,
    grossMovement,
    ordinaryTransactionCount: totalCount,
    currency: displayCurrency,
    fxComplete: true,
    missingCurrencies: [],
    missingRatePairs: [],
    convertedTotals: {
      currency: displayCurrency,
      ordinaryIncome,
      ordinaryExpenses,
      netOrdinaryCashFlow,
      unclassifiedCredits,
      grossMovement,
    },
    byCurrency,
  };
}

function mergeIdFilters(single?: string, list?: string[]): string[] {
  const merged = new Set<string>();
  if (single) merged.add(single);
  if (list) {
    for (const item of list) {
      if (item) merged.add(item);
    }
  }
  return [...merged];
}

/**
 * Days to shift a date before `DATE_TRUNC('week', ...)` so the bucket starts on
 * the user's `weekStartsOn` (0=Sunday). ISO weeks start Monday, so Monday is a
 * zero shift and Sunday shifts by six.
 */
export function weekStartOffsetDays(weekStartsOn: number | null | undefined): number {
  const day = Number.isInteger(weekStartsOn) ? Number(weekStartsOn) : 1;
  return ((Math.min(6, Math.max(0, day)) + 6) % 7);
}

function addDaysIso(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * Calendar bounds of one period bucket, clipped to the requested range so a
 * chart drill-down never asks for days outside the window it was drawn for.
 */
export function ordinaryPeriodBounds(
  period: string,
  granularity: OrdinaryPeriodGranularity,
  range: { startDate?: string; endDate?: string } = {},
): { startDate: string; endDate: string } {
  let start: string;
  let end: string;
  if (granularity === "week") {
    start = period;
    end = addDaysIso(period, 6);
  } else if (granularity === "year") {
    start = `${period}-01-01`;
    end = `${period}-12-31`;
  } else {
    const [year, month] = period.split("-");
    start = `${year}-${month}-01`;
    end = new Date(Date.UTC(Number(year), Number(month), 0))
      .toISOString()
      .slice(0, 10);
  }
  if (range.startDate && range.startDate > start) start = range.startDate;
  if (range.endDate && range.endDate < end) end = range.endDate;
  return { startDate: start, endDate: end };
}

/**
 * Single source of truth for ordinary income, ordinary spending, category refund
 * netting, unclassified positive credits, and strict FX completeness across
 * reporting, AI/MCP, and coaching surfaces.
 */
@Injectable()
export class OrdinaryCashSummaryService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly exchangeRateService: ExchangeRateService,
  ) {}

  async getOrdinarySummary(
    userId: string,
    filters: OrdinarySummaryFilters = {},
  ): Promise<OrdinarySummaryResult> {
    return withScopedDb(this.dataSource, async (manager) => {
      const pref = await manager.getRepository(UserPreference).findOne({
        where: { userId },
      });
      const displayCurrency = preferredCurrency(pref);
      const searchPrefs: SearchTermPreferences = {
        numberFormat: pref?.numberFormat,
        dateFormat: pref?.dateFormat,
      };

      const resolvedCategoryFilter = await this.resolveCategoryFilter(
        manager,
        userId,
        mergeIdFilters(filters.categoryId, filters.categoryIds),
      );

      if (resolvedCategoryFilter.impossible) {
        return aggregateOrdinarySummary({
          bucketRows: [],
          countRows: [],
          displayCurrency,
          rates: new Map(),
        });
      }

      const amountExpr = "COALESCE(splits.amount, transaction.amount)";
      const categoryIdExpr = "COALESCE(splits.categoryId, transaction.categoryId)";
      const isIncomeExpr =
        "COALESCE(splitCategory.isIncome, txCategory.isIncome, false)";
      const isUnclassifiedCreditExpr =
        `CASE WHEN ${categoryIdExpr} IS NULL AND ${amountExpr} > 0 THEN 1 ELSE 0 END`;

      const bucketQb = this.createBaseOrdinaryQuery(
        manager,
        userId,
        filters,
        searchPrefs,
        resolvedCategoryFilter,
      );
      bucketQb
        .select("transaction.currencyCode", "currency")
        .addSelect(categoryIdExpr, "categoryId")
        .addSelect(isIncomeExpr, "isIncome")
        .addSelect(isUnclassifiedCreditExpr, "isUnclassifiedCredit")
        .addSelect(`COALESCE(SUM(${amountExpr}), 0)`, "netAmount")
        .addSelect(`COALESCE(SUM(ABS(${amountExpr})), 0)`, "grossAmount")
        .groupBy("transaction.currencyCode")
        .addGroupBy(categoryIdExpr)
        .addGroupBy(isIncomeExpr)
        .addGroupBy(isUnclassifiedCreditExpr);

      const countQb = this.createBaseOrdinaryQuery(
        manager,
        userId,
        filters,
        searchPrefs,
        resolvedCategoryFilter,
      );
      countQb
        .select("transaction.currencyCode", "currency")
        .addSelect("COUNT(DISTINCT transaction.id)", "ordinaryTransactionCount")
        .groupBy("transaction.currencyCode");

      const [bucketRows, countRows, latestRates] = await Promise.all([
        bucketQb.getRawMany<OrdinaryBucketQueryRow>(),
        countQb.getRawMany<OrdinaryCountQueryRow>(),
        this.exchangeRateService.getLatestRates(),
      ]);

      const rateMap = new Map<string, number>();
      for (const rate of latestRates) {
        rateMap.set(
          `${rate.fromCurrency}->${rate.toCurrency}`,
          Number(rate.rate),
        );
      }

      return aggregateOrdinarySummary({
        bucketRows,
        countRows,
        displayCurrency,
        rates: rateMap,
      });
    });
  }

  private async resolveCategoryFilter(
    manager: EntityManager,
    userId: string,
    rawCategoryIds: string[],
  ): Promise<{
    active: boolean;
    impossible: boolean;
    hasUncategorized: boolean;
    expandedIds: string[];
  }> {
    if (rawCategoryIds.length === 0) {
      return {
        active: false,
        impossible: false,
        hasUncategorized: false,
        expandedIds: [],
      };
    }

    const hasUncategorized = rawCategoryIds.includes("uncategorized");
    const hasTransfer = rawCategoryIds.includes("transfer");
    const regularIds = rawCategoryIds.filter(
      (id) => id !== "uncategorized" && id !== "transfer",
    );

    const expandedIds =
      regularIds.length > 0
        ? await getAllCategoryIdsWithChildren(
            manager.getRepository(Category),
            userId,
            regularIds,
          )
        : [];

    // Own-account transfers are excluded from ordinary summaries, so a filter
    // asking solely for the synthetic "transfer" bucket matches zero rows.
    const impossible =
      hasTransfer && !hasUncategorized && expandedIds.length === 0;

    return {
      active: true,
      impossible,
      hasUncategorized,
      expandedIds,
    };
  }

  private createBaseOrdinaryQuery(
    manager: EntityManager,
    userId: string,
    filters: OrdinarySummaryFilters,
    searchPrefs: SearchTermPreferences,
    categoryFilter: {
      active: boolean;
      hasUncategorized: boolean;
      expandedIds: string[];
    },
  ): SelectQueryBuilder<Transaction> {
    const qb = manager
      .getRepository(Transaction)
      .createQueryBuilder("transaction")
      .innerJoin("transaction.account", "account")
      .leftJoin("transaction.category", "txCategory")
      .leftJoin("transaction.splits", "splits")
      .leftJoin("splits.category", "splitCategory");

    const jointIds = (filters.includeJointAccountIds ?? []).filter(Boolean);
    if (jointIds.length > 0) {
      qb.where(
        new Brackets((scope) => {
          scope
            .where("transaction.userId = :userId", { userId })
            .orWhere("transaction.accountId IN (:...ordinaryJointAccountIds)", {
              ordinaryJointAccountIds: jointIds,
            });
        }),
      );
    } else {
      qb.where("transaction.userId = :userId", { userId });
    }

    // Core ordinary-contract exclusions:
    // 1. Keep only parent/standalone rows (`parentTransactionId IS NULL`).
    // 2. Exclude VOID transactions from both totals and ordinary counts.
    // 3. Exclude all own-account transfers (`isTransfer = true`).
    // 4. Exclude brokerage sleeves and investment-linked transactions.
    // 5. Preserve ordinary sibling split lines while dropping transfer/investment
    //    split lines and empty split shells.
    qb.andWhere("transaction.parentTransactionId IS NULL")
      // `IS DISTINCT FROM`: a NULL status (the column has a default but is
      // nullable) is not VOID and must keep its movement.
      .andWhere("transaction.status IS DISTINCT FROM :ordinaryVoidStatus", {
        ordinaryVoidStatus: TransactionStatus.VOID,
      })
      .andWhere("transaction.isTransfer = false")
      .andWhere(
        "NOT EXISTS (SELECT 1 FROM accounts ord_ax WHERE ord_ax.user_id = transaction.userId AND ord_ax.asset_category_id IS NOT NULL AND ord_ax.asset_category_id = COALESCE(splits.categoryId, transaction.categoryId))",
      );

    applyInvestmentTransactionFilters(qb, "account", "transaction");

    qb.andWhere(
      new Brackets((splitScope) => {
        splitScope
          .where("transaction.isSplit = false AND splits.id IS NULL")
          .orWhere(
            `splits.id IS NOT NULL AND splits.transferAccountId IS NULL AND splits.kind IS DISTINCT FROM :ordinaryTransferSplitKind AND ${investmentLinkedSplitExclusion("splits")}`,
            { ordinaryTransferSplitKind: SplitKind.TRANSFER },
          );
      }),
    );

    const accountIds = mergeIdFilters(filters.accountId, filters.accountIds);
    if (accountIds.length > 0) {
      qb.andWhere("transaction.accountId IN (:...ordinaryAccountIds)", {
        ordinaryAccountIds: accountIds,
      });
    }

    if (filters.startDate) {
      qb.andWhere("transaction.transactionDate >= :ordinaryStartDate", {
        ordinaryStartDate: filters.startDate,
      });
    }

    if (filters.endDate) {
      qb.andWhere("transaction.transactionDate <= :ordinaryEndDate", {
        ordinaryEndDate: filters.endDate,
      });
    }

    if (filters.status && filters.status.length > 0) {
      qb.andWhere("transaction.status IN (:...ordinaryStatuses)", {
        ordinaryStatuses: filters.status,
      });
    }

    if (categoryFilter.active) {
      const effectiveCategoryExpr =
        "COALESCE(splits.categoryId, transaction.categoryId)";
      qb.andWhere(
        new Brackets((catScope) => {
          let added = false;
          if (categoryFilter.hasUncategorized) {
            catScope.where(`${effectiveCategoryExpr} IS NULL`);
            added = true;
          }
          if (categoryFilter.expandedIds.length > 0) {
            const method = added ? "orWhere" : "where";
            catScope[method](
              `${effectiveCategoryExpr} IN (:...ordinaryCategoryIds)`,
              { ordinaryCategoryIds: categoryFilter.expandedIds },
            );
          }
        }),
      );
    }

    const payeeIds = mergeIdFilters(filters.payeeId, filters.payeeIds);
    if (payeeIds.length > 0) {
      qb.andWhere("transaction.payeeId IN (:...ordinaryPayeeIds)", {
        ordinaryPayeeIds: payeeIds,
      });
    }

    if (filters.search && filters.search.trim()) {
      const trimmed = filters.search.trim();
      const parsedSearch = parseSearchTerm(trimmed, searchPrefs);
      qb.andWhere(
        buildTransactionSearchClause({
          transaction: "transaction",
          splits: "splits",
          paramName: "ordinarySearch",
          amountParamName: "ordinarySearchAmount",
          dateParamName: "ordinarySearchDate",
        }),
        {
          ordinarySearch: `%${escapeLikePattern(trimmed)}%`,
          ordinarySearchAmount: parsedSearch.amount,
          ordinarySearchDate: parsedSearch.date,
        },
      );
    }

    if (filters.amountMin !== undefined) {
      qb.andWhere("transaction.amount >= :ordinaryAmountMin", {
        ordinaryAmountMin: filters.amountMin,
      });
    }

    if (filters.amountMax !== undefined) {
      qb.andWhere("transaction.amount <= :ordinaryAmountMax", {
        ordinaryAmountMax: filters.amountMax,
      });
    }

    const tagIds = mergeIdFilters(filters.tagId, filters.tagIds);
    if (tagIds.length > 0) {
      qb.andWhere(
        new Brackets((tagScope) => {
          tagScope
            .where(
              "EXISTS (SELECT 1 FROM transaction_tags ord_tt WHERE ord_tt.transaction_id = transaction.id AND ord_tt.tag_id IN (:...ordinaryTagIds))",
              { ordinaryTagIds: tagIds },
            )
            .orWhere(
              "EXISTS (SELECT 1 FROM transaction_split_tags ord_tst WHERE ord_tst.transaction_split_id = splits.id AND ord_tst.tag_id IN (:...ordinaryTagIds))",
              { ordinaryTagIds: tagIds },
            );
        }),
      );
    }

    if (filters.tagKeyFilters && filters.tagKeyFilters.length > 0) {
      filters.tagKeyFilters.forEach((tkf, index) => {
        const { clause, params } = buildTagKeyFilterClause(
          "transaction",
          tkf,
          `ordinaryTkf${index}`,
        );
        qb.andWhere(clause, params);
      });
    }

    return qb;
  }

  private async loadRateMap(): Promise<Map<string, number>> {
    const latestRates = await this.exchangeRateService.getLatestRates();
    const rateMap = new Map<string, number>();
    for (const rate of latestRates) {
      rateMap.set(`${rate.fromCurrency}->${rate.toCurrency}`, Number(rate.rate));
    }
    return rateMap;
  }

  private async loadOrdinaryContext(
    manager: EntityManager,
    userId: string,
    filters: OrdinarySummaryFilters,
  ) {
    const pref = await manager.getRepository(UserPreference).findOne({
      where: { userId },
    });
    const displayCurrency = preferredCurrency(pref);
    const searchPrefs: SearchTermPreferences = {
      numberFormat: pref?.numberFormat,
      dateFormat: pref?.dateFormat,
    };
    const weekStartsOn = pref?.weekStartsOn ?? 1;
    const resolvedCategoryFilter = await this.resolveCategoryFilter(
      manager,
      userId,
      mergeIdFilters(filters.categoryId, filters.categoryIds),
    );
    return {
      displayCurrency,
      searchPrefs,
      weekStartsOn,
      resolvedCategoryFilter,
    };
  }

  /**
   * Ordinary category spending breakdown backed by the shared ordinary query.
   * Preserves negative category net spending (refunds > expenses) and never
   * flips excess refunds or uncategorized credits into category spending.
   */
  async getOrdinaryCategoryBreakdown(
    userId: string,
    filters: OrdinarySummaryFilters & {
      rollupToParent?: boolean;
      onlyExpenseCategories?: boolean;
    } = {},
  ): Promise<OrdinaryCategoryBreakdownResult> {
    const rollupToParent = filters.rollupToParent ?? false;
    const onlyExpenseCategories = filters.onlyExpenseCategories ?? true;

    return withScopedDb(this.dataSource, async (manager) => {
      const { displayCurrency, searchPrefs, resolvedCategoryFilter } =
        await this.loadOrdinaryContext(manager, userId, filters);

      if (resolvedCategoryFilter.impossible) {
        return {
          categories: [],
          totalSpending: 0,
          unclassifiedCredits: 0,
          ordinaryTransactionCount: 0,
          currency: displayCurrency,
          fxComplete: true,
          missingCurrencies: [],
          missingRatePairs: [],
        };
      }

      const amountExpr = "COALESCE(splits.amount, transaction.amount)";
      const categoryIdExpr = "COALESCE(splits.categoryId, transaction.categoryId)";
      const isIncomeExpr =
        "COALESCE(splitCategory.isIncome, txCategory.isIncome, false)";
      const isUnclassifiedCreditExpr =
        `CASE WHEN ${categoryIdExpr} IS NULL AND ${amountExpr} > 0 THEN 1 ELSE 0 END`;

      const bucketQb = this.createBaseOrdinaryQuery(
        manager,
        userId,
        filters,
        searchPrefs,
        resolvedCategoryFilter,
      );
      bucketQb
        .select("transaction.currencyCode", "currency")
        .addSelect(categoryIdExpr, "categoryId")
        .addSelect(isIncomeExpr, "isIncome")
        .addSelect(isUnclassifiedCreditExpr, "isUnclassifiedCredit")
        .addSelect(`COALESCE(SUM(${amountExpr}), 0)`, "netAmount")
        .addSelect(`COALESCE(SUM(ABS(${amountExpr})), 0)`, "grossMovement")
        .addSelect("COUNT(DISTINCT transaction.id)", "txCount")
        .groupBy("transaction.currencyCode")
        .addGroupBy(categoryIdExpr)
        .addGroupBy(isIncomeExpr)
        .addGroupBy(isUnclassifiedCreditExpr);

      const countQb = this.createBaseOrdinaryQuery(
        manager,
        userId,
        filters,
        searchPrefs,
        resolvedCategoryFilter,
      );
      countQb
        .select("transaction.currencyCode", "currency")
        .addSelect("COUNT(DISTINCT transaction.id)", "ordinaryTransactionCount")
        .groupBy("transaction.currencyCode");

      const [rawRows, countRows, categories, rateMap] = await Promise.all([
        bucketQb.getRawMany<{
          currency: string;
          categoryId: string | null;
          isIncome: boolean | string | null;
          isUnclassifiedCredit: number | string | null;
          netAmount: number | string | null;
          grossMovement: number | string | null;
          txCount: number | string | null;
        }>(),
        countQb.getRawMany<OrdinaryCountQueryRow>(),
        manager.getRepository(Category).find({ where: { userId } }),
        this.loadRateMap(),
      ]);

      const categoryMap = new Map(categories.map((c) => [c.id, c]));
      const summary = aggregateOrdinarySummary({
        bucketRows: rawRows.map((r) => ({
          currency: r.currency,
          categoryId: r.categoryId,
          isIncome: r.isIncome,
          isUnclassifiedCredit: r.isUnclassifiedCredit,
          netAmount: r.netAmount,
        })),
        countRows,
        displayCurrency,
        rates: rateMap,
      });

      const grouped = new Map<
        string,
        {
          categoryId: string | null;
          categoryName: string;
          parentId: string | null;
          color: string | null;
          icon: string | null;
          isIncome: boolean;
          byCurrency: Record<string, OrdinaryCategoryCurrencyBucket>;
          spendAgg: FxAggregate;
          grossAgg: FxAggregate;
          transactionCount: number;
        }
      >();

      for (const row of rawRows) {
        const isUnclassifiedCredit =
          row.categoryId == null && Number(row.isUnclassifiedCredit) === 1;
        if (isUnclassifiedCredit) continue;

        const isIncome =
          row.isIncome === true || row.isIncome === "true" || row.isIncome === "1";
        if (onlyExpenseCategories && isIncome) continue;

        const cat = row.categoryId ? categoryMap.get(row.categoryId) ?? null : null;
        let resolvedId: string | null = cat ? cat.id : null;
        let categoryName = "Uncategorized";
        let parentId: string | null = null;
        let color: string | null = null;
        let icon: string | null = null;

        if (cat) {
          const parentCat = cat.parentId ? categoryMap.get(cat.parentId) ?? null : null;
          if (rollupToParent && parentCat) {
            resolvedId = parentCat.id;
            categoryName = parentCat.name;
            parentId = parentCat.parentId ?? null;
            color = parentCat.color ?? null;
            icon = parentCat.icon ?? null;
          } else {
            resolvedId = cat.id;
            categoryName =
              parentCat && !rollupToParent ? `${parentCat.name}: ${cat.name}` : cat.name;
            parentId = cat.parentId ?? null;
            color = cat.color ?? null;
            icon = cat.icon ?? null;
          }
        }

        const key = resolvedId ?? "__uncategorized__";
        let entry = grouped.get(key);
        if (!entry) {
          entry = {
            categoryId: resolvedId,
            categoryName,
            parentId,
            color,
            icon,
            isIncome,
            byCurrency: {},
            spendAgg: new FxAggregate(),
            grossAgg: new FxAggregate(),
            transactionCount: 0,
          };
          grouped.set(key, entry);
        }

        const netAmount = toMoneyNumber(row.netAmount);
        const netSpend = roundMoney(-netAmount);
        const grossMovement = roundMoney(toMoneyNumber(row.grossMovement));
        const txCount = Number(row.txCount) || 0;
        const currency = row.currency || displayCurrency;

        const existingBucket = entry.byCurrency[currency];
        if (existingBucket) {
          existingBucket.netAmount = roundMoney(existingBucket.netAmount + netAmount);
          existingBucket.netSpend = roundMoney(existingBucket.netSpend + netSpend);
          existingBucket.grossMovement = roundMoney(
            existingBucket.grossMovement + grossMovement,
          );
          existingBucket.transactionCount += txCount;
        } else {
          entry.byCurrency[currency] = {
            currency,
            netSpend,
            netAmount: roundMoney(netAmount),
            grossMovement,
            transactionCount: txCount,
          };
        }
        entry.transactionCount += txCount;

        const converted = convertWithRateLookup(
          netSpend,
          currency,
          displayCurrency,
          (f, t) => rateMap.get(`${f}->${t}`),
        );
        if (converted == null) {
          entry.spendAgg.add(null, currency, displayCurrency);
        } else {
          entry.spendAgg.addConverted(converted);
        }
        const convertedGross = convertWithRateLookup(
          grossMovement,
          currency,
          displayCurrency,
          (f, t) => rateMap.get(`${f}->${t}`),
        );
        if (convertedGross == null) {
          entry.grossAgg.add(null, currency, displayCurrency);
        } else {
          entry.grossAgg.addConverted(convertedGross);
        }
      }

      const items: OrdinaryCategoryBreakdownItem[] = Array.from(grouped.values())
        .map((entry) => {
          const fx = fxStatus(entry.spendAgg);
          return {
            categoryId: entry.categoryId,
            categoryName: entry.categoryName,
            parentId: entry.parentId,
            color: entry.color,
            icon: entry.icon,
            isIncome: entry.isIncome,
            netSpend: fx.fxComplete ? roundMoney(entry.spendAgg.total ?? 0) : null,
            grossMovement: fx.fxComplete
              ? roundMoney(entry.grossAgg.total ?? 0)
              : null,
            transactionCount: entry.transactionCount,
            fxComplete: fx.fxComplete,
            missingCurrencies: fx.missingCurrencies,
            missingRatePairs: fx.missingRatePairs,
            byCurrency: entry.byCurrency,
          };
        })
        .sort((a, b) => (b.netSpend ?? 0) - (a.netSpend ?? 0));

      return {
        categories: items,
        totalSpending: summary.ordinaryExpenses,
        unclassifiedCredits: summary.unclassifiedCredits,
        ordinaryTransactionCount: summary.ordinaryTransactionCount,
        currency: displayCurrency,
        fxComplete: summary.fxComplete,
        missingCurrencies: summary.missingCurrencies,
        missingRatePairs: summary.missingRatePairs,
      };
    });
  }

  /**
   * Signed category spending per month, computed before the display top-ten
   * cap. Every expense category (including excess refunds) contributes to the
   * month's total; missing FX withholds the affected category/month totals
   * while keeping the complete ones rather than dropping rows.
   */
  async getOrdinaryMonthlyCategoryBreakdown(
    userId: string,
    filters: OrdinarySummaryFilters = {},
  ): Promise<OrdinaryMonthlyCategoryResult> {
    return withScopedDb(this.dataSource, async (manager) => {
      const { displayCurrency, searchPrefs, resolvedCategoryFilter } =
        await this.loadOrdinaryContext(manager, userId, filters);

      if (resolvedCategoryFilter.impossible) {
        return {
          data: [],
          currency: displayCurrency,
          fxComplete: true,
          missingCurrencies: [],
          missingRatePairs: [],
        };
      }

      const amountExpr = "COALESCE(splits.amount, transaction.amount)";
      const categoryIdExpr = "COALESCE(splits.categoryId, transaction.categoryId)";
      const isIncomeExpr =
        "COALESCE(splitCategory.isIncome, txCategory.isIncome, false)";
      const isUnclassifiedCreditExpr =
        `CASE WHEN ${categoryIdExpr} IS NULL AND ${amountExpr} > 0 THEN 1 ELSE 0 END`;
      const monthExpr = "TO_CHAR(transaction.transactionDate, 'YYYY-MM')";

      const bucketQb = this.createBaseOrdinaryQuery(
        manager,
        userId,
        filters,
        searchPrefs,
        resolvedCategoryFilter,
      );
      bucketQb
        .select(monthExpr, "month")
        .addSelect("transaction.currencyCode", "currency")
        .addSelect(categoryIdExpr, "categoryId")
        .addSelect(isIncomeExpr, "isIncome")
        .addSelect(isUnclassifiedCreditExpr, "isUnclassifiedCredit")
        .addSelect(`COALESCE(SUM(${amountExpr}), 0)`, "netAmount")
        .groupBy(monthExpr)
        .addGroupBy("transaction.currencyCode")
        .addGroupBy(categoryIdExpr)
        .addGroupBy(isIncomeExpr)
        .addGroupBy(isUnclassifiedCreditExpr);

      const [rows, categories, rateMap] = await Promise.all([
        bucketQb.getRawMany<{
          month: string;
          currency: string;
          categoryId: string | null;
          isIncome: boolean | string | null;
          isUnclassifiedCredit: number | string | null;
          netAmount: number | string | null;
        }>(),
        manager.getRepository(Category).find({ where: { userId } }),
        this.loadRateMap(),
      ]);

      const categoryMap = new Map(categories.map((c) => [c.id, c]));
      const kindOf = (categoryId: string | null) => {
        const category = categoryId ? categoryMap.get(categoryId) ?? null : null;
        const parent = category?.parentId
          ? categoryMap.get(category.parentId) ?? null
          : null;
        return {
          key: parent?.id ?? category?.id ?? "__uncategorized__",
          categoryId: parent?.id ?? category?.id ?? null,
          categoryName: parent?.name ?? category?.name ?? "Uncategorized",
          color: parent?.color ?? category?.color ?? null,
        };
      };
      const monthBuckets = new Map<
        string,
        {
          total: FxAggregate;
          categories: Map<string, { agg: FxAggregate }>;
        }
      >();
      const categoryMeta = new Map<
        string,
        { categoryId: string | null; categoryName: string; color: string | null }
      >();

      for (const row of rows) {
        const isUnclassifiedCredit =
          row.categoryId == null && Number(row.isUnclassifiedCredit) === 1;
        if (isUnclassifiedCredit) continue;
        const isIncome =
          row.isIncome === true || row.isIncome === "true" || row.isIncome === "1";
        if (isIncome) continue;

        const meta = kindOf(row.categoryId);
        categoryMeta.set(meta.key, meta);
        let month = monthBuckets.get(row.month);
        if (!month) {
          month = { total: new FxAggregate(), categories: new Map() };
          monthBuckets.set(row.month, month);
        }
        let category = month.categories.get(meta.key);
        if (!category) {
          category = { agg: new FxAggregate() };
          month.categories.set(meta.key, category);
        }
        const currency = row.currency || displayCurrency;
        const netSpend = roundMoney(-toMoneyNumber(row.netAmount));
        const converted = convertWithRateLookup(
          netSpend,
          currency,
          displayCurrency,
          (from, to) => rateMap.get(`${from}->${to}`),
        );
        category.agg.add(converted, currency, displayCurrency);
        month.total.add(converted, currency, displayCurrency);
      }

      const periodAggregates = new Map<string, FxAggregate>();
      for (const month of monthBuckets.values()) {
        for (const [key, category] of month.categories) {
          const aggregate = periodAggregates.get(key);
          if (aggregate) aggregate.merge(category.agg);
          else {
            const copy = new FxAggregate();
            copy.merge(category.agg);
            periodAggregates.set(key, copy);
          }
        }
      }
      const topCategories = [...periodAggregates.entries()]
        .sort(([idA, a], [idB, b]) => {
          if (a.total !== null && b.total !== null) return b.total - a.total;
          if (a.total !== null) return -1;
          if (b.total !== null) return 1;
          return idA.localeCompare(idB);
        })
        .slice(0, 10)
        .map(([key]) => key);

      const monthStates: FxStatus[] = [];
      const data: OrdinaryMonthlyCategoryMonth[] = [...monthBuckets.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([month, bucket]) => {
          const totalState = fxStatus(bucket.total);
          monthStates.push(totalState);
          return {
            month,
            categories: topCategories.map((key) => {
              const entry = bucket.categories.get(key);
              const status = fxStatus(entry?.agg ?? new FxAggregate());
              const meta = categoryMeta.get(key)!;
              return {
                ...meta,
                total: status.fxComplete
                  ? roundMoney(entry?.agg.total ?? 0)
                  : null,
                ...status,
              };
            }),
            totalSpending: totalState.fxComplete
              ? roundMoney(bucket.total.total ?? 0)
              : null,
            ...totalState,
          };
        });
      const state = combineFxStates(monthStates);
      return {
        data,
        currency: displayCurrency,
        ...state,
      };
    });
  }

  /**
   * Ordinary income/expense period series backed by `aggregateOrdinarySummary`.
   * Powers Income vs Expenses dashboard chart, built-in income reports, and
   * period-grouped AI/MCP breakdowns.
   */
  async getOrdinaryPeriodSeries(
    userId: string,
    filters: OrdinarySummaryFilters & {
      granularity?: OrdinaryPeriodGranularity;
    } = {},
  ): Promise<OrdinaryPeriodSeriesResult> {
    const granularity: OrdinaryPeriodGranularity = filters.granularity ?? "month";

    return withScopedDb(this.dataSource, async (manager) => {
      const {
        displayCurrency,
        searchPrefs,
        weekStartsOn,
        resolvedCategoryFilter,
      } = await this.loadOrdinaryContext(manager, userId, filters);

      // The offset is a clamped integer, so interpolating it cannot carry input.
      const weekOffset = weekStartOffsetDays(weekStartsOn);
      const periodExpr =
        granularity === "week"
          ? `TO_CHAR(DATE_TRUNC('week', transaction.transactionDate - INTERVAL '${weekOffset} days') + INTERVAL '${weekOffset} days', 'YYYY-MM-DD')`
          : granularity === "year"
            ? "TO_CHAR(transaction.transactionDate, 'YYYY')"
            : "TO_CHAR(transaction.transactionDate, 'YYYY-MM')";

      if (resolvedCategoryFilter.impossible) {
        return {
          granularity,
          currency: displayCurrency,
          fxComplete: true,
          missingCurrencies: [],
          missingRatePairs: [],
          totals: {
            ordinaryIncome: 0,
            ordinaryExpenses: 0,
            netOrdinaryCashFlow: 0,
            unclassifiedCredits: 0,
            ordinaryTransactionCount: 0,
          },
          series: [],
        };
      }

      const amountExpr = "COALESCE(splits.amount, transaction.amount)";
      const categoryIdExpr = "COALESCE(splits.categoryId, transaction.categoryId)";
      const isIncomeExpr =
        "COALESCE(splitCategory.isIncome, txCategory.isIncome, false)";
      const isUnclassifiedCreditExpr =
        `CASE WHEN ${categoryIdExpr} IS NULL AND ${amountExpr} > 0 THEN 1 ELSE 0 END`;

      const bucketQb = this.createBaseOrdinaryQuery(
        manager,
        userId,
        filters,
        searchPrefs,
        resolvedCategoryFilter,
      );
      bucketQb
        .select(periodExpr, "period")
        .addSelect("transaction.currencyCode", "currency")
        .addSelect(categoryIdExpr, "categoryId")
        .addSelect(isIncomeExpr, "isIncome")
        .addSelect(isUnclassifiedCreditExpr, "isUnclassifiedCredit")
        .addSelect(`COALESCE(SUM(${amountExpr}), 0)`, "netAmount")
        .addSelect(`COALESCE(SUM(ABS(${amountExpr})), 0)`, "grossAmount")
        .groupBy(periodExpr)
        .addGroupBy("transaction.currencyCode")
        .addGroupBy(categoryIdExpr)
        .addGroupBy(isIncomeExpr)
        .addGroupBy(isUnclassifiedCreditExpr)
        .orderBy("period", "ASC");

      const countQb = this.createBaseOrdinaryQuery(
        manager,
        userId,
        filters,
        searchPrefs,
        resolvedCategoryFilter,
      );
      countQb
        .select(periodExpr, "period")
        .addSelect("transaction.currencyCode", "currency")
        .addSelect("COUNT(DISTINCT transaction.id)", "ordinaryTransactionCount")
        .groupBy(periodExpr)
        .addGroupBy("transaction.currencyCode")
        .orderBy("period", "ASC");

      const [bucketRows, countRows, rateMap] = await Promise.all([
        bucketQb.getRawMany<OrdinaryBucketQueryRow & { period: string }>(),
        countQb.getRawMany<OrdinaryCountQueryRow & { period: string }>(),
        this.loadRateMap(),
      ]);

      const periods = new Set<string>();
      const bucketsByPeriod = new Map<string, OrdinaryBucketQueryRow[]>();
      const countsByPeriod = new Map<string, OrdinaryCountQueryRow[]>();

      for (const row of bucketRows) {
        if (!row.period) continue;
        periods.add(row.period);
        const list = bucketsByPeriod.get(row.period) ?? [];
        list.push(row);
        bucketsByPeriod.set(row.period, list);
      }
      for (const row of countRows) {
        if (!row.period) continue;
        periods.add(row.period);
        const list = countsByPeriod.get(row.period) ?? [];
        list.push(row);
        countsByPeriod.set(row.period, list);
      }

      const overall = aggregateOrdinarySummary({
        bucketRows,
        countRows,
        displayCurrency,
        rates: rateMap,
      });

      const series: OrdinaryPeriodPoint[] = [...periods]
        .sort((a, b) => a.localeCompare(b))
        .map((period) => {
          const pointSummary = aggregateOrdinarySummary({
            bucketRows: bucketsByPeriod.get(period) ?? [],
            countRows: countsByPeriod.get(period) ?? [],
            displayCurrency,
            rates: rateMap,
          });
          return {
            period,
            ...ordinaryPeriodBounds(period, granularity, {
              startDate: filters.startDate,
              endDate: filters.endDate,
            }),
            ordinaryIncome: pointSummary.ordinaryIncome,
            ordinaryExpenses: pointSummary.ordinaryExpenses,
            netOrdinaryCashFlow: pointSummary.netOrdinaryCashFlow,
            unclassifiedCredits: pointSummary.unclassifiedCredits,
            grossMovement: pointSummary.grossMovement,
            ordinaryTransactionCount: pointSummary.ordinaryTransactionCount,
            fxComplete: pointSummary.fxComplete,
            missingCurrencies: pointSummary.missingCurrencies,
            missingRatePairs: pointSummary.missingRatePairs,
            byCurrency: pointSummary.byCurrency,
          };
        });

      return {
        granularity,
        currency: displayCurrency,
        fxComplete: overall.fxComplete,
        missingCurrencies: overall.missingCurrencies,
        missingRatePairs: overall.missingRatePairs,
        totals: {
          ordinaryIncome: overall.ordinaryIncome,
          ordinaryExpenses: overall.ordinaryExpenses,
          netOrdinaryCashFlow: overall.netOrdinaryCashFlow,
          unclassifiedCredits: overall.unclassifiedCredits,
          ordinaryTransactionCount: overall.ordinaryTransactionCount,
        },
        series,
      };
    });
  }

  /**
   * Ordinary payee breakdown preserving gross outflows and separate credits,
   * with optional MIN_AGGREGATION_COUNT=3 privacy threshold applied uniformly
   * across both outflows and credits.
   */
  async getOrdinaryPayeeBreakdown(
    userId: string,
    filters: OrdinarySummaryFilters & {
      applyPrivacyThreshold?: boolean;
      minAggregationCount?: number;
    } = {},
  ): Promise<OrdinaryPayeeBreakdownResult> {
    const applyPrivacyThreshold = filters.applyPrivacyThreshold ?? false;
    const minCount = filters.minAggregationCount ?? 3;

    return withScopedDb(this.dataSource, async (manager) => {
      const { displayCurrency, searchPrefs, resolvedCategoryFilter } =
        await this.loadOrdinaryContext(manager, userId, filters);

      if (resolvedCategoryFilter.impossible) {
        return {
          payees: [],
          lastTransactionDate: null,
          totalOutflows: 0,
          totalCredits: 0,
          currency: displayCurrency,
          fxComplete: true,
          missingCurrencies: [],
          missingRatePairs: [],
        };
      }

      const amountExpr = "COALESCE(splits.amount, transaction.amount)";
      const payeeNameExpr =
        "COALESCE(ordPayee.name, transaction.payeeName, 'Unknown')";

      const qb = this.createBaseOrdinaryQuery(
        manager,
        userId,
        filters,
        searchPrefs,
        resolvedCategoryFilter,
      );
      qb.leftJoin("transaction.payee", "ordPayee")
        .select("transaction.payeeId", "payeeId")
        .addSelect(payeeNameExpr, "payeeName")
        .addSelect("transaction.currencyCode", "currency")
        .addSelect(
          `SUM(CASE WHEN ${amountExpr} < 0 THEN ABS(${amountExpr}) ELSE 0 END)`,
          "outflows",
        )
        .addSelect(
          `SUM(CASE WHEN ${amountExpr} > 0 THEN ${amountExpr} ELSE 0 END)`,
          "credits",
        )
        .addSelect("COUNT(DISTINCT transaction.id)", "txCount")
        .addSelect("TO_CHAR(MAX(transaction.transactionDate), 'YYYY-MM-DD')", "lastDate")
        .groupBy("transaction.payeeId")
        .addGroupBy(payeeNameExpr)
        .addGroupBy("transaction.currencyCode");

      const [rows, rateMap] = await Promise.all([
        qb.getRawMany<{
          payeeId: string | null;
          payeeName: string;
          currency: string;
          outflows: number | string | null;
          credits: number | string | null;
          txCount: number | string | null;
          lastDate: string | null;
        }>(),
        this.loadRateMap(),
      ]);

      const rawMap = new Map<
        string,
        {
          payeeId: string | null;
          payeeName: string;
          transactionCount: number;
          lastTransactionDate: string | null;
          byCurrency: Record<string, OrdinaryPayeeCurrencyBucket>;
        }
      >();

      for (const row of rows) {
        const key = row.payeeId ?? `name:${row.payeeName || "Unknown"}`;
        let entry = rawMap.get(key);
        if (!entry) {
          entry = {
            payeeId: row.payeeId ?? null,
            payeeName: row.payeeName || "Unknown",
            transactionCount: 0,
            lastTransactionDate: null,
            byCurrency: {},
          };
          rawMap.set(key, entry);
        }
        const currency = row.currency || displayCurrency;
        const outflows = roundMoney(toMoneyNumber(row.outflows));
        const credits = roundMoney(toMoneyNumber(row.credits));
        const txCount = Number(row.txCount) || 0;

        entry.transactionCount += txCount;
        if (row.lastDate && (!entry.lastTransactionDate || row.lastDate > entry.lastTransactionDate)) {
          entry.lastTransactionDate = row.lastDate;
        }
        const prev = entry.byCurrency[currency];
        if (prev) {
          prev.outflows = roundMoney(prev.outflows + outflows);
          prev.credits = roundMoney(prev.credits + credits);
          prev.transactionCount += txCount;
        } else {
          entry.byCurrency[currency] = {
            currency,
            outflows,
            credits,
            transactionCount: txCount,
          };
        }
      }

      const rawEntries = Array.from(rawMap.values());
      const finalEntries: typeof rawEntries = [];
      const belowThreshold = applyPrivacyThreshold
        ? rawEntries.filter((e) => e.transactionCount < minCount)
        : [];
      const aboveThreshold = applyPrivacyThreshold
        ? rawEntries.filter((e) => e.transactionCount >= minCount)
        : rawEntries;

      finalEntries.push(...aboveThreshold);

      if (belowThreshold.length > 0) {
        const aggBuckets: Record<string, OrdinaryPayeeCurrencyBucket> = {};
        let aggCount = 0;
        for (const item of belowThreshold) {
          aggCount += item.transactionCount;
          for (const [cur, bucket] of Object.entries(item.byCurrency)) {
            const existing = aggBuckets[cur];
            if (existing) {
              existing.outflows = roundMoney(existing.outflows + bucket.outflows);
              existing.credits = roundMoney(existing.credits + bucket.credits);
              existing.transactionCount += bucket.transactionCount;
            } else {
              aggBuckets[cur] = { ...bucket };
            }
          }
        }
        finalEntries.push({
          payeeId: null,
          payeeName: "Other (aggregated)",
          // A single suppressed payee's latest date would narrow the fold back
          // down to that payee, so the aggregate row carries no date.
          lastTransactionDate: null,
          transactionCount: aggCount,
          byCurrency: aggBuckets,
        });
      }

      const overallOutflowAgg = new FxAggregate();
      const overallCreditAgg = new FxAggregate();

      const payees: OrdinaryPayeeBreakdownItem[] = finalEntries
        .map((entry) => {
          const outAgg = new FxAggregate();
          const credAgg = new FxAggregate();
          for (const [cur, bucket] of Object.entries(entry.byCurrency)) {
            const convOut = convertWithRateLookup(
              bucket.outflows,
              cur,
              displayCurrency,
              (f, t) => rateMap.get(`${f}->${t}`),
            );
            const convCred = convertWithRateLookup(
              bucket.credits,
              cur,
              displayCurrency,
              (f, t) => rateMap.get(`${f}->${t}`),
            );
            if (convOut == null || convCred == null) {
              outAgg.add(null, cur, displayCurrency);
              credAgg.add(null, cur, displayCurrency);
              overallOutflowAgg.add(null, cur, displayCurrency);
              overallCreditAgg.add(null, cur, displayCurrency);
            } else {
              outAgg.addConverted(convOut);
              credAgg.addConverted(convCred);
              overallOutflowAgg.addConverted(convOut);
              overallCreditAgg.addConverted(convCred);
            }
          }
          const combined = combineFxStates([fxStatus(outAgg), fxStatus(credAgg)]);
          return {
            payeeId: entry.payeeId,
            payeeName: entry.payeeName,
            outflows: combined.fxComplete ? roundMoney(outAgg.total ?? 0) : null,
            credits: combined.fxComplete ? roundMoney(credAgg.total ?? 0) : null,
            lastTransactionDate: entry.lastTransactionDate,
            transactionCount: entry.transactionCount,
            fxComplete: combined.fxComplete,
            missingCurrencies: combined.missingCurrencies,
            missingRatePairs: combined.missingRatePairs,
            byCurrency: entry.byCurrency,
          };
        })
        .sort((a, b) => (b.outflows ?? 0) - (a.outflows ?? 0));

      const overallFx = combineFxStates([
        fxStatus(overallOutflowAgg),
        fxStatus(overallCreditAgg),
      ]);

      const lastDates = payees
        .map((p) => p.lastTransactionDate)
        .filter((d): d is string => d !== null);
      return {
        payees,
        lastTransactionDate:
          lastDates.length > 0 ? lastDates.sort()[lastDates.length - 1] : null,
        totalOutflows: overallFx.fxComplete
          ? roundMoney(overallOutflowAgg.total ?? 0)
          : null,
        totalCredits: overallFx.fxComplete
          ? roundMoney(overallCreditAgg.total ?? 0)
          : null,
        currency: displayCurrency,
        fxComplete: overallFx.fxComplete,
        missingCurrencies: overallFx.missingCurrencies,
        missingRatePairs: overallFx.missingRatePairs,
      };
    });
  }
}

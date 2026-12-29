import { Injectable, Optional } from "@nestjs/common";
import { Brackets, DataSource, EntityManager } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import { Transaction, TransactionStatus } from "./entities/transaction.entity";
import { Category } from "../categories/entities/category.entity";
import { UserPreference } from "../users/entities/user-preference.entity";
import {
  OrdinaryCashSummaryService,
  OrdinaryConvertedTotals,
  OrdinaryCurrencyBucket,
  OrdinarySummaryFilters,
} from "./ordinary-cash-summary.service";
import { combineFxStates } from "../common/fx-aggregate";
import { getAllCategoryIdsWithChildren } from "../common/category-tree.util";
import {
  applyInvestmentTransactionFilters,
  brokerageExclusionForEntity,
  investmentLinkedSplitExclusion,
  investmentLinkedTransactionExclusion,
  reportableTransactionAmountSql,
} from "../common/investment-filter.util";
import {
  joinSplitsForAnalytics,
  SPLIT_AMOUNT,
  SPLIT_CATEGORY_ID,
} from "../common/transaction-split-query.util";
import {
  buildTransactionSearchClause,
  escapeLikePattern,
} from "./transaction-search.util";
import {
  parseSearchTerm,
  ParsedSearchTerm,
} from "./transaction-search-parse.util";
import { RecurringCharge, detectFrequency } from "./recurring-charges.util";
import {
  loadQualifiedCategoryNames,
  resolveCategoryNamePaths,
  suggestQualifiedCategoryNames,
  UNCATEGORIZED_LABEL,
  UNKNOWN_CATEGORY_LABEL,
} from "../categories/category-name.util";
import { roundMoney, sumMoney } from "../common/round.util";

/**
 * The ordinary-cash amount of one transaction, for the recurring-charge
 * detector: it reads one row per payment and joins no splits, so a split
 * parent's own amount (the sum of every line, embedded investment included) is
 * not what recurred.
 */
const RECURRING_REPORTABLE_AMOUNT = reportableTransactionAmountSql("t");

export interface FxFeeMonthlySummaryRow {
  /** Calendar month in 'YYYY-MM'. */
  month: string;
  /** The currency the transaction was paid in (originalCurrencyCode). */
  currencyCode: string;
  /** Foreign-transaction fees for the month, positive, in account currency. */
  feeTotal: number;
  /** Number of foreign-entered transactions in the month. */
  count: number;
}

/**
 * The values a register's payee and category pickers offer.
 *
 * Scoped to the accounts on screen, because a filter is a way through the rows
 * in front of you: a brokerage cash ledger has a handful of payees, and
 * offering the household's entire payee list to narrow it buries them.
 */
export interface RegisterFilterOptions {
  payees: { id: string; name: string }[];
  /**
   * Every category used by the rows, **plus the ancestors of each** -- a tree
   * picker nests a child under its parent and drops one whose parent is absent
   * (`MultiSelect` builds its top level from `parentId == null`), so a used
   * sub-category with an unused parent would simply not be offered.
   */
  categories: { id: string; name: string; parentId: string | null }[];
}

export interface TransferAccountSummary {
  accountId: string | null;
  accountName: string;
  currency: string;
  inbound: number;
  outbound: number;
  net: number;
  transferCount: number;
}

export interface TransfersByAccountResult {
  accounts: TransferAccountSummary[];
  totalInbound: number;
  totalOutbound: number;
  transferCount: number;
}

/**
 * LLM06-F2: Minimum number of transactions required per group when
 * returning payee-level breakdowns. Groups below this threshold are
 * aggregated into an "Other (aggregated)" bucket to prevent revealing
 * individual transaction amounts through targeted queries.
 */
export const MIN_AGGREGATION_COUNT = 3;

export type LlmQueryDirection = "expenses" | "income" | "both";
export type LlmQueryGroupBy = "category" | "payee" | "year" | "month" | "week";

/**
 * Group-by options for the unified `list_transactions` tool. Adds a "none"
 * sentinel on top of {@link LlmQueryGroupBy} so a caller can ask for totals
 * without any grouped breakdown.
 */
export type LlmListGroupBy = LlmQueryGroupBy | "none";

export interface LlmQueryTransactionsInput {
  startDate: string;
  endDate: string;
  accountIds?: string[];
  categoryIds?: string[];
  searchText?: string;
  groupBy?: LlmQueryGroupBy;
  direction?: LlmQueryDirection;
}

export interface LlmQueryTransactionsResult {
  totalIncome: number | null;
  totalExpenses: number | null;
  netCashFlow: number | null;
  unclassifiedCredits?: number | null;
  transactionCount: number;
  currency?: string;
  fxComplete?: boolean;
  missingCurrencies?: string[];
  missingRatePairs?: string[];
  byCurrency?: Record<
    string,
    {
      totalIncome: number;
      totalExpenses: number;
      netCashFlow: number;
      transactionCount: number;
      ordinaryIncome?: number;
      ordinaryExpenses?: number;
      netOrdinaryCashFlow?: number;
      unclassifiedCredits?: number;
      ordinaryTransactionCount?: number;
    }
  >;
  breakdown?: unknown;
}

/**
 * Input for the unified `list_transactions` summary. Folds the filters of
 * `search_transactions` (search/amount/payee), the grouped breakdown of
 * `query_transactions`, and the per-account transfer rollup of `get_transfers`
 * into one shape. Callers resolve account/category/payee names to IDs first.
 */
export interface LlmListTransactionsInput {
  startDate: string;
  endDate: string;
  accountIds?: string[];
  categoryIds?: string[];
  payeeIds?: string[];
  searchText?: string;
  minAmount?: number;
  maxAmount?: number;
  direction?: LlmQueryDirection;
  groupBy?: LlmListGroupBy;
  transfersOnly?: boolean;
}

export interface LlmListTransactionsResult {
  totalIncome: number | null;
  totalExpenses: number | null;
  netCashFlow: number | null;
  unclassifiedCredits?: number | null;
  transactionCount: number;
  currency?: string;
  fxComplete?: boolean;
  missingCurrencies?: string[];
  missingRatePairs?: string[];
  convertedTotals?: OrdinaryConvertedTotals | null;
  byCurrency?: Record<
    string,
    {
      totalIncome: number;
      totalExpenses: number;
      netCashFlow: number;
      transactionCount: number;
      ordinaryIncome?: number;
      ordinaryExpenses?: number;
      netOrdinaryCashFlow?: number;
      unclassifiedCredits?: number;
      ordinaryTransactionCount?: number;
    }
  >;
  groupedBy: LlmListGroupBy;
  breakdown?: unknown;
  transfers?: TransfersByAccountResult;
}

export type LlmComparisonGroupBy = "category" | "payee";
export type LlmComparisonDirection = "expenses" | "income" | "both";

export interface LlmPeriodComparisonInput {
  period1Start: string;
  period1End: string;
  period2Start: string;
  period2End: string;
  groupBy?: LlmComparisonGroupBy;
  direction?: LlmComparisonDirection;
}

export interface LlmPeriodComparisonResult {
  currency?: string;
  fxComplete?: boolean;
  missingCurrencies?: string[];
  missingRatePairs?: string[];
  period1: {
    start: string;
    end: string;
    total: number | null;
    /** Gross ordinary credits for the period; separate from the outflow total. */
    credits?: number | null;
    fxComplete?: boolean;
    missingCurrencies?: string[];
    missingRatePairs?: string[];
  };
  period2: {
    start: string;
    end: string;
    total: number | null;
    credits?: number | null;
    fxComplete?: boolean;
    missingCurrencies?: string[];
    missingRatePairs?: string[];
  };
  totalChange: number | null;
  totalChangePercent: number | null;
  comparison: Array<{
    label: string;
    period1Amount: number | null;
    period2Amount: number | null;
    period1Credits?: number | null;
    period2Credits?: number | null;
    change: number | null;
    changePercent: number | null;
  }>;
}

function sanitizeLikePattern(input: string | undefined): string | undefined {
  if (!input) return undefined;
  return input
    .substring(0, 200)
    .replace(/\\/g, "\\\\")
    .replace(/[%_]/g, "\\$&");
}

@Injectable()
export class TransactionAnalyticsService {
  constructor(
    private dataSource: DataSource,
    @Optional()
    private readonly ordinaryCashSummaryService?: OrdinaryCashSummaryService,
  ) {}

  /**
   * Interprets the search term as an exact amount and/or date using the user's
   * number/date-format preferences, so locale-formatted values also match.
   */
  private async resolveSearchTerm(
    userId: string,
    term?: string,
  ): Promise<ParsedSearchTerm> {
    if (!term || !term.trim()) return { amount: null, date: null };
    const prefs = await withScopedDb(this.dataSource, (mgr) =>
      mgr.getRepository(UserPreference).findOne({
        where: { userId },
      }),
    );
    return parseSearchTerm(term, {
      numberFormat: prefs?.numberFormat,
      dateFormat: prefs?.dateFormat,
    });
  }

  /**
   * Per-account transfer activity between the user's own accounts for a date
   * range. Shared by the AI Assistant's tool executor and the MCP server so
   * both surfaces return the same shape. `inbound` counts positive-sign
   * transfer rows (money received), `outbound` counts the absolute value of
   * negative-sign rows (money sent). When no account filter is applied,
   * `totalInbound` equals `totalOutbound` (modulo multi-currency conversions)
   * because every transfer is stored as two linked rows, one on each side.
   */
  async getTransfersByAccount(
    userId: string,
    startDate: string,
    endDate: string,
    accountIds?: string[],
  ): Promise<TransfersByAccountResult> {
    return withScopedDb(this.dataSource, async (m) => {
      const qb = m
        .getRepository(Transaction)
        .createQueryBuilder("t")
        .leftJoin("t.account", "transferAccount")
        .select("transferAccount.name", "accountName")
        .addSelect("transferAccount.id", "accountId")
        .addSelect("t.currencyCode", "currencyCode")
        .addSelect(
          "SUM(CASE WHEN t.amount > 0 THEN t.amount ELSE 0 END)",
          "inbound",
        )
        .addSelect(
          "SUM(CASE WHEN t.amount < 0 THEN ABS(t.amount) ELSE 0 END)",
          "outbound",
        )
        .addSelect("COUNT(*)", "count")
        .where("t.userId = :userId", { userId })
        .andWhere("t.isTransfer = true")
        .andWhere("t.transactionDate >= :startDate", { startDate })
        .andWhere("t.transactionDate <= :endDate", { endDate })
        .andWhere("t.status != 'VOID'")
        .groupBy("transferAccount.id")
        .addGroupBy("transferAccount.name")
        .addGroupBy("t.currencyCode")
        .orderBy("transferAccount.name", "ASC");

      if (accountIds && accountIds.length > 0) {
        qb.andWhere("t.accountId IN (:...accountIds)", { accountIds });
      }

      const rows = await qb.getRawMany();

      const accounts: TransferAccountSummary[] = rows.map((r) => {
        const inbound = roundMoney(Number(r.inbound) || 0);
        const outbound = roundMoney(Number(r.outbound) || 0);
        return {
          accountId: r.accountId ?? null,
          accountName: r.accountName,
          currency: r.currencyCode,
          inbound,
          outbound,
          net: roundMoney(inbound - outbound),
          transferCount: Number(r.count) || 0,
        };
      });

      return {
        accounts,
        totalInbound: sumMoney(accounts.map((a) => a.inbound)),
        totalOutbound: sumMoney(accounts.map((a) => a.outbound)),
        transferCount: accounts.reduce((s, a) => s + a.transferCount, 0),
      };
    });
  }

  /**
   * The payees and categories actually used by the rows in the given accounts.
   *
   * A split's category lives on the split row, not on its parent (whose
   * `categoryId` is NULL), so both are read -- the register's own category
   * filter matches split lines, and a picker that could not offer those
   * categories would be narrower than the filter it feeds.
   */
  async getRegisterFilterOptions(
    userId: string,
    filters: { accountIds?: string[]; jointAccountIds?: string[] } = {},
  ): Promise<RegisterFilterOptions> {
    const { accountIds, jointAccountIds = [] } = filters;
    return withScopedDb(this.dataSource, async (m) => {
      const scoped = <T extends object>(
        qb: import("typeorm").SelectQueryBuilder<T>,
      ) => {
        qb.where(this.analyticsScope(userId, jointAccountIds));
        if (accountIds && accountIds.length > 0) {
          qb.andWhere("transaction.accountId IN (:...filterAccountIds)", {
            filterAccountIds: accountIds,
          });
        }
        return qb;
      };

      const payeeRows = await scoped(
        m
          .getRepository(Transaction)
          .createQueryBuilder("transaction")
          .innerJoin("transaction.payee", "payee")
          .select("payee.id", "id")
          .addSelect("payee.name", "name")
          .distinct(true),
      )
        .orderBy("payee.name", "ASC")
        .getRawMany<{ id: string; name: string }>();

      const ownCategoryRows = await scoped(
        m
          .getRepository(Transaction)
          .createQueryBuilder("transaction")
          .select("transaction.categoryId", "id")
          .distinct(true),
      )
        .andWhere("transaction.categoryId IS NOT NULL")
        .getRawMany<{ id: string }>();

      const splitCategoryRows = await scoped(
        m
          .getRepository(Transaction)
          .createQueryBuilder("transaction")
          .innerJoin("transaction.splits", "split")
          .select("split.categoryId", "id")
          .distinct(true),
      )
        .andWhere("split.categoryId IS NOT NULL")
        .getRawMany<{ id: string }>();

      const usedCategoryIds = new Set(
        [...ownCategoryRows, ...splitCategoryRows].map((r) => r.id),
      );
      if (usedCategoryIds.size === 0) {
        return { payees: payeeRows, categories: [] };
      }

      // The whole tree, so an ancestor can be resolved without a query per
      // level. A user's chart of accounts is tens to hundreds of rows.
      const allCategories = await m.getRepository(Category).find({
        where: { userId },
        select: { id: true, name: true, parentId: true },
      });
      const byId = new Map(allCategories.map((c) => [c.id, c]));

      const includedIds = new Set<string>();
      for (const usedId of usedCategoryIds) {
        // Walk up from each used category. `seen` stops a cycle -- a parent
        // chain is data, and a self-referential row would otherwise hang here.
        const seen = new Set<string>();
        let current = byId.get(usedId);
        while (current && !seen.has(current.id)) {
          seen.add(current.id);
          includedIds.add(current.id);
          current = current.parentId ? byId.get(current.parentId) : undefined;
        }
      }

      const categories = allCategories
        .filter((c) => includedIds.has(c.id))
        .map((c) => ({ id: c.id, name: c.name, parentId: c.parentId ?? null }))
        .sort((a, b) => a.name.localeCompare(b.name));

      return { payees: payeeRows, categories };
    });
  }

  async getSummary(
    userId: string,
    accountIds?: string[],
    startDate?: string,
    endDate?: string,
    categoryIds?: string[],
    payeeIds?: string[],
    search?: string,
    amountFrom?: number,
    amountTo?: number,
    excludeInvestmentLinked?: boolean,
    excludeTransfers?: boolean,
    tagIds?: string[],
    jointAccountIds?: string[],
  ): Promise<{
    totalIncome: number;
    totalExpenses: number;
    netCashFlow: number;
    transactionCount: number;
    nonVoidTransactionCount: number;
    firstTransactionDate: string | null;
    lastTransactionDate: string | null;
    byCurrency: Record<
      string,
      {
        totalIncome: number;
        totalExpenses: number;
        netCashFlow: number;
        transactionCount: number;
        nonVoidTransactionCount: number;
      }
    >;
  }> {
    return withScopedDb(this.dataSource, async (m) => {
      const queryBuilder = await this.createFilteredAnalyticsQuery(m, userId, {
        accountIds,
        startDate,
        endDate,
        categoryIds,
        payeeIds,
        search,
        amountFrom,
        amountTo,
        excludeInvestmentLinked,
        excludeTransfers,
        tagIds,
        jointAccountIds,
      });

      // VOID rows remain visible in register transactionCount/date range,
      // but contribute zero monetary movement and are excluded from average
      // denominators (`nonVoidTransactionCount`).
      const rawAmountExpr = "COALESCE(splits.amount, transaction.amount)";
      // `IS DISTINCT FROM`, not `!=`: a NULL status is not VOID (the schema
      // default allows NULL), and `NULL != 'VOID'` would zero a real row.
      const amountExpr = `CASE WHEN transaction.status IS DISTINCT FROM 'VOID' THEN ${rawAmountExpr} ELSE 0 END`;

      queryBuilder
        .select("transaction.currencyCode", "currencyCode")
        .addSelect(
          `SUM(CASE WHEN ${amountExpr} > 0 THEN ${amountExpr} ELSE 0 END)`,
          "totalIncome",
        )
        .addSelect(
          `SUM(CASE WHEN ${amountExpr} < 0 THEN ABS(${amountExpr}) ELSE 0 END)`,
          "totalExpenses",
        )
        .addSelect("COUNT(DISTINCT transaction.id)", "transactionCount")
        .addSelect(
          "COUNT(DISTINCT CASE WHEN transaction.status IS DISTINCT FROM 'VOID' THEN transaction.id END)",
          "nonVoidTransactionCount",
        )
        .addSelect(
          "TO_CHAR(MIN(transaction.transactionDate), 'YYYY-MM-DD')",
          "firstDate",
        )
        .addSelect(
          "TO_CHAR(MAX(transaction.transactionDate), 'YYYY-MM-DD')",
          "lastDate",
        )
        .groupBy("transaction.currencyCode");

      const rows = await queryBuilder.getRawMany();

      let totalIncome = 0;
      let totalExpenses = 0;
      let transactionCount = 0;
      let nonVoidTransactionCount = 0;
      let firstTransactionDate: string | null = null;
      let lastTransactionDate: string | null = null;
      const byCurrency: Record<
        string,
        {
          totalIncome: number;
          totalExpenses: number;
          netCashFlow: number;
          transactionCount: number;
          nonVoidTransactionCount: number;
        }
      > = {};

      for (const row of rows) {
        const income = Number(row.totalIncome) || 0;
        const expenses = Number(row.totalExpenses) || 0;
        const count = Number(row.transactionCount) || 0;
        const nonVoidCount =
          row.nonVoidTransactionCount !== undefined
            ? Number(row.nonVoidTransactionCount) || 0
            : count;
        totalIncome += income;
        totalExpenses += expenses;
        transactionCount += count;
        nonVoidTransactionCount += nonVoidCount;
        // ISO date strings compare correctly as strings, so the min/max
        // across per-currency rows reduces with a plain comparison.
        if (
          row.firstDate &&
          (!firstTransactionDate || row.firstDate < firstTransactionDate)
        ) {
          firstTransactionDate = row.firstDate;
        }
        if (
          row.lastDate &&
          (!lastTransactionDate || row.lastDate > lastTransactionDate)
        ) {
          lastTransactionDate = row.lastDate;
        }
        if (row.currencyCode) {
          byCurrency[row.currencyCode] = {
            totalIncome: income,
            totalExpenses: expenses,
            netCashFlow: income - expenses,
            transactionCount: count,
            nonVoidTransactionCount: nonVoidCount,
          };
        }
      }

      return {
        totalIncome,
        totalExpenses,
        netCashFlow: totalIncome - totalExpenses,
        transactionCount,
        nonVoidTransactionCount,
        firstTransactionDate,
        lastTransactionDate,
        byCurrency,
      };
    });
  }

  /**
   * The analytics read scope, mirroring the register's (joint-accounts spec):
   * the user's own rows plus rows in accounts jointly shared to them.
   * `jointAccountIds` is the already-authorized joint set computed by the
   * controller, never raw request input. An empty joint set reproduces the old
   * owner-only predicate exactly, so non-joint traffic is untouched.
   */
  private analyticsScope(userId: string, jointAccountIds: string[]): Brackets {
    return new Brackets((qb) => {
      qb.where("transaction.userId = :analyticsScopeUserId", {
        analyticsScopeUserId: userId,
      });
      if (jointAccountIds.length > 0) {
        qb.orWhere("transaction.accountId IN (:...analyticsScopeJointIds)", {
          analyticsScopeJointIds: jointAccountIds,
        });
      }
    });
  }

  /**
   * Base query shared by {@link getSummary} and {@link getGroupedTotals}:
   * applies the full transaction-list filter surface (accounts incl. the
   * brokerage exclusion, dates, categories with descendant expansion and
   * the `uncategorized`/`transfer` pseudo-ids, payees, search, amount
   * range, tags) with splits always joined so split transactions count
   * per matching split via `COALESCE(splits.amount, transaction.amount)`.
   *
   * `jointAccountIds` widens the ownership predicate only; category
   * descendant expansion still resolves against `userId`'s own tree, so a
   * caller that both filters by category and widens by joint ids must pass
   * the owning user (which is what the single-joint-account path does).
   */
  private async createFilteredAnalyticsQuery(
    m: EntityManager,
    userId: string,
    filters: {
      accountIds?: string[];
      startDate?: string;
      endDate?: string;
      categoryIds?: string[];
      payeeIds?: string[];
      search?: string;
      amountFrom?: number;
      amountTo?: number;
      excludeInvestmentLinked?: boolean;
      excludeTransfers?: boolean;
      tagIds?: string[];
      includeUnreconciledBeforeStart?: boolean;
      jointAccountIds?: string[];
    },
  ) {
    const {
      accountIds,
      startDate,
      endDate,
      categoryIds,
      payeeIds,
      search,
      amountFrom,
      amountTo,
      excludeInvestmentLinked,
      excludeTransfers,
      tagIds,
      includeUnreconciledBeforeStart,
      jointAccountIds,
    } = filters;

    const queryBuilder = m
      .getRepository(Transaction)
      .createQueryBuilder("transaction")
      .where(this.analyticsScope(userId, jointAccountIds ?? []));

    // Join account for filtering and uncategorized conditions.
    // Use the same exclusion logic as findAll() so the summary
    // counts/totals match the transaction list.
    queryBuilder.leftJoin("transaction.account", "summaryAccount");

    queryBuilder.andWhere(brokerageExclusionForEntity("summaryAccount"));

    // Always expand split transactions so mixed-sign splits are bucketed
    // into income/expense per split. A split parent carries `amount =
    // SUM(splits)`, so summing the parent row nets opposite-sign splits
    // together and under-counts both totalIncome and totalExpenses.
    // Filter out transfer splits -- they're movements between own
    // accounts, not spending or income.
    queryBuilder.leftJoin("transaction.splits", "splits");
    queryBuilder.andWhere(
      "(splits.transferAccountId IS NULL OR splits.id IS NULL)",
    );
    // ...and an embedded investment line is the trade's own cash side, not
    // ordinary cash. Unconditional, unlike excludeInvestmentLinked below: that
    // flag is about whole rows a caller may want to see, while this line's
    // amount would otherwise land in the NULL "Uncategorized" bucket of every
    // grouped total -- whose drill-down (the register filtered to
    // uncategorized) excludes it, so the two disagreed by the trade amount.
    queryBuilder.andWhere(investmentLinkedSplitExclusion("splits"));

    // Optionally exclude cash-side transactions created as a side-effect
    // of an investment BUY/SELL/DIVIDEND. Those transactions live in the
    // linked cash account (so the account-subtype filter above can't see
    // them), carry no category, and have no transfer flag -- so they
    // leak into expense/income totals as "uncategorised" spending.
    if (excludeInvestmentLinked) {
      queryBuilder.andWhere(
        investmentLinkedTransactionExclusion("transaction"),
      );
    }

    // Optionally exclude transfers between own accounts. These net to
    // zero across both sides but inflate per-side income/expense totals,
    // so AI and analytics callers asking "how much did I spend" want
    // them out. Callers that include "transfer" as a pseudo-category
    // below must not set this flag, or the OR clause will match nothing.
    if (excludeTransfers) {
      queryBuilder.andWhere("transaction.isTransfer = false");
    }

    if (accountIds && accountIds.length > 0) {
      queryBuilder.andWhere("transaction.accountId IN (:...accountIds)", {
        accountIds,
      });
    }

    if (startDate) {
      if (includeUnreconciledBeforeStart) {
        // Credit-card "spending this cycle" widget: also count charges dated
        // before the cycle start that have not yet been reconciled onto a
        // statement. They usually posted late but still belong to what is
        // owed. Reconciled and voided prior transactions stay excluded; a NULL
        // status predates the status column and counts as unreconciled.
        queryBuilder.andWhere(
          new Brackets((qb) => {
            qb.where("transaction.transactionDate >= :startDate", {
              startDate,
            }).orWhere(
              "(transaction.status IS NULL OR transaction.status NOT IN ('RECONCILED', 'VOID'))",
            );
          }),
        );
      } else {
        queryBuilder.andWhere("transaction.transactionDate >= :startDate", {
          startDate,
        });
      }
    }

    if (endDate) {
      queryBuilder.andWhere("transaction.transactionDate <= :endDate", {
        endDate,
      });
    }

    if (categoryIds && categoryIds.length > 0) {
      const hasUncategorized = categoryIds.includes("uncategorized");
      const hasTransfer = categoryIds.includes("transfer");
      const regularCategoryIds = categoryIds.filter(
        (id) => id !== "uncategorized" && id !== "transfer",
      );

      let hasCondition = false;

      if (hasUncategorized || hasTransfer || regularCategoryIds.length > 0) {
        const uniqueCategoryIds =
          regularCategoryIds.length > 0
            ? await getAllCategoryIdsWithChildren(
                m.getRepository(Category),
                userId,
                regularCategoryIds,
              )
            : [];

        queryBuilder.andWhere(
          new Brackets((qb) => {
            if (hasUncategorized) {
              const method = hasCondition ? "orWhere" : "where";
              hasCondition = true;
              qb[method](
                new Brackets((unc) => {
                  unc
                    .where(
                      `transaction.categoryId IS NULL AND transaction.isSplit = false AND transaction.isTransfer = false AND ${investmentLinkedTransactionExclusion(
                        "transaction",
                      )}`,
                    )
                    // A split transaction counts as uncategorised when any of
                    // its non-transfer split lines has no category (transfer
                    // splits are already excluded by the base query), matching
                    // the category breakdown grouping.
                    .orWhere(
                      `transaction.isSplit = true AND transaction.isTransfer = false AND splits.categoryId IS NULL AND ${investmentLinkedSplitExclusion(
                        "splits",
                      )}`,
                    );
                }),
              );
            }
            if (hasTransfer) {
              const method = hasCondition ? "orWhere" : "where";
              hasCondition = true;
              qb[method]("transaction.isTransfer = true");
            }
            if (uniqueCategoryIds.length > 0) {
              const method = hasCondition ? "orWhere" : "where";
              hasCondition = true;
              qb[method](
                new Brackets((inner) => {
                  inner
                    .where(
                      "transaction.categoryId IN (:...summaryCategoryIds)",
                      { summaryCategoryIds: uniqueCategoryIds },
                    )
                    .orWhere("splits.categoryId IN (:...summaryCategoryIds)", {
                      summaryCategoryIds: uniqueCategoryIds,
                    });
                }),
              );
            }
          }),
        );
      }
    }

    if (payeeIds && payeeIds.length > 0) {
      queryBuilder.andWhere("transaction.payeeId IN (:...payeeIds)", {
        payeeIds,
      });
    }

    if (search && search.trim()) {
      const searchPattern = `%${escapeLikePattern(search.trim())}%`;
      const parsedSearch = await this.resolveSearchTerm(userId, search);
      queryBuilder.andWhere(
        buildTransactionSearchClause({
          transaction: "transaction",
          splits: "splits",
        }),
        {
          search: searchPattern,
          searchAmount: parsedSearch.amount,
          searchDate: parsedSearch.date,
        },
      );
    }

    if (amountFrom !== undefined) {
      queryBuilder.andWhere("transaction.amount >= :amountFrom", {
        amountFrom,
      });
    }

    if (amountTo !== undefined) {
      queryBuilder.andWhere("transaction.amount <= :amountTo", { amountTo });
    }

    if (tagIds && tagIds.length > 0) {
      queryBuilder.leftJoin("transaction.tags", "filterTags");
      queryBuilder.leftJoin("splits.tags", "filterSplitTags");
      queryBuilder.andWhere(
        new Brackets((qb) => {
          qb.where("filterTags.id IN (:...summaryTagIds)", {
            summaryTagIds: tagIds,
          }).orWhere("filterSplitTags.id IN (:...summaryTagIds)", {
            summaryTagIds: tagIds,
          });
        }),
      );
    }

    return queryBuilder;
  }

  /**
   * Totals grouped by category or payee under the same filter semantics
   * as {@link getSummary}, so a widget's breakdown reconciles with its
   * headline summary and with the transaction list. Rows are keyed by
   * entity id (null = uncategorized / no payee) and split per currency;
   * `total` keeps its sign so income and refunds remain visible.
   *
   * Unlike the private LLM breakdown, this returns ids (rows must be
   * clickable in the UI) and applies no minimum-count aggregation.
   */
  async getGroupedTotals(
    userId: string,
    params: {
      groupBy: "category" | "payee";
      accountIds?: string[];
      startDate?: string;
      endDate?: string;
      categoryIds?: string[];
      payeeIds?: string[];
      tagIds?: string[];
      search?: string;
      amountFrom?: number;
      amountTo?: number;
      limit?: number;
      includeUnreconciledBeforeStart?: boolean;
      jointAccountIds?: string[];
    },
  ): Promise<
    Array<{
      id: string | null;
      name: string | null;
      currencyCode: string;
      total: number;
      count: number;
    }>
  > {
    return withScopedDb(this.dataSource, async (m) => {
      const { groupBy, limit, ...filters } = params;

      const queryBuilder = await this.createFilteredAnalyticsQuery(
        m,
        userId,
        filters,
      );

      const amountExpr =
        "CASE WHEN transaction.status IS DISTINCT FROM 'VOID' THEN COALESCE(splits.amount, transaction.amount) ELSE 0 END";

      if (groupBy === "category") {
        // A split row's own category wins over the parent transaction's.
        const idExpr = "COALESCE(splits.categoryId, transaction.categoryId)";
        queryBuilder
          .leftJoin("transaction.category", "groupCat")
          .leftJoin("splits.category", "groupSplitCat")
          .select(idExpr, "id")
          .addSelect("COALESCE(groupSplitCat.name, groupCat.name)", "name")
          .groupBy(idExpr)
          .addGroupBy("COALESCE(groupSplitCat.name, groupCat.name)")
          // Transfers are movements between own accounts, not spending, so a
          // transfer with no category must not swell the "Uncategorized" bucket.
          // This matches the transaction-list filter, which excludes transfers
          // from "uncategorized". A transfer carrying an optional category still
          // shows under that category.
          .andWhere(
            new Brackets((qb) => {
              qb.where(`${idExpr} IS NOT NULL`).orWhere(
                "transaction.isTransfer = false",
              );
            }),
          );
      } else {
        queryBuilder
          .leftJoin("transaction.payee", "groupPayee")
          .select("transaction.payeeId", "id")
          .addSelect("COALESCE(groupPayee.name, transaction.payeeName)", "name")
          .groupBy("transaction.payeeId")
          .addGroupBy("COALESCE(groupPayee.name, transaction.payeeName)");
      }

      queryBuilder
        .addSelect("transaction.currencyCode", "currencyCode")
        .addSelect(`SUM(${amountExpr})`, "total")
        .addSelect("COUNT(DISTINCT transaction.id)", "count")
        .addGroupBy("transaction.currencyCode")
        .orderBy(`SUM(ABS(${amountExpr}))`, "DESC")
        .limit(Math.min(Math.max(limit ?? 100, 1), 500));

      const rows = await queryBuilder.getRawMany();

      return rows.map((row) => ({
        id: row.id ?? null,
        name: row.name ?? null,
        currencyCode: row.currencyCode,
        total: roundMoney(Number(row.total) || 0),
        count: Number(row.count) || 0,
      }));
    });
  }

  /**
   * Spending broken down by the VALUE of a single KEY:VALUE tag key, over the
   * standard transaction-list filter surface. Each transaction's absolute
   * amount is attributed to the value(s) of its own `<key>:*` tags (a
   * transaction tagged both `country:usa` and `country:poland` counts under
   * each, so shares can sum past 100%). Split amounts are summed via
   * `COALESCE(splits.amount, transaction.amount)`, so split transactions still
   * total correctly; transfers and brokerage side-transactions are excluded by
   * the shared base query. Attribution is transaction-level -- split-level tags
   * are not considered here. Rows are per-currency (like `getGroupedTotals`) so
   * the caller converts to a single display currency.
   */
  async getTransactionBreakdownByTagKey(
    userId: string,
    key: string,
    params: {
      accountIds?: string[];
      startDate?: string;
      endDate?: string;
      categoryIds?: string[];
      payeeIds?: string[];
      tagIds?: string[];
      search?: string;
      amountFrom?: number;
      amountTo?: number;
      limit?: number;
    } = {},
  ): Promise<
    Array<{
      id: string;
      name: string;
      currencyCode: string;
      total: number;
      count: number;
    }>
  > {
    return withScopedDb(this.dataSource, async (m) => {
      const { limit, ...filters } = params;
      const queryBuilder = await this.createFilteredAnalyticsQuery(
        m,
        userId,
        filters,
      );

      const amountExpr =
        "CASE WHEN transaction.status IS DISTINCT FROM 'VOID' THEN COALESCE(splits.amount, transaction.amount) ELSE 0 END";
      const valueExpr =
        "TRIM(SUBSTRING(brkTag.name FROM POSITION(':' IN brkTag.name) + 1))";

      queryBuilder
        .innerJoin("transaction.tags", "brkTag")
        .andWhere("POSITION(':' IN brkTag.name) > 1")
        .andWhere(
          "LOWER(TRIM(SPLIT_PART(brkTag.name, ':', 1))) = LOWER(:brkKey)",
          {
            brkKey: key.trim(),
          },
        )
        .andWhere(`${valueExpr} <> ''`)
        .select(valueExpr, "value")
        .addSelect("transaction.currencyCode", "currencyCode")
        .addSelect(`SUM(ABS(${amountExpr}))`, "total")
        .addSelect("COUNT(DISTINCT transaction.id)", "count")
        .groupBy(valueExpr)
        .addGroupBy("transaction.currencyCode")
        .orderBy(`SUM(ABS(${amountExpr}))`, "DESC")
        .limit(Math.min(Math.max(limit ?? 100, 1), 500));

      const rows = await queryBuilder.getRawMany();

      return rows.map((row) => ({
        id: row.value,
        name: row.value,
        currencyCode: row.currencyCode,
        total: roundMoney(Number(row.total) || 0),
        count: Number(row.count) || 0,
      }));
    });
  }

  async getMonthlyTotals(
    userId: string,
    accountIds?: string[],
    startDate?: string,
    endDate?: string,
    categoryIds?: string[],
    payeeIds?: string[],
    search?: string,
    amountFrom?: number,
    amountTo?: number,
    tagIds?: string[],
    jointAccountIds?: string[],
  ): Promise<Array<{ month: string; total: number; count: number }>> {
    return withScopedDb(this.dataSource, async (m) => {
      // Reuse the same filtered query builder as getSummary so the chart's
      // per-month totals and counts reconcile exactly with the category/payee
      // info widget's headline summary -- identical brokerage exclusion, split
      // expansion, and transfer-split handling. Previously this method duplicated
      // the filter logic with slightly different semantics (no transfer-split
      // exclusion, conditional split join), which let the chart footer count and
      // the widget count diverge and read as a stale/"caching" mismatch.
      // getMonthlyTotals is only called when filters are active (the frontend
      // switches to daily balances otherwise).
      const queryBuilder = await this.createFilteredAnalyticsQuery(m, userId, {
        accountIds,
        startDate,
        endDate,
        categoryIds,
        payeeIds,
        search,
        amountFrom,
        amountTo,
        tagIds,
        jointAccountIds,
      });

      // The splits join is always present, so use the split amount for split
      // transactions (COALESCE falls back to the transaction amount for
      // non-split rows), keeping the per-month total signed for the bar chart.
      const amountExpr =
        "CASE WHEN transaction.status IS DISTINCT FROM 'VOID' THEN COALESCE(splits.amount, transaction.amount) ELSE 0 END";

      queryBuilder
        .select("TO_CHAR(transaction.transactionDate, 'YYYY-MM')", "month")
        .addSelect(`SUM(${amountExpr})`, "total")
        .addSelect("COUNT(DISTINCT transaction.id)", "count")
        .groupBy("month")
        .orderBy("month", "ASC");

      const rows = await queryBuilder.getRawMany();

      return rows.map((row) => ({
        month: row.month,
        total: roundMoney(Number(row.total) || 0),
        count: Number(row.count) || 0,
      }));
    });
  }

  /**
   * Per-month foreign-transaction fee totals for one account, grouped by the
   * currency the transaction was paid in. Rows cover every non-void
   * foreign-entered transaction on the account (original_currency_code set).
   *
   * The fee is recovered per transaction: the bank's fee is folded into
   * `amount` (amount = round(originalAmount x exchangeRate) + fee, with
   * fee <= 0) for both ordinary and split transactions -- a split's category
   * lines simply sum to that fee-inclusive total -- so the fee is
   * round(originalAmount x exchangeRate) - amount in every case. A month whose
   * transactions predate the account's fee percentage sums to 0 rather than
   * being dropped. Fee amounts are returned positive in the account currency.
   */
  async getFxFeeSummary(
    userId: string,
    accountId: string,
  ): Promise<FxFeeMonthlySummaryRow[]> {
    return withScopedDb(this.dataSource, async (m) => {
      const feeExpr =
        "CASE WHEN transaction.originalAmount IS NULL THEN 0 " +
        "ELSE ROUND(transaction.originalAmount * transaction.exchangeRate, 2) - transaction.amount " +
        "END";

      const rows = await m
        .getRepository(Transaction)
        .createQueryBuilder("transaction")
        .where("transaction.userId = :userId", { userId })
        .andWhere("transaction.accountId = :accountId", { accountId })
        .andWhere("transaction.originalCurrencyCode IS NOT NULL")
        .andWhere("transaction.parentTransactionId IS NULL")
        .andWhere("transaction.status != :voidStatus", {
          voidStatus: TransactionStatus.VOID,
        })
        .select("TO_CHAR(transaction.transactionDate, 'YYYY-MM')", "month")
        .addSelect("transaction.originalCurrencyCode", "currencyCode")
        .addSelect(`COALESCE(SUM(${feeExpr}), 0)`, "feeTotal")
        .addSelect("COUNT(DISTINCT transaction.id)", "count")
        .groupBy("month")
        .addGroupBy("transaction.originalCurrencyCode")
        .orderBy("month", "ASC")
        .addOrderBy("transaction.originalCurrencyCode", "ASC")
        .getRawMany();

      return rows.map((row) => ({
        month: row.month,
        currencyCode: row.currencyCode,
        feeTotal: roundMoney(Number(row.feeTotal) || 0),
        count: Number(row.count) || 0,
      }));
    });
  }

  /**
   * Resolve LLM-supplied category names into the IDs used by the transaction
   * filters. The matching itself lives in `resolveCategoryNamePaths`
   * (`categories/category-name.util.ts`), which is also what qualifies the
   * names these tools *emit* -- one definition, so a name the model reads back
   * to us means the category we showed it.
   *
   * Accepts a bare name ("Dining Out"), a parent/child path in any separator
   * and spacing ("Food: Dining Out", "Food/Dining Out", "Food -> Dining Out"),
   * and forgives a wrong parent when the leaf is unique.
   *
   * Returns the matched category IDs (expanded to include descendants so a
   * filter on "Food" naturally catches its subcategories) plus any names we
   * could not match. Callers should treat any `unresolved` entry as a hard
   * failure rather than silently dropping the filter -- otherwise a mistyped
   * category yields "all transactions" instead of an honest error.
   *
   * A name matching several categories -- "Cell Phone" under both "Bills" and
   * "Business" -- is unresolved too, and `suggestions` carries the qualified
   * names it could have meant so the model can ask again precisely. Picking one
   * silently is what this replaces: the answer that comes back is about a
   * category the user never named, and nothing downstream can tell.
   */
  async resolveLlmCategoryIds(
    userId: string,
    categoryNames: string[],
  ): Promise<{
    categoryIds: string[];
    unresolved: string[];
    suggestions: string[];
  }> {
    return withScopedDb(this.dataSource, async (m) => {
      if (categoryNames.length === 0) {
        return { categoryIds: [], unresolved: [], suggestions: [] };
      }

      const allCategories = await m.getRepository(Category).find({
        where: { userId },
        select: ["id", "name", "parentId"],
      });

      const resolutions = resolveCategoryNamePaths(
        allCategories,
        categoryNames,
      );
      const matched = resolutions
        .filter((r) => r.id !== null)
        .map((r) => r.id as string);
      const failures = resolutions.filter((r) => r.id === null);
      const unresolved = failures.map((r) => r.input);

      // For the first unmatched input: the qualified names it could have meant
      // when it was ambiguous, otherwise the closest names by edit distance, so
      // callers can surface a "did you mean?" instead of just "call
      // list_categories".
      const first = failures[0];
      const suggestions = !first
        ? []
        : first.candidates.length > 0
          ? first.candidates
          : suggestQualifiedCategoryNames(allCategories, first.input);

      if (matched.length === 0) {
        return { categoryIds: [], unresolved, suggestions };
      }

      const categoryIds = await getAllCategoryIdsWithChildren(
        m.getRepository(Category),
        userId,
        matched,
      );
      return { categoryIds, unresolved, suggestions };
    });
  }

  /**
   * Transaction summary + optional grouped breakdown shaped for LLM tools.
   * Shared by `ToolExecutorService.queryTransactions` and the MCP server's
   * `query_transactions` tool so both surfaces return the same shape.
   *
   * Callers resolve account/category names to IDs before calling.
   */
  async getLlmQueryTransactions(
    userId: string,
    input: LlmQueryTransactionsInput,
  ): Promise<LlmQueryTransactionsResult> {
    if (this.ordinaryCashSummaryService) {
      const filters: OrdinarySummaryFilters = {
        accountIds: input.accountIds,
        startDate: input.startDate,
        endDate: input.endDate,
        categoryIds: input.categoryIds,
        search: input.searchText,
      };
      const summary = await this.ordinaryCashSummaryService.getOrdinarySummary(
        userId,
        filters,
      );
      let breakdown: unknown = undefined;
      if (input.groupBy) {
        breakdown = await this.getLlmGroupedBreakdownViaOrdinary(
          userId,
          input.groupBy,
          input.direction,
          filters,
        );
      }
      return this.formatLlmSummaryResponse(summary, {
        breakdown,
      });
    }

    const safeSearch = sanitizeLikePattern(input.searchText);

    const summary = await this.getSummary(
      userId,
      input.accountIds,
      input.startDate,
      input.endDate,
      input.categoryIds,
      undefined,
      safeSearch,
      undefined,
      undefined,
      true,
      true,
    );

    let breakdown: unknown = undefined;
    if (input.groupBy) {
      breakdown = await this.getLlmGroupedBreakdown(
        userId,
        input.startDate,
        input.endDate,
        input.groupBy,
        input.direction,
        input.accountIds,
        input.categoryIds,
        safeSearch,
      );
    }

    const result: LlmQueryTransactionsResult = {
      totalIncome: summary.totalIncome,
      totalExpenses: summary.totalExpenses,
      netCashFlow: summary.netCashFlow,
      transactionCount: summary.nonVoidTransactionCount,
    };

    if (Object.keys(summary.byCurrency).length > 1) {
      result.byCurrency = summary.byCurrency;
    }

    if (breakdown !== undefined) {
      result.breakdown = breakdown;
    }

    return result;
  }

  private formatLlmSummaryResponse(
    summary: Awaited<ReturnType<OrdinaryCashSummaryService["getOrdinarySummary"]>>,
    extra: {
      groupedBy?: LlmListGroupBy;
      breakdown?: unknown;
      transfers?: TransfersByAccountResult;
    } = {},
  ): LlmQueryTransactionsResult & Partial<LlmListTransactionsResult> {
    const byCurrencyEntries = Object.entries(summary.byCurrency);
    const byCurrency =
      byCurrencyEntries.length > 1 || !summary.fxComplete
        ? Object.fromEntries(
            byCurrencyEntries.map(([code, bucket]: [string, OrdinaryCurrencyBucket]) => [
              code,
              {
                totalIncome: bucket.ordinaryIncome,
                totalExpenses: bucket.ordinaryExpenses,
                netCashFlow: bucket.netOrdinaryCashFlow,
                transactionCount: bucket.ordinaryTransactionCount,
                ordinaryIncome: bucket.ordinaryIncome,
                ordinaryExpenses: bucket.ordinaryExpenses,
                netOrdinaryCashFlow: bucket.netOrdinaryCashFlow,
                unclassifiedCredits: bucket.unclassifiedCredits,
                ordinaryTransactionCount: bucket.ordinaryTransactionCount,
              },
            ]),
          )
        : undefined;

    return {
      totalIncome: summary.ordinaryIncome,
      totalExpenses: summary.ordinaryExpenses,
      netCashFlow: summary.netOrdinaryCashFlow,
      unclassifiedCredits: summary.unclassifiedCredits,
      transactionCount: summary.ordinaryTransactionCount,
      currency: summary.currency,
      fxComplete: summary.fxComplete,
      ...(summary.missingCurrencies.length > 0
        ? { missingCurrencies: summary.missingCurrencies }
        : {}),
      ...(summary.missingRatePairs.length > 0
        ? { missingRatePairs: summary.missingRatePairs }
        : {}),
      convertedTotals: summary.convertedTotals,
      ...(byCurrency ? { byCurrency } : {}),
      ...(extra.groupedBy !== undefined ? { groupedBy: extra.groupedBy } : {}),
      ...(extra.breakdown !== undefined ? { breakdown: extra.breakdown } : {}),
      ...(extra.transfers !== undefined ? { transfers: extra.transfers } : {}),
    };
  }

  private async getLlmGroupedBreakdownViaOrdinary(
    userId: string,
    groupBy: LlmQueryGroupBy,
    direction: LlmQueryDirection | undefined,
    filters: OrdinarySummaryFilters,
  ): Promise<unknown> {
    const ordinary = this.ordinaryCashSummaryService!;
    switch (groupBy) {
      case "category": {
        const res = await ordinary.getOrdinaryCategoryBreakdown(userId, {
          ...filters,
          rollupToParent: false,
          onlyExpenseCategories: direction === "expenses",
        });
        let items = res.categories;
        if (direction === "income") {
          items = items.filter((c) => c.isIncome);
        } else if (direction === "expenses") {
          items = items.filter((c) => !c.isIncome);
        }
        return items
          .map((c) => {
            const val =
              c.netSpend === null
                ? null
                : direction === "income" || c.isIncome
                  ? roundMoney(-c.netSpend)
                  : c.netSpend;
            return {
              category: c.categoryName,
              categoryId: c.categoryId,
              total: val,
              count: c.transactionCount,
              fxComplete: c.fxComplete,
              ...(c.missingCurrencies.length > 0
                ? { missingCurrencies: c.missingCurrencies }
                : {}),
              byCurrency: c.byCurrency,
            };
          })
          .sort((a, b) => (b.total ?? 0) - (a.total ?? 0));
      }
      case "payee": {
        const res = await ordinary.getOrdinaryPayeeBreakdown(userId, {
          ...filters,
          applyPrivacyThreshold: true,
          minAggregationCount: MIN_AGGREGATION_COUNT,
        });
        return res.payees
          .filter((p) =>
            direction === "income"
              ? p.credits === null || p.credits > 0
              : true,
          )
          .map((p) => ({
            payee: p.payeeName,
            payeeId: p.payeeId,
            total:
              direction === "income"
                ? p.credits
                : direction === "expenses"
                  ? p.outflows
                  : p.outflows === null || p.credits === null
                    ? null
                    : roundMoney(p.outflows + p.credits),
            outflows: p.outflows,
            credits: p.credits,
            count: p.transactionCount,
            fxComplete: p.fxComplete,
            byCurrency: p.byCurrency,
          }));
      }
      case "year":
      case "month":
      case "week": {
        const res = await ordinary.getOrdinaryPeriodSeries(userId, {
          ...filters,
          granularity: groupBy,
        });
        return res.series.map((point) => {
          const total =
            direction === "income"
              ? point.ordinaryIncome
              : direction === "expenses"
                ? point.ordinaryExpenses
                : point.grossMovement;
          return {
            [groupBy]: point.period,
            total,
            ordinaryIncome: point.ordinaryIncome,
            ordinaryExpenses: point.ordinaryExpenses,
            netOrdinaryCashFlow: point.netOrdinaryCashFlow,
            unclassifiedCredits: point.unclassifiedCredits,
            count: point.ordinaryTransactionCount,
            fxComplete: point.fxComplete,
            byCurrency: point.byCurrency,
          };
        });
      }
    }
  }

  async getLlmListTransactions(
    userId: string,
    input: LlmListTransactionsInput,
  ): Promise<LlmListTransactionsResult> {
    const groupBy: LlmListGroupBy = input.groupBy ?? "none";

    if (this.ordinaryCashSummaryService) {
      const filters: OrdinarySummaryFilters = {
        accountIds: input.accountIds,
        startDate: input.startDate,
        endDate: input.endDate,
        categoryIds: input.categoryIds,
        payeeIds: input.payeeIds,
        search: input.searchText,
        amountMin: input.minAmount,
        amountMax: input.maxAmount,
      };
      const summary = await this.ordinaryCashSummaryService.getOrdinarySummary(
        userId,
        filters,
      );
      const breakdown =
        groupBy !== "none"
          ? await this.getLlmGroupedBreakdownViaOrdinary(
              userId,
              groupBy,
              input.direction,
              filters,
            )
          : undefined;
      const transfers = input.transfersOnly
        ? await this.getTransfersByAccount(
            userId,
            input.startDate,
            input.endDate,
            input.accountIds,
          )
        : undefined;
      return this.formatLlmSummaryResponse(summary, {
        groupedBy: groupBy,
        breakdown,
        transfers,
      }) as LlmListTransactionsResult;
    }

    const safeSearch = sanitizeLikePattern(input.searchText);

    const summary = await this.getSummary(
      userId,
      input.accountIds,
      input.startDate,
      input.endDate,
      input.categoryIds,
      input.payeeIds,
      safeSearch,
      input.minAmount,
      input.maxAmount,
      true,
      true,
    );

    const result: LlmListTransactionsResult = {
      totalIncome: summary.totalIncome,
      totalExpenses: summary.totalExpenses,
      netCashFlow: summary.netCashFlow,
      transactionCount: summary.nonVoidTransactionCount,
      groupedBy: groupBy,
    };

    if (Object.keys(summary.byCurrency).length > 1) {
      result.byCurrency = summary.byCurrency;
    }

    if (groupBy !== "none") {
      result.breakdown = await this.getLlmGroupedBreakdown(
        userId,
        input.startDate,
        input.endDate,
        groupBy,
        input.direction,
        input.accountIds,
        input.categoryIds,
        safeSearch,
        input.payeeIds,
        input.minAmount,
        input.maxAmount,
      );
    }

    if (input.transfersOnly) {
      result.transfers = await this.getTransfersByAccount(
        userId,
        input.startDate,
        input.endDate,
        input.accountIds,
      );
    }

    return result;
  }

  private async getLlmGroupedBreakdown(
    userId: string,
    startDate: string,
    endDate: string,
    groupBy: LlmQueryGroupBy,
    direction: LlmQueryDirection | undefined,
    accountIds?: string[],
    categoryIds?: string[],
    safeSearchText?: string,
    payeeIds?: string[],
    minAmount?: number,
    maxAmount?: number,
  ): Promise<unknown> {
    return withScopedDb(this.dataSource, async (m) => {
      const qb = m
        .getRepository(Transaction)
        .createQueryBuilder("t")
        .leftJoin("t.account", "breakdownAccount")
        .where("t.userId = :userId", { userId })
        .andWhere("t.transactionDate >= :startDate", { startDate })
        .andWhere("t.transactionDate <= :endDate", { endDate })
        .andWhere("t.status != 'VOID'")
        .andWhere("t.isTransfer = false")
        .andWhere("t.parentTransactionId IS NULL");

      joinSplitsForAnalytics(qb);
      applyInvestmentTransactionFilters(qb, "breakdownAccount", "t");

      if (direction === "expenses") {
        qb.andWhere(`${SPLIT_AMOUNT} < 0`);
      } else if (direction === "income") {
        qb.andWhere(`${SPLIT_AMOUNT} > 0`);
      }

      if (accountIds && accountIds.length > 0) {
        qb.andWhere("t.accountId IN (:...accountIds)", { accountIds });
      }

      if (categoryIds && categoryIds.length > 0) {
        qb.andWhere(
          "COALESCE(ts.categoryId, t.categoryId) IN (:...categoryIds)",
          { categoryIds },
        );
      }

      if (payeeIds && payeeIds.length > 0) {
        qb.andWhere("t.payeeId IN (:...payeeIds)", { payeeIds });
      }

      if (minAmount !== undefined) {
        qb.andWhere(`${SPLIT_AMOUNT} >= :minAmount`, { minAmount });
      }

      if (maxAmount !== undefined) {
        qb.andWhere(`${SPLIT_AMOUNT} <= :maxAmount`, { maxAmount });
      }

      if (safeSearchText) {
        const parsedSearch = await this.resolveSearchTerm(
          userId,
          safeSearchText,
        );
        qb.andWhere(
          buildTransactionSearchClause({ transaction: "t", splits: "ts" }),
          {
            search: `%${safeSearchText}%`,
            searchAmount: parsedSearch.amount,
            searchDate: parsedSearch.date,
          },
        );
      }

      switch (groupBy) {
        case "category": {
          // Grouping is on the category id, not the display name: "Cell Phone"
          // exists under both "Bills" and "Business" for plenty of users, and
          // grouping by name merged the two into one row whose id was an
          // arbitrary member -- a total the user cannot reconcile against
          // either category, deep-linking to one of them. The id is exact now,
          // and the label carries the parent so two rows named "Cell Phone" can
          // be told apart. The "Uncategorized" bucket groups on a NULL id.
          qb.select(`${SPLIT_CATEGORY_ID}::text`, "categoryId")
            .addSelect(`SUM(ABS(${SPLIT_AMOUNT}))`, "total")
            .addSelect("COUNT(*)", "count")
            .groupBy(`${SPLIT_CATEGORY_ID}::text`);

          const rows = await qb.getRawMany();
          const names = await loadQualifiedCategoryNames(m, userId);
          return rows
            .map((r) => ({
              category: r.categoryId
                ? (names.get(r.categoryId) ?? UNKNOWN_CATEGORY_LABEL)
                : UNCATEGORIZED_LABEL,
              categoryId: r.categoryId ?? null,
              total: roundMoney(Number(r.total)),
              count: Number(r.count),
            }))
            .sort((a, b) => b.total - a.total);
        }

        case "payee": {
          // Grouping stays on the denormalized name string; MIN() attaches a
          // payee id where one exists. Free-text payees (no payee record) and
          // the "Unknown" bucket yield null, so no deep-link is offered.
          qb.select("COALESCE(t.payeeName, 'Unknown')", "label")
            .addSelect("MIN(t.payeeId::text)", "payeeId")
            .addSelect(`SUM(ABS(${SPLIT_AMOUNT}))`, "total")
            .addSelect("COUNT(*)", "count")
            .groupBy("t.payeeName");

          const rows = await qb.getRawMany();
          return enforcePayeeAggregationThreshold(
            rows.map((r) => ({
              payee: r.label,
              payeeId: r.payeeId ?? null,
              total: roundMoney(Number(r.total)),
              count: Number(r.count),
            })),
          );
        }

        case "year": {
          qb.select("TO_CHAR(t.transactionDate, 'YYYY')", "year")
            .addSelect(`SUM(ABS(${SPLIT_AMOUNT}))`, "total")
            .addSelect("COUNT(*)", "count")
            .groupBy("TO_CHAR(t.transactionDate, 'YYYY')")
            .orderBy("year", "ASC");

          const rows = await qb.getRawMany();
          return rows.map((r) => ({
            year: r.year,
            total: roundMoney(Number(r.total)),
            count: Number(r.count),
          }));
        }

        case "month": {
          qb.select("TO_CHAR(t.transactionDate, 'YYYY-MM')", "month")
            .addSelect(`SUM(ABS(${SPLIT_AMOUNT}))`, "total")
            .addSelect("COUNT(*)", "count")
            .groupBy("TO_CHAR(t.transactionDate, 'YYYY-MM')")
            .orderBy("month", "ASC");

          const rows = await qb.getRawMany();
          return rows.map((r) => ({
            month: r.month,
            total: roundMoney(Number(r.total)),
            count: Number(r.count),
          }));
        }

        case "week": {
          qb.select(
            "TO_CHAR(DATE_TRUNC('week', t.transactionDate), 'YYYY-MM-DD')",
            "week",
          )
            .addSelect(`SUM(ABS(${SPLIT_AMOUNT}))`, "total")
            .addSelect("COUNT(*)", "count")
            .groupBy("DATE_TRUNC('week', t.transactionDate)")
            .orderBy("week", "ASC");

          const rows = await qb.getRawMany();
          return rows.map((r) => ({
            week: r.week,
            total: roundMoney(Number(r.total)),
            count: Number(r.count),
          }));
        }
      }
    });
  }

  /**
   * Compare two date ranges side-by-side, grouped by category or payee.
   * Shared by `ToolExecutorService.comparePeriods` and the MCP tool.
   */
  async getLlmPeriodComparison(
    userId: string,
    input: LlmPeriodComparisonInput,
  ): Promise<LlmPeriodComparisonResult> {
    const groupBy = input.groupBy ?? "category";
    const direction = input.direction ?? "expenses";

    if (this.ordinaryCashSummaryService) {
      return this.getLlmPeriodComparisonViaOrdinary(
        userId,
        input,
        groupBy,
        direction,
      );
    }

    const [period1, period2] = await Promise.all([
      this.getComparisonPeriodData(
        userId,
        input.period1Start,
        input.period1End,
        groupBy,
        direction,
      ),
      this.getComparisonPeriodData(
        userId,
        input.period2Start,
        input.period2End,
        groupBy,
        direction,
      ),
    ]);

    const allLabels = new Set([
      ...period1.map((i) => i.label),
      ...period2.map((i) => i.label),
    ]);

    const p1Map = new Map(period1.map((i) => [i.label, i.total]));
    const p2Map = new Map(period2.map((i) => [i.label, i.total]));

    const comparison = Array.from(allLabels).map((label) => {
      const p1Amount = roundMoney(p1Map.get(label) || 0);
      const p2Amount = roundMoney(p2Map.get(label) || 0);
      const change = roundMoney(p2Amount - p1Amount);
      const changePercent =
        p1Amount !== 0
          ? Math.round((change / p1Amount) * 10000) / 100
          : p2Amount !== 0
            ? 100
            : 0;

      return {
        label,
        period1Amount: p1Amount,
        period2Amount: p2Amount,
        change,
        changePercent,
      };
    });

    comparison.sort((a, b) => Math.abs(b.change) - Math.abs(a.change));

    const p1Total = sumMoney(period1.map((i) => i.total));
    const p2Total = sumMoney(period2.map((i) => i.total));
    const totalChange = roundMoney(p2Total - p1Total);
    const totalChangePercent =
      p1Total !== 0 ? Math.round((totalChange / p1Total) * 10000) / 100 : 0;

    return {
      period1: {
        start: input.period1Start,
        end: input.period1End,
        total: p1Total,
      },
      period2: {
        start: input.period2Start,
        end: input.period2End,
        total: p2Total,
      },
      totalChange,
      totalChangePercent,
      comparison,
    };
  }

  private async getLlmPeriodComparisonViaOrdinary(
    userId: string,
    input: LlmPeriodComparisonInput,
    groupBy: LlmComparisonGroupBy,
    direction: LlmComparisonDirection,
  ): Promise<LlmPeriodComparisonResult> {
    const ordinary = this.ordinaryCashSummaryService!;

    if (groupBy === "payee") {
      const [p1, p2] = await Promise.all([
        ordinary.getOrdinaryPayeeBreakdown(userId, {
          startDate: input.period1Start,
          endDate: input.period1End,
          applyPrivacyThreshold: true,
          minAggregationCount: MIN_AGGREGATION_COUNT,
        }),
        ordinary.getOrdinaryPayeeBreakdown(userId, {
          startDate: input.period2Start,
          endDate: input.period2End,
          applyPrivacyThreshold: true,
          minAggregationCount: MIN_AGGREGATION_COUNT,
        }),
      ]);

      const combinedFx = combineFxStates([p1, p2]);
      const p1Map = new Map(p1.payees.map((i) => [i.payeeName, i]));
      const p2Map = new Map(p2.payees.map((i) => [i.payeeName, i]));
      const labels = new Set([...p1Map.keys(), ...p2Map.keys()]);

      const pickVal = (
        item: (typeof p1.payees)[number] | undefined,
        which: "outflows" | "credits",
      ): number | null => {
        if (!item) return 0;
        return item[which];
      };

      const combined = (out: number | null, credits: number | null) =>
        out === null || credits === null ? null : roundMoney(out + credits);
      const comparison = Array.from(labels)
        .filter((label) => {
          if (direction !== "income") return true;
          const c1 = pickVal(p1Map.get(label), "credits");
          const c2 = pickVal(p2Map.get(label), "credits");
          return c1 === null || c2 === null || c1 > 0 || c2 > 0;
        })
        .map((label) => {
          const r1 = p1Map.get(label);
          const r2 = p2Map.get(label);
          const p1Out = pickVal(r1, "outflows");
          const p2Out = pickVal(r2, "outflows");
          const p1Cred = pickVal(r1, "credits");
          const p2Cred = pickVal(r2, "credits");
          const p1Amount =
            direction === "income"
              ? p1Cred
              : direction === "expenses"
                ? p1Out
                : combined(p1Out, p1Cred);
          const p2Amount =
            direction === "income"
              ? p2Cred
              : direction === "expenses"
                ? p2Out
                : combined(p2Out, p2Cred);
          const bothNum = p1Amount !== null && p2Amount !== null;
          const change = bothNum ? roundMoney(p2Amount - p1Amount) : null;
          const changePercent =
            bothNum && change !== null
              ? p1Amount !== 0
                ? Math.round((change / p1Amount) * 10000) / 100
                : p2Amount !== 0
                  ? 100
                  : 0
              : null;

          return {
            label,
            period1Amount: p1Amount,
            period2Amount: p2Amount,
            period1Credits: p1Cred,
            period2Credits: p2Cred,
            change,
            changePercent,
          };
        })
        .sort((a, b) => Math.abs(b.change ?? 0) - Math.abs(a.change ?? 0));

      const combinedTotals = (result: typeof p1) =>
        result.totalOutflows === null || result.totalCredits === null
          ? null
          : roundMoney(result.totalOutflows + result.totalCredits);
      const p1Total = !p1.fxComplete
        ? null
        : direction === "income"
          ? p1.totalCredits
          : direction === "expenses"
            ? p1.totalOutflows
            : combinedTotals(p1);
      const p2Total = !p2.fxComplete
        ? null
        : direction === "income"
          ? p2.totalCredits
          : direction === "expenses"
            ? p2.totalOutflows
            : combinedTotals(p2);
      const totalChange =
        combinedFx.fxComplete && p1Total !== null && p2Total !== null
          ? roundMoney(p2Total - p1Total)
          : null;
      const totalChangePercent =
        totalChange !== null && p1Total !== null
          ? p1Total !== 0
            ? Math.round((totalChange / p1Total) * 10000) / 100
            : p2Total !== 0
              ? 100
              : 0
          : null;

      return {
        currency: p1.currency,
        fxComplete: combinedFx.fxComplete,
        missingCurrencies: combinedFx.missingCurrencies,
        missingRatePairs: combinedFx.missingRatePairs,
        period1: {
          start: input.period1Start,
          end: input.period1End,
          total: p1Total,
          credits: p1.fxComplete ? p1.totalCredits : null,
          fxComplete: p1.fxComplete,
          missingCurrencies: p1.missingCurrencies,
          missingRatePairs: p1.missingRatePairs,
        },
        period2: {
          start: input.period2Start,
          end: input.period2End,
          total: p2Total,
          credits: p2.fxComplete ? p2.totalCredits : null,
          fxComplete: p2.fxComplete,
          missingCurrencies: p2.missingCurrencies,
          missingRatePairs: p2.missingRatePairs,
        },
        totalChange,
        totalChangePercent,
        comparison,
      };
    }

    const [p1, p2] = await Promise.all([
      ordinary.getOrdinaryCategoryBreakdown(userId, {
        startDate: input.period1Start,
        endDate: input.period1End,
        rollupToParent: false,
        onlyExpenseCategories: direction === "expenses",
      }),
      ordinary.getOrdinaryCategoryBreakdown(userId, {
        startDate: input.period2Start,
        endDate: input.period2End,
        rollupToParent: false,
        onlyExpenseCategories: direction === "expenses",
      }),
    ]);

    const filterItems = (res: typeof p1) => {
      const items =
        direction === "income"
          ? res.categories.filter((c) => c.isIncome)
          : direction === "expenses"
            ? res.categories.filter((c) => !c.isIncome)
            : res.categories;
      return items.map((c) => ({
        label: c.categoryName,
        total:
          c.netSpend === null
            ? null
            : direction === "income" || c.isIncome
              ? roundMoney(-c.netSpend)
              : c.netSpend,
        fxComplete: c.fxComplete,
      }));
    };

    const items1 = filterItems(p1);
    const items2 = filterItems(p2);
    const p1Map = new Map(items1.map((i) => [i.label, i.total]));
    const p2Map = new Map(items2.map((i) => [i.label, i.total]));
    const allLabels = new Set([...p1Map.keys(), ...p2Map.keys()]);

    const comparison = Array.from(allLabels)
      .map((label) => {
        const p1Val = p1Map.has(label) ? (p1Map.get(label) ?? null) : 0;
        const p2Val = p2Map.has(label) ? (p2Map.get(label) ?? null) : 0;
        const bothNum = p1Val !== null && p2Val !== null;
        const change = bothNum ? roundMoney(p2Val - p1Val) : null;
        const changePercent =
          bothNum && change !== null
            ? p1Val !== 0
              ? Math.round((change / p1Val) * 10000) / 100
              : p2Val !== 0
                ? 100
                : 0
            : null;
        return {
          label,
          period1Amount: p1Val,
          period2Amount: p2Val,
          change,
          changePercent,
        };
      })
      .sort((a, b) => Math.abs(b.change ?? 0) - Math.abs(a.change ?? 0));

    const combinedFx = combineFxStates([p1, p2]);
    const sumSide = (res: typeof p1, items: typeof items1): number | null => {
      if (!res.fxComplete || items.some((i) => i.total === null)) return null;
      return roundMoney(sumMoney(items.map((i) => i.total ?? 0)));
    };
    const p1Total = sumSide(p1, items1);
    const p2Total = sumSide(p2, items2);
    const totalChange =
      combinedFx.fxComplete && p1Total !== null && p2Total !== null
        ? roundMoney(p2Total - p1Total)
        : null;
    const totalChangePercent =
      totalChange !== null && p1Total !== null
        ? p1Total !== 0
          ? Math.round((totalChange / p1Total) * 10000) / 100
          : p2Total !== 0
            ? 100
            : 0
        : null;

    return {
      currency: p1.currency,
      fxComplete: combinedFx.fxComplete,
      missingCurrencies: combinedFx.missingCurrencies,
      missingRatePairs: combinedFx.missingRatePairs,
      period1: {
        start: input.period1Start,
        end: input.period1End,
        total: p1Total,
        fxComplete: p1.fxComplete,
        missingCurrencies: p1.missingCurrencies,
        missingRatePairs: p1.missingRatePairs,
      },
      period2: {
        start: input.period2Start,
        end: input.period2End,
        total: p2Total,
        fxComplete: p2.fxComplete,
        missingCurrencies: p2.missingCurrencies,
        missingRatePairs: p2.missingRatePairs,
      },
      totalChange,
      totalChangePercent,
      comparison,
    };
  }

  private async getComparisonPeriodData(
    userId: string,
    startDate: string,
    endDate: string,
    groupBy: LlmComparisonGroupBy,
    direction: LlmComparisonDirection,
  ): Promise<{ label: string; total: number }[]> {
    return withScopedDb(this.dataSource, async (m) => {
      const qb = m
        .getRepository(Transaction)
        .createQueryBuilder("t")
        .leftJoin("t.account", "periodAccount")
        .where("t.userId = :userId", { userId })
        .andWhere("t.transactionDate >= :startDate", { startDate })
        .andWhere("t.transactionDate <= :endDate", { endDate })
        .andWhere("t.status != 'VOID'")
        .andWhere("t.isTransfer = false")
        .andWhere("t.parentTransactionId IS NULL");

      joinSplitsForAnalytics(qb);
      applyInvestmentTransactionFilters(qb, "periodAccount", "t");

      if (direction === "expenses") {
        qb.andWhere(`${SPLIT_AMOUNT} < 0`);
      } else if (direction === "income") {
        qb.andWhere(`${SPLIT_AMOUNT} > 0`);
      }

      if (groupBy === "payee") {
        qb.select("COALESCE(t.payeeName, 'Unknown')", "label")
          .addSelect(`SUM(ABS(${SPLIT_AMOUNT}))`, "total")
          .addSelect("COUNT(*)", "count")
          .groupBy("t.payeeName")
          .orderBy("total", "DESC");
      } else {
        // Same rule as the grouped breakdown: identity is the category id, and
        // the label carries the parent so a comparison never puts two different
        // "Cell Phone" categories in one row.
        qb.select(`${SPLIT_CATEGORY_ID}::text`, "categoryId")
          .addSelect(`SUM(ABS(${SPLIT_AMOUNT}))`, "total")
          .addSelect("COUNT(*)", "count")
          .groupBy(`${SPLIT_CATEGORY_ID}::text`)
          .orderBy("total", "DESC");
      }

      const rows = await qb.getRawMany();
      const names =
        groupBy === "payee"
          ? new Map<string, string>()
          : await loadQualifiedCategoryNames(m, userId);
      const items = rows.map((r) => ({
        label:
          groupBy === "payee"
            ? r.label
            : r.categoryId
              ? (names.get(r.categoryId) ?? UNKNOWN_CATEGORY_LABEL)
              : UNCATEGORIZED_LABEL,
        total: roundMoney(Number(r.total)),
        count: Number(r.count),
      }));

      if (groupBy === "payee") {
        const above = items.filter((i) => i.count >= MIN_AGGREGATION_COUNT);
        const below = items.filter((i) => i.count < MIN_AGGREGATION_COUNT);
        if (below.length > 0) {
          above.push({
            label: "Other (aggregated)",
            total: sumMoney(below.map((i) => i.total)),
            count: below.reduce((s, i) => s + i.count, 0),
          });
        }
        return above.map((i) => ({ label: i.label, total: i.total }));
      }

      return items.map((r) => ({ label: r.label, total: r.total }));
    });
  }

  /**
   * Detect recurring (subscription-like) charges for a user over a date range.
   * Shared by the AI insights and forecast aggregators so both compute
   * recurring charges identically. Groups debit transactions by payee/category,
   * keeps groups seen at least 3 times, and classifies their cadence. Pass
   * `uncategorizedLabel` to substitute a label for charges with no category
   * (the forecast aggregator uses "Uncategorized"; insights leaves it null).
   *
   * `accountId` narrows detection to one account's own rows, which is what a
   * per-account panel is actually asking about: a charge that recurs on another
   * card is not a recurring charge on this one. It is a filter on the *rows the
   * cadence is measured from*, not a post-filter on the result, so the >= 3
   * threshold and the amounts are the account's own. The caller must authorize
   * the account first -- this method trusts the id it is handed, exactly as it
   * trusts `userId`.
   */
  async getRecurringCharges(
    userId: string,
    startDate: string,
    endDate: string,
    options: {
      uncategorizedLabel?: string;
      payeeIds?: string[];
      accountId?: string;
    } = {},
  ): Promise<RecurringCharge[]> {
    return withScopedDb(this.dataSource, async (m) => {
      const categoryNameSelect = options.uncategorizedLabel
        ? "COALESCE(cat.name, :uncategorizedLabel)"
        : "cat.name";

      // A transaction linked to a payee record carries payeeId with a NULL
      // payeeName, so resolve the display name through the payee relation and
      // fall back to the free-text name (e.g. imported rows).
      const payeeNameExpr = "COALESCE(chargePayee.name, t.payeeName)";

      const qb = m
        .getRepository(Transaction)
        .createQueryBuilder("t")
        .leftJoin("t.category", "cat")
        .leftJoin("t.payee", "chargePayee")
        .select(payeeNameExpr, "payeeName")
        .addSelect("chargePayee.id", "payeeId")
        .addSelect(categoryNameSelect, "categoryName")
        .addSelect("cat.id", "categoryId")
        // A split parent's own amount is the sum of every line, so the charge
        // has to be the ordinary part -- otherwise this answers 560 where the
        // built-in Recurring Expenses report answers 60 for the same rows.
        .addSelect(
          `ARRAY_AGG(ABS(${RECURRING_REPORTABLE_AMOUNT}) ORDER BY t.transactionDate ASC)`,
          "amounts",
        )
        .addSelect(
          "ARRAY_AGG(TO_CHAR(t.transactionDate, 'YYYY-MM-DD') ORDER BY t.transactionDate ASC)",
          "dates",
        )
        .addSelect("COUNT(*)", "txnCount")
        .where("t.userId = :userId", { userId })
        .andWhere("t.transactionDate >= :startDate", { startDate })
        .andWhere("t.transactionDate <= :endDate", { endDate })
        .andWhere(`${RECURRING_REPORTABLE_AMOUNT} < 0`)
        .andWhere("t.status != 'VOID'")
        .andWhere("t.isTransfer = false")
        .andWhere("t.parentTransactionId IS NULL")
        .andWhere("(t.payeeId IS NOT NULL OR t.payeeName IS NOT NULL)")
        // Exclude investment-linked cash debits so regular BUY activity
        // isn't flagged as a subscription-like "recurring charge".
        .andWhere(investmentLinkedTransactionExclusion("t"))
        .setParameters(
          options.uncategorizedLabel
            ? { uncategorizedLabel: options.uncategorizedLabel }
            : {},
        )
        .groupBy(payeeNameExpr)
        .addGroupBy("chargePayee.id")
        .addGroupBy("cat.name")
        .addGroupBy("cat.id")
        .having("COUNT(*) >= 3")
        .orderBy("COUNT(*)", "DESC");

      if (options.payeeIds && options.payeeIds.length > 0) {
        qb.andWhere("t.payeeId IN (:...payeeIds)", {
          payeeIds: options.payeeIds,
        });
      }

      if (options.accountId) {
        qb.andWhere("t.accountId = :accountId", {
          accountId: options.accountId,
        });
      }

      const rows = await qb.getRawMany();
      // Qualified so a recurring charge on "Business: Cell Phone" is not
      // reported against "Bills: Cell Phone" in an insight or a forecast.
      const names = await loadQualifiedCategoryNames(m, userId);

      return rows
        .map((r) => {
          const amounts: number[] = (r.amounts || []).map(Number);
          const dates: string[] = r.dates || [];
          const frequency = detectFrequency(dates);
          const currentAmount =
            amounts.length > 0 ? amounts[amounts.length - 1] : 0;
          const previousAmount =
            amounts.length > 1 ? amounts[amounts.length - 2] : currentAmount;

          return {
            payeeName: r.payeeName,
            payeeId: r.payeeId || null,
            amounts,
            dates,
            frequency,
            currentAmount,
            previousAmount,
            categoryName: r.categoryId
              ? (names.get(r.categoryId) ?? r.categoryName)
              : r.categoryName,
            categoryId: r.categoryId || null,
          };
        })
        .filter((r) => r.frequency !== "irregular");
    });
  }
}

/**
 * LLM06-F2: Fold payee groups with fewer than MIN_AGGREGATION_COUNT
 * transactions into a single "Other (aggregated)" bucket so individual
 * transaction amounts can't leak via targeted queries.
 */
interface PayeeBreakdownRow {
  payee: string;
  payeeId: string | null;
  total: number;
  count: number;
}

function enforcePayeeAggregationThreshold(
  rows: PayeeBreakdownRow[],
): PayeeBreakdownRow[] {
  const above = rows.filter((r) => r.count >= MIN_AGGREGATION_COUNT);
  const below = rows.filter((r) => r.count < MIN_AGGREGATION_COUNT);

  if (below.length > 0) {
    // The synthetic bucket must never carry a real payee id -- it exists to
    // hide the identities of the folded groups.
    above.push({
      payee: "Other (aggregated)",
      payeeId: null,
      total: sumMoney(below.map((r) => r.total)),
      count: below.reduce((sum, r) => sum + r.count, 0),
    });
  }

  return above.sort((a, b) => b.total - a.total);
}

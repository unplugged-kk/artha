import { Test, TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import {
  aggregateOrdinarySummary,
  ordinaryPeriodBounds,
  OrdinaryBucketQueryRow,
  OrdinaryCashSummaryService,
  OrdinaryCountQueryRow,
  weekStartOffsetDays,
} from "./ordinary-cash-summary.service";
import { Transaction, TransactionStatus } from "./entities/transaction.entity";
import { SplitKind } from "./entities/split-kind.enum";
import { Category } from "../categories/entities/category.entity";
import { UserPreference } from "../users/entities/user-preference.entity";
import { ExchangeRateService } from "../currencies/exchange-rate.service";
import {
  createScopedDbMocks,
  DataSourceMock,
} from "../test-helpers/scoped-db-testing";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

interface RecordedQbCall {
  method: string;
  args: unknown[];
}

function createMockSelectQb(rows: unknown[]) {
  const calls: RecordedQbCall[] = [];
  const qb: Record<string, jest.Mock> = {};
  const chain = (name: string) =>
    jest.fn((...args: unknown[]) => {
      calls.push({ method: name, args });
      return qb;
    });

  qb.innerJoin = chain("innerJoin");
  qb.leftJoin = chain("leftJoin");
  qb.where = chain("where");
  qb.orWhere = chain("orWhere");
  qb.andWhere = chain("andWhere");
  qb.select = chain("select");
  qb.addSelect = chain("addSelect");
  qb.groupBy = chain("groupBy");
  qb.addGroupBy = chain("addGroupBy");
  qb.orderBy = chain("orderBy");
  qb.getRawMany = jest.fn().mockResolvedValue(rows);
  (qb as unknown as { __calls: RecordedQbCall[] }).__calls = calls;
  return qb;
}

function flattenWhereClauses(calls: RecordedQbCall[]): {
  clauses: string[];
  params: Record<string, unknown>;
} {
  const clauses: string[] = [];
  const params: Record<string, unknown> = {};

  const collect = (expr: unknown, p?: unknown) => {
    if (typeof expr === "string") {
      clauses.push(expr);
    } else if (
      expr &&
      typeof expr === "object" &&
      "whereFactory" in (expr as Record<string, unknown>)
    ) {
      const subQb = createMockSelectQb([]);
      ((expr as { whereFactory: (q: unknown) => void }).whereFactory)(subQb);
      const sub = flattenWhereClauses(
        (subQb as unknown as { __calls: RecordedQbCall[] }).__calls,
      );
      clauses.push(...sub.clauses);
      Object.assign(params, sub.params);
    }
    if (p && typeof p === "object") {
      Object.assign(params, p as Record<string, unknown>);
    }
  };

  for (const call of calls) {
    if (
      call.method === "where" ||
      call.method === "andWhere" ||
      call.method === "orWhere"
    ) {
      collect(call.args[0], call.args[1]);
    }
  }
  return { clauses, params };
}

describe("aggregateOrdinarySummary", () => {
  it("returns zeroed complete summary when there are no ordinary rows", () => {
    const result = aggregateOrdinarySummary({
      bucketRows: [],
      countRows: [],
      displayCurrency: "INR",
      rates: new Map(),
    });

    expect(result).toEqual({
      ordinaryIncome: 0,
      ordinaryExpenses: 0,
      netOrdinaryCashFlow: 0,
      unclassifiedCredits: 0,
      grossMovement: 0,
      ordinaryTransactionCount: 0,
      currency: "INR",
      fxComplete: true,
      missingCurrencies: [],
      missingRatePairs: [],
      convertedTotals: {
        currency: "INR",
        ordinaryIncome: 0,
        ordinaryExpenses: 0,
        netOrdinaryCashFlow: 0,
        unclassifiedCredits: 0,
        grossMovement: 0,
      },
      byCurrency: {},
    });
  });

  it("nets refunds inside the same expense category without shrinking expenses below category refunds", () => {
    const bucketRows: OrdinaryBucketQueryRow[] = [
      {
        currency: "INR",
        categoryId: "cat-groceries",
        isIncome: false,
        isUnclassifiedCredit: 0,
        netAmount: "-80.0000", // -100 expense + 20 refund
      },
      {
        currency: "INR",
        categoryId: "cat-salary",
        isIncome: true,
        isUnclassifiedCredit: 0,
        netAmount: "1000.0000",
      },
    ];
    const countRows: OrdinaryCountQueryRow[] = [
      { currency: "INR", ordinaryTransactionCount: "3" },
    ];

    const result = aggregateOrdinarySummary({
      bucketRows,
      countRows,
      displayCurrency: "INR",
      rates: new Map(),
    });

    expect(result.ordinaryIncome).toBe(1000);
    expect(result.ordinaryExpenses).toBe(80);
    expect(result.netOrdinaryCashFlow).toBe(920);
    expect(result.unclassifiedCredits).toBe(0);
    expect(result.ordinaryTransactionCount).toBe(3);
    expect(result.fxComplete).toBe(true);
  });

  it("allows negative category net spending when refunds exceed expenses without reclassifying into ordinaryIncome", () => {
    const bucketRows: OrdinaryBucketQueryRow[] = [
      {
        currency: "INR",
        categoryId: "cat-excess-refund",
        isIncome: false,
        isUnclassifiedCredit: 0,
        netAmount: "30.0000", // -50 expense + 80 refund
      },
    ];
    const countRows: OrdinaryCountQueryRow[] = [
      { currency: "INR", ordinaryTransactionCount: 2 },
    ];

    const solo = aggregateOrdinarySummary({
      bucketRows,
      countRows,
      displayCurrency: "INR",
      rates: new Map(),
    });

    expect(solo.ordinaryIncome).toBe(0);
    expect(solo.ordinaryExpenses).toBe(-30);
    expect(solo.netOrdinaryCashFlow).toBe(30);
    expect(solo.unclassifiedCredits).toBe(0);

    const combined = aggregateOrdinarySummary({
      bucketRows: [
        ...bucketRows,
        {
          currency: "INR",
          categoryId: "cat-dining",
          isIncome: false,
          isUnclassifiedCredit: 0,
          netAmount: "-100.0000",
        },
      ],
      countRows: [{ currency: "INR", ordinaryTransactionCount: 3 }],
      displayCurrency: "INR",
      rates: new Map(),
    });

    expect(combined.ordinaryIncome).toBe(0);
    expect(combined.ordinaryExpenses).toBe(70);
    expect(combined.netOrdinaryCashFlow).toBe(-70);
  });

  it("isolates uncategorized positive credits into unclassifiedCredits instead of ordinaryIncome or netting debits", () => {
    const bucketRows: OrdinaryBucketQueryRow[] = [
      {
        currency: "INR",
        categoryId: null,
        isIncome: false,
        isUnclassifiedCredit: 1,
        netAmount: "100.0000",
        grossAmount: "100.0000",
      },
      {
        currency: "INR",
        categoryId: null,
        isIncome: false,
        isUnclassifiedCredit: 0,
        netAmount: "-40.0000",
        grossAmount: "40.0000",
      },
    ];
    const countRows: OrdinaryCountQueryRow[] = [
      { currency: "INR", ordinaryTransactionCount: 2 },
    ];

    const result = aggregateOrdinarySummary({
      bucketRows,
      countRows,
      displayCurrency: "INR",
      rates: new Map(),
    });

    expect(result.ordinaryIncome).toBe(0);
    expect(result.ordinaryExpenses).toBe(40);
    expect(result.unclassifiedCredits).toBe(100);
    expect(result.netOrdinaryCashFlow).toBe(-40);
    // The average numerator is gross: both rows moved money, whatever their net.
    expect(result.grossMovement).toBe(140);
    expect(result.byCurrency.INR).toEqual({
      currency: "INR",
      ordinaryIncome: 0,
      ordinaryExpenses: 40,
      netOrdinaryCashFlow: -40,
      unclassifiedCredits: 100,
      grossMovement: 140,
      ordinaryTransactionCount: 2,
    });
  });

  it("converts multi-currency buckets using direct and inverse FX rates when complete", () => {
    const bucketRows: OrdinaryBucketQueryRow[] = [
      {
        currency: "INR",
        categoryId: "cat-food",
        isIncome: false,
        isUnclassifiedCredit: 0,
        netAmount: "-100.0000",
        grossAmount: "100.0000",
      },
      {
        currency: "USD",
        categoryId: "cat-salary",
        isIncome: true,
        isUnclassifiedCredit: 0,
        netAmount: "20.0000",
        grossAmount: "20.0000",
      },
      {
        currency: "EUR",
        categoryId: null,
        isIncome: false,
        isUnclassifiedCredit: 1,
        netAmount: "5.0000",
        grossAmount: "5.0000",
      },
    ];
    const countRows: OrdinaryCountQueryRow[] = [
      { currency: "INR", ordinaryTransactionCount: 1 },
      { currency: "USD", ordinaryTransactionCount: 1 },
      { currency: "EUR", ordinaryTransactionCount: 1 },
    ];
    const rates = new Map<string, number>([
      ["USD->INR", 80],
      // EUR->INR resolved via inverse rate (1 / 0.01 = 100)
      ["INR->EUR", 0.01],
    ]);

    const result = aggregateOrdinarySummary({
      bucketRows,
      countRows,
      displayCurrency: "INR",
      rates,
    });

    expect(result.fxComplete).toBe(true);
    expect(result.missingCurrencies).toEqual([]);
    expect(result.missingRatePairs).toEqual([]);
    expect(result.ordinaryIncome).toBe(1600);
    expect(result.ordinaryExpenses).toBe(100);
    expect(result.netOrdinaryCashFlow).toBe(1500);
    expect(result.unclassifiedCredits).toBe(500);
    expect(result.ordinaryTransactionCount).toBe(3);
    expect(result.convertedTotals).toEqual({
      currency: "INR",
      ordinaryIncome: 1600,
      ordinaryExpenses: 100,
      netOrdinaryCashFlow: 1500,
      unclassifiedCredits: 500,
      grossMovement: 2200,
    });
    // 100 INR + (20 USD x 80) + (5 EUR x 100): gross, not net.
    expect(result.grossMovement).toBe(2200);
    expect(result.byCurrency.USD.ordinaryIncome).toBe(20);
    expect(result.byCurrency.EUR.unclassifiedCredits).toBe(5);
  });

  it("sets all converted scalar totals to null when FX is incomplete while preserving native byCurrency", () => {
    const bucketRows: OrdinaryBucketQueryRow[] = [
      {
        currency: "INR",
        categoryId: "cat-food",
        isIncome: false,
        isUnclassifiedCredit: 0,
        netAmount: "-100.0000",
        grossAmount: "100.0000",
      },
      {
        currency: "USD",
        categoryId: "cat-travel",
        isIncome: false,
        isUnclassifiedCredit: 0,
        netAmount: "-10.0000",
        grossAmount: "10.0000",
      },
      {
        // Even an active currency that nets to zero in ordinary spending must
        // fail completeness when its FX rate is missing or non-positive.
        currency: "EUR",
        categoryId: "cat-gear",
        isIncome: false,
        isUnclassifiedCredit: 0,
        netAmount: "0.0000",
        grossAmount: "20.0000",
      },
    ];
    const countRows: OrdinaryCountQueryRow[] = [
      { currency: "INR", ordinaryTransactionCount: 1 },
      { currency: "USD", ordinaryTransactionCount: 1 },
      { currency: "EUR", ordinaryTransactionCount: 2 },
    ];
    const rates = new Map<string, number>([["EUR->INR", 0]]);

    const result = aggregateOrdinarySummary({
      bucketRows,
      countRows,
      displayCurrency: "INR",
      rates,
    });

    expect(result.fxComplete).toBe(false);
    expect(result.ordinaryIncome).toBeNull();
    expect(result.ordinaryExpenses).toBeNull();
    expect(result.netOrdinaryCashFlow).toBeNull();
    expect(result.unclassifiedCredits).toBeNull();
    expect(result.grossMovement).toBeNull();
    expect(result.convertedTotals).toBeNull();
    expect(result.ordinaryTransactionCount).toBe(4);
    expect(result.missingCurrencies).toEqual(["EUR", "USD"]);
    expect(result.missingRatePairs).toEqual(["EUR->INR", "USD->INR"]);
    expect(result.byCurrency.INR).toEqual({
      currency: "INR",
      ordinaryIncome: 0,
      ordinaryExpenses: 100,
      netOrdinaryCashFlow: -100,
      unclassifiedCredits: 0,
      grossMovement: 100,
      ordinaryTransactionCount: 1,
    });
    expect(result.byCurrency.USD).toEqual({
      currency: "USD",
      ordinaryIncome: 0,
      ordinaryExpenses: 10,
      netOrdinaryCashFlow: -10,
      unclassifiedCredits: 0,
      grossMovement: 10,
      ordinaryTransactionCount: 1,
    });
  });
});

describe("OrdinaryCashSummaryService", () => {
  let service: OrdinaryCashSummaryService;
  let dataSourceMock: DataSourceMock;
  let txRepoMock: { createQueryBuilder: jest.Mock };
  let prefRepoMock: { findOne: jest.Mock };
  let catRepoMock: { find: jest.Mock };
  let exchangeRateServiceMock: { getLatestRates: jest.Mock };

  beforeEach(async () => {
    txRepoMock = { createQueryBuilder: jest.fn() };
    prefRepoMock = {
      findOne: jest.fn().mockResolvedValue({
        userId: "user-1",
        defaultCurrency: "INR",
        numberFormat: "en-US",
        dateFormat: "YYYY-MM-DD",
      } as Partial<UserPreference>),
    };
    catRepoMock = {
      find: jest.fn().mockResolvedValue([]),
    };
    exchangeRateServiceMock = {
      getLatestRates: jest.fn().mockResolvedValue([]),
    };

    const scoped = createScopedDbMocks([
      [Transaction, txRepoMock],
      [UserPreference, prefRepoMock],
      [Category, catRepoMock],
    ]);
    dataSourceMock = scoped.dataSource;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OrdinaryCashSummaryService,
        { provide: DataSource, useValue: dataSourceMock },
        { provide: ExchangeRateService, useValue: exchangeRateServiceMock },
      ],
    }).compile();

    service = module.get(OrdinaryCashSummaryService);
  });

  it("applies VOID, transfer, investment, and mixed-split exclusions inside withScopedDb", async () => {
    const bucketQb = createMockSelectQb([
      {
        currency: "INR",
        categoryId: "cat-food",
        isIncome: false,
        isUnclassifiedCredit: 0,
        netAmount: "-60.0000",
      },
    ]);
    const countQb = createMockSelectQb([
      { currency: "INR", ordinaryTransactionCount: "1" },
    ]);
    txRepoMock.createQueryBuilder
      .mockReturnValueOnce(bucketQb)
      .mockReturnValueOnce(countQb);

    const result = await service.getOrdinarySummary("user-1", {
      startDate: "2026-01-01",
      endDate: "2026-01-31",
      accountIds: ["acc-1"],
      payeeIds: ["payee-1"],
      tagIds: ["tag-1"],
      tagKeyFilters: [{ key: "trip", op: "contains", value: "goa" }],
      amountMin: -500,
      amountMax: 500,
      search: "60",
      includeJointAccountIds: ["acc-joint-1"],
    });

    expect(result.ordinaryExpenses).toBe(60);
    expect(result.ordinaryTransactionCount).toBe(1);
    expect(dataSourceMock.transaction).toHaveBeenCalledTimes(1);

    const { clauses, params } = flattenWhereClauses(
      (bucketQb as unknown as { __calls: RecordedQbCall[] }).__calls,
    );
    const joinedClauses = clauses.join("\n");

    expect(joinedClauses).toContain("transaction.parentTransactionId IS NULL");
    expect(joinedClauses).toContain(
      "transaction.status IS DISTINCT FROM :ordinaryVoidStatus",
    );
    expect(params.ordinaryVoidStatus).toBe(TransactionStatus.VOID);
    expect(joinedClauses).toContain("transaction.isTransfer = false");
    expect(joinedClauses).toContain("INVESTMENT_BROKERAGE");
    expect(joinedClauses).toContain("investment_transactions");
    expect(joinedClauses).toContain("splits.transferAccountId IS NULL");
    expect(params.ordinaryTransferSplitKind).toBe(SplitKind.TRANSFER);
    expect(joinedClauses).toContain("transaction_tags");
    expect(joinedClauses).toContain("transaction_split_tags");
    expect(params.ordinarySearchAmount).toBe(60);
    expect(params.ordinaryJointAccountIds).toEqual(["acc-joint-1"]);
  });

  it("returns an empty ordinary summary immediately when categoryIds contains only transfer", async () => {
    const result = await service.getOrdinarySummary("user-1", {
      categoryIds: ["transfer"],
    });

    expect(txRepoMock.createQueryBuilder).not.toHaveBeenCalled();
    expect(result.ordinaryTransactionCount).toBe(0);
    expect(result.ordinaryExpenses).toBe(0);
    expect(result.fxComplete).toBe(true);
  });

  it("keeps signed category net spending in the monthly total before the top-ten cap", async () => {
    const categories = Array.from({ length: 11 }, (_, index) => ({
      id: `cat-${index}`,
      parentId: null,
      name: `Category ${index}`,
      color: null,
    }));
    categories.push({ id: "cat-refund", parentId: null, name: "Refunds", color: null });
    catRepoMock.find.mockResolvedValue(categories);
    const qb = createMockSelectQb([
      ...categories.slice(0, 11).map((category) => ({
        month: "2025-01",
        currency: "INR",
        categoryId: category.id,
        isIncome: false,
        isUnclassifiedCredit: 0,
        netAmount: "-10.0000",
      })),
      {
        month: "2025-01",
        currency: "INR",
        categoryId: "cat-refund",
        isIncome: false,
        isUnclassifiedCredit: 0,
        netAmount: "30.0000",
      },
    ]);
    txRepoMock.createQueryBuilder.mockReturnValueOnce(qb);

    const result = await service.getOrdinaryMonthlyCategoryBreakdown("user-1", {
      startDate: "2025-01-01",
      endDate: "2025-01-31",
    });

    expect(result.fxComplete).toBe(true);
    expect(result.data).toHaveLength(1);
    expect(result.data[0].categories).toHaveLength(10);
    expect(result.data[0].totalSpending).toBe(80);
    expect(
      result.data[0].categories.reduce((sum, category) => sum + (category.total ?? 0), 0),
    ).toBe(100);
  });

  it("withholds only the month and category with a missing FX rate", async () => {
    catRepoMock.find.mockResolvedValue([
      { id: "cat-a", parentId: null, name: "Category A", color: null },
    ]);
    const qb = createMockSelectQb([
      {
        month: "2025-01",
        currency: "INR",
        categoryId: "cat-a",
        isIncome: false,
        isUnclassifiedCredit: 0,
        netAmount: "-100.0000",
      },
      {
        month: "2025-01",
        currency: "USD",
        categoryId: "cat-a",
        isIncome: false,
        isUnclassifiedCredit: 0,
        netAmount: "-10.0000",
      },
      {
        month: "2025-02",
        currency: "INR",
        categoryId: "cat-a",
        isIncome: false,
        isUnclassifiedCredit: 0,
        netAmount: "-20.0000",
      },
    ]);
    txRepoMock.createQueryBuilder.mockReturnValueOnce(qb);

    const result = await service.getOrdinaryMonthlyCategoryBreakdown("user-1", {
      startDate: "2025-01-01",
      endDate: "2025-02-28",
    });

    expect(result.fxComplete).toBe(false);
    expect(result.missingRatePairs).toEqual(["USD->INR"]);
    expect(result.data[0].totalSpending).toBeNull();
    expect(result.data[0].categories[0].total).toBeNull();
    expect(result.data[1].totalSpending).toBe(20);
    expect(result.data[1].categories[0].total).toBe(20);
  });

  it("returns an empty monthly breakdown for a transfer-only category filter", async () => {
    const result = await service.getOrdinaryMonthlyCategoryBreakdown("user-1", {
      categoryIds: ["transfer"],
    });

    expect(result).toEqual({
      data: [],
      currency: "INR",
      fxComplete: true,
      missingCurrencies: [],
      missingRatePairs: [],
    });
    expect(txRepoMock.createQueryBuilder).not.toHaveBeenCalled();
  });

  it("returns an empty monthly breakdown when there are no ordinary rows", async () => {
    txRepoMock.createQueryBuilder.mockReturnValueOnce(createMockSelectQb([]));

    const result = await service.getOrdinaryMonthlyCategoryBreakdown("user-1");

    expect(result).toEqual({
      data: [],
      currency: "INR",
      fxComplete: true,
      missingCurrencies: [],
      missingRatePairs: [],
    });
  });

  it("rolls child categories up, skips income/credits, and uses present FX rates per month", async () => {
    catRepoMock.find.mockResolvedValue([
      { id: "parent", parentId: null, name: "Parent", color: "#111", icon: null },
      { id: "child", parentId: "parent", name: "Child", color: "#222", icon: null },
      { id: "orphan", parentId: "missing", name: "Orphan", color: null, icon: null },
    ]);
    exchangeRateServiceMock.getLatestRates.mockResolvedValue([
      { fromCurrency: "USD", toCurrency: "INR", rate: "80.000000" },
    ]);
    txRepoMock.createQueryBuilder.mockReturnValueOnce(
      createMockSelectQb([
        {
          month: "2025-02",
          currency: "USD",
          categoryId: "child",
          isIncome: "false",
          isUnclassifiedCredit: null,
          netAmount: "-2.5000",
        },
        {
          month: "2025-01",
          currency: "INR",
          categoryId: "child",
          isIncome: false,
          isUnclassifiedCredit: 0,
          netAmount: "-100.0000",
        },
        {
          month: "2025-01",
          currency: "INR",
          categoryId: "income-cat",
          isIncome: true,
          isUnclassifiedCredit: 0,
          netAmount: "-50.0000",
        },
        {
          month: "2025-01",
          currency: "INR",
          categoryId: null,
          isIncome: false,
          isUnclassifiedCredit: 1,
          netAmount: "25.0000",
        },
        {
          month: "2025-01",
          currency: "",
          categoryId: null,
          isIncome: "false",
          isUnclassifiedCredit: 0,
          netAmount: "-5.0000",
        },
        {
          month: "2025-01",
          currency: "INR",
          categoryId: "ghost",
          isIncome: false,
          isUnclassifiedCredit: 0,
          netAmount: "-2.0000",
        },
        {
          month: "2025-01",
          currency: "INR",
          categoryId: "orphan",
          isIncome: false,
          isUnclassifiedCredit: 0,
          netAmount: "-3.0000",
        },
      ]),
    );

    const result = await service.getOrdinaryMonthlyCategoryBreakdown("user-1", {
      startDate: "2025-01-01",
      endDate: "2025-02-28",
    });

    expect(result.missingRatePairs).toEqual([]);
    expect(result.fxComplete).toBe(true);
    expect(result.data.map((month) => month.month)).toEqual(["2025-01", "2025-02"]);
    expect(result.data[0].totalSpending).toBe(110);
    expect(result.data[1].totalSpending).toBe(200);
    expect(result.data[1].categories.find((c) => c.categoryId === "parent")).toMatchObject({
      categoryName: "Parent",
      color: "#111",
      total: 200,
    });
    expect(result.data[1].categories.find((c) => c.categoryId === "orphan")?.total).toBe(0);
    expect(result.data[1].categories.find((c) => c.categoryId === null)?.total).toBe(0);
  });

  it("sorts complete, unknown, and negative category totals deterministically", async () => {
    catRepoMock.find.mockResolvedValue([
      { id: "a", parentId: null, name: "A", color: null },
      { id: "b", parentId: null, name: "B", color: null },
      { id: "c", parentId: null, name: "C", color: null },
      { id: "d", parentId: null, name: "D", color: null },
    ]);
    txRepoMock.createQueryBuilder.mockReturnValueOnce(
      createMockSelectQb([
        { month: "2025-01", currency: "INR", categoryId: "a", isIncome: 0, isUnclassifiedCredit: 0, netAmount: "-10" },
        { month: "2025-01", currency: "USD", categoryId: "b", isIncome: 0, isUnclassifiedCredit: 0, netAmount: "-10" },
        { month: "2025-01", currency: "EUR", categoryId: "c", isIncome: 0, isUnclassifiedCredit: 0, netAmount: "-10" },
        { month: "2025-01", currency: "INR", categoryId: "d", isIncome: 0, isUnclassifiedCredit: 0, netAmount: "20" },
      ]),
    );

    const result = await service.getOrdinaryMonthlyCategoryBreakdown("user-1");

    expect(result.fxComplete).toBe(false);
    expect(result.data[0].categories.map((category) => category.categoryId)).toEqual([
      "a", "d", "b", "c",
    ]);
    expect(result.data[0].totalSpending).toBeNull();
  });

  it("builds a period series from grouped ordinary rows and count-only periods", async () => {
    const bucketRows = [
      {
        period: "2025-01",
        currency: "INR",
        categoryId: "cat-a",
        isIncome: false,
        isUnclassifiedCredit: 0,
        netAmount: "-25.0000",
        grossAmount: "25.0000",
      },
      {
        period: "2025-02",
        currency: "INR",
        categoryId: null,
        isIncome: false,
        isUnclassifiedCredit: 0,
        netAmount: "-5.0000",
        grossAmount: "5.0000",
      },
      { period: "", currency: "INR", categoryId: "cat-a", isIncome: false, isUnclassifiedCredit: 0, netAmount: "0.0000", grossAmount: "0.0000" },
    ];
    const countRows = [
      { period: "2025-02", currency: "INR", ordinaryTransactionCount: "1" },
      { period: "2025-03", currency: "INR", ordinaryTransactionCount: "1" },
      { period: "", currency: "INR", ordinaryTransactionCount: "1" },
    ];
    const bucketQb = createMockSelectQb(bucketRows);
    txRepoMock.createQueryBuilder
      .mockReturnValueOnce(bucketQb)
      .mockReturnValueOnce(createMockSelectQb(countRows));

    const result = await service.getOrdinaryPeriodSeries("user-1", {
      startDate: "2025-01-01",
      endDate: "2025-03-31",
    });

    const bucketCalls = (
      bucketQb as unknown as { __calls: RecordedQbCall[] }
    ).__calls;
    expect(
      bucketCalls.some(
        (call) =>
          call.method === "addSelect" &&
          String(call.args[0]).includes("SUM(ABS(") &&
          call.args[1] === "grossAmount",
      ),
    ).toBe(true);
    expect(result.granularity).toBe("month");
    expect(result.series.map((point) => point.period)).toEqual([
      "2025-01",
      "2025-02",
      "2025-03",
    ]);
    expect(result.series.map((point) => point.grossMovement)).toEqual([
      25, 5, 0,
    ]);
    expect(result.totals.ordinaryExpenses).toBe(30);
    expect(result.series[2]).toMatchObject({
      period: "2025-03",
      startDate: "2025-03-01",
      endDate: "2025-03-31",
      ordinaryExpenses: 0,
    });
  });

  it("returns an empty yearly period series for a transfer-only category filter", async () => {
    const result = await service.getOrdinaryPeriodSeries("user-1", {
      granularity: "year",
      categoryIds: ["transfer"],
    });

    expect(result).toMatchObject({
      granularity: "year",
      fxComplete: true,
      series: [],
      totals: { ordinaryTransactionCount: 0 },
    });
    expect(txRepoMock.createQueryBuilder).not.toHaveBeenCalled();
  });

  it("expands descendant category IDs and allows uncategorized + regular category filters", async () => {
    catRepoMock.find.mockResolvedValue([
      { id: "cat-parent", parentId: null },
      { id: "cat-child", parentId: "cat-parent" },
    ]);
    const bucketQb = createMockSelectQb([]);
    const countQb = createMockSelectQb([]);
    txRepoMock.createQueryBuilder
      .mockReturnValueOnce(bucketQb)
      .mockReturnValueOnce(countQb);

    await service.getOrdinarySummary("user-1", {
      categoryIds: ["cat-parent", "uncategorized"],
    });

    const { clauses, params } = flattenWhereClauses(
      (bucketQb as unknown as { __calls: RecordedQbCall[] }).__calls,
    );
    const joinedClauses = clauses.join("\n");
    expect(joinedClauses).toContain(
      "COALESCE(splits.categoryId, transaction.categoryId) IS NULL",
    );
    expect(params.ordinaryCategoryIds).toEqual(["cat-parent", "cat-child"]);
  });
});

describe("week bucketing", () => {
  it("shifts ISO Monday weeks only when the user's week starts later in the week", () => {
    expect(weekStartOffsetDays(1)).toBe(0); // Monday == ISO week start
    expect(weekStartOffsetDays(0)).toBe(6); // Sunday: shift back six days
    expect(weekStartOffsetDays(6)).toBe(5); // Saturday
    expect(weekStartOffsetDays(undefined)).toBe(0);
    // Out-of-range input clamps to Saturday (6), never interpolated raw.
    expect(weekStartOffsetDays(99)).toBe(5);
  });

  it("returns bucket bounds clipped to the requested range", () => {
    expect(ordinaryPeriodBounds("2026-01-04", "week")).toEqual({
      startDate: "2026-01-04",
      endDate: "2026-01-10",
    });
    expect(
      ordinaryPeriodBounds("2026-01-04", "week", {
        startDate: "2026-01-06",
        endDate: "2026-01-08",
      }),
    ).toEqual({ startDate: "2026-01-06", endDate: "2026-01-08" });
    expect(
      ordinaryPeriodBounds("2026-01-04", "week", { endDate: "2026-01-07" }),
    ).toEqual({ startDate: "2026-01-04", endDate: "2026-01-07" });
  });

  it("returns calendar month and year bounds without leaking a timezone", () => {
    expect(ordinaryPeriodBounds("2026-02", "month")).toEqual({
      startDate: "2026-02-01",
      endDate: "2026-02-28",
    });
    expect(ordinaryPeriodBounds("2028-02", "month").endDate).toBe("2028-02-29");
    expect(ordinaryPeriodBounds("2026", "year")).toEqual({
      startDate: "2026-01-01",
      endDate: "2026-12-31",
    });
  });
});

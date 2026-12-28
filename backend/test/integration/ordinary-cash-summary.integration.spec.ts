import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { TransactionsModule } from "@/transactions/transactions.module";
import { OrdinaryCashSummaryService } from "@/transactions/ordinary-cash-summary.service";
import {
  Transaction,
  TransactionStatus,
} from "@/transactions/entities/transaction.entity";
import { TransactionSplit } from "@/transactions/entities/transaction-split.entity";
import { SplitKind } from "@/transactions/entities/split-kind.enum";
import { AccountSubType, AccountType } from "@/accounts/entities/account.entity";
import {
  InvestmentAction,
  InvestmentTransaction,
} from "@/securities/entities/investment-transaction.entity";
import { ExchangeRate } from "@/currencies/entities/exchange-rate.entity";
import { ExchangeRateService } from "@/currencies/exchange-rate.service";
import { withUserContext } from "@/common/db/with-context";
import {
  INTEGRATION_TYPEORM_OPTIONS,
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import {
  applyRlsPolicies,
  TEST_APP_ROLE,
  TEST_APP_ROLE_PASSWORD,
} from "../helpers/rls-setup";
import {
  createTestAccount,
  createTestCategory,
  createTestPayee,
} from "../helpers/test-factories";

const TABLES_TO_CLEAN = [
  "action_history",
  "investment_transactions",
  "transaction_split_tags",
  "transaction_tags",
  "transaction_splits",
  "transactions",
  "exchange_rates",
  "user_preferences",
  "tags",
  "payees",
  "categories",
  "securities",
  "accounts",
  "users",
];

describe("OrdinaryCashSummaryService (PG integration contract)", () => {
  jest.setTimeout(120000);

  let moduleRef: TestingModule;
  let service: OrdinaryCashSummaryService;
  let dataSource: DataSource;
  let userId: string;
  let bankAccountId: string;
  let bankUsdAccountId: string;
  let investmentCashAccountId: string;
  let brokerageAccountId: string;
  let salaryCatId: string;
  let groceriesCatId: string;
  let diningCatId: string;
  let travelCatId: string;

  async function seedCurrencies(): Promise<void> {
    await dataSource.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES
         ('INR', 'Indian Rupee', '₹', 2),
         ('USD', 'US Dollar', '$', 2),
         ('EUR', 'Euro', '€', 2)
       ON CONFLICT (code) DO NOTHING`,
    );
  }

  async function setUserPreferredCurrency(
    targetUserId: string,
    currency: string,
  ): Promise<void> {
    await dataSource.query(
      `INSERT INTO user_preferences (user_id, default_currency, timezone)
       VALUES ($1, $2, 'UTC')
       ON CONFLICT (user_id) DO UPDATE SET default_currency = EXCLUDED.default_currency`,
      [targetUserId, currency],
    );
  }

  async function insertTransaction(
    overrides: Partial<Transaction> & { accountId: string; amount: number },
  ): Promise<Transaction> {
    const repo = dataSource.getRepository(Transaction);
    const tx = repo.create({
      userId,
      transactionDate: "2026-02-10",
      currencyCode: "INR",
      exchangeRate: 1,
      description: "Test tx",
      status: TransactionStatus.CLEARED,
      isTransfer: false,
      isSplit: false,
      ...overrides,
    });
    return repo.save(tx);
  }

  async function insertSplit(
    overrides: Partial<TransactionSplit> & {
      transactionId: string;
      amount: number;
    },
  ): Promise<TransactionSplit> {
    const repo = dataSource.getRepository(TransactionSplit);
    const split = repo.create({
      kind: SplitKind.CATEGORY,
      categoryId: null,
      transferAccountId: null,
      linkedTransactionId: null,
      memo: null,
      ...overrides,
    });
    return repo.save(split);
  }

  beforeAll(async () => {
    moduleRef = await createIntegrationModule([TransactionsModule]);
    service = moduleRef.get(OrdinaryCashSummaryService);
    dataSource = moduleRef.get(DataSource);
  });

  afterAll(async () => {
    await moduleRef.close();
  });

  beforeEach(async () => {
    await cleanTables(dataSource, TABLES_TO_CLEAN);
    await seedCurrencies();

    const user = await createTestUserDirect(dataSource);
    userId = user.id;
    await setUserPreferredCurrency(userId, "INR");

    const bank = await createTestAccount(dataSource, userId, {
      name: "HDFC Checking",
      accountType: AccountType.CHEQUING,
      currencyCode: "INR",
    });
    bankAccountId = bank.id;

    const bankUsd = await createTestAccount(dataSource, userId, {
      name: "USD Travel Checking",
      accountType: AccountType.CHEQUING,
      currencyCode: "USD",
    });
    bankUsdAccountId = bankUsd.id;

    const invCash = await createTestAccount(dataSource, userId, {
      name: "Broker Cash",
      accountType: AccountType.INVESTMENT,
      currencyCode: "INR",
    });
    await dataSource.query(
      `UPDATE accounts SET account_sub_type = $1 WHERE id = $2`,
      [AccountSubType.INVESTMENT_CASH, invCash.id],
    );
    investmentCashAccountId = invCash.id;

    const brokerage = await createTestAccount(dataSource, userId, {
      name: "Broker Holdings",
      accountType: AccountType.INVESTMENT,
      currencyCode: "INR",
    });
    await dataSource.query(
      `UPDATE accounts SET account_sub_type = $1 WHERE id = $2`,
      [AccountSubType.INVESTMENT_BROKERAGE, brokerage.id],
    );
    brokerageAccountId = brokerage.id;

    const salary = await createTestCategory(dataSource, userId, {
      name: "Salary",
      type: "income",
      isIncome: true,
    });
    salaryCatId = salary.id;

    const groceries = await createTestCategory(dataSource, userId, {
      name: "Groceries",
      type: "expense",
      isIncome: false,
    });
    groceriesCatId = groceries.id;

    const dining = await createTestCategory(dataSource, userId, {
      name: "Dining",
      type: "expense",
      isIncome: false,
    });
    diningCatId = dining.id;

    const travel = await createTestCategory(dataSource, userId, {
      name: "Travel",
      type: "expense",
      isIncome: false,
    });
    travelCatId = travel.id;
  });

  it("PG-VOID-01 & PG-VOID-02: excludes VOID transactions from ordinary totals and ordinaryTransactionCount", async () => {
    await insertTransaction({
      accountId: bankAccountId,
      categoryId: groceriesCatId,
      amount: -100,
      status: TransactionStatus.CLEARED,
      description: "Active groceries",
    });
    await insertTransaction({
      accountId: bankAccountId,
      categoryId: groceriesCatId,
      amount: -5000,
      status: TransactionStatus.VOID,
      description: "Voided big expense",
    });
    await insertTransaction({
      accountId: bankAccountId,
      categoryId: salaryCatId,
      amount: 2000,
      status: TransactionStatus.VOID,
      description: "Voided salary",
    });
    // A NULL status cannot be inserted here: the entity's column is NOT NULL,
    // so `synchronize` builds it that way even though `database/schema.sql`
    // leaves it nullable. The queries use `IS DISTINCT FROM 'VOID'` so a NULL
    // status from an older database would keep its movement either way.

    const summary = await withUserContext(userId, () =>
      service.getOrdinarySummary(userId),
    );

    expect(summary.ordinaryIncome).toBe(0);
    expect(summary.ordinaryExpenses).toBe(100);
    expect(summary.netOrdinaryCashFlow).toBe(-100);
    expect(summary.ordinaryTransactionCount).toBe(1);
    expect(summary.fxComplete).toBe(true);
  });

  it("PG-REFUND-01 & PG-REFUND-02: nets same-category refunds and allows negative category net spend without reclassifying into ordinaryIncome", async () => {
    // Merchant A: -100 expense + +20 refund in Groceries -> +80 net spend
    await insertTransaction({
      accountId: bankAccountId,
      categoryId: groceriesCatId,
      amount: -100,
    });
    await insertTransaction({
      accountId: bankAccountId,
      categoryId: groceriesCatId,
      amount: 20,
    });

    // Merchant B (excess refund only scenario verified via filter on Dining):
    // -50 expense + +80 refund -> -30 category net spend
    await insertTransaction({
      accountId: bankAccountId,
      categoryId: diningCatId,
      amount: -50,
    });
    await insertTransaction({
      accountId: bankAccountId,
      categoryId: diningCatId,
      amount: 80,
    });

    const excessOnly = await withUserContext(userId, () =>
      service.getOrdinarySummary(userId, { categoryIds: [diningCatId] }),
    );
    expect(excessOnly.ordinaryIncome).toBe(0);
    expect(excessOnly.ordinaryExpenses).toBe(-30);
    expect(excessOnly.netOrdinaryCashFlow).toBe(30);
    expect(excessOnly.ordinaryTransactionCount).toBe(2);

    const combined = await withUserContext(userId, () =>
      service.getOrdinarySummary(userId),
    );
    // Groceries (80) + Dining (-30) = 50 aggregate ordinaryExpenses
    expect(combined.ordinaryIncome).toBe(0);
    expect(combined.ordinaryExpenses).toBe(50);
    expect(combined.netOrdinaryCashFlow).toBe(-50);
    expect(combined.ordinaryTransactionCount).toBe(4);
  });

  it("PG-SPLIT-01, PG-SPLIT-02 & PG-INV-01: excludes brokerage/investment cash legs & embedded investment/transfer splits while preserving ordinary siblings", async () => {
    // 1. Standalone investment BUY cash leg in INVESTMENT_CASH account -> excluded
    const buyCashLeg = await insertTransaction({
      accountId: investmentCashAccountId,
      categoryId: null,
      amount: -25100,
      description: "BUY 100 units cash leg",
    });
    const invRepo = dataSource.getRepository(InvestmentTransaction);
    await invRepo.save(
      invRepo.create({
        userId,
        accountId: brokerageAccountId,
        transactionId: buyCashLeg.id,
        action: InvestmentAction.BUY,
        transactionDate: "2026-02-10",
        totalAmount: 25100,
        status: TransactionStatus.CLEARED,
      }),
    );

    // 2. Direct row inside INVESTMENT_BROKERAGE sleeve -> excluded even without link
    await insertTransaction({
      accountId: brokerageAccountId,
      categoryId: travelCatId,
      amount: -300,
      description: "Brokerage fee directly booked",
    });

    // 3. Mixed split parent: -60 groceries + -500 embedded BUY + -40 transfer split
    const mixedParent = await insertTransaction({
      accountId: bankAccountId,
      categoryId: null,
      isSplit: true,
      amount: -600,
      description: "Mixed split",
    });
    await insertSplit({
      transactionId: mixedParent.id,
      kind: SplitKind.CATEGORY,
      categoryId: groceriesCatId,
      amount: -60,
    });
    const invSplit = await insertSplit({
      transactionId: mixedParent.id,
      kind: SplitKind.INVESTMENT,
      amount: -500,
    });
    await invRepo.save(
      invRepo.create({
        userId,
        accountId: brokerageAccountId,
        transactionSplitId: invSplit.id,
        action: InvestmentAction.BUY,
        transactionDate: "2026-02-10",
        totalAmount: 500,
        status: TransactionStatus.CLEARED,
      }),
    );
    await insertSplit({
      transactionId: mixedParent.id,
      kind: SplitKind.TRANSFER,
      transferAccountId: bankUsdAccountId,
      amount: -40,
    });

    // 4. Split parent with TWO ordinary categories (should count as 1 transaction, not 2)
    const twoOrdSplitParent = await insertTransaction({
      accountId: bankAccountId,
      categoryId: null,
      isSplit: true,
      amount: -150,
      description: "Two ordinary categories split",
    });
    await insertSplit({
      transactionId: twoOrdSplitParent.id,
      kind: SplitKind.CATEGORY,
      categoryId: groceriesCatId,
      amount: -100,
    });
    await insertSplit({
      transactionId: twoOrdSplitParent.id,
      kind: SplitKind.CATEGORY,
      categoryId: diningCatId,
      amount: -50,
    });

    // 5. Split parent whose ONLY split is investment-linked -> 0 ordinary rows, 0 count
    const pureInvSplitParent = await insertTransaction({
      accountId: bankAccountId,
      categoryId: null,
      isSplit: true,
      amount: -900,
      description: "Pure investment split",
    });
    await insertSplit({
      transactionId: pureInvSplitParent.id,
      kind: SplitKind.INVESTMENT,
      amount: -900,
    });

    const summary = await withUserContext(userId, () =>
      service.getOrdinarySummary(userId),
    );

    // Ordinary lines surviving: -60 (mixedParent) + (-100 - 50) (twoOrdSplitParent) = 210
    expect(summary.ordinaryIncome).toBe(0);
    expect(summary.ordinaryExpenses).toBe(210);
    expect(summary.netOrdinaryCashFlow).toBe(-210);
    expect(summary.ordinaryTransactionCount).toBe(2);
  });

  it("PG-XFER-01 & PG-CRED-01: excludes categorized transfers/repayments and leaves uncategorized positive credits unclassified", async () => {
    // Reciprocal transfer legs (even with categories attached) -> excluded
    await insertTransaction({
      accountId: bankAccountId,
      categoryId: diningCatId,
      isTransfer: true,
      amount: -40,
      description: "Categorized transfer out",
    });
    await insertTransaction({
      accountId: bankAccountId,
      categoryId: null,
      isTransfer: true,
      amount: 40,
      description: "Transfer in",
    });

    // Uncategorized positive credit -> unclassifiedCredits (+100), not ordinaryIncome
    await insertTransaction({
      accountId: bankAccountId,
      categoryId: null,
      amount: 100,
      description: "Mystery deposit",
    });
    // Uncategorized debit -> ordinaryExpenses (+35), NOT offset by mystery +100
    await insertTransaction({
      accountId: bankAccountId,
      categoryId: null,
      amount: -35,
      description: "Uncategorized cash withdrawal",
    });
    // Categorized salary -> ordinaryIncome (+1000)
    await insertTransaction({
      accountId: bankAccountId,
      categoryId: salaryCatId,
      amount: 1000,
      description: "Monthly salary",
    });

    const summary = await withUserContext(userId, () =>
      service.getOrdinarySummary(userId),
    );

    expect(summary.ordinaryIncome).toBe(1000);
    expect(summary.ordinaryExpenses).toBe(35);
    expect(summary.netOrdinaryCashFlow).toBe(965);
    expect(summary.unclassifiedCredits).toBe(100);
    expect(summary.ordinaryTransactionCount).toBe(3);

    // Filtering by categoryIds=['transfer'] yields empty ordinary result
    const transferFilter = await withUserContext(userId, () =>
      service.getOrdinarySummary(userId, { categoryIds: ["transfer"] }),
    );
    expect(transferFilter.ordinaryTransactionCount).toBe(0);
    expect(transferFilter.ordinaryExpenses).toBe(0);
  });

  it("PG-UI-01: exposes grossMovement, authoritative totalSpending and payee-detail lastTransactionDate under privacy folding", async () => {
    const payeeAbove = await createTestPayee(dataSource, userId, {
      name: "Merchant Above",
    });
    const payeeBelow = await createTestPayee(dataSource, userId, {
      name: "Merchant Below",
    });

    await insertTransaction({
      accountId: bankAccountId,
      categoryId: groceriesCatId,
      payeeId: payeeAbove.id,
      amount: -100,
      transactionDate: "2026-02-01",
    });
    await insertTransaction({
      accountId: bankAccountId,
      categoryId: groceriesCatId,
      payeeId: payeeAbove.id,
      amount: -60,
      transactionDate: "2026-02-05",
    });
    await insertTransaction({
      accountId: bankAccountId,
      categoryId: groceriesCatId,
      payeeId: payeeAbove.id,
      amount: 15,
      transactionDate: "2026-02-09",
    });
    await insertTransaction({
      accountId: bankAccountId,
      categoryId: groceriesCatId,
      payeeId: payeeBelow.id,
      amount: -100,
      transactionDate: "2026-02-02",
    });
    await insertTransaction({
      accountId: bankAccountId,
      categoryId: groceriesCatId,
      payeeId: payeeBelow.id,
      amount: 25,
      transactionDate: "2026-02-20",
    });
    // VOID rows must not move the gross numerator or the count.
    await insertTransaction({
      accountId: bankAccountId,
      categoryId: groceriesCatId,
      payeeId: payeeAbove.id,
      amount: -5000,
      status: TransactionStatus.VOID,
      transactionDate: "2026-02-28",
    });

    const breakdown = await withUserContext(userId, () =>
      service.getOrdinaryCategoryBreakdown(userId, {}),
    );
    const groceries = breakdown.categories.find(
      (c) => c.categoryId === groceriesCatId,
    );
    // Net: -(100+60-15+100-25) = -220; gross: 100+60+15+100+25 = 300.
    expect(groceries?.netSpend).toBe(220);
    expect(groceries?.grossMovement).toBe(300);
    expect(groceries?.transactionCount).toBe(5);
    expect(groceries?.byCurrency.INR.grossMovement).toBe(300);
    expect(breakdown.totalSpending).toBe(220);

    // Explicit payee detail: own payee, gross outflows and credits separate.
    const detail = await withUserContext(userId, () =>
      service.getOrdinaryPayeeBreakdown(userId, {
        payeeIds: [payeeAbove.id],
        applyPrivacyThreshold: false,
      }),
    );
    expect(detail.payees).toHaveLength(1);
    expect(detail.payees[0].outflows).toBe(160);
    expect(detail.payees[0].credits).toBe(15);
    expect(detail.payees[0].transactionCount).toBe(3);
    expect(detail.payees[0].lastTransactionDate).toBe("2026-02-09");
    expect(detail.lastTransactionDate).toBe("2026-02-09");

    // Aggregate report keeps the threshold: the 2-row payee folds away, and
    // the folded row never carries a date that would narrow it back down.
    const folded = await withUserContext(userId, () =>
      service.getOrdinaryPayeeBreakdown(userId, { applyPrivacyThreshold: true }),
    );
    expect(detail.payees.map((p) => p.payeeName)).toEqual(["Merchant Above"]);
    expect(folded.payees.map((p) => p.payeeName)).toEqual([
      "Merchant Above",
      "Other (aggregated)",
    ]);
    const other = folded.payees.find(
      (p) => p.payeeName === "Other (aggregated)",
    );
    expect(other?.outflows).toBe(100);
    expect(other?.credits).toBe(25);
    expect(other?.lastTransactionDate).toBeNull();
  });

  it("PG-TREND-FX: computes signed monthly category totals before display filtering and withholds only incomplete months", async () => {
    await insertTransaction({
      accountId: bankAccountId,
      categoryId: groceriesCatId,
      amount: -100,
      transactionDate: "2026-01-10",
    });
    await insertTransaction({
      accountId: bankAccountId,
      categoryId: diningCatId,
      amount: -50,
      transactionDate: "2026-01-11",
    });
    await insertTransaction({
      accountId: bankAccountId,
      categoryId: diningCatId,
      amount: 80,
      transactionDate: "2026-01-12",
    });
    await insertTransaction({
      accountId: bankAccountId,
      categoryId: salaryCatId,
      amount: 1000,
      transactionDate: "2026-01-13",
    });
    await insertTransaction({
      accountId: bankAccountId,
      categoryId: null,
      amount: 20,
      transactionDate: "2026-01-14",
    });
    await insertTransaction({
      accountId: bankUsdAccountId,
      categoryId: travelCatId,
      currencyCode: "USD",
      amount: -10,
      transactionDate: "2026-01-15",
    });
    await insertTransaction({
      accountId: bankAccountId,
      categoryId: groceriesCatId,
      amount: -20,
      transactionDate: "2026-02-10",
    });

    const incomplete = await withUserContext(userId, () =>
      service.getOrdinaryMonthlyCategoryBreakdown(userId, {
        startDate: "2026-01-01",
        endDate: "2026-02-28",
      }),
    );
    expect(incomplete.fxComplete).toBe(false);
    expect(incomplete.missingCurrencies).toEqual(["USD"]);
    expect(incomplete.missingRatePairs).toEqual(["USD->INR"]);
    expect(incomplete.data.map((month) => month.month)).toEqual([
      "2026-01",
      "2026-02",
    ]);
    expect(incomplete.data[0].totalSpending).toBeNull();
    const januaryTravel = incomplete.data[0].categories.find(
      (category) => category.categoryId === travelCatId,
    );
    expect(januaryTravel?.total).toBeNull();
    expect(incomplete.data[1].totalSpending).toBe(20);
    expect(
      incomplete.data.every((month) =>
        month.categories.every(
          (category) => category.categoryId !== salaryCatId,
        ),
      ),
    ).toBe(true);

    const rateRepo = dataSource.getRepository(ExchangeRate);
    await rateRepo.save(
      rateRepo.create({
        fromCurrency: "USD",
        toCurrency: "INR",
        rate: 85,
        rateDate: new Date("2026-02-10"),
        source: "test",
      }),
    );
    const complete = await withUserContext(userId, () =>
      service.getOrdinaryMonthlyCategoryBreakdown(userId, {
        startDate: "2026-01-01",
        endDate: "2026-02-28",
      }),
    );
    expect(complete.fxComplete).toBe(true);
    expect(complete.data[0].totalSpending).toBe(920);
    expect(
      complete.data[0].categories.find(
        (category) => category.categoryId === diningCatId,
      )?.total,
    ).toBe(-30);
  });

  it("PG-FX-01: keeps native byCurrency and nulls converted scalars when FX rate is missing, then converts when rate is present", async () => {
    await insertTransaction({
      accountId: bankAccountId,
      categoryId: groceriesCatId,
      currencyCode: "INR",
      amount: -100,
    });
    await insertTransaction({
      accountId: bankUsdAccountId,
      categoryId: travelCatId,
      currencyCode: "USD",
      amount: -10,
    });
    await insertTransaction({
      accountId: bankUsdAccountId,
      categoryId: null,
      currencyCode: "USD",
      amount: 2,
    });

    // Missing USD->INR rate => fail closed
    const incomplete = await withUserContext(userId, () =>
      service.getOrdinarySummary(userId),
    );
    expect(incomplete.fxComplete).toBe(false);
    expect(incomplete.ordinaryIncome).toBeNull();
    expect(incomplete.ordinaryExpenses).toBeNull();
    expect(incomplete.netOrdinaryCashFlow).toBeNull();
    expect(incomplete.unclassifiedCredits).toBeNull();
    expect(incomplete.convertedTotals).toBeNull();
    expect(incomplete.missingCurrencies).toEqual(["USD"]);
    expect(incomplete.missingRatePairs).toEqual(["USD->INR"]);
    expect(incomplete.ordinaryTransactionCount).toBe(3);
    expect(incomplete.grossMovement).toBeNull();
    expect(incomplete.byCurrency.INR).toEqual({
      currency: "INR",
      ordinaryIncome: 0,
      ordinaryExpenses: 100,
      netOrdinaryCashFlow: -100,
      unclassifiedCredits: 0,
      grossMovement: 100,
      ordinaryTransactionCount: 1,
    });
    expect(incomplete.byCurrency.USD).toEqual({
      currency: "USD",
      ordinaryIncome: 0,
      ordinaryExpenses: 10,
      netOrdinaryCashFlow: -10,
      unclassifiedCredits: 2,
      // 10 debit + 2 credit, both ordinary rows.
      grossMovement: 12,
      ordinaryTransactionCount: 2,
    });

    // Now seed USD->INR = 85 -> complete conversion (100 + 10*85 = 950 expense, 2*85 = 170 unclassified)
    const rateRepo = dataSource.getRepository(ExchangeRate);
    await rateRepo.save(
      rateRepo.create({
        fromCurrency: "USD",
        toCurrency: "INR",
        rate: 85,
        rateDate: new Date("2026-02-10"),
        source: "test",
      }),
    );

    const complete = await withUserContext(userId, () =>
      service.getOrdinarySummary(userId),
    );
    expect(complete.fxComplete).toBe(true);
    expect(complete.missingCurrencies).toEqual([]);
    expect(complete.missingRatePairs).toEqual([]);
    expect(complete.ordinaryExpenses).toBe(950);
    expect(complete.unclassifiedCredits).toBe(170);
    expect(complete.netOrdinaryCashFlow).toBe(-950);
    // Gross: 100 INR + 12 USD x 85 = 1,120 -- the average's numerator.
    expect(complete.grossMovement).toBe(1120);
    expect(complete.convertedTotals).toEqual({
      currency: "INR",
      ordinaryIncome: 0,
      ordinaryExpenses: 950,
      netOrdinaryCashFlow: -950,
      unclassifiedCredits: 170,
      grossMovement: 1120,
    });
  });

  it("PG-RLS-01: enforces per-user tenant isolation and fail-closed ambient context under real non-superuser RLS", async () => {
    const userB = await createTestUserDirect(dataSource);
    const payeeA = await createTestPayee(dataSource, userId, { name: "Merchant A" });
    expect(payeeA.id).toBeDefined();

    const bankB = await createTestAccount(dataSource, userB.id, {
      name: "User B Bank",
      accountType: AccountType.CHEQUING,
      currencyCode: "INR",
    });
    const groceriesB = await createTestCategory(dataSource, userB.id, {
      name: "User B Groceries",
      type: "expense",
      isIncome: false,
    });

    await insertTransaction({
      accountId: bankAccountId,
      categoryId: groceriesCatId,
      amount: -120,
      description: "User A grocery",
    });
    await dataSource.getRepository(Transaction).save(
      dataSource.getRepository(Transaction).create({
        userId: userB.id,
        accountId: bankB.id,
        categoryId: groceriesB.id,
        transactionDate: "2026-02-10",
        currencyCode: "INR",
        exchangeRate: 1,
        amount: -9999,
        description: "User B secret grocery",
        status: TransactionStatus.CLEARED,
        isTransfer: false,
        isSplit: false,
      }),
    );

    await applyRlsPolicies(dataSource, { includeEnable: true });

    const appRoleDataSource = new DataSource({
      ...INTEGRATION_TYPEORM_OPTIONS,
      username: TEST_APP_ROLE,
      password: TEST_APP_ROLE_PASSWORD,
      synchronize: false,
      dropSchema: false,
      extra: { max: 1 },
    } as never);
    await appRoleDataSource.initialize();

    const prevRlsMode = process.env.RLS_MODE;
    process.env.RLS_MODE = "enforce";
    try {
      const rlsService = new OrdinaryCashSummaryService(
        appRoleDataSource,
        new ExchangeRateService(appRoleDataSource, {} as never),
      );

      // Fail-closed outside any ambient user context
      await expect(rlsService.getOrdinarySummary(userId)).rejects.toThrow();

      // User A sees only INR 120
      const summaryA = await withUserContext(userId, () =>
        rlsService.getOrdinarySummary(userId),
      );
      expect(summaryA.ordinaryExpenses).toBe(120);
      expect(summaryA.ordinaryTransactionCount).toBe(1);

      // User B sees only INR 9999
      const summaryB = await withUserContext(userB.id, () =>
        rlsService.getOrdinarySummary(userB.id),
      );
      expect(summaryB.ordinaryExpenses).toBe(9999);
      expect(summaryB.ordinaryTransactionCount).toBe(1);
    } finally {
      if (prevRlsMode === undefined) delete process.env.RLS_MODE;
      else process.env.RLS_MODE = prevRlsMode;
      await appRoleDataSource.destroy();
    }
  });
});

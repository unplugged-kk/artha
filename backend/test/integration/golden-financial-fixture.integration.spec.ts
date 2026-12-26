import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AccountsModule } from "@/accounts/accounts.module";
import { AccountsService } from "@/accounts/accounts.service";
import { Account, AccountType } from "@/accounts/entities/account.entity";
import { CreateAccountDto } from "@/accounts/dto/create-account.dto";
import { TransactionsModule } from "@/transactions/transactions.module";
import { TransactionsService } from "@/transactions/transactions.service";
import { CreateTransactionDto } from "@/transactions/dto/create-transaction.dto";
import { UpdateTransactionDto } from "@/transactions/dto/update-transaction.dto";
import { CreateTransferDto } from "@/transactions/dto/create-transfer.dto";
import { CreateTransactionSplitDto } from "@/transactions/dto/create-transaction-split.dto";
import { TransactionStatus } from "@/transactions/entities/transaction-status.enum";
import { BudgetsModule } from "@/budgets/budgets.module";
import { BudgetsService } from "@/budgets/budgets.service";
import { CreateBudgetDto } from "@/budgets/dto/create-budget.dto";
import { CreateBudgetCategoryDto } from "@/budgets/dto/create-budget-category.dto";
import { GoalsModule } from "@/goals/goals.module";
import { GoalsService } from "@/goals/goals.service";
import { CreateGoalDto } from "@/goals/dto/create-goal.dto";
import { GoalTargetMode } from "@/goals/constants/goal.enums";
import { SecuritiesModule } from "@/securities/securities.module";
import { SecuritiesService } from "@/securities/securities.service";
import { CreateSecurityDto } from "@/securities/dto/create-security.dto";
import { CreateInvestmentTransactionDto } from "@/securities/dto/create-investment-transaction.dto";
import { InvestmentAction } from "@/securities/entities/investment-transaction.entity";
import { HoldingsService } from "@/securities/holdings.service";
import { InvestmentTransactionsService } from "@/securities/investment-transactions.service";
import { NetWorthModule } from "@/net-worth/net-worth.module";
import { NetWorthService } from "@/net-worth/net-worth.service";
import { BuiltInReportsModule } from "@/built-in-reports/built-in-reports.module";
import { BuiltInReportsService } from "@/built-in-reports/built-in-reports.service";
import { todayYMD } from "@/common/date-utils";
import { withUserContext } from "@/common/db/with-context";
import { withScopedDb } from "@/common/db/scoped-db";
import { getRlsMode } from "@/common/db/rls-config";
import {
  createIntegrationModule,
  cleanTables,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { createTestCategory } from "../helpers/test-factories";

/**
 * Golden financial fixture.
 *
 * One synthetic owner, one calendar month, INR. Balances, report semantics,
 * budget, goal, cost basis and net worth are checked against hand-computed
 * literals, and the ledger is separately recomputed from SQL so the totals are
 * not merely compared with themselves.
 *
 * F-14/F-16 (VOID and investment cash counted as register spending) are now
 * asserted as FIXED: the register summary keeps VOID rows counted at zero
 * movement and keeps investment cash as register movement, while the ordinary
 * summary excludes VOID, transfers and investment legs. Both are asserted, so a
 * regression fails the run instead of being recorded.
 *
 * Time pinning: the budget window comes from `getCurrentPeriodDates`, which uses
 * `new Date()`, and `todayYMD()` prefers a request timezone and falls back to
 * local components. There is no HTTP request here, so `TZ`/`PGTZ` at UTC plus a
 * stored preference of UTC keeps the month stable, and a final test guards
 * against a UTC month rollover mid-run.
 *
 * RLS: this run is explicitly a non-enforcement run. The connection is a
 * superuser, which bypasses row level security whatever `RLS_MODE` says, and the
 * suite asserts both facts rather than implying coverage it does not have.
 */

// `cleanTables` runs TRUNCATE ... CASCADE, and `users` cascades to every table
// this fixture writes. Truncating users alone is therefore sufficient, and the
// emptiness check in beforeAll proves it rather than assuming it. `currencies`
// is deliberately absent: it is reference data the fixture seeds itself.
const TABLE_ORDER = ["users"];

// Coupled to what this fixture writes: if the fixture starts touching another
// table, add it here, or the post-truncate emptiness check will pass while
// leaving rows behind. Kept deliberately explicit for that reason.
const FIXTURE_TABLES = [
  "accounts",
  "transactions",
  "transaction_splits",
  "categories",
  "budgets",
  "budget_categories",
  "goals",
  "securities",
  "security_prices",
  "holdings",
  "investment_transactions",
  "user_preferences",
];

const N = {
  openingA: 100_000,
  openingB: 25_000,
  salary: 60_000,
  groceriesA: 12_500,
  transportA: 3_500,
  refund: 2_000,
  uncategorised: 1_000,
  editedFrom: 100,
  editedTo: 150,
  voided: 5_000,
  splitTransport: 1_000,
  splitGroceries: 2_000,
  cardPurchase: 8_000,
  cardPayment: 8_000,
  transferAB: 15_000,
  budgetGroceries: 25_000,
  goalTarget: 200_000,
  units: 100,
  unitPrice: 250,
  commission: 100,
};
const splitTotal = N.splitTransport + N.splitGroceries;
const investmentCost = N.units * N.unitPrice + N.commission;

const EXPECTED = {
  balanceA: 118_850,
  balanceB: 40_000,
  cardIntermediate: -8_000,
  cardFinal: 0,
  investmentCash: -25_100,
  cashTotal: 133_750,
  income: 60_000,
  expenses: 26_150,
  budgetBudgeted: 25_000,
  budgetSpent: 20_500,
  holdingQuantity: 100,
  holdingAverageCost: 251,
  holdingCostBasis: 25_100,
  holdingMarketValue: 25_000,
  netWorth: 158_750,
  netWorthAssets: 158_750,
  netWorthLiabilities: 0,
  transferLegs: 4,
  transferPairs: 2,
  grossIncome: 85_000,
  grossExpensesNonVoid: 51_150,
};

const money = (value: number | string | undefined | null) =>
  Number(value ?? NaN).toFixed(4);
const expectMoney = (actual: unknown, expected: number, label: string) =>
  expect({ label, value: money(actual as number) }).toEqual({
    label,
    value: expected.toFixed(4),
  });

describe("golden financial fixture (integration)", () => {
  let module: TestingModule;
  let accounts: AccountsService;
  let transactions: TransactionsService;
  let budgets: BudgetsService;
  let goals: GoalsService;
  let securities: SecuritiesService;
  let holdings: HoldingsService;
  let investmentTransactions: InvestmentTransactionsService;
  let netWorth: NetWorthService;
  let reports: BuiltInReportsService;
  let dataSource: DataSource;
  let userId: string;

  let bankA: string;
  let bankB: string;
  let card: string;
  let investmentCash: string;
  let brokerage: string;
  let budgetId: string;
  let voidedId: string;
  let editedId: string;
  let splitParentId: string;

  let referenceDate: string;
  let periodStart: string;
  let periodEnd: string;
  let monthKey: string;

  let cardIntermediate: number;
  let balances: { a: number; b: number; c: number; invCash: number };
  let reportIncome: number;
  let reportExpenses: number;
  let preBuyReport: { income: number; expenses: number };
  let postBuyReport: { income: number; expenses: number };
  let budgetSummary: Awaited<ReturnType<BudgetsService["getSummary"]>>;
  let goalSummary: Awaited<ReturnType<GoalsService["getSummary"]>>;
  let holdingSummary: Awaited<ReturnType<HoldingsService["getHoldingsSummary"]>>;
  let investmentBreakdown: Awaited<
    ReturnType<NetWorthService["getInvestmentBreakdown"]>
  >;
  let netWorthPoint: {
    month: string;
    assets: number;
    liabilities: number;
    netWorth: number;
    fxComplete: boolean;
  };
  let sqlCashTotal: number;
  let sqlInvestmentCash: number;
  let preBuySummary: {
    totalIncome: number;
    totalExpenses: number;
    transactionCount: number;
    nonVoidTransactionCount: number;
  };
  let postBuySummary: {
    totalIncome: number;
    totalExpenses: number;
    transactionCount: number;
    nonVoidTransactionCount: number;
  };
  let preBuyOrdinary: {
    ordinaryIncome: number | null;
    ordinaryExpenses: number | null;
    ordinaryTransactionCount: number;
    fxComplete: boolean;
  };
  let postBuyOrdinary: {
    ordinaryIncome: number | null;
    ordinaryExpenses: number | null;
    ordinaryTransactionCount: number;
    fxComplete: boolean;
  };
  let rlsPosture: { role: string; superuser: boolean; rlsMode: string | null };

  /** Services refuse DB access outside a user or system context. */
  const ownerIt = (name: string, fn: () => Promise<void>) =>
    it(name, () => withUserContext(userId, fn));
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const scoped = (fn: (m: any) => Promise<any>) =>
    withUserContext(userId, () => withScopedDb(dataSource, fn));
  const rows = async (q: string, p?: unknown[]): Promise<Array<any>> =>
    scoped((m) => m.query(q, p));
  /* eslint-enable @typescript-eslint/no-explicit-any */

  async function summaryTotals() {
    // The wrapper the HTTP controller uses, not the analytics service directly.
    const summary = await transactions.getSummary(
      userId,
      undefined,
      periodStart,
      periodEnd,
    );
    return {
      totalIncome: Number(summary.totalIncome),
      totalExpenses: Number(summary.totalExpenses),
      transactionCount: Number(summary.transactionCount),
      nonVoidTransactionCount: Number(summary.nonVoidTransactionCount),
    };
  }

  async function ordinaryTotals() {
    const summary = await transactions.getOrdinarySummary(userId, {
      startDate: periodStart,
      endDate: periodEnd,
    });
    return {
      ordinaryIncome: summary.ordinaryIncome,
      ordinaryExpenses: summary.ordinaryExpenses,
      ordinaryTransactionCount: summary.ordinaryTransactionCount,
      fxComplete: summary.fxComplete,
    };
  }

  async function reportTotals() {
    const result = await reports.getIncomeVsExpenses(userId, periodStart, periodEnd);
    const monthRow =
      result.data.find((row) => String(row.month).startsWith(monthKey)) ??
      result.data[0];
    return { income: Number(monthRow.income), expenses: Number(monthRow.expenses) };
  }

  beforeAll(async () => {
    expect(process.env.TZ).toBe("UTC");

    module = await createIntegrationModule([
      AccountsModule,
      TransactionsModule,
      BudgetsModule,
      GoalsModule,
      SecuritiesModule,
      NetWorthModule,
      BuiltInReportsModule,
    ]);
    accounts = module.get(AccountsService);
    transactions = module.get(TransactionsService);
    budgets = module.get(BudgetsService);
    goals = module.get(GoalsService);
    securities = module.get(SecuritiesService);
    holdings = module.get(HoldingsService);
    investmentTransactions = module.get(InvestmentTransactionsService);
    netWorth = module.get(NetWorthService);
    reports = module.get(BuiltInReportsService);
    dataSource = module.get(DataSource);

    const [{ TimeZone: dbZone }] = await dataSource.query("SHOW TimeZone");
    expect(dbZone).toBe("UTC");

    const [role] = await dataSource.query(
      "SELECT current_user AS name, rolsuper FROM pg_roles WHERE rolname = current_user",
    );
    // Resolve the effective mode with the application's own parser instead of
    // reading the raw variable: an unset RLS_MODE means "off", not "unknown".
    const effectiveRlsMode = getRlsMode();
    rlsPosture = {
      role: role.name,
      superuser: role.rolsuper,
      rlsMode: effectiveRlsMode,
    };
    // This fixture has one stated purpose: financial arithmetic on a privileged
    // connection. It proves nothing about row level security, so it fails rather
    // than passing quietly when the harness is configured for shadow or enforce,
    // which would need the dedicated RLS suite instead.
    expect({
      purpose: "financial-arithmetic, rls not exercised",
      effectiveRlsMode,
      superuser: role.rolsuper,
    }).toEqual({
      purpose: "financial-arithmetic, rls not exercised",
      effectiveRlsMode: "off",
      superuser: true,
    });
    // eslint-disable-next-line no-console
    console.log(`RLS_POSTURE ${JSON.stringify(rlsPosture)}`);

    await cleanTables(dataSource, TABLE_ORDER);
    // Proves the single-table truncate plus CASCADE really cleared everything
    // the fixture writes, instead of trusting the dependency graph.
    for (const table of FIXTURE_TABLES) {
      const [{ count }] = await dataSource.query(
        `SELECT COUNT(*)::int AS count FROM ${table}`,
      );
      expect({ table, count }).toEqual({ table, count: 0 });
    }

    const owner = await createTestUserDirect(dataSource, {
      email: `golden-${Date.now()}@synthetic.invalid`,
    });
    userId = owner.id;

    await withUserContext(userId, async () => {
      // The harness builds the schema without currency rows, and the trade path
      // resolves the currency for its cash leg.
      await withScopedDb(dataSource, (m) =>
        m.query(
          `INSERT INTO currencies (code, name, symbol, decimal_places)
           VALUES ('INR', 'Indian Rupee', '₹', 2)
           ON CONFLICT (code) DO NOTHING`,
        ),
      );

      // The reporting currency is resolved from this row, not from an argument.
      // timezone is NOT NULL, so it is pinned to UTC rather than cleared.
      await withScopedDb(dataSource, (m) =>
        m.query(
          `INSERT INTO user_preferences (user_id, default_currency, timezone)
           VALUES ($1, 'INR', 'UTC')
           ON CONFLICT (user_id) DO UPDATE
             SET default_currency = 'INR', timezone = 'UTC'`,
          [userId],
        ),
      );
      const [pref] = await withScopedDb(dataSource, (m) =>
        m.query(
          `SELECT default_currency, timezone FROM user_preferences WHERE user_id = $1`,
          [userId],
        ),
      );
      expect(pref.default_currency).toBe("INR");
      expect(pref.timezone).toBe("UTC");

      referenceDate = todayYMD();
      monthKey = referenceDate.slice(0, 7);
      periodStart = `${monthKey}-01`;
      const lastDay = new Date(
        Date.UTC(Number(monthKey.slice(0, 4)), Number(monthKey.slice(5, 7)), 0),
      );
      periodEnd = `${monthKey}-${String(lastDay.getUTCDate()).padStart(2, "0")}`;

      // Typed literals rather than Object.assign, so an unknown property is a
      // compile error instead of a silently ignored field.
      const accountADto: CreateAccountDto = {
        name: "Golden Bank A",
        accountType: AccountType.CHEQUING,
        currencyCode: "INR",
        openingBalance: N.openingA,
      };
      const accountBDto: CreateAccountDto = {
        name: "Golden Bank B",
        accountType: AccountType.CHEQUING,
        currencyCode: "INR",
        openingBalance: N.openingB,
      };
      const cardDto: CreateAccountDto = {
        name: "Golden Card",
        accountType: AccountType.CREDIT_CARD,
        currencyCode: "INR",
        openingBalance: 0,
        creditLimit: 50_000,
      };
      const investmentDto: CreateAccountDto = {
        name: "Golden Investments",
        accountType: AccountType.INVESTMENT,
        currencyCode: "INR",
        openingBalance: 0,
        createInvestmentPair: true,
      };

      const check = await accounts.create(userId, accountADto);
      const bank = await accounts.create(userId, accountBDto);
      const credit = await accounts.create(userId, cardDto);
      const investment = (await accounts.create(userId, investmentDto)) as unknown as {
        cashAccount: { id: string };
        brokerageAccount: { id: string };
      };

      // create() returns a pair for INVESTMENT accounts, an Account otherwise.
      bankA = (check as Account).id;
      bankB = (bank as Account).id;
      card = (credit as Account).id;
      investmentCash = investment.cashAccount.id;
      brokerage = investment.brokerageAccount.id;

      const salary = await createTestCategory(dataSource, userId, {
        name: "Golden Salary",
        isIncome: true,
      });
      const groceries = await createTestCategory(dataSource, userId, {
        name: "Golden Groceries",
        isIncome: false,
      });
      const transport = await createTestCategory(dataSource, userId, {
        name: "Golden Transport",
        isIncome: false,
      });

      const post = (accountId: string, amount: number, categoryId?: string) => {
        const dto: CreateTransactionDto = {
          accountId,
          transactionDate: referenceDate,
          amount,
          currencyCode: "INR",
          categoryId,
          description: "golden fixture",
        };
        return transactions.create(userId, dto);
      };

      await post(bankA, N.salary, salary.id);
      await post(bankA, -N.groceriesA, groceries.id);
      await post(bankA, -N.transportA, transport.id);
      await post(bankA, N.refund, groceries.id);
      await post(bankA, -N.uncategorised);

      const edited = await post(bankA, -N.editedFrom, transport.id);
      editedId = edited.id;
      const editDto: UpdateTransactionDto = { amount: -N.editedTo };
      await transactions.update(userId, editedId, editDto);

      const voided = await post(bankA, -N.voided, transport.id);
      voidedId = voided.id;
      await transactions.updateStatus(userId, voidedId, TransactionStatus.VOID);

      const splitParent = await post(bankA, -splitTotal);
      splitParentId = splitParent.id;
      const splitTransportDto: CreateTransactionSplitDto = {
        amount: -N.splitTransport,
        categoryId: transport.id,
        memo: "golden split transport",
      };
      const splitGroceriesDto: CreateTransactionSplitDto = {
        amount: -N.splitGroceries,
        categoryId: groceries.id,
        memo: "golden split groceries",
      };
      await transactions.updateSplits(userId, splitParentId, [
        splitTransportDto,
        splitGroceriesDto,
      ]);

      await post(card, -N.cardPurchase, groceries.id);

      // The intermediate liability is only observable before the payment nets it.
      cardIntermediate = Number((await accounts.getBalance(userId, card)).balance);

      const cardPaymentDto: CreateTransferDto = {
        fromAccountId: bankA,
        toAccountId: card,
        transactionDate: referenceDate,
        amount: N.cardPayment,
        description: "golden card payment",
      };
      const savingsDto: CreateTransferDto = {
        fromAccountId: bankA,
        toAccountId: bankB,
        transactionDate: referenceDate,
        amount: N.transferAB,
        description: "golden savings transfer",
      };
      await transactions.createTransfer(userId, cardPaymentDto);
      await transactions.createTransfer(userId, savingsDto);

      const budgetDto: CreateBudgetDto = {
        name: "Golden Spec",
        periodStart,
        periodEnd,
        currencyCode: "INR",
        incomeLinked: false,
      };
      const budget = await budgets.create(userId, budgetDto);
      budgetId = budget.id;
      expect(budget.incomeLinked).toBe(false);
      const budgetCategoryDto: CreateBudgetCategoryDto = {
        categoryId: groceries.id,
        amount: N.budgetGroceries,
      };
      await budgets.addCategory(userId, budgetId, budgetCategoryDto);

      const goalDto: CreateGoalDto = {
        name: "Golden Emergency Fund",
        targetMode: GoalTargetMode.FIXED_AMOUNT,
        targetAmount: N.goalTarget,
        targetDate: `${Number(monthKey.slice(0, 4)) + 1}-03-31`,
        currency: "INR",
      };
      await goals.create(userId, goalDto);

      const securityDto: CreateSecurityDto = {
        symbol: "GLDSPEC",
        name: "Golden Synthetic Fund",
        currencyCode: "INR",
        securityType: "ETF",
      };
      const security = await securities.create(userId, securityDto);

      // security_prices is RLS-policed, so the seed runs under the owner context.
      await withScopedDb(dataSource, (m) =>
        m.query(
          `INSERT INTO security_prices (security_id, price_date, close_price)
           VALUES ($1, $2, $3)`,
          [security.id, referenceDate, N.unitPrice],
        ),
      );
      const priceRows = await withScopedDb(dataSource, (m) =>
        m.query(
          `SELECT close_price FROM security_prices WHERE security_id = $1 AND price_date = $2`,
          [security.id, referenceDate],
        ),
      );
      expect(priceRows).toHaveLength(1);
      expectMoney(priceRows[0].close_price, N.unitPrice, "seeded price");

      // Capture before the BUY exists: the F-16 delta is meaningless otherwise,
      // and the report needs the same control.
      preBuySummary = await summaryTotals();
      preBuyOrdinary = await ordinaryTotals();
      preBuyReport = await reportTotals();

      const buyDto: CreateInvestmentTransactionDto = {
        accountId: brokerage,
        action: InvestmentAction.BUY,
        transactionDate: referenceDate,
        securityId: security.id,
        quantity: N.units,
        price: N.unitPrice,
        commission: N.commission,
      };
      await investmentTransactions.create(userId, buyDto);

      postBuySummary = await summaryTotals();
      postBuyOrdinary = await ordinaryTotals();
      postBuyReport = await reportTotals();

      holdingSummary = await holdings.getHoldingsSummary(userId, brokerage);

      const [sqlCash] = await withScopedDb(dataSource, (m) =>
        m.query(
          `SELECT
             COALESCE(SUM(a.opening_balance + COALESCE(p.postings, 0)), 0) AS total,
             COALESCE(SUM(CASE WHEN a.id = $2
               THEN a.opening_balance + COALESCE(p.postings, 0) ELSE 0 END), 0) AS inv_cash
           FROM accounts a
           LEFT JOIN (
             SELECT account_id, SUM(amount) AS postings
               FROM transactions WHERE status <> 'VOID' GROUP BY account_id
           ) p ON p.account_id = a.id
           WHERE a.user_id = $1`,
          [userId, investmentCash],
        ),
      );
      sqlCashTotal = Number(sqlCash.total);
      sqlInvestmentCash = Number(sqlCash.inv_cash);

      const [balA, balB, balC, balInv] = await Promise.all([
        accounts.getBalance(userId, bankA),
        accounts.getBalance(userId, bankB),
        accounts.getBalance(userId, card),
        accounts.getBalance(userId, investmentCash),
      ]);
      balances = {
        a: Number(balA.balance),
        b: Number(balB.balance),
        c: Number(balC.balance),
        invCash: Number(balInv.balance),
      };

      const monthly = await netWorth.getMonthlyNetWorth(
        userId,
        periodStart,
        periodEnd,
        undefined,
      );
      netWorthPoint =
        monthly.find((row) => String(row.month).startsWith(monthKey)) ??
        monthly[monthly.length - 1];

      // Price completeness has a different cause from fx completeness; both must
      // hold. The monthly result carries only fxComplete, so pricesComplete comes
      // from the investment breakdown.
      expect(netWorthPoint.fxComplete).toBe(true);
      investmentBreakdown = await netWorth.getInvestmentBreakdown(userId, {
        granularity: "monthly",
        startDate: periodStart,
        endDate: periodEnd,
      });
      expect(investmentBreakdown.fxComplete).toBe(true);
      expect(investmentBreakdown.pricesComplete).toBe(true);
      expect(investmentBreakdown.unpricedSecurityIds).toEqual([]);

      budgetSummary = await budgets.getSummary(userId, budgetId);
      goalSummary = await goals.getSummary(userId);

      const report = await reportTotals();
      reportIncome = report.income;
      reportExpenses = report.expenses;

      // eslint-disable-next-line no-console
      console.log(
        `FIXTURE_OBSERVED ${JSON.stringify({
          referenceDate,
          periodStart,
          periodEnd,
          balances,
          cardIntermediate,
          reportIncome,
          reportExpenses,
          budget: {
            budgeted: budgetSummary.totalBudgeted,
            spent: budgetSummary.totalSpent,
          },
          goal: {
            goals: goalSummary.totalGoals,
            target: goalSummary.totalTargetAmount,
            current: goalSummary.totalCurrentAmount,
          },
          holdings: holdingSummary.holdings,
          sqlCashTotal,
          sqlInvestmentCash,
          netWorth: netWorthPoint,
          breakdown: {
            pricesComplete: investmentBreakdown.pricesComplete,
            fxComplete: investmentBreakdown.fxComplete,
            unpriced: investmentBreakdown.unpricedSecurityIds,
          },
          preBuySummary,
          postBuySummary,
          preBuyOrdinary,
          postBuyOrdinary,
          preBuyReport,
          postBuyReport,
        })}`,
      );
    });
  }, 180_000);

  afterAll(async () => {
    if (module) await module.close();
  });

  ownerIt("holds the balance contract", async () => {
    expectMoney(balances.a, EXPECTED.balanceA, "bank A balance");
    expectMoney(balances.b, EXPECTED.balanceB, "bank B balance");
    expectMoney(balances.c, EXPECTED.cardFinal, "card balance");
    expectMoney(cardIntermediate, EXPECTED.cardIntermediate, "card intermediate");
    expectMoney(balances.invCash, EXPECTED.investmentCash, "investment cash");
  });

  ownerIt("reconciles every account balance against its own ledger", async () => {
    const ledger = await rows(
      `SELECT a.id, a.opening_balance,
              COALESCE((SELECT SUM(t.amount) FROM transactions t
                         WHERE t.account_id = a.id AND t.status <> 'VOID'), 0) AS postings
         FROM accounts a WHERE a.user_id = $1 AND a.id = ANY($2::uuid[])`,
      [userId, [bankA, bankB, card, investmentCash]],
    );
    expect(ledger).toHaveLength(4);

    const api: Record<string, number> = {
      [bankA]: balances.a,
      [bankB]: balances.b,
      [card]: balances.c,
      [investmentCash]: balances.invCash,
    };
    for (const row of ledger) {
      const derived = Number(row.opening_balance) + Number(row.postings);
      expectMoney(api[row.id], derived, `ledger identity ${String(row.id).slice(0, 8)}`);
    }
    // Owned by this user only: a stray account from another owner would break it.
    // Five, because the investment account is created as a cash plus brokerage pair.
    const [owned] = await rows(
      `SELECT COUNT(*)::int AS count FROM accounts WHERE user_id = $1`,
      [userId],
    );
    expect(owned.count).toBe(5);

    expectMoney(sqlCashTotal, EXPECTED.cashTotal, "sql cash total");
    expectMoney(sqlInvestmentCash, EXPECTED.investmentCash, "sql investment cash");
  });

  ownerIt("holds the row-state invariants", async () => {
    const [voided] = await rows(
      `SELECT status FROM transactions WHERE id = $1 AND user_id = $2`,
      [voidedId, userId],
    );
    expect(voided.status).toBe(TransactionStatus.VOID);

    // An edit must replace the amount on the same row, not leave the old value
    // behind as a second row for the same account and date.
    const sameShape = await rows(
      `SELECT amount FROM transactions
        WHERE user_id = $1 AND account_id = $2 AND transaction_date = $3
          AND abs(amount) IN ($4, $5)
          AND description = 'golden fixture'`,
      [userId, bankA, referenceDate, N.editedFrom, N.editedTo],
    );
    // Exactly one row survives, at the new amount: the original -100 is gone and
    // no compensating row was appended for the same account and date.
    expect(sameShape.map((row) => money(row.amount))).toEqual([money(-N.editedTo)]);

    const [parent] = await rows(
      `SELECT amount FROM transactions WHERE id = $1 AND user_id = $2`,
      [splitParentId, userId],
    );
    expectMoney(parent.amount, -splitTotal, "split parent amount");
    const [splitSum] = await rows(
      `SELECT COALESCE(SUM(amount), 0) AS total FROM transaction_splits WHERE transaction_id = $1`,
      [splitParentId],
    );
    // Split lines must reconcile to the parent, which keeps the balance honest.
    expectMoney(splitSum.total, Number(parent.amount), "split signed sum");
  });

  ownerIt("holds the transfer pairing invariant", async () => {
    const legs = await rows(
      `SELECT id, account_id, amount, linked_transaction_id
         FROM transactions
        WHERE user_id = $1 AND is_transfer = true AND status <> 'VOID'`,
      [userId],
    );
    expect(legs).toHaveLength(EXPECTED.transferLegs);

    const byId = new Map(legs.map((leg) => [leg.id, leg]));
    const unpaired = legs.filter(
      (leg) => !leg.linked_transaction_id || !byId.has(leg.linked_transaction_id),
    );
    expect(unpaired).toHaveLength(0);

    // Each leg points at its counterpart, so a pair key must be order-free.
    const pairKeys = legs.map((leg) =>
      [leg.id, leg.linked_transaction_id].sort().join(":"),
    );
    expect([...new Set(pairKeys)]).toHaveLength(EXPECTED.transferPairs);

    const amounts: string[] = [];
    const spansTwoAccounts: boolean[] = [];
    for (const leg of legs) {
      const counterpart = byId.get(leg.linked_transaction_id);
      if (!counterpart) continue;
      amounts.push(money(Number(leg.amount) + Number(counterpart.amount)));
      spansTwoAccounts.push(leg.account_id !== counterpart.account_id);
    }
    expect(amounts).toEqual(["0.0000", "0.0000", "0.0000", "0.0000"]);
    expect(spansTwoAccounts).toEqual([true, true, true, true]);

    const magnitudes = legs
      .map((leg) => Math.abs(Number(leg.amount)))
      .sort((left, right) => left - right);
    expect(magnitudes).toEqual([
      N.cardPayment,
      N.cardPayment,
      N.transferAB,
      N.transferAB,
    ]);
  });

  ownerIt("holds the income and expense report contract", async () => {
    expectMoney(reportIncome, EXPECTED.income, "report income");
    expectMoney(reportExpenses, EXPECTED.expenses, "report expenses");
  });

  ownerIt("keeps the report unchanged across the investment purchase", async () => {
    // Control for F-16: the report must not move when a security is bought. If
    // it did, the summary defect below could not be attributed to the summary.
    expectMoney(preBuyReport.income, EXPECTED.income, "pre-buy report income");
    expectMoney(preBuyReport.expenses, EXPECTED.expenses, "pre-buy report expenses");
    expectMoney(postBuyReport.income, preBuyReport.income, "post-buy report income");
    expectMoney(
      postBuyReport.expenses,
      preBuyReport.expenses,
      "post-buy report expenses",
    );
  });

  ownerIt("holds the budget contract", async () => {
    expectMoney(budgetSummary.totalBudgeted, EXPECTED.budgetBudgeted, "budgeted");
    expectMoney(budgetSummary.totalSpent, EXPECTED.budgetSpent, "spent");
  });

  ownerIt("holds the goal contract", async () => {
    expect(goalSummary.totalGoals).toBe(1);
    expectMoney(goalSummary.totalTargetAmount, N.goalTarget, "goal target");
    expectMoney(goalSummary.totalCurrentAmount, 0, "goal progress");
  });

  ownerIt("holds the holding and net worth contract", async () => {
    expectMoney(holdingSummary.totalQuantity, EXPECTED.holdingQuantity, "quantity");
    expectMoney(holdingSummary.totalCostBasis, EXPECTED.holdingCostBasis, "cost basis");
    const [holding] = holdingSummary.holdings;
    expectMoney(holding.averageCost, EXPECTED.holdingAverageCost, "average cost");

    expectMoney(netWorthPoint.assets, EXPECTED.netWorthAssets, "net worth assets");
    expectMoney(
      netWorthPoint.liabilities,
      EXPECTED.netWorthLiabilities,
      "net worth liabilities",
    );
    expectMoney(netWorthPoint.netWorth, EXPECTED.netWorth, "net worth");

    // Observed rather than arithmetic on literals: the assets above the
    // SQL-derived cash total are the holding at the seeded price.
    expectMoney(
      Number(netWorthPoint.assets) - sqlCashTotal,
      EXPECTED.holdingMarketValue,
      "holding valuation implied by net worth",
    );
    // The purchase leaves cash short by exactly the commission, measured against
    // the report-derived balances rather than against a constant.
    expectMoney(
      Number(netWorthPoint.netWorth) - (balances.a + balances.b),
      -N.commission,
      "net worth versus pre-investment cash includes only the commission",
    );
  });

  ownerIt("did not cross a UTC month boundary during the run", async () => {
    // Guards the whole fixture: a rollover would compare across two periods.
    expect(todayYMD().slice(0, 7)).toBe(monthKey);
    expect(referenceDate.slice(0, 7)).toBe(periodStart.slice(0, 7));
  });

  ownerIt("holds the register-versus-ordinary summary split (F-14/F-16 fixed)", async () => {
    // Register (`GET /transactions/summary`): VOID rows stay counted but move
    // nothing, and an investment cash leg is still real register movement.
    expectMoney(preBuySummary.totalExpenses, EXPECTED.grossExpensesNonVoid, "pre-buy register expenses");
    expectMoney(
      postBuySummary.totalExpenses,
      EXPECTED.grossExpensesNonVoid + investmentCost,
      "post-buy register expenses",
    );
    expectMoney(preBuySummary.totalIncome, EXPECTED.grossIncome, "pre-buy register income");
    expectMoney(postBuySummary.totalIncome, EXPECTED.grossIncome, "post-buy register income");
    expect(preBuySummary.transactionCount - preBuySummary.nonVoidTransactionCount).toBe(1);

    // Ordinary: VOID, transfers and investment cash legs excluded, refunds
    // netted -- so the purchase moves neither income nor expenses (F-16).
    expect(preBuyOrdinary.fxComplete).toBe(true);
    expectMoney(preBuyOrdinary.ordinaryIncome, EXPECTED.income, "pre-buy ordinary income");
    expectMoney(preBuyOrdinary.ordinaryExpenses, EXPECTED.expenses, "pre-buy ordinary expenses");
    expectMoney(postBuyOrdinary.ordinaryIncome, EXPECTED.income, "post-buy ordinary income");
    expectMoney(postBuyOrdinary.ordinaryExpenses, EXPECTED.expenses, "post-buy ordinary expenses");
    expect(postBuyOrdinary.ordinaryTransactionCount).toBe(
      preBuyOrdinary.ordinaryTransactionCount,
    );
    // The voided row is counted by neither the ordinary totals nor its count.
    expect(preBuyOrdinary.ordinaryTransactionCount).toBeLessThan(
      preBuySummary.nonVoidTransactionCount,
    );
  });
});

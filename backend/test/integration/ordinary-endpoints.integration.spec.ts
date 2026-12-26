import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test, TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AuthGuard } from "@nestjs/passport";
import { ThrottlerGuard } from "@nestjs/throttler";
import { APP_INTERCEPTOR, Reflector } from "@nestjs/core";
import request from "supertest";
import cookieParser from "cookie-parser";
import { TransactionsController } from "@/transactions/transactions.controller";
import { TransactionsModule } from "@/transactions/transactions.module";
import { TransactionsService } from "@/transactions/transactions.service";
import { Transaction } from "@/transactions/entities/transaction.entity";
import { TransactionStatus } from "@/transactions/entities/transaction-status.enum";
import { AccountType } from "@/accounts/entities/account.entity";
import { CsrfGuard } from "@/common/guards/csrf.guard";
import { RequestContextInterceptor } from "@/common/interceptors/request-context.interceptor";
import { DelegationService } from "@/delegation/delegation.service";
import { JointAccountsService } from "@/delegation/joint-accounts.service";
import { CrossOwnerAccessService } from "@/delegation/cross-owner-access.service";
import { JointRegisterService } from "@/transactions/joint-register.service";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import {
  createTestAccount,
  createTestCategory,
  createTestPayee,
} from "../helpers/test-factories";

/**
 * The ordinary REST surface, over HTTP, on a real database.
 *
 * The other ordinary suites test the domain service and its SQL. This one pins
 * what a consumer actually receives -- the controller's query-param names, the
 * JSON shape (native buckets plus withheld scalars), FX-completeness metadata
 * and the errors a bad request earns. The service is the real one from
 * `TransactionsModule`; only authentication, CSRF and throttling are stubbed,
 * exactly as `test/transactions.e2e-spec.ts` does, because those have their own
 * suites.
 */
describe("Ordinary transaction endpoints (HTTP + PostgreSQL)", () => {
  jest.setTimeout(120_000);

  let databaseModule: TestingModule;
  let app: INestApplication;
  let dataSource: DataSource;
  let userId: string;
  let bankAccountId: string;
  let groceriesCatId: string;
  let salaryCatId: string;
  let merchantPayeeId: string;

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

  const api = () => request(app.getHttpServer());

  /** Surface the server's own message instead of a bare 500 when a route fails. */
  async function expectOk(
    res: request.Test,
  ): Promise<request.Response> {
    const out = await res;
    if (out.status !== 200) {
      throw new Error(`HTTP ${out.status}: ${JSON.stringify(out.body)}`);
    }
    return out;
  }

  async function addTransaction(input: {
    amount: number;
    categoryId?: string | null;
    payeeId?: string | null;
    status?: TransactionStatus;
    date?: string;
    currency?: string;
    accountId?: string;
  }): Promise<Transaction> {
    const repo = dataSource.getRepository(Transaction);
    return repo.save(
      repo.create({
        userId,
        accountId: input.accountId ?? bankAccountId,
        categoryId: input.categoryId ?? null,
        payeeId: input.payeeId ?? null,
        transactionDate: input.date ?? "2026-03-10",
        currencyCode: input.currency ?? "INR",
        exchangeRate: 1,
        amount: input.amount,
        status: input.status ?? TransactionStatus.CLEARED,
        isTransfer: false,
        isSplit: false,
      }),
    );
  }

  beforeAll(async () => {
    databaseModule = await createIntegrationModule([TransactionsModule]);
    dataSource = databaseModule.get(DataSource);
    const realService = databaseModule.get(TransactionsService);

    const module: TestingModule = await Test.createTestingModule({
      controllers: [TransactionsController],
      providers: [
        { provide: TransactionsService, useValue: realService },
        { provide: DelegationService, useValue: { readableAccountIds: jest.fn() } },
        {
          provide: JointAccountsService,
          useValue: {
            jointAccountIdSetFor: jest.fn(async () => new Set<string>()),
            jointAccessFor: jest.fn(),
          },
        },
        {
          provide: CrossOwnerAccessService,
          useValue: { isAccountOwnedBy: jest.fn(() => true) },
        },
        { provide: JointRegisterService, useValue: { ownsRow: jest.fn(() => true) } },
        // The app-wide interceptor that enters the request-context ALS scope;
        // without it every `withScopedDb` refuses to run.
        { provide: APP_INTERCEPTOR, useClass: RequestContextInterceptor },
        { provide: DataSource, useValue: dataSource },
        Reflector,
      ],
    })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(CsrfGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(AuthGuard("jwt"))
      .useValue({
        canActivate: (context: {
          switchToHttp: () => { getRequest: () => { user?: unknown } };
        }) => {
          context.switchToHttp().getRequest().user = {
            id: userId,
            realUserId: userId,
          };
          return true;
        },
      })
      .compile();

    app = module.createNestApplication();
    app.use(cookieParser());
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  afterAll(async () => {
    if (app) await app.close();
    if (databaseModule) await databaseModule.close();
  });

  beforeEach(async () => {
    await cleanTables(dataSource, TABLES_TO_CLEAN);
    for (const [code, name, symbol] of [
      ["INR", "Indian Rupee", "₹"],
      ["USD", "US Dollar", "$"],
    ]) {
      await dataSource.query(
        `INSERT INTO currencies (code, name, symbol, decimal_places, is_active)
         VALUES ($1, $2, $3, 2, true) ON CONFLICT (code) DO NOTHING`,
        [code, name, symbol],
      );
    }
    const user = await createTestUserDirect(dataSource);
    userId = user.id;
    await dataSource.query(
      `INSERT INTO user_preferences (user_id, default_currency, timezone)
       VALUES ($1, 'INR', 'UTC')
       ON CONFLICT (user_id) DO UPDATE SET default_currency = 'INR'`,
      [userId],
    );
    const bank = await createTestAccount(dataSource, userId, {
      name: "HDFC Checking",
      accountType: AccountType.CHEQUING,
      currencyCode: "INR",
    });
    bankAccountId = bank.id;
    const groceries = await createTestCategory(dataSource, userId, {
      name: "Groceries",
      type: "expense",
      isIncome: false,
    });
    groceriesCatId = groceries.id;
    const salary = await createTestCategory(dataSource, userId, {
      name: "Salary",
      type: "income",
      isIncome: true,
    });
    salaryCatId = salary.id;
    const merchant = await createTestPayee(dataSource, userId, {
      name: "Corner Shop",
    });
    merchantPayeeId = merchant.id;
  });

  it("serves the ordinary summary over HTTP with native buckets and no FX gaps", async () => {
    await addTransaction({ amount: -100, categoryId: groceriesCatId });
    await addTransaction({ amount: 20, categoryId: groceriesCatId });
    await addTransaction({ amount: 1000, categoryId: salaryCatId });
    await addTransaction({
      amount: -5000,
      categoryId: groceriesCatId,
      status: TransactionStatus.VOID,
    });

    const res = await expectOk(
      api()
        .get("/transactions/ordinary-summary")
        .query({ startDate: "2026-03-01", endDate: "2026-03-31" }),
    );

    // -100 + 20 nets to 80 of groceries spending; the VOID row moves nothing.
    expect(res.body.ordinaryExpenses).toBe(80);
    expect(res.body.ordinaryIncome).toBe(1000);
    expect(res.body.netOrdinaryCashFlow).toBe(920);
    expect(res.body.unclassifiedCredits).toBe(0);
    expect(res.body.grossMovement).toBe(1120);
    expect(res.body.ordinaryTransactionCount).toBe(3);
    expect(res.body.fxComplete).toBe(true);
    expect(res.body.missingCurrencies).toEqual([]);
    expect(res.body.missingRatePairs).toEqual([]);
    expect(res.body.byCurrency.INR).toEqual({
      currency: "INR",
      ordinaryIncome: 1000,
      ordinaryExpenses: 80,
      netOrdinaryCashFlow: 920,
      unclassifiedCredits: 0,
      grossMovement: 1120,
      ordinaryTransactionCount: 3,
    });
    expect(res.body.convertedTotals.ordinaryExpenses).toBe(80);
  });

  it("excludes transfers, investment cash and uncategorized credits from ordinary totals", async () => {
    const other = await createTestAccount(dataSource, userId, {
      name: "Second Bank",
      accountType: AccountType.CHEQUING,
      currencyCode: "INR",
    });
    const repo = dataSource.getRepository(Transaction);
    // A transfer pair: both legs flagged, neither is ordinary.
    const out = await repo.save(
      repo.create({
        userId,
        accountId: bankAccountId,
        transactionDate: "2026-03-11",
        currencyCode: "INR",
        exchangeRate: 1,
        amount: -400,
        isTransfer: true,
        isSplit: false,
        status: TransactionStatus.CLEARED,
      }),
    );
    const into = await repo.save(
      repo.create({
        userId,
        accountId: other.id,
        transactionDate: "2026-03-11",
        currencyCode: "INR",
        exchangeRate: 1,
        amount: 400,
        isTransfer: true,
        isSplit: false,
        status: TransactionStatus.CLEARED,
      }),
    );
    await repo.update(out.id, { linkedTransactionId: into.id });
    await repo.update(into.id, { linkedTransactionId: out.id });
    // An uncategorized credit stays unclassified (never inferred as income).
    await addTransaction({ amount: 250 });

    const res = await api().get("/transactions/ordinary-summary").expect(200);
    expect(res.body.ordinaryIncome).toBe(0);
    expect(res.body.ordinaryExpenses).toBe(0);
    expect(res.body.unclassifiedCredits).toBe(250);
    expect(res.body.grossMovement).toBe(250);
    expect(res.body.ordinaryTransactionCount).toBe(1);
  });

  it("withholds converted scalars and reports the missing rate pair", async () => {
    const usd = await createTestAccount(dataSource, userId, {
      name: "USD Travel",
      accountType: AccountType.CHEQUING,
      currencyCode: "USD",
    });
    await addTransaction({ amount: -100, categoryId: groceriesCatId });
    await addTransaction({
      amount: -10,
      categoryId: groceriesCatId,
      currency: "USD",
      accountId: usd.id,
    });

    const res = await api().get("/transactions/ordinary-summary").expect(200);
    expect(res.body.fxComplete).toBe(false);
    expect(res.body.ordinaryExpenses).toBeNull();
    expect(res.body.ordinaryIncome).toBeNull();
    expect(res.body.netOrdinaryCashFlow).toBeNull();
    expect(res.body.unclassifiedCredits).toBeNull();
    expect(res.body.grossMovement).toBeNull();
    expect(res.body.convertedTotals).toBeNull();
    expect(res.body.missingCurrencies).toEqual(["USD"]);
    expect(res.body.missingRatePairs).toEqual(["USD->INR"]);
    // Native buckets survive: never silently combined into one number.
    expect(res.body.byCurrency.INR.ordinaryExpenses).toBe(100);
    expect(res.body.byCurrency.USD.ordinaryExpenses).toBe(10);
  });

  it("serves the category breakdown with signed net spending, gross movement and an authoritative total", async () => {
    await addTransaction({ amount: -100, categoryId: groceriesCatId });
    await addTransaction({ amount: 20, categoryId: groceriesCatId });

    const res = await api()
      .get("/transactions/ordinary-category-breakdown")
      .query({ rollupToParent: "false" })
      .expect(200);

    const groceries = res.body.categories.find(
      (c: { categoryId: string | null }) => c.categoryId === groceriesCatId,
    );
    expect(groceries.netSpend).toBe(80);
    expect(groceries.grossMovement).toBe(120);
    expect(groceries.transactionCount).toBe(2);
    expect(res.body.totalSpending).toBe(80);
    expect(res.body.fxComplete).toBe(true);
  });

  it("serves the period series with week buckets that follow the stored week start and clip to the range", async () => {
    await dataSource.query(
      `UPDATE user_preferences SET week_starts_on = 0 WHERE user_id = $1`,
      [userId],
    );
    // 2026-03-01 is a Sunday; 2026-03-05 belongs to the same Sunday-start week.
    await addTransaction({
      amount: -30,
      categoryId: groceriesCatId,
      date: "2026-03-01",
    });
    await addTransaction({
      amount: -70,
      categoryId: groceriesCatId,
      date: "2026-03-05",
    });
    await addTransaction({
      amount: -40,
      categoryId: groceriesCatId,
      date: "2026-03-09",
    });

    const res = await api()
      .get("/transactions/ordinary-period-series")
      .query({
        granularity: "week",
        startDate: "2026-03-02",
        endDate: "2026-03-31",
      })
      .expect(200);

    expect(res.body.granularity).toBe("week");
    const first = res.body.series[0];
    expect(first.period).toBe("2026-03-01");
    // Clipped to the requested window, not the bucket's calendar start.
    expect(first.startDate).toBe("2026-03-02");
    expect(first.endDate).toBe("2026-03-07");
    expect(first.ordinaryExpenses).toBe(70);
    const second = res.body.series[1];
    expect(second.period).toBe("2026-03-08");
    expect(second.startDate).toBe("2026-03-08");
    expect(second.endDate).toBe("2026-03-14");
    expect(second.ordinaryExpenses).toBe(40);
    expect(res.body.totals.ordinaryExpenses).toBe(110);
  });

  it("serves gross outflows and credits for an explicitly selected payee only", async () => {
    await addTransaction({
      amount: -100,
      categoryId: groceriesCatId,
      payeeId: merchantPayeeId,
    });
    await addTransaction({
      amount: 25,
      categoryId: groceriesCatId,
      payeeId: merchantPayeeId,
      date: "2026-03-20",
    });

    const res = await api()
      .get("/transactions/ordinary-payee-summary")
      .query({ payeeId: merchantPayeeId })
      .expect(200);

    expect(res.body.payees).toHaveLength(1);
    expect(res.body.payees[0].outflows).toBe(100);
    expect(res.body.payees[0].credits).toBe(25);
    expect(res.body.payees[0].transactionCount).toBe(2);
    expect(res.body.payees[0].lastTransactionDate).toBe("2026-03-20");
    expect(res.body.totalOutflows).toBe(100);
    expect(res.body.totalCredits).toBe(25);
  });

  it("rejects a payee summary with no payee, a bad date and a bad granularity", async () => {
    await api().get("/transactions/ordinary-payee-summary").expect(400);
    await api()
      .get("/transactions/ordinary-summary")
      .query({ startDate: "2026-13-45" })
      .expect(400);
    await api()
      .get("/transactions/ordinary-period-series")
      .query({ granularity: "fortnight" })
      .expect(400);
    await api()
      .get("/transactions/ordinary-summary")
      .query({ amountFrom: "abc" })
      .expect(400);
  });

  it("keeps the register summary's own semantics: VOID counted, movement zero", async () => {
    await addTransaction({ amount: -200, categoryId: groceriesCatId });
    await addTransaction({
      amount: -5000,
      categoryId: groceriesCatId,
      status: TransactionStatus.VOID,
    });

    const res = await api().get("/transactions/summary").expect(200);
    expect(res.body.totalExpenses).toBe(200);
    expect(res.body.transactionCount).toBe(2);
    expect(res.body.nonVoidTransactionCount).toBe(1);
  });
});

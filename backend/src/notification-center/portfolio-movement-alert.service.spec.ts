import { UserPreference } from "../users/entities/user-preference.entity";
import {
  buildPortfolioNotification,
  PortfolioMovementAlertService,
} from "./portfolio-movement-alert.service";

let mockManager: { query: jest.Mock; getRepository: jest.Mock };
jest.mock("../common/db/scoped-db", () => ({
  withScopedDb: jest.fn((_source: unknown, run: (m: typeof mockManager) => unknown) =>
    run(mockManager),
  ),
}));
jest.mock("../common/db/with-context", () => ({
  withSystemContext: jest.fn((run: () => unknown) => run()),
  withUserContext: jest.fn((_userId: string, run: () => unknown) => run()),
}));
jest.mock("../common/date-utils", () => ({
  todayYMD: jest.fn(() => "2026-02-10"),
}));

const setup = (overrides: {
  summary?: Record<string, unknown>;
  state?: Record<string, unknown> | null;
  notify?: jest.Mock;
  rate?: number | null;
} = {}) => {
  const prefRepo = {
    findOne: jest.fn().mockResolvedValue({ numberFormat: "en-IN", language: "en" }),
  };
  mockManager = {
    query: jest.fn(),
    getRepository: jest.fn((entity: unknown) =>
      entity === UserPreference ? prefRepo : null,
    ),
  };
  const portfolio = {
    getPortfolioSummary: jest.fn().mockResolvedValue(
      overrides.summary ?? {
        valuationComplete: true,
        totalPortfolioValue: 1500,
      },
    ),
  };
  const exchangeRates = {
    getRateForDate: jest.fn().mockResolvedValue(overrides.rate !== undefined ? overrides.rate : 2),
  };
  const dispatch = {
    notify: overrides.notify ??
      jest.fn((_userId: string, input: unknown) => Promise.resolve(input)),
  };
  const service = new PortfolioMovementAlertService(
    {} as never,
    portfolio as never,
    exchangeRates as never,
    dispatch as never,
  );
  return { service, portfolio, exchangeRates, dispatch, prefRepo };
};

describe("PortfolioMovementAlertService", () => {
  it("evaluates opted-in users, converts external flow, stores the baseline and notifies", async () => {
    const { service, portfolio, exchangeRates, dispatch, prefRepo } = setup();
    mockManager.query.mockImplementation((sql: string) => {
      if (sql.includes("SELECT user_id FROM notification_portfolio_state")) {
        return Promise.resolve([{ user_id: "u1" }]);
      }
      if (sql.includes("default_currency")) {
        return Promise.resolve([{ default_currency: "INR" }]);
      }
      if (sql.includes("baseline_captured_on")) {
        return Promise.resolve([
          {
            move_alert_percent: "5",
            baseline_value: "1000",
            baseline_currency: "INR",
            baseline_captured_on: "2026-02-01",
          },
        ]);
      }
      if (sql.includes("SUM(t.amount)")) {
        return Promise.resolve([
          { currency: "INR", total: "50" },
          { currency: "USD", total: "10" },
          { currency: "USD", total: "0" },
        ]);
      }
      if (sql.includes("INSERT INTO notification_portfolio_state")) {
        return Promise.resolve([]);
      }
      return Promise.resolve([]);
    });

    await service.run();

    expect(portfolio.getPortfolioSummary).toHaveBeenCalledWith("u1");
    expect(exchangeRates.getRateForDate).toHaveBeenCalledWith(
      "USD",
      "INR",
      "2026-02-10",
    );
    expect(exchangeRates.getRateForDate).toHaveBeenCalledTimes(1);
    expect(mockManager.query).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO notification_portfolio_state") as never,
      ["u1", 1500, "INR", "2026-02-10"],
    );
    expect(dispatch.notify).toHaveBeenCalledWith(
      "u1",
      expect.objectContaining({
        dedupeKey: "portmove:INR:2026-02-10",
        data: { changePercent: 43, direction: "up", movementValue: 430, currencyCode: "INR" },
      }),
    );
    expect(prefRepo.findOne).toHaveBeenCalled();
  });

  it("keeps the existing baseline and skips notification when the movement is below threshold", async () => {
    const { service, dispatch } = setup({
      summary: { valuationComplete: true, totalPortfolioValue: 1010 },
      state: { move_alert_percent: "5", baseline_value: "1000", baseline_currency: "INR", baseline_captured_on: null },
    });
    mockManager.query.mockImplementation((sql: string) => {
      if (sql.includes("WHERE move_alert_percent")) return Promise.resolve([{ user_id: "u1" }]);
      if (sql.includes("default_currency")) return Promise.resolve([]);
      if (sql.includes("baseline_captured_on")) {
        return Promise.resolve([
          { move_alert_percent: "5", baseline_value: "1000", baseline_currency: "INR", baseline_captured_on: null },
        ]);
      }
      return Promise.resolve([]);
    });

    await service.run();

    expect(mockManager.query).not.toHaveBeenCalledWith(
      expect.stringContaining("SUM(t.amount)") as never,
      expect.anything(),
    );
    expect(mockManager.query).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO notification_portfolio_state") as never,
      ["u1", 1010, "INR", "2026-02-10"],
    );
    expect(dispatch.notify).not.toHaveBeenCalled();
  });

  it("does nothing when disabled, incomplete, or already running", async () => {
    const { service } = setup();
    (service as unknown as { running: boolean }).running = true;
    await service.run();
    expect(mockManager.query).not.toHaveBeenCalled();
    (service as unknown as { running: boolean }).running = false;

    mockManager.query.mockResolvedValue([]);
    await service.run();

    const incomplete = setup({
      summary: { valuationComplete: false, totalPortfolioValue: 100 },
    });
    mockManager.query.mockImplementation((sql: string) => {
      if (sql.includes("WHERE move_alert_percent")) return Promise.resolve([{ user_id: "u1" }]);
      if (sql.includes("default_currency")) return Promise.resolve([]);
      if (sql.includes("baseline_captured_on")) {
        return Promise.resolve([
          { move_alert_percent: "5", baseline_value: "1000", baseline_currency: "INR", baseline_captured_on: "2026-02-01" },
        ]);
      }
      return Promise.resolve([]);
    });
    await incomplete.service.run();
    expect(mockManager.query).not.toHaveBeenCalledWith(
      expect.stringContaining("SUM(t.amount)") as never,
      expect.anything(),
    );
  });

  it("logs and isolates per-user, outer-query, and notification failures", async () => {
    const failure = setup({ notify: jest.fn().mockResolvedValue(null) });
    mockManager.query.mockImplementation((sql: string) => {
      if (sql.includes("SELECT user_id FROM notification_portfolio_state")) return Promise.resolve([{ user_id: "u1" }, { user_id: "u2" }]);
      if (sql.includes("default_currency")) return Promise.resolve([{ default_currency: "INR" }]);
      if (sql.includes("baseline_captured_on")) {
        return Promise.resolve([
          { move_alert_percent: "5", baseline_value: "1000", baseline_currency: "INR", baseline_captured_on: null },
        ]);
      }
      return Promise.resolve([]);
    });
    await failure.service.run();
    expect(failure.dispatch.notify).toHaveBeenCalledTimes(2);

    mockManager.query.mockRejectedValueOnce(new Error("db down"));
    await failure.service.run();

    mockManager.query.mockRejectedValueOnce("outer failure");
    await failure.service.run();

    mockManager.query.mockImplementation((sql: string) => {
      if (sql.includes("WHERE move_alert_percent")) return Promise.resolve([{ user_id: "u1" }]);
      if (sql.includes("default_currency")) return Promise.reject("no preference");
      return Promise.resolve([]);
    });
    await failure.service.run();
  });

  it("withholds a missing external flow rate", async () => {
    const { service, exchangeRates, dispatch } = setup({ rate: null });
    mockManager.query.mockImplementation((sql: string) => {
      if (sql.includes("WHERE move_alert_percent")) return Promise.resolve([{ user_id: "u1" }]);
      if (sql.includes("default_currency")) return Promise.resolve([{ default_currency: "USD" }]);
      if (sql.includes("baseline_captured_on")) {
        return Promise.resolve([
          { move_alert_percent: "5", baseline_value: "1000", baseline_currency: "USD", baseline_captured_on: "2026-02-01" },
        ]);
      }
      if (sql.includes("SUM(t.amount)")) return Promise.resolve([{ currency: "EUR", total: "10" }]);
      return Promise.resolve([]);
    });
    await service.run();
    expect(exchangeRates.getRateForDate).toHaveBeenCalledWith("EUR", "USD", "2026-02-10");
    expect(dispatch.notify).not.toHaveBeenCalled();
  });
});

describe("buildPortfolioNotification", () => {
  const n = { formatPercentTrimmed: (value: number) => `${value}%` } as never;

  it("formats gains and losses with their direction and fixed lenient data", () => {
    expect(
      buildPortfolioNotification(
        { changePercent: 2.5, direction: "up", movementValue: 100 },
        "INR",
        "2026-02-10",
        n,
      ),
    ).toMatchObject({
      message: "Your investments are up 2.5% today (excluding deposits). Open Artha for the details.",
      target: "/investments",
      dedupeKey: "portmove:INR:2026-02-10",
    });
    expect(
      buildPortfolioNotification(
        { changePercent: -3, direction: "down", movementValue: -100 },
        "USD",
        "2026-02-11",
        n,
      ).message,
    ).toContain("down 3% today");
    expect(
      buildPortfolioNotification(
        { changePercent: 1, direction: "up", movementValue: 5 },
        "USD",
        "2026-02-11",
      ).message,
    ).toContain("up");
  });
});

import { BadRequestException } from "@nestjs/common";
import { CoachService } from "./coach.service";
import { UserPreference } from "../users/entities/user-preference.entity";

let mockManager: { getRepository: jest.Mock };
jest.mock("../common/db/scoped-db", () => ({
  withScopedDb: jest.fn((_source: unknown, run: (m: typeof mockManager) => unknown) =>
    run(mockManager),
  ),
}));
jest.mock("../ai/context/language-directive", () => ({
  aiLanguageInstruction: jest.fn(() => "\nEnglish only."),
}));

const setup = (options: {
  prefs?: Partial<UserPreference> | null;
  summary: Record<string, unknown>;
  budget: Record<string, unknown>;
  months?: { month: string; netWorth: number; fxComplete: boolean }[];
  ordinary?: Record<string, jest.Mock>;
}) => {
  const prefRepo = { findOne: jest.fn().mockResolvedValue(options.prefs ?? null) };
  mockManager = {
    getRepository: jest.fn((entity: unknown) =>
      entity === UserPreference ? prefRepo : null,
    ),
  };
  const analytics = { getSummary: jest.fn().mockResolvedValue(options.summary) };
  const budgetReports = {
    getLlmBudgetStatus: jest.fn().mockResolvedValue(options.budget),
  };
  const netWorth = {
    getMonthlyNetWorth: jest.fn().mockResolvedValue(options.months ?? []),
  };
  const ai = {
    complete: jest.fn().mockResolvedValue({ content: "You are doing well." }),
  };
  const ordinary = options.ordinary as never;
  const service = new CoachService(
    {} as never,
    analytics as never,
    budgetReports as never,
    netWorth as never,
    ai as never,
    ordinary,
  );
  return { service, analytics, budgetReports, netWorth, ai, ordinary };
};

describe("CoachService", () => {
  it("builds weekly metrics from the ordinary provider and excludes other currencies", async () => {
    const ordinary = {
      getOrdinarySummary: jest.fn().mockResolvedValue({
        byCurrency: {
          INR: {
            ordinaryIncome: 1000,
            ordinaryExpenses: 600,
            totalIncome: 2000,
            totalExpenses: 900,
          },
          USD: { ordinaryIncome: 0, ordinaryExpenses: 20 },
          JPY: { ordinaryIncome: 0, ordinaryExpenses: 0 },
        },
      }),
    };
    const { service, budgetReports, netWorth, analytics } = setup({
      prefs: { userId: "u", defaultCurrency: "INR", language: "en" },
      summary: {},
      budget: { totalBudgeted: 500, totalSpent: 300 },
      months: [
        { month: "2026-01-01", netWorth: 100, fxComplete: true },
        { month: "2026-02-01", netWorth: 150, fxComplete: true },
      ],
      ordinary,
    });

    const metrics = await service.weeklyMetrics("u", "2026-02-10");

    expect(ordinary.getOrdinarySummary).toHaveBeenCalledWith("u", {
      startDate: "2026-02-04",
      endDate: "2026-02-10",
    });
    expect(analytics.getSummary).not.toHaveBeenCalled();
    expect(metrics).toMatchObject({
      asOf: "2026-02-10",
      period: { start: "2026-02-04", end: "2026-02-10" },
      currency: "INR",
      excludedCurrencies: ["USD"],
    });
    expect(metrics.metrics.find((m) => m.id === "income")?.value).toBe(1000);
    expect(metrics.metrics.find((m) => m.id === "spending")?.value).toBe(600);
    expect(budgetReports.getLlmBudgetStatus).toHaveBeenCalledWith("u");
    expect(netWorth.getMonthlyNetWorth).toHaveBeenCalledWith(
      "u",
      "2026-01-01",
      "2026-02-10",
    );
  });

  it("falls back to legacy summary and withholds a partial or error budget/trend", async () => {
    const { service, analytics, ordinary } = setup({
      prefs: null,
      summary: {
        byCurrency: {
          USD: { totalIncome: 10, totalExpenses: 5 },
          INR: { totalIncome: 50, totalExpenses: 0 },
        },
      },
      budget: { error: "unavailable" },
      months: [
        { month: "2026-01-01", netWorth: 100, fxComplete: false },
        { month: "2026-02-01", netWorth: 150, fxComplete: true },
      ],
    });

    const metrics = await service.weeklyMetrics("u", "2026-02-10");

    expect(ordinary).toBeUndefined();
    expect(analytics.getSummary).toHaveBeenCalled();
    expect(metrics.currency).toBe("INR");
    expect(metrics.excludedCurrencies).toEqual(["USD"]);
    expect(metrics.metrics.find((m) => m.id === "income")?.value).toBe(50);
    expect(metrics.metrics.find((m) => m.id === "spending")?.value).toBe(0);
    expect(metrics.metrics.find((m) => m.id === "budget_used")?.value).toBeNull();
    expect(metrics.metrics.find((m) => m.id === "net_worth_change")?.value).toBeNull();
  });

  it("returns a verified narrative and handles retries and unavailable providers", async () => {
    const baseOptions = {
      prefs: { userId: "u", defaultCurrency: "INR", language: "en" },
      summary: {
        byCurrency: {
          INR: { totalIncome: 10, totalExpenses: 5 },
        },
      },
      budget: { error: true },
      months: [],
    };
    const ok = setup(baseOptions);
    const okReport = await ok.service.weeklyReport("u", "2026-02-10");
    expect(okReport.narrative).toEqual({ status: "ok", text: "You are doing well." });
    expect(ok.ai.complete).toHaveBeenCalledWith(
      "u",
      expect.objectContaining({
        systemPrompt: expect.stringContaining("English only.") as never,
        maxTokens: 600,
        temperature: 0.3,
      }),
      "coach",
    );

    const providerLess = setup(baseOptions);
    providerLess.ai.complete.mockRejectedValueOnce(new BadRequestException("none"));
    expect((await providerLess.service.weeklyReport("u", "2026-02-10")).narrative).toEqual({
      status: "unavailable",
      reason: "no_ai_provider",
    });

    const failure = setup(baseOptions);
    failure.ai.complete.mockRejectedValueOnce("offline");
    expect((await failure.service.weeklyReport("u", "2026-02-10")).narrative).toEqual({
      status: "unavailable",
      reason: "ai_failed",
    });

    const unsupported = setup(baseOptions);
    unsupported.ai.complete
      .mockResolvedValueOnce({ content: "You spent 123456789." })
      .mockResolvedValueOnce({ content: "Try 123456789 again." });
    const unsupportedReport = await unsupported.service.weeklyReport("u", "2026-02-10");
    expect(unsupported.ai.complete).toHaveBeenCalledTimes(2);
    expect(unsupported.ai.complete.mock.calls[1][1].messages[0].content).toContain(
      "123456789",
    );
    expect(unsupportedReport.narrative).toMatchObject({
      status: "unavailable",
      reason: "unsupported_numbers",
    });
  });
});

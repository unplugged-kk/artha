import {
  AnomalyDetectionService,
  monthStart,
} from "./anomaly-detection.service";

describe("monthStart", () => {
  it("rolls month offsets across year boundaries without timezone drift", () => {
    expect(monthStart("2026-01-31", -13)).toBe("2024-12-01");
    expect(monthStart("2026-03-15", 0)).toBe("2026-03-01");
  });
});

describe("AnomalyDetectionService", () => {
  it("uses ordinary breakdowns and flags only sufficiently evidenced changes", async () => {
    const ordinary = {
      getOrdinaryCategoryBreakdown: jest.fn().mockImplementation(
        (_userId: string, filters: { startDate: string }) => {
          const current = filters.startDate === "2026-03-01";
          return Promise.resolve({
            categories: [
              {
                categoryId: "cat1",
                categoryName: "Food",
                byCurrency: {
                  INR: { netSpend: current ? 100 : 10 },
                },
              },
              {
                categoryId: "cat-second",
                categoryName: "Travel",
                byCurrency: {
                  INR: { netSpend: current ? 60 : 10 },
                },
              },
              ...(current
                ? [
                    {
                      categoryId: null,
                      categoryName: "Uncategorized",
                      byCurrency: { INR: { netSpend: 99 } },
                    },
                    {
                      categoryId: "cat-refund",
                      categoryName: "Refund",
                      byCurrency: { INR: { netSpend: -5 } },
                    },
                    {
                      categoryId: "cat-new",
                      categoryName: "New",
                      byCurrency: { INR: { netSpend: 50 } },
                    },
                  ]
                : []),
            ],
          });
        },
      ),
    };
    const analytics = {
      getRecurringCharges: jest.fn().mockResolvedValue([
        {
          payeeName: "Rising",
          payeeId: "p1",
          dates: ["2025-01-01", "2025-02-01", "2025-03-01"],
          amounts: [10, 10, 15],
        },
        {
          payeeName: "Rising2",
          payeeId: "p4",
          dates: ["2025-01-01", "2025-02-01", "2025-03-01"],
          amounts: [10, 10, 20],
        },
        {
          payeeName: "Stable",
          payeeId: "p2",
          dates: ["2025-01-01", "2025-02-01", "2025-03-01"],
          amounts: [10, 10, 10],
        },
        {
          payeeName: "New",
          payeeId: "p3",
          dates: ["2025-02-01", "2025-03-01"],
          amounts: [10, 15],
        },
      ]),
    };
    const service = new AnomalyDetectionService(
      analytics as never,
      ordinary as never,
    );

    const report = await service.detect("user-1", "2026-03-15");

    expect(report.currentPeriod).toEqual({
      start: "2026-03-01",
      end: "2026-03-15",
    });
    expect(report.historyPeriod).toEqual({
      start: "2025-12-01",
      end: "2026-02-28",
    });
    expect(report.spendingSpikes.map((spike) => spike.categoryId)).toEqual([
      "cat1",
      "cat-second",
    ]);
    expect(report.subscriptionIncreases).toHaveLength(2);
    expect(report.subscriptionIncreases[0]).toMatchObject({
      payeeName: "Rising2",
      previous: 10,
      latest: 20,
    });
    expect(analytics.getRecurringCharges).toHaveBeenCalledWith(
      "user-1",
      "2025-03-01",
      "2026-03-15",
    );
  });

  it("falls back to grouped analytics totals when no ordinary service is injected", async () => {
    const analytics = {
      getGroupedTotals: jest.fn().mockImplementation(
        (_userId: string, filters: { startDate: string }) =>
          Promise.resolve([
            {
              id: null,
              name: "Uncategorized",
              currencyCode: "INR",
              total: -100,
            },
            { id: "income", name: "Income", currencyCode: "INR", total: 10 },
            {
              id: "cat1",
              name: "Food",
              currencyCode: "INR",
              total: filters.startDate === "2026-01-01" ? -100 : -10,
            },
          ]),
      ),
      getRecurringCharges: jest.fn().mockResolvedValue([]),
    };
    const service = new AnomalyDetectionService(analytics as never);

    const report = await service.detect("user-1", "2026-01-20");

    expect(report.spendingSpikes.map((spike) => spike.categoryId)).toEqual([
      "cat1",
    ]);
    expect(report.subscriptionIncreases).toEqual([]);
    expect(report.historyPeriod).toEqual({
      start: "2025-10-01",
      end: "2025-12-31",
    });
  });
});

import { EntityManager } from "typeorm";
import { findSourceRowOverlaps, routeSourceRows } from "./import-source-routing";

const tx = (
  rowNumber: number,
  date: string,
  amount: number,
  payee: string,
  sourceAccount = "Checking",
) =>
  ({
    sourceRowNumber: rowNumber,
    date,
    amount,
    payee,
    sourceAccount,
  }) as never;

describe("routeSourceRows", () => {
  it("routes per-row overrides, label mappings, skips and unresolved rows", () => {
    const rows = [
      tx(1, "2026-01-01", -10, "A", "Main"),
      tx(2, "2026-01-02", -20, "B", "Ignored"),
      tx(3, "2026-01-03", -30, "C", "Main"),
      tx(4, "2026-01-04", -40, "D", "Main"),
      tx(5, "2026-01-05", -50, "E", "Unknown"),
    ];
    const result = routeSourceRows(
      {
        sourceAccountMappings: [
          { originalName: "Main", accountId: "a" },
          { originalName: "Ignored", skip: true },
        ],
        sourceRowOverrides: [
          { rowNumber: 3, accountId: "b" },
          { rowNumber: 4, skip: true },
        ],
      } as never,
      rows,
    );

    expect(result.groups.get("a")).toEqual([rows[0]]);
    expect(result.groups.get("b")).toEqual([rows[2]]);
    expect(result.skippedByUser).toBe(2);
    expect(result.unresolved).toEqual(['row 5 ("Unknown")']);
  });

  it("handles absent mappings and rows without source metadata", () => {
    const row = {
      sourceRowNumber: 7,
      date: "2026-01-01",
      amount: -1,
      payee: "x",
    } as never;
    const result = routeSourceRows({}, [row]);

    expect(result.unresolved).toEqual(['row 7 ("(blank)")']);
    expect(result.groups.size).toBe(0);
    expect(result.skippedByUser).toBe(0);
  });
});

describe("findSourceRowOverlaps", () => {
  it("returns no overlaps without dates or querying the database", async () => {
    const manager = { query: jest.fn() };
    expect(
      await findSourceRowOverlaps(
        manager as never,
        "user",
        new Map([["a", []]]),
      ),
    ).toEqual([]);
    expect(manager.query).not.toHaveBeenCalled();
  });

  it("sets aside exact repeats and reports other-account and changed-amount matches", async () => {
    const existing = [
      { id: "e1", account_id: "a", account_name: "A", transaction_date: "2026-01-01", amount: "-10.0000", payee_name: " Cafe " },
      { id: "e2", account_id: "b", account_name: "B", transaction_date: "2026-01-01", amount: "-10.0000", payee_name: "Cafe" },
      { id: "e3", account_id: "a", account_name: "A", transaction_date: "2026-01-02", amount: "-12.0000", payee_name: "Coffee" },
      { id: "e4", account_id: "b", account_name: "B", transaction_date: "2026-01-03", amount: "-20.0000", payee_name: null },
      { id: "e5", account_id: "a", account_name: "A", transaction_date: "2026-01-04", amount: "-15.0000", payee_name: null },
    ];
    const manager = { query: jest.fn().mockResolvedValue(existing) };
    const groups = new Map([
      [
        "a",
        [
          tx(1, "2026-01-01", -10, "cafe"),
          tx(2, "2026-01-02", -13, "coffee"),
          tx(3, "2026-01-04", -16, " "),
        ],
      ],
      ["c", [tx(4, "2026-01-03", -20, "Other"), tx(5, "2026-01-05", -99, "x")]],
    ]);

    const overlaps = await findSourceRowOverlaps(
      manager as never,
      "user",
      groups,
    );

    expect(manager.query).toHaveBeenCalledWith(expect.any(String), [
      "user",
      ["2026-01-01", "2026-01-02", "2026-01-04", "2026-01-03", "2026-01-05"],
    ]);
    expect(overlaps).toEqual([
      {
        rowNumber: 2,
        reason: "changedAmount",
        existing: { accountName: "A", date: "2026-01-02", amount: -12, payee: "Coffee" },
      },
      {
        rowNumber: 4,
        reason: "otherAccount",
        existing: { accountName: "B", date: "2026-01-03", amount: -20, payee: "" },
      },
    ]);
  });

  it("reports an other-account match even when the existing payee is blank", async () => {
    const manager = {
      query: jest.fn().mockResolvedValue([
        { id: "e", account_id: "b", account_name: "B", transaction_date: "2026-02-01", amount: "-1.0000", payee_name: null },
      ]),
    };
    const overlaps = await findSourceRowOverlaps(
      manager as never,
      "user",
      new Map([["a", [tx(1, "2026-02-01", -1, "payee")]]]),
    );
    expect(overlaps[0]).toMatchObject({
      rowNumber: 1,
      reason: "otherAccount",
      existing: { payee: "" },
    });
  });
});

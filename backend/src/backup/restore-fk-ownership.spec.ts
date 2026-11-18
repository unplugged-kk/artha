import type { BackupData } from "./backup-format";
import {
  RestoreForeignKey,
  findReferenceOutsideBackup,
} from "./restore-fk-ownership";

const fk = (
  table: string,
  column: string,
  referenced_table: string,
  referenced_column = "id",
): RestoreForeignKey => ({
  table,
  column,
  referenced_table,
  referenced_column,
});

const data = (tables: Record<string, unknown[]>) =>
  tables as unknown as BackupData;

describe("findReferenceOutsideBackup", () => {
  const FKS = [
    fk("transaction_splits", "transaction_id", "transactions"),
    fk("security_prices", "security_id", "securities"),
    fk("accounts", "institution_id", "institutions"),
    fk("accounts", "currency_code", "currencies", "code"),
    fk("accounts", "user_id", "users"),
  ];

  it("accepts references to rows the backup carries, and nulls", () => {
    expect(
      findReferenceOutsideBackup(
        data({
          transactions: [{ id: "t1" }],
          transaction_splits: [
            { id: "s1", transaction_id: "t1" },
            { id: "s2", transaction_id: null },
          ],
        }),
        FKS,
      ),
    ).toBeNull();
  });

  it("flags a child row naming a parent the backup does not contain", () => {
    expect(
      findReferenceOutsideBackup(
        data({
          transactions: [{ id: "t1" }],
          transaction_splits: [{ id: "s1", transaction_id: "victim-tx" }],
        }),
        FKS,
      ),
    ).toEqual({ table: "transaction_splits", column: "transaction_id" });
  });

  it("flags a child row when the parent table is absent from the backup", () => {
    expect(
      findReferenceOutsideBackup(
        data({ security_prices: [{ id: 1, security_id: "victim-sec" }] }),
        FKS,
      ),
    ).toEqual({ table: "security_prices", column: "security_id" });
  });

  it("ignores global catalogue and users targets, and Phase-3 guarded repairs", () => {
    expect(
      findReferenceOutsideBackup(
        data({
          accounts: [
            {
              id: "a1",
              user_id: "someone",
              currency_code: "USD",
              institution_id: "legacy-dangling",
            },
          ],
        }),
        FKS,
      ),
    ).toBeNull();
  });
});

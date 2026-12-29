import { BackupData, backupTables } from "./backup-format";
import {
  DEFERRED_FK_REPAIRS,
  PRESERVED_ON_RESTORE,
  RESTORABLE_TABLES,
} from "./restore-plan";

/** One single-column foreign key, as the database reports it. */
export interface RestoreForeignKey {
  table: string;
  column: string;
  referenced_table: string;
  referenced_column: string;
}

/**
 * Every single-column foreign key in the public schema, read from the catalog
 * so a column a future migration adds is covered without a list to update.
 */
export const RESTORE_FOREIGN_KEYS_SQL = `
  SELECT src.relname AS table, a.attname AS column,
         dst.relname AS referenced_table, af.attname AS referenced_column
  FROM pg_constraint c
  JOIN pg_class src ON src.oid = c.conrelid
  JOIN pg_class dst ON dst.oid = c.confrelid
  JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
  JOIN pg_attribute af ON af.attrelid = c.confrelid AND af.attnum = c.confkey[1]
  WHERE c.contype = 'f'
    AND cardinality(c.conkey) = 1
    AND c.connamespace = 'public'::regnamespace`;

/**
 * Phase 3 already drops these when the target row is not in the backup (legacy
 * archives predating the table), so a dangling value there is not an error.
 */
const REPAIRED_ONLY_WHEN_PRESENT = new Set(
  DEFERRED_FK_REPAIRS.filter((r) => r.requireReferencedTable).map(
    (r) => `${r.table}.${r.column}`,
  ),
);

/**
 * The first restored value that points at a user-data row the backup does not
 * contain, or null.
 *
 * The restore wipes every restorable table for the user before inserting, so
 * after it the user owns exactly the backup's rows there. A reference to any
 * other id in those tables can only name another user's row -- a crafted file
 * attaching splits, prices or holdings to someone else's data. Targets outside
 * the restorable set (users, currencies and other global catalogues) are not
 * user data and are not checked here; `user_id` is forced separately.
 */
export function findReferenceOutsideBackup(
  data: BackupData,
  foreignKeys: ReadonlyArray<RestoreForeignKey>,
): { table: string; column: string } | null {
  const tables = backupTables(data);
  const idsByTarget = new Map<string, Set<string>>();
  const idsOf = (table: string, column: string): Set<string> => {
    const key = `${table}.${column}`;
    let ids = idsByTarget.get(key);
    if (!ids) {
      ids = new Set(
        (tables[table] ?? [])
          .map((row) => row[column])
          .filter((v) => v != null)
          .map(String),
      );
      idsByTarget.set(key, ids);
    }
    return ids;
  };

  for (const fk of foreignKeys) {
    if (
      !RESTORABLE_TABLES.has(fk.table) ||
      !RESTORABLE_TABLES.has(fk.referenced_table) ||
      PRESERVED_ON_RESTORE.has(fk.referenced_table) ||
      REPAIRED_ONLY_WHEN_PRESENT.has(`${fk.table}.${fk.column}`)
    ) {
      continue;
    }
    const allowed = idsOf(fk.referenced_table, fk.referenced_column);
    for (const row of tables[fk.table] ?? []) {
      const value = row[fk.column];
      if (value != null && !allowed.has(String(value))) {
        return { table: fk.table, column: fk.column };
      }
    }
  }
  return null;
}

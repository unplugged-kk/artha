# Disposable database status

**PARTIALLY VERIFIED.** `scripts/lib/quality-pg.mjs` now provisions one throwaway PostgreSQL container per run and one uniquely named database (`artha_test_<16 hex>`) inside it. It replaces the earlier untested draft.

## Guards (each has a negative test)

- Identity is generated, never read from `DATABASE_*`/`PG*`. The container publishes only `127.0.0.1:<ephemeral>`, uses tmpfs, and carries a run label plus a server-side marker (`artha.quality_run`) that is read back over SQL before every create, drop, schema, role or RLS summary step. `quality-pg-run.mjs` strips ambient DB variables, validates the database name and loopback host, and sets `NODE_ENV=test`.
- A database is created, marked (`COMMENT ON DATABASE`) and recorded in memory by the same run. Drop requires: naming convention, membership in this run's set, verified server, and the marker still matching. Production-like, shared, recovery (`artha_recovery`, `artha_recovery_test`), synthetic (`artha`, `artha-final-synthetic`) and unknown names, databases from another run, a different server marker, and a missing or different marker are all refused.
- Cleanup removes only the container id this run created, after `docker inspect` confirms id, name and label. No volume is pruned and nothing is removed by name.
- Schema is `database/schema.sql` plus every migration, applied into the run database. An application role is created non-superuser and non-`BYPASSRLS`, and is refused if the catalogue says otherwise. RLS counts (tables, policies) are recorded, and the integration test exercises actual RLS behavior as the non-privileged app role against synthetic fixture rows.

## Evidence

- `node --test scripts/lib/quality-pg.test.mjs`: 15 tests with a fake driver, covering negative cases for production-like, shared, recovery (`artha_recovery`, `artha_recovery_test`), synthetic and unknown names, missing/mismatched run markers, server-identity mismatch on all operations, and unowned drops.
- `QUALITY_PG_INTEGRATION=1 node --test scripts/lib/quality-pg.integration.test.mjs`: two real separate instances; schema and 197 migrations applied; synthetic user/account fixture rows seeded; non-privileged app role verified for fail-closed reads, user-scoped `SELECT`, and `WITH CHECK` cross-tenant `INSERT` rejection; refusals between the two instances and against `artha_recovery_test`/`artha`/`artha_test`; existing containers unchanged; no leftover `artha-quality-pg-*` container.
- Runner suite `app-role-rls` (`quality-results/2026-12-08T09-44-39-237Z-efd10d/`): VERIFIED (9/9 checks) in `artha_test_9c993889558b23eb` (198 SQL files, 77 RLS tables, 77 policies) using `artha_app_6fe7b6cf04d3` (`NOSUPERUSER NOBYPASSRLS NOREPLICATION NOINHERIT`) with bootstrap owner credentials physically withheld from the verification process.
- Runner suite `integration` (`quality-results/2026-12-08T10-45-40-577Z-1dd4ee/`): VERIFIED all 54 committed integration suites (597/597 tests) serially in 15 bounded batches (`TZ=UTC`, `rls-enable` isolated at 3072 MB heap). Earlier `integration` without `TZ=UTC` failed only `golden-financial-fixture` (`2026-12-08T10-27-11-048Z-630533/`).
- Runner suite `api` (`quality-results/2026-12-08T09-54-07-690Z-16cb4b/`): FAILED (2/5 suites passed, 3/5 failed: `auth`, `transactions`, `payees` due to pre-existing test drift).
- Runner suite `browser` against `artha-hardening-disposable` (`http://127.0.0.1:13001`, `RLS_MODE=enforce`): initial run timed out at 30m and was recorded BLOCKED (`2026-12-08T09-56-50-377Z-eac863/`, 194/209 passed); re-run with 45m timeout VERIFIED (`2026-12-08T10-55-20-152Z-071a9a/`, 208 expected + 1 flaky retry pass = 209 passed, 0 failed, Chromium only).
- Prior 2026-12-07 runs (`integration-financial` `2026-12-07T13-31-55-180Z-dc8345/`, `integration-rls` `2026-12-07T13-33-15-551Z-96c864/`) remain preserved.

## Limits

The 54 `integration` suites and the `api` DB suites connect as the disposable database owner because their helpers synchronise entities and drop the schema; **existing superuser-backed suites do NOT prove application-role behavior**. Application-role enforcement is proven only by `app-role-rls`, `quality-pg.integration.test.mjs`, `rls-enforcement`/`runtime-role`, and the `artha-hardening-disposable` stack running with `RLS_MODE=enforce` and `artha_app`. A cleanup failure is reported as BLOCKED rather than hidden. All runs above were on a dirty worktree, so the runner exits `1` and the release gate remains `BLOCKED`.

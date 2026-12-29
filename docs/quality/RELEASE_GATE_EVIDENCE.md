# Release gate evidence (this worktree)

Every row cites the run directory under `quality-results/`. A run is evidence
only for the suites it actually executed; a `BLOCKED` row is not a pass.

Checkout for all runs: `e5c88944c93d2fae40ba05c853dd947b1769dc66` on
`release/artha-private-v1`, **dirty** (owner work carried in the worktree), so
every run reports `CHECKOUT_NOT_CLEAN` and the release gate stays `BLOCKED` by
design. A clean, reviewed revision is required for a release verdict.

| Suite | Run | Result | Detail |
|---|---|---|---|
| docs-manifests | 2026-12-10T15-53-13-263Z-600539 | VERIFIED | exit 0 |
| migration-prefixes | same | VERIFIED | exit 0 |
| env-docs | same | VERIFIED | exit 0 |
| quality-pg | same | VERIFIED | exit 0 (fake-driver safety tests) |
| ci-trigger | same | VERIFIED | exit 0 |
| private-v1-compose | same | VERIFIED | exit 0 (3 static Compose contracts) |
| browser-stack-config | 2026-12-10T16-20-12-367Z-998a17 | VERIFIED | 5/5 generated-stack contracts |
| backup-recovery | 2026-12-10T15-53-21-291Z-2273e9 | VERIFIED | encrypted dump → independent instance, ledger + 9/9 RLS; **PARTIAL scope** |
| app-role-rls | 2026-12-10T16-00-50-531Z-be4516 | VERIFIED | 9/9 checks, 198 migrations, 77 RLS tables/policies, NOBYPASSRLS role |
| production-image | 2026-12-10T17-07-51-874Z-7a449d | VERIFIED | 14/14: builds, non-root uid 1001, OCI revision, `/health/ready` 200 as app role, `/login` 200 |
| api | 2026-12-10T19-23-30-028Z-ed4a58 | VERIFIED | 5/5 suites, 62/62 tests; `api-report.json` in the run directory |
| integration-financial | 2026-12-10T20-02-42-434Z-6bab0d | VERIFIED | 8/8 suites, 53/53 tests, including golden ledger fixture, ordinary-cash summary and ordinary endpoints |
| integration-rls | 2026-12-10T19-51-50-038Z-9f1d20 | VERIFIED | 4/4 suites, 93/93 tests |
| integration | 2026-12-10T20-16-07-720Z-0a5308 | VERIFIED | 54/54 suites, 598/598 tests across 15 bounded batches |
| frontend-unit | 2026-12-10T21-25-30-549Z-6e941e | VERIFIED | 885/885 files, 16,819/16,819 tests, 0 unhandled errors |
| quality-runner (self-test) | `node --test scripts/quality-runner.test.mjs` | 70/70 | gate, allowlists, isolation, evidence |
| browser-stack-config (self-test) | `node --test scripts/lib/browser-stack.test.mjs` | 5/5 | generated stack contract |

## Pending / blocked in this environment

| Suite | State | Why |
|---|---|---|
| backend-unit | FAILED (1 timeout) — not a pass | Three full runs on this 2-CPU host, 675 suites / 16,720 tests each. Run `2026-12-10T23-36-58-094Z-7c27ab`: 16,718 passed, 2 failed, both caused by a corrupted shared jest transform cache (`SyntaxError: Unexpected identifier 'TABLE'` from `@jest/source-map`); both pass 14/14 after a cache clear. Run `2026-12-11T04-52-43-840Z-cde082` (fresh per-run cache, `--silent`): 16,719 passed, 1 failed — `notification-reminder-relation.spec.ts` exceeded the 5 s test timeout on the loaded host; it passes in isolation. An earlier run also exposed a real gap — `common.syntheticOnlyRestricted` missing from 18 locales — fixed (English fallback added); that spec now passes 248/248. The suite is not reported as passed. |
| browser | NOT RUN | Dual-engine run (210 tests × Chromium + Firefox) needs two production image builds first (~10 min) and roughly 60–90 min of test time on this host. It was not started because the author chose not to run it concurrently with the serialized backend unit suite (contract: one heavy suite at a time). Both engines discover 210 tests (`--list`). |

None of these are reported as passed.

## What a pass requires

On a clean, identified revision with the machine to itself:

```sh
npm run quality
```

The command exits 0 only when every registered suite verified and the release
gate is `READY`. Today the gate is additionally blocked by
`RELEASE_CHECK_EVIDENCE_PARTIAL` (backup/recovery is storage-level only) until
application export/restore, attachment recovery and an off-host copy are proven.

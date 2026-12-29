# Synthetic resource inventory and working-tree provenance

Observed 2026-12-07 on the Ubuntu VPS. **Nothing listed here was deleted, stopped or modified.** All contain synthetic data only; no owner financial data and no real workbook were present or used. Do not remove any item without explicit owner approval.

## Containers, volumes, networks

| Resource | Purpose | Depends on | Notes |
|---|---|---|---|
| `artha-final-synthetic-{frontend,backend,postgres}-1` | Source synthetic stack: API smoke, XLSX browser journey, financial reproduction, recovery source. Ports `127.0.0.1:3001` (UI), `127.0.0.1:3000` (API); PostgreSQL unpublished. | Volume `artha-final-synthetic_synthetic_pg`, network `artha-final-synthetic_e2e-network`, compose file in `/tmp/artha-synthetic-release-Y1C6gW` | Development-target images built from `15520e799`. Holds several synthetic users and accounts created by different tests (`POSTGRES_DB=artha`). Backend `RLS_MODE=off`, superuser DB role. Frontend exited (`OOMKilled: true, ExitCode: 0`) at `12:35:38Z` under host memory pressure and was restarted in place (`docker start`), returning to healthy (`200` on `/login`). |
| `artha-recovery-target-{frontend,backend,postgres}-1` | Independent restore target used by the recovery rehearsal. Ports `127.0.0.1:3003`/`3002`. | Volume `artha-recovery-target_synthetic_pg`, network `artha-recovery-target_e2e-network`, **images `artha-final-synthetic-{frontend,backend}:latest`** (do not remove those images) | Holds the restored synthetic rehearsal data (`POSTGRES_DB=artha`). |
| `artha-recovery-check-1796616763-3271024` | Disposable tmpfs PostgreSQL created for the earlier backup/restore integration run. Loopback `127.0.0.1:32795`. | None | Left running by that run (`POSTGRES_DB=artha_recovery_test`, `POSTGRES_USER=artha_recovery`); data is temporary. Not reused or deleted by any new test. |
| `artha-beta-accept-integration-pg` | Pre-existing integration PostgreSQL from earlier beta acceptance work (about two days old). Loopback `127.0.0.1:55439`. | Unknown | Provenance not established (`POSTGRES_DB=artha_test`, `POSTGRES_USER=artha_beta_accept`); entity-synchronised schema. Never used or deleted by the new provisioning module. |
| `artha-hardening-disposable-{frontend,backend,postgres}-1` | Hardening-closure disposable stack (`quality/hardening-disposable.compose.yml`). Ports `127.0.0.1:13001` (UI), `127.0.0.1:13000` (API), `127.0.0.1:15432` (PostgreSQL, loopback-only). | Volumes `artha-hardening-disposable_pgdata`, `artha-hardening-disposable_appdata`; network `artha-hardening-disposable_net`; images `artha-hardening-disposable-{frontend,backend}:closure` | Provisioned 2026-12-08 with `artha.stack.kind=hardening-disposable` labels, synthetic-only data, production-target images, `RLS_MODE=enforce`, `DATABASE_APP_USER=artha_app`. Bootstrap/migrations run as `artha_hardening_owner`; NestJS runtime connects as `artha_app`. Used for `browser` (209 Playwright tests) and `release-smoke.mjs`. |
| Volumes `artha-final-synthetic_synthetic_pg`, `artha-recovery-target_synthetic_pg` | PostgreSQL data for the two prior synthetic/recovery stacks | The prior stacks above | Unmodified and preserved. |
| Volumes `artha-hardening-disposable_pgdata`, `artha-hardening-disposable_appdata` | PostgreSQL and `/data` storage for the hardening disposable stack | `artha-hardening-disposable` | Owned exclusively by the hardening-closure stack (`artha.stack.kind=hardening-disposable`). |

Unrelated containers on this host (other products) were not inspected beyond listing and are out of scope.

## Files (private, may contain synthetic credentials)

`/tmp/artha-*` logs and fixtures, `/tmp/artha-recovery-run-eXhmb3/` (recovery evidence, mode 700), `/tmp/artha-xlsx-acceptance/`, `/tmp/artha-financial-defect-repro/` (its script creates new synthetic rows each time it runs), `/tmp/artha-design-audit*`. Preservation archives are in `/home/ubuntu/artha-preservation*`; they can contain secrets and must not be published.

## Working-tree provenance (recheck 2026-12-07)

Branch `release/artha-private-v1` at `e5c88944c93d2fae40ba05c853dd947b1769dc66`; the five commits above `15520e799` are unchanged. Index empty, no stashes. A private copy of the original 23 uncommitted paths was taken to `/home/ubuntu/artha-preservation/uncommitted-20261207T114547Z` (tar, binary patch, SHA-256 sums) before further work; six additional release-hardening test/runner/doc files were created afterward (29 uncommitted paths total, plus git-ignored `quality-results/`).

| Path | Provenance |
|---|---|
| `.commandcode/`, `.ignore` | Unknown provenance: local tool configuration (agent harness and code-search indexing). Untouched. |
| `.gitignore`, `package.json` | Agent-created release implementation (small additions: `quality-results/` ignore, `quality` scripts) in files owned by the repository. |
| `README.md` | Agent-created documentation fix (lists the existing `docker-compose.yml`). |
| `docs/final-release/*.md` (new and the modified `RELEASE_REPORT.md`) | Agent-created release documentation. |
| `docs/quality/` | Agent-created. |
| `quality/` (registry, report viewer) | Agent-created release implementation. |
| `scripts/lib/quality-*.mjs`, `scripts/quality-runner*.mjs`, `scripts/ci-trigger.test.mjs` | Agent-created release implementation. |
| `.github/workflows/ci.yml` | Release implementation authorised by the owner: adds `release/**` to the push and pull-request triggers. |
| `quality-results/` | Generated artifacts (git-ignored). |

No path is known to be hand-written by the owner. None was staged, committed, reset, cleaned or rewritten.

# Private V1 acceptance matrix

Status at the 2026-12-10 execution checkpoint. `VERIFIED` applies only to the exact scope described. No release verdict is green.

| Gate | Status | Evidence or blocker |
|---|---|---|
| Original owner work and archives | VERIFIED | Prior checksum manifests and new source/refs archive verified; original checkout status compared against preserved inventory. |
| Clean, reviewed release revision and remote publication | BLOCKED | Implementation in isolated worktree on top of `e5c88944c93d2fae40ba05c853dd947b1769dc66`; no final commit was selected or published. |
| Ordinary summary and register fixtures | VERIFIED, focused | 7 ordinary calculation tests, 8 real HTTP ordinary-endpoint tests, 11 golden fixture tests, 8 Coach and 5 Anomaly integration tests passed on disposable PostgreSQL. See financial verification for scope. |
| Full REST/AI/MCP and user-journey consistency | BLOCKED | Focused unit and PostgreSQL evidence is not a complete adapter and browser parity run. |
| Frontend unit tests | VERIFIED on the integration worktree | 16,819/16,819 tests, 885 files (`2026-12-10T21-25-30-549Z-6e941e`); frontend type-check passed separately. |
| Backend unit tests | FAILED | 16,719/16,720 (`2026-12-11T04-52-43-840Z-cde082`); notification-reminder relation test timed out under load. Isolated test passed; full serial retry BLOCKED by the suite timeout (`2026-12-11T07-49-47-511Z-b03463`). |
| Backend security-boundary tests | VERIFIED, focused | 139 targeted Jest tests covering the synthetic guard and adjacent provider, relay and MCP behavior. |
| PostgreSQL migration replay | VERIFIED, synthetic | 198 migrations replayed on the independent recovery source; production-image migration remains unverified. |
| Restricted-role RLS | VERIFIED, synthetic | 9/9 checks on separate restored PostgreSQL server. Production role, private connectivity and jobs require deployed verification. |
| Legacy API suites | VERIFIED on the integration worktree | 5/5 suites, 62/62 tests against disposable PostgreSQL; scoped runs `2026-12-10T15-51-17-150Z-801f25` and `2026-12-10T15-59-44-639Z-717ca5`. Not evidence for a final clean SHA. |
| Whole integration suite | VERIFIED on the integration worktree | 598/598 tests in 54 suites (`2026-12-10T20-16-07-720Z-0a5308`); financial subset 53/53 (`2026-12-10T20-02-42-434Z-6bab0d`); RLS subset 93/93 (`2026-12-10T19-51-50-038Z-9f1d20`). Not a clean release SHA. |
| Chromium | FAILED | Run `2026-12-11T11-02-06-209Z-875148`: 200 passed (including ordinary dashboard and drill-down), nine synthetic import tests failed, one security-detail test passed on retry. Fixture imports are now enabled only in the disposable browser stack; the private deployment overlay still blocks them. Retry running. |
| Firefox | BLOCKED | Run `2026-12-11T11-02-06-209Z-875148` launched zero tests because the container tried to execute the host Node path. Container-local Node and the mounted evidence directory passed a write probe. Retry running; no application verdict yet. |
| Production Compose contract | VERIFIED, static | `node --test scripts/private-v1-compose.test.mjs`; no published ports, migration ordering, runtime credential separation, explicit tunnel activation and dedicated storage in rendered configuration (4/4). |
| Local production targets and API smoke | VERIFIED, dirty worktree only | 14/14 production checks, including two non-root images and enforced-RLS readiness; 12/12 synthetic API smoke assertions, including tenant isolation and import denial. |
| Immutable release images, reproducibility and scans | BLOCKED | No reviewed clean revision, registry app digests, or scanner verdict for a candidate. |
| Cloudflare, Access, HTTPS and no direct origin access | BLOCKED | Intended hostname and Access audience/allowlist not confirmed; no Artha deployment. |
| Backup and restore | VERIFIED locally, BLOCKED for production | Two independent local production-image runs passed 32/32 each, restoring ciphertext to separate database and attachment storage and verifying login, attachment integrity and tenant isolation. No off-host destination, retention or backup alerts verified. |
| Monitoring, alert delivery and rollback | BLOCKED | No production service, backup destination, alerts or known-good version verified. |
| CI/CD and full release gate | BLOCKED | No passing full run for a clean release SHA, and no verified GitHub publication pipeline for Private V1. |
| Real-data isolation | VERIFIED, execution scope | No real workbook read, copied or imported. Mac-only boundary remains in force. Synthetic-only guard is not a manual-entry validator. |

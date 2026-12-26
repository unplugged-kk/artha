# Private V1 release report

Decision at the 2026-12-10 execution checkpoint: **NO-GO for go-live and NO-GO for real data.** Implementation and evidence are in the isolated `work/artha-private-v1-execution` worktree. The original `release/artha-private-v1` owner checkout remains unchanged.

| Question | Answer |
|---|---|
| Is Artha live on Cloudflare? What is its URL? | No. No Artha hostname has been confirmed or published in this execution. |
| Is it private behind authentication? | No deployment to verify. The design requires Cloudflare Access, connector-side application token validation and independent app authentication. |
| Which Cloudflare services are in use? | None verified for Artha. Selected design uses DNS, TLS, Tunnel and Access on an existing account; R2 is not selected or configured. |
| Where does PostgreSQL run? | In disposable local servers for rehearsals. Production design puts PostgreSQL on the VPS on an internal Compose network, with the runtime account separate from migrations. |
| Where are backups stored? | Rehearsal ciphertext is local in a private synthetic evidence directory. An encrypted off-host production destination is not yet configured or verified. |
| What SHA is deployed? | None. Base inspected: `e5c88944c93d2fae40ba05c853dd947b1769dc66`. |
| Which checks passed? | Focused frontend 142/142 across dashboard, category and payee, plus 130/130 report tests; 62/62 legacy API tests on disposable PostgreSQL; focused backend boundaries 139/139; Compose contract 4/4; encrypted synthetic PostgreSQL restore with 9/9 role checks. Firefox launch verified only. See the acceptance matrix for scope. |
| What failed or remains blocked? | Native Firefox installation on Ubuntu 26.04 arm64 failed; the Noble container is a working browser alternative. Full release gate, reviewed clean SHA, end-to-end validation and production deployment are not verified. |
| Was recovery tested? | Yes, locally with synthetic data. Two independent production-image rehearsals each passed 32/32 checks, including restored login, byte-identical attachment download and tenant isolation. Off-host production recovery remains blocked. |
| Can it roll back? | No production rollback was verified. Before the first deployment, the safe fallback is leaving the dedicated connector stopped and preserving volumes. |
| Was real data imported? Is the workbook boundary preserved? | No real data imported by this execution. No workbook inspection, upload or transfer. `DEC -2026.xlsx` remains out of scope on the Mac. |

## Full-suite checkpoint, 2026-12-11

- Frontend unit passed 16,819/16,819 across 885 files (`2026-12-10T21-25-30-549Z-6e941e`). PostgreSQL integration passed 598/598 across 54 suites (`2026-12-10T20-16-07-720Z-0a5308`). Financial and RLS subsets passed 53/53 and 93/93 respectively. These results were obtained from the integration worktree, not a frozen release commit.
- Full backend unit failed 1 of 16,720 tests (`2026-12-11T04-52-43-840Z-cde082`). The notification-reminder relation test timed out under load and passed alone. The serial backend retry was BLOCKED by its 180-minute timeout (`2026-12-11T07-49-47-511Z-b03463`). The dual-browser runner FAILED before launching either engine because Docker Compose rejected the generated YAML (`2026-12-11T10-49-47-695Z-dbebb5`). Fixed the indentation, added a regression that runs `docker compose config`, and started a browser retry. No browser verdict yet.
- All 13 required checks have executable suite mappings. Per-run verdicts are under `quality-results/`; partial backup coverage still blocks release, and no full run on a clean source revision is verified.

## Commands and evidence

- Focused frontend Vitest with `TZ=UTC` and `--maxWorkers=1`: 142 tests passed across dashboard, transaction widgets, category/payee cards and pages, and transaction API client; 130 report component and API client tests passed separately. The focused runs use controlled API responses. Evidence: `ordinary-frontend-all.log` and `ordinary-report-ui.log`.
- Scoped `npm run quality -- api`: 5/5 suites and 62/62 tests passed on disposable PostgreSQL in runs `2026-12-10T15-51-17-150Z-801f25` and `2026-12-10T15-59-44-639Z-717ca5`. The runner returned nonzero because the worktree is dirty. These runs do not establish a final clean release result.
- `node scripts/check-docs-manifests.mjs` passed. A branch-specific GitHub Actions acceptance workflow was added; it has not run on GitHub and does not publish or deploy.
- Focused disposable-PostgreSQL suites passed 7 ordinary calculation tests, 8 HTTP endpoint tests, 11 golden fixture tests, 8 Coach tests and 5 Anomaly tests. The broader touched backend unit sweep passed 3,835 tests in 135 suites. This is not the full backend unit or integration gate. See the financial verification for tested amounts and exclusions.
- Local production-image checks passed 14/14, and synthetic API smoke passed 12/12 against the built backend with enforced RLS. Verification used a dirty-worktree build; neither local image ID is a release digest. Evidence: `scoped-production/production-image-scoped.json` and `scoped-production/smoke-result.json`.
- Backend `TZ=UTC npm run test:unit -- --runInBand --runTestsByPath src/common/guards/synthetic-only.guard.spec.ts src/ai/ai-provider.factory.spec.ts src/ai/relay/ai-relay.service.spec.ts src/mcp/mcp-http.controller.spec.ts`: 4 suites, 139 tests passed. Pseudo-locale freshness check passed.
- `node --test scripts/private-v1-compose.test.mjs`: 4 contract checks passed on Docker Compose 2.40.3, including explicit activation of the tunnel profile and required dedicated storage. No services launched through this Compose file.
- `TZ=UTC timeout 10m node scripts/private-v1-pg-recovery.mjs`: pass, 15:45:38Z to 15:46:16Z, with separate PostgreSQL servers, 198 migrations on source and enforced RLS assertions on target.
- Logs and source preservation: `~/artha-preservation/resume-20261210T152637Z-gxnBY5`. No secret values or raw resolved Compose files are needed to read these results.

See `FINAL_ACCEPTANCE_MATRIX.md`, `CLOUDFLARE_ARCHITECTURE.md`, `PRODUCTION_DEPLOYMENT_RUNBOOK.md`, `DISASTER_RECOVERY_RUNBOOK.md`, `SECURITY_REVIEW.md`, `FINANCIAL_VERIFICATION.md`, `RELEASE_ARTIFACT_MANIFEST.md` and `KNOWN_LIMITATIONS.md`. The prior integration and Chromium counts in `RELEASE_REPORT.md` are historical evidence only.

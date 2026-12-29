# UI/UX audit report - interim

**Verdict: PARTIALLY VALIDATED.** Supervised personal beta: **FAIL**. This is an interim report, not a release approval. Evidence through 19 November 2026. Do not enter real financial data in this disposable instance.

## Functional browser verification

154 existing Playwright tests passed in four serial Chromium batches with one worker and zero retries. Logs: `artifacts/ui-ux/core-tests.log`, `module-tests.log`, `extra-tests.log`, `more-tests.log`. The tests cover authentication, account and transaction forms, selected investment and budget screens, settings, reports, QIF duplicate handling, mixed-account synthetic XLSX import and navigation. Some use API-seeded data or controlled responses. They do not establish all routes, all states, complete cross-module accounting journeys, or live market-data behavior.

All 154 ran against the original production-shaped image, **before** the current fixes. The isolated builder produced updated images and the candidate deployment smoke passed, but final Playwright regression has not yet run. The development-frontend checks below are not a substitute for that regression.

## Visual and responsive

Captured dashboard, accounts, transactions, investments, reports and settings at all nine requested viewports (54 screenshots). Document-level overflow was zero in each capture. Reviewed the initial viewport of all six baseline routes at 320x720 and 1440x900 (`artifacts/ui-ux/responsive/review-mobile.png` and `review-desktop.png`), plus the changed dashboard at 320px. The baseline 320px notification-permission message takes about 100px on five routes in this session; the Investments account selector ellipsizes its default label. The data-empty desktop views do not exercise populated tables or charts. Other sizes, below-fold areas, dialogs and interaction states remain unreviewed.

## Accessibility and fixes

The reports search now has a visible associated label; the timezone combobox now associates its visible label with its input; three exchange-priority inputs have distinct accessible names. Dashboard titles now wrap rather than use ellipsis. The focused UI unit suites passed 227/227 and targeted ESLint passed. Focused Chromium assertions and before/after screenshots were obtained with the modified local Next.js development frontend on port 3402, using a test-only Origin-adapting local proxy to the real disposable backend. The proxy alters request Origin and means this is not a normal end-to-end production configuration. The settings exchange priority inputs have accessible names but not individual visible labels.

No axe scan, contrast audit, full keyboard review, screen-reader review or complete error-state coverage has been completed. There is no WCAG compliance claim. See `docs/qa/ui-ux-accessibility-report.md` and `ui-ux-defect-register.md`.

## Deployment build and gates

Dory reported 2 vCPUs, 5.77 GiB of RAM, about 1.34 GiB available at sampling, and no swap. The single-service Turbopack build and single-stage Webpack diagnostic (`NODE_OPTIONS=--max-old-space-size=2048`, with type checking enabled) both failed during optimized build with `ResourceExhausted: cannot allocate memory`. The Webpack attempt used the cached npm dependency layer; the error was not a package-install or disk-space failure. Its complete log is `artifacts/ui-ux/typed-webpack-build.log`. A 2 GiB Node old-space setting is not a cap on native or total build memory. Successful Linux build peak is unknown. Retry the normal Dockerfile on an isolated Linux ARM64 builder with at least 8 GiB available as a starting allocation, measure peak memory, then run the exact image on a separate synthetic Compose project with the configured origin. No global Docker settings or unrelated services were changed. Phase 2 installed Lima and started provisioning a separate 10 GiB ARM64 VM named `artha-qa-builder`, without host mounts. The normal frontend and backend Dockerfile builds are queued sequentially in that job, with one-second guest memory samples during the frontend build. Both normal production Dockerfiles built successfully in the isolated 10 GiB ARM64 Lima builder (`artifacts/ui-ux/remediation-lima-build.log`): frontend 137.10 seconds with Next.js TypeScript verification, backend 101.74 seconds. Frontend image `sha256:d5d04c9001b9ed6a987d2060fd45c0c9183dff61f91cd4c9847ed25ef3ce108f`; backend image `sha256:bba8da74cea560b74b9b0c5cdc69bc05af2ca4b727a23264158d15ad1ee8206c`. One-second guest samples reached a minimum 5.75 GiB available with no swap, about 3.93 GiB unavailable out of 9.68 GiB guest-visible RAM. This is a host-wide sampled footprint, not the build's exact peak RSS. The exact-image Compose smoke passed at `http://localhost:3404` using project `artha-qa-phase2`, separate synthetic volumes, and the normal configured origin. All three containers were healthy after recreation. The synthetic INR balance persisted at ₹666.91, the transaction edit and deletion persisted, and ordinary cross-user isolation and anonymous rejection held. Evidence: `artifacts/ui-ux/remediation-compose-smoke.log`. This was API-level validation with `RLS_MODE=off`, not a browser or RLS sign-off. Do not use the earlier Origin proxy as candidate evidence.

The current macOS checkout completed frontend lint, a production Next.js build with type checking enabled, and standalone `tsc --noEmit`. Logs: `artifacts/ui-ux/remediation-frontend-lint.log`, `remediation-host-build.log`, `remediation-frontend-typecheck.log`. This is not Linux image or deployment evidence. The full frontend unit rerun passed: 16,818 tests across 884 files (`artifacts/ui-ux/remediation-frontend-unit.log`).

An earlier backend integration log (`.gate-logs/be-int.log`) records 51 suites and 561 passing tests. It predates this remediation and does not include the security worktree fixes or validate a deployed candidate. The earlier full backend unit run reported 16,662 passes and one failure: a global filesystem spy supplied fake SQL to Jest while Jest was loading code and source maps. Narrowed the fake to `schema.sql`; the affected suite passed 13/13.

Phase 2: backend `npm run typecheck` and `npm run build` passed. Migration lint and its 32 tests passed (`artifacts/ui-ux/remediation-migration-lint.log`). The full macOS unit rerun under the host defaults finished with 16,625 passes and 38 failures across seven suites involving date calculations and backup paths (`remediation-backend-unit.log`). A diagnostic rerun of those seven suites plus `db-init` passed 571/571 with `TZ=UTC` and a canonical `/private/tmp` directory (`remediation-backend-env.log`). The full rerun under those same explicit settings passed 16,663/16,663 tests across 671 suites (`artifacts/ui-ux/remediation-backend-unit-parity.log`, exit 0); no assertions were weakened. The macOS host-default failures remain recorded above.

Against fresh, disposable synthetic PostgreSQL 16, the current checkout passed 561/561 integration tests across 51 suites (`remediation-integration-current.log`). The separate security worktree passed 21/21 in the focused backup/restore integration suite (`remediation-integration-security.log`). That focused result is not a security sign-off for an integrated image.

## Release-critical verdicts

- Frontend: **PASS** for host lint, build, type checking and unit tests; see deployment and E2E separately.
- Backend: **PASS** for the host build and type check; see unit and integration gates separately.
- Database: **PASS** for candidate startup and synthetic API persistence after container recreation; source migration lint passed. RLS enforcement was not tested in this configuration.
- Unit tests: **PASS** in the verified environments - frontend 16,818/16,818 on macOS; backend 16,663/16,663 on macOS with `TZ=UTC` and a canonical `/private/tmp` directory. The backend run with host defaults failed.
- Integration tests: **PASS** for the current checkout (561/561) and the separately scoped security-worktree backup/restore suite (21/21). No combined candidate validation.
- E2E: **BLOCKED** on the exact candidate image.
- UI/UX: **BLOCKED** - scoped improvements verified; candidate and remaining states unverified.
- Accessibility: **BLOCKED** - labels verified narrowly; screen-reader, keyboard and contrast coverage incomplete.
- Docker deployment: **PASS** for the exact updated images in local disposable Compose, including readiness and API persistence after recreation. Browser and beta gates remain separate. Port 3401 still serves the old image.
- Functional correctness: **BLOCKED** - previous Chromium results do not validate a new candidate.
- Financial-data integrity: **NOT TESTED** on an integrated candidate - outstanding fixes and cross-module journeys are not signed off.
- Security: **NOT TESTED** on an integrated candidate - prior findings remain open in the running image.
- Regression: **BLOCKED** - all 154 must run against the updated Docker image.
- Overall supervised personal beta: **FAIL** - release-critical evidence missing. Auth0 implementation remains a separate change set.

## Release questions

1. Login/navigation: verified in selected Chromium tests on the earlier image, not every route or browser.
2. Everyday finance: individual synthetic account and transaction tests pass; full cross-module journeys and independent accounting checks are incomplete.
3. Financial displays: not comprehensively verified; the previous financial audit identified serious suspected defects that are not included in the running image's fixes.
4. Mobile: limited tests and one visual review; not fully verified.
5. Loading/error: two controlled error tests passed; all modules and failure states were not checked.
6. Accessibility: focused labels verified; broader critical issues cannot be ruled out.
7. Blockers: updated production image has not built or passed regression, visual/accessibility review incomplete, and prior security/financial findings remain unresolved on the tested image.
8. Supervised personal beta: **not recommended** until those blockers are resolved and independently verified.

No score is assigned: incomplete coverage would make a numeric rating misleading. No real financial information was intentionally entered; the instance already contained prior synthetic test data and was not reset. No deployment, merge or push was performed as part of this audit.

## Candidate regression, 19 November 2026 (this iteration)

**Environment:** fresh Compose project `artha-qa-final` on `http://localhost:3405`, fresh Postgres volume, production `NODE_ENV`, `RLS_MODE=off`, `RATE_LIMIT_MAX=100000` (test-only override; the browser suite registers hundreds of users). Frontend `artha-frontend:qa-phase2` (sha256:d5d04c9001b9...). Backend first the candidate image `artha-backend:qa-phase2` (sha256:bba8da74cea5...), then `artha-backend:qa-phase2fix` after the fix below.

**Result:** `CI=1 BASE_URL=http://localhost:3405 npx playwright test --project=chromium --workers=1 --retries=0 --reporter=list` - **209 passed, 0 failed (5.9 min)**. Log: `artifacts/ui-ux/candidate-regression-final.log`. Backend restart count 0 for the whole run.

**Defect found and fixed - production 2FA login crashed the backend.** In production `NODE_ENV` (the candidate image), a login for a 2FA-enabled user returned 201 and then the process exited with `ERR_INTERNAL_ASSERTION` in `ServerResponse.detachSocket` (Node 24.22.3). Reproduced with one curl `POST /api/v1/auth/login`: restart count 5 -> 6. The existing guard in `backend/src/main.ts` ignored exactly this assertion but was disabled when `NODE_ENV === "production"`. The browser failure (`security.spec.ts` "disables 2FA from settings") was collateral: the crash gave the next registration a 502.

**Fix:** `backend/src/main.ts` installs the same targeted `uncaughtException` handler in every environment (still exits on any other uncaught error). No other behaviour changed. `tsc --noEmit` and Prettier pass. Rebuilt `artha-backend:qa-phase2fix` (sha256:5d2c5fdfbf1d...) and re-ran: the curl repro leaves restart count 0, `security.spec.ts` passes 6/6, and the full suite passes 209/209. The fix is uncommitted in this worktree.

**Reused smoke database:** on the earlier `artha-qa-phase2` stack, `admin.spec.ts` and `backup.spec.ts` failed because the smoke test's `smoke-alice-*` was the first user and therefore the only admin; `e2e-admin` was a plain user. Promoting it made both pass. That was an environment artifact of reusing the smoke database and is not a product defect; the fresh 3405 stack has no such issue.

**CI on `main` (`44286945022`) and on `ef6bfbf69` (`44268311726`):** four gates are red and are not beta-specific: NPM Audit (frontend lockfile at that SHA), License Compliance (`argparse@3.0.4`, PSF-2.0, via `@nestjs/swagger` -> `js-yaml@5.5.0`, not in the allowlist), Bearer Security Scan (8 findings; the two highs are in `e2e/helpers/xlsx-fixture.ts` and `scripts/`), and E2E shard 3/4 (Firefox navigation/rate-limit tests). The regenerated lockfile in this worktree reports 0 frontend vulnerabilities and only 3 moderate backend advisories.

**Still open:** RLS enforcement (`RLS_MODE=enforce`), independently computed financial journeys, accessibility (axe, keyboard, screen reader, contrast), physical devices, and the owner items in `docs/release/STATUS.md`. This regression does not change the beta verdict on its own.

## Root cause of the 2FA crash, 19 November 2026 (correction)

Independent review of the `main.ts` guard found the likely trigger in app code: a `@Res()` handler that **returns the Express `Response` object** (`return res.json(...)`). Nest ignores the return value for sending, but the global `ClassSerializerInterceptor` (`app.module.ts:197`) still serialises it, walking a live `ServerResponse` after `res.json()` has finished the response. The normal login path uses a bare `res.json(...)` and never crashed; only the early returns did. The guard was hiding this.

Applied (uncommitted):
- `backend/src/auth/auth.controller.ts`: `register` (`verificationRequired`), `login` (`requires2FA`, `emailNotVerified`) now call `res.json(...)` then `return;`.
- `backend/src/push/push-chart.controller.ts`: the HEAD `res.status(405).end()` and `res.send(png)` no longer return the response.
- `backend/src/main.ts`: the targeted guard stays installed in every environment as defence in depth, but now logs `Ignored ERR_INTERNAL_ASSERTION in detachSocket` instead of returning silently.

Evidence that the cause is fixed, not merely suppressed: the curl repro (2FA login, production `NODE_ENV`) returns 201, the backend restart count stays 0, and **the guard does not fire** (0 warnings in the log). Backend unit specs for the two controllers: 111/111 passed. Typecheck and Prettier pass.

Final image `artha-backend:qa-phase2final` (`sha256:967fbc688b8a`), frontend unchanged `artha-frontend:qa-phase2`. Full Chromium suite on the fresh `artha-qa-final` stack (3405): **209 passed, 0 failed (11.7 min)**, backend restart count 0, guard warnings 0. Log: `artifacts/ui-ux/candidate-regression-final2.log`.

## RLS_MODE=enforce run, 19 November 2026

Fresh Compose project `artha-qa-rls` on `http://localhost:3406`, fresh Postgres volume, `RLS_MODE=enforce`, generated `DATABASE_APP_PASSWORD`, `RATE_LIMIT_MAX=100000`, backend `artha-backend:qa-phase2fix` (guard-only fix; the controller fix postdates this run), frontend `artha-frontend:qa-phase2`.

Startup proved the mode was live: `Ensured runtime role 'artha_app'` and `RLS_MODE=enforce verified: connected as "artha_app" (no SUPERUSER, no BYPASSRLS, owns neither the database nor any policied table).`

Result: **206 passed, 3 failed (10.6 min)**. Log: `artifacts/ui-ux/candidate-rls-regression.log`.

- **Deterministic:** `joint-accounts.spec.ts:23` - after the owner revokes a joint grant, the grantee reads its own transfer row and expects `linkedTransaction.account.name === "Hidden account"`; it gets `undefined`. Cause: migrations 132/134 grant the delegate read arm only while a delegation is active. After revoke, the owner's transaction row is RLS-invisible, so the masking interceptor has no counterpart to stub. This is a functional regression under `enforce`, not a data leak (hiding more is the safe direction). Reproduced alone; 1/1 failed.
- **Order-dependent:** `budgets.spec.ts:29` (budget actuals) and `delegation.spec.ts:85` (cross-owner transfer after unshare) failed in the full run and both passed when rerun in isolation. Repeated runs are needed to separate timing from a real enforce-mode defect.
- The suite was not rerun under `enforce` with the controller fix; that fix does not touch RLS code.

The `enforce` stack, the `artha-qa-final` stack (3405) and the earlier `artha-qa-phase2` stack (3404) were left running.

### Follow-up: exhaustive sweep and regression test (same iteration)

The reviewer's `return res...` pattern was swept over all of `backend/src`: **0 remaining** (`grep -rnE 'return +(res|response)\.' backend/src --include=*.ts`). The only hit was `ollama.provider.ts:718`, a fetch `Response.ok` boolean, not an Express response.

Regression protection added in `backend/src/auth/auth.controller.spec.ts` (2FA branch): `res.json` now returns the response, as Express does, and the test asserts `login()` resolves to `undefined`. The old `return res.json(...)` would fail this assertion. Controllers specs: 111/111 pass. This test change postdates the `qa-phase2final` image, which therefore does not include it (tests do not ship in the image).

## RLS enforcement follow-up: masking gap fixed, 19 November 2026

`transfer-mask.util.ts` now recognises a transfer whose counterpart RLS removed from the result (`linkedTransactionId` present, `linkedTransaction` null) as needing masking, and stubs it as `{ id: linkedTransactionId, account: { name: "Hidden account" } }` with the payee rewritten to match. This is the same stub the interceptor already produced when the row was visible; no RLS policy was widened and no system-context read was added. It closes the deterministic `joint-accounts.spec.ts:23` failure under `RLS_MODE=enforce` (2/2 pass on `artha-backend:qa-rlsfix`).

TOTP E2E flake: `security.spec.ts` generated codes with `otplib` defaults while the backend verifies with `window: 0`, so a code generated in the last seconds of a 30s step could expire in flight (one 400 "Invalid verification code" in the 208/209 run). `e2e/helpers/totp.ts` is now async and waits for a fresh step when under 3s remain; the backend window is unchanged. `security.spec.ts` passed 6/6 in three consecutive runs.

RLS `enforce` evidence: 208/209 on `artha-backend:qa-rlsfix` with the TOTP flake as the only failure (`candidate-rls-regression2.log`). Later full reruns were aborted by host infrastructure stalls (the background monitor lost capture once; with host load ~10, two tests hung for 7.9 and 12.8 min in teardown, then passed in 4.2s and 1.9s when run alone). So the clean 209/209 under `enforce` is still outstanding, but every individual failure has passed in isolation after the fixes.

Backend unit specs for the mask utility and interceptor: 16/16 and 4/4. Typecheck and Prettier pass.

# Artha v1 — release baseline

Recorded 2026-12-07 04:17 UTC; amended 2026-12-07 04:19 UTC and again after that
(see the timestamp on each amended statement). Read-only inspection of the live remote, the local
checkouts and CI. No commit, merge, reset, clean or force-push was performed; no
existing container, volume or database was modified or deleted.

Status vocabulary used in this directory: **VERIFIED** (executed, result
observed) · **CODE VERIFIED** (read in source, not executed) · **PARTIALLY
VERIFIED** (some layers executed) · **FAILED** · **BLOCKED** (prerequisite
missing) · **DEFERRED**.

## 1. Remote state

| Fact | Value | How observed |
|---|---|---|
| Repository | `unplugged-kk/artha`, public, default branch `main` | `gh repo view` |
| `main` | `ef58487e52149cd6a5358c0212b5dce0df590a6a`, 2026-11-18 16:06 +0530 | `git rev-parse origin/main` |
| Branch protection on `main` | none — API returns 404 "Branch not protected" | `gh api repos/unplugged-kk/artha/branches/main/protection` |
| Release tags | none, local or remote | `git tag`, `git ls-remote --tags` |
| Release branches | `release/personal-beta-2026-11-2x`, `release/personal-beta-2026-11-22`, `release/local-e2e-2026-11-18` | `git branch -r` |

"Required checks and reviews" are a convention here, not an enforced gate, because
the branch is unprotected.

## 2. Selected release candidate

**`release/personal-beta-2026-11-2x` @ `15520e7997086acd13c041beff38e09313f111ac`**
("merge: Auth0 integration", 2026-11-22 13:21 +0530), tracking
`origin/release/personal-beta-2026-11-2x` and in sync with it.

* Divergence: **30 ahead, 0 behind** `origin/main` (`git rev-list --left-right --count origin/main...HEAD` → `0	30`).
* Contains both PR heads — `a4a60b3518ade4642f42533b1ef4612f0d5cbbfb` (PR #42) and
  `d0bc18095b51615bc349a5e5f2bccec2922ec171` (PR #43) — plus owner commits with no
  other home, including the financial-integrity merges (`12b4654af`), security
  hardening (`2021bb1a9`) and timezone work (`703866b12`).
* It is **not a clean release artifact**: one required test patch is uncommitted
  (§4), and the SHA has never been built or tested by CI (§3).

Why this branch and not `main`: `main` is 30 commits behind and lacks every
financial/security fix the gates below depend on. Why not a merge of both PRs into
`main`: neither PR's own checks are green, and merging #42 to `main` would ship
an untested-by-owner authentication path (§5).

## 3. CI status — the candidate has never run

`.github/workflows/ci.yml:3-7` triggers on `push` and `pull_request` to
`main`/`develop` only. Observed:

* `gh run list --branch release/personal-beta-2026-11-2x` → no runs.
* `gh run list --commit 15520e7997086acd13c041beff38e09313f111ac` → no runs.

So every "CI green" claim about the candidate is **BLOCKED**, not passing. The
latest `CI Pipeline` on `main` (run `44286945022`) is a **failure**; its failing
jobs are NPM Audit, Bearer Security Scan, License Compliance (backend) and
E2E Tests (shard 3/4).

## 4. Local worktrees and uncommitted work (preserved, untouched)

| Path | Branch | HEAD | Ahead/behind `origin/main` | Working tree |
|---|---|---|---|---|
| `/home/ubuntu/git/artha` | `release/personal-beta-2026-11-2x` | `15520e799` | 30 / 0 | modified + untracked (below) |
| `/home/ubuntu/git/artha-design` | `work/artha-design-system` | `7ed50e1bd` | 98 / 0 | clean |
| `/home/ubuntu/git/artha-productization` | `work/productization-mvp` | `2a2c588fa` | 16 / 0 | clean |

`../artha-auth0` does not exist on this host; the Auth0 work lives on
`feat/auth0-integration` and in the candidate. The mission's expected path
`/Users/kishore/git/artha` is the owner's Mac; this host is Linux and its checkout
is `/home/ubuntu/git/artha`. No stashes in any checkout.

Uncommitted changes in the main checkout, all preserved as found:

| Path | Change | Consequence |
|---|---|---|
| `backend/test/integration/oidc-identities.integration.spec.ts` | +15/−17: adds `withSystemContext` + an `attachFromCallback()` helper and routes all 11 `identities.attach(...)` sites through it | Required for the OIDC integration suite to pass; uncommitted and unpushed, so the candidate SHA still carries the red version |
| `frontend/package.json`, `frontend/package-lock.json` | `dompurify` override `^3.4.13` → `^3.5.1` (installed tree resolves to **3.5.1**, lock entry `:5694`) | Now verified: `npm audit --omit=dev --audit-level=high` → **found 0 vulnerabilities, exit 0**; `next build` → ✓ Compiled successfully in 7.3 min. Clearing the advisory required this override, and it is still **uncommitted** |
| `backend/src/net-worth/net-worth.service.ts` | +8/−12: defaults now come from `todayYMD()` instead of `new Date().toISOString().slice(0,10)` | **Appeared 2026-12-07 ~04:32 UTC (work in progress).** Unverified — no test run, no build, no commit. `todayYMD()` prefers the request timezone and falls back to server-local (`backend/src/common/date-utils.ts:107-115`), so it encodes a semantics choice that has not been decided |
| `backend/src/net-worth/net-worth.service.spec.ts` | +28: adds a `request-local default dates` describe block pinning `2026-12-31T20:00:00Z` and asserting bounds per timezone | Same moment; **unverified** — not executed in the runs recorded in §6 |
| `backend/src/securities/yahoo-finance.service.spec.ts` | fixes the two UTC-weekday `getDay()` assertions that failed under `America/Los_Angeles` | Appeared ~05:10 UTC; spec now passes **179/179** under UTC, Asia/Kolkata and America/Los_Angeles (`/tmp/artha-yahoo-tz-*.log`). Uncommitted |
| `.ignore`, `.commandcode/` | untracked tool configuration | Not part of the product |

The `withSystemContext` patch is not cosmetic. `withScopedDb` throws
`MISSING_CONTEXT_MESSAGE` when no request/user/system context is ambient
(`backend/src/common/db/scoped-db.ts:158-166`), and `identities.attach()` is
documented as a pre-session callback path that must run with that context
(`backend/src/auth/identities/identities.service.ts:54-58`). The committed spec
calls `attach` with no ambient context, which is why the PR's Backend Integration
Tests job is red.

## 5. Pull requests — both open, neither merged

| PR | Head | State | Disposition today |
|---|---|---|---|
| #43 timezone-independent date tests | `d0bc18095` | open, MERGEABLE, no review | Keep. Already in the candidate. **Do not merge** — its checks are red (NPM Audit, License backend, Bearer, E2E shard 1, E2E shard 3). |
| #42 Auth0 sign-in | `a4a60b351` | open, MERGEABLE, no review | Carry in the candidate with **OIDC unconfigured**. **Do not merge** — Backend Unit, Backend Integration, NPM Audit, License (backend) and Bearer are red, and four owner-only browser journeys are untested. |

PR #43 is a production fix, not only tests: the net-worth history start is built
from local date components (`backend/src/net-worth/net-worth.service.ts:549`) and
the daily series uses pure `YYYY-MM-DD` arithmetic
(`backend/src/net-worth/net-worth.service.ts:1827`) via `addDaysYMD`
(`backend/src/common/date-utils.ts:157`). Executed evidence for it is §6 below,
not a claim taken from the PR body.

PR #42 sources I re-read: PKCE `S256` is enforced on the authorize request
(`backend/src/auth/oidc/oidc.service.ts:170-173`); cookies are `httpOnly` with
`sameSite` `lax`/`strict` (`backend/src/auth/auth.controller.ts:197-209`); OIDC
with no configuration logs "OIDC not configured" and stays disabled
(`backend/src/auth/oidc/oidc.service.ts:83`), partial configuration throws
(`backend/src/auth/oidc/oidc.service.ts:89`); `user_identities` has RLS enabled
with a per-owner policy (`database/migrations/20261118085649_user_identities.sql:51-54`).

## 6. Verified working today (executed on this baseline)

Nothing below is a browser journey and nothing touched a real workbook.

| Area | Evidence | Status |
|---|---|---|
| 257 focused backend unit/service tests (import reader, CSV parser, budget spending, ledger-balance SQL, backup crypto, restore plan) | `docs/final-release/E2E_RESULTS.md`; `/tmp/artha-financial-focused.log` | VERIFIED |
| 299 backend unit/service tests (XLSX import, regular import processor, transfers, reconciliation) | same document; `/tmp/artha-financial-services.log` | VERIFIED |
| Frontend production-dependency audit | `cd frontend && npm audit --omit=dev --audit-level=high` — **0 vulnerabilities, exit 0**; installed dompurify resolves to 3.5.1 | VERIFIED |
| Frontend production build | `next build` — compiled successfully in 7.3 min, dynamic routes emitted (`/tmp/frontend-build-dompurify.log`) | VERIFIED |
| Frontend lint / typecheck | `npx tsc --noEmit`, `npx eslint .` per `E2E_RESULTS.md:29` — was not re-verified here | CODE VERIFIED |
| Backend typecheck | `cd backend && node --max-old-space-size=3072 node_modules/typescript/bin/tsc --noEmit` — exit 0, per `E2E_RESULTS.md:35`. My own separate attempt timed out at 300 s (`EXIT=124`), which does not contradict the documented pass: that run used a 3 GB heap and wrote an empty log at 04:35 | CODE VERIFIED |
| PDF export tests (4 files, `jspdf` mocked) | vitest on `frontend/src/lib/pdf-export*.test.ts` and `pdf-fonts.test.ts` — **34 passed** | VERIFIED |
| Frontend full unit suite | `vitest run` — deliberately stopped after ~28 min with **no verdict** (5.3 kB of output, of 885 test files); no test failure was established | BLOCKED (interrupted, no verdict) |
| Backend build | `cd backend && npm run build` (`nest build`) — passed; `dist/main.js` rewritten 05:11:52 (`/tmp/artha-backend-build-retry.log`) | VERIFIED |
| Net-worth spec with the working-tree fix | `npx jest src/net-worth/net-worth.service.spec.ts --runInBand` — **130 passed / 130**, 84.4 s (`/tmp/release-docs-nw-full.log`) | VERIFIED (unit) |
| Yahoo Finance timezone slice, after the two `getDay()` assertions were fixed | isolated transpilation at `TZ=UTC` / `Asia/Kolkata` / `America/Los_Angeles` — **179 passed** in each (`/tmp/artha-yahoo-tz-*.log`); the same file failed 2 tests under LA before the fix | VERIFIED (unit) |
| Net-worth date boundary under `TZ=UTC`, `Asia/Kolkata`, `America/Los_Angeles` | `cd backend && TZ=UTC npx jest src/net-worth/net-worth.service.spec.ts -t "date boundaries across server timezones" --runInBand --silent` → 3 passed, 119 skipped, exit 0, 126 s; `/tmp/release-docs-tz-spec.log` | VERIFIED |
| 27 financial integration tests against a real PostgreSQL 16 container (tmpfs, random loopback port, one per run, removed by exit trap) | `node --max-old-space-size=3072 node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --runTestsByPath test/integration/<suite>.integration.spec.ts` with `DATABASE_*` bound only to that container: `import-source-accounts` 11, `transactions` 7, `transfers` 5, `balance-delta-recompute` 1, `budget-split-transfer-spending` 3 — **27 passed, 0 failed** (`/tmp/artha-pg-<suite>.log`). **Scope limit:** the mixed-account case feeds CSV shaped as XLSX-reader output to the service, not an uploaded workbook through the UI, and the suites build schema from entities, so they do not exercise production migrations | VERIFIED — service/DB layer only |
| RLS integration on disposable PostgreSQL 16 containers — **93 passed across 4 suites, 0 failed** | serial `node --max-old-space-size=<mb> node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --silent --runTestsByPath test/integration/<suite>.integration.spec.ts`: `rls-harness` **14**, `rls-enforcement` **35**, `runtime-role` **27**, `rls-enable` **17**. The enable suite ran in **14.665 s** on a 3072 MB heap using ts-jest isolated transpilation (`isolatedModules: true`, `diagnostics: false`), which **does not type-check** it (`/tmp/artha-pg-rls-enable-isolated.log`); its first process was killed (cause not established) and its first retry hit the 1536 MB heap — kept as history. **Limits:** the harness synchronises entities and applies only selective RLS SQL, so this is not verification of the shipped migrations, deployed roles or a production RLS configuration | VERIFIED (93 tests) — migrations, deployed roles and a live `enforce` runtime unverified |
| Schema replay / migration drift | `scripts/verify-schema.sh` → exit 0. Ephemeral `postgres:16-alpine`, `db_schema` built from `database/schema.sql` and `db_migrations` for replays; all retained migrations replayed **twice** on top of `schema.sql`, then both schemas dumped and diffed: "OK: every retained migration is a no-op when replayed on top of schema.sql" (`/tmp/artha-final-schema-verification.log`). **Limit:** proves replay/no-op and drift between `schema.sql` and the migration set — it does **not** prove upgrading from every previously deployed database state, nor that the financial suites behave correctly on a migration-built schema | VERIFIED — replay/drift only |
| **Actual `.xlsx` mixed-account import, API level, dev stack** (2026-12-07 05:18–05:19 UTC) | `node /tmp/artha-xlsx-acceptance/run.cjs` → exit 0. Real sheet uploaded: `/import/xlsx/sheets` 201 discovered sheet `Transactions` (10 rows, **header guessed at row 4**); `/import/xlsx/to-csv` 201 → 4 rows; `/import/csv/headers` 201; `/import/csv/parse` 201 identified **both** source accounts (Test Bank, Test Card), the card payment as a transfer, `YYYY-MM-DD` dates; `/import/csv/overlaps` 200 `[]`; `/import/csv` 201 **imported 4, skipped 0, errors 0**, 3 payees created. Replay of the same content: **imported 0, skipped 4** (dedupe, not a renamed-file test). Independent SQL: **5 postings** (bank 3, card 2), bank `1000.0000` opening → `760.0000` = independently computed 760, card `0.0000`; transfer legs `-40`/`+40` reciprocal, linked, on different accounts. Evidence `/tmp/artha-xlsx-acceptance/api.log`, `sql.log` | VERIFIED — API level, dev stack |
| **Browser-driven `.xlsx` mixed-account import, one Chromium journey, dev stack** (2026-12-07 05:29 UTC) | `cd e2e && ./node_modules/.bin/playwright test --config /tmp/artha-xlsx-acceptance/playwright.config.cjs --project='' --timeout=150000` → **1 passed in 48.2 s** (`/tmp/artha-xlsx-acceptance/browser-retry2.log`), screenshot `e2e/test-results/import-xlsx-mixed-review.png`. Observed: review screen shows an **INR 240 decrease**, posting succeeds, bank **₹760** and card **₹0** confirmed in the UI, then the same workbook re-uploaded **under a different filename** imports **0** with balances unchanged, and a reload still shows the same figures | VERIFIED — one journey, dev stack |
| Earlier browser upload attempt (historical) | 240 s timeout on an "Unable to connect" page (`/tmp/artha-xlsx-acceptance/results/`) while dev routes were cold. Passed on retry after warm-up with the normal service worker, matching the ~10 s worker offline timeout described in §8 and `DESIGN_AUDIT.md:5-7`. Superseded, but recorded so the failure is not silently erased | FAILED — superseded by the row above |
| Backup/restore integration, 21 cases, isolated tmpfs PostgreSQL (`postgres:16-alpine`) | `backend/test/integration/backup-restore.integration.spec.ts`; `/tmp/artha-recovery-isolated-test.log` — same-DB synthetic users, superseded as the strongest recovery evidence by the row below | PARTIALLY VERIFIED |
| Independent synthetic recovery rehearsal, separate stacks and volumes | 2026-12-07, source SHA `15520e799`, script SHA256 `e19a6f48…9a9b8`. Source project `artha-final-synthetic` (`:3000`/`:3001`, volume `artha-final-synthetic_synthetic_pg`) → target `artha-recovery-target` (`:3002`/`:3003`, volume `artha-recovery-target_synthetic_pg`); all healthy, distinct PostgreSQL containers and named volumes. Commands: `node scripts/beta-recovery-rehearsal.mjs` `seed` / `manifest` / `isolation` / `export` / `restore` / `manifest` / `compare`. All passed. Manifests identical: **2 accounts, 6 postings, 1 attachment**, plus budget and monthly categories. Export **2,912 bytes**, SHA256 `4228ad05…1d6c0f`, `ARBE` envelope marker present, restored with the synthetic password; restore reported 15 rows, 0 skipped attachments. Independent target SQL: 1 user, 2 accounts, 6 transactions, 1 budget; balances bank INR 809 / card INR 0 matching the API manifest; both transfer legs reciprocal with opposite amounts on distinct accounts. Artifacts mode 600, directory 700. Evidence `/tmp/artha-recovery-run-eXhmb3/RESULTS.md` | VERIFIED — development stack, RLS off |
| CSRF guard, 22 tests | `docs/final-release/SECURITY_RESULTS.md` | VERIFIED |
| Net-worth/securities slice under three timezones (pre-fix run) | `TZ=UTC`, `TZ=Asia/Kolkata`: **431 passed, 0 failed** each (`/tmp/artha-tz-UTC-verification.log`, 146.5 s; `/tmp/artha-tz-Asia-Kolkata-verification.log`, 118.2 s). `TZ=America/Los_Angeles`: **429 passed, 2 failed**, both `getDay()` expectations at `backend/src/securities/yahoo-finance.service.spec.ts:1299` (`/tmp/artha-tz-America-Los_Angeles-verification.log`, 93.4 s) | PARTIALLY VERIFIED — LA failures since fixed in the working tree and that spec now passes 179/179 under all three zones; the **full six-suite matrix has not been rerun** |
| Net-worth default-date behaviour, probed | fake system time `2026-12-31T20:00:00Z` under `TZ=Asia/Kolkata`: `getLlmHistory` returned start `2026-01-01`, end `2026-12-31` — i.e. the two bounds resolve against different clocks | PARTIALLY VERIFIED — behaviour observed; whether it is a defect depends on undecided semantics |
| Local stack builds, migrates, becomes healthy, survives restart | isolated project `artha-final-synthetic`: 197 migrations; all three containers `healthy` at 04:33 UTC with `restarts=0`; `/api/v1/health/live` 200, frontend 307 | VERIFIED (API level) |
| Persistence across container restart (API) | `SMOKE_STATE=/tmp/artha-final-synthetic-smoke-state.json node scripts/release-smoke.mjs verify http://127.0.0.1:3001` → exit 0, 12/12 checks (balance `666.91`, edit kept, delete absent, anon 401, cross-user 404); state file mtime 04:25:17 precedes container start 04:25:21/30 | VERIFIED (API level) |

## 7. Known defects and open gates

Ordering is by consequence for real money, not by effort.

1. **Residual UTC date default in net worth — INSPECTED RISK with one observed
   inconsistent result; not yet a proven defect** (observed 2026-12-07 04:19–04:23
   UTC). A defect claim needs the intended semantics; those are undecided.
   Five default `endDate` sites derive the day from UTC:
   `backend/src/net-worth/net-worth.service.ts:553`, `:591`, `:781`, `:1130`,
   `:1463`, plus `toDateString` defaults at `:2622` and `:2627`. PR #43 changed the
   start bound (`:549`) and the day enumeration (`:1827`) but not these.
   **Observed:** with system time pinned to `2026-12-31T20:00:00Z` under
   `TZ=Asia/Kolkata` (server-local calendar date 2027-01-01), `getLlmHistory()`
   returned a start of `2026-01-01` and an end of `2026-12-31`. The two bounds are
   therefore resolved against different clocks. That observation is a fact; calling
   it a *defect* additionally requires knowing which clock the bounds are meant to
   follow.
   **Why it is not yet a proven defect:** the intended semantics are undocumented.
   The request's timezone (the app carries a request-scoped timezone via
   `requestContextStorage`), the server's local timezone, and UTC are three different
   answers, and the server's timezone need not equal the user's. The probe above was
   written against request-local semantics; that is one reading, not a decision.
   **Not established:** the other call sites share the expression but were not
   probed individually, so the affected-method list is unknown, not just incomplete.
   The broader timezone picture is also unsettled — under `America/Los_Angeles`, 429
   of 431 pass and 2 `getDay()` assertions fail at
   `backend/src/securities/yahoo-finance.service.spec.ts:1299`.
   **Working-tree change, verified only in isolation (first seen ~04:32 UTC, tested
   05:16 UTC):** an uncommitted edit switches these defaults to `todayYMD()`, which
   prefers the request timezone and falls back to server-local
   (`backend/src/common/date-utils.ts:107-115`), plus a spec block covering IST/LA/UTC.
   Measured: net-worth spec **130 passed / 130** with the change (`/tmp/release-docs-nw-full.log`,
   84.4 s), and the regression cases in that spec failed before it. `nest build`
   passes (`dist/main.js` 05:11:52). **Not proven for it:** no database-backed run,
   no browser run, no rebuilt image — the clean synthetic images predate the fix. It
   also still encodes a request-timezone reading of semantics that has not been
   decided.
2. **Candidate never CI'd** (§3) — release gates cannot be claimed.
3. **Coverage gate** `functions 95%` (`backend/package.json:190-196`) reported
   failing at 94.87% on PR #42. Needs tests or an explicit owner waiver; neither
   exists.
4. **Security scan debt inherited from `main`**: the frontend production-dependency
   advisory set is now **clear in the working tree** — `npm audit --omit=dev
   --audit-level=high` reports 0 vulnerabilities — but the remaining items are still
   open: License (backend) `PSF-2.0` entry, Bearer
   CWE-73/CWE-79 findings, with expired exceptions. See
   `docs/final-release/SECURITY_RESULTS.md`.
5. **Registration is open by default** (`REGISTRATION_ENABLED=true`,
   `.env.example:145`; `backend/src/auth/auth.controller.ts:105-109`). Must be
   turned off after the household account exists on a private host.
6. **Backup encryption is exercised but not guaranteed**, and not audited: it
   depends on a stored login password
   (`backend/src/backup/backup-encryption.service.ts:47-62`). The rehearsal produced
   a 2,912-byte `ARBE`-enveloped export and restored it with the synthetic password,
   which shows the path works end to end; it does not show the cipher is sound —
   the marker plus a successful restore is not a cryptographic audit, and a user
   with no stored password would get an unencrypted artifact.
7. **RLS is off by default** (`docker-compose.prod.yml:47`), so tenant isolation
   rests on application predicates until `enforce` is adopted. The recovery
   rehearsal ran with `RLS_MODE=off`, and its tenant check verified
   application-visible account isolation only — it says nothing about PostgreSQL
   RLS behaviour, and a restore has never been exercised under `enforce`.
   Policy mechanics do have real evidence now: **93** RLS integration tests pass
   across four suites (harness 14, enforcement 35, runtime-role 27, enable 17) on
   disposable PostgreSQL 16 containers, after the enable suite finally completed on
   a 3072 MB heap with ts-jest isolated transpilation (which skips type-checking).
   That evidence is still scoped to an entity-synchronised schema with selective RLS
   SQL applied by the harness, so it does not establish that the shipped migrations
   or the deployed roles enforce the same thing, and nothing here shows RLS turned on
   in a running production configuration — `RLS_MODE` remains `off` by default.
8. **Design worktree is unmerged and conflicting** with the candidate on the four
   files PR #42 rewrote (`frontend/src/app/login/page.tsx`,
   `frontend/src/app/auth/callback/page.tsx`,
   `frontend/src/components/layout/AppHeader.tsx` and its test).
9. **A local synthetic stack is up, healthy, and survived a restart — API level only.**
   Timeline in UTC, from the isolated Compose project `artha-final-synthetic` (clean
   `git archive` of the candidate, E2E compose with loopback-only ports and its own
   volume). Superseded claims are noted, because an earlier revision of this document
   said the backend was not serving:

   * 04:09 — `docker compose -p artha-final-synthetic -f docker-compose.e2e.yml up -d --build --wait`, PID 3267026.
   * 04:19 — still building; backend image done, frontend image exporting. Build had not failed and had not stopped.
   * 04:21 — `backend-1` and `postgres-1` created; postgres healthy.
   * 04:23 — `frontend-1` healthy on `127.0.0.1:3001`; backend applied **197 migrations** (`db-migrate`) and served real logins.
   * 04:23–04:31 — transient: backend health reported `starting` and probes on `127.0.0.1:3000` were reset (`curl` exit 52) while `nest build` was still re-running. **This was the startup window, not a persistent failure.**
   * 04:25:21 / 04:25:30 — postgres+frontend, then backend, (re)started; the smoke state file was written at 04:25:17.017 UTC, i.e. *before* those start times, so the verification below exercises data written by the previous container generation.
   * 04:33 — all three containers `running`/`healthy`, `restarts=0` (`docker inspect`: backend started 04:25:30.874Z, frontend 04:25:21.083Z, postgres 04:25:21.095Z); `/api/v1/health/live` returns **200** and the frontend returns **307**.

   After the restart, `SMOKE_STATE=/tmp/artha-final-synthetic-smoke-state.json node scripts/release-smoke.mjs verify http://127.0.0.1:3001` exited 0 with 12/12 API checks passing: both users log in, balance persisted at `666.91`, the edit persisted and the delete stayed gone, anonymous requests are `401`, and user B gets `404` on every attempt against user A's account/transaction. Log `/tmp/artha-synthetic-smoke-verify.log`; details in `docs/final-release/E2E_RESULTS.md` §"Synthetic API smoke and restart".

   What this does **not** establish: no browser journey was driven; the images are the E2E **development** targets, not production artifacts; the run predates the uncommitted working-tree changes; and the smoke seed's own output was lost when the monitor dropped capture, so the seed phase is inferred from the state file rather than observed. It is therefore API-level persistence evidence, not UI or production readiness.

10. **Kiri Desktop is unverified.** This host runs Docker Engine 29.1.3 with
    Compose 2.40.3 on Linux ARM64 with 2 CPUs and ~12.5 GB RAM. That is a
    compatible engine, not the owner's runtime.

## 8. Release decision carried forward

**NO-GO for real financial data today.** Since this document was first written two
gates have genuinely moved: the synthetic stack builds, migrates, becomes healthy and
retains data across a restart at API level (§6, §7.9), and an **independent**
recovery rehearsal has now passed between two separate stacks with separate
PostgreSQL volumes — encrypted export, restore into an empty target, matching
manifests, and balances confirmed by target-side SQL rather than by the
application's own arithmetic (§6).

Ledger behaviour now also has real-database evidence: 27 integration tests passed
against a disposable PostgreSQL 16 container covering import account routing, plain
transactions, transfer legs, balance-delta recompute and budget split/transfer
spending (§6). Build and supply-chain gates also improved **in the working tree**:
frontend `npm audit --omit=dev` reports 0 vulnerabilities, `next build` and
`nest build` pass, 34 PDF tests pass, and the net-worth spec (130) plus the Yahoo
timezone slice (179 × 3) are green — none of which are results for `15520e799`, and
the clean synthetic images predate them. The frontend's full unit suite was stopped
without a verdict. Schema replay also passes: `scripts/verify-schema.sh` replays every
retained migration twice on top of `database/schema.sql` and finds no drift (§6) —
which says the migration set and `schema.sql` agree, not that any historical
deployment can be upgraded, and not that the financial suites pass on a
migration-built schema.

That still does not move the decision. A browser session reached the login form and
the dashboard, where net worth rendered as ₹667.00, and `/import` later returned
**200** — but the other routes (`/accounts`, `/transactions`, `/reconcile`,
`/budgets`, `/investments`, `/reports`, `/reports/net-worth`, `/settings`) returned
**503 "Unable to connect"**, at 1440 px and at 390 px, and one retry timed out on
`/login`. That is a partial smoke of three screens, not a journey pass, and it ran
against images that predate the working-tree changes.

The 503 is no longer wholly unexplained. `/transactions` was observed returning 503
in 10.24 s with `fromServiceWorker: true`; the registered service worker itself
returns that offline response on a fixed ~10 s timeout, reproduced against an
unchanged worker with a deliberately delayed origin that returned 200 after 10.2 s
(`node /tmp/artha-sw-timeout-proof.cjs`). Development route compilation took
2.7–3.6 min in the frontend logs, which is a plausible trigger for the timeout to
fire. So the running hypothesis is worker timeout under slow dev compilation — and
this observation is limited to development mode: production response times have not been
measured, and no production issue is established. Remaining unexecuted against `15520e799`: any
complete browser journey, including an actual `.xlsx` upload through the import
wizard **through the browser** — both the API path and one Chromium browser journey now
pass for a real `.xlsx`, including a renamed-identical re-upload that imported 0 with
unchanged balances, but invalid-row handling, failed-batch atomicity, mobile widths and
the production images remain unproven;
any ledger check beyond the rehearsal's 6 postings and this import's 5;
recovery on production images, off-host storage or a fresh host; a restore under RLS
`enforce` (the rehearsal ran with RLS off); any CI run on this SHA; and any private
HTTPS access. The evidence gathered is real and is a floor, not acceptance.

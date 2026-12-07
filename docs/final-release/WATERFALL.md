# Artha v1 — remaining-work waterfall

Baseline `15520e7997086acd13c041beff38e09313f111ac`; see `BASELINE.md` for the
remote/worktree/PR dump and `FEATURE_ACCEPTANCE_MATRIX.md` for per-feature state.

This is ordered by dependency, not by ambition: a stage cannot be claimed until the
stage above it is executed on this SHA. Every row names the evidence that would
close it, and the evidence that currently exists.

**Owner of record:** single release engineer on this host. Stages 10–12 need the
owner (Cloudflare account, domain, paid-service approval, real-data approval).

## Stage 1 — Foundation and release baseline

| Existing state | Remaining task | Depends on | Acceptance criteria | Evidence today | Status |
|---|---|---|---|---|---|
| Candidate `15520e799` selected, 30 ahead of `main`, both PR heads in it; no tags; `main` unprotected | Create one clean revision: commit the OIDC integration-spec patch (+15/−17) on a branch off the candidate; keep `.commandcode/`/`.ignore` out | — | Clean tree, single intentional diff, recorded SHA | `BASELINE.md` §2, §4 | PARTIALLY VERIFIED |
| CI never ran on any release branch (`.github/workflows/ci.yml:3-7`) | Add a `release/**` trigger or run `workflow_dispatch` | Stage 1 clean revision | A run exists for the exact SHA | `gh run list --commit 15520e799` empty | BLOCKED |
| PR #42 / #43 open, MERGEABLE, no human review | Leave unmerged; record the merge boundary (checks + review) | CI trigger | Written disposition, no merge | `BASELINE.md` §5 | PARTIALLY VERIFIED |
| Coverage `functions 95%` (`backend/package.json:190-196`), observed 94.87% on PR #42 | Add tests for the new auth code, or obtain a written owner waiver | — | Gate passes or waiver recorded | PR #42 Backend Unit job | BLOCKED |

## Stage 2 — Ledger correctness

| Existing state | Remaining task | Depends on | Acceptance criteria | Evidence today | Status |
|---|---|---|---|---|---|
| Unit/service coverage of import, transfer, reconciliation, budget spending, balance SQL | Re-run the same suites on the clean SHA and record exit codes | Stage 1 | Same pass counts, 0 failures | 257 + 299 passed | VERIFIED |
| Void/reversal, refund, split, investment-vs-expense, transfer-leg invariants exist in code | **Partly done.** 27 integration tests passed on a disposable PostgreSQL 16 container (import routing 11, transactions 7, transfers 5, balance-delta 1, budget split/transfer 3). Still needed: void/reversal and refund at DB level, and independent SQL against hand-computed figures rather than the service's own returns | A disposable DB works today | Hand-computed expected balances match SQL on the same rows for void, refund and investment cases | 27 passed, 0 failed (`/tmp/artha-pg-<suite>.log`) — service layer, entity-built schema, CSV-as-reader-output | PARTIALLY VERIFIED |
| Money handled via decimal/numeric entities (`entity-decimal-precision.spec.ts`) | Confirm no float path in the end-to-end posting path | Stage 2 DB run | No float arithmetic on posted amounts | unit coverage plus 27 DB tests that posted and read real amounts without drift | PARTIALLY VERIFIED |

## Stage 3 — Accounts and daily transactions

| Existing state | Remaining task | Depends on | Acceptance criteria | Evidence today | Status |
|---|---|---|---|---|---|
| `accounts`, `transactions`, splits/transfers, opening balances implemented | Browser journey: create account → opening balance → income → expense → transfer → edit → split → categorise → void → verify balances | Stage 10 stack | Each step observed; resulting DB rows match the UI | `accounts.spec.ts`, `transactions.spec.ts` present, unexecuted | BLOCKED |
| Multi-currency + FX present | Add a currency-mismatch transfer case to the journey | Stage 3 | Balance correct in both currencies | `multi-currency.spec.ts` unexecuted | BLOCKED |

## Stage 4 — Imports and reconciliation

| Existing state | Remaining task | Depends on | Acceptance criteria | Evidence today | Status |
|---|---|---|---|---|---|
| CSV/XLSX/MNY pipeline, identity-hash dedupe, mixed-account routing, reconciliation service. Confirmed at all three layers: 11 `import-source-accounts` DB tests; a real `.xlsx` through the whole API path (4 imported / 0 errors, replay 0/4 skipped, SQL 5 postings, bank ₹760, card ₹0, reciprocal ±₹40); and **one Chromium browser journey** (review showed INR 240 decrease, posted, UI confirmed ₹760/₹0, renamed identical workbook imported 0, reload agreed; 1 passed, 48.2 s) | Remaining: invalid-row handling, failed-batch atomicity, mobile widths, and behaviour on production images | Stage 10 stack serving | Atomic posting — no partial batch on failure; dedupe on re-upload; verified from the UI | API and one browser journey green (`/tmp/artha-xlsx-acceptance/api.log`, `sql.log`, `browser-retry2.log`, screenshot `e2e/test-results/import-xlsx-mixed-review.png`); atomicity, invalid rows and mobile untested | PARTIALLY VERIFIED |

| Replay/drift control now passes: `scripts/verify-schema.sh` replays every retained migration twice over `database/schema.sql` and diffs the dumps, clean (`/tmp/artha-final-schema-verification.log`) | Run the **financial suites** (27 DB tests, XLSX API run) against a migration-built database instead of entity-built schema, and exercise an actual upgrade from a representative older dump | Stage 1/2 | The same financial assertions pass on a schema produced by migrations; a seeded older dump upgrades without manual repair | replay/drift proven; no upgrade from an old deployment attempted; the financial suites still build from entities | PARTIALLY VERIFIED |
| Reconciliation with system-vs-statement difference | Enter a statement balance, force a mismatch, post adjustment, re-reconcile | Stage 4 import | Difference zero after adjustment; history retained | `reconciliation.spec.ts` unexecuted; not touched by the XLSX API run | BLOCKED |
| Failed-batch atomicity and invalid rows | Submit a mixed workbook containing an invalid row and confirm **nothing** posts for any account | Stage 4 import (API and UI both proven on the valid path) | Zero postings and zero balance change on failure; error surfaced in the preview | not attempted — only all-valid workbooks were exercised, via API and one browser journey | BLOCKED |
| Mobile-width import review | Run the import wizard at phone width | Stage 4 | Preview legible, confirmation clear | `mobile.spec.ts` unexecuted | BLOCKED |
| Real workbook | Requires explicit owner approval and a synthetic rehearsal first | Stages 4, 9 | Owner sign-off recorded | none | BLOCKED (owner) |

## Stage 5 — Investments and net worth

| Existing state | Remaining task | Depends on | Acceptance criteria | Evidence today | Status |
|---|---|---|---|---|---|
| Holdings, transactions, XIRR (`securities/xirr.util.ts`), AMFI NAV provider, portfolio valuation | Verify valuation timestamps/provider labels in the UI; never fabricate prices | Stage 10 stack | Timestamp + provider visible; stale data marked | `investments.spec.ts`, `securities.spec.ts` unexecuted | BLOCKED |
| Net worth service + dashboard; five default `endDate` sites derive the day from UTC (`net-worth.service.ts:553, :591`, `:781`, `:1130`, `:1463`, `toDateString` `:2622`, `:2627`); PR #43 changed only `:549` and `:1827` | **Decide intended semantics first** — request timezone (`requestContextStorage` now exists), server local timezone, or UTC — then make the defaults follow it and pin the behaviour with tests. One probe returned an inconsistent result; probe the rest before changing anything | Owner/product decision on date semantics; a net-worth integration suite that does not exist yet | Each default's behaviour is asserted under at least IST and one negative-offset zone, and the chosen semantics are written down | probed 2026-12-07 04:19–04:23 UTC: `2026-12-31T20:00:00Z` + `Asia/Kolkata` ⇒ `getLlmHistory` start `2026-01-01`, end `2026-12-31` (bounds on different clocks). TZ slice: UTC 431 pass, Kolkata 431 pass, LA 429 pass / 2 fail (`yahoo-finance.service.spec.ts:1299`). Semantics decision pending; scope across the other four sites unknown | PARTIALLY VERIFIED — inspected risk, scope open. the working-tree edit (`todayYMD()`, `date-utils.ts:107-115`) makes its spec 130/130 and builds, but has no DB, browser or rebuilt-image evidence, and the semantics decision is open |
| Historical snapshots | Verify assets − liabilities at two past dates, no double count of holdings vs cash | Stage 5 fix | Independent SQL agrees with UI | no integration suite exists | BLOCKED |

## Stage 6 — Budgets and reports

| Existing state | Remaining task | Depends on | Acceptance criteria | Evidence today | Status |
|---|---|---|---|---|---|
| Budget usage logic incl. split/transfer exclusion, refund handling | Split/transfer exclusion now DB-proven (3 tests). Still needed: refund reduces spend, and budget actual equals a hand-computed figure | Stage 2 DB | Budget actual equals hand-computed figure including refunds | 3 `budget-split-transfer-spending` DB tests passed; refund case not among them | PARTIALLY VERIFIED |
| Eight built-in report endpoints | Reconcile each report total to source rows | Stage 2 DB | Report total = SQL total per report | `reports.spec.ts` (8) unexecuted | BLOCKED |

## Stage 7 — Security and authentication

| Existing state | Remaining task | Depends on | Acceptance criteria | Evidence today | Status |
|---|---|---|---|---|---|
| Local auth, refresh rotation + reuse detection, trusted devices, step-up, CSRF guard | Browser: log in, log out, reuse a rotated refresh token, expect rejection | Stage 10 stack | Reuse detected; session invalidated | CSRF 22 tests passed; journeys unexecuted | PARTIALLY VERIFIED |
| `REGISTRATION_ENABLED` defaults true (`.env.example:145`) | Disable after creating the household account | Stage 10 stack | Registration refused on the private host | `auth.controller.ts:105-109` | CODE VERIFIED |
| RLS default `off` (`docker-compose.prod.yml:47`). Policy mechanics now have substantial evidence: **93** RLS integration tests pass across 4 suites (harness 14, enforcement 35, runtime-role 27, enable 17 — the last in 14.665 s on a 3072 MB heap with ts-jest `isolatedModules` and diagnostics off, so no type-check) on disposable PostgreSQL 16 containers, but on an entity-synchronised schema with harness-applied selective RLS SQL, not the shipped migrations or deployed roles. The enable suite's earlier kill and 1536 MB OOM are history. The recovery rehearsal ran `RLS_MODE=off` | Decide `enforce` for the private host — or record the accepted risk — then repeat the rehearsal under `enforce`, and confirm the policies on a migration-built schema with the real runtime role | Stage 10; a schema built by migrations rather than entities | A restore succeeds with RLS enforced on the shipped migrations and deployed roles, in the chosen mode | 93 passed; no restore ever attempted under `enforce`; production configuration never exercised | PARTIALLY VERIFIED — mechanics only |
| NPM Audit high advisories; License (backend) `PSF-2.0`; Bearer CWE-73/CWE-79 on `main` | Triage each: fix, allowlist with justification, or explicitly accept | — | Every finding has a disposition | inherited failures listed in `BASELINE.md` §7 | BLOCKED |
| `dompurify` override `^3.5.1` (installed 3.5.1) clears the frontend production advisory | Commit the override and let CI re-run `npm audit` | Stage 1 | `npm audit --omit=dev --audit-level=high` exits 0 in CI | 0 vulnerabilities, exit 0 locally; `next build` green (7.3 min); still uncommitted | VERIFIED (local) — uncommitted |

## Stage 8 — UX and accessibility

| Existing state | Remaining task | Depends on | Acceptance criteria | Evidence today | Status |
|---|---|---|---|---|---|
| Artha Forest theme (`frontend/src/app/globals.css`, `themes.css`); 885 frontend test files, but the full suite was stopped after ~28 min with **no verdict** (interrupted, not failed) | The 503 has a known mechanism — the service worker's fixed ~10 s offline timeout, plausibly tripped by 2.7–3.6 min dev compilation. Decide the fix (worker timeout behaviour vs dev-compile speed vs auditing on a production-target stack), then screenshot 14 screens and check spacing, tabular numerals, empty/loading/error states | Stage 10 stack | No blocking defect in daily paths; every route serves 200 | reproduced: `/transactions` 503 in 10.24 s with `fromServiceWorker: true`; delayed-origin proof returns 503 at 10.2 s then origin 200; only `/dashboard` (₹667.00) and `/import` loaded; 8 routes 503 at 1440 px, all 10 at 390 px; `/login` retry timed out | BLOCKED |
| Design worktree `work/artha-design-system` (`7ed50e1bd`, 98 ahead) unmerged, conflicts on 4 files | Decide in/out for v1; do not merge wholesale today | Stage 1 | Written decision | `BASELINE.md` §7 item 8 | DEFERRED |
| A11y assertions inside component tests | Run one axe/keyboard pass on login, transactions, import | Stage 10 | No critical violation on those three | unit layer only | PARTIALLY VERIFIED |

## Stage 9 — End-to-end verification

| Existing state | Remaining task | Depends on | Acceptance criteria | Evidence today | Status |
|---|---|---|---|---|---|
| 44 Playwright specs (200 cases) exist; of these, **one** (`import-xlsx-mixed-accounts`) has passed on this SHA, plus the `release-smoke.mjs` API sweep (12/12) and a partial browser smoke of login + dashboard | Run the 25-step journey list against a live stack | Stage 10 | Each step pass/fail recorded individually | API smoke green; browser reached login and `/dashboard`, and the mixed-account import journey passed in Chromium after warm-up; other authenticated routes still 503 via the service worker's ~10 s timeout on cold dev compilation | BLOCKED — journeys only partially attempted |
| `scripts/release-smoke.mjs` and `scripts/beta-recovery-rehearsal.mjs` both executed on this SHA (2026-12-07) | Re-run both on the clean SHA once the OIDC spec patch is committed, so evidence matches the release revision | Stage 1 + 10 | Smoke seed+verify green across a restart; rehearsal green | smoke verify 12/12 after restart; rehearsal all 7 subcommands passed (`/tmp/artha-recovery-run-eXhmb3/RESULTS.md`) | VERIFIED |
| Independent restore rehearsal **passed** between two stacks with separate PostgreSQL containers and named volumes, source untouched | Extend it: fresh host, production images, off-host artifact, RLS `enforce`, restart durability of the restored target | Stages 10–11 | The same comparison holds on a different machine from an off-host artifact | all 7 subcommands passed; manifests identical (2 accounts, 6 postings, 1 attachment, budget + monthly categories); 2,912-byte `ARBE` export; restore 15 rows / 0 skipped attachments; target SQL bank INR 809, card INR 0; reciprocal transfer legs. `/tmp/artha-recovery-run-eXhmb3/RESULTS.md` | VERIFIED — same host, development stack, RLS off |

## Stage 10 — Local deployment

| Existing state | Remaining task | Depends on | Acceptance criteria | Evidence today | Status |
|---|---|---|---|---|---|
| 7 compose files; `docker-compose.yml` publishes only on loopback (`127.0.0.1:${FRONTEND_PORT:-3001}`); prod overlay publishes on all interfaces | Move from the E2E development-target images to the production-target Compose files with pinned secrets and a persistent volume | Host runtime | Health checks pass on the production Compose files; migrations complete; login works through the UI | 2026-12-07 04:33 UTC: isolated `artha-final-synthetic` has all three containers `healthy`, `restarts=0`, 197 migrations, `/api/v1/health/live` **200**, frontend **307**. Development-target images only | VERIFIED (API level, E2E compose) |
| Docker Engine 29.1.3 / Compose 2.40.3 here, Linux ARM64, 2 CPU, ~12.5 GB RAM — a compatible engine, **not** the owner's runtime | Verify Kiri Desktop's engine, contexts and socket on the owner's machine | Owner host | `docker version`, `docker info`, `docker context ls`, `docker compose version` succeed there and the Compose API works | not run; this host ≠ Kiri Desktop | BLOCKED (owner runtime) |
| Persistence requirement | Confirm a written transaction survives a container restart; then repeat through the UI | Stage 10 stack serving | Same row and balance after restart, via API **and** via UI | `release-smoke.mjs verify` exit 0, 12/12 API checks after restart — balance `666.91` persisted, edit kept, delete absent; state file mtime 04:25:17 precedes container start 04:25:21/30. UI-level check not done; the clean images predate the `dompurify` bump and the net-worth fix, so a rebuild is needed before any UI check | VERIFIED (API level) / BLOCKED (UI, rebuild) |

## Stage 11 — Cloudflare private access

| Existing state | Remaining task | Depends on | Acceptance criteria | Evidence today | Status |
|---|---|---|---|---|---|
| `docker-compose.cloudflare.yml` overlay exists (drops published ports, honours client-IP header) | Confirm owner account, domain, DNS ownership, existing tunnels | Owner | Facts recorded, no invented domain | none | BLOCKED (owner) |
| Tunnel + Access design | Create tunnel, Access policy for the owner identity, test over mobile data | Stage 10 + 11 facts | HTTPS reachable from cellular; unauthenticated request refused; DB never exposed | none | BLOCKED |
| Cloudflare Containers / Workers / Next.js evaluation | Written comparison, not a migration | — | Recommendation with cost table | CLOUDFLARE_COSTS.md absent | BLOCKED |

## Stage 12 — Final acceptance

| Existing state | Remaining task | Depends on | Acceptance criteria | Evidence today | Status |
|---|---|---|---|---|---|
| Rehearsal passed on-host: encrypted export → empty target → matching manifests → target-side SQL agrees | Off-host copy, retention policy, documented recovery point/recovery time, rollback procedure | Stages 9–11 | A restore from an off-host artifact on a fresh host reproduces the same manifest; RPO/RTO written down | rehearsal evidence above; nothing off-host, no RPO/RTO yet | PARTIALLY VERIFIED |
| Release artifacts | Clean images, pinned digests, reproducible builds from a clean checkout | Stage 1 + 10 | Digests recorded against the SHA | none | BLOCKED |
| Real data | Owner approval of the first import | All above | Signed approval | none | BLOCKED (owner) |

## Critical path today

1. Commit the OIDC spec patch → clean SHA (Stage 1).
2. Run the same stack from the **production-target** Compose files (Stage 10) — the E2E stack now builds, migrates, reports healthy and keeps data across a restart at API level, so the remaining work is the production images, pinned secrets and persistent volume, then the browser journeys that no run has covered yet.
3. Settle the net-worth default-date semantics (Stage 5) — one probe showed bounds resolved against different clocks under `Asia/Kolkata`, but the target behaviour is undecided and the server/user timezone distinction is unresolved, so decide it before changing any default.
4. Extend import and ledger proof (Stages 2 and 4) — 27 DB tests, the `.xlsx` API run and one browser import journey now pass; what is left is invalid-row handling, failed-batch atomicity, mobile widths, void/refund cases, production-image behaviour, and a rerun against migration-built schema.
5. Extend the now-passing rehearsal to a fresh host from off-host storage (Stage 9) — on-host, same-machine recovery is proven; the protection against host loss is not.
6. Everything owner-gated (Tunnel, off-host backup, real data) stays blocked until the owner acts.

**Do not promote any stage to VERIFIED on the strength of an existing spec file.**

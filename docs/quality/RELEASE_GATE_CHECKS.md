# Release gate checks (13)

Status: implemented in code; per-run verdicts live in
`quality-results/<run-id>/summary.json` under `releaseGate.checks`.

The release gate answers **"may this run be called release-ready"**, not "did the
suites I asked for pass". It is `READY` only when the run completed, the checkout
is clean and its commit is identifiable, the scope was the whole registry, and
**every** required check below has a mapped suite that ran, exited 0, and left an
evidence file. A blocked check is reported `BLOCKED` and exits non-zero; it is
never reported as passed.

## Why the mapping is code

`REQUIRED_RELEASE_CHECKS` and `REQUIRED_CHECK_IMPLEMENTATION` in
`scripts/lib/quality-runner.mjs` are frozen constants. `quality/suites.json`
decides what *runs*; it cannot decide what *counts*. A crafted or truncated
registry can only add blockers (`REGISTERED_CHECK_*`), never remove one, and
`REQUIRED_CHECK_IMPLEMENTATION` cannot be satisfied by a suite the runner
refuses (the self-test asserts every mapping names a runnable registry entry).

Per-check verdicts are recorded in the same summary:

| Value | Meaning |
|---|---|
| `VERIFIED` | The mapped suite ran, exited 0, and its evidence path was recorded. |
| `FAILED` | The mapped suite exited non-zero. |
| `BLOCKED` | The suite was refused, not provisioned, timed out or was killed. |
| `NOT_RUN` | The mapped suite was not part of this run (blocker `RELEASE_CHECK_NOT_RUN`). |
| `EVIDENCE_MISSING` | The suite ran clean but no evidence path exists (blocker `RELEASE_CHECK_EVIDENCE_MISSING`). |

## The 13 checks

Commands and timeouts are pinned in the runner (`ALLOWED_COMMANDS`,
`PROVISIONED_COMMANDS`, `SELF_PROVISIONED_COMMANDS`); the registry echoes them and
adds prerequisites. Evidence for every check is the suite log in the run
directory plus the machine-readable file named below.

| Required check | Suite | Command (pinned) | Prerequisites | Timeout | Machine-readable evidence |
|---|---|---|---|---|---|
| authentication-and-authorization | `api` | `node scripts/run-api-suites.mjs` (auth + category-detail + payee-detail + payees + transactions) | runner-provisioned disposable PostgreSQL | 10 min | `<run dir>/api-report.json` + `api.log` |
| accounts-and-opening-balances | `integration` | `node scripts/run-integration-54.mjs` | runner-provisioned disposable PostgreSQL | 40 min | 54 Jest reports streamed into `integration.log` |
| transactions-and-ledger-integrity | `integration` | same | same | 40 min | same |
| transfers-and-two-leg-integrity | `integration-financial` | jest: 7 financial specs (incl. golden ledger fixture and ordinary-cash summary) | runner-provisioned disposable PostgreSQL | 30 min | `integration-financial.log` |
| credit-cards-and-payments | `integration` | same | same | 40 min | `integration.log` |
| budgets-and-refund-handling | `integration-financial` | same (golden fixture and ordinary contract included) | same | 30 min | `integration-financial.log` |
| investments-and-valuation | `integration` | same | same | 40 min | `integration.log` |
| reports-and-net-worth-boundaries | `integration` | same | same | 40 min | `integration.log` |
| imports-and-atomic-posting | `integration-financial` | same (golden fixture and ordinary contract included) | same | 30 min | `integration-financial.log` |
| backup-and-independent-recovery | `backup-recovery` | `node scripts/private-v1-pg-recovery.mjs` | Docker + `postgres:16-alpine` + gpg; script creates and disposes its own two labelled instances | 15 min | JSON in `backup-recovery.log` (run ids, migrations, ciphertext digest, restored ledger, 9/9 RLS) — **PARTIAL**, see below |
| security-and-rls | `app-role-rls` | `node scripts/verify-app-role-rls.mjs` | runner-provisioned disposable PostgreSQL; bootstrap credentials withheld | 5 min | JSON in `app-role-rls.log` (9 checks) |
| browser-e2e-and-ui-quality | `browser` | `node scripts/run-browser-fresh.mjs` | Docker + buildable node images + Chromium; Firefox from the pinned official Playwright image (`mcr.microsoft.com/playwright:v<version>-noble`) on hosts where native Firefox is unsupported; script creates and removes its own labelled stack | 90 min | `<run dir>/browser-chromium.json` + `browser-firefox.json` + `browser-stack-latest.json` |
| production-image-verification | `production-image` | `node scripts/verify-production-image.mjs` | Docker + `node:24-alpine`/`node:24-slim` + network for builder `npm ci`; runner-provisioned PostgreSQL | 40 min | `quality-results/production-image-latest.json` |

`integration-financial` and `integration-rls` run with Jest `--runInBand`; the
RTL suite uses isolated transpilation because full type-checking exhausted the
heap on a 1536 MB budget. Neither weakens the check: the specs are unmodified.

## Isolation classes

| Class | Who creates the target | Used by |
|---|---|---|
| `static` | nobody; reads files or runs unit suites | docs-manifests, migration-prefixes, env-docs, quality-runner, quality-pg, ci-trigger, private-v1-compose, backend-unit, frontend-unit |
| `disposable` | the runner (`scripts/lib/quality-pg.mjs`) | integration, integration-financial, integration-rls, api, app-role-rls, production-image |
| `self-provisioned` | the pinned script itself, via `quality-pg.mjs`, with an ownership label and server marker; it disposes only what it created | backup-recovery, browser |

`browser` does **not** reuse the owner's older `artha-hardening-disposable`
stack. `scripts/lib/browser-stack.mjs` generates a unique compose project,
unique loopback port and fresh credentials per run, and
`scripts/run-browser-fresh.mjs` removes only that project afterwards. No
credential is written to a committed file.

## Partial coverage is not a pass

`REQUIRED_CHECK_COVERAGE_GAPS` in the runner declares required checks whose
mapped suite exercises only part of the class. Today it holds exactly one entry:

- **backup-and-independent-recovery** — `backup-recovery` proves an encrypted
  PostgreSQL dump restores into an independent instance with RLS intact. It does
  **not** prove the application's encrypted export/restore, attachment recovery,
  or an off-host copy. The gate therefore reports `PARTIAL` and blocks with
  `RELEASE_CHECK_EVIDENCE_PARTIAL`; the check never counts as `VERIFIED` until
  the missing evidence exists and the gap entry is removed in a reviewed change.

## Both browser engines are required

`scripts/run-browser-fresh.mjs` runs the suite twice, once per engine, and both
must pass. Chromium uses the host Playwright install; Firefox is launched from
the pinned official Playwright container (matching Playwright version) because
this host's architecture has no native Firefox build. A Chromium-only result is
`FAILED`, never a partial pass, and the two per-engine JSON reports are kept as
evidence.

## Supplementary static suites

`private-v1-compose` and `browser-stack-config` check the Compose overlay contract (no published ports,
digest-pinned images, separated bootstrap/app role, migration precedes runtime,
insecure defaults absent). It is a static contract check: it does **not** prove
the stack runs, that access is private, or that TLS/Access work. `browser-stack-config` checks the generated browser-stack compose contract (unique project and credentials, loopback-only port, ownership labels, no mutable tags). It is
registered as a suite, so a failed contract blocks the full run, but it does not
implement any of the 13 checks.

## Known limits (current)

- `browser` uses the Chromium project. Firefox on this host (Ubuntu 26.04 arm64)
  is unsupported natively; the documented path is the official Playwright
  container in CI. Until that runs, Firefox is **BLOCKED**, not passed.
- `production-image` records the local image `Id` (content digest) and OCI
  revision labels; it does not push to a registry, so it cannot prove a remote
  digest was pulled by a deployment.
- `backup-recovery` is storage-level (encrypted PostgreSQL dump restored into an
  independent instance + RLS on the restored copy). The application's encrypted
  export/restore rehearsal and off-host storage remain separate evidence.
- The gate can only be `READY` on a clean, identified checkout. A dirty tree
  exits non-zero even when every suite passed, by design.

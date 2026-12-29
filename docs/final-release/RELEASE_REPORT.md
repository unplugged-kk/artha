# Release report

Decision: **NO-GO** for real financial data. Independent synthetic API/SQL reproduction found that `GET /transactions/summary` includes a voided ₹5,000 expense and a ₹25,100 investment purchase in `totalExpenses`, differing from ordinary-spending expectations. This was observed on the earlier baseline image and register-summary semantics require review before repair. See `FINANCIAL_VERIFICATION.md`. Status as of 2026-12-07; evidence is limited to the items named below, and the working tree is not a clean release artifact.

## Baseline and changes

- Earlier tested baseline: `release/personal-beta-2026-11-2x` at `15520e7997086acd13c041beff38e09313f111ac`; `origin/main` at `ef58487e52149cd6a5358c0212b5dce0df590a6a`. Current local consolidation candidate: `release/artha-private-v1` at `e5c88944c93d2fae40ba05c853dd947b1769dc66`, unpushed with additional uncommitted work. See `VPS_DEVELOPMENT_INVENTORY.md`.
- PRs #42 and #43 are already represented in the candidate but remain open; neither was merged during this work. The candidate has no CI run. Auth0's owner-only browser flows remain unverified; local authentication is the intended pilot path.
- The previously dirty OIDC patch, date fix and dependency update were committed in five unexpected local agent-created commits. The pre-change patch and owner files were preserved; those commits use the configured owner Git identity and need attribution review. Quality platform and documentation changes remain uncommitted. Do not label an image built from this dirty tree as a final release artifact. Review `git status` and `git diff` before selecting any eventual clean revision.

## Evidence

- **VERIFIED, scoped:** an isolated synthetic Linux Docker stack built from the clean baseline became healthy. The release smoke verify passed after a restart, with persisted synthetic account and transaction checks and API isolation checks. It used development-target images, not release images. See `E2E_RESULTS.md` and `LOCAL_DEPLOYMENT.md`.
- **VERIFIED, scoped:** `scripts/verify-schema.sh` exited 0 after applying retained migrations twice on top of `schema.sql` in ephemeral PostgreSQL; this does not verify every upgrade from an older database.
- **PARTIALLY VERIFIED:** 556 focused backend financial unit/service tests, 27 isolated PostgreSQL financial integration tests and 21 isolated same-database PostgreSQL backup/restore tests passed. Mixed-account tests used CSV shaped as XLSX-reader output, not an actual workbook. A broad unit run ran out of heap and is not a pass.
- **PARTIALLY VERIFIED:** an actual synthetic mixed-account XLSX passed upload, discovery, conversion, preview and posting via the API, with independently checked balances and transfer legs. A subsequent Chromium review-and-post journey with the normal service worker passed, including a differently named duplicate; error-batch atomicity and production-image behavior remain unverified. See `E2E_RESULTS.md`.
- **VERIFIED, scoped:** an encrypted synthetic backup was exported and restored to a separate application stack and PostgreSQL volume; manifests, attachment, transfer relationships and independently queried balances matched. RLS was off and this was not an off-host or production-image recovery. See `E2E_RESULTS.md`.
- **PARTIALLY VERIFIED:** the locally committed net-worth timezone fix has red-before/green-after regression evidence, 130 service tests passed, and backend type-check passed. It is not in the running clean-baseline image and has not been validated through database or browser journeys.
- **PARTIALLY VERIFIED:** targeted security review, 22 CSRF tests and 93 isolated RLS harness/enforcement/runtime-role/enable tests. The RLS-enable retry used isolated transpilation without diagnostics; deployed enforcement remains unverified. The locally committed DOMPurify update clears the frontend production audit; frontend production build, lint, type-check and 34 focused PDF tests passed. The full frontend suite was stopped without a result and the running baseline image predates the update. Security findings and the audit scope are in `SECURITY_RESULTS.md`; this is not a complete security assessment.
- **PARTIALLY VERIFIED:** Chromium signed in a synthetic user through the login form and rendered the dashboard on `localhost`; further attempted pages returned 503. A follow-up reproduced a 10-second service-worker timeout during slow development compilation; production behavior remains unverified. Screenshots and limits are in `DESIGN_AUDIT.md`.
- **PARTIALLY VERIFIED:** the quality runner (`npm run quality:test`), report viewer (`quality/dashboard/report-model.test.mjs`), and disposable PostgreSQL provisioner (`scripts/lib/quality-pg.mjs`) are implemented and tested; see `docs/quality/DISPOSABLE_DATABASE_STATUS.md` and `TEST_RESULTS.md`. The release gate remains intentionally `BLOCKED`.
- **BLOCKED:** remaining browser acceptance and substantive design review, broader browser journeys and XLSX failed-batch atomicity, independent ledger-wide SQL reconciliation, full suites, production/RLS-enforced and off-host backup recovery, Kiri Desktop verification, digest-pinned production artifacts, and private HTTPS/Access. See the matrix and individual evidence documents for current details.

## Next gates

1. Complete browser and persisted-ledger acceptance on an isolated stack, including mixed-account imports, reconciliation, budgets and investments. Fix any failures and retest.
2. Build a clean reviewed revision and production images, run the required full suites and CI, and capture matching image digests. Address unresolved dependency and security findings rather than treating a build as a release.
3. Repeat the independent-target recovery against production images and RLS as configured for the release. Configure and test approved off-host backups with the key stored separately.
4. Verify the owner's Kiri Desktop host and local persistence. Configure Tunnel and Access only with owner authorization, and verify denial for unauthorized users and access over mobile data. Do not expose PostgreSQL.
5. Obtain explicit owner approval before the first real-data import.

No production deployment, DNS change, purchase, real workbook import or owner-data deletion was performed.

## Owner decisions applied (2026-12-07)

- The five agent-created commits (`f22cbe9fd`, `e9f97ba87`, `f77d70c63`, `1b3b38736`, `e5c88944c`) were created by an AI agent using the configured Git identity. They are kept exactly as they are; authorship, messages and SHAs were not rewritten, and no co-author was invented.
- Disposable PostgreSQL provisioning, separated non-superuser `NOBYPASSRLS` application-role verification (`app-role-rls`), and the `artha-hardening-disposable` loopback stack (`RLS_MODE=enforce`) are implemented and verified (`docs/quality/DISPOSABLE_DATABASE_STATUS.md`, `TEST_RESULTS.md`). Superuser-backed suites do not prove application-role behavior.
- Hardening closure runs (2026-12-08, dirty worktree): `app-role-rls` VERIFIED (9/9 checks), `integration` VERIFIED (54/54 committed suites, 597/597 tests with `TZ=UTC`), `browser` VERIFIED on `artha-hardening-disposable` after increasing timeout to 45m (208+1 flaky = 209/209 Chromium tests; earlier 30m run recorded `BLOCKED`), `api` FAILED (2/5 suites passed, 3/5 failed due to pre-existing test drift in `auth`, `transactions`, `payees`). Release gate remains `BLOCKED (0/13 required checks implemented)`.
- `.github/workflows/ci.yml` now triggers on `release/**` for push and pull request; publishing remains main-only. Actual GitHub visibility cannot be checked until the branch is published, which has not happened.
- Financial summary contract: **20 accounting and compatibility decisions are owner-approved** (`PROPOSED_SUMMARY_CONTRACT.md`, `SUMMARY_CONTRACT_IMPACT_NOTE.md`). **Calculation implementation, `GET /transactions/ordinary-summary`, consumer migrations, schema migrations, and golden-fixture promotion are NOT yet authorized.** Wait for explicit owner authorization before implementing calculations.
- Existing synthetic resources and the leftover recovery-check database were not removed; see `SYNTHETIC_RESOURCE_INVENTORY.md`.
- Release branch: **NOT PUSHED**. Real financial data: **NO-GO**.

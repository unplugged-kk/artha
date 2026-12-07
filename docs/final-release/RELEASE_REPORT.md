# Release report

Decision: **NO-GO** for real financial data. Status as of 2026-12-07; evidence is limited to the items named below, and the working tree is not a clean release artifact.

## Baseline and changes

- Selected source baseline: `release/personal-beta-2026-11-2x` at `15520e7997086acd13c041beff38e09313f111ac`; `origin/main` at `ef58487e52149cd6a5358c0212b5dce0df590a6a`. See `BASELINE.md` for fetched remote, worktree and PR state.
- PRs #42 and #43 are already represented in the candidate but remain open; neither was merged during this work. The candidate has no CI run. Auth0's owner-only browser flows remain unverified; local authentication is the intended pilot path.
- The working tree contains a pre-existing owner OIDC test patch and other pre-existing untracked owner files, plus new release work including a net-worth timezone fix and documentation. Do not label an image built from this dirty tree as a final release artifact. Review `git status` and `git diff` before selecting any eventual clean revision.

## Evidence

- **VERIFIED, scoped:** an isolated synthetic Linux Docker stack built from the clean baseline became healthy. The release smoke verify passed after a restart, with persisted synthetic account and transaction checks and API isolation checks. It used development-target images, not release images. See `E2E_RESULTS.md` and `LOCAL_DEPLOYMENT.md`.
- **VERIFIED, scoped:** `scripts/verify-schema.sh` exited 0 after applying retained migrations twice on top of `schema.sql` in ephemeral PostgreSQL; this does not verify every upgrade from an older database.
- **PARTIALLY VERIFIED:** 556 focused backend financial unit/service tests, 27 isolated PostgreSQL financial integration tests and 21 isolated same-database PostgreSQL backup/restore tests passed. Mixed-account tests used CSV shaped as XLSX-reader output, not an actual workbook. A broad unit run ran out of heap and is not a pass.
- **PARTIALLY VERIFIED:** an actual synthetic mixed-account XLSX passed upload, discovery, conversion, preview and posting via the API, with independently checked balances and transfer legs. A subsequent Chromium review-and-post journey with the normal service worker passed, including a differently named duplicate; error-batch atomicity and production-image behavior remain unverified. See `E2E_RESULTS.md`.
- **VERIFIED, scoped:** an encrypted synthetic backup was exported and restored to a separate application stack and PostgreSQL volume; manifests, attachment, transfer relationships and independently queried balances matched. RLS was off and this was not an off-host or production-image recovery. See `E2E_RESULTS.md`.
- **PARTIALLY VERIFIED:** the net-worth working-tree timezone fix has red-before/green-after regression evidence, 130 service tests passed, and backend type-check passed. It is not in the running clean-baseline image and has not been validated through database or browser journeys.
- **PARTIALLY VERIFIED:** targeted security review, 22 CSRF tests and 93 isolated RLS harness/enforcement/runtime-role/enable tests. The RLS-enable retry used isolated transpilation without diagnostics; deployed enforcement remains unverified. A working-tree DOMPurify update clears the frontend production audit; frontend production build, lint, type-check and 34 focused PDF tests passed. The full frontend suite was stopped without a result and the running baseline image predates the update. Security findings and the audit scope are in `SECURITY_RESULTS.md`; this is not a complete security assessment.
- **PARTIALLY VERIFIED:** Chromium signed in a synthetic user through the login form and rendered the dashboard on `localhost`; further attempted pages returned 503. A follow-up reproduced a 10-second service-worker timeout during slow development compilation; production behavior remains unverified. Screenshots and limits are in `DESIGN_AUDIT.md`.
- **BLOCKED:** remaining browser acceptance and substantive design review, broader browser journeys and XLSX failed-batch atomicity, independent ledger-wide SQL reconciliation, full suites, production/RLS-enforced and off-host backup recovery, Kiri Desktop verification, digest-pinned production artifacts, and private HTTPS/Access. See the matrix and individual evidence documents for current details.

## Next gates

1. Complete browser and persisted-ledger acceptance on an isolated stack, including mixed-account imports, reconciliation, budgets and investments. Fix any failures and retest.
2. Build a clean reviewed revision and production images, run the required full suites and CI, and capture matching image digests. Address unresolved dependency and security findings rather than treating a build as a release.
3. Repeat the independent-target recovery against production images and RLS as configured for the release. Configure and test approved off-host backups with the key stored separately.
4. Verify the owner's Kiri Desktop host and local persistence. Configure Tunnel and Access only with owner authorization, and verify denial for unauthorized users and access over mobile data. Do not expose PostgreSQL.
5. Obtain explicit owner approval before the first real-data import.

No production deployment, DNS change, purchase, real workbook import or owner-data deletion was performed.

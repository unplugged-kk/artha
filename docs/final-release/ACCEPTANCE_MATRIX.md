# Release acceptance matrix

Decision: **NO-GO** for real financial data. This summary does not replace the detailed `FEATURE_ACCEPTANCE_MATRIX.md` or `docs/quality/FEATURE_TEST_COVERAGE.md`.

| Gate | Status | Evidence and boundary |
|---|---|---|
| Source discovery | PARTIALLY VERIFIED | `VPS_DEVELOPMENT_INVENTORY.md`; individual divergent changes still require review. |
| Owner change preservation | VERIFIED | Private archives, original tracked patch, bundle and previously unreachable commit refs checked; snapshot was not an atomic filesystem capture. |
| Source consolidation | PARTIALLY VERIFIED | Local `e5c88944c93d2fae40ba05c853dd947b1769dc66` plus additional uncommitted work; attribution and selected-change review open. |
| Remote publication | BLOCKED | Branch has not been pushed; release-branch CI and required gates are not established. |
| Quality platform | PARTIALLY VERIFIED | Safe orchestration and runner-owned disposable PostgreSQL provisioning implemented (`docs/quality/DISPOSABLE_DATABASE_STATUS.md`); release gate remains BLOCKED. |
| Financial correctness | FAILED | `/transactions/summary` differed from ordinary-spending expectations on synthetic baseline (`FINANCIAL_VERIFICATION.md`). The 20 financial summary accounting and compatibility decisions (`PROPOSED_SUMMARY_CONTRACT.md`) are **owner-approved**; **calculation implementation is NOT yet authorized**, and real financial data remains **NO-GO**. |
| XLSX and browser | PARTIALLY VERIFIED | One synthetic Chromium mixed-account workflow passed on development images; negative/atomicity, mobile and production remain open. |
| Security and RLS | PARTIALLY VERIFIED | Targeted tests passed on isolated harnesses; production roles, security and intended enforcement configuration remain unverified. |
| Production images | BLOCKED | No matching clean source SHA, digests and production-browser proof. |
| Recovery | PARTIALLY VERIFIED | Synthetic separate-target restore passed on one host, development images, RLS off; off-host and production remain open. |
| Local Kiri | BLOCKED | Not tested on the owner's Mac; see `LOCAL_KIRI_DEPLOYMENT.md`. |
| Real data import | BLOCKED | Workbook remains on Mac; mandatory gates and explicit owner approval required. |

# Kiri Desktop handoff

**Status: BLOCKED. Real-data import: NO-GO.** This Ubuntu VPS cannot verify the owner's Mac, Kiri Desktop, its Docker-compatible socket or its Compose feature support. The local branch `release/artha-private-v1` is unpushed and unqualified; its current local SHA `e5c88944c93d2fae40ba05c853dd947b1769dc66` is not a release approval or an available remote SHA.

## Before any Mac installation

1. Wait for a reviewed, published branch and exact tested SHA with a matching production-image and migration report. Do not use a mutable branch name as proof of the tested revision. Obtain the exact SHA from the eventual release report.
2. On the Mac, use the owner's normal Git authentication to fetch the release branch, inspect its source and verify `git rev-parse HEAD` equals that exact approved SHA. Preserve any local work before changing branches.
3. Start the owner's existing Kiri Desktop engine and check `docker version`, `docker info`, `docker context ls` and `docker compose version`. Verify actual volume persistence, health checks, Compose overrides, resource limits and networking on that engine. Do not install or replace the runtime automatically.
4. Review the production Compose and approved private-access configuration. Generate unique local secrets outside Git, secure the environment file and encryption keys, disable registration after owner provisioning, and make sure PostgreSQL has no host-published port. Standalone production Compose exposes its frontend on all host interfaces unless changed; do not expose it accidentally. Never reuse synthetic staging credentials.
5. Follow the approved, version-specific commands in the final production-image report to start frontend, backend and PostgreSQL and apply migrations. Commands and pinned image digests cannot be provided as verified until that report exists. Check readiness and logs without publishing secrets.

## Synthetic acceptance on the Mac

Before entering real data, run a freshly generated synthetic import, review mappings and balances, post only after explicit confirmation, and check the ledger independently. Run the quality suites only after their isolation guards prove they use disposable resources. Inspect their logs, screenshots, traces and blocked statuses. Restart the stack, verify persistence, create an encrypted backup and restore it to an independent disposable target, including attachments and balances. Verify an approved encrypted off-host copy and separately stored key. None of these steps has been verified on Kiri Desktop.

## Workbook boundary

The owner's workbook stays on the Mac. Never transfer it to the VPS. Local file selection, mapping, preview, validation, duplicate detection, explicit confirmation, atomic posting and independent reconciliation must be verified with synthetic fixtures before the owner approves any real import. Owner authorization is required even after technical gates pass.

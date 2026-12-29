# Daily operations

Status: **BLOCKED** for real-data operation. The only running installation is a disposable synthetic test stack; the production deployment, encrypted off-host backup, production-image restore and rollback are not yet verified. A separate-target synthetic restore using development images passed; see `E2E_RESULTS.md`. Do not use this document as evidence of a recovery point or recovery time objective.

## Synthetic environment

The current synthetic project and inspection commands are in `LOCAL_DEPLOYMENT.md`. Stopping or restarting it is not a procedure for an owner's production installation. Preserve existing volumes and owner databases; avoid `docker compose down -v` and volume pruning.

## Before daily use

- Record the exact tested source revision, image digests, Compose configuration, migration state, secure secret locations, and rollback point. Test an upgrade and rollback against disposable data before scheduling an actual upgrade. A schema migration may make a simple image downgrade unsafe; recovery must be verified against the compatible database backup.
- Configure encrypted automatic backups and appropriate retention. Verify the produced artifacts are encrypted, not merely that an encryption environment variable is set. Keep the encryption key separately from backup files and test a separate-target restore, including attachments, relationships, balances, and user access.
- Arrange an approved encrypted off-host copy. A backup on the same host does not protect against host loss. Do not upload real financial data until the owner approves the destination.
- Measure and record the actual backup interval, last successful off-host backup and independently tested recovery time. No RPO or RTO is established yet.
- On the eventual host, document start, stop and restart commands for the actual selected Compose file and verify restart after a host reboot. Check container health, backend readiness, free disk and backup freshness routinely. Logs may contain sensitive information and need restricted access.
- For restoration, use a separate disposable target first, confirm its identity and isolation, then follow the product's restore process. Restore can replace existing data: obtain owner authorization before touching a real target, and never substitute the source database for the recovery target.

Existing backup guidance: `docs/backup-restore-contract.md` and `docs/support-backup.md`. The application and chosen deployment must be tested before their instructions can be called an operational runbook for this installation.

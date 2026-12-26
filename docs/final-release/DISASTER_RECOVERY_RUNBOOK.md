# Private V1 disaster recovery

Production recovery is not verified. A previous app-level synthetic restore used a separate development stack with RLS off; see [historical evidence](RECOVERY_REPORT.md).

**VERIFIED, synthetic database only:** the rehearsal from `2026-12-10T15:45:38.963Z` to `2026-12-10T15:46:16.367Z` applied 198 migrations on an isolated PostgreSQL source, produced a 60,545-byte encrypted dump, restored two movements totalling `-220.0000` in a separate PostgreSQL server, and passed 9/9 restricted-role checks after restore. Source run `d56cc5bc-0cb9-4964-81fc-8e84bddcd589-16c1b94a`; target run `d7b31949-7f79-41e7-8de4-6e4e310dc195-3fe10858`; ciphertext SHA-256 `23b3cafdc68c6e8ed249c010a4b9ebdc1d98b2a332528650a871d92f210a9606`. This is not a production recovery-time measurement.

**VERIFIED locally, synthetic application and attachments:** production-image rehearsals `f2a8e9` and `8a993b` each passed 32/32 checks in independent disposable servers and attachment directories. After decrypting and restoring the database and attachment archive, the app booted with enforced RLS, the synthetic user signed in, and the restored attachment matched its original checksum. The other tenant saw no ledger entries and received HTTP 404 for the attachment. Restore-to-verification took 30 and 29 seconds respectively. These were dirty-worktree images and local archives, not an off-host production restore. Evidence and the private rehearsal driver are under `scoped-production/` in the preservation directory.

## Back up

- Target nightly recovery points (RPO ≤24 hours) and recovery in ≤2 hours on an approved replacement host. Targets are not measured production results. Capture a fresh backup before migrations.
- Use the dedicated synthetic cluster only. Store an encrypted PostgreSQL custom-format dump and co-timed encrypted attachment backup when using filesystem attachment storage. Pause writes to coordinate the two, or use a verified consistent provider-specific snapshot. Do not copy raw PostgreSQL data files from a running server.
- Record release SHA, migration versions, PostgreSQL image and client version, operator, timestamps and ciphertext SHA-256. Record role names, grants and ownership policy without passwords. The deployment provisions the restricted application role with new credentials and refreshes grants; retain application encryption and session key recovery decisions in the secret store, not in the dump.
- Use an existing approved private off-host destination via an authenticated encrypted transport. Use a backup encryption recipient whose private key is not on the origin. Limit write/read credentials separately, preserve previous backups, and alert on the first failed job or a recovery point older than 24 hours. Do not enable automatic deletion before retention is approved. Verify uploaded ciphertext and independently confirm it is not public. No workbook is included.

For the filesystem attachment provider, run in a Bash subshell with `release_compose` defined in the [deployment runbook](PRODUCTION_DEPLOYMENT_RUNBOOK.md). Set `BACKUP_DIR` to a private existing directory outside `ATTACHMENT_HOST_DIR`, and `BACKUP_RECIPIENT` to the independently verified fingerprint of the operator's GPG encryption key. Schedule a maintenance window: the command stops the backend during capture and restarts it on exit. Stop any out-of-band writers or migration jobs before starting.

```bash
set -euo pipefail
umask 077
stage=$(mktemp -d "$BACKUP_DIR/.private-v1.XXXXXXXX")
trap 'release_compose start backend' EXIT
release_compose stop backend
release_compose exec -T postgres sh -ec \
  'exec pg_dump -Fc --no-owner --no-acl -U "$POSTGRES_USER" "$POSTGRES_DB"' \
  | gpg --batch --encrypt --recipient "$BACKUP_RECIPIENT" --output "$stage/ledger.pgdump.gpg"
tar -czf - -C "$ATTACHMENT_HOST_DIR" . \
  | gpg --batch --encrypt --recipient "$BACKUP_RECIPIENT" --output "$stage/attachments.tar.gz.gpg"
release_compose start backend
trap - EXIT
(cd "$stage" && sha256sum ledger.pgdump.gpg attachments.tar.gz.gpg > SHA256SUMS && sha256sum -c SHA256SUMS)
archive="$BACKUP_DIR/$(date -u +%Y%m%dT%H%M%SZ)-$(basename "$stage" | cut -d. -f3)"
mv -T --no-clobber "$stage" "$archive"
test ! -e "$stage"
```

Upload the finished directory using the approved destination's transfer procedure. Treat any failure as a failed backup; never upload staging directories. Do not mark success until the remote checksum is verified. The storage destination, retention enforcement and alert transport are still unverified.

## Restore and prove

1. Select a backup with a verified manifest. Fetch it over the approved encrypted transport and verify the ciphertext checksum. Use a **new** isolated Compose project, PostgreSQL volume and attachment directory with no tunnel or public listener. Match the PostgreSQL major version and verify capacity.
2. Use the recovery identity to decrypt into `pg_restore --single-transaction --exit-on-error --no-owner --no-acl` against the new empty database. Verify the attachment archive contents before extracting it as an unprivileged account into the new empty attachment directory. Do not restore onto the original or an existing recovery target. Use `pipefail` for the decrypt-to-restore pipelines and avoid writing an unencrypted dump or archive to disk.
3. Reapply the reviewed migration/runtime role setup and migrate forward only if the restored schema and selected release are compatible. Start the app as the restricted role with enforcement. Verify counts and restore points, role attributes, default-deny and cross-tenant behavior, login, ledger views, attachments and balances. Record duration, data age and any failed check.
4. Reconnect only after validation and approval under the private Access policy. Keep the old volumes and previous backups intact.

## Rehearsal command

```sh
TZ=UTC timeout 10m node scripts/private-v1-pg-recovery.mjs
```

This requires Docker, a local PostgreSQL image or registry access, and GPG. It creates two runner-owned servers, restores an encrypted synthetic dump into an independent server, and checks ledger totals and restricted-role behavior. Its output is not evidence for attachment restore, app boot/connectivity, off-host storage, or a deployed recovery point.

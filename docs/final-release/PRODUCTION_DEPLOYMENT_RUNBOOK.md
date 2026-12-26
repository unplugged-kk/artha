# Private V1 production deployment runbook

**Execution status: not deployed.** This runbook defines release prerequisites and operator actions. Rendering the stack is not evidence that these actions succeeded.

## Before accepting traffic

1. Use a clean, approved release SHA. Require a passing full quality gate for that SHA, published backend and frontend digests matching its provenance, passing scanner results, and a fresh synthetic recovery rehearsal. Keep the previous known-good released configuration, digests and recovery point; the first launch has no prior private-V1 release, so its fallback is to leave the hostname disconnected and preserve the database.
2. Confirm the Cloudflare account, zone, hostname, identity allowlist and plan. Create a dedicated Access application covering the entire hostname with explicit allow rules only. Set `cloudflared` Access token validation with the exact team and application audience for the origin service. Confirm this before publishing the DNS route. Do not repurpose another active tunnel or skip token validation.
3. Use a new Compose project with a new synthetic PostgreSQL volume and set `BACKUP_HOST_DIR` and `ATTACHMENT_HOST_DIR` to dedicated new directories. Set host directory permissions so the non-root runtime can write without widening host access. Put configuration and required secrets in a host-only file readable only by the operator. Do not share its contents, resolved Compose JSON or container environment. Set `PUBLIC_APP_URL` to the confirmed `https://` origin, with no path or trailing slash. Keep registration closed and arrange the initial synthetic account via an isolated, controlled bootstrap before activating the hostname. Keep the Mac workbook local and do not transfer an existing database to this project.
4. In the environment file set `ARTHA_BACKEND_IMAGE`, `ARTHA_FRONTEND_IMAGE`, `ARTHA_POSTGRES_IMAGE`, and `ARTHA_TUNNEL_IMAGE` to the manifest's digest-qualified references. Supply distinct bootstrap and restricted database role credentials; RLS is forced in the private overlay. Set a unique JWT secret, encryption key, and tunnel token. Use the selected OIDC app's private client credentials and authorized callback/logout URLs. Check that the only permitted identities can complete Access and application sign-in independently.

## Start and verify

On the designated VPS from the reviewed checkout, with Compose supporting `!reset` and `!override` (config tests used 2.40.3):

```sh
release_compose() {
  docker compose --env-file "$ARTHA_PRIVATE_ENV_FILE" -p artha-private-v1 \
    -f docker-compose.prod.yml -f docker-compose.cloudflare.yml \
    -f docker-compose.private-v1.yml "$@"
}

images=$(release_compose --profile private-edge config --images) || exit 1
printf '%s\n' "$images" | awk 'NF {n++; if ($0 !~ /@sha256:[a-f0-9]+$/ || length($0)-index($0,"@sha256:") != 71) bad=1} END {exit (!n || bad)}' || exit 1
release_compose --profile private-edge pull
# Keep the tunnel stopped until Access, its audience validation and DNS are confirmed.
release_compose up -d --wait frontend
release_compose ps -a
```

Compare the rendered image references with the manifest, not merely the suffix format. Any step failure stops this procedure. The backend runtime starts only after migration succeeds, with the migration credential absent from its environment. Record the migration version and runtime role facts by querying PostgreSQL as the restricted role (not from the bootstrap account). Record readiness and liveness without logging bearer tokens, identity cookies, or financial data.

Once the Access application and tunnel route are verified, run `release_compose --profile private-edge up -d --wait cloudflared`. Do not enable that profile in the production environment file: a routine startup without the profile must not start the tunnel. From outside the origin network verify unauthenticated API and page requests stop at Access, a non-allowed identity is denied, an allowed synthetic user can log in and out, and expired app sessions and cross-owner requests are rejected. Verify TLS and no public ports. `cloudflared` being healthy is not proof of authentication. Follow the browser acceptance matrix and capture redacted evidence keyed to the release SHA. Test backups and alerts against the synthetic environment before marking it live.

## Operate and roll back

- Restart the application with `release_compose restart backend frontend` only for a runtime restart. An upgrade pulls reviewed digests and runs the migration container before starting the backend. Take and verify an encrypted recovery point before migrating.
- If release checks fail after deployment, disconnect traffic first by stopping the dedicated connector (`release_compose stop cloudflared`) or suspending the Access route. Do not relax Access or expose a debugging port. Preserve logs, containers and volumes.
- Roll back by selecting the previous manifest and checking schema compatibility. If incompatible, restore the verified pre-upgrade backup into a **separate** volume and point the previous configuration at the restored database only once checks pass. Do not revert schema on the live volume. Verify private smoke and health before restoring traffic.
- For incident response, revoke Access sessions and disable the affected application account or sessions, rotate its credentials in the secret store, and rerun unauthorized/authorized checks. Rotate bootstrap/runtime DB secrets with the migration workflow and `RLS_MODE=enforce`; restart affected processes and verify readiness. Rotate a compromised tunnel token with the existing account's approved procedures; stop the old connector rather than exposing an alternative origin.
- See [disaster recovery](DISASTER_RECOVERY_RUNBOOK.md) for backup evidence and restore prerequisites.

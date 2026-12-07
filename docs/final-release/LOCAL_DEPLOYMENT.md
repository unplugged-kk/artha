# Local deployment

Status: **PARTIALLY VERIFIED** - isolated synthetic development-target stack on this Linux host only. This is not the owner's Kiri Desktop environment or a release installation. Do not enter real financial data.

## Observed synthetic environment

Docker Engine 29.1.3 and Compose 2.40.3 were available. A clean `git archive` of baseline `15520e7997086acd13c041beff38e09313f111ac` was extracted to `/tmp/artha-synthetic-release-Y1C6gW`; the temporary E2E Compose copy was modified to bind the frontend and backend to loopback and give PostgreSQL a dedicated named volume. No existing owner volume was selected.

- Project: `artha-final-synthetic`
- Frontend: `http://127.0.0.1:3001`
- Backend: `127.0.0.1:3000`; liveness `/api/v1/health/live`
- PostgreSQL: internal only; dedicated `synthetic_pg` named volume
- Frontend, backend and PostgreSQL reported healthy. API smoke verification after container restart passed; see `E2E_RESULTS.md` for timestamps and evidence limits.

Inspect this synthetic stack only:

```sh
docker compose -p artha-final-synthetic -f /tmp/artha-synthetic-release-Y1C6gW/docker-compose.e2e.yml ps
docker compose -p artha-final-synthetic -f /tmp/artha-synthetic-release-Y1C6gW/docker-compose.e2e.yml logs --tail=100
```

The temporary Compose file, its test credentials, test volume, and development images are not an approved personal deployment. Logs can contain sensitive information; do not publish them without review. Do not run `down -v`, prune volumes, or remove existing databases as part of troubleshooting.

## Remaining real-installation gates

1. Owner runs Docker-compatible engine discovery on the Kiri Desktop host (`docker version`, `docker info`, `docker context ls`, `docker compose version`) and checks available ports and disk space. This host cannot establish those facts.
2. Build and test production-target images from a clean, reviewed source revision; capture immutable image digests. Configure unique secrets outside version control, persistent database/attachments/backups, health and startup ordering, and loopback-only or private tunnel networking. The standalone production Compose frontend port binds all interfaces by default; do not expose it inadvertently.
3. Verify migrations, login, browser financial journeys and restart persistence using synthetic data, and repeat the separate-target encrypted restore on production images and test the intended RLS configuration. A synthetic development-image rehearsal passed; see `E2E_RESULTS.md`. Disable registration after provisioning; do not enable public access without an independently verified Access policy.
4. Owner approves first real-data import only after all mandatory financial, security and recovery gates pass. The current candidate has not met those gates.

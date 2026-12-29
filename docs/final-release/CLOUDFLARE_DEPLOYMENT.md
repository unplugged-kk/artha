# Cloudflare deployment

Status: **CODE VERIFIED / BLOCKED on owner access**. Nothing here was deployed. No Cloudflare account, zone, DNS record, tunnel, Access policy or hostname was created, read or tested. All Cloudflare product statements below were fetched from the official documentation and plan pages on **2026-12-07** and are cited inline.

Recommendation, unchanged: **Option A — the existing Docker stack on the owner's host, reached only through a Cloudflare Tunnel and gated by Cloudflare Access.** Do not move the backend to Workers and do not migrate the database off PostgreSQL today.

## 1. Why the backend stays on the host

The backend is a long-running NestJS process with recurring work that must fire whether or not a user is present:

- `backend/src/backup/auto-backup.service.ts:979` — hourly automatic backup (`@Cron("0 * * * *")`).
- `backend/src/net-worth/net-worth.service.ts:277` — every 30 minutes.
- `backend/src/system-alerts/system-alert-monitor.service.ts:65` — every 15 minutes.
- `backend/src/scheduled-transactions/scheduled-transactions.service.ts:463` — hourly, plus a weekday market-close job at `:632`.
- `backend/src/import/mny/mny-import-job.service.ts:738` and `backend/src/import/mny/mny-staging.service.ts:160` — hourly.
- MCP HTTP sessions are held in process memory: `backend/src/mcp/mcp-http.controller.ts:L124-L136` keeps `transports`, `servers`, `sessionUsers` and `sessionCreatedAt` maps in the controller instance. Two replicas would not share those sessions.

That combination makes a request-driven, scale-to-zero runtime and horizontal scaling unsuitable without a separate design and verification of scheduled work and session behavior. An always-on single instance is the conservative assumption for this evaluation, not a guarantee.

## 2. What the repository already provides

`docker-compose.cloudflare.yml` is a Compose overlay for the production stack. Rendered on 2026-12-07 with dummy values:

```sh
CLOUDFLARE_TUNNEL_TOKEN=dummy POSTGRES_PASSWORD=dummy JWT_SECRET=dummy \
REFRESH_TOKEN_SECRET=dummy ENCRYPTION_KEY=dummy0123456789abcdef0123456789 \
POSTGRES_USER=artha POSTGRES_DB=artha \
docker compose -f docker-compose.prod.yml -f docker-compose.cloudflare.yml config
```

Exit 0. The rendered configuration adds the `cloudflared` service (image `cloudflare/cloudflared:latest`), wires `TUNNEL_TOKEN` from `CLOUDFLARE_TUNNEL_TOKEN`, sets `CLIENT_IP_HEADER: CF-Connecting-IP` on the frontend, and **publishes no host ports at all** — the overlay's `ports: !reset []` removes the frontend's mapping. PostgreSQL and the backend were already unpublished in `docker-compose.prod.yml`. The overlay fails fast when the token variable is unset (`${CLOUDFLARE_TUNNEL_TOKEN:?…}`).

Two gaps before this is a release artifact:

1. `docker-compose.prod.yml:23` and `:116` reference `ghcr.io/unplugged-kk/artha-backend:latest` and `…-frontend:latest`, and the overlay uses `cloudflare/cloudflared:latest`. Mutable tags cannot identify a release. Pin application images to digests, and pin `cloudflared` to a version tag at minimum.
2. The tunnel token is a credential. It belongs in the host `.env`, not in the repository or in a Compose file.

## 3. Tunnel + Access setup (owner actions)

Cloudflare Tunnel works by having `cloudflared` open **outbound-only** connections to Cloudflare's network, so no inbound port or public IP is required (https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/, fetched 2026-12-07). The repository overlay follows exactly that model.

Steps, in order, with the point at which owner credentials are required:

1. **Owner:** confirm a Cloudflare account and a zone the owner controls, and decide the hostname. The repository must not invent one; `PUBLIC_APP_URL` in `.env.example` is a placeholder.
2. **Owner:** in Zero Trust → Networks → Tunnels, create a tunnel and copy its token. The token is not to be pasted into a report, ticket or log.
3. Give the tunnel one public hostname whose origin service is `http://frontend:3000` (or the configured `FRONTEND_PORT`).
4. **Owner:** put `CLOUDFLARE_TUNNEL_TOKEN` and `PUBLIC_APP_URL` into the host `.env`, then start:
   ```sh
   docker compose -f docker-compose.prod.yml -f docker-compose.cloudflare.yml up -d
   ```
5. **Owner:** create an Access application for that hostname with a policy that allows only the owner's verified identity — for a single-household app, a one-time PIN to the owner's address or a policy restricting the owner's IdP group. Every other identity must be denied.
6. Verify, and record the evidence: (a) an unauthenticated request from outside the home network is stopped at the Access login, not by the app; (b) the same request from a phone **on mobile data** (not home Wi-Fi) behaves the same; (c) `docker compose ps` shows no published host port; (d) `http://<host-lan-ip>:<frontend-port>` is *not* reachable from another device, so the tunnel really is the only way in.
7. **Owner:** disable open registration once the owner's account exists (`REGISTRATION_ENABLED`, `.env.example:145` defaults to `true`).

`CLIENT_IP_HEADER=CF-Connecting-IP` is only safe while the frontend is unreachable except through the tunnel — the overlay comment says so, and it is correct: anyone who can reach the frontend directly could forge that header and defeat rate limiting and device records. If a port is ever published again, remove the setting.

### Access plan and seat limits

The published plan page (https://www.cloudflare.com/plans/, fetched 2026-12-07) lists Zero Trust **Free**: `$0` under the published terms, user limit **50 users**, community support, 24-hour log retention; **Pay-as-you-go**: `$7 /user/month` with no user limit. A household install sits inside the free tier. Seats are consumed per user on **authentication**, and users hold the seat until removed — a bypass policy or a service token avoids consuming seats (https://developers.cloudflare.com/cloudflare-one/team-and-resources/users/seat-management/index.md, fetched 2026-12-07).

### Upload size

Cloudflare caps the request body by **zone plan, not Workers plan**: Free **100 MB**, Pro **100 MB**, Business **200 MB** (https://developers.cloudflare.com/workers/platform/limits/index.md, fetched 2026-12-07). Artha's `.mny` import defaults to `MNY_IMPORT_LIMIT_MB=300` (`backend/src/import/mny/mny-import.controller.ts:61-63`). A `.mny` file between 100 MB and 300 MB cannot be posted through the tunnel on Free or Pro. CSV/XLSX uploads are also subject to the applicable request-size limit. Larger imports require a separately secured and owner-approved local path or must be deferred; do not expose the origin on a LAN merely to bypass the limit.

## 4. Cloudflare Containers — evaluated, not recommended today

Documented behaviour that matters for Artha (https://developers.cloudflare.com/containers/platform-details/, fetched 2026-12-07):

- A container is only reachable through its Durable Object; lifecycle is controlled by the DO (`ctx.container`), and an **inactivity timeout**, `signal()`, `destroy()`, a rollout or a process exit stops the instance. "If startup fails or the process exits early, the instance returns to the stopped state."
- **All disk is ephemeral by default.** When an instance sleeps, the next start uses a fresh disk from the image. Persistence needs snapshots or FUSE over R2, and Cloudflare explicitly says not to expect SSD-like performance from FUSE. Snapshots are free during the public beta (https://developers.cloudflare.com/containers/pricing/).
- At least one documented feature — inbound TCP to Workers — is itself in public beta (same page).

Consequences for Artha: the scheduled jobs listed in §1 either stop while the instance sleeps, or force the instance to stay awake and be billed as always-on. The backend also wants a writable filesystem for attachments and backups (`docker-compose.prod.yml` mounts `/data/attachments` and `/data/backups`), which on Containers means snapshots, FUSE-on-R2, or pushing attachments to R2 through the existing S3 provider. And `DATABASE_HOST=postgres` on a Compose network has no equivalent: the database would have to be a separate managed PostgreSQL reachable from the container.

None of this was tested. It is a cost and risk conclusion, not a compatibility result.

## 5. Next.js on Cloudflare — evaluated, not attempted

Current official guidance changed: the Next.js framework guide now says Cloudflare **recommends `vinext`** "as the default way to run Next.js applications on Cloudflare Workers", with `vinext init` for existing apps, and OpenNext is presented as the path for people *already* on it. vinext itself is **in beta**, and the guide says to run `vinext check` and review the compatibility dashboard before adopting it for an existing production app (https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/, fetched 2026-12-07). The repository's `docs/deployment/cloudflare.md` predates this and describes only OpenNext; that section is now stale.

Artha's frontend is Next.js `^16.2.11` with React `^19.2.4` (`frontend/package.json:32,35`) and depends on `sharp`, `pdfjs-dist`, `jspdf`/`jspdf-autotable` and a vendored `@techstark/opencv-js` (`frontend/package.json:24,29,30,34,53`), plus a Node-runtime proxy at `frontend/src/proxy.ts`. That is a lot of runtime surface to validate through a beta adapter.

Position: **do not migrate the frontend today.** The tunnel reaches the existing container, so the frontend gains nothing operationally from being on Workers. If it is ever tried, it must be a production build plus browser journeys on a throwaway branch — a build that compiles is not evidence.

## 6. Database decision

PostgreSQL stays the source of truth.

- **Chosen:** local PostgreSQL 16 on a persistent volume, reachable only on the Compose network, behind the tunnel. This is what `docker-compose.prod.yml` already does.
- Rejected for now: **D1** (different engine, no gain for a single-household app, and it would rewrite the ledger).
- Rejected for now: **Hyperdrive** in front of a local database. Hyperdrive is for Workers connecting out to a database (100,000 queries/day free, then `$0.40`/million per https://www.cloudflare.com/plans/). Artha's backend is not a Worker, so it would be an unused component.
- Not evaluated: Cloudflare Containers + external managed PostgreSQL. It adds a vendor for the database and does not remove the PostgreSQL requirement.

## 7. What is blocked

| Item | State | Why |
|---|---|---|
| Account, zone, hostname | **BLOCKED** | Owner credentials and DNS ownership required. |
| Tunnel created, token installed | **BLOCKED** | Owner action; token must not be handled by the agent. |
| Access policy denying other identities | **BLOCKED** | Requires the owner's identity provider. |
| External reachability from mobile data | **BLOCKED** | Follows from the above. |
| Production-target stack start | **UNVERIFIED** | The only stack exercised was the E2E development-target build; see `E2E_RESULTS.md`. |
| Containers / Workers migration | **DEFERRED** | Not attempted, and not needed for the private install. |

Nothing in this document is a claim that private access works.

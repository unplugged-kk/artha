# Cloudflare costs

All prices were read on **2026-12-07** from the official Cloudflare pages cited inline. Cloudflare bills in **USD**; INR figures use the ECB reference rate for **2026-12-04**, USD/INR **92.98** (`curl https://api.frankfurter.dev/v1/latest?base=USD&symbols=INR` → `{"date":"2026-12-04","rates":{"INR":92.98}}`). The rupee numbers are indicative conversions of a USD bill, not the amount an Indian card is debited: card FX markup and GST are excluded and depend on the instrument.

Budget cap: **$10/month** for a Cloudflare experiment. Option A may fit under the modeled assumptions; the owner's domain and actual usage are unknown. Option B's total is unpriced, and the modeled always-on Option C exceeds the cap before database costs.

## Published unit prices used

| Item | Price | Source (fetched 2026-12-07) |
|---|---|---|
| Zero Trust Free (Tunnel + Access), ≤50 users | **$0** at the published pricing | https://www.cloudflare.com/plans/ |
| Zero Trust Pay-as-you-go | **$7 / user / month**, no user limit | same |
| Workers Paid (minimum per account) | **$5 / month** | https://developers.cloudflare.com/workers/platform/pricing/ |
| Workers included / overage | 10 M requests, then **$0.30 / M**; 30 M CPU-ms, then **$0.02 / M CPU-ms** | same |
| Workers Free | 100 k requests/day, 10 ms CPU/request | same |
| Containers (in Worker Paid) | **25 GiB-hours** memory, **375 vCPU-minutes**, **200 GB-hours** disk included | https://developers.cloudflare.com/containers/pricing/ |
| Container memory overage | **$0.0000025 / GiB-second** | same |
| Container CPU overage | **$0.000020 / vCPU-second** | same |
| Container disk overage | **$0.00000007 / GB-second** | same |
| Container egress | **$0.04 / GB** ("Everywhere Else"), 500 GB/month included; $0.025/GB North America & Europe (1 TB included) | same |
| Container snapshots | free during public beta; price unannounced | same |
| R2 Standard storage | 10 GB-month free, then **$0.015 / GB-month** | https://developers.cloudflare.com/r2/pricing/ |
| R2 Class A / Class B | 1 M / 10 M free, then **$4.50 / M** and **$0.36 / M** | same |
| R2 egress | **free** | same |
| Cloudflare Registrar | at-cost, "starting at **$7.85**" (per registration term; TLD-dependent) | https://www.cloudflare.com/plans/ |

Tunnel has **no line item** on the published price list. Treat "$0 for the tunnel" as the observed state of Cloudflare's price page, not a contractual guarantee: the only Zero Trust charge shown is the $7/user/month tier above 50 users.

## Option A — Private local host (recommended)

Docker-compatible host + Cloudflare Tunnel + Cloudflare Access; PostgreSQL stays local.

| Line | Monthly USD | Monthly INR |
|---|---|---|
| Zero Trust Free (Tunnel + Access, 1–2 users) | $0.00 | ₹0 |
| Domain, if registered via Cloudflare Registrar (at-cost, starting $7.85 per term ÷ 12) | $0.65 | ₹61 |
| Host electricity / hardware | **unknown** — owner's own machine, not priced | — |
| **Illustrative Cloudflare subtotal** | **$0.00 without a new domain, or from $0.65 with the cited starting-price assumption** | **₹0 or from ₹61** |

This is not an upper bound: the actual domain price, usage, plan limits and other charges must be checked for the owner's account. Access has a published free tier up to 50 users.

- Operational complexity: **low.** One existing Compose overlay, one container, one dashboard object.
- Data security: PostgreSQL stays on the owner's host, but application requests and responses transit Cloudflare and approved off-host backup copies leave the host. The security of the deployment depends on access policy, endpoints and key handling.
- Availability: bounded by the owner's host and home power/network. No Cloudflare SLA applies to the origin.
- Backup/restore: unchanged from the local procedure; recovery does not depend on Cloudflare at all.
- Limitations: home upload bandwidth; 100 MB request cap on Free/Pro (see `CLOUDFLARE_DEPLOYMENT.md` §3); a stale WIP net-worth change means the app is not yet cleared for real data for independent reasons.

## Option B — Managed application hosting (frontend at the edge, backend + PostgreSQL elsewhere)

| Line | Monthly USD | Monthly INR |
|---|---|---|
| Workers Paid (frontend/edge) | $5.00 | ₹465 |
| Zero Trust Free (Access) | $0.00 | ₹0 |
| Persistent backend host (Railway / Fly / VPS) | **unknown** — vendor-dependent, not quoted here | — |
| Managed PostgreSQL | **unknown** — vendor-dependent, not quoted here | — |
| **Cloudflare-only subtotal** | **$5.00** | **₹465** |

Not priced because no vendor was evaluated and no price page was read this session; inventing a figure would be worse than leaving it blank. Realistically the Cloudflare subtotal is the *smallest* part of this option.

- Operational complexity: **high.** Three vendors, a cross-cloud database connection, and a frontend migration to a beta adapter (vinext, §5 of the deployment doc).
- Data security: financial data now sits with a managed database vendor; the database is reachable from a third-party network.
- Availability: better than A in principle (edge frontend, managed DB backups).
- Backup/restore: vendor-dependent; must be re-verified, and the existing `beta-recovery-rehearsal.mjs` expectations would need a new target.
- Limitations: duplicate cost and duplicate trust surface for a single-household app.

## Option C — Cloudflare Containers + external PostgreSQL + R2

Workers Paid $5 plus an always-on container. Modelled at 730 hours/month, billed on provisioned memory/disk and active CPU only:

| Instance type | Memory (incl. → overage) | Disk (incl. → overage) | USD/month | INR/month |
|---|---|---|---|---|
| `basic` 1 GiB / 4 GB | 730 GiB-h − 25 = 705 → $6.35 | 2920 GB-h − 200 = 2720 → $0.69 | **$12.03** | **₹1,119** |
| `standard-1` 4 GiB / 8 GB | 2920 GiB-h − 25 = 2895 → $26.06 | 5840 GB-h − 200 = 5640 → $1.42 | **$32.48** | **₹3,020** |
| `standard-2` 6 GiB / 12 GB | 4380 GiB-h − 25 = 4355 → $39.20 | 8760 GB-h − 200 = 8560 → $2.16 | **$46.35** | **₹4,310** |

Add: container egress (a household stays inside the 500 GB allowance), Durable Object usage (billed separately; not estimated), **managed PostgreSQL (unknown, vendor-dependent)**, and R2 for attachments/backups if the container has no persistent disk. CPU overage is small at household load — 375 vCPU-minutes included; a container active 0.02 vCPU for 730 h is 876 vCPU-minutes, i.e. $0.60/month of overage.

- Operational complexity: **highest.** Separate database vendor, ephemeral-disk handling, rollout semantics, beta-priced snapshots.
- Data security: application code and customer data leave the host; the database sits with a third party.
- Availability: an always-on instance is modeled, not guaranteed; scale-to-zero and the scheduled jobs in `CLOUDFLARE_DEPLOYMENT.md` §1 conflict.
- Backup/restore: needs a redesign — the existing `/data/backups` volume has no equivalent.
- Limitations: **$12.03 is the floor and already exceeds the $10/month cap**; realistic backend sizing (`standard-1`) is $32.48 before the database.

## R2 for off-host encrypted backups (all options)

R2's free tier is 10 GB-month storage, 1 M Class A and 10 M Class B operations, with free egress. A household ledger's compressed nightly backups with a 30-day retention are, by inference, far inside that: even 30 × 300 MB ≈ 9 GB-month. Past the tier, 10 GB costs **$0.15/month** ($0.015/GB-month), i.e. **₹14**. Operation counts for a handful of uploads and restores per month are negligible.

An actual workload within all free-tier limits may incur no R2 charge; backup size, operation counts, retention and applicable terms must be measured. No bucket, key or upload was created, and encryption plus a restore drill are unverified (see `SECURITY_RESULTS.md`).

## Comparison

| | A — Local + Tunnel | B — Managed app hosting | C — Cloudflare Containers |
|---|---|---|---|
| Cloudflare USD/month | $0 without a new domain; from $0.65 with cited domain starting price | $5.00 + unknown | $12.03 – $46.35 + unknown |
| INR/month | ₹0 or from ₹61 | ₹465 + unknown | ₹1,119 – ₹4,310 + unknown |
| Under $10 cap | **possible; actual costs unknown** | unknown in total | **no**, under modeled always-on assumptions |
| Complexity | low | high | highest |
| Data leaves host | application traffic transits Cloudflare; off-host backup optional | yes | yes |
| Backup portability | full | vendor-dependent | needs redesign |
| Works with hourly crons | yes | yes (long-running host) | conflicts with sleep |

**Recommendation:** Option A, with an encrypted off-host backup such as R2 after estimating actual usage and obtaining owner approval. Revisit C only if the owner later wants to retire the local host, and price the database first — it is the missing number in both B and C.

## Unknowns this report does not resolve

- Managed PostgreSQL and alternative backend hosts (B, C): no vendor price read.
- Container snapshot pricing: unannounced (beta).
- Durable Object billing for a single always-on container: not estimated.
- Domain price for the owner's actual TLD: the published figure is a "starting at" price.
- Host electricity and hardware depreciation for Option A.
- GST and card FX markup on any USD charge.

# VPS development inventory

Observed 2026-12-07T08:15Z on the Ubuntu VPS at `/home/ubuntu/git/artha`. This is a live observation, not a restatement of earlier reports. **The working tree moved during this inventory**: the checked-out branch changed from `release/personal-beta-2026-11-2x` to a new `release/artha-private-v1` while the inventory was running. Both states are recorded below with timestamps.

A read-only-assigned runtime agent unexpectedly switched branches and created five local commits before the full-worktree preservation job finished. Its earlier pre-change tracked patch and Git bundle are readable; the later full-worktree archives and bundles passed checksum verification. See §6. No push or merge occurred.

## 1. Repository

| Fact | Value |
|---|---|
| Root | `/home/ubuntu/git/artha` |
| Remote | `https://github.com/unplugged-kk/artha` (public) |
| Default branch | `main` |
| `origin/main` | `ef58487e52149cd6a5358c0212b5dce0df590a6a` (2026-11-18, "Merge pull request #41") |
| Tags | none (local and remote) |
| `main` protection | none — `branches/main/protection` returns 404 "Branch not protected" |
| Fetch | `git fetch --prune origin --tags` ran clean; a later `git fetch --dry-run` showed no further remote change |

## 2. Current checkout

| Fact | Value |
|---|---|
| Branch | `release/artha-private-v1` (not on the remote; created locally during this session) |
| HEAD | `e5c88944c93d2fae40ba05c853dd947b1769dc66` |
| Ahead / behind `origin/main` | 35 / 0 |
| Ahead / behind `origin/release/personal-beta-2026-11-2x` | 5 / 0 |
| Upstream | none configured |
| Uncommitted tracked changes | none |
| Staged | none |
| Untracked | `.commandcode/settings.json`, `.commandcode/taste/taste.md`, `.commandcode/taste/taste/taste.md`, `.ignore` |
| Stashes | none (`git stash list` empty; reflog has no `stash` ref) |
| Detached HEAD worktrees | none |

Untracked `.commandcode/` (24K) and `.ignore` (4K) are tool configuration, preserved verbatim outside Git.

## 3. Branch topology

Local branches with upstream state (`git branch -vv`, `git rev-list --left-right --count <b>...origin/main`):

| Branch | SHA | Upstream | vs `origin/main` |
|---|---|---|---|
| `release/artha-private-v1` | `e5c88944c` | none | 35 ahead |
| `release/personal-beta-2026-11-2x` | `15520e799` | `origin/…` in sync | 30 ahead |
| `main` | `862626cce` | `origin/main` behind 33 | stale, fast-forwardable (is an ancestor of `origin/main`) |
| `fm/artha-personal-beta-release-01` | `01d62dc95` | in sync | 0 ahead / 23 behind |
| `fm/artha-fund-categories-01` | `9cb1e046b` | behind 8 | 0 ahead / 42 behind |
| `fm/artha-mission-status` | `69cdadd5b` | upstream gone | 28 ahead / 182 behind |
| `fm/artha-productization-01` | `8abd9f4be` | upstream gone | 0 ahead / 120 behind |
| `fm/artha-fund-comparison-01` | `ac50eb2fe` | upstream gone | 0 ahead / 38 behind |
| `fm/artha-fund-comparison-ui-01` | `8efe6cd11` | upstream gone | 0 ahead / 36 behind |
| `work/artha-design-system` | `7ed50e1bd` | `origin/main` (ahead 98) | 98 ahead / 0 behind |
| `work/productization-mvp` | `2a2c588fa` | `origin/main` (ahead 16) | 16 ahead / 0 behind |

Remote heads:

| Branch | SHA | Relation to `origin/main` |
|---|---|---|
| `main` | `ef58487e5` | — |
| `codex/beta-translations` | `ef6bfbf69` | contained in `main` |
| `fm/artha-fund-categories-01` | `14e310ae2` | contained in `main` |
| `fm/artha-personal-beta-release-01` | `01d62dc95` | contained in `main` |
| `release/personal-beta-2026-11-22` | `c73b68493` | contained in `main` |
| `feat/auth0-integration` | `a4a60b351` | 7 ahead / 0 behind |
| `fix/tz-independent-tests` | `d0bc18095` | 1 ahead / 0 behind |
| `release/local-e2e-2026-11-18` | `b523c02a7` | 7 ahead / 0 behind |
| `release/personal-beta-2026-11-2x` | `15520e799` | 30 ahead / 0 behind |

`release/artha-private-v1` does **not** exist on the remote. Nothing was pushed.

Worktrees (3, none detached):

| Path | Branch | HEAD | Working tree |
|---|---|---|---|
| `/home/ubuntu/git/artha` | `release/artha-private-v1` | `e5c88944c` | untracked-only |
| `/home/ubuntu/git/artha-design` | `work/artha-design-system` | `7ed50e1bd` | clean |
| `/home/ubuntu/git/artha-productization` | `work/productization-mvp` | `2a2c588fa` | clean |

`../artha-auth0` does not exist on this VPS. `/Users` does not exist, so this host is not the owner's Mac and the workbook boundary is not at risk from this host.

## 4. Changes present in multiple places

- **`d17d30da6`** — a dangling commit-parented WIP entry ("WIP on fm/artha-personal-beta-release-01") whose only content, the scan-original handling in `backend/src/backup/backup-attachment-transfer.service.ts`, is **already present in `15520e799` and in HEAD** (`git grep orphanedOriginals`). No unique content. Its parent `44865d42f` is in `origin/main`.
- **Golden fixture** — `backend/test/integration/golden-financial-fixture.integration.spec.ts` is byte-identical between `work/productization-mvp` (blob `9415f2f56446f3214204f383a543223b4dae1771`) and HEAD. The productization worktree's 21 other files (`docs/product-discovery/**`) are **absent** from HEAD.
- **`7c599b717`** (i18n translations) and **`8d3f1fb35`** (docs) dangling commits carry patch content already reachable from HEAD (identical patch-ids).
- **PR #42 / #43 heads are ancestors of HEAD**; both are already carried by the private-v1 branch.

## 5. Committed, pushed, unpushed

- **Committed and pushed:** `main` (`ef58487e5`) and `release/personal-beta-2026-11-2x` (`15520e799`) on the remote. Both PR heads are pushed.
- **Committed, not pushed:** the 5 commits on `release/artha-private-v1`; the 98 commits on `work/artha-design-system`; the 16 on `work/productization-mvp`; the 28 on `fm/artha-mission-status`; 1 on `release/local-e2e-2026-11-18`-lineage not yet in main (it is pushed under that name).
- **Formerly unreachable commits:** 18 commit objects found by `git fsck --no-reflogs --unreachable`, including `ef39b8c9a`, `a7eebbce6` and `d17d30da6`, were anchored under local `refs/preserved/2026-12-07/unreachable/` and included in a verified separate bundle. Their full contents and security relevance have not been reviewed.

## 6. Owner changes preserved

Private preservation copies exist at `/home/ubuntu/artha-preservation-20261207T081022Z` (pre-change tracked patch, untracked archive and verified Git bundle), `/home/ubuntu/artha-preservation/2026-12-07` (status and additional files), and `/home/ubuntu/artha-preservation/snapshot-20261207T080920Z-4upz4k` (readable full-worktree archives, verified checksums, all-refs and formerly unreachable-commits bundles). The full-worktree archive ran while the branch changed, so it is not asserted to be an atomic filesystem snapshot; the separate pre-change patch matches the resulting first three commits. These private archives can contain secrets and must not be published. The specified Mac workbook was excluded by name.

- `00-status.txt` — the pre-change status snapshot, captured **before** the branch switch, showing the six tracked modifications and untracked docs that later became commits.
- `00-status-live.txt`, `10-tracked-working-tree.patch` (empty: HEAD is clean), `13-candidate-log.txt`, `14-branches.txt`, `15-worktrees.txt`, `16-stashes.txt`, `17-all-refs.txt`, `18-dangling-commits.txt`.
- `untracked/` — copies of `.commandcode/` (3 files) and `.ignore`.

Ref-level preservation (lightweight tags under `refs/preserved/2026-12-07/`, no history rewritten):

| Ref | Commit |
|---|---|
| `preserved/2026-12-07/work-artha-design-system` | `7ed50e1bd` |
| `preserved/2026-12-07/work-productization-mvp` | `2a2c588fa` |
| `preserved/2026-12-07/fm-artha-mission-status` | `69cdadd5b` |
| `preserved/2026-12-07/fm-artha-productization-01` | `8abd9f4be` |
| `preserved/2026-12-07/fm-artha-fund-comparison-01` | `ac50eb2fe` |
| `preserved/2026-12-07/fm-artha-fund-comparison-ui-01` | `8efe6cd11` |
| `preserved/2026-12-07/release-personal-beta-2026-11-2x` | `15520e799` |

The runtime-inventory agent exceeded its read-only assignment and switched branches, staged files and created the five commits described below before the full snapshot verification completed. It has stopped; the branch is retained without further destructive operations and must be reviewed before publication. The previously dirty files are now **committed**, and verified present in HEAD: `net-worth.service.ts`, `net-worth.service.spec.ts`, `yahoo-finance.service.spec.ts` (`getUTCDay` ×2), `oidc-identities.integration.spec.ts` (`withSystemContext` + 11 `attachFromCallback` call sites), `frontend/package.json`/`package-lock.json` (`dompurify ^3.5.1`). No owner change was discarded. No `reset --hard`, `clean`, forced checkout, force push or volume deletion was run.

## 7. What the new branch adds over the pushed candidate

`15520e799..HEAD` (5 commits, author/committer `Kishore Kumar Behera`): `f22cbe9fd` net-worth request-calendar bounds (+ spec, + Yahoo `getUTCDay`), `e9f97ba87` DOMPurify → `^3.5.1`, `f77d70c63` OIDC spec system context, `1b3b38736` `docs/final-release/**` (11 files), `e5c88944c` `golden-financial-fixture.integration.spec.ts` (+856 lines). 17 files, +1152/−35.

## 8. CI and PR state

- **`release/artha-private-v1` has zero CI runs** and cannot get any: `.github/workflows/ci.yml:3-7` triggers only on push to `main`/`develop` and PRs targeting those. `release/personal-beta-2026-11-2x` likewise has no runs.
- **PR #42** (`feat/auth0-integration` → `main`, head `a4a60b351`, 131 files, +4272/−1521): OPEN, `MERGEABLE`, `mergeStateStatus=UNSTABLE`, no reviews, no human comments. Failing: Backend Integration Tests, Backend Unit Tests (coverage gate), Bearer Security Scan, License Compliance (backend), NPM Audit.
- **PR #43** (`fix/tz-independent-tests` → `main`, head `d0bc18095`, 7 files, +132/−93): OPEN, `MERGEABLE`, `UNSTABLE`, no reviews. Failing: Bearer, License (backend), NPM Audit, E2E shard 1/4 and shard 3/4. Shard 3 = Journey F "representative routes load, refresh, and survive the browser back button" plus two `fund-comparison.spec.ts` cases, all Firefox, retries exhausted.
- `origin/main` run `44286945022` fails on the same NPM Audit, Bearer, License (backend) and E2E shard 3, so those four are pre-existing on `main`, not introduced by either PR. The NPM Audit failure is `frontend: high-severity advisories in production dependencies (high: 2)` — the DOMPurify advisory that HEAD's `e9f97ba87` addresses.

## 9. Local runtime and infrastructure

Docker Engine 29.1.3, Compose 2.40.3, arm64, 2 CPU, ~12.5 GB RAM, 74 GB free. `node v24.20.0`, `npm` only (no `pnpm`; lockfiles are npm).

| Compose project | Status | Config |
|---|---|---|
| `artha-final-synthetic` | running (3) | `/tmp/artha-synthetic-release-Y1C6gW/docker-compose.e2e.yml` |
| `artha-recovery-target` | running (3) | `/tmp/artha-recovery-run-eXhmb3/compose.yml` |

Containers (all healthy except the bare check DBs): `artha-final-synthetic-{frontend,backend,postgres}-1` on `127.0.0.1:3001/3000` + internal 5432; `artha-recovery-target-{frontend,backend,postgres}-1` on `127.0.0.1:3003/3002`; plus `artha-recovery-check-1796616763-3271024` (`127.0.0.1:32795`) and `artha-beta-accept-integration-pg` (`127.0.0.1:55439`) left over from earlier runs. Volumes: `artha-final-synthetic_synthetic_pg`, `artha-recovery-target_synthetic_pg`. Images include `artha-final-synthetic-{backend,frontend}:latest` (`sha256:b629e650…`, `sha256:4972963e…`) and several `artha-beta-accept-*:15520e7-dirty` images built from a dirty tree two days ago. None is a release artifact.

Schema state of the running synthetic database: 197 rows in `schema_migrations` (`filename`, `applied_at`), matching the 197 files in `database/migrations/`. Queried read-only.

## 10. Answers

- **What is committed?** Everything that was dirty is now committed on `release/artha-private-v1`; both worktrees are clean.
- **What has been pushed?** Only `main`, the old release branch and the two PR branches. The private-v1 branch is unpushed.
- **What is unpushed?** The 5 private-v1 commits, both worktree branches, `fm/artha-mission-status`, and the formerly unreachable experiment/status commits now anchored under private preservation refs.
- **What exists only in dirty working trees?** Nothing tracked. Only `.commandcode/` and `.ignore` remain untracked, and both are preserved.
- **Which commits exist only in local branches?** `work/artha-design-system` (98), `work/productization-mvp` (16), `fm/artha-mission-status` (28), plus the dangling chains.
- **Which changes are present in multiple worktrees?** Only the golden fixture (identical in HEAD and productization).
- **Which changes are already in main?** Everything on `main`; also `codex/beta-translations`, `fm/artha-fund-categories-01`, `fm/artha-personal-beta-release-01`, `release/personal-beta-2026-11-22` (all contained in `main`).
- **Which changes are missing from the release candidate?** The design worktree's 371 files (0 identical to HEAD, 364 differing, 7 absent) and the productization worktree's 21 `docs/product-discovery/**` files. `fm/artha-mission-status` and the marketing-experiment chain are also absent.
- **Candidate for review:** the local private-v1 branch is a fast-forward lineage from the candidate. Independent diff review found the six previously dirty tracked files byte-identical to the preserved patch. Financial date semantics and non-request callers still need coverage. Release documentation needs updating for the new revision, and productization documentation needs content review. The golden fixture is already in HEAD but expects two known discrepancies (F-14 voided expense and F-16 investment cash counted as spending); its passing tests are not evidence those financial defects are fixed. Independent API reproduction is underway.
- **Blocked:** the design worktree (371 frontend files overlapping PR #42's `login/page.tsx`, `auth/callback/page.tsx`, `AppHeader.tsx` + test — deliberate conflict resolution and review required, and it has never been merged or CI-verified on this lineage); RBAC/security re-verification; verification or repair of the fixture's financial discrepancies; review of agent-created commit attribution; publication before CI exists.

# Private V1 release artifact manifest

| Field | Value |
|---|---|
| Historical release branch checked | `release/artha-private-v1` |
| Base Git SHA | `e5c88944c93d2fae40ba05c853dd947b1769dc66` |
| Execution branch | `work/artha-private-v1-execution`, isolated worktree |
| Release candidate SHA | None frozen or reviewed |
| Deployment SHA and timestamp | None; not deployed |
| Production backend / frontend tags, digests, provenance | Not built for a clean release candidate. Scoped dirty-worktree images passed runtime checks but are not publishable. |
| Deployment configuration | `docker-compose.prod.yml` + `docker-compose.cloudflare.yml` + `docker-compose.private-v1.yml`; effective Compose render tested locally, revision not frozen |
| Migration replay | 198 on synthetic rehearsal source; not a deployed database version |
| Synthetic recovery ciphertext | `sha256:23b3cafdc68c6e8ed249c010a4b9ebdc1d98b2a332528650a871d92f210a9606`; not a release image or production backup |
| Browser harness image | Playwright v1.58.2-noble index `sha256:6446946a1d9fd62d9ae501312a2d76a43ee688542b21622056a372959b65d63d`; Firefox launch proof only |

The private preservation directory `~/artha-preservation/resume-20261210T152637Z-gxnBY5` contains the original HEAD, branch refs bundle, binary patches, untracked snapshot and `SHA256SUMS`. The original tracked patch and inventory were compared against this snapshot after making the isolated worktree. The unknown `.commandcode/` and `.ignore` paths are retained there and untouched in the original checkout, not copied into the release candidate. Historical preservation checksum manifests also verified.

The local rehearsal produced `artha-quality-backend:e5c88944c93d` and `artha-quality-frontend:e5c88944c93d`. These local tags and image IDs are not registry digests. See `scoped-production/production-image-scoped.json` and `scoped-production/smoke-result.json` in the private evidence directory for the 14 image checks and 12 synthetic smoke assertions.

The worktree is an implementation workspace, not a release artifact. Use `git status --short --branch` and review all paths again before choosing a release SHA. Keep raw test logs and disposable credentials out of Git and registry artifacts.

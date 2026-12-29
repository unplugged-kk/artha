# Consolidation decisions

Status: **PARTIALLY VERIFIED**. Local candidate `release/artha-private-v1` at `e5c88944c93d2fae40ba05c853dd947b1769dc66` is unpushed and not a release approval. It was unexpectedly created by an agent assigned read-only inventory before the full-worktree snapshot finished. The branch is retained without rewriting or deletion. The five agent-created commits use the configured owner Git identity; attribution requires review before publication.

| Change | Classification | Basis and remaining gate |
|---|---|---|
| Candidate `15520e7997086acd13c041beff38e09313f111ac` | INCLUDE AFTER FIX | The local branch descends from it and carries both PR heads. Full CI and production-image gates have not passed. |
| Net-worth date defaults and Yahoo spec | INCLUDE AFTER FIX | Preserved original diff matches commit. Focused tests passed in prior work. Request vs server timezone semantics, non-request callers and database/browser coverage remain to review. |
| DOMPurify override | INCLUDE AFTER FIX | Preserved diff; prior focused tests, build and production dependency audit passed. Full frontend suite did not finish. |
| OIDC integration spec | INCLUDE AFTER FIX | Preserved original test patch; independent review found helper matches system-context contract. Authentication, coverage and PR gates remain open. |
| Existing final-release documents | INCLUDE AFTER FIX | Historical evidence is useful; update statements that confuse prior baseline, current candidate and current dirty worktree. |
| Golden financial integration fixture | INCLUDE AFTER FIX | Productization copy is byte-identical. Its current expected discrepancies record F-14 and F-16, so passing the suite does not prove correct expenses. Reproduce the findings independently and promote correct expectations when repaired. |
| Design worktree | DEFER | Large divergent frontend changes overlap authentication and layout; do not merge wholesale. Preserve branch, examine and test changes deliberately. |
| Remaining productization documentation | BLOCKED | Not reviewed individually; preserve and review rather than merge wholesale. |
| Unreachable/history-only local work | BLOCKED | Preserved via private refs and bundle; contents have not been fully reviewed. |
| PR #42 Auth0 | INCLUDE AFTER FIX | Head is already an ancestor; PR stays open. Checks are red and owner browser journeys remain unverified; local password is the pilot path. |
| PR #43 timezone | INCLUDE AFTER FIX | Head is already an ancestor; PR stays open. Relevant checks and integration on the final revision still required. |

No merge into main, remote publication or force operation was performed. CI on release-branch push is not configured in the current workflow. Before publication, establish a suitable CI/review path, resolve attribution, review every selected change, run required gates on a clean source revision, and verify image/source provenance. See `VPS_DEVELOPMENT_INVENTORY.md` and `RELEASE_REPORT.md` for evidence and current blockers.

# Private V1 security evidence

Status: **BLOCKED for production acceptance**. The boundary changes were tested in isolation, not observed on a live origin.

| Control | Result |
|---|---|
| No published HTTP or PostgreSQL ports | VERIFIED in rendered Compose configuration; runtime network reachability not yet verified. |
| Database owner separation | VERIFIED in rendered Compose configuration: the migrator receives owner credentials, starts before runtime, and the backend receives only the restricted role credentials with `RLS_MODE=enforce`. No claim about a deployed role. |
| Synthetic-only data guard | VERIFIED in focused backend tests: guard metadata on XLSX/CSV/legacy import, SMS, app restore and MCP; AI provider creation refused before decrypting credentials. The AI relay also checks before storing attachments or enqueueing prompts. Manual entry remains possible. |
| Cloudflare Access and token validation | BLOCKED: no confirmed Artha hostname, matching application audience or authorized test identities. An active connector exists but was not modified or assumed to belong to Artha. |
| App authentication and API authorization | Existing JWT, CSRF and tenant controls were not modified to make tests pass. Final release evidence must include signed-out, disallowed, expired-session and cross-owner checks. |
| Encryption and log redaction | Production keys, retention, private off-host backups and redacted service alerts have not been provisioned or verified. Do not share raw resolved Compose configuration, session headers or database connection configuration. |

The application proxy accepts the Cloudflare-derived client IP only if direct origin access is impossible. Exposure checks must include the backend API and not just the sign-in page. No real financial data should be present in any test or log; the owner workbook was not read or copied in this execution.

# Private V1 known limitations

These are release blockers unless the acceptance matrix explicitly scopes them out. None has been silently accepted.

- No confirmed Artha Cloudflare hostname, named Access allowlist, application audience, or production OIDC session evidence. The existing host connector is not a deployment target until its scope is confirmed. No DNS or Access changes were made.
- No clean final revision, verified production application image digests, or previous known-good Private V1 revision. No deployment or rollback drill.
- Ubuntu 26.04 on arm64 does not support the bundled Playwright Firefox natively. The official Noble ARM64 container launched Firefox 146.0.1; this is not Firefox application E2E. Use that supported container or CI for the full suite.
- Isolated encrypted PostgreSQL recovery passed with restricted-role checks. Application login/connectivity, filesystem attachments, off-host retention and backup-alert delivery still require a production-image rehearsal.
- Synthetic-only mode blocks import, application restore, MCP and AI provider/relay routes. It does not validate the provenance of manually entered values. The Mac-only workbook boundary is an operational rule and remains in force.
- No real-data import or Mac/Kiri deployment was performed. The workbook was not accessed, inspected, transmitted or downloaded by this execution.

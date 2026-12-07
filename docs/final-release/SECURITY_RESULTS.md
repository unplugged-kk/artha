# Security results

Status: **PARTIALLY VERIFIED**. Scope is the selected candidate `15520e7997086acd13c041beff38e09313f111ac`, not a comprehensive security assessment. Review performed 2026-12-07. Real financial data is not approved for this installation.

## Evidence

- `cd backend && npx jest --runInBand src/common/guards/csrf.guard.spec.ts --silent --forceExit`: 22 tests passed. A larger selected security-test invocation timed out at 120 seconds; it is not a pass.
- Inspected production Compose: PostgreSQL and backend ports are not published; containers use read-only filesystems, dropped capabilities and `no-new-privileges`. The Cloudflare overlay removes the frontend host port. No network isolation or Access policy was tested against a live deployment.
- Targeted authentication inspection found bcrypt, HTTP-only cookies, SameSite settings and endpoint throttles. This is not complete verification of authentication, session rotation, authorization, uploads or OIDC.
- Baseline `cd frontend && npm audit --omit=dev --json`: one high-severity dependency entry, DOMPurify through jsPDF, including GHSA-qm7q-q8h9-jg8q and GHSA-hrxw-jjj6-2g2j. An uncommitted working-tree update changes the existing override to DOMPurify 3.5.1; the same production audit then reported zero vulnerabilities, and `node scripts/npm-audit-gate.mjs` exited 0. Whether Artha invokes the affected functionality was not established, and the running baseline image predates this update. Full dependency audit including development packages still reported 11 findings, including one critical; their applicability was not established.
- `cd backend && npm audit --omit=dev --json`: seven moderate entries in transitive glob/minimatch dependency trees. Exploitability was not established.

## Release blockers and limitations

1. Standalone `docker-compose.prod.yml` publishes the frontend on all host interfaces by default. Do not use that default for a private host without a loopback-only bind or the existing tunnel overlay and an independently verified Access policy. Disable registration after provisioning.
2. Backup encryption is not guaranteed by default. Before real data, verify the actual backup artifact is encrypted, keep the key separately, and independently restore it. Off-host recovery has not been tested.
3. RLS defaults to off. On disposable PostgreSQL containers, the RLS harness (14), enforcement (35) and runtime-role (27) suites passed. The RLS-enable suite's initial process was killed and its first retry reached the 1536 MB Node heap limit; a second retry passed 17 tests using isolated transpilation with diagnostics disabled (`/tmp/artha-pg-rls-enable-isolated.log`). These tests use an entity-synchronized harness and do not verify the production runtime configuration, deployed privileges or complete RLS gate. Logs: `/tmp/artha-pg-rls-harness.log`, `/tmp/artha-pg-rls-enforcement-retry.log`, `/tmp/artha-pg-runtime-role.log`, `/tmp/artha-pg-rls-enable-retry.log`. Authorization and tenant isolation remain release gates.
4. Cloudflare identity, tunnel, DNS, Access denial, external reachability and phone-on-mobile-data tests are blocked or untested. An installed `cloudflared` binary is not proof of any of them.
5. The candidate has no CI run; mutable image tags are not source-matched, digest-pinned release artifacts. The Auth0 PR has failing checks and owner-only journeys outstanding. Keep OIDC disabled for a local-password pilot until separately verified.

The review identified no demonstrated critical or high application vulnerability within its limited scope. This is not a claim that none exist.

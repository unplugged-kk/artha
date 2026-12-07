# Design and browser audit

**Status: PARTIALLY VERIFIED.** Attempted 2026-12-07 against only the isolated synthetic E2E development stack at `http://127.0.0.1:3001`, then retried against the same stack at `http://localhost:3001`, baseline `15520e7997086acd13c041beff38e09313f111ac`. Local UI login and the desktop dashboard were observed on the retry; other screens remain blocked. No application code, shared test configuration, or real financial data was changed. This is not an audit of the separate design worktree or production images.

## Follow-up: source of observed 503

A targeted investigation reproduced `/transactions` returning a 503 from the registered service worker after approximately 10 seconds (`fromServiceWorker: true`), while `/import` returned 200. An independent delayed-origin reproduction using the unchanged worker yielded the same timeout response after 10.2 seconds even though the origin subsequently returned 200: `node /tmp/artha-sw-timeout-proof.cjs`. Development route compilation took 2.7–3.6 minutes in logs, supporting slow compilation as the trigger. This does not establish production response times; normal-service-worker production browser testing remains outstanding.

## Mixed-account import review screenshot

Inspected `e2e/test-results/import-xlsx-mixed-review.png` at desktop width after the successful synthetic browser retry. The screen shows a per-account balance change before confirmation and identifies the transfer in the row. Long synthetic account names are clipped in the account-selection controls, although their full source names are visible in the adjacent column; usability for similarly named real accounts and phone-width layout remains unverified. The development HTTP/security and browser notification warnings occupy two full-width banners; HTTPS and permission behavior must be checked in the actual private deployment rather than disabling security to hide them.

## Browser attempts and evidence

- Command: `node /tmp/artha-design-audit.cjs > /tmp/artha-design-audit.log 2>&1` (terminated by the 240-second command timeout). Chromium loaded `/login` and captured `/tmp/artha-design-audit/desktop-login.png` at 1440×900, but the email input never appeared within Playwright's 30-second locator timeout. UI login did not complete; no authenticated route screenshots were captured. The harness did not close Chromium cleanly after its exception; the outer timeout terminated it.
- Command: `timeout 50 node /tmp/artha-browser-diagnostic.cjs > /tmp/artha-browser-diagnostic.log 2>&1` exited 0. At 390×844, after 12 seconds, zero email-labelled inputs were present; `/tmp/artha-design-audit/phone-login.png` shows the loading screen and 'This is taking longer than expected' message. This is browser emulation, not a physical phone.
- Command: `timeout 45 node /tmp/artha-browser-network.cjs > /tmp/artha-browser-network.log 2>&1` exited 0. Chromium reported repeated failed WebSocket handshakes for `/_next/hmr`. Frontend container logs also report that Next.js blocked a cross-origin dev-resource request from `127.0.0.1` and suggest `allowedDevOrigins`. The login HTML and static chunks returned 200. The dev-server/HMR issue is a plausible cause of the repeated loading, **not proven as the sole cause**; this evidence does not establish a production-image defect.

### Localhost retry

- `timeout 180 node /tmp/artha-design-audit-localhost.cjs > /tmp/artha-design-audit-localhost.log 2>&1` initially timed out waiting for a full page load after clicking sign-in; this was a harness assumption, not proof of failed login.
- `timeout 100 node /tmp/artha-localhost-login.cjs > /tmp/artha-localhost-login.log 2>&1` exited 0. The email and password fields rendered, `/api/v1/auth/login` returned 201, and the synthetic user reached `/dashboard`. Screenshots: `/tmp/artha-design-audit-localhost/login-form.png` and `login-result.png` (desktop). The dashboard showed a welcome, navigation, getting-started cards, and a synthetic net-worth summary. A prominent HTTP/security-header warning appeared in this local HTTP environment; no recommendation to disable security in production is implied.
- `timeout 300 node /tmp/artha-design-audit-localhost.cjs > /tmp/artha-design-audit-localhost.log 2>&1` then exited 0 after changing the route wait to DOM content loaded. The login succeeded, but its dashboard screenshot was taken while loading. Subsequent navigation requests returned HTTP 503 'Unable to connect' pages, including phone-width captures; these are **not screenshots of the requested application screens**. Frontend logs show long development-mode compilation (some routes taking 2.7–3.6 minutes), while all three containers remained healthy. The follow-up above identifies the service worker as the source of a reproduced 503; slow development compilation is a supported trigger, not evidence of production behavior.
- `timeout 180 node /tmp/artha-design-retry.cjs > /tmp/artha-design-retry.log 2>&1` timed out after a further 30-second `/login` navigation timeout. No additional page was verified.

Scripts, screenshots and logs are temporary local evidence under `/tmp`; screenshots contain no real financial data. Phone-width screenshots in the successful multi-route script show error pages, not authenticated mobile layouts. No conclusions about chart presentation, contrast or responsive layout can be drawn.

## Screen coverage

| Screen | Status |
|---|---|
| Login | **PARTIALLY VERIFIED** — synthetic local-password login succeeded on localhost at desktop width; logout, 2FA and errors untested |
| Dashboard | **PARTIALLY VERIFIED** — desktop page rendered; no financial calculations independently checked |
| Onboarding, transactions, accounts | **BLOCKED** — not successfully reviewed |
| Import, reconciliation, budgets, investments, portfolio, net worth, reports | **BLOCKED** — authenticated UI not reached |
| Settings, security, backup and restore | **BLOCKED** — authenticated UI not reached |

## Follow-up

Re-run browser journeys against a suitable isolated production-target stack, or diagnose the development stack's slow compilation and 503 responses without weakening public-origin restrictions. Capture successful desktop and phone-width screenshots, exercise the actual controls, and test keyboard navigation, accessibility, loading/error/empty states and import confirmation. No physical-device or complete accessibility testing was performed. No design fix was made.

# Recovery report

Status: **PARTIALLY VERIFIED**. On the prior candidate `15520e7997086acd13c041beff38e09313f111ac`, `scripts/beta-recovery-rehearsal.mjs` passed a synthetic encrypted export and restore between separate development application stacks and PostgreSQL volumes. Matching manifests included two accounts, six postings, one attachment and a budget. Independent SQL checked balances and reciprocal transfer legs. Exact evidence and limitations are in `E2E_RESULTS.md` and the private synthetic `/tmp/artha-recovery-run-eXhmb3/RESULTS.md`.

The tested stacks ran with RLS off and were on one host; successful decryption and the envelope marker are not a cryptographic audit. Production-image recovery, RLS-enforced recovery with the deployed role, fresh-host recovery, and encrypted off-host storage are **BLOCKED**. No RPO/RTO has been measured. No real data may be imported until mandatory gates pass and the owner explicitly approves.

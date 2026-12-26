# Quality runbook

Operational instructions for the quality foundation. Architecture and design rationale: `QUALITY_PLATFORM_ARCHITECTURE.md`.

## Commands

From the repository root:

```bash
npm run quality                # every registered suite
npm run quality -- --list      # what would run, and why the rest is blocked
npm run quality -- env-docs    # named suites only
npm run quality:test           # self-test of the runner itself
```

Unknown suite names exit 2 without running anything.

## Reading a result

Each run prints one line per suite and then a summary such as `verified 4, blocked 5`, followed by the commit SHA, a worktree warning when the tree is dirty, and the `summary.json` path.

- `VERIFIED` — exited 0. Still only as good as the suite it names.
- `FAILED` — exited non-zero. Read `quality-results/<run-id>/<suite>.log`; it holds the suite's own output.
- `BLOCKED` — no verdict. Either the runner refused the suite or it was killed/timed out. **A blocked suite is not a pass and the command exits 1.**

### A missing commit SHA is not a pass

If the header shows `Commit: UNAVAILABLE (...)`, the checkout was clean but its commit could not be determined. Nothing was reproduced against a known revision, so the run is not a scoped pass and the gate records `CHECKOUT_UNIDENTIFIED`. Do not copy such a result into a release report.

Never summarise a run as green because the failures "look unrelated". The exit code already refuses that reading.

### Targeted runs are not release verdicts

`npm run quality -- <suite>` records `Scope: subset`. It can print `Scoped result: PASS` and exit 0 — that means the named suites passed, nothing more.

`npm run quality` with no arguments records `Scope: full`, which means "every suite in the supplied registry", not "every check a release needs". The release bar lives in code: `REQUIRED_RELEASE_CHECKS` and `REQUIRED_CHECK_IMPLEMENTATION` in `scripts/lib/quality-runner.mjs`. All thirteen classes now map to a suite, so the header reads `Release gate: BLOCKED (13/13 required checks implemented)` — implemented, not passed. The gate is `READY` only when, in one full run on a clean identifiable checkout, every mapped suite is present, `VERIFIED`, and has an evidence path; per-check verdicts are in `summary.json` (`releaseGate.checks`). A crafted or truncated registry — including one supplied through `QUALITY_SUITES_PATH` — cannot widen that; it can only add blockers. See `RELEASE_GATE_CHECKS.md`.

Never quote an exit 0 or a green subset as release evidence. The release gate is the only release signal, and it is `BLOCKED`.

### A blocked check is not a passed check

`releaseGate.checks` names each required class with `VERIFIED`, `FAILED`,
`BLOCKED`, `NOT_RUN` or `EVIDENCE_MISSING`. Only `VERIFIED` counts, and a
`VERIFIED` suite with no evidence file is `EVIDENCE_MISSING`, never a pass. A
`BLOCKED` suite (refused, not provisioned, timed out, killed) exits non-zero.
A check whose mapped suite declares a known coverage gap
(`REQUIRED_CHECK_COVERAGE_GAPS`, today only storage-level backup/recovery) is
`PARTIAL` and blocks the gate: partial evidence is not a pass. The browser suite
runs Chromium and Firefox and fails if either engine produces a failing, skipped
or missing report.

### A dirty worktree is not a pass

If `git status` shows any change, the run exits 1 **even when every suite is VERIFIED**, and prints `not a pass: results are not reproducible from the commit alone`. The same applies when the checkout state cannot be determined. To get a zero exit you need a clean tree at a known commit.

### A run that was killed

`summary.json` always exists. If the process was interrupted, it still says `state: "running"`, `exitCode: null`, and names the `currentSuite`. That is not a pass and must not be read as one: check `state` before anything else. Because the summary is replaced by atomic rename, you will never find a half-written one. The interrupted suite's log shows `outcome: IN PROGRESS` followed by whatever the child had already printed — output is streamed to the file, so it survives the kill.

There is no automatic staleness marker: a leftover `running` summary means the run died, or is still going, and you cannot tell which from the file alone. Check for a live process before rerunning.

### Reading a summary in a browser

`quality/dashboard/index.html` renders a summary you select locally. It runs nothing and makes no network requests. Every value it shows is labelled as untrusted, self-declared file content: no commit, path or gate claim is cryptographically or source verified. Scoped suite results are shown separately, and **release readiness is withheld (always BLOCKED)** until the viewer has a code-defined capability-to-suite evidence contract; a summary claiming all thirteen checks with one green suite is still BLOCKED. See `quality/dashboard/README.md`.

## Current registry state

| Suite | Status | Reason |
|---|---|---|
| `docs-manifests` | runnable | Static documentation/manifest check. |
| `migration-prefixes` | runnable | Static migration filename check. |
| `env-docs` | runnable | Static env-var documentation check. |
| `quality-runner` | runnable | Self-test. |
| `backend-unit` | runnable | Jest with a JSON report (`scripts/run-backend-unit.mjs`). |
| `frontend-unit` | runnable | Vitest with a JSON report (`scripts/run-frontend-unit.mjs`). |
| `private-v1-compose` | runnable | Static Compose overlay contract (supplementary, not a runtime check). |
| `integration` | runnable (disposable) | 54 suites inside a runner-provisioned database. |
| `integration-financial` / `integration-rls` | runnable (disposable) | Subsets inside the same provisioning. |
| `app-role-rls` | runnable (disposable) | Non-superuser RLS verification. |
| `api` | runnable (disposable) | Five API suites inside the provisioning. |
| `backup-recovery` | runnable (self-provisioned) | Its script creates/disposes two labelled instances. |
| `browser-stack-config` | runnable | Generated stack contract; requires Docker Compose v2 for `config`, but does not start containers. |
| `browser` | runnable (self-provisioned) | Fresh labelled stack per run; Chromium **and** Firefox required; not the owner's old stack. |
| `production-image` | runnable (disposable) | Builds both targets, checks non-root/labels, serves `/health/ready`. |

`docs-manifests` failed on the previous committed HEAD because `docker-compose.yml` was missing from the README tree; the README edit that documents it is carried in this work. Verify against the release commit rather than an older one.

## Running a suite by hand

The existing npm scripts still work; the runner's refusal is about automation, not about forbidding the commands. If you do, you must supply and verify the environment yourself:

- Integration suites drop and rebuild schemas. Use a database you created for the purpose. `DATABASE_NAME` from the environment is what they will use; a wrong value destroys that database's schema.
- Playwright registers a user and creates currency rows. Point it at a stack with no real users.
- Remove any container, database or volume you created afterwards; the runner will not do it for you.

Do not point either at an existing synthetic staging stack that you still need, and never at anything holding real financial data.

## Adding a suite

1. Add an entry to `quality/suites.json` **and** pin its exact command in `ALLOWED_COMMANDS` in `scripts/lib/quality-runner.mjs`. Without the second step the suite is refused no matter how the registry describes it.
2. If it touches a database, an application or a network service, set `destructive: true` and leave it blocked. A non-destructive suite that is simply not trustworthy yet gets a `blockedReason` instead.
3. Run `npm run quality:test` — the self-test enforces that destructive entries stay unconsumable, that relabelled commands are refused, and that blocked entries explain themselves.
4. Run `npm run quality -- <name>` and confirm the status you expect.

Do not mark a suite runnable by removing its isolation class or by editing only the registry. Provisioning is the gate, and the allowlist is the lock.

Making the **release gate** progress is separate and stricter: add the suite, verify it against a real target, add it to the pinned allowlist, then map the required check it covers in `REQUIRED_CHECK_IMPLEMENTATION`. Mapping a check does not make it pass: the gate still needs that suite `VERIFIED` with evidence in the same full, clean run.

## Suite names

Names are validated as `^[a-z0-9][a-z0-9-]*$` and must be unique, before the run directory exists. A registry with `../x`, `a/b`, `Upper` or a repeated name is refused with exit 2 and **no** evidence directory is created. If you see exit 2 and an `unsafe suite name` or `duplicate suite name` message, fix the registry — do not try to work around it.

`quality-results/` is git-ignored and grows one directory per run. Prune old run directories manually after you have recorded what you need; there is no automatic retention.

## Pruning evidence

`quality-results/` is git-ignored and grows one directory per run. Prune old run directories manually after you have recorded what you need; there is no automatic retention.

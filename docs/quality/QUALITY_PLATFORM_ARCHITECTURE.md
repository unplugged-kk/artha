# Quality platform architecture

Status as of 2026-12-07: **foundation only**. This documents what exists, what it deliberately refuses to do, and what must be built before the destructive suites can be trusted.

## Why this is small

Artha already has a serious test estate — 673 backend unit specs, 53 PostgreSQL integration suites, 5 legacy API suites, 885 frontend test files and 44 Playwright specs — plus two machine-checked guardrails (`backend/src/common/jest-config.guard.spec.ts`, `scripts/npm-audit-gate.test.mjs`). The gap was never "no tests"; it was that no single command produced a machine-readable verdict, and nothing stood between a suite and an environment it should not touch.

So the foundation is one registry, one runner, one decision module and one self-test. No new dependency, no new framework, no dashboard application.

## Components

| File | Role |
|---|---|
| `quality/suites.json` | The registry: name, command, isolation class, destructiveness, timeout, and — where applicable — why it cannot run yet. |
| `scripts/lib/quality-runner.mjs` | Pure decisions: outcome classification, the executable allowlist, runnability, exit code, summary text. |
| `scripts/lib/quality-exec.mjs` | Execution loop: validates suite names, streams child output to the log descriptor, writes the running summary atomically before and during work. |
| `scripts/quality-runner.mjs` | CLI: selects suites, records checkout state, prints the verdict. |
| `scripts/quality-runner.test.mjs` | 59 tests proving the decisions, the allowlist, name-safety, streaming evidence and fail-closed exits, including SIGKILL of the executor. |
| `quality-results/<run-id>/` | One directory per run; ignored by Git. |

Entry points: `npm run quality`, `npm run quality -- <suite...>`, `npm run quality -- --list`, `npm run quality:test`.

## The allowlist is code, not configuration

`ALLOWED_COMMANDS` in `scripts/lib/quality-runner.mjs` pins the exact argv for every executable suite. A registry entry runs only if its name is pinned there **and** its command matches element for element. Consequences:

- editing `quality/suites.json` cannot widen what runs; relabelling a suite `static` or clearing `destructive` changes nothing, because the command is not pinned;
- the production path spawns the **pinned** argv, not the registry's copy, so registry data is never the executed command even if a refusal were bypassed;
- a pinned name with an appended argument is refused;
- the fixtures the tests use are not pinned, so the operator path refuses them too — the fixtures are driven through the in-process executor, which is the only place a `runnableReason` is injected;
- adding a suite is a code change to that file, which is reviewable, rather than a data change.

Environment overrides (`QUALITY_SUITES_PATH`, `QUALITY_RESULTS_DIR`) move files, not permissions.

## Suite names are validated before any path exists

A suite name becomes a log filename, so a registry is untrusted input here. `suiteListProblems()` runs before the run directory is created and rejects:

- any name that is not `^[a-z0-9][a-z0-9-]*$` — so `../../etc/passwd`, `a/b`, `..`, `Upper`, `.hidden`, `''` and non-strings are refused, not sanitised;
- duplicate names, which would otherwise make one suite overwrite another's evidence.

A refused list creates **no** run directory, so it cannot leave an empty directory that looks like a run that found nothing to do. `evidencePath()` additionally proves each resolved path is a direct child of the run directory.

## Scoped result vs release gate

Two questions, deliberately separate:

- **Scoped result** (`summary.scopedPassing`) — did the suites *this run selected* pass, on a clean checkout? `npm run quality -- env-docs` can legitimately return a scoped pass and exit 0.
- **Release gate** (`summary.releaseGate`) — does this run demonstrate release readiness? Only `READY` counts.

`scope` is `full` only when no suite names were given on the command line. A full run exits 0 only if the gate is `READY`; a subset run exits 0 only for its scoped pass. The CLI prints `Scope:`, `Scoped result:` and `Release gate:` plus every blocker, so a green subset cannot be read as a release signal merely because it exited 0.

### The required set is code, not registry

A registry decides what **runs**. It must not decide what **counts**, or a one-line registry holding only `env-docs` would be "the whole registry" and a clean checkout would report release ready. `REQUIRED_RELEASE_CHECKS` in `scripts/lib/quality-runner.mjs` therefore names the user-critical classes a release must demonstrate — authentication and authorization, accounts and opening balances, transactions and ledger integrity, transfers and two-leg integrity, credit cards and payments, budgets and refund handling, investments and valuation, reports and net-worth boundaries, imports and atomic posting, backup and independent recovery, security and RLS, browser E2E and UI quality, production-image verification — and `REQUIRED_CHECK_IMPLEMENTATION` maps each to the verified suite that covers it.

`REQUIRED_CHECK_IMPLEMENTATION` now maps all thirteen classes to suites (see `RELEASE_GATE_CHECKS.md`). The gate reports `BLOCKED (13/13 required checks implemented)`; implemented is not passed. It is `READY` only when one full run on a clean identifiable checkout has every mapped suite present, `VERIFIED`, and backed by an evidence file. Per-check verdicts are in `releaseGate.checks` (`VERIFIED`, `FAILED`, `BLOCKED`, `NOT_RUN`, `EVIDENCE_MISSING`). The supplied registry can only add blockers (`REGISTERED_CHECK_*`, `RELEASE_CHECK_*`, `RELEASE_CHECK_EVIDENCE_MISSING`, `SCOPE_NOT_FULL`); it can never remove one. `QUALITY_SUITES_PATH` therefore cannot be used to narrow the release bar.

A mapping entry is a code change reviewed together with the suite it points at; the self-test refuses a mapping to a suite that is absent from the registry or that the runner refuses.

## Fail closed

`summary.exitCode` is `0` only when the run completed, every suite verified, **and** the checkout is both clean and identifiable. All of these exit non-zero:

- a dirty worktree;
- an unknown checkout state (`git status` unavailable);
- an unusable commit SHA — `null`, empty, or malformed (`commitShaProblem()`);
- a blocked suite, a failed suite, or an unfinished run.

A clean tree whose `git rev-parse` failed has no reproducible source, so it is recorded as `commitShaProblem: "commit SHA unavailable"` and is neither a scoped pass nor gate-eligible. The release gate emits `CHECKOUT_UNIDENTIFIED` alongside `CHECKOUT_NOT_CLEAN`. The CLI prints `Commit: UNAVAILABLE (...)` rather than `Commit: null`, and `not a pass: results are not reproducible from the commit alone` in the dirty case.

## The status model

| Status | Meaning |
|---|---|
| `VERIFIED` | The suite exited 0 with no signal and was permitted to run here. |
| `FAILED` | The suite exited non-zero. |
| `BLOCKED` | The runner refused it, or it was killed, timed out, or failed to start. No verdict was obtained. |
| `DEFERRED` | Reserved in the vocabulary for suites consciously postponed. |

The exit code is 1 if **any** suite is `FAILED` or `BLOCKED`. A partial or aborted run cannot pass, and the summary line names blocked suites rather than reporting a ratio that hides them.

## Isolation: what is refused and why

The registry marks every suite `static`, `disposable` or `self-provisioned`.

- `disposable` suites run only after `scripts/lib/quality-pg.mjs` provisioned a uniquely named database in a container it created, labelled and marked; the runner hands the suite only that connection.
- `self-provisioned` suites run only through a pinned script that creates and disposes its own labelled instances (`backup-recovery`, `browser`). The browser stack is generated per run — unique project, loopback port and credentials — and removes only its own resources; it never starts or reuses the owner's older `artha-hardening-disposable` stack.
- every suite marked `destructive` outside those two classes is `BLOCKED` regardless of isolation;
- every suite whose argv is not pinned in one of the three allowlists is `BLOCKED`, so a registry edit cannot widen what runs;
- blocked suites still get an evidence file explaining the refusal.

A loopback address, a database name ending in `_test`, or an operator's environment variable is **not** accepted as proof of disposability. The integration helpers take `DATABASE_NAME` from the environment while running `dropSchema`, and Playwright's global setup registers users against whatever `BASE_URL` names. Only a target this runner (or a pinned script using the same audited provisioner) created and can identify as its own qualifies.

`backend-unit` and `frontend-unit` are now wired through `node` wrappers that emit JSON reports (`scripts/run-backend-unit.mjs`, `scripts/run-frontend-unit.mjs`), so their totals are machine-readable and the allowlist still contains only `node` argv.

## Evidence, including interrupted runs

The runner keeps a truthful record on disk at all times:

- `summary.json` is written **before** any suite starts and rewritten **atomically** (temporary file + rename) after each one, so an interrupted write cannot leave a truncated file. While the run is in progress it says `state: "running"` with `exitCode: null`, `passing: null`, `finishedAt: null`, and names the suite currently executing. Only a run that reaches its own end writes `state: "complete"`.
- Each suite's stdout and stderr are attached to that suite's log file descriptor while it runs, so output is durable rather than buffered in the runner's memory. A kill of the runner cannot discard what the child already printed; the header (`command`, `outcome: IN PROGRESS`) is written before the child starts, and the verdict is appended after it ends.

A reader must require `state === "complete"` before treating a summary as a verdict. `isPassingSummary()` requires `state === "complete"`, `exitCode === 0`, and `checkout.dirty === false`: a summary is never a pass when the tested tree does not match the commit.

Each summary records `checkout.commitSha`, `checkout.dirty` and `checkout.dirtyFileCount`. A SHA alone is misleading, because uncommitted changes are not in it.

A rerun always creates a new directory, so evidence is never overwritten. Interrupted evidence is left in place deliberately.

## Known limits

- Suites are not sharded; memory limits are recorded as prose in the registry rather than enforced per suite.
- `summary.json` has no history index or retention policy; pruning `quality-results/` is manual.
- There is no visual-regression or accessibility suite in the registry. Anything that captures baselines must be added with stable rendering and never auto-update baselines.
- The runner records a suite's verdict, not its individual test counts; it cannot yet say "412 of 415 passed".
- A killed runner leaves `state: "running"` forever; nothing marks a stale run as abandoned automatically, and there is no lock preventing two concurrent runs.
- Orphaned children: killing the runner does not kill a child suite that is already running, and its output continues to land in the log. There is no process-group cleanup.
- The timeout is enforced by the runner, not the child; a child that ignores SIGKILL is not handled specially (SIGKILL cannot be ignored, but the log will be missing a verdict only if the runner itself died).
- `docs-manifests` passed on the current working tree only because of an uncommitted README edit (`docker-compose.yml` added to the tree listing) made outside this work; the committed HEAD still fails that check.
- No dashboard exists. `summary.json` is the interface.

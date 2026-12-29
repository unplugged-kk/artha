// The decision half of the quality runner: what a finished (or never-finished)
// suite is allowed to be reported as, whether a suite may be executed at all,
// and where its evidence goes.
//
// Two failure modes matter here:
//
//  1. Reporting "green" because a run was interrupted, timed out, or received a
//     signal. None of those produce a trustworthy exit code, so a suite needs
//     positive evidence of a clean pass to be VERIFIED; everything else is
//     BLOCKED or FAILED, never silently omitted.
//
//  2. Executing a destructive command because the registry was edited to claim
//     it is static. The registry is data and cannot enforce anything, so the
//     executable commands are pinned in ALLOWED_COMMANDS below, independent of
//     the registry. A registry entry only runs if its name maps to that exact
//     argv; anything else is BLOCKED. Destructive suites are therefore BLOCKED
//     by construction: they are not in the allowlist, and no label can add
//     them, because the runner never provisions an environment it owns.
//
// Exercised by scripts/quality-runner.test.mjs.

/** Status vocabulary shared with the release documents. */
export const STATUS = Object.freeze({
  VERIFIED: 'VERIFIED',
  FAILED: 'FAILED',
  BLOCKED: 'BLOCKED',
  DEFERRED: 'DEFERRED',
});

/**
 * How a suite is permitted to run.
 *
 * - `static`      -- reads files only; safe on any checkout.
 * - `disposable`  -- runs inside an environment the runner provisions and owns.
 * - `self-provisioned` -- the pinned script provisions and destroys its own
 *                    disposable, labelled instances via quality-pg.mjs; the
 *                    runner does not hand it a pre-made database.
 */
export const ISOLATION = Object.freeze({
  STATIC: 'static',
  DISPOSABLE: 'disposable',
  SELF_PROVISIONED: 'self-provisioned',
});

/**
 * Why a destructive suite is not runnable: the runner does not create the
 * database or application it would be pointed at.
 */
export const PROVISIONING_UNIMPLEMENTED =
  'runner does not provision a unique disposable database or application; ' +
  'this suite is BLOCKED rather than pointed at an existing environment';

/**
 * The only commands this runner will ever execute, keyed by suite name.
 *
 * This is deliberately code, not configuration. Editing `quality/suites.json`
 * cannot widen it: a registry entry whose command differs from the argv below
 * is refused, and a name that is absent here can never run. Adding a suite
 * therefore requires editing this file, which is a reviewable code change.
 *
 * None of these touch a database, a network service, or an application.
 */
export const ALLOWED_COMMANDS = Object.freeze({
  'docs-manifests': Object.freeze(['node', 'scripts/check-docs-manifests.mjs']),
  'migration-prefixes': Object.freeze(['node', 'scripts/check-migration-prefixes.mjs']),
  'env-docs': Object.freeze(['node', 'scripts/check-env-docs.mjs']),
  'quality-runner': Object.freeze(['node', '--test', 'scripts/quality-runner.test.mjs']),
  'ci-trigger': Object.freeze(['node', '--test', 'scripts/ci-trigger.test.mjs']),
  'quality-pg': Object.freeze(['node', '--test', 'scripts/lib/quality-pg.test.mjs']),
  'browser-stack-config': Object.freeze([
    'node',
    '--test',
    'scripts/lib/browser-stack.test.mjs',
  ]),
  // Supplementary static contracts found by the parent: the Compose overlay is
  // checked for no published ports, digest-pinned images and a separated
  // bootstrap/app role. Not a substitute for runtime or private-access proof.
  'private-v1-compose': Object.freeze([
    'node',
    '--test',
    'scripts/private-v1-compose.test.mjs',
  ]),
  // Unit suites write machine-readable totals next to the run evidence. The
  // argv is pinned here, so the registry cannot drop --json or add a filter.
  'backend-unit': Object.freeze(['node', 'scripts/run-backend-unit.mjs']),
  'frontend-unit': Object.freeze(['node', 'scripts/run-frontend-unit.mjs']),
});

/**
 * Destructive suites that MAY run, but only inside a database this run
 * provisions itself (quality-pg.mjs). Pinned in code like ALLOWED_COMMANDS: the
 * argv and working directory cannot be widened from the registry. The executor
 * refuses to start one without a successful provisioning result, and passes it
 * only the connection of the disposable database it created.
 */
// Golden ledger fixture and the ordinary-cash summary contract belong to the
// financial set: a run that skips them cannot claim reports or refund handling.
const FINANCIAL_SPECS = [
  'import-source-accounts',
  'transactions',
  'transfers',
  'balance-delta-recompute',
  'budget-split-transfer-spending',
  'golden-financial-fixture',
  'ordinary-cash-summary',
  'ordinary-endpoints',
].map((n) => `test/integration/${n}.integration.spec.ts`);
const RLS_SPECS = ['rls-harness', 'rls-enforcement', 'runtime-role', 'rls-enable'].map(
  (n) => `test/integration/${n}.integration.spec.ts`,
);
// The API spec list lives in scripts/run-api-suites.mjs, which the runner pins;
// keeping a second copy here would let the two drift apart.
const JEST = ['node', '--max-old-space-size=3072', 'node_modules/jest/bin/jest.js', '--config', './test/jest-e2e.json', '--runInBand', '--silent'];
export const PROVISIONED_COMMANDS = Object.freeze({
  'integration-financial': Object.freeze({
    cwd: 'backend',
    mode: 'owner',
    argv: Object.freeze([...JEST, '--runTestsByPath', ...FINANCIAL_SPECS]),
  }),
  // ts-jest runs with isolated transpilation here: rls-enable exhausted a 1536 MB
  // heap under full type-checking. This run therefore does not type-check.
  'integration-rls': Object.freeze({
    cwd: 'backend',
    mode: 'owner',
    argv: Object.freeze([
      ...JEST,
      '--transform',
      '{"^.+\\\\.(t|j)s$": ["ts-jest", {"isolatedModules": true, "diagnostics": false}]}',
      '--runTestsByPath',
      ...RLS_SPECS,
    ]),
  }),
  'app-role-rls': Object.freeze({
    cwd: '.',
    mode: 'app-role',
    argv: Object.freeze(['node', 'scripts/verify-app-role-rls.mjs']),
  }),
  integration: Object.freeze({
    cwd: '.',
    mode: 'owner',
    argv: Object.freeze(['node', 'scripts/run-integration-54.mjs']),
  }),
  api: Object.freeze({
    cwd: '.',
    mode: 'owner',
    // Writes its JSON report into THIS run's evidence directory
    // (QUALITY_RUN_DIR), so two runs can never overwrite each other's report.
    argv: Object.freeze(['node', 'scripts/run-api-suites.mjs']),
  }),
  // Builds the production targets from this checkout, verifies non-root and
  // provenance labels, then serves /health/ready against the provisioned DB.
  'production-image': Object.freeze({
    cwd: '.',
    mode: 'owner',
    argv: Object.freeze(['node', 'scripts/verify-production-image.mjs']),
  }),
});

/**
 * Pinned argv for suites whose own script provisions and destroys the isolated
 * environment it uses (quality-pg.mjs, ownership labels and server markers).
 *
 * Same lock as the other allowlists: the registry cannot widen it, and a name
 * absent here can never run. The executor does not provision for these; it
 * trusts the reviewed script, which uses quality-pg.mjs directly.
 */
export const SELF_PROVISIONED_COMMANDS = Object.freeze({
  // PostgreSQL backup + restore, encrypted artifact, and app-role RLS on the
  // restored copy: two separate disposable instances, disposed only if owned.
  'backup-recovery': Object.freeze({
    cwd: '.',
    argv: Object.freeze(['node', 'scripts/private-v1-pg-recovery.mjs']),
  }),
  // A freshly created, labelled application stack with generated credentials
  // and an ephemeral loopback port; torn down after the Playwright run. The
  // owner's older hardening stack is never started or reused.
  browser: Object.freeze({
    cwd: '.',
    argv: Object.freeze(['node', 'scripts/run-browser-fresh.mjs']),
  }),
});

/** True when a suite provisions its own disposable environment. */
export function isSelfProvisionedSuite(suite) {
  return Object.prototype.hasOwnProperty.call(SELF_PROVISIONED_COMMANDS, suite?.name);
}

/** True when a suite may only run inside a runner-provisioned database. */
export function isProvisionedSuite(suite) {
  return Object.prototype.hasOwnProperty.call(PROVISIONED_COMMANDS, suite?.name);
}

/**
 * Classify the outcome of a spawned suite.
 *
 * `result` is `{ status, signal, error }` in the shape `spawnSync` returns.
 * A null status means the process never exited normally (killed by a signal,
 * failed to spawn, or hit our timeout), which is an absence of evidence and
 * must never read as a pass.
 */
export function classifyOutcome(result, { timedOut = false } = {}) {
  const { status, signal, error } = result ?? {};

  if (timedOut) {
    return blocked('suite exceeded its timeout without exiting');
  }
  if (error) {
    return blocked(`could not start suite: ${error.message ?? String(error)}`);
  }
  if (signal) {
    return blocked(`suite was killed by ${signal} with no verdict`);
  }
  if (status === null || status === undefined) {
    return blocked('suite returned no exit status');
  }
  if (status !== 0) {
    return { status: STATUS.FAILED, detail: `exit ${status}` };
  }
  // Exit 0 alone is not proof: the suite must also be one that can run here.
  return { status: STATUS.VERIFIED, detail: 'exit 0' };
}

function blocked(detail) {
  return { status: STATUS.BLOCKED, detail };
}

/** Exact argv comparison -- same binary, same arguments, same order. */
export function commandAllowed(suite) {
  const allowed = isProvisionedSuite(suite)
    ? PROVISIONED_COMMANDS[suite.name].argv
    : isSelfProvisionedSuite(suite)
      ? SELF_PROVISIONED_COMMANDS[suite.name].argv
      : ALLOWED_COMMANDS[suite?.name];
  if (!allowed) {
    return 'command is not in the runner executable allowlist';
  }
  const argv = suite.command ?? [];
  if (
    argv.length !== allowed.length ||
    argv.some((arg, index) => arg !== allowed[index])
  ) {
    return 'registry command differs from the runner executable allowlist';
  }
  return null;
}

/**
 * Whether a suite definition may be executed by this runner.
 *
 * Order matters: the allowlist is checked first, so no registry field can
 * rescue a command that is not pinned. Then destructive, then an explicit
 * `blockedReason`, then isolation.
 */
export function runnableReason(suite) {
  if (suite.destructive) {
    // Destructive suites run only inside isolation this runner can vouch for:
    // either it provisions the database itself, or the pinned script creates
    // and disposes labelled instances through quality-pg.mjs.
    if (isSelfProvisionedSuite(suite) && suite.isolation === ISOLATION.SELF_PROVISIONED) {
      return commandAllowed(suite);
    }
    if (!isProvisionedSuite(suite) || suite.isolation !== ISOLATION.DISPOSABLE) {
      return PROVISIONING_UNIMPLEMENTED;
    }
    return commandAllowed(suite);
  }
  if (suite.blockedReason) {
    return suite.blockedReason;
  }
  if (suite.isolation !== ISOLATION.STATIC) {
    return 'suite requires an isolated environment this runner does not create';
  }
  const notAllowed = commandAllowed(suite);
  if (notAllowed) {
    return notAllowed;
  }
  return null;
}

/**
 * Overall exit code: any FAILED or BLOCKED run is non-zero. A partial run is
 * not a pass, so an orchestrator that skipped suites cannot exit clean.
 *
 * This is the *scoped* verdict: "the suites I asked for passed". It says nothing
 * about release readiness -- see evaluateReleaseGate for that. A targeted run
 * may legitimately exit 0 while the release gate stays BLOCKED.
 */
export function exitCodeFor(results) {
  return results.some(
    (r) => r.status === STATUS.FAILED || r.status === STATUS.BLOCKED,
  )
    ? 1
    : 0;
}

/** Release-gate verdicts. Deliberately not the same vocabulary as a suite. */
export const RELEASE_GATE = Object.freeze({
  READY: 'READY',
  BLOCKED: 'BLOCKED',
});

/**
 * The checks a release must pass, defined here in code and never taken from a
 * registry.
 *
 * The registry (`quality/suites.json`, or whatever `QUALITY_SUITES_PATH`
 * points at) decides what *runs*. It must not decide what *counts*: otherwise a
 * one-line registry holding only `env-docs` would be "the whole registry" and a
 * clean checkout would report the release as ready. Release readiness is
 * therefore measured against this fixed list of user-critical classes.
 */
export const REQUIRED_RELEASE_CHECKS = Object.freeze([
  'authentication-and-authorization',
  'accounts-and-opening-balances',
  'transactions-and-ledger-integrity',
  'transfers-and-two-leg-integrity',
  'credit-cards-and-payments',
  'budgets-and-refund-handling',
  'investments-and-valuation',
  'reports-and-net-worth-boundaries',
  'imports-and-atomic-posting',
  'backup-and-independent-recovery',
  'security-and-rls',
  'browser-e2e-and-ui-quality',
  'production-image-verification',
]);

/**
 * Which required check is implemented by which verified suite name.
 *
 * A mapping is a claim that the named suite exercises the class against a real
 * target. It is code, reviewed with the suite it points at; the self-test
 * refuses a mapping to a suite that is absent from the registry or not
 * executable. Mapping a check does not make it pass: the gate still requires
 * that suite to be present in the run, VERIFIED, and to have left evidence.
 */
export const REQUIRED_CHECK_IMPLEMENTATION = Object.freeze({
  'authentication-and-authorization': 'api',
  'accounts-and-opening-balances': 'integration',
  'transactions-and-ledger-integrity': 'integration',
  'transfers-and-two-leg-integrity': 'integration-financial',
  'credit-cards-and-payments': 'integration',
  'budgets-and-refund-handling': 'integration-financial',
  'investments-and-valuation': 'integration',
  'reports-and-net-worth-boundaries': 'integration',
  'imports-and-atomic-posting': 'integration-financial',
  'backup-and-independent-recovery': 'backup-recovery',
  'security-and-rls': 'app-role-rls',
  'browser-e2e-and-ui-quality': 'browser',
  'production-image-verification': 'production-image',
});

/**
 * Required checks whose mapped suite only exercises PART of the class. Listing a
 * gap here keeps the check from ever counting as VERIFIED: a database-level
 * restore is not proof that the application export, attachments and off-host
 * storage recover. `gaps` is quoted verbatim in the gate blocker.
 *
 * Removing an entry is a claim that the missing evidence now exists, and must be
 * reviewed with the run that produced it.
 */
export const REQUIRED_CHECK_COVERAGE_GAPS = Object.freeze({
  'backup-and-independent-recovery':
    'storage-level only: no application encrypted export/restore, no attachment recovery, no off-host copy',
});

/** Per-check verdicts inside the release gate, distinct from suite verdicts. */
export const CHECK_STATUS = Object.freeze({
  VERIFIED: 'VERIFIED',
  FAILED: 'FAILED',
  BLOCKED: 'BLOCKED',
  NOT_RUN: 'NOT_RUN',
  NOT_IMPLEMENTED: 'NOT_IMPLEMENTED',
  EVIDENCE_MISSING: 'EVIDENCE_MISSING',
  PARTIAL: 'PARTIAL',
});

const COMMIT_SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

/**
 * Whether a commit SHA actually identifies the tree under test. Null or a
 * malformed value means "unavailable", which must never be read as a clean,
 * verifiable checkout. Mirrors commitShaProblem in quality-exec.mjs; kept here
 * too so the pure gate does not depend on the executor.
 */
export function commitShaProblem(sha) {
  if (sha === null || sha === undefined) return 'commit SHA unavailable';
  if (typeof sha !== 'string') return 'commit SHA is not a string';
  if (sha.trim() === '') return 'commit SHA is empty';
  if (!COMMIT_SHA.test(sha)) return `commit SHA ${JSON.stringify(sha)} is malformed`;
  return null;
}

/**
 * Decide whether a run demonstrates release readiness.
 *
 * A scoped verdict and a release verdict answer different questions, and
 * conflating them is how a targeted green run gets mistaken for a releasable
 * product. The gate is READY only when **all** of these hold:
 *
 *  - the run completed and the checkout matched the commit it names;
 *  - every required check in REQUIRED_RELEASE_CHECKS has a code-declared
 *    implementation in REQUIRED_CHECK_IMPLEMENTATION;
 *  - that implementation appears in this run as a VERIFIED suite;
 *  - the supplied registry itself has no unimplemented or unpassed entry.
 *
 * `registry` and `scope` can only subtract readiness. They are passed in for
 * reporting, and an edited or truncated registry cannot make the gate READY,
 * because the required set does not come from them.
 */
export function evaluateReleaseGate({
  scope,
  suiteResults,
  registry,
  checkoutDirty,
  commitSha,
  runComplete,
}) {
  const blockers = [];

  // Only a full-registry run can demonstrate readiness, whatever passed.
  if (scope !== 'full') {
    blockers.push({
      code: 'SCOPE_NOT_FULL',
      detail: 'a targeted run answers only whether the named suites passed',
    });
  }
  if (!runComplete) {
    blockers.push({
      code: 'RUN_INCOMPLETE',
      detail: 'the run did not reach its own end',
    });
  }
  if (checkoutDirty !== false) {
    blockers.push({
      code: 'CHECKOUT_NOT_CLEAN',
      detail:
        checkoutDirty === null
          ? 'checkout state could not be determined'
          : 'the worktree had uncommitted changes',
    });
  }
  // A clean tree with no usable commit SHA is unverifiable, not ready.
  const shaProblem = commitShaProblem(commitSha);
  if (shaProblem) {
    blockers.push({ code: 'CHECKOUT_UNIDENTIFIED', detail: shaProblem });
  }

  const selected = Array.isArray(suiteResults) ? suiteResults : [];
  const byName = new Map(selected.map((r) => [r.name, r]));
  const checks = [];

  // The immutable part: required checks are fixed in code, so a crafted or
  // truncated registry cannot narrow what a release must demonstrate.
  for (const check of REQUIRED_RELEASE_CHECKS) {
    const suite = REQUIRED_CHECK_IMPLEMENTATION[check];
    if (!suite) {
      checks.push({ check, suite: null, status: CHECK_STATUS.NOT_IMPLEMENTED, evidence: null });
      blockers.push({
        code: 'RELEASE_GATE_NOT_IMPLEMENTED',
        check,
        detail: `no implemented, verified suite covers ${check} yet`,
      });
      continue;
    }
    const result = byName.get(suite);
    if (!result) {
      checks.push({ check, suite, status: CHECK_STATUS.NOT_RUN, evidence: null });
      blockers.push({
        code: 'RELEASE_CHECK_NOT_RUN',
        check,
        suite,
        detail: `required check ${check} was not exercised in this run`,
      });
      continue;
    }
    if (result.status !== STATUS.VERIFIED) {
      checks.push({
        check,
        suite,
        status: result.status,
        evidence: result.evidence ?? null,
      });
      blockers.push({
        code: 'RELEASE_CHECK_NOT_PASSED',
        check,
        suite,
        detail: `${result.status}: ${result.detail}`,
      });
      continue;
    }
    // A VERIFIED suite with no evidence file is a verdict with nothing behind
    // it: treated as missing evidence, never as a pass.
    if (typeof result.evidence !== 'string' || result.evidence.trim() === '') {
      checks.push({ check, suite, status: CHECK_STATUS.EVIDENCE_MISSING, evidence: null });
      blockers.push({
        code: 'RELEASE_CHECK_EVIDENCE_MISSING',
        check,
        suite,
        detail: `required check ${check} passed ${suite} but no evidence path was recorded`,
      });
      continue;
    }
    // A partial suite is evidence, not a verified check.
    const gap = REQUIRED_CHECK_COVERAGE_GAPS[check];
    if (gap) {
      checks.push({ check, suite, status: CHECK_STATUS.PARTIAL, evidence: result.evidence, gap });
      blockers.push({
        code: 'RELEASE_CHECK_EVIDENCE_PARTIAL',
        check,
        suite,
        detail: `${check} is only partly exercised by ${suite}: ${gap}`,
      });
      continue;
    }
    checks.push({ check, suite, status: CHECK_STATUS.VERIFIED, evidence: result.evidence });
  }

  // A registry entry that is unimplemented or did not pass also blocks: passing
  // what is implemented while other registered checks are skipped is not a
  // release. This can only add blockers, never remove one.
  const registered = Array.isArray(registry) ? registry : [];
  for (const entry of registered) {
    const notImplemented = runnableReason(entry);
    if (notImplemented) {
      blockers.push({
        code: 'REGISTERED_CHECK_NOT_IMPLEMENTED',
        suite: entry.name,
        detail: notImplemented,
      });
      continue;
    }
    const result = byName.get(entry.name);
    if (!result) {
      blockers.push({
        code: 'REGISTERED_CHECK_NOT_RUN',
        suite: entry.name,
        detail: 'registered suite was not part of this run',
      });
      continue;
    }
    if (result.status !== STATUS.VERIFIED) {
      blockers.push({
        code: 'REGISTERED_CHECK_NOT_PASSED',
        suite: entry.name,
        detail: `${result.status}: ${result.detail}`,
      });
    }
  }

  return {
    status: blockers.length === 0 ? RELEASE_GATE.READY : RELEASE_GATE.BLOCKED,
    scope,
    requiredChecks: REQUIRED_RELEASE_CHECKS,
    checks,
    blockers,
  };
}

/** One-line human summary that never hides a blocked suite behind a count. */
export function summarize(results) {
  const tally = results.reduce((acc, r) => {
    acc[r.status] = (acc[r.status] ?? 0) + 1;
    return acc;
  }, {});
  const parts = Object.keys(STATUS)
    .filter((key) => tally[key])
    .map((key) => `${key.toLowerCase()} ${tally[key]}`);
  return parts.length > 0 ? parts.join(', ') : 'no suites selected';
}

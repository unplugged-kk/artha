#!/usr/bin/env node
// Run the quality suites that are safe here and record machine-readable
// results, truthful even when the run itself is interrupted.
//
// Three things this file will not do:
//
//  - run a destructive command because the registry says it is harmless. The
//    executable argv is pinned in scripts/lib/quality-runner.mjs and the pinned
//    argv is what gets spawned; a registry edit cannot add one.
//  - leave a run with no record. A summary is written before any suite starts
//    and says `state: "running"` until the run reaches its own end. A killed
//    run therefore reads as interrupted, not as a pass.
//  - exit 0 for a dirty or unknown checkout. The tests did not describe the
//    commit they name, so the result cannot be reproduced from it.
//
// Usage:
//   node scripts/quality-runner.mjs              # every registered suite
//   node scripts/quality-runner.mjs env-docs     # named suites only
//   node scripts/quality-runner.mjs --list       # what would run, and why not
//
// Results: quality-results/<run-id>/summary.json
// Decisions and tests: scripts/lib/quality-runner.mjs, scripts/lib/quality-exec.mjs,
// scripts/quality-runner.test.mjs.

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

import {
  REQUIRED_CHECK_IMPLEMENTATION,
  REQUIRED_RELEASE_CHECKS,
  runnableReason,
} from './lib/quality-runner.mjs';
import { SCOPE, runSuites, suiteListProblems } from './lib/quality-exec.mjs';
import { provisionForSuite } from './lib/quality-pg-run.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// Overridable so the self-test can drive a throwaway registry and results
// directory. It cannot widen the executable allowlist: that lives in code.
const suitesPath = resolve(
  process.env.QUALITY_SUITES_PATH ?? join(repoRoot, 'quality', 'suites.json'),
);
const resultsRoot = resolve(
  process.env.QUALITY_RESULTS_DIR ?? join(repoRoot, 'quality-results'),
);

const args = process.argv.slice(2);
const suites = JSON.parse(readFileSync(suitesPath, 'utf8'));

if (args[0] === '--list') {
  for (const problem of suiteListProblems(suites)) console.error(`INVALID ${problem}`);
  for (const suite of suites) {
    const reason = runnableReason(suite);
    console.log(`${suite.name}\t${reason ? `BLOCKED: ${reason}` : 'runnable'}`);
  }
  process.exit(0);
}

const selected =
  args.length === 0 ? suites : suites.filter((s) => args.includes(s.name));
// Reports and exit codes depend on this: a subset run answers "did these suites
// pass", never "is this releasable". Only selecting everything can do the latter.
const scope = args.length === 0 ? SCOPE.FULL : SCOPE.SUBSET;
const unknown = args.filter((name) => !suites.some((s) => s.name === name));
if (unknown.length > 0) {
  console.error(`Unknown suite(s): ${unknown.join(', ')}`);
  process.exit(2);
}
if (selected.length === 0) {
  console.error('No suites selected.');
  process.exit(2);
}

const git = (...argv) =>
  spawnSync('git', argv, { cwd: repoRoot, encoding: 'utf8' });
const head = git('rev-parse', 'HEAD');
const porcelain = git('status', '--porcelain');
const dirtyFiles = (porcelain.stdout ?? '').split('\n').filter(Boolean);

const runId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomBytes(3).toString('hex')}`;

let summary;
try {
  summary = await runSuites({
    suites: selected,
    registry: suites,
    scope,
    resultsRoot,
    runId,
    env: {
      repoRoot,
      commitSha: head.status === 0 ? head.stdout.trim() : null,
      // A SHA alone is misleading: uncommitted work is not in it.
      dirty: porcelain.status !== 0 ? null : dirtyFiles.length > 0,
      dirtyFileCount: porcelain.status === 0 ? dirtyFiles.length : null,
    },
    deps: {
      now: () => Date.now(),
      provisionDatabase: ({ repoRoot: root, mode }) =>
        provisionForSuite({ repoRoot: root, mode }),
    },
  });
} catch (error) {
  // A refused registry must not look like a run that found nothing to do.
  console.error(`Refusing to run: ${error.message}`);
  process.exit(2);
}

for (const suite of summary.suites) {
  console.log(`${suite.status.padEnd(8)} ${suite.name}: ${suite.detail}`);
}
console.log(`\n${summary.summary}`);
console.log(
  summary.commitShaProblem
    ? `Commit: UNAVAILABLE (${summary.commitShaProblem}) — not verifiable`
    : `Commit: ${summary.checkout.commitSha}`,
);
if (summary.checkout.dirty !== false) {
  console.log(
    `Worktree: ${summary.checkout.dirty === null ? 'unknown' : 'dirty'} ` +
      `(${summary.checkout.dirtyFileCount ?? '?'} changed path(s)) — ` +
      'not a pass: results are not reproducible from the commit alone',
  );
}
// Scope and release gate are printed unconditionally, so a green subset cannot
// be read as a release signal just because it exited 0.
console.log(
  `Scope: ${summary.scope} — ` +
    (summary.scope === SCOPE.FULL
      ? 'whole registry selected'
      : 'subset only; a scoped pass is not a release verdict'),
);
console.log(
  `Scoped result: ${summary.scopedPassing ? 'PASS' : 'NOT A PASS'} ` +
    '(did the selected suites pass)',
);
const eligible = REQUIRED_RELEASE_CHECKS.filter(
  (check) => REQUIRED_CHECK_IMPLEMENTATION[check],
);
console.log(
  `Release gate: ${summary.releaseGate.status} ` +
    `(${eligible.length}/${REQUIRED_RELEASE_CHECKS.length} required checks implemented) — ` +
    'measured against a code-defined required set, not this registry',
);
for (const blocker of summary.releaseGate.blockers) {
  const about = blocker.check
    ? ` [${blocker.check}${blocker.suite ? ` via ${blocker.suite}` : ''}]`
    : blocker.suite
      ? ` [${blocker.suite}]`
      : '';
  console.log(`  - ${blocker.code}${about}: ${blocker.detail}`);
}
console.log(`Results: ${join(resultsRoot, runId, 'summary.json')}`);
// Fail closed: exitCode is null only for an unfinished run, which gets 1.
process.exit(summary.exitCode ?? 1);

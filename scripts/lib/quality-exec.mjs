// The execution half of the quality runner: run the permitted suites, and make
// sure evidence survives even if this process is killed.
//
// Three things this file is built around:
//
//  1. A run record always exists. The summary is written before any suite
//     starts, and rewritten atomically (temp + rename) after each one, so an
//     interrupted write cannot leave a truncated file and an interrupted run
//     reads as "running" rather than as nothing at all.
//
//  2. Output is streamed, not buffered. Each child writes straight to the log
//     file descriptor, so killing the runner mid-suite does not discard what the
//     child already printed. On a `spawnSync`-style buffered call, that output
//     exists only in the dead parent's memory.
//
//  3. Names are validated before any path is built. A registry is data, and a
//     suite name becomes a filename; unresolvable or duplicated names would let
//     evidence escape the run directory or overwrite another suite's log.
//
// Dependencies are injected so the tests can drive this with a fake clock and a
// fixture allowlist. The CLI in scripts/quality-runner.mjs always injects the
// pinned ALLOWED_COMMANDS, so a fixture cannot become an operator path.

import { spawn as spawnChild } from 'node:child_process';
import {
  appendFileSync,
  closeSync,
  mkdirSync,
  openSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';

import {
  ALLOWED_COMMANDS,
  PROVISIONED_COMMANDS,
  RELEASE_GATE,
  SELF_PROVISIONED_COMMANDS,
  STATUS,
  classifyOutcome,
  commitShaProblem,
  evaluateReleaseGate,
  exitCodeFor,
  isProvisionedSuite,
  isSelfProvisionedSuite,
  runnableReason,
  summarize,
} from './quality-runner.mjs';

/** Run states recorded on disk. */
export const RUN_STATE = Object.freeze({
  RUNNING: 'running',
  COMPLETE: 'complete',
});

/** Which suites a run asked for. Only `full` can carry a release verdict. */
export const SCOPE = Object.freeze({
  FULL: 'full',
  SUBSET: 'subset',
});

const SAFE_NAME = /^[a-z0-9][a-z0-9-]*$/;

// commitShaProblem lives in quality-runner.mjs so both halves agree; re-exported
// here beside the executor that records the SHA.
export { commitShaProblem };

/**
 * Reasons a suite list cannot be used at all: bad names, duplicate names.
 *
 * Names become log filenames, so `../../etc/passwd` or `a/b` must be refused
 * before a directory is created, not sanitised afterwards. Duplicates are
 * refused because the second suite would overwrite the first's evidence.
 */
export function suiteListProblems(suites) {
  if (!Array.isArray(suites)) return ['registry is not an array'];
  const problems = [];
  const seen = new Set();
  for (const [index, suite] of suites.entries()) {
    const name = suite?.name;
    if (typeof name !== 'string' || !SAFE_NAME.test(name)) {
      problems.push(
        `entry ${index}: unsafe suite name ${JSON.stringify(name)} ` +
          '(allowed: lowercase letters, digits and hyphens, starting with a letter or digit)',
      );
      continue;
    }
    if (seen.has(name)) {
      problems.push(`entry ${index}: duplicate suite name ${JSON.stringify(name)}`);
      continue;
    }
    seen.add(name);
  }
  return problems;
}

/** Evidence path for a name, proven to sit directly inside `runDir`. */
export function evidencePath(runDir, name) {
  const path = resolve(runDir, `${name}.log`);
  // Must be a direct child: a nested path would escape the run's own namespace
  // even though it is technically still under runDir.
  if (dirname(path) !== resolve(runDir) || !name || name.includes(sep)) {
    throw new Error(`suite name ${JSON.stringify(name)} would escape the run directory`);
  }
  return path;
}

/**
 * Write a file such that a reader sees either the previous contents or the new
 * contents, never a partial write.
 */
function writeAtomic(path, contents) {
  const temp = `${path}.tmp-${process.pid}`;
  writeFileSync(temp, contents, { mode: 0o600 });
  renameSync(temp, path);
}

/**
 * Execute the selected suites.
 *
 * @param {object} options
 * @param {Array} options.suites         selected registry entries
 * @param {Array} options.registry       the whole registry, for the release gate
 * @param {string} options.scope         SCOPE.FULL when every registry suite was selected
 * @param {string} options.resultsRoot   directory that receives one run dir
 * @param {string} options.runId         unique id for this run
 * @param {object} options.env           { repoRoot, commitSha, dirty, dirtyFileCount }
 * @param {object} options.deps          injected clock/runnableReason
 */
export async function runSuites({
  suites,
  registry = suites,
  scope = SCOPE.SUBSET,
  resultsRoot,
  runId,
  env,
  deps,
}) {
  const { now } = deps;
  const canRun = deps.runnableReason ?? runnableReason;
  // The real path spawns the pinned argv, not the registry's copy, so registry
  // data is never the thing executed even if a refusal were bypassed.
  const argvFor = (suite) =>
    deps.runnableReason
      ? suite.command
      : isProvisionedSuite(suite)
        ? [...PROVISIONED_COMMANDS[suite.name].argv]
        : isSelfProvisionedSuite(suite)
          ? [...SELF_PROVISIONED_COMMANDS[suite.name].argv]
          : [...ALLOWED_COMMANDS[suite.name]];

  const problems = suiteListProblems(suites);
  if (problems.length > 0) {
    // Nothing is created: a bad list must not produce a run directory that
    // looks like a real (empty) run.
    throw new Error(`refusing to run: ${problems.join('; ')}`);
  }

  const runDir = resolve(resultsRoot, runId);
  mkdirSync(runDir, { recursive: true });
  const summaryPath = join(runDir, 'summary.json');

  const results = [];
  const startedAt = new Date(now()).toISOString();

  const snapshot = (state, currentSuite) => {
    const complete = state === RUN_STATE.COMPLETE;
    const suiteExit = exitCodeFor(results);
    // Fail closed: a dirty or unknown checkout is not a pass, whatever the
    // suites said, because the tests did not describe the commit they name.
    const cleanCheckout = env.dirty === false;
    // A clean tree with no identifiable commit is still unverifiable: there is
    // nothing to reproduce or cite.
    const shaProblem = commitShaProblem(env.commitSha);
    const identifiable = shaProblem === null;
    // Two different questions, deliberately kept apart:
    //   scoped  -- did the suites this run selected pass?
    //   release -- does this run demonstrate release readiness at all?
    // A green subset answers the first and never the second.
    const scopedPassing = complete
      ? suiteExit === 0 && cleanCheckout && identifiable
      : null;
    const releaseGate = complete
      ? evaluateReleaseGate({
          scope,
          suiteResults: results,
          registry,
          checkoutDirty: env.dirty,
          commitSha: env.commitSha,
          runComplete: complete,
        })
      : { status: RELEASE_GATE.BLOCKED, scope, blockers: [] };

    let exitCode = null;
    if (complete) {
      // A subset run reports its own suites; only a full run can report a
      // release verdict, and a full run that is not release-ready is not a pass.
      exitCode = scope === SCOPE.FULL
        ? releaseGate.status === RELEASE_GATE.READY
          ? 0
          : 1
        : scopedPassing
          ? 0
          : 1;
    }
    return {
      runId,
      state,
      scope,
      currentSuite: currentSuite ?? null,
      checkout: env,
      // Recorded explicitly so a reader cannot mistake "no commit" for "clean".
      commitShaProblem: shaProblem,
      startedAt,
      updatedAt: new Date(now()).toISOString(),
      finishedAt: complete ? new Date(now()).toISOString() : null,
      isolationNote:
        'Only suites whose exact argv is pinned in the runner allowlist can run; ' +
        'destructive suites need a runner-provisioned, owned disposable environment and are BLOCKED.',
      suites: results.map((r) => ({ ...r })),
      summary: summarize(results),
      // scopedPassing answers "did the selected suites pass".
      scopedPassing,
      // releaseGate answers "may this be called release-ready". Only READY
      // counts, and only a full-registry run can ever reach it.
      releaseGate,
      exitCode,
    };
  };

  // Presence before work: a kill after this line still leaves a summary saying
  // "running", never a missing file that could be mistaken for a pass.
  const write = (state, currentSuite) =>
    writeAtomic(summaryPath, `${JSON.stringify(snapshot(state, currentSuite), null, 2)}\n`);
  write(RUN_STATE.RUNNING, null);

  for (const suite of suites) {
    const evidence = evidencePath(runDir, suite.name);
    const reason = canRun(suite);

    if (reason) {
      writeAtomic(
        evidence,
        `# suite: ${suite.name}\n# outcome: BLOCKED\n# reason: ${reason}\n`,
      );
      results.push({
        name: suite.name,
        status: STATUS.BLOCKED,
        detail: reason,
        evidence,
        durationMs: 0,
      });
      write(RUN_STATE.RUNNING, null);
      continue;
    }

    // Header and descriptor first: if this process dies now, the log still
    // names the suite and the command, and the child keeps writing to the fd.
    writeAtomic(
      evidence,
      [
        `# suite: ${suite.name}`,
        `# command: ${argvFor(suite).join(' ')}`,
        `# outcome: IN PROGRESS`,
        '',
      ].join('\n'),
    );
    write(RUN_STATE.RUNNING, suite.name);

    const began = now();
    const argv = argvFor(suite);
    let outcome;
    let durationMs;
    let provisioning = null;

    try {
      if (isProvisionedSuite(suite)) {
        // A destructive suite starts only inside an environment this run created or verified.
        const spec = PROVISIONED_COMMANDS[suite.name];
        const provisioned = deps.provisionDatabase
          ? await deps.provisionDatabase({
              repoRoot: env.repoRoot,
              suiteName: suite.name,
              mode: spec?.mode ?? 'owner',
            })
          : { ok: false, code: 'NO_PROVISIONER', reason: 'no provisioner was supplied' };
        if (!provisioned.ok) {
          outcome = {
            status: STATUS.BLOCKED,
            detail: `disposable database not provisioned: ${provisioned.code} ${provisioned.reason ?? ''}`.trim(),
          };
        } else {
          provisioning = { ...provisioned.meta };
          appendFileSync(
            evidence,
            provisioned.meta.database
              ? `# database: ${provisioned.meta.database} run: ${provisioned.meta.runId} container: ${provisioned.meta.containerId}\n`
              : `# stack: ${provisioned.meta.stack} baseUrl: ${provisioned.meta.baseUrl}\n`,
          );
          try {
            outcome = await runStreamed(argv, evidence, suite.timeoutMs, {
              cwd: resolve(env.repoRoot, spec?.cwd ?? '.'),
              // Run-scoped evidence directory: a suite's JSON report must never
              // land in a shared, fixed path two runs would overwrite.
              // TZ=UTC: date-boundary suites assert UTC behavior (the golden
              // ledger fixture refuses to run otherwise), and CI must not depend
              // on the runner host's timezone.
              env: { ...provisioned.env, QUALITY_RUN_DIR: runDir, TZ: 'UTC' },
            });
          } finally {
            const cleanup = await provisioned.cleanup();
            provisioning.cleanup = cleanup;
            appendFileSync(evidence, `# cleanup: ${JSON.stringify(cleanup)}\n`);
            if (!cleanup.ok && outcome) {
              // Leftover resources are an unknown state: not a pass.
              outcome = { status: STATUS.BLOCKED, detail: `suite ran but cleanup failed (${cleanup.code})` };
            }
          }
        }
      } else {
        outcome = await runStreamed(
          argv,
          evidence,
          suite.timeoutMs,
          isSelfProvisionedSuite(suite)
            ? {
                cwd: resolve(env.repoRoot, SELF_PROVISIONED_COMMANDS[suite.name].cwd ?? '.'),
                env: { ...process.env, QUALITY_RUN_DIR: runDir, TZ: 'UTC' },
              }
            : { env: { ...process.env, QUALITY_RUN_DIR: runDir, TZ: 'UTC' } },
        );
      }
    } catch (error) {
      outcome = { status: STATUS.BLOCKED, detail: `could not start suite: ${error.message}` };
    }
    durationMs = now() - began;

    // The child's output is already on disk; this only appends the verdict.
    appendFileSync(
      evidence,
      `\n# outcome: ${outcome.status} (${outcome.detail})\n# durationMs: ${durationMs}\n`,
    );

    results.push({
      name: suite.name,
      status: outcome.status,
      detail: outcome.detail,
      evidence,
      durationMs,
      ...(provisioning ? { provisioning } : {}),
    });
    write(RUN_STATE.RUNNING, null);
  }

  const final = snapshot(RUN_STATE.COMPLETE, null);
  writeAtomic(summaryPath, `${JSON.stringify(final, null, 2)}\n`);
  return final;
}

/**
 * Run one child with its stdout and stderr attached to the evidence file, so
 * output is durable while the suite runs rather than buffered until it ends.
 */
function runStreamed(argv, evidence, timeoutMs, spawnOptions = {}) {
  return new Promise((resolvePromise) => {
    const out = openSync(evidence, 'a');
    let settled = false;
    let timer = null;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try {
        closeSync(out);
      } catch {
        // Already closed; the evidence is on disk either way.
      }
      resolvePromise(result);
    };

    let child;
    try {
      child = spawnProcess(argv, out, spawnOptions);
    } catch (error) {
      finish({ status: STATUS.BLOCKED, detail: `could not start suite: ${error.message}` });
      return;
    }

    if (timeoutMs) {
      timer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // Gone already.
        }
        finish({ status: STATUS.BLOCKED, detail: 'suite exceeded its timeout without exiting' });
      }, timeoutMs);
    }

    child.on('error', (error) =>
      finish({ status: STATUS.BLOCKED, detail: `could not start suite: ${error.message}` }),
    );
    child.on('exit', (code, signal) =>
      finish(classifyOutcome({ status: code, signal })),
    );
  });
}

// Streams straight to the evidence descriptor; nothing is buffered in memory.
let spawnProcess = (argv, out, options = {}) =>
  spawnChild(argv[0], argv.slice(1), { stdio: ['ignore', out, out], ...options });

/** Test seam: replace the spawner (never used by the CLI). */
export function __setSpawner(fn) {
  spawnProcess = fn;
}

/**
 * Did the suites this run selected pass? Says nothing about release readiness,
 * and is true for a targeted run on a clean tree.
 */
export function isScopedPass(summary) {
  if (!summary || summary.state !== RUN_STATE.COMPLETE) return false;
  if (summary.checkout?.dirty !== false) return false;
  if (commitShaProblem(summary.checkout?.commitSha) !== null) return false;
  return exitCodeFor(summary.suites ?? []) === 0;
}

/**
 * May this run be called release-ready? Only a completed full-registry run in
 * which every registered check is implemented and verified, on a clean
 * checkout. A targeted run can never satisfy this, however green it is.
 */
export function isReleaseReady(summary) {
  if (!summary || summary.state !== RUN_STATE.COMPLETE) return false;
  return summary.releaseGate?.status === RELEASE_GATE.READY;
}

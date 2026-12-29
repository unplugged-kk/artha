#!/usr/bin/env node
// Runs the backend unit suite with a machine-readable JSON report.
//
// The quality runner pins THIS argv, so the registry cannot change the command,
// drop --json, or run a subset. The report path is fixed beside the run's
// evidence, matching the API suite's convention.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const runDir = process.env.QUALITY_RUN_DIR
  ? resolve(process.env.QUALITY_RUN_DIR)
  : join(repoRoot, 'quality-results', `backend-unit-manual-${process.pid}`);
mkdirSync(runDir, { recursive: true });
const report = join(runDir, 'backend-unit-report.json');

// A fresh transform cache per run. A shared cache that a killed run (or two
// concurrent runs) left half-written has produced bogus
// "SyntaxError: Unexpected identifier 'TABLE'" source-map failures that look
// like test failures but are cache corruption.
const cacheDir = mkdtempSync(join(tmpdir(), 'artha-jest-cache-'));

const result = spawnSync(
  process.execPath,
  [
    '--max-old-space-size=3072',
    'node_modules/jest/bin/jest.js',
    '--ci',
    // Two workers match the smallest CI runner; the heap is capped at 3 GB so a
    // busy host OOM-kills a worker rather than the whole box. Run this suite
    // without competing heavy jobs; a SIGKILLed worker is a BLOCKED run, not a
    // test failure.
    '--maxWorkers=2',
    // Nest warnings/errors are expected output in many suites; streaming them
    // makes the run I/O-bound. The JSON report still records every failure.
    '--silent',
    '--cacheDirectory',
    cacheDir,
    '--json',
    '--outputFile',
    report,
  ],
  { cwd: join(repoRoot, 'backend'), stdio: 'inherit' },
);
rmSync(cacheDir, { recursive: true, force: true });
if (result.error) {
  console.error(`could not start jest: ${result.error.message}`);
  process.exit(1);
}
console.log(`BACKEND_UNIT report=${report} exit=${result.status}`);
process.exit(result.status ?? 1);

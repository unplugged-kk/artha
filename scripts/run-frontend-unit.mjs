#!/usr/bin/env node
// Runs the frontend unit suite with a machine-readable JSON report, after the
// vendored-asset copy the npm `test` script performs via pretest.
//
// The quality runner pins THIS argv, so the registry cannot change the command,
// drop the JSON reporter, or run a subset.
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const frontend = join(repoRoot, 'frontend');
const runDir = process.env.QUALITY_RUN_DIR
  ? resolve(process.env.QUALITY_RUN_DIR)
  : join(repoRoot, 'quality-results', `frontend-unit-manual-${process.pid}`);
mkdirSync(runDir, { recursive: true });
const report = join(runDir, 'frontend-unit-report.json');

const vendor = spawnSync(process.execPath, ['scripts/copy-vendor.mjs'], {
  cwd: frontend,
  stdio: 'inherit',
});
if (vendor.status !== 0) {
  console.error(`could not populate vendored assets: exit ${vendor.status}`);
  process.exit(vendor.status ?? 1);
}

const result = spawnSync(
  process.execPath,
  [
    'node_modules/vitest/vitest.mjs',
    'run',
    // Two forks for two CPUs: the suite is large, and the default single fork
    // exceeded the old 30-minute budget without a verdict.
    '--maxWorkers=2',
    '--reporter=dot',
    '--reporter=json',
    '--outputFile',
    report,
  ],
  { cwd: frontend, stdio: 'inherit' },
);
if (result.error) {
  console.error(`could not start vitest: ${result.error.message}`);
  process.exit(1);
}
console.log(`FRONTEND_UNIT report=${report} exit=${result.status}`);
process.exit(result.status ?? 1);

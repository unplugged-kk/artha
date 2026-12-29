#!/usr/bin/env node
// Runs the five API end-to-end suites with a JSON report scoped to THIS run.
//
// The quality runner sets QUALITY_RUN_DIR to the run's evidence directory, so
// the report lands beside that run's logs and two runs can never overwrite each
// other's report. Outside the runner (manual use) it falls back to
// quality-results/api-manual-<pid>.json, still never a shared fixed name.
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const backend = join(repoRoot, 'backend');
const runDir = process.env.QUALITY_RUN_DIR
  ? resolve(process.env.QUALITY_RUN_DIR)
  : join(repoRoot, 'quality-results', `api-manual-${process.pid}`);
mkdirSync(runDir, { recursive: true });
const report = join(runDir, 'api-report.json');

const specs = [
  'auth',
  'category-detail',
  'payee-detail',
  'payees',
  'transactions',
].map((name) => `test/${name}.e2e-spec.ts`);

const result = spawnSync(
  process.execPath,
  [
    '--max-old-space-size=2048',
    'node_modules/jest/bin/jest.js',
    '--config',
    './test/jest-e2e.json',
    '--runInBand',
    '--json',
    '--outputFile',
    report,
    '--runTestsByPath',
    ...specs,
  ],
  { cwd: backend, stdio: 'inherit' },
);
if (result.error) {
  console.error(`could not start jest: ${result.error.message}`);
  process.exit(1);
}
console.log(`API_REPORT ${report} exit=${result.status}`);
process.exit(result.status ?? 1);

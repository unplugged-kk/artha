#!/usr/bin/env node
// Runs Playwright browser tests serially (workers=1, chromium) against the
// verified disposable application stack (`artha-hardening-disposable`),
// preserving complete output and machine-readable JSON results.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DISPOSABLE_STACK_BASE_URL,
  verifyDisposableAppStack,
} from './lib/quality-stack.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const e2eDir = join(repoRoot, 'e2e');

const verified = verifyDisposableAppStack();
if (!verified.ok) {
  console.error(`BLOCKED: ${verified.code}: ${verified.reason}`);
  process.exit(2);
}

const baseUrl = process.env.BASE_URL || DISPOSABLE_STACK_BASE_URL;
assert.equal(
  baseUrl,
  DISPOSABLE_STACK_BASE_URL,
  `browser hardening run must target ${DISPOSABLE_STACK_BASE_URL}, got ${baseUrl}`,
);

const reportOut =
  process.env.BROWSER_REPORT_PATH ||
  join(repoRoot, 'quality-results', 'browser-latest.json');

const child = spawn(
  'npx',
  [
    'playwright',
    'test',
    '--config',
    'playwright.local.config.ts',
    '--reporter=list,json',
  ],
  {
    cwd: e2eDir,
    env: {
      ...process.env,
      BASE_URL: baseUrl,
      PLAYWRIGHT_JSON_OUTPUT_NAME: reportOut,
    },
    stdio: ['ignore', 'inherit', 'inherit'],
  },
);

child.on('error', (err) => {
  console.error(`Failed to launch Playwright: ${err.message}`);
  process.exit(2);
});

child.on('exit', (code, signal) => {
  if (signal) {
    console.error(`Playwright killed by signal ${signal}`);
    process.exit(2);
  }
  console.log(`BROWSER_REPORT ${reportOut}`);
  process.exit(code ?? 1);
});

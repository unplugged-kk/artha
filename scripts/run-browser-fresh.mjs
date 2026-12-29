#!/usr/bin/env node
// Browser verification against a FRESH, runner-owned stack, on BOTH required
// engines (Chromium and Firefox).
//
// The stack is created here (scripts/lib/browser-stack.mjs): generated project
// name, generated credentials, ephemeral loopback port, production target
// images and RLS_MODE=enforce. It is torn down afterwards, and only this run's
// labelled resources are removed. No pre-existing synthetic stack is started,
// reused or overwritten.
//
// Chromium runs with the host's Playwright install. Firefox is launched from
// the pinned official Playwright container (the host OS here is Ubuntu 26.04
// arm64, where native Firefox is unsupported): same Playwright version, same
// browsers, reached over host networking. If either engine cannot be executed,
// the suite FAILS — a Chromium-only pass never satisfies the browser gate.
//
// Reports: <run dir>/browser-chromium.json, <run dir>/browser-firefox.json and
// browser-stack-latest.json (stack ids, ports, engines, per-engine outcome).

import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startBrowserStack } from './lib/browser-stack.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const e2eDir = join(repoRoot, 'e2e');
const playwrightCli = join(e2eDir, 'node_modules', '@playwright', 'test', 'cli.js');
const runDir = process.env.QUALITY_RUN_DIR
  ? resolve(process.env.QUALITY_RUN_DIR)
  : join(repoRoot, 'quality-results', 'browser-manual');
const stackReport = join(runDir, 'browser-stack-latest.json');

const playwrightVersion = JSON.parse(
  readFileSync(join(e2eDir, 'node_modules', '@playwright', 'test', 'package.json'), 'utf8'),
).version;
const firefoxImage =
  process.env.FIREFOX_PLAYWRIGHT_IMAGE ?? `mcr.microsoft.com/playwright:v${playwrightVersion}-noble`;

const git = (...args) => spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8' });
const head = git('rev-parse', 'HEAD');
const porcelain = git('status', '--porcelain');
const sha = head.status === 0 ? head.stdout.trim() : '';
const dirty = (porcelain.stdout ?? '').split('\n').filter(Boolean).length > 0;
const revision = dirty ? `${sha}-dirty` : sha;

const evidence = {
  sha,
  dirty,
  playwrightVersion,
  startedAt: new Date().toISOString(),
  stack: null,
  engines: {},
};
let exitCode = 1;

function playwrightJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function summarize(report) {
  if (!report) return { ok: false, reason: 'report missing or unreadable' };
  // Playwright's own stats are authoritative; walking suites and results is a
  // fallback for older reporters.
  const stats = report.stats ?? {};
  if (Number.isInteger(stats.expected)) {
    // Retries are 1 in this config: a flake that passed on retry is a pass but
    // is reported, not hidden. Unexpected failures and skips are not passes.
    const failed = stats.unexpected ?? 0;
    return {
      ok: failed === 0 && (stats.skipped ?? 0) === 0 && stats.expected > 0,
      total: (stats.expected ?? 0) + (stats.skipped ?? 0) + failed + (stats.flaky ?? 0),
      failed,
      flaky: stats.flaky ?? 0,
      skipped: stats.skipped ?? 0,
    };
  }
  const outcomes = [];
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        for (const result of test.results ?? []) outcomes.push(result.status);
      }
    }
    for (const child of suite.suites ?? []) walk(child);
  };
  for (const suite of report.suites ?? []) walk(suite);
  const failed = outcomes.filter((s) => s !== 'passed' && s !== 'skipped').length;
  const skipped = outcomes.filter((s) => s === 'skipped').length;
  return {
    ok: failed === 0 && skipped === 0 && outcomes.length > 0,
    total: outcomes.length,
    failed,
    skipped,
  };
}

function runNative(project, reportPath) {
  return spawnSync(
    process.execPath,
    [
      playwrightCli,
      'test',
      '--config',
      'playwright.local.config.ts',
      '--reporter=list,json',
      `--project=${project}`,
    ],
    {
      cwd: e2eDir,
      env: {
        ...process.env,
        PROJECT: project,
        BASE_URL: stack.baseUrl,
        PLAYWRIGHT_JSON_OUTPUT_NAME: reportPath,
      },
      stdio: ['ignore', 'inherit', 'inherit'],
    },
  );
}

function runInContainer(project, reportPath, baseUrl) {
  // The host is arm64 where the native Firefox build is unsupported; the pinned
  // official image ships Firefox and matches this Playwright version exactly.
  // Host networking lets the container reach the stack's loopback port.
  const mounts = [
    '-v',
    `${repoRoot}:/work`,
    '-v', `${runDir}:/evidence`,
  ];
  for (const dir of [join(e2eDir, 'node_modules')]) {
    try {
      const real = realpathSync(dir);
      if (real !== dir) mounts.push('-v', `${real}:${real}:ro`);
    } catch {
      // Missing node_modules is reported by the run itself.
    }
  }
  return spawnSync(
    'docker',
    [
      'run', '--rm', '--ipc=host', '--network', 'host',
      ...mounts,
      '-w', '/work/e2e',
      '-e', `PROJECT=${project}`,
      '-e', `BASE_URL=${baseUrl}`,
      '-e', `PLAYWRIGHT_JSON_OUTPUT_NAME=/evidence/${basename(reportPath)}`,
      firefoxImage,
      'node',
      playwrightCli.replace(`${repoRoot}/`, '/work/'),
      'test',
      '--config', 'playwright.local.config.ts',
      '--reporter=list,json',
      `--project=${project}`,
    ],
    {
      cwd: repoRoot,
      env: process.env,
      stdio: ['ignore', 'inherit', 'inherit'],
    },
  );
}

const stack = await startBrowserStack({ repoRoot, sha, revision, dirty });
try {
  if (!stack.ok) {
    console.error(`BLOCKED: ${stack.code}: ${stack.reason}`);
    evidence.stack = { ok: false, code: stack.code, reason: stack.reason };
    process.exitCode = 2;
  } else {
    // Keep the report paths inside this run directory, not a shared fixed file.
    evidence.stack = { ok: true, ...stack.meta, composeFile: stack.file };
    console.log(`STACK ${stack.project} at ${stack.baseUrl}`);

    const chromiumReport = join(runDir, 'browser-chromium.json');
    const chromium = runNative('chromium', chromiumReport);
    evidence.engines.chromium = {
      runner: 'host playwright',
      exit: chromium.status,
      ...summarize(playwrightJson(chromiumReport)),
      report: chromiumReport,
    };

    let firefoxReport;
    let firefox;
    let firefoxRunner = 'container';
    if (process.env.FIREFOX_NATIVE === '1') {
      firefoxRunner = 'host playwright';
      firefoxReport = join(runDir, 'browser-firefox.json');
      firefox = runNative('firefox', firefoxReport);
    } else {
      firefoxReport = join(runDir, 'browser-firefox.json');
      firefox = runInContainer('firefox', firefoxReport, stack.baseUrl);
    }
    evidence.engines.firefox = {
      runner: firefoxRunner,
      image: firefoxRunner === 'container' ? firefoxImage : null,
      exit: firefox?.status ?? null,
      ...summarize(playwrightJson(firefoxReport)),
      report: firefoxReport,
    };

    for (const [engine, result] of Object.entries(evidence.engines)) {
      console.log(
        `ENGINE ${engine}: ${result.ok ? 'PASS' : 'FAIL'} ` +
          `(${result.total ?? 0} tests, ${result.failed ?? '?'} failed, ${result.skipped ?? '?'} skipped, exit ${result.exit})`,
      );
    }

    const allPassed = Object.values(evidence.engines).every((result) => result.ok);
    exitCode = allPassed ? 0 : 1;
  }
} finally {
  if (stack.ok) {
    const teardown = await stack.stop(false);
    evidence.stack = { ...evidence.stack, teardown };
    if (!teardown.ok) {
      console.error(`FAIL teardown: ${teardown.code} ${teardown.reason ?? ''}`);
      exitCode = 1;
    }
  }
  evidence.finishedAt = new Date().toISOString();
  evidence.ok = exitCode === 0;
  writeFileSync(stackReport, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 });
  console.log(
    `BROWSER_STACK ${JSON.stringify({ ok: evidence.ok, baseUrl: stack.ok ? stack.baseUrl : null, sha, dirty, engines: Object.keys(evidence.engines), report: stackReport })}`,
  );
  process.exitCode = exitCode;
}

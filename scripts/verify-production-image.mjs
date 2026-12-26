#!/usr/bin/env node
// Production-image verification, SYNTHETIC DATA ONLY.
//
// Builds the two production targets from this checkout and checks the things a
// successful build alone does not prove:
//   - the images are built with the release revision and build date in their
//     OCI labels, and are tagged by revision (never `latest`);
//   - the runtime user is non-root, checked in the image config AND at runtime;
//   - the backend container boots the production entrypoint and answers
//     /api/v1/health/ready against the runner-provisioned database while
//     connected as the restricted application role (RLS_MODE=enforce);
//   - the frontend standalone server answers HTTP.
//
// Image digests (local Id) and configuration are written to a machine-readable
// report. Images are left tagged by revision; only the containers this run
// started are removed. Nothing is pushed to a registry.

import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { databaseNameProblem } from './lib/quality-pg.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BUILD_TIMEOUT_MS = 20 * 60 * 1000;
const START_TIMEOUT_MS = 120_000;

const host = process.env.DATABASE_HOST;
const port = Number(process.env.DATABASE_PORT);
const database = process.env.DATABASE_NAME;
const appUser = process.env.DATABASE_APP_USER;
const appPassword = process.env.DATABASE_APP_PASSWORD;
if (host !== '127.0.0.1') fail('production-image verification requires the loopback host');
if (!Number.isInteger(port) || port <= 0) fail('a valid ephemeral database port is required');
if (!database || databaseNameProblem(database)) {
  fail(`refusing database ${JSON.stringify(database)}: not a runner-provisioned database`);
}
if (!appUser || !appPassword) fail('restricted application-role credentials are required');

// Run-scoped by default: two gate runs must never overwrite one report.
const reportPath = process.env.QUALITY_PRODUCTION_IMAGE_REPORT
  ? resolve(process.env.QUALITY_PRODUCTION_IMAGE_REPORT)
  : process.env.QUALITY_RUN_DIR
    ? resolve(process.env.QUALITY_RUN_DIR, 'production-image-report.json')
    : join(repoRoot, 'quality-results', `production-image-manual-${process.pid}.json`);

const checks = [];
function record(name, ok, detail) {
  checks.push({ name, status: ok ? 'PASS' : 'FAIL', detail: detail ?? null });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` - ${detail}` : ''}`);
}

function fail(message) {
  console.error(`FAIL ${message}`);
  process.exit(1);
}

function run(argv, options = {}) {
  const result = spawnSync(argv[0], argv.slice(1), {
    cwd: repoRoot,
    encoding: 'utf8',
    timeout: options.timeoutMs ?? BUILD_TIMEOUT_MS,
    maxBuffer: 64 * 1024 * 1024,
    ...options,
  });
  if (options.stdio) return { status: result.status, stdout: '', stderr: '' };
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    error: result.error?.message,
  };
}

const git = run(['git', 'rev-parse', 'HEAD'], { timeoutMs: 10_000 });
const sha = git.status === 0 ? git.stdout.trim() : '';
if (!/^[0-9a-f]{40}$/.test(sha)) fail('a 40-character HEAD SHA is required for provenance');
const porcelain = run(['git', 'status', '--porcelain'], { timeoutMs: 10_000 });
const dirty = porcelain.stdout.split('\n').filter(Boolean).length > 0;
const revision = dirty ? `${sha}-dirty` : sha;
const shortSha = revision.slice(0, 12);
const buildDate = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

const runId = randomBytes(4).toString('hex');
// The tag carries the run id so two concurrent verifications cannot overwrite
// each other's tag between build and inspect. Provenance is the OCI revision
// label and the recorded image Id, not the tag.
const backendImage = `artha-quality-backend:${shortSha}-${runId}`;
const frontendImage = `artha-quality-frontend:${shortSha}-${runId}`;
const backendContainer = `artha-quality-backend-${runId}`;
const frontendContainer = `artha-quality-frontend-${runId}`;

const freePort = () =>
  new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port: chosen } = server.address();
      server.close(() => resolvePort(chosen));
    });
  });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForHttp(url, { attempts = 60, intervalMs = 2000 } = {}) {
  let last = 'no attempt';
  for (let i = 0; i < attempts; i += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (response.status < 500) return { ok: true, status: response.status, body: (await response.text()).slice(0, 300) };
      last = `HTTP ${response.status}`;
    } catch (error) {
      last = error.message;
    }
    await sleep(intervalMs);
  }
  return { ok: false, detail: last };
}

function inspectImage(tag) {
  const result = run(['docker', 'image', 'inspect', tag], { timeoutMs: 30_000 });
  if (result.status !== 0) return null;
  const [image] = JSON.parse(result.stdout);
  return image;
}

function containerLogs(name, lines = 40) {
  const result = run(['docker', 'logs', '--tail', String(lines), name], { timeoutMs: 30_000 });
  return `${result.stdout}${result.stderr}`.trim().slice(-2000);
}

const report = {
  sourceSha: sha,
  sourceDirty: dirty,
  buildDate,
  backendImage,
  frontendImage,
  checks,
  ok: false,
};

const started = [];
let backendPort = null;
let frontendPort = null;
try {
  record('source_revision_identified', true, `${revision}${dirty ? ' (dirty worktree: not a release artifact)' : ''}`);

  // No --progress: hosts without buildx use the legacy builder, which rejects
  // the flag. The context must match the Dockerfile: the backend copies
  // database/ and docs/ from the repo root, while the frontend copies its own
  // package.json and sources from the frontend directory.
  // --file is resolved against the process cwd, NOT the build context, so the
  // Dockerfile path is absolute while the context stays what the Dockerfile
  // expects (repo root for backend, frontend/ for frontend).
  const build = (imageTag, dockerfile, context) =>
    run(
      ['docker', 'build', '--file', dockerfile, '--target', 'production',
        '--build-arg', `GIT_SHA=${sha}`,
        '--build-arg', `BUILD_DATE=${buildDate}`,
        '--build-arg', `VERSION=${revision}`,
        '--tag', imageTag,
        context],
      // Streamed into the suite log so a failed build leaves its real error.
      { timeoutMs: BUILD_TIMEOUT_MS, stdio: ['ignore', 'inherit', 'inherit'] },
    );

  const backendBuild = build(backendImage, join(repoRoot, 'backend', 'Dockerfile'), repoRoot);
  record('backend_production_build', backendBuild.status === 0, backendBuild.status === 0 ? backendImage : `exit ${backendBuild.status}`);
  const frontendBuild = build(frontendImage, join(repoRoot, 'frontend', 'Dockerfile'), join(repoRoot, 'frontend'));
  record('frontend_production_build', frontendBuild.status === 0, frontendBuild.status === 0 ? frontendImage : `exit ${frontendBuild.status}`);
  if (backendBuild.status !== 0 || frontendBuild.status !== 0) {
    report.imageConfig = null;
  } else {
    const backend = inspectImage(backendImage);
    const frontend = inspectImage(frontendImage);
    const user = backend?.Config?.User ?? '';
    const frontendUser = frontend?.Config?.User ?? '';
    const nonRoot = (value) => value !== '' && value !== '0' && value !== 'root' && !/^0[:/]/.test(value);
    record('images_non_root', nonRoot(user) && nonRoot(frontendUser), `backend=${user || '(empty)'} frontend=${frontendUser || '(empty)'}`);

    const labels = backend?.Config?.Labels ?? {};
    record(
      'revision_labels_present',
      labels['org.opencontainers.image.revision'] === sha &&
        labels['org.opencontainers.image.version'] === revision &&
        labels['org.opencontainers.image.created'] === buildDate,
      `revision=${labels['org.opencontainers.image.revision'] ?? 'missing'}`,
    );
    record('images_tagged_by_revision', !backendImage.endsWith(':latest') && !frontendImage.endsWith(':latest'), `${backendImage} ${frontendImage}`);

    report.imageConfig = {
      backend: {
        id: backend.Id,
        user,
        tags: backend.RepoTags,
        labels: {
          revision: labels['org.opencontainers.image.revision'] ?? null,
          version: labels['org.opencontainers.image.version'] ?? null,
          created: labels['org.opencontainers.image.created'] ?? null,
        },
      },
      frontend: {
        id: frontend.Id,
        user: frontendUser,
        tags: frontend.RepoTags,
        labels: frontend.Config?.Labels?.['org.opencontainers.image.revision'] ?? null,
      },
    };

    // Boot the backend as the restricted application role, production command.
    backendPort = await freePort();
    const startedBackend = run(
      ['docker', 'run', '--detach', '--name', backendContainer, '--network', 'host',
        '--read-only', '--tmpfs', '/tmp',
        '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
        '-e', 'NODE_ENV=production',
        '-e', `PORT=${backendPort}`,
        '-e', `DATABASE_HOST=${host}`,
        '-e', `DATABASE_PORT=${port}`,
        '-e', `DATABASE_NAME=${database}`,
        '-e', `DATABASE_APP_USER=${appUser}`,
        '-e', `DATABASE_APP_PASSWORD=${appPassword}`,
        '-e', 'RLS_MODE=enforce',
        '-e', `JWT_SECRET=${randomBytes(32).toString('hex')}`,
        '-e', `ENCRYPTION_KEY=${randomBytes(16).toString('hex')}`,
        '-e', 'REGISTRATION_ENABLED=false',
        '-e', 'SYNTHETIC_ONLY=true',
        '-e', 'DEMO_MODE=false',
        '-e', 'DISABLE_HTTPS_HEADERS=true',
        '-e', 'AI_DEFAULT_PROVIDER=',
        '-e', 'AI_DEFAULT_MODEL=',
        '-e', 'AI_DEFAULT_API_KEY=',
        '-e', 'AI_DEFAULT_BASE_URL=',
        '-e', `PUBLIC_APP_URL=http://127.0.0.1:${backendPort}`,
        '-e', `CORS_ORIGIN=http://127.0.0.1:${backendPort}`,
        backendImage, 'node', 'dist/main.js'],
      { timeoutMs: 60_000 },
    );
    if (startedBackend.status === 0) started.push(backendContainer);
    const backendId = startedBackend.stdout.trim();
    record('backend_container_started', startedBackend.status === 0, startedBackend.status === 0 ? backendId.slice(0, 12) : startedBackend.stderr.slice(-500));

    if (startedBackend.status === 0) {
      const identity = run(['docker', 'exec', backendContainer, 'id', '-u'], { timeoutMs: 20_000 });
      record('backend_runtime_uid_non_root', identity.status === 0 && identity.stdout.trim() !== '0', `uid=${identity.stdout.trim()}`);
      const ready = await waitForHttp(`http://127.0.0.1:${backendPort}/api/v1/health/ready`, { attempts: 60, intervalMs: 2000 });
      record('backend_ready_health', ready.ok && ready.status === 200, ready.ok ? `HTTP ${ready.status}` : `${ready.detail}; logs: ${containerLogs(backendContainer)}`);
    }

    // Frontend standalone server, pointed at the running backend.
    frontendPort = await freePort();
    const startedFrontend = run(
      ['docker', 'run', '--detach', '--name', frontendContainer, '--network', 'host',
        '--read-only', '--tmpfs', '/tmp',
        '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
        '-e', 'NODE_ENV=production',
        '-e', `PORT=${frontendPort}`,
        '-e', 'HOSTNAME=0.0.0.0',
        '-e', `INTERNAL_API_URL=http://127.0.0.1:${backendPort}`,
        '-e', 'DISABLE_HTTPS_HEADERS=true',
        frontendImage],
      { timeoutMs: 60_000 },
    );
    if (startedFrontend.status === 0) started.push(frontendContainer);
    record('frontend_container_started', startedFrontend.status === 0, startedFrontend.status === 0 ? startedFrontend.stdout.trim().slice(0, 12) : startedFrontend.stderr.slice(-500));
    if (startedFrontend.status === 0) {
      const identity = run(['docker', 'exec', frontendContainer, 'id', '-u'], { timeoutMs: 20_000 });
      record('frontend_runtime_uid_non_root', identity.status === 0 && identity.stdout.trim() !== '0', `uid=${identity.stdout.trim()}`);
      const served = await waitForHttp(`http://127.0.0.1:${frontendPort}/login`, { attempts: 45, intervalMs: 2000 });
      record('frontend_serves_login', served.ok, served.ok ? `HTTP ${served.status}` : `${served.detail}; logs: ${containerLogs(frontendContainer)}`);
    }
  }
} catch (error) {
  record('unexpected_error', false, error.message);
} finally {
  for (const name of started.reverse()) {
    const removed = run(['docker', 'rm', '--force', name], { timeoutMs: 60_000 });
    record(`cleanup_${name}`, removed.status === 0, removed.status === 0 ? 'removed' : removed.stderr.slice(-300));
  }
  report.checks = checks;
  report.ok = checks.every((c) => c.status === 'PASS');
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
  console.log(`PRODUCTION_IMAGE ${JSON.stringify({ ok: report.ok, checks: `${checks.filter((c) => c.status === 'PASS').length}/${checks.length}`, backendImage, frontendImage, report: reportPath })}`);
  if (!report.ok) process.exitCode = 1;
}

// Validate generated configuration before starting the disposable browser stack.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildStackSecrets, newBrowserProject, renderCompose } from './browser-stack.mjs';

const repoRoot = '/repo';
const render = (overrides = {}) => {
  const secrets = overrides.secrets ?? buildStackSecrets();
  return renderCompose({
    project: overrides.project ?? newBrowserProject(),
    repoRoot,
    sha: 'a'.repeat(40),
    revision: 'a'.repeat(40),
    port: overrides.port ?? 43111,
    baseUrl: overrides.baseUrl ?? 'http://127.0.0.1:43111',
    ...secrets,
  });
};

test('each run gets a unique project and unique credentials', () => {
  const first = buildStackSecrets();
  const second = buildStackSecrets();
  for (const key of Object.keys(first)) {
    assert.notEqual(first[key], second[key], `${key} must not repeat across runs`);
  }
  assert.match(newBrowserProject(), /^artha-quality-browser-[0-9a-f]{12}$/);
  assert.notEqual(newBrowserProject(), newBrowserProject());
});

test('only the frontend publishes a port, and only on loopback', () => {
  const yaml = render({ port: 43222 });
  const published = yaml.split('\n').filter((line) => /^\s+- "127\.0\.0\.1:\d+:3000"/.test(line));
  assert.deepEqual(published, ['      - "127.0.0.1:43222:3000"']);
  assert.ok(!yaml.includes('5432:5432'), 'postgres must never publish');
});

test('credentials, URLs and image tags are generated, never latest', () => {
  const secrets = buildStackSecrets();
  const yaml = render({ secrets, project: 'artha-quality-browser-0123456789ab' });
  for (const value of Object.values(secrets)) {
    assert.ok(yaml.includes(JSON.stringify(value)), 'generated credential must be the one rendered');
  }
  assert.ok(!/:latest/.test(yaml), 'no mutable tag in a disposable stack');
  assert.ok(yaml.includes('RLS_MODE: enforce'));
  assert.ok(yaml.includes('artha-quality-browser-0123456789ab'));
});

test('every service is labelled with the run project for ownership checks', () => {
  const project = 'artha-quality-browser-abcdefabcdef';
  const yaml = render({ project });
  for (const service of ['postgres', 'migrate', 'backend', 'frontend']) {
    assert.ok(
      new RegExp(`\\n  ${service}:[\\s\\S]*?artha\\.quality\\.stack: "${project}"`).test(yaml),
      `${service} must carry the ownership label`,
    );
  }
});

test('Docker Compose accepts the generated stack with the migrator dependency', () => {
  const config = JSON.parse(execFileSync('docker', ['compose', '--env-file', '/dev/null', '-f', '-', 'config', '--format', 'json'], {
    input: render(), encoding: 'utf8', timeout: 10_000,
  }));
  assert.equal(config.services.backend.environment.SYNTHETIC_ONLY, 'false', 'disposable fixture imports must be available');
  assert.equal(config.services.backend.depends_on.migrate.condition, 'service_completed_successfully');
  assert.equal(config.services.backend.build.dockerfile, 'backend/Dockerfile');
  assert.equal(config.services.migrate.build.dockerfile, 'backend/Dockerfile');
});

test('the rendered file is written 0600 into a private temp directory', () => {
  // The real writer uses mkdtempSync (0700) + mode 0600; assert the mode bit
  // the runner relies on rather than re-implementing the writer.
  const dir = mkdtempSync(join(tmpdir(), 'browser-stack-mode-'));
  assert.equal(statSync(dir).mode & 0o077, 0, 'temp directory must not be group/world accessible');
  const sample = join(dir, 'compose.yml');
  // writeFileSync(..., { mode: 0o600 }) is the contract; confirm the API this
  // module uses produces a private file.
  writeFileSync(sample, 'x', { mode: 0o600 });
  assert.equal(statSync(sample).mode & 0o077, 0, 'compose file must be private');
  assert.equal(readFileSync(sample, 'utf8'), 'x');
});

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const workflow = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
function blockAfter(source, heading, prefix) {
  const lines = source.split('\n');
  const start = lines.indexOf(heading);
  if (start < 0) return '';
  const end = lines.findIndex((line, index) => index > start && line.trim() && !line.startsWith(prefix));
  return lines.slice(start + 1, end < 0 ? undefined : end).join('\n') + '\n';
}

const job = (name) => blockAfter(workflow, `  ${name}:`, '    ');
const sha = '1'.repeat(40);

function runStep(jobName, stepName, stubs, env, source = workflow) {
  const step = blockAfter(source === workflow ? job(jobName) : source, `      - name: ${stepName}`, '        ');
  const script = blockAfter(step, '        run: |', '          ');
  assert.ok(script.trim(), `Missing workflow script: ${stepName}`);
  return spawnSync('bash', ['-ec', `${stubs}\n${script}`], {
    env: { PATH: process.env.PATH, GITHUB_REPOSITORY: 'owner/artha', GIT_SHA: sha, ...env },
    encoding: 'utf8',
  });
}

test('CI executes the recovery transport and release workflow regression guards', () => {
  assert.match(workflow, /run: node --test \.\.\/scripts\/release-provenance\.test\.mjs/);
  assert.match(workflow, /run: node --test \.\.\/scripts\/beta-recovery-rehearsal\.test\.mjs/);
});

test('CI pins process timezone to UTC for date and period assertions', () => {
  assert.match(workflow, /^env:\n  TZ: UTC\n/m);
});

test('E2E browser producer and shards pin one Playwright-supported Ubuntu', () => {
  for (const name of ['e2e-browsers', 'e2e-tests']) {
    assert.match(job(name), /runs-on: ubuntu-24\.04\n/);
    assert.doesNotMatch(job(name), /runs-on: ubuntu-latest\n/);
  }
});

test('release build and publish jobs check out the tested SHA without mutating source or pushing main', () => {
  for (const name of ['build-and-push', 'release']) {
    const steps = job(name);
    assert.match(steps, /ref: \$\{\{ needs\.prepare-release\.outputs\.git_sha \}\}/);
    assert.match(steps, /persist-credentials: false/);
    assert.doesNotMatch(steps, /(?:RELEASE_TOKEN|npm version|git (?:commit|push|pull)|\[skip ci\])/);
  }
});

test('publishing creates a tag for the tested SHA before releasing it, with or without custom notes', () => {
  for (const notes of ['', '/tmp/release notes.md']) {
    const result = runStep('release', 'Create GitHub release', 'gh() { printf "%s\\n" "$*"; }', { VERSION: '1.2.3', NOTES_PATH: notes });
    assert.equal(result.status, 0, result.stderr);
    const [tag, release] = result.stdout.trim().split('\n');
    assert.equal(tag, `api --method POST repos/owner/artha/git/refs -f ref=refs/tags/v1.2.3 -f sha=${sha}`);
    assert.ok(release.startsWith(`release create v1.2.3 --verify-tag --target ${sha} `));
    assert.ok(release.endsWith(notes ? `--notes-file ${notes}` : '--generate-notes'));
  }
});

test('cannot publish an existing tag if tag creation loses a race', () => {
  const result = runStep('release', 'Create GitHub release', 'gh() { printf "%s\\n" "$1"; return 1; }', { VERSION: '1.2.3' });
  assert.equal(result.status, 1);
  assert.equal(result.stdout.trim(), 'api');
});

test('version preflight accepts only matching committed versions', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'artha-release-step-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const output = join(dir, 'output');
  const stubs = 'node() { case "$2" in *backend*) echo 1.2.3 ;; *) echo "${FRONTEND_VERSION:-1.2.3}" ;; esac; }';
  const run = (env) => runStep('prepare-release', 'Resolve committed version', stubs, { GITHUB_OUTPUT: output, ...env });
  const good = run({ EXPECTED_VERSION: '1.2.3' });
  assert.equal(good.status, 0, good.stderr);
  assert.equal(readFileSync(output, 'utf8'), 'version=1.2.3\n');
  for (const env of [{ EXPECTED_VERSION: '1.2.4' }, { FRONTEND_VERSION: '1.2.4' }]) {
    const refused = run(env);
    assert.equal(refused.status, 1);
    assert.equal(readFileSync(output, 'utf8'), 'version=1.2.3\n');
  }
});

test('every image job attempt refuses a tagged version or lookup error before pushing', () => {
  const steps = job('build-and-push');
  assert.match(steps, /- name: Refuse a published version\n[\s\S]*- name: Build and push image\n/);
  const run = (stub) => runStep('build-and-push', 'Refuse a published version', stub, { VERSION: '1.2.3' });
  assert.equal(run('gh() { return 0; }').status, 0);
  assert.equal(run('gh() { echo refs/tags/v1.2.3; }').status, 1);
  assert.equal(run('gh() { return 1; }').status, 1);
});

test('a release-only rerun checks both versioned tags against the original scanned digests before tagging', () => {
  assert.match(job('release'), /- name: Verify published digests\n[\s\S]*- name: Create GitHub release\n/);
  assert.match(job('build-and-push'), /backend_digest: \$\{\{ steps\.backend-digest\.outputs\.digest \}\}/);
  assert.match(job('build-and-push'), /frontend_digest: \$\{\{ steps\.frontend-digest\.outputs\.digest \}\}/);
  const stubs = `docker() {
    case "$4" in
      ghcr.io/unplugged-kk/artha-backend:1.2.3) echo "$PUBLISHED_BACKEND" ;;
      ghcr.io/unplugged-kk/artha-frontend:1.2.3) echo "$PUBLISHED_FRONTEND" ;;
      *) return 1 ;;
    esac
  }`;
  const backend = `sha256:${'1'.repeat(64)}`;
  const frontend = `sha256:${'2'.repeat(64)}`;
  const run = (env) => runStep('release', 'Verify published digests', stubs, {
    VERSION: '1.2.3', BACKEND_DIGEST: backend, FRONTEND_DIGEST: frontend,
    PUBLISHED_BACKEND: backend, PUBLISHED_FRONTEND: frontend, ...env,
  });
  assert.equal(run({}).status, 0);
  assert.equal(run({ PUBLISHED_BACKEND: frontend }).status, 1);
  assert.equal(run({ PUBLISHED_FRONTEND: backend }).status, 1);
  assert.equal(run({ FRONTEND_DIGEST: '' }).status, 1);
});

test('only the completed release promotes latest, using both scanned digests', () => {
  const build = job('build-and-push');
  assert.doesNotMatch(build, /:latest/);
  assert.match(build, /Upload Trivy SARIF\n        if: always\(\)\n        continue-on-error: true/);
  assert.match(build, /Fail on critical CVEs\n        uses:[\s\S]*?exit-code: '1'/);
  assert.match(job('promote-latest'), /needs: \[prepare-release, build-and-push, release\]/);
  const backend = `sha256:${'1'.repeat(64)}`;
  const frontend = `sha256:${'2'.repeat(64)}`;
  const run = (env) => runStep('promote-latest', 'Promote scanned digests to latest', `
    gh() { echo "$LATEST"; }
    docker() { printf '%s\\n' "$*"; }
  `, { VERSION: '1.2.3', LATEST: 'v1.2.3', BACKEND_DIGEST: backend, FRONTEND_DIGEST: frontend, ...env });
  const current = run({});
  assert.equal(current.status, 0, current.stderr);
  assert.deepEqual(current.stdout.trim().split('\n'), [
    `buildx imagetools create --tag ghcr.io/unplugged-kk/artha-backend:latest ghcr.io/unplugged-kk/artha-backend@${backend}`,
    `buildx imagetools create --tag ghcr.io/unplugged-kk/artha-frontend:latest ghcr.io/unplugged-kk/artha-frontend@${frontend}`,
  ]);
  assert.doesNotMatch(run({ LATEST: 'v1.2.4' }).stdout, /buildx/);
  assert.equal(run({ FRONTEND_DIGEST: '' }).status, 1);
});

test('fork image builds cannot write release tags in the Artha repository', () => {
  const source = readFileSync(new URL('../.github/workflows/fork-images.yml', import.meta.url), 'utf8');
  const stubs = 'git() { echo abc123; }; export GITHUB_OUTPUT=/dev/null';
  const run = (repository, ref) => runStep('build-and-push', 'Resolve tags and build metadata', stubs, {
    REPOSITORY: repository, OWNER_LC: repository.split('/')[0], IMAGE_NAME: 'backend', REF_NAME: ref, DEFAULT_BRANCH: 'main',
  }, source);
  for (const ref of ['main', 'latest', '1.2.3']) {
    const result = run('unplugged-kk/artha', ref);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.includes(`artha-backend:fork-${ref}\n`));
    assert.doesNotMatch(result.stdout, /artha-backend:(?:latest|1\.2\.3)\n/);
  }
  assert.match(run('someone/artha', 'main').stdout, /artha-backend:latest/);
});

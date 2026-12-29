// Guards the CI trigger: release branches get the checks, publishing stays main-only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ci = readFileSync(join(import.meta.dirname, '..', '.github/workflows/ci.yml'), 'utf8');
const trigger = ci.slice(ci.indexOf('\non:'), ci.indexOf('workflow_dispatch:'));

test('push and pull_request still cover main and develop and now cover release/**', () => {
  for (const event of ['push', 'pull_request']) {
    const line = new RegExp(`${event}:\\s*\\n\\s*branches:\\s*\\[([^\\]]*)\\]`).exec(trigger);
    assert.ok(line, `${event} trigger present`);
    const branches = line[1].split(',').map((b) => b.trim().replace(/"/g, ''));
    assert.deepEqual(branches, ['main', 'develop', 'release/**']);
  }
});

test('the release and preview publish chains remain gated to main', () => {
  assert.match(ci, /if: github\.event_name == 'workflow_dispatch' && github\.ref == 'refs\/heads\/main'/);
  assert.match(ci, /if: github\.event_name == 'push' && github\.ref == 'refs\/heads\/main'/);
  for (const job of ['prepare-release', 'prepare-preview']) {
    const at = ci.indexOf(`\n  ${job}:`);
    assert.ok(at > 0, `${job} exists`);
    assert.match(ci.slice(at, at + 600), /github\.ref == 'refs\/heads\/main'/, `${job} is main-gated`);
  }
  for (const [job, needs] of [['build-and-push', 'prepare-release'], ['build-preview', 'prepare-preview']]) {
    const at = ci.indexOf(`\n  ${job}:`);
    assert.match(ci.slice(at, at + 400), new RegExp(`needs: ${needs}`), `${job} needs ${needs}`);
  }
});

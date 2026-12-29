// Tests for the static quality report viewer's classification and rendering.
//
// Two properties matter most and are asserted directly:
//  - readiness is never granted from `passing: true`, and missing or unknown
//    readiness defaults to BLOCKED;
//  - every reported string is rendered as text, never as HTML or a link.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import model from './report-model.js';

const { classifySummary, formatDuration, renderReport, renderError } = model;

function summary(overrides = {}) {
  return {
    runId: '2026-12-07T08-31-35-133Z-c5bb25',
    state: 'complete',
    currentSuite: null,
    checkout: {
      repoRoot: '/home/ubuntu/git/artha',
      commitSha: 'e5c88944c93d2fae40ba05c853dd947b1769dc66',
      dirty: false,
      dirtyFileCount: 0,
    },
    startedAt: '2026-12-07T08:31:35.135Z',
    finishedAt: '2026-12-07T08:31:35.338Z',
    isolationNote: 'Only pinned commands run.',
    suites: [
      {
        name: 'env-docs',
        status: 'VERIFIED',
        detail: 'exit 0',
        evidence: '/tmp/run/env-docs.log',
        durationMs: 201,
      },
    ],
    summary: 'verified 1',
    passing: true,
    exitCode: 0,
    ...overrides,
  };
}

function classify(raw) {
  const result = classifySummary(raw);
  assert.equal(result.ok, true, `expected a readable summary, got: ${result.error}`);
  return result.report;
}

// --- classification -------------------------------------------------------

const REQUIRED = model.REQUIRED_CHECKS;

const gate = (overrides = {}) => ({
  status: 'READY',
  scope: 'full',
  blockers: [],
  requiredChecks: [...REQUIRED],
  ...overrides,
});

test('a forged READY gate with every check and one green suite is still BLOCKED', () => {
  // The exploit this guards against: a file claims all thirteen capabilities,
  // marks the gate READY, keeps a clean checkout and attaches a single green
  // suite. Nothing in the file proves the other twelve capabilities were run.
  const report = classify(
    summary({
      releaseGate: gate(),
      scope: 'full',
      scopedPassing: true,
      suites: [
        {
          name: 'env-docs',
          status: 'VERIFIED',
          detail: 'exit 0',
          evidence: '/tmp/run/env-docs.log',
          durationMs: 3,
        },
      ],
    }),
  );
  assert.equal(report.scoped.pass, true);
  assert.equal(report.readiness.status, 'BLOCKED');
  assert.equal(report.readiness.withheld, true);
  assert.match(report.readiness.reasons[0], /withheld/);
  assert.match(report.readiness.reasons[0], /capability-to-suite evidence contract/);
});

test('release readiness is withheld until a code-defined evidence contract exists', () => {
  assert.equal(model.CAPABILITY_EVIDENCE_CONTRACT, null);
  const report = classify(summary({ releaseGate: gate(), scope: 'full', scopedPassing: true }));
  assert.equal(report.readiness.status, 'BLOCKED');
  assert.equal(report.readiness.withheld, true);
  assert.equal(report.readiness.scope, 'full');
  assert.equal(report.readiness.contract.source, 'reported');
});

test('a contract that omits a critical check can never be READY', () => {
  const report = classify(
    summary({
      releaseGate: gate({ requiredChecks: REQUIRED.filter((c) => c !== 'security-and-rls') }),
      scope: 'full',
    }),
  );
  assert.equal(report.readiness.status, 'BLOCKED');
  assert.match(report.readiness.reasons.join(' '), /omits critical checks: security-and-rls/);
  assert.deepEqual(report.readiness.missingChecks, ['security-and-rls']);
});

test('a check the gate itself reports blocker for is not READY', () => {
  const report = classify(
    summary({
      releaseGate: gate({
        blockers: [
          {
            code: 'RELEASE_GATE_NOT_IMPLEMENTED',
            check: 'imports-and-atomic-posting',
            detail: 'no implemented, verified suite covers it yet',
          },
        ],
      }),
      scope: 'full',
    }),
  );
  assert.equal(report.readiness.status, 'BLOCKED');
  assert.deepEqual(report.readiness.missingChecks, ['imports-and-atomic-posting']);
  assert.ok(
    report.blockers.some((b) =>
      b.startsWith('RELEASE_GATE_NOT_IMPLEMENTED [imports-and-atomic-posting]:'),
    ),
  );
});

test('a summary with no required-gate contract defaults to BLOCKED', () => {
  const raw = summary({ releaseGate: { status: 'READY', scope: 'full', blockers: [] } });
  const report = classify(raw);
  assert.equal(report.readiness.status, 'BLOCKED');
  assert.match(report.readiness.reasons.join(' '), /no immutable required-check contract/);
});

test('a malformed required-gate contract defaults to BLOCKED', () => {
  const report = classify(
    summary({ releaseGate: gate({ requiredChecks: 'everything' }), scope: 'full' }),
  );
  assert.equal(report.readiness.status, 'BLOCKED');
  assert.match(report.readiness.reasons.join(' '), /malformed/);
});

test('a superset contract does not lift the withheld verdict', () => {
  const report = classify(
    summary({
      releaseGate: gate({ requiredChecks: [...REQUIRED, 'extra-check'] }),
      scope: 'full',
      scopedPassing: true,
    }),
  );
  assert.equal(report.readiness.status, 'BLOCKED');
  assert.equal(report.readiness.withheld, true);
});

test('a bare readiness string without a scope is BLOCKED', () => {
  const report = classify(summary({ readiness: 'READY' }));
  assert.equal(report.readiness.status, 'BLOCKED');
  assert.match(report.readiness.reasons.join(' '), /scope/);

  // A scope alone is not a contract: without required checks it stays BLOCKED.
  const scoped = classify(summary({ readiness: 'READY', scope: 'full' }));
  assert.equal(scoped.readiness.status, 'BLOCKED');
});

test('a subset run can never be release-ready', () => {
  const report = classify(
    summary({ releaseGate: gate({ scope: 'subset' }), scope: 'subset', scopedPassing: true }),
  );
  assert.equal(report.scoped.pass, true);
  assert.equal(report.readiness.status, 'BLOCKED');
  assert.match(report.readiness.reasons.join(' '), /subset/);
});

test('unknown scope is BLOCKED', () => {
  const report = classify(summary({ releaseGate: gate({ scope: 'some' }), scope: 'some' }));
  assert.equal(report.readiness.status, 'BLOCKED');
});

test('gate blockers are shown with codes and block readiness', () => {
  const report = classify(
    summary({
      releaseGate: gate({
        blockers: [
          { code: 'SCOPE_SUBSET', detail: 'only 1 of 9 registered suites were selected' },
          { code: 'RELEASE_CHECK_NOT_IMPLEMENTED', suite: 'integration', detail: 'not wired' },
        ],
      }),
    }),
  );
  assert.equal(report.readiness.status, 'BLOCKED');
  assert.ok(report.blockers.some((b) => b.startsWith('SCOPE_SUBSET:')), report.blockers.join('\n'));
  assert.ok(
    report.blockers.some((b) => b.startsWith('RELEASE_CHECK_NOT_IMPLEMENTED [integration]:')),
  );
});

test('a reported BLOCKED gate is never ready', () => {
  assert.equal(
    classify(summary({ releaseGate: gate({ status: 'BLOCKED' }) })).readiness.status,
    'BLOCKED',
  );
});

test('reported scopedPassing:false vetoes the scoped verdict and explains why', () => {
  const report = classify(summary({ releaseGate: gate(), scopedPassing: false }));
  assert.equal(report.scoped.pass, false);
  assert.match(report.scoped.reasons.join(' '), /checkout/);
});

test('scoped suite pass does not imply readiness: missing readiness is BLOCKED', () => {
  const report = classify(summary());
  assert.equal(report.scoped.pass, true);
  assert.equal(report.readiness.status, 'BLOCKED');
  assert.match(report.readiness.reasons.join(' '), /not reported/);
});

test('unknown readiness defaults to BLOCKED', () => {
  const report = classify(summary({ readiness: 'PROBABLY' }));
  assert.equal(report.readiness.status, 'BLOCKED');
  assert.match(report.readiness.reasons.join(' '), /unrecognised|reported as/);
  const shaped = classify(summary({ readiness: { verdict: 'READY' } }));
  assert.equal(shaped.readiness.status, 'BLOCKED');
});

test('readiness is not granted when the working tree is dirty', () => {
  const report = classify(
    summary({
      releaseGate: gate(),
      scope: 'full',
      checkout: { commitSha: 'abc', dirty: true, dirtyFileCount: 3 },
    }),
  );
  assert.equal(report.readiness.status, 'BLOCKED');
  assert.match(report.readiness.reasons.join(' '), /recomputed evidence/);
});

test('passing:true alone never produces readiness', () => {
  const report = classify(
    summary({
      passing: true,
      checkout: { commitSha: 'abc', dirty: true, dirtyFileCount: 1 },
    }),
  );
  assert.equal(report.readiness.status, 'BLOCKED');
  assert.match(report.scoped.reasons.join(' '), /passing:true/);
});

test('passing:true does not override a failed suite', () => {
  const report = classify(
    summary({
      readiness: 'READY',
      passing: true,
      suites: [
        {
          name: 'docs-manifests',
          status: 'FAILED',
          detail: 'exit 1',
          evidence: '/tmp/run/docs-manifests.log',
          durationMs: 5,
        },
      ],
    }),
  );
  assert.equal(report.scoped.pass, false);
  assert.equal(report.readiness.status, 'BLOCKED');
  assert.match(report.blockers.join(' '), /docs-manifests/);
});

test('blocked and deferred suites are not a pass', () => {
  for (const status of ['BLOCKED', 'DEFERRED']) {
    const report = classify(
      summary({
        readiness: 'READY',
        suites: [
          { name: 'integration', status, detail: 'not wired', evidence: '/tmp/i.log', durationMs: 0 },
        ],
      }),
    );
    assert.equal(report.scoped.pass, false, status);
    assert.equal(report.readiness.status, 'BLOCKED', status);
  }
});

test('an interrupted run is never a pass', () => {
  const report = classify(summary({ state: 'running', exitCode: null, readiness: 'READY' }));
  assert.equal(report.scoped.pass, false);
  assert.equal(report.readiness.status, 'BLOCKED');
  assert.ok(report.blockers.some((b) => /did not finish/.test(b)));
});

test('an empty complete run is not a pass', () => {
  const report = classify(summary({ suites: [], readiness: 'READY' }));
  assert.equal(report.scoped.pass, false);
  assert.equal(report.readiness.status, 'BLOCKED');
});

test('unknown working-tree state blocks readiness', () => {
  const report = classify(
    summary({ readiness: 'READY', checkout: { commitSha: 'abc', dirty: null } }),
  );
  assert.equal(report.readiness.status, 'BLOCKED');
  assert.ok(report.blockers.some((b) => /unknown/.test(b)));
});

// --- schema rejection -----------------------------------------------------

test('an unreadable schema is rejected instead of guessed at', () => {
  const cases = [
    [null, /not a JSON object/],
    [[], /not a JSON object/],
    [summary({ runId: '' }), /runId/],
    [summary({ state: 'paused' }), /unknown run state/],
    [summary({ checkout: undefined }), /checkout/],
    [summary({ checkout: { commitSha: 42, dirty: false } }), /commitSha/],
    [summary({ checkout: { commitSha: 'abc', dirty: 'no' } }), /dirty/],
    [summary({ checkout: { commitSha: 'abc', dirty: false, dirtyFileCount: -1 } }), /dirtyFileCount/],
    [summary({ exitCode: 'zero' }), /exitCode/],
    [summary({ suites: 'one' }), /suites must be an array/],
    [summary({ suites: ['env-docs'] }), /not an object/],
    [summary({ suites: [{ name: '', status: 'VERIFIED', detail: 'x', evidence: 'e', durationMs: 1 }] }), /name/],
    [summary({ suites: [{ name: 'x', status: 'GREEN', detail: 'x', evidence: 'e', durationMs: 1 }] }), /status/],
    [summary({ suites: [{ name: 'x', status: 'VERIFIED', detail: 'x', evidence: '', durationMs: 1 }] }), /evidence/],
    [summary({ suites: [{ name: 'x', status: 'VERIFIED', detail: 'x', evidence: 'e', durationMs: -1 }] }), /durationMs/],
    [summary({ suites: [{ name: 'x', status: 'VERIFIED', detail: 'x', evidence: 'e', durationMs: NaN }] }), /durationMs/],
  ];
  for (const [raw, pattern] of cases) {
    const result = classifySummary(raw);
    assert.equal(result.ok, false, `expected rejection for ${JSON.stringify(raw)}`);
    assert.match(result.error, pattern);
  }
});

test('durations are formatted without inventing precision', () => {
  assert.equal(formatDuration(0), '0 ms');
  assert.equal(formatDuration(999), '999 ms');
  assert.equal(formatDuration(1500), '1.5 s');
});

// --- rendering ------------------------------------------------------------

class FakeElement {
  constructor(tagName) {
    this.tagName = tagName;
    this.className = '';
    this.children = [];
    this._text = null;
  }
  set textContent(value) {
    this._text = String(value);
    this.children.length = 0;
  }
  get textContent() {
    if (this._text !== null) return this._text;
    return this.children.map((child) => child.textContent).join('');
  }
  set innerHTML(value) {
    throw new Error(`innerHTML must never be used: ${value}`);
  }
  appendChild(child) {
    this._text = null;
    this.children.push(child);
    return child;
  }
}

function fakeDocument() {
  const created = [];
  return {
    created,
    createElement(tagName) {
      const node = new FakeElement(tagName);
      created.push(node);
      return node;
    },
  };
}

function walk(node, visit) {
  visit(node);
  for (const child of node.children) walk(child, visit);
}

test('rendering puts untrusted strings in text nodes and never in HTML', () => {
  const payloads = [
    '<img src=x onerror=alert(1)>',
    '"><script>alert(1)</script>',
    '../../etc/passwd',
    'javascript:alert(1)',
  ];
  const raw = summary({
    runId: payloads[1],
    readiness: 'READY',
    checkout: {
      repoRoot: payloads[0],
      commitSha: payloads[2],
      dirty: true,
      dirtyFileCount: 1,
    },
    suites: [
      {
        name: payloads[2],
        status: 'BLOCKED',
        detail: payloads[0],
        evidence: payloads[3],
        durationMs: 10,
      },
    ],
  });
  const report = classify(raw);
  const doc = fakeDocument();
  const root = doc.createElement('main');

  renderReport(doc, root, report);

  const tags = doc.created.map((node) => node.tagName);
  for (const forbidden of ['script', 'img', 'a', 'iframe', 'link']) {
    assert.ok(!tags.includes(forbidden), `rendered a <${forbidden}> element`);
  }
  const text = root.textContent;
  for (const payload of payloads) {
    assert.ok(text.includes(payload), `payload was not preserved as text: ${payload}`);
  }
  const labels = [];
  walk(root, (node) => {
    if (node.className === 'verdict-label') labels.push(node.textContent);
  });
  assert.deepEqual(labels, ['NOT A PASS', 'BLOCKED']);
  assert.ok(text.includes('BLOCKED'));
});

test('evidence paths are plain text, not links', () => {
  const report = classify(
    summary({
      suites: [
        {
          name: 'env-docs',
          status: 'VERIFIED',
          detail: 'exit 0',
          evidence: '/tmp/run/env-docs.log',
          durationMs: 1,
        },
      ],
    }),
  );
  const doc = fakeDocument();
  const root = doc.createElement('main');
  renderReport(doc, root, report);

  const paths = [];
  walk(root, (node) => {
    if (node.className === 'path') paths.push(node);
  });
  assert.equal(paths.length, 1);
  assert.equal(paths[0].textContent, '/tmp/run/env-docs.log');
  assert.ok(!doc.created.some((node) => node.tagName === 'a'));
});

test('a rejected file renders BLOCKED and shows no results', () => {
  const doc = fakeDocument();
  const root = doc.createElement('main');
  renderError(doc, root, 'the file is not valid JSON');
  const text = root.textContent;
  assert.match(text, /BLOCKED/);
  assert.match(text, /not valid JSON/);
  assert.ok(!doc.created.some((node) => node.tagName === 'table'));
});

test('renderer distinguishes scoped pass from blocked readiness', () => {
  const doc = fakeDocument();
  const root = doc.createElement('main');
  renderReport(doc, root, classify(summary()));
  const text = root.textContent;
  assert.match(text, /SCOPED PASS/);
  assert.match(text, /BLOCKED/);
  assert.match(text, /Required-check contract/);
  assert.match(text, /not reported/);
});

test('every value is labelled as untrusted file content', () => {
  const doc = fakeDocument();
  const root = doc.createElement('main');
  renderReport(doc, root, classify(summary()));
  const text = root.textContent;
  assert.match(text, /untrusted input/);
  assert.match(text, /no cryptographic or source verification/);
  assert.match(text, /Value source/);
  assert.match(text, /self-declared and unverified/);
  assert.deepEqual(
    doc.created.filter((n) => n.className === 'verdict-label').map((n) => n.textContent),
    ['SCOPED PASS', 'BLOCKED'],
  );
});

test('a rejected file is never a release verdict', () => {
  const doc = fakeDocument();
  const root = doc.createElement('main');
  renderError(doc, root, 'the file is not valid JSON');
  const text = root.textContent;
  assert.match(text, /not accepted/);
  assert.match(text, /nothing.*verified/i);
  assert.match(text, /BLOCKED/);
});

test('a shortened contract is shown as critical in the fact list', () => {
  const doc = fakeDocument();
  const root = doc.createElement('main');
  renderReport(
    doc,
    root,
    classify(
      summary({
        releaseGate: gate({ requiredChecks: REQUIRED.filter((c) => c !== 'security-and-rls') }),
        scope: 'full',
      }),
    ),
  );
  const critical = [];
  walk(root, (node) => {
    if (node.className === 'critical') critical.push(node.textContent);
  });
  assert.ok(critical.some((value) => value === 'security-and-rls'), critical.join(' | '));
});

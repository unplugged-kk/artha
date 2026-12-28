// Classification and rendering for the static quality report viewer.
//
// The summary file is untrusted input: it comes from a file the operator picks.
// Two rules follow from that.
//
//  1. Every reported string is rendered through `textContent`, never HTML, and
//     evidence paths are printed as plain text rather than links.
//  2. A summary never grants release readiness by itself. `passing: true` is
//     ignored as authority; readiness must be explicitly reported *and* agree
//     with independently recomputed evidence. Anything missing or unknown
//     defaults to BLOCKED.
//
// The runner is expected to grow a readiness field that separates "the selected
// suites passed" from "this build is ready to release". Until it does, absence
// of that field means BLOCKED, not ready.
//
// Works as a browser classic script (defines `QualityReportModel`) and as a
// CommonJS module for the node tests.

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.QualityReportModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /** Suite statuses the runner may emit. */
  const SUITE_STATUSES = ['VERIFIED', 'FAILED', 'BLOCKED', 'DEFERRED'];

  /** Run states the runner may emit. */
  const RUN_STATES = ['complete', 'running'];

  /**
   * Readiness tokens this viewer will believe, but only after it has
   * recomputed the evidence and confirmed the run covered the whole registry.
   * Anything else is BLOCKED.
   */
  const READY_TOKENS = ['READY', 'RELEASE_READY', 'PASS'];

  /** Only a full-registry run can carry a release verdict. */
  const FULL_SCOPE = 'full';

  /**
   * The checks a release verdict must cover. Pinned here, in code, and
   * deliberately not read from the summary or from the runner's registry: a
   * registry that quietly drops a suite would otherwise make a full-scope run
   * look releasable while a critical capability never ran. A summary may report
   * a superset, but it can never report a subset and still be READY.
   *
   * This mirrors the runner's `releaseGate.requiredChecks`. If the two ever
   * disagree the dashboard says BLOCKED -- it never assumes the missing side is
   * fine. Changing this list is a reviewable change to the viewer, on purpose.
   */
  const REQUIRED_CHECKS = Object.freeze([
    'authentication-and-authorization',
    'accounts-and-opening-balances',
    'transactions-and-ledger-integrity',
    'transfers-and-two-leg-integrity',
    'credit-cards-and-payments',
    'budgets-and-refund-handling',
    'investments-and-valuation',
    'reports-and-net-worth-boundaries',
    'imports-and-atomic-posting',
    'backup-and-independent-recovery',
    'security-and-rls',
    'browser-e2e-and-ui-quality',
    'production-image-verification',
  ]);

  /**
   * Code-defined capability -> independently verified suite evidence.
   *
   * Deliberately null: the platform has no such contract yet. `requiredChecks`
   * in the summary is a *claim* about what should be covered, and a summary can
   * list all thirteen names while attaching a single green suite. There is no
   * code-side mapping saying "this suite's evidence proves this capability", so
   * nothing in a file can establish that a capability is actually covered.
   *
   * While this is null, release readiness is withheld and always renders
   * BLOCKED. When a real contract exists, it belongs here as code that maps each
   * capability to the suites (and evidence shape) that establish it, and the
   * READY branch may be enabled in `classifySummary`.
   */
  const CAPABILITY_EVIDENCE_CONTRACT = null;

  const isPlainObject = (value) =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

  const invalid = (error) => ({ ok: false, error });

  function requireSuite(entry, index) {
    if (!isPlainObject(entry)) {
      return invalid(`suites[${index}] is not an object`);
    }
    const { name, status, detail, evidence, durationMs } = entry;
    if (typeof name !== 'string' || name.length === 0) {
      return invalid(`suites[${index}].name must be a non-empty string`);
    }
    if (!SUITE_STATUSES.includes(status)) {
      return invalid(`suites[${index}].status is not a known status: ${JSON.stringify(status)}`);
    }
    if (typeof detail !== 'string') {
      return invalid(`suites[${index}].detail must be a string`);
    }
    if (typeof evidence !== 'string' || evidence.length === 0) {
      return invalid(`suites[${index}].evidence must be a non-empty string`);
    }
    if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs < 0) {
      return invalid(`suites[${index}].durationMs must be a non-negative number`);
    }
    return { ok: true, value: { name, status, detail, evidence, durationMs } };
  }

  /**
   * Normalise the optional readiness field. The exact shape is being amended in
   * the runner, so accept a string, `{ status }` or `{ ready }`, and treat every
   * other shape as unknown -- which is BLOCKED.
   */
  function formatGateBlocker(blocker) {
    if (!isPlainObject(blocker)) return String(blocker);
    const code = typeof blocker.code === 'string' ? blocker.code : 'BLOCKER';
    const subject =
      typeof blocker.check === 'string'
        ? ` [${blocker.check}]`
        : typeof blocker.suite === 'string'
          ? ` [${blocker.suite}]`
          : '';
    const detail = typeof blocker.detail === 'string' ? `: ${blocker.detail}` : '';
    return `${code}${subject}${detail}`;
  }

  /**
   * Read the immutable required-check contract the summary claims to have used.
   * The dashboard does not trust that claim by itself: it compares it with
   * REQUIRED_CHECKS, and a missing or shortened contract is BLOCKED.
   */
  function readContract(candidate) {
    const source = isPlainObject(candidate) ? candidate.requiredChecks : undefined;
    if (source === undefined || source === null) return { source: 'absent' };
    if (!Array.isArray(source)) return { source: 'unknown' };
    if (!source.every((name) => typeof name === 'string' && name.length > 0)) {
      return { source: 'unknown' };
    }
    return { source: 'reported', checks: source };
  }

  /**
   * Read the optional release verdict. The runner reports it as
   * `releaseGate: { status, scope, blockers }`; older or partial summaries may
   * report nothing at all. Accepted shapes are read; everything else is
   * unknown, and unknown means BLOCKED.
   */
  function readReadiness(raw) {
    const candidate = raw.releaseGate ?? raw.readiness ?? raw.releaseReadiness;
    if (candidate === undefined || candidate === null) return { source: 'absent' };

    if (typeof candidate === 'string') {
      return {
        source: 'reported',
        token: candidate.toUpperCase(),
        scope: typeof raw.scope === 'string' ? raw.scope.toLowerCase() : null,
        gateBlockers: [],
        contract: readContract(undefined),
      };
    }
    if (!isPlainObject(candidate)) return { source: 'unknown' };

    const token =
      typeof candidate.status === 'string'
        ? candidate.status.toUpperCase()
        : typeof candidate.ready === 'boolean'
          ? candidate.ready
            ? 'READY'
            : 'BLOCKED'
          : null;
    if (!token) return { source: 'unknown' };

    const scopeSource = candidate.scope ?? raw.scope;
    const gateBlockers = Array.isArray(candidate.blockers)
      ? candidate.blockers.map(formatGateBlocker)
      : [];
    return {
      source: 'reported',
      token,
      scope: typeof scopeSource === 'string' ? scopeSource.toLowerCase() : null,
      gateBlockers,
      contract: readContract(candidate),
    };
  }

  /**
   * Classify a parsed summary.
   *
   * Returns `{ ok: false, error }` for a schema this viewer does not understand,
   * or `{ ok: true, report }` where `report.scoped` and `report.readiness` are
   * separate verdicts.
   */
  function classifySummary(raw) {
    if (!isPlainObject(raw)) return invalid('summary is not a JSON object');
    if (typeof raw.runId !== 'string' || raw.runId.length === 0) {
      return invalid('runId must be a non-empty string');
    }
    if (typeof raw.state !== 'string' || !RUN_STATES.includes(raw.state)) {
      return invalid(`unknown run state: ${JSON.stringify(raw.state)}`);
    }
    if (!isPlainObject(raw.checkout)) return invalid('checkout block is missing');

    const checkout = raw.checkout;
    if (!(typeof checkout.commitSha === 'string' || checkout.commitSha === null)) {
      return invalid('checkout.commitSha must be a string or null');
    }
    if (!(typeof checkout.dirty === 'boolean' || checkout.dirty === null)) {
      return invalid('checkout.dirty must be a boolean or null');
    }
    const { dirtyFileCount } = checkout;
    if (
      dirtyFileCount !== undefined &&
      dirtyFileCount !== null &&
      !(Number.isInteger(dirtyFileCount) && dirtyFileCount >= 0)
    ) {
      return invalid('checkout.dirtyFileCount must be a non-negative integer or null');
    }
    if (!(typeof raw.exitCode === 'number' || raw.exitCode === null)) {
      return invalid('exitCode must be a number or null');
    }
    if (!Array.isArray(raw.suites)) return invalid('suites must be an array');

    const suites = [];
    for (const [index, entry] of raw.suites.entries()) {
      const parsed = requireSuite(entry, index);
      if (!parsed.ok) return parsed;
      suites.push(parsed.value);
    }

    const complete = raw.state === 'complete';
    const allVerified =
      suites.length > 0 && suites.every((suite) => suite.status === 'VERIFIED');
    // The reported `scopedPassing` may only veto, never grant: the suites and
    // the run state are recomputed here.
    const scopedPass = complete && allVerified && raw.scopedPassing !== false;

    const blockers = [];
    if (!complete) {
      blockers.push(`run is "${raw.state}": the run did not finish, so these results are incomplete`);
    }
    if (suites.length === 0) blockers.push('no suites were selected for this run');
    for (const suite of suites) {
      if (suite.status !== 'VERIFIED') {
        blockers.push(`suite "${suite.name}" is ${suite.status}: ${suite.detail}`);
      }
    }
    if (checkout.dirty === true) {
      blockers.push(
        `working tree was dirty (${checkout.dirtyFileCount ?? 'unknown'} changed path(s)): ` +
          'results are not reproducible from the commit alone',
      );
    }
    if (checkout.dirty === null) {
      blockers.push('working tree state is unknown: reproducibility cannot be established');
    }
    if (complete && raw.exitCode !== 0) {
      blockers.push(`runner exited non-zero (${raw.exitCode ?? 'no exit code'})`);
    }

    const readinessSource = readReadiness(raw);
    let readinessStatus = 'BLOCKED';
    const readinessReasons = [];
    const gateBlockers = readinessSource.gateBlockers ?? [];
    let missingChecks = [];

    if (readinessSource.source === 'absent') {
      readinessReasons.push(
        'release readiness is not reported by this summary; missing readiness defaults to BLOCKED',
      );
    } else if (readinessSource.source === 'unknown') {
      readinessReasons.push('release readiness has an unrecognised shape; defaults to BLOCKED');
    } else if (!READY_TOKENS.includes(readinessSource.token)) {
      readinessReasons.push(
        `release readiness is reported as ${JSON.stringify(readinessSource.token)}`,
      );
    } else if (readinessSource.scope !== FULL_SCOPE) {
      readinessReasons.push(
        readinessSource.scope === null
          ? 'the run scope is not reported; unknown scope defaults to BLOCKED'
          : `the run covered scope ${JSON.stringify(readinessSource.scope)}; ` +
            'only a full-registry run can carry a release verdict',
      );
    } else if (readinessSource.contract.source !== 'reported') {
      missingChecks = [...REQUIRED_CHECKS];
      readinessReasons.push(
        readinessSource.contract.source === 'unknown'
          ? 'the reported required-check contract is malformed; defaults to BLOCKED'
          : 'the summary reports no immutable required-check contract, so this viewer cannot ' +
              'tell whether critical checks were omitted; readiness defaults to BLOCKED',
      );
    } else {
      const reported = new Set(readinessSource.contract.checks);
      const missingFromContract = REQUIRED_CHECKS.filter((check) => !reported.has(check));
      const blockedChecks = new Set(
        (Array.isArray(raw.releaseGate?.blockers) ? raw.releaseGate.blockers : [])
          .map((blocker) => (isPlainObject(blocker) ? blocker.check : undefined))
          .filter((check) => typeof check === 'string'),
      );
      const reportedButBlocked = REQUIRED_CHECKS.filter((check) => blockedChecks.has(check));
      missingChecks = [...new Set([...missingFromContract, ...reportedButBlocked])];
      if (missingFromContract.length > 0) {
        readinessReasons.push(
          `the reported required-check contract omits critical checks: ${missingFromContract.join(', ')}`,
        );
      } else if (reportedButBlocked.length > 0) {
        readinessReasons.push(
          `critical checks are not implemented or verified in this run: ${reportedButBlocked.join(', ')}`,
        );
      }
    }

    // Only a structurally valid claim is examined further. A claim that fails
    // above is already BLOCKED, and nothing below can rescue it.
    if (readinessReasons.length === 0) {
      if (gateBlockers.length > 0) {
        readinessReasons.push('release readiness claims READY but the gate reports blockers');
      } else if (!scopedPass || checkout.dirty !== false || raw.exitCode !== 0) {
        readinessReasons.push(
          'release readiness claims READY but the recomputed evidence does not support it',
        );
      }
    }

    // Release readiness is withheld while there is no code-defined mapping from
    // a capability to the suites that establish it. A file can name all thirteen
    // checks and attach one green suite; nothing here can tell whether the other
    // twelve are actually covered, so a READY verdict from the file is not
    // evidence and is never displayed.
    const readinessWithheld = CAPABILITY_EVIDENCE_CONTRACT === null;
    if (readinessWithheld) {
      readinessStatus = 'BLOCKED';
      readinessReasons.unshift(
        'release readiness is withheld: this viewer has no code-defined ' +
          'capability-to-suite evidence contract, so a verdict cannot be established ' +
          'from the summary file, however complete its claims',
      );
    } else if (readinessReasons.length === 0) {
      readinessStatus = 'READY';
    }

    blockers.push(...gateBlockers.filter((entry) => !blockers.includes(entry)));
    if (readinessStatus === 'BLOCKED' && readinessReasons.length > 0) {
      blockers.push(...readinessReasons.filter((reason) => !blockers.includes(reason)));
    }

    const scopedReasons = [];
    if (!complete) scopedReasons.push('run is incomplete');
    if (suites.length === 0) scopedReasons.push('no suites were selected');
    if (complete && suites.length > 0 && !allVerified) {
      scopedReasons.push('at least one selected suite did not verify');
    }
    if (complete && suites.length > 0 && allVerified && raw.scopedPassing === false) {
      scopedReasons.push(
        'the runner reported the selected suites as not passing; ' +
          'a dirty or unknown checkout blocks its scoped verdict even when every suite verified',
      );
    }
    if (raw.passing === true && readinessStatus !== 'READY') {
      scopedReasons.push('summary claims passing:true, which this viewer does not treat as readiness');
    }

    return {
      ok: true,
      report: {
        runId: raw.runId,
        state: raw.state,
        completed: complete,
        untrusted: true,
        scoped: { pass: scopedPass, reasons: scopedReasons },
        readiness: {
          status: readinessStatus,
          source: readinessSource.source,
          scope: readinessSource.scope ?? null,
          contract: {
            source: readinessSource.contract?.source ?? 'absent',
            checks: readinessSource.contract?.checks ?? [],
            pinned: [...REQUIRED_CHECKS],
          },
          reasons: readinessReasons,
          gateBlockers,
          missingChecks,
          withheld: readinessWithheld,
        },
        checkout: {
          commitSha: checkout.commitSha,
          dirty: checkout.dirty,
          dirtyFileCount: dirtyFileCount ?? null,
          repoRoot: typeof checkout.repoRoot === 'string' ? checkout.repoRoot : null,
        },
        timestamps: {
          startedAt: typeof raw.startedAt === 'string' ? raw.startedAt : null,
          finishedAt: typeof raw.finishedAt === 'string' ? raw.finishedAt : null,
        },
        isolationNote: typeof raw.isolationNote === 'string' ? raw.isolationNote : null,
        summaryText: typeof raw.summary === 'string' ? raw.summary : null,
        suites,
        blockers,
      },
    };
  }

  function formatDuration(ms) {
    return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
  }

  function createElementFor(doc, tag) {
    switch (tag) {
      case 'dd': return doc.createElement('dd');
      case 'div': return doc.createElement('div');
      case 'dl': return doc.createElement('dl');
      case 'dt': return doc.createElement('dt');
      case 'h1': return doc.createElement('h1');
      case 'h2': return doc.createElement('h2');
      case 'li': return doc.createElement('li');
      case 'p': return doc.createElement('p');
      case 'section': return doc.createElement('section');
      case 'table': return doc.createElement('table');
      case 'td': return doc.createElement('td');
      case 'th': return doc.createElement('th');
      case 'tr': return doc.createElement('tr');
      case 'ul': return doc.createElement('ul');
      default: throw new Error(`Unsupported report element: ${tag}`);
    }
  }

  function el(doc, tag, className, text) {
    const node = createElementFor(doc, tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = String(text);
    return node;
  }

  function field(doc, list, label, value, className) {
    list.appendChild(el(doc, 'dt', null, label));
    list.appendChild(el(doc, 'dd', className, value));
  }

  /**
   * Render a classified report into `root`, using only `createElement` and
   * `textContent`. No HTML strings, no links, no event handlers.
   */
  function renderReport(doc, root, report) {
    root.textContent = '';

    root.appendChild(el(doc, 'h1', null, 'Artha quality report'));
    root.appendChild(
      el(
        doc,
        'p',
        'subtitle',
        'Static local viewer: it reads only the file you choose. It runs no tests, ' +
          'contacts no server and writes nothing.',
      ),
    );
    root.appendChild(
      el(
        doc,
        'p',
        'untrusted',
        'Everything below is reported by the selected file. It is untrusted input: ' +
          'the commit SHA, paths, suite statuses and gate claims are self-declared. ' +
          'The viewer performs no cryptographic or source verification against a ' +
          'repository, CI system or signed artifact, and release readiness cannot be ' +
          'derived from it.',
      ),
    );

    const verdicts = el(doc, 'section', 'verdicts');
    const scopedBox = el(doc, 'div', report.scoped.pass ? 'verdict pass' : 'verdict fail');
    scopedBox.appendChild(el(doc, 'h2', null, 'Selected suite results'));
    scopedBox.appendChild(
      el(doc, 'p', 'verdict-label', report.scoped.pass ? 'SCOPED PASS' : 'NOT A PASS'),
    );
    for (const reason of report.scoped.reasons) {
      scopedBox.appendChild(el(doc, 'p', 'reason', reason));
    }
    verdicts.appendChild(scopedBox);

    const ready = report.readiness.status === 'READY';
    const readyBox = el(doc, 'div', ready ? 'verdict pass' : 'verdict fail');
    readyBox.appendChild(el(doc, 'h2', null, 'Release readiness'));
    readyBox.appendChild(el(doc, 'p', 'verdict-label', ready ? 'READY' : 'BLOCKED'));
    for (const reason of report.readiness.reasons) {
      readyBox.appendChild(el(doc, 'p', 'reason', reason));
    }
    verdicts.appendChild(readyBox);
    root.appendChild(verdicts);

    root.appendChild(el(doc, 'h2', null, 'Run and environment'));
    const facts = el(doc, 'dl', 'facts');
    field(doc, facts, 'Run', report.runId);
    field(doc, facts, 'Value source', 'selected file, self-declared and unverified', 'critical');
    field(doc, facts, 'State', report.state);
    field(
      doc,
      facts,
      'Scope',
      report.readiness.scope === null
        ? 'not reported (unknown scope is BLOCKED)'
        : report.readiness.scope,
    );
    field(doc, facts, 'Commit', report.checkout.commitSha ?? 'unknown');
    field(
      doc,
      facts,
      'Working tree',
      report.checkout.dirty === null
        ? 'unknown'
        : report.checkout.dirty
          ? `dirty (${report.checkout.dirtyFileCount ?? 'unknown'} changed paths)`
          : 'clean',
    );
    field(doc, facts, 'Repository root', report.checkout.repoRoot ?? 'not recorded');
    field(doc, facts, 'Started', report.timestamps.startedAt ?? 'not recorded');
    field(doc, facts, 'Finished', report.timestamps.finishedAt ?? 'not recorded');
    field(
      doc,
      facts,
      'Required-check contract',
      report.readiness.contract.source === 'reported'
        ? `reported (${report.readiness.contract.checks.length} checks)`
        : report.readiness.contract.source === 'unknown'
          ? 'malformed (readiness BLOCKED)'
          : 'not reported (readiness BLOCKED)',
      report.readiness.contract.source === 'reported' ? undefined : 'critical',
    );
    if (report.readiness.missingChecks.length > 0) {
      field(
        doc,
        facts,
        'Critical checks not verified',
        report.readiness.missingChecks.join(', '),
        'critical',
      );
    }
    if (report.summaryText !== null) field(doc, facts, 'Runner summary', report.summaryText);
    if (report.isolationNote !== null) field(doc, facts, 'Isolation', report.isolationNote);
    root.appendChild(facts);

    root.appendChild(el(doc, 'h2', null, 'Blockers'));
    if (report.blockers.length === 0) {
      root.appendChild(el(doc, 'p', 'reason', 'No blockers recorded in this summary.'));
    } else {
      const list = el(doc, 'ul', 'blockers');
      for (const blocker of report.blockers) {
        list.appendChild(el(doc, 'li', null, blocker));
      }
      root.appendChild(list);
    }

    root.appendChild(el(doc, 'h2', null, 'Suites'));
    if (report.suites.length === 0) {
      root.appendChild(el(doc, 'p', 'reason', 'This run contains no suite results.'));
    } else {
      const table = el(doc, 'table', 'suites');
      const head = el(doc, 'tr');
      for (const label of ['Suite', 'Status', 'Detail', 'Duration', 'Evidence (manual path)']) {
        head.appendChild(el(doc, 'th', null, label));
      }
      table.appendChild(head);
      for (const suite of report.suites) {
        const row = el(doc, 'tr');
        row.appendChild(el(doc, 'td', null, suite.name));
        row.appendChild(el(doc, 'td', `status ${suite.status.toLowerCase()}`, suite.status));
        row.appendChild(el(doc, 'td', null, suite.detail));
        row.appendChild(el(doc, 'td', null, formatDuration(suite.durationMs)));
        row.appendChild(el(doc, 'td', 'path', suite.evidence));
        table.appendChild(row);
      }
      root.appendChild(table);
    }

    root.appendChild(
      el(
        doc,
        'p',
        'note',
        'Evidence paths come from the selected file and are shown as plain text, not ' +
          'clickable links. Open them yourself from the terminal if they belong to this machine.',
      ),
    );
  }

  /** Render a rejection without interpreting any of the file's content. */
  function renderError(doc, root, message) {
    root.textContent = '';
    root.appendChild(el(doc, 'h1', null, 'Artha quality report'));
    root.appendChild(
      el(
        doc,
        'p',
        'untrusted',
        'This file was not accepted. Nothing in it was verified, and no result below ' +
          'is a release verdict.',
      ),
    );
    const box = el(doc, 'div', 'verdict fail');
    box.appendChild(el(doc, 'p', 'verdict-label', 'BLOCKED'));
    box.appendChild(el(doc, 'p', 'reason', `This file is not a summary this viewer can read: ${message}`));
    box.appendChild(el(doc, 'p', 'reason', 'No results are shown, so nothing here can read as a pass.'));
    root.appendChild(box);
  }

  return {
    SUITE_STATUSES,
    RUN_STATES,
    READY_TOKENS,
    REQUIRED_CHECKS,
    CAPABILITY_EVIDENCE_CONTRACT,
    classifySummary,
    formatDuration,
    renderReport,
    renderError,
  };
});

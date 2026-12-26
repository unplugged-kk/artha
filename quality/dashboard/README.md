# Quality report viewer

A single static page for reading a `quality-results/<run-id>/summary.json` that
you already have. It has no backend, no dependencies, no network requests and no
way to start a test.

Open `index.html` in a browser (opening the file directly is fine), choose a
summary with the file picker, and read the result.

## What it shows

- **Selected suite results** — whether every suite in *this* run verified.
- **Release readiness** — always shown, always separate. It is **withheld**: no
  summary can make it READY (see below).
- Commit SHA, whether the worktree was dirty, and how many paths changed — as
  reported, not verified.
- A banner and a fact row stating that every value is untrusted, self-declared
  file content with no cryptographic or source verification.
- The reported required-check contract, or that it is absent.
- Any pinned critical check that is missing from the contract or that the gate
  itself reports as not implemented or not verified.
- Repository root, run times and the runner's isolation note.
- Every blocker, including failed, blocked and deferred suites.
- Each suite's status, detail, duration and evidence path.

## Rules the viewer enforces

These are deliberate and tested in `report-model.test.mjs`:

- **`passing: true` is never sufficient.** Readiness is recomputed from the run
  state, the suite statuses, the checkout and the exit code.
- **Release readiness is withheld, always, until a code-defined evidence
  contract exists.** `CAPABILITY_EVIDENCE_CONTRACT` in `report-model.js` is
  deliberately `null`: nothing maps a capability ("security-and-rls") to the
  suites whose evidence would establish it. A summary can name all thirteen
  checks and attach one green suite, or none, and the file cannot be
  distinguished from a forgery. So the viewer never displays READY from file
  contents -- a complete-looking contract with one green suite is still BLOCKED.
- **The pinned check list still guards the display.** `REQUIRED_CHECKS` is
  pinned in code, not taken from the summary or the runner registry, so a
  shortened contract or a gate blocker naming a pinned check is called out
  explicitly even though the verdict is withheld anyway.
- **Every reported value is labelled untrusted.** Commit SHA, paths, statuses
  and gate claims are self-declared; the viewer performs no cryptographic or
  source verification against a repository, CI system or signed artifact.
- **Missing or unrecognised readiness is BLOCKED**, and a malformed or absent
  contract is BLOCKED. Today's runner reports a contract, but the withheld
  verdict applies regardless.
- **Dirty or unknown worktree blocks readiness**, even when all suites verified.
- **Incomplete runs (`state: "running"`) are never a pass.**
- **Unknown or malformed schemas are refused** with a BLOCKED panel; no partial
  interpretation is shown.
- **All file content is rendered as text.** No HTML strings are built, and
  evidence paths are printed as plain text instead of clickable links, because
  the summary is untrusted input.

## Tests

```bash
node --test quality/dashboard/report-model.test.mjs
```

They cover scoped-vs-release classification, missing/unknown readiness,
dirty and interrupted runs, schema rejection, duration formatting, and rendering
of hostile strings (script/img payloads, traversal paths) into text nodes only.

## Limits

- File input only: there is no auto-discovery of the newest run.
- No test triggers, no history, no comparison between runs.
- The summary is taken at face value for what it reports; the viewer checks
  internal consistency, not whether the suites themselves were honest.
- Evidence paths are shown, not verified to exist or to belong to this machine.

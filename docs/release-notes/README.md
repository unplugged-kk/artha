# Releases and release notes

Releases are cut by manually running the **CI Pipeline** workflow
(`.github/workflows/ci.yml`) against `main`. The `build-and-push` job only runs
on `workflow_dispatch` and only after the full CI suite (lint, unit,
integration, e2e, audits, scans) passes. When it runs it:

1. Checks that the committed backend/frontend versions match and are untagged.
2. Builds, signs, and pushes the multi-arch backend/frontend images from the
   tested commit, with SBOM and provenance attestations, and Trivy-scans them.
3. Creates the `v<version>` tag at that exact commit and publishes the GitHub
   Release using the notes resolution below. It neither writes to `main` nor
   needs a branch-protection bypass token.
4. Promotes the two scanned digests to `:latest` only after release publication.
   In `unplugged-kk/artha`, the separate fork workflow publishes `:fork-main`
   and other `fork-` prefixed tags, not release tags. Deployment should still
   pin both images by digest: OCI registries update one tag at a time.

## Cutting a release

First merge a reviewed PR that sets the same version in both packages and their
lockfiles. To prepare that PR, run `npm --prefix backend version <version>
--no-git-tag-version` and the matching frontend command. Then use **Actions ->
CI Pipeline -> Run workflow**, select `main`, or run:

```sh
gh workflow run "CI Pipeline" --ref main -f version=1.16.0
```

The optional `version` input asserts the committed version; it does not bump
it. If the tag is created but the GitHub Release fails, neither a fresh run
nor a failed-job rerun will complete publication: the tag already exists.
Verify the tag's SHA and both scanned image digests from the failed run, then
create just the GitHub Release against the existing tag using `gh release
create <tag> --verify-tag --target <verified-sha>` with reviewed notes. Do not
move the tag or republish mismatched images. If only the `:latest` promotion
fails, retry the failed promotion job; it skips a release that GitHub no longer
reports as latest.

## Release notes

The notes are authored by hand (for example, drafted in Claude Desktop) and
fed into the release. The workflow resolves the release body in this order:

1. **`release_notes` input** - Markdown passed when you trigger the run. Best
   when triggering from the CLI so multi-line Markdown is preserved:

   ```sh
   gh workflow run "CI Pipeline" --ref main -f version=1.16.0 \
     -f release_notes="$(cat my-notes.md)"
   ```

2. **`docs/release-notes/<version>.md`** - a committed file named for the exact
   version being released (for example, `docs/release-notes/1.11.0.md`). Commit
   it to `main` before triggering the run. Use this when you prefer the notes to
   live in the repo and go through review.

3. **GitHub auto-generated notes** - used only when neither of the above is
   provided, so a release never fails for lack of notes.

Whichever source wins becomes the full body of the GitHub Release.

### Suggested authoring flow

1. Draft user-friendly notes in Claude Desktop from the commits/PRs since the
   last release. Group them into something readable, for example
   **New features**, **Improvements**, and **Bug fixes**, in plain language.
2. Either pass them via `-f release_notes=...` at trigger time, or commit them
   to `docs/release-notes/<version>.md`.
3. Run the workflow with the matching committed `version`.

## Archived release notes

Notes for past releases live alongside this file, one Markdown file per version
(`docs/release-notes/<version>.md`). These mirror the notes published on the
matching [GitHub Release](https://github.com/kenlasko/monize/releases), newest
first:

- [v1.16.0](1.16.0.md)
- [v1.15.1](1.15.1.md)
- [v1.15.0](1.15.0.md)
- [v1.14.0](1.14.0.md)
- [v1.13.0](1.13.0.md)
- [v1.12.1](1.12.1.md)
- [v1.12.0](1.12.0.md)
- [v1.11.3](1.11.3.md)
- [v1.11.2](1.11.2.md)
- [v1.11.1](1.11.1.md)
- [v1.11.0](1.11.0.md)
- [v1.10.5](1.10.5.md)
- [v1.10.4](1.10.4.md)
- [v1.10.3](1.10.3.md)
- [v1.10.2](1.10.2.md)
- [v1.10.1](1.10.1.md)
- [v1.9.18](1.9.18.md)
- [v1.9.17](1.9.17.md)
- [v1.9.16](1.9.16.md)
- [v1.9.15](1.9.15.md)
- [v1.9.14](1.9.14.md)
- [v1.9.13](1.9.13.md)
- [v1.9.12](1.9.12.md)
- [v1.9.11](1.9.11.md)
- [v1.9.10](1.9.10.md)
- [v1.9.9](1.9.9.md)
- [v1.9.8](1.9.8.md)
- [v1.9.7](1.9.7.md)
- [v1.9.6](1.9.6.md)
- [v1.9.5](1.9.5.md)
- [v1.9.4](1.9.4.md)

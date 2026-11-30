# Changelog

## 0.1.6

### Patch Changes

- 02fb226: The package's `package.json` now declares `"engines": { "node": ">=22.14" }`, the Node floor its README already stated, where it declared none.

## 0.1.5

### Patch Changes

- 1858905: The package is now published with npm provenance: its `publishConfig` sets `"provenance": true`, so npm shows a provenance statement that ties each release's tarball to the source commit and the workflow run that built it.

## 0.1.4

### Patch Changes

- ed451d3: A new `plainCjsExports` option keeps each CommonJS entry point's exports as writable data properties when `splitting` is on, as a one-file build has them, so `jest.spyOn` and `vi.spyOn` can stub them. With `splitting` on, rollup re-exports what the shared chunk holds as getters that cannot be redefined; the option rewrites them once tsup has written the files. It fails the build on any getter it cannot rewrite safely, a star re-export of an external module included, and on a re-exported binding the chunk reassigns. It defines an export named `__proto__` as an own property, so no export name can set the module's prototype. The option is off by default and the baseline is unchanged; a package that already rewrites its exports in its own `onSuccess` step can turn the option on and drop that step.

## 0.1.3

### Patch Changes

- a46871d: The `tsup` peer range is now `^8.0.0 || ^9.0.0`, so a package on tsup 9 installs this config without a peer warning; tsup 8 still satisfies it. The baseline options are unchanged and build the same dual ESM and CJS output with declarations under tsup 9.0.0. tsup 9 itself needs Node 22.18 or later.

## 0.1.2

### Patch Changes

- bcdb7ea: The README's license line names the legal owner: "MIT, copyright Cosyte LLC." The READMEs of `@cosyte/eslint-config`, `@cosyte/process` and `@cosyte/script-utils` also use US spelling where they did not (license, behavior, generalize, recognized, honored). No code, configuration or type changes.

## Released before this file was generated

Every release section above this heading is written by
[Changesets](https://github.com/changesets/changesets) from the changesets in `.changeset/`, newest
release first. A release writes its own version heading, so nothing above this line is maintained by
hand: a change is recorded by adding a changeset rather than by editing this file.

The sections below were kept by hand, in the
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) format, until 2026-11-07. A version heading
that still read "Unreleased" after its version reached npm now carries that date; no entry was
reworded.

## [0.1.1] - 2026-11-07

### Changed

- **Published through npm trusted publishing, with provenance.** The code and configuration are
  unchanged from 0.1.0. Only the README differs: it writes Cosyte with a capital C.

## [0.1.0] - 2026-09-21

### Changed

- **The package leaves the pre-alpha version ladder for the `0.1.x` line.** No build-option change:
  `cosyteTsup(overrides)` produces exactly the dual ESM and CJS build `0.0.3` produced. What moves is
  the version policy this package states about itself, and the reasoning is in
  [ADR 0002](../../documentation/decisions/0002-the-0-1-0-version-line.md). A consumer pinned at
  `^0.0.3` does not resolve this release and has to widen its range once.
- The `README.md` in the tarball now opens its `## Status` section on the settled-line sentence
  instead of the pre-alpha ladder one, so the policy text a consumer reads agrees with the version
  printed beside it. `scripts/readme-check.mjs` grades that sentence against the release line the
  pending changesets resolve to.
- The `0.0.3` section below was relabelled: its content had shipped and was still sitting under
  `[Unreleased]`, which is the same defect the note above describes, recurring one release after it
  was written down. That relabelling changes only the `CHANGELOG.md` inside the published tarball.

## [0.0.3] - 2026-08-04

### Changed

- The sections below were relabelled: content that had already shipped was still sitting under
  `[Unreleased]`, so each release republished it. Every section now carries the version it shipped
  in. No build-option change; the `CHANGELOG.md` inside the published tarball is the only thing that
  differs.

## [0.0.2] - 2026-07-31

### Changed

- Documentation no longer uses em dashes, in line with the Cosyte brand voice. No build-option
  change.

## [0.0.1] - 2026-06-25

### Added

- Initial release of `cosyteTsup(overrides)`: the standard dual ESM + CJS, ES2023, Node-platform tsup
  build config for `@cosyte/*` libraries.

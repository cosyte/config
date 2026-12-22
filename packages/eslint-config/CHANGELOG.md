# Changelog

## 0.1.7

### Patch Changes

- 99e57b7: The config now needs `eslint-plugin-jsdoc` 65.6.3 or later (from 65.4.5) and `typescript-eslint` 8.74.0 or later (from 8.72.1). The rules it sets do not change.
- 02e667f: The lint message for an export with no `@example` now also says that an `@internal` tag exempts an export only when the tag starts its own line in the doc comment. Written after other text on a line, the tag is part of that text, and the message did not say so.

  The new sentence follows the old one, `Missing JSDoc @example declaration.`, which is unchanged. What `jsdoc/require-example` reports, where, and its fix do not change.

## 0.1.6

### Patch Changes

- 02fb226: In the library rules, `jsdoc/require-example` now also reports an exported constant that holds an arrow function or a function expression with no `@example`, as it already did for an exported function or class.

  Before, `export const twice = (n: number) => n * 2;` passed with a doc comment and no `@example`, because no context the rule listed could find that comment. A constant that holds a value still owes no `@example`.

  What a caller must change: give each exported constant that holds a function an `@example`, or `@internal` when it is not public API; `pnpm lint` names each one.

## 0.1.5

### Patch Changes

- 84a1924: `jsdoc/require-example` no longer lists the `ExportNamedDeclaration > VariableDeclaration` context, which never reported: an exported constant, arrow function or function expression with a doc comment already passed without an `@example`, so lint results do not change.

  The config's own doc comment no longer says the Pathways engine opts out of the library rules with `{ library: false }`: Pathways runs the library defaults, and the option stays for an application with no published API.

- 1858905: The package is now published with npm provenance: its `publishConfig` sets `"provenance": true`, so npm shows a provenance statement that ties each release's tarball to the source commit and the workflow run that built it.

## 0.1.4

### Patch Changes

- a46871d: eslint-plugin-jsdoc moves from ^63 to ^65.4.5, and `engines.node` is now declared as `>=22.22.2`, which eslint-plugin-jsdoc 64 and later require (it is ESM only from 64). The rule set does not change. 65 makes `jsdoc/check-indentation` refuse a missing space after the asterisk, but this config does not turn that rule on, so a consumer sees no new finding from it; run over the source of all sixteen repositories that use this config, 65 reports nothing that 63 did not.

## 0.1.3

### Patch Changes

- 958b55b: The `typescript-eslint` range now starts at 8.72.1 (was 8.62.0), the version this package is linted
  and tested with. Same major, so the peer ranges are unchanged.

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

- **The package leaves the pre-alpha version ladder for the `0.1.x` line.** No rule, option, peer
  range, or behaviour change: the flat config and its guardrails are byte-identical to `0.0.6`. What
  moves is the version policy this package states about itself, and the reasoning is in
  [ADR 0002](../../documentation/decisions/0002-the-0-1-0-version-line.md). A consumer pinned at
  `^0.0.6` does not resolve this release and has to widen its range once.
- The `README.md` in the tarball now opens its `## Status` section on the settled-line sentence
  instead of the pre-alpha ladder one, so the policy text a consumer reads agrees with the version
  printed beside it. `scripts/readme-check.mjs` grades that sentence against the release line the
  pending changesets resolve to.
- The `0.0.6` section below was relabelled: its content had shipped and was still sitting under
  `[Unreleased]`, which is the same defect the note above describes, recurring one release after it
  was written down. That relabelling changes only the `CHANGELOG.md` inside the published tarball.

## [0.0.6] - 2026-08-04

### Changed

- The sections below were relabelled: content that had already shipped was still sitting under
  `[Unreleased]`, so each release republished it. Every section now carries the version it shipped
  in. No rule, option, or behaviour change; the `CHANGELOG.md` inside the published tarball is the
  only thing that differs.

## [0.0.5] - 2026-07-31

### Changed

- Documentation and source comments no longer use em dashes, in line with the Cosyte brand
  voice. No rule, option, or behaviour change.

## [0.0.4] - 2026-06-26

### Added

- **Application mode:** `cosyte(rootDir, { library: false })` drops the JSDoc + `@example` gate and
  `no-console` while keeping every type-safety rule (no `any`, no unjustified casts, exhaustiveness,
  strict imports). Libraries (the default, `library: true`) are unchanged. This makes applications,
  like the `pathways` engine, first-class consumers of the one shared config instead of forking it:
  an app has no published API surface to document and legitimately logs.

## [0.0.3] - 2026-06-25

### Changed

- ESLint 10 baseline: `@eslint/js` `^10`, `eslint-plugin-jsdoc` `^63`, `typescript-eslint` `^8.62`,
  `eslint-config-prettier` `^10.1`. The `eslint` peer accepts `^9 || ^10` during the suite's migration
  window; it will tighten to `^10` once every repo is on ESLint 10.

### Added

- `typescript` is now a declared peer dependency (the type-checked rules require it).

## [0.0.2] - 2026-06-24

### Added

- Initial release of the ESLint 9 flat config: `recommendedTypeChecked` + the Cosyte guardrails (no `any`,
  no unjustified casts, JSDoc + `@example` gate on public exports, `no-console` in library code).

  (`0.0.1` was never published.)

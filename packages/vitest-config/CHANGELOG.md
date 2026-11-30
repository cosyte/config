# Changelog

## 0.1.9

### Patch Changes

- 02fb226: The package's `package.json` now declares `"engines": { "node": ">=22.14" }`, the Node floor its README already stated, where it declared none.
- 02fb226: `cosyteVitest()` is now declared to return `ViteUserConfig` from `vitest/config`, where it named `UserConfig`, which Vitest 4.1 and 5 no longer export from that entry point.

  With `skipLibCheck`, the missing name made the return type an error type that behaves as `any`, so a misspelled key in a config built from it passed the type check. It now type-checks as Vitest's config.

- Updated dependencies [e8a0df9]
- Updated dependencies [e8a0df9]
- Updated dependencies [e8a0df9]
- Updated dependencies [e8a0df9]
- Updated dependencies [e8a0df9]
- Updated dependencies [b841ca4]
- Updated dependencies [b841ca4]
- Updated dependencies [b841ca4]
- Updated dependencies [b841ca4]
- Updated dependencies [b841ca4]
- Updated dependencies [b841ca4]
- Updated dependencies [e8a0df9]
  - @cosyte/script-utils@0.1.19

## 0.1.8

### Patch Changes

- 7bfe66e: `cosyte-mutate changed` mutates only the changed lines of each changed file, not the whole file. It
  hands Stryker one mutation range per run of lines the change added or edited (`src/a.ts:3-5`), read
  from the same zero-context diff `cosyte-ratchet` reads, so Stryker mutates only what lies wholly on
  those lines. A mutant that reaches past them, such as the body of a function around an edited
  statement, is not mutated, and the run counts those for each file. Lines only deleted add no
  mutant. On a wide change to a large library, a run over whole files tested thousands of mutants on
  lines the change never touched.
- 7bfe66e: `cosyte-mutate changed` exits 0 when the changed source files hold no mutant, for example a change to
  types or comments only. It finds the files' mutants with Stryker's own instrumenter before Stryker
  starts, and with none it says so, names the files, and writes the empty `changed.json` the ratchet
  reads. It used to start Stryker, which refused the run because no test was related to the files,
  and exited 2 as though its input could not be read. A changed file it cannot read or parse still
  exits 2.
- Updated dependencies [7bfe66e]
- Updated dependencies [7bfe66e]
- Updated dependencies [2c29a9e]
- Updated dependencies [7bfe66e]
  - @cosyte/script-utils@0.1.16

## 0.1.7

### Patch Changes

- 1858905: The package is now published with npm provenance: its `publishConfig` sets `"provenance": true`, so npm shows a provenance statement that ties each release's tarball to the source commit and the workflow run that built it.
- Updated dependencies [dbc3106]
- Updated dependencies [c8c11db]
- Updated dependencies [593195a]
- Updated dependencies [0c54a26]
- Updated dependencies [1858905]
- Updated dependencies [1ba9fe6]
- Updated dependencies [e447209]
  - @cosyte/script-utils@0.1.15

## 0.1.6

### Patch Changes

- ecb933d: Barrels are read, not named. `cosyteVitest` and `cosyteStryker` used to leave every `index.ts` out
  of coverage and mutation testing. They now read each `.ts` file under `src/` (declaration files
  aside) and leave out only a barrel: a file whose every statement is an import that binds names or
  an export of names, with at least one export. So a library's coverage and its default mutate list
  now include:

  - every `index.ts` that holds any other statement: a function, a class, a constant, a call, a type
    alias, an interface, a side-effect import;
  - every file the reading does not understand, whatever its name.

  They now leave out a file of nothing but re-exports under any name, not only `index.ts`.
  `DEFAULT_MUTATE` no longer names `index.ts`; `cosyteStryker()` adds a `!` entry for each barrel it
  found. Both take a new `root` option, the directory whose `src/` is read, the working directory by
  default. Tests, declarations, `__fixtures__` and `generated` stay out by name, as before.

  A library whose `index.ts` holds code measures it for the first time when it adopts this version,
  so its coverage and mutation scores can fall below its floor.

  `cosyteStryker` now sets `ignoreStatic: true`. A static mutant, in code that runs once when a
  module loads, can be tested only by running every test again; on our HL7 library they were 43% of
  the mutants and about 94% of a full run's time. Ignored mutants are not in the score, so a full
  run's score can move either way, and the ratchet lists an ignored mutant in a pull request's
  changed lines with Stryker's reason. A package whose module-level tables are what it checks passes
  `stryker: { ignoreStatic: false }`.

- Updated dependencies [a926e03]
  - @cosyte/script-utils@0.1.10

## 0.1.5

### Patch Changes

- 0f9bc66: `cosyte-mutate full` can run in shards. With `COSYTE_MUTATE_SHARD=<k>/<n>` set, it mutates only the files of the config whose 32-bit FNV-1a hash of the path is `k - 1` mod `n`, so every file is in exactly one of the `n` shards, and writes `reports/mutation/shard-<k>-of-<n>.json` and its HTML beside the full report, never `mutation.json`; a shard with no file writes an empty report and exits 0 without starting Stryker, and a malformed value exits 2. With `COSYTE_MUTATE_INCREMENTAL_FILE` set, Stryker keeps its incremental results in that file (`incremental: true`). With neither variable set, a full run is unchanged, and a changed run reads neither. `parseShard`, `fnv1a32`, `filesInShard`, `expandMutate` and `shardReportPath` are exported from `@cosyte/vitest-config/mutate`.

## 0.1.4

### Patch Changes

- 57847cb: The snippet harness can run every code sample, not only the ones tagged `runnable`: `docSnippetSuite({ every: true })` runs each `ts`, `typescript`, `tsx`, `js`, `javascript` and `mjs` block, and a block that cannot run says why in its fence (`ts no-run <reason>`), which the test report lists as skipped with that reason; a `no-run` with no reason fails. In that mode a JavaScript sample runs as a `.mjs` module, so TypeScript syntax in it fails, and a `tsx` sample as a `.tsx` module; each sample `extractSamples` returns names its module in a new `extension` field, which `runSnippet` reads. New exports: `extractSamples`, `planSamples` and `SAMPLE_LANGS`. Without `every`, nothing changes: every `runnable` block, `tsx` included, still runs as a `.ts` module.
- 65208bf: In every-sample mode, `docSnippetSuite({ every: true })` now type-checks each TypeScript sample (`ts`, `typescript`, `tsx`) against the package's types before it runs it, so a sample with a type error fails even though it would run. The samples compile as a reader's project would compile them: each its own module, importing the package by its published name, under the project's `tsconfig.json` (the new `tsconfig` option, or the one in the working directory) with emit, its folders and the unused-name checks off. A sample whose types cannot be checked says why in its fence, `ts no-typecheck <reason>`; it still runs, its test name carries the reason, and a `no-typecheck` with no reason fails. This needs `typescript`, now an optional peer dependency. Walking `docsDir`, every-sample mode also leaves out the generated reference under `api/`, whose examples are parts of a signature's documentation; `includeGenerated: true` walks it too. New export: `typecheckSamples`. Without `every`, nothing changes.
- 5a0470a: Adds mutation testing beside the Vitest config. `@cosyte/vitest-config/stryker` exports `cosyteStryker(options?)`, a StrykerJS config for the Vitest runner (resolved from this package, so it works under pnpm), with per-test coverage in Vitest's forks pool, every mutant kept (static ones too), no score threshold of its own, and the JSON report at `reports/mutation/mutation.json`. The new bin, `cosyte-mutate`, runs `full` over everything the config names, or `changed --base <ref>` over only the source files changed against the merge base of that ref and HEAD, writing `reports/mutation/changed.json`; a change with no changed source file starts no run, writes an empty report and exits 0, and a run that cannot start exits 2. `@cosyte/vitest-config/mutate` is the bin's body. `@stryker-mutator/core` and `@stryker-mutator/vitest-runner` 10 are optional peer dependencies, and so is `@cosyte/script-utils`, which a changed run imports when it starts to read what a change touched, so a package that does not mutate installs nothing new; a changed run without it exits 2 and names it. `cosyteVitest` also adds the `json-summary` coverage reporter, so a coverage run writes `coverage/coverage-summary.json`, the totals `cosyte-ratchet` compares with a floor file; the `text`, `html` and `lcov` reporters, the thresholds and the excludes are unchanged.
- Updated dependencies [65208bf]
- Updated dependencies [57847cb]
- Updated dependencies [cc43161]
- Updated dependencies [5a0470a]
  - @cosyte/script-utils@0.1.9

## 0.1.3

### Patch Changes

- 095c103: `@cosyte/vitest-config/snippets` reads a markdown fence opener and a `// =>` doctest line in time linear in the line's length. Two regular expressions there let several quantifiers take the same spaces, so a long line that failed to match took time quadratic in its length: 100,000 spaces took 8 to 32 seconds on Node 26 (CodeQL js/polynomial-redos). Every snippet with an expression and a value is read as before. A doctest line with no expression, `; // => 1`, now becomes `expect()`, which fails the snippet, where an unindented one used to pass as a line that asserted nothing.

## 0.1.2

### Patch Changes

- bcdb7ea: The README's license line names the legal owner: "MIT, copyright Cosyte LLC." The READMEs of `@cosyte/eslint-config`, `@cosyte/process` and `@cosyte/script-utils` also use US spelling where they did not (license, behavior, generalize, recognized, honored). No code, configuration or type changes.
- 75c1056: `@cosyte/vitest-config` accepts Vitest 5 as well as Vitest 4: the `vitest` and `@vitest/coverage-v8` peer ranges are now `^4.0.0 || ^5.0.0`, so a package on Vitest 5 installs it without a peer warning. The configuration it returns is unchanged; Vitest 5 reads the same `coverage` options, and its own `vite` range (6.4 or later, 7 or 8) sits inside this package's.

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

- **The package leaves the pre-alpha version ladder for the `0.1.x` line.** No config or behaviour
  change: `cosyteVitest(opts)`, its coverage thresholds, its peer ranges and the `./snippets`
  doc-agreement harness are byte-identical to `0.0.4`. What moves is the version policy this package
  states about itself, and the reasoning is in
  [ADR 0002](../../documentation/decisions/0002-the-0-1-0-version-line.md). A consumer pinned at
  `^0.0.4` does not resolve this release and has to widen its range once.
- The `README.md` in the tarball now opens its `## Status` section on the settled-line sentence
  instead of the pre-alpha ladder one, so the policy text a consumer reads agrees with the version
  printed beside it. `scripts/readme-check.mjs` grades that sentence against the release line the
  pending changesets resolve to. Its "still moving" note is rewritten to match: the parts that are
  settled are now described as settled, and a change to one is recorded with the bump type it
  deserves.
- The `0.0.4` section below was relabelled: its content had shipped and was still sitting under
  `[Unreleased]`, which is the same defect the note above describes, recurring one release after it
  was written down. That relabelling changes only the `CHANGELOG.md` inside the published tarball.

## [0.0.4] - 2026-08-04

### Changed

- The sections below were relabelled: content that had already shipped was still sitting under
  `[Unreleased]`, so each release republished it. Every section now carries the version it shipped
  in. No config or behaviour change; the `CHANGELOG.md` inside the published tarball is the only
  thing that differs.

## [0.0.3] - 2026-07-31

### Changed

- Documentation and source comments no longer use em dashes, in line with the Cosyte brand
  voice. No config or behaviour change.

## [0.0.2] - 2026-07-15

### Added

- Declared `vite` (`^6 || ^7 || ^8`) as a peer dependency. Vitest 4 requires vite >= 6, and the
  resolver otherwise keeps an incompatible vite 5 (missing the `./module-runner` export).
- **Doc/code-agreement harness** on a new `@cosyte/vitest-config/snippets` subpath: `docSnippetSuite()`
  plus the factored primitives (`extractRunnableSnippets`, `rewriteAssertions`, `remapImports`,
  `runSnippet`). It extracts every fenced ` ```ts runnable ` block from a package's `docs-content/`,
  compiles it, executes it against the package, and asserts its inline `// => value` results: the
  documentation analog of the conformance runners, so a green docs build can never carry a snippet
  that silently disagrees with the code. devDep-only; Vitest is already a peer, so no new dependency.

## [0.0.1] - 2026-06-25

### Added

- Initial release of `cosyteVitest(opts)`: v8 coverage, standard excludes, and enabled, gating
  per-directory thresholds at >= 90.

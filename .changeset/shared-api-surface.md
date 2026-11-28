---
"@cosyte/script-utils": patch
---

Add `cosyte-api-surface`, a bin that records a package's public export surface from its built declarations under `release/` and fails a build that no longer matches it, for every entry point its `exports` name (`--entry <name>`, or `--all`), with exit 0 for a match, 1 for drift, and 2 when it could not read its input.

The record layout is the same byte for byte as the one a per-library `scripts/api-surface.ts` wrote, and the check does not compare `$comment`, so an existing record checks clean as it stands. The bin loads the `typescript` the package installs, and the `@cosyte/script-utils/api-surface` subpath exports `runApiSurface(options)` and `entryPoints(manifest)`.

What a caller must change: to switch from a local `scripts/api-surface.ts`, set the `api-surface` script in `package.json` to `cosyte-api-surface`, keep `typescript` in `devDependencies`, and delete the script. A test that ran the script runs the bin instead (`bin/cosyte-api-surface.js` in this package, with the same `--entry`, `--declarations`, `--inventory`, and `--write` flags), and a test or document that names the old command (`tsx scripts/api-surface.ts`) names `cosyte-api-surface`. A refusal now reads `REFUSED: api-surface: ...`. The records need no regeneration; the next `--write` changes only their `$comment`.

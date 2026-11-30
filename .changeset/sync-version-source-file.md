---
"@cosyte/process": patch
---

`cosyte-process sync-version` now takes the file that declares `VERSION` as an optional argument, relative to the package root (`cosyte-process sync-version src/core/version.ts`), and `syncVersion(cwd, sourceFile)` takes it as a second parameter; both default to `src/index.ts` as before.

A package whose constant lives outside `src/index.ts` had to keep its own version script. A file named absolute, or reaching outside the package through `..`, is refused before anything is read, and an option is still refused.

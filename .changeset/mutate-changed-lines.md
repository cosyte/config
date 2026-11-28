---
"@cosyte/vitest-config": patch
---

`cosyte-mutate changed` mutates only the changed lines of each changed file, not the whole file. It
hands Stryker one mutation range per run of lines the change added or edited (`src/a.ts:3-5`), read
from the same zero-context diff `cosyte-ratchet` reads, so Stryker mutates only what lies wholly on
those lines. A mutant that reaches past them, such as the body of a function around an edited
statement, is not mutated, and the run counts those for each file. Lines only deleted add no
mutant. On a wide change to a large library, a run over whole files tested thousands of mutants on
lines the change never touched.

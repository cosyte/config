---
"@cosyte/vitest-config": patch
---

`cosyte-mutate changed` exits 0 when the changed source files hold no mutant, for example a change to
types or comments only. It finds the files' mutants with Stryker's own instrumenter before Stryker
starts, and with none it says so, names the files, and writes the empty `changed.json` the ratchet
reads. It used to start Stryker, which refused the run because no test was related to the files,
and exited 2 as though its input could not be read. A changed file it cannot read or parse still
exits 2.

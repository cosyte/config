---
"@cosyte/vitest-config": patch
---

`cosyte-mutate changed` mutates only the changed lines of each changed file, not the whole file. It
finds each file's mutants with Stryker's own instrumenter, keeps those whose span holds a line the
change added or edited (the mutants `cosyte-ratchet` judges a change by), and hands Stryker their
spans as mutation ranges, so the run tests those mutants and any nested inside them. Lines only
deleted add no mutant. On a wide change to a large library, a run over whole files tested thousands
of mutants the ratchet never reads.

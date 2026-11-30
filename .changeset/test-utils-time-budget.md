---
"@cosyte/test-utils": patch
---

Every property runner now takes a time budget, `seconds` in its options or `COSYTE_PROPERTY_SECONDS` in the environment (which wins), and runs cases until the budget is spent instead of stopping at `numRuns`.

A fuzz target that should explore for a set time at night had to call `fc.assert` with its own parameters and lost the shared seed, path and replay line. A failure under a budget still ends the run at the first counterexample with its replay line, and a malformed budget (a variable that is not a whole number of seconds over 0, or an option that is not a number over 0) is refused rather than ignored.

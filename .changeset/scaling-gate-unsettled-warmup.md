---
"@cosyte/test-utils": patch
---

`@cosyte/test-utils/perf`: the scaling gate no longer skips on two shapes of unchanged code.

A warmup that has not settled by `WARMUP_MAX_MS` is no longer a skip by itself. A pass longer than a third of the 5 s cap can never give the three batches the stability rule needs, and a runner whose passes stall now and then can give batches that never agree three in a row while the fastest of five reps does not move. The gate now times both phases, then times the base phase again after the scaled phase, and answers only when the two base minimums agree within `WARMUP_STABLE_TOL` (5%). It skips `warmup-unstable` when they do not. A measurement taken this way is reported as a note on the report channel, and each axis report carries the repeat as `confirmation` (`null` after a warmup that settled). The self-check applies the same rule to the clean and the regressed parse.

A gate that does not set `selfSize` and whose base phase is under `MIN_PHASE_MS` at one pass now sizes itself to the default 20 ms target, both phases at the same count, instead of skipping `phase-too-short`. A base phase that clears the floor at one pass is measured exactly as before. The self-check sizes its clean and regressed phases the same way.

No threshold moved: the ceiling, the floor, `MIN_PHASE_MS` and every warmup constant are unchanged, and a warmup that settles is followed by the same measurement as before. A planted quadratic still fails the ceiling through both shapes.

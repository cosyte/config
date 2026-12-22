---
"@cosyte/test-utils": patch
---

`@cosyte/test-utils/perf`: `assertScalingGateFires` is faster on a size axis with many inputs. It timed the regressed parse over every input of the gate's size axis; it now times it over the first inputs that together take 100 ms once warm, chosen by measuring them, and the scaled phase runs the same number of inputs.

The signal depends on the length of each input, not on how many there are, so the reading is the same and the guarantee is unchanged: the sizes, the five repetitions, the warmup rule, the floor of 4 ms and the ceiling of 8 are the gate's own, and the clean parse is still checked over every input on both axes. A corpus that takes less than 100 ms is used whole, and a self-check pointed at the count axis runs as before, because there the number of inputs is what the axis scales. `scalingGate` does not change.

Callers change nothing. The report's `inputs` and `samples` describe the slice, and the diagnostic says how many inputs were timed. The inputs of a size axis should be alike apart from their index, as the ratio already assumes. Where a regressed parse is slow, a test timeout raised for the self-check may no longer be needed.

/**
 * The self-check's decision logic, on an injected clock.
 *
 * `assertScalingGateFires` is the mechanism that turns `RATIO_CEILING` from a global constant into a
 * per-package guarantee, so *every* way it can refuse matters as much as the way it passes. Those
 * are decisions about arithmetic and ordering, not about a workload, so they are driven here with
 * exact fake-millisecond costs: see `_clock.ts`.
 *
 * The one thing that cannot be faked is whether a *real* O(n²) parser at a *real* fixture size
 * clears the ceiling on a real clock. That is the roadmap's load-bearing acceptance clause for
 * PERF-P2 and it lives in `timed/self-check.test.ts`.
 */

import { describe, expect, it } from "vitest";

import {
  PERF_CONTRACT,
  assertScalingGateFires,
  type ScalingGateOptions,
} from "../../src/perf/index.js";
import { SLICE_TARGET_MS, warmSlice } from "../../src/perf/self-check.js";
import { costingParse, installFakeClock, type FakeClock } from "./_clock.js";

interface Costed {
  readonly i: number;
  readonly size: number;
}

/**
 * A gate fixture on the size axis. The clean parse costs `cleanPerUnit` per size unit; the injected
 * regression costs `regressedPerUnit` per size unit **squared over the base**, which is what makes
 * its ratio differ from the clean 4.
 */
function fixture(
  clock: FakeClock,
  opts: { inputs: number; size: number; cleanPerUnit: number },
  lines: string[],
): ScalingGateOptions<Costed, number> {
  return {
    name: "self-check subject",
    parse: costingParse(clock, (input: Costed) => input.size * opts.cleanPerUnit),
    weigh: (v) => v,
    count: { n: opts.inputs, generate: (i) => ({ i, size: opts.size }) },
    size: { inputs: opts.inputs, size: opts.size, generate: (i, size) => ({ i, size }) },
    report: (line) => lines.push(line),
  };
}

/** A regression costing `k * size^exponentish`: pick the per-unit cost to hit an exact ratio. */
function regressionWithRatio(clock: FakeClock, base: number, ratio: number) {
  // base phase: size S costs `c`; scaled phase: size 4S costs `c * ratio`. Charged per input, so the
  // phase ratio is exactly `ratio` regardless of how many inputs there are.
  return costingParse(clock, (input: Costed) => (input.size === base ? 20 : 20 * ratio));
}

describe("assertScalingGateFires: the signal side", () => {
  it("passes and reports the margin when the injected regression clears the ceiling", () => {
    const clock = installFakeClock();
    const lines: string[] = [];
    const opts = fixture(clock, { inputs: 4, size: 10, cleanPerUnit: 0.2 }, lines);

    const report = assertScalingGateFires(opts, {
      regressedParse: regressionWithRatio(clock, 10, 12),
      equals: () => true,
    });

    expect(report.signal).toBe(12);
    expect(report.margin).toBe(1.5);
    expect(report.axis).toBe("size");
    expect(report.baseSize).toBe(10);
    expect(report.inputs).toEqual([4, 4]);
    expect(report.samples.base).toHaveLength(PERF_CONTRACT.REPS);
    // The clean precondition was measured and recorded on BOTH axes: 4 inputs x 10 units x 0.2 = 8 ms
    // on each (the count axis's inputs are generated at the same size knob).
    expect(report.cleanBaseMinMs).toEqual({ count: 8, size: 8 });
    expect(lines.join("\n")).toContain("signal 12");
  });

  it("FAILS the build when the signal does not clear the ceiling", () => {
    // ADR 0001 §5's whole point: the signal a real quadratic produces is not a constant, it climbs
    // with fixture size. Below the ceiling the gate cannot fail, so it would read green while
    // broken, and the self-check is what converts that into a build failure at adoption.
    const clock = installFakeClock();
    const lines: string[] = [];
    const opts = fixture(clock, { inputs: 4, size: 10, cleanPerUnit: 0.2 }, lines);

    let thrown: (Error & { operator?: string; actual?: number }) | undefined;
    try {
      assertScalingGateFires(opts, {
        regressedParse: regressionWithRatio(clock, 10, 6),
        equals: () => true,
      });
    } catch (error) {
      thrown = error as Error & { operator?: string; actual?: number };
    }

    expect(thrown?.operator).toBe("perf-self-check");
    expect(thrown?.actual).toBe(6);
    expect(thrown?.message).toContain("does not clear");
    expect(thrown?.message).toContain("read green while blind");
    // The remedy it names is the correct one. Raising the ceiling would "fix" the failure by
    // deleting the guarantee.
    expect(thrown?.message).toContain("GROW the fixture, never to raise the ceiling");
  });

  it("requires the signal to clear the ceiling strictly, not merely reach it", () => {
    const clock = installFakeClock();
    const lines: string[] = [];
    const opts = fixture(clock, { inputs: 4, size: 10, cleanPerUnit: 0.2 }, lines);
    expect(() =>
      assertScalingGateFires(opts, {
        regressedParse: regressionWithRatio(clock, 10, PERF_CONTRACT.RATIO_CEILING),
        equals: () => true,
      }),
    ).toThrow(/does not clear/);
  });
});

describe("assertScalingGateFires: the precondition side", () => {
  it("FAILS when the CLEAN parse cannot reach the floor, even though the regressed one does", () => {
    // The asymmetry that makes this check necessary, and the defect it closes. The regressed parse
    // is several times SLOWER than the real one, so a fixture on which the real gate would skip
    // `phase-too-short` on every single run can still give the self-check's own phases a comfortable
    // multi-millisecond base. Without checking the clean side, a package could pass here and ship a
    // permanently-skipping gate: green while blind, the exact outcome ADR 0001 §2 claims this makes
    // structurally impossible. It only is if the clean side is checked too.
    const clock = installFakeClock();
    const lines: string[] = [];
    // Clean: 1 ms a call while the count axis warms (two calls for the equality check, then 50-pass
    // batches, stable after ten), then nothing, so no count of passes lifts it over MIN_PHASE_MS.
    // Regressed: 20 ms an input, well over it, so the signal side alone would have been happy.
    let calls = 0;
    const opts: ScalingGateOptions<Costed, number> = {
      ...fixture(clock, { inputs: 1, size: 10, cleanPerUnit: 0.1 }, lines),
      parse: costingParse(clock, () => (calls++ < 502 ? 1 : 0)),
    };

    let thrown: (Error & { operator?: string; actual?: number }) | undefined;
    try {
      assertScalingGateFires(opts, {
        regressedParse: regressionWithRatio(clock, 10, 12),
        equals: () => true,
      });
    } catch (error) {
      thrown = error as Error & { operator?: string; actual?: number };
    }

    expect(thrown?.operator).toBe("perf-self-check");
    expect(thrown?.actual).toBe(0);
    expect(thrown?.message).toContain("CLEAN base phase");
    expect(thrown?.message).toMatch(/MIN_PHASE_MS 4 ms/);
    expect(thrown?.message).toContain("Grow this axis's fixture");
    // It names WHICH axis, and it caught the count axis: the one the size-axis injection never
    // touches. That is the second half of the guarantee: the gate asserts both axes, so a
    // precondition that only covered the injection's axis would let a package ship an axis that
    // skips on every run.
    expect(thrown?.message).toContain("precondition on the count axis");
    expect(thrown?.message).toContain("The real gate asserts BOTH axes");
  });

  it("checks the precondition on the size axis too, not only the count axis", () => {
    // Count axis healthy (8 inputs x 10 units x 0.2 = 16 ms), size axis starved: its inputs (size
    // 11, so the parse can tell them apart) cost 1 ms for the two equality calls and the warmup,
    // then nothing, so the failure must come from the size axis specifically.
    const clock = installFakeClock();
    const lines: string[] = [];
    let sizeCalls = 0;
    const opts: ScalingGateOptions<Costed, number> = {
      ...fixture(clock, { inputs: 8, size: 10, cleanPerUnit: 0.2 }, lines),
      parse: costingParse(clock, (input: Costed) =>
        input.size === 10 ? 2 : sizeCalls++ < 502 ? 1 : 0,
      ),
      size: { inputs: 1, size: 11, generate: (i, size) => ({ i, size }) },
    };

    let thrown: (Error & { actual?: number }) | undefined;
    try {
      assertScalingGateFires(opts, {
        regressedParse: regressionWithRatio(clock, 10, 12),
        equals: () => true,
      });
    } catch (error) {
      thrown = error as Error & { actual?: number };
    }
    expect(thrown?.message).toContain("precondition on the size axis");
    expect(thrown?.actual).toBe(0);
  });

  it("FAILS when the CLEAN parse's warmup never settles", () => {
    const clock = installFakeClock();
    const lines: string[] = [];
    let cost = 8;
    const opts: ScalingGateOptions<Costed, number> = {
      ...fixture(clock, { inputs: 4, size: 10, cleanPerUnit: 0.2 }, lines),
      parse: costingParse(clock, () => {
        cost *= 1.1;
        return cost;
      }),
    };

    expect(() =>
      assertScalingGateFires(opts, {
        regressedParse: regressionWithRatio(clock, 10, 12),
        equals: () => true,
      }),
    ).toThrow(/CLEAN parse's warmup never settled/);
  });

  it("FAILS when the REGRESSED parse's warmup never settles", () => {
    const clock = installFakeClock();
    const lines: string[] = [];
    const opts = fixture(clock, { inputs: 4, size: 10, cleanPerUnit: 0.2 }, lines);
    let cost = 40;

    expect(() =>
      assertScalingGateFires(opts, {
        regressedParse: costingParse(clock, () => {
          cost *= 1.1;
          return cost;
        }),
        equals: () => true,
      }),
    ).toThrow(/warmup never settled/);
  });

  it("FAILS when the regressed loop never reached the sink", () => {
    const clock = installFakeClock();
    const lines: string[] = [];
    const opts: ScalingGateOptions<Costed, number> = {
      ...fixture(clock, { inputs: 4, size: 10, cleanPerUnit: 0.2 }, lines),
      weigh: () => 0,
    };
    expect(() =>
      assertScalingGateFires(opts, {
        regressedParse: regressionWithRatio(clock, 10, 12),
        equals: () => true,
      }),
    ).toThrow(/sink never moved/);
  });
});

describe("assertScalingGateFires: the count axis", () => {
  it("can be pointed at a regression super-linear in the number of inputs", () => {
    // The default axis is `size`, because that is the one an O(n²)-in-length tokenizer blows up and
    // the one count-scaling structurally cannot see. A regression super-linear in the NUMBER of
    // inputs is the other case, and the axis is selectable for it.
    const clock = installFakeClock();
    const lines: string[] = [];
    const opts = fixture(clock, { inputs: 8, size: 10, cleanPerUnit: 0.2 }, lines);

    // An accumulating rescan: input `i` costs `1 + i`. Sum(1..8) = 36 vs Sum(1..32) = 528 = 14.667.
    const report = assertScalingGateFires(opts, {
      regressedParse: costingParse(clock, (input: Costed) => 1 + input.i),
      equals: () => true,
      axis: "count",
    });

    expect(report.axis).toBe("count");
    expect(report.baseSize).toBeNull();
    expect(report.inputs).toEqual([8, 8 * PERF_CONTRACT.SCALE_STEP]);
    expect(report.signal).toBe(14.6667);
    expect(report.cleanBaseMinMs.count).toBeGreaterThanOrEqual(PERF_CONTRACT.MIN_PHASE_MS);
    expect(report.cleanBaseMinMs.size).toBeGreaterThanOrEqual(PERF_CONTRACT.MIN_PHASE_MS);
  });
});

describe("assertScalingGateFires: the slice the regressed parse is timed on", () => {
  /** `inputs` inputs at size 10 or 40, the regressed parse costing `baseMs` and `baseMs * ratio`. */
  function sliced(
    clock: FakeClock,
    inputs: number,
    baseMs: number,
    ratio: number,
    selfSize?: { readonly targetMs: number },
  ) {
    const seen = { base: new Set<number>(), scaled: new Set<number>() };
    const lines: string[] = [];
    const opts: ScalingGateOptions<Costed, number> = {
      ...fixture(clock, { inputs, size: 10, cleanPerUnit: 0.5 }, lines),
      ...(selfSize === undefined ? {} : { selfSize }),
    };
    const regressedParse = costingParse(clock, (input: Costed) => {
      (input.size === 10 ? seen.base : seen.scaled).add(input.i);
      return input.size === 10 ? baseMs : baseMs * ratio;
    });
    return { opts, seen, injection: { regressedParse, equals: () => true } };
  }

  it("times the first inputs that reach the target, the same ones on both phases", () => {
    const clock = installFakeClock();
    // 8 ms an input: 13 of the 72 are the fewest that take 100 ms.
    const { opts, seen, injection } = sliced(clock, 72, 8, 12);
    const report = assertScalingGateFires(opts, injection);

    expect(SLICE_TARGET_MS).toBe(100);
    expect(report.inputs).toEqual([13, 13]);
    expect(report.samples.base).toEqual(Array.from({ length: PERF_CONTRACT.REPS }, () => 104));
    expect(report.samples.scaled).toEqual(Array.from({ length: PERF_CONTRACT.REPS }, () => 1248));
    const first = Array.from({ length: 13 }, (_v, i) => i);
    expect([...seen.base]).toEqual(first);
    expect([...seen.scaled]).toEqual(first);
    // The size is the gate's own, and the diagnostic says what was left out.
    expect(report.baseSize).toBe(10);
    expect(report.diagnostic).toContain(
      "fixture: 72 input(s) @ size 10 vs 40, the sizes this package's real gate uses; " +
        "the regressed parse timed on the first 13\n",
    );
  });

  it("chooses by measured work: a slower parse needs fewer inputs", () => {
    const clock = installFakeClock();
    const slow = sliced(clock, 72, 120, 12);
    expect(assertScalingGateFires(slow.opts, slow.injection).inputs).toEqual([1, 1]);
    const fast = sliced(clock, 72, 2, 12);
    expect(assertScalingGateFires(fast.opts, fast.injection).inputs).toEqual([50, 50]);
  });

  it("times every input when they do not reach the target together", () => {
    const clock = installFakeClock();
    const { opts, injection } = sliced(clock, 4, 8, 12);
    const report = assertScalingGateFires(opts, injection);
    expect(report.inputs).toEqual([4, 4]);
    expect(report.diagnostic).toContain("the sizes this package's real gate uses\n");
  });

  it("reaches the caller's own target when that is the higher one", () => {
    const clock = installFakeClock();
    const { opts, injection } = sliced(clock, 72, 8, 12, { targetMs: 200 });
    const report = assertScalingGateFires(opts, injection);
    expect(report.inputs).toEqual([25, 25]);
    expect(report.passes).toBe(1);
  });

  it("still times the clean precondition over every input", () => {
    const clock = installFakeClock();
    const { opts, injection } = sliced(clock, 72, 8, 12);
    // 72 inputs at 5 ms each, on both axes.
    expect(assertScalingGateFires(opts, injection).cleanBaseMinMs).toEqual({
      count: 360,
      size: 360,
    });
  });

  it.each([4, 6.649, PERF_CONTRACT.RATIO_CEILING])(
    "still FAILS on a slice when the regression reads %d",
    (ratio) => {
      const clock = installFakeClock();
      const { opts, injection } = sliced(clock, 72, 8, ratio);
      expect(() => assertScalingGateFires(opts, injection)).toThrow(/does not clear/);
    },
  );

  it("FAILS when both phases receive the same workload", () => {
    // A generator that ignores its size, or a scaled phase built from the base corpus.
    const clock = installFakeClock();
    const { opts, injection } = sliced(clock, 72, 8, 12);
    const flat = { ...opts, size: { ...opts.size, generate: (i: number) => ({ i, size: 10 }) } };
    expect(() => assertScalingGateFires(flat, injection)).toThrow(/does not clear/);
  });

  it("never slices the count axis, where the number of inputs is the size under test", () => {
    const clock = installFakeClock();
    const opts = fixture(clock, { inputs: 72, size: 10, cleanPerUnit: 0.2 }, []);
    const report = assertScalingGateFires(opts, {
      regressedParse: costingParse(clock, (input: Costed) => 10 + input.i),
      equals: () => true,
      axis: "count",
    });
    expect(report.inputs).toEqual([72, 72 * PERF_CONTRACT.SCALE_STEP]);
    expect(report.diagnostic).toContain(
      "fixture: 72 input(s) vs 288, the sizes this package's real gate uses\n",
    );
  });
});

describe("warmSlice", () => {
  const corpus = Array.from({ length: 40 }, (_v, i) => i);
  const weigh = (v: number): number => v;

  /** `parse`, and the length of each slice it was run over, in order, repeats left out. */
  function recordingSlices(parse: (i: number) => number) {
    const passes: number[] = [];
    const recorded = (i: number): number => {
      if (i === 0) passes.push(0);
      passes[passes.length - 1] = i + 1;
      return parse(i);
    };
    return { recorded, slices: () => passes.filter((n, k) => n !== passes[k - 1]) };
  }

  it("goes from one input straight to the count its time estimates", () => {
    const clock = installFakeClock();
    const { recorded, slices } = recordingSlices(costingParse(clock, () => 5));
    expect(warmSlice(corpus, recorded, weigh, 50).inputs).toBe(10);
    expect(slices()).toEqual([1, 10]);
  });

  it("is not cut short by a parse that is slow until it warms", () => {
    // From 100 ms, twice the target on its own, down to 5 as it warms.
    const clock = installFakeClock();
    let calls = 0;
    const parse = costingParse(clock, () => Math.max(5, 100 * 0.9 ** calls++));
    expect(warmSlice(corpus, parse, weigh, 50).inputs).toBe(10);
  });

  it("is not cut short by a stall in one rep", () => {
    const clock = installFakeClock();
    // Warm at 5 ms in 100 calls, then one stalled rep of the five.
    let calls = 0;
    const parse = costingParse(clock, () => (calls++ === 101 ? 500 : 5));
    expect(warmSlice(corpus, parse, weigh, 50).inputs).toBe(10);
  });

  it("grows until a rep reaches the target when later inputs are cheaper", () => {
    const clock = installFakeClock();
    const parse = costingParse(clock, (i: number) => (i === 0 ? 40 : 1));
    // The first input alone estimates 2; 2 take 41 ms, and the estimate moves by one or more a round.
    expect(warmSlice(corpus, parse, weigh, 50).inputs).toBe(11);
  });

  it("doubles while a slice reads as no time", () => {
    const clock = installFakeClock();
    // 10 ms an input. One input warms in 50 calls and its five reps read zero; two warm in 54, and
    // their five reps read zero too. Four then take 40 ms, which estimates five.
    let calls = 0;
    const zero = (call: number): boolean =>
      (call >= 50 && call < 55) || (call >= 109 && call < 119);
    const { recorded, slices } = recordingSlices(
      costingParse(clock, () => (zero(calls++) ? 0 : 10)),
    );
    expect(warmSlice(corpus, recorded, weigh, 50).inputs).toBe(5);
    expect(slices()).toEqual([1, 2, 4, 5]);
  });

  it("grows past an estimate that floating point rounds down to the current count", () => {
    // Target 7.3 ms. One input reads 0.171875 ms, which estimates 43. The fastest rep over 43 reads
    // 7.299999999999999 ms, and ceil(43 * 7.3 / 7.299999999999999) is 43 itself: without the floor
    // of one more input the slice would not grow and the loop need never end.
    expect(Math.ceil((43 * 7.3) / 7.299999999999999)).toBe(43);
    const clock = installFakeClock(-1_000_000);
    // Input 42 ends a pass over 43. At 10 ms a pass those warm in 50; then come the five reps. The
    // first ends with the clock at exactly 0, so the second is read without rounding.
    let passes = 0;
    const parse = costingParse(clock, (i: number) => {
      if (i === 0 && passes === 0) return 0.171875;
      if (i !== 42) return 0;
      passes++;
      if (passes <= 50) return 10;
      if (passes === 51) return -clock.now();
      return passes === 52 ? 7.299999999999999 : 8;
    });
    const many = Array.from({ length: 60 }, (_v, i) => i);
    expect(warmSlice(many, parse, weigh, 7.3).inputs).toBe(44);
  });

  it("returns a corpus of one input after its warmup, timing nothing more", () => {
    const clock = installFakeClock();
    let calls = 0;
    const parse = costingParse(clock, () => {
      calls++;
      return 10;
    });
    const { inputs, warmup } = warmSlice([7], parse, weigh, 50);
    expect(inputs).toBe(1);
    expect(calls).toBe(warmup.passes);
  });
});

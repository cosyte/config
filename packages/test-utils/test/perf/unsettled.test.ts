/**
 * Two shapes that skipped on unchanged code, on an injected clock, and the regressions the gate must
 * still fail through them.
 *
 * 1. **A warmup that runs out of time on a steady runtime.** The stability rule needs three batches
 *    inside the tolerance before `WARMUP_MAX_MS`. A pass slower than a third of that cap can never
 *    give three batches, however steady it is, and a runner whose passes stall now and then (a
 *    collection every few passes) can give batches that never agree three in a row, while the
 *    fastest of five reps is the same every time. When the warmup ends unsettled, the gate times its
 *    phases anyway, then times the base phase again after the scaled phase. It answers only when the
 *    two base minimums agree within `WARMUP_STABLE_TOL`: the runtime did not move while it measured.
 *    When they do not agree it skips `warmup-unstable`, as before.
 * 2. **A base phase just under `MIN_PHASE_MS`.** A gate that did not ask to size itself now does so
 *    when one pass is under the floor, instead of skipping `phase-too-short`. Both phases run the
 *    same count of passes, so the ratio is the one a single pass would give.
 *
 * Neither moves a threshold: the ceiling, the floor, `MIN_PHASE_MS` and the warmup rule's
 * constants are the ones in `PERF_CONTRACT`, and a planted quadratic fails through both shapes.
 *
 * Every duration is arithmetic: see `_clock.ts`.
 */

import { describe, expect, it } from "vitest";

import {
  PERF_CONTRACT,
  SELF_SIZE_TARGET_MS,
  assertScalingGateFires,
  scalingGate,
  type ScalingGateOptions,
} from "../../src/perf/index.js";
import { confirmsSteady } from "../../src/perf/measure.js";
import { costingParse, installFakeClock, type FakeClock } from "./_clock.js";

/** An input whose cost is `units` times the parse's cost per unit. */
interface Units {
  readonly i: number;
  readonly units: number;
}

/**
 * One input per phase on the size axis, and one against four on the count axis, each of one unit,
 * with the size axis's scaled input `scaledUnits` units. The parse charges `costOf(units)`.
 */
function single(
  parse: (input: Units) => number,
  scaledUnits: number,
  lines: string[],
): ScalingGateOptions<Units, number> {
  return {
    name: "unsettled fixture",
    parse,
    weigh: (v) => v,
    count: { n: 1, generate: (i) => ({ i, units: 1 }) },
    size: { inputs: 1, size: 1, generate: (i, s) => ({ i, units: s === 1 ? 1 : scaledUnits }) },
    report: (line) => lines.push(line),
  };
}

/** A parse that costs `perUnit` a unit, and adds `stallMs` to every `every`-th call. */
function stalling(
  clock: FakeClock,
  perUnit: number,
  every: number,
  stallMs: number,
): (input: Units) => number {
  let calls = 0;
  return costingParse(clock, (input: Units) => {
    calls++;
    return input.units * perUnit + (calls % every === 0 ? stallMs : 0);
  });
}

/** A pass of 3,000 ms a unit: the cap holds two warmup batches, never the three the rule needs. */
const SLOW_PASS_MS = 3_000;

describe("an unsettled warmup on a steady runtime is measured", () => {
  it("measures a pass too slow for three batches inside WARMUP_MAX_MS", () => {
    const clock = installFakeClock();
    const lines: string[] = [];
    const parse = costingParse(clock, (input: Units) => input.units * SLOW_PASS_MS);
    const report = scalingGate(single(parse, 4, lines));

    for (const axis of [report.count, report.size]) {
      expect(axis.status).toBe("measured");
      if (axis.status !== "measured") continue;
      expect(axis.warmup.stable).toBe(false);
      expect(axis.warmup.batches).toEqual([SLOW_PASS_MS, SLOW_PASS_MS]);
      expect(axis.ratio).toBe(4);
      expect(axis.base.min).toBe(SLOW_PASS_MS);
      expect(axis.confirmation?.min).toBe(SLOW_PASS_MS);
      expect(axis.confirmation?.samples).toHaveLength(PERF_CONTRACT.REPS);
      expect(axis.diagnostic).toContain("warmup:  UNSTABLE");
      expect(axis.diagnostic).toContain(
        `\n  confirm: base phase timed again after the scaled phase: min ${String(SLOW_PASS_MS)} ms`,
      );
    }
    // The instability is reported as a note, on the same channel a skip uses.
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("count axis: measured (warmup did not settle");
  });

  it("measures a runtime whose warmup batches stall every other batch", () => {
    const clock = installFakeClock();
    const lines: string[] = [];
    // 13 ms a pass, and every fifth call stalls 40 ms more: batches alternate 13 and 53 ms a pass,
    // so no three agree, while the fastest of five reps is 13 ms every time.
    const report = scalingGate(single(stalling(clock, 13, 5, 40), 4, lines));

    for (const axis of [report.count, report.size]) {
      expect(axis.status).toBe("measured");
      if (axis.status !== "measured") continue;
      expect(axis.warmup.stable).toBe(false);
      expect(axis.warmup.elapsedMs).toBeGreaterThanOrEqual(PERF_CONTRACT.WARMUP_MAX_MS);
      expect(axis.base.min).toBe(13);
      expect(axis.scaled.min).toBe(52);
      expect(axis.confirmation?.min).toBe(13);
      expect(axis.ratio).toBe(4);
    }
  });

  it("measures nothing extra after a warmup that settled", () => {
    const clock = installFakeClock();
    const lines: string[] = [];
    const parse = costingParse(clock, (input: Units) => input.units * 8);
    const report = scalingGate(single(parse, 4, lines));
    for (const axis of [report.count, report.size]) {
      expect(axis.status).toBe("measured");
      expect(axis.warmup.stable).toBe(true);
      expect(axis.confirmation).toBeNull();
      expect(axis.diagnostic).not.toContain("confirm:");
    }
    expect(lines).toEqual([]);
  });
});

describe("an unsettled warmup on a moving runtime still skips", () => {
  it("skips `warmup-unstable` when the base phase is faster when timed again", () => {
    const clock = installFakeClock();
    const lines: string[] = [];
    // Still getting faster: each call costs 100 ms less than the one before, down to 100 ms. A base
    // phase timed while the runtime still sped up reads slow, and a slow base hides a quadratic,
    // so the gate must not answer.
    let calls = 0;
    const parse = costingParse(
      clock,
      (input: Units) => input.units * Math.max(100, SLOW_PASS_MS - 100 * calls++),
    );
    const report = scalingGate(single(parse, 4, lines));

    expect(report.count.status).toBe("skipped");
    if (report.count.status !== "skipped") return;
    expect(report.count.skipReason).toBe("warmup-unstable");
    expect(report.count.base?.min).toBe(2_400);
    expect(report.count.confirmation?.min).toBe(100);
    const emitted = lines.join("\n");
    expect(emitted).toContain("SKIPPED (warmup-unstable)");
    expect(emitted).toContain("is not within +/-5% of the first (2400 ms)");
    expect(emitted).toContain("A skip is NOT a pass");
  });

  it("skips `warmup-unstable` when the base phase is slower when timed again", () => {
    const clock = installFakeClock();
    const lines: string[] = [];
    let cost = 8;
    const parse = costingParse(clock, (input: Units) => {
      cost *= 1.1;
      return input.units * cost;
    });
    const report = scalingGate(single(parse, 4, lines));
    for (const axis of [report.count, report.size]) {
      expect(axis.status).toBe("skipped");
      if (axis.status === "skipped") expect(axis.skipReason).toBe("warmup-unstable");
    }
  });
});

describe("a planted quadratic still fails through an unsettled warmup", () => {
  it("throws on the ceiling for a pass too slow for three batches", () => {
    const clock = installFakeClock();
    // Four times the units costs sixteen times the time on the size axis: O(n^2) in length.
    const parse = costingParse(clock, (input: Units) => input.units ** 2 * SLOW_PASS_MS);
    let thrown: (Error & { operator?: string; actual?: number }) | undefined;
    try {
      scalingGate(single(parse, 4, []));
    } catch (error) {
      thrown = error as Error & { operator?: string; actual?: number };
    }
    expect(thrown?.operator).toBe("perf-scaling-ceiling");
    expect(thrown?.actual).toBe(16);
    expect(thrown?.message).toContain("size axis");
  });

  it("throws on the ceiling for a runtime that stalls", () => {
    const clock = installFakeClock();
    let calls = 0;
    const parse = costingParse(clock, (input: Units) => {
      calls++;
      return input.units ** 2 * 13 + (calls % 5 === 0 ? 40 : 0);
    });
    let thrown: (Error & { operator?: string; actual?: number }) | undefined;
    try {
      scalingGate(single(parse, 4, []));
    } catch (error) {
      thrown = error as Error & { operator?: string; actual?: number };
    }
    expect(thrown?.operator).toBe("perf-scaling-ceiling");
    expect(thrown?.actual).toBe(16);
  });
});

describe("a base phase under MIN_PHASE_MS is sized by repetition", () => {
  /** Three inputs a pass at `ms` each on both axes, the size axis's scaled input `scaledMs`. */
  function short(
    clock: FakeClock,
    ms: number,
    scaledMs: number,
  ): ScalingGateOptions<Units, number> {
    return {
      name: "short fixture",
      parse: costingParse(clock, (input: Units) => input.units),
      weigh: (v) => v,
      count: { n: 3, generate: (i) => ({ i, units: ms }) },
      size: { inputs: 3, size: 1, generate: (i, s) => ({ i, units: s === 1 ? ms : scaledMs }) },
      report: () => undefined,
    };
  }

  it("measures a 3.6 ms base phase at the passes that reach the default target", () => {
    const clock = installFakeClock();
    const report = scalingGate(short(clock, 1.2, 4.8));
    for (const axis of [report.count, report.size]) {
      expect(axis.status).toBe("measured");
      if (axis.status !== "measured") continue;
      // 3.6 ms a pass, 20 ms wanted: 6 passes, on both phases.
      expect(axis.base.passes).toBe(6);
      expect(axis.scaled.passes).toBe(6);
      expect(axis.base.min).toBeGreaterThanOrEqual(SELF_SIZE_TARGET_MS);
      expect(axis.ratio).toBe(4);
      expect(axis.diagnostic).toContain(
        "\n  self-sized: 6 passes per rep (one pass was under MIN_PHASE_MS 4 ms, so the gate " +
          "sized itself to the default target 20 ms",
      );
    }
  });

  it("still throws on the ceiling for a quadratic it had to size", () => {
    const clock = installFakeClock();
    let thrown: (Error & { operator?: string; actual?: number }) | undefined;
    try {
      scalingGate(short(clock, 1.2, 1.2 * 16));
    } catch (error) {
      thrown = error as Error & { operator?: string; actual?: number };
    }
    expect(thrown?.operator).toBe("perf-scaling-ceiling");
    expect(thrown?.actual).toBe(16);
    expect(thrown?.message).toContain("self-sized: 6 passes per rep");
  });

  it("still throws under the floor when both phases received the same workload", () => {
    const clock = installFakeClock();
    expect(() => scalingGate(short(clock, 1.2, 1.2))).toThrow(/under RATIO_FLOOR/);
  });
});

describe("the self-check, through the same two shapes", () => {
  it("passes when the regressed pass is too slow for three warmup batches", () => {
    const clock = installFakeClock();
    const opts = single(
      costingParse(clock, (input: Units) => input.units * 8),
      4,
      [],
    );
    const report = assertScalingGateFires(opts, {
      regressedParse: costingParse(clock, (input: Units) => input.units ** 2 * SLOW_PASS_MS),
      equals: () => true,
    });
    expect(report.signal).toBe(16);
    expect(report.diagnostic).toContain("warmup:  UNSTABLE after");
    expect(report.diagnostic).toContain(
      `confirm: base phase timed again after the scaled phase: min ${String(SLOW_PASS_MS)} ms`,
    );
  });

  it("passes when the clean parse stalls through its warmup", () => {
    const clock = installFakeClock();
    const opts = single(stalling(clock, 13, 5, 40), 4, []);
    const report = assertScalingGateFires(opts, {
      regressedParse: costingParse(clock, (input: Units) => input.units ** 2 * 20),
      equals: () => true,
    });
    expect(report.signal).toBe(16);
    expect(report.cleanBaseMinMs).toEqual({ count: 13, size: 13 });
  });

  it("still fails when the clean parse is still getting faster", () => {
    const clock = installFakeClock();
    let calls = 0;
    const opts = single(
      costingParse(
        clock,
        (input: Units) => input.units * Math.max(100, SLOW_PASS_MS - 100 * calls++),
      ),
      4,
      [],
    );
    expect(() =>
      assertScalingGateFires(opts, {
        regressedParse: costingParse(clock, (input: Units) => input.units ** 2 * 20),
        equals: () => true,
      }),
    ).toThrow(/CLEAN parse's warmup never settled/);
  });

  it("sizes a clean base phase under the floor instead of failing it", () => {
    const clock = installFakeClock();
    const opts = single(
      costingParse(clock, (input: Units) => input.units * 3.6),
      4,
      [],
    );
    const report = assertScalingGateFires(opts, {
      regressedParse: costingParse(clock, (input: Units) => input.units ** 2 * 20),
      equals: () => true,
    });
    expect(report.cleanPasses).toEqual({ count: 6, size: 6 });
    expect(report.cleanBaseMinMs.count).toBeGreaterThanOrEqual(SELF_SIZE_TARGET_MS);
    expect(report.signal).toBe(16);
  });
});

describe("confirmsSteady", () => {
  it("holds within WARMUP_STABLE_TOL of the repeat, on either side, and fails just outside", () => {
    expect(confirmsSteady(100, 100)).toBe(true);
    expect(confirmsSteady(105, 100)).toBe(true);
    expect(confirmsSteady(95, 100)).toBe(true);
    expect(confirmsSteady(105.01, 100)).toBe(false);
    expect(confirmsSteady(94.99, 100)).toBe(false);
  });

  it("measures the gap against the repeat, the later and warmer reading", () => {
    // 4.9 off: 4.9% of the first, but 5.15% of the repeat.
    expect(confirmsSteady(100, 95.1)).toBe(false);
  });

  it("refuses a repeat that is not a positive time", () => {
    expect(confirmsSteady(0, 0)).toBe(false);
    expect(confirmsSteady(-1, -1)).toBe(false);
    expect(confirmsSteady(Number.NaN, 100)).toBe(false);
  });
});

describe("what an unsettled warmup writes", () => {
  it("names the repeat and both minimums in a skip", () => {
    const clock = installFakeClock();
    let calls = 0;
    const parse = costingParse(
      clock,
      (input: Units) => input.units * Math.max(100, SLOW_PASS_MS - 100 * calls++),
    );
    const report = scalingGate(single(parse, 4, []));
    expect(report.count.diagnostic.split("\n")[0]).toBe(
      "[@cosyte/test-utils/perf] unsettled fixture: count axis: SKIPPED (warmup-unstable): 5000 ms " +
        "elapsed without 3 consecutive batches within +/-5% of their median, and the base phase " +
        "timed again (min 100 ms) is not within +/-5% of the first (2400 ms): the runtime moved " +
        "while it measured. A skip is NOT a pass.",
    );
    expect(report.count.diagnostic).toContain(
      "\n  confirm: base phase timed again after the scaled phase: min 100 ms | " +
        "samples [300, 200, 100, 100, 100]\n",
    );
  });

  it("names the note in a measured headline", () => {
    const clock = installFakeClock();
    const parse = costingParse(clock, (input: Units) => input.units * SLOW_PASS_MS);
    const report = scalingGate(single(parse, 4, []));
    expect(report.count.diagnostic.split("\n")[0]).toBe(
      "[@cosyte/test-utils/perf] unsettled fixture: count axis: measured (warmup did not settle " +
        "by WARMUP_MAX_MS 5000 ms, and the base phase timed again agrees with the first within " +
        "+/-5%, so the runtime was steady while it measured)",
    );
  });

  it("names the sink in full when nothing reached it", () => {
    const clock = installFakeClock();
    expect(() =>
      scalingGate<Units, number>({
        ...single(
          costingParse(clock, (input: Units) => input.units * 8),
          4,
          [],
        ),
        weigh: () => 0,
      }),
    ).toThrow(
      "[@cosyte/test-utils/perf] unsettled fixture: count axis: the sink never moved, so the " +
        "measured loop may have been eliminated and any ratio from it would be meaningless. Supply " +
        "`weigh` if `parse` returns nothing (the default counts one per non-nullish result).",
    );
  });

  it("names both minimums when the self-check's clean parse moved", () => {
    const clock = installFakeClock();
    let calls = 0;
    const opts = single(
      costingParse(
        clock,
        (input: Units) => input.units * Math.max(100, SLOW_PASS_MS - 100 * calls++),
      ),
      4,
      [],
    );
    expect(() =>
      assertScalingGateFires(opts, {
        regressedParse: costingParse(clock, (input: Units) => input.units ** 2 * 20),
        equals: () => true,
      }),
    ).toThrow(
      "[@cosyte/test-utils/perf] unsettled fixture: self-check precondition on the count axis: " +
        "FAILED, the CLEAN parse's warmup never settled (5500 ms, 2 batches, ms/pass 2800, 2700), " +
        "and its base phase timed again (min 1700 ms) is not within +/-5% of the first (2200 ms). " +
        "The real gate warms on `parse` on this axis too, so it would skip `warmup-unstable`, and " +
        "a permanently-skipping gate reads green while blind. This is a build failure on purpose.",
    );
  });

  it("names both minimums when the self-check's regressed parse moved", () => {
    const clock = installFakeClock();
    let calls = 0;
    const opts = single(
      costingParse(clock, (input: Units) => input.units * 8),
      4,
      [],
    );
    expect(() =>
      assertScalingGateFires(opts, {
        regressedParse: costingParse(
          clock,
          (input: Units) => input.units * Math.max(100, SLOW_PASS_MS - 100 * calls++),
        ),
        equals: () => true,
      }),
    ).toThrow(
      "[@cosyte/test-utils/perf] unsettled fixture: self-check on the size axis: FAILED, warmup " +
        "never settled (5500 ms, 2 batches, ms/pass 2800, 2700), and the base phase timed again " +
        "(min 1200 ms) is not within +/-5% of the first (2200 ms). The real gate would skip here, " +
        "and a permanently-skipping gate reads green while blind. This is a build failure on purpose.",
    );
  });

  it("writes the self-check's warmup line both ways", () => {
    const clock = installFakeClock();
    const steady = assertScalingGateFires(
      single(
        costingParse(clock, (input: Units) => input.units * 8),
        4,
        [],
      ),
      {
        regressedParse: costingParse(clock, (input: Units) => input.units ** 2 * 20),
        equals: () => true,
      },
    );
    expect(steady.diagnostic).toMatch(/\n {2}warmup: {2}stable after 5\d\d ms, \d+ passes\n/);
    expect(steady.diagnostic).not.toContain("confirm:");

    const slow = assertScalingGateFires(
      single(
        costingParse(clock, (input: Units) => input.units * 8),
        4,
        [],
      ),
      {
        regressedParse: costingParse(clock, (input: Units) => input.units ** 2 * SLOW_PASS_MS),
        equals: () => true,
      },
    );
    expect(slow.diagnostic).toContain("\n  warmup:  UNSTABLE after 6000 ms, 2 passes\n");
  });
});

describe("the self-check's clean self-sized line", () => {
  /** A count axis of one input and a size axis of one, each at its own cost. */
  function axes(clock: FakeClock, countMs: number, sizeMs: number) {
    return {
      ...single(
        costingParse(clock, (input: Units) => (input.units === 0 ? countMs : sizeMs * input.units)),
        4,
        [],
      ),
      count: { n: 1, generate: (i: number) => ({ i, units: 0 }) },
    };
  }
  const regressed = (clock: FakeClock) =>
    costingParse(clock, (input: Units) => input.units ** 2 * 20);

  it("is written when only the count axis was sized", () => {
    const clock = installFakeClock();
    const report = assertScalingGateFires(axes(clock, 2, 8), {
      regressedParse: regressed(clock),
      equals: () => true,
    });
    expect(report.cleanPasses).toEqual({ count: 10, size: 1 });
    expect(report.diagnostic).toContain(
      "\n  clean self-sized: 10 (count) / 1 (size) passes per rep",
    );
  });

  it("is written when only the size axis was sized", () => {
    const clock = installFakeClock();
    const report = assertScalingGateFires(axes(clock, 8, 2), {
      regressedParse: regressed(clock),
      equals: () => true,
    });
    expect(report.cleanPasses).toEqual({ count: 1, size: 10 });
    expect(report.diagnostic).toContain(
      "\n  clean self-sized: 1 (count) / 10 (size) passes per rep",
    );
  });

  it("is written whenever the gate was asked to size itself, even at one pass", () => {
    const clock = installFakeClock();
    const report = assertScalingGateFires(
      { ...axes(clock, 25, 25), selfSize: true },
      { regressedParse: regressed(clock), equals: () => true },
    );
    expect(report.cleanPasses).toEqual({ count: 1, size: 1 });
    expect(report.diagnostic).toContain(
      "\n  clean self-sized: 1 (count) / 1 (size) passes per rep",
    );
  });

  it("is not written when neither was", () => {
    const clock = installFakeClock();
    const report = assertScalingGateFires(axes(clock, 8, 8), {
      regressedParse: regressed(clock),
      equals: () => true,
    });
    expect(report.diagnostic).not.toContain("self-sized");
  });
});

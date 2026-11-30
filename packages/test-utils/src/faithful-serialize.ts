/**
 * The faithful-serialize runner: a serializer writes back what its parser read.
 *
 * {@link roundTripProperty} starts from generated spec-valid values, so a serializer that rewrites
 * an input into its canonical form passes it: a value it generates is already canonical. A parser
 * that is faithful by default keeps more than that. An input it accepts as written, quirks and
 * all (a doubled separator, a trailing delimiter, an escape spelled another legal way), serializes
 * back to the same text. This runner starts from such inputs, the parser's own arbitrary of wire
 * text, and holds `serialize(parse(raw))` to `raw`.
 *
 * The kit owns the invariant; the parser owns the arbitrary. A failure names the first offset that
 * differs and the two lengths, never the text around them.
 *
 * @packageDocumentation
 */

import assert from "node:assert/strict";

import type { Arbitrary } from "fast-check";
import fc from "fast-check";

import { assertProperty, type PropertyRunOptions } from "./property.js";

/**
 * Options for {@link faithfulSerializeProperty}.
 *
 * @template T - The in-memory value `parse` returns and `serialize` takes.
 */
export interface FaithfulSerializeOptions<T> extends PropertyRunOptions {
  /**
   * Generator of wire text the parser accepts as written, quirks included: the inputs a faithful
   * serializer must give back unchanged. Spec-valid text alone proves less, since it is already in
   * the canonical form a normalizing serializer writes.
   */
  readonly arbitrary: Arbitrary<string>;
  /** Parse wire text into an in-memory value, as a caller does by default. */
  readonly parse: (raw: string) => T;
  /** Serialize a parsed value back to wire text, as a caller does by default. */
  readonly serialize: (value: T) => string;
}

/**
 * The first offset at which two strings differ: the length of the shorter when one begins the
 * other, and -1 when they are equal.
 *
 * @param a - One string.
 * @param b - The other.
 * @returns The offset, or -1.
 * @example
 * ```ts
 * import { firstDifference } from "@cosyte/test-utils";
 *
 * firstDifference("a=1;;b=2", "a=1;b=2"); // 4
 * ```
 */
export function firstDifference(a: string, b: string): number {
  if (a === b) return -1;
  // The strings differ, so some offset differs: past the shorter one's end, its character is
  // undefined and the other's is not.
  let i = 0;
  while (a[i] === b[i]) i += 1;
  return i;
}

/**
 * Assert that serializing a parse gives back the text that was parsed, over generated wire text:
 * for every generated `raw`, `serialize(parse(raw))` is `raw`, character for character.
 *
 * Throws on the first counterexample, with the seed and path that replay it, so any test runner
 * reports it. The failing check's message names the first offset that differs and the two
 * lengths, never the text. No test-framework dependency.
 *
 * @template T - The parsed type.
 * @param options - The arbitrary of wire text, the parse and serialize pair, and the run options.
 * @returns Nothing; it throws on the first counterexample.
 * @example
 * ```ts
 * import { faithfulSerializeProperty } from "@cosyte/test-utils";
 * import { parseHL7 } from "@cosyte/hl7";
 *
 * faithfulSerializeProperty({
 *   arbitrary: quirkyMessage(), // the parser's own arbitrary of accepted, non-canonical text
 *   parse: (raw) => parseHL7(raw),
 *   serialize: (message) => message.toString(),
 * });
 * ```
 */
export function faithfulSerializeProperty<T>(options: FaithfulSerializeOptions<T>): void {
  const { arbitrary, parse, serialize } = options;

  assertProperty(
    "faithful serialize",
    fc.property(arbitrary, (raw) => {
      const written = serialize(parse(raw));
      if (written === raw) return;
      assert.fail(
        `faithful serialize: serialize(parse(raw)) differs from raw at offset ${String(firstDifference(raw, written))} ` +
          `(${String(raw.length)} characters read, ${String(written.length)} written)`,
      );
    }),
    options,
  );
}

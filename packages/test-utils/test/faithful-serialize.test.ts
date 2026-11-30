import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { faithfulSerializeProperty, firstDifference } from "../src/index.js";

import { type FakeMessage, fakeParse, fakeSerialize, fakeSpecCleanRaw } from "./_fake-parser.js";

/**
 * A quirky input the fake accepts and warns about: a doubled separator (an empty pair). A parser that
 * is faithful by default writes it back as it read it; the fake's serializer drops it.
 */
const quirkyRaw = fakeSpecCleanRaw()
  .filter((raw) => raw.includes(";"))
  .map((raw) => raw.replace(";", ";;"));

/** A parse that keeps what it read, and a serializer that writes it back unchanged. */
type Kept = { readonly raw: string; readonly message: FakeMessage };
const keepParse = (raw: string): Kept => ({ raw, message: fakeParse(raw) });
const keepSerialize = (kept: Kept): string => kept.raw;

describe("faithfulSerializeProperty", () => {
  it("passes a serializer that writes back what was read, quirks included", () => {
    expect(() =>
      faithfulSerializeProperty({
        arbitrary: quirkyRaw,
        parse: keepParse,
        serialize: keepSerialize,
        numRuns: 100,
      }),
    ).not.toThrow();
  });

  it("FAILS a serializer that normalizes a quirky input, where roundTripProperty passes it", () => {
    // fakeSerialize drops the empty pair: it round-trips every spec-valid value, so only an input
    // read as written can show that it does not keep what it read.
    expect(() =>
      faithfulSerializeProperty({
        arbitrary: quirkyRaw,
        parse: fakeParse,
        serialize: fakeSerialize,
        numRuns: 100,
        seed: 7,
      }),
    ).toThrow(/faithful serialize: property failed/);
  });

  it("names the first offset that differs and never the text around it", () => {
    let message = "";
    try {
      faithfulSerializeProperty({
        arbitrary: fc.constant("a=1;;zebra=2"),
        parse: fakeParse,
        serialize: fakeSerialize,
        numRuns: 1,
      });
    } catch (error) {
      message = String((error as Error).cause);
    }
    expect(message).toContain("serialize(parse(raw)) differs from raw at offset 4");
    expect(message).toContain("12 characters read, 11 written");
    expect(message).not.toContain("zebra");
  });

  it("passes the parser's spec-valid input as well", () => {
    expect(() =>
      faithfulSerializeProperty({
        arbitrary: fakeSpecCleanRaw(),
        parse: fakeParse,
        serialize: fakeSerialize,
        numRuns: 100,
      }),
    ).not.toThrow();
  });
});

describe("firstDifference", () => {
  it("is the first offset where two strings differ, or the shorter length, or -1", () => {
    expect(firstDifference("abc", "abc")).toBe(-1);
    expect(firstDifference("abc", "abd")).toBe(2);
    expect(firstDifference("abc", "ab")).toBe(2);
    expect(firstDifference("ab", "abc")).toBe(2);
    expect(firstDifference("", "x")).toBe(0);
    expect(firstDifference("xbc", "abc")).toBe(0);
    expect(firstDifference("abcd", "abXd")).toBe(2);
  });
});

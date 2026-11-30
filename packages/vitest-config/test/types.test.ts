/**
 * The declared types resolve against the Vitest this package supports. `index.d.ts` named a type
 * Vitest no longer exports, and a consumer with `skipLibCheck` (every one of ours) saw no error: the
 * missing name turned the return type into `any`, so a typo in a config passed the type check.
 *
 * Each case type-checks one synthetic consumer file, written into this package's folder so it
 * resolves `vitest` as a consumer does, with the TypeScript compiler API.
 */

import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import ts from "typescript";

const PACKAGE_DIR = join(import.meta.dirname, "..");
const CONSUMER = join(PACKAGE_DIR, "test", "types-consumer.generated.ts");

afterEach(() => {
  rmSync(CONSUMER, { force: true });
});

/** The type errors in one consumer file, each as `TSnnnn: message`. */
function typeErrors(source: string): string[] {
  writeFileSync(CONSUMER, source);
  const program = ts.createProgram([CONSUMER], {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    target: ts.ScriptTarget.ES2022,
    types: [],
  });
  const file = program.getSourceFile(CONSUMER);
  return [...program.getSemanticDiagnostics(file), ...program.getSyntacticDiagnostics(file)].map(
    (d) => `TS${String(d.code)}: ${ts.flattenDiagnosticMessageText(d.messageText, "\n")}`,
  );
}

describe("index.d.ts", () => {
  it("declares a return type that is Vitest's config: it type-checks as one", () => {
    const errors = typeErrors(
      [
        'import type { ViteUserConfig } from "vitest/config";',
        'import { cosyteVitest } from "../index.js";',
        "const config: ViteUserConfig = cosyteVitest({ coverageDirs: ['parser'] });",
        "export const include = config.test?.include;",
        "",
      ].join("\n"),
    );
    expect(errors).toEqual([]);
  });

  it("declares a return type that is not any: it is not a number", () => {
    const errors = typeErrors(
      [
        'import { cosyteVitest } from "../index.js";',
        "export const n: number = cosyteVitest();",
        "",
      ].join("\n"),
    );
    expect(errors.join("\n")).toContain("TS2322");
  });

  it("NEGATIVE CONTROL: a misspelled key in the returned config is a type error", () => {
    const errors = typeErrors(
      [
        'import { cosyteVitest } from "../index.js";',
        "const config = cosyteVitest();",
        "export const pool = config.tset;",
        "",
      ].join("\n"),
    );
    expect(errors.join("\n")).toContain("TS2339");
  });
});

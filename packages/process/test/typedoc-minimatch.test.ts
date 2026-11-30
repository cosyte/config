import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { describe, expect, it } from "vitest";

import {
  esmEntryOf,
  restoreMatchOne,
  restoreTypedocMatchOne,
  typedocMinimatch,
} from "../src/typedoc-minimatch.js";

/**
 * TypeDoc 0.28 walks the folders under an entry point with `Minimatch#matchOne`, which minimatch 11
 * made private. A repository that overrides minimatch to 11 (the release that fixes a pattern
 * advisory) put TypeDoc on it, and `cosyte-docs-reference` then failed on any package whose source
 * has a subfolder: "mini.matchOne is not a function". These cases hold the method this package puts
 * back to the answers minimatch 10's own gives TypeDoc's question.
 */

interface MinimatchLike {
  set: unknown[][];
  matchOne?: (file: string[], pattern: unknown[], partial?: boolean) => boolean;
}

type MinimatchClass = new (pattern: string) => MinimatchLike;

/** The ESM entry of a minimatch install, by the package.json it is read from. */
async function importMinimatch(manifestPath: string): Promise<{
  version: string;
  Minimatch: MinimatchClass;
}> {
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
    version: string;
    exports: { ".": { import: { default: string } } };
  };
  const entry = join(dirname(manifestPath), manifest.exports["."].import.default);
  const module = (await import(pathToFileURL(entry).href)) as { Minimatch: MinimatchClass };
  return { version: manifest.version, Minimatch: module.Minimatch };
}

/**
 * Minimatch 11, the copy ESLint is held to in this workspace. Its version is asserted, so a change
 * to that override fails here rather than testing the wrong copy.
 */
async function minimatch11(): Promise<MinimatchClass> {
  const fromEslint = createRequire(createRequire(import.meta.url).resolve("eslint"));
  const found = await importMinimatch(fromEslint.resolve("minimatch/package.json"));
  expect(found.version).toMatch(/^11\./);
  return found.Minimatch;
}

/** TypeDoc's own question, as its `glob` asks it of a folder it might walk into. */
function shouldRecurse(mini: MinimatchLike, childPath: string[]): boolean {
  return mini.set.some((row) =>
    (mini.matchOne as Required<MinimatchLike>["matchOne"])(childPath, row, true),
  );
}

/** Entry points and folders, as TypeDoc's walk hands them over: absolute, split at `/`. */
const CASES: [pattern: string, folder: string][] = [
  ["/repo/pkg/src/index.ts", "/repo/pkg/src"],
  ["/repo/pkg/src/index.ts", "/repo/pkg/src/sub"],
  ["/repo/pkg/src/index.ts", "/repo/pkg"],
  ["/repo/pkg/src/index.ts", "/repo/other"],
  ["/repo/pkg/src/core/index.ts", "/repo/pkg/src/core"],
  ["/repo/pkg/src/core/index.ts", "/repo/pkg/src/util"],
  ["/repo/pkg/src/**/*.ts", "/repo/pkg/src/a/b/c"],
  ["/repo/pkg/src/*.ts", "/repo/pkg/src/a"],
  ["/repo/pkg/{src,lib}/index.ts", "/repo/pkg/lib"],
  ["/repo/pkg/{src,lib}/index.ts", "/repo/pkg/test"],
];

describe("Minimatch#matchOne under minimatch 11", () => {
  it("is missing, so TypeDoc's walk throws on the first subfolder", async () => {
    const Minimatch = await minimatch11();
    const fresh = new Minimatch("/repo/pkg/src/index.ts");
    // A fresh class: restoreMatchOne is not run on it here.
    if (typeof fresh.matchOne === "function") return;
    expect(() => shouldRecurse(fresh, "/repo/pkg/src/sub".split("/"))).toThrow(
      /matchOne is not a function/,
    );
  });

  it("answers TypeDoc's question as minimatch 10 does, once restored", async () => {
    const Minimatch = await minimatch11();
    const had = typeof (Minimatch.prototype as MinimatchLike).matchOne === "function";
    // It reports whether it added the method: true the first time, false once it is there.
    expect(restoreMatchOne(Minimatch)).toBe(!had);
    expect(restoreMatchOne(Minimatch)).toBe(false);
    const { Minimatch: Minimatch10, version } = (await typedocMinimatch()) as unknown as {
      version: string;
      Minimatch: MinimatchClass;
    };
    expect(version).toMatch(/^10\./);
    for (const [pattern, folder] of CASES) {
      const want = shouldRecurse(new Minimatch10(pattern), folder.split("/"));
      const got = shouldRecurse(new Minimatch(pattern), folder.split("/"));
      expect(got, `${pattern} under ${folder}`).toBe(want);
    }
  });

  it("adds nothing to the minimatch TypeDoc imports here, which is 10 and has its own", async () => {
    expect(await restoreTypedocMatchOne()).toBe(false);
  });

  it("leaves a minimatch that has its own matchOne alone", async () => {
    const { Minimatch: Minimatch10 } = (await typedocMinimatch()) as unknown as {
      Minimatch: { prototype: MinimatchLike };
    };
    const own = Minimatch10.prototype.matchOne;
    expect(typeof own).toBe("function");
    expect(restoreMatchOne(Minimatch10)).toBe(false);
    expect(Minimatch10.prototype.matchOne).toBe(own);
  });
});

describe("esmEntryOf", () => {
  it("reads the ESM entry for . written as a path or as a default condition, and refuses none", () => {
    expect(esmEntryOf({ exports: { ".": { import: "./a.js" } } }, "/m/package.json")).toBe(
      "./a.js",
    );
    expect(
      esmEntryOf({ exports: { ".": { import: { default: "./b.js" } } } }, "/m/package.json"),
    ).toBe("./b.js");
    for (const manifest of [
      {},
      { exports: {} },
      { exports: { ".": {} } },
      { exports: { ".": { import: {} } } },
    ]) {
      expect(() => esmEntryOf(manifest, "/m/package.json"), JSON.stringify(manifest)).toThrow(
        '/m/package.json names no ESM entry for "."',
      );
    }
  });
});

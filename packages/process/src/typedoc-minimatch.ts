import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/**
 * TypeDoc 0.28 and minimatch 11.
 *
 * TypeDoc expands each entry point with its own `glob`, which walks the folders under it and asks
 * of each subfolder `mini.set.some((row) => mini.matchOne(childPath, row, true))`. Minimatch 11 made
 * `matchOne` private, so a repository that overrides minimatch to 11 (the line that fixes a pattern
 * advisory, which minimatch 10 never received) puts TypeDoc on a copy without it, and the reference
 * fails on the first package whose source has a subfolder: "mini.matchOne is not a function".
 *
 * Before TypeDoc runs, the generator finds the minimatch TypeDoc itself imports and, when that copy
 * has no `matchOne`, gives its class one. Minimatch 10, which has its own, is left alone.
 *
 * @packageDocumentation
 */

/** The part of a minimatch class this module reads and extends. @internal */
interface MinimatchClassLike {
  readonly prototype: object;
}

/** The part of a minimatch instance the restored method calls. @internal */
interface Matcher {
  match(file: string, partial?: boolean): boolean;
}

/**
 * Give a minimatch class a `matchOne` when it has none, as minimatch 11 has none.
 *
 * The restored method answers for the whole pattern, `this.match(file.join("/"), partial)`, and does
 * not read the row it is handed. That is the answer to the only question TypeDoc asks with it, which
 * takes `some` over every row of the set, and a path TypeDoc's walk builds is its folder split at
 * `/`, so joining it gives the path back.
 *
 * @param Minimatch - The class, as the minimatch module exports it.
 * @returns Whether a method was added: false when the class has its own.
 * @example
 * restoreMatchOne((await import("minimatch")).Minimatch); // => true under minimatch 11
 */
export function restoreMatchOne(Minimatch: MinimatchClassLike): boolean {
  const prototype = Minimatch.prototype as { matchOne?: unknown };
  if (typeof prototype.matchOne === "function") return false;
  prototype.matchOne = function matchOne(
    this: Matcher,
    file: readonly string[],
    _row: unknown,
    partial?: boolean,
  ): boolean {
    return this.match(file.join("/"), partial);
  };
  return true;
}

/** The fields of minimatch's package.json this module reads. */
export interface MinimatchManifest {
  version?: unknown;
  exports?: { "."?: { import?: string | { default?: string } } };
}

/**
 * The ESM entry a package.json names for `"."`, as a path relative to it: `exports["."].import`,
 * written as a path or as a `default` condition.
 *
 * @param manifest - The parsed package.json.
 * @param manifestPath - Where it was read, for the error.
 * @returns The entry's relative path.
 * @throws {Error} When the manifest names no ESM entry for `"."`.
 * @example
 * esmEntryOf({ exports: { ".": { import: { default: "./dist/esm/index.js" } } } }, "/m/package.json");
 * // => "./dist/esm/index.js"
 */
export function esmEntryOf(manifest: MinimatchManifest, manifestPath: string): string {
  const entry = manifest.exports?.["."]?.import;
  const file = typeof entry === "string" ? entry : entry?.default;
  if (typeof file !== "string") {
    throw new Error(`${manifestPath} names no ESM entry for "."`);
  }
  return file;
}

/**
 * The minimatch module TypeDoc imports: the ESM entry of the copy that resolves from TypeDoc's own
 * folder, which is the module instance TypeDoc's `glob` holds.
 *
 * @returns Its version and its `Minimatch` class.
 * @throws {Error} When TypeDoc or its minimatch cannot be found, or minimatch names no ESM entry.
 * @example
 * (await typedocMinimatch()).version; // => "10.2.6"
 */
export async function typedocMinimatch(): Promise<{
  version: string;
  Minimatch: MinimatchClassLike & (new (pattern: string) => object);
}> {
  const typedoc = fileURLToPath(import.meta.resolve("typedoc"));
  const manifestPath = createRequire(typedoc).resolve("minimatch/package.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as MinimatchManifest;
  const file = esmEntryOf(manifest, manifestPath);
  const module = (await import(pathToFileURL(join(dirname(manifestPath), file)).href)) as {
    Minimatch: MinimatchClassLike & (new (pattern: string) => object);
  };
  return { version: String(manifest.version), Minimatch: module.Minimatch };
}

/**
 * Restore `matchOne` on the minimatch TypeDoc imports, when it lacks one.
 *
 * @returns Whether a method was added.
 * @throws {Error} When TypeDoc's minimatch cannot be found.
 * @example
 * await restoreTypedocMatchOne(); // => false under minimatch 10
 */
export async function restoreTypedocMatchOne(): Promise<boolean> {
  return restoreMatchOne((await typedocMinimatch()).Minimatch);
}

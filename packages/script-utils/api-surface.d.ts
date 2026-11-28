/**
 * Types for `@cosyte/script-utils/api-surface`: the export-surface record of a package, and the
 * check that a fresh build of its declarations still matches it.
 */

/** One export, as the record holds it. */
export interface ApiExport {
  /** The exported name, as a consumer imports it. */
  name: string;
  /** class, enum, function, interface, namespace, type, variable, or unknown. */
  kind: string;
  /** A value export's printed type; empty for a type-only or namespace export. */
  type: string;
  /** The export's named parts, sorted. */
  members: string[];
}

/** A committed record, as `release/public-api*.json` holds it. */
export interface ApiInventory {
  /** Where the record came from and how to regenerate it. The check never compares it. */
  $comment: string;
  /** The TypeScript version that printed the entries. */
  typescript: string;
  exportCount: number;
  exports: ApiExport[];
}

/** One entry point a package publishes. */
export interface ApiEntryPoint {
  /** `index` for `.`, else the subpath without its `./`. */
  entry: string;
  /** The specifier a consumer imports. */
  specifier: string;
  /** The declarations it builds, relative to the package root. */
  declarations: string;
  /** Its record, relative to the package root. */
  inventory: string;
}

/** The entry points a package's `exports` (or `types`) name declarations for, in manifest order. */
export declare function entryPoints(manifest: Record<string, unknown>): ApiEntryPoint[];

/**
 * Read a committed record.
 *
 * @throws {Error} When it is absent, not JSON, has no usable exports, records none, or records no
 *   TypeScript version.
 */
export declare function readInventory(inventoryPath: string): ApiInventory;

/** One line per difference between a record and a derived surface, in name order. */
export declare function differences(
  committed: readonly ApiExport[],
  derived: readonly ApiExport[],
): string[];

/** A stream the check writes to. */
export interface ApiSurfaceStream {
  write(text: string): unknown;
}

/**
 * Run the check over the package in `cwd` (the working directory by default). Returns the exit
 * code: 0 the surface matches or was written, 1 it drifted, 2 the check could not run.
 */
export declare function runApiSurface(options?: {
  argv?: readonly string[];
  cwd?: string;
  stdout?: ApiSurfaceStream;
  stderr?: ApiSurfaceStream;
}): number;

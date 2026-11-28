/**
 * Reads what a change touched: `readChanges` from `@cosyte/script-utils/changes`, an optional peer
 * dependency. Declared here so these types do not need that package installed.
 */
export type ChangeReader = (opts: { base: string; cwd: string }) => {
  root: string;
  files: Map<string, Set<number>>;
};

/** The config file a run reads when `--config` names none. */
export declare const DEFAULT_CONFIG: "stryker.config.mjs";

/** The variable a sharded full run reads its share from: `<k>/<n>`. */
export declare const SHARD_VARIABLE: "COSYTE_MUTATE_SHARD";

/** The variable naming the file Stryker reads and writes its incremental results in. */
export declare const INCREMENTAL_VARIABLE: "COSYTE_MUTATE_INCREMENTAL_FILE";

/** One shard of a full run: shard `k` of `n`, from 1. */
export interface Shard {
  k: number;
  n: number;
}

/** Thrown for anything that stops a run before Stryker starts. */
export declare class MutateUnreadable extends Error {
  constructor(message: string);
}

/** Parse `cosyte-mutate`'s command line. */
export declare function parseMutateArgs(argv: string[]): {
  mode: "full" | "changed";
  base: string | null;
  config: string;
};

/** Pick the changed files a config mutates, relative to the working directory, sorted. */
export declare function selectChangedFiles(input: {
  changed: Iterable<string>;
  root: string;
  cwd: string;
  patterns: readonly string[];
}): string[];

/**
 * Read `<k>/<n>`, two whole numbers with 1 <= k <= n; null when unset or empty. Throws
 * `MutateUnreadable` on any other value.
 */
export declare function parseShard(value: string | undefined): Shard | null;

/** 32-bit FNV-1a over the UTF-8 bytes of a text: the hash a file's shard is read from. */
export declare function fnv1a32(text: string): number;

/** The files of one shard: those whose `fnv1a32` hash mod `n` is `k - 1`. */
export declare function filesInShard(files: readonly string[], shard: Shard): string[];

/**
 * List the files under `cwd` that the `mutate` patterns name, relative to it, sorted; never inside a
 * `node_modules` or `.git` directory or Stryker's temp directory (default `.stryker-tmp`).
 */
export declare function expandMutate(input: {
  cwd: string;
  patterns: readonly string[];
  tempDirName?: string;
}): string[];

/** Where a sharded full run writes its JSON report: `shard-<k>-of-<n>.json` beside the full report. */
export declare function shardReportPath(config: Record<string, unknown>, shard: Shard): string;

/** Where a full run writes its JSON report. */
export declare function fullReportPath(config: Record<string, unknown>): string;

/** Where a changed run writes its JSON report: `changed.json` beside the full report. */
export declare function changedReportPath(config: Record<string, unknown>): string;

/** An empty report in the mutation-testing-report-schema shape. */
export declare function emptyReport(projectRoot: string): string;

/** Load a Stryker config module and return its default export. */
export declare function loadConfig(
  path: string,
): Promise<Record<string, unknown> & { mutate: string[] }>;

/**
 * Load `readChanges` from `@cosyte/script-utils/changes`, the optional peer dependency a changed run
 * needs; rejects, naming the package, when it is not installed.
 */
export declare function loadChangeReader(
  load?: (specifier: string) => Promise<unknown>,
): Promise<ChangeReader>;

/** A mutant as Stryker's instrumenter finds it; only the fields a run reads are declared. */
export interface FoundMutant {
  fileName: string;
  location: MutantSpan;
  mutatorName?: string;
  status?: string;
}

/** Finds the mutants in files, each named by its absolute path, under a config's `mutator` options. */
export type MutantFinder = (
  files: { name: string; content: string }[],
  mutator?: Record<string, unknown>,
) => Promise<FoundMutant[]>;

/**
 * Load Stryker's instrumenter from beside the installed `@stryker-mutator/core`; rejects with
 * `MutateUnreadable` when it cannot be loaded.
 */
export declare function loadMutantFinder(
  resolveCore?: (specifier: string) => string,
): Promise<MutantFinder>;

/** A mutant's location as Stryker's instrumenter gives it: lines and columns from 0. */
export interface MutantSpan {
  start: { line: number; column: number };
  end: { line: number; column: number };
}

/**
 * The mutation ranges that cover the mutants touching a change: the spans of the mutants whose
 * first to last line holds a changed line (from 1), each span inside another left out, in file order.
 */
export declare function rangesForLines(
  spans: readonly MutantSpan[],
  lines: ReadonlySet<number>,
): MutantSpan[];

/** A mutation range as Stryker's `mutate` option reads one: `file:line:column-line:column`. */
export declare function rangePattern(file: string, span: MutantSpan): string;

/** Changed lines as runs, `3-5, 9`; empty for no line. */
export declare function describeLines(lines: ReadonlySet<number>): string;

/** Plan a changed run over the changed lines of each file. */
export declare function planChangedLines(input: {
  cwd: string;
  files: readonly string[];
  linesOf: (file: string) => ReadonlySet<number>;
  mutants: readonly { fileName: string; location: MutantSpan }[];
}): { mutate: string[]; generated: number; total: number; notes: string[] };

/** Start StrykerJS with these options and wait for it to finish. */
export declare function runStryker(options: Record<string, unknown>): Promise<void>;

/**
 * Run `cosyte-mutate` and resolve to its exit code: 0 the run finished, 2 it could not run.
 *
 * @example
 * ```js
 * import { runMutate } from "@cosyte/vitest-config/mutate";
 * process.exitCode = await runMutate({
 *   argv: ["changed", "--base", "origin/main"],
 *   cwd: process.cwd(),
 *   out: (text) => process.stdout.write(text),
 *   err: (text) => process.stderr.write(text),
 * });
 * ```
 */
export declare function runMutate(opts: {
  argv: string[];
  cwd: string;
  /** Where a full run reads `COSYTE_MUTATE_SHARD` and `COSYTE_MUTATE_INCREMENTAL_FILE`; default `process.env`. */
  env?: Record<string, string | undefined>;
  out: (text: string) => void;
  err: (text: string) => void;
  changes?: ChangeReader;
  /**
   * Finds the mutants in the changed files; a changed run with none on a changed line starts no
   * Stryker run.
   */
  findMutants?: MutantFinder;
  stryker?: (options: Record<string, unknown>) => Promise<void>;
}): Promise<number>;

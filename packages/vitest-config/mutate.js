// @cosyte/vitest-config/mutate
//
// THE TWO RUNS: `full` mutates everything the config names and writes the report the floor file's
// mutation score is read from; `changed` mutates only the changed lines of the source files a change
// touched against a base ref, and writes its report to a separate file, `changed.json` beside the
// full one, so a run over a few files can never be read as the package's score.
//
// What a change touched is read from git by @cosyte/script-utils/changes, the same reading the
// ratchet judges changed lines with, so the two cannot disagree about which files a pull request
// changed. It is an optional peer dependency, imported only when a changed run starts, so a package
// that uses only the Vitest config installs nothing for it. A changed run with no changed source file starts no mutation run: it writes an empty
// report, so the ratchet can tell "ran, nothing to mutate" from "never ran", and exits 0.
//
// A changed run also starts nothing when its changed files hold no mutant at all, for example when
// a change touched only types or comments. Stryker refuses such a run (with no mutant, no test is
// related to the files, so its initial test run finds none), and that refusal is not an unreadable
// input. So before Stryker starts, the run reads each changed file and finds its mutants with
// Stryker's own instrumenter, the copy beside the installed @stryker-mutator/core; with none, it
// writes the same empty report and exits 0. A file it cannot read or parse still exits 2.
//
// ONLY THE CHANGED LINES. A run over whole files tests every mutant in them, which on a wide change
// to a large library took longer than the job's timeout, though a change is held to the mutants on
// its changed lines. So a changed run hands Stryker one mutation range per run of
// changed lines (`file:3-5`), read from the same zero-context diff the ratchet reads. Stryker mutates
// what lies wholly inside a range, so a mutant that reaches past the changed lines (the body of a
// function around an edited statement) is not mutated; the run counts those for each file. A file
// whose path holds a character a glob reads specially is mutated whole, since Stryker refuses a range
// on a glob. Lines only deleted, and a file only moved, leave no changed line, so they add no mutant.

import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, matchesGlob, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

import { FULL_REPORT, htmlReportFor } from "./stryker.js";

/** The config file a run reads when `--config` names none, relative to the working directory. */
export const DEFAULT_CONFIG = "stryker.config.mjs";

/** The variable a sharded full run reads its share from: `<k>/<n>`. */
export const SHARD_VARIABLE = "COSYTE_MUTATE_SHARD";

/** The variable naming the file Stryker reads and writes its incremental results in. */
export const INCREMENTAL_VARIABLE = "COSYTE_MUTATE_INCREMENTAL_FILE";

/** Thrown for anything that stops a run before Stryker starts. Exit 2. */
export class MutateUnreadable extends Error {
  /**
   * @param {string} message What stopped the run.
   */
  constructor(message) {
    super(message);
    this.name = "MutateUnreadable";
  }
}

const HELP = `cosyte-mutate: run StrykerJS with the shared config, over everything or over a change.

  cosyte-mutate full [--config <file>]
  cosyte-mutate changed --base <ref> [--config <file>]

full     mutates every file the config names and writes its JSON report where the config says
         (reports/mutation/mutation.json with @cosyte/vitest-config/stryker).
changed  mutates only the changed lines of the source files changed against the merge base of
         <ref> and HEAD (with edits not yet committed and untracked files): each mutant that lies
         wholly on changed lines. It writes changed.json beside the full
         report. With no changed source file, or no mutant on a changed line (a change to types,
         comments or deleted lines only), it writes an empty report and exits 0.
--config the Stryker config file, default ${DEFAULT_CONFIG}, relative to the working directory.

A full run reads two variables; with neither set it runs as above:
${SHARD_VARIABLE}=<k>/<n>
         mutate only shard k of n of the files the config names, and write
         shard-<k>-of-<n>.json beside the full report in place of it (an empty report when the
         shard holds no file). A value that is not <k>/<n> with 1 <= k <= n exits 2.
${INCREMENTAL_VARIABLE}=<file>
         where Stryker reads and writes its incremental results, relative to the working
         directory, so a later run retests only what changed.

Exit 0 when the run finished (cosyte-ratchet judges the score), 2 when it could not run.
`;

/**
 * Parse the command line.
 *
 * @param {string[]} argv The arguments after the bin's name.
 * @returns {{ mode: "full" | "changed", base: string | null, config: string }} The options.
 */
export function parseMutateArgs(argv) {
  const [mode, ...rest] = argv;
  if (mode !== "full" && mode !== "changed") {
    throw new MutateUnreadable(`the mode must be full or changed, not ${JSON.stringify(mode)}`);
  }
  const options = { mode, base: null, config: DEFAULT_CONFIG };
  for (let i = 0; i < rest.length; i += 2) {
    const flag = rest[i];
    const value = rest[i + 1];
    if (flag !== "--base" && flag !== "--config") {
      throw new MutateUnreadable(`unknown argument ${JSON.stringify(flag)}`);
    }
    if (value === undefined || value.startsWith("--")) {
      throw new MutateUnreadable(`${flag} needs a value`);
    }
    if (flag === "--base") options.base = value;
    else options.config = value;
  }
  if (mode === "changed" && options.base === null) {
    throw new MutateUnreadable(
      "changed needs --base <ref>, the ref the change is measured against",
    );
  }
  if (mode === "full" && options.base !== null) {
    throw new MutateUnreadable("full takes no --base: it mutates everything the config names");
  }
  return options;
}

/**
 * Pick the changed files a config mutates: each must match one of its patterns and none of its
 * `!` patterns. Patterns and the result are relative to the working directory, as Stryker reads
 * them; a changed file outside it is never picked.
 *
 * @param {object} input The inputs.
 * @param {Iterable<string>} input.changed Changed files, relative to the repository root.
 * @param {string} input.root The repository root.
 * @param {string} input.cwd The directory Stryker runs in.
 * @param {readonly string[]} input.patterns The config's `mutate` patterns.
 * @returns {string[]} The files to mutate, sorted.
 */
export function selectChangedFiles({ changed, root, cwd, patterns }) {
  const include = patterns.filter((p) => !p.startsWith("!"));
  const exclude = patterns.filter((p) => p.startsWith("!")).map((p) => p.slice(1));
  const picked = [];
  for (const file of changed) {
    const path = relative(cwd, resolve(root, file)).split(sep).join("/");
    if (path.startsWith("../")) continue;
    if (!include.some((p) => matchesGlob(path, p))) continue;
    if (exclude.some((p) => matchesGlob(path, p))) continue;
    picked.push(path);
  }
  return picked.sort();
}

/**
 * Read the shard a full run mutates from the value of {@link SHARD_VARIABLE}.
 *
 * @param {string | undefined} value `<k>/<n>`, two whole numbers with 1 <= k <= n.
 * @returns {{ k: number, n: number } | null} The shard, or null when the value is unset or empty.
 */
export function parseShard(value) {
  if (value === undefined || value === "") return null;
  const match = /^(\d+)\/(\d+)$/.exec(value);
  const k = match === null ? 0 : Number(match[1]);
  const n = match === null ? 0 : Number(match[2]);
  if (k < 1 || k > n) {
    throw new MutateUnreadable(
      `${SHARD_VARIABLE} must be <k>/<n>, two whole numbers with 1 <= k <= n, not ${JSON.stringify(value)}`,
    );
  }
  return { k, n };
}

/**
 * 32-bit FNV-1a over the UTF-8 bytes of a text: the hash a file's shard is read from.
 *
 * @param {string} text The text, here a path relative to the working directory with forward slashes.
 * @returns {number} The hash, an unsigned 32-bit integer.
 */
export function fnv1a32(text) {
  let hash = 0x811c9dc5;
  // Buffer.from encodes a string as UTF-8 when it is given no encoding.
  for (const byte of Buffer.from(text)) {
    hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  }
  return hash;
}

/**
 * The files of one shard: those whose {@link fnv1a32} hash mod `n` is `k - 1`. Over the shards
 * 1 to `n`, every file is in exactly one.
 *
 * @param {readonly string[]} files Paths relative to the working directory, with forward slashes.
 * @param {{ k: number, n: number }} shard The shard.
 * @returns {string[]} The shard's files, in their given order.
 */
export function filesInShard(files, { k, n }) {
  return files.filter((file) => fnv1a32(file) % n === k - 1);
}

/**
 * List the files under the working directory that a config's `mutate` patterns name, picked by the
 * same rule as {@link selectChangedFiles}. It never enters a `node_modules` or `.git` directory, or
 * Stryker's temp directory.
 *
 * @param {object} input The inputs.
 * @param {string} input.cwd The directory Stryker runs in.
 * @param {readonly string[]} input.patterns The config's `mutate` patterns.
 * @param {string} [input.tempDirName] The config's `tempDirName`, relative to `cwd`.
 * @returns {string[]} The files, relative to `cwd` with forward slashes, sorted.
 */
export function expandMutate({ cwd, patterns, tempDirName = ".stryker-tmp" }) {
  const root = resolve(cwd);
  const temp = resolve(root, tempDirName);
  const found = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isFile()) found.push(relative(root, path));
      else if (
        entry.isDirectory() &&
        entry.name !== "node_modules" &&
        entry.name !== ".git" &&
        path !== temp
      ) {
        walk(path);
      }
    }
  };
  walk(root);
  return selectChangedFiles({ changed: found, root, cwd: root, patterns });
}

/**
 * Where a full run writes its JSON report: the config's `jsonReporter.fileName`, or Stryker's own
 * default, which is also this package's.
 *
 * @param {Record<string, any>} config The loaded Stryker config.
 * @returns {string} The path, relative to the working directory.
 */
export function fullReportPath(config) {
  const full = config.jsonReporter?.fileName;
  return typeof full === "string" ? full : FULL_REPORT;
}

/**
 * Where a changed run writes its report: `changed.json` beside the full report.
 *
 * @param {Record<string, any>} config The loaded Stryker config.
 * @returns {string} The path, relative to the working directory.
 */
export function changedReportPath(config) {
  return join(dirname(fullReportPath(config)), "changed.json");
}

/**
 * Where a sharded full run writes its report: `shard-<k>-of-<n>.json` beside the full report.
 *
 * @param {Record<string, any>} config The loaded Stryker config.
 * @param {{ k: number, n: number }} shard The shard.
 * @returns {string} The path, relative to the working directory.
 */
export function shardReportPath(config, { k, n }) {
  return join(dirname(fullReportPath(config)), `shard-${k}-of-${n}.json`);
}

/**
 * An empty report in the mutation-testing-report-schema shape: no file, no mutant.
 *
 * @param {string} projectRoot The directory the run would have run in.
 * @returns {string} The JSON text.
 */
export function emptyReport(projectRoot) {
  return `${JSON.stringify({
    schemaVersion: "2",
    thresholds: { high: 100, low: 90 },
    projectRoot,
    files: {},
  })}\n`;
}

/**
 * Load a Stryker config module and return its default export.
 *
 * @param {string} path The config file, absolute.
 * @returns {Promise<Record<string, any>>} The config.
 */
export async function loadConfig(path) {
  let mod;
  try {
    mod = await import(pathToFileURL(path).href);
  } catch (cause) {
    throw new MutateUnreadable(`the Stryker config ${path} could not be loaded: ${cause.message}`);
  }
  const config = mod.default;
  if (typeof config !== "object" || config === null || !Array.isArray(config.mutate)) {
    throw new MutateUnreadable(`the Stryker config ${path} exports no config with a mutate list`);
  }
  return config;
}

/**
 * Load the change reader from @cosyte/script-utils, the optional peer dependency a changed run needs.
 *
 * @param {(specifier: string) => Promise<any>} [load] Imports a module; replaced in tests.
 * @returns {Promise<(opts: { base: string, cwd?: string }) => { root: string, files: Map<string, Set<number>> }>}
 *   Its `readChanges`.
 */
export async function loadChangeReader(load = (specifier) => import(specifier)) {
  try {
    const { readChanges } = await load("@cosyte/script-utils/changes");
    return readChanges;
  } catch (cause) {
    throw new MutateUnreadable(
      "a changed run reads what a change touched with @cosyte/script-utils, an optional peer " +
        `dependency of @cosyte/vitest-config; install it beside this package (${cause.message})`,
    );
  }
}

/**
 * A logger that drops everything, for the instrumenter, whose own lines would only repeat ours.
 * `isDebugEnabled` returns undefined, which the instrumenter reads as false.
 */
const SILENT = Object.freeze({
  debug() {},
  info() {},
  warn() {},
  isDebugEnabled() {},
});

/**
 * Load Stryker's instrumenter, the module Stryker itself finds mutants with, from beside the
 * installed @stryker-mutator/core, so the two are always the same version. It is a dependency of
 * that package, not of this one, so it is resolved from there.
 *
 * @param {(specifier: string) => string} [resolveCore] Resolves @stryker-mutator/core to a module
 *   URL; replaced in tests.
 * @returns {Promise<(files: { name: string, content: string }[], mutator?: Record<string, unknown>) => Promise<{ fileName: string }[]>>}
 *   Finds the mutants in the files, each named by its absolute path, under the config's `mutator`
 *   options. An excluded mutator's mutants are still found, as Stryker finds them: ignored.
 */
export async function loadMutantFinder(
  resolveCore = (specifier) => import.meta.resolve(specifier),
) {
  let Instrumenter;
  try {
    const path = createRequire(resolveCore("@stryker-mutator/core")).resolve(
      "@stryker-mutator/instrumenter",
    );
    ({ Instrumenter } = await import(pathToFileURL(path).href));
  } catch (cause) {
    throw new MutateUnreadable(
      "a changed run finds mutants with the instrumenter of @stryker-mutator/core, which could " +
        `not be loaded (${cause.message})`,
    );
  }
  return async (files, mutator) => {
    // Stryker's own defaults, under the config's `mutator` options, as Stryker passes them.
    const options = {
      ignorers: [],
      plugins: null,
      // Stryker disable next-line ArrayDeclaration: no mutator is named "Stryker was here", so excluding it changes nothing
      excludedMutations: [],
      ...mutator,
    };
    const input = files.map(({ name, content }) => ({ name, content, mutate: true }));
    const { mutants } = await new Instrumenter(SILENT).instrument(input, options);
    return mutants;
  };
}

/**
 * Read the changed files a run would mutate and find their mutants.
 *
 * @param {object} input The inputs.
 * @param {string} input.cwd The directory Stryker runs in.
 * @param {readonly string[]} input.files The files, relative to `cwd`.
 * @param {Record<string, unknown>} [input.mutator] The config's `mutator` options.
 * @param {Awaited<ReturnType<typeof loadMutantFinder>>} input.find Finds the mutants.
 * @returns {Promise<{ fileName: string }[]>} The mutants.
 */
async function findChangedMutants({ cwd, files, mutator, find }) {
  const read = files.map((file) => {
    const name = resolve(cwd, file);
    try {
      return { name, content: readFileSync(name, "utf8") };
    } catch (cause) {
      throw new MutateUnreadable(`the changed file ${file} could not be read: ${cause.message}`);
    }
  });
  return await find(read, mutator);
}

/**
 * @typedef {{ start: { line: number, column: number }, end: { line: number, column: number } }} MutantSpan
 *   A mutant's location as Stryker's instrumenter gives it: lines and columns from 0.
 */

/**
 * The changed lines as runs of consecutive lines, in order: `[3, 5]` for lines 3, 4 and 5.
 *
 * @param {ReadonlySet<number>} lines Line numbers, from 1.
 * @returns {[number, number][]} The first and last line of each run.
 */
export function lineRuns(lines) {
  const runs = [];
  for (const n of [...lines].sort((a, b) => a - b)) {
    const last = runs[runs.length - 1];
    if (last !== undefined && n === last[1] + 1) last[1] = n;
    else runs.push([n, n]);
  }
  return runs;
}

/**
 * Changed lines as a reader takes them in: runs of lines joined, `3-5, 9`.
 *
 * @param {ReadonlySet<number>} lines Line numbers, from 1.
 * @returns {string} The runs, empty for no line.
 */
export function describeLines(lines) {
  return lineRuns(lines)
    .map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`))
    .join(", ");
}

/**
 * Plan a changed run over the changed lines of each file: one Stryker mutation range per run of
 * changed lines (`file:3-5`), and a line for each file saying what it holds. Stryker mutates what
 * lies wholly inside a range, so a mutant that spans a changed line and an unchanged one (a
 * function's body around an edited statement) is not mutated; each file's line counts them.
 *
 * @param {object} input The inputs.
 * @param {string} input.cwd The directory Stryker runs in.
 * @param {readonly string[]} input.files The changed files to mutate, relative to `cwd`.
 * @param {(file: string) => ReadonlySet<number>} input.linesOf A file's changed lines.
 * @param {readonly { fileName: string, location: MutantSpan }[]} input.mutants The mutants found in
 *   the files, each with its absolute file name.
 * @returns {{ mutate: string[], generated: number, total: number, notes: string[] }} The `mutate`
 *   patterns, how many mutants they hold of how many in the files, and one note per file.
 */
export function planChangedLines({ cwd, files, linesOf, mutants }) {
  const plan = { mutate: [], generated: 0, total: 0, notes: [] };
  for (const file of files) {
    const name = resolve(cwd, file);
    const spans = mutants.filter((m) => m.fileName === name).map((m) => m.location);
    const lines = linesOf(file);
    const where =
      lines.size === 0
        ? `${file}, no added or changed line`
        : `${file}, changed ${lines.size === 1 ? "line" : "lines"} ${describeLines(lines)}`;
    plan.total += spans.length;
    if (!/^[\w./-]+$/.test(file)) {
      plan.mutate.push(file);
      plan.generated += spans.length;
      plan.notes.push(
        `${where}: all ${spans.length} mutant(s), the whole file, as its path holds a character a glob reads`,
      );
      continue;
    }
    const runs = lineRuns(lines);
    // Spans count lines from 0; runs from 1.
    const inside = ({ start, end }) =>
      runs.some(([a, b]) => start.line + 1 >= a && end.line + 1 <= b);
    const touches = ({ start, end }) => [...lines].some((n) => n > start.line && n <= end.line + 1);
    const held = spans.filter(inside).length;
    const across = spans.filter((s) => touches(s) && !inside(s)).length;
    plan.mutate.push(...runs.map(([a, b]) => `${file}:${a}-${b}`));
    plan.generated += held;
    plan.notes.push(
      `${where}: ${held} of ${spans.length} mutant(s)` +
        (across === 0 ? "" : `, and ${across} more that reach past the changed lines, not mutated`),
    );
  }
  return plan;
}

/**
 * Start StrykerJS with these options and wait for it to finish.
 *
 * @param {Record<string, unknown>} options Stryker options; `configFile` names the config, and
 *   the rest override it.
 * @returns {Promise<void>} Resolves when the run finishes.
 */
export async function runStryker(options) {
  const { Stryker } = await import("@stryker-mutator/core");
  await new Stryker(options).runMutationTest();
}

/**
 * The full run, whole or one shard of it, with Stryker's incremental results or without.
 *
 * @param {object} opts Options.
 * @param {string} opts.cwd The directory Stryker runs in.
 * @param {Record<string, string | undefined>} opts.env Where the two variables are read.
 * @param {(text: string) => void} opts.out Writes to stdout.
 * @param {typeof runStryker} opts.stryker Starts Stryker.
 * @param {string} opts.configFile The config file, absolute.
 * @param {Record<string, any>} opts.config The loaded config.
 * @param {string} opts.name The config file as the command line named it.
 * @returns {Promise<number>} The exit code.
 */
async function runFull({ cwd, env, out, stryker, configFile, config, name }) {
  const shard = parseShard(env[SHARD_VARIABLE]);
  const incrementalFile = env[INCREMENTAL_VARIABLE];
  const incremental =
    incrementalFile === undefined || incrementalFile === ""
      ? {}
      : { incremental: true, incrementalFile: resolve(cwd, incrementalFile) };
  const sayIncremental = () => {
    if (incrementalFile)
      out(`cosyte-mutate: incremental results read from and written to ${incrementalFile}\n`);
  };
  if (shard === null) {
    // A report left from an earlier run must not outlive a run that failed.
    rmSync(resolve(cwd, fullReportPath(config)), { force: true });
    out(`cosyte-mutate: mutating everything ${name} names\n`);
    sayIncremental();
    await stryker({ configFile, ...incremental });
    return 0;
  }
  const report = shardReportPath(config, shard);
  rmSync(resolve(cwd, report), { force: true });
  const all = expandMutate({ cwd, patterns: config.mutate, tempDirName: config.tempDirName });
  const files = filesInShard(all, shard);
  const which = `shard ${shard.k} of ${shard.n}`;
  if (files.length === 0) {
    mkdirSync(dirname(resolve(cwd, report)), { recursive: true });
    writeFileSync(resolve(cwd, report), emptyReport(cwd));
    out(
      `cosyte-mutate: ${which} holds none of the ${all.length} file(s) ${name} names; nothing to mutate. Wrote an empty ${report}.\n`,
    );
    return 0;
  }
  out(
    `cosyte-mutate: ${which}: mutating ${files.length} of the ${all.length} file(s) ${name} names:\n`,
  );
  for (const file of files) out(`  ${file}\n`);
  sayIncremental();
  await stryker({
    configFile,
    mutate: files,
    jsonReporter: { fileName: report },
    htmlReporter: { fileName: htmlReportFor(report) },
    ...incremental,
  });
  return 0;
}

/**
 * Run `cosyte-mutate`.
 *
 * @param {object} opts Options.
 * @param {string[]} opts.argv The arguments after the bin's name.
 * @param {string} opts.cwd The directory Stryker runs in.
 * @param {Record<string, string | undefined>} [opts.env] Where a full run reads
 *   {@link SHARD_VARIABLE} and {@link INCREMENTAL_VARIABLE}; the process's environment when left out.
 * @param {(text: string) => void} opts.out Writes to stdout.
 * @param {(text: string) => void} opts.err Writes to stderr.
 * @param {(opts: { base: string, cwd: string }) => { root: string, files: Map<string, Set<number>> }} [opts.changes]
 *   Reads what a change touched; replaced in tests. Left out, a changed run loads it from
 *   @cosyte/script-utils.
 * @param {Awaited<ReturnType<typeof loadMutantFinder>>} [opts.findMutants] Finds the mutants in
 *   the changed files; replaced in tests. Left out, a changed run loads Stryker's instrumenter.
 * @param {typeof runStryker} [opts.stryker] Starts Stryker; replaced in tests.
 * @returns {Promise<number>} The exit code.
 */
export async function runMutate({
  argv,
  cwd,
  env = process.env,
  out,
  err,
  changes,
  findMutants,
  stryker = runStryker,
}) {
  if (argv.includes("--help") || argv.includes("-h")) {
    out(HELP);
    return 0;
  }
  try {
    const options = parseMutateArgs(argv);
    const configFile = resolve(cwd, options.config);
    const config = await loadConfig(configFile);
    if (options.mode === "full") {
      return await runFull({ cwd, env, out, stryker, configFile, config, name: options.config });
    }
    const readChanges = changes ?? (await loadChangeReader());
    const change = readChanges({ base: options.base, cwd });
    const files = selectChangedFiles({
      changed: change.files.keys(),
      root: change.root,
      cwd,
      patterns: config.mutate,
    });
    const report = changedReportPath(config);
    rmSync(resolve(cwd, report), { force: true });
    if (files.length === 0) {
      mkdirSync(dirname(resolve(cwd, report)), { recursive: true });
      writeFileSync(resolve(cwd, report), emptyReport(cwd));
      out(
        `cosyte-mutate: no changed source file against ${options.base}; nothing to mutate. Wrote an empty ${report}.\n`,
      );
      return 0;
    }
    const mutants = await findChangedMutants({
      cwd,
      files,
      mutator: config.mutator,
      find: findMutants ?? (await loadMutantFinder()),
    });
    // The change names files from the repository root; the run names them from its directory.
    const lines = new Map(
      [...change.files].map(([file, set]) => [
        relative(cwd, resolve(change.root, file)).split(sep).join("/"),
        set,
      ]),
    );
    const plan = planChangedLines({ cwd, files, linesOf: (file) => lines.get(file), mutants });
    if (plan.generated === 0) {
      mkdirSync(dirname(resolve(cwd, report)), { recursive: true });
      writeFileSync(resolve(cwd, report), emptyReport(cwd));
      out(
        `cosyte-mutate: no mutants were generated: no mutant in the ${files.length} changed source file(s) against ${options.base} lies wholly on changed lines (a change to types, comments or deleted lines only, for example):\n`,
      );
      for (const note of plan.notes) out(`  ${note}\n`);
      out(`cosyte-mutate: nothing to mutate. Wrote an empty ${report}.\n`);
      return 0;
    }
    out(
      `cosyte-mutate: mutating the changed lines of ${files.length} changed file(s) against ${options.base}: ${plan.generated} of the ${plan.total} mutant(s) in them, those wholly on changed lines:\n`,
    );
    for (const note of plan.notes) out(`  ${note}\n`);
    await stryker({
      configFile,
      mutate: plan.mutate,
      jsonReporter: { fileName: report },
      htmlReporter: { fileName: htmlReportFor(report) },
    });
    return 0;
  } catch (error) {
    // The change reader's own refusal is known by name: its class lives in the optional peer.
    const known = error instanceof MutateUnreadable || error?.name === "ChangesUnreadable";
    err(`cosyte-mutate: could not run: ${known ? error.message : String(error?.stack ?? error)}\n`);
    return 2;
  }
}

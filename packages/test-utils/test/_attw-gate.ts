/**
 * What the `attw-gate*.test.ts` files share: how they run the gate and the bare CLI, how they build
 * a counterfactual copy of the gate, and the fixture packages every one of them reads.
 *
 * The suite is several files so that Vitest runs them side by side: every case starts a real `attw`
 * and a real `npm pack`, and one file ran them all one after another. `attw-gate.test.ts` says what
 * each block pins and which file holds it.
 *
 * Importing this module registers the hooks that write the fixtures and remove them. Vitest loads it
 * afresh for each test file, so each file has a temp directory of its own and no two share a tree.
 */

import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll } from "vitest";

export const PKG_ROOT = process.cwd();
export const WRAPPER = join(PKG_ROOT, "scripts", "attw.mjs");
export const ATTW_BIN = join(PKG_ROOT, "node_modules", ".bin", "attw");
/**
 * THE GATE ITSELF, which is no longer inside `scripts/attw.mjs`.
 *
 * That file is now a CALLER of `@cosyte/script-utils/attw`, three lines long; the nets, the field
 * set and the disclosure live in the shared body, which every `@cosyte/*` repo consumes rather than
 * copies. Everything below that RUNS the gate still runs it through the wrapper, unchanged, because
 * that is what `pnpm attw` runs. What changed is where the cases that READ the gate's source look:
 * the counterfactual slices and the known-unread disclosure are derived from this path.
 *
 * Resolved through node rather than written as `../script-utils/attw.js`, so it is the file this
 * package's own dependency resolution reaches. A relative path would keep passing if the dependency
 * were removed.
 */
export const CANONICAL = createRequire(join(PKG_ROOT, "package.json")).resolve(
  "@cosyte/script-utils/attw",
);
/**
 * The real attw CLI ENTRY POINT, as a file rather than as the `.bin` shim.
 *
 * The counterfactual trees below spawn node against this path directly. `bin` is read off the
 * manifest because the package's `exports` map does not expose the entry point.
 */
const ATTW_ENTRY = (() => {
  const require = createRequire(join(PKG_ROOT, "package.json"));
  const manifestPath = require.resolve("@arethetypeswrong/cli/package.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { bin: { attw: string } };
  return join(manifestPath, "..", manifest.bin.attw);
})();
export const UNTYPED = "This package does not contain types.";
/**
 * THE WRAPPER'S OWN untyped verdict, which is what net 2 now produces. It is a
 * different string from `UNTYPED` on purpose: the gate forces `--format json`, in
 * which attw renders no prose at all, so the sentence above is the BARE CLI's
 * behaviour and this one is the GATE's. Cases that mean "the gate got to analyse
 * the pack" assert this; cases that mean "attw itself said so" assert `UNTYPED`.
 */
export const GATE_UNTYPED = "analysed this package as UNTYPED";
export const OFFLINE = ["--no-definitely-typed"];
// Each case shells out to `attw --pack`, which runs a real `npm pack`; two of those
// in one test comfortably exceeds this suite's default timeout.
export const SPAWN_TIMEOUT = 120_000;

// The npm config that decides whether and where a nested `npm pack` writes its
// tarball, in every spelling npm honours. See "the environment a nested npm pack
// must not inherit" below for why this suite strips it, and what it plants back.
const PACK_PLACEMENT_CONFIG = /^npm_config_(dry[_-]run|pack[_-]destination)$/i;

interface RunResult {
  code: number;
  out: string;
  /**
   * stdout ALONE. `out` folds stderr in because most cases here only ask "did this
   * sentence appear anywhere", but a case that PARSES a subprocess's output must
   * not read a warning line as part of the document. npm writes its warnings to
   * stderr and its `--json` report to stdout.
   */
  stdout: string;
}

export function run(
  bin: string,
  args: string[],
  cwd: string,
  extraEnv: Record<string, string> = {},
): RunResult {
  // THIS SUITE SHELLS OUT TO `attw --pack`, WHICH RUNS A REAL `npm pack`, AND IT IS
  // ITSELF RUN FROM `prepublishOnly`. Under `pnpm publish --dry-run` that means the
  // vitest process inherits `npm_config_dry_run=true`, which makes every one of
  // those packs write nothing and every case here die on ENOENT. Stripping it here
  // is not hiding the defect: the cases below plant it back deliberately, on both
  // the bare CLI (where it still breaks, which is the counterfactual) and on the
  // wrapper (where it must not, which is the pin).
  const base = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !PACK_PLACEMENT_CONFIG.test(key)),
  );
  const r = spawnSync(bin, args, {
    cwd,
    encoding: "utf8",
    timeout: 100_000,
    env: { ...base, ...extraEnv },
  });
  return {
    code: r.status ?? -1,
    out: `${r.stdout ?? ""}${r.stderr ?? ""}`,
    stdout: r.stdout ?? "",
  };
}

/**
 * A gate built from a MODIFIED COPY of the shared body, runnable exactly like the shipped wrapper.
 *
 * THE RED-BEFORE HALF OF THIS SUITE IS DERIVED FROM THE SHIPPED SOURCE, NEVER PASTED BESIDE IT, and
 * that is unchanged by the consolidation: `slice` cuts a marked block out of the real body, so a
 * counterfactual cannot drift away from the thing it is the counterfactual for, and if a marker
 * stops matching the case reds instead of silently testing the shipped gate.
 *
 * WHAT DID CHANGE IS WHERE THE CALLER IMPORTS FROM. The shipped wrapper imports the body by the
 * specifier a consumer writes (`@cosyte/script-utils/attw`), which would resolve to the REAL body
 * and defeat the slice; the generated caller here imports the sliced copy by relative path instead.
 * It hands the gate its own `import.meta.url`, exactly as the shipped one does, so the binary
 * resolution under test is the same: `../node_modules/.bin/attw` from the caller.
 *
 * THE BINARY IS REACHED BY A GENERATED SHIM, AND THAT CLOSES A RESIDUAL THIS SUITE HAD DISCLOSED.
 * The construction used to symlink this package's whole `node_modules` into the temp tree, which
 * was better than symlinking the one bin and was still box-dependent: pnpm's `.bin/attw` is a shell
 * script that reaches the store through `$basedir/../../../..`, `dirname` and Node both collapse
 * `..` LEXICALLY, and a temp tree sits at a different depth than
 * `packages/test-utils/node_modules/.bin`, so the relative reach lands somewhere with no store
 * under it. The comment here disclosed that as open ("a fresh clone plus a stock `pnpm install`
 * reds these cases, ON THE BASE COMMIT TOO") and named the fix as its own item: reach `attw`
 * without depending on the shim's relative reach at all. That is what this does, with the same
 * generated shim `test/attw-scaffold.test.ts` already uses for the scaffolded tree: an absolute
 * path to the real CLI entry point, resolved through this package's own dependency tree.
 *
 * MEASURED ON THIS BOX BEFORE CHANGING IT, so the change is not a guess about which failure it
 * fixes: the PRE-CONSOLIDATION 1500-line wrapper, copied into a symlinked temp tree exactly the way
 * this suite used to build one, dies with MODULE_NOT_FOUND on
 * `<tmpdir-two-levels-up>/node_modules/.pnpm/@arethetypeswrong+cli@0.18.4/...` before `attw` runs.
 * Every counterfactual case in this file reds that way and none of them is about the gate.
 */
export function counterfactual(
  label: string,
  slice: (src: string) => string,
): { caller: string; root: string } {
  const root = mkdtempSync(join(tmpdir(), `attw-gate-${label}-`));
  mkdirSync(join(root, "scripts"), { recursive: true });
  const binDir = join(root, "node_modules", ".bin");
  mkdirSync(binDir, { recursive: true });
  const shim = join(binDir, "attw");
  writeFileSync(
    shim,
    `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(ATTW_ENTRY)} "$@"\n`,
  );
  chmodSync(shim, 0o755);
  writeFileSync(join(root, "attw-body.js"), slice(readFileSync(CANONICAL, "utf8")));
  const caller = join(root, "scripts", "attw.mjs");
  writeFileSync(
    caller,
    [
      'import { runAttwGate } from "../attw-body.js";',
      "",
      "process.exitCode = runAttwGate({ callerUrl: import.meta.url });",
      "",
    ].join("\n"),
  );
  return { caller, root };
}

export const runAttw = (cwd: string, extraEnv: Record<string, string> = {}): RunResult =>
  run(ATTW_BIN, ["--pack", ".", ...OFFLINE], cwd, extraEnv);
export const runWrapper = (
  cwd: string,
  args: string[] = OFFLINE,
  extraEnv: Record<string, string> = {},
): RunResult => run(process.execPath, [WRAPPER, ...args], cwd, extraEnv);

export let root: string;

/** A package whose declaration file exists on disk but is left out of `files`. */
export let typesNotPacked: string;
/** A package whose `package.json` points at a `dist/` that was never built. */
export let noBuild: string;
/** A well-formed dual ESM/CJS package: the negative control. */
export let wellFormed: string;
/** A package with a real attw problem: `require` resolves to ESM. */
export let attwFails: string;
/** Declarations present, JS entry point missing. attw itself is green on this. */
export let jsMissing: string;

export function writePkg(
  dir: string,
  pkg: Record<string, unknown>,
  files: Record<string, string>,
): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify(pkg, null, 2));
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "attw-gate-"));

  typesNotPacked = join(root, "types-not-packed");
  writePkg(
    typesNotPacked,
    {
      name: "attw-gate-fixture-unpacked",
      version: "1.0.0",
      main: "./index.js",
      types: "./index.d.ts",
      files: ["index.js"],
    },
    { "index.js": "module.exports = {};\n", "index.d.ts": "export declare const a: number;\n" },
  );

  noBuild = join(root, "no-build");
  writePkg(
    noBuild,
    {
      name: "attw-gate-fixture-nobuild",
      version: "1.0.0",
      type: "module",
      exports: { ".": { types: "./dist/index.d.ts", default: "./dist/index.js" } },
      files: ["dist"],
    },
    {},
  );

  wellFormed = join(root, "well-formed");
  writePkg(
    wellFormed,
    {
      name: "attw-gate-fixture-wellformed",
      version: "1.0.0",
      type: "module",
      exports: {
        ".": {
          import: { types: "./index.d.ts", default: "./index.js" },
          require: { types: "./index.d.cts", default: "./index.cjs" },
        },
      },
      files: ["index.js", "index.d.ts", "index.cjs", "index.d.cts"],
    },
    {
      "index.js": "export const a = 1;\n",
      "index.d.ts": "export declare const a: number;\n",
      "index.cjs": "module.exports.a = 1;\n",
      "index.d.cts": "export declare const a: number;\n",
    },
  );

  // ESM-only, with no `require` condition: attw's strict profile reports
  // CJSResolvesToESM and exits non-zero of its own accord.
  attwFails = join(root, "attw-fails");
  writePkg(
    attwFails,
    {
      name: "attw-gate-fixture-problem",
      version: "1.0.0",
      type: "module",
      exports: { ".": { types: "./index.d.ts", default: "./index.js" } },
      files: ["index.js", "index.d.ts"],
    },
    { "index.js": "export const a = 1;\n", "index.d.ts": "export declare const a: number;\n" },
  );

  jsMissing = join(root, "js-missing");
  writePkg(
    jsMissing,
    {
      name: "attw-gate-fixture-jsmissing",
      version: "1.0.0",
      main: "./dist/index.js",
      types: "./index.d.ts",
      files: ["index.d.ts"],
    },
    { "index.d.ts": "export declare const a: number;\n" },
  );
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

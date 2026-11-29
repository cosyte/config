/**
 * A scaffolded parser's own tests pass on macOS and on Windows, not only on Linux.
 *
 * Two hosts broke the emitted suite, each for a reason a Linux run never sees:
 *
 *   - macOS. `os.tmpdir()` is reached through the `/var` symbolic link. The shared PHI-scan engine
 *     refuses any path that is or passes through a link, so the emitted
 *     `test/scripts/phi-scan.test.ts` failed every case that scans a temp file. The fix belongs in
 *     the test, which resolves its temp directory first: the engine's refusal stays as it is.
 *   - Windows. The entry under `node_modules/.bin` is a `.cmd` shim, and Node starts one only
 *     through a shell, so a spawn of `node_modules/.bin/tsx` or of a bare `pnpm` failed with
 *     `ENOENT`.
 *
 * The emitted `phi-scan.test.ts` is RUN here, under vitest, in a real scaffold: once with
 * `TMPDIR` set to a symbolic link, as macOS hands it out, and once with no `node_modules/.bin` at
 * all, which is what a spawn of a `.cmd` shim with no shell meets on Windows (nothing it can start
 * at that path). The `pnpm build` in the emitted `docs-content.test.ts` needs a full build and a
 * Windows host to run for real, so its spawn options are read from the emitted source instead.
 *
 * WHAT IS PLANTED. `@cosyte/script-utils` is copied in from this working tree, so the engine graded
 * is the one this branch carries. `vitest` and `@cosyte/tsconfig` are linked from this repository's
 * install. `tsx` is not a dependency here, so a stand-in package declares the `tsx` bin and runs the
 * scanner with Node's own type stripping, the same stand-in `test/phi-scan-scaffold.test.ts` uses.
 * The case that keeps `node_modules/.bin` gets the POSIX shim pnpm writes on Linux.
 *
 * Every value in the emitted tree is synthetic.
 *
 * SECURITY: every subprocess call uses spawnSync with array args. No exec, no shell form.
 */

import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

const REPO_ROOT = process.cwd();
const SCAFFOLDER = join(REPO_ROOT, "scripts", "scaffold-parser.mjs");
const SHARED_PACKAGE = join(REPO_ROOT, "packages", "script-utils");
/** A scaffold plus a vitest run of the emitted suite are well past the default timeout. */
const TIMEOUT = 180_000;

/** The stand-in for the `tsx` bin: Node with type stripping, which needs the flag before 23. */
const TSX_STAND_IN = `import { spawnSync } from "node:child_process";
const strip = Number(process.versions.node.split(".")[0]) >= 23 ? [] : ["--experimental-strip-types"];
const r = spawnSync(process.execPath, [...strip, ...process.argv.slice(2)], { stdio: "inherit" });
process.exit(r.status ?? 1);
`;

let root: string;
let repo: string;
let vitestBin: string;
let vitestConfig: string;
/** A real directory, and a symbolic link to it: a temp directory as macOS hands one out. */
let linkedTmp: string;

/** The directory of the package `name` as this repository resolves it, through any link. */
function installed(name: string): string {
  return realpathSync(join(REPO_ROOT, "node_modules", name));
}

/** Run the emitted `test/scripts/phi-scan.test.ts` under vitest in the emitted repository. */
function runEmittedPhiScanTest(env: NodeJS.ProcessEnv): { code: number | null; output: string } {
  const r = spawnSync(
    process.execPath,
    [vitestBin, "run", "--config", vitestConfig, "--root", repo],
    { cwd: repo, encoding: "utf8", timeout: TIMEOUT, env: { ...process.env, ...env } },
  );
  // CI forces color, so the summary line is read with its escape codes taken out.
  const output = stripVTControlCharacters(`${r.stdout ?? ""}${r.stderr ?? ""}`);
  return { code: r.status, output };
}

/** The POSIX `node_modules/.bin/tsx` shim, as pnpm writes it on Linux and macOS. */
const binDir = (): string => join(repo, "node_modules", ".bin");

function writePosixShim(): void {
  mkdirSync(binDir(), { recursive: true });
  const shim = join(binDir(), "tsx");
  writeFileSync(shim, '#!/bin/sh\nexec node "$(dirname "$0")/../tsx/cli.mjs" "$@"\n');
  chmodSync(shim, 0o755);
}

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "scaffold-portable-tests-")));
  const scaffold = spawnSync(process.execPath, [SCAFFOLDER, "probe", "--out", root], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    timeout: TIMEOUT,
  });
  if (scaffold.status !== 0) throw new Error(`the scaffolder failed:\n${scaffold.stderr ?? ""}`);
  repo = join(root, "probe");

  const modules = join(repo, "node_modules");
  mkdirSync(join(modules, "@cosyte"), { recursive: true });
  cpSync(SHARED_PACKAGE, join(modules, "@cosyte", "script-utils"), {
    recursive: true,
    filter: (src) => !src.includes("node_modules"),
  });
  symlinkSync(installed("vitest"), join(modules, "vitest"), "junction");
  symlinkSync(join(REPO_ROOT, "packages", "tsconfig"), join(modules, "@cosyte", "tsconfig"));
  const tsx = join(modules, "tsx");
  mkdirSync(tsx);
  writeFileSync(
    join(tsx, "package.json"),
    `${JSON.stringify({ name: "tsx", version: "0.0.0", type: "module", bin: "./cli.mjs" })}\n`,
  );
  writeFileSync(join(tsx, "cli.mjs"), TSX_STAND_IN);

  const manifest = JSON.parse(readFileSync(join(installed("vitest"), "package.json"), "utf8")) as {
    bin: Record<string, string>;
  };
  const entry = manifest.bin["vitest"];
  if (entry === undefined) throw new Error("the installed vitest declares no vitest bin");
  vitestBin = join(installed("vitest"), entry);
  // The emitted vitest.config.ts loads the shared configs, which a scaffold has not installed. The
  // file under test needs none of them, so a minimal config outside the repository runs it alone.
  vitestConfig = join(root, "vitest.emitted.config.mjs");
  writeFileSync(
    vitestConfig,
    'export default { test: { include: ["test/scripts/phi-scan.test.ts"] } };\n',
  );

  const real = join(root, "real-tmp");
  mkdirSync(real);
  linkedTmp = join(root, "linked-tmp");
  symlinkSync(real, linkedTmp, "junction");
}, TIMEOUT);

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("the emitted phi-scan test", () => {
  it("passes with a temp directory reached through a symbolic link", { timeout: TIMEOUT }, () => {
    writePosixShim();
    expect(realpathSync(linkedTmp)).not.toBe(linkedTmp);
    const r = runEmittedPhiScanTest({ TMPDIR: linkedTmp, TMP: linkedTmp, TEMP: linkedTmp });
    expect(r.code, r.output).toBe(0);
    expect(r.output).toMatch(/Tests\s+7 passed/);
  });

  it("passes with no node_modules/.bin to start tsx from", { timeout: TIMEOUT }, () => {
    rmSync(binDir(), { recursive: true, force: true });
    expect(existsSync(binDir())).toBe(false);
    const r = runEmittedPhiScanTest({});
    expect(r.code, r.output).toBe(0);
    expect(r.output).toMatch(/Tests\s+7 passed/);
  });

  it(
    "NEGATIVE CONTROL: the engine still refuses a path through a link",
    { timeout: TIMEOUT },
    () => {
      const scanner = join(repo, "scripts", "phi-scan.ts");
      const target = join(linkedTmp, "control.txt");
      writeFileSync(target, "ordinary text\n");
      const r = spawnSync(
        process.execPath,
        [join(repo, "node_modules", "tsx", "cli.mjs"), scanner, target],
        { cwd: repo, encoding: "utf8", timeout: TIMEOUT },
      );
      expect(r.status, `${r.stdout ?? ""}${r.stderr ?? ""}`).toBe(2);
      expect(r.stderr).toContain("symbolic link");
    },
  );
});

describe("the emitted docs-content test", () => {
  it("starts pnpm through a shell on Windows only, where pnpm is a .cmd shim", () => {
    const source = readFileSync(join(repo, "test", "docs-content.test.ts"), "utf8");
    const call = /execFileSync\("pnpm", \["build"\], \{[^}]*\}\)/.exec(source);
    expect(call, "the emitted test no longer builds with pnpm").not.toBeNull();
    expect(call?.[0]).toContain('shell: process.platform === "win32"');
  });

  it("hands the snippet loader a file URL, which Windows needs for a drive-letter path", () => {
    // On Windows the ESM loader reads `D:\...` as a URL whose scheme is `d:` and refuses it.
    const source = readFileSync(join(repo, "test", "docs-content.test.ts"), "utf8");
    expect(source).toContain('import { pathToFileURL } from "node:url";');
    const resolve = /resolve: \(specifier\) =>[^;]*?: undefined/s.exec(source);
    expect(resolve, "the emitted test no longer resolves the package").not.toBeNull();
    expect(resolve?.[0]).toMatch(/pathToFileURL\(\s*join\(root, "dist", "index\.mjs"\)\s*\)\.href/);
  });
});

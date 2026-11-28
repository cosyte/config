/**
 * A scaffolded parser records its export surface with the shared `cosyte-api-surface` bin from
 * `@cosyte/script-utils`, keeps no copy of the check, and is born with records that match a fresh
 * build of its declarations.
 *
 * It runs the real scaffolder and SIMULATES THE INSTALL: `@cosyte/script-utils` is copied in from
 * this repository's working tree, where pnpm would put it, so what is graded is the bin this pull
 * request ships, not the last published one. The build tools are linked from this repository's own
 * install (`typescript`, `@cosyte/tsup-config`, `@cosyte/tsconfig`, and the `fast-check` and
 * `@types/node` the declarations build reads), and the real `tsup` builds with the emitted config.
 * Nothing linked is written to.
 *
 * Every name and value in the emitted tree is synthetic.
 *
 * SECURITY: every subprocess call uses spawnSync with array args. No exec, no shell form.
 */

import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

const REPO_ROOT = process.cwd();
const SCAFFOLDER = join(REPO_ROOT, "scripts", "scaffold-parser.mjs");
const SHARED_PACKAGE = join(REPO_ROOT, "packages", "script-utils");
/** A scaffold, an install plant and a declarations build are well past the default timeout. */
const TIMEOUT = 180_000;

/** The directory of a package as `from` resolves it, found by its manifest beside an entry. */
function packageDir(from: string, name: string): string {
  const require = createRequire(join(from, "package.json"));
  try {
    return dirname(require.resolve(`${name}/package.json`));
  } catch {
    let dir = dirname(require.resolve(name));
    while (!existsSync(join(dir, "package.json"))) dir = dirname(dir);
    return dir;
  }
}

/** The `tsup` bin this repository installs, read from tsup's own `bin` field. */
function tsupBin(): string {
  const dir = packageDir(REPO_ROOT, "tsup");
  const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
    bin: { tsup: string };
  };
  return join(dir, manifest.bin.tsup);
}

let root: string;
let repo: string;
let bin: string;

/** Run the planted bin in the emitted repository. */
function check(args: string[]): { code: number | null; stdout: string; stderr: string } {
  const r = spawnSync(process.execPath, [bin, ...args], {
    cwd: repo,
    encoding: "utf8",
    timeout: TIMEOUT,
  });
  return { code: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "api-surface-scaffold-"));
  const scaffold = spawnSync(process.execPath, [SCAFFOLDER, "probe", "--out", root], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    timeout: TIMEOUT,
  });
  if (scaffold.status !== 0) throw new Error(`the scaffolder failed:\n${scaffold.stderr ?? ""}`);
  repo = join(root, "probe");

  const modules = join(repo, "node_modules");
  const planted = join(modules, "@cosyte", "script-utils");
  cpSync(SHARED_PACKAGE, planted, {
    recursive: true,
    filter: (src) => !src.includes("node_modules"),
  });
  mkdirSync(join(modules, "@types"), { recursive: true });
  const links: [string, string][] = [
    ["typescript", packageDir(REPO_ROOT, "typescript")],
    ["@cosyte/tsup-config", join(REPO_ROOT, "packages", "tsup-config")],
    ["@cosyte/tsconfig", join(REPO_ROOT, "packages", "tsconfig")],
    ["fast-check", packageDir(join(REPO_ROOT, "packages", "test-utils"), "fast-check")],
    ["@types/node", packageDir(join(REPO_ROOT, "packages", "test-utils"), "@types/node")],
  ];
  for (const [name, target] of links) symlinkSync(target, join(modules, name), "junction");

  const manifest = JSON.parse(readFileSync(join(planted, "package.json"), "utf8")) as {
    bin: Record<string, string>;
  };
  const entry = manifest.bin["cosyte-api-surface"];
  if (entry === undefined) throw new Error("the planted package declares no cosyte-api-surface");
  bin = join(planted, entry);

  const build = spawnSync(process.execPath, [tsupBin()], {
    cwd: repo,
    encoding: "utf8",
    timeout: TIMEOUT,
  });
  if (build.status !== 0) {
    throw new Error(`the build failed:\n${build.stdout ?? ""}${build.stderr ?? ""}`);
  }
}, TIMEOUT);

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

const read = (rel: string): string => readFileSync(join(repo, ...rel.split("/")), "utf8");

describe("a scaffolded parser's export-surface check", () => {
  it("runs the shared bin under the shared name, with no copy of the check beside it", () => {
    const manifest = JSON.parse(read("package.json")) as {
      scripts: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    expect(manifest.scripts["api-surface"]).toBe("cosyte-api-surface");
    expect(existsSync(join(repo, "scripts", "api-surface.ts"))).toBe(false);
    // The bin loads the package's own compiler, so the package installs it.
    expect(manifest.devDependencies["typescript"]).toBeDefined();
    const test = read("test/scripts/api-surface.test.ts");
    expect(test).toContain('sharedBin("cosyte-api-surface")');
    expect(test).not.toContain("scripts/api-surface.ts");
  });

  it("is born with records that name the bin and match a fresh build", { timeout: TIMEOUT }, () => {
    expect(read("release/public-api.json")).toContain("`cosyte-api-surface --write`");
    expect(read("release/public-api-arbitraries.json")).toContain(
      "`cosyte-api-surface --entry arbitraries --write`",
    );
    const r = check(["--all"]);
    expect(r.code, r.stdout + r.stderr).toBe(0);
    expect(r.stdout.match(/^OK: public export surface matches /gm)).toHaveLength(2);
  });

  it("NEGATIVE CONTROL: names a drift at exit 1 and rewrites nothing", { timeout: TIMEOUT }, () => {
    const record = JSON.parse(read("release/public-api.json")) as {
      exports: { name: string }[];
    };
    const [dropped, ...kept] = record.exports;
    const copy = join(root, "drifted.json");
    const text = `${JSON.stringify({ ...record, exports: kept, exportCount: kept.length }, null, 2)}\n`;
    writeFileSync(copy, text);
    const r = check(["--inventory", copy]);
    expect(r.code, r.stdout + r.stderr).toBe(1);
    expect(r.stderr).toContain(`added:   ${dropped?.name ?? ""}`);
    expect(readFileSync(copy, "utf8")).toBe(text);
  });

  it("exits 2 with no declarations to read, never 0", { timeout: TIMEOUT }, () => {
    const r = check(["--entry", "arbitraries", "--declarations", join(root, "gone.d.ts")]);
    expect(r.code, r.stdout + r.stderr).toBe(2);
    expect(r.stdout).not.toContain("OK:");
  });
});

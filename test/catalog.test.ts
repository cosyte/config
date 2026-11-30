/**
 * The catalog generator, `scripts/catalog.mjs` (PF1, ST13, ST14), and the committed catalog it
 * writes, `packages/script-utils/catalog.json`.
 *
 * CI checks out config alone, so the full regeneration (`check --root <umbrella>`) cannot run there.
 * What runs here on every `pnpm test`: the committed catalog against the hand-kept tiers file, and
 * the generator against a synthetic umbrella rebuilt from the committed catalog, so a generator that
 * no longer reproduces its own output reds.
 *
 * SECURITY: every subprocess call uses spawnSync with array args. No exec, no shell form.
 */

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { buildCatalog } from "../packages/script-utils/catalog.js";
import {
  CATALOG_PATH,
  NPM_DESCRIPTION_LIMIT,
  TIERS_PATH,
  checkSelf,
  diffCatalogs,
  generate,
  generateFromNpm,
  main,
  npmViewArgs,
  serialize,
  tieredPackages,
} from "../scripts/catalog.mjs";

const SCRIPT = join(import.meta.dirname, "..", "scripts", "catalog.mjs");
const COMMITTED_TEXT = readFileSync(CATALOG_PATH, "utf8");
const committed = (): Record<string, any> => JSON.parse(COMMITTED_TEXT);
const tiers = JSON.parse(readFileSync(TIERS_PATH, "utf8"));

const temporary: string[] = [];
afterEach(() => {
  while (temporary.length > 0) rmSync(temporary.pop() ?? "", { recursive: true, force: true });
});

/** An umbrella of one package.json per catalog record, rebuilt from the committed catalog. */
function umbrella(edit: (manifests: Map<string, Record<string, any>>) => void = () => {}): string {
  const root = mkdtempSync(join(tmpdir(), "catalog-umbrella-"));
  temporary.push(root);
  const catalog = committed();
  const manifests = new Map<string, Record<string, any>>();
  for (const record of [...catalog.libraries, catalog.engine]) {
    manifests.set(record.name, {
      name: record.name,
      version: `${record.line.includes(".") ? record.line : `${record.line}.0`}.0`,
      description: record.description,
      engines: { node: record.engines.node },
      repository: { type: "git", url: `git+${record.repository}.git` },
    });
  }
  edit(manifests);
  for (const [name, manifest] of manifests) {
    const dir = join(root, name.replace(/^@cosyte\//, ""));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "package.json"), JSON.stringify(manifest, null, 2));
  }
  return root;
}

function run(args: string[]): { code: number; out: string } {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
  return { code: r.status ?? -1, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}

describe("the committed catalog", () => {
  it("agrees with the hand-kept tiers file", () => {
    expect(checkSelf(committed(), tiers)).toEqual([]);
    expect(run(["check", "--self"]).code).toBe(0);
  });

  it("names every tiered package, 15 libraries and Pathways", () => {
    expect(tieredPackages(tiers)).toHaveLength(16);
  });

  it("records Pathways as released on npm, and IHE as a standard not on npm", () => {
    const catalog = committed();
    expect(catalog.engine).toMatchObject({
      status: "released",
      onNpm: true,
      npm: "https://www.npmjs.com/package/@cosyte/pathways",
    });
    expect(catalog.engine.description).not.toMatch(/not yet released/);
    const ihe = catalog.libraries.find((l: any) => l.name === "@cosyte/ihe");
    expect(ihe).toMatchObject({ tier: "standard", standard: "IHE", onNpm: false });
    expect(ihe).not.toHaveProperty("npm");
  });

  it.each([
    [
      "a library moved out of the tiers' order",
      (c: any) => c.libraries.reverse(),
      /library 1 is "@cosyte\/cli"/,
    ],
    ["a wrong tier", (c: any) => (c.libraries[9].tier = "standard"), /tier "standard"/],
    ["a wrong standard name", (c: any) => (c.libraries[0].standard = "HL7"), /standard is "HL7"/],
    ["a library dropped", (c: any) => c.libraries.pop(), /lists 14 libraries/],
    ["Pathways off npm", (c: any) => (c.engine.onNpm = false), /onNpm is false/],
    ["Pathways with no npm URL", (c: any) => delete c.engine.npm, /pathways's npm URL/],
    [
      "a library on npm marked off it",
      (c: any) => (c.libraries[0].onNpm = false),
      /hl7's onNpm is false; the tiers file says true/,
    ],
    [
      "a library not on npm given an npm URL",
      (c: any) => (c.libraries[8].npm = "https://www.npmjs.com/package/@cosyte/ihe"),
      /ihe is not on npm, and its record carries an npm URL/,
    ],
    ["a docs URL edited", (c: any) => (c.libraries[1].docs = "https://cosyte.com"), /docs is/],
    ["an empty description", (c: any) => (c.libraries[2].description = ""), /no description/],
    ["the generated header removed", (c: any) => delete c.$comment, /generated header/],
  ])("reds on %s", (_label, edit, message) => {
    const catalog = committed();
    edit(catalog);
    expect(checkSelf(catalog, tiers).join("\n")).toMatch(message);
  });
});

describe("the generator", () => {
  it("reproduces the committed catalog byte for byte from the package.json files", () => {
    const generated = generate(umbrella(), tiers, buildCatalog);
    expect(serialize(generated)).toBe(COMMITTED_TEXT);
  });

  it("check exits 0 over an umbrella that matches", () => {
    const r = run(["check", "--root", umbrella()]);
    expect(r.code, r.out).toBe(0);
  });

  it("check exits 1 and names the field when a description moved", () => {
    const root = umbrella((m) => {
      const hl7 = m.get("@cosyte/hl7");
      if (hl7 !== undefined) hl7.description = "A new canonical line.";
    });
    const r = run(["check", "--root", root]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("catalog.libraries.0.description");
    expect(r.out).toContain("A new canonical line.");
  });

  it("check exits 2 when a library's package.json is missing, rather than skipping it", () => {
    const root = umbrella((m) => m.delete("@cosyte/dates"));
    const r = run(["check", "--root", root]);
    expect(r.code).toBe(2);
    expect(r.out).toContain("@cosyte/dates's package.json");
  });

  it("exits 2 on an argument it does not accept", () => {
    expect(run(["publish"]).code).toBe(2);
    expect(run(["check", "--fix"]).code).toBe(2);
  });

  it("diffs field by field", () => {
    const a = { x: { y: 1, z: 2 } };
    expect(diffCatalogs(a, { x: { y: 1, z: 3 } })).toEqual([
      "catalog.x.z: committed 2, package.json says 3",
    ]);
  });
});

/**
 * `check --npm`: freshness is config's job, read from what each library has RELEASED. The registry is
 * never reached here (test/no-network.setup.ts refuses it): every case hands in a fetcher serving
 * manifests rebuilt from the committed catalog, edited one field at a time.
 */
describe("check --npm, against each library's latest release", () => {
  /** A fetcher over each library's `latest` manifest, and the names it was asked for. */
  function npm(edit: (manifests: Map<string, Record<string, any>>) => void = () => {}) {
    const manifests = new Map<string, Record<string, any>>();
    const catalog = committed();
    for (const record of [...catalog.libraries, catalog.engine].filter((r) => r.onNpm)) {
      manifests.set(record.name, {
        name: record.name,
        version: `${record.line}.7`,
        description: record.description,
        engines: { node: record.engines.node },
        repository: { type: "git", url: `git+${record.repository}.git` },
      });
    }
    edit(manifests);
    const asked: string[] = [];
    const fetchManifest = async (name: string) => {
      asked.push(name);
      const manifest = manifests.get(name);
      if (manifest === undefined) throw new Error(`the stub registry has no ${name}`);
      return manifest;
    };
    return { fetchManifest, asked };
  }

  /** Run `main` in process, keeping what it writes. */
  async function runMain(argv: string[], fetchManifest: (name: string) => Promise<any>) {
    let out = "";
    const capture = (chunk: unknown) => {
      out += String(chunk);
      return true;
    };
    const stdout = vi.spyOn(process.stdout, "write").mockImplementation(capture);
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(capture);
    try {
      return { code: await main(argv, { fetchManifest }), out };
    } finally {
      stdout.mockRestore();
      stderr.mockRestore();
    }
  }

  it("asks npm for the latest manifest of a @cosyte package, and refuses any other name", () => {
    expect(npmViewArgs("@cosyte/hl7").slice(0, 3)).toEqual([
      "view",
      "@cosyte/hl7@latest",
      "--json",
    ]);
    expect(() => npmViewArgs("@cosyte/../evil")).toThrow(/not a @cosyte/);
    expect(() => npmViewArgs("left-pad")).toThrow(/not a @cosyte/);
  });

  it("exits 0 when every release matches, and never asks npm for a package not on it", async () => {
    const { fetchManifest, asked } = npm();
    const r = await runMain(["check", "--npm"], fetchManifest);
    expect(r.code, r.out).toBe(0);
    expect(asked).toHaveLength(15);
    expect(asked).toContain("@cosyte/pathways");
    expect(asked).not.toContain("@cosyte/ihe");
  });

  it("exits 1 when Pathways released a new description", async () => {
    const { fetchManifest } = npm((m) => {
      m.get("@cosyte/pathways")!.description = "A released engine line.";
    });
    const r = await runMain(["check", "--npm"], fetchManifest);
    expect(r.code).toBe(1);
    expect(r.out).toContain("catalog.engine.description");
  });

  it("carries a package not on npm from the committed catalog, and refuses one it lacks", async () => {
    const base = committed();
    base.libraries[8].description = "A committed line npm never saw.";
    const { catalog } = await generateFromNpm(tiers, base, npm().fetchManifest);
    expect(catalog.libraries[8].description).toBe("A committed line npm never saw.");

    base.libraries.splice(8, 1);
    await expect(generateFromNpm(tiers, base, npm().fetchManifest)).rejects.toThrow(
      /no record for @cosyte\/ihe, and it is not on npm/,
    );
  });

  it("regenerates the committed catalog byte for byte from releases that match it", async () => {
    const { catalog } = await generateFromNpm(tiers, committed(), npm().fetchManifest);
    expect(serialize(catalog)).toBe(COMMITTED_TEXT);
  });

  it("exits 1 and names the field when a library released a new description", async () => {
    const { fetchManifest } = npm((m) => {
      m.get("@cosyte/x12")!.description = "A released new line.";
    });
    const r = await runMain(["check", "--npm"], fetchManifest);
    expect(r.code).toBe(1);
    expect(r.out).toContain("catalog.libraries.4.description");
    expect(r.out).toContain('npm\'s latest release says "A released new line."');
    expect(r.out).toContain("write --npm");
  });

  it("exits 1 when a release moved the line or the engines range", async () => {
    const { fetchManifest } = npm((m) => {
      // A line no library has reached, so the case holds whatever line the catalog carries.
      m.get("@cosyte/dates")!.version = "0.9.0";
      m.get("@cosyte/fhir")!.engines = { node: ">=24.0.0" };
    });
    const r = await runMain(["check", "--npm"], fetchManifest);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/\.line: committed "0\.\d+", npm's latest release says "0\.9"/);
    expect(r.out).toContain('npm\'s latest release says ">=24.0.0"');
  });

  it("takes a description npm cut at its limit as fresh, and notes it", async () => {
    const long = `${"A long canonical line, ".repeat(14)}that npm cannot keep whole.`;
    expect(long.length).toBeGreaterThan(NPM_DESCRIPTION_LIMIT);
    const base = committed();
    base.libraries[13].description = long;
    const { fetchManifest } = npm((m) => {
      m.get(base.libraries[13].name)!.description = long.slice(0, NPM_DESCRIPTION_LIMIT);
    });
    const { catalog, notes } = await generateFromNpm(tiers, base, fetchManifest);
    expect(diffCatalogs(base, catalog, "npm")).toEqual([]);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain(`is ${long.length} characters and npm keeps 255`);

    // A cut that is NOT the committed line's first 255 characters is a real difference.
    const { fetchManifest: other } = npm((m) => {
      m.get(base.libraries[13].name)!.description = `X${long.slice(1, NPM_DESCRIPTION_LIMIT)}`;
    });
    const moved = await generateFromNpm(tiers, base, other);
    expect(diffCatalogs(base, moved.catalog, "npm").join("\n")).toContain(".description");
  });

  it("exits 2 naming the library when its release cannot be read, rather than skipping it", async () => {
    const { fetchManifest } = npm((m) => m.delete("@cosyte/ncpdp"));
    const r = await runMain(["check", "--npm"], fetchManifest);
    expect(r.code).toBe(2);
    expect(r.out).toContain("could not read @cosyte/ncpdp's latest release from npm");
  });

  it("refuses --npm with --self or --root, so one run reads one source", () => {
    expect(run(["check", "--npm", "--self"]).code).toBe(2);
    expect(run(["check", "--npm", "--root", "/tmp"]).code).toBe(2);
  });
});

describe("the release refreshes the catalog", () => {
  // A library's release moves its line or description on npm, and the publish arm of release.yml
  // refuses a catalog that is behind (`check --npm`). The version step regenerates the catalog from
  // npm first, so the Version Packages pull request carries a fresh one and the publish it leads to
  // is not refused for a library's release that landed in between.
  it("runs `catalog.mjs write --npm` before `changeset version` in the root version script", () => {
    const manifest = JSON.parse(
      readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8"),
    );
    const steps = String(manifest.scripts?.version ?? "").split(" && ");
    expect(steps).toEqual(["node scripts/catalog.mjs write --npm", "changeset version"]);
  });
});

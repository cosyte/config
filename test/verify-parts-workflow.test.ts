import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * THE REQUIRED CHECK STANDS FOR EVERY SUITE, THOUGH THE SUITES RUN IN JOBS OF THEIR OWN.
 *
 * The ruleset names `verify (22)` and `verify (24)`. The root suite and the packages' suites run in
 * `root-suite` and `package-suites`, side by side, and `verify` reports for both. A job that a
 * failed `needs:` skips satisfies a required check, so a lost `if:`, a lost `needs:` entry or a
 * first step that reads the wrong result would let a red suite merge with every check green. These
 * cases hold that wiring, and that the two jobs together run all of `pnpm test`.
 */

const REPO_ROOT = join(import.meta.dirname, "..");
const CI = readFileSync(join(REPO_ROOT, ".github", "workflows", "ci.yml"), "utf8");
const SCRIPTS = (
  JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")) as {
    scripts: Record<string, string>;
  }
).scripts;

/** One top-level job's lines, without comments. */
function job(name: string): string {
  const lines = CI.split("\n");
  const start = lines.indexOf(`  ${name}:`);
  if (start === -1) return "";
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^ {0,2}\S/.test(line));
  return `${(end === -1 ? rest : rest.slice(0, end)).filter((line) => !/^\s*#/.test(line)).join("\n")}\n`;
}

/** The body of the first `run: |` block of a job. */
function firstScript(name: string): string {
  const body = /^ {8}run: \|\n((?: {10}.*\n)+)/m.exec(job(name))?.[1] ?? "";
  return body.replace(/^ {10}/gm, "");
}

describe("verify stands for both suite jobs", () => {
  it("needs both, and runs when one of them did not succeed", () => {
    expect(job("verify")).toContain("    needs: [root-suite, package-suites]\n");
    expect(job("verify")).toContain("    if: ${{ !cancelled() }}\n");
  });

  it("reads both results in its first step", () => {
    const first = job("verify").split(/^ {6}- /m)[1] ?? "";
    expect(first).toContain("ROOT_SUITE: ${{ needs.root-suite.result }}\n");
    expect(first).toContain("PACKAGE_SUITES: ${{ needs.package-suites.result }}\n");
    expect(first).not.toMatch(/^\s*(?:if|continue-on-error):/m);
  });

  it.each([
    ["success", "success", 0],
    ["failure", "success", 1],
    ["success", "failure", 1],
    ["cancelled", "success", 1],
    ["success", "cancelled", 1],
    ["skipped", "success", 1],
    ["success", "skipped", 1],
    ["", "", 1],
  ])("exits for root-suite %j and package-suites %j with %i", (rootSuite, packageSuites, code) => {
    const script = firstScript("verify");
    expect(script).not.toBe("");
    const result = spawnSync("bash", ["-e", "-c", script], {
      encoding: "utf8",
      env: { PATH: process.env["PATH"], ROOT_SUITE: rootSuite, PACKAGE_SUITES: packageSuites },
    });
    expect(result.status).toBe(code);
  });

  it.each(["verify", "root-suite", "package-suites"])(
    "runs %s on both Node lines, with nothing that lets a red step pass",
    (name) => {
      const text = job(name);
      expect(text).toContain('        node: ["22", "24"]\n');
      expect(text).not.toContain("continue-on-error");
      expect(text).not.toContain("|| true");
      expect(text).not.toMatch(/^ {8}if:/m);
    },
  );

  it("gives neither suite job a condition that could skip it", () => {
    for (const name of ["root-suite", "package-suites"]) {
      expect(job(name)).not.toMatch(/^ {4}if:/m);
    }
  });
});

describe("the two suite jobs together run all of `pnpm test`", () => {
  it("run the two halves the test script chains", () => {
    expect(SCRIPTS["test"]).toBe("pnpm run test:root && pnpm run test:packages");
    expect(job("root-suite")).toContain("      - run: pnpm test:root\n");
    expect(job("package-suites")).toContain("      - run: pnpm test:packages\n");
  });

  it("read the coverage ratchet after the suites that write the reports", () => {
    const text = job("package-suites");
    const suites = text.indexOf("- run: pnpm test:packages\n");
    expect(suites).toBeGreaterThan(-1);
    expect(text.indexOf("pnpm quality:check")).toBeGreaterThan(suites);
  });

  it("check the install settings before each install", () => {
    for (const name of ["root-suite", "package-suites"]) {
      const text = job(name);
      const gate = text.indexOf("- run: node scripts/install-hardening.mjs\n");
      expect(gate, name).toBeGreaterThan(-1);
      expect(text.indexOf("pnpm install"), name).toBeGreaterThan(gate);
    }
  });
});

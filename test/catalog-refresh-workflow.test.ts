import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { parseWorkflow } from "../scripts/credential-surface.mjs";

/**
 * THE CATALOG REFRESH, WITH AND WITHOUT ITS APP SECRETS.
 *
 * `.github/workflows/catalog-refresh.yml` opens a pull request when npm has released something the
 * catalog lacks, and needs a GitHub App's two secrets to do it. It used to skip and stay green while
 * they were unset, which hid a stale catalog. These cases run the shell the workflow ships, with a
 * stand-in for `node` that exits as `catalog.mjs check --npm` would, and hold that no credential is
 * near the comparison.
 */

interface Node {
  kind: "map" | "seq" | "scalar";
  entries?: Map<string, Node>;
  items?: Node[];
  value?: string | null;
}

const TEXT = readFileSync(
  join(import.meta.dirname, "..", ".github", "workflows", "catalog-refresh.yml"),
  "utf8",
);
const SECRETS_STEP = "Read whether the App's secrets are set";
const COMPARE_STEP = "Compare the catalog with npm when no pull request can be opened";
const WRITE_STEP = "Regenerate the catalog from every library's latest npm release";

const child = (node: Node | undefined, key: string): Node | undefined => node?.entries?.get(key);
const scalar = (node: Node | undefined): string | undefined => node?.value ?? undefined;

const root = parseWorkflow(TEXT) as Node;
const job = child(child(root, "jobs"), "refresh");
const steps = child(job, "steps")?.items ?? [];

function step(name: string): Node {
  const found = steps.find((candidate) => scalar(child(candidate, "name")) === name);
  if (found === undefined) throw new Error(`the workflow has no step named ${name}`);
  return found;
}

/** Every step that uses an action, by the action's name. */
const using = (action: string): Node[] =>
  steps.filter((candidate) => scalar(child(candidate, "uses"))?.startsWith(`${action}@`));

const envOf = (node: Node | undefined): Record<string, string> =>
  Object.fromEntries(
    [...(child(node, "env")?.entries ?? [])].map(([key, value]) => [key, scalar(value) ?? ""]),
  );

const scratch: string[] = [];
afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Run a step's shell as GitHub does, with a `node` that records its arguments and exits `code`. */
function run(name: string, env: Record<string, string>, code = 0) {
  const script = scalar(child(step(name), "run"));
  if (script === undefined) throw new Error(`${name} runs nothing`);
  const dir = mkdtempSync(join(tmpdir(), "catalog-refresh-"));
  scratch.push(dir);
  const output = join(dir, "output");
  const calls = join(dir, "calls");
  writeFileSync(output, "");
  writeFileSync(calls, "");
  writeFileSync(join(dir, "node"), `#!/bin/sh\necho "$*" >> "${calls}"\nexit ${String(code)}\n`);
  chmodSync(join(dir, "node"), 0o755);
  const result = spawnSync("bash", ["-e", "-c", script], {
    encoding: "utf8",
    env: {
      PATH: `${dir}${delimiter}${process.env["PATH"] ?? ""}`,
      GITHUB_OUTPUT: output,
      ...env,
    },
  });
  return {
    status: result.status,
    log: `${result.stdout}${result.stderr}`,
    outputs: readFileSync(output, "utf8"),
    calls: readFileSync(calls, "utf8"),
  };
}

describe("reading whether the App's secrets are set", () => {
  const ID = "synthetic-app-id";
  const KEY = "synthetic-app-key";

  it.each([
    ["both set", ID, KEY, "ready=true\n"],
    ["the id unset", "", KEY, "ready=false\nmissing=COSYTE_CATALOG_APP_ID\n"],
    ["the key unset", ID, "", "ready=false\nmissing=COSYTE_CATALOG_APP_KEY\n"],
    [
      "both unset",
      "",
      "",
      "ready=false\nmissing=COSYTE_CATALOG_APP_ID and COSYTE_CATALOG_APP_KEY\n",
    ],
  ])("with %s, names what is missing and prints no value", (_case, id, key, outputs) => {
    const result = run(SECRETS_STEP, { APP_ID: id, APP_KEY: key });
    expect(result.status).toBe(0);
    expect(result.outputs).toBe(outputs);
    expect(result.log).toBe("");
  });
});

describe("comparing while the secrets are unset", () => {
  const MISSING = "COSYTE_CATALOG_APP_ID and COSYTE_CATALOG_APP_KEY";

  it("is green when the catalog is current", () => {
    const result = run(COMPARE_STEP, { MISSING }, 0);
    expect(result.status).toBe(0);
    expect(result.calls).toBe("scripts/catalog.mjs check --npm\n");
    expect(result.log).toContain("::notice title=Catalog current::");
    expect(result.log).not.toContain("::error");
  });

  it("is red when the catalog is stale, naming the secrets and the manual command", () => {
    const result = run(COMPARE_STEP, { MISSING }, 1);
    expect(result.status).toBe(1);
    expect(result.log).toContain("::error title=Catalog stale::");
    expect(result.log).toContain(MISSING);
    expect(result.log).toContain("node scripts/catalog.mjs write --npm");
  });

  it("is red, and does not say stale, when the comparison could not be made", () => {
    const result = run(COMPARE_STEP, { MISSING }, 2);
    expect(result.status).toBe(2);
    expect(result.log).toContain("::error title=Catalog not compared::");
    expect(result.log).not.toContain("Catalog stale");
  });
});

describe("which steps run, and what they are given", () => {
  it("compares without the secrets, and writes only with them", () => {
    expect(scalar(child(step(COMPARE_STEP), "if"))).toBe("steps.secrets.outputs.ready == 'false'");
    expect(scalar(child(step(WRITE_STEP), "if"))).toBe("steps.secrets.outputs.ready == 'true'");
  });

  it("checks out and sets up Node either way, leaving no token in the git config", () => {
    for (const action of ["actions/checkout", "actions/setup-node"]) {
      expect(using(action), action).toHaveLength(1);
      expect(child(using(action)[0], "if"), action).toBeUndefined();
    }
    expect(scalar(child(child(using("actions/checkout")[0], "with"), "persist-credentials"))).toBe(
      "false",
    );
  });

  it("gives the comparison the names of the unset secrets and no credential", () => {
    expect(envOf(step(COMPARE_STEP))).toEqual({
      MISSING: "${{ steps.secrets.outputs.missing }}",
    });
    // An `env` above the step would reach it too.
    for (const env of [envOf(root), envOf(job)]) {
      expect(Object.values(env).join("\n")).not.toMatch(/secrets\.|token/i);
    }
    expect(scalar(child(step(COMPARE_STEP), "run"))).not.toContain("${{");
  });
});

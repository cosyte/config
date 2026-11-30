import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Every published package declares the Node floor its README states, in its own manifest. npm shows
 * a consumer the package's `engines.node` and nothing from this workspace's root, so a package that
 * left it to the root's fallback stated a floor its users could not see.
 */

const REPO_ROOT = join(import.meta.dirname, "..");
const PACKAGES = join(REPO_ROOT, "packages");

/** Each published package's name, `engines.node`, and the floors its README states. */
function packages(): { name: string; engines: unknown; stated: string[] }[] {
  return readdirSync(PACKAGES, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const dir = join(PACKAGES, entry.name);
      const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
        name: string;
        private?: boolean;
        engines?: { node?: unknown };
      };
      const readme = readFileSync(join(dir, "README.md"), "utf8");
      const stated = [...readme.matchAll(/Node `(>=[\d.]+)`/g)].map((m) => m[1] ?? "");
      return {
        name: manifest.name,
        engines: manifest.engines?.node,
        private: manifest.private,
        stated,
      };
    })
    .filter((pkg) => pkg.private !== true);
}

describe("each published package's Node floor", () => {
  it("is declared in its own manifest, as its README states it", () => {
    const all = packages();
    expect(all.length).toBeGreaterThanOrEqual(9);
    const missing = all.filter((pkg) => typeof pkg.engines !== "string").map((pkg) => pkg.name);
    expect(missing).toEqual([]);
    const disagreeing = all
      .filter((pkg) => pkg.stated.some((floor) => floor !== pkg.engines))
      .map(
        (pkg) => `${pkg.name}: README ${pkg.stated.join(", ")}, manifest ${String(pkg.engines)}`,
      );
    expect(disagreeing).toEqual([]);
  });
});

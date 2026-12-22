/**
 * The attw gate: net 4, the manifest pnpm would publish (point 10 there).
 * `attw-gate.test.ts` says what every block of this suite pins and why it is here.
 */

import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  counterfactual,
  OFFLINE,
  root,
  run,
  runWrapper,
  SPAWN_TIMEOUT,
  writePkg,
} from "./_attw-gate.js";

describe("net 4: the manifest PNPM would publish, which is not the manifest on disk", () => {
  // WHY THIS BLOCK EXISTS, AND WHY IT IS NOT ANOTHER KEY IN `declaredArtifacts()`.
  // Nets 1 and 3 grade the manifest ON DISK. pnpm honours `publishConfig` as
  // PUBLISH-TIME OVERRIDES and rewrites the manifest inside the tarball; `npm pack`,
  // which is net 3's authority, leaves it alone. THIS ORG PUBLISHES WITH pnpm. So
  // before net 4 a package could pass the whole gate green and publish a manifest
  // whose `main`, `exports` and `bin` all named a path the tarball does not carry.
  //
  // WIDENING THE FIELD SET WOULD HAVE BEEN THE WRONG FIX AND THE `directory` CASE IS
  // WHY: for a plain override the target has to be packed anyway, so a
  // `packed.files.has()` on it would be a TRUE red graded against the WRONG
  // document; but under `publishConfig.directory` pnpm packs a different subtree
  // entirely and publishes THAT subtree's manifest, so every path net 3 holds goes
  // wrong at once. Both directions of that case are pinned below, and the green one
  // is the false red a wider field set would have bought.

  /** A well-formed dual ESM/CJS package plus whatever `fragment` adds. */
  function overrideFixture(
    label: string,
    fragment: Record<string, unknown>,
    extraFiles: Record<string, string> = {},
    packAlso: string[] = [],
  ): string {
    const dir = join(root, `net4-${label}`);
    writePkg(
      dir,
      {
        name: `attw-gate-fixture-net4-${label}`,
        version: "1.0.0",
        type: "module",
        exports: {
          ".": {
            import: { types: "./index.d.ts", default: "./index.js" },
            require: { types: "./index.d.cts", default: "./index.cjs" },
          },
        },
        ...fragment,
        files: ["index.js", "index.d.ts", "index.cjs", "index.d.cts", ...packAlso],
      },
      {
        "index.js": "export const a = 1;\n",
        "index.d.ts": "export declare const a: number;\n",
        "index.cjs": "module.exports.a = 1;\n",
        "index.d.cts": "export declare const a: number;\n",
        ...extraFiles,
      },
    );
    return dir;
  }

  /**
   * The raw tar headers of a gzipped archive.
   *
   * DELIBERATELY AN INDEPENDENT WALKER RATHER THAN THE GATE'S. The gate has one, and
   * grading a reader with a copy of itself proves nothing: the point of the two
   * long-path cases below is that the ARCHIVE really used the escape, which is a
   * fact about the bytes pnpm wrote and not about how the gate reads them.
   */
  function tarHeaders(tgz: string): { name: string; prefix: string; type: string; body: string }[] {
    const buf = gunzipSync(readFileSync(tgz));
    const out: { name: string; prefix: string; type: string; body: string }[] = [];
    const field = (h: Buffer, a: number, b: number): string =>
      h
        .subarray(a, b)
        .toString("utf8")
        .replace(/\0[\s\S]*$/, "");
    let off = 0;
    while (off + 512 <= buf.length) {
      const header = buf.subarray(off, off + 512);
      if (header.every((b) => b === 0)) break;
      const size = Number.parseInt(field(header, 124, 136).trim() || "0", 8);
      out.push({
        name: field(header, 0, 100),
        prefix: field(header, 345, 500),
        type: String.fromCharCode(header[156] ?? 0),
        body: buf.subarray(off + 512, off + 512 + size).toString("utf8"),
      });
      off += 512 + Math.ceil(size / 512) * 512;
    }
    return out;
  }

  /** Packs `dir` with `packer` into a scratch directory and returns the tarball path. */
  function packInto(packer: "npm" | "pnpm", dir: string): { dest: string; tgz: string } {
    const dest = mkdtempSync(join(tmpdir(), `attw-gate-${packer}-`));
    const r = run(packer, ["pack", "--pack-destination", dest], dir);
    expect(r.code, r.out).toBe(0);
    const written = readdirSync(dest).filter((n) => n.endsWith(".tgz"));
    expect(written, `${packer} pack wrote ${written.length} tarballs`).toHaveLength(1);
    return { dest, tgz: join(dest, String(written[0])) };
  }

  /** The `package.json` inside a tarball, parsed. */
  function packedManifest(tgz: string): Record<string, unknown> {
    const entry = tarHeaders(tgz).find((e) => e.name.endsWith("package/package.json"));
    expect(entry, "the tarball carries no package/package.json").toBeDefined();
    return JSON.parse(entry?.body ?? "{}") as Record<string, unknown>;
  }

  /**
   * The gate with NET 4 SLICED BACK OUT, derived from the shipped body so the RED-BEFORE half
   * cannot drift away from the thing it is the counterfactual for. Same construction as the two
   * blocks above, and it inherits their documented residual unchanged.
   */
  let withoutNet4 = "";
  let withoutNet4Root = "";

  beforeAll(() => {
    const built = counterfactual("net4-base", (src) => {
      const from = src.indexOf("// ---- Net 4: the manifest PNPM would publish");
      const to = src.indexOf("// ---- END Net 4");
      // If either marker stops matching, this reds rather than silently testing a
      // counterfactual identical to the shipped gate.
      expect(from).toBeGreaterThan(-1);
      expect(to).toBeGreaterThan(from);
      return src.slice(0, from) + src.slice(to);
    });
    withoutNet4 = built.caller;
    withoutNet4Root = built.root;
  });

  afterAll(() => {
    if (withoutNet4Root) rmSync(withoutNet4Root, { recursive: true, force: true });
  });

  it(
    "THE PACKER ASYMMETRY THIS NET EXISTS FOR, measured on both packers rather than cited",
    () => {
      // The whole premise: the same directory, packed two ways, yields two different
      // manifests. If npm ever starts applying publishConfig, or pnpm stops, this
      // reds and net 4's reason for existing has changed.
      const dir = overrideFixture("asymmetry", {
        publishConfig: { main: "./absent-override.js" },
      });
      const byNpm = packInto("npm", dir);
      const byPnpm = packInto("pnpm", dir);
      try {
        expect(packedManifest(byNpm.tgz)["main"]).toBeUndefined();
        expect(packedManifest(byNpm.tgz)["publishConfig"]).toEqual({
          main: "./absent-override.js",
        });
        expect(packedManifest(byPnpm.tgz)["main"]).toBe("./absent-override.js");
        // And the path it now names is not in the tarball, which is the defect.
        expect(tarHeaders(byPnpm.tgz).map((e) => e.name)).not.toContain(
          "package/absent-override.js",
        );
      } finally {
        rmSync(byNpm.dest, { recursive: true, force: true });
        rmSync(byPnpm.dest, { recursive: true, force: true });
      }
    },
    SPAWN_TIMEOUT,
  );

  it(
    "RED BEFORE, GREEN AFTER: publishConfig main/exports/bin naming absent paths",
    () => {
      const dir = overrideFixture("overrides", {
        publishConfig: {
          main: "./absent-override.js",
          exports: { ".": "./absent-override.js" },
          bin: { x: "./absent-override-bin.js" },
        },
      });

      // COUNTERFACTUAL. Without net 4 this exact tree passes the WHOLE gate: nets 1
      // and 3 read the on-disk manifest, which promises nothing that is missing.
      const before = run(process.execPath, [withoutNet4, ...OFFLINE], dir);
      expect(before.code, before.out).toBe(0);
      // LIVENESS, so a counterfactual that died before reaching attw can never be
      // mistaken for one that ran and passed.
      expect(before.out).toContain("attw gate:");
      expect(before.out).not.toContain("./absent-override.js");

      const after = runWrapper(dir);
      expect(after.code).not.toBe(0);
      expect(after.out).toContain("the manifest PNPM WOULD PUBLISH declares paths");
      expect(after.out).toContain("./absent-override.js");
      expect(after.out).toContain("./absent-override-bin.js");
    },
    SPAWN_TIMEOUT,
  );

  it(
    "`publishConfig.directory`: RED when the subtree pnpm publishes names a path it does not carry",
    () => {
      // pnpm packs the `<directory>` subtree and publishes ITS manifest. Measured, in
      // two runs: the ROOT's other overrides are not applied in this mode, and the
      // SUBTREE's own `publishConfig` then is. That two-level rule is exactly what a
      // merge written inside the gate would have had to guess, and reading the
      // tarball gets both levels for free.
      const dir = overrideFixture(
        "directory-red",
        { publishConfig: { directory: "sub", main: "./never-applied.js" } },
        {},
        ["sub"],
      );
      mkdirSync(join(dir, "sub"), { recursive: true });
      writeFileSync(
        join(dir, "sub", "package.json"),
        JSON.stringify({
          name: "attw-gate-fixture-net4-directory-red",
          version: "1.0.0",
          main: "./absent-in-subtree.js",
          types: "./built.d.ts",
          files: ["built.js", "built.d.ts"],
        }),
      );
      writeFileSync(join(dir, "sub", "built.js"), "module.exports.a = 1;\n");
      writeFileSync(join(dir, "sub", "built.d.ts"), "export declare const a: number;\n");

      const r = runWrapper(dir);
      expect(r.code).not.toBe(0);
      expect(r.out).toContain("the manifest PNPM WOULD PUBLISH declares paths");
      expect(r.out).toContain("./absent-in-subtree.js");
      // The root's own override is NOT what reds: pnpm never applied it. Naming it
      // here would be the gate claiming a catch it did not make.
      expect(r.out).not.toContain("./never-applied.js");
      // AND THE MESSAGE MUST NAME NO CAUSE AT ALL. A draft of this slice gave the
      // failure a second shape for `directory`, asserting pnpm ships the subtree's
      // manifest VERBATIM. That is false - the subtree's OWN publishConfig is applied
      // too - and this test pinned the false half. Both the branch and its assertions
      // were DELETED rather than replaced with a third shape: the gate did not measure
      // which level caused the red, so it names the document and no cause.
      expect(r.out).not.toContain("VERBATIM");
      expect(r.out).not.toContain("Fix the publishConfig override");
      expect(r.out).toContain("net 3 graded the one at");

      // THE SECOND LEVEL OF THE RULE, MEASURED HERE BECAUSE THE DOCBLOCK NOW CLAIMS
      // IT. The root's overrides are dropped in directory mode, but the SUBTREE's own
      // publishConfig is applied on top of the subtree manifest. Believing otherwise
      // is what produced the deleted message shape. Pack-only, never gated.
      const twoLevel = join(root, "net4-directory-two-level");
      writePkg(
        twoLevel,
        {
          name: "attw-gate-fixture-net4-two-level",
          version: "1.0.0",
          main: "./root.js",
          files: ["root.js", "sub"],
          publishConfig: { directory: "sub", main: "./never-applied.js" },
        },
        { "root.js": "module.exports.a = 1;\n" },
      );
      mkdirSync(join(twoLevel, "sub"), { recursive: true });
      writeFileSync(
        join(twoLevel, "sub", "package.json"),
        JSON.stringify({
          name: "attw-gate-fixture-net4-two-level",
          version: "1.0.0",
          main: "./on-disk.js",
          files: ["built.js"],
          publishConfig: { main: "./overridden-by-subtree.js" },
        }),
      );
      writeFileSync(join(twoLevel, "sub", "built.js"), "module.exports.a = 1;\n");
      const packed = packInto("pnpm", twoLevel);
      try {
        const published = packedManifest(packed.tgz);
        // The subtree's own override won; the subtree's on-disk value did not survive;
        // the ROOT's override never appeared.
        expect(published["main"]).toBe("./overridden-by-subtree.js");
        expect(published["publishConfig"]).toBeUndefined();
      } finally {
        rmSync(packed.dest, { recursive: true, force: true });
      }
    },
    SPAWN_TIMEOUT,
  );

  it(
    "`publishConfig.directory`: GREEN when that subtree is correct, which is the false red a wider field set would have bought",
    () => {
      // THIS IS THE CASE THAT DECIDED THE SHAPE OF THE FIX. Reading `publishConfig`
      // as more keys in `declaredArtifacts()` would grade the subtree's paths against
      // the ROOT's `npm pack` listing, where none of them appear: a red on a package
      // that is packed correctly. Net 4 grades pnpm's listing, so it is green.
      const dir = overrideFixture("directory-green", { publishConfig: { directory: "sub" } }, {}, [
        "sub",
      ]);
      mkdirSync(join(dir, "sub"), { recursive: true });
      writeFileSync(
        join(dir, "sub", "package.json"),
        JSON.stringify({
          name: "attw-gate-fixture-net4-directory-green",
          version: "1.0.0",
          main: "./built.js",
          types: "./built.d.ts",
          files: ["built.js", "built.d.ts"],
        }),
      );
      writeFileSync(join(dir, "sub", "built.js"), "module.exports.a = 1;\n");
      writeFileSync(join(dir, "sub", "built.d.ts"), "export declare const a: number;\n");

      const r = runWrapper(dir);
      expect(r.code, r.out).toBe(0);
      // Two paths, and they are the SUBTREE's, not the root's four.
      expect(r.out).toContain("all 2 relative artifact path(s) the manifest PNPM WOULD PUBLISH");
      // Bounded in the same breath, exactly like net 3's half.
      expect(r.out).toContain("presence, not resolution");
    },
    SPAWN_TIMEOUT,
  );

  it(
    "NEGATIVE CONTROL: an override that names a path the tarball DOES carry stays green",
    () => {
      // A net that only ever fails is not a net, and this is the shape a real
      // publishConfig override takes when it is correct.
      const dir = overrideFixture("override-ok", {
        publishConfig: { main: "./index.cjs", access: "public" },
      });
      const r = runWrapper(dir);
      expect(r.code, r.out).toBe(0);
      expect(r.out).toContain("the manifest PNPM WOULD PUBLISH");
    },
    SPAWN_TIMEOUT,
  );

  it(
    "NO publishConfig: the net does not run, and the SKIP is measured rather than assumed",
    () => {
      // The skip is a cost decision: `pnpm pack` costs about a second and there is no
      // override for it to grade. What makes it safe is a fact about pnpm, so the
      // fact is measured here instead of being asserted in prose: with no
      // publishConfig, the manifest in a real `pnpm pack` tarball declares exactly
      // what the manifest on disk declares.
      // THE FIXTURE CARRIES A REAL VALUE IN EVERY KEY COMPARED, and that is not
      // decoration. A fixture declaring only `exports` would make eleven of the
      // twelve assertions below `undefined` vs `undefined`: it would pin that pnpm
      // ADDS none of these and say nothing about whether pnpm REWRITES one, which is
      // the half the skip actually rests on. This package is packed and never gated,
      // so it does not have to satisfy attw to carry all twelve.
      const fat = join(root, "net4-no-publishconfig-fat");
      writePkg(
        fat,
        {
          name: "attw-gate-fixture-net4-no-publishconfig-fat",
          version: "1.0.0",
          main: "./index.cjs",
          module: "./index.js",
          types: "./index.d.ts",
          typings: "./index.d.ts",
          bin: { tool: "./index.cjs" },
          man: ["./extra.1"],
          unpkg: "./index.js",
          jsdelivr: "./index.js",
          browser: { "./index.cjs": "./index.js" },
          exports: { ".": { types: "./index.d.ts", default: "./index.js" } },
          imports: { "#internal": "./index.cjs" },
          typesVersions: { "*": { sub: ["./index.d.ts"] } },
          files: ["index.js", "index.d.ts", "index.cjs", "extra.1"],
        },
        {
          "index.js": "export const a = 1;\n",
          "index.d.ts": "export declare const a: number;\n",
          "index.cjs": "module.exports.a = 1;\n",
          "extra.1": ".TH EXTRA 1\n",
        },
      );
      const onDisk = JSON.parse(readFileSync(join(fat, "package.json"), "utf8")) as Record<
        string,
        unknown
      >;
      const declaring = [
        "main",
        "module",
        "types",
        "typings",
        "bin",
        "man",
        "unpkg",
        "jsdelivr",
        "browser",
        "exports",
        "imports",
        "typesVersions",
      ];
      const byPnpm = packInto("pnpm", fat);
      try {
        const published = packedManifest(byPnpm.tgz);
        // NON-VACUITY FIRST: every key really is in the published manifest, so the
        // comparison below cannot pass by matching twelve absences against twelve
        // absences. That is the exact shape this test had before it was fattened.
        expect(
          declaring.filter((key) => published[key] === undefined),
          "a compared key is absent from the published manifest, so its assertion is vacuous",
        ).toEqual([]);
        for (const key of declaring) {
          expect(published[key], `pnpm rewrote ${key} with no publishConfig present`).toEqual(
            onDisk[key],
          );
        }
      } finally {
        rmSync(byPnpm.dest, { recursive: true, force: true });
      }

      const dir = overrideFixture("no-publishconfig", {});
      const r = runWrapper(dir);
      expect(r.code, r.out).toBe(0);
      expect(r.out).toContain("declares no publishConfig OBJECT");
      // The sentence must not claim pnpm would publish the same declarations. That
      // is a claim this run did not make, and the measurement above is where it is
      // made instead.
      expect(r.out).not.toContain("the manifest PNPM WOULD PUBLISH declares");
    },
    SPAWN_TIMEOUT,
  );

  it(
    "A NON-OBJECT publishConfig takes the skip path, and the sentence printed there is true of it",
    () => {
      // The guard is `typeof pkg.publishConfig === "object"`, so a STRING lands on the
      // skip branch. An earlier draft of that branch said "package.json sets no
      // publishConfig", which this manifest contradicts. The sentence now says "no
      // publishConfig OBJECT", and it is accurate rather than merely narrower:
      // measured, pnpm ignores a non-object publishConfig, so there really is no
      // override to grade and the skip is the right behaviour.
      const dir = overrideFixture("publishconfig-string", {
        main: "./index.cjs",
        publishConfig: "not-an-object",
      });
      const byPnpm = packInto("pnpm", dir);
      try {
        // pnpm applied nothing: the published manifest still names the on-disk path.
        // ASSERTED ON A KEY THE FIXTURE ACTUALLY DECLARES. An earlier draft asserted
        // `main` was `undefined` on a fixture that declared no `main`, which is
        // `undefined` vs `undefined` and could not have failed.
        expect(packedManifest(byPnpm.tgz)["main"]).toBe("./index.cjs");
        expect(packedManifest(byPnpm.tgz)["publishConfig"]).toBe("not-an-object");
      } finally {
        rmSync(byPnpm.dest, { recursive: true, force: true });
      }

      const r = runWrapper(dir);
      expect(r.code, r.out).toBe(0);
      expect(r.out).toContain("declares no publishConfig OBJECT");
      expect(r.out).not.toContain("sets no publishConfig,");
    },
    SPAWN_TIMEOUT,
  );

  it(
    "THE ZERO-DECLARED BRANCH OF NET 4's PASS LINE, which is the one branch no other case reaches",
    () => {
      // Every other pass-line branch is exercised above. This one is not reachable
      // from any of them, and an unprinted branch is where a wrong sentence hides:
      // #61 shipped the known-unread disclosure inside an else-branch for a commit
      // for exactly that reason.
      //
      // RE-EXPRESSED, AND THE INPUT IS WHY. The fixture used to declare nothing but
      // `publishConfig: { access: "public" }`, which the shared body now refuses at
      // net 1 before net 4 could run. NET 4's BRANCH IS STILL REACHABLE, because the
      // document it grades is a DIFFERENT manifest: a package that declares paths of
      // its own and publishes a `publishConfig.directory` subtree whose manifest
      // declares none lands exactly here. The net 3 half of the old assertion is
      // gone with net 3's own zero-declared branch, and the case that used to carry
      // it is above.
      const dir = overrideFixture("zero-declared", { publishConfig: { directory: "sub" } }, {}, [
        "sub",
      ]);
      mkdirSync(join(dir, "sub"), { recursive: true });
      writeFileSync(
        join(dir, "sub", "package.json"),
        JSON.stringify({
          name: "attw-gate-fixture-net4-zero-declared",
          version: "1.0.0",
          files: ["built.js"],
        }),
      );
      writeFileSync(join(dir, "sub", "built.js"), "module.exports.a = 1;\n");

      const r = runWrapper(dir);
      expect(r.code, r.out).toBe(0);
      // Net 4 RAN here: `publishConfig` is an object, so this is not the skip line.
      expect(r.out).toContain("the manifest pnpm would publish declares no relative artifact");
      expect(r.out).not.toContain("declares no publishConfig OBJECT");
      // ...and net 3 graded the ON-DISK manifest, which declares four, so the two
      // documents are not being confused.
      expect(r.out).toContain("all 4 relative artifact path(s) package.json declares are in the");
    },
    SPAWN_TIMEOUT,
  );

  it(
    "LONG PATHS, ustar `prefix` form: a packed path over 100 bytes is not a false red",
    () => {
      // A tar header's `name` is 100 bytes. Reading it alone puts a long path in the
      // set under a name no manifest declares, which reds a correctly packed file.
      const deep =
        "aaaaaaaaaaaaaaaaaaaa/bbbbbbbbbbbbbbbbbbbb/cccccccccccccccccccc/dddddddddddddddddddd/eeeeeeeeeeeeeeeeeeee";
      const dir = overrideFixture(
        "longpath-ustar",
        { publishConfig: { main: `./${deep}/deep.js` } },
        {},
        ["aaaaaaaaaaaaaaaaaaaa"],
      );
      mkdirSync(join(dir, deep), { recursive: true });
      writeFileSync(join(dir, deep, "deep.js"), "export const a = 1;\n");

      // THE ARCHIVE REALLY USES THE ESCAPE, asserted on pnpm's bytes with a walker
      // that is not the gate's. Without this the green below could be green for the
      // wrong reason.
      const byPnpm = packInto("pnpm", dir);
      try {
        const split = tarHeaders(byPnpm.tgz).find((e) => e.name.endsWith("deep.js"));
        expect(split, "no deep.js entry in the tarball").toBeDefined();
        expect(split?.prefix, "pnpm did not use the ustar prefix field here").not.toBe("");
      } finally {
        rmSync(byPnpm.dest, { recursive: true, force: true });
      }

      const r = runWrapper(dir);
      expect(r.code, r.out).toBe(0);
      expect(r.out).toContain("the manifest PNPM WOULD PUBLISH");
    },
    SPAWN_TIMEOUT,
  );

  it(
    "LONG PATHS, pax `x` form: a single filename over 100 bytes is not a false red",
    () => {
      // A path that cannot be split at a `/` gets a pax extended header instead, and
      // MEASURED HERE: the real entry that follows is literally named `PaxHeader`.
      // Skip the `x` record and the file is invisible to the gate.
      const long = `${"l".repeat(120)}.js`;
      const dir = overrideFixture("longpath-pax", { publishConfig: { main: `./${long}` } }, {}, [
        long,
      ]);
      writeFileSync(join(dir, long), "export const a = 1;\n");

      const byPnpm = packInto("pnpm", dir);
      try {
        const headers = tarHeaders(byPnpm.tgz);
        const pax = headers.find((e) => e.type === "x" && e.body.includes(`path=package/${long}`));
        expect(pax, "pnpm did not use a pax header here").toBeDefined();
        // The entry the record describes carries no usable name of its own, which is
        // the whole reason the record has to be read.
        expect(headers.map((e) => e.name)).not.toContain(`package/${long}`);
      } finally {
        rmSync(byPnpm.dest, { recursive: true, force: true });
      }

      const r = runWrapper(dir);
      expect(r.code, r.out).toBe(0);
      expect(r.out).toContain("the manifest PNPM WOULD PUBLISH");
    },
    SPAWN_TIMEOUT,
  );

  it(
    "FAILS CLOSED when `pnpm pack` cannot be read: refused, never skipped",
    () => {
      // An answer this net could not read is not a green one. The shim intercepts
      // ONLY `pack` and delegates everything else, and it restores the original PATH
      // before delegating for the same reason net 3's npm shim does: a version
      // manager's shim re-resolves through PATH and would recurse into this file.
      const shimDir = mkdtempSync(join(tmpdir(), "attw-gate-pnpmshim-"));
      try {
        const shim = join(shimDir, "pnpm");
        writeFileSync(
          shim,
          `#!/bin/sh\n` +
            `if [ "$1" = "pack" ]; then echo 'pnpm pack refused' >&2; exit 7; fi\n` +
            `PATH=${JSON.stringify(process.env["PATH"] ?? "")}; export PATH\n` +
            `exec pnpm "$@"\n`,
        );
        chmodSync(shim, 0o755);
        const dir = overrideFixture("pnpm-unreadable", {
          publishConfig: { access: "public" },
        });
        const r = runWrapper(dir, OFFLINE, {
          PATH: `${shimDir}:${process.env["PATH"] ?? ""}`,
        });
        expect(r.code).not.toBe(0);
        expect(r.out).toContain("could not read the manifest pnpm would publish");
        expect(r.out).toContain("exited 7");
      } finally {
        rmSync(shimDir, { recursive: true, force: true });
      }
    },
    SPAWN_TIMEOUT,
  );
});

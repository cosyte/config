/**
 * The attw gate: the field set nets 1, 3 and 4 share.
 * `attw-gate.test.ts` says what every block of this suite pins and why it is here.
 */

import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  CANONICAL,
  counterfactual,
  OFFLINE,
  root,
  run,
  runWrapper,
  SPAWN_TIMEOUT,
  writePkg,
} from "./_attw-gate.js";

describe("the field set nets 1, 3 and 4 share: `exports` is not the only field that names a file", () => {
  // WHY THIS BLOCK EXISTS. Nets 1, 3 and 4 ask their questions of ONE set, the one
  // `declaredArtifacts()` returns, so a declaring field missing from that set is a
  // hole in ALL THREE at once and none of them says a word. `typesVersions`,
  // `imports`, `browser`, `man`, `unpkg`, `jsdelivr` and the `SEE LICEN[CS]E IN`
  // form of `license` all name files inside the package and every one of them was
  // walked past, so a path declared through any of them could sit outside the
  // tarball with the whole gate green. That is net 3's own defect shape arriving
  // through a field net 3 did not read. No count is written here: the list has grown
  // twice already and a total in a comment is what goes stale.
  //
  // `man` IS THE ONE WORTH NAMING: it is `bin`'s own sibling in the npm spec, and
  // `bin` is a hole this gate claims to have closed. It was disclosed rather than
  // read on the ground that it is only a LINK-TIME promise, a reason equally true
  // of `bin`, which is read, so the reason was retired instead of restated.
  //
  // THE HONEST BOUND, PINNED IN PROSE HERE BECAUSE NO TEST CAN CARRY IT: this
  // closed a LATENT hole. `typesVersions` is the only one any cosyte
  // manifest uses (`ncpdp`, `@cosyte/test-utils`), and in both of them every
  // `typesVersions` target is already declared through `exports`, so the derived set
  // does not move. `man`, `unpkg` and `jsdelivr` appear in NO cosyte manifest,
  // re-derived over every one of them, not assumed. Nothing shipped broken.
  //
  // `license` IS THE EXCEPTION TO THE SHAPE OF THAT SENTENCE AND MUST NOT BE FOLDED
  // INTO IT: the FIELD is present in nearly every manifest here, and the file-naming
  // FORM is present in none of them, so the derived set still does not move. Those
  // are two different claims and only the second one is about this change.

  /**
   * A well-formed dual ESM/CJS package that packs everything EXCEPT one path, which
   * is left on disk (so net 1 passes) and declared ONLY through `fragment`. attw is
   * green on it and net 2 is satisfied, so the field under test is the only thing
   * standing between this package and a false green.
   */
  function declaredOnlyVia(label: string, fragment: Record<string, unknown>): string {
    const dir = join(root, `fieldset-${label}`);
    writePkg(
      dir,
      {
        name: `attw-gate-fixture-fieldset-${label}`,
        version: "1.0.0",
        type: "module",
        exports: {
          ".": {
            import: { types: "./index.d.ts", default: "./index.js" },
            require: { types: "./index.d.cts", default: "./index.cjs" },
          },
        },
        ...fragment,
        files: ["index.js", "index.d.ts", "index.cjs", "index.d.cts"],
      },
      {
        "index.js": "export const a = 1;\n",
        "index.d.ts": "export declare const a: number;\n",
        "index.cjs": "module.exports.a = 1;\n",
        "index.d.cts": "export declare const a: number;\n",
        // The paths that are on disk and NOT in `files`. `extra.1` is here so the
        // `man` cases can declare something with a man page's shape rather than
        // borrowing a JS file; nothing enumerates the tree, so an extra unpacked
        // file changes no other case.
        //
        // `EULA.txt` is here for the `license` cases and its NAME is load-bearing.
        // npm force-packs the stem `license` or `licence` with an OPTIONAL dot
        // extension, at the ROOT, whatever `files` says: NOT a `*` suffix. Measured
        // with `npm pack --dry-run --json` rather than read off the glob: `LICENSE`,
        // `LICENSE.md` and `licence` pack; `LICENSE-COMMERCIAL.md`, `licenses.md`,
        // `LICENSE.md~` and `legal/LICENSE.md` do not. A fixture spelled with a
        // force-packed name would make the case below FAIL, not pass quietly, since
        // it asserts a red. `EULA.txt` is outside the set, so it stays unpacked like
        // the rest.
        "extra.d.ts": "export declare const b: number;\n",
        "extra.mjs": "export const b = 2;\n",
        "extra.1": ".TH EXTRA 1\n",
        "EULA.txt": "All rights reserved.\n",
      },
    );
    return dir;
  }

  /**
   * The gate with those fields SLICED BACK OUT, derived from the shipped body so the RED-BEFORE
   * half cannot drift away from the thing it is the counterfactual for. Same construction as the
   * net 3 block above, and it inherits that block's documented residual unchanged.
   */
  let withoutFields = "";
  let withoutFieldsRoot = "";

  beforeAll(() => {
    const built = counterfactual("fieldset-base", (src) => {
      const from = src.indexOf("// ---- BEYOND `exports`:");
      const to = src.indexOf("// ---- END BEYOND `exports`");
      // If either marker stops matching, this reds rather than silently testing a
      // counterfactual identical to the shipped gate.
      expect(from).toBeGreaterThan(-1);
      expect(to).toBeGreaterThan(from);
      return src.slice(0, from) + src.slice(to);
    });
    withoutFields = built.caller;
    withoutFieldsRoot = built.root;
  });

  afterAll(() => {
    if (withoutFieldsRoot) rmSync(withoutFieldsRoot, { recursive: true, force: true });
  });

  const cases: [string, Record<string, unknown>, string][] = [
    // Targets are paths with an OPTIONAL `./`, so this one is read the lenient way
    // `types` is. The spelling without the prefix is the one TypeScript's own
    // documentation uses, and it is what this case pins.
    ["typesVersions", { typesVersions: { "*": { sub: ["extra.d.ts"] } } }, "./extra.d.ts"],
    // A `#foo` that resolves into an unpacked file breaks the package's OWN runtime
    // resolution once installed, which is a broken publish by any reading.
    ["imports", { imports: { "#internal": "./extra.mjs" } }, "./extra.mjs"],
    // The map form: only the VALUES are read.
    ["browser-map-value", { browser: { "./index.js": "./extra.mjs" } }, "./extra.mjs"],
    // The string form, which is an entry point like `main` and is read like one.
    ["browser-string", { browser: "./extra.mjs" }, "./extra.mjs"],
    // `man` takes a bare string or an array of them, and the `./` is optional on
    // both: the same lenient grammar `bin` has. Both spellings are pinned, because
    // the array form is the one npm's own documentation leads with and the lenient
    // string is the one that would silently normalize wrongly.
    ["man-string", { man: "extra.1" }, "./extra.1"],
    ["man-array", { man: ["./extra.1"] }, "./extra.1"],
    // CDN conventions with `main`'s grammar. A path the tarball does not carry is a
    // 404 from the CDN, which is the same broken promise by a different consumer.
    ["unpkg", { unpkg: "./extra.mjs" }, "./extra.mjs"],
    ["jsdelivr", { jsdelivr: "./extra.mjs" }, "./extra.mjs"],
    // `license` names a file in exactly one form, and this is it. It names
    // a file npm does NOT resolve, warn about, or pack. Both npm spellings are
    // pinned because both are npm's (`/^SEE LICEN[CS]E IN ./`), and the bare
    // remainder is pinned rather than a `./`-prefixed one because the bare spelling
    // is the one npm's own documentation writes and the one that would normalize
    // wrongly if it were read the strict `exports` way.
    ["license-see-license-in", { license: "SEE LICENSE IN EULA.txt" }, "./EULA.txt"],
    ["license-see-licence-in", { license: "SEE LICENCE IN ./EULA.txt" }, "./EULA.txt"],
  ];

  for (const [label, fragment, missing] of cases) {
    it(
      `RED BEFORE, GREEN AFTER: a path declared only through \`${label}\` was invisible`,
      () => {
        const dir = declaredOnlyVia(label, fragment);

        // COUNTERFACTUAL. Without the field, this exact tree passes the WHOLE gate:
        // net 1 finds nothing missing because it never looked, attw exits 0, and net
        // 3 grades a set the path is not in.
        const before = run(process.execPath, [withoutFields, ...OFFLINE], dir);
        expect(before.code).toBe(0);
        // LIVENESS, so a counterfactual that died before reaching attw can never be
        // mistaken for one that ran and passed.
        expect(before.out).toContain("attw gate:");
        expect(before.out).not.toContain(missing);

        // And with the field read, it reds, naming the path that went missing.
        const after = runWrapper(dir);
        expect(after.code).not.toBe(0);
        expect(after.out).toContain("declares paths the published tarball would NOT carry");
        expect(after.out).toContain(missing);
      },
      SPAWN_TIMEOUT,
    );
  }

  it(
    "NEGATIVE CONTROL: the shapes that are NOT files of ours stay out of the set",
    () => {
      // Widening a field set is exactly how a gate acquires false reds, so every
      // exclusion the pass line claims is asserted here on one package. Every shape
      // that must be SKIPPED names a path that is neither on disk nor packed, so if
      // any of them were read, net 1 would red before attw even ran. The two that
      // point at real packed files (`./index.js` as a browser VALUE, `./index.cjs` as
      // a browser KEY) are there to keep the count honest: the value is legitimately
      // read and is already in the set, so the total must still be 4.
      const dir = declaredOnlyVia("negative-control", {
        typesVersions: {
          "*": {
            // A wildcard target names a SET, not a file. Keyed off a subpath that is
            // not `*` on purpose: a `*` KEY remaps every subpath including `.`, which
            // reds attw itself and would measure the wrong thing.
            sub: ["./dist/*.d.ts"],
            // Not ours to promise.
            abs: ["/nowhere/absent.d.ts"],
          },
        },
        imports: {
          // Someone else's package.
          "#dep": "some-package-that-is-not-here",
          // The "block this specifier" form.
          "#blocked": null,
        },
        browser: {
          // A KEY is what a browser build stops loading, not a promise about the
          // tarball. Reading keys would red a package that maps a file away
          // precisely because it does not ship it to browsers.
          "./absent-key.js": "./index.js",
          // The "stub this out" form, which falls out of the same rule as a bare
          // specifier rather than needing a case of its own.
          fs: false,
          // A replacement that is a dependency, not a file.
          "./index.cjs": "some-polyfill-package",
        },
        // An ORDINARY SPDX expression, which is what `license` holds in almost every
        // manifest in this org. It names no file, so it must add nothing: read as a
        // path it would be `./MIT`, which is neither on disk nor packed, and net 1
        // would red before attw ran. This is the control that keeps reading
        // `license` from becoming "read `license`".
        license: "MIT",
      });

      const r = runWrapper(dir);
      expect(r.code, r.out).toBe(0);
      // The four packed paths of the base fixture, and nothing above added to them.
      expect(r.out).toContain("all 4 relative artifact path(s) package.json declares are in the");
      // The pass line names its exclusions rather than printing a bare total, so the
      // claim above is bounded in the same breath it is made.
      expect(r.out).toContain("browser-map keys");
      expect(r.out).toContain("presence, not resolution");
    },
    SPAWN_TIMEOUT,
  );

  /**
   * A package whose ONLY unpacked-but-declared path is whatever `license` names.
   * `licenseFile` is written at the root and left out of `files`, so whether the
   * gate reds is decided by two things and nothing else: whether the field is read,
   * and whether npm force-packs a file of that NAME.
   */
  function licensedOnly(label: string, license: string, licenseFile: string): string {
    const dir = join(root, `license-${label}`);
    writePkg(
      dir,
      {
        name: `attw-gate-fixture-license-${label}`,
        version: "1.0.0",
        type: "module",
        license,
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
        [licenseFile]: "All rights reserved.\n",
      },
    );
    return dir;
  }

  it(
    "WHERE READING `license` STOPS: npm force-packs the `license` stem, so those stay green",
    () => {
      // THIS IS THE BOUND ON THE WIDENING, AND IT IS MEASURED RATHER THAN ARGUED.
      // npm-packlist force-includes `/readme`, `/copying`, `/license` and `/licence`
      // with an optional extension at the ROOT, whatever `files` says. So the
      // conventional spelling ships on its own and reading the field cannot red a
      // package that relies on that, while a name outside the force-include set is a
      // real dangling promise. Both fixtures are identical but for the filename, so
      // the difference between them IS npm's rule and nothing else.
      const conventional = licensedOnly("force-packed", "SEE LICENSE IN LICENSE.md", "LICENSE.md");
      const green = runWrapper(conventional);
      expect(green.code, green.out).toBe(0);
      // Non-vacuous: the path really is in the derived set, so this is a pass that
      // looked, not a pass that skipped. Four packed paths from `exports`, plus one.
      expect(green.out).toContain(
        "all 5 relative artifact path(s) package.json declares are in the",
      );

      // The same shape with a name npm does NOT force-pack reds, which is what makes
      // the green above a boundary rather than a blanket exemption.
      const outside = licensedOnly("not-force-packed", "SEE LICENSE IN EULA.txt", "EULA.txt");
      const red = runWrapper(outside);
      expect(red.code).not.toBe(0);
      expect(red.out).toContain("./EULA.txt");
    },
    SPAWN_TIMEOUT,
  );

  it(
    "NEGATIVE CONTROL: the `license` forms that are NOT a filename derive no path",
    () => {
      // The prefix match is npm's own, CASE SENSITIVE. A lowercase spelling is not
      // this form to npm, which rejects it as an invalid license, so treating it as a
      // path here would be inventing a grammar. The fixture points the lowercase
      // string at a file that IS on disk and IS unpacked, so if the case were folded
      // this would red immediately rather than passing quietly.
      const lower = licensedOnly("lowercase", "see license in EULA.txt", "EULA.txt");
      const r1 = runWrapper(lower);
      expect(r1.code, r1.out).toBe(0);
      expect(r1.out).not.toContain("./EULA.txt");

      // `UNLICENSED` is npm's other reserved string and names no file at all.
      const unlicensed = licensedOnly("unlicensed", "UNLICENSED", "EULA.txt");
      const r2 = runWrapper(unlicensed);
      expect(r2.code, r2.out).toBe(0);
      expect(r2.out).not.toContain("./EULA.txt");
    },
    SPAWN_TIMEOUT,
  );

  /**
   * The known-unread field names, PARSED OUT OF THE SHIPPED GATE rather than
   * written here. `KNOWN_UNREAD_FIELDS` is the gate's single copy of that claim and
   * the pass line prints it, so a name that appears in one appears in both.
   */
  function knownUnreadFields(): string[] {
    const src = readFileSync(CANONICAL, "utf8");
    const decl = /const KNOWN_UNREAD_FIELDS = \[([^\]]*)\];/.exec(src);
    // If the constant is renamed or deleted, this reds rather than silently
    // grading an empty list, which would pass vacuously.
    expect(decl, "KNOWN_UNREAD_FIELDS is not declared in the shape this test reads").not.toBeNull();
    const names = [...(decl?.[1] ?? "").matchAll(/"([^"]+)"/g)].flatMap((m) => m[1] ?? []);
    expect(names.length).toBeGreaterThan(0);
    return names;
  }

  /**
   * One probe per known-unread name: a manifest fragment declaring, through THAT
   * field only, paths that exist nowhere: not on disk and not in the tarball. If
   * the gate read the field, net 1 would red before attw ever ran.
   */
  const UNREAD_PROBES: Record<string, Record<string, unknown>> = {
    directories: {
      directories: { bin: "./absent-bin", man: "./absent-man", lib: "./absent-lib" },
    },
    // `publishConfig` WAS HERE AND CAME OFF WITH THE NAME. Net 4 grades the manifest
    // pnpm would publish, so a path declared only through a `publishConfig` override
    // is no longer unseen: leaving the probe would have reddened this suite rather
    // than proving anything, which is the registry working as designed. The cases
    // that used to live here are now "net 4" below, as reds instead of greens.
  };

  it(
    "THE KNOWN-UNREAD DISCLOSURE IS DERIVED FROM THE GATE, NOT PASTED BESIDE IT",
    () => {
      // WHY THIS TEST HAS THIS SHAPE. The disclosure sentence has drifted ahead of
      // `declaredArtifacts()` three rounds running, and every guard on it so far
      // compared one COPY OF THE PROSE to another copy of the prose. The two
      // wrapper files are held byte-identical, which catches a divergence between
      // them and nothing at all about whether either is true. This compares the
      // prose to the GATE: every name the pass line prints is measured to be really
      // unread, and a name with no probe below cannot be added without one.
      const names = knownUnreadFields();
      expect(
        Object.keys(UNREAD_PROBES).sort(),
        "every KNOWN_UNREAD_FIELDS name needs a probe here, and every probe a name",
      ).toEqual([...names].sort());
      // AND EACH PROBE MUST ACTUALLY DECLARE AN ABSENT PATH THROUGH ITS OWN FIELD.
      // Key-set equality alone would let a future `foo: {}` pass green while proving
      // nothing, and requiring the key alone would let `foo: { foo: {} }` do the same
      // one level down. Both are the vacuous shape, so the probe must also carry at
      // least one `./absent...` target: that path going unseen IS the claim.
      for (const name of names) {
        expect(
          Object.keys(UNREAD_PROBES[name] ?? {}),
          `the ${name} probe must set ${name}`,
        ).toEqual([name]);
        expect(
          JSON.stringify(UNREAD_PROBES[name]),
          `the ${name} probe must declare at least one ./absent... path through ${name}`,
        ).toMatch(/"\.\/absent[^"]*"/);
      }

      const dir = declaredOnlyVia(
        "known-unread",
        Object.assign({}, ...names.map((n) => UNREAD_PROBES[n])) as Record<string, unknown>,
      );
      const r = runWrapper(dir);
      // Green: every one of those absent paths went unseen, which is the claim.
      expect(r.code, r.out).toBe(0);
      expect(r.out).toContain("all 4 relative artifact path(s) package.json declares are in the");
      // And the sentence says exactly which fields, in the gate's own words.
      expect(r.out).toContain(`Known-unread: ${names.join(", ")}.`);
      expect(r.out).toContain("does NOT cover every field that can name a file");
    },
    SPAWN_TIMEOUT,
  );

  it(
    "THE DISCLOSURE PRINTS OUTSIDE EVERY BRANCH, ON THE SMALLEST DECLARED SET THERE CAN BE",
    () => {
      // The sentence sat inside the "all N paths are packed" branch for one commit
      // while the docblock said it printed every run. The run where a still-unread
      // field could hide is the one with the least declared beside it, and this
      // fixture is that run: it declares ONE path and declares its trees ONLY
      // through `directories`, which is what the sentence names.
      //
      // RE-EXPRESSED, AND THE INPUT IS WHY. This case used to declare NOTHING at
      // all and assert the pass line's zero-declared branch. The shared body
      // REFUSES that manifest (nets 1, 3 and 4 all grade the one set, so an empty
      // set makes three of them vacuous), which is the refusal the 297-line variant
      // carried and this one did not, so the branch is unreachable and was deleted
      // with it. The refusal has its own case in
      // `packages/script-utils/test/attw-shared.test.ts`; what THIS case is for,
      // the disclosure printing outside every branch, is unchanged and is asserted
      // on the smallest input that still reaches the pass line.
      const dir = join(root, "smallest-declared");
      writePkg(
        dir,
        {
          name: "attw-gate-fixture-smallest-declared",
          version: "1.0.0",
          main: "./index.js",
          directories: { lib: "./absent-lib" },
          files: ["index.js", "index.d.ts"],
        },
        {
          "index.js": "module.exports.a = 1;\n",
          "index.d.ts": "export declare const a: number;\n",
        },
      );
      const r = runWrapper(dir);
      expect(r.code, r.out).toBe(0);
      // One declared path, and the `directories` trees beside it went unseen: if the
      // field were read, `./absent-lib` would have reddened net 1 before attw ran.
      expect(r.out).toContain("all 1 relative artifact path(s) package.json declares are in the");
      expect(r.out).not.toContain("./absent-lib");
      expect(r.out).toContain(`Known-unread: ${knownUnreadFields().join(", ")}.`);
    },
    SPAWN_TIMEOUT,
  );

  it(
    "`directories` STAYS UNREAD ON A MEASURED GRAMMAR GROUND, NOT A POPULARITY ONE",
    () => {
      // The reason the other five were retired on was "no user in this org". That
      // is not a reason to leave a hole open, and it is not the reason here.
      // `directories` names DIRECTORIES and every net grades FILES, so reading it
      // with the machinery that reads `bin` would be wrong in both directions at
      // once. Measured on a package whose `directories` trees are FULLY PACKED:
      const dir = join(root, "directories-grammar");
      writePkg(
        dir,
        {
          name: "attw-gate-fixture-directories-grammar",
          version: "1.0.0",
          directories: { bin: "./binscripts", man: "./mandir" },
          files: ["binscripts", "mandir"],
        },
        {},
      );
      mkdirSync(join(dir, "binscripts"), { recursive: true });
      mkdirSync(join(dir, "mandir"), { recursive: true });
      writeFileSync(join(dir, "binscripts", "tool.js"), "#!/usr/bin/env node\n");
      writeFileSync(join(dir, "mandir", "page.1"), ".TH PAGE 1\n");

      const packed = run("npm", ["pack", "--dry-run", "--json"], dir);
      expect(packed.code, packed.out).toBe(0);
      // stdout ALONE: npm writes config warnings to stderr on this box, and folding
      // them into the document would make this parse fail for the wrong reason.
      const doc: unknown = JSON.parse(packed.stdout);
      // npm 10 and 11 report an ARRAY of tarballs, and npm 12 an OBJECT keyed by
      // package name. One fixture, one entry either way: anything else and the
      // assertions below would be graded against a document this test did not ask
      // for, so it reds here instead.
      const entries = (Array.isArray(doc) ? doc : Object.values(doc as object)) as {
        files: { path: string }[];
      }[];
      expect(entries.length, packed.stdout).toBe(1);
      const report = entries[0];
      expect(report, packed.stdout).toBeDefined();
      const listed: string[] = (report?.files ?? []).map((f) => f.path);

      // (a) NET 3 WOULD MISS ON A CORRECTLY PACKED PACKAGE. npm's listing carries
      //     the files inside the directory and no entry for the directory itself,
      //     so `packed.files.has("binscripts")` is false however well it packed:
      //     a false red for the healthy case, which is the worst kind.
      expect(listed).toContain("binscripts/tool.js");
      expect(listed).toContain("mandir/page.1");
      expect(listed).not.toContain("binscripts");
      expect(listed).not.toContain("mandir");

      // (b) NET 1 WOULD PASS IT BLIND, from the other side: its test is "missing or
      //     zero bytes", and a directory stats non-zero without anything being in
      //     it. So neither net grades what the field actually promises. This asserts
      //     a FILESYSTEM property rather than the gate's, deliberately: on a
      //     filesystem that reported 0-byte directories it would red, and it should,
      //     because half the reason `directories` stays unread would have changed.
      expect(statSync(join(dir, "binscripts")).size).toBeGreaterThan(0);
      expect(statSync(join(dir, "binscripts")).isDirectory()).toBe(true);

      // Reading `directories` therefore needs a PREFIX test against the packed
      // list, a second grading rule and not a wider field set. That is out of this
      // slice deliberately, and the pass line says so.
    },
    SPAWN_TIMEOUT,
  );
});

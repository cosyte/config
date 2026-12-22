/**
 * The internal-reference gate lists the index once and reads the pathspecs itself.
 *
 * What is held here: the gate reads exactly the files `git ls-files` names for the same pathspecs,
 * whatever the names look like, and it starts two git processes for the pathspecs it reads itself.
 * A pathspec it does not read goes to git, so it costs more processes and changes no answer.
 *
 * Every id in this file is invented for the test.
 */

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { runInternalRefsScan } from "../internal-refs.js";

/** File names a pathspec reader could get wrong. Each file carries one finding. */
const NAMES = [
  "README.md",
  "readme.txt",
  "docs/page.md",
  "docs/page.mdx",
  "docs/deep/er/page.md",
  "docs/page+one.md",
  "docs/pageXone.md",
  "docs/a b.md",
  "docs/.hidden.md",
  "docs/caf\u00e9.md",
  "docs-content/page.md",
  "docsX/page.md",
  "notes/docs/page.md",
  "lib/one.js",
  "lib/sub/two.js",
  "lib/sub/three.jsx",
];

/** Names Windows cannot hold. */
const POSIX_NAMES = [
  "docs/page?.md",
  "docs/page[1].md",
  "docs/*.md/inside.txt",
  'docs/a"quote.md',
  "docs/tab\there.md",
  "docs/line\nbreak.md",
  "docs/back\\slash.md",
];

const names = process.platform === "win32" ? NAMES : [...NAMES, ...POSIX_NAMES];

let root: string;
let trace: string;

function git(...args: string[]): string {
  return execFileSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function write(path: string, contents: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), contents);
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "irefs-listing-"));
  trace = join(root, "..", `${root.split(/[\\/]/).pop() ?? ""}.trace`);
  git("init", "-q", ".");
  git("config", "user.email", "scratch@example.invalid");
  git("config", "user.name", "Scratch");
  git("config", "commit.gpgsign", "false");
  write("package.json", JSON.stringify({ name: "scratch", files: [] }));
  for (const name of names) write(name, "Row CFG-91 is open.\n");
  git("add", "-A");
  git("commit", "-q", "-m", "scratch");
  // Staged and never committed, which the index carries; and never staged, which it does not.
  write("docs/staged.md", "Row CFG-91 is open.\n");
  git("add", "docs/staged.md");
  write("docs/untracked.md", "Row CFG-91 is open.\n");
  // A submodule's entry: a commit id with no bytes here.
  git("update-index", "--add", "--cacheinfo", `160000,${git("rev-parse", "HEAD").trim()},vendor`);
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(trace, { force: true });
});

/** Run the gate, counting the git processes it starts from git's own trace. */
function run(config: Record<string, unknown>) {
  let out = "";
  let err = "";
  writeFileSync(trace, "");
  const before = process.env.GIT_TRACE2_EVENT;
  process.env.GIT_TRACE2_EVENT = trace;
  let code: number;
  try {
    code = runInternalRefsScan({
      projectPrefixes: ["HL7"],
      standardsDesignations: ["HL7-V2"],
      accountedTarballFiles: [],
      exitCodes: { clean: 0, hits: 1, refuse: 2 },
      repoRoot: root,
      write: { out: (s: string) => (out += s), err: (s: string) => (err += s) },
      ...config,
    } as never);
  } finally {
    if (before === undefined) delete process.env.GIT_TRACE2_EVENT;
    else process.env.GIT_TRACE2_EVENT = before;
  }
  const processes = readFileSync(trace, "utf8").split('"event":"start"').length - 1;
  return { code, out, err, processes };
}

/** The files a report names, in its order. A name may hold a line break. */
function reported(err: string): string[] {
  return [...err.matchAll(/^\[internal tracking row id\] ([^]*?):1: /gm)].map((m) => m[1] ?? "");
}

/** What git lists for these pathspecs, without the two entries that hold no finding. */
function listed(specs: string[]): string[] {
  return git("ls-files", "-z", "--", ...specs)
    .split("\0")
    .filter((path) => path !== "" && path !== "vendor" && path !== "package.json");
}

describe("the gate reads the files git lists, with one listing", () => {
  it.each([
    [["README.md"]],
    [["docs"]],
    [["README.md", "docs", "lib"]],
    [["docs/page.md", "docs"]],
    [["docs/page.m*"]],
    [["docs/*.md"]],
    [["docs/**/*.md"]],
    [["*.md"]],
    [["*"]],
    [["docs*"]],
    [["docs/page+one.md"]],
    [["docs/a b.md"]],
    [["docs/.hidden.md"]],
    [["lib", "vendor"]],
    [["docs", ":(exclude)docs/deep"]],
    [["docs", ":(exclude)docs/*.md"]],
    [["docs", ":!docs/deep", ":^docs/page.md"]],
    [["lib", ":(exclude)nowhere"]],
    [[":(exclude)docs"]],
    [[":(glob)lib/**/*.js"]],
  ])("%j", (specs) => {
    const expected = listed(specs);
    expect(expected.length).toBeGreaterThan(0);
    const result = run({ surfacePaths: specs });
    expect(result.code, result.err).toBe(1);
    expect(reported(result.err)).toEqual(expected);
    // One to find the top level and one to list the index.
    expect(result.processes).toBe(2);
  });

  it.each([
    [["docs/"]],
    [["./docs"]],
    [["."]],
    [["docs/../lib"]],
    [["docs//page.md"]],
    [["docs/page?.md"]],
    [["docs/page[+X]one.md"]],
    [["docs/caf\u00e9.md"]],
    [[":(glob)docs/*.md"]],
    [[":(glob)**/page.md"]],
    [[":(icase)readme.md"]],
    [[":(top)docs"]],
    [[":/docs"]],
    [["docs", ":(exclude,glob)docs/*.md"]],
    [["docs", ":!/docs/deep"]],
  ])("%j is left to git, with the same answer", (specs) => {
    const expected = listed(specs);
    expect(expected.length).toBeGreaterThan(0);
    const result = run({ surfacePaths: specs });
    expect(result.code, result.err).toBe(1);
    expect(reported(result.err)).toEqual(expected);
    expect(result.processes).toBeGreaterThan(2);
  });

  it.each([
    ["a path nothing is tracked under", "nowhere", "'nowhere' is not tracked"],
    ["the start of a name", "doc", "'doc' is not tracked"],
    ["a name in another case", "DOCS", "'DOCS' is not tracked"],
    ["a file never staged", "docs/untracked.md", "'docs/untracked.md' is not tracked"],
    ["a path inside a submodule", "vendor/x.md", "could not enumerate the surface path"],
    ["a path outside the repository", "../x.md", "could not enumerate the surface path"],
  ])("refuses %s", (_label, spec, message) => {
    const result = run({ surfacePaths: ["README.md", spec] });
    expect(result.code).toBe(2);
    expect(result.err).toContain(message);
    expect(result.out).toBe("");
  });

  it("still starts two processes with every pass on", () => {
    write("src/index.ts", '/** Fine. */\nexport const a = "fine"; // Row CFG-91.\n');
    write("src/made/table.ts", '/** Fine. */\nexport const b = "Row CFG-92";\n');
    git("add", "src");
    const result = run({
      surfacePaths: ["package.json"],
      sourceDocComments: { enabled: true, paths: ["src/*.ts", "src/**/*.ts"] },
      sourceStringLiterals: { enabled: true, paths: ["src/*.ts", ":(exclude)src/made/*.ts"] },
    });
    expect(result.code, result.err).toBe(1);
    expect(result.err).toContain("/ comment] src/index.ts:2");
    // Excluded from the literal pass, so from the default literal pass as well.
    expect(result.err).not.toContain("src/made/table.ts");
    expect(result.processes).toBe(2);
    git("rm", "-rqf", "src");
  });

  it("refuses when git cannot list the index", () => {
    const broken = mkdtempSync(join(tmpdir(), "irefs-broken-index-"));
    try {
      execFileSync("git", ["-C", broken, "init", "-q", "."]);
      writeFileSync(join(broken, ".git", "index"), "not an index");
      const result = run({ repoRoot: broken, surfacePaths: ["README.md"] });
      expect(result.code).toBe(2);
      expect(result.err).toContain("git could not enumerate the surface path 'README.md'");
    } finally {
      rmSync(broken, { recursive: true, force: true });
    }
  });

  it.runIf(process.platform !== "win32")("refuses a tracked link to nothing", () => {
    symlinkSync("missing.md", join(root, "lib", "gone.md"));
    git("add", "lib/gone.md");
    const result = run({ surfacePaths: ["lib"] });
    expect(result.code).toBe(2);
    expect(result.err).toContain("lib/gone.md");
    git("rm", "-qf", "lib/gone.md");
  });
});

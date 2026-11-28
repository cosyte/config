/**
 * A SYMBOLIC LINK ON ANY PATH THE SCAN READS IS REFUSED, NEVER FOLLOWED.
 *
 * THE DEFECT. A named path was normalised with `resolve()`, which is lexical, and then checked with
 * `existsSync` and `statSync` and read with `readFileSync`, all three of which follow a link. So a
 * named path that is, or passes through, a link was read through it: a link to a clean file
 * reported clean, and a link out of the repository read a file outside it. A scan root under a
 * linked directory was walked on the far side of the link the same way. Each spelling below was
 * seen reading through the link (or refusing for another reason, with no word of a link) before
 * the fix.
 *
 * WHAT IS PINNED AND WAS ALREADY TRUE: a link the walk meets inside a root, to a file or to a
 * directory, is refused (a `Dirent` is an `lstat` answer), and the `--staged` and index routes read
 * blobs from git by path or object id, never from the working tree, and refuse a mode-120000 entry.
 *
 * SECURITY / PHI: every payload here is SYNTHETIC. `123-45-6789` is a reserved, never-issued dashed
 * shape. Nothing is written anywhere but throwaway temp directories this suite removes afterwards.
 * SECURITY: every subprocess call uses spawnSync with array args. No exec, no shell form.
 */

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { exemptsMarkdown, runPhiScan } from "../phi-scan.js";

/** A synthetic dashed identifier the cross-cutting floor detects. Never issued by anyone. */
const SSN = "123-45-6789";

const CODES = { clean: 0, hits: 1, refuse: 2 } as const;

const ENGINE = join(import.meta.dirname, "..", "phi-scan.js");

type Config = Parameters<typeof runPhiScan>[0];

/** Holds the repository and, beside it, a directory outside it that the links point into. */
let base: string;
let repo: string;
let outside: string;

function git(args: string[], cwd = repo): { code: number; out: string } {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  return { code: r.status ?? -1, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}

function abs(rel: string): string {
  return join(repo, ...rel.split("/"));
}

function write(rel: string, content: string, root = repo): void {
  const target = join(root, ...rel.split("/"));
  mkdirSync(join(target, ".."), { recursive: true });
  writeFileSync(target, content, "utf8");
}

function run(config: Partial<Config> = {}): { code: number; out: string } {
  let out = "";
  const sink = (chunk: unknown): boolean => {
    out += String(chunk);
    return true;
  };
  const err = vi.spyOn(process.stderr, "write").mockImplementation(sink);
  const std = vi.spyOn(process.stdout, "write").mockImplementation(sink);
  try {
    const code = runPhiScan({
      repoRoot: repo,
      argv: [],
      exitCodes: CODES,
      scanRoots: ["."],
      isStagedReadable: exemptsMarkdown,
      ...config,
    });
    return { code, out };
  } finally {
    err.mockRestore();
    std.mockRestore();
  }
}

/**
 * A refusal at exit 2 that names the link and says nothing from the far side of it. A named path
 * is refused in its own sentence; the walk lists each entry it refused as `<path> (<kind>)`.
 */
function expectLinkRefusal(
  r: { code: number; out: string },
  link: string,
  form: "named" | "walk" = "named",
): void {
  expect(r.code, r.out).toBe(2);
  expect(r.out).toContain(
    form === "named" ? `symbolic link (${link})` : `${link} (a symbolic link)`,
  );
  expect(r.out).not.toContain(SSN);
  expect(r.out).not.toContain(basename(outside));
}

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "phi-scan-links-"));
  repo = join(base, "repo");
  outside = join(base, "elsewhere");
  write("record.txt", `id ${SSN}\n`, outside);
  write("inner/record.txt", `id ${SSN}\n`, outside);
  write("scripts/phi-allow-list.txt", "EMAILDOMAIN example.com\n");
  write("src/clean.ts", "export const x = 1;\n");
  git(["init", "-q", "."]);
  git(["config", "user.email", "probe@example.com"]);
  git(["config", "user.name", "probe"]);
  git(["config", "commit.gpgsign", "false"]);
  git(["add", "-A"]);
  git(["commit", "-q", "-m", "fixture", "--no-verify"]);
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

describe("a named path that is, or passes through, a symbolic link", () => {
  it.each(["src/link.ts", "src/link.ts/"])(
    "refuses %s, a link to a clean file in the repository, which used to report clean",
    (spelling) => {
      symlinkSync(abs("src/clean.ts"), abs("src/link.ts"));
      expectLinkRefusal(run({ argv: [spelling] }), "src/link.ts");
    },
  );

  it.each(["src/out.txt", "src/out.txt/.", "nope/../src/out.txt", "<absolute>/src/out.txt"])(
    "refuses %s, a link out of the repository, which used to read the file outside it",
    (spelling) => {
      symlinkSync(join(outside, "record.txt"), abs("src/out.txt"));
      const named = spelling.replace("<absolute>", repo);
      expectLinkRefusal(run({ argv: [named] }), "src/out.txt");
    },
  );

  it("refuses a link named after `--`, whose name reads as a flag", () => {
    symlinkSync(join(outside, "record.txt"), abs("--lk"));
    expectLinkRefusal(run({ argv: ["--", "--lk"] }), "--lk");
  });

  it("refuses a dangling link as a link, not as a missing file", () => {
    symlinkSync(join(outside, "gone.txt"), abs("src/gone.ts"));
    const r = run({ argv: ["src/gone.ts"] });
    expectLinkRefusal(r, "src/gone.ts");
    expect(r.out).not.toContain("File not found");
  });

  it("refuses a link to a directory, and a file named through it", () => {
    symlinkSync(outside, abs("src/dir"));
    const named = run({ argv: ["src/dir"] });
    expectLinkRefusal(named, "src/dir");
    expect(named.out).not.toContain("Not a regular file");
    expectLinkRefusal(run({ argv: ["src/dir/record.txt"] }), "src/dir");
  });

  it("refuses a spelling that walks through a link and back out of it with `..`", () => {
    symlinkSync(outside, abs("linked"));
    expectLinkRefusal(run({ argv: ["linked/../src/clean.ts"] }), "linked");
  });

  it("refuses a link outside the repository that the spelling passes through", () => {
    symlinkSync(repo, join(base, "alias"));
    expectLinkRefusal(run({ argv: ["../alias/src/clean.ts"] }), "../alias");
  });

  it("refuses from the command line at exit 2, naming the path and printing nothing from the far side", () => {
    symlinkSync(join(outside, "record.txt"), abs("src/out.txt"));
    const r = spawnSync(process.execPath, [ENGINE, "src/out.txt"], { cwd: repo, encoding: "utf8" });
    const out = `${r.stdout}${r.stderr}`;
    expect(r.status, out).toBe(2);
    expect(out).toContain("src/out.txt");
    expect(out).toContain("symbolic link");
    expect(out).not.toContain(SSN);
  });

  it("still reads a regular file, and a link whose name only starts the same is not on its path", () => {
    write("src/ab.txt", `id ${SSN}\n`);
    symlinkSync(outside, abs("src/a"));
    const r = run({ argv: ["src/ab.txt"] });
    expect(r.code, r.out).toBe(1);
    expect(r.out).not.toContain("symbolic link");
  });

  it("splits a POSIX spelling on `/` only: a backslash is part of a file name there", () => {
    write("src/a\\b.txt", `id ${SSN}\n`);
    symlinkSync(outside, abs("src/a"));
    const r = run({ argv: ["src/a\\b.txt"] });
    expect(r.code, r.out).toBe(1);
    expect(r.out).not.toContain("symbolic link");
  });

  it("says why in a fixed sentence, naming the path as given and the link", () => {
    symlinkSync(join(outside, "record.txt"), abs("src/out.txt"));
    const r = run({ argv: ["nope/../src/out.txt"] });
    expect(r.out).toBe(
      "[phi-scan] refusing the scan: nope/../src/out.txt is or passes through a symbolic link " +
        "(src/out.txt). The scan never reads through a link: what is on the other side is not " +
        "this path's content, and it may be outside the repository. Name a regular file, or " +
        "replace the link with one.\n",
    );
  });

  it("does not refuse a repository root that is itself a link", () => {
    const root = join(base, "repo-via");
    symlinkSync(repo, root);
    const r = run({ repoRoot: root, argv: ["./src/clean.ts"] });
    expect(r.code, r.out).toBe(0);
  });

  it("does not refuse the repository root, or an ancestor of it, reached through a link", () => {
    // Where the caller keeps the repository is not part of the corpus: a temp directory is often
    // reached through a link, and an absolute spelling of a file inside passes through all of it.
    symlinkSync(base, join(tmpdir(), basename(base) + "-via"));
    const via = join(tmpdir(), basename(base) + "-via");
    try {
      const root = join(via, "repo");
      for (const spelling of ["./src/clean.ts", join(root, "src", "clean.ts")]) {
        const r = run({ repoRoot: root, argv: [spelling] });
        expect(r.code, `${spelling}: ${r.out}`).toBe(0);
      }
    } finally {
      rmSync(via, { force: true });
    }
  });
});

describe("a symbolic link on the walk's path", () => {
  it("refuses a scan root under a linked directory, which used to be walked through the link", () => {
    symlinkSync(outside, abs("corpus"));
    expectLinkRefusal(run({ scanRoots: ["corpus/inner"] }), "corpus", "walk");
  });

  it("still refuses a scan root that is itself a link", () => {
    symlinkSync(outside, abs("corpus"));
    expectLinkRefusal(run({ scanRoots: ["corpus"] }), "corpus", "walk");
  });

  it("still refuses a link inside a root, to a file or to a directory, without following it", () => {
    symlinkSync(join(outside, "record.txt"), abs("src/out.txt"));
    symlinkSync(outside, abs("src/dir"));
    const r = run({ scanRoots: ["src"] });
    expect(r.code, r.out).toBe(2);
    expect(r.out).toContain("src/out.txt (a symbolic link)");
    expect(r.out).toContain("src/dir (a symbolic link)");
    expect(r.out).not.toContain(SSN);
    expect(r.out).not.toContain(basename(outside));
  });

  it("still refuses a staged link, reading nothing through it", () => {
    symlinkSync(join(outside, "record.txt"), abs("src/out.ts"));
    git(["add", "src/out.ts"]);
    const r = run({ argv: ["--staged"] });
    expect(r.code, r.out).toBe(2);
    expect(r.out).toContain("src/out.ts (a symbolic link)");
    expect(r.out).not.toContain(SSN);
    expect(r.out).not.toContain(basename(outside));
  });
});

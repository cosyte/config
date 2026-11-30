---
"@cosyte/script-utils": patch
---

The PHI scan (`runPhiScan`, `cosyte-phi-scan`) now reads Markdown files: the default `isWalkReadable` reads every file, and `cosyte-phi-scan` reads every file on every route, where both used to leave every `.md` file out.

Before, a tracked `.md` file was read by neither sweeping route, so a value in `README.md`, `CHANGELOG.md` (both ship in a package), a docs page or a decision record reached no gate, while the same file named on the command line was scanned. A repository that passes its own `isWalkReadable` or `isStagedReadable` is unaffected; `exemptsMarkdown` is still exported for a caller that chooses to leave Markdown out.

What a caller must change: a repository that relies on the default now has its Markdown files scanned, and a genuinely synthetic value in one is declared in `scripts/phi-allow-list.txt` like any other (an `EMAILDOMAIN` for an address, an `ID` for an identifier, or the line the repository's field detector reads), or the file is named in `excludedPaths` or `scripts/phi-scan.exclude` with a written reason. A test that expected a `.md` file to be skipped by default expects it to be read.

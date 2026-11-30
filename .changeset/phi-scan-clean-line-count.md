---
"@cosyte/script-utils": patch
---

The PHI scan's clean line (`runPhiScan`, `cosyte-phi-scan`) now says how many files it read, as `[phi-scan] OK: no hits (12 file(s) scanned)`, where it used to print a bare `OK: no hits` that read the same over no files as over a whole corpus.

The count is of distinct paths whose bytes the run actually read, on every route, so `--staged` with nothing staged prints `(0 file(s) scanned)`. A run that skipped an untracked file gone between enumeration and read prints both, as `(12 file(s) scanned, 1 untracked file(s) skipped, see stderr)`. Hits and refusals print what they printed before.

What a caller must change: a test that compares the clean line whole (`toBe("[phi-scan] OK: no hits\n")`), or matches the skipped form from its opening parenthesis, compares the new line or matches `OK: no hits` alone.

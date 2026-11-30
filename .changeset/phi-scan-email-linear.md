---
"@cosyte/script-utils": patch
---

The PHI scan's email check (`runPhiScan`, `cosyte-phi-scan`) now reads a file in time linear in its length, so a long run of digits joined by dashes or dots no longer takes seconds to scan.

It used to try a match from every digit of such a run and read the run to its end each time, which took about 4 seconds for a 64 KB file and 36 seconds for a 200 KB one. It now tries a match once for each `@` sign. It finds the same addresses as before, at the same places.

`emailMatches` is exported from `@cosyte/script-utils/phi-scan`: it yields the email matches the floor reads, the same ones `matchAll` finds with the floor's pattern, at the same offsets.

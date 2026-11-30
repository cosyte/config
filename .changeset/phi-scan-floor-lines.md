---
"@cosyte/script-utils": patch
---

A PHI scan hit from the cross-cutting floor (`runPhiScan`, `cosyte-phi-scan`) now names the line the dashed SSN shape or the email address is on, as `segment=(ssn) line 3 (dashed SSN pattern)`, where it used to name no line at all.

A line ends at CR LF, CR or LF, each one line end, so a hit in a CR-only file (HL7 v2 as it travels) names its own line rather than line 1. The line starts are found once per file, so placing every hit costs time in proportion to the file's length: a file with a hit on each of 40,000 lines is placed in well under a second. A hit that only the escape-decoded view of a JavaScript or TypeScript source finds names no line, since a decoded `\n` escape is a line break the file does not have.

What a caller must change: a test that matches a floor hit as `segment=(ssn) (dashed SSN pattern)` or `segment=(email) (email with non-test domain)` matches it with the line, as `segment=(ssn) line 1 (dashed SSN pattern)`, or matches the rule's words alone.

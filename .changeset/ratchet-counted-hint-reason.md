---
"@cosyte/script-utils": patch
---

`cosyte-ratchet` now reads the reason of a coverage hint that carries a count of lines, such as `/* v8 ignore next 3 -- reason */`, where it used to read the count as part of the text and report the hint as having no reason.

A hint like that in a pull request's changed code failed `cosyte-ratchet check --base` with no reason found. It now passes with its reason listed. A hint with a count and no reason still fails, as before.

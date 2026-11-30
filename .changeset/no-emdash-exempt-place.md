---
"@cosyte/script-utils": patch
---

`scripts/check-no-emdash.exclude` takes a new entry, `PATH exempt at line N`, that sets aside exactly one em or en dash on line N of PATH and fails the run when the scan does not find it there.

Before, frozen input that must keep a dash (a captured fixture a test reads byte for byte) could only be left out whole, which also left out every other line of the file. With an exempt place the file is read in full: a second dash on that line, or one anywhere else in the file, still fails. Because the declared dash must be found, each exempt place also shows that the scan read the file. The OK line counts the exempt places.

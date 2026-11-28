---
"@cosyte/script-utils": patch
---

The PHI scan (`runPhiScan`, `cosyte-phi-scan`) now refuses at the refuse code a named path, or a scan root, that is or passes through a symbolic link at any component, where it used to read through the link: a link to a clean file reported clean, and a link out of the repository read the file outside it.

The check is made on the spelling as given, before the path is normalized, so `src/link.ts/`, `src/link.ts/.`, `nope/../src/link.ts`, a link to a directory, a file named through one, and a dangling link (which used to be reported as missing) all refuse the same way. The refusal names the path and the link, and never reads or prints what the link points at. The repository root and its ancestors are not checked, so a repository kept under a linked directory scans as before. The command line takes the repository root from the working directory, which the operating system reports with links resolved, so there an absolute path spelled through a linked parent directory is now refused rather than read; a relative path or `--staged` still scans. A link the walk meets inside a root, and a link in the git index or staged for a commit, were already refused and still are.

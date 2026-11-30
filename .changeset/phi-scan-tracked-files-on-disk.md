---
"@cosyte/script-utils": patch
---

The whole-repository PHI sweep (`runPhiScan`, `cosyte-phi-scan`) now reads the working-tree copy of a tracked file outside every scan root, where it used to read only the bytes git carries there, so an unstaged edit to such a file is scanned on a local run.

Before, a value added to a tracked file outside the roots and not yet staged was never opened, so a local run reported clean over what the next commit would carry; CI, reading a clean checkout, was unaffected. The copy on disk is now read when it is a regular file and no component of its path is a symbolic link, and the bytes git carries are read as well when the two differ, as they already were for a file under a root. A copy that is missing, a directory, or a link is not read, and the bytes git carries there are read as before.

What a caller must change: a hit in such a file used to name the path with ` (git index)` after it; when the copy on disk carries the value, the hit now names the bare path, as a hit under a root does. A test that expects the label for a tracked file outside its roots that is also on disk expects the bare path.

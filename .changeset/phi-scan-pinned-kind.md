---
"@cosyte/script-utils": patch
---

`cosyte-phi-scan` and `runPhiScan` now refuse a listed file that is no longer a regular file when it is read, even when its device and inode are the ones that were checked. A named pipe that had taken over the inode of a listed file read as empty, so the scan could count it as clean.

The refusal is the existing one, `the file changed between the check and the read, so it was not read`, at the exit code for a scan that could not run. A directory in the same position was already refused, with the system's own read error; it now gets this message. A regular file is read as before.

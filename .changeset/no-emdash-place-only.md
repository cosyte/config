---
"@cosyte/script-utils": patch
---

`cosyte-no-emdash` (and the packed `check-no-emdash.sh`) now reports each hit by its place alone, `path:line` for a tracked file and `LABEL:line` for text read with `--stdin`, where it used to print the whole matched line.

A report that quotes the line copies whatever else the line held into the log that reads it, and `--stdin` reads pull request titles, bodies and commit messages. What is refused, the exit codes and the OK line are unchanged. A tool that read the old `path:line:text` output now reads `path:line`.

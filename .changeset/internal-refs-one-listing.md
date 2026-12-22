---
"@cosyte/script-utils": patch
---

`cosyte-internal-refs` and `runInternalRefsScan` now start two git processes per run, where a library with five surface paths started 13. Starting them is most of what the gate costs on Windows. They used to ask git once for each surface path and once for each source pass; they now list the index once and read the paths from that listing.

The files read, the findings and the refusals are the same. A path written with a pattern the gate does not read itself, such as `?`, `[...]`, a trailing slash or `:(icase)`, still goes to git, so it gets git's answer and costs one more process each time it is asked. A listing over 1 MiB, which used to be refused as one git could not produce, is now read.

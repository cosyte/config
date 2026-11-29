---
"@cosyte/script-utils": patch
---

`cosyte-api-surface` now writes the same record on every machine and for a build in any folder: a type the declarations use but do not export prints as `import("./index").Name` instead of with the absolute path of the build, and every peer dependency resolves from the package root.

Before, a record that named such a type held the path of the machine that wrote it, and a build read from outside the package (with `--declarations`) lost the types its declarations take from the package's peers, so the check reported drift where the surface had not moved. A peer dependency that is not optional and is not installed now stops the check at exit 2, since its types would print as `any`.

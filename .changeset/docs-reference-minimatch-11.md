---
"@cosyte/process": patch
---

`cosyte-docs-reference` now runs in a repository that overrides minimatch to 11, where it used to fail with "mini.matchOne is not a function" on any package whose source has a subfolder.

TypeDoc 0.28 walks the folders under each entry point with `Minimatch#matchOne`, which minimatch 11 made private. Before TypeDoc runs, the generator gives the minimatch copy TypeDoc imports that method back when it lacks one, answering TypeDoc's question as minimatch 10 does. A repository may drop a `typedoc>minimatch` override it kept only for this.

---
"@cosyte/script-utils": patch
---

`cosyte-docs-content` now accepts a folder at the top of `examples/` as the example of a page `example-<name>.md`, where it used to fail every such page with "there is no example for this page" unless a `.ts`, `.mts`, `.js` or `.mjs` file had that name.

A Terraform module's examples are root modules, folders of files, so a module could not pass the check. A page whose example is a folder must still be listed under Examples; it is not held to the four headings or the Code section, since no one file is its code. No folder is asked for a page, so a folder of data needs none. Script examples are held exactly as before.

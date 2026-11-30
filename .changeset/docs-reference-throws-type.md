---
"@cosyte/process": patch
---

`cosyte-docs-reference` now writes the type a `@throws` tag names into the page, as code ahead of the tag's text (`` `RangeError` When the input is empty. ``), where it used to drop `{RangeError}` and print only the text.

What a caller must change: a package whose comments use `@throws {Type}` runs `cosyte-docs-reference` once and commits the regenerated pages, or `cosyte-docs-reference --check` reports them as differing from the source.

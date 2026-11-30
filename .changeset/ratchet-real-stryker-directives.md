---
"@cosyte/script-utils": patch
---

`findExceptionComments` and `cosyte-ratchet check --base` now count a `Stryker disable` directive only where Stryker reads one: at the start of a line comment, naming at least one mutator Stryker knows or `all`.

They used to count the words anywhere on a line, so a comment or a string that quoted a directive, or a sentence that opened with the words, was listed as an exception to the mutation rule. A `//` inside a string, inside a block comment, or after a comment has opened is now read as text.

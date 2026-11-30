---
"@cosyte/script-utils": patch
---

`findExceptionComments` and `cosyte-ratchet check --base` now count a `Stryker disable` directive exactly where Stryker reads one: at the start of a line comment or a block comment, naming at least one mutator Stryker knows or `all`.

They used to count the words anywhere on a line, so a comment or a string that quoted a directive, or a sentence that opened with the words, was listed as an exception to the mutation rule. A comment marker inside a string, or inside a comment already open, is now read as text. A directive in a block comment (`/* Stryker disable next-line all: reason */`) is now counted, and the list of mutators is read as Stryker reads it, up to the first character that is not a letter, comma or space: `all4` and `all, 4x` disable all mutators with no reason given, so the ratchet now asks for one.

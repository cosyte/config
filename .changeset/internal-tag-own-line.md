---
"@cosyte/eslint-config": patch
---

The lint message for an export with no `@example` now also says that an `@internal` tag exempts an export only when the tag starts its own line in the doc comment. Written after other text on a line, the tag is part of that text, and the message did not say so.

The new sentence follows the old one, `Missing JSDoc @example declaration.`, which is unchanged. What `jsdoc/require-example` reports, where, and its fix do not change.

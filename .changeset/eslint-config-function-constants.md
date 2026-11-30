---
"@cosyte/eslint-config": patch
---

In the library rules, `jsdoc/require-example` now also reports an exported constant that holds an arrow function or a function expression with no `@example`, as it already did for an exported function or class.

Before, `export const twice = (n: number) => n * 2;` passed with a doc comment and no `@example`, because no context the rule listed could find that comment. A constant that holds a value still owes no `@example`.

What a caller must change: give each exported constant that holds a function an `@example`, or `@internal` when it is not public API; `pnpm lint` names each one.

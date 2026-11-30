---
"@cosyte/script-utils": patch
---

`checkDocsContent` and `cosyte-docs-content` now pass an example page with no example in `examples/` when the page carries no code, and `IMPERATIVE_VERBS` now holds "destroy" and "place".

An example page with no example used to fail under `example-page` whatever it held. It still fails when it carries code (a fenced block at any indent, a `## Code` heading, or a `<pre>`, `<code>` or `<CodeBlock>` element), since that code has no file to be written from. A page that carries none is held only to its place under Examples. A how-to guide titled "Destroy a deployment" or "Place it in your network" no longer fails `howto-title`.

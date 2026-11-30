---
"@cosyte/test-utils": patch
---

New `assertAsyncProperty(name, property, options)` runs an async property (`fc.asyncProperty`) at the shared depth, seed and path, and rejects with the same replayable failure `assertProperty` throws.

A package whose properties await (a transport, a pipeline) had to call `fc.assert` itself and lost `COSYTE_PROPERTY_RUNS`, `COSYTE_PROPERTY_SEED` and `COSYTE_PROPERTY_PATH`.

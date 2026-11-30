---
"@cosyte/vitest-config": patch
---

`cosyteVitest()` is now declared to return `ViteUserConfig` from `vitest/config`, where it named `UserConfig`, which Vitest 4.1 and 5 no longer export from that entry point.

With `skipLibCheck`, the missing name made the return type an error type that behaves as `any`, so a misspelled key in a config built from it passed the type check. It now type-checks as Vitest's config.

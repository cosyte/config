---
"@cosyte/script-utils": patch
---

`runPhiScan --staged` now refuses a staged symbolic link or gitlink wherever it sits, as the whole-repository sweep refuses it, where it used to refuse one only when the caller's `isStagedReadable` admitted the path.

Before, a staged link whose name the caller's staged scope declined passed the commit gate at exit 0: a link named `notes.md` under a Markdown read filter, or any link outside a narrow staged scope, while the sweep CI runs refused the same entry. A link's name says nothing about what it points at, so the staged route now applies the sweep's own rule: every staged entry that is not a regular blob, and that `excludedPaths` does not name, is refused at the refuse code, naming the path and never the link's target. Which regular files a commit is blocked on is still `isStagedReadable`'s decision alone.

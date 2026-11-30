---
"@cosyte/script-utils": patch
---

`cosyte-docs-content` now reads a Reference page as a configuration or command reference, which must name its source in `held_by`, only when its title also uses the surface word (cli, command, config, options, settings and the rest) as a word of its own.

Before, any page id holding one of those words counted, so a page such as `cosyte-cli` titled "The cosyte-cli skill" was asked for a `held_by` it has no reason to carry. A page whose id and title both name the surface, such as `configuration-reference` titled "Configuration reference", is held exactly as before.

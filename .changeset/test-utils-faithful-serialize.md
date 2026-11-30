---
"@cosyte/test-utils": patch
---

New runner `faithfulSerializeProperty({ arbitrary, parse, serialize })` checks that `serialize(parse(raw))` is `raw` over wire text the parser accepts as written, quirks included, and `firstDifference(a, b)` gives the first offset where two strings differ.

`roundTripProperty` starts from generated spec-valid values, which are already canonical, so a serializer that rewrites what it read into canonical form passes it. The new runner starts from the parser's own arbitrary of accepted, non-canonical text, and a failure names the first offset that differs and the two lengths, never the text.

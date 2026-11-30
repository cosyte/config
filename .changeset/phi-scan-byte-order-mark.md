---
"@cosyte/script-utils": patch
---

The PHI scan (`runPhiScan`, `cosyte-phi-scan`) now hands a field detector the text of a file without a leading UTF-8 byte order mark, so a detector that looks for its header at the start of the text (an HL7 `MSH` segment, an X12 `ISA`) finds it in a file that begins with one.

Before, the mark reached a detector as the first character of `text`, and a detector that tested the first segment for its header read none of the fields after it. Only one leading mark is dropped, as a UTF-8 decoder drops it; `bytes` still carries every byte of the file.

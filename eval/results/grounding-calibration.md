# Lexical claim-support calibration

Method: `curated_lexical_calibration`

Synthetic cases written with the proxy. Not an independent human evaluation and not semantic entailment; used only to show known behaviour and limits.

- Cases: 10
- Agreement with curated labels: 8/10 (80.0%)
- Verified precision: 66.7%
- Verified recall: 100.0%
- Curated-unsupported claims the proxy wrongly marked verified: c04, c06

| Case | Curated label | Lexical prediction | Match | Note |
| --- | --- | --- | --- | --- |
| c01 | verified | verified | yes | Exact supported definition. |
| c02 | verified | verified | yes | Supported statement with most content words in the passage. |
| c03 | verified | verified | yes | Supported trade-off statement. |
| c04 | unsupported | verified | NO | Opposite meaning using overlapping words (negation not detected by lexical overlap). |
| c05 | unsupported | unsupported | yes | Changed number that does not appear in the passage. |
| c06 | unsupported | verified | NO | Swapped subject and predicate using words from the passage. |
| c07 | cannot_judge | cannot_judge | yes | English claim citing a Bangla passage; lexical overlap cannot judge it. |
| c08 | verified | verified | yes | Bangla claim supported by a Bangla passage. |
| c09 | uncited | uncited | yes | Substantial statement with no citation marker. |
| c10 | unsupported | unsupported | yes | Unsupported number and wrong claim together. |

Known limitation: lexical overlap cannot reliably detect negation or subject/predicate swaps, and cross-language claims are `cannot_judge`. Semantic entailment has not been measured.

# Human and Semantic Evaluation Guide

The lexical claim check is a deterministic proxy, not semantic entailment.
Two separate evaluations are now available. Neither has been run yet with real
human reviewers or a live judge in this local pass; run them with owner
approval and record only what actually happens.

## 1. Model-judge semantic check (not human evaluation)

```bash
node eval/semantic.mjs --sample 8 --delay 20000
```

- Requires a configured live AI provider (repo-root `.env`). If none is set the
  script exits 2 and writes nothing.
- Generates a small live sample through the real AI Teacher pipeline, then asks
  the configured model to label each grounded supported/cross answer's
  faithfulness (`yes` / `partial` / `no` / `not_applicable`) and relevance
  (`yes` / `partial` / `no`) using only the cited passage text.
- Writes `eval/results/semantic.md` and `eval/results/semantic.json`.
- Labels are explicitly **LLM judge, NOT human evaluation**. Judge failures are
  counted separately and never as passes. The same provider chain may write and
  judge answers, so bias is possible; do not present the rate as independent
  human accuracy.
- This consumes provider quota. Use a small sample; do not run a full 51-row
  live pass casually.

## 2. Human review (a person fills the labels)

1. Run `node eval/run.mjs` (or use a live result JSON that has full `answer`
   and `citedPassages` fields).
2. Create a blank worksheet:

   ```bash
   node eval/human-sheet.mjs --limit 12
   ```

   This writes `eval/results/human-review-sheet.csv` with empty
   `human_faithful`, `human_relevant`, `human_note` and `reviewer` columns.

3. Give the sheet to someone who did not write the answers. For each row they
   read the question, answer and cited passages, then write:
   - `human_faithful`: `yes` (every factual claim supported by the cited
     passages), `partial` (some unsupported/unclear), `no` (main claim
     unsupported/contradicted) or `not_applicable` (no factual claim);
   - `human_relevant`: `yes` / `partial` / `no`;
   - `reviewer`: a name or initials;
   - optional short note.

   They must **not** see the automatic scores before labelling.

4. Score the filled sheet:

   ```bash
   node eval/score-human.mjs eval/results/human-review-sheet.csv --out eval/results/human-review-score.md
   ```

   Blank or invalid rows are reported as incomplete, never counted as passes.
   The script exits 1 when no valid human labels exist.

5. Keep the filled CSV private if the answer text contains coursework. Record
   only aggregate counts and reviewer names/roles in public docs.

## Honest status labels

- Until a person actually fills the sheet: **human evaluation NOT DONE**.
- Until `eval/semantic.mjs` runs with a live key: **semantic model-judge
  evaluation NOT DONE**.
- After both: report each separately. A model judge does not replace a human
  reviewer, and a 12-row worksheet is a pilot review, not a benchmark.

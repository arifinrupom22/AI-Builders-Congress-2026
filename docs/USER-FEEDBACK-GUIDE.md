# User Feedback Guide (ongoing survey)

Use this guide when real users try LearnSphere AI. Do not invent results or
write testimonials for them. Record only what actually happens.

## Survey

Feedback is collected through an ongoing Google Forms survey linked from the
README section **User Feedback & Validation**. Collected responses are kept in
the survey response sheet. Survey results stay private to the team; do not
publish respondents' personal information, and do not report participant
counts, ratings or findings until the responses are actually reviewed.

## Before testers arrive

1. Deploy the current local build with owner approval (do not push from the
   audit session). Confirm `/api/health` returns 200 and shows `environment`.
2. Apply `supabase/migrations/0001_init.sql` and
   `supabase/migrations/0003_shared_rate_limit.sql` on the deployed Supabase
   project. Confirm the shared limiter does not log its fallback warning.
3. Set production env vars in Render. Keep `AUTH_MODE=required`. Set AI
   provider keys if live answers should be tested; otherwise the app states it
   is in local/demo mode.
4. Let each tester create an account (or create separate test accounts). Do
   **not** reuse the owner's account for multiple people.
5. Keep the app open on a laptop and a 390 px phone-width view; check both.

## Short user script

Give each tester the same short tasks and ask them to think aloud:

1. Sign up / sign in and open Settings. Confirm the plan card shows Free and
   monthly usage.
2. Upload one of their own PDFs or notes (or a sample file). Wait for indexing.
3. Ask a question about their own material. Check the answer and open a
   citation. Ask a Bangla/Banglish follow-up and one multi-part question.
4. Ask a question the material clearly does not answer. Expect an honest
   refusal or general answer without fake citations.
5. Generate a quiz, answer one question, refresh the page and check it is still
   there.
6. On mobile width, open the navigation drawer, close it with Escape, open AI
   Teacher, check the composer is reachable and the conversation scrolls.

## What the survey collects (no secrets)

| Field | How |
|---|---|
| Role / course | e.g. CSE 2nd year |
| Device / browser | laptop / phone, Chrome/Safari |
| Upload succeeded? | yes/no + file type and page count |
| Grounded answer correct? | yes / partly / no, with the question (no private files in shared notes) |
| Citation opened the right page? | yes / no |
| Bangla or Banglish worked? | yes / partly / no |
| Refusal was honest? | yes / no |
| Quiz / reload persisted? | yes / no |
| Mobile layout usable? | yes / no + one issue |
| Time to first useful answer | seconds |
| Would use again / pay? | yes / maybe / no; amount only if they say it freely |
| Top complaint | one sentence in their words |

Also check server logs for 5xx errors, `plan_quota_exceeded` (expected only at
limit), and shared-limiter fallback warnings.

## In-app feedback capture (implemented)

Each user can open **Settings → User feedback** and submit the same structured
fields: role/device, upload, grounded answer, citation, Bangla/Banglish,
refusal, quiz reload, mobile, time to first answer, would-use-again and top
complaint. The server stores one row per response in the `feedback` collection,
scoped to the learner/account, included in account export and removed on
account deletion. The form starts blank and never invents answers. Tell users
**not** to paste private document text or passwords in the complaint field.

After the server saves a response, the browser sends the email copy directly
to Web3Forms (`https://api.web3forms.com/submit`) using the public
`VITE_WEB3FORMS_ACCESS_KEY` build variable. Create the Web3Forms form with
`learnsphere.ai.2026@gmail.com` as the destination inbox. The key is inlined
at build time, so rebuild the frontend or redeploy after changing it. If the
key is missing, the feedback is still saved and the UI says email is not
configured.

Export real responses after the session:

```bash
npm run feedback:export
npm run feedback:export -- --out docs/FEEDBACK-RESULTS-DRAFT.md
```

The export prints "No user feedback has been submitted yet" when there are no
real rows; it never manufactures results.

## Optional semantic and human evaluation during testing

- Model-judge check (small live sample, consumes provider quota):
  `node eval/semantic.mjs --sample 8 --delay 20000`. Results go to
  `eval/results/semantic.{md,json}` and are labelled **LLM judge, not human
  evaluation**. Run only with owner approval.
- Human review worksheet:
  `node eval/human-sheet.mjs` writes `eval/results/human-review-sheet.csv` with
  blank label columns. A person who did **not** write the answers fills
  `human_faithful`, `human_relevant`, `human_note`, `reviewer`, then runs
  `node eval/score-human.mjs <filled.csv>`. Blank rows are reported as
  incomplete, never as passes. See `docs/HUMAN-EVAL-GUIDE.md`.

## After responses are reviewed

Add a short `docs/FEEDBACK-RESULTS-<date>.md` with the real counts and quotes,
including failures. Use `npm run feedback:export` for the real in-app response
counts and do not edit them into nicer numbers. Do not average away a broken
flow. Fix the highest-impact failure and rerun the affected tests before
quoting a higher judge score. Real user evidence can support Business
Potential marks; it does not replace production security checks, billing or
semantic evaluation.

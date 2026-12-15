# LearnSphere AI — verified audit and repair record

Date: 2026-12-14
Scope: the `learnsphere-ai` workspace at this repository root (`server/`, `web/`, `supabase/`).
Method: every claim below was checked in the source and, where marked, exercised by the test suite.

## 1. Architecture (verified)

| Layer | Reality |
| --- | --- |
| Frontend | React 19 + Vite, hash router, pages loaded as route chunks. `AUTH_MODE=local` (study profile) and `AUTH_MODE=required` (account) are both handled. |
| Backend | Express 5. Routers for materials, chat, quiz, flashcards, summary, visuals, path, DNA, coach, plan, learning, account, teachback, illustrations, system. |
| Storage | One store interface. Supabase PostgreSQL + Storage when `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are set; JSON collections and files otherwise. The configured environment has both Supabase values. |
| Identity | Password accounts or Firebase ID tokens. Sessions are HttpOnly cookies with a CSRF echo header. Local mode is data scoping, not authentication, and says so. |
| AI | One OpenAI-compatible client with a primary provider and up to three fallbacks. The configured environment uses Groq primary with Gemini fallbacks. Gemini is also the embedding and vision provider. |
| Retrieval | BM25 over per-material passages plus optional Gemini embeddings. Bangla/Banglish tokenisation and technical-term correction are present. |
| Documents | PDF, DOCX, DOC/DOCM, ODT, RTF, Markdown, TXT, PNG, JPEG. OCR (`tesseract.js`, `eng+ben`), table passages, figure extraction. |
| Summaries | One or many material ids are passed explicitly to `retrieval.allPassages(learnerId, materialIds)`; the summary prompt is built only from those passages. |
| Chat history | Server sessions with stored messages, mode, scope, material ids and citations. Titles are generated from the first question. |

## 2. Feature status

| Feature | Status | Evidence / root cause |
| --- | --- | --- |
| PDF/DOCX/ODT/RTF/text upload | Working | `documents/ingest.js` validates bytes, stores the original, extracts, chunks, indexes. Existing tests cover success, damaged files and duplicates. |
| Upload progress and separate states | Working | `web/src/lib/api.js` uploads with XHR and reports byte progress plus an `uploading`/`processing` phase. A failed file keeps its `File` object and offers Retry. |
| Large-file upload | **50 MiB configured; boundary tested locally** | Current Supabase bucket metadata and `/api/config` both report 52,428,800 bytes. The exact-size HTTP pipeline accepts through 50 MiB and returns 413 at 50 MiB + 1 byte using isolated JSON storage. A 50 MiB object was not written to Supabase Storage; see section 5. |
| Upload over the limit | Fixed | 413 with the real limit in MB, from multer and from the size check. No half record. |
| Storage refusal | Fixed | A bucket 413 used to be an unhandled 500. Now `413 storage_payload_too_large` (or `503 storage_error`), record removed. |
| Upload timeout | Fixed | `server.requestTimeout` is 15 minutes. Node's 5-minute default could kill a large upload before the server answered. |
| Duplicate upload | Working | SHA-256 of the bytes is checked before a record is created; an identical ready document answers 409 `duplicate_material`. |
| Corrupt or password-protected PDF | Working | The PDF header is checked before storage; pdfjs `PasswordException` and `InvalidPDFException` become `pdf_encrypted` and `pdf_invalid` with a readable message. |
| OCR English/Bangla | **Pipeline present; scan accuracy unverified** | `documents/ocr.js` uses `tesseract.js` `eng+ben` and stores confidence. This pass verified Bangla text-layer extraction and spacing repair, but did not run a Bengali scan through the Tesseract model. |
| Bangla text preservation | **Improved** | A space that OCR inserts between a Bangla consonant and its vowel sign, hasant, anusvara or nukta is removed, because those marks can never start a word. Spaces between letters are left alone rather than guessed. A real Bangla text-layer PDF keeps its words and page order (`ocr.bangla.test.js`). No accuracy percentage is claimed: the Tesseract Bengali model was not run in this pass. |
| OCR low-confidence warning | **Added** | `ocrInfo.lowConfidencePages` and the `ocr_low_confidence` warning name the pages below `OCR_MIN_CONFIDENCE` (default 60). Covered by `ocr-confidence.test.js`. |
| OCR review and correction | **Added and used in a browser** | `GET /api/materials/:id/pages` groups text by page with OCR confidence. The inspector lets the student edit a page, save it, re-chunk and re-index it, and compare with the machine's original text (`PUT /api/materials/:id/pages/:pageNumber/text`). |
| Math preservation | **Improved** | A power or index drawn as its own smaller run is reattached to its line as Unicode (`E = mc²`, `H₂O`) instead of becoming a separate line. Symbols already in the text layer pass through unchanged. A character with no Unicode form is written `^(k)`, so it is never silently flattened. Covered by `formula.extraction.test.js`. Formula *OCR* of a photographed equation is still not reconstructed. |
| Material selection | Working | Shared `ScopePicker` for chat, quiz and summary; empty means all indexed documents. |
| Summary from selected materials | Working | `summary/service.js` receives `materialIds`; the route validates and passes only those ids. |
| Summary depth/language | Working | Lengths and `en`/`bn`/auto are in `prompts.js` and the summary page. |
| Summary organisation | **Added and tested for all five styles** | `style` selects whole document, chapter, page, topic or exam focus. Page style never splits a page; chapter and topic styles label each heading. `summary.styles.test.js` now covers all five: every citation points into the uploaded file at a page it really has, and changing the style changes the sections but not the source. The page hides a summary after the document, length, style, language or focus is changed, so old text cannot sit under a new selection. |
| AI Teacher material mode | Working | Retrieval gate, citation validation, page references, honest "not covered" answer. |
| AI Teacher general mode | Working | Visible source selector; general answers never receive document citations. |
| AI Teacher conversation-first layout | **Added and browser-checked** | Thread rail, search, new-chat flow and focused answer view on desktop; at 390×844 the navigation collapses behind its menu control. The final Bangla answer and independent general chat were reopened after refresh (section 6.4). |
| Follow-ups | Working | Server carries the last turns and inherits scope; answer/digest pages support re-ask. |
| Conversation persistence | Working | Sessions and messages are stored server-side, scoped by learner. `chat.persistence.test.js` runs three conversations with different topics, modes and documents, then reopens each and checks that no context leaked. |
| Conversation rename | Working | `PATCH /api/chat/sessions/:id`, `store.updateSessionTitle`, rename control in the question list. `chat.persistence.test.js` checks that renaming one conversation leaves the others untouched. |
| Conversation search | Working | The question list filters by title and last question. |
| Conversation delete | Working | `DELETE /api/chat/sessions/:id`; the list asks for confirmation, and deleting the conversation on screen also clears the composer's session. A test checks that the remaining conversation keeps its own messages. |
| Per-conversation material/mode restore | **Added in this pass** | Opening a stored thread restores mode, source mode and selected material ids from its last user turn. |
| Voice input | Working with a browser dependency; review-before-send and a no-speech watchdog added | `web/src/lib/voice.js` uses `SpeechRecognition` with a Bangla/English/Auto selector. The transcript waits for **Ask** unless the student turns on auto-send, so it can be edited first. A blocked or unanswered permission gives a readable message and a retry. A recognizer that never answers now ends after 15 s with "No speech was heard in time" and releases the microphone (`voice-timeout.test.js`). A question already in flight is not sent twice. No server transcription provider is configured, and real recognition accuracy is still unverified (no microphone here). |
| Practice selection switching | Working, browser-checked | Every field is a controlled input; a reset control was added. Switching a timer option clears the previous selection message, and the timer itself belongs to the generated quiz. |
| Practice timer: learner-chosen duration | **Completed and browser-checked** | Buttons **1, 2, 3, 4, 5, 10, 15 min**, **Custom Duration** and **Unlimited**. Nothing is selected by default and Generate refuses to start without a choice. Custom accepts whole minutes 1–180 and names each problem (empty, zero, decimal, sign, letters, over 180). Unlimited stores no limit, so there is no countdown and no automatic submit. Time-up submits once: a second latch stops the clock from re-sending after a failed request, while Submit stays available. The runner is keyed by quiz id, so retake and a new paper reset the answers and countdown. All values are unit-tested (`web/test/practice-timer.test.js`, 18 tests) and the flow was clicked in Chrome. |
| Adaptive quiz difficulty | Working | `quiz/generator.js` reads recorded attempts through the DNA service. |
| Spaced repetition | Working | Flashcard review uses growing intervals and a due queue; ratings persist. It is not labelled SM-2 and is described as a simple schedule. |
| Learning DNA topic analytics | Working | Topic quiz accuracy, repeated mistakes, flashcard evidence, mastery states with a published rule. |
| Education level | **Partial before, improved in this pass** | School/College/University/Other, class 1–12, board, curriculum, group, institution, university, department, degree, year and semester are now stored on the learning profile and used by the teacher prompt. |
| Study planner / Exam coach | Working | Plan tasks, exam dates, availability and DNA-driven recommendations are present; they use recorded data only. |
| Figure extraction | Working | Crops are extracted, bounded and stored; a gallery lists page and status. |
| Figure vision understanding | **Added in this pass** | A configured Gemini key describes stored crops with a visible-only prompt. Description, labels, relationships and uncertainty are stored, displayed, and indexed as a citable passage. Without a Gemini key the gallery says the figure is not described. |
| Reranking | **Missing** | Retrieval combines BM25 and vector scores; no cross-encoder or second-stage reranker exists. |
| Claim-level citation verification | Partial | Sentence-, number- and quote-level checks plus `[S#]` validation exist. There is no per-claim entailment model. |
| Confidence indicator | **Missing** | Retrieval similarity is not presented as factual certainty. |
| Cross-user isolation | Working | Every route scopes reads/writes by `req.learnerId`; foreign ids answer 404. Covered by account/security tests. |

## 3. Root causes fixed in this pass

1. **No education detail.** The account profile had a single `level` string (school/college/undergraduate/…), and the learning profile had no education fields at all. The chat pipeline never read a profile. Added a validated `education` object to the learning profile, conditional UI in onboarding and Settings, and a level sentence in both the material and general prompts.
2. **A conversation name could not be changed.** Sessions had no rename route or store method. Added both, scoped to the owner, with a length check.
3. **A stored conversation did not restore its source.** Chat B inherited the material selection and mode left on screen by chat A. Opening a thread now restores them from the stored turn.
4. **Practice duration was 5–30 minutes only**, and a failed submit locked the paper. Added 1–4 minute controls, a reset control, and an unlock-after-failure guard. Successful submission remains single.
5. **Figures were extracted but never understood.** Vision was hard-coded `enabled: false`. Added a Gemini vision client, a bounded description stage, stored structured fields, a citable figure passage, and an honest gallery caption when vision is unavailable.

### 3.1 Continuation pass (same date)

6. **The upload limit ignored the machine that parses the file.** The configured 200 MB was advertised on a 512 MB container, where a large PDF plus pdfjs and OCR can exhaust memory. The served cap is now derived from the real memory ceiling, and the UI explains when memory lowered it. `server/src/uploadCapacity.js`, `config.js`, `materials.jsx`.
7. **A large upload could hit Node's 5-minute request timeout.** `server.requestTimeout` is now 15 minutes. `server/src/index.js`.
8. **A low-confidence scan had no review path.** Added per-page text grouping with OCR confidence, the `ocr_low_confidence` warning and a review panel in the material inspector. `routes/materials.js`, `lib/api.js`, `pages/materials.jsx`, `styles/index.css`, `documents/extract.js`.
9. **Summary output was whole-document only.** Added whole-document, chapter, page, topic and exam styles. Page sections never split a page; chapter sections keep their heading. `ai/prompts.js`, `summary/service.js`, `routes/summary.js`, `pages/summary.jsx`.
10. **Conversation isolation was not tested across three live threads.** Added a test with three conversations, different modes and different documents, each reopened after the others were used. `test/chat.persistence.test.js`.

### 3.2 Upload, storage and OCR-correction pass (same date)

11. **The upload limit could be set above what this deployment can take.** `MAX_UPLOAD_MB` defaulted to 200 and accepted up to 500. A 512 MB Render instance cannot parse a PDF that large, so the ceiling is now a hard 50 MB (`HARD_MAX_UPLOAD_BYTES` in `server/src/uploadCapacity.js`). A larger `MAX_UPLOAD_MB` is clamped and named in the startup warnings. `config.js`.
12. **A near-limit upload failed with an unhandled 500.** The configured Supabase Storage bucket has its own per-object limit, and it refused the original file with `413 EntityTooLarge`. That error was thrown outside the extraction `try`, so the student saw "Something went wrong on the server" and an empty half-record stayed behind. Three changes:
    - `server/src/index.js` reads the bucket's `file_size_limit` at startup and `config.js` serves `min(memory cap, 50 MB, bucket limit)`. `/api/config` reports `uploadLimitedByStorage`. At the time of this earlier finding the bucket limit was **20,971,520 bytes (20 MiB)**; it was raised later as recorded in section 3.6.
    - `storage/supabase.js` marks a refused object as `storage_payload_too_large`.
    - `documents/ingest.js` wraps the raw save, removes the empty record and answers `413 storage_payload_too_large` (or `503 storage_error`), never a 500.
13. **A size overflow had no numbers.** Multer's `LIMIT_FILE_SIZE` reached the generic handler. `middleware/uploads.js` now answers 413 with the real limit in MB and the byte value.
14. **Extracted text could not be corrected.** The review panel was read-only. Added `PUT /api/materials/:id/pages/:pageNumber/text` (`documents/correction.js`), which replaces only that page, re-chunks it, re-embeds it when embeddings are on, re-indexes the document and keeps the machine's original text on the first corrected passage. The review panel is now an editor with **Save and index again**, **Undo edits** and **Show original text**, and the page is marked "corrected by you". Summaries and AI Teacher answers built afterwards use the corrected text.
15. **A spoken question was sent before it could be checked.** Chat dictation auto-sent the transcript. It now fills the composer and waits for **Ask** by default; a remembered checkbox "Send the question as soon as I stop" restores the old behaviour. `web/src/pages/chat.jsx`, `web/src/lib/voice.js`.

### 3.3 Upload-limit mismatch: one number everywhere

16. **The browser showed "up to 50 MB each" while the Supabase-backed server then enforced 20 MiB.** The number came from two different servers, and one of the two was guessed in the browser:
    - The 50 MB panel was measured on a local instance started with `SUPABASE_URL=`/`SUPABASE_SERVICE_ROLE_KEY=` empty. With no Supabase client there is no bucket to probe, so that instance's real limit was 50 MB. The number was correct for that server, and it was reported next to the 20 MB figure of a different server, which made the audit read as a contradiction.
    - `web/src/pages/materials.jsx` also had `limits?.maxUploadBytes ?? 20 * 1024 * 1024`: a guessed limit while `/api/config` was loading or after it failed. A guess can be too low or too high, so it is gone. The panel now prints a size limit only when the server has given one, and says that the server checks the size otherwise.
    - `web/src/store/AppContext.jsx` now reads `/api/config` again when the tab becomes visible or the network returns, so a tab left open across a server restart cannot keep advertising an older limit.
    - `server/src/uploadCapacity.js` exports `uploadLimitMb()`. Multer, the validator and every message use it, so a 20.5 MB limit cannot be printed as 20 MB in one route and 21 MB in another.
    - The server logs the effective limit and the rule that set it at startup (`limitedBy: storage bucket | memory | configured maximum`), and `/api/config` now also returns `storageMaxUploadBytes`, the bucket's own figure.
    - A new test (`server/test/upload-storage-refusal.test.js`) checks that a storage refusal or any other storage failure removes the half-created record and answers 413/503, and that `/api/config`, `/api/materials/meta/options` and the multer message all quote the same bytes.

### 3.4 Seven-area verification pass (voice, summary, practice, history, OCR, formulas, citations)

17. **A double press of Ask sent the same question twice.** The disabled state only applies on the next render, so two events in one frame both passed. A ref is now set before the first `await` and cleared in `finally`. `web/src/pages/chat.jsx`.
18. **A recognizer that never answered kept the microphone open.** Dictation had no watchdog. It now ends after 15 s with a readable message, releases the capture and offers the same retry and typing paths. `web/src/lib/voice.js`, `web/src/pages/chat.jsx`.
19. **A summary stayed on screen after its inputs changed.** The old text looked current after a different document, style, length, language or focus was chosen. The page now records the request that produced the summary and hides it when the controls no longer match, with a button to regenerate. `web/src/pages/summary.jsx`, `web/src/lib/summaryRequest.js`.
20. **A new quiz could inherit the old paper's answers and timer.** The runner stayed mounted when another quiz replaced it, so `elapsed` and `answers` were not reset. The runner is now keyed by quiz id, and the countdown and single-submit rules are pure functions with their own tests. `web/src/pages/quiz.jsx`, `web/src/lib/practiceTimer.js`.
21. **Deleting a conversation had no confirmation and left the composer on it.** Added a confirm prompt, and deleting the open conversation clears the thread and session id. Rename and delete are now covered by tests. `web/src/pages/chat.jsx`, `server/test/chat.persistence.test.js`.
22. **A power in a PDF became a separate line.** Grouping text by baseline put "E = mc" and its exponent "2" on two lines, so an equation could not be read or cited as one formula. Small, raised and lowered runs are now reattached in x order as Unicode superscript/subscript characters; a character with no Unicode form is written `^(k)` instead of being glued on. `server/src/documents/mathtext.js`, `server/src/documents/extract.js`, `scripts/lib/layout-pdf.mjs`, `server/test/formula.extraction.test.js`.
23. **OCR split Bangla words at their vowel signs.** A space between a consonant and a following matra, hasant, anusvara or nukta made a word impossible to search. It is now removed for those marks only. `server/src/documents/ocr.js`, `server/test/ocr.bangla.test.js`.
24. **Citation behaviour had no single test set for the six failure cases.** Added `server/test/citations.integrity.test.js`: correct citation, a wrong page written in the answer, an unsupported claim, a keyword-similar but irrelevant passage, a citation id that was never retrieved, and a general-knowledge answer with no document at all.

### 3.5 Duration-choice pass

25. **The practice timer chose a duration for the learner and hid most options.** Untimed was selected automatically, the buttons stopped at 4 minutes, and a second select offered 5–30 minutes but not a typed value. Replaced with the requested set: 1, 2, 3, 4, 5, 10 and 15 minutes, Custom Duration and Unlimited. The initial choice is empty, and Generate shows "Choose a practice duration before you start." until one is chosen. `web/src/pages/quiz.jsx`, `web/src/lib/practiceTimer.js`.
26. **A failed automatic submission would have retried on the next tick.** The old unlock cleared the single-submit latch for failed requests, but the clock was still at zero, so the effect could send again without the learner asking. Two latches now exist: the manual one is cleared after a failure so **Submit answers** works, and the automatic one is never cleared. `web/src/pages/quiz.jsx`.
27. **The browser's own number validation hid the custom-duration message.** `type=number` with `min`/`max` stopped the form submit before `onSubmit`, so 0, 2.5, -4 and 181 produced a native bubble and no page message. The form now has `noValidate`, and every bad value gets the same readable sentence. `web/src/pages/quiz.jsx`.

### 3.6 Final chat and upload-capacity pass

28. **The configured bucket capped the app at 20 MiB.** With the user's authorization, the private `materials` bucket's `file_size_limit` was raised from 20,971,520 to 52,428,800 bytes. A readback and the live `/api/config` now agree at 50 MiB; `uploadLimitedByStorage` is false. No object was uploaded to Supabase during the 50 MiB boundary test.
29. **The final AI Teacher check needed to exercise the real chat flow in Bangla.** A real Bangla text-layer PDF was uploaded in the browser, a question was answered by the configured Groq model in Bangla, and the answer cited page 2. A separate general-knowledge chat had no document citation. Both threads survived refresh and reopened independently.
30. **The new upload boundary needed exact byte-size coverage.** Added `scripts/verify-upload-size-matrix.mjs`, which starts an isolated JSON-backed server, uploads at actual multipart sizes from 10 through 50 MiB, checks the 50 MiB + 1 byte rejection, deletes successful test materials and removes its temporary directory. It does not write to Supabase.

## 4. Files changed

- `server/src/uploadCapacity.js` — hard 50 MB ceiling (`HARD_MAX_UPLOAD_BYTES`, `clampToHardMax`).
- `server/src/config.js` — clamp `MAX_UPLOAD_MB`, bucket-limit getter, `noteStorageLimit`, `uploadLimitedByStorage`.
- `server/src/index.js` — read the bucket object limit at startup; Supabase client import.
- `server/src/storage/supabase.js` — `bucketFileSizeLimit()`, `storage_payload_too_large` on a refused object.
- `server/src/documents/ingest.js` — raw-save guard with a readable storage error and record cleanup.
- `server/src/middleware/uploads.js` — 413 with the real limit.
- `server/src/documents/correction.js` — new: page correction, re-chunk, re-index, original kept.
- `server/src/documents/chunk.js` — `corrected` source.
- `server/src/routes/materials.js` — correction route; `/pages` returns `corrected`, `correctedAt`, `originalText`, `correctedPages`.
- `server/src/retrieval/service.js` — pass through `corrected` and `figure` sources.
- `server/src/storage/store.js` — `correctedPages` on the public material.
- `server/test/page-correction.test.js`, `server/test/upload-limit.test.js` — new coverage.
- `scripts/verify-upload-limits.mjs` — new: real-size upload check against a running server.
- `web/src/lib/api.js` — `savePageText`.
- `web/src/pages/materials.jsx` — editable page text, save, undo, original text.
- `web/src/pages/chat.jsx`, `web/src/lib/voice.js` — review-before-send plus remembered auto-send.
- `web/src/styles/index.css` — page editor and checkbox styles.
- `.env`, `.env.example` — `MAX_UPLOAD_MB=50` with the reason written down.
- `server/src/documents/mathtext.js` — new: reattach a power or index run to its line as Unicode.
- `server/src/documents/extract.js` — superscript/subscript joining; no space before a script run.
- `server/src/documents/ocr.js` — `repairBanglaSpacing`.
- `scripts/lib/layout-pdf.mjs` — `makeRunsPdf` for formula fixtures.
- `web/src/lib/practiceTimer.js` — new: predefined durations, `parseCustomMinutes`, `resolvePracticeDuration`, countdown and the single-submit rule.
- `web/src/lib/summaryRequest.js` — new: stale-summary key.
- `web/src/pages/summary.jsx` — hides an out-of-date summary and offers regeneration.
- `web/src/pages/quiz.jsx` — no default duration, presets plus Custom Duration and Unlimited, `noValidate`, manual and automatic submit latches; runner keyed by quiz id.
- `web/src/styles/index.css` — custom-duration row and validation-message styles.
- `web/test/practice-timer.test.js` — 18 tests for the presets, custom input, Unlimited and the submit gate.
- `docs/screenshots/*.png` — 22 screenshots from the localhost browser run described in 6.3.
- `web/src/pages/chat.jsx` — duplicate-submit guard, delete confirmation, watchdog notice.
- `web/src/lib/voice.js` — no-speech watchdog.
- `server/test/formula.extraction.test.js`, `server/test/citations.integrity.test.js`, `server/test/ocr.bangla.test.js` — new coverage.
- `web/test/practice-timer.test.js`, `web/test/voice-timeout.test.js`, `web/test/summary-request.test.js` — new coverage.

- `server/src/learning/service.js` — education shape, normalisation, teacher sentence.
- `server/src/routes/learning.js` — education validation.
- `server/src/routes/chat.js` — student context, rename route, safe profile read.
- `server/src/storage/store.js` — `updateSessionTitle`.
- `server/src/ai/prompts.js` — student level block in both answer builders.
- `server/src/ai/teacher.js` — accepts and forwards `studentContext`.
- `server/src/documents/vision.js` — new Gemini vision client and tolerant parser.
- `server/src/documents/ingest.js` — bounded figure description, figure passages, described counts.
- `server/src/config.js` — vision configuration.
- `server/src/index.js`, `server/src/app.js`, `server/src/routes/materials.js` — wire vision, return description fields.
- `web/src/components/EducationFields.jsx` — new shared conditional field group.
- `web/src/pages/settings.jsx`, `web/src/pages/onboarding.jsx` — education UI and persistence.
- `web/src/pages/chat.jsx` — rename, search, per-conversation restore.
- `web/src/pages/chat.jsx`, `web/src/styles/index.css` — chat-first thread layout, responsive navigation and mobile layout.
- `web/src/pages/quiz.jsx` — 1–4 minute timer, reset, retry guard.
- `web/src/pages/materials.jsx` — figure description, labels, relationships and uncertainty.
- `web/src/lib/api.js` — `renameSession`.
- `web/src/styles/index.css` — timer, education, rename and figure styles.
- `docs/IMPLEMENTATION-CHECKLIST.md`, `docs/DOCUMENT-INTELLIGENCE.md` — synchronised with the code.
- `scripts/verify-upload-size-matrix.mjs` — isolated HTTP boundary matrix at actual byte sizes; no Supabase writes.
- `docs/screenshots/17-ai-teacher-chat-sidebar.jpg`, `18-bangla-material-upload.jpg`, `19-bangla-ai-answer.jpg` — final chat, real Bangla PDF upload and cited Bangla answer.
- `docs/PRODUCTION-AUDIT-2026-12.md` — final capacity, browser and cleanup record.

## 5. Upload capacity — what this infrastructure really supports

**The application now advertises 50 MiB, and the Supabase bucket metadata and API configuration agree at 52,428,800 bytes.**

| Limit | Bytes | Where it comes from |
| --- | --- | --- |
| Product ceiling | 52,428,800 (50 MB) | `HARD_MAX_UPLOAD_BYTES`; 1 GB and 100 MB are not supported and not claimed |
| Configured `MAX_UPLOAD_MB` | 50 MB | `.env`; a larger value is clamped with a startup warning |
| Memory cap | 50 MB here | 10% of the process memory ceiling, rounded down to 5 MB |
| **Supabase Storage bucket limit** | **52,428,800 (50 MiB)** | read from the private `materials` bucket (`storage/v1/bucket/materials`) after its setting was updated on 2026-12-14 |
| **Served and advertised limit** | **52,428,800 (50 MiB)** | `/api/config` → `limits.maxUploadBytes`; `uploadLimitedByStorage: false` |

The following Supabase-backed uploads were measured **before** the bucket was updated. They document the previous 20 MiB limit and are not the current limit:

| Case | Result |
| --- | --- |
| 2-page real PDF | 201, 2 pages, 2 passages, 1.2 s |
| 19 MB PDF (just under the then-served limit) | 201, 4 pages, 4 passages, 4.4 s |
| 45 MB PDF | 413 `payload_too_large` — "larger than the 20 MB upload limit", 0.2 s, no record left |
| 51 MB PDF | 413, same message |
| Corrupted PDF | 422 `pdf_invalid` |
| Password-protected PDF | 422 `pdf_encrypted` |
| Text renamed to `.pdf` | 415 `unsupported_type` |
| Health after all of the above | 200 — the server did not crash |

After the bucket update, a fresh readback confirmed `file_size_limit: 52428800`. The current server reports `maxUploadBytes: 52428800`, `storageMaxUploadBytes: 52428800`, and `uploadLimitedByStorage: false`. Its memory ceiling also permits the 50 MiB product cap.

`node scripts/verify-upload-size-matrix.mjs` then exercised the actual multipart pipeline against an isolated local JSON store (no Supabase object writes):

| Request file size | Result |
| --- | --- |
| 10 MiB (10,485,760 bytes) | 201 |
| 20 MiB (20,971,520 bytes) | 201 |
| 30 MiB (31,457,280 bytes) | 201 |
| 40 MiB (41,943,040 bytes) | 201 |
| 49 MiB (51,380,224 bytes) | 201 |
| 50 MiB (52,428,800 bytes) | 201 |
| 50 MiB + 1 byte (52,428,801 bytes) | 413 `payload_too_large` |
| Health after the matrix | 200; successful test materials and the temporary data directory were removed |

This verifies the app's byte boundary and the bucket's configured metadata. It does **not** verify a real 50 MiB object write/read through Supabase Storage.

Other infrastructure facts:

- `server/src/middleware/uploads.js` still uses `multer.memoryStorage()`. The whole file is in the Node process before extraction starts; 50 MB plus a pdfjs parse is about the most a 512 MB instance survives.
- `MAX_DOCUMENTS` is 50, `MAX_FILES_PER_UPLOAD` is 10, `server.requestTimeout` is 15 minutes.
- The upload is still one HTTP request. There is no resumable session or chunk ledger; retry restarts that file from zero.
- A failed storage write now removes the half-created record, so the library never shows a file that cannot be opened.

Required changes to support 1 GB honestly:

1. Move uploads to direct-to-object-storage (Supabase Storage signed upload URLs) or a chunked, resumable upload API that streams each chunk to disk/object storage. Never assemble the file in memory.
2. Make the extractor accept a file path/stream. `pdfjs-dist` can read from a file path; Office readers need to stream their zip rather than receive a whole `Buffer`.
3. Run extraction in a background job with progress states, not inside the upload request.
4. Enforce per-user quotas and a storage-availability check before accepting the first chunk.
5. Deploy on a plan with enough RAM for the chosen parser, or keep parsing out of the API process. A 512 MB instance cannot process a 1 GB PDF even with streaming uploads.
6. Reverse proxy and host body limits must allow the chosen chunk size (the proxy limit is per request, so a 1 GB file is fine at 8–16 MB chunks).

Until those exist, the application reports the current 50 MiB served limit and refuses a larger file with a real message. It never advertises 1 GB.

## 6. Tests run (final result)

- `npm test --workspace server` — **606 passing, 0 failing** (34.7 s).
- `npm test --workspace web` — **66 passing, 0 failing**.
- `npm run build --workspace web` — production build succeeds (0.7 s).
- `npm audit --offline` — **0 vulnerabilities reported**.
- Current server startup and `GET /api/health` — HTTP 200; `/api/config` returned `maxUploadBytes: 52428800`, `hardMaxUploadBytes: 52428800`, `storageMaxUploadBytes: 52428800`, and `uploadLimitedByStorage: false`. The browser demo used `AUTH_MODE=local`, an isolated JSON temp store, and the configured Groq model; it created no Supabase records.
- `node scripts/verify-vision.mjs` — live call succeeded against Gemini (`gemini-3-flash-preview`) in the previous pass. Not re-run in this pass.
- `node scripts/verify-upload-limits.mjs` — historical table in section 5. Those HTTP uploads were against Supabase before the bucket update.
- `node scripts/verify-upload-size-matrix.mjs` — actual-size HTTP matrix in section 5 against isolated JSON storage; successful test records and temporary files were removed.
- New tests:
  - `server/test/upload-limit.test.js` — the advertised limit never exceeds 50 MB, a larger `MAX_UPLOAD_MB` is clamped, an oversize file answers 413 with the real MB and leaves no record.
  - `server/test/page-correction.test.js` — a corrected page replaces only its own text, keeps the original, is searchable as `source: corrected`, the replaced wording no longer matches, page 2 is untouched, counts follow, and out-of-range pages answer 400/404.
  - `server/test/upload-storage-refusal.test.js` — a bucket refusal answers 413 and a generic storage failure 503; in both cases the record is deleted; `/api/config`, `/api/materials/meta/options` and the multer message agree on the limit.
  - `server/test/formula.extraction.test.js` — 7 tests: a raised power, a lowered index, a bracketed expansion, plain symbols, a far-away small line that must not merge, explicit `^(k)` fallback, and unrelated lines.
  - `server/test/citations.integrity.test.js` — 6 tests for the six citation cases named in 3.4.
  - `server/test/ocr.bangla.test.js` — Bangla text-layer words and vowel signs, the spacing repair, and a space between two consonants left alone.
  - `server/test/summary.styles.test.js` — extended to whole-document and topic styles and to style switching.
  - `server/test/chat.persistence.test.js` — extended with rename-only and delete-only isolation.
  - `web/test/practice-timer.test.js` — all four durations with controlled elapsed values, the untimed case, and the single-submit gate.
  - `web/test/voice-timeout.test.js` — the no-speech watchdog and a finished transcript reaching the caller.
  - `web/test/summary-request.test.js` — stale-summary detection for every input.

### 6.1 Earlier browser verification (before the bucket update)

Local instance on `127.0.0.1:8791` (`AUTH_MODE=local`, temp data dir, no AI provider), Chromium via the preview browser:

| Checked | Result |
| --- | --- |
| My Materials upload panel | Shows ".pdf · .txt · … — up to **20 MB** each, 10 files at a time, 50 documents per profile", and the storage-bucket explanation, on the Supabase-backed server (`127.0.0.1:8793`, built `web/dist`, headless Chrome) |
| Same panel on a server with no storage bucket | Shows "up to **50 MB** each". That is that server's real limit, not a claim about the Supabase deployment. This is where the earlier 50 MB reading came from. |
| 21 MB upload against the Supabase-backed server | 413 `payload_too_large`, message "larger than the 20 MB upload limit", `details.maxUploadBytes: 20971520`, library empty before and after |
| Upload through the API from that page | 201, 1 page, 1 passage, library and counts updated |
| Material inspector → Review extracted text | Textarea with the page text, **Save and index again**, **Undo edits** |
| Edit page text and save | Toast "Page 1 was saved and indexed again…", summary reads "Page 1 · corrected by you", `GET /pages` returns the corrected text, `originalText`, `corrected: true`, `correctedPages: [1]` |
| AI Teacher voice controls | **Speak** button, language selector (Auto / বাংলা / English), "Send the question as soon as I stop" unchecked by default; `SpeechRecognition` present in this Chromium |
| Microphone permission path | With no prompt answered, after ~20 s the page showed "The microphone permission prompt is still waiting… press Speak again" and the button returned to Speak — the failure and retry path works |

### 6.2 Earlier browser re-check in the seven-area pass

Built `web/dist` served by a local server (`AUTH_MODE=local`, AI provider `none`, `127.0.0.1:8796`) with three sample files uploaded as learner `local`. Headless Chrome loaded each page; the DOM was read after rendering and the browser log was checked.

| Checked | Result |
| --- | --- |
| Practice page (`#/quiz`) | That pass had **1–4 min** and **Untimed**; the current controls (1–15, Custom Duration, Unlimited, no default) are in 6.3 |
| Summary page (`#/summary`) | "Organise by" with **Whole document** … **Exam focused**, and the document list with per-document Summarise buttons |
| AI Teacher page (`#/chat`) | Speak button, language selector, "Send the question as soon as I stop" unchecked, conversation list with Rename and Delete on every row, conversation search |
| Browser console | No page error on any of the three pages; only Chrome's own extension-registry lines in stderr |

What was **not** verified in that earlier browser pass: real speech (no microphone in that environment), a 45 MB Supabase upload (the bucket then refused it), and figure descriptions. The later exact-size local matrix is in section 5; a 50 MiB Supabase object write/read remains unverified.

### 6.3 Earlier localhost run and browser click-through

For that earlier pass, both servers were started from the project folder:

- Backend: `AUTH_MODE=local LEARNSPHERE_AI_PROVIDER=none PORT=8787 node server/src/index.js` → `http://localhost:8787` (`/api/health` = 200).
- Frontend: `npm run dev --workspace web` → `http://localhost:5173` (Vite proxied `/api` to 8787).

Headless Chrome (system Chrome 1440×1000 and 390×844, no extra packages) opened the real dev server. Each step below was clicked and read back; console errors were collected on every page and none appeared.

| Checked | Result |
| --- | --- |
| Dashboard, AI Teacher, Study summary, My Materials | All four pages loaded with the shell, navigation and data. Titles: "Overview", "AI Teacher", "Study summary", "My Materials" |
| Practice timer initial state | Options **1 min, 2 min, 3 min, 4 min, 5 min, 10 min, 15 min, Custom Duration, Unlimited**. Selected buttons: none. No custom box shown |
| Generate with no choice | Red message "Choose a practice duration before you start."; no request sent |
| Custom Duration input | Number box appears. `0` → "Enter at least 1 minute."; `2.5` and `-4` → "Use whole minutes only…"; `181` → "Enter 180 minutes or fewer."; empty or letters → "Enter a number of minutes…"; `25` → no error and the box stays highlighted |
| Unlimited | Highlighted, custom box hidden, Generate works. Started quiz had 5 questions and **no** countdown element |
| 1-minute session | Started at "1:00 left of 1:00"; after 63 s the result page appeared with "Study timer: you used 1:00 of the 1:00 limit", toast "Time up — submitted automatically". `GET /api/quiz` shows **1 attempt** for that quiz, so the clock did not submit twice |
| Retake | Timer restarted at 0:59 and 0 answers were still selected |
| AI Teacher: conversations | "Your questions" list with 7 rows, search box, Rename and Delete per row; opened an old conversation and its messages returned |
| AI Teacher: new question | Asked "What is information retrieval?". Answer showed a direct answer, quoted passages with `S1`/`S2` markers and "Sources: information-retrieval-notes.pdf p.1; p.3". Sidebar grew from 7 to 8 conversations |
| Refresh persistence | After `Page.reload` the sidebar still had 8 conversations, and reopening the new one returned the question and 6 citation markers |
| Summary generation | Generated from 3 documents: "Revision summary", `6 citations`, per-page sections with page labels (`Summary Page 1 of 3`), Previous/Next Page |
| Summary staleness | Changed Detail to **Brief**: the old summary was hidden and "These notes are out of date" appeared with a Generate button |
| Mobile layout (390×844) | Dashboard, Practice and Summary had `scrollWidth === innerWidth` (390), so no sideways scroll; timer buttons wrap into rows |
| Console | No page error on dashboard, chat, summary, materials, practice, result, refresh, or the three mobile pages |

Screenshots are in `docs/screenshots/`: `01-dashboard.png`, `02-ai-teacher.png`, `02b`–`02f` (conversation list, reopened thread, cited answer, after refresh), `03-summary.png`, `03b` (result), `03c` (stale), `04-materials.png`, `05`–`12` (timer: default, required, custom, unlimited, running, result, retake, unlimited session), `13`–`15` (mobile).

### 6.4 Final localhost run and AI Teacher browser check

The final frontend and backend are left running for review:

- Frontend: `http://127.0.0.1:5174/` (Vite).
- Backend: `http://localhost:8788/` (`/api/health` returned 200).
- Runtime profile: `AUTH_MODE=local`, isolated JSON data under the OS temp directory, Supabase credentials unset for this run. The configured Groq model handled the chat answer.

| Checked | Result |
| --- | --- |
| Materials page and upload cap | UI displayed **up to 50 MB each**. |
| Bangla material upload | Uploaded the existing `server/test/fixtures/bangla-multipage.pdf` (4,954 bytes) through the browser. It indexed as বাংলা with 3 passages over 3 pages. |
| Bangla AI Teacher answer | Asked `ক্লোরোফিল কী এবং এটি কী কাজ করে?`; Groq returned a natural Bangla explanation with an example and takeaway, citing `bangla-multipage.pdf`, page 2. |
| General-knowledge chat | A separate English photosynthesis question received a general answer with no material citation. |
| Thread isolation and refresh | Two conversations appeared in the rail. After refresh, reopening each showed its own question and answer; switching threads did not replace the other thread's content. |
| Responsive chat | At an emulated 390×844 viewport, the compact layout appeared and navigation collapsed behind its menu control. |
| Browser console | No application runtime errors observed. A deprecated `apple-mobile-web-app-capable` meta-tag warning remains. |

Evidence: `docs/screenshots/17-ai-teacher-chat-sidebar.jpg`, `18-bangla-material-upload.jpg`, and `19-bangla-ai-answer.jpg`. The PDF has a text layer; this is not a scanned-page OCR accuracy test. No microphone was used. The browser run used local JSON storage and did not create a Supabase document or record.

### 6.5 Cleanup and retained user data

- No pre-existing project files, dependencies, `.env` contents, user uploads, or database records were deleted during cleanup.
- No safe removal candidate could be attributed exclusively to this pass because the repository already had extensive dirty and untracked user data. Existing `Book/` content, the nested repository, prior screenshots and scripts were preserved.
- The new upload-size script removes only the temporary data directory and successful test materials it creates in that isolated run. The three final browser screenshots and the verification script are kept as requested evidence.
- No commit or deployment was made.

### 6.6 Bengali PDF text recovery and tutor answer style

After the browser check, the supplied `Book/Biology.pdf` was checked page by page. Its selectable text layer contains a legacy Bengali font mapping on **13 of 14 pages**; Bengali-looking glyphs are not reliable Unicode text. New uploads detect that pattern and attempt Bengali OCR when configured. The retrieval layer also checks previously stored passages, so old legacy-mapped pages stop being used for answers after the server update even before the learner re-reads the material. A successful, sufficiently confident OCR pass replaces that page's old text. A page OCR cannot recover stays in the page review editor and excluded from retrieval, summaries and AI answers until it is corrected. Re-reading a document preserves pages the learner corrected earlier.

The existing material inspector has **Re-read PDF with OCR** and an editable page review. The API operation is learner-scoped at `POST /api/materials/:id/reprocess`; manual corrections use `PUT /api/materials/:id/pages/:pageNumber/text`. Citation cards can identify OCR text and show its confidence, or identify learner-corrected text. Source-backed claims still carry their own `[S#]` citation markers.

The tutor's general-knowledge answer instructions now use the same direct-answer, conversational concept explanation style as material-grounded answers. They avoid forced section headings and explain definitions, mechanisms and examples in the requested answer length. Citations are omitted for general-knowledge answers because there are no source passages to cite.

Verification in this environment detected the 13 legacy-mapped pages in the supplied PDF and passed the Bengali text-layer/spacing/detection regression tests. The Bengali Tesseract model is not cached here and network download was not performed, so OCR recovery accuracy on this PDF is **not verified**. To get correct indexed text, run the re-read action where the `ben` model is available, then compare the review text to each original PDF page; if OCR is unavailable or still wrong, edit and save that page. Unreliable pages stay out of AI answers until then.

## 7. Known remaining gaps (not hidden)

- No reranker and no claim-level entailment check. Citations are checked against supplied passages, not against the meaning of every sentence.
- A real 50 MiB object write/read through Supabase Storage was not performed. The bucket metadata and API limit are verified at 52,428,800 bytes, and the actual-size upload matrix passed against isolated JSON storage. A dense, near-50 MiB document was not exercised against the live Supabase object path.
- Uploads still use `multer.memoryStorage()` and parsing happens in the request; the 50 MiB cap is a measured ceiling for this configured environment, not a streaming/resumable design.
- A corrected page is re-chunked and re-indexed, but the correction is not versioned beyond "machine original" and "current text". A second correction replaces the first, and the original stays the first machine reading.
- A corrected page keeps its old OCR confidence number only if it had one; the page is shown as corrected instead.
- Voice input depends on the browser's `SpeechRecognition`; no server transcription provider is configured. Firefox has no recognition. Real speech (Bangla or English) could not be tested without a microphone, so recognition accuracy itself is unverified.
- General-knowledge and material answers use the level sentence, but plan/coach text is not yet level-specific.
- 1 GB uploads remain blocked by the infrastructure section above.
- Formula text is preserved and powers/indices are reattached, but there is no formula OCR or LaTeX/MathML reconstruction. A photographed equation is still read by the general OCR engine, and its structure can be lost.
- The summary regeneration button and the practice timer were clicked in a browser in this pass, including a real 1-minute expiry and auto-submit. A browser click-through of the conversation Delete confirmation was not repeated because it asks a native `window.confirm`; rename and delete isolation stay covered by `chat.persistence.test.js`.
- Real Bangla and English speech recognition accuracy is unverified: this machine has no microphone. The tested part is language choice, the review-before-send flow and the failure paths.
- The Tesseract Bengali model was not downloaded in this pass, so no OCR accuracy figure is reported. The tested part is Unicode preservation and the spacing repair.
- The supplied legacy-mapped `Book/Biology.pdf` has 13 pages flagged for review. OCR replacement on those pages still needs a run with the Bengali model available; those pages must be re-read or manually corrected before they can be safely indexed.
- The final browser run used the configured Groq model for chat. Provider fallback and live vision-description paths were not exercised in that browser pass.

## 8. How to run it locally again

From the project folder (the one that contains `server/` and `web/`):

```bash
# Terminal 1 — backend on 8787
AUTH_MODE=local LEARNSPHERE_AI_PROVIDER=none PORT=8787 node server/src/index.js

# Terminal 2 — frontend on 5173
npm run dev --workspace web
```

Open `http://localhost:5173`. The UI uses learner id `local` by default. `AUTH_MODE=local` is a study-profile demo, not access control; leave it off for a deployment that needs accounts. With `LEARNSPHERE_AI_PROVIDER` unset or `none`, answers and quiz questions are built locally from the uploaded material, with no API key and no document text leaving the machine. To use the configured provider instead, start the server with the normal `.env` (`AUTH_MODE=required` there).

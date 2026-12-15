# Phase 3 — Document Intelligence

Status: implemented and measured. OCR, table extraction, figure extraction and figure description
are implemented. The vision stage is optional: it runs only when a Gemini key is configured, and a
server without one reports that figures are not described instead of inventing a caption.

## What runs

| Capability | How it works | Stored result |
| --- | --- | --- |
| **Scanned PDF OCR** | pdfjs detects pages with no text layer; `@napi-rs/canvas` renders only those pages at 2× scale; `tesseract.js` (WASM) reads them with `eng+ben` by default | Page text with `source: 'ocr'`, page number, OCR confidence |
| **Image upload OCR** | A PNG/JPEG upload is decoded and passed to the same OCR worker | Page 1 text, `kind: 'image'` |
| **Table extraction** | Cells are grouped into rows by their y position, then into columns by x position; a table needs ≥3 rows, ≥2 columns and consistent cell gaps. Table rows are removed from the plain page text | Table passage with `kind: 'table'`, rows, columns, heading row, page number |
| **Figure extraction** | pdfjs finds drawn images and vector-only page drawings; each region is cropped, bounded and stored in object storage (or local disk in development) | Figure record with page, figure number, crop and storage status |
| **Figure description** | When a Gemini key is configured, the crop is sent once to the vision model with a strict "visible only" prompt. The JSON title, description, labels, relationships and uncertain items are stored | `status: 'described'` with `provider` and `promptVersion`; failures stay `pending` with `visionError` |
| **Retrieval** | OCR text, table passages and figure descriptions enter the same chunker, BM25 index and Gemini embedding pipeline as normal text | Normal hybrid search and citations, per learner; a figure passage cites its own page |

Processing is synchronous during upload. OCR runs one worker per document and stops the worker
afterwards. A page has a 60 s limit and a document is capped at 20 OCR pages by default.

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `OCR` | `on` | `off` keeps every file but skips all OCR; the upload is marked honestly as unsearchable |
| `OCR_LANGUAGES` | `eng+ben` | Ordered Tesseract language list; unknown codes are dropped |
| `OCR_MAX_PAGES` | `20` | Scanned or legacy-mapped pages OCR-processed per document |
| `OCR_PAGE_TIMEOUT_MS` | `60000` | Per-page limit |
| `OCR_PAGE_SCALE` | `2` | PDF render scale (1–4) |
| `OCR_CACHE_DIR` | OS temp `learnsphere-ocr-cache` | Where the language model is cached |
| `OCR_LANG_PATH` | — | Local `tessdata` directory for an offline deployment |

Dependencies: `tesseract.js` 7.0.0 (Apache-2.0, WebAssembly, no native build) and
`@napi-rs/canvas` 1.2.1 (MIT, prebuilt native binary). `pdfjs-dist` was already present.

**First OCR needs network access** to download the language model unless `OCR_LANG_PATH` points at
a local copy. The model download does not include the document; OCR itself is fully local. If the
model cannot be fetched, the upload is stored and reported as `ocr_unavailable`, never as empty
success.

## Measured results

Run `node scripts/verify-phase3.mjs` to reproduce these on the current machine (Windows, Node 22).

| Document | Result | Time |
| --- | --- | --- |
| Bundled English text PDF (3 pages) | 1,548 chars, 0 tables, 0 images, no false table | 655 ms |
| Bundled Bangla text-layer PDF (3 pages) | 501 chars, 0 tables, 0 images | 68 ms |
| Generated scanned English PDF | OCR confidence **96**, word accuracy **8/8 (100%)** | 4.9 s (includes model/worker start) |
| Generated scanned Bangla PDF | OCR confidence **89**, word accuracy **44/49 (90%)** | 3.6 s |
| PDF with text + image | 33 chars of text, 1 image on page 1, no OCR needed | 406 ms |
| Table PDF, 4×3 cells | 1 table, 4 rows, 3 columns, **12/12 cells exact**, no warnings | 21 ms |
| Blank PDF | `blank_page` warning, no OCR attempt, upload `empty` | 91 ms |
| Corrupt PDF | refused with `pdf_invalid` | 11 ms |

Test-suite runs: 14 document-intelligence tests including a two-page scan (page 2 cited by
`-p2-`), Bangla scan, PNG upload, OCR off/unavailable, page cap, blank PDF, corrupt PDF and
cross-learner isolation. Two-page scan takes ~4.6 s end to end.

Observed OCR error: Tesseract misread the leading character of one Bangla line (`ক্লোরোফিল` →
`রক্লোরোফিল`). This is why OCR passages carry confidence and a warning, and why the citation
opens the original page. Do not treat OCR text as exact.

## Honesty rules

- OCR runs when a page has no text layer **and** an embedded image, and on pages whose
  selectable text is a legacy Bengali font mapping. A page with neither is reported as blank, not
  as an OCR failure. If OCR cannot read a legacy-mapped page reliably, that page is quarantined and
  excluded from search, summaries and answers instead of quoting reversed glyphs.
- OCR-disabled, renderer-missing, engine-missing, per-page failure and page-cap outcomes each have
  their own warning and message.
- If OCR produces no text, the material stays `empty`; nothing is indexed and no citation can
  point at invented content.
- Figure description is allowed to use only what is visible. A label is stored only when the model
  can read it; a measurement is stored only when it is printed. An unreadable, blank or non-document
  image returns `visible: false` and is not described.
- A failed vision call is recorded with its error. The figure stays listed with its page and image;
  the review gallery never shows an invented description.
- Table text is removed from the plain page text and stored as its own passage, so a table is not
  read aloud as a broken sentence.

## Limitations

- **Vision needs Gemini.** With no Gemini key the figure is extracted and shown, but not described.
  Other configured providers are not assumed to accept images. `VISION=off` disables the stage and
  is reported as disabled.
- **Vision is bounded.** `VISION_MAX_FIGURES` (default 6) caps how many figures per upload are
  described; the rest stay `pending` and remain visible in the gallery.
- **Tables are layout heuristics.** Merged cells, multi-line cells, tables without clear gaps,
  rotated text and tables spanning pages may be missed or split. The detector is deliberately
  conservative; when in doubt it leaves the text as normal paragraphs. Always cite the page.
- **OCR accuracy depends on the scan.** Low resolution, skew, handwriting, stamps and mixed
  scripts reduce accuracy. `eng+ben` is loaded together by default; a page in another script needs
  `OCR_LANGUAGES` changed.
- **Not all scans have an embedded image.** A vector-only page with no text layer is treated as
  blank/unsupported rather than rendered.
- **Uploads wait for OCR.** Long scans can add roughly 0.7–1 s per page after the model loads
  (a 20-page scan is about 20–40 seconds). Lower `OCR_MAX_PAGES`, queue the re-read as an async
  job, or turn `OCR=off` for faster uploads.
- **The Bangla fixture is not a good OCR sample.** `server/test/fixtures/bangla-multipage.pdf`
  renders with a synthetic font, so OCR of it is unreliable; its text layer extracts correctly
  (501 chars). The Bangla OCR measurement above uses a font-rendered scan instead.
- **Table extraction is PDF-only.** DOCX tables are still read as text by the existing extractor.

## Deployment notes

- Render/Linux: `@napi-rs/canvas` ships a prebuilt `linux-x64-gnu` binary as an optional
  dependency. Do not install with `--omit=optional`; keep `npm ci` as in `render.yaml`.
- The Tesseract model is cached in the OS temp directory (or `OCR_CACHE_DIR`). A redeploy or
  instance restart downloads it again; ship it and set `OCR_LANG_PATH` for an offline deployment.
- OCR is local. No document image or OCR text is sent to a third party. Semantic retrieval still
  sends passage text (including OCR text) to Gemini embeddings when a Gemini key is configured —
  that is Phase 2 behaviour and is disclosed on the Settings page.

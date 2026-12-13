# Verification screenshots

Captured on 2026-12-13 against a throwaway local server (`AUTH_MODE=local`,
temporary JSON store) with the real Groq provider, a 26-page English PDF,
a 14-page Bangla PDF and a 3-page English PDF.

| File | What it shows |
| --- | --- |
| `summary-long-en-desktop.png` | Live English summary, page 2 of 3, original PDF pages 10–18, citation chips S10–S18. |
| `summary-bangla-desktop.png` | Live Bangla summary with 14 citations and Bangla text. |
| `summary-pager-mobile.png` | 390 px viewport: pager, page range and citations fit without horizontal scroll. |
| `summary-failed-chunk-warning.png` | Provider failing on all 3 sections: "Local extractive" badge and the "Worth knowing" warning that names 3 of 3 failed sections. |
| `chat-page-desktop.png` | AI Teacher ask page used for the image-generation checks (no image until the button is pressed). |

The image-generation run itself was checked through the page's fetch log (one
`POST /api/illustrations` for one click, one `GET` for the returned SVG); the
screenshot of the rendered figure could not be saved because the capture step
failed on that tab.

The cross-language page checks were done from the API, with each cited PDF page
extracted independently with pdf.js; see the final report for the results.

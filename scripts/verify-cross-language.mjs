/**
 * Cross-language citation verification against real uploaded PDFs.
 *
 * For each question it asks the running server, then independently extracts the
 * cited PDF page with pdf.js and records the page text next to the answer. It
 * does NOT decide support by itself: the printed report is for human review, so
 * an uncertain citation is never labelled verified by a keyword match.
 *
 * Usage:
 *   node scripts/verify-cross-language.mjs <api-base> <learner-id> <out.json>
 */
import fs from 'node:fs';

const [base = 'http://127.0.0.1:8799', learnerId = 'verify-local', outPath = 'cross-language.json'] =
  process.argv.slice(2);

const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');

const QUESTIONS = [
  {
    id: 'x1-bnq-en-src',
    question: 'লুপ ১২-এর সেটলিং টাইম কত?',
    expectLanguage: 'en',
    expectDocument: 'long-english.pdf',
    expectPage: 2,
  },
  {
    id: 'x2-enq-bn-src',
    question: 'How does the controller compute the error?',
    expectLanguage: 'bn',
    expectDocument: 'bangla-control.pdf',
  },
  {
    id: 'x3-bnq-bn-src',
    question: 'নিয়ন্ত্রক কীভাবে ত্রুটি বের করে?',
    expectLanguage: 'bn',
    expectDocument: 'bangla-control.pdf',
  },
  {
    id: 'x4-enq-en-src',
    question: 'What is the settling time of loop 12?',
    expectLanguage: 'en',
    expectDocument: 'long-english.pdf',
    expectPage: 12,
  },
  {
    id: 'x5-banglish-en-src',
    question: 'loop 12 er settling time koto?',
    expectLanguage: 'en',
    expectDocument: 'long-english.pdf',
    expectPage: 12,
  },
];

async function api(path, init = {}) {
  const res = await fetch(`${base}/api${path}`, {
    ...init,
    headers: { 'X-Learner-Id': learnerId, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${path} -> ${res.status} ${JSON.stringify(body)}`);
  return body;
}

async function pdfPageText(materialId, pageNumber) {
  const res = await fetch(`${base}/api/materials/${materialId}/file`, {
    headers: { 'X-Learner-Id': learnerId },
  });
  if (!res.ok) throw new Error(`file ${materialId} -> ${res.status}`);
  const data = new Uint8Array(await res.arrayBuffer());
  const doc = await pdfjs.getDocument({ data, useSystemFonts: true }).promise;
  if (pageNumber > doc.numPages) return { error: `page ${pageNumber} > ${doc.numPages}` };
  const page = await doc.getPage(pageNumber);
  const content = await page.getTextContent();
  return { text: content.items.map((item) => item.str).join(' ').replace(/\s+/g, ' ').trim() };
}

const results = [];
for (const item of QUESTIONS) {
  const started = Date.now();
  const answer = await api('/chat', {
    method: 'POST',
    body: JSON.stringify({ question: item.question, mode: 'simple', scope: 'all', length: 'standard' }),
  });

  const citations = [];
  for (const citation of answer.citations ?? []) {
    let page = null;
    if (citation.documentName?.toLowerCase().endsWith('.pdf')) {
      page = await pdfPageText(citation.materialId, citation.pageNumber);
    }
    const answerNumbers = [...new Set((answer.answer.match(/\b\d+(?:\.\d+)?\b/g) ?? []))];
    const numbersOnPage = page?.text
      ? answerNumbers.filter((n) => page.text.includes(n))
      : null;
    citations.push({
      id: citation.id,
      documentName: citation.documentName,
      pageNumber: citation.pageNumber,
      pageText: page?.text ?? null,
      snippet: citation.snippet,
      answerNumbers,
      numbersFoundOnCitedPage: numbersOnPage,
      // A human must read pageText against the answer before support is claimed.
      support: 'human_review_pending',
    });
  }

  results.push({
    ...item,
    answerLanguage: /[\u0980-\u09FF]/.test(answer.answer) ? 'bn' : 'en',
    kind: answer.kind,
    generationMode: answer.generationMode,
    answer: answer.answer,
    citations,
    elapsedMs: Date.now() - started,
  });
  console.log(`done ${item.id}: ${answer.kind}, ${citations.length} citation(s)`);
}

fs.writeFileSync(outPath, JSON.stringify({ base, learnerId, generatedAt: new Date().toISOString(), results }, null, 2));
console.log('wrote', outPath);

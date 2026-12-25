/**
 * Per-chat PDF export for the AI Teacher conversation page.
 *
 * The drawing, Bangla shaping, header/footer and PDF container live in the
 * shared `pdfRenderer.js` module so the chat export and the full data export
 * use the same clean spacing and page layout.
 */
import {
  PDF_STRINGS,
  buildQaTurns,
  openPdfDocument,
  pdfFileName,
  triggerPdfDownload,
} from './pdfRenderer.js';

export {
  PDF_TEAM_NAME,
  PDF_SITE_TITLE,
  PDF_PRODUCT_TITLE,
  buildPdfBytesFromJpegPages,
  buildQaTurns,
  cleanInline,
  formatDownloadedAt,
  parseMarkdownBlocks,
  pdfFileName,
} from './pdfRenderer.js';

/**
 * Render one conversation to a PDF. Then Q&A turn gets a softly tinted question
 * panel, clean answer typography with paragraph spacing, and a source list.
 */
export async function renderChatPdf(options = {}) {
  const {
    title = '',
    messages = [],
    language = 'en',
    generatedAt = new Date(),
    logoUrl,
  } = options;

  const selectedLanguage = language === 'bn' ? 'bn' : 'en';
  const strings = PDF_STRINGS[selectedLanguage];
  const date = generatedAt instanceof Date ? generatedAt : new Date(generatedAt);
  const turns = buildQaTurns(messages);
  if (turns.length === 0) {
    throw new Error(
      selectedLanguage === 'bn'
        ? 'এই কথোপকথনে ডাউনলোড করার কোনো বার্তা নেই।'
        : 'This conversation has no messages to download.',
    );
  }

  const doc = await openPdfDocument({
    language: selectedLanguage,
    generatedAt: date,
    logoUrl,
    headerSubtitle: strings.transcript,
  });

  const conversationTitle =
    String(title ?? '').trim() ||
    String(turns.find((turn) => turn.question)?.question?.content ?? '').trim() ||
    strings.conversation;
  const shortTitle = conversationTitle.length > 160 ? `${conversationTitle.slice(0, 157)}…` : conversationTitle;
  const questionCount = turns.filter((turn) => turn.question).length;
  const answerCount = turns.filter((turn) => turn.answer).length;

  doc.title(
    shortTitle,
    `${strings.questionCount(questionCount)} · ${strings.answerCount(answerCount)}`,
  );

  let questionNumber = 0;
  let answerNumber = 0;
  turns.forEach((turn, index) => {
    if (turn.question) {
      questionNumber += 1;
      doc.questionPanel(`${strings.question} ${questionNumber}`, turn.question.content);
    }
    if (turn.answer) {
      answerNumber += 1;
      doc.label(`${strings.answer} ${answerNumber}`, '#0b6f5c');
      if (turn.answer.kind === 'general') {
        doc.drawWrapped(strings.general, {
          size: 9.8,
          lineHeight: 15.5,
          weight: 500,
          color: '#5b6976',
        });
        doc.space(4);
      }
      doc.markdown(turn.answer.content);
      doc.sources(turn.answer.citations, strings.sources);
      doc.space(4);
    }
    if (index < turns.length - 1) {
      doc.space(6);
      doc.rule(0, 16);
    }
  });

  return doc.finish(pdfFileName(conversationTitle, date));
}

/** Build and download the PDF for one conversation. */
export async function downloadChatPdf(options = {}) {
  const result = await renderChatPdf(options);
  triggerPdfDownload(result.blob, result.fileName);
  return result;
}

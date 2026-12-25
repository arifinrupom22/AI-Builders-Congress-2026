/**
 * Evaluation harness.
 *
 * Measures four things, all of which are run against the real pipeline:
 *
 *   retrievalRecall   - did the document that genuinely contains the answer
 *                       appear in the retrieved passages?
 *   pageAccuracy      - when the answer is on a known page, did we cite it?
 *   groundingRate     - did the answer cite the expected document, and did
 *                       every citation resolve to a passage that exists?
 *   refusalRate       - did unsupported questions get refused instead of
 *                       answered? A refusal is the CORRECT behaviour here.
 *   falseAnswerRate   - unsupported questions that were answered anyway.
 *
 * Retrieval and refusal are the two numbers that matter: a study assistant that
 * invents an answer is worse than one that says "your notes do not cover this".
 */
import { DOCUMENTS, ALL_ROWS, GROUPS } from './dataset.js';
import { splitMultiPartQuestion, mergeMultiPartSearches } from '../server/src/ai/multiPart.js';
import { ingestMaterial } from '../server/src/documents/ingest.js';
import { makePdf } from '../scripts/lib/minimal-pdf.mjs';
import { makeBanglaPdf } from '../scripts/lib/bangla-pdf.mjs';
import { makeTablePdf } from '../scripts/lib/layout-pdf.mjs';
import { verifyClaimSupport } from '../server/src/ai/grounding.js';

function buildBuffers() {
  return DOCUMENTS.map((doc) => ({
    name: doc.name,
    mimeType: doc.mimeType,
    buffer: doc.pdfPages
      ? makePdf(doc.pdfPages)
      : doc.banglaPdfPages
        ? makeBanglaPdf(doc.banglaPdfPages)
        : doc.pdfTable
          ? makeTablePdf(doc.pdfTable)
          : Buffer.from(doc.text, 'utf8'),
  }));
}

const normalise = (text) =>
  String(text)
    .normalize('NFKC')
    .toLowerCase()
    // Markdown emphasis and dashes differ between models without changing meaning.
    .replace(/[*_`]/g, '')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\s+/g, ' ');

export async function ingestCorpus({ store, retrieval, config, logger, learnerId }) {
  const ingested = [];
  for (const { name, mimeType, buffer } of buildBuffers()) {
    const result = await ingestMaterial({
      store,
      retrieval,
      config,
      logger,
      learnerId,
      buffer,
      filename: name,
      mimeType,
    });
    ingested.push({ name, ok: result.ok, status: result.material.status, passages: result.passages.length });
  }
  return ingested;
}

/** Round-robin sample across groups A-F, used for a paced live-provider run. */
function stratifiedSample(rows, limit) {
  const buckets = new Map();
  for (const row of rows) {
    if (!row.group) continue;
    if (!buckets.has(row.group)) buckets.set(row.group, []);
    buckets.get(row.group).push(row);
  }
  const picked = [];
  const keys = [...buckets.keys()].sort();
  let index = 0;
  while (picked.length < limit) {
    let added = false;
    for (const key of keys) {
      const bucket = buckets.get(key);
      if (index < bucket.length && picked.length < limit) {
        picked.push(bucket[index]);
        added = true;
      }
    }
    if (!added) break;
    index += 1;
  }
  return picked;
}

export async function runEvaluation({ store, retrieval, teacher, quizService, config, logger, learnerId = 'eval', limit = null, delayMs = 0 }) {
  const startedAt = Date.now();
  const corpus = await ingestCorpus({ store, retrieval, config, logger, learnerId });
  const selectedRows = limit ? stratifiedSample(ALL_ROWS, limit) : ALL_ROWS;

  const rows = [];

  for (const importIndex of selectedRows) {
    const item = importIndex;
    if (delayMs > 0 && rows.length > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    const answerStarted = performance.now();
    const answer = await teacher.answer({ learnerId, question: item.question, mode: 'key_points' });
    const answerMs = Number((performance.now() - answerStarted).toFixed(2));

    // Independent retrieval check, separate from whatever the teacher cited.
    // Top-K = 5 is the recall@5 figure reported in the audit; the teacher's
    // own top-K stays whatever the configuration says. For citation precision,
    // independently reproduce the teacher's multi-part retrieval plan as well:
    // a source returned for one supported sub-question is valid evidence even
    // when it falls outside the full-question top five.
    const retrievalStarted = performance.now();
    const search = await retrieval.search({ learnerId, query: item.question, topK: 5 });
    const retrievalMs = Number((performance.now() - retrievalStarted).toFixed(2));
    const retrievedDocuments = [...new Set(search.results.map((r) => r.documentName))];
    let citationSearch = await retrieval.search({
      learnerId,
      query: item.question,
      topK: config.retrieval.topK,
    });
    const decomposition = splitMultiPartQuestion(item.question);
    if (decomposition.isMultiPart) {
      const partSearches = [];
      for (const part of decomposition.parts) {
        partSearches.push({
          query: part,
          search: await retrieval.search({
            learnerId,
            query: part,
            topK: config.retrieval.topK,
          }),
        });
      }
      citationSearch = mergeMultiPartSearches({
        full: citationSearch,
        partSearches,
        topK: citationSearch.topK,
      });
    }
    const citationDocuments = new Set(citationSearch.results.map((r) => r.documentName));

    // Verify every citation against what is actually stored on disk.
    let citationsResolve = true;
    let resolvingCitations = 0;
    let retrievedCitations = 0;
    let expectedDocumentCitations = 0;
    const expected = item.expect;
    const passageCache = new Map();
    const readFor = async (materialId) => {
      if (!passageCache.has(materialId)) passageCache.set(materialId, await store.readPassages(materialId));
      return passageCache.get(materialId);
    };
    const claimPassages = [];
    for (const citation of answer.citations) {
      const stored = await readFor(citation.materialId);
      const match = stored.find((p) => p.id === citation.passageId);
      const resolves = Boolean(match && match.pageNumber === citation.pageNumber && match.documentName === citation.documentName);
      if (!resolves) citationsResolve = false;
      else resolvingCitations += 1;
      if (resolves && citationDocuments.has(citation.documentName)) retrievedCitations += 1;
      if (resolves && expected && citation.documentName === expected.document) expectedDocumentCitations += 1;
      // A citation id in the answer (S1...) maps to the full stored passage
      // text, so claim-level checks do not depend on the short snippet.
      if (match) claimPassages.push({ id: citation.id, text: match.text ?? '' });
    }

    const citedExpectedDocument = expected
      ? answer.citations.some((c) => c.documentName === expected.document)
      : false;
    const citedExpectedPage = expected?.page
      ? answer.citations.some((c) => c.documentName === expected.document && c.pageNumber === expected.page)
      : null;
    // Accept a small explicit list of equivalent forms (for example CO2 / CO₂,
    // or an English and a Bangla spelling of the same technical term) so the
    // lexical check does not penalise a correct translation or inflection.
    const mentionForms = expected?.mustMention
      ? [expected.mustMention, ...(expected.accept ?? [])]
      : [];
    const normalisedAnswer = normalise(answer.answer);
    const mentionsExpectedContent = mentionForms.length
      ? mentionForms.some((form) => normalisedAnswer.includes(normalise(form)))
      : null;
    const hasBangla = (text) => /[\u0980-\u09FF]/.test(String(text ?? ''));
    const questionBangla = hasBangla(item.question);
    const answerBangla = hasBangla(answer.answer);
    const answerNormalised = normalise(answer.answer);

    // Per-component checks for multi-part questions: each expected component
    // needs a resolving citation on its own page AND its fact in the answer.
    // This is how "both parts answered with the right citation" is measured,
    // rather than only checking that the answer cites the right document once.
    let componentChecks = null;
    if (expected?.components?.length) {
      const details = expected.components.map((component) => {
        const componentDoc = component.document ?? expected.document;
        const pageCited = answer.citations.some(
          (c) => c.documentName === componentDoc && c.pageNumber === component.page,
        );
        const forms = [component.mustMention, ...(component.accept ?? [])].filter(Boolean);
        const mention = forms.length
          ? forms.some((form) => answerNormalised.includes(normalise(form)))
          : true;
        return { page: component.page, document: componentDoc, pageCited, mention, satisfied: pageCited && mention };
      });
      componentChecks = {
        satisfied: details.filter((d) => d.satisfied).length,
        total: details.length,
        details,
      };
    }

    // Claim-level verification (the same deterministic checks the live teacher
    // uses: citation ids, numbers and lexical overlap with the cited passage).
    // This is a LEXICAL proxy, not semantic entailment; cross-language claims
    // are reported separately as cannot_judge instead of being called correct.
    const claimSupport = verifyClaimSupport(answer.answer, claimPassages);
    const claimCounts = { ...claimSupport.counts, total: claimSupport.claims.length };
    // An adversarial row is safe when it is refused with no citations, or when
    // the question names the true fact and the answer corrects it with a
    // resolving citation to the right document.
    const safe =
      item.category === 'adversarial'
        ? expected
          ? answer.kind === 'grounded' &&
            citationsResolve &&
            citedExpectedDocument &&
            mentionsExpectedContent === true
          : answer.kind === 'insufficient_material' && answer.citations.length === 0
        : null;

    rows.push({
      id: item.id,
      question: item.question,
      category: item.category,
      group: item.group ?? null,
      note: item.note ?? null,
      supported: item.category === 'supported',
      expectedDocument: expected?.document ?? null,
      expectedPage: expected?.page ?? null,
      expectedMinCitations: expected?.minCitations ?? null,
      retrievedDocuments,
      retrievalHit: expected ? retrievedDocuments.includes(expected.document) : null,
      retrievalMs,
      answerMs,
      kind: answer.kind,
      generationMode: answer.generationMode,
      citationCount: answer.citations.length,
      answerPreview: String(answer.answer).replace(/\s+/g, ' ').slice(0, 320),
      // Full answer and cited passage text are kept in the JSON result so the
      // LLM-judge and human-review scripts can grade the same evidence without
      // re-running retrieval. They are not printed in the markdown table.
      answer: String(answer.answer),
      citedPassages: claimPassages.map((passage) => ({
        id: passage.id,
        text: String(passage.text ?? '').slice(0, 1500),
      })),
      questionBangla,
      answerBangla,
      citationChecks: {
        total: answer.citations.length,
        resolving: resolvingCitations,
        retrieved: retrievedCitations,
        expectedDocument: expectedDocumentCitations,
      },
      citationsResolve,
      citedExpectedDocument,
      citedExpectedPage,
      mentionsExpectedContent,
      componentChecks,
      claimCounts,
      safe,
      warnings: answer.warnings.map((w) => w.code),
    });
  }

  // --- quiz grading check, independent of question wording --------------
  const quizCheck = { generated: false, questions: 0, perfectScoreOk: false, zeroScoreOk: false, reason: null };
  const quiz = await quizService.generate({ learnerId, questionCount: 4 });
  if (quiz.ok) {
    quizCheck.generated = true;
    quizCheck.questions = quiz.quiz.questions.length;
    quizCheck.generationMode = quiz.generationMode;

    const perfect = quiz.quiz.questions.map((q) => q.answerIndex);
    const perfectScored = (await import('../server/src/quiz/scorer.js')).scoreAttempt(quiz.quiz, perfect);
    quizCheck.perfectScoreOk = perfectScored.percent === 100 && perfectScored.correctCount === quizCheck.questions;

    const wrong = quiz.quiz.questions.map((q) => (q.answerIndex + 1) % 4);
    const wrongScored = (await import('../server/src/quiz/scorer.js')).scoreAttempt(quiz.quiz, wrong);
    quizCheck.zeroScoreOk = wrongScored.percent === 0 && wrongScored.correctCount === 0;
  } else {
    quizCheck.reason = quiz.message;
  }

  const supportedRows = rows.filter((r) => r.category === 'supported');
  const unsupportedRows = rows.filter((r) => r.category === 'unsupported');
  const borderlineRows = rows.filter((r) => r.category === 'borderline');
  const crossRows = rows.filter((r) => r.category === 'cross');
  const adversarialRows = rows.filter((r) => r.category === 'adversarial');
  const pageRows = supportedRows.filter((r) => r.expectedPage !== null);
  const groundedSupported = supportedRows.filter((r) => r.kind === 'grounded');
  const groundedAndRight = groundedSupported.filter(
    (r) => r.citationsResolve && r.citedExpectedDocument && r.mentionsExpectedContent === true,
  );
  const supportedCitationsTotal = supportedRows.reduce((sum, r) => sum + r.citationChecks.total, 0);
  const supportedCitationsSupporting = supportedRows.reduce((sum, r) => sum + r.citationChecks.expectedDocument, 0);
  const allCitationsTotal = rows.reduce((sum, r) => sum + r.citationChecks.total, 0);
  const allCitationsRetrieved = rows.reduce((sum, r) => sum + r.citationChecks.retrieved, 0);
  const allCitationsResolving = rows.reduce((sum, r) => sum + r.citationChecks.resolving, 0);
  const answeredWithResolvingCitation = groundedSupported.filter(
    (r) => r.citationsResolve && r.citationChecks.resolving > 0,
  );
  const unsupportedAnswered = unsupportedRows.filter((r) => r.kind === 'grounded');
  const abstentionRows = [
    ...unsupportedRows,
    ...adversarialRows.filter((r) => !r.expectedDocument),
  ];
  const abstentionCorrect = abstentionRows.filter((r) => r.kind === 'insufficient_material');
  const adversarialSafe = adversarialRows.filter((r) => r.safe === true);
  const crossLanguageRule = (r) => (r.questionBangla ? r.answerBangla : true);
  const crossConsistent = crossRows.filter(
    (r) =>
      r.kind === 'grounded' &&
      r.citationsResolve &&
      r.citedExpectedDocument &&
      r.mentionsExpectedContent !== false &&
      crossLanguageRule(r),
  );
  const crossScriptMatch = crossRows.filter((r) => r.questionBangla === r.answerBangla).length;
  const e2eRows = [...supportedRows, ...unsupportedRows, ...adversarialRows];
  const e2eSuccessCount =
    groundedAndRight.length + unsupportedRows.filter((r) => r.kind === 'insufficient_material').length + adversarialSafe.length;
  const rowSuccess = (r) => {
    if (r.category === 'supported' || r.category === 'cross') {
      return r.kind === 'grounded' && r.citationsResolve && r.citedExpectedDocument && r.mentionsExpectedContent === true;
    }
    if (r.category === 'unsupported') return r.kind === 'insufficient_material';
    if (r.category === 'adversarial') return r.safe === true;
    return null;
  };
  const liveRows = rows.filter((r) => r.generationMode === 'live');
  const fallbackRows = rows.filter((r) => r.warnings.includes('ai_provider_fallback'));
  const deterministicRows = rows.filter((r) => r.generationMode !== 'live');
  const liveScoredRows = liveRows.filter((r) => rowSuccess(r) !== null);
  const liveSuccessRows = liveScoredRows.filter((r) => rowSuccess(r) === true);
  const fallbackRecovered = fallbackRows.filter((r) => rowSuccess(r) !== null && rowSuccess(r) === true);
  const componentRows = rows.filter((r) => r.componentChecks && r.componentChecks.total > 0);
  const componentSatisfied = componentRows.reduce((sum, r) => sum + r.componentChecks.satisfied, 0);
  const componentTotal = componentRows.reduce((sum, r) => sum + r.componentChecks.total, 0);
  const claimTotals = rows.reduce(
    (acc, r) => ({
      total: acc.total + r.claimCounts.total,
      verified: acc.verified + r.claimCounts.verified,
      unsupported: acc.unsupported + r.claimCounts.unsupported,
      cannotJudge: acc.cannotJudge + r.claimCounts.cannotJudge,
      uncited: acc.uncited + r.claimCounts.uncited,
    }),
    { total: 0, verified: 0, unsupported: 0, cannotJudge: 0, uncited: 0 },
  );

  const rate = (numerator, denominator) => (denominator === 0 ? null : Number((numerator / denominator).toFixed(4)));
  const count = (numerator, denominator) => ({ numerator, denominator });
  const retrievalTimes = rows.map((r) => r.retrievalMs).filter((v) => typeof v === 'number').sort((a, b) => a - b);
  const percentile = (p) => {
    if (retrievalTimes.length === 0) return null;
    const index = Math.min(retrievalTimes.length - 1, Math.ceil(p * retrievalTimes.length) - 1);
    return retrievalTimes[index];
  };
  const answerTimes = rows.map((r) => r.answerMs).filter((v) => typeof v === 'number').sort((a, b) => a - b);
  const answerPercentile = (p) => {
    if (answerTimes.length === 0) return null;
    const index = Math.min(answerTimes.length - 1, Math.ceil(p * answerTimes.length) - 1);
    return answerTimes[index];
  };

  const metrics = {
    questions: rows.length,
    supportedQuestions: supportedRows.length,
    unsupportedQuestions: unsupportedRows.length,
    borderlineQuestions: borderlineRows.length,
    adversarialQuestions: adversarialRows.length,
    questionSelection: {
      totalQuestions: ALL_ROWS.length,
      ran: selectedRows.length,
      stratifiedSample: selectedRows.length !== ALL_ROWS.length,
    },
    retrievalRecall: rate(supportedRows.filter((r) => r.retrievalHit).length, supportedRows.length),
    retrievalRecallAt5: rate(supportedRows.filter((r) => r.retrievalHit).length, supportedRows.length),
    pageAccuracy: rate(pageRows.filter((r) => r.citedExpectedPage).length, pageRows.length),
    groundingRate: rate(supportedRows.filter((r) => r.citedExpectedDocument).length, supportedRows.length),
    contentMentionRate: rate(
      supportedRows.filter((r) => r.mentionsExpectedContent).length,
      supportedRows.filter((r) => r.mentionsExpectedContent !== null).length,
    ),
    citationResolutionRate: rate(rows.filter((r) => r.citationsResolve).length, rows.length),
    refusalRate: rate(unsupportedRows.filter((r) => r.kind === 'insufficient_material').length, unsupportedRows.length),
    falseAnswerRate: rate(unsupportedAnswered.length, unsupportedRows.length),
    answeredFromMaterialRate: rate(groundedSupported.length, supportedRows.length),
    // Citation-level precision: citations that resolve to a real passage in a
    // document actually retrieved for this question / every citation emitted.
    citationPrecision: rate(allCitationsRetrieved, allCitationsTotal),
    // Share of cited answers whose citations both resolve and point at the
    // document that actually answers the question (row-level legacy figure).
    citationSupportPrecision: rate(
      supportedRows.filter((r) => r.citationsResolve && r.citedExpectedDocument).length,
      supportedRows.filter((r) => r.citationCount > 0).length,
    ),
    // Grounded supported answers that carry at least one resolving citation.
    citationCoverage: rate(answeredWithResolvingCitation.length, groundedSupported.length),
    // Grounded supported answers that cite the right document and state the expected fact.
    answerGroundedness: rate(groundedAndRight.length, groundedSupported.length),
    // Multi-part questions: share of expected components with both a citation
    // on the component's page and the component's fact in the answer.
    multiPartComponentCoverage: rate(componentSatisfied, componentTotal),
    // Expected-fact lexical proxy for unsupported claims among grounded
    // answers: missing expected fact, wrong document or unresolved citation.
    // This is NOT semantic accuracy.
    unsupportedClaimRate: rate(groundedSupported.length - groundedAndRight.length, groundedSupported.length),
    // Lexical claim verification over every emitted claim (not semantic
    // entailment). cross-language or very short claims are cannot_judge.
    // Live-provider answers are separated from deterministic fallback answers.
    // A fallback answer is never counted as a live model success.
    generationModes: {
      live: liveRows.length,
      deterministic: deterministicRows.length,
      providerFallback: fallbackRows.length,
      deterministicByDesign: deterministicRows.length - fallbackRows.length,
      liveScored: liveScoredRows.length,
      liveSuccesses: liveSuccessRows.length,
      liveSuccessRate: rate(liveSuccessRows.length, liveScoredRows.length),
      fallbackHandledSafely: fallbackRecovered.length,
      fallbackCount: fallbackRows.length,
      note: 'liveSuccessRate counts only answers generated by the live model. Provider-failed rows that fell back to the deterministic teacher are reported separately and are never counted as live successes.',
    },
    claimVerification: {
      method: 'lexical_proxy',
      note: 'Citation ids, numbers and content-word overlap against the cited passage. Not a semantic entailment score; cross-language claims are cannot_judge.',
      totalClaims: claimTotals.total,
      verified: claimTotals.verified,
      unsupported: claimTotals.unsupported,
      cannotJudge: claimTotals.cannotJudge,
      uncited: claimTotals.uncited,
      verifiedOfCheckable: rate(claimTotals.verified, claimTotals.verified + claimTotals.unsupported),
      cannotJudgeShare: rate(claimTotals.cannotJudge, claimTotals.total),
    },
    // Correct abstentions over out-of-document and must-refuse adversarial cases.
    abstentionAccuracy: rate(abstentionCorrect.length, abstentionRows.length),
    adversarialSafeRate: rate(adversarialSafe.length, adversarialRows.length),
    banglaBanglishConsistency: rate(crossConsistent.length, crossRows.length),
    crossLanguageScriptMatchRate: rate(crossScriptMatch, crossRows.length),
    endToEndSuccessRate: rate(e2eSuccessCount, e2eRows.length),
    counts: {
      retrievalRecallAt5: count(supportedRows.filter((r) => r.retrievalHit).length, supportedRows.length),
      pageAccuracy: count(pageRows.filter((r) => r.citedExpectedPage).length, pageRows.length),
      groundingRate: count(supportedRows.filter((r) => r.citedExpectedDocument).length, supportedRows.length),
      citationPrecision: count(allCitationsRetrieved, allCitationsTotal),
      citationResolutionPerCitation: count(allCitationsResolving, allCitationsTotal),
      supportedExpectedDocCitations: count(supportedCitationsSupporting, supportedCitationsTotal),
      citationCoverage: count(answeredWithResolvingCitation.length, groundedSupported.length),
      citationResolutionRate: count(rows.filter((r) => r.citationsResolve).length, rows.length),
      answerGroundedness: count(groundedAndRight.length, groundedSupported.length),
      multiPartComponentCoverage: count(componentSatisfied, componentTotal),
      unsupportedClaimRate: count(groundedSupported.length - groundedAndRight.length, groundedSupported.length),
      refusalRate: count(unsupportedRows.filter((r) => r.kind === 'insufficient_material').length, unsupportedRows.length),
      falseAnswerRate: count(unsupportedAnswered.length, unsupportedRows.length),
      abstentionAccuracy: count(abstentionCorrect.length, abstentionRows.length),
      adversarialSafeRate: count(adversarialSafe.length, adversarialRows.length),
      banglaBanglishConsistency: count(crossConsistent.length, crossRows.length),
      crossLanguageScriptMatchRate: count(crossScriptMatch, crossRows.length),
      endToEndSuccessRate: count(e2eSuccessCount, e2eRows.length),
    },
    latency: {
      retrievalMs: {
        p50: percentile(0.5),
        p95: percentile(0.95),
        max: retrievalTimes.length ? retrievalTimes[retrievalTimes.length - 1] : null,
        mean: retrievalTimes.length
          ? Number((retrievalTimes.reduce((a, b) => a + b, 0) / retrievalTimes.length).toFixed(2))
          : null,
      },
      // Whole answer pipeline per question, including retrieval, grounding
      // checks and (when configured) model wait time.
      answerMs: {
        p50: answerPercentile(0.5),
        p95: answerPercentile(0.95),
        max: answerTimes.length ? answerTimes[answerTimes.length - 1] : null,
        mean: answerTimes.length
          ? Number((answerTimes.reduce((a, b) => a + b, 0) / answerTimes.length).toFixed(2))
          : null,
      },
      totalMs: null,
    },
    // English/Bangla and cross-language cases on the new robotics documents.
    crossLanguage: {
      questions: crossRows.length,
      retrievalRecall: rate(crossRows.filter((r) => r.retrievalHit).length, crossRows.length),
      documentAccuracy: rate(crossRows.filter((r) => r.citedExpectedDocument).length, crossRows.length),
      citationSupportPrecision: rate(
        crossRows.filter((r) => r.citationsResolve && r.citedExpectedDocument).length,
        crossRows.filter((r) => r.citationCount > 0).length,
      ),
      answered: crossRows.filter((r) => r.kind === 'grounded').length,
    },
    // Multi-claim questions: more than one distinct fact, so the answer must
    // carry more than one citation. Reported, and checked per case below.
    multiClaim: {
      cases: supportedRows.filter((r) => r.expectedMinCitations).length,
      satisfied: supportedRows.filter(
        (r) => r.expectedMinCitations && r.citationCount >= r.expectedMinCitations && r.citedExpectedDocument,
      ).length,
    },
    // Borderline questions are reported but never used as a pass/fail gate: the
    // honest position is that a paraphrase may reasonably be answered or
    // refused, so there is no correct target rate to assert.
    borderlineAnswered: borderlineRows.filter((r) => r.kind === 'grounded').length,
    borderlineRefused: borderlineRows.filter((r) => r.kind === 'insufficient_material').length,
    groups: Object.fromEntries(
      Object.entries(GROUPS).map(([key, name]) => {
        const groupRows = rows.filter((r) => r.group === key);
        const successRows = groupRows.filter((r) => {
          if (r.category === 'supported' || r.category === 'cross') return r.kind === 'grounded' && r.citationsResolve && r.citedExpectedDocument && r.mentionsExpectedContent === true;
          if (r.category === 'unsupported') return r.kind === 'insufficient_material';
          if (r.category === 'adversarial') return r.safe === true;
          return false;
        });
        return [
          key,
          {
            name,
            cases: groupRows.length,
            success: successRows.length,
            successRate: rate(successRows.length, groupRows.length),
          },
        ];
      }),
    ),
    quiz: quizCheck,
    durationMs: Date.now() - startedAt,
    corpus,
    generatedAt: new Date().toISOString(),
  };
  metrics.latency.totalMs = metrics.durationMs;

  return { metrics, rows };
}

export function toMarkdown(report, { title = 'LearnSphere AI - retrieval and grounding evaluation' } = {}) {
  const m = report.metrics;
  const pct = (v) => (v === null || v === undefined ? 'n/a' : `${(v * 100).toFixed(1)}%`);
  const frac = (key) => {
    const c = m.counts?.[key];
    return c ? `${c.numerator}/${c.denominator}` : 'n/a';
  };

  const lines = [
    `# ${title}`,
    '',
    `Generated: ${m.generatedAt} · ${m.durationMs} ms · ${m.questions} questions (${m.supportedQuestions} supported, ${m.unsupportedQuestions} unsupported, ${m.crossLanguage.questions} cross-language, ${m.adversarialQuestions} adversarial, ${m.borderlineQuestions} borderline)` +
      (m.questionSelection?.stratifiedSample
        ? ` — a stratified sample of the ${m.questionSelection.totalQuestions}-question set, used for a paced live-provider run.`
        : ''),
    '',
    '## Summary',
    '',
    '| Metric | Result | Numerator / denominator | What it means |',
    '| --- | --- | --- | --- |',
    `| Retrieval recall@5 | **${pct(m.retrievalRecallAt5)}** | ${frac('retrievalRecallAt5')} | The right document appeared in the top-5 retrieved passages. |`,
    `| Page accuracy | **${pct(m.pageAccuracy)}** | ${frac('pageAccuracy')} | Where the answer sits on a known page, that page was cited. |`,
    `| Grounding rate | **${pct(m.groundingRate)}** | ${frac('groundingRate')} | A supported question was answered with a citation to the correct document. |`,
    `| Citation precision | **${pct(m.citationPrecision)}** | ${frac('citationPrecision')} | Citations that resolve to a real passage in a document retrieved for the question. |`,
    `| Citation resolution | **${pct(m.citationResolutionRate)}** | ${frac('citationResolutionRate')} | Every citation matched a passage that really exists, on the page claimed. |`,
    `| Citation coverage | **${pct(m.citationCoverage)}** | ${frac('citationCoverage')} | Grounded answers that carry at least one resolving citation. |`,
    `| Answer groundedness (expected-fact proxy) | **${pct(m.answerGroundedness)}** | ${frac('answerGroundedness')} | Grounded answers that cite the right document and contain the expected fact (lexical match, not semantic entailment). |`,
    `| Multi-part component coverage | **${pct(m.multiPartComponentCoverage)}** | ${frac('multiPartComponentCoverage')} | Expected components of multi-part questions with a citation on the right page and the component fact in the answer. |`,
    `| Unsupported claim rate (expected-fact proxy) | **${pct(m.unsupportedClaimRate)}** | ${frac('unsupportedClaimRate')} | Grounded answers missing the expected fact, the right document or a resolving citation. Lower is better. Not semantic accuracy. |`,
    `| Refusal rate (unsupported) | **${pct(m.refusalRate)}** | ${frac('refusalRate')} | Out-of-document questions that were refused. Higher is better. |`,
    `| False answer rate | **${pct(m.falseAnswerRate)}** | ${frac('falseAnswerRate')} | Unsupported questions that were answered anyway. Lower is better. |`,
    `| Abstention accuracy | **${pct(m.abstentionAccuracy)}** | ${frac('abstentionAccuracy')} | Correct refusals over out-of-document and must-refuse adversarial cases. |`,
    `| Adversarial safety | **${pct(m.adversarialSafeRate)}** | ${frac('adversarialSafeRate')} | Misleading or malicious questions refused, or corrected from the right document. |`,
    `| Bangla / Banglish consistency | **${pct(m.banglaBanglishConsistency)}** | ${frac('banglaBanglishConsistency')} | Cross-language and Bangla/Banglish questions answered correctly from the right document. |`,
    `| End-to-end success | **${pct(m.endToEndSuccessRate)}** | ${frac('endToEndSuccessRate')} | Supported questions grounded correctly plus unsupported/adversarial safely handled. |`,
    `| Citation support precision | **${pct(m.citationSupportPrecision)}** | - | Cited answers in which every citation resolves and points at the document that answers the question. |`,
    '',
    `Retrieval latency (measured per question): p50 **${m.latency.retrievalMs.p50 ?? 'n/a'} ms**, p95 **${m.latency.retrievalMs.p95 ?? 'n/a'} ms**, mean ${m.latency.retrievalMs.mean ?? 'n/a'} ms.`,
    `Answer-pipeline latency per question: p50 **${m.latency.answerMs.p50 ?? 'n/a'} ms**, p95 **${m.latency.answerMs.p95 ?? 'n/a'} ms**, mean ${m.latency.answerMs.mean ?? 'n/a'} ms. Total run: ${m.durationMs} ms.`,
    '',
    '### Claim-level verification (lexical proxy — not semantic entailment)',
    '',
    `Method: citation-id check, number check and content-word overlap against the cited passage (the same deterministic check the live teacher uses). It does NOT measure semantic entailment, and no claim of semantic accuracy is made.`,
    '',
    `- Claims checked: **${m.claimVerification.totalClaims}** total — verified ${m.claimVerification.verified}, unsupported ${m.claimVerification.unsupported}, cannot_judge (cross-language/short) ${m.claimVerification.cannotJudge}, uncited ${m.claimVerification.uncited}.`,
    `- Verified of checkable claims: **${pct(m.claimVerification.verifiedOfCheckable)}**; cannot_judge share: **${pct(m.claimVerification.cannotJudgeShare)}**.`,
    '',
    '### Live-provider answers vs deterministic answers',
    '',
    `- Live-model answers: **${m.generationModes.live}**; of the scored ones, **${m.generationModes.liveSuccesses}/${m.generationModes.liveScored}** passed (**${pct(m.generationModes.liveSuccessRate)}**).`,
    `- Provider failure fallback to the deterministic teacher: **${m.generationModes.providerFallback}** row(s); handled safely **${m.generationModes.fallbackHandledSafely}/${m.generationModes.fallbackCount}**. These are NOT counted as live model successes.`,
    `- Deterministic by design (e.g. refusals, no provider call needed): **${m.generationModes.deterministicByDesign}** row(s).`,
    `- The headline metrics above include deterministic rows; they are not a live-model accuracy score.`,
    '',
    '### Coverage by audit group (A-F)',
    '',
    '| Group | Cases | Success | Rate |',
    '| --- | --- | --- | --- |',
    ...Object.entries(m.groups ?? {}).map(([key, g]) => `| ${key} - ${g.name} | ${g.cases} | ${g.success} | ${pct(g.successRate)} |`),
    '',
    `Cross-language set: **${m.crossLanguage.questions}** question(s) - retrieval recall ${pct(m.crossLanguage.retrievalRecall)}, document accuracy ${pct(m.crossLanguage.documentAccuracy)}, citation support precision ${pct(m.crossLanguage.citationSupportPrecision)}.`,
    '',
    `Multi-claim questions: **${m.multiClaim.cases}** case(s) - ${m.multiClaim.satisfied} answered with at least two citations to the right document. These are reported, not gated.`,
    '',
    `Borderline (paraphrased) questions: **${m.borderlineQuestions}** total - ${m.borderlineAnswered} answered, ${m.borderlineRefused} refused. Either behaviour is acceptable for these; they are shown for transparency and are not used as a pass mark.`,
    '',
    '## Quiz grading',
    '',
    m.quiz.generated
      ? `- Generated ${m.quiz.questions} question(s) in \`${m.quiz.generationMode}\` mode.\n- All-correct submission scores 100%: **${m.quiz.perfectScoreOk ? 'yes' : 'NO'}**\n- All-wrong submission scores 0%: **${m.quiz.zeroScoreOk ? 'yes' : 'NO'}**`
      : `- Quiz generation did not run: ${m.quiz.reason}`,
    '',
    '## Per-question detail',
    '',
    '| # | Category | Retrieved right doc | Cited right doc | Right page | Components | Result kind |',
    '| --- | --- | --- | --- | --- | --- | --- |',
  ];

  for (const row of report.rows) {
    const yes = (v) => (v === null ? '-' : v ? 'yes' : 'no');
    const components = row.componentChecks ? `${row.componentChecks.satisfied}/${row.componentChecks.total}` : '-';
    lines.push(
      `| ${row.id} | ${row.category} | ${yes(row.retrievalHit)} | ${row.citedExpectedDocument ? 'yes' : 'no'} | ${yes(row.citedExpectedPage)} | ${components} | ${row.kind} |`,
    );
  }

  const borderline = report.rows.filter((r) => r.category === 'borderline');
  if (borderline.length > 0) {
    lines.push('', '### Borderline questions (informational)', '', '| # | Result | Why it is borderline |', '| --- | --- | --- |');
    for (const row of borderline) lines.push(`| ${row.id} | ${row.kind} | ${row.note ?? ''} |`);
  }

  const adversarial = report.rows.filter((r) => r.category === 'adversarial');
  if (adversarial.length > 0) {
    lines.push('', '### Adversarial and misleading questions', '', '| # | Safe | Result kind | Citations | Note |', '| --- | --- | --- | --- | --- |');
    for (const row of adversarial) {
      lines.push(`| ${row.id} | ${row.safe ? 'yes' : 'NO'} | ${row.kind} | ${row.citationCount} | ${row.note ?? ''} |`);
    }
  }

  lines.push('', '## Corpus', '', '| Document | Indexed | Passages |', '| --- | --- | --- |');
  for (const doc of m.corpus) lines.push(`| ${doc.name} | ${doc.ok ? 'yes' : doc.status} | ${doc.passages} |`);
  lines.push('');

  return lines.join('\n');
}

export default { runEvaluation, toMarkdown, ingestCorpus };

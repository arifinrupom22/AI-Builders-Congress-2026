/**
 * The AI Teacher orchestrator.
 *
 * One place decides how an answer is produced, and it always follows the same
 * order: retrieve -> gate on evidence -> generate -> verify citations.
 *
 * Failure behaviour is explicit and never silent:
 *   - No AI key            -> deterministic demo answer (still grounded, cited).
 *   - AI provider fails    -> demo answer PLUS the reason the provider failed.
 *   - No relevant passage  -> an honest "your material does not cover this".
 *   - Empty library        -> an honest "upload something first".
 * The client always receives `generationMode` and `provenance` so the UI can
 * never present a local extractive answer as if a model wrote it.
 */
import { contentTokens, detectQuestionLanguage } from '../retrieval/tokenize.js';
import { correctTechnicalQuery } from '../retrieval/technicalTerms.js';
import {
  ANSWER_MODES,
  ANSWER_LENGTHS,
  DEFAULT_MODE,
  DEFAULT_LENGTH,
  buildAnswerMessages,
  buildGeneralMessages,
  buildConversationMessages,
  buildChatFallback,
  buildStudyIntentReply,
  normaliseAnswerFormat,
  BANGLA_RETRY_DIRECTIVE,
  ENGLISH_RETRY_DIRECTIVE,
  CITATION_RETRY_DIRECTIVE,
  UNSUPPORTED_CLAIM_RETRY_DIRECTIVE,
} from './prompts.js';
import { detectAnswerRequest, detectSmallTalk, isFollowUp, isTimeSensitive } from './instructions.js';
import { detectTopicIntent, cleanTopic } from './topicIntent.js';
import { detectBuildIntent, detectBuildOffer } from './buildIntent.js';
import { splitMultiPartQuestion, mergeMultiPartSearches } from './multiPart.js';
import { buildDeterministicQuiz, matchDefinition } from '../quiz/generator.js';
import { splitSentences } from './extractive-utils.js';
import {
  preparePassages,
  validateCitations,
  stripInvalidCitations,
  stripInvalidWebCitations,
  findUnsupportedQuotes,
  findUnsupportedClaims,
  findUncitedClaims,
  verifyClaimSupport,
  clampAnswer,
} from './grounding.js';
import {
  buildAiBusyAnswer,
  buildNoProviderAnswer,
  buildDemoAnswer,
  buildInsufficientAnswer,
  buildLiveDigest,
  buildMaterialDigest,
  buildNoMaterialsAnswer,
  isDigestRequest,
} from './demoTeacher.js';

/** Marker returned when a configured provider failed, as distinct from none. */
const AI_UNAVAILABLE = { aiUnavailable: true };
import { restoreMaterialSpelling } from './spelling.js';
import {
  IDENTITY_RETRY_DIRECTIVE,
  findIdentityClaims,
  hasIdentityLeak,
  sanitizeIdentityAnswer,
} from './identity.js';

/** Does an answer in one script cite passages written in another? */
function hasCrossScriptAnswer(answer, passages) {
  const answerBangla = /[\u0980-\u09FF]/.test(String(answer ?? ''));
  return (passages ?? []).some((p) => /[\u0980-\u09FF]/.test(String(p.text ?? '')) !== answerBangla);
}

/** Bangla characters in a string - the measure of "is this really Bangla". */
export function banglaCharCount(text) {
  return (String(text ?? '').match(/[\u0980-\u09FF]/g) ?? []).length;
}

/**
 * Did a model ignore the requested answer language?
 *
 * A Bangla answer of any useful length carries far more than 40 Bangla
 * characters, so anything below that is an English (or romanised) answer to a
 * Bangla question. It is checked after generation rather than trusted from the
 * prompt: small models drop the style block when they are busy.
 */
export const BANGLA_MIN_CHARS = 40;

export function needsBanglaRetry(language, answer) {
  return language === 'bn' && banglaCharCount(answer) < BANGLA_MIN_CHARS;
}

/** Latin letters, the measure of "is this really English". */
export function latinCharCount(text) {
  return (String(text ?? '').match(/[A-Za-z]/g) ?? []).length;
}

/**
 * An English answer that came back in Bangla.
 *
 * The mirror image of needsBanglaRetry: when the material is Bangla and the
 * student explicitly asks for English, small models often keep writing Bangla.
 * More than 150 Bangla characters is not an English answer with a few Bangla
 * terms, it is a Bangla answer.
 */
export function needsEnglishRetry(language, answer) {
  const text = String(answer ?? '');
  if (language !== 'en' || banglaCharCount(text) === 0) return false;
  // Mostly Bangla means the model ignored an English question: it is not an
  // English answer with a few Bangla terms. Judging by an absolute count missed
  // short answers, so "what is X?" could come back twice in Bangla.
  const letters = latinCharCount(text) + banglaCharCount(text);
  return banglaCharCount(text) > 150 || banglaCharCount(text) / Math.max(letters, 1) > 0.4;
}

/**
 * Keep one document's passages when it clearly outranks the others.
 *
 * A library is often several unrelated subjects. Blending them produces an
 * answer that quotes two topics at once, which reads as if the tutor confused
 * the material. When the best document scores clearly above the next one, the
 * answer is built from it alone and the warning names what was left out.
 */
export function focusOnDominantDocument(results) {
  if (!Array.isArray(results) || results.length < 3) return { results: results ?? [], dropped: [], keptDocument: null };

  const bestByDocument = new Map();
  for (const hit of results) {
    const current = bestByDocument.get(hit.materialId);
    if (!current || hit.score > current.score) {
      bestByDocument.set(hit.materialId, { score: hit.score, name: hit.documentName });
    }
  }
  if (bestByDocument.size < 2) return { results, dropped: [], keptDocument: null };

  const ranked = [...bestByDocument.entries()].sort((a, b) => b[1].score - a[1].score);
  const [topId, top] = ranked[0];
  const runnerUp = ranked[1][1];
  if (top.score < runnerUp.score * 1.35) return { results, dropped: [], keptDocument: null };

  const kept = results.filter((hit) => hit.materialId === topId);
  if (kept.length < 2) return { results, dropped: [], keptDocument: null };

  return {
    results: kept,
    dropped: ranked.slice(1).map(([, info]) => info.name),
    keptDocument: top.name,
  };
}

function uniqueTopics(passages, limit = 6) {
  const seen = new Set();
  const topics = [];
  for (const p of passages) {
    const raw = p.heading ?? p.text.slice(0, 90);
    const topic = String(raw).replace(/\s+/g, ' ').trim();
    const key = topic.toLowerCase().slice(0, 60);
    if (!topic || seen.has(key)) continue;
    seen.add(key);
    topics.push(topic.length > 80 ? `${topic.slice(0, 77)}...` : topic);
    if (topics.length >= limit) break;
  }
  return topics;
}

export function createTeacher({ retrieval, provider, config, logger, liveWeb = null, builders = null }) {
  const providerInfo = provider
    ? { id: provider.id, label: provider.label, model: provider.model }
    : null;

  /**
   * Translate a search question into the language of the student's material.
   *
   * A Bangla chapter and an English question have no words in common, so the
   * keyword search finds nothing and the student gets a general answer instead
   * of the notes they uploaded. One short model call bridges that gap; it runs
   * only when the scripts genuinely differ, and a failure just keeps the
   * original search.
   */
  const translationCache = new Map();
  async function translateForSearch(text, target) {
    if (!provider) return null;
    const key = `${target}:${String(text).slice(0, 300)}`;
    if (translationCache.has(key)) return translationCache.get(key);
    try {
      const result = await provider.chat({
        messages: [
          {
            role: 'system',
            content: `You translate a student's study question into ${target}. Reply with the translation only: no quotes, no explanation, no headings. Keep numbers, formulas and technical terms unchanged when they are clearer that way.`,
          },
          { role: 'user', content: String(text).slice(0, 500) },
        ],
        temperature: 0,
        maxTokens: 200,
      });
      const translated = String(result?.content ?? '')
        .replace(/^[\s"'\u201c\u201d]+|[\s"'\u201c\u201d]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 300);
      if (!translated) return null;
      if (translationCache.size > 200) translationCache.delete(translationCache.keys().next().value);
      translationCache.set(key, translated);
      return translated;
    } catch (err) {
      logger.warn('search translation failed', { message: err.message });
      return null;
    }
  }

  /**
   * Rewrite a finished answer in the language of the question.
   *
   * A directive cannot always save the answer: when every passage in CONTEXT is
   * Bangla, a small model drifts back to Bangla even after being told the
   * student asked in English. This is the last resort, used only when both the
   * first answer and its retry missed the language. It translates the text that
   * already exists, so structure, formulas and [S#] markers stay as they were.
   */
  async function rewriteInLanguage(text, language, { maxTokens = 1600, signal = null } = {}) {
    if (!provider) return null;
    const source = String(text ?? '').trim();
    if (!source) return null;
    const target =
      language === 'bn'
        ? 'Bangla script (Bengali). Every heading, sentence and closing question must be Bangla; keep code, formulas and widely used technical terms in English.'
        : 'English. Every heading, sentence and closing question must be English; do not use Bangla script at all.';
    try {
      const result = await provider.chat({
        messages: [
          {
            role: 'system',
            content: `You translate a tutor's answer into ${target}. Reply with the translated answer only: same markdown headings, same order, same [S#] citation markers, and the same facts. Do not add, remove or explain anything.`,
          },
          { role: 'user', content: source.slice(0, 8000) },
        ],
        temperature: 0.1,
        maxTokens,
        ...(signal ? { signal } : {}),
      });
      const translated = String(result?.content ?? '').trim();
      return translated || null;
    } catch (err) {
      logger.warn('answer language rewrite failed', { message: err.message });
      return null;
    }
  }

  /**
   * Ask the model, then enforce the answer language.
   *
   * A Bangla question answered in English, or an explicit English request
   * answered in Bangla, is a wrong answer rather than a style preference. One
   * retry restates the rule in the last message (which small models follow far
   * more reliably than the style block), and whichever attempt actually matches
   * the requested language wins. If the retry misses too, the answer is
   * rewritten into the question's language, because the student must never
   * read an answer in a language they did not ask in.
   */
  async function chatWithLanguage({ messages, maxTokens, temperature = 0.25, language, onDelta = null, signal = null }) {
    const withDirective = (directive) =>
      messages.map((message, index) =>
        index === messages.length - 1
          ? { ...message, content: `${message.content}\n\n${directive}` }
          : message,
      );

    // The first attempt can stream, so the student reads the answer as it is
    // written. A retry below does not stream: the reader would see two answers
    // spliced together. When a retry wins, the caller sends the final text and
    // the UI replaces the provisional draft with it.
    const streamed = typeof onDelta === 'function' && typeof provider.stream === 'function';
    const first = streamed
      ? await provider.stream({ messages, temperature, maxTokens, onDelta, signal })
      : await provider.chat({ messages, temperature, maxTokens, signal });
    const mismatched =
      language === 'bn'
        ? needsBanglaRetry(language, first.content)
        : needsEnglishRetry(language, first.content);

    let chosen = first;
    if (mismatched) {
      const directive = language === 'bn' ? BANGLA_RETRY_DIRECTIVE : ENGLISH_RETRY_DIRECTIVE;
      logger.warn('answer language did not match the request, retrying once', { language });

      try {
        const retry = await provider.chat({ messages: withDirective(directive), temperature, maxTokens });
        const better =
          language === 'bn'
            ? banglaCharCount(retry.content) > banglaCharCount(first.content)
            : latinCharCount(retry.content) > latinCharCount(first.content);
        if (better) chosen = retry;
      } catch (err) {
        logger.warn('language retry failed, keeping the first answer', { message: err.message });
      }
    }

    // Both attempts can miss: a chapter written in Bangla pulls the model back
    // to Bangla, and a Bangla term in the notes pulls it the other way. The
    // rewrite is the guarantee, not another hint to the same model call.
    const stillWrong =
      language === 'bn'
        ? needsBanglaRetry(language, chosen.content)
        : needsEnglishRetry(language, chosen.content);
    if (stillWrong) {
      const rewritten = await rewriteInLanguage(chosen.content, language, { maxTokens, signal });
      if (rewritten) {
        const matches =
          language === 'bn'
            ? !needsBanglaRetry(language, rewritten)
            : !needsEnglishRetry(language, rewritten);
        const better =
          language === 'bn'
            ? banglaCharCount(rewritten) > banglaCharCount(chosen.content)
            : latinCharCount(rewritten) > latinCharCount(chosen.content);
        if (matches && better) {
          logger.info('answer rewritten into the language of the question', { language });
          chosen = { ...chosen, content: rewritten };
        }
      }
    }

    // "Who are you?" is answered by the upstream model from its own identity
    // ("I am ChatGPT, an AI language model made by OpenAI") unless the persona
    // survives. The prompt asks for it; this checks and enforces it, because a
    // judge asking that question must be answered by LearnSphere AI.
    if (hasIdentityLeak(chosen.content)) {
      const claims = findIdentityClaims(chosen.content).slice(0, 3);
      logger.warn('model identified itself as another product, retrying once', { language, claims });

      try {
        const retry = await provider.chat({
          messages: withDirective(IDENTITY_RETRY_DIRECTIVE),
          temperature,
          maxTokens,
        });
        if (!hasIdentityLeak(retry.content)) chosen = retry;
      } catch (err) {
        logger.warn('identity retry failed, rewriting the answer instead', { message: err.message });
      }

      // Whatever came back, the answer the student sees never claims to be
      // another product. A genuine study mention of OpenAI or GPT-4 is not a
      // self-claim and is left untouched.
      const clean = sanitizeIdentityAnswer(chosen.content, language);
      return { ...chosen, content: clean.text };
    }

    return chosen;
  }

  /**
   * Answer a greeting, thanks, goodbye or "who are you".
   *
   * No retrieval and no citation: there is nothing in the notes to find, and
   * running "Hi" through the general-knowledge path made the tutor apologise
   * that the uploaded material did not cover it. A student who says hello gets
   * a person-shaped reply, and the UI labels it as a conversation.
   */
  async function answerSmallTalk({ learnerId, category, question, history = [], onDelta = null, signal = null }) {
    const detected = detectQuestionLanguage(question);
    const language = detected === 'en' ? 'en' : 'bn';
    const banglish = detected === 'banglish';
    const base = {
      kind: 'chat',
      citations: [],
      warnings: [],
      unsupportedQuotes: [],
      retrieval: null,
      provider: providerInfo,
    };

    if (!provider) {
      return {
        ...base,
        answer: buildChatFallback({ category, language }),
        generationMode: 'demo',
        fallback: null,
        provenance:
          'No AI key is configured, so this is a fixed conversational reply rather than a generated one.',
      };
    }

    try {
      const response = await chatWithLanguage({
        messages: buildConversationMessages({ message: question, category, language, banglish, history }),
        maxTokens: 320,
        temperature: 0.6,
        language,
        onDelta,
        signal,
      });
      logger.info('conversational reply generated', { learnerId, category });
      return {
        ...base,
        answer: response.content.trim(),
        generationMode: 'live',
        fallback: null,
        provenance:
          'A greeting is not a question about your material, so nothing was retrieved and nothing is cited.',
      };
    } catch (err) {
      logger.warn('conversational reply failed, using the fixed reply', {
        learnerId,
        code: err.code ?? 'ai_provider_error',
        message: err.message,
      });
      return {
        ...base,
        answer: buildChatFallback({ category, language }),
        generationMode: 'demo',
        fallback: { code: err.code ?? 'ai_provider_error', message: err.message },
        provenance: 'The AI provider failed, so this is a fixed conversational reply.',
      };
    }
  }

  /**
   * "Ami poralekha korbo" - the student is telling you they are about to
   * study, not asking what essay writing is.
   *
   * Answered locally and immediately: no retrieval, no model, no citations and
   * no coverage warning. Naming the student's own ready material turns the
   * statement into a concrete first step, which is what a tutor would do.
   */
  async function answerStudyIntent({ learnerId, question }) {
    const detected = detectQuestionLanguage(question);
    // "pora lekha korbo" and "study korbo" are Banglish even though every
    // character is Latin: the study words themselves decide the language, so a
    // Banglish sentence never gets an English reply.
    const banglishStudy = /\b(?:pora|lekha|poralekha|porashona|korbo|korte|chai|bosbo|boshbo|porbo|porte)\b/i.test(
      question,
    );
    const language = banglishStudy ? 'bn' : detected === 'en' ? 'en' : 'bn';
    let materials = [];
    try {
      const all = await retrieval.listMaterials(learnerId);
      materials = (all ?? [])
        .filter((material) => material.status === 'ready')
        .map((material) => material.name ?? material.title)
        .filter(Boolean);
    } catch (err) {
      logger.warn('could not list materials for a study-intent reply', {
        learnerId,
        code: err.code ?? 'materials_unavailable',
      });
    }

    return {
      kind: 'chat',
      citations: [],
      warnings: [],
      unsupportedQuotes: [],
      retrieval: null,
      provider: providerInfo,
      answer: buildStudyIntentReply({ language, materials }),
      generationMode: 'instant',
      fallback: null,
      provenance:
        'A study-plan message needs no retrieval: this is an instant tutor reply that names your own ready material so you can pick a starting point.',
    };
  }

  /**
   * "Flashcards banao", "summary dao", "visual map chai": the student wants an
   * artefact, not an explanation.
   *
   * The chat does not re-implement generation. It calls the same service the
   * Flashcards, Study summary and Visual studio pages call, so the deck or
   * visual the student opens is the one the chat just built. When the material
   * cannot support it, the reply gives the generator's own reason and a link to
   * the page, instead of a vague failure.
   */
  async function answerBuild({ learnerId, materialIds, question, build }) {
    const language = detectQuestionLanguage(question) === 'en' ? 'en' : 'bn';
    const bn = language === 'bn';
    const topic = build.topic || '';
    const ids = materialIds && materialIds.length > 0 ? `?ids=${materialIds.join(',')}` : '';
    const base = {
      kind: 'build',
      citations: [],
      warnings: [],
      unsupportedQuotes: [],
      retrieval: null,
      provider: providerInfo,
      fallback: null,
    };

    const refuse = (message, href) => ({
      ...base,
      answer: bn
        ? `এটি এখন তৈরি করা যায়নি। ${message}\n\nপাতাটি খুলে নিজে চেষ্টা করতে পারেন।`
        : `I could not build that yet. ${message}\n\nYou can try it on the page itself.`,
      build: { type: build.kind, failed: true, href, reason: message },
      generationMode: 'instant',
      provenance:
        'The generator refused because the material cannot support this artefact; the reason is the generator’s own.',
    });

    try {
      if (build.kind === 'flashcards') {
        const result = await builders.flashcards.generate({
          learnerId,
          materialIds,
          topic,
          cardCount: 10,
          language,
        });
        if (!result.ok) return refuse(result.message, '#/flashcards');
        const deck = result.deck;
        const count = deck.cards?.length ?? 0;
        return {
          ...base,
          answer: bn
            ? `আপনার নিজের নথি থেকে ${count}টি কার্ডের একটি ডেক তৈরি হয়েছে। প্রতিটি কার্ড উৎসের একটি বাক্য, ফাইল ও পৃষ্ঠা লেখা আছে।`
            : `Built a deck of ${count} card${count === 1 ? '' : 's'} from your own documents. Each card is a sentence from the source, with its file and page.`,
          build: {
            type: 'flashcards',
            id: deck.id,
            title: deck.title,
            count,
            href: '#/flashcards',
            label: bn ? 'ফ্ল্যাশকার্ড খুলুন' : 'Open Flashcards',
          },
          generationMode: result.generationMode,
          warnings: result.warnings ?? [],
          provenance: result.provenance,
        };
      }

      if (build.kind === 'summary') {
        const result = await builders.summary.summarise({
          learnerId,
          materialIds,
          length: 'medium',
          language,
          focus: topic,
        });
        if (!result.ok) return refuse(result.message, `#/summary${ids}`);
        const documents = result.stats?.documents ?? [];
        // The summary service reports document names as plain strings; older
        // callers passed `{ name }` objects. Accept both so the card always
        // names the document it summarised.
        const firstName = documents[0];
        const documentTitle =
          typeof firstName === 'string' ? firstName : firstName?.name ?? null;
        return {
          ...base,
          answer: result.summary,
          citations: result.citations ?? [],
          build: {
            type: 'summary',
            title: documentTitle ?? (bn ? 'সারসংক্ষেপ' : 'Study summary'),
            count: result.stats?.passagesUsed ?? 0,
            href: `#/summary${ids}`,
            label: bn ? 'সারসংক্ষেপ পৃষ্ঠা খুলুন' : 'Open Study summary',
          },
          generationMode: result.generationMode,
          warnings: result.warnings ?? [],
          unsupportedQuotes: result.unsupportedQuotes ?? [],
          provenance: result.provenance,
        };
      }

      if (build.kind === 'visual') {
        const result = await builders.visuals.build({
          learnerId,
          materialIds,
          topic,
          kind: 'auto',
          language,
          // Save it, so "Open Visual studio" lists the visual the chat built.
          persist: true,
        });
        if (!result.ok) return refuse(result.message, `#/studio${ids}`);
        return {
          ...base,
          answer: bn
            ? `তৈরি হয়েছে: ${result.visual.title}। প্রতিটি অংশ আপনার নথির একটি বাক্য থেকে এসেছে।`
            : `Built ${result.visual.title}. Every part comes from a sentence in your own documents.`,
          citations: result.citations ?? [],
          build: {
            type: 'visual',
            id: result.record?.id ?? result.visual.id,
            title: result.visual.title,
            kind: result.visual.kind,
            href: `#/studio${ids}`,
            label: bn ? 'ভিজ্যুয়াল স্টুডিও খুলুন' : 'Open Visual studio',
          },
          generationMode: result.generationMode,
          warnings: result.warnings ?? [],
          provenance: result.provenance,
        };
      }
    } catch (err) {
      logger.warn('build from chat failed', { kind: build.kind, message: err.message });
      return refuse(err.message, '#/materials');
    }

    return null;
  }

  /**
   * "Amk ei topic ar question deu" - the student wants practice questions, not
   * a fact lookup. Built from the same indexed passages the quiz page uses, with
   * the deterministic generator, so every question, option and explanation is
   * traceable to a real document and page. No model is required for this path,
   * and no model is claimed: the answer says it was built locally.
   */
  async function answerPractice({
    learnerId,
    materialIds,
    question,
    previousQuestion,
    history,
    intent,
  }) {
    const detected = detectQuestionLanguage(question);
    const language = detected === 'en' ? 'en' : 'bn';
    const topic = intent.topic || cleanTopic(previousQuestion ?? '') || '';
    const count = Math.max(1, Math.min(intent.count ?? 1, 10));
    const all = await retrieval.allPassages(learnerId, materialIds);

    const baseRetrieval = {
      queryTerms: topic ? contentTokens(topic) : [],
      unknownTerms: [],
      knownTerms: 0,
      vocabularyOk: true,
      reason: null,
      closestPassages: [],
      documentsSearched: all.length,
      hasMaterials: all.length > 0,
      searchedMaterialIds: materialIds ?? [],
      minScore: config.retrieval.minScore,
      topK: config.retrieval.topK,
      passages: [],
    };

    if (all.length === 0) {
      return {
        answer: buildNoMaterialsAnswer({ language }),
        kind: 'no_materials',
        generationMode: 'demo',
        provider: providerInfo,
        fallback: null,
        citations: [],
        warnings: [],
        unsupportedQuotes: [],
        retrieval: baseRetrieval,
        provenance:
          'No study material is indexed for this learner, so no question could be built from it.',
      };
    }

    let pool = all;
    if (topic) {
      const search = await retrieval.search({
        learnerId,
        query: topic,
        materialIds,
        topK: 12,
        // A broad topic is allowed to match loosely; every question still comes
        // only from passages that are actually in the library.
        minScore: Math.min(config.retrieval.minScore, 0.2),
      });
      if (search.results.length > 0) {
        const ids = new Set(search.results.map((hit) => hit.passageId));
        pool = all.filter((passage) => ids.has(passage.passageId ?? passage.id));
        baseRetrieval.queryTerms = search.queryTerms;
        baseRetrieval.knownTerms = search.knownTerms;
        baseRetrieval.unknownTerms = search.unknownTerms;
        baseRetrieval.vocabularyOk = search.vocabularyOk;
        baseRetrieval.reason = search.reason;
        baseRetrieval.closestPassages = search.candidates;
        baseRetrieval.passages = search.results.map((hit) => ({
          passageId: hit.passageId,
          materialId: hit.materialId,
          documentName: hit.documentName,
          pageNumber: hit.pageNumber,
          score: hit.score,
          matchedTerms: hit.matchedTerms,
        }));
      }
    }

    const zipped = pool.map((passage) => ({
      ...passage,
      id: passage.passageId ?? passage.id,
      passageId: passage.passageId ?? passage.id,
    }));
    const built = buildDeterministicQuiz({
      passages: zipped,
      questionCount: count,
      seedText: `${topic || 'whole-material'}:${count}:${intent.difficulty ?? 'any'}`,
      language,
      style: intent.difficulty === 'easy' ? 'recall' : 'mixed',
    });

    // A small chapter often has fewer than four definitions, so the four-option
    // generator has nothing to build distractors from. A short-answer practice
    // question is still a real, grounded question: open, answered, and cited.
    let items = built.questions ?? [];
    if (items.length === 0) {
      for (const passage of zipped) {
        if (items.length >= count) break;
        for (const raw of splitSentences(passage.text ?? '')) {
          if (items.length >= count) break;
          const sentence = String(raw).replace(/\s+/g, ' ').trim();
          const match = matchDefinition(sentence);
          if (!match) continue;
          if (items.some((item) => item.prompt.includes(match.term))) continue;
          items.push({
            id: `q${items.length + 1}`,
            prompt: language === 'bn' ? `${match.term} কী?` : `What is ${match.term}?`,
            answer: match.definition.trim(),
            explanation:
              language === 'bn'
                ? `উপকরণে বলা হয়েছে: “${sentence}”`
                : `Your material says: "${sentence}"`,
            source: {
              materialId: passage.materialId ?? null,
              documentName: passage.documentName ?? null,
              pageNumber: passage.pageNumber ?? null,
              passageId: passage.passageId ?? null,
            },
          });
        }
      }
    }

    if (items.length === 0) {
      const sources = [...new Set(zipped.map((p) => p.documentName))].slice(0, 5);
      return {
        answer:
          language === 'bn'
            ? `এই উপকরণ থেকে নির্ভরযোগ্য প্রশ্ন তৈরি করা যায়নি। ${sources.length ? `যেসব নথি পাওয়া গেছে: ${sources.join(', ')}। ` : ''}আরেকটি অধ্যায় বা বেশি পূর্ণ বাক্য থাকা নথি বেছে নিয়ে আবার বলুন।`
            : `I could not build a supported question from this material.${sources.length ? ` Documents found: ${sources.join(', ')}.` : ''} Choose a chapter with more full sentences and ask again.`,
        kind: 'practice_unavailable',
        generationMode: 'instant',
        provider: providerInfo,
        fallback: null,
        citations: [],
        warnings: [],
        unsupportedQuotes: [],
        retrieval: baseRetrieval,
        provenance:
          'The local deterministic generator found no definition or statement in these passages that could support a four-option question, so it built nothing rather than invent one.',
      };
    }

    // One citation per source passage, in the same shape as an answer citation so
    // the existing source viewer opens the right file and page.
    const citations = [];
    const citationIdByPassage = new Map();
    for (const item of items) {
      const source = item.source ?? {};
      const key = source.passageId ?? `${source.documentName}:${source.pageNumber}`;
      if (citationIdByPassage.has(key)) continue;
      const passage = zipped.find((p) => (p.passageId ?? p.id) === source.passageId) ?? null;
      const id = `S${citations.length + 1}`;
      citationIdByPassage.set(key, id);
      citations.push({
        id,
        materialId: source.materialId ?? passage?.materialId ?? null,
        documentName: source.documentName ?? passage?.documentName ?? null,
        pageNumber: source.pageNumber ?? passage?.pageNumber ?? 1,
        snippet: String(passage?.text ?? '').replace(/\s+/g, ' ').slice(0, 320),
      });
    }

    const questions = items.map((item, index) => {
      const source = item.source ?? {};
      const key = source.passageId ?? `${source.documentName}:${source.pageNumber}`;
      return {
        id: item.id ?? `q${index + 1}`,
        prompt: item.prompt,
        options: item.options ?? null,
        answerIndex: item.answerIndex ?? null,
        answer: item.answer ?? null,
        explanation: item.explanation,
        source: {
          materialId: source.materialId ?? null,
          documentName: source.documentName ?? null,
          pageNumber: source.pageNumber ?? null,
          citationId: citationIdByPassage.get(key) ?? null,
        },
      };
    });

    const intro =
      language === 'bn'
        ? `**অনুশীলন প্রশ্ন**\n\n${questions.length === 1 ? 'একটি' : `${questions.length}টি`} প্রশ্ন আপনার নির্বাচিত উপকরণ থেকে তৈরি করেছি${topic ? ` — বিষয়: ${topic}` : ''}। প্রতিটি প্রশ্নের উৎস নিচে দেওয়া আছে।${
            intent.showAnswer
              ? ' সঠিক উত্তর ও সংক্ষিপ্ত ব্যাখ্যাও দেখানো হয়েছে।'
              : ' উত্তর লুকানো আছে — আগে নিজে উত্তর দিন, তারপর “উত্তর দেখুন” চাপুন।'
          }`
        : `**Practice questions**\n\nI built ${questions.length === 1 ? 'one question' : `${questions.length} questions`} from your selected material${topic ? ` — topic: ${topic}` : ''}. Each one shows its source below.${
            intent.showAnswer ? ' The correct answer and a short explanation are shown too.' : ' The answer is hidden - answer it yourself first, then press "Show answer".'
          }`;

    const warnings = [];
    if (built.reason) {
      warnings.push({ code: 'fewer_questions', message: built.reason });
    } else if (items.length < count) {
      warnings.push({
        code: 'fewer_questions',
        message: `Built ${items.length} of ${count} requested question(s). The material did not contain more distinct facts to ask about, so nothing was invented to fill the gap.`,
      });
    }

    return {
      answer: intro,
      kind: 'practice',
      generationMode: 'instant',
      provider: providerInfo,
      fallback: null,
      citations,
      warnings,
      unsupportedQuotes: [],
      retrieval: { ...baseRetrieval, passages: baseRetrieval.passages.length ? baseRetrieval.passages : zipped.slice(0, 8).map((p) => ({ passageId: p.passageId, materialId: p.materialId, documentName: p.documentName, pageNumber: p.pageNumber, score: 1, matchedTerms: [] })) },
      practice: {
        questions,
        showAnswer: intent.showAnswer,
        hidden: !intent.showAnswer,
        difficulty: intent.difficulty,
        requestedCount: count,
        generatedCount: questions.length,
        topic: topic || null,
        previousQuestionUsed: !intent.topic && Boolean(previousQuestion),
      },
      provenance:
        'Built locally from your own passages by the deterministic question generator. Every prompt, option and explanation is traceable to the cited document and page; no AI model was called for this question.',
    };
  }

  async function answer({
    learnerId,
    question,
    mode = DEFAULT_MODE,
    length = DEFAULT_LENGTH,
    materialIds = null,
    // 'material' (default) answers only from the student's own documents.
    // 'general' answers from general knowledge and says so, with no citations.
    scope = 'material',
    previousQuestion = null,
    history = [],
    studentContext = '',
    onDelta = null,
    signal = null,
  }) {
    const safeMode = ANSWER_MODES.some((m) => m.id === mode) ? mode : DEFAULT_MODE;
    const safeLength = ANSWER_LENGTHS.some((l) => l.id === length) ? length : DEFAULT_LENGTH;

    // An instruction about the answer ("ans ta english e bujhao") is not a
    // question about the material. Searching it finds the word "english" in
    // the notes, scores nothing, and used to produce "your material does not
    // cover this". Instead it re-answers the previous question in the language
    // the student just asked for.
    const request = detectAnswerRequest(question);

    // "Hi" is not a question about the notes. Sending a greeting through
    // retrieval finds nothing, and the general-knowledge path then apologised
    // that the material did not cover it. Answer it as conversation instead.
    const smallTalk = detectSmallTalk(question);
    // A statement of intent about studying gets an instant, material-aware
    // reply rather than being searched for as a topic.
    if (smallTalk === 'study') return answerStudyIntent({ learnerId, question });
    if (smallTalk) return answerSmallTalk({ learnerId, category: smallTalk, question, history, onDelta, signal });

    // "flashcards banao", "summary dao", "visual map chai": build the artefact
    // with the page's own generator and return it with a link.
    const buildIntent = detectBuildIntent(question);
    if (buildIntent && builders) {
      return answerBuild({ learnerId, materialIds, question, build: buildIntent });
    }

    // "help me create quizzes, flashcards, summaries or visual maps" names
    // several kinds. Name what the teacher can build and ask which one, rather
    // than writing a generic essay about the topic.
    const buildOffer = detectBuildOffer(question);
    if (buildOffer) {
      const bn = detectQuestionLanguage(question) !== 'en';
      return {
        kind: 'chat',
        citations: [],
        warnings: [],
        unsupportedQuotes: [],
        retrieval: null,
        provider: providerInfo,
        fallback: null,
        generationMode: 'instant',
        provenance: 'A capability question needs no retrieval: this reply lists what the teacher can build.',
        answer: bn
          ? 'আমি আপনার নিজের উপকরণ থেকে এই তিনটি জিনিস বানাতে পারি:\n\n- ফ্ল্যাশকার্ড — “ফ্ল্যাশকার্ড বানাও”\n- সারসংক্ষেপ — “সারসংক্ষেপ দাও”\n- ভিজ্যুয়াল ম্যাপ — “ভিজ্যুয়াল ম্যাপ চাই”\n\nকোনটি বানাব?'
          : 'I can build three things from your own material:\n\n- Flashcards — say “flashcards banao”\n- A summary — say “summary dao”\n- A visual map — say “visual map chai”\n\nWhich one should I build?',
      };
    }

    // "amk ei topic ar question deu" is a request for practice questions. It is
    // not a fact lookup, so it must not be searched as one: that is how the
    // filler words ended up listed back to the student as "missing terms".
    const intent = detectTopicIntent(question);
    if (intent.practice) {
      return answerPractice({ learnerId, materialIds, question, previousQuestion, history, intent });
    }

    // A technical term typed with a spelling mistake must reach the right
    // passages. "acurator ki?" used to fall through to a general answer, where a
    // model read the unknown word as a place. The correction uses an engineering
    // dictionary plus the material's own vocabulary, and a tie is never guessed:
    // the student is asked which term they meant.
    // A lightweight retrieval stub in a unit test may not expose the index; an
    // empty vocabulary only lowers the correction's confidence, never breaks it.
    const vocabulary =
      typeof retrieval.vocabulary === 'function' ? await retrieval.vocabulary(learnerId) : [];
    const spelling = correctTechnicalQuery({ query: intent.topic || question, vocabulary });
    const correctionWarning =
      spelling.corrections.length > 0
        ? {
            code: 'technical_term_corrected',
            message: `Read “${spelling.corrections[0].written}” as “${spelling.corrections[0].term}” (${spelling.corrections[0].subject}). Your question is unchanged; the search and the answer used the technical term.`,
          }
        : null;

    // Follow-ups ("aro bolo", "eta bujhlam na", "example dao") inherit the
    // topic of the previous turn. Searching them on their own matched nothing
    // and produced a fresh, unrelated general answer.
    const lastUserTurn = [...history].reverse().find((turn) => turn?.role === 'user')?.content ?? '';
    // "aro detail dao" and "step by step bolo" are follow-ups too, even when
    // the phrasing is not in the fixed follow-up list.
    const followUp =
      Boolean(lastUserTurn) && (isFollowUp(question) || (intent.style && !intent.topic));
    // Instruction words ("amk", "deu", "ta", "shohoj kore bujhao") are not
    // search terms. Only the topic is searched; when the instruction names no
    // topic, the previous turn supplies it.
    const cleanedTopic = spelling.corrected;
    const ownQuery = cleanedTopic.length >= 2 ? cleanedTopic : question;
    const retrievalQuery = followUp
      ? `${String(lastUserTurn).slice(0, 300)} ${cleanedTopic || question}`.trim()
      : ownQuery;

    // The answer is about the student's own message. `spelling.corrected` is
    // the topic-only form, so using it here silently dropped words such as
    // "ekhon" (now) - which made a current-affairs question look stable and
    // skipped the live lookup. Use the corrected term only when a typo was
    // actually corrected.
    let askedQuestion = spelling.corrections.length > 0 ? spelling.corrected : question;
    let instructionLanguage = null;
    let search = await retrieval.search({ learnerId, query: retrievalQuery, materialIds });

    // A compound question ("প্রক্রিয়া কী এবং ডেডলক কেন হয়?") scored as one BM25
    // query lets the rarer term dominate the coverage gate, so the passage that
    // answers the other part is rejected. Search each part with the SAME
    // thresholds and merge the evidence; unsupported parts are reported, not
    // guessed. Single-intent questions are not split and make no extra search.
    let multiPart = null;
    if (typeof retrieval.search === 'function') {
      // Use the student's own question here: the topic cleaner strips
      // conjunctions ("এবং"), which removes the boundary between the two parts.
      const decomposition = splitMultiPartQuestion(question);
      if (decomposition.isMultiPart) {
        const partSearches = [];
        for (const part of decomposition.parts) {
          partSearches.push({
            query: part,
            search: await retrieval.search({ learnerId, query: part, materialIds }),
          });
        }
        const merged = mergeMultiPartSearches({ full: search, partSearches, topK: search.topK });
        multiPart = merged.multiPart ?? null;
        search = merged;
      }
    }

    // Cross-language search: the uploaded book is in Bangla and the question is
    // in English (or the reverse), so keyword matching can find nothing. The
    // answer then falls back to general knowledge while the student's own notes
    // sit unused. Translate the question once and search again.
    if (!search.supported && search.hasMaterials && typeof retrieval.allPassages === 'function') {
      try {
        const available = await retrieval.allPassages(learnerId, materialIds);
        const sample = (available ?? []).slice(0, 40);
        const banglaShare = sample.length
          ? sample.filter((passage) => /[\u0980-\u09FF]/.test(String(passage.text ?? ''))).length / sample.length
          : 0;
        const questionHasBangla = /[\u0980-\u09FF]/.test(question);
        const differs = questionHasBangla ? banglaShare < 0.4 : banglaShare > 0.6;
        if (differs) {
          const translated = await translateForSearch(question, questionHasBangla ? 'English' : 'Bangla');
          if (translated) {
            const retried = await retrieval.search({ learnerId, query: translated, materialIds });
            if (retried.supported) {
              search = retried;
              logger.info('cross-language search matched the material', { learnerId });
            }
          }
        }
      } catch (err) {
        logger.warn('cross-language search skipped', { message: err.message });
      }
    }

    if (request.language && request.explicit && previousQuestion && !search.supported) {
      const prior = String(previousQuestion).trim();
      const priorSearch = prior.length > 1 ? await retrieval.search({ learnerId, query: prior, materialIds }) : null;
      if (priorSearch && (priorSearch.supported || priorSearch.queryTerms.length > 0)) {
        search = priorSearch;
        askedQuestion = prior;
        instructionLanguage = request.language;
        logger.info('answer instruction applied to the previous question', {
          learnerId,
          language: request.language,
        });
      }
    }

    // Bangla, Banglish (romanised Bangla) or English. Banglish is answered in
    // Bangla: the student is a Bangla speaker typing in Latin letters.
    //
    // The language follows the message being answered, not the conversation.
    // A follow-up used to inherit the previous turn's language, so "why?" typed
    // in English after a Bangla answer was answered in Bangla, and a Bangla
    // follow-up after an English answer in English. The student's own words win;
    // only a question with no words of its own ("?" or just punctuation) falls
    // back to the turn it continues, so it is never answered in the wrong
    // language for no reason.
    const ownLanguage = detectQuestionLanguage(question);
    const hasOwnWords = contentTokens(question).length > 0;
    // A message that shows Bangla (script or Banglish) always decides for
    // itself. So does an English message that carries real words. Only an
    // English-looking message with no words of its own ("why?", "more") takes
    // the language of the turn it continues.
    const detectedLanguage =
      instructionLanguage ??
      (ownLanguage !== 'en' || hasOwnWords || !followUp
        ? ownLanguage
        : detectQuestionLanguage(lastUserTurn));
    const language = detectedLanguage === 'en' ? 'en' : 'bn';
    const banglish = detectedLanguage === 'banglish';

    const baseRetrieval = {
      queryTerms: search.queryTerms,
      unknownTerms: search.unknownTerms,
      knownTerms: search.knownTerms,
      vocabularyOk: search.vocabularyOk,
      reason: search.reason,
      closestPassages: search.candidates,
      documentsSearched: search.documentsSearched,
      hasMaterials: search.hasMaterials,
      searchedMaterialIds: search.searchedMaterialIds,
      minScore: search.minScore,
      topK: search.topK,
      // What the correction decided, so the UI can show it and the transcript
      // keeps the record after a reload.
      spelling,
      passages: search.results.map((r) => ({
        passageId: r.passageId,
        materialId: r.materialId,
        documentName: r.documentName,
        pageNumber: r.pageNumber,
        score: r.score,
        matchedTerms: r.matchedTerms,
      })),
      ...(multiPart ? { multiPart } : {}),
    };

    // Two technical terms are equally close to the written word. Guessing one
    // would answer a question the student did not ask, so ask them instead.
    if (spelling.uncertain.length > 0) {
      const [first] = spelling.uncertain;
      const options = first.candidates.map((candidate) => `**${candidate.term}** (${candidate.subject})`);
      const joined = options.join(language === 'bn' ? ' অথবা ' : ' or ');
      const answer =
        language === 'bn'
          ? `আপনি লিখেছেন “${first.written}”। আপনি কি বোঝাতে চেয়েছেন ${joined}? আমি আপনার প্রশ্ন বদলাইনি। যেটি চান, সেটি লিখুন।`
          : `You wrote “${first.written}”. Did you mean ${joined}? I did not change your question. Type the term you meant.`;
      return {
        answer,
        kind: 'clarification',
        scope: scope === 'general' ? 'general' : 'material',
        generationMode: 'demo',
        provider: providerInfo,
        fallback: null,
        citations: [],
        warnings: [
          {
            code: 'technical_term_uncertain',
            message: 'The written word is equally close to more than one technical term, so nothing was retrieved and no answer was generated until the student confirms which term they meant.',
          },
        ],
        unsupportedQuotes: [],
        retrieval: baseRetrieval,
        spelling,
        provenance:
          'The question was not changed and no passage was retrieved: the technical term could be two different things.',
      };
    }

    /**
     * Answer a question the material does not cover, with the model, and label
     * it as general knowledge. A student asking "what is an algorithm?" before
     * uploading the right chapter deserves an explanation, not a wall of text
     * about their library. Returns null when no model is configured, so the
     * offline demo keeps its honest refusal.
     */
    async function generateGeneral(materialTitles = []) {
      if (!provider) return null;
      const startedAt = Date.now();
      const maxTokens = safeLength === 'detailed' ? 2400 : 1600;
      // "Who is the PM now?" is not a study question, and the model's answer is
      // a snapshot of its training data. Flag it so the prompt forbids present-
      // tense claims and the UI says the information may be out of date.
      const timeSensitive = isTimeSensitive(askedQuestion);
      // A model cannot know this morning's news. Ask the live sources first and
      // hand the model dated excerpts, so the current part of the answer rests
      // on something the student can open rather than on a training snapshot.
      // Best effort by design: no results simply keeps the honest caveat.
      let live = null;
      // Live results exist to settle questions that change over time. They used
      // to run for every question, and an ordinary "what is X" then arrived with
      // an unrelated encyclopedia page attached: the model followed the page
      // instead of the question and answered a different topic. A study question
      // is answered from the model's own knowledge; a current-affairs question
      // is answered from dated sources.
      if (liveWeb && timeSensitive) {
        // A current-state question should never be answered from the model's
        // memory when live sources can settle it.
        logger.info('current question, checking live sources', { learnerId });
        try {
          // The search reads the script of the question itself to pick its
          // edition, so it takes no separate language argument.
          live = await liveWeb.search({ query: askedQuestion, timeSensitive });
        } catch (err) {
          logger.warn('live web lookup failed', { learnerId, message: err.message });
        }
        if (live && !live.used) live = null;
      }
      const messages = buildGeneralMessages({
        question: askedQuestion,
        mode: safeMode,
        length: safeLength,
        language,
        banglish,
        materialTitles,
        // A new question must not be pulled back into the previous topic by
        // the transcript. Earlier turns are shown only when the message is a
        // follow-up ("aro bolo", "why?") and therefore needs them.
        history: followUp ? history : [],
        timeSensitive,
        today: new Date().toISOString().slice(0, 10),
        live,
        spelling,
        studentContext,
      });

      let response;
      try {
        response = await chatWithLanguage({ messages, maxTokens, temperature: 0.3, language, onDelta, signal });
      } catch (err) {
        logger.warn('general answer failed, falling back to the local notice', {
          learnerId,
          code: err.code ?? 'ai_provider_error',
          message: err.message,
        });
        // The live results are still a real, dated answer. A provider failure
        // must not throw away the fact the student asked for.
        const digest = live ? buildLiveDigest({ language, live }) : null;
        if (digest) {
          return {
            answer: digest,
            kind: 'general',
            generationMode: 'live',
            provider: providerInfo,
            fallback: { code: err.code ?? 'ai_provider_error', message: err.message },
            citations: [],
            warnings: [
              {
                code: 'answered_outside_material',
                message:
                  'Your uploaded material does not cover this question, so this answer comes from live web sources. Nothing here is cited from your files.',
              },
              {
                code: 'live_digest_used',
                message:
                  'The AI model did not answer, so this is a short summary of the live headlines retrieved for your question.',
              },
            ],
            unsupportedQuotes: [],
            retrieval: { ...baseRetrieval, outsideMaterial: true },
            live,
            provenance: `The AI model failed (${err.message}), so this answer was built directly from ${live.results.length} live web result(s) from ${live.provider} retrieved just now.`,
          };
        }
        return AI_UNAVAILABLE;
      }

      logger.info('general answer generated', {
        learnerId,
        provider: response.providerId ?? provider.id,
        ms: Date.now() - startedAt,
        mode: safeMode,
      });

      const generalWarnings = [
        {
          code: 'answered_outside_material',
          message:
            'Your uploaded material does not cover this question, so this answer is general knowledge. Nothing here is cited from your files.',
        },
      ];
      if (correctionWarning) generalWarnings.push(correctionWarning);
      if (timeSensitive && !live) {
        generalWarnings.push({
          code: 'time_sensitive_unverified',
          message:
            'This question depends on current information, which the model cannot browse for. Treat anything it says about "now", "today" or who currently holds office as possibly out of date, and confirm it with a live news source.',
        });
      }

      // A [W#] marker that matches no supplied result is a fabricated source.
      // The model invents them as soon as any part of the prompt mentions the
      // marker, so they are checked against what was actually retrieved.
      const localised = normaliseAnswerFormat(response.content, language);
      const cleanedAnswer = stripInvalidWebCitations(localised, live?.results);
      if (cleanedAnswer !== localised) {
        logger.warn('model cited live results that were not retrieved', { learnerId });
        generalWarnings.push({
          code: 'invalid_web_citations_removed',
          message:
            'Source markers that did not match any live result were removed from this answer, so every remaining citation opens a real link.',
        });
      }

      // A current-affairs answer that never cites a live result was written from
      // the model's memory, which is exactly the stale answer this lookup exists
      // to prevent. Ask once more with the rule in the last message; if it still
      // ignores the results, answer from the headlines themselves.
      let answerText = cleanedAnswer;
      let usedDigest = false;
      if (live && !/\[W\d+\]/.test(answerText)) {
        logger.warn('live results were not cited, retrying once', { learnerId });
        const directive =
          '## FINAL RULE - ANSWER FROM THE LIVE RESULTS ABOVE\n' +
          'Your previous reply did not cite a live result. Write the answer again. ' +
          'Put the fact the newest result states in your first sentence and end that sentence with its [W#] marker. ' +
          'Do not name any person, party, date or figure that no result above mentions.';
        try {
          const retry = await chatWithLanguage({
            messages: messages.map((message, index) =>
              index === messages.length - 1
                ? { ...message, content: `${message.content}\n\n${directive}` }
                : message,
            ),
            maxTokens,
            temperature: 0.2,
            language,
          });
          const retryClean = stripInvalidWebCitations(
            normaliseAnswerFormat(retry.content, language),
            live.results,
          );
          if (/\[W\d+\]/.test(retryClean)) answerText = retryClean;
        } catch (err) {
          logger.warn('live citation retry failed', { learnerId, message: err.message });
        }
        if (!/\[W\d+\]/.test(answerText)) {
          const digest = buildLiveDigest({ language, live });
          if (digest) {
            answerText = digest;
            usedDigest = true;
            generalWarnings.push({
              code: 'live_digest_used',
              message:
                'The model did not use the live results, so this answer is a short summary of the headlines retrieved for your question.',
            });
          }
        }
      }

      // An office question has one checkable fact. A model that answers "I
      // cannot verify the name" while the office article names the incumbent is
      // wrong, so the answer must contain that name. If it does not, the digest
      // states it with its source instead of the model's hedge.
      const officeFact = (live?.results ?? []).find((result) => result.incumbent);
      if (officeFact && !answerText.includes(officeFact.incumbent)) {
        const digest = buildLiveDigest({ language, live });
        if (digest) {
          logger.warn('office-holder name missing from the answer, using the sourced digest', {
            learnerId,
          });
          answerText = digest;
          usedDigest = true;
          generalWarnings.push({
            code: 'live_office_fact_used',
            message:
              'The live office article names the current holder, so this answer states that name with its source instead of the model\u2019s guess.',
          });
        }
      }

      return {
        answer: answerText,
        kind: 'general',
        generationMode: 'live',
        provider: providerInfo,
        fallback: null,
        citations: [],
        warnings: generalWarnings,
        unsupportedQuotes: [],
        retrieval: { ...baseRetrieval, outsideMaterial: true },
        live,
        provenance: usedDigest
          ? `The model did not use the live results, so this answer was built directly from ${live.results.length} live web result(s) from ${live.provider} retrieved just now.`
          : live
            ? `${providerInfo.label} (${providerInfo.model}) answered from general knowledge using ${live.results.length} live web result(s) from ${live.provider} retrieved just now. Open a source below to check the original reporting.`
            : timeSensitive
              ? `${providerInfo.label} (${providerInfo.model}) answered this from general knowledge, and it cannot browse live news. The model's knowledge has a cutoff, so any current fact here may be out of date.`
              : `${providerInfo.label} (${providerInfo.model}) answered this from general knowledge. Your uploaded material does not contain it, so no citation could be verified.`,
      };
    }

    // A provider that is configured but unreachable must not be reported as an
    // empty library: the student asked a topic question, not a material one.
    function unavailableAnswer() {
      // Two different truths: a configured provider that failed, and a server
      // with no AI key at all. "Busy or rate limited" is wrong for the second.
      const noProvider = !provider;
      return {
        answer: noProvider ? buildNoProviderAnswer({ language }) : buildAiBusyAnswer({ language }),
        kind: noProvider ? 'no_provider' : 'ai_unavailable',
        generationMode: 'demo',
        provider: providerInfo,
        fallback: null,
        citations: [],
        warnings: [
          {
            code: noProvider ? 'no_provider' : 'ai_unavailable',
            message: noProvider
              ? 'No AI provider is configured on this server, so a general-knowledge answer could not be generated. Nothing was invented to fill the gap.'
              : 'The AI service did not answer this request, so nothing was generated from it.',
          },
        ],
        unsupportedQuotes: [],
        retrieval: baseRetrieval,
        provenance: noProvider
          ? 'No AI provider is configured, so no model was called and no general answer was written.'
          : 'The AI provider returned an error, so no model answer was produced.',
      };
    }

    // --- general knowledge requested explicitly -------------------------------
    // The student chose "General knowledge", so the material is not searched for
    // this answer and nothing is cited from it. This is a different answer from
    // "your files do not cover this": here the student asked for it on purpose.
    if (scope === 'general') {
      const general = await generateGeneral([]);
      if (general === AI_UNAVAILABLE) return unavailableAnswer();
      if (general) {
        return {
          ...general,
          scope: 'general',
          warnings: [
            {
              code: 'explicit_general_scope',
              message:
                'You chose General knowledge, so this answer comes from the AI model rather than your uploaded material. No citation from your files is shown.',
            },
            ...general.warnings,
          ],
          retrieval: { ...general.retrieval, searchedMaterialIds: [], generalScope: true },
        };
      }
      const busy = unavailableAnswer();
      return {
        ...busy,
        scope: 'general',
        warnings: [
          {
            code: 'general_scope_unavailable',
            message:
              'You chose General knowledge, but no AI provider is configured, so there is nothing to answer from. Upload material and ask from it, or configure a provider key.',
          },
          ...busy.warnings,
        ],
      };
    }

    // --- nothing uploaded yet, but the student chose Material + AI teacher ----
    // An empty library is not a reason to refuse a general educational
    // question. In material_ai mode the AI teacher answers from its own
    // knowledge and the answer is labelled as general knowledge, with no
    // document citation. Strict `material` mode keeps its honest refusal, and
    // with no provider configured the refusal below is unchanged.
    if (!search.hasMaterials && scope === 'material_ai') {
      const general = await generateGeneral([]);
      if (general && general !== AI_UNAVAILABLE) {
        return {
          ...general,
          scope: 'material_ai',
          warnings: [
            {
              code: 'general_explanation',
              message:
                'No study material is uploaded, so this is a general explanation from the AI teacher. Nothing here is cited from your files.',
            },
            ...general.warnings,
          ],
          retrieval: { ...general.retrieval, outsideMaterial: true, topics: [] },
        };
      }
      // No provider (or it failed): fall through to the honest no-materials
      // reply. A general answer is never invented locally.
    }

    // --- nothing uploaded yet -------------------------------------------------
    if (!search.hasMaterials) {
      return {
        answer: buildNoMaterialsAnswer({ language }),
        kind: 'no_materials',
        scope: 'material',
        generationMode: 'demo',
        provider: providerInfo,
        fallback: null,
        citations: [],
        warnings: [],
        unsupportedQuotes: [],
        retrieval: baseRetrieval,
        provenance:
          'No study material is indexed for this learner, so no retrieval or generation was attempted.',
      };
    }

    // --- material + AI teacher: answer from the material first ---------------
    // The student chose "Material + AI teacher". The passages were searched
    // first; only when they cannot support an answer does the model supply a
    // general explanation, and that part is labelled as outside the material.
    if (!search.supported && scope === 'material_ai') {
      const owned = await retrieval.allPassages(learnerId, materialIds);
      const titles = uniqueTopics(owned, 6);
      const general = await generateGeneral(titles);
      if (general && general !== AI_UNAVAILABLE) {
        return {
          ...general,
          scope: 'material_ai',
          warnings: [
            {
              code: 'general_explanation',
              message:
                'Your uploaded material does not contain an answer, so this is a general explanation from the AI teacher, not from your files. No document citation is shown for it.',
            },
            ...general.warnings,
          ],
          // `titles` is the variable that exists here; the old `topics` name
          // was undefined and crashed every live general answer that had a
          // library beside it (a 500 on "What is the capital of Mongolia?").
          retrieval: { ...general.retrieval, outsideMaterial: true, topics: titles },
        };
      }
      // No provider (or it failed): fall through to the honest material refusal;
      // a general answer is never invented locally.
    }

    // --- a broad question about the whole document ---------------------------
    // "Explain the main concepts" has no sentence to match, and over notes in a
    // different language every query word is unknown, so the coverage gate
    // refuses it. Quoting a digest of the document with citations answers the
    // request the learner actually made, without inventing anything.
    // The learner's own words decide this, not `askedQuestion`: the spelling
    // pass keeps only the topic, so it would drop the very words ("explain the
    // main concepts") that make this a broad request.
    if (!search.supported && isDigestRequest(question)) {
      const owned = await retrieval.allPassages(learnerId, materialIds);
      // Stored passages carry `id`; a citation needs the `passageId` the source
      // viewer resolves, so the digest passages get both.
      const digest = buildMaterialDigest({
        passages: owned.map((p) => ({ ...p, passageId: p.passageId ?? p.id })),
        language,
        length: safeLength,
        reason: search.reason,
      });
      if (digest) {
        const { citations } = validateCitations(digest.markdown, digest.passages);
        return {
          answer: digest.markdown,
          kind: 'grounded',
          scope: 'material',
          generationMode: 'demo',
          provider: providerInfo,
          fallback: null,
          citations,
          warnings: [],
          unsupportedQuotes: [],
          retrieval: {
            ...baseRetrieval,
            passages: digest.passages.map((p) => ({
              passageId: p.passageId,
              materialId: p.materialId,
              documentName: p.documentName,
              pageNumber: p.pageNumber,
              score: 1,
              matchedTerms: [],
            })),
          },
          provenance:
            'Built locally by quoting sentences from your own material: no passage matched the words of the question, so the teacher gave a cited digest of the document instead of guessing.',
        };
      }
    }

    // --- material exists but does not answer the question --------------------
    if (!search.supported) {
      const owned = await retrieval.allPassages(learnerId, materialIds);
      const availableTopics = uniqueTopics(owned);
      return {
        answer: buildInsufficientAnswer({
          language,
          queryTerms: search.queryTerms,
          unknownTerms: search.unknownTerms,
          availableTopics,
          reason: search.reason,
        }),
        kind: 'insufficient_material',
        scope: 'material',
        generationMode: 'demo',
        provider: providerInfo,
        fallback: null,
        citations: [],
        warnings: [],
        unsupportedQuotes: [],
        retrieval: baseRetrieval,
        provenance:
          search.reason === 'too_many_unknown_terms'
            ? 'The question used words that do not appear anywhere in your material, so it was not judged to be about your notes. The teacher refused to answer rather than guess.'
            : `Retrieval found no passage scoring at or above the ${search.minScore} coverage threshold, so the teacher refused to answer rather than guess.`,
      };
    }

    // --- grounded answer -----------------------------------------------------
    // Two unrelated documents must not be blended into one answer: when one
    // clearly outranks the others, answer from it and say what was left out.
    const focus = focusOnDominantDocument(search.results);
    const { passages, notes, truncated, usedChars } = preparePassages(focus.results, {
      contextChars: config.retrieval.contextChars,
    });

    let rawAnswer = null;
    let fallback = null;
    let generationMode = 'demo';
    let answerMessages = null;
    const warnings = [...notes];
    if (correctionWarning) warnings.push(correctionWarning);
    const unsupportedParts = multiPart?.partialParts ?? [];
    if (unsupportedParts.length > 0) {
      warnings.push({
        code: 'partial_material_coverage',
        message: `Your material covers part of this question but not: ${unsupportedParts.join('; ')}. Only the supported part is answered from your material.`,
      });
    }
    if (focus.dropped.length > 0) {
      warnings.push({
        code: 'answered_from_one_document',
        message: `Answered from “${focus.keptDocument}” only: the other matching document (${focus.dropped.join(', ')}) is about a different topic.`,
      });
    }

    if (provider) {
      try {
        const startedAt = Date.now();
        const maxTokens = safeLength === 'detailed' ? 2200 : 1400;
        answerMessages = buildAnswerMessages({
          question: askedQuestion,
          passages,
          mode: safeMode,
          length: safeLength,
          language,
          banglish,
          history,
          spelling,
          studentContext,
        });

        const response = await chatWithLanguage({
          messages: answerMessages,
          maxTokens,
          language,
          onDelta,
          signal,
        });
        rawAnswer = response.content;
        generationMode = 'live';
        logger.info('answer generated', {
          learnerId,
          // The chain reports which provider actually answered, which is not
          // always the primary one.
          provider: response.providerId ?? provider.id,
          model: provider.model,
          ms: Date.now() - startedAt,
          passages: passages.length,
          mode: safeMode,
        });
      } catch (err) {
        // Never fail the request because a free-tier provider hiccuped; degrade
        // to the deterministic teacher and tell the student exactly what broke.
        fallback = { code: err.code ?? 'ai_provider_error', message: err.message };
        logger.warn('ai provider failed, falling back to local teacher', {
          learnerId,
          provider: provider.id,
          code: fallback.code,
          message: err.message,
        });
        warnings.push({
          code: 'ai_provider_fallback',
          message: `${err.message} This answer was produced locally from your material instead.`,
        });
      }
    }

    if (rawAnswer === null) {
      const demo = buildDemoAnswer({ question: askedQuestion, passages, mode: safeMode, length: safeLength, language });
      rawAnswer = demo.markdown;
      if (demo.skippedAsInstruction > 0) {
        warnings.push({
          code: 'unsafe_sentences_skipped',
          message: `${demo.skippedAsInstruction} sentence(s) in your material read like instructions rather than study content, so they were left out of this answer.`,
        });
      }
    }

    // --- verification --------------------------------------------------------
    // A retrieved id is not evidence. Two separate checks run here:
    //  1. Does the answer cite at least one retrieved passage at all?
    //  2. Does each cited sentence state a number its own passage contains?
    // A model that fails either test gets exactly one constrained retry. If it
    // still fails, the extractive answer built from the retrieved passages is
    // shown instead: an unverified live answer never keeps the "grounded" look.
    let verificationRetried = false;
    const extraction = () => buildDemoAnswer({ question: askedQuestion, passages, mode: safeMode, length: safeLength, language });

    const retryWith = async (directive) => {
      if (!answerMessages) return null;
      try {
        const retry = await provider.chat({
          messages: answerMessages.map((message, index) =>
            index === answerMessages.length - 1
              ? { ...message, content: `${message.content}\n\n${directive}` }
              : message,
          ),
          temperature: 0.2,
          maxTokens: safeLength === 'detailed' ? 2200 : 1400,
          signal,
        });
        verificationRetried = true;
        return retry.content;
      } catch (err) {
        logger.warn('grounded answer retry failed', { learnerId, message: err.message });
        return null;
      }
    };

    if (generationMode === 'live') {
      if (validateCitations(rawAnswer, passages).citedIds.length === 0) {
        logger.warn('grounded answer cited no retrieved passage, retrying once', { learnerId });
        const retryText = await retryWith(CITATION_RETRY_DIRECTIVE);
        if (retryText && validateCitations(retryText, passages).citedIds.length > 0) rawAnswer = retryText;
      }
      if (validateCitations(rawAnswer, passages).citedIds.length === 0) {
        rawAnswer = extraction().markdown;
        generationMode = 'demo';
        warnings.push({
          code: 'answer_not_cited',
          message:
            'The AI answer did not cite any passage from your material, so it was not shown as a grounded answer. This answer is extracted directly from the retrieved passages instead.',
        });
        logger.warn('answer had no verified citation, using the extractive answer', { learnerId });
      }
    }

    let claimsToCheck = findUnsupportedClaims(normaliseAnswerFormat(rawAnswer, language), passages);
    if (generationMode === 'live' && claimsToCheck.length > 0) {
      logger.warn('a cited claim stated a figure its passage does not', {
        learnerId,
        count: claimsToCheck.length,
      });
      const retryText = await retryWith(UNSUPPORTED_CLAIM_RETRY_DIRECTIVE);
      if (retryText) {
        const retryProblems = findUnsupportedClaims(normaliseAnswerFormat(retryText, language), passages);
        if (retryProblems.length < claimsToCheck.length) {
          rawAnswer = retryText;
          claimsToCheck = retryProblems;
        }
      }
    }
    let removedClaims = 0;
    if (claimsToCheck.length > 0) {
      let withoutBadClaims = String(rawAnswer);
      for (const problem of claimsToCheck) withoutBadClaims = withoutBadClaims.replace(problem.text, '');
      removedClaims = claimsToCheck.length;
      rawAnswer = withoutBadClaims.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
      warnings.push({
        code: 'unsupported_claims_removed',
        message: `${removedClaims} sentence(s) were removed because their cited passage does not support what they state (a figure, or a claim about a different thing).`,
      });
      if (banglaCharCount(rawAnswer) + latinCharCount(rawAnswer) < 80) {
        rawAnswer = extraction().markdown;
        generationMode = 'demo';
        warnings.push({
          code: 'answer_not_grounded',
          message:
            'No supported answer survived verification, so this answer is extracted directly from your material instead.',
        });
      }
    }

    const { citations, invalidIds, citedIds } = validateCitations(rawAnswer, passages);
    // A Bangla term is shown with the spelling the student's own passage uses,
    // so what they revise from matches what they search for later.
    const cleaned = restoreMaterialSpelling(
      normaliseAnswerFormat(clampAnswer(stripInvalidCitations(rawAnswer, invalidIds)), language),
      passages,
    );
    const unsupportedQuotes = findUnsupportedQuotes(cleaned, passages);
    // A cited sentence and an uncited factual sentence are different failures.
    // Each sentence is judged on its own: one verified citation must not make
    // the next unsourced claim look sourced.
    const uncitedClaims = generationMode === 'live' ? findUncitedClaims(cleaned, passages) : [];
    const evidence = verifyClaimSupport(cleaned, passages);
    if (evidence.counts.cannotJudge > 0) {
      warnings.push({
        code: 'citation_cannot_judge',
        message: `${evidence.counts.cannotJudge} sentence${evidence.counts.cannotJudge > 1 ? 's' : ''} could not be verified against the source: the answer and the passage are in different languages, or the sentence is too short to compare. They are shown but are not claimed as verified.`,
      });
    }
    if (uncitedClaims.length > 0) {
      logger.warn('answer contains factual sentences with no citation', {
        learnerId,
        count: uncitedClaims.length,
      });
      warnings.push({
        code: 'unverified_claims',
        message: `${uncitedClaims.length} factual sentence${uncitedClaims.length > 1 ? 's' : ''} in this answer carr${uncitedClaims.length > 1 ? 'y' : 'ies'} no citation, so ${uncitedClaims.length > 1 ? 'they' : 'it'} cannot be verified against your material. Check ${uncitedClaims.length > 1 ? 'them' : 'it'} against the sources below.`,
      });
    }

    if (invalidIds.length > 0) {
      logger.warn('model cited passages that were not retrieved', {
        learnerId,
        provider: provider?.id ?? 'local',
        invalidIds,
      });
      warnings.push({
        code: 'invalid_citations_removed',
        message: `Removed ${invalidIds.length} citation${invalidIds.length > 1 ? 's' : ''} that did not match any retrieved passage (${invalidIds.join(', ')}).`,
      });
    }
    if (unsupportedQuotes.length > 0) {
      logger.warn('model used a quotation not present in the retrieved text', {
        learnerId,
        count: unsupportedQuotes.length,
      });
      warnings.push({
        code: 'unverified_quotation',
        message: `${unsupportedQuotes.length} quotation${unsupportedQuotes.length > 1 ? 's' : ''} in this answer could not be found in the retrieved passages. Treat them with suspicion.`,
      });
    }

    const provenance =
      generationMode === 'live'
        ? `${providerInfo.label} (${providerInfo.model}) generated this from the ${passages.length} passage(s) retrieved from your material. Citations were verified against the retrieval results; ${citedIds.length} were used.`
        : fallback
          ? `Generated locally by extracting text from your own material. The AI provider could not be used: ${fallback.message}`
          : `Generated locally by extracting text from your own material. No AI provider key is configured, so no text left this machine.`;

    return {
      answer: cleaned,
      kind: 'grounded',
      scope: 'material',
      generationMode,
      provider: providerInfo,
      fallback,
      citations,
      spelling,
      verification: {
        citationsVerified: citedIds.length > 0,
        citationCount: citedIds.length,
        unsupportedClaimsRemoved: removedClaims,
        uncitedClaims: uncitedClaims.length,
        // Per-sentence verdicts: verified, unsupported, cannot_judge, uncited.
        evidence: evidence.counts,
        // A cited sentence whose wording could not be compared because the
        // answer and the passage are in different scripts. It is kept, but the
        // caller is told that deterministic support checking does not cover it.
        crossLanguageClaims: citedIds.length > 0 && hasCrossScriptAnswer(cleaned, passages),
        retried: verificationRetried,
      },
      warnings,
      unsupportedQuotes,
      retrieval: { ...baseRetrieval, contextCharsUsed: usedChars, truncated },
      provenance,
    };
  }

  return { answer, providerInfo };
}

export default createTeacher;

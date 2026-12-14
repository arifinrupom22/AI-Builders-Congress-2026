/**
 * "Make me flashcards", "summary dao", "visual map chai" are build requests,
 * not questions about the material.
 *
 * This module only classifies the message. The teacher then calls the same
 * generator the Flashcards, Study summary and Visual studio pages call, so the
 * artefact the student opens is the one the chat just built.
 *
 * Two rules keep it from hijacking normal questions:
 *   1. The message must name exactly one kind. "help me create quizzes,
 *      flashcards, summaries or visual maps" names three, so it stays a
 *      question about what the teacher can do.
 *   2. The message must ask for it: a request verb ("banao", "dao", "make") or
 *      an imperative ("summarise this chapter"). "what is a mind map?" has
 *      neither, so it is answered as a question.
 */

const KINDS = [
  {
    id: 'flashcards',
    re: /\b(?:flash\s?-?cards?|flashcards?|deck)\b|ফ্ল্যাশ\s?-?কার্ড/i,
  },
  {
    id: 'summary',
    re: /\b(?:summary|summaries|summarise|summarize|summarisation)\b|সারসংক্ষেপ|সারমর্ম|সারাংশ/i,
  },
  {
    id: 'visual',
    re: /\b(?:visual\s?-?map|mind\s?-?map|concept\s?-?map|flow\s?-?chart|timeline|diagram|visual)\b|ভিজ্যুয়াল|মাইন্ড\s?-?ম্যাপ|কনসেপ্ট\s?-?ম্যাপ|ফ্লোচার্ট|সময়রেখা|চিত্র/i,
  },
];

const REQUEST =
  /\b(?:make|create|build|generate|prepare|give|banao|banai|banate|dao|deu|den|dio|din|chai|chao|lagbe|dorkar)\b|বানাও|বানাতে|তৈরি|দাও|দিও|দিন|চাই|লাগবে|দরকার/i;

const IMPERATIVE =
  /^\s*(?:summarise|summarize|make|create|build|generate|banao|dao|deu)\b|^\s*(?:সারসংক্ষেপ|ফ্ল্যাশকার্ড|ভিজ্যুয়াল|মাইন্ড\s?ম্যাপ)/i;

/**
 * Words that describe the request, not the topic it is about: the kind itself,
 * the verb, and the politeness around it. "Chapter" and "topic" are kept on
 * purpose, because "chapter 3" is the topic.
 */
const STRIP_WORDS =
  /\b(?:flash\s?-?cards?|flashcards?|deck|summary|summaries|summarise|summarize|summarisation|visual\s?-?map|mind\s?-?map|concept\s?-?map|flow\s?-?chart|timeline|diagram|visual|make|create|build|generate|prepare|give|banao|banai|banate|dao|deu|den|dio|din|chai|chao|lagbe|dorkar|please|plz|kindly|amk|amake|amar|for me|my|from|ei|eita|this|the|ta|ti|gulo|ekta|ekti)\b|ফ্ল্যাশ\s?-?কার্ড|সারসংক্ষেপ|সারমর্ম|সারাংশ|ভিজ্যুয়াল|মাইন্ড\s?-?ম্যাপ|কনসেপ্ট\s?-?ম্যাপ|ফ্লোচার্ট|সময়রেখা|চিত্র|বানাও|বানাতে|তৈরি|দাও|দিও|দিন|চাই|লাগবে|দরকার|আমাকে|আমার|জন্য|এই|একটা|একটি/gi;

/**
 * @param {string} text
 * @returns {{ kind: 'flashcards'|'summary'|'visual', topic: string } | null}
 */
export function detectBuildIntent(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;

  const found = KINDS.filter((kind) => kind.re.test(raw));
  if (found.length !== 1) return null;

  const asks = REQUEST.test(raw) || IMPERATIVE.test(raw);
  if (!asks) return null;

  const topic = raw
    .replace(STRIP_WORDS, ' ')
    .replace(/[.,!?;:।"'“”‘’()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);

  return { kind: found[0].id, topic };
}

/**
 * A message that names several kinds is not a request for one artefact, but it
 * is still a request. The teacher answers it by naming what it can build and
 * asking which one, instead of writing a generic essay about the topic.
 *
 * @param {string} text
 * @returns {string[] | null} the kinds named, when two or more are asked for
 */
export function detectBuildOffer(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const found = KINDS.filter((kind) => kind.re.test(raw));
  if (found.length < 2) return null;
  if (!REQUEST.test(raw) && !IMPERATIVE.test(raw)) return null;
  return found.map((kind) => kind.id);
}

export default detectBuildIntent;

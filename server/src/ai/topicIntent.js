/**
 * Instruction understanding for the AI Teacher.
 *
 * Students type instructions, not just questions: "amk ei topic ar question
 * deu", "ei topic theke 5 ta question ar answer dao", "quiz nao, answer ekhon
 * dekhio na", "algorithm analysis ta shohoj kore bujhao".
 *
 * Before this module those words went to retrieval as search terms, so the
 * teacher searched the library for "amk", "deu" and "question", found nothing,
 * and listed the filler words back to the student. Here the instruction is
 * separated from its topic once, in one place, for Bangla, English and Banglish.
 *
 * The module is deliberately deterministic: it classifies and cleans text, and
 * never decides what the answer says. The grounded generators do that.
 */

/** Words that carry no topic in an instruction. Matched on whole tokens only. */
const FILLER = new Set([
  // Address and politeness
  'amk', 'amake', 'amader', 'amar', 'ami', 'apni', 'apnake', 'tumi', 'tomake', 'tomar',
  'me', 'my', 'please', 'plz', 'kindly', 'da', 'bro',
  // Request verbs
  'dao', 'deu', 'den', 'dio', 'din', 'de', 'give', 'gives', 'chai', 'chao', 'lagbe',
  'dorkar', 'make', 'banao', 'banai', 'banate', 'ask', 'koro', 'kor', 'kore', 'koren',
  'দাও', 'দেব', 'দিও', 'দিন', 'চাই', 'লাগবে', 'দরকার', 'তৈরি', 'বানাও', 'করো', 'কর',
  'করেন', 'পারো', 'প্লিজ',
  // Content words that describe the request, not the topic
  'question', 'questions', 'proshno', 'prashna', 'prosno', 'quiz', 'kuiz', 'practice',
  'mcq', 'mcqs', 'প্রশ্ন', 'প্রশ্নগুলো', 'কুইজ', 'অনুশীলন',
  'answer', 'answers', 'uttor', 'উত্তর', 'উত্তরগুলো', 'explanation', 'ব্যাখ্যা',
  // Articles and connectors
  'ei', 'eita', 'eta', 'oi', 'oita', 'the', 'a', 'an', 'this', 'that', 'these', 'those',
  'topic', 'topics', 'chapter', 'বিষয়', 'টপিক', 'অধ্যায়', 'theke', 'থেকে', 'on', 'about',
  'of', 'for', 'with', 'and', 'ar', 'aur', 'sathe', 'soho', 'eksathe', 'ek sathe',
  'both', 'dutoi', 'দুটোই', 'সাথে', 'একসাথে', 'আর', 'এবং', 'ও',
  'ta', 'ti', 'gulo', 'gulor', 'গুলো', 'গুলি',
  // Number / count helper
  'ekta', 'ekti', 'koyta', 'koto', 'number', 'numbers', 'ekti', 'একটা', 'কয়টা', 'কত',
  // Style and level
  'aro', 'aaro', 'more', 'another', 'new', 'notun', 'notun', 'আরো', 'নতুন',
  'shohoj', 'sohoj', 'simple', 'simply', 'সহজ', 'সহজে', 'step', 'steps', 'dhap', 'dhape',
  'ধাপ', 'ধাপে', 'example', 'examples', 'udahoron', 'udaharan', 'উদাহরণ',
  'detail', 'details', 'bistarit', 'বিস্তারিত', 'explain', 'explanation',
  // "actuator working principle" is a question about the actuator, not about
  // the words "working" and "principle": both used to be searched as content
  // terms, failed to match, and made a supported question look unsupported.
  'principle', 'principles', 'working', 'works', 'kaj', 'kam', 'er', 'er kaj',
  'bujhao', 'bujha', 'bujhiye', 'bolo', 'bolen', 'বুঝাও', 'বুঝিয়ে', 'বলো', 'বলেন',
  'dekhaw', 'dekhao', 'দেখাও', 'dekho', 'দেখো', 'show',
  'ekhon', 'akhon', 'এখন', 'এখনই', 'age', 'আগে', 'then', 'tarpor', 'তারপর', 'pore', 'পরে',
  'level', 'difficulty', 'easy', 'medium', 'hard', 'সহজ', 'মাঝারি', 'কঠিন',
  'exam', 'exam-style', 'board', 'option', 'options',
  'na', 'no', 'not', 'dont', "don't", 'do', 'not', 'না', 'নয়', 'lukiye', 'লুকিয়ে',
  'nao', 'dekhio', 'dekhi', 'by', 'নাও', 'দেখিও',
  'ekbar', 'abar', 'আবার', 'একবার', 'one', 'two', 'three', 'four', 'five',
]);

const PRACTICE_WORD = /\b(?:question|questions|proshno|prashna|prosno|quiz|kuiz|mcq|practice)\b|প্রশ্ন|কুইজ|অনুশীলন/i;
const REQUEST_VERB =
  /\b(?:dao|deu|den|dio|din|give|chai|chao|lagbe|dorkar|make|banao|banai|ask|koro|kor|bolo|show|dekhaw)\b|দাও|দেব|দিও|দিন|চাই|লাগবে|দরকার|তৈরি|বানাও|করো|দেখাও/i;
const PRACTICE_PHRASE = /\bquiz\s*(?:nao|dao|deu|start|shuru)\b|কুইজ\s*(?:দাও|শুরু)/i;

const SHOW_ANSWER_RE =
  /\b(?:answer|answers|uttor)\b.*\b(?:dao|deu|den|dio|din|dekhao|dekhaw|show|soho|sathe|eksathe|dutoi|both)\b|\b(?:with|and)\s+(?:the\s+)?(?:answer|answers)\b|\banswer\s+(?:dutoi|both)\b|উত্তর(?:গুলো)?\s*(?:দাও|দেব|দিও|দিন|দেখাও|সহ)|উত্তর\s*ও\s*ব্যাখ্যা/i;
const HIDE_ANSWER_RE =
  /\b(?:answer|answers|uttor)\b[^.?!]*\b(?:na|no|not|dont|never|lukiye|hide|hidden)\b|\b(?:answer|answers?)\s+(?:ekhon\s+)?(?:dekhio|dekho)\s+na\b|উত্তর[^.?!]*\s*(?:না|নয়|লুকিয়ে|দেখিও\s*না)/i;

const DIFFICULTY_RULES = [
  { id: 'easy', re: /\b(?:easy|sohoj|shohoj|simple|basic)\b|সহজ/i },
  { id: 'hard', re: /\b(?:hard|difficult|kothin|advanced|exam[- ]?style|board)\b|কঠিন|কঠিন\,|পরীক্ষা/i },
  { id: 'medium', re: /\b(?:medium|moderate|majhari|majhari)\b|মাঝারি/i },
];

const STYLE_RULES = [
  { id: 'example', re: /\b(?:example|examples|udahoron|udaharan)\b|উদাহরণ/i },
  { id: 'steps', re: /\b(?:step[- ]?by[- ]?step|steps|dhape|dhap)\b|ধাপে|ধাপ/i },
  { id: 'detail', re: /\b(?:detail|details|bistarit|aro|more)\b|বিস্তারিত|আরো/i },
];

const COUNT_WORDS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  ek: 1, ekti: 1, ekta: 1, dui: 2, tin: 3, char: 4, chaar: 4, panch: 5, pach: 5,
  choy: 6, chhoy: 6, saat: 7, sat: 7, aath: 8, at: 8, noy: 9, dosh: 10, dash: 10,
  এক: 1, দুই: 2, তিন: 3, চার: 4, পাঁচ: 5, ছয়: 6, সাত: 7, আট: 8, নয়: 9, দশ: 10,
};

const BANGLA_DIGITS = { '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4', '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9' };

function latinDigits(text) {
  return String(text).replace(/[০-৯]/g, (d) => BANGLA_DIGITS[d] ?? d);
}

/** Remove instruction words and keep the topic, in any of the three forms. */
export function cleanTopic(text) {
  let rest = latinDigits(String(text ?? ''))
    .replace(/[.,!?;:।"'“”‘’()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!rest) return '';
  const words = rest.split(' ').filter(Boolean);
  // A bare number is only a count when a counter follows it ("5 ta question").
  // It is otherwise part of the topic: "loop 12", "chapter 3" and "problem 7"
  // were previously cut to "loop", so retrieval searched the whole chapter and
  // missed the page that answers the question.
  const COUNT_NOUN = /^(?:ta|ti|gulo|gulor|questions?|proshno|prasna|prosno|quiz|mcq|প্রশ্ন|কুইজ|টি|টা)$/i;
  const kept = [];
  words.forEach((word, index) => {
    if (FILLER.has(word.toLowerCase())) return;
    if (/^\d+$/.test(word) && COUNT_NOUN.test(words[index + 1] ?? '')) return;
    // A token like "5ta" or "question-ta" is filler glued to a number or word.
    if (/^(\d+)?(?:ta|ti|gulo|gulor)$/i.test(word)) return;
    kept.push(word);
  });
  return kept.join(' ').trim();
}

/** How many questions the student asked for. Defaults to one. */
export function requestedCount(text) {
  const clean = latinDigits(String(text ?? ''));
  const digit = clean.match(/\b(\d{1,2})\s*(?:ta|ti|ti\s+|questions?|proshno|prosno|প্রশ্ন)?\b/i);
  if (digit) {
    const value = Number(digit[1]);
    if (value >= 1 && value <= 20) return value;
  }
  for (const [word, value] of Object.entries(COUNT_WORDS)) {
    if (new RegExp(`\\b${word}\\b`, 'i').test(clean)) return value;
  }
  return null;
}

export function detectDifficulty(text) {
  const raw = String(text ?? '');
  return DIFFICULTY_RULES.find((rule) => rule.re.test(raw))?.id ?? null;
}

export function detectFollowUpStyle(text) {
  const raw = String(text ?? '');
  return STYLE_RULES.find((rule) => rule.re.test(raw))?.id ?? null;
}

/**
 * Classify one message.
 *
 * @param {string} text
 * @returns {{
 *   practice: boolean,
 *   showAnswer: boolean,
 *   count: number,
 *   difficulty: string|null,
 *   style: string|null,
 *   topic: string,
 *   hasInstruction: boolean
 * }}
 */
export function detectTopicIntent(text) {
  const raw = String(text ?? '').trim();
  const practiceWord = PRACTICE_WORD.test(raw);
  const request = REQUEST_VERB.test(raw);
  const quizPhrase = PRACTICE_PHRASE.test(raw);
  const practice = quizPhrase || (practiceWord && request);

  const hide = HIDE_ANSWER_RE.test(raw);
  const show = !hide && (SHOW_ANSWER_RE.test(raw) || /\banswer\b/i.test(raw));
  const style = detectFollowUpStyle(raw);
  const topic = cleanTopic(raw);

  return {
    practice,
    showAnswer: practice ? show : true,
    count: requestedCount(raw) ?? 1,
    difficulty: detectDifficulty(raw),
    style,
    topic,
    hasInstruction: /[০-৯]|\d|\b(?:dao|deu|den|dio|din|chai|banao|bujhao|bolo|give|make|explain)\b|দাও|দিও|দিন|বুঝাও|বলো|তৈরি/i.test(raw),
  };
}

export default detectTopicIntent;

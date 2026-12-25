/**
 * Answer instructions.
 *
 * "Ans ta english e bujhao" is not a question about the material - it is an
 * instruction about the answer. Sent to retrieval, the words "english", "ans"
 * and "ta" match nothing, so the teacher used to refuse and claim the material
 * did not cover the question. This module separates the two: it reports the
 * requested language, whether the sentence is explicitly an instruction, and
 * the text that is left once the instruction is removed.
 */

/** Filler that only makes sense in an instruction, never in a content question. */
const INSTRUCTION_WORDS = new Set([
  'ans', 'answer', 'ans ta', 'ta', 'eta', 'eita', 'it', 'this', 'that', 'the', 'my', 'me', 'please',
  'plz', 'again', 'abbar', 'abar', 'kore', 'koro', 'dao', 'den', 'give', 'tell', 'say', 'bolo', 'bolen',
  'bujhao', 'bujha', 'bujan', 'explain', 'describe', 'write', 'lekho', 'translate', 'translation',
  'version', 'in', 'into', 'to', 'english', 'ingreji', 'bangla', 'banglay', 'banglate', 'bangla e',
  'simple', 'simply', 'detail', 'details', 'vabe', 'bhabe', 'short', 'choto', 'boro', 'full', 'puro',
  'question', 'previous', 'above', 'same', 'one', 'ektu', 'ekbar', 'answer ta', 'ans ta',
]);

const BANGLA_FILLER = ['\u0987\u0982\u09b0\u09c7\u099c\u09bf\u09a4\u09c7', '\u0987\u0982\u09b0\u09c7\u099c\u09bf', '\u09ac\u09be\u0982\u09b2\u09be\u09af\u09bc', '\u09ac\u09be\u0982\u09b2\u09be', '\u09ac\u09b2\u09cb', '\u09ac\u09b2\u09c7\u09a8', '\u09ac\u09c1\u099d\u09be\u0993', '\u0989\u09a4\u09cd\u09a4\u09b0', '\u0986\u09ac\u09be\u09b0', '\u09a6\u09be\u0993'];

const LANGUAGE_RULES = [
  { language: 'en', re: /\bin\s+english\b/i },
  { language: 'en', re: /\benglish\s+(?:e|te|a|ay|y)\b/i },
  { language: 'en', re: /\benglish\s*(?:e|te)?\s*(?:bujhao|bolo|lekho|explain|answer|version|translation)\b/i },
  { language: 'en', re: /\u0987\u0982\u09b0\u09c7\u099c\u09bf(?:\u09a4\u09c7|\u09af\u09bc)?/ },
  { language: 'bn', re: /\bbangla\s*(?:e|y|te)\b/i },
  { language: 'bn', re: /\bbanglay\b/i },
  { language: 'bn', re: /\bbangla\s*(?:bujhao|bolo|lekho|explain|answer)\b/i },
  { language: 'bn', re: /\u09ac\u09be\u0982\u09b2\u09be(?:\u09af\u09bc|\u09a4\u09c7)?/ },
];

/** Verbs that make an instruction explicit rather than an accidental match. */
const INSTRUCTION_VERB = /\b(bujhao|bujha|bolo|bolen|lekho|explain|answer|translate|version|say|tell)\b|\u09ac\u09b2\u09cb|\u09ac\u09c1\u099d\u09be\u0993/i;

/** Remove the matched language phrase and instruction filler, leaving content. */
function stripInstruction(text) {
  let rest = text;
  for (const rule of LANGUAGE_RULES) rest = rest.replace(rule.re, ' ');
  rest = rest.replace(/[.,!?।]+/g, ' ');

  const kept = rest
    .split(/\s+/)
    .filter(Boolean)
    .filter((word) => {
      const lower = word.toLowerCase();
      if (INSTRUCTION_WORDS.has(lower)) return false;
      if (BANGLA_FILLER.includes(word)) return false;
      // Single letters ("e", "ta") carry no content on their own.
      return lower.length > 1;
    });

  return kept.join(' ').trim();
}

/**
 * @param {string} question
 * @returns {{language: 'en'|'bn'|null, explicit: boolean, stripped: string}}
 */
export function detectAnswerRequest(question) {
  const text = String(question ?? '').trim();
  if (!text) return { language: null, explicit: false, stripped: '' };

  const match = LANGUAGE_RULES.find((rule) => rule.re.test(text));
  if (!match) return { language: null, explicit: false, stripped: text };

  return {
    language: match.language,
    explicit: INSTRUCTION_VERB.test(text) || /\bin\s+(english|bangla)\b/i.test(text) || /\u0987\u0982\u09b0\u09c7\u099c\u09bf|\u09ac\u09be\u0982\u09b2\u09be/.test(text),
    stripped: stripInstruction(text),
  };
}

/**
 * Short social messages: greetings, thanks, goodbyes, acknowledgements and
 * "who are you" questions.
 *
 * These are not study questions. Sent to retrieval they match nothing, and the
 * general-knowledge path then apologised that the material did not cover "Hi",
 * which reads like a machine. They get a short conversational reply instead:
 * no retrieval, no citations, no coverage warning.
 */
const SMALL_TALK_RULES = [
  {
    category: 'greeting',
    re: /^(?:hi+|hey+|hello+|helo+|hlo|yo|sup|hola|greetings|namaste|namaskar|salam|assalamu(?: alaikum)?|as-?salamu alaykum|salaam|good (?:morning|afternoon|evening|night))$/i,
  },
  {
    category: 'greeting',
    re: /^(?:hi|hey|hello|good morning|good evening)\s+(?:there|teacher|tutor|bot|ai|sir|maam|ma'am|friend)$/i,
  },
  {
    category: 'greeting',
    re: /^(?:kemon|kemono|kaimon|kemne)\s+(?:acho|achen|aso|asen|acen|achhen)$/i,
  },
  { category: 'greeting', re: /^(?:ki\s+)?(?:khobor|kobor|obostha)(?:\s+ki)?$/i },
  // "ki koris" is a casual "what are you doing", not a study question.
  {
    category: 'greeting',
    re: /^(?:ki|kii|kemon|kemne)\s+(?:koris|koros|korcho|korchen|korben|koro|kaj|kore|cholche|chole)(?:\s+(?:tumi|apni|bhai|bondhu|vai))?$/i,
  },
  // A bare "bujhao" / "explain" names no topic. Guessing one is worse than
  // asking which topic the student wants explained.
  {
    category: 'clarify',
    re: /^(?:bujhao|bujha|bujhiye\s+dao|bujhte\s+chai|bojhao|explain|explain\s+please|explain\s+it|please\s+explain|বুঝাও|বুঝিয়ে\s+দাও|বুঝতে\s+চাই)$/i,
  },
  { category: 'greeting', re: /^how (?:are|r) (?:you|u)(?: doing)?$/i },
  { category: 'greeting', re: /^what'?s up$/i },
  { category: 'greeting', re: /^(?:\u09b9\u09be\u0987|\u09b9\u09cd\u09af\u09be\u09b2\u09cb|\u09b8\u09be\u09b2\u09be\u09ae|\u09a8\u09ae\u09b8\u09cd\u0995\u09be\u09b0)$/ },
  // "হ্যালো এআই" is a greeting with the tutor's name, not a study question.
  // Missed here, it fell through to the general prompt and came back as an
  // essay about how the AI works, complete with the answer-format headings.
  {
    category: 'greeting',
    re: /^(?:\u09b9\u09be\u0987|\u09b9\u09cd\u09af\u09be\u09b2\u09cb|\u09b9\u09c7\u09b2\u09cb|\u09b8\u09be\u09b2\u09be\u09ae|\u0986\u09b8\u09b8\u09be\u09b2\u09be\u09ae\u09c1 \u0986\u09b2\u09be\u0987\u0995\u09c1\u09ae)(?:\s+(?:\u098f\u0986\u0987|ai|\u09ac\u09a8\u09cd\u09a7\u09c1|\u09b8\u09cd\u09af\u09be\u09b0|teacher|tutor|\u09ac\u099f|bot))?$/,
  },
  { category: 'greeting', re: /^(?:\u0995\u09c7\u09ae\u09a8 \u0986\u099b\u09cb|\u0995\u09c7\u09ae\u09a8 \u0986\u099b\u09c7\u09a8|\u0995\u09bf \u0996\u09ac\u09b0)$/ },
  {
    category: 'thanks',
    re: /^(?:thanks|thank you|thanks a lot|many thanks|thx|ty|tysm|dhonnobad|dhanyabad|dhonnobad vai|shukriya|\u09a7\u09a8\u09cd\u09af\u09ac\u09be\u09a6)$/i,
  },
  { category: 'farewell', re: /^(?:bye|byebye|goodbye|good bye|see you|see ya|tata|ok bye|\u09ac\u09bf\u09a6\u09be\u0987)$/i },
  {
    // One short acknowledgement or a stack of them ("accha thik ase", "ok
    // bujhlam vai", "hmm thik ache"). The old pattern matched one word only,
    // so "Accha thik ase" after an explanation fell through to retrieval and
    // the general prompt, and the model answered "what do you mean by accha
    // thik ase?" instead of accepting it like a person would.
    category: 'ack',
    re: /^(?:(?:ok|okay|okie|k|kk|hmm+|hm+|ha+|haan|han|ji|jii|acha|accha|achha|acchha|thik|tik|bujhlam|bujhechi|bujhlam na|bujhte parlam|bujhte parlam na|got it|gotcha|nice|cool|great|perfect|good|fine|alright|all right|right|thanks|thank you|dhonnobad|valo|bhalo|darun|ase|ache|achhe|vai|bhai|bondhu|sir|maam)(?:\s+|$)){1,5}$/i,
  },
  // "Who are you?" arrives in many spellings, and every one of them must take
  // the identity path. Sent to retrieval or the general prompt, the model
  // answered from its own persona ("I am ChatGPT, an OpenAI language model"),
  // which is exactly the answer this product must never give.
  {
    category: 'about',
    re: /^(?:who are you|who r u|who are u|who r ya|who r you|what are you|what r u|what r you|what can you do|what do you do|what is this|what is this app|what is this site|what is learnsphere|tell me about yourself|introduce yourself|how can you help(?: me)?|what can you help(?: me)? with|help|help me)/i,
  },
  {
    category: 'about',
    re: /^(?:who|what)(?:'s| is| are| r| s|s)?\s+(?:your|ur)\s+name$/i,
  },
  {
    category: 'about',
    re: /^(?:what|which)\s+(?:ai\s+|language\s+)?(?:model|llm|bot|assistant)\s+(?:are|r)\s+(?:you|u)(?:\s+(?:using|running|built on))?$/i,
  },
  {
    category: 'about',
    re: /^(?:are|r)\s+(?:you|u)\s+(?:a\s+|an\s+)?(?:chatgpt|gpt-?\d?|openai|claude|gemini|bard|llama|copilot|human|bot|robot|real(?: ai)?|ai model)(?:\s+(?:model|bot|assistant|ai))?$/i,
  },
  {
    category: 'about',
    re: /^(?:who|what)\s+(?:made|created|built|trained|developed|owns)\s+(?:you|u)$/i,
  },
  {
    category: 'about',
    re: /^(?:who|what)\s+(?:is|are)\s+(?:your|ur)\s+(?:creator|creators|developer|developers|maker|makers|owner|owners|company)$/i,
  },
  {
    category: 'about',
    re: /^(?:are|r)\s+(?:you|u)\s+(?:made|built|created|trained)\s+by\s+(?:openai|google|anthropic|meta|microsoft)$/i,
  },
  // Bangla script and Banglish forms of the same question.
  { category: 'about', re: /^(?:tumi|tui|apni|tumi\s+ki|apni\s+ki)\s+ke$/i },
  { category: 'about', re: /^(?:tomar|tor|apnar|apni|tumi)\s+(?:nam|naam)\s+ki$/i },
  {
    category: 'about',
    re: /^(?:tomake|toke|apnake|tomader|apnader)\s+ke\s+(?:banaise|baniyeche|banalo|tairi\s+koreche|create\s+koreche|train\s+koreche)$/i,
  },
  {
    category: 'about',
    re: /^(?:tumi|tui|apni)\s+(?:ki|kono|ekta)?\s*(?:chatgpt|gpt|openai|claude|gemini|bot|robot|ai model)\s*(?:ho|hosen|hobi)?$/i,
  },
  { category: 'about', re: /^(?:\u0986\u09aa\u09a8\u09bf|\u09a4\u09c1\u09ae\u09bf|\u09a4\u09c1\u0987)\s+\u0995\u09c7$/ },
  { category: 'about', re: /^(?:\u0986\u09aa\u09a8\u09be\u09b0|\u09a4\u09cb\u09ae\u09be\u09b0|\u09a4\u09cb\u09b0)\s+\u09a8\u09be\u09ae\s+\u0995\u09bf$/ },
  {
    category: 'about',
    re: /^(?:\u0986\u09aa\u09a8\u09be\u0995\u09c7|\u09a4\u09cb\u09ae\u09be\u0995\u09c7)\s+\u0995\u09c7\s+(?:\u09ac\u09be\u09a8\u09bf\u09af\u09bc\u09c7\u099b\u09c7|\u09ac\u09be\u09a8\u09be\u09b2\u09cb|\u09a4\u09c8\u09b0\u09bf\s+\u0995\u09b0\u09c7\u099b\u09c7)$/ },
  {
    category: 'about',
    re: /^(?:\u0986\u09aa\u09a8\u09bf|\u09a4\u09c1\u09ae\u09bf)\s+(?:\u0995\u09c7|\u0995\u09bf)\s*(?:chatgpt|gpt|\u09ac\u099f|ai)\s*(?:\u09b9\u09cb|\u09b9\u09c7\u09a8)?$/i,
  },
  // --- study intent -------------------------------------------------------
  // "Ami poralekha korbo" is a student saying they are about to study, not a
  // question about essay writing. Without these rules the phrase was treated as
  // a topic and the general-knowledge model answered with an essay-writing
  // guide about "poralekha".
  {
    category: 'study',
    re: /^(?:i|i will|i'?ll|i want to|i wanna|i am going to|i'?m going to|let'?s|time to|cholo|chol|ami)\s+(?:study|revise|read|prepare)\b/i,
  },
  { category: 'study', re: /^(?:study|revision|revise)\s+(?:korbo|korte chai|korte cai|start|time)$/i },
  {
    category: 'study',
    re: /^(?:ami|ami ekhon|cholo|chol|aj|today)\s+(?:pora\s?lekha|poralekha|porashona|pora|porbo|porte|study)\b/i,
  },
  {
    category: 'study',
    re: /^(?:pora\s?lekha|poralekha|porashona|pora|study)\s+(?:korbo|korte chai|korte cai|shuru korbo|suru korbo|bosbo|boshbo|kori)$/i,
  },
  { category: 'study', re: /^(?:ami\s+)?(?:porbo|porte\s+bosbo|porte\s+boshbo)$/i },
  { category: 'study', re: /^(?:study|revision|pora|pora\s?lekha|poralekha|porashona)$/i },
  // Bangla script: "ami poralekha korbo" and its short forms.
  {
    category: 'study',
    re: /^(?:\u0986\u09ae\u09bf\s+)?(?:\u09aa\u09a1\u09bc\u09be\u09b2\u09c7\u0996\u09be|\u09aa\u09a1\u09bc\u09be\u09b6\u09cb\u09a8\u09be|\u09aa\u09a1\u09bc\u09be)(?:\s+(?:\u0995\u09b0\u09ac|\u0995\u09b0\u09a4\u09c7 \u099a\u09be\u0987|\u09b6\u09c1\u09b0\u09c1 \u0995\u09b0\u09ac|\u09ac\u09b8\u09ac))?$/,
  },
  { category: 'study', re: /^(?:\u0986\u09ae\u09bf\s+)?(?:\u09aa\u09a1\u09bc\u09ac|\u09aa\u09a1\u09bc\u09a4\u09c7 \u09ac\u09b8\u09ac)$/ },
];

/**
 * A follow-up is a short message that refers to the previous turn instead of
 * naming a topic: "aro bolo", "eta bujhlam na", "example dao", "why?".
 *
 * These used to be searched as if they were new questions, matched nothing, and
 * were answered from general knowledge - so a student who asked "aro bolo"
 * after an answer about algorithms got a fresh, unrelated introduction.
 */
/**
 * Does this question depend on information that changes over time?
 *
 * A language model's knowledge stops at its training cutoff, but it will still
 * answer "who is the prime minister now?" or "was there a lockdown today?" in a
 * confident present tense. That is how a stale model produced a wrong current
 * office-holder and a "no lockdown" claim about an event it never saw. Questions
 * like these must be answered with an explicit freshness caveat, never as
 * settled current fact.
 */
const TIME_SENSITIVE_RE =
  /(?:\b(?:today|tonight|yesterday|this (?:week|month|year)|right now|currently|latest|newest|breaking|recent(?:ly)?|nowadays|at present|these days|news|lockdown|curfew|election|prime minister|chief adviser|president|government|minister|stock market|weather|temperature|forecast|rainfall|exchange rate|currency rate|forex|price of|pm|ceo|coach|captain|winner)\b|\bcurrent\s+(?:weather|temperature|forecast|news|exchange rate|currency rate|price|rate|situation|lockdown|stock market|government|prime minister|president|minister|pm|ceo|coach|captain|winner)\b|\bwho (?:is|are) (?:the )?(?:current |new |newly elected )?(?:pm|prime minister|president|ceo|head|leader|champion)\b|\b(?:new|newly elected|current) (?:pm|prime minister|president|ceo|minister|leader|head|coach|captain)\b|\bhow much (?:is|are|does)\b|\bwhat(?:'s| is) the (?:price|cost|rate|score|result|weather|temperature)\b|ki chole|\b20(?:2[4-9]|3[0-9])\b|\b(?:ekhon|akhon|aj|ajke|ajk|ei somoy|ei muchhurte|khobor|notun|sorkar|prodhan ?montri|prodhanmontri|nirbachon|lockdown|curfew|bandho|bondho|dam|abar|khobor|notun|abohawa|tapmatra|bristi|binimoy har|dollar|taka)\b)/i;

/**
 * The same test for Bangla script.
 *
 * The Latin pattern above relies on word boundaries, which `\b` does not find
 * in Bangla script, so "আজ বাংলাদেশে কী খবর" was treated as a stable study
 * question, answered from an encyclopedia page and presented as today's news.
 * These substrings are the Bangla words that make a question current.
 */
const TIME_SENSITIVE_BANGLA_RE =
  /(?:\u0986\u099c|\u0986\u099c\u0995\u09c7|\u098f\u0996\u09a8|\u09ac\u09b0\u09cd\u09a4\u09ae\u09be\u09a8|\u09ac\u09b0\u09cd\u09a4\u09ae\u09be\u09a8\u09c7|\u09b8\u09be\u09ae\u09cd\u09aa\u09cd\u09b0\u09a4\u09bf\u0995|\u09b8\u09b0\u09cd\u09ac\u09b6\u09c7\u09b7|\u09a8\u09a4\u09c1\u09a8|\u09a8\u09a4\u09c1\u09a8 \u09aa\u09cd\u09b0\u09a7\u09be\u09a8\u09ae\u09a8\u09cd\u09a4\u09cd\u09b0\u09c0|\u0996\u09ac\u09b0|\u09b8\u09b0\u0995\u09be\u09b0|\u09aa\u09cd\u09b0\u09a7\u09be\u09a8\u09ae\u09a8\u09cd\u09a4\u09cd\u09b0\u09c0|\u09b0\u09be\u09b7\u09cd\u099f\u09cd\u09b0\u09aa\u09a4\u09bf|\u09ae\u09a8\u09cd\u09a4\u09cd\u09b0\u09c0|\u09a8\u09bf\u09b0\u09cd\u09ac\u09be\u099a\u09a8|\u09b2\u0995\u09a1\u09be\u0989\u09a8|\u0995\u09be\u09b0\u09ab\u09bf\u0989|\u09a6\u09be\u09ae|\u0995\u09a4 \u099f\u09be\u0995\u09be|\u09ab\u09b2\u09be\u09ab\u09b2|\u09ae\u09cd\u09af\u09be\u099a|\u0986\u09ac\u09b9\u09be\u0993\u09af\u09bc\u09be|\u099a\u09b2\u09a4\u09bf|\u09a4\u09be\u09aa\u09ae\u09be\u09a4\u09cd\u09b0\u09be|\u09ac\u09c3\u09b7\u09cd\u099f\u09bf|\u09a1\u09b2\u09be\u09b0|\u099f\u09be\u0995\u09be|\u09ac\u09bf\u09a8\u09bf\u09ae\u09af\u09bc \u09b9\u09be\u09b0)/;

/**
 * @param {string} question
 * @returns {boolean} true when the answer depends on live/current information
 */
export function isTimeSensitive(question) {
  // A clock time is not an office and not a current fact: "9 pm er class kobe"
  // contains "pm", so it was sent to the news lookup and answered with an
  // unrelated sports headline.
  const text = String(question ?? '').replace(/\b\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)\b/gi, ' ');
  if (!text.trim()) return false;
  return TIME_SENSITIVE_RE.test(text) || TIME_SENSITIVE_BANGLA_RE.test(text);
}

/** Words in a who-question that name an office or a non-person subject. */
const NON_PERSON_SUBJECT =
  /\b(?:prime\s+minister|president|chief\s+adviser|chief\s+justice|minister|ceo|chief\s+executive|governor|mayor|speaker|leader|head|champion|captain|coach|winner|founder|owner|author|company|country|city|state|river|mountain|plan(?:et)?|book|movie|film|song)\b|\bpm\b|প্রধানমন্ত্রী|রাষ্ট্রপতি|মন্ত্রী/i;

/**
 * Is this a "who is <person>" question?
 *
 * Such a question looks stable but the person's role can change: a model that
 * answers from memory called Sheikh Hasina the current prime minister years after
 * she resigned. A biography lookup supplies the current role and the correct
 * spelling of the name (Tareq vs Tarique Rahman). Office questions are excluded
 * here because the office article handles them.
 */
export function isBiographyQuestion(question) {
  const text = String(question ?? '').trim();
  if (!text || NON_PERSON_SUBJECT.test(text)) return false;
  // These political biographies have a current/former distinction the model
  // often gets wrong. A request like "tell me about Sheikh Hasina" must trigger
  // a live lookup even though it is not phrased as "who is".
  if (
    /\b(?:sheikh\s+hasina|hasina|tarique\s+rahman|tareq\s+rahman)\b|\u09b6\u09c7\u0996\s*\u09b9\u09be\u09b8\u09bf\u09a8\u09be|\u09a4\u09be\u09b0\u09c7\u0995\s*\u09b0\u09b9\u09ae\u09be\u09a8/iu.test(
      text,
    )
  ) {
    return true;
  }
  const english = /\bwho\s+(?:is|was|are|were)\b/i.test(text);
  // Bangla: "শেখ হাসিনা কে?" - a name followed by the question word "কে".
  const bangla = /[\u0980-\u09FF].*\u0995\u09c7\s*[?।]?\s*$/u.test(text);
  // Banglish: "Tareq Rahman ke?" (at least one name word before "ke").
  const banglish = /^(?:then\s+|and\s+|so\s+)?[A-Za-z][A-Za-z.'-]*(?:\s+[A-Za-z][A-Za-z.'-]*){1,4}\s+(?:ke|kaun)\s*\??$/i.test(
    text.replace(/^(?:then|and|so)\s+/i, ''),
  );
  if (!english && !bangla && !banglish) return false;
  // "Who is to blame?" / "Who is this?" name no person.
  const captured = /\bwho\s+(?:is|was|are|were)\s+(?:the\s+)?(.+?)\s*\??$/i.exec(text)?.[1] ?? '';
  if (english && /^(?:this|that|it|he|she|they|there|to|going|coming|responsible|wrong|right)\b/i.test(captured)) {
    return false;
  }
  return true;
}

const FOLLOW_UP_PATTERNS = [
  // "why?" / "why so?" / "why is that?" - a question with no topic of its own.
  // "Why is the sky blue?" names its own topic and must not match.
  /^(?:(?:ok|okay|hmm|tahole|to|then|and)\s+)?(?:why(?:\s+(?:so|not|is\s+(?:that|this|it)|does\s+(?:that|this|it)(?:\s+happen)?))?|keno|how\s+so|kivabe|kibhabe)$/i,
  /^(?:(?:ok|okay|hmm|tahole|to|then|and)\s+)?(?:continue|carry\s+on|go\s+on|next(?:\s+(?:part|step|one))?|what\s+next|again|abar|tarpor|erpor|pore\s+ki)$/i,
  /^(?:(?:ok|okay|hmm|tahole|to|then|and)\s+)?(?:(?:give|show|provide)\s+(?:me\s+)?)?(?:an?|one|another)?\s*(?:example|examples|udahoron|udaharan)(?:\s+(?:dao|deu|den|dio|din|chai|bolo|dekhao|please))?(?:\s+(?:of|about)\s+(?:that|this|it|these|those))?$/i,
  /^(?:(?:ok|okay|hmm|tahole|to|then|and)\s+)?(?:(?:aro|aaro|more)\s+(?:bolo|bujhao|detail|details|explain|example|examples|info|information)|(?:explain|tell(?:\s+me)?|say|write|give)\s+(?:more|again|it\s+again)|(?:detail|details)(?:\s+(?:dao|deu|den|dio|din|chai|bolo))?|more|aro|aaro)(?:\s+(?:dao|deu|den|dio|din|chai|bolo|please))?$/i,
  /^(?:explain|bujhao)\s+(?:it\s+)?(?:again|more|more\s+detail|in\s+more\s+detail|in\s+detail|simply|step\s+by\s+step|stepwise)$/i,
  /^(?:(?:ok|okay|hmm|tahole|to|then|and)\s+)?(?:tell\s+me\s+)?more(?:\s+about\s+(?:that|this|it))?$/i,
  /^(?:(?:ok|okay|hmm|tahole|to|then|and)\s+)?(?:bujhlam\s+na|bujhi\s+ni|bujhte\s+parlam\s+na|bujte\s+parlam\s+na|eta\s+bujhlam\s+na|eita\s+bujhlam\s+na)(?:\s+(?:bolo|bujhao|please))?$/i,
  /^(?:(?:ok|okay|hmm|tahole|to|then|and)\s+)?(?:eta|eita|ei(?:ta)?|oita|oi)\s+(?:bujhao|bujha|bolo|explain|dekhao)(?:\s+please)?$/i,
  // Bangla script: a demonstrative that refers back to the previous turn.
  /^(?:এই|এটা|এটির|এতে|এর|এগুলো|এসব|ওই|ওটা)(?:\s+[\u0980-\u09FF\w]+){1,6}$/u,
  /^(?:আরও|আরো|আবার)\s*(?:বলো|বলুন|বুঝাও|বুঝিয়ে\s+দাও|বিস্তারিত(?:\s+বলো)?|ব্যাখ্যা(?:\s+করো)?)?$/u,
  /^(?:বুঝলাম\s+না|বুঝিনি|বুঝতে\s+পারিনি)(?:\s+(?:বলো|বুঝাও))?$/u,
];

/**
 * @param {string} question
 * @returns {boolean}
 */
export function isFollowUp(question) {
  const text = String(question ?? '')
    .toLowerCase()
    .replace(/[\u0964.!?,;:'"()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return false;
  // A follow-up is short: a full question names its own topic.
  if (text.split(' ').length > 7) return false;
  return FOLLOW_UP_PATTERNS.some((pattern) => pattern.test(text));
}

/**
 * @param {string} question
 * @returns {'greeting'|'thanks'|'farewell'|'ack'|'about'|'study'|'clarify'|null}
 */
export function detectSmallTalk(question) {
  const text = String(question ?? '')
    .toLowerCase()
    .replace(/[\u0964.!?,;:'"()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return null;

  const rule = SMALL_TALK_RULES.find((candidate) => candidate.re.test(text));
  if (!rule) return null;
  // A greeting is short. Anything longer carries content and must be taught.
  // A study-intent sentence is a little longer ("i am going to study today"),
  // but is still a statement about the session rather than a question. Identity
  // questions span a few words too ("what can you help me with").
  const limit = rule.category === 'study' ? 9 : rule.category === 'about' ? 8 : 5;
  if (text.split(' ').length > limit) return null;
  return rule.category;
}

export default detectAnswerRequest;

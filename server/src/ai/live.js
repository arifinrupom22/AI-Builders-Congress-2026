/**
 * Live web context for the AI Teacher.
 *
 * A language model cannot know what happened this morning, and the app must not
 * pretend it can. When a question depends on current information the teacher
 * makes a short, keyless lookup, passes the short excerpts to the model as
 * clearly-labelled untrusted data, and returns the links so the student can
 * check the original source.
 *
 * Two keyless sources are used:
 *   - Google News RSS for anything that changes day to day (news, who holds an
 *     office, prices, schedules, results),
 *   - Wikipedia's search API for stable topics the student has no material on.
 *
 * Rules that keep this honest:
 *   - The lookup is best effort. A timeout, a blocked host or unparseable XML
 *     returns "no results"; it never fails the answer, and the student's
 *     question is never written to a log line.
 *   - Every result keeps its source URL and publication date, so the UI can show
 *     exactly where a claim came from.
 *   - Excerpts are clipped and stripped of markup before they reach a prompt.
 */

const USER_AGENT = 'LearnSphereAI/0.1 (AI teacher live lookup; educational project)';
const NEWS_ENDPOINT = 'https://news.google.com/rss/search';
const WIKI_ENDPOINT = 'https://{lang}.wikipedia.org/w/api.php';
const WIKI_SUMMARY_ENDPOINT = 'https://{lang}.wikipedia.org/api/rest_v1/page/summary/{title}';
const MAX_SNIPPET_CHARS = 280;

/**
 * Questions about who currently holds an office.
 *
 * News headlines are written about events, not about the state of an office, so
 * "Bangladesh e new PM k" returned months of stories about the previous prime
 * minister and no headline that named the current one. An article about the
 * office itself ("Prime Minister of Bangladesh") does state the incumbent, and
 * it is edited within hours of a change, so it is fetched as one more live
 * source for exactly these questions.
 */
const OFFICE_LABELS = [
  {
    re: /\b(?:prime minister|pm|prodhan\s?montri|prodhanmontri|pradhanmantri)\b|\u09aa\u09cd\u09b0\u09a7\u09be\u09a8\u09ae\u09a8\u09cd\u09a4\u09cd\u09b0\u09c0/i,
    en: 'Prime Minister',
    bn: '\u09aa\u09cd\u09b0\u09a7\u09be\u09a8\u09ae\u09a8\u09cd\u09a4\u09cd\u09b0\u09c0',
  },
  { re: /\bpresident\b|\u09b0\u09be\u09b7\u09cd\u099f\u09cd\u09b0\u09aa\u09a4\u09bf/i, en: 'President', bn: '\u09b0\u09be\u09b7\u09cd\u099f\u09cd\u09b0\u09aa\u09a4\u09bf' },
  {
    re: /\bchief adviser\b|\u09aa\u09cd\u09b0\u09a7\u09be\u09a8 \u0989\u09aa\u09a6\u09c7\u09b7\u09cd\u099f\u09be/i,
    en: 'Chief Adviser',
    bn: '\u09aa\u09cd\u09b0\u09a7\u09be\u09a8 \u0989\u09aa\u09a6\u09c7\u09b7\u09cd\u099f\u09be',
  },
  {
    re: /\bchief justice\b|\u09aa\u09cd\u09b0\u09a7\u09be\u09a8 \u09ac\u09bf\u099a\u09be\u09b0\u09aa\u09a4\u09bf/i,
    en: 'Chief Justice',
    bn: '\u09aa\u09cd\u09b0\u09a7\u09be\u09a8 \u09ac\u09bf\u099a\u09be\u09b0\u09aa\u09a4\u09bf',
  },
  { re: /\bceo\b|\bchief executive\b/i, en: 'Chief Executive', bn: '\u09aa\u09cd\u09b0\u09a7\u09be\u09a8 \u09a8\u09bf\u09b0\u09cd\u09ac\u09be\u09b9\u09c0 \u0995\u09b0\u09cd\u09ae\u0995\u09b0\u09cd\u09a4\u09be' },
];
/** Article titles that describe an office rather than one person. */
const OFFICE_TITLE =
  /^(?:the\s+)?(?:prime minister|president|chief adviser|chief justice|chief executive|ceo|chancellor|mayor|governor|speaker|leader of the (?:opposition|house))\b/i;
/** The Bangla titles that do the same in the Bangla edition. */
const BANGLA_OFFICE_TITLE = /\u09aa\u09cd\u09b0\u09a7\u09be\u09a8\u09ae\u09a8\u09cd\u09a4\u09cd\u09b0\u09c0|\u09b0\u09be\u09b7\u09cd\u099f\u09cd\u09b0\u09aa\u09a4\u09bf|\u09aa\u09cd\u09b0\u09a7\u09be\u09a8 \u0989\u09aa\u09a6\u09c7\u09b7\u09cd\u099f\u09be|\u09aa\u09cd\u09b0\u09a7\u09be\u09a8 \u09ac\u09bf\u099a\u09be\u09b0\u09aa\u09a4\u09bf/;

/**
 * A clock time is not an office.
 *
 * "9 pm er class" contains "pm", so the office article for the prime minister
 * was fetched for a question about a class time and its infobox was pushed into
 * the answer. Times are removed before the office words are read.
 */
const CLOCK_TIME = /\b\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)\b/gi;

/** The office a question asks about, or null when it asks about no office. */
function officeFor(text) {
  const cleaned = String(text ?? '').replace(CLOCK_TIME, ' ');
  return OFFICE_LABELS.find((entry) => entry.re.test(cleaned)) ?? null;
}

/**
 * Does the question ask *who holds* the office, rather than about the office?
 *
 * The office article settles "who is the prime minister" and nothing else. A
 * question about what the office-holder did or said is a news question, and
 * answering it with the same infobox replaced the reporting the student asked
 * for - which is why the office article is only used alone for a who-question.
 */
function asksWhoHoldsOffice(text) {
  const value = String(text ?? '');
  if (/\bwho (?:is|are|holds|leads|runs)\b/i.test(value)) return true;
  if (/\b(?:nam|name)\b/i.test(value)) return true;
  if (/\b(?:ke|kaun)\b/i.test(value)) return true;
  // Bangla "কে" (who) as a whole word, not the "কে" inside "কেন" or "কেমন".
  if (/\u0995\u09c7(?![\u0980-\u09ff])/u.test(value)) return true;
  if (/\u09a8\u09be\u09ae/u.test(value)) return true;
  return false;
}

/**
 * Search strings for the office article, most specific first.
 *
 * The full question is a poor encyclopedia query: "bolto ekhon Bangladesher
 * prodhanmontrir nam ki" returned nothing for the office article, so the lookup
 * fell back to news about the previous prime minister. The office name plus
 * the subject the student named (the country, usually) is what finds the page.
 */
function officeSearchQueries(query, label) {
  const labelTokens = label.toLowerCase().split(/\s+/);
  // Same subject words the article check uses: filler, the office words and
  // their Banglish spellings ("prodhanmontri") are removed, so a query never
  // becomes "bangladesher prodhanmontri Prime Minister" and lose the country.
  const rawSubject = officeSubjectTerms(query, label)
    .filter((word) => {
      const lower = word.toLowerCase();
      if (labelTokens.includes(lower)) return false;
      if (label.toLowerCase() === 'prime minister' && lower === 'pm') return false;
      if (lower.includes(label.toLowerCase())) return false;
      return true;
    })
    .slice(0, 3);
  // "bangladesher" needs the possessive removed, but only as a second try:
  // stripping the suffix unconditionally turned a real name such as "Niger"
  // into "nig". The original words are searched first.
  const trimmed = rawSubject.map((word) => word.replace(/(?:er|ar|r)$/i, '')).filter(Boolean);
  const queries = [];
  if (rawSubject.length > 0) queries.push(`${rawSubject.join(' ')} ${label}`);
  if (trimmed.length > 0 && trimmed.join(' ') !== rawSubject.join(' ')) {
    queries.push(`${trimmed.join(' ')} ${label}`);
  }
  queries.push(label);
  return [...new Set(queries)];
}

/**
 * The words that name the office's subject - a country, a company, a club.
 *
 * "president er speech niye ki khobor" names no country, and the office search
 * returned "President of the United States" for it, so the answer told a
 * Bangladesh-focused student about a president they never asked about. An
 * office article is used only when the question names the thing the office
 * belongs to.
 */
function officeSubjectTerms(query, label) {
  const labelTokens = label.toLowerCase().split(/\s+/);
  const officeWords = new Set(['pm', 'prime', 'minister', 'prodhanmontri', 'prodhan', 'montri', 'pradhanmantri']);
  return relevanceTerms(buildLiveQuery(query, 8)).filter(
    (term) =>
      !QUERY_NOISE.has(term) &&
      !officeWords.has(term) &&
      !labelTokens.includes(term) &&
      !termStems(term).some((stem) => labelTokens.includes(stem) || officeWords.has(stem)),
  );
}

/**
 * Strip the wiki markup around an infobox value.
 *
 * `incumbent = [[Tarique Rahman]]` is a link, a reference can follow the name,
 * and a party template can sit beside it. Only the plain name belongs in a
 * prompt, so links are unwrapped, templates and refs are removed and the
 * apostrophe markup is dropped.
 */
export function cleanWikiValue(value) {
  return decodeEntities(
    String(value ?? '')
      .replace(/<ref[\s\S]*?<\/ref>/gi, '')
      .replace(/\{\{[\s\S]*?\}\}/g, '')
      .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
      .replace(/\[\[([^\]]+)\]\]/g, '$1')
      .replace(/'''?/g, '')
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim(),
  );
}

/**
 * Pages that are reference material rather than reporting.
 *
 * A news index happily returns "Sheikh Hasina Wazed | Biography, Resignation..."
 * for "who is the PM of Bangladesh". A model that reads that title as a current
 * fact names the wrong prime minister - which is worse than saying it cannot
 * verify the name. These are dropped from the live context.
 */
const REFERENCE_TITLE = /(biography|disambiguation|encyclop|profile|team records|stats|full list|timeline|history of|wikipedia)/i;

const ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/** Decode the handful of entities that appear in RSS/Wikipedia text. */
export function decodeEntities(value) {
  return String(value ?? '')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&([a-z]+);/gi, (match, name) => ENTITIES[name.toLowerCase()] ?? match);
}

/** Strip markup, CDATA wrappers and decode entities, collapsed to one line. */
export function cleanText(value, maxChars = MAX_SNIPPET_CHARS) {
  // Google News escapes the HTML in a description ("&lt;a href=..."); stripping
  // tags before decoding left that markup in the prompt, where it wasted the
  // model's attention and leaked into the answer. Decode first, then strip.
  const text = decodeEntities(
    decodeEntities(String(value ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')).replace(
      /<[^>]+>/g,
      ' ',
    ),
  )
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > maxChars ? `${text.slice(0, maxChars - 1).trimEnd()}…` : text;
}

function firstTag(xml, tag) {
  const match = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(String(xml ?? ''));
  return match ? match[1] : '';
}

function toIsoDate(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

/**
 * Parse a Google News RSS feed into result records.
 *
 * Headlines arrive as "Headline - Publication"; the publication is already in
 * its own tag, so the suffix is removed to keep the label readable.
 */
export function parseNewsRss(xml, { max = 4 } = {}) {
  const items = String(xml ?? '').match(/<item>[\s\S]*?<\/item>/gi) ?? [];
  const results = [];
  for (const item of items) {
    const source = cleanText(firstTag(item, 'source'), 80) || null;
    let title = cleanText(firstTag(item, 'title'), 220);
    if (source && title.endsWith(` - ${source}`)) title = title.slice(0, -(source.length + 3)).trim();
    const url = cleanText(firstTag(item, 'link'), 600);
    if (!title || !/^https?:\/\//i.test(url)) continue;
    results.push({
      title,
      url,
      source,
      publishedAt: toIsoDate(firstTag(item, 'pubDate')),
      snippet: cleanText(firstTag(item, 'description')),
    });
    if (results.length >= max) break;
  }
  return results;
}

/** Parse Wikipedia's list=search response into result records. */
export function parseWikipediaSearch(json, { max = 4, lang = 'en' } = {}) {
  const rows = json?.query?.search;
  if (!Array.isArray(rows)) return [];
  const results = [];
  for (const row of rows) {
    const title = cleanText(row?.title, 160);
    if (!title) continue;
    results.push({
      title,
      url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/\s+/g, '_'))}`,
      source: 'Wikipedia',
      publishedAt: toIsoDate(row?.timestamp),
      snippet: cleanText(row?.snippet),
    });
    if (results.length >= max) break;
  }
  return results;
}

/**
 * Question filler that only lowers a live search's precision.
 *
 * "Bangladesh er PM er name ki bolo toh" fed to a news search matches any
 * headline containing "bolo"; the same question without its filler matches the
 * appointment it is actually about. Both scripts are handled because students
 * type both.
 */
const QUERY_NOISE = new Set([
  'ki', 'kii', 'kivabe', 'kivhabe', 'kibhabe', 'keno', 'kano', 'kemon', 'kotha', 'ktha',
  'bolo', 'bolun', 'dao', 'din', 'koro', 'kore', 'korte', 'korbo', 'hocche', 'hoyeche',
  'ache', 'achhe', 'aache', 'ekhon', 'akhon', 'aj', 'ajk', 'ajke', 'toh', 'ta', 'eta',
  'eita', 'er', 'amar', 'amake', 'amader', 'apni', 'tumi', 'please', 'plz', 'tell',
  'onek', 'dhore', 'dekhini', 'dekhi', 'janina', 'jani', 'update', 'ekhonkar',
  'ekhono', 'kothin', 'bhalo', 'valo', 'dorkar', 'lagbe', 'hobe', 'hoy', 'chilo',
  'vabe', 'vhabe', 'bhabe', 'hoi', 'holo', 'chole', 'bole', 'mone',
  'me', 'about', 'what', 'which', 'who', 'whom', 'ke', 'kaun', 'kake', 'is', 'are', 'was', 'were',
  'of', 'in', 'on', 'at', 'to', 'for', 'and', 'or', 'a', 'an', 'the', 'do', 'does', 'did',
  'explain', 'describe', 'say', 'give', 'now', 'today', 'current', 'currently',
  'how', 'much', 'many', 'cost', 'name', 'boltoh',
  'কি', 'কী', 'কেন', 'কিভাবে', 'কীভাবে', 'বলো', 'বলেন', 'দাও', 'দিন', 'করো', 'করে',
  'কর্তে', 'করব', 'হচ্ছে', 'হয়েছে', 'আছে', 'এখন', 'আজ', 'তাহলে', 'এটা', 'ওটা',
  'আমার', 'আমাকে', 'আমাদের', 'আপনি', 'তুমি', 'এবং', 'বা', 'একটা', 'একটি', 'কোন',
  'কত', 'কতটা', 'কতো', 'কতজন', 'কখন', 'কোথায়', 'সহজ', 'সহজে', 'বুঝাও', 'বুঝিয়ে',
  'একটু', 'জানতে', 'চাই', 'বলুন', 'হয়', 'যায়', 'দিকে', 'সম্পর্কে',
  'এই', 'যে', 'নাকি', 'মতন', 'আরও', 'বলতো', 'নাম', 'নামটা',
]);

/**
 * Query words too common to prove a result is about the question.
 *
 * A headline about Nepal and a headline about a measles outbreak both contain
 * \u201c\u09a6\u09c7\u09b6\u201d or \u201c\u0986\u09b0\u0993\u201d, so matching one of them made the lookup return unrelated news.
 * These words are ignored when deciding relevance; a distinctive word such as
 * a name, a place or \u201c\u09b8\u09cb\u09a8\u09be\u201d must still match.
 */
const GENERIC_QUERY_TERMS = new Set([
  'আরও', 'আর', 'দেশ', 'দেশে', 'দেশের', 'দেশটির', 'অবস্থা', 'অবস্থার', 'নাম',
  'বলতো', 'নাকি', 'মত', 'মতন', 'আমার', 'আমাদের', 'তোমার', 'তোমাদের', 'এই',
  'এখন', 'এখনকার', 'আজ', 'আজকে', 'খবর', 'খবরে', 'সময়', 'সময়ে', 'অনেক', 'খুব',
  'যে', 'হবে', 'হয়', 'হয়েছে', 'হচ্ছে', 'একটা', 'একটি', 'কিছু', 'সব', 'নতুন',
  'সর্বশেষ', 'চলতি',
  'update', 'news', 'latest', 'today', 'now', 'current', 'currently', 'state',
  'situation', 'country', 'name', 'tell', 'say', 'more', 'new', 'recent',
  'recently', 'thing', 'things',
]);

/** The terms that can actually prove a result is about the question. */
function relevanceWanted(terms) {
  const distinctive = terms.filter(
    (term) =>
      !GENERIC_QUERY_TERMS.has(term) &&
      !termStems(term).some((stem) => GENERIC_QUERY_TERMS.has(stem)),
  );
  // A question made only of generic words ("what is the news today") still
  // needs its lookup, so it falls back to all of its terms.
  return distinctive.length > 0 ? distinctive : terms;
}

/** Search terms a real headline should share with the question. */
export function buildLiveQuery(question, maxWords = 6) {
  const words = String(question ?? '')
    .replace(/[\u0964.,!?;:'"()\[\]{}<>/\\|@#$%^&*_+=~`]/g, ' ')
    .split(/\s+/)
    .map((word) => word.trim())
    .filter(Boolean)
    .filter((word) => !QUERY_NOISE.has(word.toLowerCase()))
    .filter((word) => (/[\u0980-\u09FF]/.test(word) ? word.length >= 2 : word.length >= 2));

  // A six-word query is precise enough for a search index and short enough that
  // every word still carries weight; a 30-word conversational question matches
  // any headline that happens to contain one of its words.
  const compact = words.slice(0, maxWords).join(' ');
  // A question made only of filler still deserves a lookup; fall back to it.
  return compact.length >= 3 ? compact : String(question ?? '').trim().slice(0, 120);
}

function relevanceTerms(query) {
  return String(query ?? '')
    .toLowerCase()
    .split(/\s+/)
    // \p{M} keeps Bangla vowel signs: without it "সোনার" became the
    // consonant skeleton "সনর", which matched no headline at all.
    .map((word) => word.replace(/[^\p{L}\p{N}\p{M}]/gu, ''))
    .filter((word) => word.length >= 3);
}

/**
 * The forms of one question word that a headline may use.
 *
 * Bangla inflects nouns, so "সোনার দাম" never matches a headline that says
 * "সোনা দাম বাড়লো" and the relevance filter threw away every real headline for
 * a Bangla question. The case suffixes are stripped so the stem matches, and a
 * long word is also compared on its first four characters.
 */
function termStems(term) {
  const stems = new Set([term]);
  if (/[\u0980-\u09FF]/.test(term)) {
    const stripped = term.replace(/(?:য়ের|ের|গুলো|গুলি|টার|টি|টা|কে|তে|তেই|য়ে|য়|ে|র)$/u, '');
    if (stripped.length >= 2) stems.add(stripped);
    if (term.length >= 5) stems.add(term.slice(0, 4));
  }
  return [...stems];
}

/**
 * A result that shares no distinctive term with the question is noise, not
 * context. `wanted` is passed in because it is the same for every result of one
 * query, and recomputing it for each headline only costs time.
 */
function isRelevant(result, wanted) {
  if (wanted.length === 0) return true;
  const haystack = `${result.title ?? ''} ${result.snippet ?? ''}`.toLowerCase();
  return wanted.some((term) => termStems(term).some((stem) => haystack.includes(stem)));
}

/**
 * Is the student asking for what happened just now?
 *
 * "Aaj ki khobor" and "what is the latest" need today's headlines. "Who is the
 * prime minister" needs the best match even if it is older. The distinction
 * decides whether the news feed is limited to the last day.
 */
export function wantsTodayNews(question) {
  return /(?:\btoday\b|\btonight\b|\blatest\b|\bbreaking\b|\bheadlines?\b|\bthis (?:morning|evening|afternoon)\b|\b(?:aaj|aj|ajk|aajk|ajke|aajke|ajker|aajker|khobor|kobor)\b|\u0986\u099c|\u0986\u099c\u0995\u09c7|\u0996\u09ac\u09b0|\u09b8\u09b0\u09cd\u09ac\u09b6\u09c7\u09b7|\u09b8\u09ac\u09b6\u09c7\u09b7)/i.test(
    String(question ?? ''),
  );
}

/** Bangla script in the query decides which Wikipedia/News edition is useful. */
function editionFor(query) {
  return /[\u0980-\u09FF]/.test(String(query ?? '')) ? 'bn' : 'en';
}

async function safeFetch(url, { as, timeoutMs, fetchImpl }) {
  try {
    const response = await fetchImpl(url, {
      headers: {
        accept: as === 'json' ? 'application/json' : 'application/rss+xml, application/xml, text/xml',
        'user-agent': USER_AGENT,
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return null;
    return as === 'json' ? await response.json() : await response.text();
  } catch {
    return null;
  }
}

export function createLiveWeb({ config, logger, fetchImpl = globalThis.fetch } = {}) {
  const settings = config?.live ?? {};
  const enabled = settings.enabled !== false && typeof fetchImpl === 'function';
  const timeoutMs = Number.isFinite(settings.timeoutMs) ? settings.timeoutMs : 5000;
  const maxResults = Number.isFinite(settings.maxResults) ? settings.maxResults : 4;

  function empty(reason) {
    return { used: false, reason, provider: null, retrievedAt: null, results: [] };
  }

  async function newsLookup(query, edition, limit, window = '') {
    if (limit <= 0) return [];
    const params = new URLSearchParams({
      q: `${String(query).slice(0, 180)}${window ? ` ${window}` : ''}`,
      hl: edition === 'bn' ? 'bn' : 'en-US',
      gl: edition === 'bn' ? 'BD' : 'US',
      ceid: edition === 'bn' ? 'BD:bn' : 'US:en',
    });
    const xml = await safeFetch(`${NEWS_ENDPOINT}?${params.toString()}`, {
      as: 'text',
      timeoutMs,
      fetchImpl,
    });
    if (!xml) return [];
    return parseNewsRss(xml, { max: limit }).filter((item) => !REFERENCE_TITLE.test(item.title));
  }

  /**
   * The office article for an office question, with its infobox incumbent.
   *
   * A news search answers what happened, not who holds an office now: "Bangladesh
   * e new PM k" returned months of stories about the previous prime minister and
   * no headline naming the current one. The office article's infobox does hold
   * the incumbent, and it is edited within hours of a change. Only a title that
   * names an office is accepted, so a search hit that happens to be a biography
   * can never be passed off as the current holder.
   */
  async function officeContext(query, edition, office) {
    if (!office) return null;
    // The office is named in the edition's own language: an English label fed to
    // the Bangla edition matched nothing, which is why a Bangla question fell
    // back to unrelated Bangla headlines.
    const label = edition === 'bn' ? office.bn : office.en;
    const titlePattern = edition === 'bn' ? BANGLA_OFFICE_TITLE : OFFICE_TITLE;
    // One article per subject: "President of the United States" is not an
    // answer to a question that never named the United States. Only a subject
    // word from the question may pick the article.
    const subjectTerms = officeSubjectTerms(query, label);
    if (subjectTerms.length === 0) return null;
    // `intitle:` keeps the search on office articles; without it the office page
    // never reached the top five results for a question with news words in it.
    let page = null;
    for (const search of officeSearchQueries(query, label)) {
      const rows = await wikiLookup(`${search} intitle:"${label}"`, edition, 5);
      page =
        rows.find((row) => {
          if (!titlePattern.test(row.title) || !row.title.includes(label)) return false;
          const title = row.title.toLowerCase();
          const titleWords = title.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
          return subjectTerms.some((term) =>
            termStems(term).some((stem) =>
              title.includes(stem) ||
              // "bangladesher" names the same country as "bangladesh" in the
              // article title; a possessive suffix must not hide the subject.
              titleWords.some(
                (word) =>
                  stem.length >= 4 &&
                  (stem.startsWith(word) || word.startsWith(stem)) &&
                  Math.min(stem.length, word.length) >= 4,
              ),
            ),
          );
        }) ?? null;
      if (page) break;
    }
    if (!page) return null;

    const params = new URLSearchParams({
      action: 'parse',
      page: page.title,
      prop: 'wikitext',
      section: '0',
      format: 'json',
      formatversion: '2',
    });
    const parsed = await safeFetch(`${WIKI_ENDPOINT.replace('{lang}', edition)}?${params.toString()}`, {
      as: 'json',
      timeoutMs,
      fetchImpl,
    });
    const wikitext = String(parsed?.parse?.wikitext ?? '');
    const incumbent = cleanWikiValue(/\|\s*incumbent\s*=\s*([^\n|]+)/i.exec(wikitext)?.[1]).slice(0, 120);

    const summary = await safeFetch(
      WIKI_SUMMARY_ENDPOINT.replace('{lang}', edition).replace(
        '{title}',
        encodeURIComponent(page.title.replace(/\s+/g, '_')),
      ),
      { as: 'json', timeoutMs, fetchImpl },
    );
    const extract = cleanText(summary?.extract, 480);
    if (!incumbent && !extract) return null;

    const lead = incumbent
      ? edition === 'bn'
        ? `বর্তমান ${label}: ${incumbent}।`
        : `Incumbent: ${incumbent}. This is the current holder named in the article's own infobox.`
      : '';

    return {
      title: page.title,
      url: summary?.content_urls?.desktop?.page ?? page.url,
      source: 'Wikipedia (office article)',
      // The article's last edit, not a publication date: it is the closest
      // honest timestamp an encyclopedia page has.
      publishedAt: toIsoDate(summary?.timestamp),
      snippet: [lead, extract].filter(Boolean).join(' '),
      // The one-fact summary a digest can state when the model does not.
      fact: incumbent
        ? edition === 'bn'
          ? `\u09ac\u09b0\u09cd\u09a4\u09ae\u09be\u09a8 ${label} ${incumbent}`
          : `The current ${label.toLowerCase()} is ${incumbent}`
        : null,
      // The plain name, so the orchestrator can check that the answer states it.
      incumbent: incumbent || null,
    };
  }

  async function wikiLookup(query, edition, limit) {
    if (limit <= 0) return [];
    const params = new URLSearchParams({
      action: 'query',
      format: 'json',
      list: 'search',
      srsearch: String(query).slice(0, 200),
      srlimit: String(limit),
      utf8: '1',
    });
    const json = await safeFetch(WIKI_ENDPOINT.replace('{lang}', edition) + `?${params.toString()}`, {
      as: 'json',
      timeoutMs,
      fetchImpl,
    });
    return json ? parseWikipediaSearch(json, { max: limit, lang: edition }) : [];
  }

  return {
    enabled,

    /**
     * Look up current context for one question.
     *
     * @param {{query:string, timeSensitive?:boolean}} input
     * @returns {Promise<{used:boolean, reason:string|null, provider:string|null, retrievedAt:string|null, results:object[]}>}
     */
    async search({ query, timeSensitive = false } = {}) {
      const text = String(query ?? '').replace(/\s+/g, ' ').trim();
      if (!enabled) return empty('disabled');
      if (text.length < 3) return empty('empty_query');

      const startedAt = Date.now();
      const edition = editionFor(text);
      const retrievedAt = new Date().toISOString();
      const todayNews = wantsTodayNews(text);

      /** Keep the distinct results that share a term with the query. */
      const collect = (results, query) => {
        const wanted = relevanceWanted(relevanceTerms(query));
        const seen = new Set();
        const unique = [];
        for (const result of results) {
          // Feeding "Iron Man finally suits up" to a question about a prime
          // minister reads as a wrong answer, so a headline with no shared word
          // with the question is dropped rather than passed to the model.
          // The office article already passed its own subject check, and its
          // title uses the plain country name ("Bangladesh") where the question
          // used a possessive ("bangladesher"), so it must not be dropped here.
          const officeArticle = result.source === 'Wikipedia (office article)';
          if (!officeArticle && !isRelevant(result, wanted)) continue;
          const key = result.title.toLowerCase().slice(0, 90);
          if (seen.has(key)) continue;
          seen.add(key);
          unique.push(result);
          if (unique.length >= maxResults) break;
        }
        return unique;
      };

      // News headlines settle "what is happening now"; Wikipedia settles "what
      // is this". A current-affairs question needs both, so they run together
      // rather than adding two round trips to the answer time.
      // A Bangla question often names its topic in English ("photosynthesis
      // \u0995\u09c0?", "OpenAI CEO \u0995\u09c7?"), and the Bangla edition then has nothing.
      // The English edition is the second try rather than a dead end; it is only
      // consulted after the matching edition returns no results.
      const editions = edition === 'bn' ? ['bn', 'en'] : ['en'];

      const lookup = async (query, lookupEdition) => {
        try {
          if (timeSensitive) {
            // For "what happened today", only dated headlines are an answer. An
            // encyclopedia page written years ago, cited as this morning's news,
            // is exactly the confident wrong answer this app must never give, so
            // a current-affairs question never falls back to Wikipedia.
            //
            // "What is the big news today" wants this morning; "who is the PM"
            // wants the best match even if it is months old. So the news window
            // is widened only until something is found, and every result keeps
            // its publication date for the answer to state.
            const windows = todayNews ? ['when:1d', 'when:7d', ''] : [''];
            let news = [];
            for (const window of windows) {
              news = await newsLookup(query, lookupEdition, maxResults * 2, window);
              if (news.length > 0) break;
            }
            // Who holds an office is a fact about the office, and the office
            // article states it even when no recent headline does. It is the
            // whole answer only for a who-question: news headlines about the
            // same country name other people, and mixing them in is what let an
            // "Israel's new PM" story into a question about Bangladesh.
            //
            // For every other office question ("what did the president say
            // today") the reporting is the answer, so the article is used only
            // when no headline was found at all.
            const office = await officeContext(query, lookupEdition, officeFor(text));
            if (office && asksWhoHoldsOffice(text)) return [office];
            return news.length > 0 ? news : office ? [office] : news;
          }
          return await wikiLookup(query, lookupEdition, maxResults);
        } catch (err) {
          logger?.warn('live web lookup failed', { message: err?.message ?? 'unknown' });
          return null;
        }
      };

      // A long conversational question ("onek din dhore news dekhini, current
      // update dao") makes a poor search query, and its extra words can filter
      // out every real headline. Try the content words first, then only the
      // three most important ones, and give up only after both.
      // "photosynthesis \u0995\u09c0? \u09b8\u09b9\u099c \u0995\u09b0\u09c7 \u09ac\u09c1\u099d\u09be\u0993" is a Bangla question that names an
      // English topic; the full mixed-script query matches nothing in either
      // edition, while the English term alone finds the article.
      // Punctuation is stripped before the word test: "Bangladesh?" failed
      // it, so the country was dropped and "Who is the prime minister of
      // Bangladesh?" was looked up as "the prime minister" - which returned
      // the UK office article for a question about Bangladesh.
      const latinOnly = String(text)
        .replace(/[.,!?;:'"()\[\]{}]/g, ' ')
        .split(/\s+/)
        .filter((word) => /^[A-Za-z][A-Za-z0-9'.-]*$/.test(word) && !QUERY_NOISE.has(word.toLowerCase()))
        .join(' ');
      const candidates = latinOnly.length >= 3 && latinOnly !== text ? [latinOnly] : [];

      let unique = [];
      for (const width of [6, 3]) {
        const query = buildLiveQuery(text, width);
        if (!candidates.includes(query)) candidates.push(query);
      }

      for (const query of candidates) {
        for (const lookupEdition of editions) {
          const results = await lookup(query, lookupEdition);
          if (results === null) return empty('lookup_failed');
          unique = collect(results, query);
          if (unique.length > 0) break;
        }
        if (unique.length > 0) break;
      }

      if (unique.length === 0) return empty('no_results');

      logger?.info('live web context retrieved', {
        results: unique.length,
        timeSensitive,
        edition,
        ms: Date.now() - startedAt,
      });

      return {
        used: true,
        reason: null,
        provider: [...new Set(unique.map((result) => result.source).filter(Boolean))].join(', ') || 'Live web',
        retrievedAt,
        results: unique.map((result, index) => ({ id: `W${index + 1}`, ...result })),
      };
    },
  };
}

export default createLiveWeb;

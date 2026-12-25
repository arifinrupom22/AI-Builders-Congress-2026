/**
 * Live web context for the AI Teacher.
 *
 * These tests pin the behaviour that makes a "realtime" answer honest:
 *   - the dated excerpts reach the prompt with their links,
 *   - a current-affairs answer that HAS live results no longer carries the
 *     "information may be out of date" warning,
 *   - every failure (disabled, blocked host, empty feed) degrades to the old
 *     caveat instead of breaking the answer,
 *   - the feed parsers keep the source and the publication date.
 *
 * No test touches the network: the lookup is either disabled or given a stub.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTeacher } from '../src/ai/teacher.js';
import { buildLiveWebBlock } from '../src/ai/prompts.js';
import { buildLiveQuery, createLiveWeb, parseNewsRss, parseWikipediaSearch, wantsTodayNews } from '../src/ai/live.js';
import { detectSmallTalk, isBiographyQuestion, isTimeSensitive } from '../src/ai/instructions.js';
import { normaliseAnswerFormat } from '../src/ai/prompts.js';

const passage = {
  passageId: 'p1',
  materialId: 'm1',
  documentName: 'algorithm.pdf',
  pageNumber: 3,
  heading: 'Algorithm basics',
  text: 'An algorithm is a finite sequence of instructions that solves a specific problem.',
  score: 0.9,
  matchedTerms: ['algorithm'],
};

function stubRetrieval() {
  return {
    async search({ query }) {
      const supported = /algorithm/i.test(query);
      return {
        results: supported ? [passage] : [],
        queryTerms: query.split(/\s+/).filter(Boolean),
        unknownTerms: supported ? [] : ['lockdown'],
        knownTerms: supported ? 1 : 0,
        vocabularyOk: supported,
        reason: supported ? null : 'too_many_unknown_terms',
        candidates: [],
        documentsSearched: 1,
        hasMaterials: true,
        searchedMaterialIds: ['m1'],
        minScore: 0.35,
        topK: 4,
        supported,
      };
    },
    async allPassages() {
      return [passage];
    },
    async listMaterials() {
      return [{ id: 'm1', name: 'algorithm.pdf', status: 'ready' }];
    },
  };
}

const liveResult = {
  used: true,
  provider: 'The Daily Star',
  retrievedAt: '2026-12-07T09:00:00.000Z',
  results: [
    {
      id: 'W1',
      title: 'Bangladesh announces a new public holiday',
      url: 'https://example.com/story',
      source: 'The Daily Star',
      publishedAt: '2026-12-07T06:00:00.000Z',
      snippet: 'The government announced the holiday on Sunday morning.',
    },
  ],
};

function makeTeacher({ liveWeb = null } = {}) {
  const calls = [];
  const provider = {
    id: 'stub',
    label: 'Stub',
    model: 'stub-1',
    async chat({ messages }) {
      calls.push(messages);
      return {
        content:
          '**Short answer** A holiday was announced today [W1].\n\n**How it works** The government published the notice this morning [W1].\n\n**Example** Offices are closed.\n\n**Remember** Check the linked report.',
        providerId: 'stub',
      };
    },
  };
  const teacher = createTeacher({
    retrieval: stubRetrieval(),
    provider,
    config: { retrieval: { contextChars: 6000 } },
    logger: { info() {}, warn() {}, debug() {} },
    liveWeb,
  });
  return { teacher, calls };
}

test('a current-affairs answer uses live results, cites them and drops the stale caveat', async () => {
  const { teacher, calls } = makeTeacher({ liveWeb: { search: async () => liveResult } });
  const result = await teacher.answer({ learnerId: 'local', question: 'Ajk ki chuti ache?', scope: 'general' });

  assert.equal(result.kind, 'general');
  assert.equal(result.live?.used, true);
  assert.equal(result.live.results[0].id, 'W1');
  assert.equal(result.live.results[0].url, 'https://example.com/story');
  assert.ok(
    !result.warnings.some((warning) => warning.code === 'time_sensitive_unverified'),
    'live results make the "may be out of date" warning false',
  );
  assert.match(result.provenance, /live web result/i);

  const prompt = calls[0][1].content;
  assert.match(prompt, /LIVE WEB RESULTS/);
  assert.match(prompt, /\[W1\] Bangladesh announces/);
  assert.match(prompt, /published 2026-12-07T06:00:00.000Z/);
  assert.match(prompt, /THESE LIVE RESULTS OVERRIDE/);
  assert.doesNotMatch(prompt, /you do NOT know today's news/);
});

test('when the live lookup finds nothing the honest caveat is kept', async () => {
  const { teacher } = makeTeacher({ liveWeb: { search: async () => ({ used: false, results: [] }) } });
  const result = await teacher.answer({ learnerId: 'local', question: 'Ajk ki chuti ache?', scope: 'general' });

  assert.equal(result.kind, 'general');
  assert.equal(result.live, null);
  assert.ok(result.warnings.some((warning) => warning.code === 'time_sensitive_unverified'));
});

test('a live lookup that throws never fails the answer', async () => {
  const { teacher } = makeTeacher({
    liveWeb: {
      async search() {
        throw new Error('network down');
      },
    },
  });
  const result = await teacher.answer({ learnerId: 'local', question: 'Ajk ki chuti ache?', scope: 'general' });
  assert.equal(result.kind, 'general');
  assert.equal(result.live, null);
});

test('a broken fetch degrades to "no results" instead of throwing', async () => {
  const live = createLiveWeb({
    config: { live: { enabled: true, timeoutMs: 1000, maxResults: 3 } },
    logger: { info() {}, warn() {} },
    fetchImpl: async () => {
      throw new Error('host blocked');
    },
  });
  const result = await live.search({ query: 'today news', timeSensitive: true });
  assert.equal(result.used, false);
  assert.deepEqual(result.results, []);
});

test('LIVE_WEB=off makes no request at all', async () => {
  let called = 0;
  const live = createLiveWeb({
    config: { live: { enabled: false } },
    logger: { info() {}, warn() {} },
    fetchImpl: async () => {
      called += 1;
      throw new Error('must not be called');
    },
  });
  const result = await live.search({ query: 'today news', timeSensitive: true });
  assert.equal(result.used, false);
  assert.equal(called, 0);
});

test('the news parser keeps the source, the date and a clean headline', () => {
  const xml = `<?xml version="1.0"?><rss><channel><item>
    <title>Budget approved for the new term - The Daily Star</title>
    <link>https://example.com/budget</link>
    <pubDate>Sun, 07 Dec 2026 06:00:00 GMT</pubDate>
    <source url="https://example.com">The Daily Star</source>
    <description><![CDATA[<a href="x">The budget</a> was approved.]]></description>
  </item></channel></rss>`;

  const [item] = parseNewsRss(xml, { max: 3 });
  assert.equal(item.title, 'Budget approved for the new term');
  assert.equal(item.source, 'The Daily Star');
  assert.equal(item.url, 'https://example.com/budget');
  assert.equal(item.publishedAt, '2026-12-07T06:00:00.000Z');
  assert.equal(item.snippet, 'The budget was approved.');
});

test('the Wikipedia parser links the article it cites', () => {
  const json = {
    query: {
      search: [
        {
          title: 'Photosynthesis',
          snippet: '<span class="searchmatch">Photosynthesis</span> is the process used by plants.',
          timestamp: '2026-11-01T00:00:00Z',
        },
      ],
    },
  };
  const [item] = parseWikipediaSearch(json, { max: 2, lang: 'en' });
  assert.equal(item.url, 'https://en.wikipedia.org/wiki/Photosynthesis');
  assert.equal(item.snippet, 'Photosynthesis is the process used by plants.');
});

test('the live search asks with the content words, not the question filler', () => {
  const query = buildLiveQuery('Bangladesh er PM er name ki bolo toh');
  assert.match(query, /Bangladesh/i);
  assert.match(query, /PM/i);
  assert.doesNotMatch(query, /\bbolo\b/i);
  // A question made only of filler still produces something to search for.
  assert.ok(buildLiveQuery('ki bolo').length > 0);
});

test('a headline that shares no word with the question is dropped', async () => {
  const xml = `<rss><channel>
    <item><title>Bangladesh president appoints new prime minister - Daily Star</title><link>https://example.com/pm</link><pubDate>Sun, 07 Dec 2026 06:00:00 GMT</pubDate><source>Daily Star</source><description>The new prime minister was sworn in.</description></item>
    <item><title>Iron Man finally suits up for 2027</title><link>https://example.com/ironman</link><pubDate>Sun, 07 Dec 2026 07:00:00 GMT</pubDate><source>Film Weekly</source><description>A film sequel.</description></item>
  </channel></rss>`;
  const requested = [];
  const live = createLiveWeb({
    config: { live: { enabled: true, timeoutMs: 1000, maxResults: 4 } },
    logger: { info() {}, warn() {} },
    fetchImpl: async (url) => {
      requested.push(url);
      if (url.includes('news.google.com')) return { ok: true, text: async () => xml };
      return { ok: true, json: async () => ({ query: { search: [] } }) };
    },
  });

  const result = await live.search({ query: 'Bangladesh er PM er name ki bolo toh', timeSensitive: true });
  assert.equal(result.used, true);
  assert.equal(result.results.length, 1);
  assert.match(result.results[0].title, /prime minister/i);
  assert.doesNotMatch(decodeURIComponent(requested[0]), /bolo/i);
});

test('a Bangla-script current-affairs question counts as time-sensitive', () => {
  for (const question of [
    '\u0986\u099c \u09ac\u09be\u0982\u09b2\u09be\u09a6\u09c7\u09b6\u09c7 \u0995\u09c0 \u09ac\u09dc \u0996\u09ac\u09b0 \u09b9\u09af\u09bc\u09c7\u099b\u09c7?',
    '\u098f\u0996\u09a8 \u09aa\u09cd\u09b0\u09a7\u09be\u09a8\u09ae\u09a8\u09cd\u09a4\u09cd\u09b0\u09c0 \u0995\u09c7',
    '\u0986\u099c\u0995\u09c7\u09b0 \u0986\u09ac\u09b9\u09be\u0993\u09af\u09bc\u09be \u0995\u09c7\u09ae\u09a8',
  ]) {
    assert.equal(isTimeSensitive(question), true, question);
  }
  assert.equal(isTimeSensitive('\u09b8\u09be\u09b2\u09cb\u0995\u09b8\u0982\u09b6\u09cd\u09b2\u09c7\u09b7\u09a3 \u0995\u09c0'), false);
});

test('a "what happened today" question is narrowed to the last day', async () => {
  for (const question of ['aaj ki khobor', 'what is the latest news', 'আজ কী বড় খবর']) {
    assert.equal(wantsTodayNews(question), true, question);
  }
  assert.equal(wantsTodayNews('Bangladesh er ekhonkar PM ke?'), false);
  assert.equal(wantsTodayNews('photosynthesis ki vabe hoy'), false);
});

test('a current-affairs lookup prefers dated headlines over encyclopedia pages', async () => {
  let wikiCalls = 0;
  const xml = `<rss><channel><item><title>Bangladesh budget passed - Daily Star</title><link>https://example.com/budget</link><pubDate>Sun, 07 Dec 2026 06:00:00 GMT</pubDate><source>Daily Star</source><description>The budget was passed.</description></item></channel></rss>`;
  const live = createLiveWeb({
    config: { live: { enabled: true, timeoutMs: 1000, maxResults: 4 } },
    logger: { info() {}, warn() {} },
    fetchImpl: async (url) => {
      if (url.includes('news.google.com')) return { ok: true, text: async () => xml };
      wikiCalls += 1;
      return { ok: true, json: async () => ({ query: { search: [] } }) };
    },
  });

  const result = await live.search({ query: 'Bangladesh budget news today', timeSensitive: true });
  assert.equal(result.used, true);
  assert.equal(wikiCalls, 0);
  assert.doesNotMatch(result.provider, /Wikipedia/);
});

test('an encyclopedia or biography page is never passed off as current news', async () => {
  const xml = `<rss><channel>
    <item><title>Sheikh Hasina Wazed | Biography, Resignation &amp; Facts</title><link>https://example.com/bio</link><pubDate>Sun, 07 Dec 2026 06:00:00 GMT</pubDate><source>Britannica</source><description>A reference entry.</description></item>
    <item><title>New Bangladesh prime minister sworn in - Daily Star</title><link>https://example.com/pm</link><pubDate>Sun, 07 Dec 2026 07:00:00 GMT</pubDate><source>Daily Star</source><description>The new prime minister took office.</description></item>
  </channel></rss>`;
  const live = createLiveWeb({
    config: { live: { enabled: true, timeoutMs: 1000, maxResults: 4 } },
    logger: { info() {}, warn() {} },
    fetchImpl: async (url) => {
      if (url.includes('news.google.com')) return { ok: true, text: async () => xml };
      return { ok: true, json: async () => ({ query: { search: [] } }) };
    },
  });

  const result = await live.search({ query: 'Bangladesh prime minister news', timeSensitive: true });
  assert.equal(result.used, true);
  assert.equal(result.results.length, 1);
  assert.match(result.results[0].title, /prime minister sworn in/i);
});

test('full-width citation brackets are normalised so the chip still renders', () => {
  const formatted = normaliseAnswerFormat('A new PM took office \u3010W2\u3011 today.', 'en');
  assert.match(formatted, /\[W2\]/);
  assert.doesNotMatch(formatted, /\u3010|\u3011/);
});

test('a model that ignores the live results is replaced by a sourced digest', async () => {
  // The whole point of the lookup is that the student gets the current fact.
  // A model that answers from memory must not turn a settled question into a
  // stale one, so the answer falls back to the headlines themselves.
  const provider = {
    id: 'stub',
    label: 'Stub',
    model: 'stub-1',
    async chat() {
      return { content: 'I cannot verify who currently holds that office.', providerId: 'stub' };
    },
  };
  const teacher = createTeacher({
    retrieval: stubRetrieval(),
    provider,
    config: { retrieval: { contextChars: 6000 } },
    logger: { info() {}, warn() {}, debug() {} },
    liveWeb: { search: async () => liveResult },
  });

  const result = await teacher.answer({ learnerId: 'local', question: 'Who is the new PM of Bangladesh?', scope: 'general' });
  assert.equal(result.kind, 'general');
  assert.match(result.answer, /Bangladesh announces a new public holiday/);
  assert.match(result.answer, /\[W1\]/);
  assert.ok(result.warnings.some((warning) => warning.code === 'live_digest_used'));
  assert.match(result.provenance, /built directly from/i);
});

test('a provider failure still returns the live fact instead of a busy notice', async () => {
  const provider = {
    id: 'stub',
    label: 'Stub',
    model: 'stub-1',
    async chat() {
      throw new Error('rate limited');
    },
  };
  const teacher = createTeacher({
    retrieval: stubRetrieval(),
    provider,
    config: { retrieval: { contextChars: 6000 } },
    logger: { info() {}, warn() {}, debug() {} },
    liveWeb: { search: async () => liveResult },
  });

  const result = await teacher.answer({ learnerId: 'local', question: 'Who is the new PM of Bangladesh?', scope: 'general' });
  assert.equal(result.kind, 'general');
  assert.match(result.answer, /Bangladesh announces a new public holiday/);
  assert.ok(result.warnings.some((warning) => warning.code === 'live_digest_used'));
});

test('the live block is empty when there is nothing live to show', () => {
  assert.equal(buildLiveWebBlock(null), '');
  assert.equal(buildLiveWebBlock({ results: [] }), '');
});

test('a Bangla question matches an inflected headline word', async () => {
  // Bangla inflects nouns: the question asks about "সোনার দাম" and the
  // headline says "সোনা দাম". Requiring the exact word dropped every real
  // headline for a Bangla question, so the lookup reported no results.
  const xml = `<rss><channel><item><title>\u09b8\u09cb\u09a8\u09be \u09a6\u09be\u09ae \u0986\u099c \u09ac\u09be\u09dc\u09b2\u09cb</title><link>https://example.com/gold</link><pubDate>Sun, 07 Dec 2026 06:00:00 GMT</pubDate><source>Prothom Alo</source><description>\u09ac\u09be\u099c\u09be\u09b0\u09c7 \u09b8\u09cb\u09a8\u09be\u09b0 \u09a6\u09be\u09ae \u09ac\u09c7\u09dc\u09c7\u099b\u09c7\u0964</description></item></channel></rss>`;
  const live = createLiveWeb({
    config: { live: { enabled: true, timeoutMs: 1000, maxResults: 4 } },
    logger: { info() {}, warn() {} },
    fetchImpl: async (url) => {
      if (url.includes('news.google.com')) return { ok: true, text: async () => xml };
      return { ok: true, json: async () => ({ query: { search: [] } }) };
    },
  });

  const result = await live.search({ query: '\u0986\u099c \u09b8\u09cb\u09a8\u09be\u09b0 \u09a6\u09be\u09ae \u0995\u09a4?', timeSensitive: true });
  assert.equal(result.used, true);
  assert.equal(result.results.length, 1);
  assert.match(result.results[0].title, /\u09b8\u09cb\u09a8\u09be/);
});

test('a Bangla office question finds the office article and names the incumbent', async () => {
  const incumbent = '\u09a4\u09be\u09b0\u09c7\u0995 \u09b0\u09b9\u09ae\u09be\u09a8';
  const requested = [];
  const live = createLiveWeb({
    config: { live: { enabled: true, timeoutMs: 1000, maxResults: 4 } },
    logger: { info() {}, warn() {} },
    fetchImpl: async (url) => {
      requested.push(url);
      if (url.includes('news.google.com')) return { ok: true, text: async () => '<rss><channel></channel></rss>' };
      if (url.includes('action=parse')) {
        return { ok: true, json: async () => ({ parse: { wikitext: `|incumbent= [[${incumbent}]]` } }) };
      }
      if (url.includes('/api/rest_v1/page/summary/')) {
        return {
          ok: true,
          json: async () => ({
            extract: 'The prime minister heads the government of Bangladesh.',
            timestamp: '2026-11-28T05:26:28Z',
            content_urls: { desktop: { page: 'https://bn.wikipedia.org/wiki/office' } },
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          query: {
            search: [
              {
                title: '\u09ac\u09be\u0982\u09b2\u09be\u09a6\u09c7\u09b6\u09c7\u09b0 \u09aa\u09cd\u09b0\u09a7\u09be\u09a8\u09ae\u09a8\u09cd\u09a4\u09cd\u09b0\u09c0',
                snippet: '\u09ac\u09b0\u09cd\u09a4\u09ae\u09be\u09a8 \u09aa\u09cd\u09b0\u09a7\u09be\u09a8\u09ae\u09a8\u09cd\u09a4\u09cd\u09b0\u09c0',
                timestamp: '2026-11-28T05:26:28Z',
              },
            ],
          },
        }),
      };
    },
  });

  const result = await live.search({
    query: '\u09ac\u09b2\u09a4\u09cb, \u098f\u0996\u09a8 \u09ac\u09be\u0982\u09b2\u09be\u09a6\u09c7\u09b6\u09c7\u09b0 \u09aa\u09cd\u09b0\u09a7\u09be\u09a8\u09ae\u09a8\u09cd\u09a4\u09cd\u09b0\u09c0\u09b0 \u09a8\u09be\u09ae \u0995\u09c0?',
    timeSensitive: true,
  });
  assert.equal(result.used, true);
  assert.equal(result.results.length, 1);
  assert.equal(result.results[0].incumbent, incumbent);
  assert.match(result.results[0].fact, new RegExp(incumbent));
});

test('an office answer that hedges is replaced by the sourced incumbent name', async () => {
  const incumbent = 'Tarique Rahman';
  const liveWeb = {
    search: async () => ({
      used: true,
      provider: 'Wikipedia (office article)',
      retrievedAt: '2026-12-13T10:00:00.000Z',
      results: [
        {
          id: 'W1',
          title: 'Prime Minister of Bangladesh',
          url: 'https://en.wikipedia.org/wiki/Prime_Minister_of_Bangladesh',
          source: 'Wikipedia (office article)',
          publishedAt: '2026-11-28T05:26:28.000Z',
          snippet: `Incumbent: ${incumbent}.`,
          fact: `The current prime minister is ${incumbent}`,
          incumbent,
        },
      ],
    }),
  };
  const provider = {
    id: 'stub',
    label: 'Stub',
    model: 'stub-1',
    async chat() {
      return { content: 'I cannot verify who currently holds that office.', providerId: 'stub' };
    },
  };
  const teacher = createTeacher({
    retrieval: stubRetrieval(),
    provider,
    config: { retrieval: { contextChars: 6000 } },
    logger: { info() {}, warn() {}, debug() {} },
    liveWeb,
  });

  const result = await teacher.answer({
    learnerId: 'local',
    question: 'Who is the prime minister of Bangladesh now?',
    scope: 'general',
  });
  assert.equal(result.kind, 'general');
  assert.match(result.answer, new RegExp(incumbent));
  assert.match(result.answer, /\[W1\]/);
  // The hedge is replaced either by the live-results digest (it cited nothing)
  // or by the office check (it omitted the name). Both state the real fact.
  assert.ok(
    result.warnings.some((warning) =>
      ['live_office_fact_used', 'live_digest_used'].includes(warning.code),
    ),
  );
});

test('a generic shared word does not make an unrelated headline relevant', async () => {
  const xml = `<rss><channel>
    <item><title>\u09b8\u09ae\u09be\u099c \u0986\u09b0\u0993 \u0996\u09be\u09b0\u09be\u09aa\u09c7\u09b0 \u09a6\u09bf\u0995\u09c7 \u09af\u09be\u099a\u09cd\u099b\u09c7</title><link>https://example.com/a</link><pubDate>Sun, 07 Dec 2026 06:00:00 GMT</pubDate><source>Patrika</source><description>\u09b8\u09be\u09a7\u09be\u09b0\u09a3 \u0996\u09ac\u09b0\u0964</description></item>
    <item><title>\u09b6\u09c7\u0996 \u09b9\u09be\u09b8\u09bf\u09a8\u09be 16 \u09a4\u09be\u09b0\u09bf\u0996\u09c7 \u09a6\u09c7\u09b6\u09c7 \u09ab\u09bf\u09b0\u09a4\u09c7 \u09aa\u09be\u09b0\u09c7\u09a8</title><link>https://example.com/b</link><pubDate>Sun, 07 Dec 2026 07:00:00 GMT</pubDate><source>BBC</source><description>\u09b6\u09c7\u0996 \u09b9\u09be\u09b8\u09bf\u09a8\u09be\u09b0 \u09ab\u09c7\u09b0\u09be\u09b0 \u0996\u09ac\u09b0\u0964</description></item>
  </channel></rss>`;
  const live = createLiveWeb({
    config: { live: { enabled: true, timeoutMs: 1000, maxResults: 4 } },
    logger: { info() {}, warn() {} },
    fetchImpl: async (url) => {
      if (url.includes('news.google.com')) return { ok: true, text: async () => xml };
      return { ok: true, json: async () => ({ query: { search: [] } }) };
    },
  });

  const result = await live.search({
    query: '\u0986\u099c \u09b6\u09c7\u0996 \u09b9\u09be\u09b8\u09bf\u09a8\u09be \u09a6\u09c7\u09b6\u09c7 \u09ab\u09bf\u09b0\u09ac\u09c7\u09a8?',
    timeSensitive: true,
  });
  assert.equal(result.used, true);
  assert.equal(result.results.length, 1);
  assert.match(result.results[0].title, /\u09b9\u09be\u09b8\u09bf\u09a8\u09be/);
});

test('a Bangla greeting with the tutor name is conversation, not a study question', () => {
  assert.equal(detectSmallTalk('\u09b9\u09cd\u09af\u09be\u09b2\u09cb \u098f\u0986\u0987\u0964'), 'greeting');
  assert.equal(detectSmallTalk('hello AI'), 'greeting');
});

test('a Bangla question with an English topic falls back to the English edition', async () => {
  // "photosynthesis \u0995\u09c0?" asks in Bangla about an English term, and the
  // Bangla Wikipedia has no article for it. The English edition is the useful
  // second try, not a dead end.
  const live = createLiveWeb({
    config: { live: { enabled: true, timeoutMs: 1000, maxResults: 4 } },
    logger: { info() {}, warn() {} },
    fetchImpl: async (url) => {
      if (url.includes('news.google.com')) return { ok: true, text: async () => '<rss><channel></channel></rss>' };
      if (url.includes('bn.wikipedia.org')) return { ok: true, json: async () => ({ query: { search: [] } }) };
      return {
        ok: true,
        json: async () => ({
          query: { search: [{ title: 'Photosynthesis', snippet: 'Process used by plants to make food from light' }] },
        }),
      };
    },
  });

  const result = await live.search({ query: 'photosynthesis \u0995\u09c0?', timeSensitive: false });
  assert.equal(result.used, true);
  assert.match(result.results[0].title, /Photosynthesis/);
  assert.match(result.results[0].url, /en\.wikipedia\.org/);
});

test('a clock time is not an office, so no office article is fetched', async () => {
  // "9 pm er class kobe" contains "pm". The office article for the prime
  // minister was fetched for it and its infobox was pushed into the answer.
  const requested = [];
  const live = createLiveWeb({
    config: { live: { enabled: true, timeoutMs: 1000, maxResults: 4 } },
    logger: { info() {}, warn() {} },
    fetchImpl: async (url) => {
      requested.push(url);
      if (url.includes('news.google.com')) {
        return {
          ok: true,
          text: async () =>
            '<rss><channel><item><title>Class schedule for tonight - Campus Times</title><link>https://example.com/class</link><pubDate>Sun, 13 Dec 2026 06:00:00 GMT</pubDate><source>Campus Times</source><description>The class starts at nine.</description></item></channel></rss>',
        };
      }
      return { ok: true, json: async () => ({ query: { search: [] } }) };
    },
  });

  assert.equal(isTimeSensitive('9 pm er class kobe?'), false, 'a clock time is not current affairs');
  const result = await live.search({ query: '9 pm er class kobe?', timeSensitive: true });
  assert.equal(result.used, true);
  assert.match(result.results[0].title, /Class schedule/);
  assert.equal(
    requested.some((url) => url.includes('action=parse')),
    false,
    'a time must not trigger the office article',
  );
});

test('a question about what an office-holder did keeps the reporting', async () => {
  // "What did the president say today" is a news question. The office article
  // replaced that reporting with the same infobox used for "who is president".
  const requested = [];
  const live = createLiveWeb({
    config: { live: { enabled: true, timeoutMs: 1000, maxResults: 4 } },
    logger: { info() {}, warn() {} },
    fetchImpl: async (url) => {
      requested.push(url);
      if (url.includes('news.google.com')) {
        return {
          ok: true,
          text: async () =>
            '<rss><channel><item><title>President speech draws thousands - Daily Star</title><link>https://example.com/speech</link><pubDate>Sun, 13 Dec 2026 06:00:00 GMT</pubDate><source>Daily Star</source><description>The president spoke in Dhaka.</description></item></channel></rss>',
        };
      }
      if (url.includes('action=parse')) {
        return { ok: true, json: async () => ({ parse: { wikitext: '|incumbent= Someone Else' } }) };
      }
      if (url.includes('/api/rest_v1/page/summary/')) {
        return {
          ok: true,
          json: async () => ({
            extract: 'The president is the head of state.',
            timestamp: '2026-11-28T05:26:28Z',
            content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/President' } },
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          query: {
            search: [
              { title: 'President of Bangladesh', snippet: 'Head of state', timestamp: '2026-11-28T05:26:28Z' },
            ],
          },
        }),
      };
    },
  });

  const result = await live.search({ query: 'president speech niye ki khobor', timeSensitive: true });
  assert.equal(result.used, true);
  assert.match(result.results[0].title, /President speech/);
  assert.equal(
    result.results.some((row) => row.incumbent),
    false,
    'the infobox must not replace the reporting the student asked for',
  );
});

test('an office article for a country the question never named is rejected', async () => {
  // "president er speech niye ki khobor" names no country. The office search
  // returned "President of the United States", and the answer told a
  // Bangladesh-focused student about a president they never asked about.
  const requested = [];
  const live = createLiveWeb({
    config: { live: { enabled: true, timeoutMs: 1000, maxResults: 4 } },
    logger: { info() {}, warn() {} },
    fetchImpl: async (url) => {
      requested.push(url);
      if (url.includes('news.google.com')) return { ok: true, text: async () => '<rss><channel></channel></rss>' };
      if (url.includes('action=parse')) {
        return { ok: true, json: async () => ({ parse: { wikitext: '|incumbent= Donald Trump' } }) };
      }
      if (url.includes('/api/rest_v1/page/summary/')) {
        return {
          ok: true,
          json: async () => ({
            extract: 'The president of the United States is the head of state.',
            timestamp: '2026-12-11T05:26:28Z',
            content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/President_of_the_United_States' } },
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          query: { search: [{ title: 'President of the United States', snippet: 'Head of state' }] },
        }),
      };
    },
  });

  const result = await live.search({ query: 'president er speech niye ki khobor aj?', timeSensitive: true });
  assert.equal(result.used, false, 'an unrelated country must not supply the answer');
  assert.equal(result.results.length, 0);
  assert.equal(requested.some((url) => url.includes('action=parse')), false);
});

test('a question ending in "?" keeps the country in the office lookup', async () => {
  // "Who is the current prime minister of Bangladesh?" lost "Bangladesh?" from
  // the query (punctuation failed the word test) and the UK office article was
  // returned for a question about Bangladesh.
  const requested = [];
  const live = createLiveWeb({
    config: { live: { enabled: true, timeoutMs: 1000, maxResults: 4 } },
    logger: { info() {}, warn() {} },
    fetchImpl: async (url) => {
      const decoded = decodeURIComponent(String(url));
      requested.push(decoded);
      if (url.includes('news.google.com')) return { ok: true, text: async () => '<rss><channel></channel></rss>' };
      if (url.includes('action=parse')) {
        const page = /[?&]page=([^&]+)/.exec(decoded)?.[1] ?? '';
        return {
          ok: true,
          json: async () => ({
            parse: { wikitext: page.includes('Bangladesh') ? '|incumbent= Tarique Rahman' : '|incumbent= Andy Burnham' },
          }),
        };
      }
      if (url.includes('/api/rest_v1/page/summary/')) {
        return {
          ok: true,
          json: async () => ({
            extract: 'The prime minister leads the government.',
            timestamp: '2026-12-11T05:26:28Z',
            content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Prime_Minister' } },
          }),
        };
      }
      const bangladesh = /Bangladesh/i.test(decoded);
      return {
        ok: true,
        json: async () => ({
          query: {
            search: [
              {
                title: bangladesh ? 'Prime Minister of Bangladesh' : 'Prime Minister of the United Kingdom',
                snippet: 'Head of government',
              },
            ],
          },
        }),
      };
    },
  });

  const result = await live.search({ query: 'Who is the current prime minister of Bangladesh?', timeSensitive: true });
  assert.equal(result.used, true);
  assert.equal(result.results[0].title, 'Prime Minister of Bangladesh');
  assert.equal(result.results[0].incumbent, 'Tarique Rahman');
  assert.ok(
    requested.some((url) => url.includes('action=parse') && /Bangladesh/i.test(url)),
    'the office lookup must ask for Bangladesh, not just "the prime minister"',
  );
});

test('current weather and exchange-rate questions are recognized as time-sensitive', () => {
  assert.equal(isTimeSensitive('What is the current USD to BDT exchange rate?'), true);
  assert.equal(isTimeSensitive('What is the weather in Dhaka right now?'), true);
  assert.equal(isTimeSensitive('ঢাকায় আজকের আবহাওয়া কেমন?'), true);
  assert.equal(isTimeSensitive('How does electric current flow in a circuit?'), false);
});

test('the live rate lookup returns the exact data value and does not use news headlines', async () => {
  const requested = [];
  const live = createLiveWeb({
    config: { live: { enabled: true, timeoutMs: 1000, maxResults: 4 } },
    logger: { info() {}, warn() {} },
    fetchImpl: async (url) => {
      requested.push(String(url));
      return {
        ok: true,
        json: async () => ({
          result: 'success',
          time_last_update_unix: 1_797_487_200,
          time_last_update_utc: 'Thu, 17 Dec 2026 00:00:00 +0000',
          rates: { BDT: 122.75 },
        }),
      };
    },
  });
  const result = await live.search({ query: 'What is the current USD to BDT exchange rate?', timeSensitive: true });
  assert.equal(result.structured, true);
  assert.equal(result.results[0].fact, '1 USD = 122.75 BDT. Rate data updated Thu, 17 Dec 2026 00:00:00 +0000.');
  assert.match(requested[0], /open\.er-api\.com\/v6\/latest\/USD/);
  assert.equal(requested.some((url) => url.includes('news.google.com')), false);
});

test('the live weather lookup geocodes the requested city and returns current conditions', async () => {
  const requested = [];
  const live = createLiveWeb({
    config: { live: { enabled: true, timeoutMs: 1000, maxResults: 4 } },
    logger: { info() {}, warn() {} },
    fetchImpl: async (url) => {
      const value = String(url);
      requested.push(value);
      return {
        ok: true,
        json: async () => value.includes('geocoding-api')
          ? { results: [{ name: 'ঢাকা', country_code: 'BD', latitude: 23.81, longitude: 90.41 }] }
          : {
              current: {
                temperature_2m: 27,
                relative_humidity_2m: 72,
                apparent_temperature: 30,
                wind_speed_10m: 8,
                weather_code: 2,
                time: '2026-12-17T15:00',
              },
              current_units: { temperature_2m: '°C', relative_humidity_2m: '%', apparent_temperature: '°C', wind_speed_10m: 'km/h' },
            },
      };
    },
  });
  const result = await live.search({ query: 'ঢাকায় এখন আবহাওয়া কেমন?', timeSensitive: true, language: 'bn' });
  assert.equal(result.structured, true);
  assert.match(result.results[0].factBn, /ঢাকা: এখন আংশিক মেঘলা/);
  assert.equal(requested.some((url) => url.includes('api.open-meteo.com/v1/forecast')), true);
  assert.equal(requested.some((url) => url.includes('news.google.com')), false);
});

test('a structured live answer is returned verbatim without asking the language model', async () => {
  const { teacher, calls } = makeTeacher({
    liveWeb: {
      search: async () => ({
        used: true,
        structured: true,
        provider: 'Open-Meteo',
        retrievedAt: '2026-12-17T10:00:00.000Z',
        results: [{
          id: 'W1',
          title: 'Current weather in Dhaka',
          url: 'https://open-meteo.com/en/docs',
          source: 'Open-Meteo (current conditions)',
          publishedAt: '2026-12-17T10:00:00.000Z',
          fact: 'In Dhaka, current conditions are partly cloudy: 27 °C.',
          factBn: 'ঢাকায় এখন আংশিক মেঘলা: 27 °C।',
          snippet: 'Current weather data.',
        }],
      }),
    },
  });
  const result = await teacher.answer({
    learnerId: 'local',
    question: 'What is the weather in Dhaka right now?',
    scope: 'general',
  });
  assert.equal(result.answerBasis, 'live_data');
  assert.match(result.answer, /In Dhaka, current conditions are partly cloudy: 27 °C/);
  assert.equal(calls.length, 0);
});

test('a live headlines request lists newest dated results without generated story details', async () => {
  const headlines = {
    used: true,
    provider: 'Google News RSS',
    retrievedAt: '2026-12-17T10:00:00.000Z',
    results: [
      {
        id: 'W1', title: 'Bangladesh plans new LNG terminals',
        url: 'https://example.com/older', source: 'Mongabay',
        publishedAt: '2026-12-16T10:00:00.000Z', snippet: 'A report about LNG terminals.',
      },
      {
        id: 'W2', title: 'Women account for 57 percent of borrowers',
        url: 'https://example.com/newer', source: 'BSS',
        publishedAt: '2026-12-17T09:00:00.000Z', snippet: 'A report about finance.',
      },
    ],
  };
  const { teacher, calls } = makeTeacher({ liveWeb: { search: async () => headlines } });
  const result = await teacher.answer({
    learnerId: 'local',
    question: 'What are the latest major news headlines in Bangladesh today?',
    scope: 'general',
  });
  assert.equal(result.answerBasis, 'live_news');
  assert.ok(result.answer.indexOf('Women account for 57 percent') < result.answer.indexOf('Bangladesh plans new LNG'));
  assert.equal(calls.length, 0);
});

test('a Hasina–Tarique comparison uses two separate live biographies and bypasses the model', async () => {
  const requested = [];
  const liveWeb = createLiveWeb({
    config: { live: { enabled: true, timeoutMs: 1000, maxResults: 4 } },
    logger: { info() {}, warn() {} },
    fetchImpl: async (url) => {
      const value = String(url);
      requested.push(value);
      if (value.includes('/api/rest_v1/page/summary/')) {
        const hasina = value.includes('Sheikh_Hasina');
        const person = hasina ? 'Sheikh Hasina' : 'Tarique Rahman';
        const extract = hasina
          ? 'Sheikh Hasina is a Bangladeshi politician who served as prime minister from 2009 to 2024. She is the longest-serving female head of government in history.'
          : 'Tarique Rahman is a Bangladeshi politician who has served as prime minister since 2026. He is the eldest son of former President Ziaur Rahman.';
        return {
          ok: true,
          json: async () => ({
            title: person,
            extract,
            timestamp: '2026-12-17T05:00:00Z',
            content_urls: { desktop: { page: `https://en.wikipedia.org/wiki/${person.replace(/\s+/g, '_')}` } },
          }),
        };
      }
      const hasina = value.includes('Sheikh+Hasina') || value.includes('Sheikh%20Hasina');
      return {
        ok: true,
        json: async () => ({ query: { search: [{ title: hasina ? 'Sheikh Hasina' : 'Tarique Rahman', snippet: 'Bangladeshi politician' }] } }),
      };
    },
  });
  const query = 'difference between Sheikh Hasina and Tarique Rahman';
  const biographies = await liveWeb.search({ query, timeSensitive: true, language: 'en' });
  assert.equal(biographies.comparison, 'people');
  assert.deepEqual(biographies.results.map((person) => person.person), ['Sheikh Hasina', 'Tarique Rahman']);
  assert.match(biographies.results[0].fact, /served as prime minister from 2009 to 2024/);
  assert.match(biographies.results[1].fact, /served as prime minister since 2026/);
  assert.equal(requested.some((url) => url.includes('news.google.com')), false);

  let searchInput = null;
  const { teacher, calls } = makeTeacher({
    liveWeb: {
      search: async (input) => {
        searchInput = input;
        return biographies;
      },
    },
  });
  const result = await teacher.answer({ learnerId: 'local', question: query, scope: 'general' });
  assert.equal(searchInput.query, query, 'the person name must reach live search unchanged');
  assert.equal(result.answerBasis, 'live_comparison');
  assert.match(result.answer, /Sheikh Hasina/);
  assert.match(result.answer, /Tarique Rahman/);
  assert.match(result.answer, /\[W1\]/);
  assert.match(result.answer, /\[W2\]/);
  assert.doesNotMatch(result.answer, /longest-serving female|eldest son/);
  assert.equal(calls.length, 0, 'the model must not merge the two people or make unsupported claims');
});

test('asking about Sheikh Hasina directly triggers a live former/current role check', async () => {
  assert.equal(isBiographyQuestion('Tell me about Sheikh Hasina and her political role.'), true);
  const profile = {
    used: true,
    provider: 'Wikipedia (biography)',
    retrievedAt: '2026-12-17T10:00:00.000Z',
    results: [{
      id: 'W1', person: 'Sheikh Hasina', title: 'Sheikh Hasina',
      url: 'https://en.wikipedia.org/wiki/Sheikh_Hasina', source: 'Wikipedia (biography)',
      publishedAt: '2026-12-11T14:34:01.000Z',
      fact: 'Sheikh Hasina served as Prime Minister until her resignation in 2024. She is the longest-serving female leader in history.',
      snippet: 'Sheikh Hasina served as Prime Minister until her resignation in 2024. She is the longest-serving female leader in history.',
    }],
  };
  const { teacher, calls } = makeTeacher({ liveWeb: { search: async () => profile } });
  const result = await teacher.answer({
    learnerId: 'local',
    question: 'Tell me about Sheikh Hasina and her political role.',
    scope: 'general',
  });
  assert.equal(result.answerBasis, 'live_record');
  assert.match(result.answer, /resignation in 2024/);
  assert.doesNotMatch(result.answer, /longest-serving female/);
  assert.equal(calls.length, 0);
});

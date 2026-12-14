/**
 * Study summary — turn selected material into revision notes.
 *
 * The whole document is summarised (passages are sampled evenly across it by
 * the server), and every claim keeps its citation, so this is verifiable study
 * material rather than a paragraph that "sounds about right".
 *
 * Nothing is persisted: a summary is generated on demand and belongs to the
 * session, exactly like an answer in the AI Teacher.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api.js';
import { useApp } from '../store/AppContext.jsx';
import { useRoute, navigate } from '../lib/router.jsx';
import { Icon } from '../components/Icons.jsx';
import { ScopePicker } from '../components/ScopePicker.jsx';
import {
  Alert,
  Badge,
  Button,
  Card,
  ErrorPanel,
  Field,
  LoadingPanel,
  SourceCard,
} from '../components/ui.jsx';
import PageEmptyState from '../components/PageEmptyState.jsx';
import { SummaryArt } from '../components/EmptyArt.jsx';
import { RichText } from '../lib/markdown.jsx';
import { pluralise } from '../lib/format.js';
import { bilingual } from '../lib/i18n.js';
import { serverText } from '../lib/serverText.js';

const LANGUAGE_OPTIONS = [
  { value: 'auto', label: 'Follow the material', bnLabel: 'উপকরণ অনুসরণ করুন' },
  { value: 'en', label: 'English', bnLabel: 'English' },
  { value: 'bn', label: 'বাংলা (Bangla)', bnLabel: 'বাংলা' },
];

const DEFAULT_LENGTHS = [
  {
    id: 'brief',
    label: 'Brief',
    bnLabel: 'সংক্ষিপ্ত',
    description: 'A quick overview and the few facts worth keeping.',
    bnDescription: 'দ্রুত সারসংক্ষেপ ও রাখার মতো কয়েকটি তথ্য।',
  },
  {
    id: 'standard',
    label: 'Standard',
    bnLabel: 'সাধারণ',
    description: 'Overview, key points, key terms and a study order.',
    bnDescription: 'সারসংক্ষেপ, মূল পয়েন্ট, মূল শব্দ ও পড়ার ক্রম।',
  },
  {
    id: 'detailed',
    label: 'Detailed',
    bnLabel: 'বিস্তারিত',
    description: 'A section-by-section guide covering the whole document.',
    bnDescription: 'পুরো নথি জুড়ে অংশে অংশে পূর্ণ নির্দেশিকা।',
  },
];

function downloadMarkdown(text, filename) {
  const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export default function SummaryPage() {
  const { materials, materialsState, config, notify, language: uiLanguage } = useApp();
  const bn = uiLanguage === 'bn';
  const route = useRoute();

  const ready = useMemo(() => materials.filter((m) => m.status === 'ready'), [materials]);
  const [selected, setSelected] = useState(() => {
    const fromUrl = route.params.get('ids');
    return fromUrl ? fromUrl.split(',').filter(Boolean) : [];
  });
  const [length, setLength] = useState('standard');
  const [language, setLanguage] = useState('auto');
  const [focus, setFocus] = useState('');
  const [state, setState] = useState('idle');
  const [result, setResult] = useState(null);
  // Which summary page is on screen. This is NOT an original PDF page number:
  // a summary page covers a range of original pages, and both are shown.
  const [summaryPage, setSummaryPage] = useState(0);
  const [error, setError] = useState(null);
  const [copied, setCopied] = useState(false);

  // A link like #/summary?ids=<uuid> preselects that document.
  useEffect(() => {
    const fromUrl = route.params.get('ids');
    if (!fromUrl) return;
    const ids = fromUrl.split(',').filter(Boolean);
    setSelected((current) => (current.join(',') === ids.join(',') ? current : ids));
  }, [route.params]);

  // The server sends the lengths it will honour, in English. Its wording is
  // replaced by the local English/Bangla pairs for the same id, so the Bangla
  // interface does not fall back to English here.
  const lengths = (config?.summaryLengths?.length ? config.summaryLengths : DEFAULT_LENGTHS).map(
    (entry) => {
      const local = DEFAULT_LENGTHS.find((option) => option.id === entry.id);
      return local
        ? {
            ...entry,
            label: local.label,
            bnLabel: local.bnLabel,
            description: local.description,
            bnDescription: local.bnDescription,
          }
        : entry;
    },
  );

  const generate = useCallback(
    async (overrideIds = null) => {
      // `overrideIds` lets a per-document button summarise exactly that file
      // without waiting for the selection state to re-render.
      const ids = overrideIds ?? (selected.length > 0 ? selected : null);
      setState('loading');
      setError(null);
      try {
        const response = await api.summarise({
          materialIds: ids,
          length,
          language: language === 'auto' ? null : language,
          focus: focus.trim(),
        });
        setResult(response);
        setSummaryPage(0);
        setState('ready');
      } catch (err) {
        setError(err);
        setState('error');
      }
    },
    [selected, length, language, focus],
  );

  // Each page carries its own section text and citations. Copy and Download use
  // the full result.summary, not just the visible page.
  const summaryPages = useMemo(() => {
    if (!result) return [];
    if (Array.isArray(result.pages) && result.pages.length > 0) return result.pages;
    return [
      {
        page: 1,
        total: 1,
        summary: result.summary,
        citations: result.citations ?? [],
        pageRange: null,
      },
    ];
  }, [result]);
  const safePageIndex = Math.min(summaryPage, Math.max(summaryPages.length - 1, 0));
  const activePage = summaryPages[safePageIndex] ?? null;

  const copy = useCallback(async () => {
    // Copy the page on screen. The complete summary has its own download.
    const text = activePage?.summary ?? result?.summary;
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      notify(bilingual('This summary page was copied', 'এই সারসংক্ষেপ পৃষ্ঠাটি কপি হয়েছে'), 'success');
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      notify(
        bilingual(
          'Your browser blocked clipboard access. Use Download instead.',
          'আপনার ব্রাউজার ক্লিপবোর্ড ব্যবহার করতে দেয়নি। এর বদলে ডাউনলোড ব্যবহার করুন।',
        ),
        'error',
      );
    }
  }, [activePage, result, notify]);

  if (ready.length === 0 && materialsState !== 'loading') {
    return (
      <div className="page">
        <PageEmptyState
          accent="245, 158, 11"
          illustration={<SummaryArt />}
          pills={[
            bilingual('Key takeaways', 'মূল বিষয়'),
            bilingual('AI summary', 'এআই সারসংক্ষেপ'),
            bilingual('Mind map', 'মাইন্ড ম্যাপ'),
            bilingual('Revision notes', 'রিভিশন নোট'),
          ]}
          title={bilingual('Nothing to summarise yet', 'সারসংক্ষেপ করার মতো কিছু এখনও নেই')}
          subtitle={bilingual(
            'Upload a PDF, Word document, Markdown or text note first. A summary can only be built from material you have indexed.',
            'আগে একটি পিডিএফ, ওয়ার্ড নথি, মার্কডাউন বা টেক্সট নোট আপলোড করুন। ইনডেক্স করা উপকরণ থেকেই সারসংক্ষেপ তৈরি হয়।',
          )}
          primary={{ label: bilingual('Go to My Materials', 'আমার উপকরণে যান'), href: '#/materials', icon: 'upload' }}
          secondary={{
            label: bilingual('Upload New Document', 'নতুন নথি আপলোড'),
            href: '#/materials',
            icon: 'plus',
          }}
          sectionHeading={bilingual('What you can do here', 'এখানে কী করতে পারবেন')}
          features={[
            {
              icon: 'file',
              title: bilingual('Document to notes', 'নথি থেকে নোট'),
              description: bilingual(
                'Turn long lectures and PDFs into concise, cited study summaries.',
                'লম্বা লেকচার ও পিডিএফকে সংক্ষিপ্ত, উদ্ধৃতিসহ পড়ার সারসংক্ষেপে বদলে দিন।',
              ),
            },
            {
              icon: 'sparkles',
              title: bilingual('Core ideas and terms', 'মূল ধারণা ও পরিভাষা'),
              description: bilingual(
                'Get the core ideas, key terms and a study order for the whole document.',
                'পুরো নথির মূল ধারণা, মূল পরিভাষা ও পড়ার ক্রম পান।',
              ),
            },
            {
              icon: 'quote',
              title: bilingual('Cited references', 'উদ্ধৃতির সূত্র'),
              description: bilingual(
                'Trace every summary point back to its original page.',
                'সারসংক্ষেপের প্রতিটি পয়েন্ট তার মূল পৃষ্ঠা পর্যন্ত দেখুন।',
              ),
            },
          ]}
        />
      </div>
    );
  }

  return (
    <div className="page">
      <Card
        title={bilingual('What should this summary cover?', 'এই সারসংক্ষেপে কী থাকবে?')}
        subtitle={bilingual(
          'The server reads the whole document in sequential sections, so the summary describes all of it, including the final pages.',
          'সার্ভার পুরো নথি ধারাবাহিক অংশে পড়ে, তাই সারসংক্ষেপ পুরোটাই বর্ণনা করে, শেষ পৃষ্ঠাগুলোসহ।',
        )}
      >
        <div className="stack-sm">
          <ScopePicker
            materials={materials}
            selected={selected}
            onChange={setSelected}
            noun={bilingual('documents', 'নথি')}
            verb={bilingual('Summarising', 'সারসংক্ষেপ হচ্ছে')}
          />

          <div className="summary-controls">
            <Field
              label={bilingual('Detail', 'বিস্তার')}
              hint={
                bn
                  ? lengths.find((l) => l.id === length)?.bnDescription ??
                    lengths.find((l) => l.id === length)?.description
                  : lengths.find((l) => l.id === length)?.description
              }
            >
              {({ id }) => (
                <select id={id} className="ls-input" value={length} onChange={(e) => setLength(e.target.value)}>
                  {lengths.map((option) => (
                    <option key={option.id} value={option.id}>
                      {bn ? option.bnLabel ?? option.label : option.label}
                    </option>
                  ))}
                </select>
              )}
            </Field>

            <Field
              label={bilingual('Language', 'ভাষা')}
              hint={bilingual(
                'Summaries follow the language the material is written in.',
                'সারসংক্ষেপ উপকরণ যে ভাষায় লেখা, সেই ভাষা অনুসরণ করে।',
              )}
            >
              {({ id }) => (
                <select id={id} className="ls-input" value={language} onChange={(e) => setLanguage(e.target.value)}>
                  {LANGUAGE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {bn ? option.bnLabel ?? option.label : option.label}
                    </option>
                  ))}
                </select>
              )}
            </Field>

            <Field
              label={bilingual('Extra focus (optional)', 'অতিরিক্ত জোর (ঐচ্ছিক)')}
              hint={bilingual(
                'e.g. “focus on the exam topics” or “একেবারে সংক্ষেপে”.',
                'যেমন: “পরীক্ষার বিষয়ে জোর দাও” বা “একেবারে সংক্ষেপে”।',
              )}
            >
              {({ id, ...aria }) => (
                <input
                  id={id}
                  className="ls-input"
                  type="text"
                  maxLength={300}
                  value={focus}
                  placeholder={bilingual('What matters most to you right now', 'এই মুহূর্তে আপনার কাছে যা সবচেয়ে জরুরি')}
                  onChange={(e) => setFocus(e.target.value)}
                  {...aria}
                />
              )}
            </Field>
          </div>

          <div className="row-actions">
            <Button
              icon="lightbulb"
              loading={state === 'loading'}
              disabled={state === 'loading'}
              onClick={() => generate()}
            >
              {state === 'ready'
                ? bilingual('Regenerate summary', 'সারসংক্ষেপ আবার তৈরি করুন')
                : bilingual('Generate summary', 'সারসংক্ষেপ তৈরি করুন')}
            </Button>
            {selected.length > 0 ? (
              <span className="muted-xs">
                {bilingual(
                  `${selected.length} document${pluralise(selected.length, '', 's')} selected`,
                  `${selected.length}টি নথি বেছে নেওয়া হয়েছে`,
                )}
              </span>
            ) : null}
          </div>
        </div>

        {state === 'loading' ? (
          <LoadingPanel label={bilingual('Reading and summarising your material', 'আপনার উপকরণ পড়ে সারসংক্ষেপ তৈরি হচ্ছে')} rows={4} />
        ) : null}

        {state === 'error' ? (
          <ErrorPanel
            error={error}
            title={
              error?.code === 'no_materials'
                ? bilingual('Nothing to summarise', 'সারসংক্ষেপ করার মতো কিছু নেই')
                : bilingual('Could not build a summary', 'সারসংক্ষেপ তৈরি করা যায়নি')
            }
            onRetry={() => generate()}
          />
        ) : null}
      </Card>

      {result ? (
        <Card
          title={bilingual('Revision summary', 'পুনরালোচনা সারসংক্ষেপ')}
          subtitle={
            result.stats
              ? bilingual(
                  `${result.stats.passagesUsed} passage${pluralise(result.stats.passagesUsed, '', 's')} from ${result.stats.documents.length} document${pluralise(result.stats.documents.length, '', 's')}`,
                  `${result.stats.documents.length}টি নথির ${result.stats.passagesUsed}টি অংশ`,
                )
              : ''
          }
          actions={
            <div className="row-actions">
              <Button variant="secondary" size="sm" icon={copied ? 'check' : 'quote'} onClick={copy}>
                {copied ? bilingual('Copied', 'কপি হয়েছে') : bilingual('Copy this page', 'এই পৃষ্ঠা কপি')}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                icon="file"
                onClick={() =>
                  downloadMarkdown(
                    result.summary,
                    `summary-${result.stats?.documents?.[0]?.replace(/\.[^.]+$/, '') ?? 'notes'}.md`,
                  )
                }
              >
                {bilingual('Download complete summary', 'সম্পূর্ণ সারসংক্ষেপ ডাউনলোড')}
              </Button>
            </div>
          }
        >
          <div className="stack-sm">
            <div className="summary-meta">
              <Badge tone={result.generationMode === 'live' ? 'success' : 'neutral'} icon={result.generationMode === 'live' ? 'sparkles' : 'shield'}>
                {result.generationMode === 'live'
                  ? `${bilingual('Live', 'লাইভ')} · ${result.provider?.label}`
                  : bilingual('Local extractive', 'লোকাল এক্সট্রাকটিভ')}
              </Badge>
              <Badge tone="neutral" icon="quote">
                {bilingual(
                  `${result.citations.length} citation${pluralise(result.citations.length, '', 's')}`,
                  `${result.citations.length}টি উদ্ধৃতি`,
                )}
              </Badge>
              <Badge tone="neutral" icon="file">
                {result.language === 'bn' ? 'বাংলা' : 'English'}
              </Badge>
            </div>

            {result.warnings?.map((warning, index) => (
              <Alert key={index} tone="warning" title={bilingual('Worth knowing', 'জেনে রাখা ভালো')}>
                <p>{warning.message}</p>
              </Alert>
            ))}

            {summaryPages.length > 1 ? (
              <div className="summary-pager">
                <div className="summary-pager__meta">
                  <strong>
                    {bilingual(
                      `Summary Page ${activePage?.page ?? 1} of ${summaryPages.length}`,
                      `সারসংক্ষেপ পৃষ্ঠা ${activePage?.page ?? 1} / ${summaryPages.length}`,
                    )}
                    {activePage?.document ? ` · ${activePage.document}` : ''}
                    {' '}
                  </strong>
                  <span className="muted-xs">
                    {activePage?.pageRange
                      ? bilingual(
                          `Original PDF pages: ${activePage.pageRange.from}\u2013${activePage.pageRange.to}`,
                          `মূল PDF পৃষ্ঠা: ${activePage.pageRange.from}\u2013${activePage.pageRange.to}`,
                        )
                      : bilingual('Original PDF pages: not recorded', 'মূল PDF পৃষ্ঠা: রেকর্ড করা নেই')}
                  </span>
                </div>
                <div className="row-actions">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={safePageIndex === 0}
                    onClick={() => setSummaryPage(Math.max(0, safePageIndex - 1))}
                  >
                    {bilingual('Previous Page', 'আগের পৃষ্ঠা')}
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={safePageIndex >= summaryPages.length - 1}
                    onClick={() => setSummaryPage(Math.min(summaryPages.length - 1, safePageIndex + 1))}
                  >
                    {bilingual('Next Page', 'পরের পৃষ্ঠা')}
                  </Button>
                </div>
              </div>
            ) : null}

            <RichText
              text={activePage?.summary ?? result.summary}
              citations={activePage?.citations?.length ? activePage.citations : result.citations}
            />

            {result.keyTerms?.length ? (
              <>
                <h3 className="subhead">{bilingual('Key terms found in this material', 'এই উপকরণে পাওয়া মূল শব্দ')}</h3>
                <p className="summary-terms">
                  {result.keyTerms.map((term) => (
                    <span
                      key={term.term}
                      className="term-chip"
                      title={bilingual(
                        `${term.count} mention${pluralise(term.count, '', 's')}${term.pageNumber ? ` · first seen on page ${term.pageNumber}` : ''}`,
                        `${term.count}বার উল্লেখ${term.pageNumber ? ` · প্রথম দেখা যায় পৃষ্ঠা ${term.pageNumber}-এ` : ''}`,
                      )}
                    >
                      {term.term}
                    </span>
                  ))}
                </p>
              </>
            ) : null}

            {result.citations.length > 0 ? (
              <>
                <h3 className="subhead">{bilingual('Where this came from', 'এটি কোথা থেকে এসেছে')}</h3>
                <div className="source-list">
                  {result.citations.map((citation) => (
                    <SourceCard key={`${citation.id}-${citation.passageId}`} citation={citation} />
                  ))}
                </div>
              </>
            ) : null}

            <p className="muted-xs provenance">{serverText(result.provenance)}</p>
          </div>
        </Card>
      ) : null}

      {state === 'idle' && ready.length > 0 ? (
        <Alert tone="info" title={bilingual('How this differs from the AI Teacher', 'এটি এআই শিক্ষক থেকে কীভাবে আলাদা')}>
          <p>
            {bilingual(
              'The AI Teacher answers one question from the passages that question retrieves. This page reads across the whole document instead, so a long file gets a summary of all of it, with the same citation checks.',
              'এআই শিক্ষক প্রশ্নের সাথে পাওয়া অংশ থেকে একটি প্রশ্নের উত্তর দেয়। এই পৃষ্ঠা বরং পুরো নথি পড়ে, তাই বড় ফাইলেও পুরোটার সারসংক্ষেপ পাওয়া যায়, একই উদ্ধৃতি যাচাইসহ।',
            )}
          </p>
        </Alert>
      ) : null}

      <Card
        title={bilingual('Your documents', 'আপনার নথি')}
        subtitle={bilingual('Only indexed documents can be summarised.', 'শুধু ইনডেক্স করা নথির সারসংক্ষেপ তৈরি করা যায়।')}
      >
        <ul className="material-list material-list--compact">
          {ready.map((material) => (
            <li key={material.id} className="material-row">
              <span className="material-row__icon">
                <Icon name="file" size={16} />
              </span>
              <div className="material-row__main">
                <div className="material-row__title-row">
                  <span className="material-row__name" title={material.name}>
                    {material.name}
                  </span>
                  <Badge tone="neutral">{material.ext ?? 'file'}</Badge>
                  {material.language ? (
                    <Badge tone={material.language === 'bn' ? 'warning' : 'neutral'}>
                      {material.language === 'bn' ? 'বাংলা' : 'English'}
                    </Badge>
                  ) : null}
                </div>
                <div className="material-row__meta">
                  <span>
                    {material.passageCount} {bilingual('passages', 'অংশ')}
                  </span>
                </div>
              </div>
              <div className="material-row__actions">
                <Button
                  variant="secondary"
                  size="sm"
                  icon="lightbulb"
                  onClick={() => {
                    setSelected([material.id]);
                    generate([material.id]);
                  }}
                  title={bilingual(`Summarise only “${material.name}”`, `শুধু “${material.name}”-এর সারসংক্ষেপ`)}
                >
                  {bilingual('Summarise', 'সারসংক্ষেপ')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

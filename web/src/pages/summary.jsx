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
import { summaryRequestKey } from '../lib/summaryRequest.js';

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

const SUMMARY_STYLES = [
  {
    id: 'overview',
    label: 'Whole document',
    bnLabel: 'পুরো নথি',
    description: 'One continuous summary of the whole document.',
    bnDescription: 'পুরো নথির একটানা সারসংক্ষেপ।',
  },
  {
    id: 'chapter',
    label: 'Chapter by chapter',
    bnLabel: 'অধ্যায় অনুযায়ী',
    description: 'One section per chapter or heading in the document.',
    bnDescription: 'নথির প্রতিটি অধ্যায় বা শিরোনামের জন্য আলাদা অংশ।',
  },
  {
    id: 'page',
    label: 'Page by page',
    bnLabel: 'পৃষ্ঠা অনুযায়ী',
    description: 'One section per page, or per short page range.',
    bnDescription: 'প্রতিটি পৃষ্ঠা বা ছোট পৃষ্ঠা-পরিসরের জন্য আলাদা অংশ।',
  },
  {
    id: 'topic',
    label: 'Topic by topic',
    bnLabel: 'বিষয় অনুযায়ী',
    description: 'One section per topic, with the terms that belong to it.',
    bnDescription: 'প্রতিটি বিষয়ের জন্য আলাদা অংশ ও তার পরিভাষা।',
  },
  {
    id: 'exam',
    label: 'Exam focused',
    bnLabel: 'পরীক্ষাভিত্তিক',
    description: 'Definitions, likely exam points and short model answers.',
    bnDescription: 'সংজ্ঞা, সম্ভাব্য পরীক্ষার পয়েন্ট ও ছোট মডেল উত্তর।',
  },
];

/** "1, 2, 5–7" — a compact list of page numbers for the coverage line. */
function compactPages(pages) {
  const list = [...new Set((pages ?? []).map(Number).filter((n) => Number.isInteger(n) && n > 0))].sort(
    (a, b) => a - b,
  );
  if (list.length === 0) return '';
  const parts = [];
  let start = list[0];
  let previous = list[0];
  for (const page of list.slice(1)) {
    if (page === previous + 1) {
      previous = page;
      continue;
    }
    parts.push(start === previous ? String(start) : `${start}\u2013${previous}`);
    start = page;
    previous = page;
  }
  parts.push(start === previous ? String(start) : `${start}\u2013${previous}`);
  return parts.join(', ');
}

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
  // Empty means "use the detail for the saved class". The server decides, from
  // the same catalogue the profile uses, and an explicit choice still wins.
  const [length, setLength] = useState('');
  const [style, setStyle] = useState('overview');
  const [language, setLanguage] = useState('auto');
  const [focus, setFocus] = useState('');
  const [state, setState] = useState('idle');
  const [result, setResult] = useState(null);
  // The exact choices the summary on screen was built from. When a choice is
  // changed afterwards the old text no longer describes those choices, so it is
  // hidden instead of being shown as if it were current.
  const [generatedFor, setGeneratedFor] = useState(null);
  // Which summary page is on screen. This is NOT an original PDF page number:
  // a summary page covers a range of original pages, and both are shown.
  const [summaryPage, setSummaryPage] = useState(0);
  const [error, setError] = useState(null);
  const [copied, setCopied] = useState(false);
  // One saved summary per material, so a material's notes can be reopened or
  // regenerated later instead of being lost when the page closes.
  const [savedList, setSavedList] = useState([]);

  const refreshSaved = useCallback(async () => {
    try {
      const data = await api.savedSummaries();
      setSavedList(Array.isArray(data?.summaries) ? data.summaries : []);
    } catch {
      // The saved list is a convenience; a failure must not block generating.
    }
  }, []);

  useEffect(() => {
    refreshSaved();
  }, [refreshSaved]);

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
      const request = {
        materialIds: ids,
        length: length || null,
        style,
        language: language === 'auto' ? null : language,
        focus: focus.trim(),
      };
      setState('loading');
      setError(null);
      try {
        const response = await api.summarise(request);
        setResult(response);
        setGeneratedFor(summaryRequestKey(request));
        setSummaryPage(0);
        setState('ready');
        refreshSaved();
      } catch (err) {
        setError(err);
        setState('error');
      }
    },
    [selected, length, style, language, focus, refreshSaved],
  );

  /** Open a stored summary and match the controls to the choices it was made with. */
  const openSaved = useCallback(
    async (entry) => {
      setState('loading');
      setError(null);
      try {
        const data = await api.savedSummary(entry.id);
        const record = data?.summary ?? null;
        if (!record) throw new Error('That saved summary could not be opened.');
        setResult(record);
        setGeneratedFor(null);
        setSummaryPage(0);
        if (record.materialId) setSelected([record.materialId]);
        setLength(record.length ?? '');
        setStyle(record.style ?? 'overview');
        setLanguage(record.language ?? 'auto');
        setFocus(record.request?.focus ?? '');
        setState('ready');
      } catch (err) {
        setError(err);
        setState('error');
      }
    },
    [],
  );

  const removeSaved = useCallback(
    async (entry) => {
      const label = entry.materialName ?? entry.title ?? 'this summary';
      const confirmed = window.confirm(
        bilingual(
          `Delete the saved summary of “${label}”? The material itself is not affected.`,
          `“${label}”-এর সংরক্ষিত সারসংক্ষেপ মুছে ফেলবেন? উপকরণটি অক্ষত থাকবে।`,
        ),
      );
      if (!confirmed) return;
      try {
        await api.deleteSavedSummary(entry.id);
        notify(bilingual('Saved summary deleted', 'সংরক্ষিত সারসংক্ষেপ মুছে ফেলা হয়েছে'), 'success');
        refreshSaved();
      } catch (err) {
        notify(err.message, 'error');
      }
    },
    [notify, refreshSaved],
  );

  // What the controls ask for now, compared with what the visible summary was
  // built from. A document change also drops the old text at once, so a
  // summary for file A can never sit under a tick against file B.
  const requestKey = summaryRequestKey({
    materialIds: selected.length > 0 ? selected : null,
    // Same shape as the request above: an empty select means "server picks".
    length: length || null,
    style,
    language: language === 'auto' ? null : language,
    focus: focus.trim(),
  });
  const stale = Boolean(result && generatedFor && generatedFor !== requestKey);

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

  // The original pages this summary page covers. A range like "3–5" is only
  // honest when the pages really are consecutive, so a gap is listed per page.
  const originalPageLabel = useMemo(() => {
    const list = [...new Set(activePage?.pdfPages ?? [])].sort((a, b) => a - b);
    if (list.length === 0) {
      if (!activePage?.pageRange) return null;
      const body = `${activePage.pageRange.from}\u2013${activePage.pageRange.to}`;
      return { en: `pages ${body}`, bn: `পৃষ্ঠা ${body}` };
    }
    const consecutive = list.every((page, index) => index === 0 || page === list[index - 1] + 1);
    const body =
      list.length === 1 ? String(list[0]) : consecutive ? `${list[0]}\u2013${list.at(-1)}` : list.join(', ');
    return {
      en: `${list.length === 1 ? 'page' : 'pages'} ${body}`,
      bn: `পৃষ্ঠা ${body}`,
    };
  }, [activePage]);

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
                !length
                  ? bilingual(
                      'Uses the detail for the class saved in Settings.',
                      'সেটিংসে সংরক্ষিত শ্রেণি অনুযায়ী বিস্তার ঠিক হবে।',
                    )
                  : bn
                    ? lengths.find((l) => l.id === length)?.bnDescription ??
                      lengths.find((l) => l.id === length)?.description
                    : lengths.find((l) => l.id === length)?.description
              }
            >
              {({ id }) => (
                <select id={id} className="ls-input" value={length} onChange={(e) => setLength(e.target.value)}>
                  <option value="">{bilingual('Match my class', 'আমার শ্রেণি অনুযায়ী')}</option>
                  {lengths.map((option) => (
                    <option key={option.id} value={option.id}>
                      {bn ? option.bnLabel ?? option.label : option.label}
                    </option>
                  ))}
                </select>
              )}
            </Field>

            <Field
              label={bilingual('Organise by', 'যেভাবে সাজানো হবে')}
              hint={
                bn
                  ? SUMMARY_STYLES.find((entry) => entry.id === style)?.bnDescription
                  : SUMMARY_STYLES.find((entry) => entry.id === style)?.description
              }
            >
              {({ id }) => (
                <select id={id} className="ls-input" value={style} onChange={(e) => setStyle(e.target.value)}>
                  {SUMMARY_STYLES.map((option) => (
                    <option key={option.id} value={option.id}>
                      {bn ? option.bnLabel : option.label}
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

      {stale ? (
        <Alert tone="warning" title={bilingual('These notes are out of date', 'এই নোটগুলো এখন পুরনো')}>
          <p>
            {bilingual(
              'You changed the document, length, style, language or focus after this summary was written. Press Generate summary to make the notes match your new choices; the old text is hidden so it is not mistaken for them.',
              'এই সারসংক্ষেপ লেখার পরে আপনি নথি, বিস্তার, ধরন, ভাষা বা জোর বদলেছেন। নতুন নির্বাচন অনুযায়ী নোট বানাতে “সারসংক্ষেপ তৈরি করুন” চাপুন; পুরনো লেখা লুকানো হয়েছে যাতে ভুল না হয়।',
            )}
          </p>
          <Button icon="lightbulb" loading={state === 'loading'} onClick={() => generate()}>
            {bilingual('Generate summary', 'সারসংক্ষেপ তৈরি করুন')}
          </Button>
        </Alert>
      ) : null}

      {result && !stale ? (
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
              {result.level?.levelLabel ? (
                <Badge tone="neutral" icon="user">
                  {[result.level.levelLabel, result.level.subjectLabel].filter(Boolean).join(' · ')}
                </Badge>
              ) : null}
            </div>

            {result.warnings?.map((warning, index) => (
              <Alert key={index} tone="warning" title={bilingual('Worth knowing', 'জেনে রাখা ভালো')}>
                <p>{warning.message}</p>
              </Alert>
            ))}

            {result.coverage?.length ? (
              <div className="summary-coverage">
                <h3 className="subhead">{bilingual('Pages read from your documents', 'আপনার নথির পড়া পৃষ্ঠা')}</h3>
                <ul className="summary-coverage__list">
                  {result.coverage.map((entry) => {
                    const read = entry.processedPages?.length ?? 0;
                    const total = entry.pageCount ?? 0;
                    const missing = entry.missingPages ?? [];
                    const review = entry.reviewPages ?? [];
                    return (
                      <li key={entry.materialId ?? entry.documentName} className="summary-coverage__row">
                        <div className="summary-coverage__head">
                          <strong>{entry.documentName}</strong>
                          <span className="muted-xs">
                            {total > 0
                              ? bilingual(
                                  `${read} of ${total} page${pluralise(total, '', 's')} read`,
                                  `${total} পৃষ্ঠার মধ্যে ${read}টি পড়া হয়েছে`,
                                )
                              : bilingual(`${read} page${pluralise(read, '', 's')} read`, `${read}টি পৃষ্ঠা পড়া হয়েছে`)}
                          </span>
                        </div>
                        {read > 0 ? (
                          <p className="muted-xs">
                            {bilingual(`Pages read: ${compactPages(entry.processedPages)}`, `পড়া পৃষ্ঠা: ${compactPages(entry.processedPages)}`)}
                          </p>
                        ) : null}
                        {missing.length > 0 ? (
                          <p className="muted-xs summary-coverage__missing">
                            {bilingual(
                              `No readable text on page${missing.length > 1 ? 's' : ''} ${compactPages(missing)} — not covered.`,
                              `পৃষ্ঠা ${compactPages(missing)}-এ পড়ার মতো লেখা নেই — এগুলো সারসংক্ষেপে নেই।`,
                            )}
                          </p>
                        ) : null}
                        {review.length > 0 ? (
                          <p className="muted-xs summary-coverage__missing">
                            {bilingual(
                              `Page${review.length > 1 ? 's' : ''} ${compactPages(review)} need review (scan or damaged text) — not covered yet.`,
                              `পৃষ্ঠা ${compactPages(review)} পর্যালোচনা দরকার (স্ক্যান বা ক্ষতিগ্রস্ত লেখা) — এখনও সারসংক্ষেপে নেই।`,
                            )}
                          </p>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null}

            {summaryPages.length > 1 ? (
              <div className="summary-pager">
                <div className="summary-pager__meta">
                  <strong>
                    {bilingual(
                      `Summary Page ${activePage?.page ?? 1} of ${summaryPages.length}`,
                      `সারসংক্ষেপ পৃষ্ঠা ${activePage?.page ?? 1} / ${summaryPages.length}`,
                    )}
                    {activePage?.document ? ` · ${activePage.document}` : ''}
                    {activePage?.sectionTitle ? ` · ${activePage.sectionTitle}` : ''}
                    {' '}
                  </strong>
                  <span className="muted-xs">
                    {originalPageLabel
                      ? bilingual(`Original PDF ${originalPageLabel.en}`, `মূল PDF ${originalPageLabel.bn}`)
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

      {state === 'idle' && !stale && ready.length > 0 ? (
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
        title={bilingual('Saved summaries', 'সংরক্ষিত সারসংক্ষেপ')}
        subtitle={bilingual(
          'One saved summary per material. Generating again replaces it; the material itself is never changed.',
          'প্রতিটি উপকরণের জন্য একটি সংরক্ষিত সারসংক্ষেপ। আবার তৈরি করলে এটি বদলে যায়; উপকরণ অপরিবর্তিত থাকে।',
        )}
      >
        {savedList.length === 0 ? (
          <p className="muted-xs">
            {bilingual(
              'No summary is saved yet. Generate one, or press Summarise next to a document.',
              'এখনও কোনো সারসংক্ষেপ সংরক্ষিত নেই। একটি তৈরি করুন, অথবা নথির পাশে “সারসংক্ষেপ” চাপুন।',
            )}
          </p>
        ) : (
          <ul className="material-list material-list--compact">
            {savedList.map((entry) => (
              <li key={entry.id} className="material-row">
                <div className="material-row__main">
                  <div className="material-row__title-row">
                    <span className="material-row__name" title={entry.materialName ?? entry.title}>
                      {entry.materialName ?? entry.title}
                    </span>
                    {entry.length ? <Badge tone="neutral">{entry.length}</Badge> : null}
                    {entry.style ? <Badge tone="neutral">{entry.style}</Badge> : null}
                  </div>
                  <div className="material-row__meta">
                    <span>
                      {bilingual(
                        `${entry.citationCount} citation${pluralise(entry.citationCount, '', 's')} · saved ${new Date(entry.updatedAt).toLocaleString()}`,
                        `${entry.citationCount}টি উদ্ধৃতি · সংরক্ষিত ${new Date(entry.updatedAt).toLocaleString()}`,
                      )}
                    </span>
                  </div>
                </div>
                <div className="material-row__actions">
                  <Button variant="secondary" size="sm" icon="file" onClick={() => openSaved(entry)}>
                    {bilingual('Open', 'খুলুন')}
                  </Button>
                  <Button variant="ghost" size="sm" icon="trash" onClick={() => removeSaved(entry)}>
                    {bilingual('Delete', 'মুছুন')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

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

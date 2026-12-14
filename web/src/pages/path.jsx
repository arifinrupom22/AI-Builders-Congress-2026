/**
 * Guided learning path — one topic, broken into short steps you can walk
 * through in order, or drop back into at any point.
 *
 * Every step carries the five parts the server built: the prerequisite the
 * material states, a simple explanation, a Visual Study Studio picture when the
 * material supports one, a worked example, and a short recall question. Each
 * part shows the exact passage it came from, and a part the material does not
 * carry says "not covered in your material" instead of inventing text.
 *
 * Completion is the learner's own record of where they are. Nothing here is
 * scored, and nothing is sent anywhere to be graded.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api.js';
import { useApp } from '../store/AppContext.jsx';
import { useRoute, navigate, hrefTo } from '../lib/router.jsx';
import { Icon } from '../components/Icons.jsx';
import PageEmptyState from '../components/PageEmptyState.jsx';
import { PathArt } from '../components/EmptyArt.jsx';
import { ScopePicker } from '../components/ScopePicker.jsx';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorPanel,
  Field,
  LoadingPanel,
  ProgressBar,
  SourceCard,
} from '../components/ui.jsx';
import { VisualCanvas, DetailPanel, resolvePart } from './studio.jsx';
import { formatDate, pluralise } from '../lib/format.js';
import { bilingual } from '../lib/i18n.js';

/** The exact phrase the server uses for a gap, so the UI can mirror it. */
const NOT_COVERED = 'not covered in your material';

const SIGNAL_LABELS = [
  ['recurringTerms', 'recurring terms', 'বারবার আসা শব্দ'],
  ['sentencesScanned', 'usable sentences', 'ব্যবহারযোগ্য বাক্য'],
  ['relationsBetweenTerms', 'stated connections between terms', 'শব্দগুলোর মধ্যে বলা সম্পর্ক'],
  ['sequenceSentences', 'ordered-step sentences', 'ধাপে ধাপে সাজানো বাক্য'],
  ['datedSentences', 'dated sentences', 'তারিখসহ বাক্য'],
  ['comparisonSentences', 'contrast sentences', 'তুলনামূলক বাক্য'],
];

/**
 * The server prefixes a gap with what kind of part it is ("Prerequisite not
 * covered in your material: ..."). The label already says the kind, so show
 * only the detail after the fixed phrase.
 */
function gapDetail(note) {
  const text = String(note ?? '').trim();
  const at = text.toLowerCase().indexOf(NOT_COVERED);
  if (at === -1) return text;
  return text.slice(at + NOT_COVERED.length).replace(/^[\s:.-]+/, '');
}

/** Compact source chips for one part's citations. */
function PartSources({ ids, citations }) {
  const found = (ids ?? []).map((id) => citations.find((c) => c.id === id)).filter(Boolean);
  if (found.length === 0) return null;
  return (
    <ul className="path-cites">
      {found.map((citation) => (
        <li key={`${citation.id}-${citation.passageId}`}>
          <a
            className="path-cite"
            href={hrefTo('/materials', { id: citation.materialId })}
            title={citation.snippet}
          >
            <Icon name="quote" size={12} />
            <span>
              [{citation.id}] {citation.documentName} · {bilingual('p.', 'পৃ.')} {citation.pageNumber}
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** A plain text part: a gap states itself, a covered part quotes the source. */
function PartBlock({ label, icon, part, citations, children }) {
  if (!part) return null;
  return (
    <div className={`path-part${part.covered ? '' : ' path-part--gap'}`}>
      <p className="path-part__label">
        <Icon name={icon} size={14} />
        <span>{label}</span>
      </p>
      {part.covered ? (
        <>
          {part.concept ? (
            <p className="path-part__concept">
              {bilingual('Builds on', 'এর ভিত্তি')} <strong>{part.concept}</strong>
            </p>
          ) : null}
          <p className="path-part__text">{part.text}</p>
          <PartSources ids={part.sourceIds} citations={citations} />
        </>
      ) : (
        <p className="path-part__gap">
          <span className="path-gap">{bilingual(NOT_COVERED, 'আপনার উপকরণে নেই')}</span>
          {gapDetail(part.note) ? <span className="path-part__note">{gapDetail(part.note)}</span> : null}
        </p>
      )}
      {children}
    </div>
  );
}

/** The recall question hides its answer until the learner asks for it. */
function RecallBlock({ question, citations, revealed, onReveal }) {
  if (!question) return null;
  if (!question.covered) {
    return (
      <div className="path-part path-part--gap">
        <p className="path-part__label">
          <Icon name="lightbulb" size={14} />
          <span>{bilingual('Recall question', 'স্মরণ প্রশ্ন')}</span>
        </p>
        <p className="path-part__gap">
          <span className="path-gap">{bilingual(NOT_COVERED, 'আপনার উপকরণে নেই')}</span>
          {gapDetail(question.note) ? <span className="path-part__note">{gapDetail(question.note)}</span> : null}
        </p>
      </div>
    );
  }
  return (
    <div className="path-part">
      <p className="path-part__label">
        <Icon name="lightbulb" size={14} />
        <span>{bilingual('Recall question', 'স্মরণ প্রশ্ন')}</span>
      </p>
      <p className="path-part__question">{question.prompt}</p>
      {revealed ? (
        <div className="path-answer">
          <p className="path-part__eyebrow">{bilingual('Answer', 'উত্তর')}</p>
          <p className="path-part__text">{question.answer}</p>
          <PartSources ids={question.sourceIds} citations={citations} />
        </div>
      ) : (
        <div className="row-actions">
          <Button variant="secondary" size="sm" icon="eye" onClick={onReveal}>
            {bilingual('Show the answer', 'উত্তর দেখান')}
          </Button>
          <span className="muted-xs">
            {bilingual(
              'Say it out loud first — the answer comes straight from your material.',
              'আগে মুখে বলে নিন — উত্তর সোজা আপনার উপকরণ থেকেই আসে।',
            )}
          </span>
        </div>
      )}
    </div>
  );
}

/** The step's studio picture, built on demand and then stored on the path. */
function VisualBlock({ step, busy, onBuild, partKey, onSelect }) {
  const support = step.visual;
  if (!support) return null;

  if (!support.supported) {
    return (
      <div className="path-part path-part--gap">
        <p className="path-part__label">
          <Icon name="sitemap" size={14} />
          <span>{bilingual('Visual', 'ছবি')}</span>
        </p>
        <p className="path-part__gap">
          <span className="path-gap">{bilingual('no visual built', 'কোনো ছবি তৈরি হয়নি')}</span>
          <span className="path-part__note">{support.reason}</span>
        </p>
      </div>
    );
  }

  if (!support.visual) {
    return (
      <div className="path-part">
        <p className="path-part__label">
          <Icon name="sitemap" size={14} />
          <span>{bilingual('Visual', 'ছবি')} · {support.label}</span>
        </p>
        <p className="path-part__text">
          {bilingual(
            `The passages for this step carry enough structure for a ${String(support.label ?? '').toLowerCase()}. Build it here — it comes from the Visual Study Studio, with the same citations and the same honesty rules.`,
            'এই ধাপের অংশগুলোতে যথেষ্ট কাঠামো আছে। এখানে ছবিটি তৈরি করুন — এটি ভিজ্যুয়াল স্টুডিও থেকেই আসে, একই উৎস ও একই সততার নিয়মে।',
          )}
        </p>
        <div className="row-actions">
          <Button variant="secondary" size="sm" icon="eye" loading={busy} disabled={busy} onClick={onBuild}>
            {bilingual('Build this visual', 'এই ছবিটি তৈরি করুন')}
          </Button>
        </div>
      </div>
    );
  }

  const visualCitations = support.citations ?? [];
  return (
    <div className="path-part">
      <p className="path-part__label">
        <Icon name="sitemap" size={14} />
        <span>{bilingual('Visual', 'ছবি')} · {support.label}</span>
      </p>
      <div className="viz-layout path-viz">
        <div className="viz-layout__canvas">
          <VisualCanvas visual={support.visual} selected={partKey} onSelect={onSelect} />
        </div>
        <aside className="viz-layout__panel">
          <DetailPanel
            part={resolvePart(support.visual, partKey)}
            citations={visualCitations}
            kindLabel={support.label}
            onClose={() => onSelect(null)}
          />
        </aside>
      </div>
      <details className="viz-text">
        <summary>
          <Icon name="file" size={14} /> {bilingual('Accessible text version of this visual', 'এই ছবির পাঠযোগ্য লেখা')}
        </summary>
        <pre className="viz-text__body">{support.visual.textVersion}</pre>
      </details>
    </div>
  );
}

function PathStep({
  step,
  index,
  total,
  citations,
  expanded,
  onToggle,
  answerRevealed,
  onReveal,
  onToggleComplete,
  completing,
  onBuildVisual,
  visualBusy,
  partKey,
  onSelectPart,
  onContinue,
}) {
  return (
    <li className={`path-step${step.completed ? ' path-step--done' : ''}${expanded ? ' path-step--open' : ''}`}>
      <button type="button" className="path-step__head" onClick={onToggle} aria-expanded={expanded}>
        <span className="path-step__index" aria-hidden="true">
          {step.completed ? <Icon name="check" size={14} /> : index + 1}
        </span>
        <span className="path-step__heading">
          <span className="path-step__title">{step.title}</span>
          <span className="path-step__meta">
            {bilingual(
              `Step ${index + 1} of ${total} · ${step.sourceIds.length} source${pluralise(step.sourceIds.length, '', 's')}`,
              `ধাপ ${index + 1}/${total} · ${step.sourceIds.length}টি উৎস`,
            )}
          </span>
        </span>
        <span className="path-step__state">
          {step.completed ? (
            <Badge tone="success" icon="check">
              {bilingual('Completed', 'সম্পন্ন')}
            </Badge>
          ) : null}
        </span>
        <Icon name={expanded ? 'chevronDown' : 'chevronRight'} size={16} className="path-step__chevron" />
      </button>

      {expanded ? (
        <div className="path-step__body">
          <PartBlock
            label={bilingual('Prerequisite', 'পূর্বজ্ঞান')}
            icon="flag"
            part={step.prerequisite}
            citations={citations}
          />
          <PartBlock
            label={bilingual('Explanation', 'ব্যাখ্যা')}
            icon="lightbulb"
            part={step.explanation}
            citations={citations}
          />
          <VisualBlock
            step={step}
            busy={visualBusy}
            onBuild={onBuildVisual}
            partKey={partKey}
            onSelect={onSelectPart}
          />
          <PartBlock
            label={bilingual('Worked example', 'সমাধান করা উদাহরণ')}
            icon="quote"
            part={step.example}
            citations={citations}
          />
          <RecallBlock
            question={step.question}
            citations={citations}
            revealed={answerRevealed}
            onReveal={onReveal}
          />

          <div className="path-step__actions">
            <Button
              variant={step.completed ? 'secondary' : 'primary'}
              size="sm"
              icon="check"
              loading={completing}
              onClick={() => onToggleComplete(!step.completed)}
            >
              {step.completed
                ? bilingual('Mark as not done', 'অসম্পন্ন হিসেবে চিহ্নিত করুন')
                : bilingual('Mark this step complete', 'এই ধাপ সম্পন্ন করুন')}
            </Button>
            {index < total - 1 ? (
              <Button variant="secondary" size="sm" iconRight="chevronRight" onClick={onContinue}>
                {bilingual(`Continue to step ${index + 2}`, `ধাপ ${index + 2}-এ যান`)}
              </Button>
            ) : step.completed ? (
              <span className="muted-xs">{bilingual('That was the last step of this path.', 'এটিই এই পথের শেষ ধাপ।')}</span>
            ) : null}
          </div>
        </div>
      ) : null}
    </li>
  );
}

export default function LearningPathPage() {
  const { materials, materialsState, notify } = useApp();
  const route = useRoute();
  const urlId = route.params.get('id');

  const ready = useMemo(() => materials.filter((m) => m.status === 'ready'), [materials]);

  const [scope, setScope] = useState(() => {
    const fromUrl = route.params.get('ids');
    return fromUrl ? fromUrl.split(',').filter(Boolean) : [];
  });
  const [topic, setTopic] = useState('');
  const [record, setRecord] = useState(null);
  const [state, setState] = useState('idle'); // idle | loading
  const [refusal, setRefusal] = useState(null);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState([]);
  const [savedState, setSavedState] = useState('loading');

  const [openStepId, setOpenStepId] = useState(null);
  const [revealed, setRevealed] = useState({}); // stepId -> true
  const [completing, setCompleting] = useState(null); // stepId
  const [visualBusy, setVisualBusy] = useState(null); // stepId
  const [partKeys, setPartKeys] = useState({}); // stepId -> part key

  const firstOpenStep = (path) =>
    path.steps.find((step) => !step.completed)?.id ?? path.steps[0]?.id ?? null;

  const loadSaved = useCallback(async () => {
    setSavedState('loading');
    try {
      const data = await api.listPaths();
      setSaved(data.paths ?? []);
      setSavedState('ready');
    } catch {
      setSavedState('error');
    }
  }, []);

  useEffect(() => {
    loadSaved();
  }, [loadSaved]);

  // A link like #/path?id=<uuid> reopens a saved path where it was left.
  useEffect(() => {
    if (!urlId) return undefined;
    let cancelled = false;
    setError(null);
    api
      .getPath(urlId)
      .then((data) => {
        if (cancelled) return;
        setRecord(data.path);
        setOpenStepId(firstOpenStep(data.path));
      })
      .catch((err) => {
        if (!cancelled) setError(err);
      });
    return () => {
      cancelled = true;
    };
  }, [urlId]);

  const generate = useCallback(async () => {
    setState('loading');
    setRefusal(null);
    setError(null);
    try {
      const data = await api.generatePath({
        topic: topic.trim(),
        materialIds: scope.length ? scope : null,
      });
      setRecord(data.path);
      setOpenStepId(firstOpenStep(data.path));
      setRevealed({});
      setPartKeys({});
      setState('idle');
      loadSaved();
    } catch (err) {
      setState('idle');
      if (err?.status === 422) setRefusal(err);
      else setError(err);
    }
  }, [topic, scope, loadSaved]);

  const openSaved = useCallback(async (id) => {
    setState('loading');
    setRefusal(null);
    setError(null);
    try {
      const data = await api.getPath(id);
      setRecord(data.path);
      setOpenStepId(firstOpenStep(data.path));
      setRevealed({});
      setPartKeys({});
    } catch (err) {
      setError(err);
    } finally {
      setState('idle');
    }
  }, []);

  const removeSaved = useCallback(
    async (id) => {
      try {
        await api.deletePath(id);
        setSaved((list) => list.filter((item) => item.id !== id));
        if (record?.id === id) {
          setRecord(null);
          setOpenStepId(null);
        }
        notify(bilingual('Learning path deleted', 'শেখার পথ মুছে ফেলা হয়েছে'), 'success');
      } catch (err) {
        notify(err.message, 'error');
      }
    },
    [record, notify],
  );

  const toggleComplete = useCallback(
    async (stepId, completed) => {
      if (!record) return;
      setCompleting(stepId);
      try {
        const data = await api.setStepCompleted(record.id, stepId, completed);
        setRecord(data.path);
        setSaved((list) =>
          list.map((item) =>
            item.id === data.path.id
              ? { ...item, completed: data.path.steps.filter((s) => s.completed).length }
              : item,
          ),
        );
      } catch (err) {
        notify(err.message, 'error');
      } finally {
        setCompleting(null);
      }
    },
    [record, notify],
  );

  const buildVisual = useCallback(
    async (stepId) => {
      if (!record) return;
      setVisualBusy(stepId);
      try {
        const data = await api.generateStepVisual(record.id, stepId);
        setRecord((current) => ({
          ...current,
          steps: current.steps.map((step) => (step.id === stepId ? { ...step, visual: data.visual } : step)),
        }));
      } catch (err) {
        notify(err.message, 'error');
      } finally {
        setVisualBusy(null);
      }
    },
    [record, notify],
  );

  const copyText = useCallback(async () => {
    if (!record?.textVersion) return;
    try {
      await navigator.clipboard.writeText(record.textVersion);
      notify(bilingual('Text version copied to the clipboard', 'লেখাটি ক্লিপবোর্ডে কপি হয়েছে'), 'success');
    } catch {
      notify(bilingual('Your browser blocked clipboard access.', 'আপনার ব্রাউজার ক্লিপবোর্ড ব্যবহার করতে দেয়নি।'), 'error');
    }
  }, [record, notify]);

  const counters = useMemo(() => {
    if (!record) return { total: 0, completed: 0 };
    return {
      total: record.steps.length,
      completed: record.steps.filter((step) => step.completed).length,
    };
  }, [record]);

  const kindLabelOf = (item) =>
    item === 'live' ? bilingual('Live model', 'লাইভ মডেল') : bilingual('Local extractive', 'লোকাল এক্সট্রাকটিভ');

  if (materialsState !== 'loading' && ready.length === 0) {
    return (
      <div className="page">
        <PageEmptyState
          accent="16, 185, 129"
          illustration={<PathArt />}
          pills={[
            bilingual('Step 1: prerequisite', 'ধাপ ১: পূর্বজ্ঞান'),
            bilingual('Step 2: explanation', 'ধাপ ২: ব্যাখ্যা'),
            bilingual('Step 3: visual & example', 'ধাপ ৩: ছবি ও উদাহরণ'),
            bilingual('Step 4: recall & quiz', 'ধাপ ৪: পুনরুচ্চারণ ও কুইজ'),
          ]}
          pillPlacements={[
            { left: '0%', top: '62%' },
            { left: '34%', top: '34%' },
            { left: '68%', top: '42%' },
            { right: '0%', top: '24%' },
          ]}
          title={bilingual('Nothing to learn a path from yet', 'শেখার পথ বানানোর উপকরণ এখনও নেই')}
          subtitle={bilingual(
            'A learning path is built only from your own indexed material — every step quotes the passage it came from. Upload a chapter, notes or a lecture PDF first.',
            'শেখার পথ শুধু আপনার ইনডেক্স করা উপকরণ থেকেই তৈরি হয় — প্রতিটি ধাপ তার অংশের উদ্ধৃতি দেয়। আগে একটি অধ্যায়, নোট বা লেকচার পিডিএফ আপলোড করুন।',
          )}
          primary={{ label: bilingual('Go to My Materials', 'আমার উপকরণে যান'), href: '#/materials', icon: 'upload' }}
          secondary={{ label: bilingual('Upload New Document', 'নতুন নথি আপলোড'), href: '#/materials', icon: 'plus' }}
          sectionHeading={bilingual('What you can do here', 'এখানে কী করতে পারবেন')}
          features={[
            {
              icon: 'route',
              title: bilingual('Structured stepping stones', 'সাজানো ধাপ'),
              description: bilingual(
                'Break complex topics into bite-sized steps: prerequisites, core explanations and examples.',
                'জটিল বিষয়কে ছোট ধাপে ভাগ করুন: পূর্বজ্ঞান, মূল ব্যাখ্যা ও উদাহরণ।',
              ),
            },
            {
              icon: 'quote',
              title: bilingual('Source-cited explanations', 'উদ্ধৃতিসহ ব্যাখ্যা'),
              description: bilingual(
                'Every step and definition quotes your uploaded material, with the page it came from.',
                'প্রতিটি ধাপ ও সংজ্ঞা আপনার আপলোড করা উপকরণ ও তার পৃষ্ঠা উদ্ধৃত করে।',
              ),
            },
            {
              icon: 'target',
              title: bilingual('Recall and review', 'মনে করা ও পুনরালোচনা'),
              description: bilingual(
                'Check your mastery at each milestone with contextual recall prompts and quizzes.',
                'প্রতিটি ধাপে প্রসঙ্গভিত্তিক প্রশ্ন ও কুইজ দিয়ে আয়ত্ত যাচাই করুন।',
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
        title={bilingual('What do you want to learn?', 'আপনি কী শিখতে চান?')}
        subtitle={bilingual(
          'Pick one narrow topic. The path is built from your indexed material and breaks it into short, ordered steps — and where the material is silent, the step says so instead of guessing.',
          'একটি নির্দিষ্ট বিষয় বেছে নিন। আপনার ইনডেক্স করা উপকরণ থেকে পথ তৈরি হয় এবং তা ছোট, সাজানো ধাপে ভাগ হয় — উপকরণে যা নেই, ধাপটি অনুমান না করে তা-ই বলে।',
        )}
      >
        <div className="stack-sm">
          <ScopePicker
            materials={materials}
            selected={scope}
            onChange={setScope}
            noun={bilingual('documents', 'নথি')}
            verb={bilingual('Building from', 'তৈরি হচ্ছে')}
          />

          <Field
            label={bilingual('Topic', 'বিষয়')}
            hint={bilingual(
              'One concept works best — e.g. photosynthesis, recursion, the Calvin cycle. Leave it blank to work through the whole selection in source order.',
              'একটি ধারণাই ভালো কাজ করে — যেমন সালোকসংশ্লেষণ, রিকার্শন, ক্যালভিন চক্র। ফাঁকা রাখলে পুরো নির্বাচন উৎসের ক্রমে দেখা হবে।',
            )}
          >
            {({ id, ...aria }) => (
              <input
                id={id}
                {...aria}
                className="ls-input"
                type="text"
                maxLength={300}
                value={topic}
                placeholder={bilingual('e.g. photosynthesis, recursion, chapter 4', 'যেমন: সালোকসংশ্লেষণ, রিকার্শন, অধ্যায় ৪')}
                onChange={(e) => setTopic(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    generate();
                  }
                }}
              />
            )}
          </Field>

          <div className="row-actions">
            <Button icon="route" loading={state === 'loading'} disabled={state === 'loading'} onClick={generate}>
              {record
                ? bilingual('Build another path', 'আরেকটি পথ তৈরি করুন')
                : bilingual('Build my learning path', 'আমার শেখার পথ তৈরি করুন')}
            </Button>
            <span className="muted-xs">
              {scope.length > 0
                ? bilingual(
                    `${scope.length} document${pluralise(scope.length, '', 's')} selected`,
                    `${scope.length}টি নথি বেছে নেওয়া হয়েছে`,
                  )
                : bilingual(
                    `Using all ${ready.length} ready document${pluralise(ready.length, '', 's')}`,
                    `সব ${ready.length}টি প্রস্তুত নথি ব্যবহার হচ্ছে`,
                  )}
            </span>
          </div>
        </div>

        {state === 'loading' ? (
          <LoadingPanel
            label={bilingual('Reading your material and ordering the steps', 'আপনার উপকরণ পড়ে ধাপগুলো সাজানো হচ্ছে')}
            rows={4}
          />
        ) : null}

        {error ? (
          <ErrorPanel
            error={error}
            title={bilingual('Could not build the learning path', 'শেখার পথ তৈরি করা যায়নি')}
            onRetry={generate}
          />
        ) : null}

        {refusal ? (
          <Alert tone="warning" title={bilingual('Your material cannot support that path yet', 'আপনার উপকরণ এখনও এই পথ সমর্থন করতে পারে না')}>
            <p>{refusal.message}</p>
            {refusal.details?.found ? (
              <details className="viz-signals">
                <summary>{bilingual('What was actually found in your text', 'আপনার লেখায় আসলে যা পাওয়া গেছে')}</summary>
                <ul className="viz-signals__list">
                  {SIGNAL_LABELS.map(([key, label, bnLabel]) => (
                    <li key={key}>
                      <strong>{refusal.details.found[key] ?? 0}</strong> {bilingual(label, bnLabel)}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
            <p>
              {bilingual('Nothing was invented to fill the gap. Try a broader topic, select more documents, or ask the', 'ঘাটতি ভরাতে কিছু বানানো হয়নি। আরও বিস্তৃত বিষয় নিন, বেশি নথি বেছে নিন, অথবা')}{' '}
              <a href="#/chat">{bilingual('AI Teacher', 'এআই শিক্ষক')}</a>{' '}
              {bilingual('about it instead.', 'কে এটি জিজ্ঞাসা করুন।')}
            </p>
            {refusal.requestId ? (
              <p className="muted-xs">
                {bilingual('Request id', 'রিকোয়েস্ট আইডি')}: {refusal.requestId}
              </p>
            ) : null}
          </Alert>
        ) : null}
      </Card>

      {record ? (
        <Card
          className="path-record"
          title={record.topic}
          subtitle={
            bilingual(
              `${counters.completed} of ${counters.total} step${pluralise(counters.total, '', 's')} completed · ${record.citations?.length ?? 0} citation${pluralise(record.citations?.length ?? 0, '', 's')} · ${record.stats?.documents?.length ?? 0} document${pluralise(record.stats?.documents?.length ?? 0, '', 's')}`,
              `${counters.total}টি ধাপের ${counters.completed}টি সম্পন্ন · ${record.citations?.length ?? 0}টি উৎস · ${record.stats?.documents?.length ?? 0}টি নথি`,
            )
          }
          actions={
            <div className="row-actions">
              <Badge
                tone={record.generationMode === 'live' ? 'success' : 'neutral'}
                icon={record.generationMode === 'live' ? 'sparkles' : 'shield'}
              >
                {kindLabelOf(record.generationMode)}
              </Badge>
              <Button
                variant="danger"
                size="sm"
                icon="trash"
                onClick={() => removeSaved(record.id)}
                title={bilingual(`Delete “${record.topic}”`, `“${record.topic}” মুছে ফেলুন`)}
              >
                {bilingual('Delete', 'মুছুন')}
              </Button>
            </div>
          }
        >
          <div className="stack-sm">
            {record.warnings?.map((warning, index) => (
              <Alert key={index} tone="warning" title={bilingual('Worth knowing', 'জেনে রাখা ভালো')}>
                <p>{typeof warning === 'string' ? warning : warning.message}</p>
              </Alert>
            ))}

            <ProgressBar
              label={bilingual(
                `${counters.completed} of ${counters.total} steps completed`,
                `${counters.total}টি ধাপের ${counters.completed}টি সম্পন্ন`,
              )}
              value={counters.completed}
              max={counters.total}
            />

            <ol className="path-steps">
              {record.steps.map((step, index) => (
                <PathStep
                  key={step.id}
                  step={step}
                  index={index}
                  total={counters.total}
                  citations={record.citations ?? []}
                  expanded={openStepId === step.id}
                  onToggle={() => setOpenStepId(openStepId === step.id ? null : step.id)}
                  answerRevealed={Boolean(revealed[step.id])}
                  onReveal={() => setRevealed((current) => ({ ...current, [step.id]: true }))}
                  onToggleComplete={(completed) => toggleComplete(step.id, completed)}
                  completing={completing === step.id}
                  onBuildVisual={() => buildVisual(step.id)}
                  visualBusy={visualBusy === step.id}
                  partKey={partKeys[step.id] ?? null}
                  onSelectPart={(key) => setPartKeys((current) => ({ ...current, [step.id]: key }))}
                  onContinue={() => {
                    setOpenStepId(record.steps[index + 1]?.id ?? step.id);
                  }}
                />
              ))}
            </ol>

            <details className="viz-text">
              <summary>
                <Icon name="file" size={14} /> {bilingual('Accessible text version of this path', 'এই পথের পাঠযোগ্য লেখা')}
              </summary>
              <p className="muted-xs">
                {bilingual(
                  'The whole path as plain text — for screen readers, notes, or a small screen. Gaps are written out in words.',
                  'পুরো পথ সাধারণ লেখা হিসেবে — স্ক্রিন রিডার, নোট বা ছোট পর্দার জন্য। ঘাটতিগুলো কথায় লেখা।',
                )}
              </p>
              <pre className="viz-text__body">{record.textVersion}</pre>
              <div className="row-actions">
                <Button variant="secondary" size="sm" icon="quote" onClick={copyText}>
                  {bilingual('Copy text version', 'লেখাটি কপি করুন')}
                </Button>
              </div>
            </details>

            {record.citations?.length ? (
              <>
                <h3 className="subhead">{bilingual('Every source this path cites', 'এই পথে উদ্ধৃত সব উৎস')}</h3>
                <div className="source-list">
                  {record.citations.map((citation) => (
                    <SourceCard
                      key={`${citation.id}-${citation.passageId}`}
                      citation={citation}
                      onInspect={() => navigate(`/materials?id=${encodeURIComponent(citation.materialId)}`)}
                    />
                  ))}
                </div>
              </>
            ) : null}

            <p className="muted-xs provenance">{record.provenance}</p>
          </div>
        </Card>
      ) : null}

      {!record && state === 'idle' && !refusal && !error ? (
        <Alert tone="info" title={bilingual('How a path stays honest', 'কীভাবে পথটি সৎ থাকে')}>
          <p>
            {bilingual(
              'Steps are earned from your text, not filled in around it. Each one quotes the passage behind its prerequisite, explanation and example, and a part your material does not cover says',
              'ধাপগুলো আপনার লেখা থেকেই আসে, তার চারপাশ ভরাট করা হয় না। প্রতিটি ধাপ পূর্বজ্ঞান, ব্যাখ্যা ও উদাহরণের অংশ উদ্ধৃত করে, আর আপনার উপকরণে না থাকা অংশ বলে',
            )}{' '}
            <strong>{bilingual(NOT_COVERED, 'আপনার উপকরণে নেই')}</strong>{' '}
            {bilingual(
              '— a path with a named gap is more useful than one with an invented fact.',
              '— নাম দেওয়া ঘাটতিসহ পথ বানানো তথ্যের চেয়ে বেশি কাজে লাগে।',
            )}
          </p>
        </Alert>
      ) : null}

      {savedState === 'loading' ? (
        <LoadingPanel label={bilingual('Loading your saved paths', 'আপনার সংরক্ষিত পথ লোড হচ্ছে')} rows={2} />
      ) : null}

      {savedState === 'ready' && saved.length > 0 ? (
        <Card
          title={bilingual('Saved paths', 'সংরক্ষিত পথ')}
          subtitle={bilingual(
            'Stored with their citations and your progress — reopen one any time.',
            'উৎস ও আপনার অগ্রগতিসহ সংরক্ষিত — যেকোনো সময় আবার খুলুন।',
          )}
        >
          <ul className="material-list material-list--compact">
            {saved.map((item) => (
              <li key={item.id} className="material-row">
                <span className="material-row__icon">
                  <Icon name="route" size={16} />
                </span>
                <div className="material-row__main">
                  <div className="material-row__title-row">
                    <span className="material-row__name" title={item.topic}>
                      {item.topic}
                    </span>
                    <Badge tone={item.completed >= item.steps ? 'success' : 'neutral'}>
                      {item.completed}/{item.steps} {bilingual('done', 'সম্পন্ন')}
                    </Badge>
                  </div>
                  <div className="material-row__meta">
                    <span>
                      {bilingual(
                        `${item.steps} step${pluralise(item.steps, '', 's')} · ${item.citations} citation${pluralise(item.citations, '', 's')}`,
                        `${item.steps}টি ধাপ · ${item.citations}টি উৎস`,
                      )}
                    </span>
                    <span>{formatDate(item.updatedAt ?? item.createdAt, { withTime: false })}</span>
                  </div>
                </div>
                <div className="material-row__actions">
                  <Button variant="secondary" size="sm" icon="eye" onClick={() => openSaved(item.id)}>
                    {bilingual('Open', 'খুলুন')}
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    icon="trash"
                    onClick={() => removeSaved(item.id)}
                    title={bilingual(`Delete “${item.topic}”`, `“${item.topic}” মুছে ফেলুন`)}
                  >
                    {bilingual('Delete', 'মুছুন')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}

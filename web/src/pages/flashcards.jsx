/**
 * Flashcards: active recall over your own material.
 *
 * The question is shown first; the answer (with its source document and page)
 * appears only when the learner asks for it. Grading is Again / Hard / Good /
 * Easy, recorded per card so the deck can show what to revisit. The grades are
 * the learner's own self-assessment — the app never turns them into a score or
 * a claim about ability.
 *
 * In local/demo mode the deck is built from definition sentences in the
 * material itself, so every answer is a verbatim sentence from the learner's
 * own documents. When the material cannot support a useful card the server
 * refuses with an explanation, and this page shows that explanation rather
 * than an empty deck.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { serverText } from '../lib/serverText.js';
import { useApp } from '../store/AppContext.jsx';
import { Icon } from '../components/Icons.jsx';
import PageEmptyState from '../components/PageEmptyState.jsx';
import { FlashArt } from '../components/EmptyArt.jsx';
import { ScopePicker } from '../components/ScopePicker.jsx';
import { readSnapshot, saveSnapshot } from '../lib/offline.js';

/** How hard the cards in a deck are. Chosen from the class saved on the profile. */
const DIFFICULTY_LABELS = {
  foundation: { en: 'Foundation', bn: 'ফাউন্ডেশন' },
  standard: { en: 'Standard', bn: 'সাধারণ' },
  challenge: { en: 'Challenge', bn: 'চ্যালেঞ্জ' },
};

/**
 * The class-based default, matching defaultQuizDifficulty on the server.
 * Class 1–8 foundation, Class 9–10 standard, Class 11–12, HSC and University
 * challenge. No saved class means standard. This label is only a preview; the
 * server still decides the deck difficulty when no override is sent.
 */
function classDifficulty(levelId) {
  const numbered = /^class-(\d{1,2})$/.exec(levelId ?? '');
  if (numbered) {
    const number = Number(numbered[1]);
    if (number <= 8) return 'foundation';
    if (number <= 10) return 'standard';
    return 'challenge';
  }
  if (levelId === 'hsc' || levelId === 'university') return 'challenge';
  return 'standard';
}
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
  StatTile,
} from '../components/ui.jsx';
import { formatRelative, pluralise, truncate } from '../lib/format.js';

const GRADES = [
  { id: 'again', label: 'Again', hint: 'I forgot this', tone: 'danger' },
  { id: 'hard', label: 'Hard', hint: 'Barely remembered', tone: 'warning' },
  { id: 'good', label: 'Good', hint: 'Remembered with effort', tone: 'accent' },
  { id: 'easy', label: 'Easy', hint: 'Knew it instantly', tone: 'success' },
];

const GRADE_TONES = Object.fromEntries(GRADES.map((g) => [g.id, g.tone]));

/** Bangla labels for the four self-assessment grades. */
const GRADE_BANGLA = {
  again: { label: 'আবার', hint: 'ভুলে গেছি' },
  hard: { label: 'কঠিন', hint: 'কষ্ট করে মনে আছে' },
  good: { label: 'ভালো', hint: 'চেষ্টা করে মনে আছে' },
  easy: { label: 'সহজ', hint: 'সাথে সাথে মনে ছিল' },
};
const gradeText = (grade, bn) => (bn ? GRADE_BANGLA[grade.id] ?? grade : { label: grade.label, hint: grade.hint });

/** Fisher–Yates so each session reorders the deck without changing the server copy. */
function shuffle(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function GeneratorForm({
  limits,
  materials,
  onGenerated,
  onError,
  busy,
  setBusy,
  savedLevelId = null,
  savedLevelLabel = null,
}) {
  const { language: uiLanguage } = useApp();
  const bn = uiLanguage === 'bn';
  const [topic, setTopic] = useState('');
  const [count, setCount] = useState(10);
  const [language, setLanguage] = useState('auto');
  const [scope, setScope] = useState([]);
  // 'auto' follows the saved class; a named value is kept for this deck only.
  const [difficulty, setDifficulty] = useState('auto');

  const maxCards = limits?.maxFlashcards ?? 20;
  const fromClass = classDifficulty(savedLevelId);
  const effectiveDifficulty = difficulty === 'auto' ? fromClass : difficulty;
  const difficultyLabel = DIFFICULTY_LABELS[effectiveDifficulty]?.[bn ? 'bn' : 'en'] ?? effectiveDifficulty;

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await api.generateFlashcards({
        topic: topic.trim(),
        cardCount: Number(count),
        materialIds: scope.length ? scope : null,
        language: language === 'auto' ? null : language,
        // Omitted for "from your class", so the server re-reads the saved
        // profile and the deck stores the difficulty it actually used.
        difficulty: difficulty === 'auto' ? null : difficulty,
      });
      onGenerated(result);
    } catch (err) {
      // Without this the request failed silently: the button stopped loading
      // and the page stayed as it was, so it looked as if nothing happened.
      onError?.(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      title={bn ? 'ডেক তৈরি করুন' : 'Create a deck'}
      subtitle={
        bn
          ? 'কার্ড কেবল আপনার সূচিবদ্ধ প্যাসেজ থেকে লেখা হয় — শূন্যতা ভরতে কিছু বানানো হয় না।'
          : 'Cards are written from your indexed passages only — nothing is invented to fill a gap.'
      }
    >
      <form className="quiz-form" onSubmit={submit}>
        <div className="quiz-form__row">
          <Field
            label={bn ? 'বিষয়ের কেন্দ্রবিন্দু' : 'Topic focus'}
            hint={bn ? 'পুরো নির্বাচন কভার করতে ফাঁকা রাখুন।' : 'Leave blank to cover the whole selection.'}
          >
            {({ id }) => (
              <input
                id={id}
                className="ls-input"
                type="text"
                value={topic}
                placeholder={bn ? 'যেমন: নরমালাইজেশন, অধ্যায় ২, ACID' : 'e.g. normalisation, chapter 2, ACID properties'}
                onChange={(e) => setTopic(e.target.value)}
              />
            )}
          </Field>
          <Field label={bn ? 'কার্ড সংখ্যা' : 'Cards'}>
            {({ id }) => (
              <select id={id} className="ls-input" value={count} onChange={(e) => setCount(e.target.value)}>
                {Array.from({ length: maxCards }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>
                    {bn ? `${n}টি কার্ড` : `${n} card${n === 1 ? '' : 's'}`}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field
            label={bn ? 'ভাষা' : 'Language'}
            hint={bn ? 'ডিফল্টভাবে কার্ড আপনার উপকরণের ভাষা অনুসরণ করে।' : 'By default cards follow the language your material is written in.'}
          >
            {({ id }) => (
              <select id={id} className="ls-input" value={language} onChange={(e) => setLanguage(e.target.value)}>
                <option value="auto">{bn ? 'উপকরণ অনুসরণ করুন' : 'Follow the material'}</option>
                <option value="en">English</option>
                <option value="bn">বাংলা (Bangla)</option>
              </select>
            )}
          </Field>
          <Field
            label={bn ? 'কাঠিন্য' : 'Difficulty'}
            hint={
              difficulty === 'auto'
                ? savedLevelLabel
                  ? bn
                    ? `আপনার শ্রেণি (${savedLevelLabel}) অনুযায়ী: ${difficultyLabel}।`
                    : `From your class (${savedLevelLabel}): ${difficultyLabel}.`
                  : bn
                    ? `সংরক্ষিত শ্রেণি নেই, তাই ${difficultyLabel} ব্যবহার হবে।`
                    : `No saved class, so ${difficultyLabel} is used.`
                : bn
                  ? `এই ডেকের কাঠিন্য: ${difficultyLabel}।`
                  : `This deck will use ${difficultyLabel}.`
            }
          >
            {({ id }) => (
              <select id={id} className="ls-input" value={difficulty} onChange={(e) => setDifficulty(e.target.value)}>
                <option value="auto">{bn ? 'আপনার শ্রেণি অনুযায়ী' : 'From your class'}</option>
                <option value="foundation">{bn ? 'ফাউন্ডেশন' : 'Foundation'}</option>
                <option value="standard">{bn ? 'সাধারণ' : 'Standard'}</option>
                <option value="challenge">{bn ? 'চ্যালেঞ্জ' : 'Challenge'}</option>
              </select>
            )}
          </Field>
        </div>

        <ScopePicker materials={materials} selected={scope} onChange={setScope} noun="documents" />

        <div className="quiz-form__actions">
          <Button type="submit" icon="sparkles" loading={busy}>
            {bn ? 'ডেক তৈরি করুন' : 'Create deck'}
          </Button>
          <span className="muted-xs">
            {bn
              ? `আপনার উপকরণ ${count}টি কার্ড সমর্থন করতে না পারলে সার্ভার তথ্য বানিয়ে না করে কম কার্ড বানায়। এই ডেকের কাঠিন্য: ${difficultyLabel}। পুরোনো ডেক অপরিবর্তিত থাকে।`
              : `If your material cannot support ${count} cards, the server builds fewer rather than inventing facts. This deck uses ${difficultyLabel}. Older decks are not changed.`}
          </span>
        </div>
      </form>
    </Card>
  );
}

function GenerationNotices({ meta }) {
  const { language } = useApp();
  const bn = language === 'bn';
  return (
    <>
      {meta?.warnings?.length ? (
        <Alert tone="warning" title={bn ? 'এই কার্ডগুলো সম্পর্কে' : 'About these cards'}>
          <ul className="ls-list ls-list--compact">
            {meta.warnings.map((warning, i) => (
              <li key={warning.code ?? i}>{warning.message}</li>
            ))}
          </ul>
        </Alert>
      ) : null}
      {meta?.fallback ? (
        <Alert tone="warning" title={bn ? 'এআই প্রোভাইডার ব্যবহার করা যায়নি' : 'The AI provider could not be used'}>
          <p>
            {meta.fallback.message}{' '}
            {bn ? 'এই কার্ডগুলো তার বদলে আপনার উপকরণ থেকে স্থানীয়ভাবে তৈরি।' : 'These cards were built locally from your material instead.'}
          </p>
        </Alert>
      ) : null}
      {meta?.deck?.difficulty ? (
        <p className="muted-xs">
          {bn ? 'এই ডেকের কাঠিন্য: ' : 'Deck difficulty: '}
          {DIFFICULTY_LABELS[meta.deck.difficulty]?.[bn ? 'bn' : 'en'] ?? meta.deck.difficulty}
        </p>
      ) : null}
      {meta?.provenance ? <p className="muted-xs">{serverText(meta.provenance)}</p> : null}
    </>
  );
}

/**
 * One card at a time: question first, answer on request, then the four grades.
 * "Again" puts the card back at the end of this session's queue, so a card you
 * forgot comes round once more before the deck ends.
 */
function StudySession({ deck, onGraded, onExit, saving }) {
  const { language } = useApp();
  const bn = language === 'bn';
  const [queue, setQueue] = useState(() => shuffle(deck.cards).map((card) => card.id));
  const [revealed, setRevealed] = useState(false);
  const [sessionResults, setSessionResults] = useState([]);
  const [done, setDone] = useState(false);

  const cardsById = useMemo(() => new Map(deck.cards.map((card) => [card.id, card])), [deck.cards]);
  const currentId = queue[0];
  const card = currentId ? cardsById.get(currentId) : null;
  const total = deck.cards.length;
  const seen = new Set(sessionResults.map((r) => r.cardId)).size;

  const grade = (gradeId) => {
    const remaining = queue.slice(1);
    // "Again" re-queues the card unless it has already come round twice, which
    // keeps a forgotten card from looping forever in one session. The next queue
    // is computed here, not inside the updater, so "is the session over?" is
    // asked of the queue that really follows this rating - the old code checked
    // the queue before the re-queue and ended the session on a card it had just
    // put back.
    const alreadyRepeated = sessionResults.filter((r) => r.cardId === currentId).length >= 1;
    const nextQueue = gradeId === 'again' && !alreadyRepeated ? [...remaining, currentId] : remaining;
    setSessionResults([...sessionResults, { cardId: currentId, grade: gradeId }]);
    setQueue(nextQueue);
    setRevealed(false);
    if (nextQueue.length === 0) setDone(true);
  };

  // A rating is study evidence, so it must survive leaving the page by any
  // route; saving only on "End session" lost every rating of a student who
  // clicked a menu link instead, and Learning DNA then showed nothing.
  const resultsRef = useRef(sessionResults);
  resultsRef.current = sessionResults;
  const savedRef = useRef(false);

  const saveResults = (results) => {
    if (!results?.length || savedRef.current) return;
    savedRef.current = true;
    onGraded(results);
  };

  /** Leaving mid-session still keeps the ratings already given. */
  const endSession = () => {
    saveResults(sessionResults);
    onExit();
  };

  useEffect(() => {
    if (done) saveResults(resultsRef.current);
    // Only fire when the session transitions to done.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done]);

  // Unmount flush: a navigation away from the deck saves what was already
  // rated, so the evidence is never silently dropped.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => () => saveResults(resultsRef.current), []);

  if (done) {
    const counts = { again: 0, hard: 0, good: 0, easy: 0 };
    for (const result of sessionResults) counts[result.grade] += 1;
    return (
      <Card
        title={bn ? 'সেশন শেষ' : 'Session complete'}
        subtitle={
          bn
            ? `${seen}টি কার্ডে ${sessionResults.length}টি রেটিং`
            : `${sessionResults.length} rating${pluralise(sessionResults.length, '', 's')} across ${seen} card${pluralise(seen, '', 's')}`
        }
      >
        <div className="stat-row stat-row--compact">
          {GRADES.map((g) => (
            <StatTile
              key={g.id}
              label={gradeText(g, bn).label}
              value={counts[g.id]}
              tone={g.tone === 'danger' ? 'danger' : g.tone === 'warning' ? 'warning' : g.tone === 'success' ? 'success' : 'default'}
            />
          ))}
        </div>
        <p className="muted-xs" style={{ marginTop: 'var(--s4)' }}>
          {saving
            ? bn
              ? 'রেটিং সংরক্ষণ হচ্ছে…'
              : 'Saving your ratings…'
            : bn
              ? 'আপনার রেটিং এই ডেকে সংরক্ষিত। এগুলো দেখায় কী আবার দেখতে হবে — LearnSphere AI এগুলোকে দক্ষতার মাপকাঠি মনে করে না।'
              : 'Your ratings are saved to this deck. They show what to revisit — LearnSphere AI does not treat them as a measure of ability.'}
        </p>
        <div className="row-actions" style={{ marginTop: 'var(--s4)' }}>
          <Button icon="refresh" onClick={() => {
            setQueue(shuffle(deck.cards).map((c) => c.id));
            setSessionResults([]);
            setRevealed(false);
            setDone(false);
          }}>
            {bn ? 'আবার পড়ুন' : 'Study again'}
          </Button>
          <Button variant="ghost" onClick={onExit}>
            {bn ? 'ডেকে ফিরে যান' : 'Back to decks'}
          </Button>
        </div>
      </Card>
    );
  }

  if (!card) return null;

  return (
    <Card
      title={deck.title}
      subtitle={
        bn
          ? `কার্ড ${Math.min(seen + 1, total)}/${total} · ${deck.language === 'bn' ? 'বাংলা' : 'English'}`
          : `Card ${Math.min(seen + 1, total)} of ${total} · ${deck.language === 'bn' ? 'বাংলা' : 'English'}`
      }
    >
      <div className="quiz-progress">
        <ProgressBar value={seen} max={total} label={bn ? 'দেখা কার্ড' : 'Cards reviewed'} />
        <span className="muted-xs">
          {bn ? `${total}টির মধ্যে ${seen}টি রেট করা` : `${seen} of ${total} rated`}
        </span>
      </div>

      <div className="flashcard">
        <p className="flashcard__label">{bn ? 'প্রশ্ন' : 'Question'}</p>
        <p className="flashcard__question" lang={deck.language === 'bn' ? 'bn' : undefined}>
          {card.question}
        </p>

        {revealed ? (
          <>
            <hr className="flashcard__divider" />
            <p className="flashcard__label flashcard__label--answer">{bn ? 'উত্তর' : 'Answer'}</p>
            <p className="flashcard__answer" lang={deck.language === 'bn' ? 'bn' : undefined}>
              {card.answer}
            </p>
            {card.source?.documentName ? (
              <p className="flashcard__source">
                <Icon name="file" size={14} />
                {bn ? 'থেকে' : 'from'} {card.source.documentName}
                {card.source.pageNumber ? ` · ${bn ? 'পৃষ্ঠা' : 'page'} ${card.source.pageNumber}` : ''}
              </p>
            ) : null}
            <div className="flashcard__grades">
              {GRADES.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  className={`grade-btn grade-btn--${g.tone}`}
                  onClick={() => grade(g.id)}
                  title={gradeText(g, bn).hint}
                >
                  {gradeText(g, bn).label}
                </button>
              ))}
            </div>
            <p className="muted-xs flashcard__grade-hint">
              {bn
                ? 'আপনি এটি কতটা জানতেন? “আবার” দিলে ডেক শেষ হওয়ার আগে কার্ডটি আবার আসবে।'
                : 'How well did you know this? “Again” brings the card back before the deck ends.'}
            </p>
          </>
        ) : (
          <div className="flashcard__reveal">
            <Button icon="eye" size="lg" onClick={() => setRevealed(true)}>
              {bn ? 'উত্তর দেখুন' : 'Show answer'}
            </Button>
            <p className="muted-xs">
              {bn ? 'আগে নিজে মনে করার চেষ্টা করুন — এই চেষ্টাটাই আসল।' : 'Try to recall it first — that struggle is the point.'}
            </p>
          </div>
        )}
      </div>

      <div className="quiz-submit">
        <Button variant="ghost" icon="close" onClick={endSession}>
          {bn ? 'সেশন শেষ করুন' : 'End session'}
        </Button>
        {sessionResults.length > 0 ? (
          <span className="muted-xs">
            {bn
              ? `এখন পর্যন্ত ${sessionResults.length}টি রেটিং — সেশন শেষ করলেও সংরক্ষিত থাকবে।`
              : `${sessionResults.length} rating${pluralise(sessionResults.length, '', 's')} so far — they are kept when you end the session.`}
          </span>
        ) : null}
      </div>
    </Card>
  );
}

export default function FlashcardsPage() {
  const { materials, config, notify, learnerId, auth, language } = useApp();
  const bn = language === 'bn';
  const scope = auth?.user?.id ?? learnerId;
  const [decks, setDecks] = useState([]);
  const [decksState, setDecksState] = useState('loading');
  const [cachedAt, setCachedAt] = useState(null);
  const [activeDeck, setActiveDeck] = useState(null);
  const [meta, setMeta] = useState(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  // The saved class only previews the default difficulty. The server still
  // decides the deck difficulty when "From your class" is sent.
  const [savedLevel, setSavedLevel] = useState({ levelId: null, label: null });

  useEffect(() => {
    let alive = true;
    api
      .learningProfile()
      .then((data) => {
        if (!alive) return;
        setSavedLevel({
          levelId: data.profile?.education?.levelId ?? null,
          label: data.profile?.educationSummary?.levelLabel ?? null,
        });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [learnerId]);

  const loadDecks = useCallback(async () => {
    setDecksState('loading');
    try {
      const data = await api.listFlashcardDecks();
      setDecks(data.decks ?? []);
      setDecksState('ready');
      setCachedAt(null);
      saveSnapshot(scope, 'flashcards', data);
    } catch {
      const cached = readSnapshot(scope, 'flashcards');
      if (cached?.data) {
        setDecks(cached.data.decks ?? []);
        setDecksState('ready');
        setCachedAt(cached.savedAt);
      } else {
        setDecksState('error');
      }
    }
  }, [scope]);

  useEffect(() => {
    loadDecks();
  }, [loadDecks, learnerId, scope]);

  const readyMaterials = materials.filter((m) => m.status === 'ready');

  const handleGraded = async (results) => {
    if (!activeDeck || results.length === 0) return;
    setSaving(true);
    try {
      await api.reviewFlashcards(activeDeck.id, results);
      await loadDecks();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="page">
      {readyMaterials.length === 0 ? (
        <PageEmptyState
          accent="147, 51, 234"
          illustration={<FlashArt />}
          pills={[bn ? 'প্রশ্ন ও উত্তর' : 'Question and answer', bn ? 'স্মৃতি যাচাই' : 'Memory check']}
          title={bn ? 'এখনো ফ্ল্যাশকার্ড বানানোর মতো কিছু নেই' : 'Nothing to make flashcards from yet'}
          subtitle={
            bn
              ? 'ডেক আপনার সূচিবদ্ধ প্যাসেজ থেকে তৈরি হয়, তাই আগে একটি পড়ার উপকরণ আপলোড করুন।'
              : 'Decks are built from your indexed passages, so upload a study material first.'
          }
          primary={{ label: bn ? 'উপকরণ যোগ করুন' : 'Add study material', href: '#/materials', icon: 'upload' }}
          secondary={{ label: bn ? 'নথি আপলোড' : 'Upload Document', href: '#/materials', icon: 'plus' }}
        />
      ) : (
        <GeneratorForm
          limits={config?.limits}
          materials={materials}
          savedLevelId={savedLevel.levelId}
          savedLevelLabel={savedLevel.label}
          busy={busy}
          setBusy={setBusy}
          onError={(err) => {
            setMeta(null);
            setError(err);
          }}
          onGenerated={(payload) => {
            setMeta({
              warnings: payload.warnings ?? [],
              fallback: payload.fallback ?? null,
              provenance: payload.provenance ?? null,
            });
            setActiveDeck(payload.deck);
            setError(null);
            notify(
              bn
                ? `${payload.deck.cards.length}টি কার্ডের ডেক তৈরি হয়েছে।`
                : `Deck ready with ${payload.deck.cards.length} card${pluralise(payload.deck.cards.length, '', 's')}.`,
              'success',
            );
            loadDecks();
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        />
      )}

      {error ? (
        <ErrorPanel
          error={error}
          title={bn ? 'ফ্ল্যাশকার্ড তৈরি করা যায়নি' : 'Flashcard generation failed'}
          onRetry={() => setError(null)}
        />
      ) : null}

      <GenerationNotices meta={meta} />

      {cachedAt ? (
        <Alert tone="warning" title={bn ? 'সংরক্ষিত অফলাইন ডেক' : 'Saved offline decks'}>
          <p>
            {bn
              ? 'আগে লোড করা ডেকগুলো দেখা ও অনুশীলন করা যাবে। নতুন ডেক তৈরি বা ফলাফল সার্ভারে পাঠাতে ইন্টারনেট লাগবে।'
              : 'Previously loaded decks can be read and practised. Creating decks or sending results needs a connection.'}
          </p>
        </Alert>
      ) : null}

      {activeDeck ? (
        <StudySession
          deck={activeDeck}
          saving={saving}
          onGraded={handleGraded}
          onExit={() => {
            setActiveDeck(null);
            setMeta(null);
            loadDecks();
          }}
        />
      ) : null}

      <Card
        title={bn ? 'আপনার ডেক' : 'Your decks'}
        subtitle={
          decks.length
            ? bn
              ? `${decks.length}টি ডেক · প্রতিটি উত্তর তার নথি ও পৃষ্ঠা দেখায়`
              : `${decks.length} deck${pluralise(decks.length, '', 's')} · every answer cites its document and page`
            : undefined
        }
        actions={
          <Button variant="ghost" size="sm" icon="refresh" onClick={loadDecks}>
            {bn ? 'রিফ্রেশ' : 'Refresh'}
          </Button>
        }
      >
        {decksState === 'loading' ? (
          <LoadingPanel label={bn ? 'ডেক লোড হচ্ছে' : 'Loading decks'} rows={2} />
        ) : decksState === 'error' ? (
          <Alert tone="warning" title={bn ? 'আপনার ডেক লোড করা যায়নি' : 'Could not load your decks'}>
            <p>{bn ? 'পৃষ্ঠার বাকি অংশ এখনো কাজ করছে।' : 'The rest of the page still works.'}</p>
          </Alert>
        ) : decks.length === 0 ? (
          <div className="deck-empty">
            <span className="deck-empty__icon" aria-hidden="true">
              <Icon name="file" size={18} />
            </span>
            <div className="deck-empty__main">
              <h3 className="deck-empty__title">{bn ? 'এখনো কোনো ডেক তৈরি হয়নি' : 'No decks created yet'}</h3>
              <p className="deck-empty__body">
                {bn
                  ? 'আপলোড করা উপকরণ থেকে যে ডেক বানাবেন, সেগুলো আপনার রিভিউ ইতিহাসসহ এখানে দেখা যাবে।'
                  : 'Decks you build from uploaded study material will appear here with your review history.'}
              </p>
            </div>
            <button
              type="button"
              className="ls-btn ls-btn--secondary ls-btn--sm deck-empty__cta"
              onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            >
              <Icon name="plus" size={15} />
              <span>{bn ? 'প্রথম ডেক তৈরি করুন' : 'Create First Deck'}</span>
            </button>
          </div>
        ) : (
          <ul className="row-list row-list--cards">
            {decks.map((deck) => (
              <li key={deck.id} className="row-list__item">
                <span className="row-list__icon">
                  <Icon name="cards" size={17} />
                </span>
                <div className="row-list__main">
                  <span className="row-list__title">{truncate(deck.title, 70)}</span>
                  <span className="row-list__meta">
                    {bn ? `${deck.cardCount}টি কার্ড` : `${deck.cardCount} card${pluralise(deck.cardCount, '', 's')}`}
                    {' · '}
                    {deck.language === 'bn' ? 'বাংলা' : 'English'}
                    {' · '}
                    {deck.generationMode === 'live'
                      ? bn
                        ? 'মডেল লিখিত'
                        : 'model-written'
                      : bn
                        ? 'স্থানীয়ভাবে তৈরি'
                        : 'built locally'}
                    {deck.lastReviewedAt
                      ? bn
                        ? ` · ${formatRelative(deck.lastReviewedAt)} রিভিউ`
                        : ` · reviewed ${formatRelative(deck.lastReviewedAt)}`
                      : bn
                        ? ' · এখনো রিভিউ হয়নি'
                        : ' · not reviewed yet'}
                  </span>
                </div>
                <div className="row-list__side row-actions">
                  {deck.difficulty ? (
                    <Badge tone="neutral" icon="target">
                      {DIFFICULTY_LABELS[deck.difficulty]?.[bn ? 'bn' : 'en'] ?? deck.difficulty}
                    </Badge>
                  ) : null}
                  {deck.reviewedCards > 0 ? (
                    <Badge tone="accent" icon="target">
                      {bn
                        ? `${deck.cardCount}টির মধ্যে ${deck.reviewedCards}টি দেখা`
                        : `${deck.reviewedCards}/${deck.cardCount} seen`}
                    </Badge>
                  ) : null}
                  <Button
                    variant="secondary"
                    size="sm"
                    icon="cards"
                    onClick={async () => {
                      try {
                        const data = await api.getFlashcardDeck(deck.id);
                        setMeta(null);
                        setActiveDeck(data.deck);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      } catch (err) {
                        notify(err.message, 'error');
                      }
                    }}
                  >
                    {bn ? 'পড়ুন' : 'Study'}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    icon="trash"
                    aria-label={bn ? `${deck.title} ডেক মুছুন` : `Delete deck ${deck.title}`}
                    onClick={async () => {
                      const proceed = window.confirm(
                        bn
                          ? `“${deck.title}” এবং এর রিভিউ ইতিহাস মুছে ফেলবেন? এটি ফেরানো যাবে না।`
                          : `Delete “${deck.title}” and its review history? This cannot be undone.`,
                      );
                      if (!proceed) return;
                      try {
                        await api.deleteFlashcardDeck(deck.id);
                        notify(bn ? 'ডেক মুছে ফেলা হয়েছে।' : 'Deck deleted.', 'success');
                        loadDecks();
                      } catch (err) {
                        notify(err.message, 'error');
                      }
                    }}
                  >
                    {bn ? 'মুছুন' : 'Delete'}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {decks.length > 0 ? (
        <div className="stat-row">
          <StatTile label={bn ? 'ডেক' : 'Decks'} value={decks.length} icon="cards" />
          <StatTile
            label={bn ? 'কার্ড' : 'Cards'}
            value={decks.reduce((sum, d) => sum + d.cardCount, 0)}
            hint={bn ? 'সব ডেকে' : 'Across all decks'}
            icon="library"
          />
          <StatTile
            label={bn ? 'আবার রেট করা' : 'Rated again'}
            value={decks.reduce((sum, d) => sum + (d.gradeTotals?.again ?? 0), 0)}
            hint={bn ? 'আগে যেগুলো আবার দেখতে হবে' : 'Cards to revisit first'}
            icon="refresh"
          />
          <StatTile
            label={bn ? 'সহজ রেট করা' : 'Rated easy'}
            value={decks.reduce((sum, d) => sum + (d.gradeTotals?.easy ?? 0), 0)}
            hint={bn ? 'যেগুলো ভালো জানেন' : 'Cards you know well'}
            icon="check"
          />
        </div>
      ) : null}

      <Alert tone="info" title={bn ? 'ফ্ল্যাশকার্ড কীভাবে সৎ থাকে' : 'How flashcards stay honest'}>
        <p>
          {bn
            ? 'প্রতিটি কার্ডের উত্তর আপনার নিজের নথির একটি বাক্য, এবং কার্ডটি কোন ফাইল ও পৃষ্ঠা থেকে এসেছে তা দেখায় যাতে আপনি যাচাই করতে পারেন। উপকরণে যথেষ্ট তথ্য না থাকলে ডেক ছোট হয় — সার্ভার তা জানায় — বানানো তথ্যে ভরা হয় না। স্থানীয় মোডে কোনো এআই মডেল ব্যবহার হয় না।'
            : "Every card's answer is a sentence from your own documents, and each card shows the file and page it came from so you can check it. When your material does not contain enough to build a card, the deck is smaller — and the server says so — rather than padded with invented facts. In local mode no AI model is used at all."}
        </p>
        <ul className="honest-pills">
          {[
            bn ? '১০০% উৎস-উদ্ধৃত' : '100% source-cited',
            bn ? 'কোনো বানানো তথ্য নেই' : 'No hallucinations',
            bn ? 'পৃষ্ঠা পর্যন্ত সূত্র' : 'Page-level references',
          ].map((item) => (
            <li key={item}>
              <Icon name="check" size={12} />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </Alert>
    </div>
  );
}

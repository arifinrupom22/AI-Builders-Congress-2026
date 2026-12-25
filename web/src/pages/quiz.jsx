/**
 * Practice quiz.
 *
 * The quiz payload from the server deliberately contains no answers, so the
 * results screen is the first moment a correct option or an explanation exists
 * in the browser. Skipped questions are scored as incorrect, which the UI says
 * out loud rather than hiding.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { useApp } from '../store/AppContext.jsx';
import { Icon } from '../components/Icons.jsx';
import PageEmptyState from '../components/PageEmptyState.jsx';
import { PracticeArt } from '../components/EmptyArt.jsx';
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
  StatTile,
} from '../components/ui.jsx';
import { formatPercent, formatRelative, pluralise, truncate } from '../lib/format.js';
import {
  PRACTICE_TIMER_MAX_MINUTES,
  PRACTICE_TIMER_MINUTES,
  formatClock,
  remainingSeconds as practiceRemainingSeconds,
  resolvePracticeDuration,
  shouldAutoSubmit,
} from '../lib/practiceTimer.js';
import { bilingual } from '../lib/i18n.js';
import { serverText } from '../lib/serverText.js';

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

const STYLE_OPTIONS = [
  { id: 'mixed', label: 'Mixed — definitions and concept questions', bnLabel: 'মিশ্র — সংজ্ঞা ও ধারণা-প্রশ্ন' },
  { id: 'recall', label: 'Basic recall — definitions only', bnLabel: 'মৌলিক স্মরণ — শুধু সংজ্ঞা' },
];

function GeneratorForm({
  limits,
  materials,
  onGenerated,
  onError,
  busy,
  setBusy,
  initialTopic = '',
  initialStyle = 'mixed',
  initialMaterials = [],
}) {
  const [topic, setTopic] = useState(initialTopic);
  const [count, setCount] = useState(5);
  const [style, setStyle] = useState(initialStyle === 'recall' ? 'recall' : 'mixed');
  const [difficulty, setDifficulty] = useState('auto');
  const [language, setLanguage] = useState('auto');
  // The learner must choose a duration. Nothing is selected by default.
  const [timerChoice, setTimerChoice] = useState('');
  const [customMinutes, setCustomMinutes] = useState('');
  const [timerError, setTimerError] = useState('');
  const [scope, setScope] = useState(() =>
    initialMaterials.filter((id) => materials.some((material) => material.id === id)),
  );

  const maxQuestions = limits?.maxQuizQuestions ?? 20;

  const submit = async (event) => {
    event.preventDefault();
    const duration = resolvePracticeDuration(timerChoice, customMinutes);
    if (!duration.ok) {
      setTimerError(duration.message);
      return;
    }
    setTimerError('');
    setBusy(true);
    onError(null);
    try {
      const result = await api.generateQuiz({
        topic: topic.trim(),
        questionCount: Number(count),
        materialIds: scope.length ? scope : null,
        language: language === 'auto' ? null : language,
        style,
        difficulty,
        timeLimitMinutes: duration.minutes,
      });
      onGenerated(result);
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      title={bilingual('Generate a quiz', 'কুইজ তৈরি করুন')}
      subtitle={bilingual(
        'Questions are written from your indexed passages only.',
        'প্রশ্ন শুধু আপনার ইনডেক্স করা অংশ থেকে লেখা হয়।',
      )}
    >
      {/* noValidate: the custom duration is checked in JS so every bad value
          gets the same readable message instead of a browser bubble. */}
      <form className="quiz-form" onSubmit={submit} noValidate>
        <div className="quiz-form__row">
          <Field
            label={bilingual('Topic focus', 'বিষয়ের কেন্দ্র')}
            hint={bilingual('Leave blank to cover the whole selection.', 'পুরো নির্বাচন জুড়তে ফাঁকা রাখুন।')}
          >
            {({ id }) => (
              <input
                id={id}
                className="ls-input"
                type="text"
                value={topic}
                placeholder={bilingual(
                  "e.g. cell respiration, chapter 4, Ohm's law",
                  'যেমন: কোষ শ্বসন, অধ্যায় ৪, ওহমের সূত্র',
                )}
                onChange={(e) => setTopic(e.target.value)}
              />
            )}
          </Field>
          <Field label={bilingual('Questions', 'প্রশ্ন')}>
            {({ id }) => (
              <select id={id} className="ls-input" value={count} onChange={(e) => setCount(e.target.value)}>
                {Array.from({ length: maxQuestions }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>
                    {n} {bilingual('question', 'প্রশ্ন')}
                    {bilingual(n === 1 ? '' : 's', '')}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field
              label={bilingual('Question style', 'প্রশ্নের ধরন')}
              hint={
                style === 'recall'
                  ? bilingual(
                      'Every question asks what a concept in your material means. Built locally from definitions — no AI model is used for a recall drill.',
                      'প্রতিটি প্রশ্ন জিজ্ঞেস করে আপনার উপকরণের কোন ধারণার অর্থ কী। সংজ্ঞা থেকে স্থানীয়ভাবে তৈরি — স্মরণ অনুশীলনে কোনো এআই মডেল ব্যবহার হয় না।',
                    )
                  : bilingual(
                      'Definitions plus reverse-definition and fill-in-the-blank concept questions from your material.',
                      'সংজ্ঞার পাশাপাশি ধারণা-প্রশ্ন: সংজ্ঞা থেকে পরিভাষা চেনা ও শূন্যস্থান পূরণ।',
                    )
              }
            >
              {({ id }) => (
                <select id={id} className="ls-input" value={style} onChange={(e) => setStyle(e.target.value)}>
                  {STYLE_OPTIONS.map((option) => (
                    <option key={option.id} value={option.id}>
                      {bilingual(option.label, option.bnLabel)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field
              label={bilingual('Difficulty', 'কাঠিন্য')}
              hint={
                difficulty === 'auto'
                  ? bilingual(
                      'Auto follows the class saved in Settings (Class 1–8 foundation, Class 9–10 standard, Class 11–12, HSC and University challenge). With no class saved it uses your recorded quiz answers for this topic.',
                      'অটো সেটিংসে সংরক্ষিত শ্রেণি অনুসরণ করে (১–৮ ফাউন্ডেশন, ৯–১০ সাধারণ, ১১–১২, HSC ও বিশ্ববিদ্যালয় চ্যালেঞ্জ)। শ্রেণি সংরক্ষিত না থাকলে এই বিষয়ে আপনার আগের কুইজের উত্তর ব্যবহার করে।',
                    )
                  : difficulty === 'challenge'
                    ? bilingual(
                        'Challenge mixes multiple choice, true/false and short answer. Every question still cites your own material.',
                        'চ্যালেঞ্জে বহুনির্বাচন, সত্য/মিথ্যা ও সংক্ষিপ্ত উত্তর মেশানো থাকে। প্রতিটি প্রশ্ন তখনও আপনার উপকরণ উদ্ধৃত করে।',
                      )
                    : difficulty === 'foundation'
                      ? bilingual(
                          'Foundation stays with multiple-choice definition questions.',
                          'ফাউন্ডেশনে শুধু বহুনির্বাচনী সংজ্ঞার প্রশ্ন থাকে।',
                        )
                      : bilingual('Standard multiple-choice practice.', 'সাধারণ বহুনির্বাচনী অনুশীলন।')
              }
            >
              {({ id }) => (
                <select id={id} className="ls-input" value={difficulty} onChange={(e) => setDifficulty(e.target.value)}>
                  <option value="auto">{bilingual('Auto — match my class', 'অটো — আমার শ্রেণি অনুযায়ী')}</option>
                  <option value="foundation">{bilingual('Foundation', 'ফাউন্ডেশন')}</option>
                  <option value="standard">{bilingual('Standard', 'সাধারণ')}</option>
                  <option value="challenge">{bilingual('Challenge — all question types', 'চ্যালেঞ্জ — সব ধরনের প্রশ্ন')}</option>
                </select>
              )}
            </Field>
          <Field
            label={bilingual('Language', 'ভাষা')}
            hint={bilingual(
              'By default the quiz is written in the language your material is written in.',
              'ডিফল্টভাবে কুইজ আপনার উপকরণ যে ভাষায় লেখা সেই ভাষায় লেখা হয়।',
            )}
          >
            {({ id }) => (
              <select id={id} className="ls-input" value={language} onChange={(e) => setLanguage(e.target.value)}>
                <option value="auto">{bilingual('Follow the material', 'উপকরণ অনুসরণ')}</option>
                <option value="en">English</option>
                <option value="bn">বাংলা (Bangla)</option>
              </select>
            )}
          </Field>
          <Field
            label={bilingual('Practice timer', 'অনুশীলনের টাইমার')}
            hint={bilingual(
              'Choose a duration before you start. Nothing is selected for you. Unlimited has no countdown and never submits by itself. When a timed practice runs out, the answers you have chosen are submitted once. This is a study aid in this tab, not invigilation.',
              'শুরু করার আগে একটি সময় বেছে নিন। আপনার জন্য কিছু আগে থেকে বাছা হয় না। সীমাহীন অপশনে কোনো কাউন্টডাউন নেই এবং নিজে থেকে জমা হয় না। সময় শেষ হলে আপনার দেওয়া উত্তর একবারই জমা হয়। এটি এই ট্যাবের পড়ার সহায়ক, নজরদারি নয়।',
            )}
          >
            {({ id }) => (
              <div className="quiz-timer-field">
                <div className="quiz-timer-picks" role="group" aria-label={bilingual('Practice duration', 'অনুশীলনের সময়')}>
                  {PRACTICE_TIMER_MINUTES.map((minutes) => (
                    <button
                      key={minutes}
                      type="button"
                      className={`quiz-timer-pick${timerChoice === String(minutes) ? ' is-selected' : ''}`}
                      aria-pressed={timerChoice === String(minutes)}
                      onClick={() => {
                        setTimerChoice(String(minutes));
                        setTimerError('');
                      }}
                    >
                      {minutes} {bilingual('min', 'মিনিট')}
                    </button>
                  ))}
                  <button
                    type="button"
                    className={`quiz-timer-pick${timerChoice === 'custom' ? ' is-selected' : ''}`}
                    aria-pressed={timerChoice === 'custom'}
                    onClick={() => {
                      setTimerChoice('custom');
                      setTimerError('');
                    }}
                  >
                    {bilingual('Custom Duration', 'কাস্টম সময়')}
                  </button>
                  <button
                    type="button"
                    className={`quiz-timer-pick quiz-timer-pick--off${timerChoice === 'unlimited' ? ' is-selected' : ''}`}
                    aria-pressed={timerChoice === 'unlimited'}
                    onClick={() => {
                      setTimerChoice('unlimited');
                      setTimerError('');
                    }}
                  >
                    {bilingual('Unlimited', 'সীমাহীন')}
                  </button>
                </div>
                {timerChoice === 'custom' ? (
                  <div className="quiz-timer-custom">
                    <label className="quiz-timer-custom__label" htmlFor={`${id}-custom`}>
                      {bilingual('Minutes', 'মিনিট')}
                    </label>
                    <input
                      id={`${id}-custom`}
                      className="ls-input"
                      type="number"
                      min="1"
                      max={PRACTICE_TIMER_MAX_MINUTES}
                      step="1"
                      inputMode="numeric"
                      value={customMinutes}
                      placeholder={bilingual('e.g. 25', 'যেমন: ২৫')}
                      onChange={(event) => {
                        setCustomMinutes(event.target.value);
                        setTimerError('');
                      }}
                      aria-invalid={Boolean(timerError)}
                      aria-describedby={timerError ? `${id}-custom-error` : undefined}
                    />
                    <span className="muted-xs">
                      {bilingual(
                        `Whole numbers from 1 to ${PRACTICE_TIMER_MAX_MINUTES}.`,
                        `১ থেকে ${PRACTICE_TIMER_MAX_MINUTES} পর্যন্ত পূর্ণ সংখ্যা।`,
                      )}
                    </span>
                  </div>
                ) : null}
                {timerError ? (
                  <p className="quiz-timer-error" id={`${id}-custom-error`} role="alert">
                    {timerError}
                  </p>
                ) : null}
              </div>
            )}
          </Field>
        </div>

        <ScopePicker materials={materials} selected={scope} onChange={setScope} noun={bilingual('documents', 'নথি')} />

        <div className="quiz-form__actions">
          <Button type="submit" icon="sparkles" loading={busy}>
            {bilingual('Generate quiz', 'কুইজ তৈরি করুন')}
          </Button>
          <Button
            type="button"
            variant="ghost"
            icon="refresh"
            disabled={busy}
            onClick={() => {
              setTopic(initialTopic);
              setCount(5);
              setStyle(initialStyle === 'recall' ? 'recall' : 'mixed');
              setDifficulty('auto');
              setLanguage('auto');
              setTimerChoice('');
              setCustomMinutes('');
              setTimerError('');
              setScope(initialMaterials.filter((id) => materials.some((material) => material.id === id)));
            }}
          >
            {bilingual('Reset choices', 'নির্বাচন রিসেট')}
          </Button>
          <span className="muted-xs">
            {bilingual(
              `If your material cannot support ${count} questions, the server generates fewer rather than inventing facts.`,
              `আপনার উপকরণে ${count}টি প্রশ্নের সমর্থন না থাকলে সার্ভার তথ্য বানিয়ে না করে কম প্রশ্ন তৈরি করে।`,
            )}
          </span>
        </div>
      </form>
    </Card>
  );
}

/**
 * How a quiz was produced, stated plainly: fewer questions than requested, a
 * provider that could not be reached, and whether a model or the local
 * generator wrote the questions.
 */
function GenerationNotices({ meta, mode }) {
  const generationMode = meta?.generationMode ?? mode;
  return (
    <>
      {meta?.warnings?.length ? (
        <Alert tone="warning" title={bilingual('Fewer questions than you asked for', 'আপনি যত চেয়েছিলেন তার চেয়ে কম প্রশ্ন')}>
          <ul className="ls-list ls-list--compact">
            {meta.warnings.map((warning, i) => (
              <li key={warning.code ?? i}>{warning.message}</li>
            ))}
          </ul>
          <p className="muted-xs">
            {bilingual(
              'Nothing is invented to make up the shortfall - that is deliberate.',
              'ঘাটতি পূরণে কিছু বানানো হয় না — এটি ইচ্ছাকৃত।',
            )}
          </p>
        </Alert>
      ) : null}

      {meta?.fallback ? (
        <Alert tone="warning" title={bilingual('The AI provider could not be used', 'এআই প্রদানকারী ব্যবহার করা যায়নি')}>
          <p>
            {meta.fallback.message}{' '}
            {bilingual(
              'These questions were written locally from your material instead, so the quiz still works.',
              'এর বদলে আপনার উপকরণ থেকেই স্থানীয়ভাবে প্রশ্ন লেখা হয়েছে, তাই কুইজ কাজ করছে।',
            )}
          </p>
        </Alert>
      ) : null}

      {meta?.difficultyReason ? (
        <Alert tone="info" title={bilingual(`Difficulty: ${meta.difficulty ?? 'standard'}`, `কাঠিন্য: ${meta.difficulty ?? 'সাধারণ'}`)}>
          <p>{meta.difficultyReason}</p>
        </Alert>
      ) : null}

      {meta?.style === 'recall' ? (
        <Alert tone="info" title={bilingual('Basic recall drill', 'মৌলিক স্মরণ অনুশীলন')}>
          <p>
            {bilingual(
              'Every question asks what a concept in your material means. This drill is built locally from definitions in your documents; no AI model is used for it.',
              'প্রতিটি প্রশ্ন জিজ্ঞেস করে আপনার উপকরণের কোন ধারণার অর্থ কী। এই অনুশীলন আপনার নথির সংজ্ঞা থেকে স্থানীয়ভাবে তৈরি; এতে কোনো এআই মডেল ব্যবহার হয় না।',
            )}
          </p>
        </Alert>
      ) : null}

      {meta?.provenance ? <p className="muted-xs">{serverText(meta.provenance)}</p> : null}

      {generationMode ? (
        <p className="muted-xs">
          <Badge tone={generationMode === 'live' ? 'success' : 'neutral'} icon={generationMode === 'live' ? 'sparkles' : 'shield'}>
            {generationMode === 'live'
              ? bilingual('Model-written questions', 'মডেল-লেখা প্রশ্ন')
              : bilingual('Locally generated questions', 'স্থানীয়ভাবে তৈরি প্রশ্ন')}
          </Badge>
        </p>
      ) : null}
    </>
  );
}

const clock = (seconds) => formatClock(seconds);

function QuizRunner({ quiz, onSubmit, submitting, submitted = false }) {
  const [answers, setAnswers] = useState(() => Array(quiz.questions.length).fill(null));
  const isAnswered = (value) => (typeof value === 'string' ? value.trim().length > 0 : value !== null);
  const answeredCount = answers.filter(isAnswered).length;
  const limit = quiz.timeLimitSeconds ?? null;
  const [elapsed, setElapsed] = useState(0);
  // The countdown starts with the paper and can be paused, resumed or reset.
  // Reset is refused once the paper was submitted, so one quiz never creates
  // two recorded attempts by restarting its own clock.
  const [running, setRunning] = useState(true);
  const [announcement, setAnnouncement] = useState('');
  const sent = useRef(false);
  // Set once when time expires and never cleared, so a failed automatic
  // submission is retried only by the learner, not by the clock.
  const autoSent = useRef(false);
  const answersRef = useRef(answers);
  answersRef.current = answers;

  // A failed submission must not lock the paper forever: once the request has
  // finished and no result arrived, the student can press Submit again. While a
  // result exists this does nothing, so a successful submission stays single.
  useEffect(() => {
    if (!submitting && !submitted) sent.current = false;
  }, [submitting, submitted]);

  const select = (index, optionIndex) => {
    setAnswers((list) => list.map((value, i) => (i === index ? optionIndex : value)));
  };
  const typeAnswer = (index, text) => {
    setAnswers((list) => list.map((value, i) => (i === index ? text : value)));
  };

  // A tab-local timer. It pauses when this tab is closed; that is stated in the
  // UI rather than pretending it is an invigilated countdown. The interval
  // belongs to this quiz only: a new paper remounts the runner (see the key on
  // QuizRunner), so an old timer can never tick into a new session.
  useEffect(() => {
    if (!limit || !running) return undefined;
    const id = window.setInterval(() => setElapsed((value) => value + 1), 1000);
    return () => window.clearInterval(id);
  }, [limit, running]);

  const remaining = practiceRemainingSeconds(limit, elapsed);

  useEffect(() => {
    if (!limit) return;
    if (remaining === 60) setAnnouncement(bilingual('One minute left on your study timer.', 'পড়ার টাইমারে এক মিনিট বাকি।'));
    if (remaining === 10) setAnnouncement(bilingual('Ten seconds left on your study timer.', 'পড়ার টাইমারে দশ সেকেন্ড বাকি।'));
    // shouldAutoSubmit is the single-submit rule: false once a submit is in
    // flight or the paper was already sent, so time running out twice cannot
    // send two submissions.
    if (
      shouldAutoSubmit({
        limitSeconds: limit,
        elapsedSeconds: elapsed,
        alreadySent: sent.current || autoSent.current,
        submitting,
      })
    ) {
      autoSent.current = true;
      sent.current = true;
      setAnnouncement(bilingual('Time is up. Your answers were submitted.', 'সময় শেষ। আপনার উত্তর জমা হয়েছে।'));
      onSubmit(answersRef.current, elapsed, { auto: true });
    }
  }, [remaining, limit, elapsed, onSubmit, submitting]);

  const submitNow = () => {
    if (sent.current) return;
    sent.current = true;
    onSubmit(answers, elapsed, { auto: false });
  };

  const resetTimer = () => {
    if (sent.current || autoSent.current || submitted || submitting) return;
    setElapsed(0);
    setRunning(true);
    setAnnouncement(
      bilingual('The study timer was reset to the full limit.', 'পড়ার টাইমার আবার পুরো সময়ে ফেরানো হয়েছে।'),
    );
  };

  return (
    <>
      <Card
        title={quiz.title}
        subtitle={bilingual(
          `${quiz.questions.length} question${pluralise(quiz.questions.length, '', 's')} · generated ${formatRelative(quiz.createdAt)}`,
          `${quiz.questions.length}টি প্রশ্ন · তৈরি ${formatRelative(quiz.createdAt)}`,
        )}
      >
        <div className="quiz-progress">
          <ProgressBar
            value={answeredCount}
            max={quiz.questions.length}
            label={bilingual('Questions answered', 'উত্তর দেওয়া প্রশ্ন')}
          />
          <span className="muted-xs">
            {bilingual(
              `${answeredCount} of ${quiz.questions.length} answered`,
              `${quiz.questions.length}টির মধ্যে ${answeredCount}টির উত্তর দেওয়া হয়েছে`,
            )}
          </span>
          {limit ? (
            <span className={`quiz-timer${remaining <= 60 ? ' quiz-timer--low' : ''}`} role="timer" aria-live="off">
              <Icon name="clock" size={14} />{' '}
              {bilingual(
                `${clock(remaining)} left of ${clock(limit)}`,
                `${clock(limit)}-এর মধ্যে ${clock(remaining)} বাকি`,
              )}
            </span>
          ) : null}
        </div>
        {limit ? (
          <>
            <div className="row-actions quiz-timer__controls">
              <Button
                variant="secondary"
                size="sm"
                icon={running ? 'pause' : 'play'}
                onClick={() => {
                  if (remaining === 0) return;
                  setRunning((value) => !value);
                  setAnnouncement(
                    running
                      ? bilingual('The study timer is paused.', 'পড়ার টাইমার থামানো হয়েছে।')
                      : bilingual('The study timer is running again.', 'পড়ার টাইমার আবার চলছে।'),
                  );
                }}
                disabled={remaining === 0 || submitted}
              >
                {running
                  ? bilingual('Pause timer', 'টাইমার থামান')
                  : bilingual('Resume timer', 'টাইমার চালু করুন')}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                icon="refresh"
                onClick={resetTimer}
                disabled={sent.current || autoSent.current || submitted || submitting || elapsed === 0}
              >
                {bilingual('Reset timer', 'টাইমার রিসেট')}
              </Button>
            </div>
            <p className="muted-xs quiz-timer__note">
              {bilingual(
                'The timer runs in this tab only and is a study aid, not invigilation. You can pause, resume or reset it before you submit. Answers stay hidden until you submit; submitting after the timer still scores normally and is labelled as over time.',
                'টাইমার শুধু এই ট্যাবে চলে এবং এটি পড়ার সহায়ক, নজরদারি নয়। জমা দেওয়ার আগে থামাতে, আবার চালাতে বা রিসেট করতে পারেন। জমা না দেওয়া পর্যন্ত উত্তর লুকানো থাকে; সময় শেষের পরে জমা দিলেও স্বাভাবিকভাবে নম্বর হয় এবং অতিরিক্ত সময় হিসেবে চিহ্নিত হয়।',
              )}
            </p>
          </>
        ) : null}
        <span className="sr-only" role="status" aria-live="polite">
          {announcement}
        </span>

        <ol className="quiz-questions">
          {quiz.questions.map((question, index) => (
            <li key={question.id} className="quiz-question">
              <p className="quiz-question__prompt">
                <span className="quiz-question__number">{index + 1}</span>
                {question.prompt}
              </p>
              {question.sourceDocument ? (
                <p className="quiz-question__source">
                  {bilingual('from', 'থেকে')} {question.sourceDocument}
                  {question.sourcePage ? ` · ${bilingual('page', 'পৃষ্ঠা')} ${question.sourcePage}` : ''}
                </p>
              ) : null}
              {question.type === 'short_answer' ? (
                <label className="quiz-option quiz-option--text">
                  <span className="quiz-option__letter">{index + 1}</span>
                  <span className="quiz-option__text">
                    <span className="muted-xs">
                      {bilingual('Type the term from your material', 'আপনার উপকরণ থেকে শব্দটি লিখুন')}
                    </span>
                    <input
                      className="ls-input"
                      type="text"
                      value={answers[index] ?? ''}
                      onChange={(event) => typeAnswer(index, event.target.value)}
                      placeholder={bilingual('Your answer', 'আপনার উত্তর')}
                      aria-label={bilingual(`Answer for question ${index + 1}`, `প্রশ্ন ${index + 1}-এর উত্তর`)}
                    />
                  </span>
                </label>
              ) : (
              <div className="quiz-options">
                {question.options.map((option, optionIndex) => {
                  const checked = answers[index] === optionIndex;
                  return (
                    <label key={`${question.id}-${optionIndex}`} className={`quiz-option${checked ? ' is-selected' : ''}`}>
                      <input
                        type="radio"
                        name={question.id}
                        checked={checked}
                        onChange={() => select(index, optionIndex)}
                      />
                      <span className="quiz-option__letter">{OPTION_LETTERS[optionIndex] ?? optionIndex + 1}</span>
                      <span className="quiz-option__text">{option}</span>
                    </label>
                  );
                })}
              </div>
              )}
            </li>
          ))}
        </ol>

        <div className="quiz-submit">
          <Button
            icon="check"
            loading={submitting}
            onClick={() => {
              const unanswered = answers.filter((value) => !isAnswered(value)).length;
              if (unanswered > 0) {
                const proceed = window.confirm(
                  bilingual(
                    `${unanswered} question${unanswered === 1 ? ' is' : 's are'} unanswered. They will be scored as incorrect. Submit anyway?`,
                    `${unanswered}টি প্রশ্নের উত্তর দেওয়া হয়নি। সেগুলো ভুল হিসেবে নম্বর পাবে। তবুও জমা দেবেন?`,
                  ),
                );
                if (!proceed) return;
              }
              submitNow();
            }}
          >
            {bilingual('Submit answers', 'উত্তর জমা দিন')}
          </Button>
          <span className="muted-xs">
            {bilingual(
              'Skipped questions count as incorrect, the usual exam convention.',
              'বাদ দেওয়া প্রশ্ন ভুল হিসেবে গণ্য হয়, পরীক্ষার স্বাভাবিক নিয়ম অনুযায়ী।',
            )}
          </span>
        </div>
      </Card>
    </>
  );
}

const CONFIDENCE_CHOICES = [
  { id: 'guessed', label: 'I guessed', bn: 'আমি অনুমান করেছিলাম' },
  { id: 'unsure', label: 'Unsure', bn: 'নিশ্চিত নই' },
  { id: 'confident', label: 'Confident', bn: 'নিশ্চিত ছিলাম' },
];

function GapSource({ source }) {
  if (!source?.documentName) return null;
  return (
    <p className="gap-source">
      <Icon name="quote" size={13} />
      <a href={`#/materials?id=${encodeURIComponent(source.materialId ?? '')}`}>
        {source.documentName}
        {source.pageNumber ? ` · ${bilingual('page', 'পৃষ্ঠা')} ${source.pageNumber}` : ''}
      </a>
    </p>
  );
}

/**
 * Concept-level feedback for one wrong answer.
 *
 * It is fetched only for a wrong answer the learner actually gave, and only
 * after the quiz was submitted. The server decides what the material supports:
 * a cited explanation and one follow-up question where it can, and an honest
 * "not enough evidence" with the passage to review where it cannot. Confidence
 * is optional and shown as context — it never changes the feedback.
 */
function KnowledgeGap({ quizId, item }) {
  const { language } = useApp();
  const bn = language === 'bn';
  const [open, setOpen] = useState(false);
  const [gap, setGap] = useState(null);
  const [state, setState] = useState('idle'); // idle | loading | ready | error
  const [error, setError] = useState(null);
  const [confidence, setConfidence] = useState(null);
  const [selected, setSelected] = useState(null);

  const load = useCallback(
    async (level) => {
      setState('loading');
      setError(null);
      try {
        const data = await api.diagnoseGap(quizId, { questionId: item.questionId, confidence: level ?? null });
        setGap(data.gap);
        setState('ready');
      } catch (err) {
        setError(err);
        setState('error');
      }
    },
    [quizId, item.questionId],
  );

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next && state === 'idle') load(null);
  };

  const reportConfidence = (level) => {
    setConfidence(level);
    load(level);
  };

  return (
    <div className="gap">
      <button
        type="button"
        className="gap-toggle"
        onClick={toggle}
        aria-expanded={open}
        aria-controls={`gap-${item.questionId}`}
      >
        <Icon name="target" size={15} />
        <span>{bn ? 'কেন এটি ভুল হয়েছে?' : 'Why did I miss this?'}</span>
        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={15} />
      </button>

      {open ? (
        <div
          className="gap-panel"
          id={`gap-${item.questionId}`}
          role="region"
          aria-label={bn ? 'জ্ঞানের ঘাটতির প্রতিক্রিয়া' : 'Knowledge gap feedback'}
        >
          {state === 'loading' && !gap ? (
            <p className="gap-note">
              {bn ? 'এই ধারণাটির জন্য আপনার উপকরণ দেখছি…' : 'Checking your material for this concept…'}
            </p>
          ) : null}

          {state === 'error' ? (
            <Alert tone="warning" title={bn ? 'ঘাটতির প্রতিক্রিয়া তৈরি করা যায়নি' : 'Could not build gap feedback'}>
              <p>{error?.message ?? (bn ? 'একটু পরে আবার চেষ্টা করুন।' : 'Try again in a moment.')}</p>
              <div className="row-actions">
                <Button variant="secondary" size="sm" icon="refresh" onClick={() => load(confidence)}>
                  {bn ? 'আবার চেষ্টা' : 'Try again'}
                </Button>
              </div>
            </Alert>
          ) : null}

          {gap ? (
            <>
              <div className="gap-head">
                <span className="gap-eyebrow">
                  {bn ? 'এই ভুলের সঙ্গে যুক্ত ধারণা' : 'Concept connected to this miss'}
                </span>
                <span className="gap-concept">{gap.concept}</span>
              </div>

              {gap.status === 'insufficient' ? (
                <Alert tone="warning" title={bn ? 'কারণ চিহ্নিত করার মতো প্রমাণ নেই' : 'Not enough evidence to identify a cause'}>
                  <p>{gap.reason}</p>
                  {gap.review?.documentName ? (
                    <p>
                      <a
                        className="gap-link"
                        href={`#/materials?id=${encodeURIComponent(gap.review.materialId ?? '')}`}
                      >
                        <Icon name="file" size={14} /> {bn ? 'দেখুন' : 'Review'} {gap.review.documentName}
                        {gap.review.pageNumber ? ` · ${bn ? 'পৃষ্ঠা' : 'page'} ${gap.review.pageNumber}` : ''}
                      </a>
                    </p>
                  ) : null}
                </Alert>
              ) : (
                <>
                  <p className="gap-explanation">
                    <strong>{bn ? 'আপনার উপকরণ থেকে:' : 'From your material:'}</strong> {gap.explanation.text}
                  </p>
                  <GapSource source={gap.explanation.source} />

                  <div className="gap-diagnostic">
                    <span className="gap-eyebrow">
                      {bn ? 'একটি পরবর্তী যাচাই প্রশ্ন' : 'One follow-up diagnostic question'}
                    </span>
                    <p className="gap-prompt">{gap.diagnostic.prompt}</p>
                    <ul className="gap-options">
                      {gap.diagnostic.options.map((option, index) => {
                        const chosen = selected === index;
                        const isAnswer = index === gap.diagnostic.answerIndex;
                        const stateClass = chosen
                          ? isAnswer
                            ? 'is-correct'
                            : 'is-wrong'
                          : selected !== null && isAnswer
                            ? 'is-correct'
                            : '';
                        return (
                          <li key={`${item.questionId}-gap-${index}`}>
                            <button
                              type="button"
                              className={`gap-option ${stateClass}`.trim()}
                              aria-pressed={chosen}
                              onClick={() => setSelected(index)}
                            >
                              <span className="gap-option__letter">{OPTION_LETTERS[index] ?? index + 1}</span>
                              <span>{option}</span>
                              {selected !== null && isAnswer ? <Icon name="check" size={15} /> : null}
                              {chosen && !isAnswer ? <Icon name="close" size={15} /> : null}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                    {selected !== null ? (
                      <p className="gap-answer-note">
                        <strong>
                          {selected === gap.diagnostic.answerIndex
                            ? bn
                              ? 'সঠিক।'
                              : 'Correct.'
                            : bn
                              ? 'ঠিক নয়।'
                              : 'Not quite.'}
                        </strong>{' '}
                        {gap.diagnostic.explanation}
                      </p>
                    ) : (
                      <p className="gap-note">
                        {bn
                          ? 'নিজে যাচাই করতে এর উত্তর দিন। এই প্রশ্নটি স্কোর হয় না এবং কুইজের ফলাফল বদলায় না।'
                          : 'Answer it to check yourself. This diagnostic is not scored and does not change your quiz result.'}
                      </p>
                    )}
                    <GapSource source={gap.diagnostic.source} />
                  </div>
                </>
              )}

              <div className="gap-context">
                <p className="gap-note">{gap.context.note}</p>
                <p className="gap-note">{gap.confidence.note}</p>
              </div>

              <div className="gap-confidence">
                <span className="gap-eyebrow">
                  {bn
                    ? 'আপনার উত্তরে কতটা নিশ্চিত ছিলেন? (ঐচ্ছিক)'
                    : 'How confident were you in your answer? (optional)'}
                </span>
                <div className="row-actions">
                  {CONFIDENCE_CHOICES.map((choice) => (
                    <button
                      key={choice.id}
                      type="button"
                      className={`gap-confidence__choice${confidence === choice.id ? ' is-active' : ''}`}
                      aria-pressed={confidence === choice.id}
                      onClick={() => reportConfidence(choice.id)}
                    >
                      {bn ? choice.bn : choice.label}
                    </button>
                  ))}
                  {confidence ? (
                    <button
                      type="button"
                      className="gap-confidence__choice"
                      onClick={() => reportConfidence(null)}
                    >
                      {bn ? 'বলতে চাই না' : 'Prefer not to say'}
                    </button>
                  ) : null}
                </div>
                <p className="gap-note">
                  {bn
                    ? 'আস্থা শুধু প্রসঙ্গ হিসেবে রাখা হয়। এটিকে কখনো ভুল ধারণার প্রমাণ ধরা হয় না।'
                    : 'Confidence is kept as context only. It is never treated as proof of a misconception.'}
                </p>
              </div>

              <p className="gap-note gap-disclaimer">{gap.disclaimer}</p>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function Results({ quiz, result, onRetake, onNew, onRepeat, repeating }) {
  const { language } = useApp();
  const bn = language === 'bn';
  const { score, results, topics, retryAdvice, scoringNote, timing } = result;
  const minutes = timing?.elapsedSeconds != null ? clock(timing.elapsedSeconds) : null;
  const tone = score.percent >= 80 ? 'success' : score.percent >= 50 ? 'warning' : 'danger';

  return (
    <>
      <Card title={bn ? 'আপনার ফলাফল' : 'Your result'} className="quiz-result">
        <div className="quiz-score">
          <div className={`quiz-score__ring quiz-score__ring--${tone}`}>
            <span className="quiz-score__value">{score.percent}%</span>
            <span className="quiz-score__label">
              {score.correctCount}/{score.total}
            </span>
          </div>
          <div className="quiz-score__body">
            <p className="quiz-score__headline">
              {bilingual(
                `You answered ${score.correctCount} of ${score.total} correctly${score.answeredCount < score.total ? `, and left ${score.total - score.answeredCount} blank` : ''}.`,
                `${score.total}টির মধ্যে ${score.correctCount}টি সঠিকভাবে উত্তর দিয়েছেন${score.answeredCount < score.total ? `, এবং ${score.total - score.answeredCount}টি ফাঁকা রেখেছেন` : ''}।`,
              )}
            </p>
            <p className="muted-xs">{serverText(scoringNote)}</p>
            {timing?.timeLimitSeconds ? (
              <p className="muted-xs">
                {bilingual(
                  `Study timer: you used ${minutes ?? 'an unknown time'} of the ${clock(timing.timeLimitSeconds)} limit.`,
                  `পড়ার টাইমার: ${clock(timing.timeLimitSeconds)} সীমার মধ্যে ${minutes ?? 'অজানা সময়'} ব্যবহার করেছেন।`,
                )}
                {timing.overLimit
                  ? bilingual(
                      ' That is over the limit you set; the score is unaffected and this quiz was not invigilated.',
                      ' এটি আপনার দেওয়া সীমার বেশি; নম্বরে কোনো প্রভাব নেই এবং এই কুইজ নজরদারিতে হয়নি।',
                    )
                  : bilingual(' The timer never affects the score.', ' টাইমার কখনও নম্বরে প্রভাব ফেলে না।')}
              </p>
            ) : null}
            <p className="quiz-score__advice">{serverText(retryAdvice)}</p>
            <div className="row-actions">
              <Button variant="secondary" icon="refresh" onClick={onRetake}>
                {bilingual('Retake this quiz', 'আবার এই কুইজ দিন')}
              </Button>
              <Button icon="sparkles" loading={repeating} onClick={onRepeat}>
                {bilingual('New questions on this topic', 'এই বিষয়ে নতুন প্রশ্ন')}
              </Button>
              <Button variant="ghost" onClick={onNew}>
                {bilingual('Change settings', 'সেটিংস বদলান')}
              </Button>
            </div>
            <p className="muted-xs">
              {bilingual(
                'Retaking keeps these same questions. New questions writes a fresh set on the same topic, so you can keep practising until the topic feels easy.',
                'আবার দিলে একই প্রশ্ন থাকে। নতুন প্রশ্ন একই বিষয়ে নতুন সেট লেখে, যাতে বিষয়টি সহজ লাগা পর্যন্ত অনুশীলন চালাতে পারেন।',
              )}
            </p>
          </div>
        </div>

        {topics?.length ? (
          <div className="topic-list topic-list--tight">
            {topics.map((topic) => (
              <div key={topic.topic} className="topic-list__item">
                <div className="topic-list__head">
                  <span className="topic-list__name">{truncate(topic.topic, 80)}</span>
                  <Badge tone={topic.accuracy >= 80 ? 'success' : topic.accuracy >= 50 ? 'warning' : 'danger'}>
                    {topic.correct}/{topic.total}
                  </Badge>
                </div>
                <ProgressBar value={topic.accuracy} tone={topic.accuracy >= 80 ? 'success' : topic.accuracy >= 50 ? 'warning' : 'danger'} />
              </div>
            ))}
          </div>
        ) : null}
      </Card>

      <Card title={bn ? 'উত্তর পর্যালোচনা' : 'Answer review'} subtitle={`${bn ? 'কুইজ' : 'Quiz'}: ${quiz.title}`}>
        <ol className="review-list">
          {results.map((item, index) => {
            const outcome = item.skipped ? 'skipped' : item.correct ? 'correct' : 'wrong';
            return (
              <li key={item.questionId} className={`review review--${outcome}`}>
                <div className="review__head">
                  <span className="review__number">{index + 1}</span>
                  <span className="review__prompt">{item.prompt}</span>
                  <Badge tone={item.correct ? 'success' : item.skipped ? 'neutral' : 'danger'}>
                    {item.correct
                      ? bn
                        ? 'সঠিক'
                        : 'Correct'
                      : item.skipped
                        ? bn
                          ? 'বাদ দেওয়া'
                          : 'Skipped'
                        : bn
                          ? 'ভুল'
                          : 'Incorrect'}
                  </Badge>
                </div>

                {item.type === 'short_answer' ? (
                  <div className="review__short">
                    <p>
                      <strong>{bn ? 'আপনার উত্তর:' : 'Your answer:'}</strong>{' '}
                      {item.givenAnswer ?? (bn ? 'খালি' : 'blank')}
                    </p>
                    <p>
                      <strong>{bn ? 'গৃহীত উত্তর:' : 'Accepted answer:'}</strong> {item.acceptedAnswer ?? '—'}
                    </p>
                  </div>
                ) : (
                <ul className="review__options">
                  {item.options.map((option, optionIndex) => {
                    const isCorrect = optionIndex === item.correctIndex;
                    const isChosen = optionIndex === item.selectedIndex;
                    const state = isCorrect ? 'is-correct' : isChosen ? 'is-wrong' : '';
                    return (
                      <li key={`${item.questionId}-${optionIndex}`} className={`review__option ${state}`.trim()}>
                        <span className="review__letter">{OPTION_LETTERS[optionIndex] ?? optionIndex + 1}</span>
                        <span>{option}</span>
                        {isCorrect ? <Icon name="check" size={15} /> : null}
                        {isChosen && !isCorrect ? <Icon name="close" size={15} /> : null}
                      </li>
                    );
                  })}
                </ul>
                )}

                {item.explanation ? (
                  <p className="review__explanation">
                    <strong>{bn ? 'কারণ:' : 'Why:'}</strong> {item.explanation}
                  </p>
                ) : null}
                {item.source?.documentName ? (
                  <p className="review__source">
                    {bn ? 'উৎস:' : 'Source:'} {item.source.documentName}
                    {item.source.pageNumber ? ` · ${bn ? 'পৃষ্ঠা' : 'page'} ${item.source.pageNumber}` : ''}
                    {item.source.heading ? ` · ${truncate(item.source.heading, 70)}` : ''}
                  </p>
                ) : null}

                {/* Only a wrong answer the learner actually gave can open this. */}
                {outcome === 'wrong' ? <KnowledgeGap quizId={quiz.id} item={item} /> : null}
              </li>
            );
          })}
        </ol>
      </Card>
    </>
  );
}

export default function QuizPage({ route }) {
  const { materials, config, notify, learnerId } = useApp();
  const [quiz, setQuiz] = useState(null);
  const [meta, setMeta] = useState(null);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [history, setHistory] = useState([]);
  const [historyState, setHistoryState] = useState('loading');
  const [repeating, setRepeating] = useState(false);

  const loadHistory = useCallback(async () => {
    setHistoryState('loading');
    try {
      const data = await api.listQuizzes();
      setHistory(data.quizzes ?? []);
      setHistoryState('ready');
    } catch {
      setHistoryState('error');
    }
  }, []);

  useEffect(() => {
    loadHistory();
  }, [loadHistory, learnerId]);

  const readyMaterials = materials.filter((m) => m.status === 'ready');

  return (
    <div className="page">
      {readyMaterials.length === 0 ? (
        <PageEmptyState
          accent="249, 115, 22"
          illustration={<PracticeArt />}
          pills={[bilingual('Cited answers', 'উদ্ধৃত উত্তর'), bilingual('Recorded score', 'সংরক্ষিত ফলাফল')]}
          title={bilingual('Nothing to practise yet', 'অনুশীলন করার মতো কিছু এখনও নেই')}
          subtitle={bilingual(
            'Practice questions are written from your indexed passages, so upload a study material first.',
            'অনুশীলনের প্রশ্ন আপনার ইনডেক্স করা অংশ থেকে লেখা হয়, তাই আগে পড়ার উপকরণ আপলোড করুন।',
          )}
          primary={{ label: bilingual('Add study material', 'পড়ার উপকরণ যোগ করুন'), href: '#/materials', icon: 'upload' }}
          secondary={{ label: bilingual('View Progress', 'অগ্রগতি দেখুন'), href: '#/progress', icon: 'chart' }}
          sectionHeading={bilingual('How practice works', 'অনুশীলন কীভাবে কাজ করে')}
          features={[
            {
              icon: 'quiz',
              title: bilingual('Questions from your pages', 'আপনার পাতার প্রশ্ন'),
              description: bilingual(
                'Every question is built from a passage you uploaded, never from a general question bank.',
                'প্রতিটি প্রশ্ন আপনার আপলোড করা অংশ থেকেই তৈরি হয়, সাধারণ প্রশ্নভান্ডার থেকে নয়।',
              ),
            },
            {
              icon: 'quote',
              title: bilingual('Answer with its source', 'উৎসসহ উত্তর'),
              description: bilingual(
                'Each answer shows the file and page it came from, so you can check it.',
                'প্রতিটি উত্তর তার ফাইল ও পৃষ্ঠা দেখায়, যাতে আপনি যাচাই করতে পারেন।',
              ),
            },
            {
              icon: 'target',
              title: bilingual('Recorded attempts', 'সংরক্ষিত চেষ্টা'),
              description: bilingual(
                'Your answers and accuracy are saved; a missed topic becomes the next suggestion.',
                'আপনার উত্তর ও সঠিকতা সংরক্ষিত হয়; ভুল বিষয়ই পরের পরামর্শ হয়।',
              ),
            },
          ]}
        />
      ) : (
        <GeneratorForm
          limits={config?.limits}
          materials={materials}
          busy={busy}
          setBusy={setBusy}
          // A link like #/quiz?topic=<concept> pre-fills the focus, which is
          // how the Visual Study Studio offers "practise this concept".
          initialTopic={route?.params?.get('topic') ?? ''}
          initialStyle={route?.params?.get('style') ?? 'mixed'}
          // A coach link may narrow the quiz to the documents it was recorded
          // from, so its suggestion stays on the concept it named.
          initialMaterials={(route?.params?.get('materials') ?? '').split(',').filter(Boolean)}
          onError={setError}
          onGenerated={(payload) => {
            setQuiz(payload.quiz);
            setMeta({
              warnings: payload.warnings ?? [],
              fallback: payload.fallback ?? null,
              provenance: payload.provenance ?? null,
              generationMode: payload.generationMode ?? null,
              style: payload.style ?? payload.quiz.style ?? 'mixed',
            });
            setResult(null);
            setError(null);
            const total = payload.quiz.questions.length;
            notify(
              bilingual(
                `Generated ${total} question${pluralise(total, '', 's')} — good luck.`,
                `${total}টি প্রশ্ন তৈরি হয়েছে — শুভকামনা।`,
              ),
              'success',
            );
            loadHistory();
          }}
        />
      )}

      {error ? (
        <ErrorPanel
          error={error}
          title={bilingual('Quiz generation failed', 'কুইজ তৈরি করা যায়নি')}
          hint={
            error.status === 422
              ? bilingual(
                  'Try a different topic, a smaller question count, or upload more of the relevant chapter. Nothing is invented to fill the gap.',
                  'অন্য বিষয়, কম প্রশ্ন বা সংশ্লিষ্ট অধ্যায়ের আরও অংশ আপলোড করে দেখুন। ঘাটতি পূরণে কিছু বানানো হয় না।',
                )
              : null
          }
          onRetry={() => setError(null)}
        />
      ) : null}

      <GenerationNotices meta={meta} mode={quiz?.generationMode} />

      {quiz && !result ? (
        <QuizRunner
          key={quiz.id}
          quiz={quiz}
          submitting={submitting}
          submitted={Boolean(result)}
          onSubmit={async (answers, elapsedSeconds, { auto = false } = {}) => {
            setSubmitting(true);
            try {
              const payload = await api.submitQuiz(quiz.id, answers, elapsedSeconds);
              setResult(payload);
              loadHistory();
              notify(
                auto
                  ? bilingual(
                      `Time up — submitted automatically. Scored ${payload.score.percent}%`,
                      `সময় শেষ — স্বয়ংক্রিয়ভাবে জমা হয়েছে। ফল ${payload.score.percent}%`,
                    )
                  : bilingual(`Scored ${payload.score.percent}%`, `ফল ${payload.score.percent}%`),
                payload.score.percent >= 50 ? 'success' : 'warning',
              );
            } catch (err) {
              notify(err.message, 'error');
              setError(err);
            } finally {
              setSubmitting(false);
            }
          }}
        />
      ) : null}

      {quiz && result ? (
        <Results
          quiz={quiz}
          result={result}
          onRetake={() => setResult(null)}
          repeating={repeating}
          onRepeat={async () => {
            if (!quiz) return;
            setRepeating(true);
            try {
              const payload = await api.generateQuiz({
                topic: quiz.topic ?? '',
                questionCount: quiz.questions.length,
                materialIds: quiz.materialIds?.length ? quiz.materialIds : null,
                language: quiz.language ?? null,
                style: quiz.style === 'recall' ? 'recall' : 'mixed',
                // Keep the difficulty the learner chose (including a challenge
                // set) instead of letting the next attempt switch it silently.
                difficulty: quiz.difficulty ?? 'auto',
                timeLimitMinutes: quiz.timeLimitSeconds ? Math.round(quiz.timeLimitSeconds / 60) : null,
              });
              setQuiz(payload.quiz);
              setMeta({
                warnings: payload.warnings ?? [],
                fallback: payload.fallback ?? null,
                provenance: payload.provenance ?? null,
                generationMode: payload.generationMode ?? null,
                style: payload.style ?? payload.quiz.style ?? 'mixed',
              });
              setResult(null);
              setError(null);
              notify(
                bilingual(
                  `New set of ${payload.quiz.questions.length} question${pluralise(payload.quiz.questions.length, '', 's')} on the same topic.`,
                  `একই বিষয়ে ${payload.quiz.questions.length}টি নতুন প্রশ্ন তৈরি হয়েছে।`,
                ),
                'success',
              );
              loadHistory();
              window.scrollTo({ top: 0, behavior: 'smooth' });
            } catch (err) {
              notify(err.message, 'error');
            } finally {
              setRepeating(false);
            }
          }}
          onNew={() => {
            setQuiz(null);
            setResult(null);
            setMeta(null);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        />
      ) : null}

      <Card
        title={bilingual('Quiz history', 'কুইজের ইতিহাস')}
        subtitle={
          history.length
            ? bilingual(`${history.length} generated`, `${history.length}টি তৈরি`)
            : bilingual('No quizzes generated yet.', 'এখনও কোনো কুইজ তৈরি হয়নি।')
        }
        actions={
          <Button variant="ghost" size="sm" icon="refresh" onClick={loadHistory}>
            {bilingual('Refresh', 'রিফ্রেশ')}
          </Button>
        }
      >
        {historyState === 'loading' ? (
          <LoadingPanel label={bilingual('Loading quiz history', 'কুইজের ইতিহাস লোড হচ্ছে')} rows={2} />
        ) : historyState === 'error' ? (
          <Alert tone="warning" title={bilingual('Could not load quiz history', 'কুইজের ইতিহাস লোড করা যায়নি')}>
            <p>{bilingual('The rest of the page still works.', 'পৃষ্ঠার বাকি অংশ এখনও কাজ করে।')}</p>
          </Alert>
        ) : history.length === 0 ? (
          <p className="muted">
            {bilingual(
              'Generate a quiz and it will be listed here with your best score.',
              'একটি কুইজ তৈরি করুন, সেটি আপনার সেরা ফলসহ এখানে তালিকাভুক্ত হবে।',
            )}
          </p>
        ) : (
          <ul className="row-list">
            {history.map((entry) => (
              <li key={entry.id} className="row-list__item">
                <div className="row-list__main">
                  <span className="row-list__title">{truncate(entry.title, 70)}</span>
                  <span className="row-list__meta">
                    {bilingual(
                      `${entry.questionCount} question${pluralise(entry.questionCount, '', 's')} · ${entry.generationMode === 'live' ? 'model-generated' : 'local generation'}`,
                      `${entry.questionCount}টি প্রশ্ন · ${entry.generationMode === 'live' ? 'মডেল-তৈরি' : 'স্থানীয়ভাবে তৈরি'}`,
                    )}
                    {' · '}
                    {formatRelative(entry.createdAt)}
                    {entry.attempts.length
                      ? bilingual(
                          ` · ${entry.attempts.length} attempt${pluralise(entry.attempts.length, '', 's')}`,
                          ` · ${entry.attempts.length}টি চেষ্টা`,
                        )
                      : ''}
                  </span>
                </div>
                <div className="row-list__side row-actions">
                  {entry.bestPercent !== null && entry.bestPercent !== undefined ? (
                    <Badge tone={entry.bestPercent >= 80 ? 'success' : entry.bestPercent >= 50 ? 'warning' : 'danger'}>
                      {bilingual('best', 'সেরা')} {formatPercent(entry.bestPercent)}
                    </Badge>
                  ) : null}
                  <Button
                    variant="secondary"
                    size="sm"
                    icon="quiz"
                    onClick={async () => {
                      try {
                        const data = await api.getQuiz(entry.id);
                        setQuiz(data.quiz);
                        setMeta(null);
                        setResult(null);
                        setError(null);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      } catch (err) {
                        notify(err.message, 'error');
                      }
                    }}
                  >
                    {entry.attempts.length ? bilingual('Retake', 'আবার দিন') : bilingual('Take', 'শুরু করুন')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {history.length > 0 ? (
        <div className="stat-row">
          <StatTile
            label={bilingual('Quizzes generated', 'তৈরি করা কুইজ')}
            value={history.length}
            icon="sparkles"
          />
          <StatTile
            label={bilingual('Attempts', 'চেষ্টা')}
            value={history.reduce((sum, q) => sum + q.attempts.length, 0)}
            hint={bilingual('Every attempt is stored locally', 'প্রতিটি চেষ্টা স্থানীয়ভাবে রাখা হয়')}
            icon="quiz"
          />
          <StatTile
            label={bilingual('Questions available', 'উপলব্ধ প্রশ্ন')}
            value={history.reduce((sum, q) => sum + q.questionCount, 0)}
            hint={bilingual('Across all generated quizzes', 'সব তৈরি করা কুইজে')}
            icon="target"
          />
        </div>
      ) : null}
    </div>
  );
}

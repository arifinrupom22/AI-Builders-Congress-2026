/**
 * Due for review — the spaced-review queue.
 *
 * The server schedules every card from the learner's own ratings: "Again"
 * comes back in 10 minutes, while Hard / Good / Easy grow the last interval
 * (x1.2, x2, x3) with floors of 1, 3 and 7 days, capped at 120 days. This
 * screen shows which cards are due, exactly why each one came back, and lets
 * the learner reveal the answer and rate it again — or move a due card aside
 * with a snooze, which never records a rating.
 *
 * Nothing here predicts ability: a due date is only a consequence of when a
 * card was last rated and how it was rated. Due dates are stored on the server,
 * so the queue is the same after a reload.
 */
import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { serverText } from '../lib/serverText.js';
import { useApp } from '../store/AppContext.jsx';
import { Icon } from '../components/Icons.jsx';
import { Alert, Badge, Button, Card, EmptyState, ErrorPanel, LoadingPanel, StatTile } from '../components/ui.jsx';
import PageEmptyState from '../components/PageEmptyState.jsx';
import { ReviewArt } from '../components/EmptyArt.jsx';
import { formatDate, formatDue, formatDueIn, formatInterval, pluralise, truncate } from '../lib/format.js';
import { readSnapshot, saveSnapshot } from '../lib/offline.js';

const GRADES = [
  {
    id: 'again',
    label: 'Again',
    bnLabel: 'আবার',
    hint: 'I forgot this — back in 10 minutes',
    bnHint: 'ভুলে গেছি — ১০ মিনিট পরে আবার',
    tone: 'danger',
  },
  {
    id: 'hard',
    label: 'Hard',
    bnLabel: 'কঠিন',
    hint: 'Barely remembered — last interval x 1.2, at least 1 day',
    bnHint: 'কষ্টে মনে পড়েছে — শেষ বিরতি x ১.২, কমপক্ষে ১ দিন',
    tone: 'warning',
  },
  {
    id: 'good',
    label: 'Good',
    bnLabel: 'ভালো',
    hint: 'Remembered with effort — last interval x 2, at least 3 days',
    bnHint: 'চেষ্টায় মনে পড়েছে — শেষ বিরতি x ২, কমপক্ষে ৩ দিন',
    tone: 'accent',
  },
  {
    id: 'easy',
    label: 'Easy',
    bnLabel: 'সহজ',
    hint: 'Knew it instantly — last interval x 3, at least 7 days',
    bnHint: 'সঙ্গে সঙ্গে মনে ছিল — শেষ বিরতি x ৩, কমপক্ষে ৭ দিন',
    tone: 'success',
  },
];

const gradeLabel = (grade, bn) => {
  const found = GRADES.find((entry) => entry.id === grade);
  if (!found) return grade;
  return bn ? found.bnLabel : found.label;
};

const GRADE_TONES = Object.fromEntries(GRADES.map((g) => [g.id, g.tone]));

/** The due chip: what the learner sees first for every queued card. */
function dueChip(item, bn) {
  if (item.status === 'new') return { tone: 'neutral', label: bn ? 'এখনও রেটিং হয়নি' : 'not rated yet' };
  if ((item.overdueByMs ?? 0) > 3_600_000) return { tone: 'danger', label: formatDue(item.dueAt) };
  return { tone: 'warning', label: formatDue(item.dueAt) };
}

function QueueItem({ item, open, busy, onToggle, onRate, onSnooze }) {
  const { language } = useApp();
  const bn = language === 'bn';
  const lang = item.language === 'bn' ? 'bn' : undefined;
  const chip = dueChip(item, bn);
  const snoozeLabel =
    item.snoozes > 0
      ? bn
        ? `${item.snoozes}বার সরানো`
        : `${item.snoozes} snooze${item.snoozes === 1 ? '' : 'zes'}`
      : null;

  return (
    <li className={`queue-item queue-item--${item.status}${open ? ' is-open' : ''}`}>
      <div className="queue-item__head">
        <span className={`queue-chip queue-chip--${chip.tone}`}>{chip.label}</span>
        <span className="queue-item__deck" title={item.deckTitle}>
          <Icon name="cards" size={14} /> {truncate(item.deckTitle, 46)}
        </span>
        <span className="queue-item__spacer" />
        {item.lastGrade ? (
          <Badge
            tone={GRADE_TONES[item.lastGrade] ?? 'neutral'}
            title={
              bn
                ? `এই কার্ডে আপনার শেষ রেটিং: ${gradeLabel(item.lastGrade, true)}`
                : `Your last rating for this card: ${item.lastGrade}`
            }
          >
            {gradeLabel(item.lastGrade, bn)}
          </Badge>
        ) : null}
        {snoozeLabel ? (
          <Badge
            tone="neutral"
            icon="clock"
            title={bn ? 'রেটিং না দিয়ে এই কার্ডটি কতবার সরিয়েছেন' : 'Times you have moved this card aside without rating it'}
          >
            {snoozeLabel}
          </Badge>
        ) : null}
        {item.derived ? (
          <Badge
            tone="neutral"
            title={
              bn
                ? 'তারিখ সংরক্ষণ শুরুর আগে রেট করা হয়েছে, তাই এই তারিখ আপনার দেওয়া গ্রেড থেকে অনুমান করা — অতিরিক্ত ইতিহাস নয়।'
                : 'Rated before due dates were stored, so this date is derived from the grade you gave — it is not extra history.'
            }
          >
            {bn ? 'অনুমিত' : 'derived'}
          </Badge>
        ) : null}
      </div>

      <p className="queue-item__question" lang={lang}>
        {item.question}
      </p>

      <p className="queue-item__reason">
        <Icon name="info" size={14} />
        <span>{item.reason}</span>
      </p>

      <p className="queue-item__meta">
        {item.status === 'new'
          ? bn
            ? 'কোনো নির্ধারিত তারিখ নেই — একবার রেটিং দিলেই সময়সূচি শুরু হবে'
            : 'No due date — rating it once starts its schedule'
          : bn
            ? <>{formatDate(item.dueAt)} তারিখে · বিরতি {formatInterval(item.intervalMs)}</>
            : <>Due {formatDate(item.dueAt)} · interval {formatInterval(item.intervalMs)}</>}
        {bn ? ' · রেটিং দেওয়া হয়েছে ' : ' · rated '}
        {item.reviews} {bn ? 'বার' : `time${pluralise(item.reviews, '', 's')}`}
        {item.lastReviewedAt
          ? bn
            ? ` · শেষ ${formatDate(item.lastReviewedAt, { withTime: false })}`
            : ` · last ${formatDate(item.lastReviewedAt, { withTime: false })}`
          : ''}
      </p>

      {open ? (
        <div className="queue-item__review">
          <hr className="flashcard__divider" />
          <p className="flashcard__label flashcard__label--answer">{bn ? 'উত্তর' : 'Answer'}</p>
          <p className="flashcard__answer" lang={lang}>
            {item.answer}
          </p>
          {item.source?.documentName ? (
            <p className="flashcard__source">
              <Icon name="file" size={14} /> {bn ? 'থেকে' : 'from'} {item.source.documentName}
              {item.source.pageNumber ? (bn ? ` · পৃষ্ঠা ${item.source.pageNumber}` : ` · page ${item.source.pageNumber}`) : ''}
            </p>
          ) : null}

          <div className="flashcard__grades">
            {GRADES.map((g) => (
              <button
                key={g.id}
                type="button"
                className={`grade-btn grade-btn--${g.tone}`}
                disabled={busy}
                onClick={() => onRate(item, g.id)}
                title={bn ? g.bnHint : g.hint}
              >
                {bn ? g.bnLabel : g.label}
              </button>
            ))}
          </div>
          <p className="muted-xs flashcard__grade-hint">
            {bn
              ? 'কতটা মনে ছিল? আপনার রেটিং পরের তারিখ ঠিক করে — চারটি বোতাম দেখায় কোনটি কত বিরতি ব্যবহার করে।'
              : 'How well did you know this? Your rating sets the next due date — the four buttons show the interval each one uses.'}
          </p>

          <div className="row-actions queue-item__hide">
            <Button variant="ghost" size="sm" onClick={onToggle}>
              {bn ? 'উত্তর লুকান' : 'Hide answer'}
            </Button>
          </div>
        </div>
      ) : (
        <div className="queue-item__actions">
          <Button size="sm" icon="eye" onClick={onToggle} disabled={busy}>
            {bn ? 'দেখুন' : 'Review'}
          </Button>
          {item.status === 'due' ? (
            <>
              <Button
                size="sm"
                variant="ghost"
                icon="clock"
                disabled={busy}
                title={bn ? 'এই কার্ড দুই ঘণ্টা পরে সরান — কোনো রেটিং সংরক্ষণ হবে না' : 'Move this card two hours later — no rating is recorded'}
                onClick={() => onSnooze(item, 120)}
              >
                {bn ? 'আজ পরে' : 'Later today'}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                icon="refresh"
                disabled={busy}
                title={bn ? 'এই কার্ড আগামীকালে সরান — কোনো রেটিং সংরক্ষণ হবে না' : 'Move this card to tomorrow — no rating is recorded'}
                onClick={() => onSnooze(item, 1440)}
              >
                {bn ? 'আগামীকাল' : 'Tomorrow'}
              </Button>
            </>
          ) : (
            <span className="muted-xs">
              {bn ? 'প্রথম নির্ধারিত তারিখ ঠিক করতে একবার রেটিং দিন।' : 'Rate it once to set its first due date.'}
            </span>
          )}
        </div>
      )}
    </li>
  );
}

const TOPIC_TONE = {
  due: 'warning',
  needs_revision: 'danger',
  developing: 'info',
  mastered: 'success',
  not_started: 'neutral',
  insufficient: 'neutral',
};

/**
 * Topic board: due cards, quiz evidence and topics the learner marked. It adds
 * no score of its own; the state comes from the server's published rules.
 */
function TopicRevisionBoard() {
  const { notify, language } = useApp();
  const bn = language === 'bn';
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(null);

  const load = useCallback(async () => {
    const result = await api.learningRevision();
    setData(result);
  }, []);

  useEffect(() => {
    load().catch(() => setData({ topics: [], counts: {} }));
  }, [load]);

  const toggle = async (topic) => {
    setBusy(topic.topic);
    try {
      const result = await api.markRevisionTopic(topic.topic, topic.focus ? 'remove' : 'add');
      setData(result);
      notify(
        topic.focus
          ? bn
            ? `"${topic.topic}" অতিরিক্ত পুনরালোচনা থেকে সরানো হয়েছে।`
            : `Removed "${topic.topic}" from extra revision.`
          : bn
            ? `"${topic.topic}" অতিরিক্ত পুনরালোচনার জন্য চিহ্নিত হয়েছে।`
            : `Marked "${topic.topic}" for extra revision.`,
        'success',
      );
    } catch (err) {
      notify(err.message ?? (bn ? 'বিষয়টি আপডেট করা যায়নি।' : 'Could not update the topic.'), 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card
      title={bn ? 'বিষয় পুনরালোচনা' : 'Topic revision'}
      actions={<span className="queue-pill">{bn ? 'পুনরালোচনা' : 'Revision'}</span>}
      subtitle={
        bn
          ? 'এখন যে কার্ডগুলো প্রস্তুত, আরেকবার দরকার এমন কুইজ প্রমাণ ও আপনার নিজে চিহ্নিত বিষয় অনুযায়ী সাজানো।'
          : 'Ordered by cards due now, quiz evidence that needs another pass, and topics you marked yourself.'
      }
    >
      {!data ? <LoadingPanel label={bn ? 'আপনার বিষয়ের প্রমাণ পড়া হচ্ছে' : 'Reading your topic evidence'} rows={2} /> : null}
      {data?.topics?.length === 0 ? (
        <p className="muted">
          {bn
            ? 'এখনও কোনো বিষয়ের প্রমাণ নেই। কুইজ দিন বা ফ্ল্যাশকার্ড রেট করুন, অথবা নিচের একটি বিষয় চিহ্নিত করুন।'
            : 'No topic evidence yet. Take a quiz or rate a flashcard, or mark a topic below to keep it in view.'}
        </p>
      ) : null}
      {data?.topics?.length ? (
        <ul className="ls-list">
          {data.topics.slice(0, 8).map((topic) => (
            <li key={topic.topic} className="topic-list__item">
              <div className="topic-list__head">
                <span className="topic-list__name">{topic.topic}</span>
                <Badge tone={TOPIC_TONE[topic.state] ?? 'neutral'}>{topic.label}</Badge>
              </div>
              <p className="muted-xs">{topic.reason}</p>
              <div className="row-actions">
                <Button size="sm" variant="ghost" loading={busy === topic.topic} onClick={() => toggle(topic)}>
                  {topic.focus
                    ? bn
                      ? 'অতিরিক্ত পুনরালোচনা সরান'
                      : 'Remove extra revision'
                    : bn
                      ? 'অতিরিক্ত পুনরালোচনার জন্য চিহ্নিত করুন'
                      : 'Mark for extra revision'}
                </Button>
                {topic.action?.href ? (
                  <a className="ls-link" href={`#${topic.action.href}`}>
                    {topic.action.label} <Icon name="chevronRight" size={14} />
                  </a>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {data?.scheduleNote ? <p className="muted-xs">{serverText(data.scheduleNote, bn)}</p> : null}
      <p className="muted-xs">
        {bn
          ? 'বিষয় চিহ্নিত করলে শুধু এই বোর্ডে ও পরিকল্পনায় তার অবস্থান বদলায়। এটি কোনো কুইজ ফলাফল তৈরি করে না বা কিছুকে দক্ষ বলে না।'
          : 'Marking a topic only changes its place in this board and your plan. It does not create a quiz result or call anything mastered.'}
      </p>
    </Card>
  );
}

export default function ReviewQueuePage() {
  const { learnerId, auth, notify, language } = useApp();
  const bn = language === 'bn';
  const scope = auth?.user?.id ?? learnerId;
  const [data, setData] = useState(null);
  const [state, setState] = useState('loading');
  const [cachedAt, setCachedAt] = useState(null);
  const [error, setError] = useState(null);
  const [openKey, setOpenKey] = useState(null);
  const [busyKey, setBusyKey] = useState(null);

  const load = useCallback(
    async ({ silent = false, signal } = {}) => {
      if (!silent) {
        setState('loading');
        setError(null);
      }
      try {
        const queue = await api.dueFlashcards();
        if (signal?.aborted) return;
        setData(queue);
        setState('ready');
        setError(null);
        setCachedAt(null);
        saveSnapshot(scope, 'review-queue', queue);
      } catch (err) {
        if (signal?.aborted || err?.name === 'AbortError') return;
        // A background revalidation failure must not hide the queue the
        // learner is already looking at.
        if (silent) return;
        const cached = readSnapshot(scope, 'review-queue');
        if (cached?.data) {
          setData(cached.data);
          setState('ready');
          setError(null);
          setCachedAt(cached.savedAt);
          return;
        }
        setError(err);
        setState('error');
      }
    },
    [scope],
  );

  useEffect(() => {
    const controller = new AbortController();
    load({ signal: controller.signal });
    return () => controller.abort();
  }, [load, learnerId]);

  const keyOf = (item) => `${item.deckId}:${item.cardId}`;

  /** Drop one card from the visible queue; the silent reload corrects the counts. */
  const removeItem = (item) => {
    setData((prev) => (prev ? { ...prev, items: prev.items.filter((i) => keyOf(i) !== keyOf(item)) } : prev));
    setOpenKey(null);
    load({ silent: true });
  };

  const handleRate = async (item, grade) => {
    const key = keyOf(item);
    setBusyKey(key);
    try {
      const result = await api.reviewFlashcards(item.deckId, [{ cardId: item.cardId, grade }]);
      const schedule = result.schedules?.find((s) => s.cardId === item.cardId);
      notify(
        schedule?.dueAt
          ? bn
            ? `সংরক্ষিত — “${gradeLabel(grade, true)}” মানে এই কার্ড পরেরবার ${formatDueIn(schedule.dueAt)} আসবে।`
            : `Saved — “${grade}” means this card is next due ${formatDueIn(schedule.dueAt)}.`
          : bn
            ? 'রেটিং সংরক্ষিত হয়েছে।'
            : 'Rating saved.',
        'success',
      );
      removeItem(item);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSnooze = async (item, minutes) => {
    const key = keyOf(item);
    setBusyKey(key);
    try {
      const result = await api.snoozeFlashcard(item.deckId, item.cardId, minutes);
      notify(
        bn
          ? `${formatDate(result.schedule?.dueAt)} পর্যন্ত সরানো হয়েছে — কোনো রেটিং সংরক্ষণ হয়নি।`
          : `Snoozed until ${formatDate(result.schedule?.dueAt)} — no rating was recorded.`,
        'success',
      );
      removeItem(item);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const counts = data?.counts ?? null;
  const items = data?.items ?? [];
  const nextDueAt = data?.nextDueAt ?? null;

  const emptyState = () => {
    if (!counts || counts.totalCards === 0) {
      return (
        <PageEmptyState
          accent="217, 119, 6"
          illustration={<ReviewArt />}
          pills={[bn ? 'পুনরালোচনা' : 'Revision', bn ? '০টি কার্ড বাকি' : '0 cards due']}
          title={bn ? 'পুনরালোচনার জন্য এখনও কোনো ফ্ল্যাশকার্ড নেই' : 'No flashcards to review yet'}
          subtitle={
            bn
              ? 'আপনি যে ডেক তৈরি করেন ও যে রেটিং দেন তা থেকে কিউ ভরে — কার্ড তখনই আসে যখন সত্যিই রেটিং দেন, আর সেই রেটিংই তার তারিখ ঠিক করে।'
              : 'The queue fills up from decks you build and from the ratings you give them — a card only appears once you have actually rated it, and its due date is set by that rating.'
          }
          primary={{ label: bn ? 'আমার উপকরণে যান' : 'Go to My Materials', href: '#/materials', icon: 'upload' }}
          secondary={{ label: bn ? 'এখনই অনুশীলন' : 'Practice Now', href: '#/quiz', icon: 'cards' }}
        />
      );
    }
    return (
      <EmptyState
        icon="check"
        title={bn ? 'এখন কিছু পুনরালোচনার জন্য নেই' : 'Nothing due right now'}
        description={
          bn ? (
            <>
              {counts.decks}টি ডেকের {counts.totalCards}টি কার্ড আপনার নিজের রেটিং থেকে নির্ধারিত।
              {nextDueAt ? ` পরেরটি আসবে ${formatDueIn(nextDueAt)} — ${formatDate(nextDueAt)}।` : ''}{' '}
              {counts.upcoming > 0 ? `${counts.upcoming}টি কার্ড পরে নির্ধারিত` : 'পরে কিছু নির্ধারিত নেই'}
              {counts.snoozed > 0 ? `, এর মধ্যে ${counts.snoozed}টি আপনি সরিয়েছেন` : ''}।{' '}
              কিছু অপেক্ষা করছে না কারণ করার মতো কিছু নেই — সময়সূচির সময় এখনও আসেনি।
            </>
          ) : (
            <>
              All {counts.totalCards} card{pluralise(counts.totalCards, '', 's')} across {counts.decks} deck
              {pluralise(counts.decks, '', 's')} are scheduled from your own ratings.
              {nextDueAt ? ` The next one is due ${formatDueIn(nextDueAt)} — ${formatDate(nextDueAt)}.` : ''}{' '}
              {counts.upcoming > 0
                ? `${counts.upcoming} card${pluralise(counts.upcoming, '', 's')} scheduled later`
                : 'Nothing is scheduled later'}
              {counts.snoozed > 0 ? `, including ${counts.snoozed} you snoozed` : ''}.{' '}
              Nothing is waiting because there is nothing to do — the schedule simply has not elapsed yet.
            </>
          )
        }
        action={
          <>
            <a className="ls-btn ls-btn--primary ls-btn--md" href="#/flashcards">
              <Icon name="cards" size={17} />
              <span>{bn ? 'ডেক পড়ুন' : 'Study a deck'}</span>
            </a>
            <Button variant="secondary" icon="refresh" onClick={() => load()}>
              {bn ? 'আবার দেখুন' : 'Check again'}
            </Button>
          </>
        }
      />
    );
  };

  return (
    <div className="page">
      {cachedAt ? (
        <Alert tone="warning" title={bn ? 'সংরক্ষিত অফলাইন কিউ' : 'Saved offline queue'}>
          <p>
            {bn
              ? 'আগে লোড করা কার্ডগুলো দেখা যাবে। রেটিং ও স্নুজ সার্ভারে সংরক্ষণ করতে ইন্টারনেট লাগবে।'
              : 'Previously loaded cards stay readable. Ratings and snoozes need a connection to be saved.'}
          </p>
        </Alert>
      ) : null}
      <TopicRevisionBoard />
      <section className="stat-row" aria-label={bn ? 'কিউয়ের সারাংশ' : 'Queue summary'}>
        <StatTile
          label={bn ? 'এখন প্রস্তুত' : 'Due now'}
          value={counts ? counts.due : '—'}
          hint={bn ? 'আপনার রেটিং থেকে সময় পেরিয়েছে' : 'Interval from your rating has elapsed'}
          icon="clock"
          tone={counts && counts.due > 0 ? 'warning' : 'default'}
          badge
        />
        <StatTile
          label={bn ? 'রেটিং হয়নি' : 'Never rated'}
          value={counts ? counts.newCards : '—'}
          hint={bn ? 'প্রথম রেটিংয়ের অপেক্ষায়' : 'Waiting for their first rating'}
          icon="cards"
          badge
        />
        <StatTile
          label={bn ? 'পরে নির্ধারিত' : 'Scheduled later'}
          value={counts ? counts.upcoming : '—'}
          hint={nextDueAt ? (bn ? `পরবর্তী ${formatDueIn(nextDueAt)}` : `Next due ${formatDueIn(nextDueAt)}`) : bn ? 'এখন পরে কিছু নির্ধারিত নেই' : 'Nothing scheduled after now'}
          icon="calendar"
          badge
        />
        <StatTile
          label={bn ? 'সরিয়ে রাখা' : 'Snoozed'}
          value={counts ? counts.snoozed : '—'}
          hint={bn ? 'আপনি সরিয়েছেন, রেটিং দেওয়া হয়নি' : 'Moved aside by you, not rated'}
          icon="pause"
          badge
        />
      </section>

      {data?.note ? (
        <Alert tone="info" title={bn ? 'এই সময়সূচি কীভাবে কাজ করে' : 'How this schedule works'}>
          <p>{data.note}</p>
        </Alert>
      ) : null}

      {state === 'loading' ? (
        <Card title={bn ? 'পুনরাবৃত্তির জন্য প্রস্তুত' : 'Due for review'}>
          <LoadingPanel label={bn ? 'আপনার সময়সূচি পড়া হচ্ছে' : 'Reading your schedule'} rows={3} />
        </Card>
      ) : state === 'error' ? (
        <ErrorPanel error={error} onRetry={() => load()} title={bn ? 'পুনরাবৃত্তি কিউ লোড করা যায়নি' : 'Could not load the review queue'} />
      ) : items.length === 0 ? (
        emptyState()
      ) : (
        <Card
          title={bn ? `পুনরাবৃত্তির জন্য প্রস্তুত · ${items.length}` : `Ready to review · ${items.length}`}
          subtitle={
            bn ? (
              <>
                যে কার্ড যত বেশি সময় অপেক্ষা করেছে তার আগে। নিচের প্রতিটি কারণ আপনার নিজের রেটিং থেকে তৈরি।
                {data && data.totalItems > items.length
                  ? ` এখন প্রস্তুত ${data.totalItems}টির মধ্যে ${items.length}টি দেখানো হচ্ছে।`
                  : ''}
              </>
            ) : (
              <>
                {bn
                  ? 'যতক্ষণ প্রতিটি কার্ড অপেক্ষা করেছে সেই ক্রমে সাজানো। নিচের প্রতিটি কারণ আপনার নিজের রেটিং থেকে তৈরি।'
                  : 'Sorted by how long each card has been waiting. Every reason below is built from your own ratings.'}
                {data && data.totalItems > items.length
                  ? bn
                    ? ` এখন বাকি ${data.totalItems}টির মধ্যে ${items.length}টি দেখানো হচ্ছে।`
                    : ` Showing ${items.length} of ${data.totalItems} due now.`
                  : ''}
              </>
            )
          }
          actions={
            <Button variant="ghost" size="sm" icon="refresh" onClick={() => load()}>
              {bn ? 'রিফ্রেশ' : 'Refresh'}
            </Button>
          }
        >
          <ul className="queue">
            {items.map((item) => {
              const key = keyOf(item);
              return (
                <QueueItem
                  key={key}
                  item={item}
                  open={openKey === key}
                  busy={busyKey === key}
                  onToggle={() => setOpenKey((current) => (current === key ? null : key))}
                  onRate={handleRate}
                  onSnooze={handleSnooze}
                />
              );
            })}
          </ul>
        </Card>
      )}

      {counts && counts.totalCards > 0 && items.length > 0 ? (
        <Card
          title={bn ? 'পরে নির্ধারিত' : 'Scheduled later'}
          subtitle={
            bn
              ? 'যেসব কার্ডের বিরতি এখনও শেষ হয়নি — সময় হলে এখানে দেখাবে।'
              : 'Cards whose intervals have not elapsed yet — they will appear here when they are due.'
          }
        >
          <p className="muted">
            {counts.upcoming > 0 ? (
              bn ? (
                <>
                  <strong>{counts.upcoming}</strong>টি কার্ড অপেক্ষায়
                  {nextDueAt ? (
                    <>
                      {' · পরবর্তী '}
                      <strong>{formatDate(nextDueAt)}</strong> ({formatDueIn(nextDueAt)})
                    </>
                  ) : null}
                  {counts.snoozed > 0 ? ` · এর মধ্যে ${counts.snoozed}টি আপনি সরিয়েছেন` : ''}
                </>
              ) : (
                <>
                  <strong>{counts.upcoming}</strong> card{pluralise(counts.upcoming, '', 's')} waiting
                  {nextDueAt ? (
                    <>
                      {' · next due '}
                      <strong>{formatDate(nextDueAt)}</strong> ({formatDueIn(nextDueAt)})
                    </>
                  ) : null}
                  {counts.snoozed > 0 ? ` · ${counts.snoozed} of them you snoozed` : ''}
                </>
              )
            ) : (
              bn ? 'এখন যা প্রস্তুত তার বাইরে কিছু নির্ধারিত নেই।' : 'Nothing is scheduled beyond what is due now.'
            )}
          </p>
          <p className="muted-xs" style={{ marginTop: 'var(--s3)' }}>
            {bn
              ? 'নির্ধারিত তারিখ নিজে থেকে কখনও বদলায় না: আবার রেটিং দিলে বা সরালে তবেই বদলায়।'
              : 'Scheduled dates never change on their own: they move only when you rate a card again or snooze it.'}
          </p>
        </Card>
      ) : null}
    </div>
  );
}

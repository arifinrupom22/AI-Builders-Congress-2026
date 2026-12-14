/**
 * Progress — what you have actually done, and what to revise next.
 *
 * Every figure is a count of real recorded events. Where there is not enough
 * data to say something useful the page says so, and the server's own
 * disclaimer is always shown alongside the numbers.
 */
import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { useApp } from '../store/AppContext.jsx';
import { Icon } from '../components/Icons.jsx';
import PageEmptyState from '../components/PageEmptyState.jsx';
import { ProgressBadge, ProgressBarsAside, ProgressTrendAside } from '../components/EmptyArt.jsx';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorPanel,
  LoadingPanel,
  ProgressBar,
  StatTile,
} from '../components/ui.jsx';
import { dayLabel, formatDueIn, formatNumber, formatPercent, formatRelative, pluralise, truncate } from '../lib/format.js';
import { bilingual } from '../lib/i18n.js';
import { serverText } from '../lib/serverText.js';

/**
 * Entry point to the "Due for review" queue: live counts from the server and
 * a link into it. The numbers are only ever the server's own schedule, so an
 * empty queue says when the next card is due instead of looking broken.
 */
function ReviewQueueCard() {
  const { learnerId, language } = useApp();
  const bn = language === 'bn';
  const [summary, setSummary] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    setSummary(null);
    setFailed(false);
    api
      .dueFlashcards({ summary: true })
      .then((queue) => {
        if (alive) setSummary(queue);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [learnerId]);

  const counts = summary?.counts;

  return (
    <Card
      title={bn ? 'পুনরাবৃত্তির জন্য প্রস্তুত' : 'Due for review'}
      subtitle={bn ? 'আপনার নিজের রেটিং অনুযায়ী ফিরে আসার কার্ড।' : 'Cards your own ratings have scheduled to come back.'}
      actions={
        <div className="queue-card__actions">
          <span className="queue-pill">
            {bn
              ? `${counts?.actionable ?? 0}টি কার্ড বাকি`
              : `${counts?.actionable ?? 0} card${(counts?.actionable ?? 0) === 1 ? '' : 's'} due`}
          </span>
          <a className="ls-link" href="#/review">
            {bn ? 'কিউ খুলুন' : 'Open the queue'} <Icon name="chevronRight" size={14} />
          </a>
        </div>
      }
    >
      {failed ? (
        <p className="muted">{bn ? 'এই মুহূর্তে কিউ গোনা যায়নি — খুললে আবার চেষ্টা হবে।' : 'The queue could not be counted right now — opening it will try again.'}</p>
      ) : !summary ? (
        <LoadingPanel label={bn ? 'কী প্রস্তুত আছে দেখা হচ্ছে' : 'Checking what is due'} rows={1} />
      ) : (counts?.totalCards ?? 0) === 0 ? (
        <p className="muted">
          {bn
            ? 'এখনো কোনো ফ্ল্যাশকার্ড নেই। ডেক তৈরি করে একটি কার্ড রেট করুন, সময়সূচি আপনার উত্তর থেকেই শুরু হবে।'
            : 'No flashcards yet. Build a deck and rate a card and the schedule starts from your own answer.'}
        </p>
      ) : counts.actionable > 0 ? (
        <p className="muted">
          <strong>{counts.actionable}</strong> card{pluralise(counts.actionable, '', 's')} ready now
          {counts.due > 0 ? ` · ${counts.due} past due` : ''}
          {counts.newCards > 0 ? ` · ${counts.newCards} never rated` : ''}.
        </p>
      ) : (
        <p className="muted">
          {bilingual('Nothing due right now', 'এখন কিছু বাকি নেই')}
          {summary.nextDueAt ? ` — next card ${formatDueIn(summary.nextDueAt)}` : ''}
          {counts.upcoming > 0 ? ` · ${counts.upcoming} scheduled later` : ''}.
        </p>
      )}
    </Card>
  );
}

/**
 * Learning analytics. Verified quiz accuracy and evidence-based mastery are
 * deliberately separate blocks; neither is converted into a single "progress"
 * percentage, and the server's rule is shown next to the labels.
 */
function MasteryAnalyticsCard() {
  const { learnerId, language } = useApp();
  const bn = language === 'bn';
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    setData(null);
    setFailed(false);
    api
      .learningAnalytics()
      .then((result) => {
        if (alive) setData(result);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [learnerId]);

  if (failed) return null;
  if (!data) {
    return (
      <Card title={bn ? 'শেখার বিশ্লেষণ' : 'Learning analytics'}>
        <LoadingPanel label={bn ? 'আপনার প্রমাণ পড়া হচ্ছে' : 'Reading your evidence'} rows={2} />
      </Card>
    );
  }

  const counts = data.mastery.counts;
  return (
    <Card
      title={bn ? 'শেখার বিশ্লেষণ' : 'Learning analytics'}
      subtitle={
        bn
          ? 'কুইজের নির্ভুলতা জমা দেওয়া উত্তর থেকে যাচাই করা। দক্ষতার অবস্থা রেকর্ড করা অনুশীলনের অনুমান, পরীক্ষার ফল নয়।'
          : 'Quiz accuracy is verified from submitted answers. Mastery states are an estimate from recorded practice, not an exam result.'
      }
    >
      <div className="split">
        <div>
          <h3 className="subhead">{bn ? 'যাচাই করা কুইজ পারফরম্যান্স' : 'Verified quiz performance'}</h3>
          <p className="muted">
            {data.verified.questionsAnswered > 0 ? (
              <>
                <strong>{formatPercent(data.verified.accuracy)}</strong> —{' '}
                {bn
                  ? `${data.verified.questionsAnswered}টি জমা দেওয়া উত্তরের মধ্যে ${data.verified.questionsCorrect}টি সঠিক, ${data.verified.quizzesAttempted}টি কুইজে। এটি সঠিক উত্তরের ফল, গ্রেড নয়।`
                  : `${data.verified.questionsCorrect} of ${data.verified.questionsAnswered} submitted answers were correct across ${data.verified.quizzesAttempted} quiz${pluralise(data.verified.quizzesAttempted, '', 'zes')}. This is exact-answer performance, not a grade.`}
              </>
            ) : bn ? (
              'এখনও কোনো কুইজের উত্তর জমা দেওয়া হয়নি, তাই যাচাই করা নির্ভুলতা দেখানোর মতো কিছু নেই।'
            ) : (
              'No quiz answers submitted yet, so there is no verified accuracy to show.'
            )}
          </p>
        </div>
        <div>
          <h3 className="subhead">{bn ? 'প্রমাণভিত্তিক দক্ষতা' : 'Evidence-based mastery'}</h3>
          <div className="kv-grid">
            <div className="kv">
              <span className="kv__k">{bn ? 'শক্তিশালী অনুশীলন রেকর্ড' : 'Strong practice record'}</span>
              <span className="kv__v">{counts.mastered}</span>
            </div>
            <div className="kv">
              <span className="kv__k">{bn ? 'পুনরাবৃত্তি দরকার' : 'Needs revision'}</span>
              <span className="kv__v">{counts.needsRevision}</span>
            </div>
            <div className="kv">
              <span className="kv__k">{bn ? 'উন্নতিশীল' : 'Developing'}</span>
              <span className="kv__v">{counts.developing}</span>
            </div>
            <div className="kv">
              <span className="kv__k">{bn ? 'যথেষ্ট প্রমাণ নেই' : 'Not enough evidence'}</span>
              <span className="kv__v">{counts.notStarted}</span>
            </div>
          </div>
        </div>
      </div>

      {data.repeatedMistakes?.length ? (
        <>
          <h3 className="subhead">{bn ? 'বারবার ভুল' : 'Repeated mistakes'}</h3>
          <ul className="ls-list">
            {data.repeatedMistakes.map((mistake, index) => (
              <li key={`${mistake.topic}-${index}`}>
                <Badge tone="danger">missed {mistake.wrong}×</Badge>{' '}
                {truncate(mistake.prompt, 110)}
                <span className="muted-xs"> · {truncate(mistake.topic, 50)}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      <p className="muted-xs">{serverText(data.mastery.definition)}</p>
      <p className="muted-xs">{serverText(data.disclaimer, bn)}</p>
    </Card>
  );
}

function ActivityChart({ activity, streakDays }) {
  const { language } = useApp();
  const bn = language === 'bn';
  const max = Math.max(1, ...activity.map((d) => d.quizzes + d.sessions + d.uploads));
  return (
    <div className="activity">
      <div className="activity__bars">
        {activity.map((day) => {
          const total = day.quizzes + day.sessions + day.uploads;
          const height = total === 0 ? 3 : Math.max(8, Math.round((total / max) * 100));
          // Hovering (or focusing) a day shows exactly what made up its bar, so
          // the chart never leaves the reader guessing from a height alone.
          const parts = [
            day.quizzes > 0
              ? `${day.quizzes} ${bn ? 'কুইজ চেষ্টা' : `quiz attempt${pluralise(day.quizzes, '', 's')}`}`
              : null,
            day.sessions > 0
              ? `${day.sessions} ${bn ? 'অধ্যয়ন সেশন' : `study session${pluralise(day.sessions, '', 's')}`}`
              : null,
            day.uploads > 0
              ? `${day.uploads} ${bn ? 'আপলোড' : `upload${pluralise(day.uploads, '', 's')}`}`
              : null,
          ].filter(Boolean);
          const detail =
            parts.length > 0
              ? `${dayLabel(day.day)}\n${parts.join('\n')}`
              : `${dayLabel(day.day)}\n${bn ? 'কোনো কার্যক্রম নেই' : 'No activity'}`;
          return (
            <div
              className="activity__col chart-tip"
              key={day.day}
              data-tip={detail}
              tabIndex={0}
              role="img"
              aria-label={detail.replace('\n', ', ')}
            >
              <div className="activity__stack" style={{ height: `${height}%` }}>
                {day.quizzes > 0 ? <span className="activity__seg activity__seg--quiz" style={{ flex: day.quizzes }} /> : null}
                {day.sessions > 0 ? <span className="activity__seg activity__seg--session" style={{ flex: day.sessions }} /> : null}
                {day.uploads > 0 ? <span className="activity__seg activity__seg--upload" style={{ flex: day.uploads }} /> : null}
              </div>
              <span className="activity__label">{dayLabel(day.day)}</span>
            </div>
          );
        })}
      </div>
      <div className="activity__legend">
        <span className="legend__item">
          <i className="legend__dot legend__dot--quiz" /> {bn ? 'কুইজ চেষ্টা' : 'quiz attempts'}
        </span>
        <span className="legend__item">
          <i className="legend__dot legend__dot--session" /> {bn ? 'অধ্যয়ন সেশন' : 'study sessions'}
        </span>
        <span className="legend__item">
          <i className="legend__dot legend__dot--upload" /> {bn ? 'আপলোড' : 'uploads'}
        </span>
        <span className="legend__item legend__item--right">
          <Icon name="flag" size={14} /> {streakDays} {bn ? 'দিনের ধারা' : 'day streak'}
        </span>
      </div>
    </div>
  );
}

export default function ProgressPage() {
  const { learnerId, language } = useApp();
  const bn = language === 'bn';
  const [overview, setOverview] = useState(null);
  const [revision, setRevision] = useState(null);
  const [state, setState] = useState('loading');
  const [error, setError] = useState(null);

  const load = useCallback(async (signal) => {
    setState('loading');
    setError(null);
    try {
      const [nextOverview, nextRevision] = await Promise.all([api.progress(), api.revision()]);
      if (signal?.aborted) return;
      setOverview(nextOverview);
      setRevision(nextRevision);
      setState('ready');
    } catch (err) {
      if (signal?.aborted || err?.name === 'AbortError') return;
      setError(err);
      setState('error');
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load, learnerId]);

  if (state === 'loading') {
    return (
      <div className="page">
        <Card title={bn ? 'অগ্রগতি' : 'Progress'}>
          <LoadingPanel label={bn ? 'আপনার অনুশীলন রেকর্ড পড়া হচ্ছে' : 'Reading your practice record'} rows={4} />
        </Card>
      </div>
    );
  }

  if (state === 'error') {
    return (
      <div className="page">
        <ErrorPanel error={error} onRetry={() => load()} title={bn ? 'আপনার অগ্রগতি লোড করা যায়নি' : 'Could not load your progress'} />
      </div>
    );
  }

  const totals = overview.totals;

  if (!overview.hasActivity) {
    return (
      <div className="page">
        <PageEmptyState
          accent="6, 182, 212"
          illustration={<ProgressBadge />}
          aside={{ left: <ProgressBarsAside />, right: <ProgressTrendAside /> }}
          title={bn ? 'এখনো কোনো অনুশীলন রেকর্ড হয়নি' : 'No practice recorded yet'}
          subtitle={
            bn
              ? 'এখানকার অগ্রগতি আপনার জমা দেওয়া কুইজ ও শুরু করা সেশন থেকে তৈরি। কিছু অনুমান করা হয় না, তাই অনুশীলন না করলে দেখানোর কিছু থাকে না।'
              : 'Progress here is built from the quizzes you submit and the sessions you start. Nothing is estimated, so there is nothing to show until you practise.'
          }
          primary={{ label: bn ? 'একটি অনুশীলন কুইজ দিন' : 'Take a practice quiz', href: '#/quiz', icon: 'quiz' }}
          secondary={{ label: bn ? 'স্টাডি প্ল্যান দেখুন' : 'View Study Plan', href: '#/plan' }}
          badges={[
            bn ? 'কুইজ কার্যকলাপ' : 'Quiz activity',
            bn ? 'আয়ত্তের মাপকাঠি' : 'Mastery metrics',
            bn ? 'অনুশীলনের ইতিহাস' : 'Practice history',
          ]}
        />
        <ReviewQueueCard />
        <Alert tone="info" title={bn ? 'এই পাতায় কী দেখা যাবে' : 'What this page will show'}>
          <p>{serverText(overview.disclaimer, bn)}</p>
        </Alert>
      </div>
    );
  }

  return (
    <div className="page">
      <section className="stat-row" aria-label={bn ? 'মোট' : 'Totals'}>
        <StatTile label={bn ? 'উপকরণ' : 'Materials'} value={formatNumber(totals.materials)} hint={bn ? `${totals.readyMaterials}টি ইনডেক্স করা` : `${totals.readyMaterials} indexed`} icon="library" />
        <StatTile label={bn ? 'অধ্যয়ন সেশন' : 'Study sessions'} value={formatNumber(totals.sessions)} hint={bn ? 'শিক্ষকের সঙ্গে কথোপকথন' : 'Conversations with the teacher'} icon="teacher" />
        <StatTile label={bn ? 'কুইজ চেষ্টা' : 'Quizzes attempted'} value={formatNumber(totals.quizzesAttempted)} hint={bn ? `${totals.quizzesGenerated}টি তৈরি` : `${totals.quizzesGenerated} generated`} icon="quiz" />
        <StatTile
          label={bn ? 'নির্ভুলতা' : 'Accuracy'}
          value={formatPercent(totals.overallAccuracy)}
          hint={bn ? `${formatNumber(totals.questionsAnswered)}টির মধ্যে ${formatNumber(totals.questionsCorrect)}টি উত্তর দেওয়া` : `${formatNumber(totals.questionsCorrect)} of ${formatNumber(totals.questionsAnswered)} answered`}
          icon="target"
        />
      </section>

      <ReviewQueueCard />
      <MasteryAnalyticsCard />

      <Card title={bn ? 'অধ্যয়ন কার্যক্রম' : 'Study activity'} subtitle={bn ? 'শেষ ১৪ দিন, শুধু রেকর্ড করা ঘটনা থেকে।' : 'The last 14 days, built only from recorded events.'}>
        <ActivityChart activity={overview.activity} streakDays={overview.streakDays} />
      </Card>

      <div className="split">
        <Card title={bn ? 'পুনরাবৃত্তি পরিকল্পনা' : 'Revision plan'} subtitle={bn ? 'আপনার নিজের চেষ্টা থেকে তৈরি।' : 'Generated from your own attempts.'}>
          {revision.weakTopics?.length ? (
            <ul className="revision-list">
              {revision.weakTopics.map((topic) => (
                <li key={topic.topic} className="revision-list__item">
                  <div className="revision-list__head">
                    <span className="revision-list__topic">{truncate(topic.topic, 80)}</span>
                    <Badge tone={topic.accuracy >= 50 ? 'warning' : 'danger'}>{formatPercent(topic.accuracy)}</Badge>
                  </div>
                  <p className="revision-list__reason">{topic.reason}</p>
                  <p className="revision-list__action">
                    <Icon name="chevronRight" size={13} /> {topic.suggestedAction}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">
              {revision.hasEnoughData
                ? `No topic is below the ${overview.revisionAccuracyThreshold}% revision threshold yet.`
                : 'Answer a few questions and a revision plan will appear here.'}
            </p>
          )}

          {revision.unpractisedMaterials?.length ? (
            <>
              <h3 className="subhead">Documents you have not practised</h3>
              <ul className="chip-list">
                {revision.unpractisedMaterials.map((material) => (
                  <li key={material.materialId} className="chip">
                    <Icon name="file" size={13} /> {truncate(material.name, 44)}
                  </li>
                ))}
              </ul>
            </>
          ) : null}

          {revision.topicsWithSingleAttempt?.length ? (
            <>
              <h3 className="subhead">{bn ? 'শুধু একবার দেখা হয়েছে' : 'Seen once only'}</h3>
              <ul className="chip-list">
                {revision.topicsWithSingleAttempt.map((topic) => (
                  <li key={topic} className="chip">
                    {truncate(topic, 44)}
                  </li>
                ))}
              </ul>
            </>
          ) : null}

          <p className="muted-xs">{serverText(revision.disclaimer, bn)}</p>
        </Card>

        <Card title={bn ? 'সাম্প্রতিক চেষ্টা' : 'Recent attempts'} subtitle={bn ? 'সবচেয়ে নতুন আগে।' : 'Most recent first.'}>
          {overview.recentAttempts?.length ? (
            <ul className="row-list">
              {overview.recentAttempts.map((attempt) => {
                const tone = attempt.percent >= 80 ? 'success' : attempt.percent >= 50 ? 'warning' : 'danger';
                return (
                  <li key={`${attempt.quizId}-${attempt.createdAt}`} className="row-list__item">
                    <div className="row-list__main">
                      <span className="row-list__title">{truncate(attempt.title, 60)}</span>
                      <span className="row-list__meta">
                        {attempt.correctCount}/{attempt.total} correct · {formatRelative(attempt.createdAt)}
                      </span>
                    </div>
                    <div className="row-list__side">
                      <Badge tone={tone}>{attempt.percent}%</Badge>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="muted">{bn ? 'এখনো কোনো কুইজ চেষ্টা রেকর্ড হয়নি।' : 'No quiz attempts recorded yet.'}</p>
          )}
        </Card>
      </div>

      <Card
        title={bn ? 'বিষয়ভিত্তিক বিভাজন' : 'Topic breakdown'}
        subtitle={
          bn
            ? `আপনি যে নথিগুলো অনুশীলন করেছেন সেগুলো থেকে ${overview.topics.length}টি বিষয় পাওয়া গেছে।`
            : `${overview.topics.length} topic${pluralise(overview.topics.length, '', 's')} derived from the documents you practised.`
        }
      >
        {overview.topics.length ? (
          <div className="table-wrap">
            <table className="ls-table">
              <thead>
                <tr>
                  <th scope="col">{bn ? 'বিষয়' : 'Topic'}</th>
                  <th scope="col">{bn ? 'উত্তর দেওয়া' : 'Answered'}</th>
                  <th scope="col">{bn ? 'সঠিক' : 'Correct'}</th>
                  <th scope="col">{bn ? 'নির্ভুলতা' : 'Accuracy'}</th>
                  <th scope="col">{bn ? 'উৎস নথি' : 'Source documents'}</th>
                </tr>
              </thead>
              <tbody>
                {overview.topics.map((topic) => (
                  <tr key={topic.topic}>
                    <td className="ls-table__topic">{truncate(topic.topic, 70)}</td>
                    <td>{topic.total}</td>
                    <td>{topic.correct}</td>
                    <td className="ls-table__meter">
                      <Badge tone={topic.accuracy >= 80 ? 'success' : topic.accuracy >= 50 ? 'warning' : 'danger'}>
                        {formatPercent(topic.accuracy)}
                      </Badge>
                      <ProgressBar value={topic.accuracy} />
                    </td>
                    <td className="ls-table__docs">
                      {topic.documents.map((doc) => (
                        <span key={doc} className="term-chip">
                          {truncate(doc, 30)}
                        </span>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">{bn ? 'এখনো কোনো বিষয়ের তথ্য নেই।' : 'No topic data yet.'}</p>
        )}

        <p className="muted-xs">{serverText(overview.disclaimer, bn)}</p>

        <div className="row-actions">
          <Button variant="secondary" icon="refresh" onClick={() => load()}>
            {bn ? 'রিফ্রেশ' : 'Refresh'}
          </Button>
        </div>
      </Card>

      {overview.strongestTopics?.length ? (
        <Card title={bn ? 'ভালো চলছে' : 'Going well'} subtitle={bn ? 'যেসব বিষয়ে আপনি বেশিরভাগ প্রশ্নের সঠিক উত্তর দিচ্ছেন।' : 'Topics where you are answering most questions correctly.'}>
          <ul className="chip-list">
            {overview.strongestTopics.map((topic) => (
              <li key={topic.topic} className="chip">
                <Icon name="check" size={13} /> {truncate(topic.topic, 50)} · {formatPercent(topic.accuracy)}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}

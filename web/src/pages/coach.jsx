/**
 * Adaptive Exam Coach.
 *
 * The coach picks the next quiz from evidence that already exists — recorded
 * quiz answers and flashcard ratings — and explains the choice in counts. With
 * too little evidence it starts from a baseline. Its plan uses real practice,
 * unpractised documents and the existing review queue; it never reschedules a
 * card, predicts a score, or claims mastery or learning gain.
 */
import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { useApp } from '../store/AppContext.jsx';
import { Icon } from '../components/Icons.jsx';
import PageEmptyState from '../components/PageEmptyState.jsx';
import { CoachArt } from '../components/EmptyArt.jsx';
import {
  Alert,
  Badge,
  Card,
  EmptyState,
  ErrorPanel,
  LoadingPanel,
  StatTile,
} from '../components/ui.jsx';
import { formatNumber, formatPercent, formatRelative, pluralise, truncate } from '../lib/format.js';

const MODE_LABELS = {
  baseline: { en: 'Baseline', bn: 'বেসলাইন' },
  adaptive: { en: 'Adaptive', bn: 'অভিযোজিত' },
  'no-material': { en: 'Waiting for material', bn: 'উপকরণের অপেক্ষায়' },
};

const STEP_ICONS = {
  practice: 'quiz',
  material: 'library',
  review: 'clock',
  plan: 'calendar',
};

const STEP_ACTION_LABELS = {
  practice: { en: 'Open quiz', bn: 'কুইজ খুলুন' },
  material: { en: 'Open document', bn: 'নথি খুলুন' },
  review: { en: 'Open queue', bn: 'পুনরালোচনা খুলুন' },
  plan: { en: 'Open study plan', bn: 'পড়ার পরিকল্পনা খুলুন' },
};

function EvidenceChips({ evidence, bn }) {
  if (!evidence) return null;
  const chips = [];
  if (evidence.answersOnConcept > 0) {
    chips.push(
      bn
        ? `${evidence.answersOnConcept}টির মধ্যে ${evidence.correctOnConcept}টি কুইজ উত্তর সঠিক${
            evidence.accuracy !== null ? ` (${formatPercent(evidence.accuracy)})` : ''
          }`
        : `${evidence.correctOnConcept} of ${evidence.answersOnConcept} quiz answers correct${
            evidence.accuracy !== null ? ` (${formatPercent(evidence.accuracy)})` : ''
          }`,
    );
  } else {
    chips.push(bn ? 'এই ধারণায় কোনো কুইজ উত্তর নেই' : 'No quiz answers on this concept');
  }
  chips.push(
    evidence.ratingsOnConcept > 0
      ? bn
        ? `${evidence.ratingsOnConcept}টি ফ্ল্যাশকার্ড রেটিং${
            evidence.weakRatingsOnConcept > 0 ? ` · ${evidence.weakRatingsOnConcept}টি আবার/কঠিন` : ''
          }`
        : `${evidence.ratingsOnConcept} flashcard rating${pluralise(evidence.ratingsOnConcept, '', 's')}${
            evidence.weakRatingsOnConcept > 0 ? ` · ${evidence.weakRatingsOnConcept} Again/Hard` : ''
          }`
      : bn
        ? 'এই ধারণায় কোনো ফ্ল্যাশকার্ড রেটিং নেই'
        : 'No flashcard ratings on this concept',
  );
  if (evidence.lastPractisedAt) {
    chips.push(
      bn
        ? `সর্বশেষ অনুশীলন ${formatRelative(evidence.lastPractisedAt)}`
        : `Last practised ${formatRelative(evidence.lastPractisedAt)}`,
    );
  }
  return (
    <ul className="coach-chips">
      {chips.map((chip) => (
        <li key={chip} className="coach-chip">
          {chip}
        </li>
      ))}
    </ul>
  );
}

export default function CoachPage() {
  const { learnerId, language } = useApp();
  const bn = language === 'bn';
  const [plan, setPlan] = useState(null);
  const [state, setState] = useState('loading');
  const [error, setError] = useState(null);

  const load = useCallback(async (signal) => {
    setState('loading');
    setError(null);
    try {
      const data = await api.coachPlan();
      if (signal?.aborted) return;
      setPlan(data);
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
        <Card title={bn ? 'অভিযোজিত পরীক্ষা কোচ' : 'Adaptive Exam Coach'}>
          <LoadingPanel label={bn ? 'আপনার অনুশীলনের রেকর্ড পড়ছি' : 'Reading your practice record'} rows={4} />
        </Card>
      </div>
    );
  }

  if (state === 'error') {
    return (
      <div className="page">
        <ErrorPanel
          error={error}
          onRetry={() => load()}
          title={bn ? 'আপনার কোচিং পরিকল্পনা লোড করা যায়নি' : 'Could not load your coaching plan'}
        />
      </div>
    );
  }

  const recommendation = plan.recommendation;
  const totals = plan.totals ?? {};
  const recentAttempts = plan.recentAttempts ?? [];
  const steps = plan.nextSteps ?? [];

  return (
    <div className="page">
      {plan.mode === 'no-material' ? (
        <PageEmptyState
          accent="99, 102, 241"
          illustration={<CoachArt />}
          pills={[bn ? 'দুর্বল ধারণা' : 'Weak concepts', bn ? 'পরের ধাপ' : 'Next step']}
          title={bn ? 'এখনো কোচিং করার মতো কিছু নেই' : 'Nothing to coach you from yet'}
          subtitle={
            bn
              ? 'কোচ আপনার নিজের আপলোড করা উপকরণ থেকেই অনুশীলন বেছে নেয়। একটি নথি আপলোড করুন, সে বেসলাইন কুইজ দিয়ে শুরু করতে পারবে।'
              : 'The coach chooses practice from your own uploaded material. Upload a document and it can start you with a baseline quiz.'
          }
          primary={{ label: bn ? 'উপকরণ যোগ করুন' : 'Add study material', href: '#/materials', icon: 'upload' }}
          secondary={{ label: bn ? 'বেসলাইন কুইজ দিন' : 'Take Baseline Quiz', href: '#/quiz', icon: 'quiz' }}
        />
      ) : null}

      <Card
        title={
          <span className="card-title-with-pill">
            {bn ? 'অভিযোজিত পরীক্ষা কোচ' : 'Adaptive Exam Coach'}
            <span className="queue-pill">✦ {bn ? 'এআই কোচ' : 'AI Coach'}</span>
          </span>
        }
        subtitle={
          bn
            ? 'আপনার পরবর্তী অনুশীলন, ইতিমধ্যে সংরক্ষিত কুইজ উত্তর ও ফ্ল্যাশকার্ড রেটিং থেকে বেছে নেওয়া — কারণসহ।'
            : 'Your next practice, chosen from quiz answers and flashcard ratings that are already recorded — with the reason shown.'
        }
        actions={
          <Badge tone={plan.mode === 'adaptive' ? 'accent' : 'neutral'}>
            {MODE_LABELS[plan.mode] ? (bn ? MODE_LABELS[plan.mode].bn : MODE_LABELS[plan.mode].en) : plan.mode}
          </Badge>
        }
      >
        <div className="coach-summary coach-summary--badged">
          <StatTile
            label={bn ? 'চেষ্টা করা কুইজ' : 'Quizzes attempted'}
            value={formatNumber(totals.quizzesAttempted ?? 0)}
            hint={bn ? 'শুধু সংরক্ষিত চেষ্টা' : 'Recorded attempts only'}
            icon="quiz"
            badge
          />
          <StatTile
            label={bn ? 'উত্তর দেওয়া প্রশ্ন' : 'Questions answered'}
            value={formatNumber(totals.questionsAnswered ?? 0)}
            hint={
              totals.overallAccuracy == null
                ? bn
                  ? 'কোনো উত্তর সংরক্ষিত নেই'
                  : 'No answers recorded'
                : bn
                  ? `সামগ্রিকভাবে ${formatPercent(totals.overallAccuracy)} সঠিক`
                  : `${formatPercent(totals.overallAccuracy)} correct overall`
            }
            icon="target"
            badge
          />
          <StatTile
            label={bn ? 'ফ্ল্যাশকার্ড রেটিং' : 'Flashcard ratings'}
            value={formatNumber(totals.ratings ?? 0)}
            hint={bn ? 'আপনার নিজের মূল্যায়ন' : 'Your own self-assessment'}
            icon="cards"
            badge
          />
          <StatTile
            label={bn ? 'প্রমাণসহ ধারণা' : 'Concepts with evidence'}
            value={formatNumber(totals.conceptsPractised ?? 0)}
            hint={bn ? 'প্রতিটি লার্নিং ডিএনএ-তে আছে' : 'Each appears in Learning DNA'}
            icon="dna"
            badge
          />
        </div>

        <Alert tone="info" title={bn ? 'কোচ কী' : 'What the coach is'}>
          <p>{plan.disclaimer}</p>
        </Alert>
      </Card>

      {plan.mode === 'no-material' ? null : recommendation ? (
        <Card
          title={bn ? 'আপনার পরবর্তী অনুশীলন' : 'Your next practice'}
          subtitle={bn ? 'এই সেশনের জন্য কোচের পছন্দ, পেছনের প্রমাণসহ।' : "The coach's choice for this session, with the evidence behind it."}
          actions={
            <Badge tone={recommendation.baseline ? 'neutral' : 'accent'} icon={recommendation.baseline ? 'shield' : 'compass'}>
              {recommendation.baseline ? (bn ? 'বেসলাইন' : 'Baseline') : bn ? 'অভিযোজিত' : 'Adaptive'}
            </Badge>
          }
        >
          <div className="coach-reco">
            <div className="coach-reco__head">
              <span className="coach-reco__eyebrow">
                {recommendation.styleLabel} · {recommendation.questions} questions
              </span>
              <h3 className="coach-reco__title">
                {recommendation.topic ? `“${recommendation.topic}”` : recommendation.topicLabel}
              </h3>
            </div>

            <p className="coach-reco__why">
              <strong>{bn ? 'কেন এটি:' : 'Why this:'}</strong> {recommendation.reason}
            </p>

            <EvidenceChips evidence={recommendation.evidence} bn={bn} />

            <div className="row-actions">
              <a className="ls-btn ls-btn--primary ls-btn--md" href={`#${recommendation.href}`}>
                <Icon name="quiz" size={17} />
                <span>{bn ? 'এই কুইজ শুরু করুন' : 'Start this quiz'}</span>
              </a>
              <a className="ls-btn ls-btn--secondary ls-btn--md" href="#/dna">
                <Icon name="dna" size={17} />
                <span>{bn ? 'প্রমাণের প্রোফাইল দেখুন' : 'See the evidence profile'}</span>
              </a>
            </div>

            <p className="muted-xs">
              {recommendation.style === 'recall'
                ? 'A recall drill asks only what concepts mean, so you meet the definition again before anything harder.'
                : 'Mixed questions ask what concepts mean and ask you to recognise statements from your material.'}{' '}
              The coach never predicts a score.
            </p>
          </div>
        </Card>
      ) : null}

      {steps.length > 0 ? (
        <Card
          title={bn ? 'পরবর্তী ধাপ' : 'Next steps'}
          subtitle={
            bn
              ? 'আপনার সংরক্ষিত অনুশীলন, অনুশীলন না করা নথি ও বিদ্যমান পুনরালোচনা সারি থেকে একটি ছোট পরিকল্পনা।'
              : 'A short plan from your recorded practice, your unpractised documents and the existing review queue.'
          }
        >
          <ol className="coach-steps">
            {steps.map((step) => (
              <li key={step.id} className={`coach-step coach-step--${step.kind}`}>
                <span className="coach-step__icon">
                  <Icon name={STEP_ICONS[step.kind] ?? 'compass'} size={16} />
                </span>
                <div className="coach-step__main">
                  <span className="coach-step__title">{step.title}</span>
                  <p className="coach-step__detail">{step.detail}</p>
                  {step.meta ? <span className="coach-step__meta">{step.meta}</span> : null}
                </div>
                <a className="coach-step__action" href={`#${step.href}`}>
                  {STEP_ACTION_LABELS[step.kind] ? (bn ? STEP_ACTION_LABELS[step.kind].bn : STEP_ACTION_LABELS[step.kind].en) : bn ? 'খুলুন' : 'Open'}{' '}
                  <Icon name="chevronRight" size={14} />
                </a>
              </li>
            ))}
          </ol>
          <p className="muted-xs coach-note">
            {bn
              ? 'পুনরালোচনা ধাপটি বিদ্যমান “পুনরালোচনার জন্য” সারিতে যায়। কোচ কোনো পুনরালোচনার তারিখ তৈরি, সরায় বা নকল করে না।'
              : 'The review step links to the existing “Due for review” queue. The coach does not create, move, or duplicate any review date.'}
          </p>
        </Card>
      ) : null}

      <Card
        title={bn ? 'সাম্প্রতিক অনুশীলন' : 'Recent practice'}
        subtitle={
          bn
            ? 'আপনি যে ফলাফল সত্যিই সংরক্ষণ করেছেন। এখানে কিছুই অনুমিত স্কোর নয়।'
            : 'The scores you actually recorded. Nothing here is a predicted score.'
        }
        actions={
          plan.retest ? (
            <a className="ls-btn ls-btn--secondary ls-btn--sm" href={`#${plan.retest.href}`}>
              <Icon name="refresh" size={15} />
              <span>{bn ? 'আবার পরীক্ষা' : 'Retest'}</span>
            </a>
          ) : null
        }
      >
        {recentAttempts.length === 0 ? (
          <p className="muted">
            {bn
              ? 'এখনো কোনো কুইজের চেষ্টা সংরক্ষিত নেই। আপনার প্রথম কুইজই হবে কোচের বেসলাইন।'
              : 'No quiz attempts are recorded yet. Your first quiz becomes the baseline the coach works from.'}
          </p>
        ) : (
          <ul className="coach-attempts">
            {recentAttempts.map((attempt) => (
              <li key={`${attempt.quizId}-${attempt.createdAt}`} className="coach-attempt">
                <div className="coach-attempt__main">
                  <span className="coach-attempt__title">
                    {truncate(attempt.title ?? (bn ? 'অনুশীলন কুইজ' : 'Practice quiz'), 70)}
                  </span>
                  <span className="coach-attempt__meta">
                    {attempt.topic ? `${truncate(attempt.topic, 50)} · ` : ''}
                    {formatRelative(attempt.createdAt)}
                  </span>
                </div>
                <div className="coach-attempt__score">
                  <span className="coach-attempt__percent">{formatPercent(attempt.percent)}</span>
                  <span className="coach-attempt__count">
                    {bn
                      ? `${attempt.total}টির মধ্যে ${attempt.correctCount}টি সঠিক`
                      : `${attempt.correctCount} of ${attempt.total} correct`}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="muted-xs coach-note">
          {bn
            ? 'পর পর দুটি চেষ্টার স্কোরের পার্থক্য মানে শুধু আলাদা প্রশ্নে আলাদা স্কোর। কোচ এ থেকে শেখার অর্জন বা দক্ষতার দাবি করে না।'
            : 'Score changes between attempts are just that — different scores on different question sets. The coach makes no claim about learning gain or mastery from them.'}
        </p>
      </Card>
    </div>
  );
}

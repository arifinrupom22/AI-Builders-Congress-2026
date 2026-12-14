/**
 * Learning DNA — an evidence profile of what this study profile has practised.
 *
 * Every number here is a count of recorded activity: quiz questions answered,
 * how many of those were correct, and the flashcards the learner rated. Nothing
 * is estimated, and no concept is labelled mastered.
 *
 * Accuracy is shown only for quiz attempts, where correctness is known. Flashcard
 * ratings are self-assessment, so they are shown as grades — never converted to
 * a percentage. Where the record is too thin the card says
 * "not enough practice data yet" rather than drawing a conclusion.
 */
import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { useApp } from '../store/AppContext.jsx';
import { Icon } from '../components/Icons.jsx';
import PageEmptyState from '../components/PageEmptyState.jsx';
import { DnaArt } from '../components/EmptyArt.jsx';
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
import { formatNumber, formatPercent, formatRelative, pluralise } from '../lib/format.js';

const GRADES = [
  ['again', 'Again', 'আবার'],
  ['hard', 'Hard', 'কঠিন'],
  ['good', 'Good', 'ভালো'],
  ['easy', 'Easy', 'সহজ'],
];

/** The server's own phrase, so thin evidence reads the same across the app. */
const INSUFFICIENT = 'not enough practice data yet';

/**
 * A row of small evidence marks: one per recorded quiz answer or card rating,
 * capped so a heavily practised concept stays readable. It is a count, not a
 * score — the legend says which colour is which.
 */
function EvidenceMarks({ quizAnswers, ratings, cap = 24 }) {
  const items = [];
  for (let i = 0; i < Math.min(quizAnswers, cap); i += 1) items.push('quiz');
  for (let i = 0; i < Math.min(ratings, cap - items.length); i += 1) items.push('rating');
  if (items.length === 0) return null;
  const hidden = quizAnswers + ratings - items.length;
  return (
    <div className="dna-marks" aria-hidden="true">
      {items.map((kind, index) => (
        <span key={`${kind}-${index}`} className={`dna-mark dna-mark--${kind}`} />
      ))}
      {hidden > 0 ? <span className="dna-marks__more">+{hidden}</span> : null}
    </div>
  );
}

function ConceptCard({ concept }) {
  const { language } = useApp();
  const bn = language === 'bn';
  const { quiz, flashcards, morePractice } = concept;
  const accuracy = quiz.accuracy;
  // Only "suggested" gets a warning tone; a concept with no practice signal is
  // not coloured like a success, because that would read as "mastered".
  const tone = morePractice.state === 'suggested' ? 'warning' : 'neutral';

  const label =
    morePractice.state === 'suggested'
      ? bn
        ? 'আরও অনুশীলনের পরামর্শ'
        : 'More practice suggested'
      : morePractice.state === 'not-enough-data'
        ? bn
          ? 'এখনও যথেষ্ট অনুশীলনের তথ্য নেই'
          : INSUFFICIENT
        : bn
          ? 'কোনো অনুশীলনের সংকেত নেই'
          : 'No practice signal recorded';

  const sources = concept.documents ?? [];

  return (
    <article className="dna-card">
      <header className="dna-card__head">
        <h3 className="dna-card__concept">{concept.concept}</h3>
        <Badge tone={tone} icon={morePractice.state === 'suggested' ? 'flag' : 'info'}>
          {label}
        </Badge>
      </header>

      <div className="dna-card__evidence">
        <div className="dna-stat">
          <span className="dna-stat__label">{bn ? 'কুইজের প্রমাণ' : 'Quiz evidence'}</span>
          {quiz.answered > 0 ? (
            <>
              <span className="dna-stat__value">
                {formatPercent(accuracy)}
                <span className="dna-stat__unit">
                  {' '}
                  {bn ? ` · ${quiz.answered}টির মধ্যে ${quiz.correct}টি সঠিক` : ` · ${quiz.correct} of ${quiz.answered} answered correctly`}
                </span>
              </span>
              <ProgressBar
                label={
                  bn
                    ? `${concept.concept} বিষয়ে ${quiz.answered}টি প্রশ্নের মধ্যে ${quiz.correct}টি সঠিক`
                    : `${quiz.correct} of ${quiz.answered} questions correct on ${concept.concept}`
                }
                value={accuracy}
                max={100}
              />
            </>
          ) : (
            <span className="dna-stat__empty">{bn ? 'কোনো কুইজ উত্তর রেকর্ড হয়নি' : 'No quiz answers recorded'}</span>
          )}
          {quiz.skipped > 0 ? (
            <span className="dna-stat__meta">
              {bn
                ? `${formatNumber(quiz.skipped)}টি এড়ানো প্রশ্ন রেকর্ড হয়েছে — এড়ানো আর উত্তর দেওয়া এক নয়।`
                : `${formatNumber(quiz.skipped)} skipped question${pluralise(quiz.skipped, '', 's')} recorded — skipped is not the same as answered.`}
            </span>
          ) : null}
          {quiz.quizzes > 0 ? (
            <span className="dna-stat__meta">
              {bn ? `${quiz.quizzes}টি কুইজ প্রচেষ্টা` : `${quiz.quizzes} quiz attempt${pluralise(quiz.quizzes, '', 's')}`}
              {quiz.lastPractisedAt
                ? bn
                  ? ` · শেষ অনুশীলন ${formatRelative(quiz.lastPractisedAt)}`
                  : ` · last practised ${formatRelative(quiz.lastPractisedAt)}`
                : ''}
            </span>
          ) : null}
        </div>

        <div className="dna-stat">
          <span className="dna-stat__label">
            {bn ? 'ফ্ল্যাশকার্ডের প্রমাণ (আপনার নিজের রেটিং)' : 'Flashcard evidence (your own ratings)'}
          </span>
          {flashcards.ratings > 0 ? (
            <>
              <span className="dna-stat__value">
                {bn ? `${formatNumber(flashcards.ratings)}টি রেটিং` : `${formatNumber(flashcards.ratings)} rating${pluralise(flashcards.ratings, '', 's')}`}
                <span className="dna-stat__unit">
                  {' '}
                  {bn
                    ? ` · ${flashcards.reviewedCards}টি কার্ড দেখা হয়েছে`
                    : ` · ${flashcards.reviewedCards} card${pluralise(flashcards.reviewedCards, '', 's')} reviewed`}
                </span>
              </span>
              <div className="dna-grades">
                {GRADES.map(([key, gradeEnglish, gradeBangla]) => {
                  const gradeLabel = bn ? gradeBangla : gradeEnglish;
                  return (
                    <span key={key} className={`dna-grade dna-grade--${key}`} title={bn ? `${gradeLabel} রেটিং` : `${gradeLabel} ratings`}>
                      {gradeLabel} <strong>{flashcards.grades?.[key] ?? 0}</strong>
                    </span>
                  );
                })}
              </div>
              {flashcards.lastPractisedAt ? (
                <span className="dna-stat__meta">
                  {bn ? 'শেষ রেটিং ' : 'Last rated '}
                  {formatRelative(flashcards.lastPractisedAt)}
                </span>
              ) : null}
            </>
          ) : (
            <span className="dna-stat__empty">{bn ? 'কোনো ফ্ল্যাশকার্ড রেটিং রেকর্ড হয়নি' : 'No flashcard ratings recorded'}</span>
          )}
        </div>

        <EvidenceMarks quizAnswers={quiz.answered} ratings={flashcards.ratings} />
      </div>

      <p className={`dna-reason dna-reason--${morePractice.state}`}>{morePractice.reason}</p>

      <footer className="dna-card__foot">
        <div className="dna-links">
          {sources.map((source) => (
            <a
              key={source.materialId ?? source.documentName}
              className="dna-link"
              href={`#/materials?id=${encodeURIComponent(source.materialId ?? '')}`}
              title={
                source.pages?.length
                  ? bn
                    ? `${source.documentName} — পৃষ্ঠা ${source.pages.join(', ')}`
                    : `${source.documentName} — page ${source.pages.join(', ')}`
                  : source.documentName
              }
            >
              <Icon name="file" size={14} />
              <span>
                {source.documentName}
                {source.pages?.length ? (bn ? ` · পৃ. ${source.pages.join(', ')}` : ` · p. ${source.pages.join(', ')}`) : ''}
              </span>
            </a>
          ))}
          <a
            className="dna-link"
            href="#/quiz"
            title={bn ? 'নিজের উপকরণ থেকে উৎসভিত্তিক কুইজ তৈরি করুন' : 'Generate a grounded quiz from your material'}
          >
            <Icon name="quiz" size={14} />
            <span>{bn ? 'কুইজ দিয়ে অনুশীলন' : 'Practise with a quiz'}</span>
          </a>
          <a
            className="dna-link"
            href="#/flashcards"
            title={bn ? 'নিজের উপকরণ থেকে স্মরণ-কার্ড তৈরি করুন' : 'Build active-recall cards from your material'}
          >
            <Icon name="cards" size={14} />
            <span>{bn ? 'ফ্ল্যাশকার্ড দিয়ে অনুশীলন' : 'Practise with flashcards'}</span>
          </a>
        </div>
        {sources.length > 1 ? (
          <span className="dna-card__meta">
            {bn
              ? `${sources.length}টি উৎস নথি · ${concept.evidenceCount}টি প্রমাণ রেকর্ড`
              : `${sources.length} source documents · ${concept.evidenceCount} recorded piece${pluralise(concept.evidenceCount, '', 's')} of evidence`}
          </span>
        ) : (
          <span className="dna-card__meta">
            {bn
              ? `${concept.evidenceCount}টি প্রমাণ রেকর্ড`
              : `${concept.evidenceCount} recorded piece${pluralise(concept.evidenceCount, '', 's')} of evidence`}
          </span>
        )}
      </footer>
    </article>
  );
}

export default function LearningDnaPage() {
  const { learnerId, language } = useApp();
  const bn = language === 'bn';
  const [profile, setProfile] = useState(null);
  const [state, setState] = useState('loading');
  const [error, setError] = useState(null);

  const load = useCallback(async (signal) => {
    setState('loading');
    setError(null);
    try {
      const data = await api.learningDna();
      if (signal?.aborted) return;
      setProfile(data);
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
        <Card title={bn ? 'লার্নিং ডিএনএ' : 'Learning DNA'}>
          <LoadingPanel label={bn ? 'আপনার রেকর্ড করা অনুশীলন পড়া হচ্ছে' : 'Reading your recorded practice'} rows={4} />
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
          title={bn ? 'আপনার লার্নিং ডিএনএ লোড করা যায়নি' : 'Could not load your Learning DNA'}
        />
      </div>
    );
  }

  const totals = profile.totals ?? {};
  const concepts = profile.concepts ?? [];
  const hasConcepts = concepts.length > 0;

  return (
    <div className="page">
      {!hasConcepts ? (
        <PageEmptyState
          accent="168, 85, 247"
          illustration={<DnaArt />}
          pills={[bn ? 'ধারণা' : 'Concepts', bn ? 'প্রমাণ' : 'Evidence', bn ? 'পুনরুচ্চারণ' : 'Recall', bn ? 'সঠিকতা' : 'Accuracy']}
          title={bn ? 'লার্নিং ডিএনএ-র কোনো প্রমাণ এখনও নেই' : 'No Learning DNA evidence yet'}
          subtitle={
            bn
              ? 'আপনার লার্নিং ডিএনএ সেই ধারণাগুলো দেখায় যেগুলো আপনি অনুশীলন করেছেন — সঠিকতা, পুনরালোচনার হার ও সময়ের সাথে মনে থাকা। আগে উপকরণ আপলোড করুন, তারপর একটি কুইজ দিন।'
              : 'Your Learning DNA maps the concepts you have practised, showing accuracy, review frequency and retention over time. Upload study material and take a quiz to start building your profile.'
          }
          primary={{ label: bn ? 'উপকরণ যোগ করুন' : 'Add study material', href: '#/materials', icon: 'upload' }}
          secondary={{ label: bn ? 'অনুশীলন কুইজ দিন' : 'Take Practice Quiz', href: '#/quiz', icon: 'quiz' }}
          sectionHeading={bn ? 'লার্নিং ডিএনএ কী ট্র্যাক করে' : 'What Learning DNA tracks'}
          features={[
            {
              icon: 'sitemap',
              title: bn ? 'উপকরণ থেকে ধারণা' : 'Concepts from your material',
              description: bn
                ? 'আপনার পড়ার উপকরণ থেকে নেওয়া নির্দিষ্ট ধারণা ও বিষয়গুলো ট্র্যাক করে।'
                : 'Tracks specific academic concepts and topics extracted directly from your study material.',
            },
            {
              icon: 'target',
              title: bn ? 'প্রকৃত সঠিকতা ও চেষ্টা' : 'Real accuracy and attempts',
              description: bn
                ? 'প্রতিটি ধারণায় আপনার প্রকৃত প্রশ্নের উত্তর, সঠিকতা ও আত্মবিশ্বাসের রেটিং লিখে রাখে।'
                : 'Records your actual question attempts, correct answers and confidence ratings per concept.',
            },
            {
              icon: 'clock',
              title: bn ? 'সময়ের সাথে পুনরালোচনা' : 'Recall over time',
              description: bn
                ? 'সক্রিয় পুনরুচ্চারণের ইতিহাস ও আপনার ফ্ল্যাশকার্ড রেটিং সময়ের সাথে দেখায়, কোনটি আবার দেখা হয়েছে তা বোঝা যায়।'
                : 'Shows your recall history and flashcard ratings over time, so you can see what you have revisited. Nothing is predicted.',
            },
          ]}
        />
      ) : null}

      <Card
        title={bn ? 'লার্নিং ডিএনএ' : 'Learning DNA'}
        subtitle={
          bn
            ? 'আপনি যে ধারণাগুলো অনুশীলন করেছেন তার প্রমাণভিত্তিক প্রোফাইল, শুধু এই পড়ার প্রোফাইলে রাখা কুইজ প্রচেষ্টা ও ফ্ল্যাশকার্ড রেটিং থেকে তৈরি।'
            : 'An evidence profile of the concepts you have practised, built only from quiz attempts and flashcard ratings saved under this study profile.'
        }
      >
        <div className="dna-summary">
          <StatTile
            label={bn ? 'অনুশীলন করা ধারণা' : 'Concepts practised'}
            value={formatNumber(totals.conceptsPractised ?? 0)}
            hint={
              hasConcepts
                ? bn
                  ? `${concepts.filter((c) => c.morePractice.state === 'suggested').length}টিতে অনুশীলনের সংকেত`
                  : `${concepts.filter((c) => c.morePractice.state === 'suggested').length} with a practice signal`
                : bn
                  ? 'এখনও কিছু রেকর্ড হয়নি'
                  : 'Nothing recorded yet'
            }
            icon="dna"
          />
          <StatTile
            label={bn ? 'উত্তর দেওয়া প্রশ্ন' : 'Questions answered'}
            value={formatNumber(totals.questionsAnswered ?? 0)}
            hint={
              totals.overallAccuracy == null
                ? bn
                  ? 'কোনো কুইজ উত্তর রেকর্ড হয়নি'
                  : 'No quiz answers recorded'
                : bn
                  ? `সামগ্রিকভাবে ${formatPercent(totals.overallAccuracy)} সঠিক`
                  : `${formatPercent(totals.overallAccuracy)} correct overall`
            }
            icon="quiz"
          />
          <StatTile
            label={bn ? 'ফ্ল্যাশকার্ড রেটিং' : 'Flashcard ratings'}
            value={formatNumber(totals.ratings ?? 0)}
            hint={
              bn
                ? `${formatNumber(totals.cardsReviewed ?? 0)}টি কার্ড দেখা হয়েছে`
                : `${formatNumber(totals.cardsReviewed ?? 0)} card${pluralise(totals.cardsReviewed ?? 0, '', 's')} reviewed`
            }
            icon="cards"
          />
          <StatTile
            label={bn ? 'উৎস নথি' : 'Source documents'}
            value={formatNumber(totals.materialsPractised ?? 0)}
            hint={
              bn
                ? `লাইব্রেরির ${formatNumber(totals.materialsInLibrary ?? 0)}টির মধ্যে`
                : `of ${formatNumber(totals.materialsInLibrary ?? 0)} in your library`
            }
            icon="library"
          />
        </div>

        <Alert tone="info" title={bn ? 'এই প্রোফাইল কী' : 'What this profile is'}>
          <p>
            {bn
              ? 'লার্নিং ডিএনএ এই পড়ার প্রোফাইলে রাখা কুইজ উত্তর ও ফ্ল্যাশকার্ড রেটিং সারসংক্ষেপ করে। এটি আপনার অনুশীলনের রেকর্ড, দক্ষতা, আয়ত্ত বা শেখার অগ্রগতির মাপ নয়।'
              : profile.disclaimer}
          </p>
        </Alert>

        {!profile.hasEnoughData && hasConcepts ? (
          <Alert tone="warning" title={bn ? 'এখনও যথেষ্ট অনুশীলনের তথ্য নেই' : INSUFFICIENT} icon="info">
            <p>
              {hasConcepts
                ? bn
                  ? 'কিছু কাজ রেকর্ড হয়েছে, কিন্তু কোনো ধারণার আরও অনুশীলন দরকার কি না বলার মতো যথেষ্ট নয়। আর কয়েকটি প্রশ্নের উত্তর দিন বা কয়েকটি কার্ড রেট করুন; এই পৃষ্ঠায় তুলনার তথ্য থাকবে।'
                  : 'There is some activity recorded, but not enough of it to say whether any concept needs more practice. Answer a few more questions or rate a few more cards and this page will have something to compare.'
                : bn
                  ? 'এই পড়ার প্রোফাইলে এখনও কোনো কুইজ উত্তর বা ফ্ল্যাশকার্ড রেটিং রেকর্ড হয়নি। কুইজ দিন বা একটি ডেক তৈরি করুন; আপনার ধারণাগুলো প্রমাণসহ এখানে দেখাবে।'
                  : 'No quiz answers or flashcard ratings have been recorded under this study profile yet. Take a quiz or build a deck, and your concepts will appear here with the evidence behind them.'}
            </p>
          </Alert>
        ) : null}
      </Card>

      {!hasConcepts ? null : (
        <Card
          title={bn ? 'আপনার রেকর্ডের ধারণা' : 'Concepts in your record'}
          subtitle={
            bn
              ? 'প্রতিটি কার্ড একটি ধারণার রেকর্ড করা প্রমাণ গোনে। সঠিকতা আসে কুইজ উত্তর থেকে; ফ্ল্যাশকার্ডের গ্রেড আপনার নিজের রেটিং, কখনও শতাংশে বদলানো হয় না।'
              : 'Each card counts the evidence recorded for one concept. Accuracy comes from quiz answers; flashcard grades are your own ratings and are never turned into a percentage.'
          }
          actions={
            <div className="dna-legend">
              <span className="legend__item">
                <i className="legend__dot dna-legend__dot--quiz" /> {bn ? 'কুইজ উত্তর' : 'quiz answers'}
              </span>
              <span className="legend__item">
                <i className="legend__dot dna-legend__dot--rating" /> {bn ? 'ফ্ল্যাশকার্ড রেটিং' : 'flashcard ratings'}
              </span>
            </div>
          }
        >
          <div className="dna-grid">
            {concepts.map((concept) => (
              <ConceptCard key={concept.key} concept={concept} />
            ))}
          </div>
        </Card>
      )}

      <Alert tone="info" title={bn ? 'এটি কীভাবে পড়বেন' : 'How to read this'}>
        <p>
          {bn ? (
            <>
              কোনো ধারণা এখানে আসে শুধু কারণ তার জন্য কিছু রেকর্ড হয়েছে। “আরও অনুশীলনের পরামর্শ” মানে কমপক্ষে দুইটি উত্তর দেওয়া
              প্রশ্নে আপনার সঠিকতা {profile.practiceAccuracyThreshold ?? 80}%-এর নিচে, অথবা তার কমপক্ষে অর্ধেক কার্ড রেটিং
              “আবার” বা “কঠিন” ছিল। এটি আবার দেখার ইঙ্গিত, আপনার সম্পর্কে কোনো বিচার নয়।
            </>
          ) : (
            <>
              A concept appears here only because something was recorded for it. “More practice suggested” means either
              your quiz accuracy is below {profile.practiceAccuracyThreshold ?? 80}% on at least two answered questions,
              or at least half your card ratings on it were “Again” or “Hard”. It is a prompt to revisit, never a
              judgement about you.
            </>
          )}
        </p>
        <p>
          {bn
            ? 'সব সংখ্যা অ্যাপের বাকি অংশের মতো একই লোকাল ডেটা থেকে আসে এবং এই পড়ার প্রোফাইলের মধ্যেই থাকে — এই মেশিনের অন্য প্রোফাইল আলাদা রেকর্ড দেখে।'
            : 'All figures come from the same local data as the rest of the app and stay under this study profile — another profile on this machine sees a different record.'}
        </p>
      </Alert>
    </div>
  );
}

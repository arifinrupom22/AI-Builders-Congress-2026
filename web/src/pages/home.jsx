/**
 * Overview — the landing screen.
 *
 * Answers three questions in order: what should I do next, where are the main
 * tools, and what have I done so far. The "next step" is derived only from
 * real state — an empty library, failed uploads, missing sessions, missing
 * attempts, or topics worth revising — and every number comes from the server.
 * When there is no activity yet the page says so instead of showing
 * zero-filled charts.
 */
import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { serverText } from '../lib/serverText.js';
import { useApp } from '../store/AppContext.jsx';
import { Icon } from '../components/Icons.jsx';
import { Alert, Badge, Card, EmptyState, ErrorPanel, LoadingPanel, ProgressBar, StatTile } from '../components/ui.jsx';
import { dayLabel, formatDueIn, formatNumber, formatPercent, formatRelative, pluralise, truncate } from '../lib/format.js';

/**
 * Pick the single most useful thing to do next from real library and practice
 * state. Returns null while the activity data is still loading or failed, so
 * the panel never guesses.
 */
function pickNextStep({ materials, totals, weakestTopics, due, bn }) {
  if (!materials || !totals) return null;

  const failed = materials.filter((m) => m.status === 'failed');
  const ready = materials.filter((m) => m.status === 'ready');

  if (materials.length === 0) {
    return {
      icon: 'upload',
      title: bn ? 'প্রথম পড়ার উপকরণ যোগ করুন' : 'Add your first study material',
      body: bn
        ? 'বাংলা বা ইংরেজিতে একটি পিডিএফ, ওয়ার্ড, মার্কডাউন বা টেক্সট ফাইল আপলোড করুন। বাকি সবকিছু আপনার আপলোড থেকেই চলে।'
        : 'Upload a PDF, Word, Markdown or text file — in Bangla or English. Everything else here works from what you upload.',
      action: { to: '/materials', label: bn ? 'উপকরণ আপলোড' : 'Upload material' },
    };
  }

  if (failed.length > 0) {
    return {
      icon: 'alert',
      title: bn
        ? `ইনডেক্স হয়নি এমন ${failed.length}টি ফাইল ঠিক করুন`
        : `Fix ${failed.length} file${pluralise(failed.length, '', 's')} that could not be indexed`,
      body: bn
        ? `${failed.map((m) => truncate(m.name, 40)).join(', ')} — এই ফাইলগুলোর কিছুই এখনও খোঁজা যায় না।`
        : `${failed.map((m) => truncate(m.name, 40)).join(', ')} — nothing from these files is searchable yet.`,
      action: { to: '/materials', label: bn ? 'আমার উপকরণ খুলুন' : 'Open My Materials' },
    };
  }

  // Cards the learner's own ratings have brought back: time-sensitive, real,
  // and only shown when the server says something is actually actionable.
  const dueCount = due?.counts?.actionable ?? 0;
  if (dueCount > 0) {
    const pastDue = due.counts.due ?? 0;
    return {
      icon: 'clock',
      title: bn ? `${dueCount}টি কার্ড পুনরালোচনার জন্য প্রস্তুত` : `${dueCount} card${pluralise(dueCount, ' is', 's are')} due for review`,
      body: bn
        ? `${pastDue > 0 ? `${pastDue}টি ইতিমধ্যে সময় পেরিয়েছে। ` : ''}এই তারিখগুলো আপনার নিজের রেটিং থেকে আসে: “আবার” ১০ মিনিটে ফিরে আসে, সফল পুনরালোচনায় সময় বাড়ে।`
        : `${pastDue > 0 ? `${pastDue} ${pluralise(pastDue, 'is', 'are')} already past due. ` : ''}These dates come from your own ratings: “Again” returns in 10 minutes, a successful review grows the interval.`,
      action: { to: '/review', label: bn ? 'কিউ খুলুন' : 'Open the queue' },
    };
  }

  if (ready.length > 0 && (totals.sessions ?? 0) === 0) {
    return {
      icon: 'teacher',
      title: bn ? 'নিজের উপকরণ নিয়ে এআই শিক্ষককে প্রশ্ন করুন' : 'Ask the AI Teacher about your material',
      body: bn
        ? `আপনার ${ready.length}টি নথি ইনডেক্স হয়েছে। প্রশ্ন করুন — উত্তরটি কোন ফাইল ও পৃষ্ঠা থেকে এসেছে তা দেখানো হবে।`
        : `Your ${ready.length} document${pluralise(ready.length, ' is', 's are')} indexed. Ask a question — the answer cites the file and page it came from.`,
      action: { to: '/chat', label: bn ? 'এআই শিক্ষক খুলুন' : 'Open AI Teacher' },
    };
  }

  if ((totals.quizzesAttempted ?? 0) === 0) {
    return {
      icon: 'quiz',
      title: bn ? 'প্রথম অনুশীলন কুইজ দিন' : 'Take your first practice quiz',
      body: bn
        ? 'প্রশ্ন আপনার নিজের অংশ থেকেই তৈরি হয়, তাই সঙ্গে সঙ্গে বোঝা যাচাই করতে পারবেন।'
        : 'Questions are written from your own passages, so you can check your understanding straight away.',
      action: { to: '/quiz', label: bn ? 'কুইজ শুরু করুন' : 'Start a quiz' },
    };
  }

  if (weakestTopics?.length) {
    return {
      icon: 'target',
      title: bn ? `“${truncate(weakestTopics[0].topic, 48)}” অনুশীলন করুন` : `Practise “${truncate(weakestTopics[0].topic, 48)}”`,
      body: bn
        ? `এই বিষয়ে ${weakestTopics[0].total}টির মধ্যে ${weakestTopics[0].correct}টি সঠিক উত্তর দিয়েছেন। দ্রুত একটি কুইজই ঘাটতি কমাবার সহজ পথ।`
        : `You answered ${weakestTopics[0].correct} of ${weakestTopics[0].total} correctly on this topic. A quick quiz is the fastest way to close the gap.`,
      action: { to: '/quiz', label: bn ? 'এখনই অনুশীলন' : 'Practise now' },
    };
  }

  return {
    icon: 'chart',
    title: bn ? 'আপনার অগ্রগতি দেখুন' : 'Review your progress',
    body: bn
      ? 'সাম্প্রতিক বিষয়গুলো ভালো চলছে। অগ্রগতির পর্দা দেখায় আগামী কয়েক দিনে কী ঝালিয়ে নিতে হবে।'
      : 'Your recent topics are going well. The progress view shows what to keep warm over the next few days.',
    action: { to: '/progress', label: bn ? 'অগ্রগতি খুলুন' : 'Open Progress' },
  };
}

/** The three main tools, each with a live stat from the server. */
function buildEntryPoints({ materials, totals, overview, queue, queueFailed, bn }) {
  const ready = materials.filter((m) => m.status === 'ready').length;
  const sessions = totals?.sessions ?? 0;
  const attempts = totals?.quizzesAttempted ?? 0;
  const lastAttempt = overview?.recentAttempts?.[0];
  const dueCounts = queue?.counts ?? null;

  // The queue stat is only ever what the server reported — loading and
  // failure say so plainly instead of showing a hopeful zero.
  const dueStat = queueFailed
    ? bn
      ? 'সময়সূচি পাওয়া যাচ্ছে না'
      : 'Schedule unavailable'
    : !queue
      ? bn
        ? 'আপনার সময়সূচি দেখা হচ্ছে…'
        : 'Checking your schedule…'
      : !dueCounts || dueCounts.totalCards === 0
        ? bn
          ? 'এখনও কোনো কার্ড নির্ধারিত নেই'
          : 'No cards scheduled yet'
        : dueCounts.actionable > 0
          ? bn
            ? `${dueCounts.actionable}টি কার্ড এখনই প্রস্তুত`
            : `${dueCounts.actionable} card${pluralise(dueCounts.actionable, '', 's')} ready now`
          : queue.nextDueAt
            ? bn
              ? `এখন কিছু নেই · পরবর্তী ${formatDueIn(queue.nextDueAt)}`
              : `Nothing due · next ${formatDueIn(queue.nextDueAt)}`
            : bn
              ? 'এখন কিছু নির্ধারিত নেই'
              : 'Nothing due right now';
  const dueActionable = dueCounts?.actionable ?? 0;

  return [
    {
      to: '/materials',
      icon: 'library',
      label: bn ? 'আমার উপকরণ' : 'My Materials',
      desc: bn
        ? 'পড়ার ফাইল আপলোড করুন ও দেখুন — কী ইনডেক্স হয়েছে তা স্পষ্টভাবে।'
        : 'Upload and inspect your study files — see exactly what was indexed.',
      stat: materials.length
        ? bn
          ? `${materials.length}টির মধ্যে ${ready}টি প্রস্তুত`
          : `${ready} of ${materials.length} file${pluralise(materials.length, '', 's')} ready`
        : bn
          ? 'এখনও কোনো ফাইল নেই'
          : 'No files yet',
      cta: materials.length ? (bn ? 'লাইব্রেরি দেখুন' : 'Browse library') : bn ? 'প্রথম ফাইল আপলোড করুন' : 'Upload your first file',
    },
    {
      to: '/chat',
      icon: 'teacher',
      label: bn ? 'এআই শিক্ষক' : 'AI Teacher',
      desc: bn
        ? 'নিজের ভাষায় প্রশ্ন করুন, উৎসসহ যাচাইযোগ্য উত্তর নিন।'
        : 'Ask questions in your own words and get cited, verifiable answers.',
      stat: sessions
        ? bn
          ? `${sessions}টি পড়ার সেশন`
          : `${sessions} study session${pluralise(sessions, '', 's')}`
        : bn
          ? 'এখনও কোনো সেশন নেই'
          : 'No sessions yet',
      cta: sessions ? (bn ? 'পড়া চালিয়ে যান' : 'Continue learning') : bn ? 'প্রশ্ন করুন' : 'Ask a question',
    },
    {
      to: '/studio',
      icon: 'sitemap',
      label: bn ? 'ভিজ্যুয়াল স্টুডিও' : 'Visual studio',
      desc: bn
        ? 'উপকরণকে ধারণা-মানচিত্র, ফ্লোচার্ট, তুলনা টেবিল বা টাইমলাইন হিসেবে দেখুন।'
        : 'See your material as a concept map, flowchart, comparison table or timeline.',
      stat: ready ? (bn ? 'মানচিত্র, ফ্লোচার্ট, টাইমলাইন ও টেবিল' : 'Maps, flowcharts, timelines & tables') : bn ? 'এখনও দেখানোর কিছু নেই' : 'Nothing to visualise yet',
      cta: bn ? 'স্টুডিও খুলুন' : 'Open the studio',
    },
    {
      to: '/quiz',
      icon: 'quiz',
      label: bn ? 'অনুশীলন' : 'Practice',
      desc: bn ? 'নিজের উপকরণ থেকে বহুনির্বাচনী প্রশ্ন তৈরি করুন।' : 'Generate multiple-choice questions from your own material.',
      stat: attempts
        ? bn
          ? `${attempts}টি কুইজ · ${lastAttempt ? `শেষ স্কোর ${lastAttempt.percent}%` : 'এখনও স্কোর নেই'}`
          : `${attempts} ${pluralise(attempts, 'quiz', 'quizzes')} · ${
              lastAttempt ? `last score ${lastAttempt.percent}%` : 'no score yet'
            }`
        : bn
          ? 'এখনও কোনো কুইজ নেই'
          : 'No quizzes yet',
      cta: attempts ? (bn ? 'আবার অনুশীলন' : 'Practise again') : bn ? 'অনুশীলন শুরু করুন' : 'Start practising',
    },
    {
      to: '/review',
      icon: 'clock',
      label: bn ? 'পুনরালোচনার জন্য' : 'Due for review',
      desc: bn
        ? 'আপনার রেটিং অনুযায়ী ফিরে আসা কার্ড — দেখুন, আবার রেটিং দিন বা সরান।'
        : 'Cards your ratings scheduled to come back — review, rate again or snooze.',
      stat: dueStat,
      cta: dueActionable > 0 ? (bn ? 'এখনই দেখুন' : 'Review now') : bn ? 'কিউ খুলুন' : 'Open the queue',
      tone: dueActionable > 0 ? 'warning' : undefined,
    },
  ];
}

export default function HomePage() {
  const { ai, materials, health, learnerId, auth, language } = useApp();
  const bn = language === 'bn';
  // In account mode the identity shown is the verified account, never the
  // browser's profile id.
  const identity = auth?.user ? auth.user.displayName || auth.user.email : learnerId;
  const [overview, setOverview] = useState(null);
  const [state, setState] = useState('loading');
  const [error, setError] = useState(null);
  const [queue, setQueue] = useState(null);
  const [queueFailed, setQueueFailed] = useState(false);

  const load = useCallback(async (signal) => {
    setState('loading');
    setError(null);
    try {
      const data = await api.progress();
      if (signal?.aborted) return;
      setOverview(data);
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

  // Due-queue counts for the entry point. A failure only greys the stat: the
  // rest of the Overview keeps working.
  useEffect(() => {
    let alive = true;
    setQueue(null);
    setQueueFailed(false);
    api
      .dueFlashcards({ summary: true })
      .then((summary) => {
        if (alive) setQueue(summary);
      })
      .catch(() => {
        if (alive) setQueueFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [learnerId]);

  const totals = overview?.totals;
  const readyMaterials = materials.filter((m) => m.status === 'ready').length;
  const failedMaterials = materials.filter((m) => m.status === 'failed');
  const isEmpty = materials.length === 0;
  const activity = overview?.activity ?? [];

  const nextStep =
    state === 'ready'
      ? pickNextStep({ materials, totals, weakestTopics: overview?.weakestTopics, due: queue, bn })
      : null;
  const entryPoints = buildEntryPoints({ materials, totals, overview, queue, queueFailed, bn });

  return (
    <div className="page">
      <section className="dash-hero">
        <div className="dash-hero__main">
          <span className="dash-hero__eyebrow">
            <Icon name="sparkles" size={13} /> {bn ? 'উৎসভিত্তিক এআই শিক্ষক' : 'Source-grounded AI teacher'}
          </span>
          <h2 className="dash-hero__title">
            {bn ? 'নিজের উপকরণ দিয়ে নিজেকে পড়ান' : 'Teach yourself with your own materials'}
          </h2>
          <p className="dash-hero__subtitle">
            {bn
              ? 'LearnSphere AI শুধু আপনার আপলোড করা নথি দিয়ে ব্যাখ্যা করে, কুইজ বানায় ও অগ্রগতি রাখে। প্রতিটি উত্তরে ফাইল ও পৃষ্ঠা দেখানো হয়, আর আপনার নোটে উত্তর না থাকলে তা স্পষ্ট বলে দেয়।'
              : 'LearnSphere AI explains, quizzes and tracks progress using only the documents you upload. Every answer cites the file and page it came from, and it will tell you plainly when your notes do not cover a question.'}
          </p>
          <div className="dash-hero__meta">
            <span className="dash-hero__meta-item">
              <Badge tone={ai?.mode === 'live' ? 'success' : 'warning'} icon={ai?.mode === 'live' ? 'sparkles' : 'shield'}>
                {ai?.mode === 'live' ? `${ai.label} · ${ai.model}` : bn ? 'লোকাল এক্সট্রাকটিভ মোড' : 'Local extractive mode'}
              </Badge>
            </span>
            <span className="dash-hero__meta-item">
              <Icon name="database" size={14} /> {formatNumber(health?.store?.passages ?? 0)}{' '}
              {bn ? 'অংশ ইনডেক্স করা' : 'indexed passages'}
            </span>
            <span className="dash-hero__meta-item">
              <Icon name="user" size={14} /> {bn ? 'পড়ছেন' : 'Studying as'} {identity}
            </span>
          </div>
          <p className="dash-hero__privacy">
            {ai?.mode === 'live'
              ? bn
                ? 'শুধু খুঁজে পাওয়া অংশগুলো মডেলে পাঠানো হয় — পুরো লাইব্রেরি নয়।'
                : 'Only the retrieved passages are sent to the model — never your whole library.'
              : bn
                ? 'কোনো এআই কী নেই, তাই উত্তর আপনার নিজের লেখা থেকেই এখানে তৈরি হয় এবং কিছুই এই মেশিন ছাড়ে না।'
                : 'No AI key configured, so answers are assembled locally from your own text and nothing leaves this machine.'}
          </p>
        </div>

        {nextStep ? (
          <aside className="next-step" aria-label={bn ? 'পরবর্তী প্রস্তাবিত ধাপ' : 'Suggested next step'}>
            <span className="next-step__label">
              <Icon name="chevronRight" size={13} /> {bn ? 'পরবর্তী ধাপ' : 'Next step'}
            </span>
            <span className="next-step__icon" aria-hidden="true">
              <Icon name={nextStep.icon} size={20} />
            </span>
            <h3 className="next-step__title">{nextStep.title}</h3>
            <p className="next-step__body">{nextStep.body}</p>
            <a className="ls-btn ls-btn--primary ls-btn--md next-step__cta" href={`#${nextStep.action.to}`}>
              <span>{nextStep.action.label}</span>
              <Icon name="chevronRight" size={16} />
            </a>
          </aside>
        ) : (
          <aside
            className="next-step next-step--pending"
            aria-label={bn ? 'পরবর্তী প্রস্তাবিত ধাপ' : 'Suggested next step'}
          >
            <span className="next-step__label">
              <Icon name="chevronRight" size={13} /> {bn ? 'পরবর্তী ধাপ' : 'Next step'}
            </span>
            <LoadingPanel label={bn ? 'পরবর্তী কী করবেন তা ঠিক করা হচ্ছে' : 'Working out what to do next'} rows={2} />
          </aside>
        )}
      </section>

      {failedMaterials.length > 0 ? (
        <Alert
          tone="warning"
          title={
            bn
              ? `${failedMaterials.length}টি ফাইল ইনডেক্স করা যায়নি`
              : `${failedMaterials.length} file${pluralise(failedMaterials.length, '', 's')} could not be indexed`
          }
        >
          <p>
            {failedMaterials.map((m) => m.name).join(', ')} —{' '}
            {bn
              ? 'ফাইলটি রাখা হয়েছে যাতে কী হয়েছে দেখতে পারেন, কিন্তু এর কিছুই খোঁজা যায় না। এটি মুছুন, বা লেখাসহ একটি সংস্করণ আপলোড করুন।'
              : 'the file was stored so you can see what happened, but nothing from it is searchable. Remove it, or upload a text-based version.'}
          </p>
        </Alert>
      ) : null}

      <section className="entry-grid" aria-label={bn ? 'প্রধান সরঞ্জাম' : 'Main tools'}>
        {entryPoints.map((item) => (
          <a key={item.to} className={`entry-card${item.tone ? ` entry-card--${item.tone}` : ''}`} href={`#${item.to}`}>
            <span className="entry-card__icon" aria-hidden="true">
              <Icon name={item.icon} size={20} />
            </span>
            <span className="entry-card__label">{item.label}</span>
            <span className="entry-card__desc">{item.desc}</span>
            <span className="entry-card__stat">{item.stat}</span>
            <span className="entry-card__cta">
              {item.cta} <Icon name="chevronRight" size={14} />
            </span>
          </a>
        ))}
      </section>

      <p className="also-links">
        {bn ? 'এছাড়াও: ' : 'Also: '}
        <a className="ls-link" href="#/summary">
          {bn ? 'পড়ার সারসংক্ষেপ' : 'Study summary'}
        </a>{' '}
        {bn ? '— নথি থেকে উৎসসহ পুনরালোচনা নোট · ' : '— turn a document into cited revision notes · '}
        <a className="ls-link" href="#/progress">
          {bn ? 'অগ্রগতি' : 'Progress'}
        </a>{' '}
        {bn ? '— কী অনুশীলন করেছেন ও এরপর কী ঝালিয়ে নেবেন।' : '— what you have practised and what to revise next.'}
      </p>

      {state === 'error' ? (
        <ErrorPanel
          error={error}
          onRetry={() => load()}
          title={bn ? 'আপনার কার্যকলাপ লোড করা যায়নি' : 'Could not load your activity'}
        />
      ) : null}

      {!isEmpty && totals ? (
        <section className="stat-row" aria-label={bn ? 'লাইব্রেরির সারাংশ' : 'Library summary'}>
          <StatTile
            label={bn ? 'উপকরণ' : 'Materials'}
            value={formatNumber(materials.length)}
            hint={
              readyMaterials === materials.length
                ? bn
                  ? `${readyMaterials}টি ইনডেক্স করা`
                  : `${readyMaterials} indexed`
                : bn
                  ? `${materials.length}টির মধ্যে ${readyMaterials}টি প্রস্তুত`
                  : `${readyMaterials} of ${materials.length} ready`
            }
            icon="library"
          />
          <StatTile
            label={bn ? 'ইনডেক্স করা অংশ' : 'Indexed passages'}
            value={formatNumber(totals?.passages ?? 0)}
            hint={bn ? 'আপনার নথির খোঁজাযোগ্য অংশ' : 'Searchable chunks of your documents'}
            icon="database"
          />
          <StatTile
            label={bn ? 'উত্তর দেওয়া প্রশ্ন' : 'Questions answered'}
            value={formatNumber(totals?.questionsAnswered ?? 0)}
            hint={bn ? `${formatNumber(totals?.questionsCorrect ?? 0)}টি সঠিক` : `${formatNumber(totals?.questionsCorrect ?? 0)} correct`}
            icon="quiz"
          />
          <StatTile
            label={bn ? 'সঠিকতা' : 'Accuracy'}
            value={formatPercent(totals?.overallAccuracy)}
            hint={bn ? 'আপনি যেসব প্রশ্নের উত্তর দিয়েছেন তার ভিত্তিতে' : 'Over questions you actually answered'}
            icon="target"
          />
        </section>
      ) : null}

      {state === 'loading' && materials.length === 0 ? (
        <Card title={bn ? 'কার্যকলাপ' : 'Activity'}>
          <LoadingPanel label={bn ? 'আপনার কার্যকলাপ লোড হচ্ছে' : 'Loading your activity'} rows={3} />
        </Card>
      ) : isEmpty ? (
        <EmptyState
          icon="upload"
          title={bn ? 'আপনার লাইব্রেরি খালি' : 'Your library is empty'}
          description={
            bn
              ? 'প্রথম পড়ার উপকরণ আপলোড করুন; এরপর সব পর্দা ভরে যাবে: উৎস, উৎসভিত্তিক কুইজ ও সৎ অনুশীলনের রেকর্ড।'
              : 'Upload your first study material and every screen here fills in: citations, grounded quizzes and an honest practice record.'
          }
          action={
            <a className="ls-btn ls-btn--primary ls-btn--md" href="#/materials">
              <Icon name="upload" size={17} />
              <span>{bn ? 'একটি নথি আপলোড করুন' : 'Upload a document'}</span>
            </a>
          }
        />
      ) : !overview ? null : (
        <>
          <div className="split">
            <Card
              title={bn ? 'সাম্প্রতিক অনুশীলন' : 'Recent practice'}
              subtitle={
                overview?.recentAttempts?.length
                  ? bn
                    ? 'আপনার শেষ কুইজের প্রচেষ্টা।'
                    : 'Your last quiz attempts.'
                  : bn
                    ? 'এখনও কোনো কুইজের প্রচেষ্টা নেই।'
                    : 'No quiz attempts yet.'
              }
              actions={
                <a className="ls-link" href="#/quiz">
                  {bn ? 'এখনই অনুশীলন' : 'Practise now'} <Icon name="chevronRight" size={14} />
                </a>
              }
            >
              {overview?.recentAttempts?.length ? (
                <ul className="row-list">
                  {overview.recentAttempts.map((attempt) => {
                    const tone = attempt.percent >= 80 ? 'success' : attempt.percent >= 50 ? 'warning' : 'danger';
                    return (
                      <li key={`${attempt.quizId}-${attempt.createdAt}`} className="row-list__item">
                        <div className="row-list__main">
                          <span className="row-list__title">{truncate(attempt.title, 70)}</span>
                          <span className="row-list__meta">
                            {formatRelative(attempt.createdAt)} ·{' '}
                            {bn
                              ? `${attempt.total}টির মধ্যে ${attempt.correctCount}টি সঠিক`
                              : `${attempt.correctCount} of ${attempt.total} correct`}
                          </span>
                        </div>
                        <div className="row-list__side">
                          <Badge tone={tone}>{attempt.percent}%</Badge>
                          <ProgressBar value={attempt.percent} tone={tone === 'success' ? 'success' : tone === 'warning' ? 'warning' : 'danger'} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="muted">
                  {bn
                    ? 'এখনও কিছু নেই। নিজের উপকরণ থেকে কুইজ তৈরি করুন, স্কোর এখানে দেখাবে।'
                    : 'Nothing yet. Generate a quiz from your material and your score will appear here.'}
                </p>
              )}
            </Card>

            <Card
              title={bn ? 'সাম্প্রতিক পড়ার সেশন' : 'Recent study sessions'}
              subtitle={
                overview?.recentSessions?.length
                  ? bn
                    ? 'এআই শিক্ষকের সাথে কথোপকথন।'
                    : 'Conversations with the AI Teacher.'
                  : bn
                    ? 'এখনও কোনো সেশন নেই।'
                    : 'No sessions yet.'
              }
              actions={
                <a className="ls-link" href="#/chat">
                  {bn ? 'এআই শিক্ষক খুলুন' : 'Open AI Teacher'} <Icon name="chevronRight" size={14} />
                </a>
              }
            >
              {overview?.recentSessions?.length ? (
                <ul className="row-list">
                  {overview.recentSessions.map((session) => (
                    <li key={session.id} className="row-list__item">
                      <div className="row-list__main">
                        <a className="row-list__title ls-link" href={`#/chat?session=${session.id}`}>
                          {truncate(session.title, 70)}
                        </a>
                        <span className="row-list__meta">
                          {bn
                            ? `${session.messageCount}টি বার্তা · ${formatRelative(session.updatedAt)} আপডেট`
                            : `${session.messageCount} message${pluralise(session.messageCount, '', 's')} · updated ${formatRelative(session.updatedAt)}`}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">
                  {bn
                    ? 'প্রথম প্রশ্ন করুন, সেশনটি এখানে দেখাবে।'
                    : 'Ask your first question and the session will be listed here.'}
                </p>
              )}
            </Card>
          </div>

          {overview?.weakestTopics?.length ? (
            <Card
              title={bn ? 'এরপর যা ঝালিয়ে নেবেন' : 'Worth revising next'}
              subtitle={
                bn
                  ? `কমপক্ষে দুটি প্রশ্নের পর ${overview.revisionAccuracyThreshold}%-এর নিচে থাকা বিষয়।`
                  : `Topics below ${overview.revisionAccuracyThreshold}% after at least two questions.`
              }
            >
              <ul className="topic-list">
                {overview.weakestTopics.map((topic) => (
                  <li key={topic.topic} className="topic-list__item">
                    <div className="topic-list__head">
                      <span className="topic-list__name">{truncate(topic.topic, 90)}</span>
                      <Badge tone={topic.accuracy >= 50 ? 'warning' : 'danger'}>
                        {topic.correct}/{topic.total} · {formatPercent(topic.accuracy)}
                      </Badge>
                    </div>
                    <ProgressBar value={topic.accuracy} tone={topic.accuracy >= 50 ? 'warning' : 'danger'} />
                  </li>
                ))}
              </ul>
              <p className="muted-xs">
                {bn
                  ? 'এটি অনুশীলনের ইঙ্গিত, রোগনির্ণয় নয় — একটি ভুল উত্তরে বোঝায় না যে আপনি কিছু শেখেননি।'
                  : 'This is a prompt to practise, not a diagnosis — one wrong answer does not mean you have not learned something.'}
              </p>
            </Card>
          ) : null}

          {activity.some((day) => day.quizzes + day.sessions + day.uploads > 0) ? (
            <Card
              title={bn ? 'শেষ ১৪ দিন' : 'Last 14 days'}
              subtitle={bn ? `${overview.streakDays} দিনের পড়ার ধারা` : `${overview.streakDays} day study streak`}
            >
              <div className="spark">
                {activity.map((day) => {
                  const count = day.quizzes + day.sessions + day.uploads;
                  const height = count === 0 ? 4 : Math.min(100, 22 + count * 18);
                  // The bar shows a shape; a hover shows the numbers behind it.
                  const parts = [
                    day.quizzes > 0 ? `${day.quizzes} ${bn ? 'কুইজ' : `quiz${pluralise(day.quizzes, '', 'zes')}`}` : null,
                    day.sessions > 0 ? `${day.sessions} ${bn ? 'সেশন' : `session${pluralise(day.sessions, '', 's')}`}` : null,
                    day.uploads > 0 ? `${day.uploads} ${bn ? 'আপলোড' : `upload${pluralise(day.uploads, '', 's')}`}` : null,
                  ].filter(Boolean);
                  const detail =
                    parts.length > 0
                      ? `${dayLabel(day.day)}\n${parts.join('\n')}`
                      : `${dayLabel(day.day)}\n${bn ? 'কোনো কাজ নেই' : 'No activity'}`;
                  return (
                    <div
                      className="spark__col chart-tip"
                      key={day.day}
                      data-tip={detail}
                      tabIndex={0}
                      role="img"
                      aria-label={detail.replace('\n', ', ')}
                    >
                      <span
                        className={`spark__bar${count === 0 ? ' is-empty' : ''}`}
                        style={{ height: `${height}%` }}
                      />
                      <span className="spark__day">{day.day.slice(8)}</span>
                    </div>
                  );
                })}
              </div>
              <p className="muted-xs">{serverText(overview.disclaimer, bn)}</p>
            </Card>
          ) : null}
        </>
      )}
    </div>
  );
}

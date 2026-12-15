/**
 * The application shell: navigation, page header, study-profile chip and the
 * notification stack. The page itself is rendered by the router in App.jsx.
 */
import { useEffect, useState } from 'react';
import { useApp } from '../store/AppContext.jsx';
import { Icon } from './Icons.jsx';
import { BrandLogo } from './BrandLogo.jsx';
import { Badge, Button } from './ui.jsx';
import { PreferencesControls } from './PublicChrome.jsx';
import { PwaStatus } from './PwaStatus.jsx';
import { SectionAura } from './SectionAura.jsx';
import { navSoundOn, playNavSound, setNavSound } from '../lib/sound.js';
import { sectionFor } from '../lib/sections.js';
import { isFirebaseConfigured } from '../lib/firebase.js';

export const NAV = [
  {
    to: '/dashboard', label: 'Overview', key: 'nav.overview', icon: 'home', title: 'Overview',
    blurb: 'Your library, activity and next step.',
    bnTitle: 'সারসংক্ষেপ', bnBlurb: 'আপনার লাইব্রেরি, কার্যকলাপ ও পরবর্তী ধাপ।',
  },
  {
    to: '/materials',
    label: 'My Materials', key: 'nav.materials',
    icon: 'library',
    title: 'My Materials',
    blurb: 'Upload PDF, Word, Markdown, text, PNG or JPEG files and inspect exactly what was indexed.',
    bnTitle: 'আমার উপকরণ',
    bnBlurb: 'পিডিএফ, ওয়ার্ড, মার্কডাউন, টেক্সট, PNG বা JPEG ফাইল আপলোড করুন এবং কী ইনডেক্স হয়েছে দেখুন।',
  },
  {
    to: '/summary',
    label: 'Study summary', key: 'nav.summary',
    icon: 'lightbulb',
    title: 'Study summary',
    blurb: 'Turn a document into cited revision notes, in the language it is written in.',
    bnTitle: 'পড়ার সারসংক্ষেপ',
    bnBlurb: 'নথির ভাষাতেই উৎসসহ পুনরালোচনা নোট তৈরি করুন।',
  },
  {
    to: '/studio',
    label: 'Visual studio', key: 'nav.studio',
    icon: 'sitemap',
    title: 'Visual Study Studio',
    blurb: 'Source-grounded concept maps, flowcharts, tables and timelines from your own material.',
    bnTitle: 'ভিজ্যুয়াল স্টুডিও',
    bnBlurb: 'নিজের উপকরণ থেকে উৎসভিত্তিক ধারণা-মানচিত্র, ফ্লোচার্ট, টেবিল ও টাইমলাইন।',
  },
  {
    to: '/path',
    label: 'Learning path', key: 'nav.path',
    icon: 'route',
    title: 'Step-by-step learning path',
    blurb: 'One topic broken into short steps — prerequisite, explanation, visual, example and recall, each cited.',
    bnTitle: 'ধাপে ধাপে শেখার পথ',
    bnBlurb: 'একটি বিষয় ছোট ধাপে — আগের জ্ঞান, ব্যাখ্যা, ছবি, উদাহরণ ও স্মরণ, প্রতিটির উৎসসহ।',
  },
  {
    to: '/chat',
    label: 'AI Teacher', key: 'nav.chat',
    icon: 'teacher',
    title: 'AI Teacher',
    blurb: 'Ask about your own material and get cited, verifiable answers.',
    bnTitle: 'এআই শিক্ষক',
    bnBlurb: 'নিজের উপকরণ নিয়ে প্রশ্ন করুন, উৎসসহ যাচাইযোগ্য উত্তর নিন।',
  },
  {
    to: '/quiz',
    label: 'Practice', key: 'nav.practice',
    icon: 'quiz',
    title: 'Practice quiz',
    blurb: 'Generate grounded questions from your material and check your answers.',
    bnTitle: 'অনুশীলন কুইজ',
    bnBlurb: 'নিজের উপকরণ থেকে উৎসভিত্তিক প্রশ্ন তৈরি করুন ও উত্তর মিলিয়ে নিন।',
  },
  {
    to: '/flashcards',
    label: 'Flashcards', key: 'nav.flashcards',
    icon: 'cards',
    title: 'Flashcards',
    blurb: 'Active-recall decks built from your own material — every answer cites its source page.',
    bnTitle: 'ফ্ল্যাশকার্ড',
    bnBlurb: 'নিজের উপকরণ থেকে স্মরণ-অনুশীলনের ডেক — প্রতিটি উত্তর উৎস পৃষ্ঠা দেখায়।',
  },
  {
    to: '/review',
    label: 'Due for review', key: 'nav.review',
    icon: 'clock',
    title: 'Due for review',
    blurb: 'Cards your own ratings have brought back — review, rate again, or snooze.',
    bnTitle: 'পুনরালোচনার জন্য',
    bnBlurb: 'আপনার রেটিং অনুযায়ী ফিরে আসা কার্ড — দেখুন, আবার রেটিং দিন বা সরিয়ে রাখুন।',
  },
  {
    to: '/progress',
    label: 'Progress', key: 'nav.progress',
    icon: 'chart',
    title: 'Progress',
    blurb: 'What you have practised, and what to revise next.',
    bnTitle: 'অগ্রগতি',
    bnBlurb: 'কী অনুশীলন করেছেন, এরপর কী পুনরালোচনা করবেন।',
  },
  {
    to: '/coach',
    label: 'Exam coach', key: 'nav.coach',
    icon: 'compass',
    title: 'Adaptive Exam Coach',
    blurb: 'Your next quiz, chosen from recorded evidence — with the reason and a short next-step plan.',
    bnTitle: 'পরীক্ষা কোচ',
    bnBlurb: 'রেকর্ড করা প্রমাণ থেকে পরের কুইজ — কারণ ও ছোট পরবর্তী পরিকল্পনাসহ।',
  },
  {
    to: '/plan',
    label: 'Study plan', key: 'nav.plan',
    icon: 'calendar',
    title: 'Study plan',
    blurb: 'Your syllabus mapped to your own documents, with a daily schedule you can edit, pause and complete.',
    bnTitle: 'পড়ার পরিকল্পনা',
    bnBlurb: 'নিজের নথির সাথে সিলেবাস মিলিয়ে প্রতিদিনের সূচি — সম্পাদনা, বিরতি ও সম্পন্ন করা যায়।',
  },
  {
    to: '/dna',
    label: 'Learning DNA', key: 'nav.dna',
    icon: 'dna',
    title: 'Learning DNA',
    blurb: 'An evidence profile of the concepts you have practised — attempts, real accuracy and your own flashcard ratings.',
    bnTitle: 'লার্নিং ডিএনএ',
    bnBlurb: 'অনুশীলন করা ধারণার প্রমাণভিত্তিক প্রোফাইল — প্রচেষ্টা, সঠিকতা ও আপনার কার্ড রেটিং।',
  },
  {
    to: '/settings',
    label: 'Settings', key: 'nav.settings',
    icon: 'settings',
    title: 'Settings',
    blurb: 'AI provider status, study profile and data controls.',
    bnTitle: 'সেটিংস',
    bnBlurb: 'এআই সেবার অবস্থা, পড়ার প্রোফাইল ও ডেটা নিয়ন্ত্রণ।',
  },
];

/** The page title for one navigation entry, in the active language. */
export function navTitle(entry, language) {
  return language === 'bn' ? entry?.bnTitle ?? entry?.title : entry?.title;
}

/** The one-line description for one navigation entry, in the active language. */
export function navBlurb(entry, language) {
  return language === 'bn' ? entry?.bnBlurb ?? entry?.blurb : entry?.blurb;
}

const NAV_HIDDEN_KEY = 'learnsphere.navHidden';

export function findNavEntry(path) {
  if (path === '/' || path === '/dashboard') return NAV[0];
  return NAV.find((entry) => entry.to !== '/dashboard' && path.startsWith(entry.to)) ?? null;
}

function AiModeBadge({ ai, language }) {
  const bn = language === 'bn';
  if (!ai) return <Badge tone="neutral">{bn ? 'এআই দেখা হচ্ছে…' : 'Checking AI…'}</Badge>;
  if (ai.mode === 'live') {
    return (
      <Badge
        tone="success"
        icon="sparkles"
        title={bn ? `${ai.label} (${ai.model}) উত্তর তৈরি করে।` : `Answers generated by ${ai.label} (${ai.model}).`}
      >
        {bn ? 'লাইভ এআই' : 'Live AI'}
      </Badge>
    );
  }
  return (
    <Badge tone="warning" icon="shield" title={ai.privacy}>
      {bn ? 'লোকাল মোড' : 'Local mode'}
    </Badge>
  );
}

export function ToastStack({ toasts, onDismiss, language }) {
  if (toasts.length === 0) return null;
  const bn = language === 'bn';
  return (
    <div className="toast-stack" role="region" aria-label={bn ? 'বিজ্ঞপ্তি' : 'Notifications'}>
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast toast--${toast.tone}`}>
          <span className="toast__message">{toast.message}</span>
          <button
            type="button"
            className="toast__close"
            onClick={() => onDismiss(toast.id)}
            aria-label={bn ? 'বন্ধ করুন' : 'Dismiss'}
          >
            <Icon name="close" size={15} />
          </button>
        </div>
      ))}
    </div>
  );
}

export function AppShell({ route, children }) {
  const {
    ai,
    materials,
    learnerId,
    auth,
    config,
    toasts,
    dismissToast,
    health,
    refreshMaterials,
    bootState,
    t,
    language,
    signOut,
    notify,
  } = useApp();
  const bn = language === 'bn';
  const accountName = auth?.user ? auth.user.displayName || auth.user.email : null;
  // A local deployment runs on the device profile, but when Firebase is set up
  // the person can sign in to reach the account that owns their library.
  const canSignIn = config?.auth?.provider === 'firebase' && isFirebaseConfigured;
  const active = findNavEntry(route.path);
  // Each section carries its own hues and motif; the shell only supplies them.
  const section = sectionFor(route.path);
  const [navOpen, setNavOpen] = useState(false);
  // The sidebar can be put away on a wide screen, where it takes a fifth of the
  // width the reading column could use. Remembered, so it stays where it was
  // left. The drawer on a narrow screen has its own button.
  const [navHidden, setNavHidden] = useState(() => {
    try {
      return window.localStorage.getItem(NAV_HIDDEN_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [signingOut, setSigningOut] = useState(false);
  // Each navigation entry has its own short click. The switch is here so the
  // sound can be turned off without leaving the page.
  const [soundOn, setSoundOn] = useState(() => navSoundOn());

  const toggleNavHidden = () => {
    setNavHidden((hidden) => {
      const next = !hidden;
      try {
        window.localStorage.setItem(NAV_HIDDEN_KEY, next ? '1' : '0');
      } catch {
        /* the choice just will not be remembered */
      }
      return next;
    });
  };

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await signOut();
      // Account deployments land on the sign-in form; a local one goes back to
      // the study profile it just returned to.
      window.location.hash = config?.auth?.mode === 'required' ? '#/login' : '#/dashboard';
    } catch (err) {
      notify(err.message ?? (bn ? 'সাইন আউট করা যায়নি।' : 'Could not sign out.'), 'error');
    } finally {
      setSigningOut(false);
    }
  }

  // Close the mobile drawer whenever the route changes.
  useEffect(() => {
    setNavOpen(false);
  }, [route.path]);

  // Escape closes the drawer, and so does the scrim. A drawer that only closes
  // with the same small button it opened with traps a keyboard user.
  useEffect(() => {
    if (!navOpen) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setNavOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [navOpen]);

  const readyCount = materials.filter((m) => m.status === 'ready').length;

  return (
    <div
      className={`app${navOpen ? ' app--nav-open' : ''}${navHidden ? ' app--nav-hidden' : ''}`}
      data-section={section.key}
      style={{ '--aura-h1': section.hue, '--aura-h2': section.hue2 }}
    >
      <a
        className="skip-link"
        href="#content"
        onClick={(event) => {
          // The app uses hash routing: letting the browser follow "#content"
          // would send the student to the Not found screen instead of the main
          // content. Move focus and scroll directly, keeping the link semantic.
          event.preventDefault();
          const main = document.getElementById('content');
          if (main) {
            main.focus({ preventScroll: true });
            main.scrollIntoView({ block: 'start' });
          }
        }}
      >
        {t('shell.skip')}
      </a>

              <aside className="app__sidebar" aria-label={bn ? 'প্রধান' : 'Primary'}>
        <div className="app__brand">
          <BrandLogo size={38} />
          <span className="app__brand-text">
            LearnSphere <strong>AI</strong>
            <small>{t('shell.brandSub')}</small>
          </span>
        </div>

        <nav className="app__nav">
          {NAV.map((entry, index) => {
            const isActive =
              entry.to === '/dashboard'
                ? route.path === '/' || route.path === '/dashboard'
                : route.path.startsWith(entry.to);
            return (
              <a
                key={entry.to}
                href={`#${entry.to}`}
                className={`app__nav-link${isActive ? ' is-active' : ''}`}
                aria-current={isActive ? 'page' : undefined}
                onClick={() => {
                  playNavSound(index);
                  setNavOpen(false);
                }}
              >
                <Icon name={entry.icon} size={18} />
                <span>{t(entry.key, entry.label)}</span>
                {entry.to === '/materials' && materials.length > 0 ? (
                  <span className="app__nav-count">{readyCount}</span>
                ) : null}
              </a>
            );
          })}
        </nav>

        <div className="app__sidebar-foot">
          <div className="app__profile">
            <span className="app__profile-avatar" aria-hidden="true">
              <Icon name="user" size={16} />
            </span>
            <div className="app__profile-body">
              <span className="app__profile-label">{accountName ? t('shell.signedIn') : t('shell.studyProfile')}</span>
              <span className="app__profile-name">{accountName ?? learnerId}</span>
            </div>
            <a
              href="#/settings"
              className="app__profile-link"
              title={accountName ? t('shell.accountSettings') : t('shell.changeProfile')}
              aria-label={accountName ? t('shell.accountSettings') : t('shell.changeProfile')}
            >
              <Icon name="settings" size={15} />
            </a>
            {accountName ? (
              <button
                type="button"
                className="app__profile-link"
                title={t('common.signOut')}
                aria-label={t('common.signOut')}
                disabled={signingOut}
                onClick={handleSignOut}
              >
                <Icon name="logOut" size={15} />
              </button>
            ) : canSignIn ? (
              <a
                href="#/login"
                className="app__profile-link"
                title={t('shell.signIn')}
                aria-label={t('shell.signIn')}
              >
                <Icon name="user" size={15} />
              </a>
            ) : null}
          </div>
          <div className="app__sound">
            <button
              type="button"
              className="app__profile-link"
              aria-pressed={soundOn}
              title={
                soundOn
                  ? bn
                    ? 'মেনু সাউন্ড বন্ধ করুন'
                    : 'Turn menu sounds off'
                  : bn
                    ? 'মেনু সাউন্ড চালু করুন'
                    : 'Turn menu sounds on'
              }
              aria-label={
                soundOn
                  ? bn
                    ? 'মেনু সাউন্ড বন্ধ করুন'
                    : 'Turn menu sounds off'
                  : bn
                    ? 'মেনু সাউন্ড চালু করুন'
                    : 'Turn menu sounds on'
              }
              onClick={() => setSoundOn(setNavSound(!soundOn))}
            >
              <Icon name={soundOn ? 'speaker' : 'mute'} size={15} />
            </button>
            <span className="app__sound-label">
              {bn ? `মেনু সাউন্ড ${soundOn ? 'চালু' : 'বন্ধ'}` : `Menu sounds ${soundOn ? 'on' : 'off'}`}
            </span>
          </div>
          <p className="app__privacy">
          {bn ? 'কোনো নথির লেখা এই মেশিন থেকে বাইরে যায় না।' : ai?.privacy ?? 'No document text leaves this machine.'}
        </p>
        </div>
      </aside>

      {navOpen ? (
        <button
          type="button"
          className="app__scrim"
          aria-label={bn ? 'নেভিগেশন বন্ধ করুন' : 'Close navigation'}
          onClick={() => setNavOpen(false)}
        />
      ) : null}

      <SectionAura section={section} />

      <div className="app__main">
        <header className="app__header">
          <button
            type="button"
            className="app__menu"
            aria-label={bn ? 'নেভিগেশন খুলুন' : 'Open navigation'}
            aria-expanded={navOpen}
            onClick={() => setNavOpen((open) => !open)}
          >
            <Icon name={navOpen ? 'close' : 'menu'} size={18} />
          </button>

          <button
            type="button"
            className="app__collapse"
            aria-pressed={navHidden}
            aria-label={
              navHidden ? (bn ? 'সাইডবার দেখান' : 'Show sidebar') : bn ? 'সাইডবার লুকান' : 'Hide sidebar'
            }
            title={navHidden ? (bn ? 'সাইডবার দেখান' : 'Show sidebar') : bn ? 'সাইডবার লুকান' : 'Hide sidebar'}
            onClick={toggleNavHidden}
          >
            <Icon name={navHidden ? 'chevronRight' : 'chevronLeft'} size={15} />
          </button>

          <span className="app__title-icon" aria-hidden="true">
            <Icon name={active?.icon ?? 'compass'} size={19} />
          </span>

          <div className="app__header-text">
            <h1 className="app__title">
              {active ? t(active.key, navTitle(active, language)) : bn ? 'পাওয়া যায়নি' : 'Not found'}
            </h1>
            {active?.blurb ? <p className="app__subtitle">{navBlurb(active, language)}</p> : null}
          </div>

          <div className="app__header-side">
            <PreferencesControls className="prefs--compact" />
            <AiModeBadge ai={ai} language={language} />
            {health ? (
              <Badge
                tone={bootState === 'ready' ? 'neutral' : 'warning'}
                icon="database"
                title={
                  bn
                    ? `সার্ভার v${health.version} · ${health.environment} · ${health.uptimeSeconds} সেকেন্ড চালু`
                    : `Server v${health.version} · ${health.environment} · ${health.uptimeSeconds}s uptime`
                }
              >
                {health.store?.passages ?? 0} {bn ? 'অংশ' : 'passages'}
              </Badge>
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              icon="refresh"
              onClick={() => refreshMaterials()}
              title={bn ? 'সার্ভার থেকে আপনার লাইব্রেরি আবার লোড করুন' : 'Reload your library from the server'}
            >
              {t('shell.sync')}
            </Button>
          </div>
        </header>

        <PwaStatus />

        <main className="app__content" id="content" tabIndex={-1}>
          {/* A new key per route replays the entrance, so moving between
              sections reads as a change of place rather than a repaint. */}
          <div className="page-transition" key={route.path}>
            {children}
          </div>
        </main>

        <footer className="app__footer">
          <span>{t('shell.footer')}</span>
          <span className="app__footer-meta">{t('shell.footerNote')}</span>
        </footer>
      </div>

      <ToastStack toasts={toasts} onDismiss={dismissToast} language={language} />
    </div>
  );
}

export default AppShell;

/**
 * LearnSphere AI — root application.
 *
 * Wires the shared store, the hash router and the page components together.
 * A single error boundary sits around everything so a render failure shows a
 * readable message instead of a blank page.
 */
import { Component, Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { AppProvider, useApp } from './store/AppContext.jsx';
import { navigate, replace, useRoute } from './lib/router.jsx';
import { AppShell, findNavEntry, navTitle } from './components/AppShell.jsx';
import { Alert, Button, Spinner } from './components/ui.jsx';
import { Icon } from './components/Icons.jsx';
import { BootIntro } from './components/BootIntro.jsx';
import { NeonCursor } from './components/NeonCursor.jsx';
import { isFirebaseConfigured } from './lib/firebase.js';
import { bilingual } from './lib/i18n.js';

// Pages load on demand: each route is its own chunk, so a visit downloads the
// screen it opens and nothing else. The auth screens stay static because they
// are the first screen of a signed-out visitor and must never wait for a chunk.
import AuthPage from './pages/auth.jsx';
import WelcomePage from './pages/welcome.jsx';
import ChangePasswordPage from './pages/change-password.jsx';
import OnboardingPage from './pages/onboarding.jsx';

const HomePage = lazy(() => import('./pages/home.jsx'));
const MaterialsPage = lazy(() => import('./pages/materials.jsx'));
const ChatPage = lazy(() => import('./pages/chat.jsx'));
const AnswerPage = lazy(() => import('./pages/answer.jsx'));
const SummaryPage = lazy(() => import('./pages/summary.jsx'));
const StudioPage = lazy(() => import('./pages/studio.jsx'));
const LearningPathPage = lazy(() => import('./pages/path.jsx'));
const LearningDnaPage = lazy(() => import('./pages/dna.jsx'));
const CoachPage = lazy(() => import('./pages/coach.jsx'));
const PlanPage = lazy(() => import('./pages/plan.jsx'));
const QuizPage = lazy(() => import('./pages/quiz.jsx'));
const FlashcardsPage = lazy(() => import('./pages/flashcards.jsx'));
const ReviewQueuePage = lazy(() => import('./pages/review-queue.jsx'));
const ProgressPage = lazy(() => import('./pages/progress.jsx'));
const SettingsPage = lazy(() => import('./pages/settings.jsx'));
const NotFoundPage = lazy(() => import('./pages/not-found.jsx'));

// Routes that exist for signed-out visitors as well.
const PUBLIC_PATHS = new Set(['/', '/login', '/signup', '/reset']);

const ROUTES = [
  { path: '/dashboard', Component: HomePage },
  { path: '/materials', Component: MaterialsPage },
  { path: '/summary', Component: SummaryPage },
  { path: '/studio', Component: StudioPage },
  { path: '/path', Component: LearningPathPage },
  { path: '/chat', Component: ChatPage },
  // One answer, on its own page: reading a long explanation and composing the
  // next question are different jobs and get different screens.
  { path: '/chat/answer', Component: AnswerPage },
  { path: '/quiz', Component: QuizPage },
  { path: '/flashcards', Component: FlashcardsPage },
  { path: '/review', Component: ReviewQueuePage },
  { path: '/progress', Component: ProgressPage },
  { path: '/dna', Component: LearningDnaPage },
  { path: '/coach', Component: CoachPage },
  { path: '/plan', Component: PlanPage },
  { path: '/settings', Component: SettingsPage },
];

/** Shown for the moment a route's chunk is downloaded. */
function PageLoading() {
  return (
    <div className="boot" role="status" aria-live="polite">
      <div className="boot__card">
        <Spinner size={22} />
        <p className="boot__text">{bilingual('Loading this page…', 'পৃষ্ঠাটি লোড হচ্ছে…')}</p>
      </div>
    </div>
  );
}

function resolveRoute(route) {
  const match = ROUTES.find((entry) => entry.path === route.path);
  return match?.Component ?? NotFoundPage;
}

class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    // Keep the technical detail in the console; the UI stays human-readable.
    console.error('LearnSphere AI render error', error, info?.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="crash">
        <div className="crash__panel">
          <Icon name="alert" size={26} />
          <h1>{bilingual('LearnSphere AI hit an unexpected error', 'LearnSphere AI-তে অপ্রত্যাশিত ত্রুটি হয়েছে')}</h1>
          <p>{String(this.state.error?.message ?? this.state.error)}</p>
          <p className="muted-xs">
            {bilingual(
              'The rest of the app is unaffected. Reload to recover.',
              'অ্যাপের বাকি অংশ ঠিক আছে। ফিরে পেতে আবার লোড করুন।',
            )}
          </p>
          <Button icon="refresh" onClick={() => window.location.reload()}>
            {bilingual('Reload the app', 'অ্যাপ আবার লোড করুন')}
          </Button>
        </div>
      </div>
    );
  }
}

const CONFIG_ERROR_CODES = ['backend_not_configured', 'invalid_backend_url'];
// Codes only an API proxy produces. Seeing one means a hosted deployment is in
// the path, even on localhost (a dev proxy, or the Vite proxy run by hand).
const PROXY_ERROR_CODES = [...CONFIG_ERROR_CODES, 'backend_timeout', 'backend_unavailable'];

function Runtime() {
  const route = useRoute();
  const { bootState, bootError, bootAttempt, bootRetryLimit, reload, auth, config, language } = useApp();
  const [retrying, setRetrying] = useState(false);
  // The opening sequence plays over the app and leaves on its own once boot
  // settles, so it never delays the app: the API request runs underneath.
  const [introGone, setIntroGone] = useState(false);
  const [introLeaving, setIntroLeaving] = useState(false);
  const Page = resolveRoute(route);

  const accounts = config?.auth?.mode === 'required';
  const signedIn = Boolean(auth?.user);
  // A local deployment works without an account, but when Firebase is set up it
  // can still accept a signed-in one. Without this the sign-in form was
  // unreachable there, so a device profile had no way out and no way to reach
  // the account that owns its library.
  const canSignIn = config?.auth?.provider === 'firebase' && isFirebaseConfigured;
  const needsOnboarding = accounts && signedIn && auth.user.onboardingCompleted !== true;
  // A provisioned account holds a temporary password until its owner replaces
  // it; nothing else in the app opens before that.
  const needsPasswordChange = accounts && signedIn && auth.user.mustChangePassword === true;

  // Client-side routing rules. The server enforces the real boundary: these
  // redirects only keep a signed-out browser away from screens it cannot use.
  useEffect(() => {
    if (bootState !== 'ready' || auth.state !== 'ready') return;
    const path = route.path;

    if (!accounts) {
      // Demo deployment: `/` is the welcome page, everything else is the demo.
      const authPath = path === '/login' || path === '/signup' || path === '/reset';
      if (path === '/') return;
      // Signing in is optional here, never required: a signed-in account gets
      // the app, a signed-out visitor gets the study profile.
      if (authPath) {
        if (signedIn) replace('/dashboard');
        else if (!canSignIn) replace('/dashboard');
        return;
      }
      if (path === '/onboarding') replace('/dashboard');
      return;
    }

    if (!signedIn) {
      if (!PUBLIC_PATHS.has(path)) {
        // Remember where the visitor was going so sign-in can resume it.
        replace(`/login?next=${encodeURIComponent(path)}`);
      }
      return;
    }

    if (needsPasswordChange) {
      if (path !== '/change-password') replace('/change-password');
      return;
    }

    if (path === '/change-password') {
      replace(needsOnboarding ? '/onboarding' : '/dashboard');
      return;
    }

    if (needsOnboarding && path !== '/onboarding') {
      replace('/onboarding');
      return;
    }

    if (path === '/' || path === '/login' || path === '/signup' || path === '/reset') {
      replace(needsOnboarding ? '/onboarding' : '/dashboard');
      return;
    }

    if (!needsOnboarding && path === '/onboarding') replace('/dashboard');
  }, [accounts, auth.state, bootState, canSignIn, needsOnboarding, needsPasswordChange, route.path, signedIn]);

  // The intro leaves 620ms after boot settles, matching its exit animation.
  useEffect(() => {
    if (bootState === 'loading' || bootState === 'offline' || introGone) return undefined;
    setIntroLeaving(true);
    const timer = window.setTimeout(() => setIntroGone(true), 620);
    return () => window.clearTimeout(timer);
  }, [bootState, introGone]);

  // Retry in place: nothing the student already has in this browser is cleared.
  const retry = useCallback(async () => {
    setRetrying(true);
    try {
      await reload();
    } finally {
      setRetrying(false);
    }
  }, [reload]);

  // Keep the tab title in step with the page the learner is on.
  useEffect(() => {
    if (bootState !== 'ready') return;
    if (accounts && !signedIn) return; // auth pages set their own title
    const entry = findNavEntry(route.path);
    document.title = entry ? `${navTitle(entry, language)} · LearnSphere AI` : 'LearnSphere AI';
  }, [accounts, bootState, route.path, signedIn, language]);

  // Each route starts at the top of the page.
  useEffect(() => {
    document.getElementById('content')?.scrollTo?.({ top: 0 });
    window.scrollTo({ top: 0 });
  }, [route.path]);

  if (bootState === 'loading') {
    return <BootIntro attempt={bootAttempt} retryLimit={bootRetryLimit} />;
  }

  if (bootState === 'offline') {
    const isLoopback = ['localhost', '127.0.0.1', '::1'].includes(window.location.hostname);
    const isConfigProblem = CONFIG_ERROR_CODES.includes(bootError?.code);
    // Loopback means this is a dev machine, where the fix is to start Express —
    // unless the failure came from a proxy, which only exists in a deployment.
    const hosted = !isLoopback || PROXY_ERROR_CODES.includes(bootError?.code);
    const title = !hosted
      ? bilingual('The study server is not running', 'পড়ার সার্ভার চলছে না')
      : isConfigProblem
        ? bilingual('Connect the LearnSphere API', 'LearnSphere API সংযোগ করুন')
        : bilingual('The LearnSphere API is not answering yet', 'LearnSphere API এখনও উত্তর দিচ্ছে না');

    return (
      <div className="boot">
        <div className="boot__card">
          <span className="boot__mark boot__mark--warn">
            <Icon name="alert" size={26} />
          </span>
          <h1 className="boot__title">{title}</h1>
          <p className="boot__text">
            {!hosted
              ? bilingual(
                  'LearnSphere AI needs its local Express backend for retrieval, uploads and progress.',
                  'খোঁজা, আপলোড ও অগ্রগতির জন্য LearnSphere AI-এর লোকাল Express সার্ভার দরকার।',
                )
              : isConfigProblem
                ? bilingual('The web app is published, but it cannot reach its API.', 'ওয়েব অ্যাপ প্রকাশিত, কিন্তু এটি তার API-তে পৌঁছাতে পারছে না।')
                : bilingual(
                    'The request reached the API but it did not answer. A free-tier server can sleep when idle and needs a moment to start.',
                    'অনুরোধ API-তে পৌঁছেছে কিন্তু উত্তর আসেনি। ফ্রি টিয়ারের সার্ভার নিষ্ক্রিয় থাকলে ঘুমায়, চালু হতে একটু সময় লাগে।',
                  )}
          </p>
          <Alert
            tone="warning"
            title={
              hosted
                ? isConfigProblem
                  ? bilingual('Finish the API deployment', 'API ডিপ্লয়মেন্ট শেষ করুন')
                  : bilingual('Try again', 'আবার চেষ্টা করুন')
                : bilingual('Start the backend, then reload', 'ব্যাকএন্ড চালু করে আবার লোড করুন')
            }
          >
            {!hosted ? (
              <>
                <p>
                  {bilingual('From the project folder run', 'প্রকল্প ফোল্ডার থেকে চালান')}{' '}
                  <code className="md-code">npm run dev</code>
                  {bilingual(
                    ', which starts the Express server on port 8787 and the Vite dev server on port 5173.',
                    ', যা ৮৭৮৭ পোর্টে Express সার্ভার ও ৫১৭৩ পোর্টে Vite ডেভ সার্ভার চালু করে।',
                  )}
                </p>
                {bootError?.message ? <p className="muted-xs">{bootError.message}</p> : null}
              </>
            ) : isConfigProblem ? (
              <>
                <p>
                  {bilingual('This build expects its API on the same origin. Deploy the service from', 'এই বিল্ড তার API একই ঠিকানায় আশা করে। এখান থেকে সার্ভিস ডিপ্লয় করুন:')}{' '}
                  <code className="md-code">render.yaml</code>
                  {bilingual(
                    ', which builds the web app and serves it next to',
                    ', যা ওয়েব অ্যাপ বিল্ড করে এর পাশে পরিবেশন করে',
                  )}{' '}
                  <code className="md-code">/api/*</code>
                  {bilingual(', then reload this page.', ', তারপর এই পৃষ্ঠা আবার লোড করুন।')}
                </p>
                <p className="muted-xs">
                  {bilingual(
                    'If the SPA was uploaded on its own (a folder-only static deploy), the API is not part of it: publish the whole service instead.',
                    'শুধু SPA আলাদা করে আপলোড করা হলে (শুধু ফোল্ডার স্ট্যাটিক ডিপ্লয়), API তার অংশ নয়: পুরো সার্ভিস প্রকাশ করুন।',
                  )}
                </p>
                {bootError?.message ? <p className="muted-xs">{bootError.message}</p> : null}
              </>
            ) : (
              <>
                <p>
                  {bilingual(
                    'Retrying here keeps your library, profile and drafts. If it stays down, the',
                    'এখানে আবার চেষ্টা করলে আপনার লাইব্রেরি, প্রোফাইল ও খসড়া থাকে। তবু না চললে ব্যাকএন্ড সার্ভিসের',
                  )}{' '}
                  <code className="md-code">/api/health</code>{' '}
                  {bilingual(
                    'endpoint of the backend service can be checked on its own.',
                    'ঠিকানাটি আলাদাভাবে পরীক্ষা করা যায়।',
                  )}
                </p>
                {bootError?.message ? <p className="muted-xs">{bootError.message}</p> : null}
              </>
            )}
          </Alert>
          <div className="boot__actions">
            <Button icon="refresh" loading={retrying} onClick={retry}>
              {retrying ? bilingual('Trying again…', 'আবার চেষ্টা হচ্ছে…') : bilingual('Try again', 'আবার চেষ্টা করুন')}
            </Button>
            <Button variant="ghost" icon="external" onClick={() => window.location.reload()}>
              {bilingual('Reload the page', 'পৃষ্ঠা আবার লোড করুন')}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  // A signed-out visitor gets the real public pages; a private URL is being
  // redirected to /login with a return path by the effect above.
  if (accounts && !signedIn) {
    if (route.path === '/') return <WelcomePage />;
    if (PUBLIC_PATHS.has(route.path)) return <AuthPage route={route} />;
    return (
      <div className="boot">
        <div className="boot__card">
          <h1 className="boot__title">{bilingual('Redirecting to sign in…', 'সাইন ইনে পাঠানো হচ্ছে…')}</h1>
          <p className="boot__text">
            {bilingual('This page is private. Taking you to the sign-in form.', 'এই পৃষ্ঠাটি ব্যক্তিগত। সাইন ইন ফর্মে নিয়ে যাওয়া হচ্ছে।')}
          </p>
        </div>
      </div>
    );
  }

  if (accounts && needsPasswordChange) {
    return <ChangePasswordPage />;
  }

  if (accounts && needsOnboarding) {
    return <OnboardingPage />;
  }

  // Welcome, sign-in and reset stay reachable once signed in only long enough
  // for the redirect above; rendering the app avoids a flash of public pages.
  if (!accounts && route.path === '/') {
    return <WelcomePage />;
  }
  if (route.path === '/login' || route.path === '/signup' || route.path === '/reset') {
    return <AuthPage route={route} />;
  }
  if (!accounts && route.path === '/onboarding') {
    return <OnboardingPage />;
  }

  return (
    <>
      {introGone ? null : (
        <BootIntro attempt={bootAttempt} retryLimit={bootRetryLimit} exiting={introLeaving} />
      )}
      <AppShell route={route}>
        <Suspense fallback={<PageLoading />}>
          <Page route={route} />
        </Suspense>
      </AppShell>
    </>
  );
}

export function App() {
  return (
    <ErrorBoundary>
      <AppProvider>
        <Runtime />
        {/* One neon pointer for the whole app, mounted here and nowhere else. */}
        <NeonCursor />
      </AppProvider>
    </ErrorBoundary>
  );
}

export default App;

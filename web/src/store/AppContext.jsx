/**
 * Shared application state.
 *
 * Holds the three things that more than one screen needs: the server config
 * (which is how the UI knows whether real AI answers are available), the
 * material library, and transient notifications. Everything else is fetched by
 * the page that owns it, so a failure on one screen cannot blank another.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, getLearnerId, setLearnerId as persistLearnerId, normaliseLearnerId } from '../lib/api.js';
import { firebaseErrorText } from '../lib/firebaseMessages.js';
import {
  firebaseCheckVerification,
  firebaseRegister,
  firebaseResendVerification,
  firebaseSignIn,
  firebaseSignOut,
  isFirebaseConfigured,
} from '../lib/firebase.js';
import { bilingual, createTranslator, detectLanguage, persistLanguage, setActiveLanguage } from '../lib/i18n.js';
import { applyTheme, getStoredTheme, persistTheme, watchSystemTheme } from '../lib/theme.js';
import { readSnapshot, saveSnapshot } from '../lib/offline.js';

const AppContext = createContext(null);

let toastSeq = 0;

/**
 * A hosted API on a free plan sleeps when idle and can take the better part of a
 * minute to answer its first request again. Treating that first timeout as a
 * dead end would make the whole app look broken on the first visit of the day,
 * so a retryable failure is retried a few times before the UI gives up.
 */
const BOOT_RETRY_DELAYS_MS = [1500, 3000, 6000, 9000];
export const BOOT_RETRY_LIMIT = BOOT_RETRY_DELAYS_MS.length;

function sleep(ms) {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

/**
 * A misconfiguration will not fix itself, so only transport-level failures are
 * worth retrying: a dead network, a server that is still starting, or a rate
 * limit that expires by itself.
 */
function isRetryableBootError(err) {
  if (!err) return false;
  if (err.code === 'backend_not_configured' || err.code === 'invalid_backend_url') return false;
  if (err.code === 'network_error') return true;
  return [502, 503, 504, 429].includes(err.status);
}

export function AppProvider({ children }) {
  const [learnerId, setLearnerIdState] = useState(() => getLearnerId());

  const [config, setConfig] = useState(null);
  const [health, setHealth] = useState(null);
  const [materials, setMaterials] = useState([]);
  const [materialIndex, setMaterialIndex] = useState(null);

  // Account state. In local mode `user` stays null and the study profile is
  // used instead; the server says which mode this deployment is in.
  const [auth, setAuth] = useState({ state: 'loading', mode: null, user: null, limitations: [] });

  const [bootState, setBootState] = useState('loading'); // loading | ready | offline
  const [bootError, setBootError] = useState(null);
  const [bootAttempt, setBootAttempt] = useState(0);
  const bootController = useRef(null);
  const [materialsState, setMaterialsState] = useState('loading'); // loading | ready | error
  // True when the current screen is showing a learner-scoped offline copy.
  const [offlineData, setOfflineData] = useState(false);
  const scopeRef = useRef(getLearnerId());

  // Appearance and interface language are personal preferences: stored locally
  // and, when signed in, mirrored to the account profile.
  const [theme, setThemeState] = useState(() => getStoredTheme());
  const [language, setLanguageState] = useState(() => detectLanguage());

  useEffect(() => {
    applyTheme(theme);
    return watchSystemTheme(() => theme);
  }, [theme]);

  const [toasts, setToasts] = useState([]);
  const timers = useRef(new Map());

  const dismissToast = useCallback((id) => {
    setToasts((list) => list.filter((t) => t.id !== id));
    const timer = timers.current.get(id);
    if (timer) {
      window.clearTimeout(timer);
      timers.current.delete(id);
    }
  }, []);

  const notify = useCallback(
    (message, tone = 'info', { timeoutMs } = {}) => {
      const id = `toast-${(toastSeq += 1)}`;
      setToasts((list) => [...list, { id, message, tone }]);
      const ttl = timeoutMs ?? (tone === 'error' ? 9000 : 5200);
      const timer = window.setTimeout(() => dismissToast(id), ttl);
      timers.current.set(id, timer);
      return id;
    },
    [dismissToast],
  );

  useEffect(() => {
    const store = timers.current;
    return () => {
      for (const timer of store.values()) window.clearTimeout(timer);
      store.clear();
    };
  }, []);

  const loadConfig = useCallback(async (signal) => {
    const [nextConfig, nextHealth] = await Promise.all([
      api.config(),
      api.health().catch(() => null),
    ]);
    if (signal?.aborted) return;
    setConfig(nextConfig);
    setHealth(nextHealth);
    // Public configuration holds no learner data, but it is still stored per
    // profile so switching profiles cannot carry a stale capability list over.
    saveSnapshot(scopeRef.current, 'config', nextConfig);
    return nextConfig;
  }, []);

  const loadAuth = useCallback(async (signal) => {
    const session = await api.session();
    if (signal?.aborted) return null;
    setAuth({
      state: 'ready',
      mode: session.mode ?? null,
      user: session.user ?? null,
      limitations: session.limitations ?? [],
    });
    return session;
  }, []);

  const loadMaterials = useCallback(async (signal) => {
    setMaterialsState('loading');
    try {
      const data = await api.listMaterials();
      if (signal?.aborted) return;
      setMaterials(data.materials ?? []);
      setMaterialIndex(data.index ?? null);
      setMaterialsState('ready');
      setOfflineData(false);
      saveSnapshot(scopeRef.current, 'materials', data);
    } catch (err) {
      if (signal?.aborted || err?.name === 'AbortError') return;
      const cached = readSnapshot(scopeRef.current, 'materials');
      if (cached?.data) {
        // The last successful library stays readable; the shell states clearly
        // that it is a saved copy and that AI actions need a connection.
        setMaterials(cached.data.materials ?? []);
        setMaterialIndex(cached.data.index ?? null);
        setMaterialsState('ready');
        setOfflineData(true);
        return;
      }
      setMaterialsState('error');
      throw err;
    }
  }, []);

  const refreshMaterials = useCallback(async () => {
    try {
      await loadMaterials();
    } catch (err) {
      notify(err?.message ?? bilingual('Could not refresh your library.', 'আপনার লাইব্রেরি রিফ্রেশ করা যায়নি।'), 'error');
    }
  }, [loadMaterials, notify]);

  /**
   * Load the server configuration, retrying a retryable failure with backoff.
   * Returns the state it settled on so a manual retry can report the outcome.
   */
  const boot = useCallback(
    async (signal) => {
      setBootState('loading');
      setBootError(null);
      setBootAttempt(0);

      for (let attempt = 0; ; attempt += 1) {
        try {
          const nextConfig = await loadConfig(signal);
          const session = await loadAuth(signal);
          if (signal?.aborted) return 'aborted';
          // An account deployment must not fetch one learner's library before
          // it knows who is signed in.
          if (nextConfig?.auth?.mode === 'required' && !session?.user) {
            setMaterials([]);
            setMaterialIndex(null);
            setMaterialsState('ready');
          } else {
            await loadMaterials(signal).catch(() => {});
          }
          setBootState('ready');
          return 'ready';
        } catch (err) {
          if (signal?.aborted) return 'aborted';
          const retryable = isRetryableBootError(err);
          if (!retryable || attempt >= BOOT_RETRY_DELAYS_MS.length) {
            const scope = scopeRef.current;
            const cachedConfig = readSnapshot(scope, 'config')?.data;
            const cachedMaterials = readSnapshot(scope, 'materials')?.data;
            // An account deployment must still sign in first; exposing a cached
            // library before identity is known would cross the account boundary.
            if (cachedConfig && cachedConfig.auth?.mode !== 'required') {
              setConfig(cachedConfig);
              setAuth({ state: 'ready', mode: cachedConfig.auth?.mode ?? 'local', user: null, limitations: cachedConfig.auth?.limitations ?? [] });
              setMaterials(cachedMaterials?.materials ?? []);
              setMaterialIndex(cachedMaterials?.index ?? null);
              setMaterialsState(cachedMaterials ? 'ready' : 'error');
              setOfflineData(true);
              setBootError(err);
              setBootState('ready');
              return 'ready-offline';
            }
            setBootError(err);
            setBootState('offline');
            return 'offline';
          }
          setBootAttempt(attempt + 1);
          await sleep(BOOT_RETRY_DELAYS_MS[attempt]);
          if (signal?.aborted) return 'aborted';
        }
      }
    },
    [loadConfig, loadAuth, loadMaterials],
  );

  // Boot (and re-boot when the identity changes: profile in local mode, account
  // in account mode). Materials are loaded inside boot so the order is right.
  const identityKey = auth.user?.id ?? learnerId;
  useEffect(() => {
    scopeRef.current = identityKey;
  }, [identityKey]);
  useEffect(() => {
    const controller = new AbortController();
    boot(controller.signal);
    return () => controller.abort();
  }, [identityKey, boot]);

  /**
   * The served upload limit can change when the server restarts, for example
   * after the storage bucket's own limit was raised or lowered. An open tab must
   * not keep showing the old number, so the public config is read again when the
   * tab becomes visible or the network comes back. A failure is silent: the
   * number already on screen is still the last one the server confirmed.
   */
  useEffect(() => {
    let last = 0;
    const refresh = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - last < 60_000) return;
      last = Date.now();
      loadConfig().catch(() => {});
    };
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('online', refresh);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('online', refresh);
    };
  }, [loadConfig]);

  const applySession = useCallback(
    async (session) => {
      setAuth({
        state: 'ready',
        mode: session.mode ?? config?.auth?.mode ?? null,
        user: session.user ?? null,
        limitations: [],
      });
      setMaterialsState('loading');
      try {
        await loadMaterials();
      } catch {
        /* surfaced through materialsState */
      }
    },
    [config?.auth?.mode, loadMaterials],
  );

  /** True only when the server verifies Firebase tokens AND this build has the web config. */
  const firebaseActive = config?.auth?.provider === 'firebase' && isFirebaseConfigured;

  /**
   * The server decides which provider signs people in. A build that is missing
   * its Firebase web configuration must not silently fall back to the password
   * endpoints: on a Firebase deployment those are closed, and the session they
   * used to create was never approved by email verification.
   */
  const assertIdentityProvider = useCallback(() => {
    if (config?.auth?.provider === 'firebase' && !isFirebaseConfigured) {
      throw new ApiError(
        bilingual(
          'This deployment signs in with Firebase, but this build is missing its Firebase web configuration. Rebuild the frontend with the VITE_FIREBASE_* values and redeploy.',
          'এই ডিপ্লয়মেন্ট Firebase দিয়ে সাইন ইন করে, কিন্তু এই বিল্ডে Firebase-এর web config নেই। VITE_FIREBASE_* মান দিয়ে ফ্রন্টএন্ড নতুন করে বিল্ড করে আবার ডিপ্লয় করুন।',
        ),
        { code: 'firebase_config_missing' },
      );
    }
  }, [config?.auth?.provider]);

  const signIn = useCallback(
    async (email, password) => {
      assertIdentityProvider();
      // Firebase authenticates when the server names it the provider; the
      // server then verifies the ID token and returns the account it owns.
      if (firebaseActive) {
        let result;
        try {
          result = await firebaseSignIn(email, password);
        } catch (err) {
          throw new ApiError(firebaseErrorText(err, bilingual), { code: err?.code ?? 'firebase_error' });
        }
        if (!result.emailVerified) {
          // firebaseSignIn has already dropped the unverified session.
          throw new ApiError(
            bilingual(
              'Verify your email address before signing in. Check your inbox for the verification link, then resend it if it never arrived.',
              'সাইন ইন করার আগে ইমেইল ঠিকানা যাচাই করুন। ইনবক্সে যাচাইকরণ লিংক দেখুন; না এলে আবার পাঠান।',
            ),
            { code: 'email_not_verified' },
          );
        }
        const session = await api.session();
        if (!session?.user) {
          throw new ApiError(
            bilingual(
              'Firebase signed you in, but the LearnSphere server did not accept the session. Try again. If it keeps failing, the backend and the Firebase project may not match.',
              'Firebase সাইন ইন করেছে, কিন্তু LearnSphere সার্ভার সেশনটি গ্রহণ করেনি। আবার চেষ্টা করুন। বারবার ব্যর্থ হলে ব্যাকএন্ড ও Firebase প্রকল্প মিলছে না।',
            ),
            { code: 'session_not_established', status: 401 },
          );
        }
        await applySession(session);
        notify(bilingual(`Signed in as ${session.user?.email ?? email}.`, `${session.user?.email ?? email} হিসেবে সাইন ইন হয়েছে।`), 'success');
        return session.user;
      }
      const session = await api.login({ email, password });
      await applySession(session);
      notify(bilingual(`Signed in as ${session.user.email}.`, `${session.user.email} হিসেবে সাইন ইন হয়েছে।`), 'success');
      return session.user;
    },
    [applySession, assertIdentityProvider, firebaseActive, notify],
  );

  const registerAccount = useCallback(
    async (email, password, displayName) => {
      assertIdentityProvider();
      if (firebaseActive) {
        let result;
        try {
          result = await firebaseRegister(email, password, displayName);
        } catch (err) {
          throw new ApiError(firebaseErrorText(err, bilingual), { code: err?.code ?? 'firebase_error' });
        }
        // The account exists from this point on. A verification email that
        // could not be sent is a resend problem, never a failed sign-up:
        // reporting it as one leaves the person retrying a sign-up that can no
        // longer succeed.
        if (!result.verificationSent) {
          notify(
            bilingual(
              `Account created, but the verification email could not be sent: ${result.verificationError ?? 'unknown error'}. Use “Resend verification email”.`,
              `অ্যাকাউন্ট তৈরি হয়েছে, কিন্তু যাচাইকরণ ইমেইল পাঠানো যায়নি: ${result.verificationError ?? 'অজানা ত্রুটি'}। “যাচাইকরণ ইমেইল আবার পাঠান” ব্যবহার করুন।`,
            ),
            'warning',
            { timeoutMs: 16000 },
          );
        } else {
          notify(
            bilingual(
              `Account created. A verification link was sent to ${email}. Verify it, then sign in.`,
              `অ্যাকাউন্ট তৈরি হয়েছে। ${email} ঠিকানায় যাচাইকরণ লিংক পাঠানো হয়েছে। যাচাই করে সাইন ইন করুন।`,
            ),
            'success',
            { timeoutMs: 14000 },
          );
        }
        // No session yet: the address must be verified first, and the server
        // refuses a token whose email is unverified.
        return {
          needsVerification: true,
          email: result.email ?? email,
          verificationSent: result.verificationSent === true,
          verificationError: result.verificationError ?? null,
        };
      }
      const session = await api.register({ email, password, displayName });
      await applySession(session);
      notify(
        bilingual(
          'Account created. Your library is private to this account.',
          'অ্যাকাউন্ট তৈরি হয়েছে। আপনার লাইব্রেরি শুধু এই অ্যাকাউন্টের জন্য।',
        ),
        'success',
      );
      return session.user;
    },
    [applySession, assertIdentityProvider, firebaseActive, notify],
  );

  /**
   * Send the verification link again. The password is required because the
   * account holds no session until its address is verified.
   */
  const resendVerification = useCallback(async (email, password) => {
    try {
      return await firebaseResendVerification(email, password);
    } catch (err) {
      throw new ApiError(firebaseErrorText(err, bilingual), { code: err?.code ?? 'firebase_error' });
    }
  }, []);

  /** Re-read `emailVerified` after the person says they used the link. */
  const checkVerification = useCallback(async (email, password) => {
    try {
      return await firebaseCheckVerification(email, password);
    } catch (err) {
      throw new ApiError(firebaseErrorText(err, bilingual), { code: err?.code ?? 'firebase_error' });
    }
  }, []);

  const signOut = useCallback(async () => {
    // Leave no signed-in state behind in this tab, even when the server cannot
    // be reached: staying visually signed in after the Firebase session ended
    // made every later request fail with no way back to the form.
    if (firebaseActive) await firebaseSignOut().catch(() => {});
    let serverError = null;
    try {
      await api.logout();
    } catch (err) {
      serverError = err;
    }
    setAuth({ state: 'ready', mode: config?.auth?.mode ?? null, user: null, limitations: [] });
    setMaterials([]);
    setMaterialIndex(null);
    setMaterialsState('ready');
    notify(bilingual('Signed out. Your data stays in your account.', 'সাইন আউট হয়েছে। আপনার ডেটা অ্যাকাউন্টেই আছে।'), 'info');
    if (serverError) {
      notify(
        bilingual(
          'Signed out on this device, but the server could not be reached to close its copy of the session. Reload before signing in again.',
          'এই ডিভাইসে সাইন আউট হয়েছে, কিন্তু সার্ভারের সেশনটি বন্ধ করার জন্য সার্ভারে পৌঁছানো যায়নি। আবার সাইন ইন করার আগে পৃষ্ঠা আবার লোড করুন।',
        ),
        'warning',
      );
    }
  }, [config?.auth?.mode, firebaseActive, notify]);

  const setTheme = useCallback((next) => {
    setThemeState(persistTheme(next));
  }, []);

  const setLanguage = useCallback(
    (next) => {
      const applied = persistLanguage(next);
      setLanguageState(applied);
      // A signed-in learner's choice follows them to other devices. A failure
      // here must not undo the local choice, so it is reported and ignored.
      if (auth.user) {
        api.updateProfile({ language: applied }).catch(() => {
          notify(
            bilingual(
              'Language changed here, but could not be saved to your account.',
              'ভাষা এখানে বদলেছে, কিন্তু অ্যাকাউন্টে সংরক্ষণ করা যায়নি।',
            ),
            'warning',
          );
        });
      }
      return applied;
    },
    [auth.user, notify],
  );

  const updateProfile = useCallback(
    async (patch) => {
      const result = await api.updateProfile(patch);
      setAuth((current) =>
        current.user
          ? { ...current, user: { ...current.user, ...result.user, profile: result.user.profile } }
          : current,
      );
      return result.user;
    },
    [],
  );

  /**
   * Replace the password of the signed-in account. The server verifies the
   * current one, revokes the other sessions and returns a fresh session, which
   * `applySession` stores so this tab stays signed in.
   */
  const changePassword = useCallback(
    async (currentPassword, newPassword) => {
      const session = await api.changePassword({ currentPassword, newPassword });
      await applySession(session);
      notify(
        bilingual('Password updated. Other devices were signed out.', 'পাসওয়ার্ড আপডেট হয়েছে। অন্য ডিভাইসগুলো সাইন আউট হয়েছে।'),
        'success',
      );
      return session.user;
    },
    [applySession, notify],
  );

  const deleteAccount = useCallback(
    async (payload) => {
      const result = await api.deleteAccount(payload);
      setAuth({ state: 'ready', mode: config?.auth?.mode ?? null, user: null, limitations: [] });
      setMaterials([]);
      setMaterialIndex(null);
      setMaterialsState('ready');
      return result;
    },
    [config?.auth?.mode],
  );

  const setProfile = useCallback(
    (raw) => {
      const next = persistLearnerId(normaliseLearnerId(raw));
      setLearnerIdState(next);
      notify(bilingual(`Now studying as “${next}”.`, `এখন “${next}” হিসেবে পড়ছেন।`), 'success');
      return next;
    },
    [notify],
  );

  // Kept in step before children render, so the shared UI kit can show labels in
  // the active language without reading the provider itself.
  setActiveLanguage(language);
  const t = useMemo(() => createTranslator(language), [language]);

  const value = useMemo(
    () => ({
      learnerId,
      setProfile,
      auth,
      signIn,
      registerAccount,
      resendVerification,
      checkVerification,
      signOut,
      theme,
      setTheme,
      language,
      setLanguage,
      t,
      updateProfile,
      changePassword,
      deleteAccount,
      config,
      health,
      ai: config?.ai ?? null,
      publicLimits: config?.limits ?? null,
      materials,
      materialIndex,
      materialsState,
      refreshMaterials,
      bootState,
      bootError,
      bootAttempt,
      offlineData,
      bootRetryLimit: BOOT_RETRY_LIMIT,
      /**
       * Try again without throwing away anything already in the browser: the
       * library, the study profile and any typed question all survive.
       */
      reload: () => {
        bootController.current?.abort();
        const controller = new AbortController();
        bootController.current = controller;
        return boot(controller.signal).finally(() => {
          if (bootController.current === controller) bootController.current = null;
        });
      },
      toasts,
      notify,
      dismissToast,
    }),
    [
      learnerId,
      setProfile,
      auth,
      signIn,
      registerAccount,
      resendVerification,
      checkVerification,
      signOut,
      theme,
      setTheme,
      language,
      setLanguage,
      t,
      updateProfile,
      changePassword,
      deleteAccount,
      config,
      health,
      materials,
      materialIndex,
      materialsState,
      refreshMaterials,
      bootState,
      bootError,
      bootAttempt,
      offlineData,
      boot,
      toasts,
      notify,
      dismissToast,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp must be used inside <AppProvider>.');
  return context;
}

export default AppContext;

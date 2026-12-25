/**
 * Sign in, create account and password reset.
 *
 * One component, three routes. The forms talk to the real auth API: the server
 * hashes the password, sets an HttpOnly session cookie and returns the public
 * user shape. Nothing secret is written to localStorage; only the CSRF token,
 * which is not a credential on its own, is echoed from its cookie.
 */
import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../store/AppContext.jsx';
import { PublicChrome } from '../components/PublicChrome.jsx';
import { Icon } from '../components/Icons.jsx';
import { BrandLogo } from '../components/BrandLogo.jsx';
import { Alert, Button, Field } from '../components/ui.jsx';
import { navigate } from '../lib/router.jsx';
import { bilingual } from '../lib/i18n.js';
import { playSwipeSound } from '../lib/sound.js';
import { firebaseErrorText } from '../lib/firebaseMessages.js';
// `firebase.js` is already in the startup bundle (the session and the app shell
// both need it), so importing the reset call directly is what actually works:
// a dynamic import of a statically imported module cannot become its own chunk.
import { firebaseSendPasswordReset } from '../lib/firebase.js';
import {
  MIN_PASSWORD,
  confirmProblem,
  displayNameProblem,
  emailProblem,
  isValidEmail,
  passwordProblem,
  verificationNotice,
} from '../lib/authValidation.js';

function safeNext(raw) {
  if (!raw || typeof raw !== 'string') return null;
  // Only same-app hash paths: never an absolute or protocol-relative URL.
  if (!raw.startsWith('/') || raw.startsWith('//')) return null;
  return raw;
}

function PasswordInput({ id, value, onChange, autoComplete, creating = false, aria }) {
  const { t } = useApp();
  const [visible, setVisible] = useState(false);
  return (
    <div className="password-field">
      <input
        id={id}
        className="ls-input password-field__input"
        type={visible ? 'text' : 'password'}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        autoComplete={autoComplete}
        required
        minLength={creating ? MIN_PASSWORD : undefined}
        spellCheck="false"
        {...aria}
      />
      <button
        type="button"
        className="password-field__toggle"
        aria-label={visible ? t('auth.hidePassword') : t('auth.showPassword')}
        aria-pressed={visible}
        onClick={() => setVisible((open) => !open)}
      >
        <Icon name={visible ? 'eyeOff' : 'eye'} size={17} />
      </button>
    </div>
  );
}

function AuthError({ error, title }) {
  if (!error) return null;
  return (
    <Alert tone="error" title={title}>
      <p>{error.message}</p>
      {error.fields?.length ? (
        <ul className="ls-list ls-list--compact">
          {error.fields.map((field) => (
            <li key={`${field.path}-${field.message}`}>
              <strong>{field.path}</strong>: {field.message}
            </li>
          ))}
        </ul>
      ) : null}
    </Alert>
  );
}

/**
 * What an unverified account can do: send the link again, or re-read the
 * verification state after the person used it from their inbox. Both need the
 * password typed into the form, because an unverified account deliberately
 * holds no session to act with.
 */
function VerificationActions({ email, password, tone = 'warning', title, body, showLoginLink = false }) {
  const { t, resendVerification, checkVerification, notify } = useApp();
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);
  const canAct = Boolean(email) && Boolean(password) && !busy;

  async function resend() {
    setBusy('resend');
    setError(null);
    setMessage(null);
    try {
      const result = await resendVerification(email, password);
      if (result?.alreadyVerified) {
        setMessage(t('auth.verifiedNow'));
        notify(t('auth.verifiedNow'), 'success');
      } else {
        setMessage(t('auth.resent', { email }));
      }
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  }

  async function check() {
    setBusy('check');
    setError(null);
    setMessage(null);
    try {
      const result = await checkVerification(email, password);
      setMessage(result?.emailVerified ? t('auth.verifiedNow') : t('auth.notVerifiedYet'));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <Alert tone={tone} title={title}>
        <p>{body}</p>
        <p className="muted-xs">{t('auth.verificationSpam')}</p>
      </Alert>

      <AuthError error={error} title={t('auth.verifyPendingTitle')} />
      {message ? (
        <Alert tone="info">
          <p>{message}</p>
        </Alert>
      ) : null}

      <Button variant="secondary" icon="mail" loading={busy === 'resend'} disabled={!canAct} onClick={resend}>
        {busy === 'resend' ? t('auth.resending') : t('auth.resendVerification')}
      </Button>
      <Button variant="secondary" icon="check" loading={busy === 'check'} disabled={!canAct} onClick={check}>
        {busy === 'check' ? t('auth.checking') : t('auth.checkVerified')}
      </Button>
      {showLoginLink ? (
        <p className="muted-xs">
          <a href="#/login">{t('auth.signIn')}</a>
        </p>
      ) : null}
    </>
  );
}

function LoginForm({ next, verified = false, onSwitch }) {
  const { t, signIn } = useApp();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [unverified, setUnverified] = useState(false);
  const emailError = emailProblem(email);
  const emailValid = isValidEmail(email);
  const canSubmit = emailValid && password.length > 0 && !busy;

  async function submit(event) {
    event.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    setUnverified(false);
    try {
      await signIn(email.trim(), password);
      navigate(next ?? '/dashboard');
    } catch (err) {
      // An unverified address is not a failed password: offer the resend path.
      setUnverified(err?.code === 'email_not_verified');
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="auth__form" onSubmit={submit} noValidate>
      {verified ? (
        <Alert tone="success" title={t('auth.verifiedTitle')}>
          <p>{t('auth.verifiedBody')}</p>
        </Alert>
      ) : null}

      <AuthError error={error} title={t('auth.loginFailed')} />

      {unverified ? (
        <VerificationActions
          email={email.trim()}
          password={password}
          title={t('auth.verifyPendingTitle')}
          body={t('auth.verifyPendingBody', { email: email.trim() })}
        />
      ) : null}

      <Field label={t('auth.email')} hint={t('auth.emailHint')} error={email.length > 0 && emailError ? t(emailError) : null}>
        {({ id, ...aria }) => (
          <input
            id={id}
            className="ls-input"
            type="email"
            inputMode="email"
            autoComplete="email"
            autoFocus
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            aria-invalid={email.length > 0 && !emailValid ? 'true' : undefined}
            {...aria}
          />
        )}
      </Field>

      <Field label={t('auth.password')}>
        {({ id, ...aria }) => (
          <PasswordInput
            id={id}
            value={password}
            onChange={setPassword}
            autoComplete="current-password"
            aria={aria}
          />
        )}
      </Field>

      <Button type="submit" icon="lock" loading={busy} disabled={!canSubmit}>
        {busy ? t('auth.working') : t('auth.signIn')}
      </Button>

      <div className="auth__links">
        <a href="#/reset">{t('auth.forgot')}</a>
        <span>
          {t('auth.noAccount')}{' '}
          <a
            href={`#/signup${next ? `?next=${encodeURIComponent(next)}` : ''}`}
            onClick={() => onSwitch?.('signup')}
          >
            {t('welcome.ctaSignup')}
          </a>
        </span>
      </div>
    </form>
  );
}

function SignupForm({ next, onSwitch }) {
  const { t, registerAccount, config } = useApp();
  const invitationOnly = config?.auth?.invitationOnly !== false;
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  // Set once the account exists: the form is then replaced by the verification
  // screen, which is the only thing this account may do until it is verified.
  const [pending, setPending] = useState(null);

  const [showErrors, setShowErrors] = useState(false);
  const emailValid = isValidEmail(email);
  const nameError = displayNameProblem(displayName);
  const emailError = emailProblem(email);
  const passwordError = passwordProblem(password);
  const confirmError = confirmProblem(password, confirm);
  const canSubmit = !nameError && !emailError && !passwordError && !confirmError && !busy;

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    if (!canSubmit) {
      setShowErrors(true);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await registerAccount(email.trim(), password, displayName.trim() || undefined);
      // A Firebase sign-up has no session yet: the email must be verified
      // first, so the form is replaced by the verification screen. A send that
      // failed is shown there too, with the resend action.
      if (result?.needsVerification) {
        setPending({
          email: result.email ?? email.trim(),
          password,
          sent: result.verificationSent !== false,
          error: result.verificationError ?? null,
        });
        return;
      }
      navigate(next ?? '/onboarding');
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  if (pending) {
    return (
      <div className="auth__form">
        <VerificationActions
          email={pending.email}
          password={pending.password}
          tone={pending.sent ? 'success' : 'warning'}
          showLoginLink
          title={pending.sent ? t('auth.verifyTitle') : t('auth.verifyFailedTitle')}
          body={
            pending.sent
              ? t('auth.verifyBody', { email: pending.email })
              : t('auth.verifyFailedBody', { email: pending.email, error: pending.error ?? '' })
          }
        />
      </div>
    );
  }

  return (
    <form className="auth__form" onSubmit={submit} noValidate>
      <AuthError error={error} title={t('auth.signupFailed')} />
      {error?.code === 'auth/email-already-in-use' ? (
        <p className="auth__links">
          <a href="#/login" onClick={() => onSwitch?.('login')}>
            {t('auth.alreadyRegistered')}
          </a>
        </p>
      ) : null}

      {invitationOnly ? (
        <Alert tone="info" title={t('auth.inviteOnlyTitle')}>
          <p>{t('auth.inviteOnlyBody')}</p>
        </Alert>
      ) : null}

      <Field
        label={t('auth.displayName')}
        hint={t('auth.displayNameHint')}
        error={(showErrors || displayName.length > 0) && nameError ? t(nameError) : null}
      >
        {({ id, ...aria }) => (
          <input
            id={id}
            className="ls-input"
            type="text"
            autoComplete="nickname"
            required
            maxLength={60}
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            {...aria}
          />
        )}
      </Field>

      <Field label={t('auth.email')} hint={t('auth.emailHint')} error={(showErrors || email.length > 0) && emailError ? t(emailError) : null}>
        {({ id, ...aria }) => (
          <input
            id={id}
            className="ls-input"
            type="email"
            inputMode="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            aria-invalid={email.length > 0 && !emailValid ? 'true' : undefined}
            {...aria}
          />
        )}
      </Field>

      <Field
        label={t('auth.password')}
        hint={t('auth.passwordRules', { min: MIN_PASSWORD })}
        error={(showErrors || password.length > 0) && passwordError ? t(passwordError, { min: MIN_PASSWORD }) : null}
      >
        {({ id, ...aria }) => (
          <PasswordInput
            id={id}
            value={password}
            onChange={setPassword}
            autoComplete="new-password"
            creating
            aria={aria}
          />
        )}
      </Field>

      <Field
        label={t('auth.confirmPassword')}
        error={(showErrors || confirm.length > 0) && confirmError ? t(confirmError, { min: MIN_PASSWORD }) : null}
      >
        {({ id, ...aria }) => (
          <PasswordInput
            id={id}
            value={confirm}
            onChange={setConfirm}
            autoComplete="new-password"
            creating
            aria={confirmError && (showErrors || confirm.length > 0) ? { 'aria-invalid': 'true' } : aria}
          />
        )}
      </Field>

      {/* Kept enabled when a field is invalid: the click then shows every
          message, including a missing name, instead of a dead button. */}
      <Button type="submit" icon="user" loading={busy} disabled={busy}>
        {busy ? t('auth.working') : t('auth.createAccount')}
      </Button>

      <div className="auth__links">
        <span>
          {t('auth.haveAccount')}{' '}
          <a
            href={`#/login${next ? `?next=${encodeURIComponent(next)}` : ''}`}
            onClick={() => onSwitch?.('login')}
          >
            {t('auth.signIn')}
          </a>
        </span>
      </div>
    </form>
  );
}

function ResetForm() {
  const { t, config } = useApp();
  const [email, setEmail] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState(null);
  const firebase = config?.auth?.provider === 'firebase';
  const emailValid = isValidEmail(email);

  async function send(event) {
    event.preventDefault();
    if (!emailValid || sending) return;
    setSending(true);
    setError(null);
    try {
      if (!firebase) {
        setError({ message: t('reset.unavailable') });
        return;
      }
      try {
        await firebaseSendPasswordReset(email.trim());
        setSent(true);
      } catch (err) {
        setError({ message: firebaseErrorText(err, bilingual) });
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="auth__form">
      <AuthError error={error} title={t('reset.title')} />

      {sent ? (
        <Alert tone="success" title={t('reset.emailSentTitle')}>
          <p>{t('reset.emailSentBody', { email: email.trim() })}</p>
          <p>
            <a href="#/login">{t('reset.backToLogin')}</a>
          </p>
        </Alert>
      ) : (
        <>
          <Alert tone="info" title={t('reset.emailTitle')}>
            <p>{t('reset.emailBody')}</p>
          </Alert>

          <form className="auth__form" onSubmit={send} noValidate>
            <Field
              label={t('auth.email')}
              hint={t('auth.emailHint')}
              error={email.length > 0 && !emailValid ? t('auth.emailInvalid') : null}
            >
              {({ id, ...aria }) => (
                <input
                  id={id}
                  className="ls-input"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  autoFocus
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  {...aria}
                />
              )}
            </Field>
            <Button type="submit" variant="secondary" icon="mail" loading={sending} disabled={!emailValid}>
              {sending ? t('reset.requesting') : t('reset.request')}
            </Button>
          </form>
        </>
      )}

      <div className="auth__links">
        <a href="#/login">{t('reset.backToLogin')}</a>
      </div>
    </div>
  );
}

export default function AuthPage({ route }) {
  const { t, config } = useApp();
  const view = route?.path === '/signup' ? 'signup' : route?.path === '/reset' ? 'reset' : 'login';
  const next = useMemo(() => safeNext(route?.params?.get?.('next')), [route]);
  // Firebase sends the browser back here after the verification link is used.
  const verified = verificationNotice(route?.params) === 'verified';
  const [announce, setAnnounce] = useState('');
  const splitView = view === 'login' || view === 'signup';

  // Route changes should be announced and the page title kept in sync.
  useEffect(() => {
    const title = view === 'signup' ? t('auth.signupTitle') : view === 'reset' ? t('reset.title') : t('auth.loginTitle');
    document.title = `${title} · LearnSphere AI`;
    setAnnounce(title);
  }, [view, t]);

  function handleSwitch(target) {
    if (target !== view) playSwipeSound(target === 'signup' ? 'left' : 'right');
  }

  if (!splitView) {
    return (
      <PublicChrome>
        <div className="auth">
          <div className="auth__panel">
            <div className="auth__brand">
              <BrandLogo size={46} />
              <div>
                <h1>{t('reset.title')}</h1>
                <p>{t('reset.lead')}</p>
              </div>
            </div>

            <p className="visually-hidden" role="status" aria-live="polite">
              {announce}
            </p>

            <ResetForm />

            <p className="auth__note muted-xs">
              <Icon name="shield" size={14} /> {t('auth.sessionNote')}
            </p>
          </div>
        </div>
      </PublicChrome>
    );
  }

  const showcaseTitle = view === 'signup' ? t('auth.signupTitle') : t('auth.loginTitle');
  const paneTitle = view === 'signup' ? t('welcome.ctaSignup') : t('auth.signIn');
  const paneLead = view === 'signup' ? t('auth.signupLead') : t('auth.loginLead');
  const showcasePoints =
    view === 'signup'
      ? [t('welcome.f3t'), t('welcome.f4t')]
      : [t('welcome.f1t'), t('welcome.f2t')];

  return (
    <PublicChrome>
      <div className="auth auth--split">
        <div className={`auth-card auth-card--${view}`} data-auth-view={view}>
          <aside className="auth-showcase" aria-hidden="true">
            <div className="auth-showcase__inner">
              <div className="auth-showcase__copy" key={view}>
                <p className="auth-showcase__kicker">{t('shell.brandSub')}</p>
                <p className="auth-showcase__title">{showcaseTitle}</p>
              </div>
              <ul className="auth-showcase__points">
                {showcasePoints.map((point) => (
                  <li key={point}>
                    <Icon name="check" size={14} />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            </div>
          </aside>

          <section className={`auth-pane auth-pane--${view}`} key={view}>
            <div className="auth-pane__brand">
              <BrandLogo size={32} />
              <span>
                LearnSphere <strong>AI</strong>
              </span>
            </div>
            <h1>{paneTitle}</h1>
            <p className="auth-pane__lead">{paneLead}</p>

            <p className="visually-hidden" role="status" aria-live="polite">
              {announce}
            </p>

            {view === 'login' ? (
              <LoginForm next={next} verified={verified} onSwitch={handleSwitch} />
            ) : (
              <SignupForm next={next} onSwitch={handleSwitch} />
            )}

            <p className="auth__note muted-xs">
              <Icon name="shield" size={14} /> {t('auth.sessionNote')}
            </p>
          </section>
        </div>
      </div>
    </PublicChrome>
  );
}

export { PasswordInput, MIN_PASSWORD };

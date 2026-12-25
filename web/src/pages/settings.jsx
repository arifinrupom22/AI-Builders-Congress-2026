/**
 * Settings — configuration the student can actually see and change.
 *
 * The AI section states plainly whether a real model is in use, what the
 * provider's data policy is, and which environment variables are missing. The
 * API key itself is server-side only and is never sent to the browser, so it
 * cannot be displayed here even accidentally.
 */
import { useEffect, useState } from 'react';
import { useApp } from '../store/AppContext.jsx';
import { Icon } from '../components/Icons.jsx';
import { Alert, Badge, Button, Card, ErrorPanel, Field, LoadingPanel, StatTile } from '../components/ui.jsx';
import { PreferencesControls } from '../components/PublicChrome.jsx';
import { EducationFields, EMPTY_EDUCATION } from '../components/EducationFields.jsx';
import { api } from '../lib/api.js';
import { downloadDataPdf } from '../lib/dataPdf.js';
import { sendFeedbackToWeb3Forms, web3FormsAccessKey } from '../lib/web3forms.js';
import { formatBytes, formatNumber, pluralise } from '../lib/format.js';

const PROVIDER_IDS = ['none', 'groq', 'gemini', 'openrouter', 'mistral', 'cloudflare', 'custom'];

const ENV_SNIPPET = `# learnsphere-ai/.env
LEARNSPHERE_AI_PROVIDER=groq
LEARNSPHERE_AI_API_KEY=your-key-here
# optional: LEARNSPHERE_AI_MODEL=openai/gpt-oss-20b`;

function StudyProfileCard() {
  const { learnerId, setProfile, notify, language } = useApp();
  const bn = language === 'bn';
  const [draft, setDraft] = useState(learnerId);

  useEffect(() => {
    setDraft(learnerId);
  }, [learnerId]);

  const valid = /^[A-Za-z0-9_-]{1,64}$/.test(draft.trim());

  return (
    <Card
      title={bn ? 'পড়ার প্রোফাইল' : 'Study profile'}
      subtitle={bn ? 'এই মেশিনে আলাদা লাইব্রেরি পাশাপাশি রাখে।' : 'Keeps separate libraries side by side on this machine.'}
    >
      <Field
        label={bn ? 'প্রোফাইল আইডি' : 'Profile id'}
        hint={
          bn
            ? 'অক্ষর, সংখ্যা, ড্যাশ ও আন্ডারস্কোর। প্রোফাইল বদলালে কোন উপকরণ, সেশন ও কুইজ দেখবেন সেটিও বদলায়।'
            : 'Letters, numbers, dash and underscore. Switching profile switches which materials, sessions and quizzes you see.'
        }
        error={
          valid
            ? null
            : bn
              ? '১–৬৪ অক্ষর ব্যবহার করুন: শুধু অক্ষর, সংখ্যা, ড্যাশ বা আন্ডারস্কোর।'
              : 'Use 1–64 characters: letters, numbers, dash or underscore only.'
        }
      >
        {({ id, ...aria }) => (
          <input
            id={id}
            className="ls-input"
            type="text"
            value={draft}
            maxLength={64}
            onChange={(e) => setDraft(e.target.value)}
            {...aria}
          />
        )}
      </Field>
      <div className="row-actions">
        <Button
          icon="check"
          disabled={!valid || draft.trim() === learnerId}
          onClick={() => {
            setProfile(draft);
            notify(
              bn ? `“${draft.trim()}” প্রোফাইলে যাওয়া হয়েছে।` : `Switched to profile “${draft.trim()}”.`,
              'success',
            );
          }}
        >
          {bn ? 'প্রোফাইল বদলান' : 'Switch profile'}
        </Button>
        <span className="muted-xs">
          {bn ? `বর্তমান প্রোফাইল: ${learnerId}` : `Current profile: ${learnerId}`}
        </span>
      </div>

      <Alert tone="warning" title={bn ? 'এটি authentication নয়' : 'This is not authentication'}>
        <p>
          {bn ? 'প্রোফাইল আইডি এই ব্রাউজারই ঠিক করে, আর শুধু সার্ভার কোন সারি পড়বে ও লিখবে তা নির্ধারণে ব্যবহার হয়। সার্ভারে পৌঁছাতে পারে এমন অন্য কারোর থেকে এটি ডেটা রক্ষা করে না। এই ডিপ্লয়মেন্ট ' : 'The profile id is asserted by this browser and used only to scope which rows the server reads and writes. It does not protect data from anyone else who can reach the server. This deployment runs with '}
          <code className="md-code">AUTH_MODE=local</code>
          {bn ? ' দিয়ে চলে; সার্ভার-যাচাইকৃত অ্যাকাউন্ট চাইলে ' : '; set '}
          <code className="md-code">AUTH_MODE=required</code>
          {bn ? ' সেট করুন।' : ' to require server-verified accounts instead.'}
        </p>
      </Alert>
    </Card>
  );
}

/** Shown when the server verifies identity (account mode or a signed-in Firebase account). */
function AccountCard() {
  const { auth, config, signOut, notify, language } = useApp();
  const bn = language === 'bn';
  const [busy, setBusy] = useState(false);
  const user = auth?.user;
  if (!user) return null;

  return (
    <Card
      title={bn ? 'অ্যাকাউন্ট' : 'Account'}
      subtitle={
        bn
          ? 'নথি, কুইজ, সেশন, ফ্ল্যাশকার্ড ও পরিকল্পনা এই যাচাইকৃত অ্যাকাউন্টের আওতায় থাকে।'
          : 'Documents, quizzes, sessions, flashcards and plans are scoped to this verified account.'
      }
    >
      <div className="kv-grid kv-grid--three">
        <div className="kv">
          <span className="kv__k">{bn ? 'ইমেইল' : 'Email'}</span>
          <span className="kv__v">{user.email}</span>
        </div>
        <div className="kv">
          <span className="kv__k">{bn ? 'প্রদর্শিত নাম' : 'Display name'}</span>
          <span className="kv__v">{user.displayName || '—'}</span>
        </div>
        <div className="kv">
          <span className="kv__k">{bn ? 'পরিচয়' : 'Identity'}</span>
          <span className="kv__v">
            <Badge tone="success" icon="shield">
              {bn ? 'সার্ভার-যাচাইকৃত সেশন' : 'Server-verified session'}
            </Badge>
          </span>
        </div>
      </div>
      <div className="row-actions">
        <Button
          variant="ghost"
          icon="user"
          loading={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await signOut();
            } catch (err) {
              notify(err.message ?? (bn ? 'সাইন আউট করা যায়নি।' : 'Could not sign out.'), 'error');
            } finally {
              setBusy(false);
            }
          }}
        >
          {bn ? 'সাইন আউট' : 'Sign out'}
        </Button>
        <span className="muted-xs">
          {config?.auth?.provider === 'firebase'
            ? bn
              ? 'Firebase প্রতিটি অনুরোধে পরিচয় যাচাই করে। সাইন আউট করলে এই ডিভাইসের সেশন মুছে যায়।'
              : 'Firebase verifies your identity on every request. Signing out clears the session on this device.'
            : bn
              ? 'সেশন কুকি HttpOnly ও SameSite=Lax। সাইন আউট করলে সার্ভারের সেশন মুছে যায়।'
              : 'The session cookie is HttpOnly and SameSite=Lax. Signing out deletes the session on the server.'}
        </span>
      </div>
    </Card>
  );
}

function PreferencesCard() {
  const { t } = useApp();
  return (
    <Card title={t('settings.appearance')} subtitle={t('settings.appearanceHint')}>
      <PreferencesControls />
    </Card>
  );
}

/** Study preferences stored on the verified account. */
function ProfileDetailsCard() {
  const { auth, updateProfile, notify, t } = useApp();
  const profile = auth?.user?.profile ?? {};
  // The class lives on the learning profile (EducationFields) only. This card
  // keeps the account preferences that the app still uses.
  const [subjects, setSubjects] = useState((profile.subjects ?? []).join(', '));
  const [examDate, setExamDate] = useState(profile.examDate ?? '');
  const [minutes, setMinutes] = useState(profile.minutesPerDay ?? '');
  const [days, setDays] = useState(profile.daysPerWeek ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  if (!auth?.user) return null;

  async function save(patch) {
    setBusy(true);
    setError(null);
    try {
      await updateProfile(patch);
      notify('Study profile saved.', 'success');
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title={t('settings.profile')} subtitle={`${auth.user.email} · ${auth.user.displayName}`}>
      {error ? <ErrorPanel error={error} title="Could not save" /> : null}
      <div className="settings-grid">
        <Field label={t('onboard.subjects')} hint={t('onboard.subjectsHint')}>
          {({ id, ...aria }) => (
            <input id={id} className="ls-input" type="text" value={subjects} onChange={(event) => setSubjects(event.target.value)} {...aria} />
          )}
        </Field>
        <Field label={t('onboard.examDate')} hint={t('onboard.examDateHint')}>
          {({ id, ...aria }) => (
            <input id={id} className="ls-input" type="date" value={examDate} onChange={(event) => setExamDate(event.target.value)} {...aria} />
          )}
        </Field>
        <Field label={t('onboard.minutes')}>
          {({ id, ...aria }) => (
            <input id={id} className="ls-input" type="number" min={5} max={600} step={5} value={minutes} onChange={(event) => setMinutes(event.target.value)} {...aria} />
          )}
        </Field>
        <Field label={t('onboard.days')}>
          {({ id, ...aria }) => (
            <input id={id} className="ls-input" type="number" min={1} max={7} value={days} onChange={(event) => setDays(event.target.value)} {...aria} />
          )}
        </Field>
      </div>
      <div className="row-actions">
        <Button
          icon="check"
          loading={busy}
          onClick={() =>
            save({
              subjects: subjects.split(',').map((s) => s.trim()).filter(Boolean),
              examDate: examDate || null,
              minutesPerDay: minutes ? Number(minutes) : null,
              daysPerWeek: days ? Number(days) : null,
            })
          }
        >
          {busy ? t('common.saving') : t('common.save')}
        </Button>
      </div>
    </Card>
  );
}

/**
 * Phase 4 learning profile. It pre-fills plans and practice defaults; it never
 * alters recorded evidence. Until it is saved, the account profile supplies
 * starting values so the form is not blank for an existing learner.
 */
function LearningProfileCard() {
  const { auth, notify, language } = useApp();
  const account = auth?.user?.profile ?? {};
  const [subjects, setSubjects] = useState('');
  const [goals, setGoals] = useState('');
  const [examDate, setExamDate] = useState('');
  const [minutes, setMinutes] = useState('');
  const [days, setDays] = useState('');
  const [practiceLanguage, setPracticeLanguage] = useState('auto');
  const [education, setEducation] = useState(EMPTY_EDUCATION);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let alive = true;
    api
      .learningProfile()
      .then(({ profile }) => {
        if (!alive) return;
        setSubjects((profile.subjects?.length ? profile.subjects : account.subjects ?? []).join(', '));
        setGoals(profile.goals ?? '');
        setExamDate(profile.examDate ?? account.examDate ?? '');
        setMinutes(String(profile.minutesPerDay ?? account.minutesPerDay ?? 40));
        setDays(String(profile.daysPerWeek ?? account.daysPerWeek ?? 5));
        setPracticeLanguage(profile.language ?? 'auto');
        setEducation({ ...EMPTY_EDUCATION, ...(profile.education ?? {}) });
        setLoaded(true);
      })
      .catch((err) => {
        if (alive) setError(err);
      });
    return () => {
      alive = false;
    };
  }, [account.subjects, account.examDate, account.minutesPerDay, account.daysPerWeek]);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api.saveLearningProfile({
        subjects: subjects.split(',').map((subject) => subject.trim()).filter(Boolean),
        goals,
        examDate: examDate || null,
        minutesPerDay: Number(minutes) || 40,
        daysPerWeek: Number(days) || 5,
        language: practiceLanguage,
        education,
      });
      notify('Learning profile saved. Plans, practice and answers can use these defaults.', 'success');
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card
      title="Learning profile"
      subtitle="Your education level, subjects, goal, exam date and study preferences. The level adapts explanations and examples; it never changes quiz or review evidence."
    >
      {error ? <ErrorPanel error={error} title="Could not load or save the learning profile" /> : null}
      {!loaded && !error ? <LoadingPanel label="Loading your learning profile" rows={2} /> : null}
      <EducationFields value={education} onChange={setEducation} language={language} />
      <div className="settings-grid">
        <Field label="Subjects" hint="Comma separated, up to 12.">
          {({ id, ...aria }) => (
            <input id={id} className="ls-input" value={subjects} onChange={(event) => setSubjects(event.target.value)} {...aria} />
          )}
        </Field>
        <Field label="Exam date">
          {({ id, ...aria }) => (
            <input id={id} type="date" className="ls-input" value={examDate} onChange={(event) => setExamDate(event.target.value)} {...aria} />
          )}
        </Field>
        <Field label="Minutes per study day">
          {({ id, ...aria }) => (
            <input id={id} type="number" min={10} max={240} step={5} className="ls-input" value={minutes} onChange={(event) => setMinutes(event.target.value)} {...aria} />
          )}
        </Field>
        <Field label="Study days per week">
          {({ id, ...aria }) => (
            <input id={id} type="number" min={1} max={7} className="ls-input" value={days} onChange={(event) => setDays(event.target.value)} {...aria} />
          )}
        </Field>
        <Field label="Practice language">
          {({ id, ...aria }) => (
            <select id={id} className="ls-input" value={practiceLanguage} onChange={(event) => setPracticeLanguage(event.target.value)} {...aria}>
              <option value="auto">Follow the material</option>
              <option value="en">English</option>
              <option value="bn">বাংলা (Bangla)</option>
            </select>
          )}
        </Field>
        <Field label="Learning goal" hint="Optional. Describe what you are preparing for.">
          {({ id, ...aria }) => (
            <textarea id={id} className="ls-input" rows={2} maxLength={600} value={goals} onChange={(event) => setGoals(event.target.value)} {...aria} />
          )}
        </Field>
      </div>
      <div className="row-actions">
        <Button icon="check" loading={busy} onClick={save} disabled={!loaded}>
          Save learning profile
        </Button>
      </div>
    </Card>
  );
}

/** Export and deletion, available in every mode. */
function DataRightsCard() {
  const { auth, deleteAccount, notify, t, language } = useApp();
  const account = Boolean(auth?.user);
  const [exporting, setExporting] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function download() {
    setExporting(true);
    setError(null);
    try {
      const data = await api.exportAccount();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `learnsphere-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      notify('Export downloaded.', 'success');
    } catch (err) {
      setError(err);
    } finally {
      setExporting(false);
    }
  }

  async function downloadPdf() {
    setExportingPdf(true);
    setError(null);
    try {
      const data = await api.exportAccount();
      await downloadDataPdf(data, { language });
      notify(language === 'bn' ? 'PDF ডাউনলোড হয়েছে।' : 'PDF export downloaded.', 'success');
    } catch (err) {
      setError(err);
    } finally {
      setExportingPdf(false);
    }
  }

  async function remove() {
    const ready = account ? password.length > 0 : confirmText === 'DELETE';
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      await deleteAccount(account ? { password } : { confirm: 'DELETE' });
      notify(t('settings.deleted'), 'success');
      window.location.hash = '#/login';
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Export and deletion" subtitle={t('settings.deleteHint')}>
      {error ? <ErrorPanel error={error} title="Could not complete that request" /> : null}

      <div className="stack">
        <div>
          <h3 className="subhead">{t('settings.export')}</h3>
          <p className="muted">{t('settings.exportHint')}</p>
          <div className="row-actions">
            <Button
              variant="secondary"
              icon="download"
              loading={exporting}
              disabled={exportingPdf}
              onClick={download}
            >
              {t('settings.exportButton')}
            </Button>
            <Button
              variant="secondary"
              icon="download"
              loading={exportingPdf}
              disabled={exporting}
              onClick={downloadPdf}
            >
              {t('settings.exportPdfButton')}
            </Button>
          </div>
          <p className="muted-xs">{t('settings.exportPdfHint')}</p>
        </div>

        <hr className="auth__divider" />

        <div>
          <h3 className="subhead">{t('settings.deleteTitle')}</h3>
          {account ? (
            <Field label={t('settings.deletePassword')} hint="Your password is checked on the server before anything is removed.">
              {({ id, ...aria }) => (
                <input
                  id={id}
                  className="ls-input"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  {...aria}
                />
              )}
            </Field>
          ) : (
            <Field label={t('settings.deleteConfirm')}>
              {({ id, ...aria }) => (
                <input
                  id={id}
                  className="ls-input"
                  type="text"
                  value={confirmText}
                  onChange={(event) => setConfirmText(event.target.value)}
                  {...aria}
                />
              )}
            </Field>
          )}
          <div className="row-actions">
            <Button
              variant="ghost"
              icon="trash"
              loading={busy}
              disabled={account ? password.length === 0 : confirmText !== 'DELETE'}
              onClick={remove}
            >
              {t('settings.deleteButton')}
            </Button>
          </div>
        </div>
      </div>
    </Card>
  );
}

function PlanCard() {
  const { language } = useApp();
  const bn = language === 'bn';
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    api
      .entitlements()
      .then((result) => {
        if (live) setData(result);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, []);

  if (failed || !data?.plan) return null;
  const { plan, usage, quota } = data;
  const percent = quota.limit > 0 ? Math.min(100, Math.round((quota.used / quota.limit) * 100)) : 0;

  return (
    <Card
      title={bn ? 'প্ল্যান ও মাসিক ব্যবহার' : 'Plan and monthly usage'}
      subtitle={
        bn
          ? 'সার্ভার আপনার এই মাসের ব্যবহার গুনে সীমা প্রয়োগ করে।'
          : 'Counted by the server from your stored questions for the current UTC calendar month.'
      }
    >
      <div className="kv-grid kv-grid--three">
        <div className="kv">
          <span className="kv__k">{bn ? 'প্ল্যান' : 'Plan'}</span>
          <span className="kv__v">{plan.name}</span>
        </div>
        <div className="kv">
          <span className="kv__k">{bn ? 'এআই প্রশ্ন (এই মাস)' : 'AI questions (this month)'}</span>
          <span className="kv__v">
            {formatNumber(quota.used)} / {formatNumber(quota.limit)} ({percent}%)
          </span>
        </div>
        <div className="kv">
          <span className="kv__k">{bn ? 'সীমা রিসেট' : 'Quota resets'}</span>
          <span className="kv__v">{String(quota.resetAt).slice(0, 10)}</span>
        </div>
        <div className="kv">
          <span className="kv__k">{bn ? 'নথি' : 'Documents'}</span>
          <span className="kv__v">
            {formatNumber(usage.documents)} / {formatNumber(plan.limits.maxDocuments)}
          </span>
        </div>
      </div>
      {quota.warning && quota.remaining > 0 ? (
        <Alert tone="warning" title={bn ? 'মাসিক সীমার কাছাকাছি' : 'Approaching this month\u2019s limit'}>
          {bn
            ? `এই মাসে আর ${formatNumber(quota.remaining)}টি এআই প্রশ্ন বাকি আছে।`
            : `${formatNumber(quota.remaining)} AI Teacher question(s) remain this month.`}
        </Alert>
      ) : null}
      {quota.remaining === 0 ? (
        <Alert tone="warning" title={bn ? 'এই মাসের সীমা পূর্ণ' : 'Monthly limit reached'}>
          {bn
            ? `আপনি ${formatNumber(quota.limit)}টি প্রশ্নের সীমা শেষ করেছেন। ${String(quota.resetAt).slice(0, 10)} তারিখে সীমা রিসেট হবে।`
            : `You have used all ${formatNumber(quota.limit)} questions on the ${plan.name} plan. The quota resets on ${String(quota.resetAt).slice(0, 10)}.`}
        </Alert>
      ) : null}
      <p className="page__note">
        {bn
          ? 'আপগ্রেড ও পেমেন্ট এখনো চালু হয়নি; ফ্রি প্ল্যানের সব ফিচার আগের মতোই আছে। পিলট প্ল্যান শুধু অ্যাডমিন সার্ভার সেটিংস দিয়ে দেওয়া যায়।'
          : 'Billing and paid plans are not implemented in this build; every existing feature stays available on the Free plan. Pilot plans can only be assigned by the administrator through server environment settings.'}
      </p>
    </Card>
  );
}

const FEEDBACK_EMPTY = {
  role: '',
  device: '',
  uploadWorked: 'not_tested',
  groundedAnswer: 'not_tested',
  citationOpened: 'not_tested',
  banglaWorked: 'not_tested',
  refusalHonest: 'not_tested',
  quizPersisted: 'not_tested',
  mobileUsable: 'not_tested',
  timeToFirstAnswerSec: '',
  wouldUseAgain: 'not_answered',
  topComplaint: '',
};

const TESTED_FIELDS = [
  ['uploadWorked', 'Upload worked', 'আপলোড হয়েছে', false],
  ['groundedAnswer', 'Grounded answer correct', 'উপকরণভিত্তিক উত্তর ঠিক ছিল', true],
  ['citationOpened', 'Citation opened the right page', 'সাইটেশন সঠিক পৃষ্ঠা খুলেছে', false],
  ['banglaWorked', 'Bangla or Banglish worked', 'বাংলা বা Banglish কাজ করেছে', true],
  ['refusalHonest', 'Unsupported question refused honestly', 'উপকরণে না থাকা প্রশ্ন সৎভাবে ফিরিয়ে দেওয়া হয়েছে', false],
  ['quizPersisted', 'Quiz survived a reload', 'রিলোডের পরও কুইজ ছিল', false],
  ['mobileUsable', 'Mobile layout usable', 'মোবাইল লেআউট ব্যবহারযোগ্য', false],
];

/** Real user feedback form; optional, never pre-filled with invented answers. */
function FeedbackCard() {
  const { auth, learnerId, notify, language } = useApp();
  const bn = language === 'bn';
  const [form, setForm] = useState(FEEDBACK_EMPTY);
  const [busy, setBusy] = useState(false);
  const [savedDelivery, setSavedDelivery] = useState(null);
  const set = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  const hasAnswer =
    form.topComplaint.trim() !== '' || TESTED_FIELDS.some(([key]) => form[key] !== 'not_tested') || form.wouldUseAgain !== 'not_answered';

  async function submit() {
    setBusy(true);
    setSavedDelivery(null);
    try {
      const payload = {
        ...form,
        timeToFirstAnswerSec: form.timeToFirstAnswerSec === '' ? null : Number(form.timeToFirstAnswerSec),
      };
      const reporterEmail = auth?.user?.email ?? '';
      const reporterName = auth?.user?.displayName ?? '';
      const result = await api.submitFeedback(payload);
      const reporter = {
        name: auth?.user?.displayName || auth?.user?.email || learnerId || 'Local profile',
        email: reporterEmail,
      };
      const delivery = await sendFeedbackToWeb3Forms({
        accessKey: web3FormsAccessKey(),
        row: {
          ...payload,
          id: result.feedback?.id,
          createdAt: result.feedback?.createdAt,
          learnerId,
        },
        reporter,
      });
      setForm((current) => ({ ...FEEDBACK_EMPTY, role: current.role, device: current.device }));
      setSavedDelivery(delivery);
      if (delivery.sent) {
        notify(
          bn ? 'ফিডব্যাক পাঠানো হয়েছে ও ইমেইলে গেছে। ধন্যবাদ।' : 'Feedback sent and emailed. Thank you.',
          'success',
        );
      } else if (delivery.configured === false) {
        notify(
          bn
            ? 'ফিডব্যাক সংরক্ষিত হয়েছে, তবে ইমেইল এখনো সেট করা নেই (VITE_WEB3FORMS_ACCESS_KEY দিন ও আবার বিল্ড করুন)।'
            : 'Feedback saved, but email is not configured yet (set VITE_WEB3FORMS_ACCESS_KEY and rebuild).',
          'warning',
        );
      } else {
        notify(
          bn ? 'ফিডব্যাক সংরক্ষিত হয়েছে, তবে ইমেইল পাঠানো যায়নি।' : 'Feedback saved, but the email could not be sent.',
          'error',
        );
      }
    } catch (err) {
      notify(err.message ?? (bn ? 'ফিডব্যাক সংরক্ষণ করা যায়নি।' : 'Could not save feedback.'), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card
      title={bn ? 'ব্যবহারকারীর ফিডব্যাক' : 'User feedback'}
      subtitle={
        bn
          ? 'আজকের ব্যবহারের অভিজ্ঞতা সত্যি লিখুন। পাঠালে আপনার নাম ও ইমেইলসহ সব উত্তর Web3Forms দিয়ে learnsphere.ai.2026@gmail.com-এ অটোমেটিক ইমেইল হবে।'
          : 'Record what really happened in today’s session. On send, every selected option and note is emailed automatically to learnsphere.ai.2026@gmail.com through Web3Forms with your name and email.'
      }
    >
      <div className="settings-grid">
        <Field label={bn ? 'ভূমিকা / কোর্স' : 'Role / course'} hint={bn ? 'যেমন CSE ২য় বর্ষ' : 'e.g. CSE 2nd year'}>
          {({ id, ...aria }) => (
            <input id={id} className="ls-input" maxLength={120} value={form.role} onChange={(event) => set('role', event.target.value)} {...aria} />
          )}
        </Field>
        <Field label={bn ? 'ডিভাইস / ব্রাউজার' : 'Device / browser'} hint={bn ? 'যেমন ল্যাপটপ / Chrome' : 'e.g. laptop / Chrome'}>
          {({ id, ...aria }) => (
            <input id={id} className="ls-input" maxLength={120} value={form.device} onChange={(event) => set('device', event.target.value)} {...aria} />
          )}
        </Field>
        {TESTED_FIELDS.map(([key, en, bnLabel, partly]) => (
          <Field key={key} label={bn ? bnLabel : en}>
            {({ id, ...aria }) => (
              <select id={id} className="ls-input" value={form[key]} onChange={(event) => set(key, event.target.value)} {...aria}>
                <option value="not_tested">{bn ? 'চেষ্টা করিনি' : 'Not tried'}</option>
                <option value="yes">{bn ? 'হ্যাঁ' : 'Yes'}</option>
                {partly ? <option value="partly">{bn ? 'আংশিক' : 'Partly'}</option> : null}
                <option value="no">{bn ? 'না' : 'No'}</option>
              </select>
            )}
          </Field>
        ))}
        <Field label={bn ? 'প্রথম দরকারি উত্তরে সময় (সেকেন্ড)' : 'Time to first useful answer (seconds)'}>
          {({ id, ...aria }) => (
            <input
              id={id}
              type="number"
              min={0}
              max={3600}
              className="ls-input"
              value={form.timeToFirstAnswerSec}
              onChange={(event) => set('timeToFirstAnswerSec', event.target.value)}
              {...aria}
            />
          )}
        </Field>
        <Field label={bn ? 'আবার ব্যবহার করবেন / টাকা দেবেন?' : 'Would use again / pay?'}>
          {({ id, ...aria }) => (
            <select id={id} className="ls-input" value={form.wouldUseAgain} onChange={(event) => set('wouldUseAgain', event.target.value)} {...aria}>
              <option value="not_answered">{bn ? 'উত্তর দিইনি' : 'Not answered'}</option>
              <option value="yes">{bn ? 'হ্যাঁ' : 'Yes'}</option>
              <option value="maybe">{bn ? 'হয়তো' : 'Maybe'}</option>
              <option value="no">{bn ? 'না' : 'No'}</option>
            </select>
          )}
        </Field>
      </div>
      <Field
        label={bn ? 'সবচেয়ে বড় অভিযোগ (নিজের ভাষায়)' : 'Top complaint (in your own words)'}
        hint={bn ? 'ব্যক্তিগত নথির লেখা বা পাসওয়ার্ড লিখবেন না।' : 'Do not paste private document text or passwords.'}
      >
        {({ id, ...aria }) => (
          <textarea
            id={id}
            className="ls-input"
            rows={2}
            maxLength={1000}
            value={form.topComplaint}
            onChange={(event) => set('topComplaint', event.target.value)}
            {...aria}
          />
        )}
      </Field>
      <div className="row-actions">
        <Button icon="check" loading={busy} disabled={!hasAnswer} onClick={submit}>
          {bn ? 'ফিডব্যাক পাঠান' : 'Send feedback'}
        </Button>
        {savedDelivery ? (
          <span className="muted-xs">
            {savedDelivery.sent
              ? bn
                ? 'ফিডব্যাক সংরক্ষণ করে Web3Forms দিয়ে ইমেইল করা হয়েছে।'
                : 'Feedback saved and emailed through Web3Forms.'
              : savedDelivery.configured
                ? bn
                  ? 'ফিডব্যাক সংরক্ষিত হয়েছে, কিন্তু ইমেইল পাঠানো যায়নি।'
                  : 'Feedback saved, but email delivery failed.'
                : bn
                  ? 'ফিডব্যাক সংরক্ষিত হয়েছে, কিন্তু ইমেইল সেট করা নেই।'
                  : 'Feedback saved, but email is not configured.'}
          </span>
        ) : null}
      </div>
    </Card>
  );
}

export default function SettingsPage() {
  const { ai, config, health, materials, reload, notify, learnerId, auth, language } = useApp();
  const bn = language === 'bn';
  // A signed-in Firebase account is a real account even when the deployment
  // also allows local study profiles for signed-out visitors.
  const accountView = Boolean(auth?.user) || Boolean(config?.auth?.accounts);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const refresh = async () => {
    setBusy(true);
    setError(null);
    try {
      // Report what actually happened: a reload that could not reach the API
      // used to announce success and leave the stale values on screen.
      const status = await reload();
      if (status === 'ready') notify(bn ? 'কনফিগারেশন আবার লোড হয়েছে।' : 'Configuration reloaded.', 'success');
      else if (status === 'offline')
        notify(
          bn ? 'API এখনো পাওয়া যাচ্ছে না। একটু পরে আবার চেষ্টা করুন।' : 'The API is still unreachable. Try again in a moment.',
          'error',
        );
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const limits = config?.limits;
  const stored = materials.reduce((sum, m) => sum + (m.sizeBytes || 0), 0);

  return (
    <div className="page">
      <Card
        title={bn ? 'উত্তর ইঞ্জিন' : 'Answer engine'}
        subtitle={
          bn
            ? 'উত্তর লাইভ মডেল থেকে আসে, নাকি স্থানীয় extractive শিক্ষক থেকে।'
            : 'Whether answers come from a live model or the local extractive teacher.'
        }
        actions={
          <Button variant="ghost" size="sm" icon="refresh" loading={busy} onClick={refresh}>
            {bn ? 'আবার লোড' : 'Reload'}
          </Button>
        }
      >
        {error ? (
          <ErrorPanel error={error} title={bn ? 'কনফিগারেশন আবার লোড করা যায়নি' : 'Could not reload configuration'} />
        ) : null}

        <div className="kv-grid kv-grid--three">
          <div className="kv">
            <span className="kv__k">{bn ? 'মোড' : 'Mode'}</span>
            <span className="kv__v">
              <Badge tone={ai?.mode === 'live' ? 'success' : 'warning'} icon={ai?.mode === 'live' ? 'sparkles' : 'shield'}>
                {ai?.mode === 'live' ? (bn ? 'লাইভ এআই' : 'Live AI') : bn ? 'শুধু স্থানীয়' : 'Local only'}
              </Badge>
            </span>
          </div>
          <div className="kv">
            <span className="kv__k">{bn ? 'প্রোভাইডার' : 'Provider'}</span>
            <span className="kv__v">{ai?.label ?? '—'}</span>
          </div>
          <div className="kv">
            <span className="kv__k">{bn ? 'মডেল' : 'Model'}</span>
            <span className="kv__v">{ai?.model || (bn ? 'কিছু কনফিগার করা নেই' : 'none configured')}</span>
          </div>
        </div>

        <Alert tone={ai?.mode === 'live' ? 'info' : 'success'} title={bn ? 'ডেটা কীভাবে সামলানো হয়' : 'Data handling'}>
          <p>{bn ? 'কোনো নথির লেখা এই মেশিন ছাড়ে না।' : ai?.privacy ?? 'No document text leaves this machine.'}</p>
          {ai?.providerTrainsOnData === false ? (
            <p className="muted-xs">
              {bn
                ? 'এই প্রোভাইডার জানায় যে তারা আপনার ইনপুট বা আউটপুট দিয়ে মডেল প্রশিক্ষণ দেয় না।'
                : 'This provider states that it does not train on your inputs or outputs.'}
            </p>
          ) : null}
          {ai?.providerTrainsOnData === true ? (
            <p className="muted-xs">
              {bn
                ? 'এই প্রোভাইডার ফ্রি-টিয়ার ইনপুট তার মডেল উন্নত করতে ব্যবহার করতে পারে — ব্যক্তিগত উপকরণ এড়িয়ে চলুন।'
                : 'This provider may use free-tier inputs to improve its models — avoid private material.'}
            </p>
          ) : null}
        </Alert>

        {ai?.missingEnvVars?.length ? (
          <Alert tone="warning" title={bn ? 'লাইভ এআই পুরোপুরি কনফিগার করা নেই' : 'Live AI is not fully configured'}>
            <p>
              {bn ? 'প্রকল্পের ' : 'Set these environment variables in the project '}
              <code className="md-code">.env</code>
              {bn ? ' ফাইলে এগুলো সেট করুন, তারপর সার্ভার আবার চালু করুন:' : ' file, then restart the server:'}
            </p>
            <ul className="ls-list ls-list--compact">
              {ai.missingEnvVars.map((name) => (
                <li key={name}>
                  <code className="md-code">{name}</code>
                </li>
              ))}
            </ul>
          </Alert>
        ) : null}

        {/* Only worth showing while no model is answering: on a live deployment
            "adding a key" instructions read like the key is missing. */}
        {ai?.mode === 'live' ? null : (
          <>
            <h3 className="subhead">{bn ? 'ঐচ্ছিক: লাইভ মডেল চালু করুন' : 'Optional: enable a live model'}</h3>
            <p className="muted">
              {bn
                ? 'কী ছাড়াও অ্যাপ পুরোপুরি ব্যবহার করা যায়। কী যোগ করলে উত্তর ও কুইজের ভাষা উন্নত হয়; retrieval, citation ও কুইজ fallback একই থাকে।'
                : 'The app is fully usable without a key. Adding one upgrades the wording of answers and quizzes; retrieval, citations and the quiz fallback stay exactly the same.'}
            </p>
            <pre className="code-block">{ENV_SNIPPET}</pre>
            <p className="muted-xs">
              {bn ? 'সমর্থিত provider আইডি:' : 'Supported provider ids:'}{' '}
              {PROVIDER_IDS.map((id) => (
                <span key={id} className="term-chip">
                  {id}
                </span>
              ))}
            </p>
            <p className="muted-xs">
              {bn ? 'সম্পূর্ণ তালিকা ও প্রতিটি provider-এর privacy নোটের জন্য প্রকল্পের মূলে ' : 'See '}
              <code className="md-code">.env.example</code>
              {bn
                ? ' দেখুন। API কী শুধু সার্ভার পড়ে, এই পেজে কখনো পাঠানো হয় না।'
                : ' in the project root for the full list, including per-provider privacy notes. The API key is read only by the server and is never sent to this page.'}
            </p>
          </>
        )}
      </Card>

      {accountView ? <AccountCard /> : <StudyProfileCard />}
      {accountView ? <ProfileDetailsCard /> : null}
      <PlanCard />
      <FeedbackCard />
      <LearningProfileCard />
      <PreferencesCard />
      <DataRightsCard />

      <Card
        title={bn ? 'Retrieval ও সীমা' : 'Retrieval and limits'}
        subtitle={bn ? 'এই প্রোফাইলের জন্য সার্ভার যা নিশ্চিত করে।' : 'What the server enforces for this profile.'}
      >
        <div className="kv-grid kv-grid--three">
          <div className="kv">
            <span className="kv__k">{bn ? 'প্রতি উত্তরে প্যাসেজ' : 'Passages per answer'}</span>
            <span className="kv__v">{config?.retrieval?.topK ?? '—'}</span>
          </div>
          <div className="kv">
            <span className="kv__k">{bn ? 'আস্থার সীমা' : 'Confidence threshold'}</span>
            <span className="kv__v">{config?.retrieval?.minScore ?? '—'}</span>
          </div>
          <div className="kv">
            <span className="kv__k">{bn ? 'OCR' : 'OCR'}</span>
            <span className="kv__v">
              {config?.ocr?.enabled
                ? `${config.ocr.languages ?? 'eng'} · ${bn ? 'সর্বোচ্চ' : 'up to'} ${config.ocr.maxPages ?? 10} ${bn ? 'পৃষ্ঠা' : 'pages'}`
                : bn
                  ? 'বন্ধ'
                  : 'Off'}
            </span>
          </div>
          <div className="kv">
            <span className="kv__k">{bn ? 'সর্বোচ্চ আপলোড আকার' : 'Max upload size'}</span>
            <span className="kv__v">
              {Number(limits?.maxUploadBytes) > 0 ? formatBytes(limits.maxUploadBytes) : '—'}
            </span>
          </div>
          <div className="kv">
            <span className="kv__k">{bn ? 'প্রোফাইলপ্রতি নথি' : 'Documents per profile'}</span>
            <span className="kv__v">{limits?.maxDocuments ?? '—'}</span>
          </div>
          <div className="kv">
            <span className="kv__k">{bn ? 'গ্রহণযোগ্য ফাইল ধরন' : 'Accepted file types'}</span>
            <span className="kv__v">{(limits?.allowedExtensions ?? []).join(' · ') || '—'}</span>
          </div>
          <div className="kv">
            <span className="kv__k">{bn ? 'সর্বোচ্চ কুইজ প্রশ্ন' : 'Max quiz questions'}</span>
            <span className="kv__v">{limits?.maxQuizQuestions ?? '—'}</span>
          </div>
          {config?.retrieval?.semantic ? (
            <div className="kv">
              <span className="kv__k">{bn ? 'এমবেডিং মডেল' : 'Embedding model'}</span>
              <span className="kv__v">{config?.retrieval?.embeddingModel || '—'}</span>
            </div>
          ) : null}
          <div className="kv">
            <span className="kv__k">{bn ? 'অনুসন্ধান পদ্ধতি' : 'Search mode'}</span>
            <span className="kv__v">
              {config?.retrieval?.semantic
                ? bn
                  ? 'হাইব্রিড (কিওয়ার্ড + ভেক্টর)'
                  : 'Hybrid (keywords + vectors)'
                : bn
                  ? 'কিওয়ার্ড (BM25)'
                  : 'Keywords (BM25)'}
            </span>
          </div>
        </div>
        <p className="muted-xs">
          {bn
            ? 'একটি প্যাসেজ তখনই ব্যবহার হয় যখন তার IDF-ভারিত শব্দ কভারেজ আস্থার সীমায় পৌঁছায়। তার নিচে শিক্ষক দুর্বল মিল থেকে অনুমান না করে উত্তর দিতে অস্বীকার করেন।'
            : 'A passage is only used when its IDF-weighted term coverage reaches the confidence threshold. Below it, the teacher refuses to answer instead of guessing from a weak match.'}
        </p>
        <p className="muted-xs">
          {config?.retrieval?.semantic
            ? bn
              ? 'হাইব্রিড মোডে প্যাসেজ ও প্রশ্নের ভেক্টর তৈরি করতে Google Gemini embedding ব্যবহার হয়। এতে আপনার নথির টেক্সট Google-এ যায়; ফাইল, প্রোফাইল আইডি বা আলাপের ইতিহাস যায় না। কেউ ভেক্টর না চাইলে EMBEDDINGS=off দিয়ে শুধু BM25 চালাতে পারেন।'
              : 'Hybrid mode sends passage and question text to Google Gemini embeddings to build vectors. It does not send files, your profile id or conversation history. Set EMBEDDINGS=off to run keyword-only BM25.'
            : bn
              ? 'শুধু BM25: কোনো নথির টেক্সট এই সার্ভারের বাইরে যায় না।'
              : 'BM25 only: no document text leaves this server for retrieval.'}
        </p>
      </Card>

      <Card title={bn ? 'আপনার ডেটা' : 'Your data'} subtitle={bn ? 'সবকিছু এই মেশিনেই সংরক্ষিত।' : 'Everything is stored on this machine.'}>
        <div className="stat-row stat-row--compact">
          <StatTile
            label={bn ? 'নথি' : 'Documents'}
            value={formatNumber(materials.length)}
            hint={bn ? `${formatBytes(stored)} সংরক্ষিত` : `${formatBytes(stored)} stored`}
            icon="file"
          />
          <StatTile label={bn ? 'সূচিবদ্ধ প্যাসেজ' : 'Indexed passages'} value={formatNumber(health?.store?.passages ?? 0)} icon="database" />
          <StatTile label={bn ? 'সেশন' : 'Sessions'} value={formatNumber(health?.store?.sessions ?? 0)} icon="teacher" />
          <StatTile label={bn ? 'কুইজের চেষ্টা' : 'Quiz attempts'} value={formatNumber(health?.store?.attempts ?? 0)} icon="quiz" />
        </div>

        <p className="muted">
          {bn
            ? 'একটি নথি সরালে তার সংরক্ষিত ফাইল, প্যাসেজ ও সূচির এন্ট্রি মুছে যায়। সেশন ইতিহাস ও কুইজের চেষ্টা নিজের নিজের পেজ থেকে মোছা যায়।'
            : 'Removing a document deletes its stored file, its passages and its index entry. Session history and quiz attempts can be deleted from their own screens.'}
        </p>

        {health?.notes?.length ? (
          <Alert tone="info" title="Server notes">
            <ul className="ls-list ls-list--compact">
              {health.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </Alert>
        ) : null}
      </Card>

      <Card title={bn ? 'সম্পর্কে' : 'About'} subtitle={bn ? 'বিল্ড ও উৎস তথ্য।' : 'Build and provenance.'}>
        <div className="kv-grid kv-grid--three">
          <div className="kv">
            <span className="kv__k">{bn ? 'সংস্করণ' : 'Version'}</span>
            <span className="kv__v">v{config?.appVersion ?? health?.version ?? '—'}</span>
          </div>
          <div className="kv">
            <span className="kv__k">{bn ? 'পরিবেশ' : 'Environment'}</span>
            <span className="kv__v">{health?.environment ?? '—'}</span>
          </div>
          <div className="kv">
            <span className="kv__k">{bn ? 'সার্ভার চালু আছে' : 'Server uptime'}</span>
            <span className="kv__v">
              {health?.uptimeSeconds != null ? `${formatNumber(health.uptimeSeconds)} s` : '—'}
            </span>
          </div>
          <div className="kv">
            <span className="kv__k">
              {auth?.user ? (bn ? 'অ্যাকাউন্ট' : 'Account') : bn ? 'পড়ার প্রোফাইল' : 'Study profile'}
            </span>
            <span className="kv__v">{auth?.user?.email ?? learnerId}</span>
          </div>
          <div className="kv">
            <span className="kv__k">{bn ? 'সূচিবদ্ধ নথি' : 'Indexed documents'}</span>
            <span className="kv__v">
              {formatNumber(health?.retrieval?.indexedMaterials ?? 0)} ·{' '}
              {formatNumber(health?.retrieval?.uniqueTerms ?? 0)} unique terms
            </span>
          </div>
          <div className="kv">
            <span className="kv__k">{bn ? 'শেষ সূচি তৈরি' : 'Last index build'}</span>
            <span className="kv__v">{health?.retrieval?.builtAt ? health.retrieval.builtAt.slice(11, 19) + ' UTC' : '—'}</span>
          </div>
        </div>

        <ul className="about-list">
          <li>
            <Icon name="flag" size={15} /> International AI Builders Congress 2026 — Challenge: AI Teacher
          </li>
          <li>
            <Icon name="user" size={15} /> Team NITER_Parallax
          </li>
          <li>
            <Icon name="shield" size={15} />{' '}
            {bn
              ? 'উত্তর পাওয়া প্যাসেজের সঙ্গে যাচাই করা হয়; বানানো citation দেখানোর আগে সরিয়ে দেওয়া হয়।'
              : 'Answers are verified against retrieved passages; invented citations are stripped before display.'}
          </li>
          <li>
            <Icon name="target" size={15} />{' '}
            {bn
              ? 'LearnSphere AI দক্ষতা, সামর্থ্য বা শেখার অর্জন মাপে না।'
              : 'LearnSphere AI reports recorded practice separately from verified quiz performance. It does not guarantee knowledge or predict a grade.'}
          </li>
        </ul>
        <p className="muted-xs">
          {bn
            ? `এই প্রোফাইলে ${materials.length}টি নথি।`
            : `${materials.length} document${pluralise(materials.length, '', 's')} in this profile.`}
        </p>
      </Card>
    </div>
  );
}

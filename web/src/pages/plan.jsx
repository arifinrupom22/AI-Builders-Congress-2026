/**
 * Study plan — a student-editable schedule built from their own syllabus,
 * uploaded material and recorded practice.
 *
 * The page shows evidence rather than promises: each topic says which document
 * and page it matched, or that nothing matched; each scheduled task links to a
 * real quiz, document or the existing review queue. Nothing here predicts a
 * grade.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { useApp } from '../store/AppContext.jsx';
import { Icon } from '../components/Icons.jsx';
import { Alert, Badge, Button, Card, EmptyState, ErrorPanel, Field, LoadingPanel, StatTile } from '../components/ui.jsx';
import PageEmptyState from '../components/PageEmptyState.jsx';
import { PlanArt } from '../components/EmptyArt.jsx';
import {
  isNetworkError,
  queuePlanStatus,
  readSnapshot,
  replayPlanQueue,
  saveSnapshot,
} from '../lib/offline.js';

const STATUS_TONE = { covered: 'success', needs_practice: 'warning', not_found: 'danger' };
const KINDS = {
  study: { icon: 'lightbulb', label: 'Study' },
  practice: { icon: 'quiz', label: 'Practice' },
  review: { icon: 'clock', label: 'Review' },
  break: { icon: 'clock', label: 'Break' },
};

function withTaskStatus(planData, taskId, status) {
  if (!planData?.days) return planData;
  const days = planData.days.map((day) => ({
    ...day,
    tasks: (day.tasks ?? []).map((task) => (task.id === taskId ? { ...task, status } : task)),
  }));
  const doneTasks = days
    .flatMap((day) => day.tasks ?? [])
    .filter((task) => task.status === 'done').length;
  return { ...planData, days, summary: { ...(planData.summary ?? {}), doneTasks } };
}

const isoToday = () => new Date().toISOString().slice(0, 10);
const isoInDays = (days) => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

/** An exam date as a real date. Parsed as local midnight so no timezone shifts the day. */
function formatExamDate(iso) {
  const date = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * An unnamed plan is stored as "Plan to 2026-12-07". Showing that raw ISO date
 * next to the exam date printed it twice, so the date inside the title is
 * replaced with the formatted one instead.
 */
function planTitle(plan) {
  return plan.title.includes(plan.examDate) ? plan.title.replace(plan.examDate, formatExamDate(plan.examDate)) : plan.title;
}

/** A stable label for the plan switcher: a custom name still needs its exam date. */
function planLabel(plan) {
  return plan.title.includes(plan.examDate) ? planTitle(plan) : `${plan.title} · exam ${formatExamDate(plan.examDate)}`;
}

function formatDay(iso, language) {
  const date = new Date(`${iso}T00:00:00Z`);
  return date.toLocaleDateString(language === 'bn' ? 'bn-BD' : 'en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

const DEFAULT_FORM = {
  title: '',
  syllabus: '',
  examDate: isoInDays(21),
  subjects: '',
  minutesPerDay: 40,
  daysPerWeek: 5,
  language: 'auto',
};

function PlanForm({ initial, onSubmit, busy, submitLabel = 'Build my plan', error }) {
  const { language } = useApp();
  const bn = language === 'bn';
  const [form, setForm] = useState(initial ?? DEFAULT_FORM);
  const update = (patch) => setForm((current) => ({ ...current, ...patch }));
  const topics = form.syllabus.split(/\r?\n/).filter((line) => line.trim().length > 1).length;

  return (
    <form
      className="plan-form"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit({
          title: form.title.trim() || undefined,
          syllabus: form.syllabus,
          examDate: form.examDate,
          subjects: form.subjects
            ? form.subjects
                .split(',')
                .map((subject) => subject.trim())
                .filter(Boolean)
            : undefined,
          minutesPerDay: Number(form.minutesPerDay),
          daysPerWeek: Number(form.daysPerWeek),
          language: form.language,
        });
      }}
    >
      {error ? <ErrorPanel error={error} title={bn ? 'পরিকল্পনা তৈরি করা যায়নি' : 'Could not build the plan'} /> : null}

      <Field
        label={bn ? 'সিলেবাস বা বিষয়ের তালিকা' : 'Syllabus or topic list'}
        hint={bn ? `প্রতি লাইনে একটি বিষয়। ${topics}টি বিষয় পাওয়া গেছে (সর্বোচ্চ ৬০)।` : `One topic per line. ${topics} topic${topics === 1 ? '' : 's'} detected (up to 60).`}
      >
        {({ id, ...aria }) => (
          <textarea
            id={id}
            className="ls-input plan-form__syllabus"
            rows={7}
            required
            value={form.syllabus}
            placeholder={
              bn
                ? 'লেনদেন ব্যবস্থাপনা\nসম্পর্কীয় ডেটাবেজ\nনরমালাইজেশন\nইনডেক্স'
                : 'Transaction handling\nRelational database\nNormalisation\nIndexes'
            }
            onChange={(event) => update({ syllabus: event.target.value })}
            {...aria}
          />
        )}
      </Field>

      <div className="plan-form__grid">
        <Field label={bn ? 'পরীক্ষার তারিখ' : 'Exam date'} hint={bn ? 'আজ থেকে এক বছর পরে পর্যন্ত।' : 'Between today and one year from today.'}>
          {({ id, ...aria }) => (
            <input
              id={id}
              className="ls-input"
              type="date"
              required
              min={isoToday()}
              max={isoInDays(365)}
              value={form.examDate}
              onChange={(event) => update({ examDate: event.target.value })}
              {...aria}
            />
          )}
        </Field>
        <Field label={bn ? 'প্রতিদিন অধ্যয়নের মিনিট' : 'Minutes per study day'}>
          {({ id, ...aria }) => (
            <input
              id={id}
              className="ls-input"
              type="number"
              min={10}
              max={240}
              step={5}
              value={form.minutesPerDay}
              onChange={(event) => update({ minutesPerDay: event.target.value })}
              {...aria}
            />
          )}
        </Field>
        <Field label={bn ? 'সপ্তাহে অধ্যয়নের দিন' : 'Study days per week'}>
          {({ id, ...aria }) => (
            <select
              id={id}
              className="ls-input"
              value={form.daysPerWeek}
              onChange={(event) => update({ daysPerWeek: event.target.value })}
              {...aria}
            >
              {[1, 2, 3, 4, 5, 6, 7].map((day) => (
                <option key={day} value={day}>
                  {bn ? `${day} দিন` : `${day} day${day === 1 ? '' : 's'}`}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={bn ? 'পছন্দের ভাষা' : 'Preferred language'} hint={bn ? 'বাংলা পরিকল্পনার ভাষা ও অনুশীলন বদলায়।' : 'Bangla changes plan wording and practice.'}>
          {({ id, ...aria }) => (
            <select
              id={id}
              className="ls-input"
              value={form.language}
              onChange={(event) => update({ language: event.target.value })}
              {...aria}
            >
              <option value="auto">{bn ? 'উপকরণ অনুসরণ করো' : 'Follow the material'}</option>
              <option value="en">English</option>
              <option value="bn">বাংলা (Bangla)</option>
            </select>
          )}
        </Field>
      </div>

      <div className="plan-form__grid">
        <Field label={bn ? 'পরিকল্পনার নাম' : 'Plan name'} hint={bn ? 'ঐচ্ছিক।' : 'Optional.'}>
          {({ id, ...aria }) => (
            <input
              id={id}
              className="ls-input"
              type="text"
              maxLength={80}
              value={form.title}
              placeholder={bn ? 'যেমন: ডেটাবেজ মিডটার্ম' : 'e.g. Database midterm'}
              onChange={(event) => update({ title: event.target.value })}
              {...aria}
            />
          )}
        </Field>
        <Field label={bn ? 'বিষয়সমূহ' : 'Subjects'} hint={bn ? 'ঐচ্ছিক, কমা দিয়ে আলাদা। শুধু পরিকল্পনায় দেখানো হয়।' : 'Optional, comma separated. Shown on the plan only.'}>
          {({ id, ...aria }) => (
            <input
              id={id}
              className="ls-input"
              type="text"
              value={form.subjects}
              placeholder={bn ? 'ডেটাবেজ, গণিত' : 'Databases, Maths'}
              onChange={(event) => update({ subjects: event.target.value })}
              {...aria}
            />
          )}
        </Field>
      </div>

      <div className="row-actions">
        <Button type="submit" icon="route" loading={busy} disabled={topics === 0}>
          {submitLabel}
        </Button>
        <span className="muted-xs">
          {bn
            ? 'বিষয়গুলো আপনার আপলোড করা নথির সাথে মিলিয়ে দেখা হয়। আপনার উপকরণে না থাকা বিষয়ের জন্য কিছু নির্ধারণ করা হয় না।'
            : 'Topics are matched against your uploaded documents. Nothing is scheduled for a topic your material does not cover.'}
        </span>
      </div>
    </form>
  );
}

function TopicRow({ topic }) {
  const { language } = useApp();
  const bn = language === 'bn';
  return (
    <li className="plan-topic">
      <div className="plan-topic__head">
        <Badge tone={STATUS_TONE[topic.status] ?? 'neutral'}>{topic.statusLabel}</Badge>
        <span className="plan-topic__title">{topic.title}</span>
        {topic.practiseHref ? (
          <a className="plan-topic__action" href={`#${topic.practiseHref}`}>
            {bn ? 'অনুশীলন' : 'Practise'} <Icon name="chevronRight" size={13} />
          </a>
        ) : (
          <a className="plan-topic__action" href="#/materials">
            {bn ? 'উপকরণ আপলোড' : 'Upload material'} <Icon name="chevronRight" size={13} />
          </a>
        )}
      </div>
      <p className="plan-topic__why">{topic.why}</p>
      {topic.citations.length > 0 ? (
        <ul className="plan-topic__citations">
          {topic.citations.slice(0, 3).map((citation) => (
            <li key={`${citation.passageId}-${citation.pageNumber}`}>
              <a href={`#/materials?id=${encodeURIComponent(citation.materialId)}`}>
                {citation.documentName}
                {citation.pageNumber ? (bn ? ` · পৃষ্ঠা ${citation.pageNumber}` : ` · page ${citation.pageNumber}`) : ''}
              </a>
              <span className="muted-xs">
                {' '}
                {bn ? 'মিল' : 'match'} {Math.round((citation.score ?? 0) * 100)}%
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted-xs">{bn ? 'আপনার আপলোড করা উপকরণে এই বিষয়ের সঙ্গে মেলে এমন অংশ নেই।' : 'No passage in your uploaded material matched this topic.'}</p>
      )}
    </li>
  );
}

/** An overdue task keeps its own title, topic and planned date, and can be moved or completed. */
function OverdueTaskRow({ task, plan, onStatus, onReschedule, busyId }) {
  const { language } = useApp();
  const bn = language === 'bn';
  const [date, setDate] = useState(isoToday());
  const busy = busyId === task.id;
  const meta = KINDS[task.kind] ?? { icon: 'alert', label: task.kind };
  return (
    <li className={`plan-task plan-task--overdue plan-task--${task.status}`}>
      <div className="plan-task__body">
        <span className="plan-task__title">
          <Icon name={meta.icon} size={14} /> {task.title}{' '}
          <Badge tone="danger">{bn ? 'সময় পেরিয়েছে' : 'Overdue'}</Badge>
        </span>
        <span className="plan-task__detail">
          {task.topic ? (bn ? `বিষয়: ${task.topic} · ` : `Topic: ${task.topic} · `) : ''}
          {bn ? 'নির্ধারিত ছিল' : 'Planned for'} {formatDay(task.date, plan.language)}
        </span>
        <span className="plan-task__meta">
          {task.minutes} {bn ? 'মিনিট' : 'min'}
        </span>
      </div>
      <div className="plan-task__actions">
        <label className="muted-xs">
          {bn ? 'সরান' : 'Move to'}{' '}
          <input
            type="date"
            className="ls-input"
            min={isoToday()}
            max={plan.examDate}
            value={date}
            onChange={(event) => setDate(event.target.value)}
            disabled={busy}
            aria-label={bn ? `${task.title}-এর নতুন তারিখ` : `New date for ${task.title}`}
          />
        </label>
        <Button
          size="sm"
          variant="secondary"
          loading={busy}
          disabled={!date || date < isoToday() || date > plan.examDate}
          onClick={() => onReschedule(task, date)}
        >
          {bn ? 'নতুন তারিখ' : 'Reschedule'}
        </Button>
        <label className="plan-task__check">
          <input
            type="checkbox"
            checked={task.status === 'done'}
            disabled={busy}
            onChange={() => onStatus(task, 'done')}
          />
          <span className="muted-xs">{bn ? 'সম্পন্ন' : 'Done'}</span>
        </label>
      </div>
    </li>
  );
}

function TaskRow({ task, onStatus, busyId, date }) {
  const { language } = useApp();
  const bn = language === 'bn';
  const meta = KINDS[task.kind] ?? { icon: 'check', label: task.kind };
  const busy = busyId === task.id;
  return (
    <li className={`plan-task plan-task--${task.status}`}>
      <label className="plan-task__check">
        <input
          type="checkbox"
          checked={task.status === 'done'}
          disabled={busy}
          onChange={() => onStatus(task, task.status === 'done' ? 'planned' : 'done')}
        />
        <span className="plan-task__body">
          <span className="plan-task__title">
            <Icon name={meta.icon} size={14} /> {task.title}
          </span>
          <span className="plan-task__detail">{task.detail}</span>
          <span className="plan-task__meta">
            {date ? `${formatDay(date, bn ? 'bn' : 'en')} · ` : ''}
            {task.minutes} {bn ? 'মিনিট' : 'min'}
            {task.citations?.[0] ? ` · ${task.citations[0].documentName}` : ''}
            {task.status === 'paused' ? (bn ? ' · বিরতিতে' : ' · paused') : ''}
          </span>
        </span>
      </label>
      <div className="plan-task__actions">
        {task.href ? (
          <a className="plan-task__open" href={`#${task.href}`}>
            {bn ? 'খুলুন' : 'Open'} <Icon name="chevronRight" size={13} />
          </a>
        ) : null}
        {task.status !== 'done' ? (
          <button
            type="button"
            className="linkbtn"
            disabled={busy}
            onClick={() => onStatus(task, task.status === 'paused' ? 'planned' : 'paused')}
          >
            {task.status === 'paused' ? (bn ? 'চালিয়ে যান' : 'Resume') : bn ? 'বিরতি' : 'Pause'}
          </button>
        ) : null}
      </div>
    </li>
  );
}

export default function PlanPage({ route }) {
  const { notify, learnerId, auth, language } = useApp();
  const bn = language === 'bn';
  const scope = auth?.user?.id ?? learnerId;
  const [offline, setOffline] = useState(null);
  const [plans, setPlans] = useState([]);
  const [plan, setPlan] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [taskBusy, setTaskBusy] = useState(null);
  const [formError, setFormError] = useState(null);
  const [editError, setEditError] = useState(null);
  const [prefill, setPrefill] = useState(null);
  const activeId = useRef(null);

  const loadList = useCallback(async () => {
    const data = await api.listPlans();
    setPlans(data.plans ?? []);
    saveSnapshot(scope, 'plans', data);
    return data.plans ?? [];
  }, [scope]);

  const loadPlan = useCallback(async (id) => {
    const data = await api.getPlan(id);
    activeId.current = id;
    setPlan(data.plan);
    saveSnapshot(scope, `plan:${id}`, data);
    return data.plan;
  }, [scope]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const list = await loadList();
        if (cancelled) return;
        setOffline(null);
        const requested = route?.params?.get('id');
        const target = requested && list.some((entry) => entry.id === requested) ? requested : list[0]?.id;
        if (target) await loadPlan(target);
        else {
          // Existing learning-profile preferences give a new plan sensible
          // defaults. No topic is invented: the syllabus stays for the learner.
          try {
            const { profile } = await api.learningProfile();
            if (!cancelled && profile.hasProfile) setPrefill(profile);
          } catch {
            // A missing profile must not stop a learner from building a plan.
          }
          // With no saved plan, the page opens on its empty screen. The form
          // stays one click away behind "Create Study Plan" so a first-time
          // learner sees what a plan is before filling anything in.
          if (!cancelled) setCreating(false);
        }
      } catch (err) {
        if (cancelled) return;
        const cachedList = readSnapshot(scope, 'plans');
        const requested = route?.params?.get('id');
        const target = requested ?? cachedList?.data?.plans?.[0]?.id;
        const cachedPlan = target ? readSnapshot(scope, `plan:${target}`) : null;
        if (cachedList?.data && cachedPlan?.data?.plan) {
          // The plan was loaded before: keep the schedule readable and say it is
          // a saved copy. Creating, deleting and AI refresh stay online-only.
          setPlans(cachedList.data.plans ?? []);
          activeId.current = target;
          setPlan(cachedPlan.data.plan);
          setOffline(cachedPlan.savedAt);
        } else {
          setError(err);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadList, loadPlan, route]);

  // Replay only safe status changes, and only while the server still has the
  // value the change was based on. A newer server value wins and is reported.
  useEffect(() => {
    let cancelled = false;
    const sync = async () => {
      if (!navigator.onLine || cancelled) return;
      const { applied, conflicts } = await replayPlanQueue({
        learnerId: scope,
        fetchPlan: (planId) => api.getPlan(planId),
        setTaskStatus: (planId, taskId, status) => api.setPlanTask(planId, taskId, status),
      });
      if (cancelled) return;
      if (applied > 0) {
        notify(
          bn
            ? `${applied}টি অফলাইন পরিবর্তন সিঙ্ক হয়েছে।`
            : `${applied} offline change${applied === 1 ? '' : 's'} synced.`,
          'success',
        );
      }
      if (conflicts > 0) {
        notify(
          bn
            ? `${conflicts}টি পরিবর্তন প্রয়োগ করা হয়নি, কারণ সার্ভারে নতুন তথ্য আছে।`
            : `${conflicts} change${conflicts === 1 ? '' : 's'} not applied because newer data was on the server.`,
          'warning',
        );
      }
      try {
        const list = await loadList();
        const target = activeId.current ?? list[0]?.id;
        if (target) await loadPlan(target);
        setOffline(null);
      } catch {
        /* the queue is already resolved; the page can refresh later */
      }
    };
    sync();
    window.addEventListener('online', sync);
    return () => {
      cancelled = true;
      window.removeEventListener('online', sync);
    };
  }, [scope, notify, bn, loadList, loadPlan]);

  const refreshAll = useCallback(
    async (id) => {
      const list = await loadList();
      const target = id ?? list[0]?.id;
      if (target) await loadPlan(target);
      return list;
    },
    [loadList, loadPlan],
  );

  async function createPlan(input) {
    setBusy(true);
    setFormError(null);
    try {
      const data = await api.createPlan(input);
      setPlan(data.plan);
      setCreating(false);
      await loadList();
      notify(
        bn
          ? 'আপনার সিলেবাস ও আপলোড করা উপকরণ থেকে পড়ার পরিকল্পনা তৈরি হয়েছে।'
          : 'Study plan created from your syllabus and uploaded material.',
        'success',
      );
    } catch (err) {
      setFormError(err);
    } finally {
      setBusy(false);
    }
  }

  async function rescheduleTask(task, date) {
    if (!plan) return;
    setTaskBusy(task.id);
    try {
      const data = await api.reschedulePlanTask(plan.id, task.id, date);
      setPlan(data.plan);
      saveSnapshot(scope, `plan:${plan.id}`, data);
      notify(
        bn
          ? `কাজটি ${formatExamDate(date)} তারিখে সরানো হয়েছে। সময় পেরিয়েছে এমন কাজের গণনা আপডেট হয়েছে।`
          : `Task moved to ${formatExamDate(date)}. The overdue count is updated.`,
        'success',
      );
    } catch (err) {
      notify(
        isNetworkError(err)
          ? bn
            ? 'তারিখ বদলাতে ইন্টারনেট লাগবে। কাজের অবস্থা অফলাইনে বদলানো যাবে।'
            : 'Moving a date needs a connection. Task status can still be changed offline.'
          : err.message ?? (bn ? 'কাজের তারিখ বদলানো যায়নি।' : 'Could not reschedule the task.'),
        'error',
      );
    } finally {
      setTaskBusy(null);
    }
  }

  async function setTaskStatus(task, status) {
    if (!plan) return;
    setTaskBusy(task.id);
    try {
      const data = await api.setPlanTask(plan.id, task.id, status);
      setPlan(data.plan);
      saveSnapshot(scope, `plan:${plan.id}`, data);
    } catch (err) {
      if (isNetworkError(err)) {
        // An idempotent status change is safe to replay. It is stored with the
        // status it was based on, so a newer server value is never overwritten.
        queuePlanStatus({
          learnerId: scope,
          planId: plan.id,
          taskId: task.id,
          status,
          previousStatus: task.status,
        });
        setPlan((current) => withTaskStatus(current, task.id, status));
        setOffline((value) => value ?? new Date().toISOString());
        notify(
          bn
            ? 'এই পরিবর্তনটি ডিভাইসে রাখা হয়েছে এবং ইন্টারনেট ফিরলে মিলিয়ে নেওয়া হবে।'
            : 'Saved on this device. This change will sync when you are back online.',
          'info',
        );
      } else {
        notify(err.message ?? (bn ? 'কাজ আপডেট করা যায়নি।' : 'Could not update the task.'), 'error');
      }
    } finally {
      setTaskBusy(null);
    }
  }

  async function editPlan(patch) {
    if (!plan) return;
    setBusy(true);
    setEditError(null);
    try {
      const data = await api.updatePlan(plan.id, patch);
      setPlan(data.plan);
      await loadList();
      notify(
        bn ? 'পরিকল্পনা আপডেট হয়েছে। সম্পন্ন কাজগুলো রাখা হয়েছে।' : 'Plan updated. Completed tasks were kept.',
        'success',
      );
    } catch (err) {
      setEditError(err);
    } finally {
      setBusy(false);
    }
  }

  async function refreshPlan() {
    if (!plan) return;
    setBusy(true);
    try {
      const data = await api.refreshPlan(plan.id);
      setPlan(data.plan);
      notify(
        bn
          ? 'আপনার নথি ও রেকর্ড করা অনুশীলন থেকে কভারেজ ও প্রমাণ আবার পড়া হয়েছে।'
          : 'Coverage and evidence re-read from your documents and recorded practice.',
        'success',
      );
    } catch (err) {
      notify(err.message ?? (bn ? 'পরিকল্পনা রিফ্রেশ করা যায়নি।' : 'Could not refresh the plan.'), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function removePlan() {
    if (!plan) return;
    if (
      !window.confirm(
        bn
          ? 'এই পড়ার পরিকল্পনা মুছে ফেলবেন? আপনার উপকরণ, কুইজ ও পুনরালোচনার তারিখে কোনো পরিবর্তন হবে না।'
          : 'Delete this study plan? Your materials, quizzes and review dates are not touched.',
      )
    )
      return;
    setBusy(true);
    try {
      await api.deletePlan(plan.id);
      setPlan(null);
      setCreating(true);
      await refreshAll();
      notify(
        bn
          ? 'পড়ার পরিকল্পনা মুছে ফেলা হয়েছে। আপনার নথি ও অনুশীলনের রেকর্ড অপরিবর্তিত আছে।'
          : 'Study plan deleted. Your documents and practice records are unchanged.',
        'success',
      );
    } catch (err) {
      notify(err.message ?? (bn ? 'পরিকল্পনা মুছে ফেলা যায়নি।' : 'Could not delete the plan.'), 'error');
    } finally {
      setBusy(false);
    }
  }

  const daysUntilExam = useMemo(() => {
    if (!plan) return null;
    const today = isoToday();
    return Math.round((Date.parse(`${plan.examDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  }, [plan]);

  const summary = plan?.summary ?? null;
  const overdue = useMemo(() => {
    if (!plan) return [];
    const today = isoToday();
    return plan.days
      .filter((day) => day.date < today)
      .flatMap((day) =>
        day.tasks
          .filter((task) => task.status === 'planned')
          .map((task) => ({ ...task, date: day.date })),
      );
  }, [plan]);

  if (loading)
    return <LoadingPanel label={bn ? 'আপনার পড়ার পরিকল্পনা লোড হচ্ছে' : 'Loading your study plan'} rows={4} />;
  if (error)
    return (
      <ErrorPanel
        error={error}
        title={bn ? 'আপনার পরিকল্পনা লোড করা যায়নি' : 'Could not load your plan'}
        onRetry={() => window.location.reload()}
      />
    );

  return (
    <div className="page">
      {offline ? (
        <Alert tone="warning" title={bn ? 'সংরক্ষিত অফলাইন কপি' : 'Saved offline copy'}>
          <p>
            {bn
              ? 'আগে লোড করা এই পরিকল্পনাটি দেখানো হচ্ছে। কাজের অবস্থা বদলালে তা ডিভাইসে রাখা হবে; নতুন পরিকল্পনা, তারিখ বদল ও AI রিফ্রেশের জন্য ইন্টারনেট লাগবে।'
              : 'This is a previously loaded plan. Task status changes are saved on this device; new plans, date changes and AI refresh need a connection.'}
          </p>
        </Alert>
      ) : null}
      {plans.length > 1 || plan ? (
        <div className="plan-switcher">
          <label htmlFor="plan-select" className="muted-xs">
            {bn ? 'আপনার পরিকল্পনা' : 'Your plans'}
          </label>
          <select
            id="plan-select"
            className="ls-input"
            value={plan?.id ?? ''}
            onChange={async (event) => {
              if (event.target.value === '__new') {
                setCreating(true);
                setPlan(null);
                return;
              }
              setCreating(false);
              await loadPlan(event.target.value);
            }}
          >
            {plans.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {planLabel(entry)}
              </option>
            ))}
            <option value="__new">{bn ? '+ নতুন পরিকল্পনা' : '+ New plan'}</option>
          </select>
          <Button variant="ghost" size="sm" icon="plus" onClick={() => { setCreating(true); setPlan(null); }}>
            {bn ? 'নতুন পরিকল্পনা' : 'New plan'}
          </Button>
        </div>
      ) : null}

      {!creating && !plan ? (
        <PageEmptyState
          accent="16, 185, 129"
          illustration={<PlanArt />}
          pills={[
            bn ? 'সিলেবাস মানচিত্র' : 'Syllabus map',
            bn ? 'দৈনিক রুটিন' : 'Daily routine',
            bn ? 'অভিযোজিত ধাপ' : 'Adaptive milestones',
            bn ? 'সাপ্তাহিক লক্ষ্য' : 'Weekly targets',
          ]}
          title={bn ? 'এখনও কোনো অধ্যয়ন পরিকল্পনা তৈরি হয়নি' : 'No study plan generated yet'}
          subtitle={
            bn
              ? 'আপনার সিলেবাস নিজের নথির সাথে মিলিয়ে সাজানো হয়। ব্যক্তিগত দৈনিক সূচি বানাতে একটি সিলেবাস, অধ্যায়ের রূপরেখা বা লেকচার উপকরণ আপলোড করুন।'
              : 'Your syllabus mapped to your own documents. Upload a syllabus, chapter outline or lecture material to build your personalised daily schedule.'
          }
          primary={{
            label: bn ? 'অধ্যয়ন পরিকল্পনা তৈরি করুন' : 'Create Study Plan',
            onClick: () => {
              setCreating(true);
              setPlan(null);
            },
            icon: 'plus',
          }}
          secondary={{ label: bn ? 'সিলেবাস আপলোড' : 'Upload Syllabus', href: '#/materials', icon: 'upload' }}
          sectionHeading={bn ? 'আপনার পরিকল্পনা কী করে' : 'What your study plan does'}
          features={[
            {
              icon: 'calendar',
              title: bn ? 'দিনে দিনে রোডম্যাপ' : 'Day-by-day roadmap',
              description: bn
                ? 'আপনার সিলেবাসকে বাস্তবসম্মত দৈনিক পড়া, নোট ও অনুশীলন সেশনে ভাগ করে।'
                : 'Breaks your syllabus down into realistic daily reading, notes and practice sessions.',
            },
            {
              icon: 'quote',
              title: bn ? 'নথিভিত্তিক সূচি' : 'Document-grounded schedule',
              description: bn
                ? 'প্রতিটি পড়ার দিন আপনার আপলোড করা উপকরণের নির্দিষ্ট পৃষ্ঠা, অধ্যায় ও বিষয়ের সাথে মেলায়।'
                : 'Maps every study day to specific pages, chapters and topics in your uploaded material.',
            },
            {
              icon: 'refresh',
              title: bn ? 'নমনীয় ও অভিযোজিত' : 'Flexible and adaptive',
              description: bn
                ? 'আপনার গতির সাথে তাল মিলিয়ে দৈনিক লক্ষ্য থামান, বদলান, পিছিয়ে নিন বা বাড়ান।'
                : 'Pause, edit, reschedule or speed up your daily targets to match your own pace.',
            },
          ]}
        />
      ) : creating || !plan ? (
        <Card
          title={plans.length === 0 ? (bn ? 'নিজের উপকরণ থেকে পরীক্ষার পরিকল্পনা করুন' : 'Plan your exam from your own material') : bn ? 'নতুন অধ্যয়ন পরিকল্পনা' : 'New study plan'}
          subtitle={bn ? 'সিলেবাস বা বিষয়ের তালিকা দিন, পরীক্ষার তারিখ ও অধ্যয়নের সময় ঠিক করুন। আপনার নথি যে বিষয় কভার করে না, তার জন্য কিছু নির্ধারিত হয় না।' : 'Paste a syllabus or topic list, set your exam date and study time. Nothing is scheduled for a topic your documents do not cover.'}
        >
          <PlanForm
            key={plan?.id ?? 'new'}
            initial={plan ? {
              title: plan.title,
              syllabus: plan.topics.map((topic) => topic.title).join('\n'),
              examDate: plan.examDate,
              subjects: (plan.subjects ?? []).join(', '),
              minutesPerDay: plan.minutesPerDay,
              daysPerWeek: plan.daysPerWeek,
              language: plan.language,
            } : prefill ? {
              ...DEFAULT_FORM,
              examDate: prefill.examDate ?? DEFAULT_FORM.examDate,
              subjects: (prefill.subjects ?? []).join(', '),
              minutesPerDay: prefill.minutesPerDay ?? DEFAULT_FORM.minutesPerDay,
              daysPerWeek: prefill.daysPerWeek ?? DEFAULT_FORM.daysPerWeek,
              language: prefill.language ?? DEFAULT_FORM.language,
            } : DEFAULT_FORM}
            onSubmit={createPlan}
            busy={busy}
            submitLabel={plan ? (bn ? 'আলাদা পরিকল্পনা তৈরি করুন' : 'Create a separate plan') : bn ? 'আমার পরিকল্পনা তৈরি করুন' : 'Build my plan'}
            error={formError}
          />
          {plan ? (
            <div className="row-actions">
              <Button variant="ghost" icon="chevronLeft" onClick={() => setCreating(false)}>
                {bn ? 'বর্তমান পরিকল্পনায় ফিরুন' : 'Back to the current plan'}
              </Button>
            </div>
          ) : null}
        </Card>
      ) : (
        <>
          <Card
            title={planTitle(plan)}
            subtitle={
              bn
                ? `পরীক্ষা ${formatExamDate(plan.examDate)}${daysUntilExam != null ? ` · ${Math.max(0, daysUntilExam)} দিন পরে` : ''} · সপ্তাহে ${plan.daysPerWeek} দিনে দিনে ${plan.minutesPerDay} মিনিট`
                : `Exam ${formatExamDate(plan.examDate)}${daysUntilExam != null ? ` · in ${Math.max(0, daysUntilExam)} day${daysUntilExam === 1 ? '' : 's'}` : ''} · ${plan.minutesPerDay} min on ${plan.daysPerWeek} ${plan.daysPerWeek === 1 ? 'day' : 'days'}/week`
            }
            actions={
              <div className="row-actions">
                <Button variant="ghost" size="sm" icon="refresh" loading={busy} onClick={refreshPlan}>
                  {bn ? 'প্রমাণ থেকে রিফ্রেশ' : 'Refresh from evidence'}
                </Button>
                <Button variant="ghost" size="sm" icon="trash" onClick={removePlan}>
                  {bn ? 'মুছুন' : 'Delete'}
                </Button>
              </div>
            }
          >
            <div className="stat-row stat-row--compact">
              <StatTile label={bn ? 'উপকরণে থাকা বিষয়' : 'Topics in material'} value={summary?.covered ?? 0} icon="check" hint={bn ? 'নথির সঙ্গে মিলেছে' : 'Matched a document'} />
              <StatTile label={bn ? 'অনুশীলন দরকার' : 'Need practice'} value={summary?.needsPractice ?? 0} icon="target" hint={bn ? 'রেকর্ড করা উত্তর থেকে' : 'From recorded answers'} />
              <StatTile label={bn ? 'পাওয়া যায়নি' : 'Not found'} value={summary?.notFound ?? 0} icon="alert" hint={bn ? 'মেলে এমন অংশ নেই' : 'No matching passage'} />
              <StatTile
                label={bn ? 'সম্পন্ন' : 'Done'}
                value={`${summary?.doneTasks ?? 0}/${summary?.totalTasks ?? 0}`}
                icon="quiz"
                hint={bn ? `${summary?.scheduledDays ?? 0}টি অধ্যয়ন দিন নির্ধারিত` : `${summary?.scheduledDays ?? 0} study day(s) planned`}
              />
            </div>

            <div className="plan-actions">
              <a className="linkbtn" href="#/coach">
                {bn ? 'পরীক্ষা কোচ' : 'Exam coach'} <Icon name="chevronRight" size={13} />
              </a>
              <a className="linkbtn" href="#/review">
                {bn ? 'পুনরালোচনার জন্য' : 'Due for review'} <Icon name="chevronRight" size={13} />
              </a>
              <a className="linkbtn" href="#/progress">
                {bn ? 'অগ্রগতি' : 'Progress'} <Icon name="chevronRight" size={13} />
              </a>
              <a className="linkbtn" href="#/dna">
                {bn ? 'লার্নিং ডিএনএ' : 'Learning DNA'} <Icon name="chevronRight" size={13} />
              </a>
            </div>

            <Alert tone="info" title={bn ? 'এই পরিকল্পনা কী, আর কী নয়' : 'What this plan is, and is not'}>
              <p>{plan.disclaimer}</p>
            </Alert>
          </Card>

          {overdue.length > 0 ? (
            <Card
              title={bn ? `সময় পেরিয়েছে এমন কাজ (${overdue.length})` : `Overdue tasks (${overdue.length})`}
              subtitle={bn ? 'আগের তারিখের নির্ধারিত কাজ। নতুন তারিখ দিন বা সম্পন্ন করুন; গণনা পরিকল্পনার সারাংশ অনুসরণ করে।' : 'Planned tasks on earlier dates. Reschedule them or mark them done; the count follows the plan summary.'}
            >
              <ul className="plan-tasks">
                {overdue.map((task) => (
                  <OverdueTaskRow
                    key={task.id}
                    task={task}
                    plan={plan}
                    onStatus={setTaskStatus}
                    onReschedule={rescheduleTask}
                    busyId={taskBusy}
                  />
                ))}
              </ul>
              <p className="muted-xs">
                {bn
                  ? 'সময় পেরোনো আলাদা কোনো কাজ নয়। এটি একই নির্ধারিত কাজ, শুধু আগের তারিখে।'
                  : 'Overdue is not a separate task. It is the same planned task on an earlier date.'}
              </p>
            </Card>
          ) : null}

          <Card
            title={bn ? 'বিষয়ের কভারেজ' : 'Topic coverage'}
            subtitle={
              bn
                ? 'প্রতিটি বিষয় আপনার ইনডেক্স করা নথির সাথে মেলানো হয়; পৃষ্ঠা নম্বর নেওয়া হয় নিষ্কাশিত লেখা থেকে।'
                : 'Each topic is matched against your indexed documents; page numbers come from the extracted text.'
            }
          >
            <ul className="plan-topics">
              {plan.topics.map((topic) => (
                <TopicRow key={topic.id} topic={topic} />
              ))}
            </ul>
          </Card>

          {plan.gaps.length > 0 ? (
            <Card
              title={bn ? 'আপনার আপলোড করা উপকরণে নেই' : 'Not in your uploaded material'}
              subtitle={
                bn
                  ? 'এই বিষয়গুলো ঘাটতি হিসেবে দেখানো হয়, পড়ার কাজ হিসেবে নির্ধারণ করা হয় না।'
                  : 'These topics are reported as gaps, not scheduled as study.'
              }
            >
              <ul className="ls-list">
                {plan.gaps.map((gap) => (
                  <li key={gap.title}>
                    <strong>{gap.title}</strong> — {gap.why}
                  </li>
                ))}
              </ul>
              <p className="muted-xs">
                {bn
                  ? 'এগুলো যে লেকচার নোট বা বইয়ের অধ্যায়ে আছে তা আপলোড করুন, তারপর “প্রমাণ থেকে রিফ্রেশ” ব্যবহার করুন। ততক্ষণ পর্যন্ত পরিকল্পনা দাবি করবে না যে উপকরণে এগুলো আছে।'
                  : 'Upload the lecture notes or textbook chapter that covers them, then use “Refresh from evidence”. The plan will not pretend the material covers them in the meantime.'}
              </p>
            </Card>
          ) : null}

          <Card
            title={bn ? 'প্রতিদিনের সূচি' : 'Daily schedule'}
            subtitle={
              bn
                ? 'কাজ শেষ হলে টিক দিন, বা বিরতি দিন। সম্পাদনা বা রিফ্রেশেও সম্পন্ন কাজ থাকে।'
                : 'Tick a task when it is done, or pause it. Completed tasks survive an edit or refresh.'
            }
          >
            {plan.days.length === 0 ? (
              <EmptyState
                icon="route"
                title={bn ? 'এখনও কিছু নির্ধারিত নেই' : 'Nothing scheduled yet'}
                description={
                  bn
                    ? 'এই পরিকল্পনার কোনো বিষয় আপনার আপলোড করা উপকরণে মেলেনি, তাই সৎভাবে নির্ধারণ করার মতো কিছু নেই। আগে উপকরণ আপলোড করুন, তারপর পরিকল্পনা রিফ্রেশ করুন।'
                    : 'No topic in this plan matched your uploaded material, so there is nothing honest to schedule. Upload material first, then refresh the plan.'
                }
              />
            ) : (
              <div className="plan-days">
                {plan.days.map((day) => (
                  <section key={day.date} className="plan-day">
                    <h3 className="plan-day__head">
                      {formatDay(day.date, plan.language)}
                      <span className="muted-xs">
                        {day.tasks.reduce((sum, task) => sum + (task.minutes || 0), 0)} min ·{' '}
                        {day.tasks.filter((task) => task.status === 'done').length}/{day.tasks.length}{' '}
                        {bn ? 'সম্পন্ন' : 'done'}
                      </span>
                    </h3>
                    <ul className="plan-tasks">
                      {day.tasks.map((task) => (
                        <TaskRow key={task.id} task={task} date={day.date} onStatus={setTaskStatus} busyId={taskBusy} />
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            )}
          </Card>

          <Card
            title={bn ? 'এই পরিকল্পনা সম্পাদনা' : 'Edit this plan'}
            subtitle={
              bn
                ? 'এই সেটিংস বদলালে সূচি আবার তৈরি হয়; সম্পন্ন ও বিরতিতে থাকা কাজগুলো রাখা হয়।'
                : 'Changing these settings rebuilds the schedule; done and paused tasks are kept.'
            }
          >
            <PlanForm
              key={plan.id}
              initial={{
                title: plan.title,
                syllabus: plan.topics.map((topic) => topic.title).join('\n'),
                examDate: plan.examDate,
                subjects: (plan.subjects ?? []).join(', '),
                minutesPerDay: plan.minutesPerDay,
                daysPerWeek: plan.daysPerWeek,
                language: plan.language,
              }}
              onSubmit={editPlan}
              busy={busy}
              submitLabel={bn ? 'পরিবর্তন সংরক্ষণ' : 'Save changes'}
              error={editError}
            />
          </Card>

          <Card
            title={bn ? 'অনুমান' : 'Assumptions'}
            subtitle={bn ? 'পরিকল্পনা নিজের সীমা নিজেই বলে।' : 'The plan states its own limits.'}
          >
            <ul className="ls-list ls-list--compact">
              {(plan.assumptions ?? []).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <p className="muted-xs">{plan.disclaimer}</p>
          </Card>
        </>
      )}
    </div>
  );
}

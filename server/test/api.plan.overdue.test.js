/**
 * Overdue planner tasks: they are real planned tasks on earlier dates, never a
 * synthetic copy. Rescheduling moves the same task, completion clears it, and
 * another learner cannot touch it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './helpers/harness.js';

const NOTES = `A relational database is a collection of data organised as tables with rows and columns and related by keys.

Normalisation is the process of organising tables and columns to minimise data redundancy and dependency.

An index is a data structure that speeds up the retrieval of rows at the cost of extra storage and slower writes.

A transaction is a unit of work that is either committed in full or rolled back entirely.`;

const iso = (days) => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

async function setup(t) {
  const h = await createHarness();
  t.after(() => h.close());
  const uploaded = await h.api.upload('databases.txt', Buffer.from(NOTES, 'utf8'), {
    mimeType: 'text/plain',
  });
  assert.equal(uploaded.status, 201, JSON.stringify(uploaded.body));
  const created = await h.api.post('/api/plan', {
    syllabus: 'Relational database\nNormalisation\nTransaction',
    examDate: iso(10),
    minutesPerDay: 40,
    daysPerWeek: 7,
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const plan = created.body.plan;
  const firstDayTasks = plan.days[0].tasks;
  assert.ok(firstDayTasks.length > 0);

  // Simulate time passing: the stored schedule now starts yesterday. No task is
  // created by the test; the existing planned tasks simply became overdue.
  await h.store.updatePlan(plan.id, 'test-learner', (draft) => {
    draft.days = draft.days.map((day, index) => ({
      ...day,
      date: iso(index === 0 ? -1 : -2),
    }));
  });
  return h;
}

test('overdue: counts only planned tasks on earlier dates and matches the listed tasks', async (t) => {
  const h = await setup(t);
  const plan = (await h.api.get(`/api/plan/${(await h.api.get('/api/plan')).body.plans[0].id}`)).body.plan;
  const task = plan.days[0].tasks.find((entry) => entry.status === 'planned');
  assert.ok(task);

  // Any task update recalculates the summary from the stored days.
  const touched = await h.api.patch(`/api/plan/${plan.id}/tasks/${task.id}`, { status: 'planned' });
  assert.equal(touched.status, 200, JSON.stringify(touched.body));
  const expected = touched.body.plan.days
    .filter((day) => day.date < iso(0))
    .flatMap((day) => day.tasks)
    .filter((entry) => entry.status === 'planned').length;
  assert.ok(expected > 0);
  assert.equal(touched.body.plan.summary.overdueTasks, expected);
});

test('overdue: reschedule moves the same task and lowers the count', async (t) => {
  const h = await setup(t);
  const listed = (await h.api.get('/api/plan')).body.plans[0];
  const plan = (await h.api.get(`/api/plan/${listed.id}`)).body.plan;
  const task = plan.days[0].tasks.find((entry) => entry.status === 'planned');
  const before = plan.days.flatMap((day) => day.tasks).filter((entry) => entry.id === task.id).length;
  assert.equal(before, 1, 'the task exists once');

  const moved = await h.api.patch(`/api/plan/${plan.id}/tasks/${task.id}`, { date: iso(0) });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  const copies = moved.body.plan.days.flatMap((day) => day.tasks).filter((entry) => entry.id === task.id);
  assert.equal(copies.length, 1, 'rescheduling must move, not copy');
  const today = moved.body.plan.days.find((day) => day.date === iso(0));
  assert.ok(today.tasks.some((entry) => entry.id === task.id));
  assert.ok(
    moved.body.plan.days
      .filter((day) => day.date < iso(0))
      .flatMap((day) => day.tasks)
      .every((entry) => entry.id !== task.id),
  );
});

test('overdue: completing a task clears it from the overdue count', async (t) => {
  const h = await setup(t);
  const listed = (await h.api.get('/api/plan')).body.plans[0];
  const plan = (await h.api.get(`/api/plan/${listed.id}`)).body.plan;
  const task = plan.days[0].tasks.find((entry) => entry.status === 'planned');

  await h.api.patch(`/api/plan/${plan.id}/tasks/${task.id}`, { status: 'planned' });
  const before = (await h.api.get(`/api/plan/${plan.id}`)).body.plan.summary.overdueTasks;
  const done = await h.api.patch(`/api/plan/${plan.id}/tasks/${task.id}`, { status: 'done' });
  assert.equal(done.status, 200);
  assert.equal(done.body.plan.summary.overdueTasks, before - 1);
});

test('overdue: invalid moves are rejected and another learner cannot touch the plan', async (t) => {
  const h = await setup(t);
  const listed = (await h.api.get('/api/plan')).body.plans[0];
  const plan = (await h.api.get(`/api/plan/${listed.id}`)).body.plan;
  const task = plan.days[0].tasks[0];

  const past = await h.api.patch(`/api/plan/${plan.id}/tasks/${task.id}`, { date: iso(-1) });
  assert.equal(past.status, 400);
  const afterExam = await h.api.patch(`/api/plan/${plan.id}/tasks/${task.id}`, { date: iso(20) });
  assert.equal(afterExam.status, 400);
  const empty = await h.api.patch(`/api/plan/${plan.id}/tasks/${task.id}`, {});
  assert.equal(empty.status, 400);

  const foreign = await h.api.patch(`/api/plan/${plan.id}/tasks/${task.id}`, { status: 'done' }, 'learner-b');
  assert.equal(foreign.status, 404);
  const still = (await h.api.get(`/api/plan/${plan.id}`)).body.plan;
  assert.notEqual(still.days[0].tasks.find((entry) => entry.id === task.id)?.status, 'done');
});

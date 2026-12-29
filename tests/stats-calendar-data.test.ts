import assert from 'node:assert/strict';
import { test } from 'node:test';
import { civilDate, completedCalendar, dueCalendar, localDay } from '../src/review-calendar-data.ts';

// UTC midnight differs from local midnight, and the spring transition is only 23 hours long.
process.env.TZ = 'America/New_York';
const now = new Date('2026-03-08T16:00:00Z');
const today = localDay(now);
const entries = (...dates: (string | Date)[]) => dates.map(at => ({ at }));

test('completed reviews use local civil dates, count repeats and ignore future or impossible timestamps', () => {
  const completed = completedCalendar(entries(
    '2026-03-08T04:59:00Z', '2026-03-08T05:00:00Z', now, now,
    '2026-03-08T17:00:00Z', '2026-03-09', '2026-02-31', new Date(NaN),
  ), now);
  assert.equal(civilDate(today).toISOString(), '2026-03-08T00:00:00.000Z');
  assert.equal(completed.today, today);
  assert.deepEqual(completed.counts, new Map([[today - 1, 1], [today, 3]]));
});

test('due calendar groups old backlog into today and distinguishes same-day from overdue across DST', () => {
  const due = dueCalendar(entries(
    new Date('2026-03-08T04:59:00Z'), '2026-03-07', '2026-03-08',
    new Date('2026-03-09T03:59:00Z'), new Date('2026-03-09T04:00:00Z'),
  ), now);
  assert.equal(due.today, today);
  assert.equal(due.overdue, 2);
  assert.deepEqual(due.counts, new Map([[today, 4], [today + 1, 1]]));
});

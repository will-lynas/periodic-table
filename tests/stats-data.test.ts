import assert from 'node:assert/strict';
import test from 'node:test';
import { createEmptyCard, fsrs, Rating } from 'ts-fsrs';
import { elements } from '../src/elements.ts';
import { getStats } from '../src/stats-data.ts';

const now = new Date('2026-05-03T12:00:00Z');

test('Element statuses and due-now count use only the supplied mode snapshot and catalogued elements', () => {
  const yesterday = new Date('2026-05-02T12:00:00Z');
  const tomorrow = new Date('2026-05-04T12:00:00Z');
  const scheduler = fsrs({ enable_fuzz: false });
  const reviewed = scheduler.next(createEmptyCard(yesterday), yesterday, Rating.Good).card;
  const state = { cards: {
    carbon: { ...reviewed, difficulty: 4.04, scheduled_days: 14, due: now },
    helium: { ...reviewed, difficulty: 4.01, scheduled_days: 13, due: tomorrow },
    oxygen: createEmptyCard(yesterday),
    'hydrogen': { ...reviewed, stability: 1e-10, difficulty: 11, last_review: now, due: tomorrow },
    'unknown-element': { ...reviewed, due: yesterday },
  } };
  const before = JSON.stringify(state);
  const stats = getStats(state, now);
  assert.equal(stats.total, elements.length);
  assert.deepEqual(stats.counts, { 'Not started': elements.length - 3, Learning: 2, Learnt: 1 });
  assert.equal(stats.dueNow, 1);
  assert.deepEqual(stats.rows.map(({ element }) => element.name), elements.map(({ name }) => name).sort((a, b) => a.localeCompare(b, 'en')));
  const rows = new Map(stats.rows.map(row => [row.element.code, row]));
  assert.deepEqual([rows.get('carbon')?.status, rows.get('helium')?.status], ['Learnt', 'Learning']);
  assert.deepEqual([rows.get('oxygen')?.status, rows.get('oxygen')?.due, rows.get('oxygen')?.difficulty, rows.get('oxygen')?.recall], ['Not started', null, null, null]);
  assert.equal(rows.get('carbon')?.due, now);
  assert.equal(rows.get('carbon')?.difficulty, 4.04);
  assert.equal(rows.get('carbon')?.recall, scheduler.get_retrievability(state.cards.carbon, now, false));
  assert.equal(rows.get('hydrogen')?.difficulty, null);
  assert.equal(rows.get('hydrogen')?.recall, null);
  assert.equal(getStats({ cards: {} }, now).dueNow, 0);
  assert.equal(JSON.stringify(state), before);
});

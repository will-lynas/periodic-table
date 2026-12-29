import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createEmptyCard, fsrs, Rating, State } from 'ts-fsrs';
import * as engine from '../src/engine.ts';
import type { Progress } from '../src/engine.ts';

const now = new Date('2026-01-01T12:00:00Z');
const empty: Progress = { version: 1, cards: {} };
const codes = ['carbon', 'carbon', 'helium', 'hydrogen', 'oxygen', 'nitrogen', 'boron', 'neon'];
const firstFive = ['carbon', 'helium', 'hydrogen', 'oxygen', 'nitrogen'];

function card(state: Progress, code: string) {
  const result = state.cards[code];
  assert.ok(result, `Missing FSRS card for ${code}`);
  return result;
}

test('enrolls up to five unseen elements in order, due immediately', () => {
  assert.equal(typeof engine.addFive, 'function', 'Enrollment not implemented');
  const first = engine.addFive(empty, codes, now);
  assert.deepEqual(engine.knownCodes(empty), []);
  assert.deepEqual(engine.getDue(empty, now), []);
  assert.equal(engine.nextDue(empty), null);
  assert.deepEqual(engine.knownCodes(first), firstFive);
  assert.deepEqual(engine.getDue(first, now), firstFive);
  assert.deepEqual(engine.getDue(first, new Date(+now - 1)), []);
  assert.deepEqual(engine.nextDue(first), now);
  assert.deepEqual(card(first, 'carbon'), createEmptyCard(now));

  const later = new Date('2026-01-02T12:00:00Z');
  const second = engine.addFive(first, codes, later);
  assert.deepEqual(engine.knownCodes(second), [...firstFive, 'boron', 'neon']);
  assert.deepEqual(engine.getDue(second, now), firstFive);
  assert.deepEqual(engine.getDue(second, later), engine.knownCodes(second));
  assert.deepEqual(engine.addFive(second, codes, later), second);
  const allowed = new Set(['boron', 'neon']);
  assert.deepEqual(engine.getDue(second, later, allowed), ['boron', 'neon']);
  assert.deepEqual(engine.nextDue(second, allowed), later);
});

const tenMinutesLater = new Date('2026-01-01T12:10:00Z');
const scheduler = fsrs({ enable_fuzz: false, learning_steps: ['10m'], relearning_steps: ['10m'], request_retention: 0.9 });

test('first Good schedules a review in two days', () => {
  const enrolled = engine.addFive(empty, ['carbon'], now);
  const graded = engine.recordAttempt(enrolled, 'carbon', true, now);
  const good = card(graded, 'carbon');
  assert.equal(good.due.toISOString(), '2026-01-03T12:00:00.000Z');
  assert.equal(good.state, State.Review);
  assert.deepEqual(good, scheduler.next(card(enrolled, 'carbon'), now, Rating.Good).card);
  assert.deepEqual(graded.reviewLog, [now.toISOString()]);
  assert.strictEqual(engine.recordAttempt(graded, 'boron', false, now), graded);
});

test('Again schedules ten minutes on each learning miss and logs each answer', () => {
  const enrolled = engine.addFive(empty, ['carbon'], now);
  const first = engine.recordAttempt(enrolled, 'carbon', false, now);
  const again = card(first, 'carbon');
  assert.equal(again.due.toISOString(), tenMinutesLater.toISOString());
  assert.equal(again.state, State.Learning);
  assert.deepEqual(again, scheduler.next(card(enrolled, 'carbon'), now, Rating.Again).card);
  assert.deepEqual(engine.getDue(first, new Date(+tenMinutesLater - 1)), []);
  assert.deepEqual(engine.getDue(first, tenMinutesLater), ['carbon']);
  const second = engine.recordAttempt(first, 'carbon', false, tenMinutesLater);
  const repeated = card(second, 'carbon');
  assert.equal(repeated.due.toISOString(), '2026-01-01T12:20:00.000Z');
  assert.deepEqual(repeated, scheduler.next(again, tenMinutesLater, Rating.Again).card);
  assert.equal(second.retryQueue, undefined);
  assert.deepEqual(second.reviewLog, [now.toISOString(), tenMinutesLater.toISOString()]);
  assert.deepEqual(second.reviewElements, { 0: 'carbon', 1: 'carbon' });
});

test('a due Good after the first miss graduates in one day', () => {
  const enrolled = engine.addFive(empty, ['carbon'], now);
  const first = engine.recordAttempt(enrolled, 'carbon', false, now);
  const scheduledAt = card(first, 'carbon').due;
  const second = engine.recordAttempt(first, 'carbon', true, scheduledAt);
  assert.equal(card(second, 'carbon').due.toISOString(), '2026-01-02T12:10:00.000Z');
  assert.equal(card(second, 'carbon').state, State.Review);
  assert.deepEqual(second.reviewLog, [now.toISOString(), scheduledAt.toISOString()]);
});

test('a lapsed review follows the same ten-minute FSRS relearning step', () => {
  const first = engine.recordAttempt(engine.addFive(empty, ['carbon'], now), 'carbon', true, now);
  const reviewed = card(first, 'carbon');
  const relearnt = engine.recordAttempt(first, 'carbon', false, reviewed.due);
  const lapse = card(relearnt, 'carbon');
  assert.equal(lapse.state, State.Relearning);
  assert.equal(+lapse.due - +reviewed.due, 600_000);
  assert.deepEqual(lapse, scheduler.next(reviewed, reviewed.due, Rating.Again).card);
  assert.deepEqual(engine.getDue(relearnt, new Date(+lapse.due - 1)), []);
  assert.deepEqual(engine.getDue(relearnt, lapse.due), ['carbon']);
  const good = engine.recordAttempt(relearnt, 'carbon', true, lapse.due);
  assert.deepEqual(card(good, 'carbon'), scheduler.next(lapse, lapse.due, Rating.Good).card);
  assert.equal(card(good, 'carbon').state, State.Review);
});

test('stopping a new round removes only its unanswered slots and makes them eligible again', () => {
  const outsideRound = engine.addFive(empty, ['oxygen'], now);
  const enrolled = engine.addFive(outsideRound, ['carbon', 'helium'], now);
  const graded = engine.recordAttempt(enrolled, 'carbon', false, now);
  const round = new Set(['carbon', 'helium']);
  const stopped = engine.stopNewRound(graded, round);
  assert.deepEqual(engine.knownCodes(stopped), ['oxygen', 'carbon']);
  assert.strictEqual(stopped.cards.carbon, graded.cards.carbon);
  assert.strictEqual(stopped.cards.oxygen, graded.cards.oxygen);
  assert.deepEqual(stopped.reviewLog, graded.reviewLog);
  assert.deepEqual(stopped.reviewElements, graded.reviewElements);
  assert.strictEqual(engine.stopNewRound(stopped, round), stopped);
  assert.deepEqual(engine.knownCodes(engine.addFive(stopped, round, now)), ['oxygen', 'carbon', 'helium']);
});

test('legacy Learning step one counts a scheduled Again without changing the saved input card', () => {
  const legacy = fsrs({ enable_fuzz: false }).next(createEmptyCard(now), now, Rating.Good).card;
  assert.equal(legacy.state, State.Learning);
  assert.equal(legacy.learning_steps, 1);
  const snapshot = { version: 1, cards: { carbon: legacy }, retryQueue: ['carbon'] } satisfies Progress;
  const before = JSON.stringify(snapshot);
  const graded = engine.recordAttempt(snapshot, 'carbon', false, legacy.due);
  const again = card(graded, 'carbon');
  assert.equal(again.due.toISOString(), '2026-01-01T12:20:00.000Z');
  assert.equal(again.state, State.Learning);
  assert.equal(again.learning_steps, 0);
  assert.deepEqual(again, scheduler.next({ ...legacy, learning_steps: 0 }, legacy.due, Rating.Again).card);
  assert.deepEqual(graded.retryQueue, ['carbon']);
  assert.equal(JSON.stringify(snapshot), before);
});

test('heatmap counts every attempt but displays only the latest scheduled due for each reviewed element', () => {
  assert.equal(typeof engine.getHeatmapData, 'function', 'Calendar projection not implemented');
  const enrolled = engine.addFive(empty, firstFive, now);
  assert.deepEqual(engine.getHeatmapData(enrolled), { reviews: [], due: [] });
  const missed = engine.recordAttempt(enrolled, 'carbon', false, now);
  const reviewedHelium = engine.recordAttempt(missed, 'helium', true, now);
  const reviewTime = card(reviewedHelium, 'carbon').due;
  const rescheduled = engine.recordAttempt(reviewedHelium, 'carbon', true, reviewTime);
  assert.deepEqual(engine.getHeatmapData(rescheduled), {
    reviews: [{ at: now.toISOString() }, { at: now.toISOString() }, { at: reviewTime.toISOString() }],
    due: [{ at: card(rescheduled, 'carbon').due }, { at: card(rescheduled, 'helium').due }],
  });
  assert.deepEqual(engine.getHeatmapData(rescheduled, new Set(['helium'])), {
    reviews: [{ at: now.toISOString() }], due: [{ at: card(rescheduled, 'helium').due }],
  });
});

test('recall is absent for new cards and uses the original FSRS retrievability for reviewed cards', () => {
  assert.equal(typeof engine.getRecallNow, 'function', 'Recall projection not implemented');
  const enrolled = engine.addFive(empty, firstFive, now);
  const first = engine.recordAttempt(enrolled, 'carbon', true, now);
  const graduated = engine.recordAttempt(first, 'carbon', true, card(first, 'carbon').due);
  const learned = card(graduated, 'carbon');
  assert.equal(engine.getRecallNow(card(enrolled, 'carbon'), now), null);
  assert.equal(engine.getRecallNow(learned, learned.due), fsrs({ enable_fuzz: false }).get_retrievability(learned, learned.due, false));
});

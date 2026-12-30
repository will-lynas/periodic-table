import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { elements } from '../src/elements.ts';
import { learningOrder } from '../src/learning-order.ts';

test('learning order covers the entire element catalogue exactly once', () => {
  assert.equal(learningOrder.length, elements.length);
  assert.deepEqual(new Set(learningOrder), new Set(elements.map(({ code }) => code)));
});

test('learning order matches the JetPunk 2026-12-30 snapshot, including ties', () => {
  // Fingerprint of element codes in the source snapshot's displayed order.
  const fingerprint = createHash('sha256').update(learningOrder.join(',')).digest('hex');
  assert.equal(fingerprint, '75b6609a264318be9d44a6ef17577dd5460a01a8f170bbc6284642a22810a8e6');
});

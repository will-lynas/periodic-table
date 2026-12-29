import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { createEmptyCard } from 'ts-fsrs';
import type * as Engine from '../src/engine.ts';

declare global {
  interface Window {
    ElementsEngine: typeof Engine;
    openGrade: (correct: boolean) => Promise<boolean>;
    releaseLock: () => void;
  }
}

const NAME_KEY = 'element-trainer:progress:v1:name';

async function openTabs(t: TestContext) {
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL('../src/engine.ts', import.meta.url))],
    bundle: true, globalName: 'ElementsEngine', format: 'iife', platform: 'browser', write: false,
  });
  const server = createServer((request, response) => {
    if (request.url === '/engine.js') {
      response.setHeader('content-type', 'text/javascript');
      response.end(bundle.outputFiles[0].text);
    } else {
      response.setHeader('content-type', 'text/html');
      response.end('<!doctype html><title>Elements engine storage fixture</title><script src="/engine.js"></script>');
    }
  });
  t.after(() => { server.closeAllConnections(); server.close(); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}/`;
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });
  t.after(async () => { await browser.close(); });
  const context = await browser.newContext();
  const [first, second] = await Promise.all([context.newPage(), context.newPage()]);
  await Promise.all([first.goto(url), second.goto(url)]);
  return { first, second };
}

test('a stale localStorage cache cannot overwrite a grade even after acquiring the lock', { timeout: 30_000 }, async t => {
  const { first, second } = await openTabs(t);
  const seed = await first.evaluate(key => {
    const { addFive, loadProgress } = window.ElementsEngine;
    const raw = JSON.stringify(addFive(loadProgress('name'), ['carbon']));
    localStorage.setItem(key, raw); // Existing v1 save, without a revision record.
    return raw;
  }, NAME_KEY);
  const winner = await first.evaluate(async key => {
    const { loadProgress, recordAttempt, saveProgress } = window.ElementsEngine;
    const previous = loadProgress('name');
    const saved = await saveProgress('name', previous, recordAttempt(previous, 'carbon', true));
    return saved && localStorage.getItem(key);
  }, NAME_KEY);
  assert.ok(winner && winner !== seed);
  const result = await second.evaluate(async ({ key, seed }) => {
    // Model a renderer that has not received the other tab's storage event
    // but, like Chrome, immediately sees its own writes.
    const { getItem, setItem } = Storage.prototype;
    let writes = 0;
    Storage.prototype.getItem = function (name) {
      return name === key && !writes ? seed : getItem.call(this, name);
    };
    Storage.prototype.setItem = function (name, value) {
      if (name === key) writes++;
      setItem.call(this, name, value);
    };
    const { loadProgress, recordAttempt, saveProgress } = window.ElementsEngine;
    const previous = loadProgress('name');
    const saved = await saveProgress('name', previous, recordAttempt(previous, 'carbon', false));
    return { saved, writes };
  }, { key: NAME_KEY, seed });
  assert.deepEqual(result, { saved: false, writes: 0 });
  await second.reload();
  assert.equal(await second.evaluate(key => localStorage.getItem(key), NAME_KEY), winner);
});

test('a refused write rolls back its revision; a denied readback can retry without a duplicate write', { timeout: 30_000 }, async t => {
  const { first } = await openTabs(t);
  const result = await first.evaluate(async key => {
    const { addFive, loadProgress, recordAttempt, saveProgress } = window.ElementsEngine;
    const blank = loadProgress('name');
    const previous = addFive(blank, ['carbon']);
    if (!await saveProgress('name', blank, previous)) throw new Error('Enrollment failed');
    const updated = recordAttempt(previous, 'carbon', false);
    const save = () => saveProgress('name', previous, updated);
    const { getItem, setItem } = Storage.prototype;
    let writes = 0;
    Storage.prototype.setItem = function (name, value) {
      if (name === key && ++writes === 1) throw new DOMException('Quota', 'QuotaExceededError');
      setItem.call(this, name, value);
      Storage.prototype.getItem = () => {
        Storage.prototype.getItem = getItem;
        throw new DOMException('Readback denied', 'SecurityError');
      };
    };
    const results = [await save(), await save(), await save(), await save()];
    return { results, writes, attempts: loadProgress('name').reviewLog?.length };
  }, NAME_KEY);
  assert.deepEqual(result, { results: [false, false, true, false], writes: 2, attempts: 1 });
});

test('real origin-wide locks serialize concurrent first grades and leave one durable attempt after reload', { timeout: 30_000 }, async (t) => {
  const { first, second } = await openTabs(t);
  assert.equal(await first.evaluate(async () => {
    const { addFive, loadProgress, saveProgress } = window.ElementsEngine;
    const blank = loadProgress('name');
    return saveProgress('name', blank, addFive(blank, ['carbon'], new Date('2026-01-01T12:00:00Z')));
  }), true);

  await Promise.all([first, second].map(page => page.evaluate(() => {
    const { loadProgress, recordAttempt, saveProgress } = window.ElementsEngine;
    const previous = loadProgress('name');
    window.openGrade = correct => saveProgress('name', previous,
      recordAttempt(previous, 'carbon', correct, new Date('2026-01-01T12:00:00Z')));
  })));
  await first.evaluate(key => new Promise<void>(acquired => {
    void navigator.locks.request(key, () => new Promise<void>(release => {
      window.releaseLock = release;
      acquired();
    }));
  }), NAME_KEY);
  const before = await first.evaluate(key => localStorage.getItem(key), NAME_KEY);
  const grades = Promise.all([first.evaluate(() => window.openGrade(false)), second.evaluate(() => window.openGrade(true))]);
  try {
    const queued = await first.evaluate(async key => {
      const deadline = performance.now() + 4_000;
      do {
        const { pending } = await navigator.locks.query();
        if (pending?.filter(lock => lock.name === key).length === 2) return true;
        await new Promise(resolve => setTimeout(resolve, 10));
      } while (performance.now() < deadline);
      return false;
    }, NAME_KEY);
    assert.equal(queued, true, 'Both grades must queue behind the held lock');
    assert.equal(await second.evaluate(key => localStorage.getItem(key), NAME_KEY), before);
    // The other direction uses a different lock and is still writable.
    assert.equal(await second.evaluate(async () => {
      const { addFive, loadProgress, saveProgress } = window.ElementsEngine;
      const blank = loadProgress('find');
      return saveProgress('find', blank, addFive(blank, ['helium'], new Date('2026-01-01T12:00:00Z')));
    }), true);
  } finally {
    await first.evaluate(() => { window.releaseLock(); });
  }
  const committed = await grades;
  assert.deepEqual([...committed].sort(), [false, true], 'The second grade must reject its stale snapshot');
  await second.reload();
  const state = await second.evaluate(() => {
    const { loadProgress } = window.ElementsEngine;
    const name = loadProgress('name');
    const find = loadProgress('find');
    return { log: name.reviewLog, retries: name.retryQueue, reps: name.cards.carbon?.reps, find: Object.keys(find.cards) };
  });
  assert.deepEqual(state, {
    log: ['2026-01-01T12:00:00.000Z'], retries: undefined, reps: 1, find: ['helium'],
  });
});

test('a pending grade survives a closed tab and recovers using only the element storage namespace', { timeout: 30_000 }, async t => {
  const { first, second } = await openTabs(t);
  const legacy = {
    'county-trainer:mode:v1': 'find',
    'county-trainer:progress:v1:name': JSON.stringify({ version: 1, cards: { cornwall: createEmptyCard(new Date('2026-01-01T12:00:00Z')) } }),
    'county-trainer:pending:unattributable': '{',
  };
  const enrolled = await first.evaluate(async legacy => {
    for (const [key, value] of Object.entries(legacy)) localStorage.setItem(key, value);
    const { addFive, loadMode, loadProgress, saveMode, saveProgress } = window.ElementsEngine;
    const blank = loadProgress('name');
    if (loadMode() !== 'name' || Object.keys(blank.cards).length !== 0 || !saveMode('name')) throw new Error('Namespace leak');
    const at = new Date('2026-01-01T12:00:00Z');
    return await saveProgress('name', blank, addFive(blank, ['carbon'], at));
  }, legacy);
  assert.equal(enrolled, true);
  await first.evaluate(key => new Promise<void>(acquired => {
    void navigator.locks.request(key, () => new Promise<void>(release => {
      window.releaseLock = release;
      acquired();
    }));
  }), NAME_KEY);
  const before = await first.evaluate(key => localStorage.getItem(key), NAME_KEY);
  await second.evaluate(() => {
    const { loadProgress, prepareProgressSave, recordAttempt } = window.ElementsEngine;
    const previous = loadProgress('name');
    const after = recordAttempt(previous, 'carbon', false, new Date('2026-01-01T12:00:00Z'));
    void prepareProgressSave('name', previous, after)();
  });
  try {
    await first.waitForFunction(async key => (await navigator.locks.query()).pending?.some(lock => lock.name === key), NAME_KEY);
    assert.equal(await first.evaluate(key => localStorage.getItem(key), NAME_KEY), before);
    await second.close();
  } finally {
    await first.evaluate(() => window.releaseLock());
  }
  await first.reload();
  const recovered = await first.evaluate(async ({ key, legacy }) => {
    const { loadProgress, recoverProgress } = window.ElementsEngine;
    const pending = Object.keys(localStorage).filter(key => key.startsWith('element-trainer:pending:'));
    const opens: { db: string; held: Promise<LockManagerSnapshot> }[] = [];
    const original = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (name, version) {
      opens.push({ db: name, held: navigator.locks.query() });
      return original.call(this, name, version);
    };
    await recoverProgress('name');
    await recoverProgress('name');
    const state = loadProgress('name');
    return { pending, afterPending: pending.map(id => localStorage.getItem(id)),
      primary: localStorage.getItem(key), log: state.reviewLog, revisions: await Promise.all(opens.map(async ({ db, held }) =>
        [db, (await held).held?.map(lock => lock.name)])), legacy: Object.fromEntries(Object.keys(legacy).map(key => [key, localStorage.getItem(key)])),
      mode: localStorage.getItem('element-trainer:mode:v1'), inactive: localStorage.getItem('element-trainer:progress:v1:find') };
  }, { key: NAME_KEY, legacy });
  assert.equal(recovered.pending.length, 1);
  assert.deepEqual(recovered.afterPending, [null]);
  assert.notEqual(recovered.primary, before);
  assert.deepEqual(recovered.log, ['2026-01-01T12:00:00.000Z']);
  assert.deepEqual(recovered.revisions, [['element-trainer:revisions', [NAME_KEY]]]);
  assert.deepEqual(recovered.legacy, legacy);
  assert.equal(recovered.mode, 'name');
  assert.equal(recovered.inactive, null);
});

test('unavailable browser coordination refuses durable writes rather than falling back to unlocked storage', { timeout: 30_000 }, async t => {
  const { first } = await openTabs(t);
  assert.deepEqual(await first.evaluate(async key => {
    const { addFive, loadProgress, saveProgress } = window.ElementsEngine;
    const blank = loadProgress('name');
    const updated = addFive(blank, ['carbon']);
    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
    const noLocks = await saveProgress('name', blank, updated);
    Reflect.deleteProperty(navigator, 'locks');
    Object.defineProperty(window, 'indexedDB', { configurable: true, get() { throw new Error('Storage disabled'); } });
    const noRevisions = await saveProgress('name', blank, updated);
    return { noLocks, noRevisions, raw: localStorage.getItem(key) };
  }, NAME_KEY), { noLocks: false, noRevisions: false, raw: null });
});

test('a malformed pending payload blocks replay before any durable changes in that deck', { timeout: 30_000 }, async t => {
  const { first } = await openTabs(t);
  const result = await first.evaluate(async () => {
    const { addFive, loadProgress, recoverProgress } = window.ElementsEngine;
    const valid = JSON.stringify(addFive(loadProgress('name'), ['carbon'], new Date('2026-01-01T12:00:00Z')));
    localStorage.setItem('element-trainer:pending:one', '');
    localStorage.setItem('element-trainer:pending:two', '');
    const ids = Object.keys(localStorage);
    for (const [index, id] of ids.entries()) {
      localStorage.setItem(id, JSON.stringify({ version: 1, mode: 'name', before: null, after: index ? '{"version":2}' : valid }));
    }
    // Enumerate the actual replay order so the valid record really is first.
    if (Object.keys(localStorage)[0] !== ids[0]) throw new Error('Storage key order changed');
    const before = { ...localStorage };
    let failed = false;
    try { await recoverProgress('name'); }
    catch { failed = true; }
    return { before, after: { ...localStorage }, failed };
  });
  assert.equal(result.failed, true);
  assert.deepEqual(result.after, result.before);
});

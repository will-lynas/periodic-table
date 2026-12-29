import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import type { Browser, BrowserContextOptions, Locator, Page } from 'playwright-core';

let server: Server | undefined;
let browser: Browser | undefined;
let origin: string;
const root = fileURLToPath(new URL('../dist', import.meta.url));
const mime: Record<string, string> = {
  '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript',
  '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.png': 'image/png',
};

test.before(async () => {
  const external = process.env.ELEMENTS_TEST_URL;
  if (external) {
    const url = new URL(external);
    assert.match(url.protocol, /^https?:$/);
    origin = url.origin;
  } else {
    await readFile(resolve(root, 'index.html')).catch(cause => {
      throw new Error('Build dist/ first or set ELEMENTS_TEST_URL', { cause });
    });
    server = createServer(async (req, res) => {
      try {
        const path = decodeURIComponent(new URL(req.url ?? '/', origin).pathname);
        const file = resolve(root, /^\/(?:stats\/?)?$/.test(path) ? 'index.html' : `.${path}`);
        const type = mime[extname(file)];
        if (!file.startsWith(`${root}${sep}`) || !type) throw new Error('Not a site asset');
        const bytes = await readFile(file);
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' }).end(bytes);
      } catch {
        res.writeHead(404).end();
      }
    });
    await new Promise<void>((ready, fail) => {
      server!.once('error', fail);
      server!.listen(0, '127.0.0.1', ready);
    });
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    origin = `http://127.0.0.1:${address.port}`;
  }
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, timeout: 10000 });
});

test.after(async () => {
  try { await browser?.close(); }
  finally { if (server?.listening) await new Promise<void>(ok => server!.close(() => ok())); }
});

async function open(t: TestContext, options?: BrowserContextOptions) {
  assert.ok(browser);
  const context = await browser.newContext({ viewport: { width: 1260, height: 820 }, ...options });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, [], 'Uncaught browser errors');
  });
  page.setDefaultTimeout(2000);
  page.setDefaultNavigationTimeout(8000);
  await page.clock.setFixedTime(new Date('2026-05-03T12:00:00Z'));
  await page.addInitScript(() => { Math.random = () => 0; });
  assert.equal((await page.goto(origin, { waitUntil: 'domcontentloaded' }))?.status(), 200);
  return page;
}

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
const link = (p: Page, name: string) => p.getByRole('link', { name, exact: true });
const heading = (p: Page, name: string | RegExp) => p.getByRole('heading', { name, exact: typeof name === 'string' });
const input = (p: Page) => p.getByRole('combobox', { name: 'Element', exact: true });
const cell = (p: Page, number: number) => p.locator(`.table-tray [data-number="${number}"]`);
const target = (p: Page) => p.locator('.table-tray [data-target="true"]');
const stage = (p: Page, count: number) => p.getByText(`New · ${count} remaining`, { exact: true });
const recent = (p: Page) => p.getByRole('list', { name: 'Recent answers, oldest to newest' }).getByRole('listitem');
const canvas = (p: Page) => p.locator('html').evaluate(el => getComputedStyle(el).backgroundColor);
const stored = (p: Page, mode: 'name' | 'find') => p.evaluate(key => localStorage.getItem(key), `element-trainer:progress:v1:${mode}`);
async function snapshot(p: Page, mode: 'name' | 'find') {
  const bytes = await stored(p, mode);
  assert.ok(bytes);
  return JSON.parse(bytes) as { cards: Record<string, { last_review?: string }>; reviewLog?: string[]; reviewElements?: Record<string, string> };
}
async function start(p: Page, touch = false) {
  const learn = button(p, 'Learn 5 elements');
  await learn.waitFor().catch(cause => { throw new Error('Practice must offer “Learn 5 elements”; publication bootstrap is not acceptance-ready', { cause }); });
  await (touch ? learn.tap() : learn.click());
}
async function focused(node: Locator) {
  assert.equal(await node.evaluate(el => document.activeElement === el), true);
}
async function ungraded(p: Page, before: string | null) {
  assert.equal(await stored(p, 'find'), before, 'Tentative picks must not write a grade');
  assert.equal(await button(p, 'Next').count(), 0);
  assert.equal(await target(p).count(), 0, 'Find must not distinguish the right choice before grading');
}

test('Name it: preview, accessible prompt, invalid input, typed answer and persisted progress', async t => {
  const page = await open(t);
  await button(page, 'Learn 5 elements').waitFor().catch(cause => { throw new Error('Fresh Practice must offer “Learn 5 elements”', { cause }); });
  assert.equal(await page.title(), 'Periodic Table Practice');
  const siteHeading = page.getByRole('heading', { name: 'Periodic Table Practice', exact: true });
  const headingBox = await siteHeading.boundingBox();
  assert.ok(headingBox && headingBox.width <= 1 && headingBox.height <= 1, 'Keep the site heading accessible but not visible');
  assert.doesNotMatch(await page.locator('main').innerText(), /Periodic Table Practice|Counties/);
  await page.locator('link[rel="icon"][type="image/svg+xml"]').evaluate(async link => {
    const image = new Image();
    image.src = (link as HTMLLinkElement).href;
    await image.decode();
  });
  assert.equal(await link(page, 'Practice').getAttribute('aria-current'), 'page');
  assert.equal(await button(page, 'Name it').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('.table-tray [data-number]').count(), 118);
  assert.match(await cell(page, 1).innerText(), /\bH\b/);
  const neutral = await canvas(page);
  const table = page.locator('.table-tray');
  const bounds = await table.boundingBox();
  await start(page);
  await stage(page, 5).waitFor();
  await input(page).waitFor();
  await focused(input(page));
  await page.getByText('Atomic number 1', { exact: true }).waitFor();
  assert.equal(await target(page).count(), 1);
  assert.equal(await target(page).getAttribute('data-number'), '1');
  assert.equal((await target(page).innerText()).trim(), '1');
  assert.equal((await cell(page, 2).innerText()).trim(), '');
  assert.doesNotMatch(await table.ariaSnapshot(), /Hydrogen|Helium/);
  assert.deepEqual(await table.boundingBox(), bounds);
  const submitBox = await button(page, 'Submit').boundingBox();
  const enrolled = await stored(page, 'name');
  assert.equal(Object.keys((await snapshot(page, 'name')).cards).length, 5);

  await input(page).fill('????');
  await page.keyboard.press('Enter');
  assert.equal(await input(page).getAttribute('aria-invalid'), 'true');
  assert.equal(await input(page).inputValue(), '????');
  assert.equal(await stored(page, 'name'), enrolled);
  assert.equal(await button(page, 'Next').count(), 0);
  assert.equal(await canvas(page), neutral);

  await input(page).fill('Zn');
  await button(page, 'Submit').click();
  await page.getByText('Enter a full element name or choose a suggestion.', { exact: true }).waitFor();
  assert.equal(await stored(page, 'name'), enrolled, 'A symbol alone is not a name');

  await input(page).fill('Hydr');
  const option = page.getByRole('option', { name: 'Hydrogen', exact: true });
  await option.waitFor();
  await page.keyboard.press('ArrowDown');
  assert.equal(await option.getAttribute('aria-selected'), 'true');
  assert.equal(await input(page).getAttribute('aria-activedescendant'), await option.getAttribute('id'));
  await page.keyboard.press('Escape');
  assert.equal(await input(page).getAttribute('aria-expanded'), 'false');
  await page.keyboard.press('Enter');
  await option.waitFor();
  assert.equal(await stored(page, 'name'), enrolled, 'Reopening autocomplete must not grade');
  await input(page).fill('Hydrogen');
  await page.keyboard.press('Enter');
  const result = heading(page, /^Correct: Hydrogen/);
  await result.waitFor();
  assert.match(await result.innerText(), /\(H\)/);
  await page.getByText('Atomic number 1', { exact: true }).waitFor();
  assert.notEqual(await canvas(page), neutral);
  assert.deepEqual(await table.boundingBox(), bounds);
  assert.ok(submitBox && Math.abs((await button(page, 'Next').boundingBox())!.y - submitBox.y) <= 1, 'Next replaces Submit in place');
  await focused(button(page, 'Next'));
  assert.deepEqual(Object.values((await snapshot(page, 'name')).reviewElements ?? {}), ['hydrogen']);
  await page.keyboard.press('Enter');
  await page.getByText('Atomic number 2', { exact: true }).waitFor();
  assert.equal(await canvas(page), neutral);
  assert.deepEqual(await recent(page).allTextContents(), ['Newest: Correct']);
  const graded = await stored(page, 'name');
  await link(page, 'Stats').click();
  await heading(page, 'Stats').waitFor();
  assert.equal(new URL(page.url()).pathname, '/stats');
  const statsTable = page.getByRole('table', { name: 'Elements', exact: true });
  assert.equal(await statsTable.getByRole('rowheader').count(), 118);
  assert.match(await statsTable.getByRole('row', { name: /^Hydrogen / }).innerText(), /Learning/i);
  await page.goBack();
  await page.getByText('Atomic number 2', { exact: true }).waitFor();
  assert.deepEqual(await recent(page).allTextContents(), ['Newest: Correct']);
  await page.reload();
  await page.getByText('Atomic number 2', { exact: true }).waitFor();
  assert.equal(await recent(page).count(), 0);
  assert.equal(await stored(page, 'name'), graded);
  assert.equal(await stored(page, 'find'), null);
  assert.equal((await page.goto(new URL('/stats', origin).href))?.status(), 200);
  await heading(page, 'Stats').waitFor();
  assert.equal(await stored(page, 'name'), graded);
});

test('Find it: picks require confirmation, support repick and Escape, save a real wrong choice, and keep decks separate', async t => {
  const page = await open(t);
  await start(page);
  await input(page).waitFor();
  const nameDeck = await stored(page, 'name');
  await button(page, 'Find it').click();
  await start(page);
  await heading(page, 'Find Carbon').waitFor();
  await stage(page, 5).waitFor();
  assert.equal(await input(page).count(), 0);
  assert.equal((await cell(page, 6).innerText()).trim(), '6');
  assert.doesNotMatch(await page.locator('.table-tray').ariaSnapshot(), /Carbon|Helium/);
  const before = await stored(page, 'find');
  const neutral = await canvas(page);
  assert.ok(before);
  await ungraded(page, before);
  assert.equal(await button(page, 'Confirm').count(), 0);
  const grid = page.getByRole('grid');
  await page.keyboard.press('Tab');
  await focused(grid);
  await page.keyboard.press('ArrowRight');
  assert.equal(await grid.getAttribute('aria-activedescendant'), await cell(page, 1).getAttribute('id'));
  assert.equal(await button(page, 'Confirm').count(), 0);
  await page.keyboard.down('Enter');
  await page.getByText('Atomic number 1 selected', { exact: true }).waitFor();
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await ungraded(page, before);
  await cell(page, 6).click();
  await page.getByText('Atomic number 6 selected', { exact: true }).waitFor();
  await ungraded(page, before);
  await page.keyboard.press('Escape');
  await button(page, 'Confirm').waitFor({ state: 'hidden' });
  await ungraded(page, before);
  await cell(page, 6).click();
  await button(page, 'Cancel').click();
  await button(page, 'Confirm').waitFor({ state: 'hidden' });
  await ungraded(page, before);
  await cell(page, 6).click();
  await cell(page, 2).click();
  await page.getByText('Atomic number 2 selected', { exact: true }).waitFor();
  await ungraded(page, before);
  await button(page, 'Confirm').click();
  await heading(page, /^Not quite: Carbon/).waitFor();
  await page.getByText('Atomic number 6', { exact: true }).waitFor();
  await page.getByText(/You chose Helium/).waitFor();
  assert.notEqual(await canvas(page), neutral);
  assert.equal(await target(page).getAttribute('data-number'), '6');
  const wrong = await snapshot(page, 'find');
  assert.equal(wrong.reviewLog?.length, 1);
  assert.deepEqual(Object.values(wrong.reviewElements ?? {}), ['carbon']);
  assert.ok(wrong.cards.carbon.last_review);
  assert.equal(await stored(page, 'name'), nameDeck);
  await page.keyboard.press('Enter');
  await heading(page, 'Find Nitrogen').waitFor();
  assert.deepEqual(await recent(page).allTextContents(), ['Newest: Incorrect']);
  await cell(page, 7).click();
  await page.keyboard.press('Enter');
  await heading(page, /^Correct: Nitrogen/).waitFor();
  const graded = await stored(page, 'find');
  await page.reload();
  await heading(page, 'Find Oxygen').waitFor();
  assert.equal(await button(page, 'Find it').getAttribute('aria-pressed'), 'true');
  assert.equal(await stored(page, 'find'), graded);
  await button(page, 'Give up for now').click();
  await button(page, 'Learn 5 more').waitFor();
  assert.deepEqual(Object.keys((await snapshot(page, 'find')).cards), ['carbon', 'nitrogen']);
  assert.equal(await stored(page, 'name'), nameDeck);
  await button(page, 'Name it').click();
  await page.getByText('Atomic number 1', { exact: true }).waitFor();
  await stage(page, 5).waitFor();
});

for (const [width, height, colorScheme] of [[320, 620, 'dark'], [390, 760, 'light']] as const) {
  test(`${width}px ${colorScheme} touch: the full table and actions fit without moving across recall and reveal`, async t => {
    const page = await open(t, { viewport: { width, height }, hasTouch: true, isMobile: true, colorScheme });
    const neutral = await canvas(page);
    if (colorScheme === 'dark') assert.equal(await page.locator('html').evaluate(el => getComputedStyle(el).colorScheme), 'dark');
    await start(page, true);
    await input(page).waitFor();
    const table = page.locator('.table-tray');
    const original = await table.boundingBox();
    assert.ok(original);
    for (const locator of [table, cell(page, 118), page.getByText('Atomic number 1', { exact: true }), input(page), button(page, 'Submit'), button(page, 'Don’t know')]) {
      const box = await locator.boundingBox();
      assert.ok(box && box.x >= 0 && box.x + box.width <= width + 1 && box.y >= 0 && box.y + box.height <= height, `${locator} must fit in the first viewport`);
    }
    assert.deepEqual(await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth]), [width, width]);
    const action = await button(page, 'Submit').boundingBox();
    await input(page).fill('Hel');
    await page.getByRole('option', { name: 'Helium', exact: true }).tap();
    await heading(page, /^Not quite: Hydrogen/).waitFor();
    assert.notEqual(await canvas(page), neutral);
    assert.deepEqual(await table.boundingBox(), original);
    assert.ok(action && Math.abs((await button(page, 'Next').boundingBox())!.y - action.y) <= 1);
    await button(page, 'Next').tap();
    await input(page).waitFor();
    await button(page, 'Don’t know').tap();
    await heading(page, /^Skipped: Helium/).waitFor();
    assert.equal(await canvas(page), neutral);
    assert.deepEqual(await recent(page).allTextContents(), ['Incorrect', 'Newest: Skipped']);
    await button(page, 'Find it').tap();
    await start(page, true);
    await heading(page, 'Find Carbon').waitFor();
    const before = await stored(page, 'find');
    assert.deepEqual(await table.boundingBox(), original);
    await cell(page, 118).tap();
    await page.getByText('Atomic number 118 selected', { exact: true }).waitFor();
    await ungraded(page, before);
    const confirm = await button(page, 'Confirm').boundingBox();
    assert.ok(confirm && confirm.y + confirm.height <= height);
    await button(page, 'Confirm').tap();
    await page.getByText(/You chose Oganesson \(Og\)/).waitFor();
    assert.deepEqual(await table.boundingBox(), original);
  });
}

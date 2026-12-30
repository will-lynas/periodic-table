import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import type { Browser, BrowserContextOptions, Page } from 'playwright-core';
import { elements } from '../src/elements.ts';
import type { createTable } from '../src/table.ts';

declare global {
  interface Window {
    periodicTableTest: {
      actions: string[];
      table: ReturnType<typeof createTable>;
      mount(options?: Parameters<typeof createTable>[0], picks?: boolean): void;
    };
  }
}

let browser: Browser;
let css: string;
let script: string;
const screenshots = process.env.TABLE_TEST_SCREENSHOTS;

before(async () => {
  const result = await build({
    stdin: {
      resolveDir: fileURLToPath(new URL('..', import.meta.url)),
      contents: `
        import { createTable } from './src/table.ts';
        import './src/table.css';
        const fixture = window.periodicTableTest = {
          actions: [],
          mount(options = {}, picks = false) {
            this.actions = [];
            const tray = document.querySelector('.table-tray');
            const table = createTable(picks ? {
              ...options,
              onPick(code) {
                fixture.actions.push(code);
                table.setSelection(code);
                table.grid.focus();
              },
              onPreview() {
                fixture.actions.push('preview');
                table.setSelection();
              },
            } : options);
            tray.replaceChildren(table.element);
            this.table = table;
          },
        };
        document.addEventListener('keydown', event => {
          if (event.key === 'Enter' && !event.defaultPrevented) fixture.actions.push('bubble');
        });
      `,
    },
    bundle: true, write: false, outdir: 'dist', logLevel: 'silent',
  });
  css = result.outputFiles.find(file => file.path.endsWith('.css'))!.text;
  script = result.outputFiles.find(file => file.path.endsWith('.js'))!.text;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
});
after(async () => { await browser?.close(); });

async function open(t: TestContext, options: BrowserContextOptions = {}) {
  const page = await browser.newPage({ viewport: { width: 1260, height: 820 }, ...options });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
  await page.setContent(`<meta name="viewport" content="width=device-width, initial-scale=1">
    <style>
      :root { color-scheme: light dark; font: 100%/1.45 system-ui, sans-serif; background: light-dark(#f7f7f4, #171f1a); }
      * { box-sizing: border-box; }
      body { margin: 0; }
      .shell { width: min(100% - 1.5rem, 60rem); margin: 5rem auto 0; }
      .table-tray { width: 100%; }
      button { min-block-size: 2.75rem; background: #244a3c; padding: .5rem .875rem; }
    </style><main class="shell"><div class="table-tray"></div></main>`);
  await page.addStyleTag({ content: css });
  await page.addScriptTag({ content: script });
  return page;
}

const cells = (page: Page) => page.locator('.table-tray [data-number]');
const cell = (page: Page, number: number) => page.locator(`.table-tray [data-number="${number}"]`);
const visibleLabels = (page: Page) => cells(page).evaluateAll(nodes => nodes.map(node => (node as HTMLElement).innerText.trim()));
const mount = (page: Page, options: Parameters<typeof createTable>[0] = {}, picks = false) => page.evaluate(([options, picks]) => {
  window.periodicTableTest.mount(options, picks);
}, [options, picks] as const);
const actions = (page: Page) => page.evaluate(() => window.periodicTableTest.actions);

async function quietLabels(page: Page) {
  assert.equal(await page.locator('.table-tray [title]').count(), 0);
  for (const label of await cells(page).evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label') ?? ''))) {
    assert.match(label, /^(?:Atomic number \d+)?$/u);
  }
  const accessibility = await page.locator('.table-tray').ariaSnapshot();
  for (const { name, symbol } of elements) {
    assert.doesNotMatch(accessibility, new RegExp(`\\b${name}\\b`, 'u'));
    assert.doesNotMatch(accessibility, new RegExp(`\\b${symbol}\\b`, 'u'));
  }
}

test('idle shows all 118 symbols and numbers in the standard square-cell layout', async t => {
  const page = await open(t);
  await mount(page);
  assert.equal(await cells(page).count(), 118);
  assert.equal(await page.getByRole('table').count(), 1);
  assert.equal(await page.getByRole('row').count(), 9);
  for (const { number, symbol } of elements) {
    assert.deepEqual((await cell(page, number).innerText()).trim().split(/\s+/u), [`${number}`, symbol]);
  }
  const boxes = await cells(page).evaluateAll(nodes => Object.fromEntries(nodes.map(node => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return [Number(node.getAttribute('data-number')), { x, y, width, height }] as const;
  })));
  assert.equal(Object.keys(boxes).length, 118);
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 0.1, `${a} and ${b}`);
  const step = (boxes[2].x - boxes[1].x) / 17;
  for (const box of Object.values(boxes)) near(box.width, box.height);
  for (const [row, col, start, end] of [
    [1, 1, 1, 1], [1, 18, 2, 2], [2, 1, 3, 4], [2, 13, 5, 10],
    [3, 1, 11, 12], [3, 13, 13, 18], [4, 1, 19, 36], [5, 1, 37, 54],
    [6, 1, 55, 56], [6, 4, 72, 86], [7, 1, 87, 88], [7, 4, 104, 118],
    [8, 4, 57, 71], [9, 4, 89, 103],
  ]) {
    for (let n = start; n <= end; n++) {
      near(boxes[n].x, boxes[1].x + (col - 1 + n - start) * step);
      if (row <= 7) near(boxes[n].y, boxes[1].y + (row - 1) * step);
      else near(boxes[n].y, boxes[57].y + (row - 8) * step);
    }
  }
  assert.ok(boxes[57].y > boxes[87].y + step, 'detached rows should have a visual gap');
  assert.equal(await page.locator('.table-tray [aria-hidden=true]').filter({ hasText: /^\*{1,2}$/u }).count(), 4);
  if (screenshots) await page.screenshot({ path: `${screenshots}/table-idle-1260.png` });
});

for (const width of [320, 390, 1260]) {
  test(`${width}px: numbers stay in their filled-table positions in both modes and on reveal`, async t => {
    const page = await open(t, { viewport: { width, height: 820 }, isMobile: width < 600 });
    const positions = () => page.locator('.element__number').evaluateAll(labels => Object.fromEntries(labels.map(label => {
      const range = document.createRange();
      range.selectNodeContents(label);
      const { x, y, width, height } = range.getBoundingClientRect();
      return [label.textContent, { x, y, width, height }];
    })));
    await mount(page);
    const full = await positions();
    assert.equal(Object.keys(full).length, 118);
    await mount(page, { target: 'helium' });
    assert.deepEqual(await positions(), { 2: full[2] });
    await mount(page, {}, true);
    assert.deepEqual(await positions(), full);
    await mount(page, { target: 'helium', feedback: 'correct' });
    assert.deepEqual(await positions(), full);
  });
}

test('Name it masks everything but the target number; every reveal restores the entire table', async t => {
  const page = await open(t);
  await mount(page);
  const full = await visibleLabels(page);
  const labels = await page.locator('.table-tray').ariaSnapshot();
  async function checkReveal() {
    assert.deepEqual(await visibleLabels(page), full);
    assert.equal(await page.locator('.table-tray').ariaSnapshot(), labels);
  }
  await mount(page, { target: 'oganesson' });
  assert.deepEqual((await visibleLabels(page)).filter(Boolean), ['118']);
  assert.equal(await cell(page, 118).getAttribute('data-target'), 'true');
  const background = (number: number) => cell(page, number).evaluate(node => getComputedStyle(node).backgroundColor);
  assert.notEqual(await background(118), await background(117));
  await quietLabels(page);
  if (screenshots) await page.screenshot({ path: `${screenshots}/table-name-1260.png` });

  await mount(page, { target: 'oganesson', guess: 'helium', feedback: 'incorrect' });
  await checkReveal();
  assert.equal(await cell(page, 118).getAttribute('data-target'), 'true');
  assert.equal(await cell(page, 2).getAttribute('data-guess'), 'true');
  assert.equal(new Set(await Promise.all([background(3), background(2), background(118)])).size, 3);
  await mount(page, { target: 'iron', guess: 'iron', feedback: 'correct' });
  await checkReveal();
  assert.equal(await page.locator('[data-guess]').count(), 0);
  await mount(page, { target: 'roentgenium', feedback: 'skipped' });
  await checkReveal();
});

test('Find it previews without picking, uses Space or Enter to pick, then lets a fresh Enter confirm', async t => {
  const page = await open(t);
  await mount(page, {}, true);
  assert.deepEqual((await visibleLabels(page)).map(Number).sort((a, b) => a - b), elements.map(e => e.number));
  assert.equal(await page.locator('[data-target]').count(), 0);
  await quietLabels(page);
  const grid = page.getByRole('grid');
  await grid.focus();
  await page.keyboard.press('ArrowRight');
  assert.deepEqual(await actions(page), ['preview']);
  assert.equal(await cell(page, 1).getAttribute('id'), await grid.getAttribute('aria-activedescendant'));
  await page.keyboard.down('Enter');
  assert.deepEqual(await actions(page), ['preview', 'hydrogen']);
  assert.equal(await cell(page, 1).getAttribute('aria-selected'), 'true');
  await page.keyboard.down('Enter');
  assert.deepEqual(await actions(page), ['preview', 'hydrogen'], 'holding Enter must not confirm');
  await page.keyboard.up('Enter');
  await page.keyboard.press('Enter');
  assert.deepEqual(await actions(page), ['preview', 'hydrogen', 'bubble']);
  await page.keyboard.press('ArrowDown');
  assert.equal(await cell(page, 1).getAttribute('aria-selected'), 'false');
  assert.equal(await cell(page, 3).getAttribute('id'), await grid.getAttribute('aria-activedescendant'));
  await page.keyboard.press('Space');
  assert.deepEqual(await actions(page), ['preview', 'hydrogen', 'bubble', 'preview', 'lithium']);
  await cell(page, 118).click();
  await cell(page, 118).click();
  assert.equal(await cell(page, 118).getAttribute('aria-selected'), 'true');
  assert.deepEqual((await actions(page)).slice(-2), ['oganesson', 'oganesson']);
  assert.equal(await grid.evaluate(node => document.activeElement === node), true);
  await page.evaluate(() => {
    const fixture = window.periodicTableTest;
    fixture.mount({ view: fixture.table.getView() }, true);
  });
  await grid.focus();
  await page.keyboard.press('ArrowUp');
  assert.equal(await cell(page, 86).getAttribute('id'), await grid.getAttribute('aria-activedescendant'));
});

for (const width of [320, 390]) {
  test(`${width}px mobile: three-digit numbers fit and taps pick without confirming`, async t => {
    const page = await open(t, {
      isMobile: true, hasTouch: true, deviceScaleFactor: 2, viewport: { width, height: 620 },
      colorScheme: width === 320 ? 'light' : 'dark',
    });
    await mount(page, {}, true);
    const geometry = await cell(page, 118).evaluate(node => {
      const marker = node.querySelector('span')!;
      const range = document.createRange();
      range.selectNodeContents(marker);
      const text = range.getBoundingClientRect();
      const box = node.getBoundingClientRect();
      return {
        screen: innerWidth, document: document.documentElement.scrollWidth, text: text.toJSON(), box: box.toJSON(),
        touch: getComputedStyle(node).touchAction, fontSize: parseFloat(getComputedStyle(marker).fontSize),
      };
    });
    assert.equal(geometry.screen, width);
    assert.equal(geometry.document, width);
    assert.ok(geometry.box.x >= 0 && geometry.box.right <= width);
    assert.ok(geometry.text.left >= geometry.box.left && geometry.text.right <= geometry.box.right);
    assert.ok(geometry.text.top >= geometry.box.top && geometry.text.bottom <= geometry.box.bottom);
    assert.ok(geometry.fontSize >= 9);
    assert.equal(geometry.touch, 'auto');
    await cell(page, 118).tap();
    await cell(page, 103).tap();
    assert.deepEqual(await actions(page), ['oganesson', 'lawrencium']);
    assert.equal(await cell(page, 103).getAttribute('aria-selected'), 'true');
    assert.equal(await cell(page, 118).getAttribute('aria-selected'), 'false');
    await quietLabels(page);
    if (screenshots) await page.screenshot({ path: `${screenshots}/table-find-${width}.png` });
  });
}

test('short wide view constrains the stage height without squashing cells', async t => {
  const page = await open(t, { viewport: { width: 1200, height: 480 } });
  await mount(page, { target: 'einsteinium' });
  const stage = await page.locator('.table-tray > *').boundingBox();
  const tile = await cell(page, 99).boundingBox();
  assert.ok(stage && tile);
  assert.ok(stage.height <= 480 - 240, 'leave 15rem for surrounding content');
  assert.ok(Math.abs(tile.width - tile.height) < 0.1);
});

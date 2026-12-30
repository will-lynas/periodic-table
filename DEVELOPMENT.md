# Development

Use Node.js 26 and Chromium. Run `npm ci --include=dev --ignore-scripts` and `npx playwright-core install chromium` if you do not already have the Playwright browser installed.

```sh
npm run build
npm test
npm run test:browser
```

The build checks the app, tests and build script with strict TypeScript before bundling into `dist/`. The practice browser tests serve that directory on loopback. Set `ELEMENTS_TEST_URL=https://elements.lynas.dev` to exercise the deployment in isolated browser contexts instead.

## Practice

**Name it** shows the target position and its atomic number. Type the name or select a suggestion. The search accepts local spelling variants, but atomic numbers and chemical symbols are not names. **Find it** shows the numbers and asks for a named element. Select a square, then confirm. Arrow keys move the preview; Enter selects and a second Enter confirms. Escape clears a selection.

Each mode keeps its own progress in the current browser. Due reviews take priority over new cards. Learn enrols up to five elements not yet in the current deck, in the same familiarity order in both modes. Existing batches keep their saved order. Giving up a new round returns only the unanswered new cards to the pool.

The order in `src/learning-order.ts` uses JetPunk quiz players’ correct-answer rates as a proxy for how familiar each element is, not how common it is in nature. The 2026-12-30 snapshot keeps the source’s displayed order for tied rates (see [Credits](ATTRIBUTIONS.md)). The app stores only the ranked atomic numbers in code and does not fetch the quiz data at runtime.

Each answer counts once. Correct answers use FSRS Good; misses and skips use Again. The scheduler uses 90% retention, a single 10-minute learning and relearning step and no fuzz. Browser storage uses an `element-trainer:` namespace with a pending-write journal, Web Locks and IndexedDB revision checks. Use HTTPS or localhost for practice.

import { elements, resolveElement, searchElements } from './elements.ts';
import type { ChemicalElement } from './elements.ts';
import { addFive, getDue, loadMode, loadProgress, nextDue, prepareProgressSave, recordAttempt, recoverProgress, saveMode, stopNewRound } from './engine.ts';
import type { Mode, Progress } from './engine.ts';
import { createTable } from './table.ts';
import type { TableView } from './table.ts';
import { renderStats } from './stats.ts';

const app = requiredElement('#trainer');
const header = requiredElement('.site-header');
const byCode = new Map(elements.map(chemical => [chemical.code, chemical]));
const elementCodes = new Set(byCode.keys());
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

type Stage = { kind: 'new' | 'review'; count: number };
type Question = { chemical: ChemicalElement; stage: Stage };
type Outcome = 'correct' | 'incorrect' | 'skipped';
type Recall = { kind: 'recall'; question: Question; view?: TableView };
type Feedback = { kind: 'feedback'; question: Question; outcome: Outcome; guess: ChemicalElement | undefined; view: TableView };
type Failed = { kind: 'failed'; retry: () => void };
type Session = {
  progress?: Progress;
  screen?: Recall | Feedback | Failed;
  recent: Outcome[];
  saving: boolean;
  recovery: 'pending' | 'ready' | 'failed';
};
// Exact recent outcomes are session-only and cannot be inferred from the scheduler.
const sessions: Record<Mode, Session> = {
  name: { recent: [], saving: false, recovery: 'pending' },
  find: { recent: [], saving: false, recovery: 'pending' },
};
let mode = loadMode();
const current = () => sessions[mode];
let recallTable: ReturnType<typeof createTable> | undefined;
let wakeTimer: number | undefined;

function requiredElement(selector: string): HTMLElement {
  const node = document.querySelector(selector);
  if (!(node instanceof HTMLElement)) throw new Error(`Missing ${selector}`);
  return node;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(label: string, action: () => void, className = '') {
  const node = element('button', label, className);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

const isStats = () => /^\/stats\/?$/.test(location.pathname);
const nav = element('nav', '', 'site-nav');
nav.setAttribute('aria-label', 'Main');
const links = ([['Practice', '/'], ['Stats', '/stats']] as const).map(([label, path]) => {
  const link = element('a', label);
  link.href = path;
  link.addEventListener('click', event => {
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    if (isStats() === (path === '/stats')) return;
    retainView();
    history.pushState(null, '', path);
    renderView();
  });
  nav.append(link);
  return link;
});
const picker = element('div', '', 'mode-picker');
picker.setAttribute('role', 'group');
picker.setAttribute('aria-label', 'Practice mode');
const modeButtons = ([['name', 'Name it'], ['find', 'Find it']] as const).map(([id, label]) => {
  function select() {
    if (!saveMode(id)) return storageError('Couldn’t save practice mode', select);
    retainView();
    mode = id;
    renderView();
  }
  const control = button(label, () => { if (mode !== id) select(); });
  picker.append(control);
  return { id, control };
});
const tools = element('div', '', 'site-tools');
tools.append(nav, picker);

function retainView() {
  const screen = current().screen;
  if (screen?.kind === 'recall' && recallTable) screen.view = recallTable.getView();
}

function renderStage({ kind, count }: Stage) {
  const row = element('div', '', 'stage-row');
  const summary = element('div', '', 'stage-summary');
  summary.append(element('p', kind === 'new' ? `New · ${count} remaining` : `Review · ${count} due`, 'stage'));
  if (kind === 'new') {
    const stop = button('Give up for now', () => {
      const { progress, saving } = current();
      if (!stop.isConnected || !progress || saving) return;
      const updated = stopNewRound(progress, elementCodes);
      if (updated === progress) showNext();
      else persist(progress, updated, owner => { delete owner.screen; });
    }, 'secondary stage-action');
    summary.append(stop);
  }
  row.append(summary);
  const recentAnswers = current().recent;
  if (!recentAnswers.length) return row;

  const list = element('ol', '', 'recent-answers');
  list.setAttribute('role', 'list');
  list.setAttribute('aria-label', 'Recent answers, oldest to newest');
  const labels = { correct: 'Correct', incorrect: 'Incorrect', skipped: 'Skipped' };
  for (const [index, outcome] of recentAnswers.entries()) {
    const newest = index === recentAnswers.length - 1;
    const label = labels[outcome];
    const item = element('li', '', 'recent-answer');
    item.dataset.outcome = outcome;
    item.append(element('span', newest ? `Newest: ${label}` : label, 'sr-only'));
    list.append(item);
  }
  row.append(list);
  return row;
}

function mount(kind: string, title: string, ...content: Node[]) {
  window.clearTimeout(wakeTimer);
  app.dataset.screen = kind;
  recallTable = undefined;
  const heading = element('h2', title);
  heading.id = 'screen-title';
  heading.tabIndex = -1;
  app.replaceChildren(heading, ...content);
  return heading;
}

function controls(...buttons: HTMLButtonElement[]) {
  const row = element('div', '', 'controls');
  row.append(...buttons);
  return row;
}

function wrapTable(table: HTMLElement) {
  const tray = element('div', '', 'table-tray');
  tray.append(table);
  return tray;
}

function tableTray(options: Parameters<typeof createTable>[0] = {}) {
  return wrapTable(createTable(options).element);
}

const atomicNumber = (chemical: ChemicalElement) => `Atomic number ${chemical.number}`;

function storageError(title: string, retry: () => void, reload = false) {
  const actions = [button('Try again', retry)];
  if (reload) actions.push(button('Reload', () => location.reload(), 'secondary'));
  mount('error', title, controls(...actions)).focus();
}

function persist(previous: Progress, updated: Progress, complete: (session: Session) => void) {
  const ownerMode = mode;
  const owner = current();
  const commit = prepareProgressSave(ownerMode, previous, updated);
  async function save() {
    if (owner.saving) return;
    owner.saving = true;
    let saved = false;
    try { saved = await commit(); }
    catch { /* Treat storage exceptions like a refused write. */ }
    finally { owner.saving = false; }
    if (saved) {
      owner.progress = updated;
      complete(owner);
    } else {
      owner.screen = { kind: 'failed', retry };
    }
    if (mode === ownerMode && (!isStats() || saved)) renderView();
  }
  function retry() { void save(); }
  retry();
}

function learningOrder(unseen: readonly string[], direction: Mode) {
  const shuffled = [...unseen];
  for (let i = 0; i < shuffled.length - 1; i++) {
    const j = i + Math.floor(Math.random() * (shuffled.length - i));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  // Read at enrolment, not when the page first opened. Never write the other deck.
  let other: Progress;
  try { other = loadProgress(direction === 'name' ? 'find' : 'name'); }
  catch { return shuffled; } // A damaged deck must not block its healthy counterpart.
  const recent = new Set([
    ...Object.keys(other.cards).slice(-5),
    ...Object.values(other.reviewElements ?? {}).slice(-5),
  ]);
  // Stable sort keeps each pool random. Defer recent prompts once overlap is unavoidable.
  const priority = (code: string) => recent.has(code) ? 2 : Object.hasOwn(other.cards, code) ? 1 : 0;
  return shuffled.sort((a, b) => priority(a) - priority(b));
}

function showIdle(progress: Progress, focus: boolean, now: Date) {
  const unseen = [...elementCodes].filter(code => !Object.hasOwn(progress.cards, code));
  const started = unseen.length < elementCodes.size;
  const count = Math.min(5, unseen.length);
  const due = nextDue(progress, elementCodes);
  const upcoming = due !== null && due > now;
  const panel = element('div', '', 'answer-panel');
  const detail = element('p', '', 'idle-detail answer-context');
  if (upcoming) {
    const time = element('time', dateFormat.format(due));
    time.dateTime = due.toISOString();
    detail.append('Next review: ', time);
  }
  panel.append(detail);
  let learn: HTMLButtonElement | undefined;
  if (count) {
    const label = started ? `Learn ${count} more` : `Learn ${count} ${count === 1 ? 'element' : 'elements'}`;
    learn = button(label, () => {
      if (current().saving) return;
      const at = new Date();
      if (getDue(progress, at, elementCodes).length) return showNext();
      persist(progress, addFive(progress, learningOrder(unseen, mode), at), owner => { delete owner.screen; });
    });
    panel.append(controls(learn));
  }
  const heading = mount('idle', started ? 'No reviews due' : 'Start learning', element('div', '', 'stage-row'), tableTray(), panel);
  heading.classList.add('sr-only');
  if (focus) (started && learn ? learn : heading).focus();
  if (upcoming) wakeTimer = window.setTimeout(() => {
    if (!current().saving) showNext(!header.contains(document.activeElement));
  }, Math.min(+due - +now + 10, 2 ** 31 - 1));
}

function showFeedback({ question, outcome, guess, view }: Feedback, focus: boolean) {
  const label = outcome === 'correct' ? 'Correct' : outcome === 'incorrect' ? 'Not quite' : 'Skipped';
  const next = button('Next', () => showNext(), 'answer-action');
  const { chemical, stage } = question;
  const tray = tableTray({ target: chemical.code, feedback: outcome, ...(guess ? { guess: guess.code } : {}), view });
  const panel = element('div', '', 'answer-panel');
  const context = element('div', '', 'answer-context');
  const heading = mount('feedback', '', renderStage(stage), tray, panel);
  heading.classList.add('result');
  heading.dataset.outcome = outcome;
  heading.append(element('span', `${label}:`, 'outcome'), ` ${chemical.name} (${chemical.symbol})`);
  const details = element('div', '', 'result-details');
  details.id = 'result-details';
  details.append(element('p', atomicNumber(chemical)));
  if (guess) details.append(element('p', `You chose ${guess.name} (${guess.symbol}).`));
  context.append(heading, details);
  panel.append(context, controls(next));
  next.setAttribute('aria-describedby', `${heading.id} ${details.id}`);
  if (focus) next.focus();
}

function record(question: Question, answer: string | null, view: TableView) {
  const { progress, saving } = current();
  if (!progress || saving) return;
  const correct = answer === question.chemical.code;
  const outcome = correct ? 'correct' : answer ? 'incorrect' : 'skipped';
  const guess = outcome === 'incorrect' && answer ? byCode.get(answer) : undefined;
  persist(progress, recordAttempt(progress, question.chemical.code, correct), owner => {
    owner.recent.push(outcome);
    if (owner.recent.length > 5) owner.recent.shift();
    owner.screen = { kind: 'feedback', question, outcome, guess, view };
  });
}

function showFind(question: Question, focus: boolean, view?: TableView) {
  let selected: string | undefined;
  function answer(code: string | null) {
    if (table.element.isConnected) record(question, code, table.getView());
  }
  function select(code: string) {
    const choice = byCode.get(code);
    if (!choice || !table.element.isConnected || current().saving) return;
    if (!selected) actions.replaceChildren(confirm, cancel);
    selected = code;
    table.setSelection(code);
    selection.textContent = `${atomicNumber(choice)} selected`;
    announcement.textContent = '';
    table.grid.focus({ preventScroll: true });
  }
  function clearSelection() {
    if (!selected) return;
    selected = undefined;
    table.setSelection();
    actions.replaceChildren(skip);
    selection.textContent = '';
    announcement.textContent = 'Selection cleared.';
  }
  function confirmSelection() {
    if (selected) answer(selected);
  }
  function cancelSelection() {
    clearSelection();
    table.grid.focus({ preventScroll: true });
  }
  const table = createTable({ view, onPick: select, onPreview: clearSelection });
  const panel = element('div', '', 'answer-panel');
  const prompt = element('div', '', 'find-prompt answer-context');
  const selection = element('p', '', 'selected-number');
  selection.setAttribute('role', 'status');
  const announcement = element('p', '', 'sr-only');
  announcement.setAttribute('role', 'status');
  const skip = element('button', 'Don’t know', 'secondary answer-action');
  skip.type = 'button';
  skip.addEventListener('click', event => {
    // Cancel or Next can be replaced under the pointer between clicks.
    if (!selected && event.detail <= 1) answer(null);
  });
  const confirm = element('button', 'Confirm', 'answer-action');
  confirm.type = 'button';
  confirm.addEventListener('click', event => {
    if (!selected || current().saving || event.detail > 1) return;
    confirmSelection();
  });
  const cancel = button('Cancel', cancelSelection, 'secondary');
  const actions = controls(skip);
  const heading = mount('recall', `Find ${question.chemical.name}`, wrapTable(table.element), renderStage(question.stage), panel);
  heading.replaceWith(prompt);
  prompt.append(heading, selection);
  panel.append(actions, announcement);
  // The table consumes Enter while previewing a cell; a fresh Enter confirms a pick.
  table.grid.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || !selected || !plainKey(event)) return;
    event.preventDefault();
    if (!event.repeat) confirmSelection();
  });
  for (const region of [table.element, panel, prompt]) {
    region.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !selected || !plainKey(event)) return;
      event.preventDefault();
      cancelSelection();
    });
  }
  recallTable = table;
  if (focus) heading.focus();
}

function showName(question: Question, focus: boolean, view?: TableView) {
  const table = createTable({ target: question.chemical.code, view });
  const form = element('div', '', 'answer-panel');
  const label = element('label', 'Element', 'sr-only');
  label.htmlFor = 'element';
  const input = element('input');
  input.id = 'element';
  input.placeholder = 'Element name';
  input.autocomplete = 'off';
  input.setAttribute('data-1p-ignore', '');
  input.spellcheck = false;
  input.setAttribute('autocorrect', 'off');
  input.setAttribute('autocapitalize', 'none');
  input.setAttribute('enterkeyhint', 'go');
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', 'element-options');
  input.setAttribute('aria-describedby', 'screen-title answer-message');

  const list = element('ul', '', 'suggestions');
  list.id = 'element-options';
  list.hidden = true;
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Element suggestions');
  const message = element('p', '', 'message');
  message.id = 'answer-message';
  message.setAttribute('role', 'status');
  const announcement = element('p', '', 'sr-only');
  announcement.setAttribute('role', 'status');
  const submit = button('Submit', () => submitAnswer(), 'answer-action');
  const skip = button('Don’t know', () => {
    answer(null);
  }, 'secondary');
  const actions = controls(submit);
  actions.append(skip);
  const combobox = element('div', '', 'element-control answer-context');
  combobox.append(label, input, list);
  form.append(combobox, actions, message, announcement);

  let matches: ChemicalElement[] = [];
  let typoOnly = false;
  let options: HTMLLIElement[] = [];
  let active = -1;
  let composing = false;

  function answer(code: string | null) {
    if (form.isConnected) record(question, code, table.getView());
  }

  function highlight(index: number) {
    if (active >= 0) options[active].setAttribute('aria-selected', 'false');
    active = index;
    if (active < 0) {
      input.removeAttribute('aria-activedescendant');
    } else {
      const option = options[active];
      option.setAttribute('aria-selected', 'true');
      input.setAttribute('aria-activedescendant', option.id);
      const top = option.offsetTop;
      const bottom = top + option.offsetHeight;
      if (top < list.scrollTop) list.scrollTop = top;
      else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
    }
  }

  function close() {
    highlight(-1);
    input.setAttribute('aria-expanded', 'false');
    list.hidden = true;
    list.replaceChildren();
    matches = [];
    typoOnly = false;
    options = [];
    announcement.textContent = '';
  }

  function clearMessage() {
    message.textContent = '';
    input.removeAttribute('aria-invalid');
  }

  function choose(option: ChemicalElement) {
    if (!composing) answer(option.code);
  }

  function suggest() {
    close();
    const query = input.value.trim();
    if (!/[\p{L}\p{N}]/u.test(query)) return;
    const suggestions = searchElements(query);
    matches = suggestions.elements.slice(0, 8);
    typoOnly = suggestions.typoOnly;
    if (!matches.length) {
      announcement.textContent = 'No suggestions.';
      return;
    }
    options = matches.map((chemical, i) => {
      const option = element('li', chemical.name);
      option.id = `element-option-${i}`;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', 'false');
      option.addEventListener('mousedown', event => event.preventDefault());
      option.addEventListener('click', () => choose(chemical));
      return option;
    });
    list.append(...options);
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    if (matches.length > 1) highlight(0);
    announcement.textContent = `${matches.length} ${matches.length === 1 ? 'suggestion' : 'suggestions'} available.`;
  }

  input.addEventListener('input', event => {
    clearMessage();
    if (!composing && !('isComposing' in event && event.isComposing)) suggest();
  });
  input.addEventListener('compositionstart', () => { composing = true; close(); });
  input.addEventListener('compositionend', () => { composing = false; suggest(); });
  input.addEventListener('click', () => { if (list.hidden && !composing) suggest(); });
  input.addEventListener('blur', close);
  input.addEventListener('keydown', event => {
    if (composing || !plainKey(event)) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const previous = active; // Opening a closed list starts navigation from no selection.
      if (list.hidden) suggest();
      if (!matches.length) return;
      event.preventDefault();
      const last = matches.length - 1;
      highlight(event.key === 'ArrowDown' ? Math.min(previous + 1, last) : (previous <= 0 ? last : previous - 1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (!event.repeat) {
        if (active >= 0) choose(matches[active]);
        else submitAnswer(!list.hidden && !typoOnly && matches.length === 1 ? matches[0] : undefined);
      }
    } else if (event.key === 'Escape' && !list.hidden) {
      event.preventDefault();
      close();
    }
  });

  function submitAnswer(visibleFallback?: ChemicalElement) {
    if (composing || current().saving) return;
    const chosen = resolveElement(input.value) ?? visibleFallback;
    if (chosen) return answer(chosen.code);
    input.focus();
    if (list.hidden) suggest();
    input.setAttribute('aria-invalid', 'true');
    message.textContent = input.value.trim() ? 'Enter a full element name or choose a suggestion.' : 'Enter an element or choose Don’t know.';
  }

  const heading = mount('recall', atomicNumber(question.chemical), renderStage(question.stage), wrapTable(table.element), form);
  heading.classList.add('atomic-prompt');
  combobox.prepend(heading);
  recallTable = table;
  if (focus) input.focus();
}

function showRecall(screen: Recall, focus: boolean) {
  const render = mode === 'name' ? showName : showFind;
  render(screen.question, focus, screen.view);
}

function showNext(focus = true) {
  const owner = current();
  const { progress } = owner;
  if (!progress || owner.saving) return;
  const now = new Date();
  const due = getDue(progress, now, elementCodes);
  const reviews = due.filter(code => progress.cards[code]?.last_review);
  const review = reviews[reviews.length > 1 ? Math.floor(Math.random() * reviews.length) : 0];
  const chemical = byCode.get(review ?? due[0]);
  if (!chemical) {
    delete owner.screen;
    return showIdle(progress, focus, now);
  }
  const stage: Stage = reviews.length ? { kind: 'review', count: reviews.length } : { kind: 'new', count: due.length };
  owner.screen = { kind: 'recall', question: { chemical, stage } };
  showRecall(owner.screen, focus);
}

function renderView(focus = true) {
  const stats = isStats();
  for (const link of links) {
    if (link.pathname === (stats ? '/stats' : '/')) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  for (const { id, control } of modeButtons) control.setAttribute('aria-pressed', String(mode === id));
  document.title = stats ? 'Stats | Periodic Table Practice' : 'Periodic Table Practice';
  const ownerMode = mode;
  const owner = sessions[ownerMode];
  if (owner.recovery === 'pending') {
    window.clearTimeout(wakeTimer);
    recallTable = undefined;
    delete app.dataset.screen;
    app.replaceChildren();
    return;
  }
  if (owner.recovery === 'failed') return storageError('Couldn’t load progress', () => {
    if (mode === ownerMode && owner.recovery === 'failed') void recover(ownerMode);
  });
  try { owner.progress ??= loadProgress(ownerMode); }
  catch { return storageError('Couldn’t load progress', renderView); }
  if (stats) {
    const { content, renderCalendar } = renderStats(owner.progress);
    const heading = mount('stats', 'Stats', content);
    renderCalendar();
    if (focus) heading.focus();
    return;
  }
  const screen = owner.screen;
  if (screen?.kind === 'recall') return showRecall(screen, focus);
  if (screen?.kind === 'feedback') return showFeedback(screen, focus);
  if (screen?.kind === 'failed') return storageError('Couldn’t save progress', screen.retry, true);
  showNext(focus);
}

function plainKey(event: KeyboardEvent) {
  return !event.defaultPrevented && !event.isComposing && event.keyCode !== 229 &&
    !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
}

app.addEventListener('keydown', event => {
  if (app.dataset.screen !== 'stats' && event.key === 'Enter' && event.repeat && plainKey(event)) event.preventDefault();
});

function refreshIdle() {
  const { progress, saving } = current();
  if (app.dataset.screen !== 'idle' || !progress || saving || !getDue(progress, new Date(), elementCodes).length) return;
  showNext(!header.contains(document.activeElement));
}

window.addEventListener('focus', refreshIdle);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshIdle(); });

async function recover(ownerMode: Mode) {
  const owner = sessions[ownerMode];
  owner.recovery = 'pending';
  if (mode === ownerMode) renderView();
  try {
    await recoverProgress(ownerMode);
    owner.recovery = 'ready';
  } catch { owner.recovery = 'failed'; }
  if (mode === ownerMode) renderView();
}

header.append(tools);
window.addEventListener('popstate', () => { retainView(); renderView(); });
void recover('name');
void recover('find');

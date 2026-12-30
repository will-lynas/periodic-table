import { elements } from './elements.ts';

// A view remembers the keyboard position, never a committed answer.
export type TableView = { readonly cursor?: string };

type TableOptions = {
  target?: string;
  guess?: string;
  view?: TableView;
  onPick?: (code: string) => void;
  onPreview?: () => void;
  feedback?: 'correct' | 'incorrect' | 'skipped';
};

// Periods 6 and 7 use the conventional group-3 markers, with both f rows
// indented so their first cells line up with group 4.
const periods: readonly (readonly (number | '*' | '**' | null)[])[] = [
  [1, ...Array<null>(16).fill(null), 2],
  [3, 4, ...Array<null>(10).fill(null), 5, 6, 7, 8, 9, 10],
  [11, 12, ...Array<null>(10).fill(null), 13, 14, 15, 16, 17, 18],
  range(19, 36),
  range(37, 54),
  [55, 56, '*', ...range(72, 86)],
  [87, 88, '**', ...range(104, 118)],
  [null, null, '*', ...range(57, 71)],
  [null, null, '**', ...range(89, 103)],
];

function range(start: number, end: number) {
  return Array.from({ length: end - start + 1 }, (_, index) => start + index);
}

type Cell = { code: string; row: number; column: number; node: HTMLElement };
let tableId = 0;

export function createTable(options: TableOptions = {}): {
  element: HTMLElement;
  grid: HTMLElement;
  setSelection(code?: string): void;
  getView(): TableView;
} {
  const onPick = !options.target && !options.feedback ? options.onPick : undefined;
  const mode = onPick ? 'find' : options.feedback ? 'feedback' : options.target ? 'name' : 'idle';
  const showSymbols = mode === 'idle' || mode === 'feedback';
  const element = document.createElement('div');
  element.className = 'element';
  element.dataset.mode = mode;
  if (options.feedback) element.dataset.feedback = options.feedback;

  const grid = document.createElement('div');
  grid.className = 'element__grid';
  grid.setAttribute('role', onPick ? 'grid' : 'table');
  grid.setAttribute('aria-label', 'Periodic table');
  grid.setAttribute('aria-rowcount', String(periods.length));
  grid.setAttribute('aria-colcount', '18');
  if (onPick) {
    grid.tabIndex = 0;
    grid.setAttribute('aria-description', 'Arrow keys preview atomic numbers. Enter or Space selects; Enter again confirms.');
  }
  element.append(grid);

  const id = ++tableId;
  const cells = new Map<string, Cell>();
  const rows = periods.map((period, row) => {
    const line = document.createElement('div');
    line.className = 'element__row';
    line.setAttribute('role', 'row');
    line.setAttribute('aria-rowindex', String(row + 1));
    if (row === 7) line.classList.add('element__row--offset');
    grid.append(line);

    const contents: Cell[] = [];
    period.forEach((value, index) => {
      if (value === null) return;
      const column = index + 1;
      const node = document.createElement('div');
      node.style.gridColumn = String(column);
      line.append(node);
      if (typeof value !== 'number') {
        node.className = row < 7 ? 'element__slot' : 'element__key';
        node.setAttribute('aria-hidden', 'true');
        node.textContent = value;
        return;
      }

      const { code, name, number, symbol } = elements[value - 1];
      const target = code === options.target;
      const guess = mode === 'feedback' && code === options.guess && !target;
      node.className = 'element__cell';
      node.dataset.number = String(number);
      node.setAttribute('role', onPick ? 'gridcell' : 'cell');
      node.setAttribute('aria-colindex', String(column));
      if (target) node.dataset.target = 'true';
      if (guess) node.dataset.guess = 'true';
      if (onPick) {
        node.id = `element-${id}-${number}`;
        node.setAttribute('aria-selected', 'false');
        node.addEventListener('click', () => onPick(code));
      }
      if (mode !== 'name' || target) {
        const numberLabel = document.createElement('span');
        numberLabel.className = 'element__number';
        numberLabel.textContent = String(number);
        node.append(numberLabel);
        node.setAttribute('aria-label', showSymbols ? `${name}, atomic number ${number}, ${symbol}` : `Atomic number ${number}`);
      }
      if (showSymbols) {
        const symbolLabel = document.createElement('span');
        symbolLabel.className = 'element__symbol';
        symbolLabel.textContent = symbol;
        node.append(symbolLabel);
      }
      const cell = { code, row, column, node };
      cells.set(code, cell);
      contents.push(cell);
    });
    return contents;
  });

  let cursor = options.view?.cursor ? cells.get(options.view.cursor) : undefined;
  let selected: Cell | undefined;
  let preview: Cell | undefined;

  function updateActiveDescendant() {
    const active = preview ?? selected;
    if (active) grid.setAttribute('aria-activedescendant', active.node.id);
    else grid.removeAttribute('aria-activedescendant');
  }

  function clearPreview() {
    if (!preview) return;
    delete preview.node.dataset.preview;
    preview = undefined;
    updateActiveDescendant();
  }

  function setSelection(code?: string) {
    if (!onPick) return;
    if (selected) {
      delete selected.node.dataset.selected;
      selected.node.setAttribute('aria-selected', 'false');
    }
    selected = code ? cells.get(code) : undefined;
    if (selected) {
      clearPreview();
      cursor = selected;
      selected.node.dataset.selected = 'true';
      selected.node.setAttribute('aria-selected', 'true');
    }
    updateActiveDescendant();
  }

  if (onPick) {
    const order = rows.flat();
    function move(key: string) {
      if (!cursor) return key === 'ArrowLeft' || key === 'ArrowUp' ? order[order.length - 1] : order[0];
      if (key === 'ArrowLeft' || key === 'ArrowRight') {
        const next = order.indexOf(cursor) + (key === 'ArrowLeft' ? -1 : 1);
        return order[(next + order.length) % order.length];
      }
      const next = cursor.row + (key === 'ArrowUp' ? -1 : 1);
      // Keep the current group when possible. Across a gap, move to the
      // nearest occupied column of the adjoining row (ties go to the left).
      const row = rows[next];
      if (!row) return cursor;
      const { column } = cursor;
      return row.reduce((closest, cell) =>
        Math.abs(cell.column - column) < Math.abs(closest.column - column) ? cell : closest);
    }

    grid.addEventListener('blur', clearPreview);
    grid.addEventListener('pointerdown', clearPreview);
    grid.addEventListener('keydown', event => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
          event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      switch (event.key) {
        case 'ArrowLeft': case 'ArrowRight': case 'ArrowUp': case 'ArrowDown':
          event.preventDefault();
          clearPreview();
          cursor = move(event.key);
          preview = cursor;
          preview.node.dataset.preview = 'true';
          updateActiveDescendant();
          options.onPreview?.();
          break;
        case 'Enter': case ' ': {
          // After selection, only a new Enter passes through to the app.
          if (selected && !preview && event.key === 'Enter' && !event.repeat) return;
          event.preventDefault();
          if (preview && !event.repeat) onPick(preview.code);
          break;
        }
        case 'Escape':
          if (!preview) return;
          event.preventDefault();
          clearPreview();
          break;
      }
    });
  }

  return { element, grid, setSelection, getView: () => cursor ? { cursor: cursor.code } : {} };
}

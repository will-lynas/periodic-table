import { elements } from './elements.ts';
import type { ChemicalElement } from './elements.ts';
import { getRecallNow } from './engine.ts';
import type { ProgressData } from './engine.ts';

export const statuses = Object.freeze(['Not started', 'Learning', 'Learnt'] as const);

type Status = (typeof statuses)[number];
type ElementRow = { element: ChemicalElement; difficulty: number | null; recall: number | null } & (
  | { status: 'Not started'; due: null }
  | { status: 'Learning' | 'Learnt'; due: Date }
);

export function getStats(state: Pick<ProgressData, 'cards'>, now = new Date()) {
  const rows = elements.map((element): ElementRow => {
    const card = state.cards[element.code];
    if (!card?.last_review) return { element, status: 'Not started', due: null, difficulty: null, recall: null };
    const { difficulty } = card;
    return {
      element, status: card.scheduled_days >= 14 ? 'Learnt' : 'Learning', due: card.due,
      difficulty: difficulty >= 1 && difficulty <= 10 ? difficulty : null,
      recall: getRecallNow(card, now),
    };
  }).sort((a, b) => a.element.name.localeCompare(b.element.name, 'en'));
  const counts: Record<Status, number> = { 'Not started': 0, Learning: 0, Learnt: 0 };
  let dueNow = 0;
  for (const row of rows) {
    counts[row.status]++;
    if (row.due && row.due <= now) dueNow++;
  }
  return { rows, counts, total: rows.length, dueNow };
}

// specs/design-system/ui-review-2026-10-19-operations.md rule 3 — the numbering counts questions, not pages.
// specs/sas/arrival-sas-rework.md rule 21 — the breakfast and catering sale pages are gone from the arrival.
import stepNumbering from '../sasStepNumbering';

const ARRIVAL = ['intro', 'portal', 'caution', 'options', 'linen', 'linenItems', 'cleaning', 'breakfast', 'recap'];

test('rule 3 — the total counts the questions; opened pages carry the opener\'s number', () => {
  expect(stepNumbering(ARRIVAL, 'intro')).toEqual({ number: 1, total: 8 });
  expect(stepNumbering(ARRIVAL, 'linen')).toEqual({ number: 5, total: 8 });
  expect(stepNumbering(ARRIVAL, 'linenItems')).toEqual({ number: 5, total: 8 });
  expect(stepNumbering(ARRIVAL, 'breakfast')).toEqual({ number: 7, total: 8 });
  expect(stepNumbering(ARRIVAL, 'recap')).toEqual({ number: 8, total: 8 });
});

test('rule 3 — a booked breakfast is a question; an unknown page has no number', () => {
  expect(stepNumbering(['intro', 'breakfast', 'recap'], 'breakfast')).toEqual({ number: 2, total: 3 });
  expect(stepNumbering(['intro', 'recap'], 'nope')).toBeNull();
});

// specs/pricing/pricing-min-nights-per-range.md rule 12 — a one-day range shows one date.
import { displayDateRange } from '../formatters';

test('a range of one day reads as one date', () => {
  // date-literal-ok: pure formatting, nothing compares with today
  expect(displayDateRange('2027-12-24', '2027-12-24')).toBe('24/12/2027');
});
test('a longer range keeps both dates', () => {
  // date-literal-ok: pure formatting, nothing compares with today
  expect(displayDateRange('2027-06-21', '2027-06-27')).toBe('21/06/2027 → 27/06/2027');
});

// specs/devis/devis-created-date-and-home-rows.md rule 3 — the server's local « YYYY-MM-DDTHH:MM » is shown as it
// reads, split, never moved by the browser's zone (a DST-gap time such as 02:30 stays 02:30).
import { displayLocalDate, displayLocalTime } from '../formatters';

test('splits the local ISO into a French date and a time', () => {
  // date-literal-ok: pure formatter input
  const local = '2026-11-28T10:04';
  expect(displayLocalDate(local)).toBe('28/11/2026');
  expect(displayLocalTime(local)).toBe('10:04');
});

test('a time that does not exist in some zones (spring gap) reads unchanged', () => {
  // date-literal-ok: pure formatter input
  expect(displayLocalTime('2027-03-28T02:30')).toBe('02:30');
});

test('nothing reads as a dash for the date and empty for the time', () => {
  expect(displayLocalDate(null)).toBe('—');
  expect(displayLocalTime(null)).toBe('');
});

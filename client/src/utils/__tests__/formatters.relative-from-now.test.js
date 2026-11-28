// specs/devis/devis-created-date-and-home-rows.md §4.2 — `relativeFromNow`, shared by the home's alert cards
// (it was copied in three of them), behaves as each copy did.
import { relativeFromNow } from '../formatters';

const ago = (seconds) => new Date(Date.now() - seconds * 1000).toISOString();

test('buckets: moments, minutes, hours, days', () => {
  expect(relativeFromNow(ago(10))).toBe('il y a quelques instants');
  expect(relativeFromNow(ago(5 * 60))).toBe('il y a 5 min');
  expect(relativeFromNow(ago(2 * 3600))).toBe('il y a 2 h');
  expect(relativeFromNow(ago(50 * 3600))).toBe('il y a 2 j');
});

test('a SQLite UTC timestamp without a zone is read as UTC', () => {
  const sqlite = ago(3 * 3600).slice(0, 19).replace('T', ' ');
  expect(relativeFromNow(sqlite)).toBe('il y a 3 h');
});

test('nothing, or something unreadable, reads as empty', () => {
  expect(relativeFromNow('')).toBe('');
  expect(relativeFromNow(null)).toBe('');
  expect(relativeFromNow('not a date')).toBe('');
});

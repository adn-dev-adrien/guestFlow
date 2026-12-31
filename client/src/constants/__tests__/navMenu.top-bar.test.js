// specs/planning/shell-and-home-day-first.md rule 27 — an entry with `topBar` is an icon of the top bar, never also a menu row.
import { NAV_ENTRIES, TOP_BAR_ENTRIES } from '../navMenu';

vi.mock('../../plugins', () => ({
  default: [{ id: 'p', contributes: { 'nav.items': [{ path: '/a', label: 'A' }, { path: '/b', label: 'B', topBar: true }] } }],
}));

test('each entry is drawn in one place', () => {
  expect(NAV_ENTRIES.map((e) => e.path)).toEqual(['/a']);
  expect(TOP_BAR_ENTRIES.map((e) => e.path)).toEqual(['/b']);
});

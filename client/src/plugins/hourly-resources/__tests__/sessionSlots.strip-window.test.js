// specs/resources/outside-booking-fiche-page.md rule 24 — the half-hour strip opens (and « Recentrer » returns) on the session: its start tile near the left, its end in the window.
import { dayTiles, stripWindowStart } from '../sessionSlots';

const tiles = dayTiles('08:00', '22:00');
const indexOf = (key) => tiles.findIndex((tile) => tile.key === key);
const window8 = (first) => tiles.slice(first, first + 8).map((tile) => tile.key);

test('a 14:00-15:00 session opens with its start tile second from the left and its end inside', () => {
  const first = stripWindowStart({ tiles, visible: 8, startTime: '14:00', endTime: '15:00' });
  expect(first).toBe(indexOf('14:00') - 1);
  expect(window8(first)).toEqual(expect.arrayContaining(['14:00', '14:30']));
});

test('a long session keeps its start visible and brings its end in when the window can hold both', () => {
  const first = stripWindowStart({ tiles, visible: 8, startTime: '10:00', endTime: '13:00' });
  expect(window8(first)).toEqual(expect.arrayContaining(['10:00', '12:30']));
});

test('a session too long for the window keeps its start', () => {
  const first = stripWindowStart({ tiles, visible: 5, startTime: '10:00', endTime: '16:00' });
  expect(tiles.slice(first, first + 5).map((tile) => tile.key)).toContain('10:00');
});

test('near the closing the window stops at the last tile; with no session it opens on the first tile', () => {
  expect(stripWindowStart({ tiles, visible: 8, startTime: '21:00', endTime: '21:30' })).toBe(tiles.length - 8);
  expect(stripWindowStart({ tiles, visible: 8, startTime: '', endTime: '' })).toBe(0);
});

test('on a narrow screen (5 tiles) the session still shows', () => {
  const first = stripWindowStart({ tiles, visible: 5, startTime: '14:00', endTime: '15:00' });
  expect(tiles.slice(first, first + 5).map((tile) => tile.key)).toEqual(expect.arrayContaining(['14:00', '14:30']));
});

import { getBlockedNightConflictInfo } from './reservationConflicts';

// specs/tech/reservations-backend-mvc.md rule 28 — the browser reads the server's blocksPreviousNight / blocksNextNight, never the 10 h / 17 h thresholds.
const stay = (flags, times = {}) => ({ id: 1, startDate: '2026-07-10', endDate: '2026-07-12', checkInTime: '15:00', checkOutTime: '10:00', ...times, ...flags }); // date-literal-ok: pure day arithmetic, nothing compares with today

test('the served flag decides, whatever the times say', () => {
  expect(getBlockedNightConflictInfo('2026-07-09', [stay({ blocksPreviousNight: 1 })])?.type).toBe('early-arrival'); // date-literal-ok: pure day arithmetic, nothing compares with today
  expect(getBlockedNightConflictInfo('2026-07-09', [stay({ blocksPreviousNight: 0 }, { checkInTime: '08:00' })])).toBeNull(); // date-literal-ok: pure day arithmetic, nothing compares with today
  expect(getBlockedNightConflictInfo('2026-07-12', [stay({ blocksNextNight: 1 })])?.type).toBe('late-departure-evening'); // date-literal-ok: pure day arithmetic, nothing compares with today
  expect(getBlockedNightConflictInfo('2026-07-12', [stay({ blocksNextNight: 0 }, { checkOutTime: '19:00' })])).toBeNull(); // date-literal-ok: pure day arithmetic, nothing compares with today
});

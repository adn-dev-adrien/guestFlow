// specs/guest-app/guest-app-arrival-time.md rule 20 — the gate and the shop never open later because of an announced late hour.
const test = require('node:test');
const assert = require('node:assert/strict');

const { computeWindow } = require('../domains/reservations/utils/stayWindow');

const stay = (over = {}) => ({
  startDate: '2026-09-12', endDate: '2026-09-14', checkInTime: '16:00', checkOutTime: '10:00', defaultCheckIn: '15:00', ...over, // date-literal-ok: a recorded value or a pure function's input, never compared with today
});

test('a late hour opens at the lodging hour less 3 h, the check-in stays the real hour', () => {
  const w = computeWindow(stay({ checkInTime: '19:00' }));
  assert.equal(w.start.toISOString(), '2026-09-12T10:00:00.000Z', '15:00 Paris (+02:00) less 3 h = 12:00 Paris'); // date-literal-ok: a recorded value or a pure function's input, never compared with today
  assert.equal(w.checkIn.toISOString(), '2026-09-12T17:00:00.000Z'); // date-literal-ok: a recorded value or a pure function's input, never compared with today
});

test('an early hour opens earlier, as before', () => {
  const w = computeWindow(stay({ checkInTime: '11:00' }));
  assert.equal(w.start.toISOString(), '2026-09-12T06:00:00.000Z'); // date-literal-ok: a recorded value or a pure function's input, never compared with today
  assert.equal(w.checkIn.toISOString(), '2026-09-12T09:00:00.000Z'); // date-literal-ok: a recorded value or a pure function's input, never compared with today
});

test('without the lodging hour on the row the planned hour decides, as before', () => {
  const w = computeWindow(stay({ checkInTime: '19:00', defaultCheckIn: undefined }));
  assert.equal(w.start.toISOString(), '2026-09-12T14:00:00.000Z'); // date-literal-ok: a recorded value or a pure function's input, never compared with today
});

test('the lodging hour equal to the planned one changes nothing', () => {
  assert.equal(computeWindow(stay({ checkInTime: '15:00' })).start.toISOString(), '2026-09-12T10:00:00.000Z'); // date-literal-ok: a recorded value or a pure function's input, never compared with today
});

test('DST: on the spring-forward day the margin stays a real 3 h and the start follows the lodging hour', () => {
  const w = computeWindow(stay({ startDate: '2026-03-29', endDate: '2026-03-31', checkInTime: '20:00', defaultCheckIn: '15:00' })); // date-literal-ok: a recorded value or a pure function's input, never compared with today
  assert.equal(w.start.toISOString(), '2026-03-29T10:00:00.000Z', '15:00 Paris (+02:00) = 13:00Z, less 3 h'); // date-literal-ok: a recorded value or a pure function's input, never compared with today
  const fall = computeWindow(stay({ startDate: '2026-10-25', endDate: '2026-10-27', checkInTime: '20:00', defaultCheckIn: '15:00' })); // date-literal-ok: a recorded value or a pure function's input, never compared with today
  assert.equal(fall.start.toISOString(), '2026-10-25T11:00:00.000Z', '15:00 Paris (+01:00) = 14:00Z, less 3 h'); // date-literal-ok: a recorded value or a pure function's input, never compared with today
});

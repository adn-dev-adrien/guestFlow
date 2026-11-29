// specs/reservations/domain-privatization.md rule 10 — `bookingsIn` is time-aware when the caller gives the window's instants: a session that ends before the
// check-in on the arrival day, or starts after the check-out on the departure day, is outside the event and is not listed.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');

const bath = fx.newResource();
const [ARRIVAL, MIDDLE, DEPARTURE] = ['2026-12-10', '2026-12-11', '2026-12-12']; // date-literal-ok: the suite runs on its own clock, never the real today
const book = (date, startTime, endTime) => fx.insert('resource_bookings', {
  resourceId: bath, reservationId: null, clientName: 'Marie', date, startTime, endTime,
});
book(ARRIVAL, '10:00', '11:00');
book(ARRIVAL, '14:00', '16:00');
book(MIDDLE, '03:00', '04:00');
book(DEPARTURE, '09:00', '10:30');
book(DEPARTURE, '18:00', '19:00');

const listed = (extra = {}) => fx.offer.bookingsIn({ from: ARRIVAL, to: DEPARTURE, ...extra }).map((b) => `${b.date} ${b.start}`);

test('without times every booking of the days is listed, as before', () => {
  assert.equal(listed().length, 5);
});

test('with the window\'s times only the sessions that overlap check-in → check-out are listed', () => {
  assert.deepEqual(listed({ fromTime: '15:00', toTime: '10:00' }), ['2026-12-10 14:00', '2026-12-11 03:00', '2026-12-12 09:00']); // date-literal-ok: the suite runs on its own clock, never the real today
});

test('a session that ends exactly at check-in, or starts exactly at check-out, does not overlap', () => {
  book(ARRIVAL, '13:00', '15:00');
  book(DEPARTURE, '10:00', '11:00');
  const rows = listed({ fromTime: '15:00', toTime: '10:00' });
  assert.ok(!rows.includes('2026-12-10 13:00') && !rows.includes('2026-12-12 10:00'), rows.join(', ')); // date-literal-ok: the suite runs on its own clock, never the real today
});

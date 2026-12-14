// specs/guest-app/guest-app-arrival-time.md rules 8, 21 — a guest who is late (their hour has passed, the arrival not validated) on a stay whose extras baseline is already
// stored: a later hour is accepted, free, never a sale; the stored baseline and the sold lines stay as they were.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, seed, stay, row } = require('./guestArrivalTimeFixture');
const atc = require('../domains/reservations/utils/arrivalTimeChange');
const reservations = require('../domains/reservations/models/reservationsModel');
const stayClock = require('../domains/reservations/models/stayClockModel');
const { todayIso } = require('../shared/localDate');
const { wallClockToDate } = require('../domains/reservations/utils/stayWindow');

seed();

test('a late guest chooses a later hour: accepted, free, the stored baseline and the lines untouched', () => {
  const today = todayIso();
  const id = stay({ startDate: today, checkInTime: '12:00', nights: 2 });
  const now = wallClockToDate(today, '14:30');
  const baseline = stayClock.withNow(now, () => reservations.captureArrivalExtrasBaselineIfDue(id));
  assert.ok(baseline, 'the stay started by the clock: its baseline is stored');
  const linesBefore = JSON.stringify(db.prepare('SELECT * FROM reservation_options WHERE reservationId = ? ORDER BY lineId').all(id));
  const listing = atc.times(id, now);
  assert.equal(listing.closed, null);
  assert.ok(listing.times.length && listing.times.every((entry) => entry.time > '14:30' || entry.current), 'only hours still to come are offered, and the fiche\'s own hour as the current one');
  assert.ok(listing.times.every((entry) => entry.surchargeCents === 0 && entry.owedCents === 0), 'a late guest never owes a surcharge');
  assert.deepEqual(listing.times.filter((entry) => entry.current).map((entry) => entry.time), ['12:00']);
  const quote = atc.quote(id, { time: '18:00', now });
  assert.deepEqual([quote.status, quote.totalCents], [200, 0]);
  const done = atc.apply(id, { time: '18:00', payment: 'none', now });
  assert.equal(done.status, 200, JSON.stringify(done));
  assert.equal(row(id).checkInTime, '18:00');
  assert.equal(row(id).arrivalExtrasBaseline, baseline, 'the baseline is the one captured, not re-captured');
  assert.equal(JSON.stringify(db.prepare('SELECT * FROM reservation_options WHERE reservationId = ? ORDER BY lineId').all(id)), linesBefore);
  assert.equal(atc.apply(id, { time: '13:00', payment: 'note', now }).body.code, 'TIME_UNAVAILABLE', 'an hour already past is not offered');
});

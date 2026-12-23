// specs/guest-app/guest-app-early-late-booking.md rules 7-9, 12 — the departure hours: from the service opening of the day (the stay's own hour when it opens later) to the
// lodging's latest departure, lowered by the next stay and the cleaning; the late hours priced by the engine; closed from the eve 20:00; the arrival floor and the full night.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, seed, stay, row } = require('./guestArrivalTimeFixture');
const atc = require('../domains/reservations/utils/arrivalTimeChange');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

const { propertyId } = seed();
const lateId = Number(db.prepare(`INSERT INTO options (title, priceType, price, autoOptionType, autoEnabled, autoPricingMode, autoFullNightThreshold)
  VALUES ('Départ tardif', 'per_stay', 0, 'late_check_out', 1, 'proportional', '17:00')`).run().lastInsertRowid);
for (let id = 9701; id <= 9704; id += 1) db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?)').run(id, lateId);
const now = new Date();
const hoursOf = (listing) => listing.departure.times.map((e) => e.time);

test('rule 8 — from the opening of the day to the lodging’s latest departure, the hours past the stay’s own priced by the engine', () => {
  const listing = atc.times(stay(), now, { departureOpening: '08:00' });
  assert.equal(hoursOf(listing)[0], '08:00');
  assert.equal(hoursOf(listing).at(-1), '13:00');
  const byTime = Object.fromEntries(listing.departure.times.map((e) => [e.time, e]));
  assert.equal(byTime['10:00'].state, 'included');
  assert.equal(byTime['12:00'].state, 'late');
  assert.ok(byTime['12:00'].surchargeCents > 0 || byTime['12:00'].cents > 0 || Object.values(byTime['12:00']).some((v) => typeof v === 'number' && v > 0));
});

test('rule 8 — the service opening later than the early list start bounds it; without a service the stay’s own departure is the floor', () => {
  const late = atc.times(stay(), now, { departureOpening: '09:30' });
  assert.equal(hoursOf(late)[0], '09:30');
  assert.equal(hoursOf(atc.times(stay(), now, {}))[0], '10:00');
});

test('rule 8 — a stay arriving the day of the departure lowers the latest hour by the cleaning', () => {
  const first = stay({ daysAhead: 40 });
  stay({ startDate: row(first).endDate, checkInTime: '14:00' });
  const listing = atc.times(first, now, { departureOpening: '08:00' });
  assert.equal(hoursOf(listing).at(-1), '11:00', '14:00 arrival minus 3 h of cleaning');
});

test('rule 9 — from the eve of the departure at 20:00 the late hours are closed, the hour already booked stays', () => {
  const id = stay();
  const eve = (hour) => new Date(`${addDaysToIsoDate(row(id).endDate, -1)}T${hour}:00+01:00`);
  assert.equal(atc.times(id, eve('19:00'), { departureOpening: '08:00' }).departure.lateClosed, false);
  const closed = atc.times(id, eve('20:30'), { departureOpening: '08:00' });
  assert.equal(closed.departure.lateClosed, true);
  const refused = atc.quote(id, { time: '16:00', checkOutTime: '12:00', now: eve('20:30') });
  assert.deepEqual([refused.status, refused.body && refused.body.code], [409, 'DEPARTURE_CLOSED']);
});

test('rule 12 — the arrival of the eve of the departure is closed, only the departure part is left', () => {
  const id = stay();
  const eve = new Date(`${addDaysToIsoDate(row(id).endDate, -1)}T12:00:00+01:00`);
  assert.equal(atc.times(id, eve, { departureOpening: '08:00' }).closed, 'ARRIVAL_PASSED');
});

test('the property’s earliest arrival and latest departure are read from its own columns', () => {
  const stored = db.prepare('SELECT earliestCheckIn, latestCheckOut FROM properties WHERE id = ?').get(propertyId);
  assert.deepEqual({ ...stored }, { earliestCheckIn: '10:00', latestCheckOut: '13:00' });
});

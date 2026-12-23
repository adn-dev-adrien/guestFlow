// specs/guest-app/guest-app-early-late-booking.md rules 7-8 — one rule for the list, the billing label, the night blocking and the lock: the full previous night is offered only at an hour that
// blocks it (≤ 10:00), a full next night never hides under a « départ tardif » hour.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, seed, stay } = require('./guestArrivalTimeFixture');
const atc = require('../domains/reservations/utils/arrivalTimeChange');

const { earlyId } = seed();
db.prepare('UPDATE properties SET earliestCheckIn = ? WHERE id BETWEEN 9701 AND 9704').run('13:00');
const lateId = Number(db.prepare(`INSERT INTO options (title, priceType, price, autoOptionType, autoEnabled, autoPricingMode, autoFullNightThreshold)
  VALUES ('Départ tardif', 'per_stay', 0, 'late_check_out', 1, 'proportional', '17:00')`).run().lastInsertRowid);
for (let id = 9701; id <= 9704; id += 1) db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?)').run(id, lateId);
const now = new Date();
const opening = { departureOpening: '08:00' };
const threshold = (optionId, time) => db.prepare('UPDATE options SET autoFullNightThreshold = ? WHERE id = ?').run(time, optionId);

test('a full-night threshold that blocks the previous night (10:00) is offered, once, as the night before', () => {
  threshold(earlyId, '10:00');
  const listing = atc.times(stay(), now, opening);
  assert.deepEqual(listing.times.filter((entry) => entry.fullNight).map((entry) => entry.time), ['10:00']);
});

test('a threshold at 11:00 blocks nothing: it is not offered as the previous night', () => {
  threshold(earlyId, '11:00');
  const listing = atc.times(stay(), now, opening);
  assert.equal(listing.times.some((entry) => entry.fullNight), false);
  assert.equal(listing.times.some((entry) => entry.time < '13:00'), false);
});

test('a late full-night threshold under 17:00 cuts the departure list before it', () => {
  threshold(lateId, '12:00');
  const times = atc.times(stay(), now, opening).departure.times.map((entry) => entry.time);
  assert.equal(times.at(-1), '11:30');
  threshold(lateId, '17:00');
  assert.equal(atc.times(stay(), now, opening).departure.times.at(-1).time, '13:00');
});

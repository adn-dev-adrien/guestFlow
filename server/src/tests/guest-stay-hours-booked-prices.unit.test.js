// specs/guest-app/guest-app-early-late-booking.md rules 6, 14 — once hours are booked (the stay stores its early and late lines), every hour of the pickers keeps its real price.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, seed, stay } = require('./guestArrivalTimeFixture');
const atc = require('../domains/reservations/utils/arrivalTimeChange');
const { timeView } = require('../plugins/guest-app/arrivalTime');

seed();
const lateId = Number(db.prepare(`INSERT INTO options (title, priceType, price, autoOptionType, autoEnabled, autoPricingMode, autoFullNightThreshold)
  VALUES ('Départ tardif', 'per_stay', 0, 'late_check_out', 1, 'proportional', '17:00')`).run().lastInsertRowid);
for (let id = 9701; id <= 9704; id += 1) db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?)').run(id, lateId);
const now = new Date();
const opening = { departureOpening: '08:00' };

test('booked hours — each hour is priced against what is billed, the booked one is « Déjà réservée »', () => {
  const id = stay();
  const done = atc.apply(id, { time: '14:00', checkOutTime: '12:00', payment: 'note', acceptedTotalCents: 7429, now, ...opening });
  assert.equal(done.status, 200, JSON.stringify(done));
  const listing = atc.times(id, now, opening);
  const at = (list, time) => list.find((entry) => entry.time === time);
  assert.deepEqual([at(listing.times, '13:00').surchargeCents, at(listing.times, '13:00').owedCents], [6000, 2000]);
  assert.deepEqual([at(listing.times, '14:00').surchargeCents, at(listing.times, '14:00').owedCents], [4000, 0]);
  assert.deepEqual([at(listing.times, '15:00').surchargeCents, at(listing.times, '15:00').owedCents], [2000, 0]);
  assert.equal(timeView(at(listing.times, '13:00')).priceLabel.startsWith('+ '), true);
  assert.equal(timeView(at(listing.times, '14:00')).priceLabel, 'Déjà réservée');
  assert.equal(timeView(at(listing.times, '16:00')).priceLabel, 'Incluse');
  assert.equal(timeView(at(listing.times, '15:00')).priceLabel.startsWith('+'), false);
  const out = listing.departure.times;
  assert.deepEqual([at(out, '13:00').surchargeCents, at(out, '13:00').owedCents], [5143, 1714]);
  assert.deepEqual([at(out, '12:00').surchargeCents, at(out, '12:00').owedCents, at(out, '12:00').current], [3429, 0, true]);
  assert.equal(timeView(at(out, '12:00')).priceLabel, 'Déjà réservée');
  assert.equal(timeView(at(out, '10:00')).priceLabel, 'Incluse');
});

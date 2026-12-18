const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const { testDb, insertRow, settings, property } = require('./testDb');

// specs/pricing/tariff-recipes.md §3.4 rule 20bis — the maximum stay, mirror of the minimum: a per-range
// override wins over the season default, the MOST RESTRICTIVE ceiling across the nights touched wins,
// and absent/NULL means unlimited (what every existing property carries).

function createDb({ seasons }) {
  const db = testDb();
  settings(db, { vatRate: 10 });
  property(db, { id: 1, name: 'Lodge', defaultCheckIn: '16:00' });
  seasons.forEach((s, i) => {
    insertRow(db, 'pricing_rules', {
      id: i + 1, propertyId: 1, label: s.label, pricePerNight: 100, dateRanges: JSON.stringify(s.ranges), minNights: s.minNights ?? 1, maxNights: s.maxNights ?? null,
    });
  });
  return db;
}

const BASE = {
  propertyId: 1, checkInTime: '16:00', checkOutTime: '10:00', adults: 2, children: 0, teens: 0, babies: 0,
  selectedOptions: [], customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '',
};
const quote = (db, startDate, endDate) => calculateReservationQuote({ ...BASE, db, startDate, endDate });

test('no ceiling configured → unlimited, nothing breached (every existing property)', () => {
  const db = createDb({ seasons: [{ label: 'Annuel', ranges: [{ startDate: '2026-01-01', endDate: '2026-12-31' }] }] });
  const q = quote(db, '2026-05-01', '2026-07-01'); // 61 nights
  assert.equal(q.requiredMaxNights, null);
  assert.equal(q.maxNightsBreached, false);
  db.close();
});

test('a 7-night ceiling: 7 nights pass, 8 breach', () => {
  const db = createDb({ seasons: [{ label: 'Annuel', maxNights: 7, ranges: [{ startDate: '2026-01-01', endDate: '2026-12-31' }] }] });
  const ok = quote(db, '2026-05-01', '2026-05-08');
  assert.equal(ok.nights, 7);
  assert.equal(ok.requiredMaxNights, 7);
  assert.equal(ok.maxNightsBreached, false);

  const tooLong = quote(db, '2026-05-01', '2026-05-09');
  assert.equal(tooLong.nights, 8);
  assert.equal(tooLong.maxNightsBreached, true);
  // The price is still computed — the ceiling is a save-time guard, not a quote failure.
  assert.ok(tooLong.finalPrice > 0);
  db.close();
});

test('the MOST RESTRICTIVE ceiling across the nights touched wins', () => {
  const db = createDb({ seasons: [
    { label: 'Basse', maxNights: 14, ranges: [{ startDate: '2026-01-01', endDate: '2026-06-30' }] },
    { label: 'Haute', maxNights: 7, ranges: [{ startDate: '2026-07-01', endDate: '2026-08-31' }] },
  ] });
  // A stay straddling both takes the 7 of the high season, not the 14 of the low one.
  const q = quote(db, '2026-06-28', '2026-07-08'); // 10 nights across the boundary
  assert.equal(q.requiredMaxNights, 7);
  assert.equal(q.maxNightsBreached, true);
  assert.deepEqual(q.maxNightsRules.map((r) => [r.label, r.maxNights]).sort(), [['Basse', 14], ['Haute', 7]].sort());
  db.close();
});

test('a season without a ceiling does not lift a neighbour\'s', () => {
  const db = createDb({ seasons: [
    { label: 'Libre', ranges: [{ startDate: '2026-01-01', endDate: '2026-06-30' }] },
    { label: 'Plafonnée', maxNights: 7, ranges: [{ startDate: '2026-07-01', endDate: '2026-08-31' }] },
  ] });
  const q = quote(db, '2026-06-28', '2026-07-08');
  assert.equal(q.requiredMaxNights, 7);
  assert.equal(q.maxNightsBreached, true);
  db.close();
});

test('a per-range override wins over the season default, blank inherits', () => {
  const db = createDb({ seasons: [{
    label: 'Annuel', maxNights: 14,
    ranges: [
      { startDate: '2026-01-01', endDate: '2026-06-30', maxNights: 3 },
      { startDate: '2026-07-01', endDate: '2026-12-31' },
    ],
  }] });
  assert.equal(quote(db, '2026-05-01', '2026-05-05').requiredMaxNights, 3);  // override
  assert.equal(quote(db, '2026-09-01', '2026-09-05').requiredMaxNights, 14); // inherits
  assert.equal(quote(db, '2026-05-01', '2026-05-05').maxNightsBreached, true); // 4 nights > 3
  db.close();
});

test('a zero-night selection reports no ceiling and no breach', () => {
  const db = createDb({ seasons: [{ label: 'Annuel', maxNights: 7, ranges: [{ startDate: '2026-01-01', endDate: '2026-12-31' }] }] });
  const q = quote(db, '2026-05-01', '2026-05-01');
  assert.equal(q.requiredMaxNights, null);
  assert.equal(q.maxNightsBreached, false);
  db.close();
});

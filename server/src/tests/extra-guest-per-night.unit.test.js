const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const { computeExtraGuestSurcharge } = require('../domains/pricing/utils/pricing');
const { testDb, insertRow, property } = require('./testDb');

// specs/pricing/tariff-recipes.md §3.6 rules 37-38 + §3.10 rule 55 — the per-night extra-guest
// supplement follows the season curve; the six D-cases must match to the cent. Tiers are provided
// explicitly for nights 2..7 here; the single-tier + carry-forward form is covered by
// tier-carry-forward.unit.test.js.

// specs/pricing/tariff-recipes.md §3.6 rule 37 — the source document's §6 cumulative discount table,
// converted to the marginal night prices the engine bills.
const DISCOUNT_TABLE = { 2: 24, 3: 33, 4: 38, 5: 41, 6: 43, 7: 45 };
const r2 = (v) => Math.round(v * 100) / 100;
const tiersFor = (base) => {
  let previousTotal = base;
  return JSON.stringify(Object.entries(DISCOUNT_TABLE).map(([night, pct]) => {
    const total = r2(base * Number(night) * (1 - pct / 100));
    const tier = { nightNumber: Number(night), extraNightPrice: r2(total - previousTotal) };
    previousTotal = total;
    return tier;
  }));
};

function createDb({ perNight = true, seasonOverride = null } = {}) {
  const db = testDb();
  property(db, { id: 1, name: 'Aventura Lodge', basePriceIncludedGuests: 2, extraGuestPrice: 27, extraGuestPriceUnit: perNight ? 'per_night' : 'per_stay' });
  const seasons = [
    { id: 1, label: 'Basse saison', price: 179, ranges: [
      { startDate: '2026-01-01', endDate: '2026-07-03' }, { startDate: '2026-08-29', endDate: '2026-12-31' }] },
    { id: 2, label: 'Moyenne saison', price: 216, ranges: [
      { startDate: '2026-07-04', endDate: '2026-07-10' }, { startDate: '2026-08-22', endDate: '2026-08-28' }] },
    { id: 3, label: 'Haute saison', price: 247, ranges: [{ startDate: '2026-07-11', endDate: '2026-08-21' }] },
  ];
  for (const s of seasons) {
    insertRow(db, 'pricing_rules', {
      id: s.id, propertyId: 1, label: s.label, pricePerNight: s.price, pricingMode: 'progressive',
      progressiveTiers: tiersFor(s.price), dateRanges: JSON.stringify(s.ranges),
      extraGuestPrice: seasonOverride && seasonOverride.seasonId === s.id ? seasonOverride.price : null,
    });
  }
  return db;
}

const BASE = {
  propertyId: 1, checkInTime: '16:00', checkOutTime: '10:00', children: 0, teens: 0, babies: 0,
  selectedOptions: [], customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '',
};

const CASES = [
  // [label, adults, children, start, end, accommodation, extraSurcharge, total]
  ['D1 2p 1n LOW', 2, 0, '2026-04-06', '2026-04-07', 179.00, 0, 179.00],
  ['D2 2p 2n LOW', 2, 0, '2026-04-06', '2026-04-08', 272.08, 0, 272.08],
  ['D3 2p 3n MID', 2, 0, '2026-07-04', '2026-07-07', 434.16, 0, 434.16],
  ['D4 4p 3n HIGH (2 adults + 2 children billed alike)', 2, 2, '2026-07-13', '2026-07-16', 496.47, 108.54, 605.01],
  ['D5 5p 7n HIGH', 5, 0, '2026-07-13', '2026-07-20', 950.95, 311.85, 1262.80],
  ['D6 3p 2n MID', 3, 0, '2026-07-04', '2026-07-06', 328.32, 41.04, 369.36],
];

for (const [label, adults, children, startDate, endDate, accommodation, surcharge, total] of CASES) {
  test(`engine total — ${label}`, () => {
    const db = createDb();
    const q = calculateReservationQuote({ ...BASE, db, adults, children, startDate, endDate });
    assert.equal(q.baseAccommodationPrice, accommodation);
    assert.equal(q.extraGuestSurcharge, surcharge);
    assert.equal(q.finalPrice, total);
    assert.equal(q.extraGuestPriceUnit, 'per_night');
    db.close();
  });
}

test('ratio total exposed for the client label: 3 nights → 2.01, 7 nights → 3.85', () => {
  const db = createDb();
  const q3 = calculateReservationQuote({ ...BASE, db, adults: 4, startDate: '2026-07-13', endDate: '2026-07-16' });
  assert.equal(q3.extraGuestNightlyRatioTotal, 2.01);
  const q7 = calculateReservationQuote({ ...BASE, db, adults: 5, startDate: '2026-07-13', endDate: '2026-07-20' });
  assert.equal(q7.extraGuestNightlyRatioTotal, 3.85);
  db.close();
});

test('per_stay property keeps the legacy flat surcharge (regression guarantee)', () => {
  const db = createDb({ perNight: false });
  const q = calculateReservationQuote({ ...BASE, db, adults: 5, startDate: '2026-07-13', endDate: '2026-07-20' });
  assert.equal(q.extraGuestSurcharge, 81); // 3 × 27, no nights multiplier, no discount
  assert.equal(q.extraGuestPriceUnit, 'per_stay');
  assert.equal(q.extraGuestNightlyRatioTotal, null);
  db.close();
});

test('per-season extraGuestPrice override wins over the property unit price', () => {
  const db = createDb({ seasonOverride: { seasonId: 3, price: 30 } }); // HIGH bills 30 instead of 27
  const q = calculateReservationQuote({ ...BASE, db, adults: 3, startDate: '2026-07-13', endDate: '2026-07-15' });
  // 1 extra guest × 30 × (1 + night-2 ratio of the document table) = 45.60
  assert.equal(q.extraGuestSurcharge, 45.6);
  db.close();
});

test('offered surcharge still zeroes the billed amount but keeps the original', () => {
  const db = createDb();
  const q = calculateReservationQuote({
    ...BASE, db, adults: 5, startDate: '2026-07-13', endDate: '2026-07-20', extraGuestSurchargeOffered: true,
  });
  assert.equal(q.extraGuestSurcharge, 0);
  assert.equal(q.extraGuestSurchargeOriginal, 311.85);
  db.close();
});

test('pure helper: fixed-mode season yields ratio 1 per night (plain per-night fee)', () => {
  const rules = [{ id: 1, pricePerNight: 100, pricingMode: 'fixed', dateRanges: JSON.stringify([{ startDate: '2026-05-01', endDate: '2026-05-31' }]) }];
  const nights = [
    { date: '2026-05-01', price: 100 }, { date: '2026-05-02', price: 100 }, { date: '2026-05-03', price: 100 },
  ];
  const out = computeExtraGuestSurcharge({ unit: 'per_night', extraGuestCount: 2, propertyUnitPrice: 10, nightlyBreakdown: nights, rules });
  assert.equal(out.total, 60); // 2 × 10 × 3 nights
  assert.equal(out.ratioTotal, 3);
});

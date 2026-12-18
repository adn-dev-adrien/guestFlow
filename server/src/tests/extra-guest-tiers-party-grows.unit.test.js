const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const { testDb, insertRow, property } = require('./testDb');

// specs/pricing/tariff-events-and-extra-guest-tiers.md §3 rule 23 — spec review 2026-10-27 (H2).
// A Lodge stay sold for 2 (nobody above the included guests) stored « no tiers » in its tariff
// snapshot, because the tier table was only resolved when someone was billed. Adding a teen later
// replayed that empty table and fell back to the property's single price, 0 €: the newcomer was
// never billed. The tiers are now resolved and stored whatever the count at the sale.

function createDb() {
  const db = testDb();
  property(db, { id: 1, name: 'Aventura Lodge', depositPercent: 0, basePriceIncludedGuests: 2, extraGuestPriceUnit: 'per_night' });
  insertRow(db, 'pricing_rules', {
    id: 1, propertyId: 1, pricePerNight: 200, dateRanges: '[{"startDate":"2026-01-01","endDate":"2027-12-31"}]',
    extraGuestTiers: JSON.stringify([{ fromNight: 1, price: 15 }, { fromNight: 2, price: 8 }]),
  });
  return db;
}

const STAY = {
  propertyId: 1, checkInTime: '16:00', checkOutTime: '10:00', children: 0, babies: 0,
  customOptions: [], selectedResources: [], selectedOptions: [], discountPercent: 0, customPrice: '',
  platform: 'direct', startDate: '2027-04-19', endDate: '2027-04-22',
};

test('a stay sold for the included guests stores the tier table it was sold under', () => {
  const db = createDb();
  const sold = calculateReservationQuote({ ...STAY, db, adults: 2, teens: 0 });
  assert.equal(sold.extraGuestSurcharge, 0);
  assert.deepEqual(sold.tariffSnapshot.extraGuestTiers, [{ fromNight: 1, price: 15 }, { fromNight: 2, price: 8 }]);
  db.close();
});

test('a teen added after the sale is billed 15 + 8 + 8 = 31 €, as a fresh quote would', () => {
  const db = createDb();
  const sold = calculateReservationQuote({ ...STAY, db, adults: 2, teens: 0 });
  const grown = calculateReservationQuote({ ...STAY, db, adults: 2, teens: 1, lockedTariff: sold.tariffSnapshot });
  assert.equal(grown.extraGuestCount, 1);
  assert.equal(grown.extraGuestSurcharge, 31);
  const fresh = calculateReservationQuote({ ...STAY, db, adults: 2, teens: 1 });
  assert.equal(fresh.extraGuestSurcharge, 31);
  db.close();
});

test('a later recipe change does not reach the grown party — the sold table wins', () => {
  const db = createDb();
  const sold = calculateReservationQuote({ ...STAY, db, adults: 2, teens: 0 });
  db.prepare('UPDATE pricing_rules SET extraGuestTiers = ?')
    .run(JSON.stringify([{ fromNight: 1, price: 30 }, { fromNight: 2, price: 20 }]));
  const grown = calculateReservationQuote({ ...STAY, db, adults: 4, teens: 0, lockedTariff: sold.tariffSnapshot });
  assert.equal(grown.extraGuestSurcharge, 62, '2 × (15 + 8 + 8)');
  db.close();
});

test('a stay sold on a season without tiers stores an explicit empty table', () => {
  const db = createDb();
  db.prepare('UPDATE pricing_rules SET extraGuestTiers = NULL').run();
  const sold = calculateReservationQuote({ ...STAY, db, adults: 2, teens: 0 });
  assert.deepEqual(sold.tariffSnapshot.extraGuestTiers, []);
  db.close();
});

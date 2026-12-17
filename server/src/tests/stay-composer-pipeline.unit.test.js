// specs/reservations/domain-privatization.md rules 13, 15, 16, 18, 20 (SDK 2.41.0) — the seam a plugin composes a stay through: its nights, its tax and its
// schedule replace the one-property engine's, only the quote of a composed stay carries `composition`, and every other quote is untouched.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const registry = require('../plugins/sdk/registry');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const { createContext } = require('../plugins/sdk/createContext');
const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
const { refreshReadViews } = require('../db/readViews');

const SCHEMA = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');
const ID = 'fake-composer';
const inDays = (days) => addDaysToIsoDate(todayIso(), days);
const [D0, D1, D2] = [inDays(40), inDays(41), inDays(42)];

function seed() {
  const db = new Database(':memory:');
  db.exec(SCHEMA);
  refreshReadViews(db);
  db.prepare("INSERT INTO properties (id, name, maxGuests, touristTaxPerDayPerPerson, basePriceIncludedGuests, extraGuestPrice) VALUES (1, 'Gîte', 4, 1.5, 2, 20)").run();
  db.prepare(`INSERT INTO pricing_rules (id, propertyId, pricePerNight, dateRanges, minNights)
    VALUES (1, 1, 100, ?, 3)`).run(JSON.stringify([{ startDate: inDays(-365), endDate: inDays(730) }]));
  return db;
}

const STAY = {
  propertyId: 1, adults: 4, children: 0, teens: 0, babies: 0, checkInTime: '16:00', checkOutTime: '10:00',
  startDate: D0, endDate: D2, selectedOptions: [], customOptions: [], selectedResources: [], discountPercent: 0,
};

const COMPOSED = {
  nightly: [{ date: D0, price: 250, seasonLabel: 'Fête' }, { date: D1, price: 250, seasonLabel: 'Fête' }],
  touristTax: { total: 7.25, perProperty: [{ propertyId: 1, propertyName: 'Gîte', adults: 4, children: 0, teens: 0, babies: 0, share: 7.25 }] },
  schedule: { depositPercent: 50, depositEnabled: 1, depositDueDays: 3, balanceDaysBefore: 10 },
  composition: { plugin: ID, lines: [{ kind: 'property', label: 'Gîte', amount: 500 }], info: [] },
};

function declare(compose) {
  registry.configure({ isActive: (id) => id === ID, allows: () => true });
  createContext(ID, { db: null }).stayComposer({ compose });
}

test.afterEach(() => { registry.discard(ID); registry.reset(); });

test('a stay no composer answers for is priced exactly as before, with no composition key', () => {
  const db = seed();
  const plain = calculateReservationQuote({ ...STAY, db });
  declare(() => null);
  const asked = calculateReservationQuote({ ...STAY, db });
  assert.deepEqual(Object.keys(asked).sort(), Object.keys(plain).sort());
  assert.equal(asked.finalPrice, plain.finalPrice);
  assert.equal(asked.touristTaxTotal, plain.touristTaxTotal);
  assert.equal('composition' in asked, false);
});

test('rule 13 — a composed stay is priced from the composer\'s nights, with no extra-guest surcharge of its own', () => {
  const db = seed();
  const plain = calculateReservationQuote({ ...STAY, db });
  assert.ok(plain.extraGuestSurcharge > 0, 'the one-property engine surcharges the two guests above the two included');
  declare(() => COMPOSED);
  const quote = calculateReservationQuote({ ...STAY, db });
  assert.equal(quote.nights, 2);
  assert.deepEqual(quote.nightlyBreakdown.map((n) => [n.date, n.price, n.seasonLabel]), [[D0, 250, 'Fête'], [D1, 250, 'Fête']]);
  assert.equal(quote.extraGuestSurcharge, 0);
  assert.equal(quote.totalPrice, 500);
  assert.equal(quote.finalPrice, 500);
  assert.deepEqual(quote.composition, COMPOSED.composition);
});

test('rule 15 — the one property\'s minimum stay is not judged on a composed stay', () => {
  const db = seed();
  assert.equal(calculateReservationQuote({ ...STAY, db }).minNightsBreached, true, 'the property wants 3 nights');
  declare(() => COMPOSED);
  const quote = calculateReservationQuote({ ...STAY, db });
  assert.equal(quote.minNightsBreached, false);
  assert.equal(quote.maxNightsBreached, false);
  assert.equal(quote.changeoverBreached, false);
});

test('rule 18 — the tourist tax of a composed stay is the composer\'s total, not the lead property\'s arithmetic', () => {
  const db = seed();
  const plain = calculateReservationQuote({ ...STAY, db });
  assert.equal(plain.touristTaxTotal, 12, '1,5 € × 4 adults × 2 nights');
  declare(() => COMPOSED);
  const quote = calculateReservationQuote({ ...STAY, db });
  assert.equal(quote.touristTaxTotal, 7.25);
  assert.equal(quote.totalStayPrice, 507.25);
});

test('rule 20 — the schedule settings of a composed stay replace the lead property\'s', () => {
  const db = seed();
  declare(() => COMPOSED);
  const quote = calculateReservationQuote({ ...STAY, db });
  assert.equal(quote.depositAmount, 250, '50 % of 500 €');
  const withoutSchedule = (() => { registry.discard(ID); declare(() => ({ ...COMPOSED, schedule: undefined })); return calculateReservationQuote({ ...STAY, db }); })();
  assert.notEqual(withoutSchedule.depositAmount, 250);
});

test('the composer is never asked about the parts it prices itself (stayCompositionPart)', () => {
  const db = seed();
  let asks = 0;
  declare(() => { asks += 1; return COMPOSED; });
  calculateReservationQuote({ ...STAY, db, stayCompositionPart: true });
  assert.equal(asks, 0);
  calculateReservationQuote({ ...STAY, db });
  assert.equal(asks, 1);
});

test('a composer of a plugin that is not live is never asked: the stay is priced as one property', () => {
  const db = seed();
  declare(() => COMPOSED);
  registry.configure({ isActive: () => false });
  const quote = calculateReservationQuote({ ...STAY, db });
  assert.equal('composition' in quote, false);
  assert.equal(quote.nights, 2);
  assert.ok(quote.extraGuestSurcharge > 0);
});

test('two plugins cannot both compose stays', () => {
  declare(() => null);
  assert.throws(() => createContext('another', { db: null }).stayComposer({ compose: () => null }), /already declared/);
  registry.discard('another');
});

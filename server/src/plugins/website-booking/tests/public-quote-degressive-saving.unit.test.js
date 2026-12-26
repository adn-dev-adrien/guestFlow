const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../../../domains/pricing/utils/pricing').__test;
const { toPublicQuote, degressiveSavingLabel } = require('../publicProjections');
const { testDb, settings, property } = require('../../../tests/testDb');

// specs/site/booking-drawer-friction.md rule 24 — the public quote carries the saving of the degressive nights and the line that says it.

// date-literal-ok: a season window and stay the pricing engine reads, nothing compares them with today
const SEASON = { startDate: '2027-01-01', endDate: '2027-12-31' };
const ARRIVAL = '2027-03-01'; // date-literal-ok: inside SEASON
const THREE_NIGHTS = '2027-03-04'; // date-literal-ok: inside SEASON
const TWO_NIGHTS = '2027-03-03'; // date-literal-ok: inside SEASON

function quoteOf(db, endDate) {
  return calculateReservationQuote({
    db, propertyId: 1, startDate: ARRIVAL, endDate, checkInTime: '15:00', checkOutTime: '10:00',
    adults: 2, children: 0, teens: 0, babies: 0,
    selectedOptions: [], customOptions: [], selectedResources: [],
    discountPercent: 0, customPrice: '', depositPaid: false, balancePaid: false, platform: 'direct',
  });
}

function seasonDb(pricingMode) {
  const db = testDb();
  settings(db, { vatRate: 10 });
  property(db, { id: 1, name: 'Gîte', depositPercent: 30, balanceDaysBefore: 7, defaultCheckIn: '15:00', defaultCheckOut: '10:00' });
  db.prepare('INSERT INTO pricing_rules (id, propertyId, label, pricePerNight, minNights, dateRanges, pricingMode, progressiveTiers) VALUES (1, 1, ?, 319, 1, ?, ?, ?)')
    .run('Basse', JSON.stringify([SEASON]), pricingMode,
      JSON.stringify([{ nightNumber: 2, extraNightPrice: 319 }, { nightNumber: 3, extraNightPrice: 127.6 }]));
  return db;
}

const publicOf = (quote, lang = 'fr') => toPublicQuote(quote, { available: true, startDate: ARRIVAL, endDate: THREE_NIGHTS, lang });

test('three degressive nights 319 / 319 / 127,60 save 191,40 € against the full price', () => {
  const quote = quoteOf(seasonDb('progressive'), THREE_NIGHTS);
  assert.deepEqual(quote.nightlyBreakdown.map((n) => n.price), [319, 319, 127.6]);
  const pub = publicOf(quote);
  assert.equal(pub.degressiveSaving, 191.4);
  assert.equal(pub.degressiveSavingLabel, 'Vous économisez 191,40 €');
  assert.equal(publicOf(quote, 'en').degressiveSavingLabel, 'You save 191,40 €');
});

test('a fixed-price season, or a stay inside the full-price nights, says nothing', () => {
  assert.equal(publicOf(quoteOf(seasonDb('fixed'), THREE_NIGHTS)).degressiveSavingLabel, null);
  const two = publicOf(quoteOf(seasonDb('progressive'), TWO_NIGHTS));
  assert.equal(two.degressiveSaving, 0);
  assert.equal(two.degressiveSavingLabel, null);
});

test('a whole saving prints without its cents', () => {
  assert.equal(degressiveSavingLabel(50, 'fr'), 'Vous économisez 50 €');
  assert.equal(degressiveSavingLabel(0, 'fr'), null);
});

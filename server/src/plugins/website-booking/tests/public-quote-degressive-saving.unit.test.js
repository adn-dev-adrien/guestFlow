const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../../../domains/pricing/utils/pricing').__test;
const { toPublicQuote, degressiveSavingLabel } = require('../publicProjections');
const { testDb, settings, property } = require('../../../tests/testDb');

// specs/site/booking-drawer-friction.md rule 24 — the public quote carries the saving of the degressive nights and the line that says it.

function quoteOf(db, endDate) {
  return calculateReservationQuote({
    db, propertyId: 1, startDate: '2027-03-01', endDate, checkInTime: '15:00', checkOutTime: '10:00',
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
    .run('Basse', JSON.stringify([{ startDate: '2027-01-01', endDate: '2027-12-31' }]), pricingMode,
      JSON.stringify([{ nightNumber: 2, extraNightPrice: 319 }, { nightNumber: 3, extraNightPrice: 127.6 }]));
  return db;
}

const publicOf = (quote, lang = 'fr') => toPublicQuote(quote, { available: true, startDate: '2027-03-01', endDate: '2027-03-04', lang });

test('three degressive nights 319 / 319 / 127,60 save 191,40 € against the full price', () => {
  const quote = quoteOf(seasonDb('progressive'), '2027-03-04');
  assert.deepEqual(quote.nightlyBreakdown.map((n) => n.price), [319, 319, 127.6]);
  const pub = publicOf(quote);
  assert.equal(pub.degressiveSaving, 191.4);
  assert.equal(pub.degressiveSavingLabel, 'Vous économisez 191,40 €');
  assert.equal(publicOf(quote, 'en').degressiveSavingLabel, 'You save 191,40 €');
});

test('a fixed-price season, or a stay inside the full-price nights, says nothing', () => {
  assert.equal(publicOf(quoteOf(seasonDb('fixed'), '2027-03-04')).degressiveSavingLabel, null);
  const two = publicOf(quoteOf(seasonDb('progressive'), '2027-03-03'));
  assert.equal(two.degressiveSaving, 0);
  assert.equal(two.degressiveSavingLabel, null);
});

test('a whole saving prints without its cents', () => {
  assert.equal(degressiveSavingLabel(50, 'fr'), 'Vous économisez 50 €');
  assert.equal(degressiveSavingLabel(0, 'fr'), null);
});

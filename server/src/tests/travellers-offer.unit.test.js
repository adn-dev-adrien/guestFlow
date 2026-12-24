// specs/guest-app/guest-app-party-and-beds.md rules 2bis-8 — the travellers a guest adds, on the real core: the quote is the difference of the fiche's own save (stored night
// prices kept, only the supplement and the tax move), capacity is the fiche's rule, a card payment is booked as the arrival complement paid, nothing is written when anything refuses.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, seed, stay, row } = require('./guestArrivalTimeFixture');
const offer = require('../domains/reservations/utils/travellersOffer');
const PAID_DATE = new Date().toISOString().slice(0, 10);

seed({ extraLodgings: 12 });
db.prepare(`UPDATE properties SET basePriceIncludedGuests = 2, extraGuestPrice = 10, extraGuestPriceUnit = 'per_night', maxGuests = 5, maxBabies = 1,
  touristTaxMode = 'per_day_per_person', touristTaxPerDayPerPerson = 1.5 WHERE id >= 9701`).run();

let lodging = 9701;
const paidStay = (options = {}) => {
  lodging += 1;
  const id = stay({ propertyId: lodging, ...options });
  db.prepare('UPDATE reservations SET depositPaid = 1, balancePaid = 1 WHERE id = ?').run(id);
  return id;
};
const adultsOf = (id) => Number(row(id).adults);

test('rule 4 — a night price locked at the sale stays: only the supplement and the tourist tax move, never the nights at today\'s tariff', () => {
  const id = paidStay();
  const before = row(id);
  // The tariff rose after the sale: a whole-stay reprice would read this as the price of the traveller.
  db.prepare('UPDATE pricing_rules SET pricePerNight = 200 WHERE propertyId = ?').run(before.propertyId);
  const facts = offer.facts(id, { adults: 1 });
  assert.equal(facts.refusal, null);
  assert.equal(facts.quote.supplementCents, 3000, '1 extra adult × 10 € × 3 nights');
  assert.equal(facts.quote.taxCents, 450, '1 adult × 1,50 € × 3 nights');
  assert.deepEqual([facts.quote.includedCount, facts.quote.extraCount], [0, 1]);
  const done = offer.add(id, { adults: 1 }, { label: 'test' });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  const after = row(id);
  assert.equal(adultsOf(id), 3);
  assert.equal(Math.round((after.finalPrice - before.finalPrice) * 100), 3000, 'the nights stay at the sold 120 €, not 200 €');
  assert.equal(Math.round((after.touristTaxTotal - before.touristTaxTotal) * 100), 450);
  assert.equal(done.addedCents, 3450);
});

test('rule 4 — a traveller inside the included guests is free', () => {
  const id = paidStay();
  db.prepare('UPDATE reservations SET adults = 1 WHERE id = ?').run(id);
  const facts = offer.facts(id, { adults: 1 });
  assert.equal(facts.quote.supplementCents, 0);
  assert.deepEqual([facts.quote.includedCount, facts.quote.extraCount], [1, 0]);
});

test('rule 5 — a baby is free and counts against the babies allowance only', () => {
  const id = paidStay();
  const facts = offer.facts(id, { babies: 1 });
  assert.deepEqual([facts.quote.supplementCents, facts.quote.totalCents], [0, 0]);
  assert.equal(facts.capacity.babiesLeft, 1);
  assert.equal(offer.add(id, { babies: 1 }).status, 200);
  assert.equal(offer.facts(id, { babies: 1 }).refusal.code, 'PARTY_OVER_CAPACITY');
});

test('rule 3 — capacity is the fiche rule: refused at the quote and at the write, nothing written', () => {
  const id = paidStay();
  const facts = offer.facts(id, { adults: 4 });
  assert.equal(facts.quote, null);
  assert.equal(facts.refusal.code, 'PARTY_OVER_CAPACITY');
  const refused = offer.add(id, { adults: 4 });
  assert.deepEqual([refused.status, refused.body.code], [409, 'PARTY_OVER_CAPACITY']);
  assert.equal(adultsOf(id), 2);
  assert.deepEqual(offer.facts(id).capacity, {
    maxGuests: 5, maxBabies: 1, guests: 2, babies: 0, guestsLeft: 3, babiesLeft: 1,
  });
});

test('rule 7 — a card payment is booked as the arrival complement paid, the amount judged against the price at write time', () => {
  const id = paidStay();
  const quote = offer.facts(id, { adults: 1 }).quote;
  assert.equal(quote.cardPayable, true);
  const low = offer.add(id, { adults: 1 }, { paid: { amountCents: 100, paidDate: PAID_DATE } });
  assert.deepEqual([low.status, low.body.code], [409, 'PRICE_ROSE']);
  assert.equal(adultsOf(id), 2, 'a refused payment writes nothing');
  const done = offer.add(id, { adults: 1 }, { paid: { amountCents: quote.totalCents, paidDate: PAID_DATE }, acceptedTotalCents: quote.totalCents });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  const after = row(id);
  assert.deepEqual([after.complementAmount, after.complementPaid], [34.5, 1]);
});

test('rule 7 — the card is not offered when the addition is not the whole of an empty arrival complement', () => {
  const id = stay({ propertyId: 9701 });
  assert.equal(offer.facts(id, { adults: 1 }).quote.cardPayable, false, 'the balance is unpaid: the addition joins it');
  const refused = offer.add(id, { adults: 1 }, { paid: { amountCents: 5000, paidDate: PAID_DATE } });
  assert.deepEqual([refused.status, refused.body.code], [409, 'NOT_COLLECTABLE']);
  assert.equal(adultsOf(id), 2);
});

test('rule 6 — a price that moved since the quote is refused with the new total', () => {
  const id = paidStay();
  const done = offer.add(id, { adults: 1 }, { acceptedTotalCents: 1 });
  assert.deepEqual([done.status, done.body.code, done.body.totalCents], [409, 'PRICE_CHANGED', 3450]);
  assert.equal(adultsOf(id), 2);
});

test('an unknown stay or an empty addition is refused', () => {
  assert.equal(offer.facts(999999), null);
  const id = paidStay();
  assert.equal(offer.add(id, {}).status, 400);
});

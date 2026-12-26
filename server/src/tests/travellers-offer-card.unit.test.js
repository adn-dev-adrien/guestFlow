// specs/guest-app/guest-app-party-and-beds.md rules 6, 7 — the card pays an addition whatever the stay's money state: a card note on the addition's own line, netting the complement
// when the addition landed there (which may hold other lines) and what it raised in an unpaid acompte or solde when it melted into it.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, seed, stay, row } = require('./guestArrivalTimeFixture');
const offer = require('../domains/reservations/utils/travellersOffer');
const extraSale = require('../domains/reservations/utils/extraSale');
const { todayIso } = require('../shared/localDate');

seed({ extraLodgings: 12 });
db.prepare(`UPDATE properties SET basePriceIncludedGuests = 2, extraGuestPrice = 10, extraGuestPriceUnit = 'per_night', maxGuests = 5, maxBabies = 1,
  touristTaxMode = 'per_day_per_person', touristTaxPerDayPerPerson = 1.5 WHERE id >= 9701`).run();
const beer = Number(db.prepare("INSERT INTO options (title, price, priceType) VALUES ('Bière party', 6, 'per_stay')").run().lastInsertRowid);
for (let id = 9701; id <= 9713; id += 1) db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?)').run(id, beer);

let lodging = 9701;
const paidStay = (options = {}) => {
  lodging += 1;
  const id = stay({ propertyId: lodging, ...options });
  db.prepare('UPDATE reservations SET depositPaid = 1, balancePaid = 1 WHERE id = ?').run(id);
  return id;
};
// What the reservation's payments hold for the addition, in cents.
const receivedCents = (id) => { require('../domains/payments/utils/paymentAllocationsSync').flushDirty(db, [id]); return db.prepare("SELECT COALESCE(SUM(amountCents), 0) AS cents FROM payment_allocations WHERE documentRef = ? AND kind = 'payment'").get(`reservation:${id}`).cents; };
const PAID = (cents) => ({ amountCents: cents, paidDate: todayIso(), ref: 'party-1' });

test('rule 7 — the card settles when the complement already holds a shop « à l\'arrivée » line: only the addition is netted', () => {
  const id = paidStay();
  const sold = extraSale.sell(id, [{ articleRef: `option:${beer}`, quantity: 1 }], { source: 'shop', atArrival: true, payment: 'later' });
  assert.equal(sold.status, 200, JSON.stringify(sold.body));
  const before = row(id);
  assert.equal(before.complementAmount, 6);
  const quote = offer.facts(id, { adults: 1 }).quote;
  const done = offer.add(id, { adults: 1 }, { paid: PAID(quote.totalCents), acceptedTotalCents: quote.totalCents });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  const after = row(id);
  assert.equal(after.complementPaid, 0, 'the beer is still owed at the door');
  assert.equal(after.complementAmount, 6, 'the 34,50 € of the addition is paid by card, the beer remains');
  assert.equal(Number(after.adults), 3);
});

test('rule 7 — a shop « à l\'arrivée » purchase made while a party card order is held does not turn its payment into a conflict (the party card needs no empty complement)', () => {
  const id = paidStay();
  const quote = offer.facts(id, { adults: 1 }).quote;
  extraSale.sell(id, [{ articleRef: `option:${beer}`, quantity: 1 }], { source: 'shop', atArrival: true, payment: 'later' });
  const done = offer.add(id, { adults: 1 }, { paid: PAID(quote.totalCents), acceptedTotalCents: quote.totalCents });
  assert.equal(done.status, 200, JSON.stringify(done.body));
});

test('rule 7 — the card pays during the stay: a late guest whose arrival complement is still open: the addition lands there and the card note settles it', () => {
  const id = paidStay({ startDate: todayIso(), nights: 3 });
  db.prepare('UPDATE reservations SET checkInDone = 1 WHERE id = ?').run(id);
  const quote = offer.facts(id, { adults: 1 }).quote;
  assert.ok(quote.totalCents > 0);
  const done = offer.add(id, { adults: 1 }, { paid: PAID(quote.totalCents), acceptedTotalCents: quote.totalCents });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(Number(row(id).adults), 3);
});

test('rules 6, 7 — an addition that melts into an unpaid balance is paid by card too: the balance keeps its pre-addition amount, the 34,50 € are a recorded payment', () => {
  const id = stay({ propertyId: 9712 });
  const before = row(id);
  const held = receivedCents(id);
  const quote = offer.facts(id, { adults: 1 }).quote;
  assert.equal(quote.totalCents, 3450);
  const done = offer.add(id, { adults: 1 }, { paid: PAID(quote.totalCents), acceptedTotalCents: quote.totalCents });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  const after = row(id);
  assert.deepEqual([Number(after.adults), after.balanceAmount, after.balancePaid, after.complementAmount], [3, before.balanceAmount, 0, before.complementAmount]);
  assert.equal(receivedCents(id) - held, 3450);
});

test('rules 6, 7 — mid-stay, once the arrival complement is settled: the card pays the addition, nothing is left owed for it', () => {
  const id = paidStay({ startDate: todayIso(), nights: 3 });
  db.prepare('UPDATE reservations SET checkInDone = 1, complementPaid = 1 WHERE id = ?').run(id);
  const quote = offer.facts(id, { adults: 1 }).quote;
  assert.ok(quote.totalCents > 0);
  const held = receivedCents(id);
  const done = offer.add(id, { adults: 1 }, { paid: PAID(quote.totalCents), acceptedTotalCents: quote.totalCents });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(Number(row(id).adults), 3);
  assert.equal(receivedCents(id) - held, quote.totalCents);
  assert.equal(row(id).complementPaid, 1, 'the settled complement is not reopened');
});

test('rule 2 — a platform stay with its brut entered: the addition goes to the complement, claimed from the guest, and the card settles it', () => {
  const id = stay({ propertyId: 9711, platform: 'airbnb' });
  const controller = require('../domains/reservations/controllers/reservationsController');
  const { storedBody } = require('../domains/reservations/utils/stayOrderLines');
  assert.equal(controller.performUpdate(id, { ...storedBody(id), platformGrossAmount: 300, platformPayoutAmount: 250 }, {}).status, 200);
  const quote = offer.facts(id, { adults: 1 }).quote;
  assert.equal(quote.totalCents, 3450);
  const done = offer.add(id, { adults: 1 }, { paid: PAID(3450), acceptedTotalCents: 3450 });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(row(id).balanceAmount, 300, 'the platform solde is untouched');
  assert.equal(Number(row(id).adults), 3);
  // without the card, the amount is the guest's at the door
  const other = stay({ propertyId: 9710, platform: 'airbnb' });
  assert.equal(controller.performUpdate(other, { ...storedBody(other), platformGrossAmount: 300, platformPayoutAmount: 250 }, {}).status, 200);
  assert.equal(offer.add(other, { adults: 1 }).status, 200);
  assert.deepEqual([row(other).complementAmount, row(other).complementPaid], [34.5, 0]);
});

test('rule 2 — an unpaid acompte and solde: the addition joins the balance when no card pays it', () => {
  const id = stay({ propertyId: 9709 });
  assert.equal(offer.add(id, { adults: 1 }).status, 200);
  assert.deepEqual([row(id).complementAmount, row(id).balanceAmount], [0, 403.5]);
});

const linen = Number(db.prepare("INSERT INTO options (title, priceType, price, countsAsBedLinen) VALUES ('Linge party', 'per_stay', 0, 1)").run().lastInsertRowid);
const controller = require('../domains/reservations/controllers/reservationsController');
const { storedBody } = require('../domains/reservations/utils/stayOrderLines');
const bedsFromPlan = require('../domains/reservations/utils/bedsFromPlan');

// A paid stay holding bed linen whose validated plan put more beds than the lodging owns (extra beds, rule 19).
function planWithExtraBeds() {
  const id = paidStay();
  const propertyId = row(id).propertyId;
  db.prepare('UPDATE properties SET singleBeds = 2, doubleBeds = 1 WHERE id = ?').run(propertyId);
  db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?)').run(propertyId, linen);
  assert.equal(controller.performUpdate(id, { ...storedBody(id), options: [{ optionId: linen, quantity: 1 }] }, {}).status, 200);
  assert.equal(bedsFromPlan.set(id, { singleBeds: 4, doubleBeds: 1 }).status, 200);
  assert.equal(row(id).singleBeds, 4);
  return id;
}

test('rule 6 — after a bed plan with extra beds (counters above the lodging\'s own), a later addition and an operator edit still save', () => {
  const id = planWithExtraBeds();
  assert.ok(offer.facts(id, { adults: 1 }).quote, 'the quote is not refused by the beds guard');
  const done = offer.add(id, { adults: 1 });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual([Number(row(id).adults), row(id).singleBeds], [3, 4]);
  assert.equal(controller.performUpdate(id, { ...storedBody(id), adults: 4 }, {}).status, 200);
  assert.equal(Number(row(id).adults), 4);
});

test('rule 6 — raising the bed counters themselves above the lodging\'s is still judged by the beds guard', () => {
  const id = planWithExtraBeds();
  assert.equal(controller.performUpdate(id, { ...storedBody(id), singleBeds: 6 }, {}).status, 400);
});

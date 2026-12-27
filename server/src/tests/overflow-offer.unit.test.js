// specs/guest-app/guest-app-party-and-beds.md section D (rules 32-36) — the overflow lodging offered with the travellers a guest adds: free on every night, one combined quote
// (main supplement for the travellers left + the overflow lodging's period price), and the linked reservation created with the main addition, or nothing.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, seed, stay, row } = require('./guestArrivalTimeFixture');
const controller = require('../domains/reservations/controllers/reservationsController');
const { storedBody } = require('../domains/reservations/utils/stayOrderLines');
const overflow = require('../domains/reservations/utils/overflowOffer');
const { todayIso } = require('../shared/localDate');

seed({ extraLodgings: 14 });
const linen = Number(db.prepare("INSERT INTO options (title, priceType, price, countsAsBedLinen) VALUES ('Linge party', 'per_stay', 0, 1)").run().lastInsertRowid);
const cleaning = Number(db.prepare("INSERT INTO options (title, priceType, price) VALUES ('Ménage Annexe', 'per_stay', 40)").run().lastInsertRowid);
// 9701..9707: the main lodgings (5 guests, 2 included, 10 €/night each beyond); 9708..9715: overflow lodgings (2 guests, 1,50 € tourist tax per person per night, a mandatory cleaning).
db.prepare("UPDATE properties SET maxGuests = 5, basePriceIncludedGuests = 2, extraGuestPrice = 10, extraGuestPriceUnit = 'per_night' WHERE id BETWEEN 9701 AND 9707").run();
db.prepare("UPDATE properties SET maxGuests = 2, touristTaxMode = 'per_day_per_person', touristTaxPerDayPerPerson = 1.5 WHERE id >= 9708").run();
for (let id = 9701; id <= 9715; id += 1) db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?)').run(id, linen);
for (let id = 9708; id <= 9715; id += 1) {
  db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?)').run(id, cleaning);
  db.prepare('INSERT INTO property_option_defaults (propertyId, optionId, offered) VALUES (?, ?, 0)').run(id, cleaning);
}

let counter = 0;
// A paid stay with bed linen on a fresh main lodging; its overflow lodging is the next free one.
function paidStay() {
  counter += 1;
  const id = stay({ propertyId: 9700 + counter });
  assert.equal(controller.performUpdate(id, { ...storedBody(id), options: [{ optionId: linen, quantity: 1 }] }, {}).status, 200);
  db.prepare('UPDATE reservations SET depositPaid = 1, balancePaid = 1 WHERE id = ?').run(id);
  return { id, annex: 9707 + counter };
}
const PAID = (cents) => ({ amountCents: cents, paidDate: todayIso(), ref: 'order-1' });
const linked = (annex) => db.prepare('SELECT * FROM reservations WHERE propertyId = ?').all(annex);

test('rule 33 — offered only when the overflow lodging is free on every night of the stay', () => {
  const { id, annex } = paidStay();
  assert.equal(overflow.facts(id, { overflowPropertyId: annex }).free, true);
  const taken = row(id);
  db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (9799, 'Autre', 'Client')").run();
  const rival = stay({ propertyId: annex, clientId: 9799, startDate: taken.startDate });
  assert.equal(overflow.facts(id, { overflowPropertyId: annex }).free, false);
  db.prepare('DELETE FROM reservations WHERE id = ?').run(rival);
  assert.equal(overflow.facts(id, { overflowPropertyId: annex }).free, true);
});

test('rule 35 — +3 with 2 at the overflow lodging: the main supplement for 1 traveller + the overflow lodging price (period, mandatory cleaning, tourist tax)', () => {
  const { id, annex } = paidStay();
  const facts = overflow.facts(id, { overflowPropertyId: annex, add: { adults: 3 }, persons: 2 });
  assert.deepEqual([facts.split.main.adults, facts.split.overflow.adults], [1, 2]);
  assert.equal(facts.main.quote.totalCents, 3000, '1 extra adult × 3 nights × 10 €');
  assert.equal(facts.overflow.stayCents, 36000);
  assert.deepEqual(facts.overflow.optionLines, [{ title: 'Ménage Annexe', cents: 4000 }]);
  assert.equal(facts.overflow.taxCents, 900);
  assert.equal(facts.overflow.totalCents, 36000 + 4000 + 900);
  assert.equal(facts.overflow.perNightCents, 12000);
  assert.equal(linked(annex).length, 0, 'a quote writes nothing');
});

test('rule 35 — travellers go to the overflow lodging adults first, then teens, then children; babies stay on the main stay', () => {
  const split = overflow.splitOf({ adults: 1, teens: 1, children: 2, babies: 1 }, 3);
  assert.deepEqual(split.overflow, { adults: 1, teens: 1, children: 1 });
  assert.deepEqual(split.main, { adults: 0, teens: 0, children: 1, babies: 1 });
});

test('rule 36 — paid: the main travellers and the linked reservation (same client, dates, hours, persons) are written, the card money booked on both', () => {
  const { id, annex } = paidStay();
  const facts = overflow.facts(id, { overflowPropertyId: annex, add: { adults: 3 }, persons: 2 });
  const total = facts.main.quote.totalCents + facts.overflow.totalCents;
  const done = overflow.book(id, { overflowPropertyId: annex, add: { adults: 3 }, persons: 2, label: 'Annexe', paid: PAID(total) });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual([done.addedCents, done.overflowCents, done.overpaidCents], [3000, 40900, 0]);
  assert.equal(Number(row(id).adults), 3, 'only the travellers left take the main stay');
  const [annexStay] = linked(annex);
  const main = row(id);
  assert.deepEqual(
    [annexStay.clientId, annexStay.startDate, annexStay.endDate, annexStay.checkInTime, annexStay.checkOutTime, Number(annexStay.adults)],
    [main.clientId, main.startDate, main.endDate, main.checkInTime, main.checkOutTime, 2],
  );
  assert.equal(annexStay.balancePaid, 1);
  assert.equal(annexStay.depositAmount + annexStay.balanceAmount, 409);
  assert.equal(done.body.overflowReservationId, annexStay.id);
});

test('rule 36 — every added traveller at the overflow lodging: the main stay keeps its counts', () => {
  const { id, annex } = paidStay();
  const facts = overflow.facts(id, { overflowPropertyId: annex, add: { adults: 2 }, persons: 2 });
  assert.equal(facts.main, null);
  const done = overflow.book(id, { overflowPropertyId: annex, add: { adults: 2 }, persons: 2, paid: PAID(facts.overflow.totalCents) });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(Number(row(id).adults), 2);
  assert.equal(linked(annex).length, 1);
});

test('rule 36 — the overflow lodging taken meanwhile: ANNEX_NOT_FREE and the main travellers are not written either', () => {
  const { id, annex } = paidStay();
  db.prepare("INSERT OR IGNORE INTO clients (id, firstName, lastName) VALUES (9799, 'Autre', 'Client')").run();
  stay({ propertyId: annex, clientId: 9799, startDate: row(id).startDate });
  const done = overflow.book(id, { overflowPropertyId: annex, add: { adults: 3 }, persons: 2, paid: PAID(60000) });
  assert.deepEqual([done.status, done.body.code], [409, 'ANNEX_NOT_FREE']);
  assert.equal(Number(row(id).adults), 2);
  assert.equal(linked(annex).length, 1, 'only the rival stay');
});

test('rule 36 — a price that rose above what was paid writes nothing', () => {
  const { id, annex } = paidStay();
  const done = overflow.book(id, { overflowPropertyId: annex, add: { adults: 3 }, persons: 2, paid: PAID(1000) });
  assert.equal(done.status, 409);
  assert.equal(Number(row(id).adults), 2);
  assert.equal(linked(annex).length, 0);
});

test('rule 33 — persons above the overflow lodging capacity are not offered', () => {
  const { id, annex } = paidStay();
  assert.equal(overflow.facts(id, { overflowPropertyId: annex, add: { adults: 3 }, persons: 3 }).free, false);
});

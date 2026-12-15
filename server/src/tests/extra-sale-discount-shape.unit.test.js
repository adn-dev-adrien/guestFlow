// specs/pricing/pricing-components.md rule 127 (loop r4 R4-6) — a line PATCH whose `discount` is an object of another shape is refused
// 400 INVALID_DISCOUNT and the stored discount is untouched; `null` and `{ amount: 0 }` remain the removal.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const extraSale = require('../domains/reservations/utils/extraSale');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

db.prepare("INSERT INTO properties (id, name, maxGuests, depositEnabled) VALUES (9601, 'Remise', 8, 0)").run();
db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (9601, 'Camille', 'Remise')").run();
db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (9601, 'Standard', 100)").run();
const optionId = Number(db.prepare("INSERT INTO options (title, price, priceType) VALUES ('Panier vin', 40, 'per_stay')").run().lastInsertRowid);
db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (9601, ?)').run(optionId);

function discountedLine() {
  const startDate = addDaysToIsoDate(todayIso(), 5);
  const id = Number(db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, platform, adults, totalPrice, finalPrice, kind, checkInTime, balanceDueDate)
    VALUES (9601, 9601, ?, ?, 'direct', 2, 400, 400, 'reservation', '15:00', ?)`).run(startDate, addDaysToIsoDate(startDate, 4), startDate).lastInsertRowid);
  const sold = extraSale.sell(id, [{ articleRef: `option:${optionId}`, quantity: 1 }]);
  assert.equal(sold.status, 200);
  const ref = sold.saleDetail.lines.find((l) => l.label === 'Panier vin').ref;
  assert.equal(extraSale.changeLine(id, ref, { discount: { percent: 25 } }).status, 200);
  return { id, ref };
}
const stored = (id) => db.prepare('SELECT discountCents FROM reservation_options WHERE reservationId = ?').get(id).discountCents;

test('rule 127 — a discount object of another shape is 400 INVALID_DISCOUNT and the stored discount stays', () => {
  const { id, ref } = discountedLine();
  assert.equal(stored(id), 1000);
  for (const bad of [{ type: 'percent', value: 10 }, {}, { amount: 'abc' }, { percent: null }, 'x', '', 0, false, { amount: '  ' }, { amount: true }, [], { amount: 'abc', percent: 25 }]) {
    const answer = extraSale.changeLine(id, ref, { discount: bad });
    assert.equal(answer.status, 400, JSON.stringify(bad));
    assert.equal(answer.body.code, 'INVALID_DISCOUNT');
    assert.equal(stored(id), 1000, JSON.stringify(bad));
  }
});

test('rule 127 — null and { amount: 0 } still remove the discount', () => {
  const a = discountedLine();
  assert.equal(extraSale.changeLine(a.id, a.ref, { discount: null }).status, 200);
  assert.equal(stored(a.id), 0);
  const b = discountedLine();
  assert.equal(extraSale.changeLine(b.id, b.ref, { discount: { amount: 0 } }).status, 200);
  assert.equal(stored(b.id), 0);
});

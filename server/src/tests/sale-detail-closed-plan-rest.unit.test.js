// specs/pricing/pricing-components.md rule 126 reading (loop r4 R4-5) — a closed plan's rest is collected at the arrival, yet the plan lines
// already carry that money: « Détail des ventes » must not list it a second time as « Complément d’arrivée ».
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const extraSale = require('../domains/reservations/utils/extraSale');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

db.prepare("INSERT INTO properties (id, name, maxGuests, depositEnabled) VALUES (9421, 'Rest', 8, 0)").run();
db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (9421, 'Camille', 'Rest')").run();
db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (9421, 'Standard', 100)").run();

// 400 € stay; plan target 400, two installments (100 paid, 200 pinned and unpaid) = closed, rest 100 collected at the arrival.
function closedPlanStay() {
  const startDate = addDaysToIsoDate(todayIso(), 30);
  const endDate = addDaysToIsoDate(startDate, 4);
  const id = Number(db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, platform, adults, totalPrice, finalPrice, balanceAmount, complementAmount, kind, checkInTime, balanceDueDate,
      installmentsTarget, installmentsPaidAmount, installmentsUnpaidAmount, installmentsClosed)
    VALUES (9421, 9421, ?, ?, 'direct', 2, 400, 400, 0, 100, 'reservation', '15:00', ?, 400, 100, 200, 1)`).run(startDate, endDate, startDate).lastInsertRowid);
  const insert = db.prepare('INSERT INTO reservation_installments (reservationId, number, dueDate, amountCents, paid, paidDate, paidMethod, amountEdited) VALUES (?, ?, ?, ?, ?, ?, ?, 1)');
  insert.run(id, 1, todayIso(), 10000, 1, todayIso(), 'cash');
  insert.run(id, 2, startDate, 20000, 0, null, null);
  return id;
}

test('R4-5: a closed plan\'s rest is not listed again as « Complément d’arrivée »: the lines add up to the stay', () => {
  const id = closedPlanStay();
  const detail = extraSale.saleDetailOf(id);
  assert.equal(detail.lines.some((line) => line.key === 'arrivalAdjustment'), false);
  assert.equal(detail.lines.reduce((sum, line) => sum + line.totalCents, 0), 40000);
});

test('R4-5: a 10 € sale on that stay adds its own line only, the rest stays carried by the plan', () => {
  const id = closedPlanStay();
  const optionId = Number(db.prepare("INSERT INTO options (title, price, priceType) VALUES ('Panier', 10, 'per_stay')").run().lastInsertRowid);
  db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (9421, ?)').run(optionId);
  const sold = extraSale.sell(id, [{ articleRef: `option:${optionId}`, quantity: 1 }]);
  assert.equal(sold.status, 200);
  const detail = extraSale.saleDetailOf(id);
  assert.equal(detail.lines.some((line) => line.key === 'arrivalAdjustment'), false);
  assert.equal(detail.lines.reduce((sum, line) => sum + line.totalCents, 0), 41000);
});

test('R4-5: a closed plan after a price drop — rows unchanged, the complement shrinks, the lines still add up to the stay', () => {
  const id = closedPlanStay();
  // The stay drops by 80 €: the pinned rows cannot move, so the complement (the arrival rest) takes the whole drop.
  db.prepare('UPDATE reservations SET totalPrice = 320, finalPrice = 320, installmentsTarget = 320, complementAmount = 20 WHERE id = ?').run(id);
  const detail = extraSale.saleDetailOf(id);
  assert.equal(detail.lines.some((line) => line.key === 'arrivalAdjustment'), false);
  assert.equal(detail.lines.reduce((sum, line) => sum + line.totalCents, 0), 32000);
});

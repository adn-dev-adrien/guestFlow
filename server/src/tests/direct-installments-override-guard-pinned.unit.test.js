// specs/payments/direct-installments.md rule 69 (reads rules 62, 67, 54, 58) (loop r2 R2-3, R2-4) — the rule-62 guard judges the quote the save STORES (after the pin),
// so a save that moves no money is never refused 409 COMPLEMENT_OVERRIDDEN; a real rise still is. And once the rest of a closed plan is
// collected, the plan card announces no « reste à régler à l'arrivée ».
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, stay, row, beer, todayIso, addDaysToIsoDate } = require('./saleRound1Fixtures');
const { storedBody } = require('../domains/reservations/utils/stayOrderLines');
const controller = require('../domains/reservations/controllers/reservationsController');
const { buildPlanPayload } = require('../domains/payments/utils/installmentPlan');

// A closed plan (all rows typed) of 3 × 90 on a 300 € stay: a 30 € rest, with a hand-set arrival complement of 30 €.
function closedPlanWithOverride() {
  const id = stay(30);
  const start = row(id).startDate;
  const insert = db.prepare('INSERT INTO reservation_installments (reservationId, number, dueDate, amountCents, amountEdited) VALUES (?, ?, ?, 9000, 1)');
  [1, 2, 3].forEach((n) => insert.run(id, n, start));
  db.prepare('UPDATE reservations SET installmentsTarget = 300, installmentsUnpaidAmount = 270, installmentsClosed = 1, complementAmountOverride = 30, touristTaxRate = 1, touristTaxTotal = 6, totalPrice = 294, finalPrice = 300, depositAmount = 0, balanceAmount = 300, complementAmount = 0 WHERE id = ?').run(id);
  return id;
}
const eligibility = { eligible: true };
const planRows = (rows, extra = {}) => buildPlanPayload({
  eligibility, rows, targetCents: 30000, today: todayIso(), startDate: addDaysToIsoDate(todayIso(), 120), balanceDaysBefore: 30, ...extra,
});
const paidRow = (n) => ({ id: n, number: n, dueDate: addDaysToIsoDate(todayIso(), 30), amountCents: 9000, paid: 1, paidDate: todayIso(), amountEdited: 1 });

test('R2-3 — a save that moves no money passes under the rule-62 guard even when the engine would re-read the plan target', () => {
  const id = closedPlanWithOverride();
  // The setting moved after the stay was priced: the raw quote re-reads it, the save stores the pinned one.
  db.prepare("UPDATE properties SET touristTaxMode = 'per_day_per_person', touristTaxPerDayPerPerson = 2 WHERE id = 9701").run();
  const result = controller.performUpdate(id, storedBody(id));
  assert.notEqual(result.body && result.body.error, 'COMPLEMENT_OVERRIDDEN', JSON.stringify(result.body));
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(row(id).complementAmountOverride, 30);
  db.prepare("UPDATE properties SET touristTaxMode = NULL, touristTaxPerDayPerPerson = 0 WHERE id = 9701").run();
});

test('R2-3 — a save that really raises the plan target under the override is still refused 409', () => {
  const id = closedPlanWithOverride();
  const body = storedBody(id);
  body.options = [...(body.options || []), { optionId: beer, quantity: 1 }];
  const result = controller.performUpdate(id, body);
  assert.equal(result.status, 409);
  assert.equal(result.body.code || result.body.error, 'COMPLEMENT_OVERRIDDEN');
});

test('R2-4 — a closed plan shows its arrival rest while uncollected, none once collected', () => {
  const rows = [paidRow(1), paidRow(2), paidRow(3)];
  const open = planRows(rows, { restCollected: false });
  assert.equal(open.closed, true);
  assert.equal(open.arrivalRest, 30);
  const collected = planRows(rows, { restCollected: true });
  assert.equal(collected.arrivalRest, 0);
  assert.equal(collected.restCollected, true);
});

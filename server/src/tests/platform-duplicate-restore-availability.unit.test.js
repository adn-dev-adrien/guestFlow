// specs/planning/calendar-property-parity.md rule 32 (loop r1 prod-data-2, integration review) — « Rétablir » on a duplicate the operator set aside forgives
// only its keeper: a closure on the copy's nights, or a stay booked since on the changeover day, still refuses the restore.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { db, createStay, rowOf, inDays } = require('./ledgerFixture');
const controller = require('../domains/reservations/controllers/reservationsController');

function call(handler, params) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  handler({ params, body: {}, user: { role: 'admin', email: 'admin@test' } }, res);
  return res;
}

function setAsidePair() {
  const keeper = createStay({ platform: 'Booking', customPrice: 300, propertyId: 1 });
  const k = rowOf(keeper);
  const copy = createStay({ platform: 'direct', customPrice: 300, propertyId: 1 });
  db.prepare('UPDATE reservations SET startDate = ?, endDate = ? WHERE id = ?').run(k.startDate, k.endDate, copy);
  assert.equal(call(controller.setAsideAsDuplicate, { id: String(copy) }).statusCode, 200);
  return { keeper, copy };
}

test('rule 32 — a closure added on the copy\'s nights after the set-aside refuses the restore', () => {
  const { copy } = setAsidePair();
  const c = rowOf(copy);
  db.prepare("INSERT INTO establishment_closures (propertyId, label, startDate, endDate) VALUES (?, 'Travaux', ?, ?)").run(c.propertyId, c.startDate, c.endDate);
  const res = call(controller.restoreSuperseded, { id: String(copy) });
  assert.equal(res.statusCode, 409);
  assert.equal(rowOf(copy).kind, 'superseded');
});

test('rule 32 — a stay booked since on the copy\'s check-out day, too early for the cleaning, refuses the restore', () => {
  const { copy } = setAsidePair();
  const c = rowOf(copy);
  db.prepare("UPDATE reservations SET checkOutTime = '10:00' WHERE id = ?").run(copy);
  const next = createStay({ platform: 'direct', customPrice: 300, propertyId: 1 });
  db.prepare("UPDATE reservations SET startDate = ?, endDate = ?, checkInTime = '11:00' WHERE id = ?").run(c.endDate, inDays(400), next);
  assert.equal(call(controller.restoreSuperseded, { id: String(copy) }).statusCode, 409);
  assert.equal(rowOf(copy).kind, 'superseded');
});

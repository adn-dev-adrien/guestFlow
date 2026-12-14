// specs/planning/calendar-property-parity.md rule 32 and specs/payments/reservation-payment-ledger.md rule 77 (loop r1 prod-data-2, 2026-11-28): « Écarter comme doublon » on the fiche, and a
// commission far above the platform's rate told on the payout mark (a warning, never a refusal).
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { db, inDays, createStay, rowOf, mark } = require('./ledgerFixture');
const controller = require('../domains/reservations/controllers/reservationsController');

function call(handler, params, body = {}) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  handler({ params, body, user: { role: 'admin', email: 'admin@test' } }, res);
  return res;
}

function overlappingPair() {
  const keeper = createStay({ platform: 'Booking', customPrice: 300, propertyId: 1 });
  const copy = createStay({ platform: 'direct', customPrice: 300, propertyId: 1, ...{ startDate: inDays(30), endDate: inDays(33) } });
  const k = rowOf(keeper);
  db.prepare('UPDATE reservations SET startDate = ?, endDate = ? WHERE id = ?').run(k.startDate, k.endDate, copy);
  db.prepare("UPDATE reservations SET bookingConflictAt = '2026-11-12T20:06:43.990Z' WHERE id IN (?, ?)").run(keeper, copy); // date-literal-ok: a stored stamp, never compared with today
  return { keeper, copy };
}

test('a stay overlapping exactly one other becomes its copy, with its history, even carrying a received solde', () => {
  const { keeper, copy } = overlappingPair();
  assert.equal(mark(copy, { balancePaid: true, balancePaidDate: inDays(-1), expectedAmountCents: Math.round(rowOf(copy).balanceAmount * 100) }).statusCode, 200);
  const res = call(controller.setAsideAsDuplicate, { id: String(copy) });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const row = rowOf(copy);
  assert.equal(row.kind, 'superseded');
  assert.equal(row.supersededByReservationId, keeper);
  const history = db.prepare("SELECT changedFields FROM reservation_history WHERE reservationId = ? AND eventType = 'superseded'").all(copy);
  assert.equal(history.length, 1);
  assert.equal(rowOf(keeper).kind, 'reservation');
  assert.equal(rowOf(keeper).bookingConflictAt, null, 'the keeper overlaps nothing any more');
});

test('no overlapping stay, several of them, or a closed stay: refused with a code, nothing written', () => {
  const alone = createStay({ platform: 'direct', customPrice: 300, propertyId: 1 });
  const none = call(controller.setAsideAsDuplicate, { id: String(alone) });
  assert.equal(none.statusCode, 409);
  assert.equal(none.body.code, 'NO_KEEPER');
  assert.equal(rowOf(alone).kind, 'reservation');
  const { copy } = overlappingPair();
  call(controller.setAsideAsDuplicate, { id: String(copy) });
  assert.equal(call(controller.setAsideAsDuplicate, { id: String(copy) }).body.code, 'NOT_A_RESERVATION');
});

test('a commission far above the platform rate on the payout mark is told, never refused', () => {
  db.prepare("INSERT INTO platforms (name, commissionPercent) VALUES ('Booking', 5) ON CONFLICT(name) DO UPDATE SET commissionPercent = 5").run();
  const id = createStay({ platform: 'Booking', customPrice: 300, propertyId: 1 });
  const row = rowOf(id);
  const res = mark(id, { balancePaid: true, balancePaidDate: inDays(-1), expectedAmountCents: Math.round(row.balanceAmount * 100), platformPayoutAmount: 10, platformCommissionAmount: 250 });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.match(res.body.warning, /Commission de 250,00.€.?: 83,3.?%/u);
  assert.equal(rowOf(id).platformCommissionAmount, 250);
});

test('an operator set-aside is undone by « Rétablir » while its keeper is the only overlap; the pair is flagged again, and the swap works', () => {
  const { keeper, copy } = overlappingPair();
  assert.equal(call(controller.setAsideAsDuplicate, { id: String(copy) }).statusCode, 200);
  const restored = call(controller.restoreSuperseded, { id: String(copy) });
  assert.equal(restored.statusCode, 200, JSON.stringify(restored.body));
  assert.equal(rowOf(copy).kind, 'reservation');
  assert.ok(rowOf(copy).bookingConflictAt && rowOf(keeper).bookingConflictAt, 'both flagged again');
  // the wrong pick is swapped: set the other one aside instead
  assert.equal(call(controller.setAsideAsDuplicate, { id: String(keeper) }).statusCode, 200);
  assert.equal(rowOf(keeper).kind, 'superseded');
});

test('a restore still refuses when a third stay took the nights', () => {
  const { keeper, copy } = overlappingPair();
  call(controller.setAsideAsDuplicate, { id: String(copy) });
  const third = createStay({ platform: 'direct', customPrice: 300, propertyId: 1 });
  const k = rowOf(keeper);
  db.prepare('UPDATE reservations SET startDate = ?, endDate = ?, kind = ? WHERE id = ?').run(k.startDate, k.endDate, 'reservation', third);
  assert.equal(call(controller.restoreSuperseded, { id: String(copy) }).statusCode, 409);
});

test('several stays on the nights: AMBIGUOUS_KEEPER, nothing written', () => {
  const { keeper, copy } = overlappingPair();
  const third = createStay({ platform: 'direct', customPrice: 300, propertyId: 1 });
  const k = rowOf(keeper);
  db.prepare('UPDATE reservations SET startDate = ?, endDate = ? WHERE id = ?').run(k.startDate, k.endDate, third);
  const res = call(controller.setAsideAsDuplicate, { id: String(copy) });
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.code, 'AMBIGUOUS_KEEPER');
  assert.equal(rowOf(copy).kind, 'reservation');
});

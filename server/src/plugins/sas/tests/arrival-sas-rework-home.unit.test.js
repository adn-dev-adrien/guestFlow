// specs/sas/arrival-sas-rework.md rule 38 — « En attente » on the GuestFlow home: one line per pending caution or complement of a stay in progress, the five
// actions that settle them, a line leaving as soon as it is settled, and the reception seeing the caution lines only.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db, rowOf, NO_ACOMPTE, S, forced, fiche, pay,
} = require('../../../tests/moneyLedgerFixture');
const model = require('../../../domains/reservations/models/reservationsModel');
const controller = require('../pendingController');

function reply() {
  const out = { statusCode: 200, body: null };
  return {
    out,
    res: { status(code) { out.statusCode = code; return this; }, json(body) { out.body = body; return this; } },
  };
}
const call = (handler, req) => { const { out, res } = reply(); handler(req, res); return out; };
const settle = (id, body, user = {}) => call(controller.settle, { params: { id: String(id) }, body, user });
const list = (user = {}) => call(controller.list, { user }).body.items;

// A stay in progress (dates around today), the arrival SAS done with « En attente » on both: a complement and a caution of 500 €.
function pendingStay() {
  const stay = fiche(NO_ACOMPTE, 'direct', { customOptions: [forced(20)] });
  pay(stay.id, S);
  db.prepare('UPDATE properties SET defaultCautionAmount = 500 WHERE id = (SELECT propertyId FROM reservations WHERE id = ?)').run(stay.id);
  db.prepare("UPDATE reservations SET startDate = date('now', '-1 day'), endDate = date('now', '+3 day') WHERE id = ?").run(stay.id);
  model.commitArrivalSas(stay.id, { cautionReceived: false, cautionWaived: false, complementSettled: false, complementPending: true });
  return stay.id;
}
const linesOf = (id) => list().filter((l) => l.reservationId === id);

test('rule 38 — one line per pending item, with the server\'s words and its actions', () => {
  const id = pendingStay();
  const lines = linesOf(id);
  const complement = rowOf(id).complementAmount;
  assert.ok(complement > 0);
  assert.deepEqual(lines.map((l) => [l.item, l.text]), [['caution', 'Caution 500 €'], ['complement', `Complément ${String(complement).replace('.', ',')} €`]]);
  assert.deepEqual(lines[0].actions.map((a) => a.mode), ['received', 'waived']);
  assert.deepEqual(lines[1].actions.map((a) => a.mode), ['card', 'cheque', 'cash', 'end']);
  assert.deepEqual(controller.summarize({ items: lines }), { count: 2, title: 'En attente', detail: '1 séjour à régler', severity: 'todo' });
  assert.equal(controller.summarize({ items: [] }), null);
});

// specs/payments/cheque-planned-bank-date.md rules 1, 6
test('rules 1, 6 — « Chèque » on the pending complement records the cheque with its planned date', () => {
  const id = pendingStay();
  assert.equal(settle(id, { item: 'complement', mode: 'cheque' }).statusCode, 400);
  assert.equal(rowOf(id).complementPaid, 0);
  const planned = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
  assert.equal(settle(id, { item: 'complement', mode: 'cheque', plannedBankDate: planned }).statusCode, 200);
  assert.equal(rowOf(id).complementPaid, 1);
  const stored = db.prepare(`SELECT t.method, t.plannedBankDate FROM payment_tenders t JOIN payment_settlements s ON s.id = t.settlementId
    WHERE s.reservationId = ?`).all(id);
  assert.deepEqual(stored, [{ method: 'cheque', plannedBankDate: planned }]);
});

test('rule 38 — « Reçue » freezes the caution and the line leaves; « Pas de caution » waives it', () => {
  const received = pendingStay();
  assert.equal(settle(received, { item: 'caution', mode: 'received' }).statusCode, 200);
  assert.equal(rowOf(received).cautionReceived, 1);
  assert.equal(rowOf(received).cautionAmount, 500);
  assert.equal(linesOf(received).some((l) => l.item === 'caution'), false);
  const waived = pendingStay();
  assert.equal(settle(waived, { item: 'caution', mode: 'waived' }).statusCode, 200);
  assert.equal(rowOf(waived).cautionWaived, 1);
  assert.equal(linesOf(waived).some((l) => l.item === 'caution'), false);
});

test('rule 38 — « CB / Chèque », « Liquide » collect the complement alone; « En fin de séjour » defers it; each line leaves', () => {
  const card = pendingStay();
  assert.equal(settle(card, { item: 'complement', mode: 'card' }).statusCode, 200);
  assert.deepEqual([rowOf(card).complementPaid, rowOf(card).complementPaidCash], [1, 0]);
  const cash = pendingStay();
  settle(cash, { item: 'complement', mode: 'cash' });
  assert.deepEqual([rowOf(cash).complementPaid, rowOf(cash).complementPaidCash], [1, 1]);
  const end = pendingStay();
  settle(end, { item: 'complement', mode: 'end' });
  assert.equal(rowOf(end).complementDeferredToCheckout, 1);
  [card, cash, end].forEach((id) => assert.equal(linesOf(id).some((l) => l.item === 'complement'), false));
});

test('rule 38 — a line leaves whatever the path that settled it (here the fiche\'s own model call)', () => {
  const id = pendingStay();
  model.settleArrivalComplement(id, { mode: 'card', date: '2099-01-01' });
  assert.equal(linesOf(id).some((l) => l.item === 'complement'), false);
  assert.equal(settle(id, { item: 'complement', mode: 'card' }).statusCode, 409, 'nothing left to settle');
});

test('rule 38 — the reception sees the caution lines only and cannot settle a complement', () => {
  const id = pendingStay();
  const reception = { roles: ['reception'] };
  assert.deepEqual(list(reception).filter((l) => l.reservationId === id).map((l) => l.item), ['caution']);
  assert.equal(settle(id, { item: 'complement', mode: 'card' }, reception).statusCode, 403);
  assert.equal(settle(id, { item: 'caution', mode: 'received' }, reception).statusCode, 200);
});

test('rule 38 — invalid input is refused; a stay whose departure SAS is done is no longer listed', () => {
  const id = pendingStay();
  assert.equal(settle(id, { item: 'complement', mode: 'received' }).statusCode, 400);
  assert.equal(settle(id, { item: 'nope', mode: 'card' }).statusCode, 400);
  db.prepare("UPDATE reservations SET departureSasDoneAt = datetime('now') WHERE id = ?").run(id);
  assert.deepEqual(linesOf(id), []);
});

// Review 2026-12-04 — defer-arrival-complement-to-checkout rule 23 applies to the home too: never deferred over an end-of-stay complement already collected.
test('rule 38 — « En fin de séjour » is refused once the end-of-stay complement is collected; the line stays', () => {
  const id = pendingStay();
  db.prepare('UPDATE reservations SET endOfStayComplementPaid = 1 WHERE id = ?').run(id);
  const out = settle(id, { item: 'complement', mode: 'end' });
  assert.equal(out.statusCode, 409);
  assert.equal(out.body.code, 'DEFERRAL_END_OF_STAY_SETTLED');
  assert.equal(Number(rowOf(id).complementDeferredToCheckout || 0), 0);
  assert.equal(linesOf(id).some((l) => l.item === 'complement'), true);
});

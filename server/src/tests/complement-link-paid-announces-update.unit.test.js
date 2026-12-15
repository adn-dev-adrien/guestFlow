// specs/sas/arrival-sas-rework.md rule 40 — a complement link retired and paid anyway is booked on the fiche: the stay changed,
// so `reservation.updated` goes out and an open « Régler ma note » link is withdrawn.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { db, createStay } = require('./ledgerFixture');
const eventBus = require('../plugins/sdk/eventBus');
const { bookPaidAfterAmountChange } = require('../domains/finance/utils/ledgerLinks');
const { recordStayPayment, depsFor } = require('../domains/reservations/utils/stayPaymentRecorder');
const { todayIso } = require('../shared/localDate');

test('rule 40 — booking a retired complement link announces reservation.updated', (t) => {
  const id = createStay();
  const emit = t.mock.method(eventBus, 'emit', () => {});
  db.prepare('UPDATE reservations SET complementAmount = 30 WHERE id = ?').run(id);
  const recordReal = (p) => recordStayPayment(depsFor(db), { ...p, keepPaymentOnCaptureFailure: true });
  const booked = bookPaidAfterAmountChange({ database: db, recordPayment: recordReal }, { reservationId: id, type: 'complement', amountCents: 2400 }, { paidDay: todayIso() });
  assert.equal(booked.effect, 'complement-booked');
  assert.deepEqual(emit.mock.calls.map((c) => c.arguments), [['reservation.updated', { reservationId: id }]]);
});

for (const [type, extra] of [['deposit', ', balancePaid = 1'], ['balance', '']]) {
  test(`rule 40 — a retired ${type} link paid short onto an open complement announces reservation.updated`, (t) => {
    const emit = t.mock.method(eventBus, 'emit', () => {});
    const id = createStay();
    db.prepare(`UPDATE reservations SET depositAmount = 100, balanceAmount = 100, depositPaid = 0, balancePaid = 0, complementPaid = 0, complementPaidCash = 0, complementAmount = 10${extra} WHERE id = ?`).run(id);
    const recordReal = (p) => recordStayPayment(depsFor(db), { ...p, keepPaymentOnCaptureFailure: true });
    const booked = bookPaidAfterAmountChange({ database: db, recordPayment: recordReal }, { reservationId: id, type, amountCents: 6000 }, { paidDay: todayIso() });
    assert.equal(booked.effect, `${type}-booked`);
    assert.ok(booked.shortfall > 0, 'the shortfall is owed as complement');
    assert.equal(emit.mock.calls.filter((c) => c.arguments[0] === 'reservation.updated' && c.arguments[1].reservationId === id).length, 1);
  });
}

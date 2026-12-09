// specs/sas/arrival-sas-rework.md rule 40 — a complement link retired and paid anyway is booked on the fiche: the stay changed,
// so `reservation.updated` goes out and an open « Régler ma note » link is withdrawn.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { db, createStay } = require('./ledgerFixture');
const eventBus = require('../plugins/sdk/eventBus');
const { bookPaidAfterAmountChange } = require('../utils/ledgerLinks');
const { recordStayPayment, depsFor } = require('../utils/stayPaymentRecorder');
const { todayIso } = require('../utils/localDate');

test('rule 40 — booking a retired complement link announces reservation.updated', (t) => {
  const emit = t.mock.method(eventBus, 'emit', () => {});
  const id = createStay();
  db.prepare('UPDATE reservations SET complementAmount = 30 WHERE id = ?').run(id);
  const recordReal = (p) => recordStayPayment(depsFor(db), { ...p, keepPaymentOnCaptureFailure: true });
  const booked = bookPaidAfterAmountChange({ database: db, recordPayment: recordReal }, { reservationId: id, type: 'complement', amountCents: 2400 }, { paidDay: todayIso() });
  assert.equal(booked.effect, 'complement-booked');
  assert.deepEqual(emit.mock.calls.map((c) => c.arguments), [['reservation.updated', { reservationId: id }]]);
});

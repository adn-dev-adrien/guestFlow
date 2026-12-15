// specs/payments/reservation-payment-ledger.md rule 76 (loop r1 prod-data-6, 2026-11-28): a payment mark taken or undone on the fiche
// leaves a history entry (what, from → to, with its date).
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { db, inDays, createStay, rowOf, mark } = require('./ledgerFixture');
const { paymentMarkEntries } = require('../domains/reservations/utils/paymentMarkHistory');

const historyOf = (id) => db.prepare("SELECT changedFields FROM reservation_history WHERE reservationId = ? AND eventType = 'update'").all(id)
  .flatMap((r) => JSON.parse(r.changedFields));

test('the solde mark, then its undo, are in the history', () => {
  const id = createStay({ platform: 'direct', propertyId: 1 });
  const row = rowOf(id);
  const date = inDays(-1);
  assert.equal(mark(id, { balancePaid: true, balancePaidDate: date, expectedAmountCents: Math.round(row.balanceAmount * 100) }).statusCode, 200);
  const entries = historyOf(id).filter((c) => c.field === 'balancePaid');
  assert.equal(entries.length, 1);
  assert.equal(entries[0].label, 'Solde');
  assert.equal(entries[0].from, 'Non perçu');
  assert.match(entries[0].to, /^Perçu le \d+ \S+ \d{4}$/);
  assert.equal(mark(id, { balancePaid: false }).statusCode, 200);
  const undone = historyOf(id).filter((c) => c.field === 'balancePaid');
  assert.equal(undone.length, 2);
  assert.equal(undone[1].to, 'Non perçu');
});

test('a mark that changes nothing writes nothing', () => {
  assert.deepEqual(paymentMarkEntries({ balancePaid: 1, balancePaidDate: '2026-11-01' }, { balancePaid: 1, balancePaidDate: '2026-11-02' }), []); // date-literal-ok: pure comparison, never compared with today
});

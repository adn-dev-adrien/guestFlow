// specs/payments/cheque-planned-bank-date.md rules 10, 23 — correcting a payment made by cheque on a stay.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  db, settlements, connect, chequeStay, creditCheque, uncredit,
} = require('./chequePlannedBankDateFixture');
const service = require('../domains/payments/utils/paymentSettlementService');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const { frDate } = require('../domains/pricing/utils/paymentTenders');

const today = todayIso();
const received = addDaysToIsoDate(today, -10);
const edit = (stay, tenders) => service.modify({
  reservationId: stay.id, settlementId: stay.settlementId, date: received, tenders, shortfall: null,
});
const cheque = (plannedBankDate, amountCents = 50000) => ({ method: 'cheque', amountCents, ...(plannedBankDate ? { plannedBankDate } : {}) });
const stored = (stay) => settlements.listFor(stay.id)[0].tenders.map((t) => [t.method, t.amountCents, t.plannedBankDate || null]);
const history = (stay) => db.prepare('SELECT changedFields FROM reservation_history WHERE reservationId = ? ORDER BY id DESC').get(stay.id);

// specs/payments/cheque-planned-bank-date.md rule 10
test('rule 10 — the planned date is corrected like the payment, and the history says the old and the new day', () => {
  connect();
  const first = addDaysToIsoDate(today, 5);
  const second = addDaysToIsoDate(today, 25);
  const stay = chequeStay({ paidDate: received, planned: first });
  const out = edit(stay, [cheque(second)]);
  assert.equal(out.ok, true, out.error);
  assert.deepEqual(stored(stay), [['cheque', 50000, second]]);
  const change = JSON.parse(history(stay).changedFields)[0];
  assert.ok(change.from.includes(`encaissement prévu le ${frDate(first)}`), change.from);
  assert.ok(change.to.includes(`encaissement prévu le ${frDate(second)}`), change.to);
});

// specs/payments/cheque-planned-bank-date.md rules 10, 29
test('rule 10 — once the bank credited it, the correction is refused; undone, it passes again', () => {
  connect();
  const planned = addDaysToIsoDate(today, 5);
  const stay = chequeStay({ paidDate: received, planned });
  const transaction = creditCheque(stay, 50000, `${today}T08:00:00.000Z`);
  const refused = edit(stay, [cheque(addDaysToIsoDate(today, 9))]);
  assert.deepEqual([refused.ok, refused.status], [false, 409]);
  assert.match(refused.error, /rapproché/);
  assert.deepEqual(stored(stay), [['cheque', 50000, planned]]);
  uncredit(transaction);
  assert.equal(edit(stay, [cheque(addDaysToIsoDate(today, 9))]).ok, true);
});

// specs/payments/cheque-planned-bank-date.md rule 23
test('rule 23 — a cheque recorded without a planned date stays without one when the payment is corrected', () => {
  const stay = chequeStay({ paidDate: received, planned: null, cheque: 30000 });
  const out = edit(stay, [cheque(null, 20000), { method: 'card', amountCents: 30000 }]);
  assert.equal(out.ok, true, out.error);
  assert.deepEqual(stored(stay), [['cheque', 20000, null], ['card', 30000, null]]);
});

// specs/payments/cheque-planned-bank-date.md rules 4, 23
test('rules 4, 23 — a cheque line that is new in the correction needs its planned date', () => {
  const stay = chequeStay({ paidDate: received, planned: null, cheque: 30000 });
  assert.equal(edit(stay, [{ method: 'card', amountCents: 50000 }]).ok, true);
  const refused = edit(stay, [cheque(null)]);
  assert.deepEqual([refused.ok, refused.field], [false, 'plannedBankDate']);
});

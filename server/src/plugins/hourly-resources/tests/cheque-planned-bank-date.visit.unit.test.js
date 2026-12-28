// specs/payments/cheque-planned-bank-date.md rules 7-10 — a cheque on a visit outside a stay: what its fiche says, and the reception's mini SAS.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  f, saleIdOf, paymentsOf, creditCheque, chequeTender,
} = require('./chequeVisitFixture');
const { callPage, watchBank } = require('./ficheFixture');

watchBank();
const { addDaysToIsoDate } = require('../../../domains/pricing/utils/devisHelpers');

const planned = addDaysToIsoDate(f.DAY, 20);
const ledgerOf = async (id) => {
  const res = await callPage('getFiche', { id });
  assert.equal(res.code, 200, JSON.stringify(res.body));
  return res.body.fiche.ledger;
};
const short = (day) => `${day.slice(8, 10)}/${day.slice(5, 7)}`;

// specs/payments/cheque-planned-bank-date.md rules 8, 9
test('rules 8, 9 — the visit\'s fiche says when the cheque is planned, then the day the bank credited it', async () => {
  const id = f.bookEvening();
  const done = await f.call('commit', { id, body: { payment: { tenders: chequeTender(12000, planned), paidAt: f.DAY } } });
  assert.equal(done.code, 200, JSON.stringify(done.body));
  const [payment] = paymentsOf(id);
  const awaited = (await ledgerOf(id)).rows[0];
  assert.match(awaited.stateLabel, /^Chèque reçu le .+ · encaissement prévu le /);
  assert.ok(awaited.stateLabel.includes(short(planned)), awaited.stateLabel);
  assert.deepEqual(awaited.split.settlements[0].edit.tenders.map((t) => t.plannedBankDate), [planned]);
  assert.equal(awaited.split.settlements[0].lines[0].bankedOn, null);
  const credited = addDaysToIsoDate(planned, 1);
  creditCheque(id, payment.id, 12000, credited);
  const banked = (await ledgerOf(id)).rows[0];
  assert.match(banked.stateLabel, /^Chèque reçu le .+ · encaissé le /);
  assert.equal(banked.split.settlements[0].lines[0].bankedOn, credited);
  // Rule 10 — from then on the payment is no longer corrected.
  assert.equal(banked.action, null);
  assert.equal(banked.split.settlements[0].edit, null);
  assert.ok(saleIdOf(id) > 0);
});

// specs/payments/cheque-planned-bank-date.md rule 7
test('rule 7 — reception takes one cheque at the visit\'s arrival and on its reste', async () => {
  const arrival = f.bookEvening();
  const committed = await f.call('commit', { id: arrival, body: { payment: { tenders: chequeTender(12000, planned), paidAt: f.DAY } }, user: f.RECEPTION });
  assert.equal(committed.code, 200, JSON.stringify(committed.body));
  const later = f.book();
  const paid = await f.call('pay', { id: later, body: { tenders: chequeTender(5000, planned), paidAt: f.DAY }, user: f.RECEPTION });
  assert.equal(paid.code, 200, JSON.stringify(paid.body));
  for (const [id, cents] of [[arrival, 12000], [later, 5000]]) {
    assert.deepEqual(paymentsOf(id).map((p) => p.tenders.map((t) => [t.method, t.amountCents, t.plannedBankDate])), [[['cheque', cents, planned]]]);
  }
});

// specs/payments/cheque-planned-bank-date.md rule 4
test('rule 4 — a visit cheque without its planned date is refused and nothing is recorded', async () => {
  const id = f.book();
  const res = await f.call('pay', { id, body: { tenders: [{ method: 'cheque', amountCents: 5000 }], paidAt: f.DAY } });
  assert.equal(res.code, 400, JSON.stringify(res.body));
  assert.ok(!f.row(id).saleRef || paymentsOf(id).length === 0);
});
